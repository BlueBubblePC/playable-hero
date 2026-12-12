#!/usr/bin/env node
import { mkdir, lstat, readFile, realpath, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { relative, resolve, sep, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { loadScenario } from './lib/verify-scenario.mjs';

const help = 'Usage: node verify-demo.mjs --project <root> --source-url <url> --demo-url <url>\n' +
  '  --scenario <workflow.json|trusted.mjs> --out <new-report.json> [--timeout-ms 30000]\n\n' +
  'Run one workflow against the original feature and the static demo using Chromium.\n' +
  'The target project needs Playwright 1.48+ and Chromium. Set CHROMIUM_PATH for a system browser.\n' +
  'Use project-relative scenario and report paths. Supply a JSON steps array or export\n' +
  'async run(page, {mode}) returning a nonempty JSON object of observed results.\n' +
  'A pass applies to this workflow only. Exit 0 for pass, 1 for failed comparison, 2 for setup errors.';

const inside = (root, path) => {
  const rel = relative(root, path);
  return rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
};
function projectPath(root, path, label) {
  if (typeof path !== 'string' || !path.trim() || isAbsolute(path) || !inside(root, resolve(root,path))) {
    throw new Error(label + ' must be a relative path inside the project.');
  }
  return resolve(root, path);
}

async function checkOutput(root, input) {
  const path = projectPath(root, input, 'Output');
  let folder = root;
  // Reject links before creating directories, even when the final target is missing.
  for (const part of relative(root, dirname(path)).split(sep).filter(Boolean)) {
    folder = join(folder, part);
    const info = await lstat(folder).catch(err => { if (err.code !== 'ENOENT') throw err; });
    if (!info) break;
    if (!info.isDirectory()) throw new Error('Output must use project directories without symlinks.');
  }
  const info = await lstat(path).catch(err => { if (err.code !== 'ENOENT') throw err; });
  if (info) throw new Error('Report already exists. Choose a new path to preserve previous evidence.');
  return path;
}

function loadBrowser(root) {
  const require = createRequire(join(root, 'package.json'));
  for (const name of ['@playwright/test', 'playwright']) {
    try { require.resolve(name); }
    catch (error) { if (error.code === 'MODULE_NOT_FOUND') continue; throw error; }
    return require(name).chromium;
  }
  throw new Error('Install @playwright/test or playwright (1.48+) and Chromium in the target project.');
}

export function validateOutputs(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length) {
    throw new Error('Scenario must return a nonempty JSON object of observable results.');
  }
  const seen = new Set();
  function visit(item, path, depth) {
    if (depth > 100) throw new Error('Observation nesting exceeds 100 at ' + path);
    if (item === null || typeof item === 'string' || typeof item === 'boolean' || Number.isFinite(item)) return;
    if (typeof item !== 'object') throw new Error('Non-JSON observation at ' + path);
    if (seen.has(item)) throw new Error('Cycle at ' + path);
    const array = Array.isArray(item);
    if (!array && ![null, Object.prototype].includes(Object.getPrototypeOf(item))) throw new Error('Expected a plain object at ' + path);
    if (array && Object.keys(item).length !== item.length) throw new Error('Sparse or extended array at ' + path);
    if (Object.getOwnPropertySymbols(item).length) throw new Error('Symbol keys cannot be compared at ' + path);
    seen.add(item);
    for (const [index, key] of Object.keys(item).entries()) {
      if (array && key !== String(index)) throw new Error('Invalid array index at ' + path);
      const descriptor = Object.getOwnPropertyDescriptor(item, key);
      if (!Object.hasOwn(descriptor, 'value')) throw new Error('Accessors cannot be compared at ' + path);
      visit(descriptor.value, path + '.' + key, depth + 1);
    }
    seen.delete(item);
  }
  visit(value, '$', 0);
  const serialized = JSON.stringify(value);
  if (Buffer.byteLength(serialized) > 1_000_000) throw new Error('Observation exceeds 1 MB. Return a content digest for large artifacts.');
  return JSON.parse(serialized);
}

function firstDifference(a, b, path = '$') {
  if (isDeepStrictEqual(a,b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const segment = Array.isArray(a) ? '[' + key + ']' : /^[A-Za-z_$][\w$]*$/.test(key) ? '.' + key : '[' + JSON.stringify(key) + ']';
      const diff = firstDifference(Object.hasOwn(a,key) ? a[key] : undefined, Object.hasOwn(b,key) ? b[key] : undefined, path + segment);
      if (diff) return diff;
    }
  }
  const summary = value => value === undefined ? '[missing]' : typeof value === 'object' && value !== null ?
    (Array.isArray(value) ? '[array]' : '[object]') : typeof value === 'string' && value.length > 500 ? value.slice(0,500) + '…' : value;
  return { path, source:summary(a), demo:summary(b) };
}

function parseUrl(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Source and demo must use HTTP(S) without embedded credentials.');
  return url.href;
}

function cleanUrl(value, base) {
  try {
    const url = new URL(value,base);
    if (url.protocol === 'file:') return 'file:' + url.pathname.split('/').at(-1);
    return /^(https?|wss?):$/.test(url.protocol) ? url.origin + url.pathname : url.protocol + '[redacted]';
  } catch { return '[unknown]'; }
}

async function isolateDemo(context, url, violations, htmlBytes) {
  if (!context.routeWebSocket) throw new Error('Playwright >=1.48 is required to observe WebSockets.');
  const origin = new URL(url).origin;
  const record = event => {
    const kind = String(event?.kind || 'guarded-request');
    const target = cleanUrl(event?.url, url);
    if (!violations.some(old => old.kind === kind && old.url === target)) violations.push({ kind, url:target });
  };
  // Capture before navigation. A guard often rejects before a browser request exists.
  await context.exposeBinding('__playableHeroReportBlocked', (_, event) => record(event));
  await context.addInitScript(() => {
    const report = detail => { void window.__playableHeroReportBlocked(detail).catch(() => {}); };
    window.addEventListener('playable-hero:network-blocked', event => report(event.detail));
    document.addEventListener('securitypolicyviolation', event => {
      if (event.disposition === 'enforce') report({kind:'csp-' + event.effectiveDirective, url:event.blockedURI});
    });
  });
  function forbidden(request) {
    const dest = new URL(request.url());
    const resource = request.resourceType();
    const read = ['GET','HEAD'].includes(request.method());
    const localData = ['data:', 'blob:'].includes(dest.protocol);
    if ((htmlBytes || origin === 'null') && !localData) {
      // A single-file preview may load only its own document and inline content.
      return !read || resource !== 'document' || dest.href !== url;
    }
    return !read || (!localData && (dest.origin !== origin || ['fetch','xhr','ping','eventsource'].includes(resource)));
  }
  // Playwright routing only intercepts the initial URL of a redirect chain.
  // Observe all browser requests as well so a later off-origin hop fails the report.
  context.on('request', request => {
    if (forbidden(request)) record({ kind:request.resourceType(), url:request.url() });
  });
  await context.route('**/*', async route => {
    const request = route.request();
    if (!forbidden(request)) {
      if (htmlBytes && request.url() === url) return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:htmlBytes});
      return route.continue();
    }
    record({ kind:request.resourceType(), url:request.url() });
    await route.abort('blockedbyclient');
  });
  await context.routeWebSocket('**/*', socket => {
    record({kind:'websocket',url:socket.url()});
    return socket.close();
  });
  return async () => {
    for (const page of context.pages()) {
      // Fallback for older guards exposing only the array in the active document.
      const entries = await page.evaluate(() => Array.isArray(window.__PLAYABLE_HERO_NETWORK__) ? window.__PLAYABLE_HERO_NETWORK__ : []).catch(() => []);
      entries.forEach(record);
    }
  };
}

