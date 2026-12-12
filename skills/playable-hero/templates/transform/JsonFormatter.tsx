'use client';

import { useId, useState } from 'react';
import styles from '../PatternDemos.module.css';

const SAMPLE = '{"project":"Playable Hero","interactive":true,"patterns":["transform","explore","adjust"]}';

// Use the parser only to validate the complete syntax. Stringifying its result
// could change large numbers, reorder keys, collapse duplicates or alter escapes.
function prettyJson(input: string, spaces: number) {
  if (input.length > 10_000) throw new Error('Use a JSON sample of 10,000 characters or fewer.');
  if (!input.trim()) throw new Error('Enter a JSON value first.');
  if (/[\uD800-\uDFFF]/u.test(input)) throw new Error('Replace the unpaired surrogate with its JSON escape.');
  try { JSON.parse(input); }
  catch { throw new Error('Enter valid JSON. Check quotes, commas and brackets.'); }

  const tokens = input.match(/"(?:[^"\\]|\\.)*"|[^\s[\]{}:,"]+|[\[\]{}:,]/g)!;
  let output = '';
  let depth = 0;
  const line = () => '\n' + ' '.repeat(depth * spaces);
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token === '{' || token === '[') {
      if (++depth > 100) throw new Error('Use at most 100 levels of nesting.');
      output += token;
      if (tokens[index + 1] !== '}' && tokens[index + 1] !== ']') output += line();
    } else if (token === '}' || token === ']') {
      depth--;
      if (tokens[index - 1] !== '{' && tokens[index - 1] !== '[') output += line();
      output += token;
    } else if (token === ',') output += ',' + line();
    else if (token === ':') output += ': ';
    else output += token;
    if (output.length > 250_000) throw new Error('Reduce nesting or indentation to stay within 250,000 output characters.');
  }
  return output;
}

export function JsonFormatter({ className = '' }: { className?: string }) {
  const id = useId();
  const [input, setInput] = useState(SAMPLE);
  const [indent, setIndent] = useState(2);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');

  function clearOutput() {
    setResult('');
    setError('');
  }
  function format() {
    clearOutput();
    try { setResult(prettyJson(input, indent)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Formatting failed.'); }
  }
  function download() {
    if (!result) return;
    const link = document.createElement('a');
    link.href = 'data:application/json;charset=utf-8,' + encodeURIComponent(result);
    link.download = 'formatted.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  return <section className={styles.root + ' ' + className} aria-labelledby={id + '-title'}>
    <h2 id={id + '-title'}>Make JSON readable</h2>
    <label htmlFor={id + '-input'}>JSON input</label>
    <textarea id={id + '-input'} value={input} spellCheck={false} rows={4}
      aria-invalid={Boolean(error)} aria-describedby={id + '-status'}
      onChange={event => { setInput(event.target.value); clearOutput(); }} />
    <label htmlFor={id + '-spaces'}>Indentation</label>
    <select id={id + '-spaces'} value={indent} onChange={event => { setIndent(Number(event.target.value)); clearOutput(); }}>
      <option value={2}>2 spaces</option><option value={4}>4 spaces</option>
    </select>
    <div className={styles.actions}>
      <button type="button" className={styles.primary} onClick={format}>Format JSON</button>
      <button type="button" disabled={!result} onClick={download}>Download JSON</button>
      <button type="button" onClick={() => { setInput(SAMPLE); setIndent(2); clearOutput(); }}>Reset JSON</button>
    </div>
    <p role="status" id={id + '-status'} className={error ? styles.error : styles.status}>
      {error || (result ? 'Ready to download.' : 'Edit the sample or paste your own JSON.')}
    </p>
    {result && <pre tabIndex={0} className={styles.output} aria-label="Formatted JSON">{result}</pre>}
  </section>;
}
