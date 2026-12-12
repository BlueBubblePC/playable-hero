'use client';

import { useId, useRef, useState } from 'react';
import styles from './Gallery.module.css';

const fonts = {
  'System sans': 'system-ui, sans-serif',
  Georgia: 'Georgia, "Times New Roman", serif',
  Monospace: 'Consolas, "Liberation Mono", monospace',
};
const sample = 'Make every\nword matter.\n\nA few small changes can change the way a story feels.';
const defaults = { size: 40, width: 30, leading: 1.3, font: 'System sans' as keyof typeof fonts };

export function TypographyPlayground() {
  const id = useId();
  const [text, setText] = useState(sample);
  const [settings, setSettings] = useState(defaults);
  const [copy, setCopy] = useState<'idle' | 'working' | 'failed' | 'copied'>('idle');
  const revision = useRef(0);
  const { font, size, leading, width } = settings;
  const css = [
    '.specimen {', '  margin: 0;', '  width: 100%;', '  white-space: pre-wrap;', '  overflow-wrap: anywhere;',
    '  font-family: ' + fonts[font] + ';', '  font-size: ' + size + 'px;', '  max-width: ' + width + 'ch;',
    '  line-height: ' + leading.toFixed(2) + ';', '}',
  ].join('\n');

  function update(next: typeof settings) {
    revision.current++;
    setSettings(next);
    setCopy('idle');
  }

  async function copyCss() {
    const request = ++revision.current;
    setCopy('working');
    try {
      await navigator.clipboard.writeText(css);
      if (request === revision.current) setCopy('copied');
    } catch {
      if (request === revision.current) setCopy('failed');
    }
  }

  return <section className={styles.root} aria-labelledby={id + '-title'}>
    <header className={styles.head}>
      <h2 id={id + '-title'}>Type playground</h2><span>Live specimen · {font}</span>
    </header>
    <div className={styles.grid}>
      <div className={styles.specimen}>
        <p style={{ fontFamily: fonts[font], fontSize: size, maxWidth: width + 'ch', lineHeight: leading }}>
          {text || 'Your words go here.'}
        </p>
      </div>
      <div className={styles.panel}>
        <label htmlFor={id + '-words'}>Your words</label>
        <textarea id={id + '-words'} value={text} maxLength={1000} rows={4} onChange={event => setText(event.target.value)} />
        <label htmlFor={id + '-font'}>Typeface</label>
        <select id={id + '-font'} value={font} onChange={event => update({ ...settings, font: event.target.value as keyof typeof fonts })}>
          {Object.keys(fonts).map(key => <option key={key}>{key}</option>)}
        </select>
        {([
          ['size', 'Font size', 18, 72, 1, 'px'],
          ['width', 'Max column width', 12, 64, 1, 'ch'],
          ['leading', 'Line height', 1.1, 2, .05, ''],
        ] as const).map(([field, label, min, max, step, unit]) =>
          <div key={field}>
            <div className={styles.row}>
              <label htmlFor={id + field}>{label}</label>
              <output htmlFor={id + field}>{settings[field]} {unit}</output>
            </div>
            <input id={id + field} type="range" min={min} max={max} step={step} value={settings[field]}
              onChange={event => update({ ...settings, [field]: Number(event.target.value) })} />
          </div>)}
        <div className={styles.actions}>
          <button type="button" className={styles.primary} disabled={copy === 'working'} onClick={copyCss}>Copy CSS</button>
          <button type="button" className={styles.reset} onClick={() => { update(defaults); setText(sample); }}>Reset type</button>
        </div>
        <p role="status">{copy === 'failed' ? 'Clipboard unavailable. Copy the CSS below.' : copy === 'copied' ? 'CSS copied.' : ''}</p>
      </div>
    </div>
    <details className={styles.code} open={copy === 'failed' || undefined}>
      <summary>View CSS</summary>
      <pre aria-label="Generated typography CSS" tabIndex={0}>{css}</pre>
    </details>
  </section>;
}
