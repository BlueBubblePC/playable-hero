import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const inputs = { click: [], check: [], uncheck: [], fill: ['value'], select: ['value'], press: ['key'] };
const readers = {
  text: locator => locator.innerText(),
  value: locator => locator.inputValue(),
  checked: locator => locator.isChecked(),
  attribute: (locator, key) => locator.getAttribute(key),
  css: (locator, key) => locator.evaluate((el, prop) => getComputedStyle(el).getPropertyValue(prop), key),
};
const locators = ['role', 'label', 'text', 'testId'];
const nonempty = value => typeof value === 'string' && value.trim().length > 0;

function fields(value, allowed, where) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(where + ' must be an object.');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error(where + ' has unknown field ' + key + '.');
}

function validateScenario(spec) {
  fields(spec, ['steps', 'viewport'], 'Scenario');
  if (spec.viewport !== undefined) {
    fields(spec.viewport, ['width', 'height'], 'Scenario viewport');
    for (const key of ['width', 'height']) {
      const n = spec.viewport[key];
      if (!Number.isInteger(n) || n < 1 || n > 8192) throw new Error('Scenario viewport dimensions must be 1 to 8192 pixels.');
    }
  }
  if (!Array.isArray(spec.steps) || !spec.steps.length) throw new Error('Scenario needs a nonempty steps array.');
  const names = new Set();
  let acted = false;
  for (const [index, step] of spec.steps.entries()) {
    const where = 'Scenario step ' + (index + 1);
    const fail = message => { throw new Error(where + ' ' + message); };
    const action = step?.action;
    const observe = action === 'observe';
    const download = action === 'download';
    if (typeof action !== 'string' || !(observe || download || Object.hasOwn(inputs, action))) fail('has an unsupported action.');
    const args = observe ? ['read', 'expect', 'as', 'property'] : download ? ['filename', 'sha256', 'as'] : inputs[action];
    fields(step, ['action', ...locators, 'name', ...args], where);
    const found = locators.filter(key => Object.hasOwn(step, key));
    if (found.length !== 1 || !nonempty(step[found[0]])) fail('needs one locator using role, label, text or testId.');
    if (step.name !== undefined && (!step.role || !nonempty(step.name))) fail('name requires a role and a nonempty accessible name.');
    if (observe || download) {
      if (!nonempty(step.as) || names.has(step.as) || ['__proto__', 'prototype', 'constructor'].includes(step.as)) fail('needs a unique, valid observation name in as.');
      names.add(step.as);
    }
    if (observe) {
      if (typeof step.read !== 'string' || !Object.hasOwn(readers, step.read)) fail('read must be text, value, checked, css or attribute.');
      if (['css', 'attribute'].includes(step.read) ? !nonempty(step.property) : step.property !== undefined) fail('property is required only for css and attribute.');
      if (typeof step.expect !== (step.read === 'checked' ? 'boolean' : 'string')) fail('must include expect matching the read type.');
    } else {
      acted = true;
      if (download) {
        if (!nonempty(step.filename)) fail('download must specify the expected filename.');
        if (step.sha256 !== undefined && (typeof step.sha256 !== 'string' || !/^[a-f\d]{64}$/i.test(step.sha256))) fail('invalid sha256.');
      } else if (action === 'press' ? !nonempty(step.key) : inputs[action].includes('value') && typeof step.value !== 'string') {
        fail('provide a key for press, or a string value for fill/select.');
      }
    }
  }
  if (!acted || !names.size || spec.steps.findLastIndex(step => step.action === 'observe' || step.action === 'download') <
    spec.steps.findIndex(step => step.action !== 'observe')) throw new Error('Scenario needs an action followed by an observation or a download.');
}

function locate(page, step) {
  if (step.role) return page.getByRole(step.role, step.name ? { name: step.name, exact: true } : {});
  if (step.text) return page.getByText(step.text, { exact: true });
  if (step.label) return page.getByLabel(step.label, { exact: true });
  return page.getByTestId(step.testId);
}