async function runSide(browser, input, scenario, mode, timeoutMs, htmlBytes) {
  const context = await browser.newContext({
    viewport: scenario.viewport ?? { width:1280, height:900 },
    acceptDownloads:true, serviceWorkers:'block',
  });
  context.setDefaultTimeout(Math.min(15000,timeoutMs));
  const result = { outputs:null, errors:[], pageErrors:[], consoleErrors:[], networkViolations:[], status:null, pageUrl:null };
  context.on('weberror', event => result.pageErrors.push(event.error()?.message || 'Uncaught browser error'));
  context.on('console', event => { if (event.type() === 'error') result.consoleErrors.push(event.text()); });
  context.on('page', child => child.on('crash', () => result.pageErrors.push('A browser page crashed.')));
  let entryUrl;
  let timer;
  let readGuard;
  try {
    if (mode === 'demo') readGuard = await isolateDemo(context, input, result.networkViolations,htmlBytes);
    const page = await context.newPage();
    const execute = async () => {
      const response = await page.goto(input, {waitUntil:'domcontentloaded', timeout:timeoutMs});
      entryUrl = page.url();
      result.pageUrl = cleanUrl(entryUrl);
      result.status = response?.status() ?? null;
      if (!response?.ok()) throw new Error('Initial navigation returned HTTP ' + (result.status ?? 'no response') + '.');
      result.outputs = validateOutputs(await scenario.run(page,{mode, errors: result.errors}));
      // Leave listeners active for short debounced requests and late exceptions.
      // Longer operations require an explicit wait for their outcome in the scenario.
      if (!result.errors.length) {
        await delay(450);
        if (scenario.recheck) {
          await scenario.recheck(page,result.outputs,result.errors);
          result.outputs = validateOutputs(result.outputs);
        }
      }
    };
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(mode + ' workflow exceeded ' + timeoutMs + ' ms.')),timeoutMs);
    });
    await Promise.race([execute(), timeout]);
    if (readGuard) await readGuard();
  } catch (error) { result.errors.push(error instanceof Error ? error.message : String(error)); }
  finally { clearTimeout(timer); await context.close(); }
  return { result, entryUrl };
}

