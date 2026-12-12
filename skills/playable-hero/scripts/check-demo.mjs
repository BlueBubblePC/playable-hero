#!/usr/bin/env node
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';

const usage = 'Usage: node check-demo.mjs --component <Demo.tsx> [--json]';
const limits = [
  'Checks direct relative static imports with a pattern scan. Run analyze-feature.mjs to trace dependencies.',
  'Packages, aliases, generated modules and type compatibility require the project compiler.',
  'Build and verify the mounted feature to check behavior, accessibility and visual quality.',
];

async function resolves(from, specifier) {
  const target = resolve(dirname(from), specifier.split(/[?#]/, 1)[0]);
  const candidates = [target];
  const suffixes = {
    '.js': ['.ts', '.tsx', '.d.ts'],
    '.jsx': ['.tsx'],
    '.mjs': ['.mts'],
    '.cjs': ['.cts'],
  };
  const extension = extname(target);
  if (extension) {
    for (const suffix of suffixes[extension] ?? []) candidates.push(target.slice(0, -extension.length) + suffix);
  } else {
    for (const suffix of ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts', '.json', '.css']) {
      candidates.push(target + suffix, target + '/index' + suffix);
    }
  }
  for (const path of candidates) {
    const info = await stat(path).catch(() => null);
    if (info?.isFile()) return true;
  }
  return false;
}

async function check(component) {
  const errors = [];
  const warnings = [];
  const target = resolve(component);
  let source = '';
  if (extname(target) !== '.tsx') errors.push('Component must be a .tsx file.');
  try {
    source = await readFile(target, 'utf8');
    if (!source.trim()) errors.push('Component file is empty.');
  } catch (error) {
    errors.push('Cannot read component: ' + (error.code ?? error.message));
  }

  // Match side-effect imports, named imports and re-exports. Leave aliases to the compiler.
  const scan = /(?:^|[;\n])\s*(?:import\s*(?:(?:[^;'"]+?)\s*from\s*)?|export\s+[^;'"]+?\s*from\s*)['"](\.{1,2}\/[^'"]+)['"]/g;
  const specifiers = new Set(Array.from(source.matchAll(scan), match => match[1]));
  for (const specifier of specifiers) {
    if (!await resolves(target, specifier)) errors.push('Unresolved direct relative import: ' + specifier);
  }
  if (source) {
    if (!/\bexport\b/.test(source)) warnings.push('Confirm the host can import the component.');
    if (!/\.module\.css['"]/.test(source)) warnings.push('Confirm the component uses scoped styles.');
    if (/\bURL\.createObjectURL/.test(source)) warnings.push('Verify URL cleanup on replacement, reset and unmount.');
    if (/\b(window|document|ResizeObserver|localStorage|createImageBitmap)\b/.test(source)) warnings.push('Check browser API access during server rendering.');
    if (/\b(setTimeout|setInterval|requestAnimationFrame)\b/.test(source)) warnings.push('Check pending work after reset and unmount.');
    if (/<button\b(?![^>]*\btype\s*=)/.test(source)) warnings.push('Check button types to avoid submitting a host form.');
  }
  return { component: target, ok: !errors.length, relativeImports: specifiers.size, errors, warnings, limitations: limits };
}

async function main(args) {
  if (args.includes('--help')) {
    console.log([usage, '', 'Read-only TSX structure check. --json prints a machine-readable report.', ...limits,
      'Exit codes 0 for success, 1 for file or import errors, 2 for incorrect usage.'].join('\n'));
    return 0;
  }
  let component;
  let json = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--json' && !json) json = true;
    else if (args[i] === '--component' && !component && args[i + 1] && !args[i + 1].startsWith('--')) component = args[++i];
    else { console.error(usage); return 2; }
  }
  if (!component) { console.error(usage); return 2; }
  const report = await check(component);
  if (json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log((report.ok ? 'PASS' : 'FAIL') + '  source structure  ' + report.component);
    console.log('Direct relative imports checked  ' + report.relativeImports);
    for (const line of report.errors) console.log('ERROR  ' + line);
    for (const line of report.warnings) console.log('REVIEW  ' + line);
    console.log(report.limitations[0]);
  }
  return report.ok ? 0 : 1;
}

process.exitCode = await main(process.argv.slice(2));
