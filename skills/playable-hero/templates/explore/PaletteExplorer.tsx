'use client';

import { useId, useState } from 'react';
import styles from '../PatternDemos.module.css';

const palette = [
  { name: 'Midnight', hex: '#15273A', tags: 'navy dark blue' },
  { name: 'Ocean blue', hex: '#00689D', tags: 'sea cool' },
  { name: 'Forest green', hex: '#237046', tags: 'leaf cool' },
  { name: 'Marigold', hex: '#FFC857', tags: 'yellow gold warm' },
  { name: 'Rose', hex: '#B22A52', tags: 'pink red warm' },
  { name: 'Orchid', hex: '#7C47A5', tags: 'violet purple cool' },
];

export function PaletteExplorer({ className = '' }: { className?: string }) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(palette[0]);
  const terms = query.trim().toLowerCase().split(/\s+/);
  const matches = palette.filter(item => {
    const haystack = [item.name, item.tags, item.hex].join(' ').toLowerCase();
    return terms.every(term => haystack.includes(term));
  });
  const active = matches.includes(selected) ? selected : matches[0];

  return <section className={styles.root + ' ' + className} aria-labelledby={id + '-title'}>
    <h2 id={id + '-title'}>Explore a sample palette</h2>
    <label htmlFor={id + '-query'}>Find a color</label>
    <input type="search" id={id + '-query'} value={query} autoComplete="off"
      placeholder="Search by name, tag or hex code" onChange={event => setQuery(event.target.value)} />
    <p className={styles.status} role="status">
      {!matches.length ? 'No matching colors.' : matches.length + (matches.length === 1 ? ' matching color' : ' matching colors')}
    </p>
    <div className={styles.actions}>
      {matches.map(item => <button type="button" key={item.hex} aria-pressed={item === active}
        onClick={() => setSelected(item)}>
        <span aria-hidden="true" className={styles.dot} style={{ backgroundColor: item.hex }} />
        {item.name}
      </button>)}
    </div>
    <div aria-live="polite">
      {active && <div className={styles.swatch}>
        <div aria-hidden="true" style={{ backgroundColor: active.hex }} />
        <p>{active.name} <code>{active.hex}</code></p>
      </div>}
    </div>
    <button type="button" onClick={() => { setQuery(''); setSelected(palette[0]); }}>Reset palette</button>
  </section>;
}
