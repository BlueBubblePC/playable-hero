import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, readdir, rm, symlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyDemo, verifyLocalFile, validateOutputs } from '../skills/playable-hero/scripts/verify-demo.mjs';

const testDir = dirname(fileURLToPath(import.meta.url));
const script = fileURLToPath(new URL('../skills/playable-hero/scripts/verify-demo.mjs', import.meta.url));
const baseOptions = { sourceUrl: 'http://127.0.0.1:1234/source', demoUrl: 'http://127.0.0.1:1234/demo', scenarioPath: 'scenario.mjs' };
const workflow = {
  viewport: { width: 390, height: 844 },
  steps: [
    { action: 'fill', label: 'Name', value: 'Ada' },
    { action: 'click', role: 'button', name: 'Greet' },
    { action: 'observe', testId: 'result', as: 'greeting', read: 'text', expect: 'Hello Ada' },
    { action: 'observe', label: 'Name', as: 'name', read: 'value', expect: 'Ada' },
    { action: 'observe', testId: 'result', as: 'type', read: 'css', property: 'font-size', expect: '20px' },
    { action: 'download', text: 'Export', as: 'export', filename: 'hello.txt' },
  ],
};

async function project(t) {
  const root = await mkdtemp(join(testDir, '.verify test '));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('rejects absent, lossy, non-object or oversized observations', () => {
  const cycle = {}; cycle.self = cycle;
  for (const item of [null, 1, 'ok', {}, [], {n: Infinity}, {n: NaN}, {n: 1n}, {a: undefined}, cycle,
    {now: new Date()}, {items: Array(2)}, {value:'a'.repeat(1_000_001)}, {value: Object.assign([], {result:42})}]) {
    assert.throws(() => validateOutputs(item));
  }
  const valid = { size: 0, saved: true, colors: ['red', null] };
  assert.deepEqual(validateOutputs(valid), valid);
});

test('reject invalid setup and report paths before executing scenario code', async t => {
  const root = await project(t);
  const outside = await mkdtemp(join(tmpdir(), 'playable-verifier-'));
  t.after(() => rm(outside, {recursive:true,force:true}));
  await symlink(outside, join(root, 'link'), 'dir');
  await writeFile(join(root, 'scenario.mjs'), "throw new Error('should not run');");
  await writeFile(join(root, 'report.json'), 'prior report');
  const verify = overrides => verifyDemo({ projectRoot: root, ...baseOptions, ...overrides });
  await assert.rejects(verify({ sourceUrl: baseOptions.demoUrl }), /different/i);
  await assert.rejects(verify({ demoUrl: 'file:///tmp/page' }), /http/i);
  await assert.rejects(verify({ timeoutMs: Number.NaN }), /timeout/i);
  await assert.rejects(verify({ outputPath:'report.json' }), /exist/i);
  await assert.rejects(verify({ outputPath:'../report.json' }), /project/i);
  await assert.rejects(verify({ outputPath:'link/reports/new.json' }), /project|symlink/i);
  assert.deepEqual(await readdir(outside), []);
  assert.equal(await readFile(join(root, 'report.json'), 'utf8'), 'prior report');
});

test('CLI help through a symlink with spaces and nonzero exit on incomplete flag', async t => {
  const root = await project(t);
  const link = join(root, 'verify demo.mjs');
  await symlink(script, link);
  assert.match(execFileSync(process.execPath, [link, '--help'], {encoding:'utf8'}), /Usage:/);
  assert.throws(() => execFileSync(process.execPath, [link, '--out'], {stdio:'pipe'}), { status:2 });
});

test('single-file delivery works offline and rejects drift and remote calls', async t => {
  const root = await project(t);
  const options = { projectRoot:root, htmlPath:'Static demo #1.html', scenarioPath:'run.json', expectedOutputs:{greeting:'Hello Ada'} };
  await writeFile(join(root,options.scenarioPath),JSON.stringify({steps:workflow.steps.slice(0,3)}));
  const render = async extra => {
    const html = '<!doctype html><title>Offline</title><label>Name<input></label><button>Greet</button><div data-testid="result"></div>' +
      '<script>document.querySelector("button").onclick=()=>{document.querySelector("div").textContent="Hello "+document.querySelector("input").value;' +
      extra + '};</script>';
    await writeFile(join(root,options.htmlPath),html);
  };
  await render('');
  const happy = await verifyLocalFile(options);
  assert.equal(happy.passed,true,JSON.stringify(happy));
  assert.ok(['file:', 'http:'].includes(happy.transport));
  assert.ok(happy.demo.pageUrl.startsWith(happy.transport));
  if (happy.transport === 'http:') assert.match(happy.limitations.join(' '),/file-origin behavior remain unverified/);
  assert.equal(happy.outputsEqual,true);
  assert.equal(happy.firstDifference,null);
  const drift = await verifyLocalFile({...options,expectedOutputs:{greeting:'Hello Bob'}});
  assert.equal(drift.passed,false);
  assert.equal(drift.firstDifference.path,'$.greeting');
  assert.equal(drift.firstDifference.demo,'Hello Ada');
  await render("fetch('https://example.invalid/save').catch(()=>{}); new WebSocket('wss://example.invalid/live');");
  const remote = await verifyLocalFile(options);
  assert.equal(remote.passed,false);
  assert.equal(remote.outputsEqual,true);
  assert.ok(remote.demo.networkViolations.some(event=>event.kind==='fetch'));
  assert.ok(remote.demo.networkViolations.some(event=>event.kind==='websocket'));
  await assert.rejects(verifyLocalFile({...options,htmlPath:'../outside.html'}), /project/);
  await assert.rejects(verifyLocalFile({...options,expectedOutputs:{}}), /nonempty/);
});

test('declarative scenario rejects weak checks, unknown options and duplicate names before launching', async t => {
  const root = await project(t);
  const options = { ...baseOptions, projectRoot: root, scenarioPath:'check.json' };
  const [fill, click, observe] = workflow.steps;
  for (const steps of [[fill,click], [observe], [fill,{...observe,expect:undefined}], [fill,observe,observe],
    [fill,{...observe,testID:'mistake'}],[fill,{...observe,label:'Name'}],[fill,{...observe,as:'__proto__'}]]) {
    await writeFile(join(root, 'check.json'), JSON.stringify({steps}));
    await assert.rejects(verifyDemo(options), /step|observe|action|expect|scenario/i);
  }
});

test('compare browser workflows including failures that still show a matching result', async t => {
  const root = await project(t);
  const requests = [];
  const server = createServer((req,res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/favicon.ico') return res.writeHead(204).end();
    if (path === '/api/save') { requests.push(path); return res.writeHead(204).end(); }
    if (path === '/redirect') return res.writeHead(302,{location:'/source'}).end();
    if (path === '/remote-image') return res.writeHead(302,{location:'http://localhost:' + server.address().port + '/image'}).end();
    if (path === '/image') return res.writeHead(200, {'content-type':'image/svg+xml'}).end('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>');
    const scripts = {
      '/network': "fetch('/api/save?token=private').catch(()=>{});",
      '/guard': "dispatchEvent(new CustomEvent('playable-hero:network-blocked',{detail:{kind:'fetch',url:'/api/save?token=private'}})); location.href='/done';",
      '/popup': "document.querySelector('button').onclick=()=>window.open('/broken');",
      '/broken': "throw new Error('popup exception');",
      '/console': "console.error('Unexpected component failure');",
      '/drift': "document.querySelector('#count').textContent='3';",
      '/hidden': "document.querySelector('div').hidden=true;",
      '/pending': "document.querySelector('button').addEventListener('click',()=>setTimeout(()=>{fetch('/api/save').catch(()=>{});document.querySelector('div').textContent='Failed';},240));",
      '/stale': "document.querySelector('button').addEventListener('click',()=>setTimeout(()=>{document.querySelector('div').textContent='Failed';},240));",
      '/late-error': "setTimeout(()=>{throw new Error('Delayed error')},240);",
    };
    const html = '<!doctype html><title>Host</title><output id="count">2</output>' +
      (path === '/asset' ? '<img src="/remote-image">' : '') +
      '<label>Name<input></label><button>Greet</button>' +
      '<div style="font-size:20px" data-testid="result"></div>' +
      '<a download="hello.txt" href="data:text/plain,' + (path === '/wrong-file' ? 'different' : 'hello') + '">Export</a>' +
      '<script>document.querySelector("button").onclick=()=>setTimeout(()=>{document.querySelector("div").textContent="' +
      (path === '/wrong-text' ? 'Bye ' : 'Hello ') + '"+document.querySelector("input").value},80);' +
      (scripts[path] || '') + '</script>';
    res.writeHead(path === '/missing' ? 404 : 200, {'content-type':'text/html'}).end(html);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const shared = {
    projectRoot: root, sourceUrl: base + '/source', scenarioPath:'scenario.mjs', timeoutMs:8000,
  };
  const verify = (path, overrides = {}) => verifyDemo({...shared, demoUrl:base+path, ...overrides});
  await writeFile(join(root, 'scenario.mjs'), [
    'export async function run(page,{mode}) {',
    "if(mode==='demo' && page.url().includes('/guard'))await page.waitForURL('**/done');",
    "if(page.url().includes('/asset'))await page.waitForLoadState();",
    "if(page.url().includes('/popup')) {const [popup]=await Promise.all([page.waitForEvent('popup'),page.getByRole('button').click()]);await popup.waitForLoadState();}",
    "return {items:[{count:await page.locator('#count').innerText()}]};",
    '}',
  ].join('\n'));
  await writeFile(join(root, 'scenario.json'), JSON.stringify(workflow));
  await writeFile(join(root, 'final.json'), JSON.stringify({steps:workflow.steps.slice(0,3)}));

  await t.test('hidden matching text is not evidence of a visible result', async () => {
    const report = await verify('/hidden',{scenarioPath:'final.json',timeoutMs:2500});
    assert.equal(report.passed,false);
    assert.match(report.demo.errors.join(' '),/visible/i);
  });

  await t.test('a short debounce cannot hide a backend attempt or a later failed status', async () => {
    const pending = await verify('/pending',{scenarioPath:'final.json'});
    assert.equal(pending.passed,false);
    assert.ok(pending.demo.networkViolations.some(event => event.url.endsWith('/api/save')));
    const stale = await verify('/stale',{scenarioPath:'final.json'});
    assert.equal(stale.passed,false);
    assert.equal(stale.demo.outputs.greeting,'Failed');
    assert.equal(stale.firstDifference.path,'$.greeting');
  });

  await t.test('module scenarios retain delayed runtime errors after the final action', async () => {
    const report = await verify('/late-error');
    assert.equal(report.passed,false);
    assert.match(report.demo.pageErrors.join(' '),/Delayed error/);
  });

  await t.test('simple JSON with observations, async text and real exported bytes', async () => {
    const args = [script, '--project', root, '--source-url', shared.sourceUrl, '--demo-url',base+'/playable/', '--scenario', 'scenario.json','--out','reports/verified.json'];
    const report = JSON.parse((await promisify(execFile)(process.execPath, args, {encoding:'utf8'})).stdout);
    assert.equal(report.passed, true);
    assert.equal(report.source.outputs.greeting, 'Hello Ada');
    assert.equal(report.demo.outputs.export.bytes, 5);
    assert.equal(report.demo.outputs.export.sha256, '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
    assert.deepEqual(report,JSON.parse(await readFile(join(root,'reports/verified.json'),'utf8')));
  });

  await t.test('failure reports show which field differs, including an exported file', async () => {
    const drift = await verify('/drift');
    assert.equal(drift.passed, false);
    assert.equal(drift.outputsEqual, false);
    assert.equal(drift.firstDifference.path, '$.items[0].count');
    const bytes = await verify('/wrong-file', { scenarioPath:'scenario.json' });
    assert.equal(bytes.passed, false);
    assert.match(bytes.firstDifference.path, /export/);
  });

  await t.test('a failed expectation retains the observed output and identifies the first differing field', async () => {
    const report = await verify('/wrong-text', {scenarioPath:'scenario.json', timeoutMs:3000});
    assert.equal(report.passed,false);
    assert.equal(report.demo.outputs.greeting,'Bye Ada');
    assert.equal(report.firstDifference.path,'$.greeting');
    assert.match(report.demo.errors.join(' '), /greeting.*Hello Ada.*Bye Ada/);
  });

  await t.test('a local static URL redirecting off origin cannot silently pass comparison', async () => {
    const report = await verify('/asset');
    assert.equal(report.passed,false);
    assert.ok(report.demo.networkViolations.some(event => event.url.endsWith('/image')));
  });

  await t.test('a swallowed request is still blocked and recorded without the query', async () => {
    const report = await verify('/network');
    assert.equal(report.passed, false);
    assert.equal(report.outputsEqual,true);
    assert.ok(report.demo.networkViolations.some(event => event.url.endsWith('/api/save')));
    assert.deepEqual(requests, []);
  });

  await t.test('blocked guard records survive navigation', async () => {
    const report = await verify('/guard');
    assert.equal(report.passed,false);
    assert.equal(report.outputsEqual,true);
    assert.ok(report.demo.networkViolations.some(event => event.url.endsWith('/api/save')));
  });

  await t.test('matching outputs cannot hide failed loads, console errors or identical redirects', async () => {
    const error = await verify('/console');
    assert.equal(error.passed,false);
    assert.match(error.demo.consoleErrors.join(' '), /Unexpected component/);
    const bad = await verify('/missing');
    assert.equal(bad.passed,false);
    assert.match(bad.demo.errors.join(' '), /404/);
    const redirect = await verify('/redirect');
    assert.equal(redirect.passed,false);
    assert.match(redirect.demo.errors.join(' '), /same|redirect|different/i);
  });

  await t.test('a popup exception counts as a runtime failure', async () => {
    const report = await verify('/popup');
    assert.equal(report.passed,false);
    assert.match(report.demo.pageErrors.join(' '), /popup exception/,JSON.stringify(report.demo));
  });
});
