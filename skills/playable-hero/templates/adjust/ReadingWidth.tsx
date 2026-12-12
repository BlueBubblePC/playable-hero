'use client';

import { useId, useState } from 'react';
import styles from '../PatternDemos.module.css';

const TEXT = 'Small changes in line length affect how a paragraph wraps. Narrow this column, then try a passage of your own to compare the line breaks.';
const WIDTH = 54;

export function ReadingWidth({ className = '' }: { className?: string }) {
  const id = useId();
  const [text, setText] = useState(TEXT);
  const [width, setWidth] = useState(WIDTH);

  return <section className={styles.root + ' ' + className} aria-labelledby={id + '-title'}>
    <h2 id={id + '-title'}>Try a different line length</h2>
    <label htmlFor={id + '-input'}>Reading text</label>
    <textarea rows={3} id={id + '-input'} value={text} maxLength={2000} onChange={event => setText(event.target.value)} />
    <label htmlFor={id + '-width'}>Column width</label>
    <output htmlFor={id + '-width'}>{width} ch maximum</output>
    <input type="range" min={18} max={80} id={id + '-width'} value={width}
      aria-describedby={id + '-hint'} onChange={event => setWidth(Number(event.target.value))} />
    <p id={id + '-hint'} className={styles.status}>The column also fits the available space.</p>
    <div className={styles.preview}>
      <div role="region" aria-label="Reading preview" className={styles.column}
        style={{ maxWidth: width + 'ch' }}>{text || 'Enter some text to preview it here.'}</div>
    </div>
    <button type="button" onClick={() => { setText(TEXT); setWidth(WIDTH); }}>Reset reading</button>
  </section>;
}