async function downloadOutput(page, locator, step, onMismatch) {
  const [file] = await Promise.all([page.waitForEvent('download'), locator.click()]);
  const stream = await file.createReadStream();
  const digest = createHash('sha256');
  let bytes = 0;
  for await (const chunk of stream) { digest.update(chunk); bytes += chunk.length; }
  const value = { filename: file.suggestedFilename(), bytes, sha256: digest.digest('hex') };
  if (value.filename !== step.filename) onMismatch('Expected filename ' + step.filename + ', received ' + value.filename);
  if (step.sha256 && step.sha256.toLowerCase() !== value.sha256) onMismatch('Downloaded SHA-256 differs from expected, received ' + value.sha256);
  return value;
}

async function observe(page, locator, step, timeoutMs, onMismatch) {
  // Playwright waits for the target. Also retry the actual value during async rendering.
  const deadline = Date.now() + Math.min(4000, timeoutMs * .6);
  let observed = null;
  let visible;
  do {
    // innerText can return the textContent of a hidden element. Never use that
    // value as a user-facing result. Check opacity in addition to layout visibility.
    visible = await locator.isVisible() && await locator.evaluate(element =>
      !element.checkVisibility || element.checkVisibility({opacityProperty:true, visibilityProperty:true}));
    observed = visible ? await readers[step.read](locator, step.property) : null;
    if (observed === step.expect) return observed;
    if (!timeoutMs) break;
    await page.waitForTimeout(50);
  } while (Date.now() < deadline);
  const message = visible ? ' expected ' + JSON.stringify(step.expect) + ', received ' + JSON.stringify(observed) :
    ' did not identify a visible element.';
  onMismatch(step.as + message.slice(0, 1000));
  return observed;
}

async function recheckFinalState(page, spec, outputs, errors) {
  // Earlier observations may have been intentionally superseded by later actions.
  // Re-read only the terminal block. Never repeat actions or trigger another export.
  const start = spec.steps.findLastIndex(step => step.action !== 'observe') + 1;
  for (let index = start; index < spec.steps.length; index++) {
    const step = spec.steps[index];
    const mismatch = message => errors.push('Final check of step ' + (index + 1) + ' failed. ' + message);
    outputs[step.as] = await observe(page, locate(page, step), step, 0, mismatch);
  }
}

async function runSteps(page, spec, timeoutMs, errors) {
  const outputs = {};
  for (const [index, step] of spec.steps.entries()) {
    try {
      const target = locate(page, step);
      const onMismatch = message => errors.push('Scenario step ' + (index + 1) + ' failed. ' + message);
      switch (step.action) {
        case 'observe': outputs[step.as] = await observe(page, target, step, timeoutMs, onMismatch); break;
        case 'download': outputs[step.as] = await downloadOutput(page, target, step, onMismatch); break;
        case 'select': await target.selectOption({ value: step.value }); break;
        case 'press': await target.press(step.key); break;
        case 'fill': await target.fill(step.value); break;
        default: await target[step.action]();
      }
      if (errors.length) break;
    } catch (error) {
      throw new Error('Scenario step ' + (index + 1) + ' (' + step.action + ') failed. ' + error.message, {cause:error});
    }
  }
  return outputs;
}

export async function loadScenario(path, timeoutMs) {
  if (path.endsWith('.json')) {
    const spec = JSON.parse(await readFile(path, 'utf8'));
    validateScenario(spec);
    return {
      viewport: spec.viewport,
      run: (page, { errors }) => runSteps(page, spec, timeoutMs, errors),
      recheck: (page, outputs, errors) => recheckFinalState(page, spec, outputs, errors),
    };
  }
  if (!path.endsWith('.mjs')) throw new Error('Use a .json scenario or trusted .mjs module.');
  const scenario = await import(pathToFileURL(path).href);
  if (typeof scenario.run !== 'function') throw new Error('Scenario must export async run(page, {mode}).');
  return { run: (page, {mode}) => scenario.run(page, {mode}) };
}