export async function verifyLocalFile({projectRoot, htmlPath, scenarioPath, expectedOutputs, timeoutMs=30000}) {
  const root = await realpath(resolve(projectRoot));
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120000) throw new Error('timeout-ms must be an integer from 100 to 120000.');
  const expected = validateOutputs(expectedOutputs);
  const file = await realpath(projectPath(root,htmlPath,'HTML preview'));
  if (!inside(root,file) || !/\.html?$/i.test(file) || !(await lstat(file)).isFile()) {
    throw new Error('Preview must be an HTML file inside the target project.');
  }
  const scenarioFile = await realpath(projectPath(root,scenarioPath,'Scenario'));
  if (!inside(root,scenarioFile)) throw new Error('Scenario must stay inside the target project.');
  const scenario = await loadScenario(scenarioFile,timeoutMs);
  const browser = await loadBrowser(root).launch({executablePath:process.env.CHROMIUM_PATH || undefined});
  try {
    let transport = 'file:';
    const limitations = ['Only the selected workflow was compared with the provided observations.'];
    let { result:demo } = await runSide(browser,pathToFileURL(file).href,scenario,'demo',timeoutMs);
    if (demo.status === null && !demo.pageUrl && demo.errors.some(message =>
      message.startsWith('page.goto: net::ERR_BLOCKED_BY_ADMINISTRATOR at file:'))) {
      // Browser-managed environments may disallow filesystem navigation. Only
      // the initial HTML is fulfilled by Playwright. Nothing is served on disk.
      transport = 'http:';
      limitations.push('Browser policy blocked file: navigation. Playwright supplied the same HTML bytes as a single HTTP document. Opening a local file and file-origin behavior remain unverified.');
      ({ result:demo } = await runSide(browser,'http://127.0.0.1/standalone.html',scenario,'demo',timeoutMs,await readFile(file)));
    }
    const difference = demo.outputs === null ? null : firstDifference(expected,demo.outputs);
    const outputsEqual = demo.outputs !== null && difference === null;
    return {passed:outputsEqual && clean(demo),outputsEqual,firstDifference:difference,demo,transport,limitations};
  } finally { await browser.close(); }
}

function clean(side) {
  return !side.errors.length && !side.pageErrors.length && !side.consoleErrors.length && !side.networkViolations.length;
}

export async function verifyDemo({projectRoot, sourceUrl, demoUrl, scenarioPath, outputPath, timeoutMs=30000}) {
  const root = await realpath(resolve(projectRoot));
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120000) throw new Error('timeout-ms must be an integer from 100 to 120000.');
  const original = parseUrl(sourceUrl);
  const isolated = parseUrl(demoUrl);
  if (original === isolated) throw new Error('Source and demo URLs must be different.');
  const scenarioFile = await realpath(projectPath(root, scenarioPath, 'Scenario'));
  if (!inside(root,scenarioFile)) throw new Error('Scenario must stay inside the target project.');
  const outputFile = outputPath === undefined ? null : await checkOutput(root,outputPath);
  const scenario = await loadScenario(scenarioFile,timeoutMs);
  const chromium = loadBrowser(root);
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined});
  let source, demo;
  try {
    const a = await runSide(browser, original, scenario, 'source', timeoutMs);
    const b = await runSide(browser, isolated, scenario, 'demo', timeoutMs);
    source = a.result;
    demo = b.result;
    if (a.entryUrl && a.entryUrl === b.entryUrl) demo.errors.push('Both entry URLs redirected to the same page.');
  } finally { await browser.close(); }
  const comparable = source.outputs !== null && demo.outputs !== null;
  const difference = comparable ? firstDifference(source.outputs,demo.outputs) : null;
  const outputsEqual = comparable && difference === null;
  const report = {
    schemaVersion:1, passed:outputsEqual && clean(source) && clean(demo),
    scenario:relative(root,scenarioFile).split(sep).join('/'),
    sourceUrl:cleanUrl(original), demoUrl:cleanUrl(isolated),
    outputsEqual, firstDifference:difference, source, demo,
    limitations:[
      'Only the selected workflow and its observed outputs are compared in Chromium.',
      'Monitoring continues for 450 ms after successful actions. Wait explicitly for longer operations in the scenario.',
      'Scenario assertions must represent the requested behavior. Review the report before sharing it.',
    ],
  };
  if (outputFile) {
    await checkOutput(root,outputPath);
    await mkdir(dirname(outputFile),{recursive:true});
    await writeFile(outputFile,JSON.stringify(report,null,2)+'\n',{ flag:'wx' });
  }
  return report;
}

export async function cli(args) {
  if (args.includes('--help')) { console.log(help); return 0; }
  const fields = ['--project','--source-url','--demo-url','--scenario','--out','--timeout-ms'];
  const values = new Map();
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index], value = args[index+1];
    if (!fields.includes(flag) || values.has(flag) || !value || value.startsWith('--')) throw new Error('Invalid argument ' + flag + '\n' + help);
    values.set(flag,value);
  }
  for (const key of fields.slice(0,-1)) if (!values.has(key)) throw new Error('Missing ' + key + '\n' + help);
  const report = await verifyDemo({
    projectRoot:values.get('--project'), sourceUrl:values.get('--source-url'), demoUrl:values.get('--demo-url'),
    scenarioPath:values.get('--scenario'), outputPath:values.get('--out'),
    timeoutMs:values.has('--timeout-ms') ? Number(values.get('--timeout-ms')) : undefined,
  });
  console.log(JSON.stringify(report,null,2));
  return report.passed ? 0 : 1;
}

if (process.argv[1] && await realpath(process.argv[1]).catch(() => null) === await realpath(fileURLToPath(import.meta.url))) {
  try { process.exitCode = await cli(process.argv.slice(2)); }
  catch (error) { console.error(error.message || String(error)); process.exitCode = 2; }
}
