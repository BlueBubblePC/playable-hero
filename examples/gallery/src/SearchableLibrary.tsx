'use client';

import { useId, useState } from 'react';
import styles from './Gallery.module.css';

const entries = [
  ['Command menu', 'Navigation', 'Open a tool with a keyboard shortcut.', 'Display the shortcut next to the trigger. Restore focus when the menu closes.'],
  ['Breadcrumbs', 'Navigation', 'Show the path to the current location.', 'Link each parent and mark the current page with aria-current.'],
  ['Jump links', 'Navigation', 'Move between sections on a long page.', 'Link to named sections and leave room for fixed headers.'],
  ['Previous and next', 'Navigation', 'Browse a sequence on mobile.', 'Name the destination and preserve the order when filters change.'],
  ['Image upload', 'Input', 'Choose an image file from your device.', 'Expose a native file picker, check dimensions and show recoverable errors.'],
  ['Drop zone', 'Input', 'Drop an image or a document into a target.', 'Support keyboard selection and display accepted formats before a drop.'],
  ['Combobox', 'Input', 'Filter a long list of choices.', 'Keep the typed query visible and announce the active option.'],
  ['Range slider', 'Input', 'Adjust a value with the keyboard or pointer.', 'Show the current value with its unit and update the preview immediately.'],
  ['Inline errors', 'Feedback', 'Explain how to correct a field.', 'Connect the message with aria-describedby and preserve the entered value.'],
  ['Before and after', 'Feedback', 'Compare an image at the same scale.', 'Align both frames and make the divider keyboard accessible.'],
  ['Undo', 'Feedback', 'Recover the previous state.', 'Keep a snapshot until the action is committed and announce the reversal.'],
  ['Empty results', 'Feedback', 'Help visitors recover from a search.', 'Offer to clear applied filters without leaving the current screen.'],
] as const;
type Category = 'All' | typeof entries[number][1];

export function SearchableLibrary() {
  const id = useId();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<Category>('All');
  const [chosen, setChosen] = useState('');
  const parts = query.toLowerCase().trim().split(/\s+/);
  const results = entries.filter(item => (category === 'All' || category === item[1]) &&
    parts.every(term => item.join(' ').toLowerCase().includes(term)));
  const active = results.find(item => item[0] === chosen) ?? results[0];

  function reset() { setQuery(''); setCategory('All'); setChosen(''); }

  return <section className={styles.root} aria-labelledby={id + '-title'}>
    <header className={styles.head}>
      <h2 id={id + '-title'}>Searchable library</h2>
      <span>Local search · {entries.length} UI patterns</span>
    </header>
    <div className={styles.grid}>
      <div className={styles.browse}>
        <label htmlFor={id + '-query'}>Search patterns</label>
        <input type="search" id={id + '-query'} value={query} placeholder="Try image, keyboard or mobile"
          onChange={event => { setQuery(event.target.value); setChosen(''); }} />
        <div role="group" aria-label="Pattern category" className={styles.filters}>
          {(['All', 'Navigation', 'Input', 'Feedback'] as const).map(key =>
            <button type="button" key={key} aria-pressed={key === category}
              onClick={() => { setCategory(key); setChosen(''); }}>{key}</button>)}
        </div>
        <p role="status">{results.length} {results.length === 1 ? 'pattern' : 'patterns'}</p>
        {results.length > 0 ? <ul className={styles.results} aria-label="Matching patterns">
          {results.map(item => <li key={item[0]}>
            <button type="button" aria-pressed={active === item} onClick={() => setChosen(item[0])}>
              <strong>{item[0]}</strong><span>{item[2]}</span>
            </button>
          </li>)}
        </ul> : <>
          <h3>No patterns found.</h3>
          <button type="button" className={styles.reset} onClick={reset}>Show all patterns</button>
        </>}
      </div>
      <aside className={styles.panel} aria-label="Selected pattern">
        {active ? <>
          <span>{active[1]}</span>
          <h3>{active[0]}</h3>
          <p>{active[2]}</p>
          <strong>How to implement it</strong>
          <p>{active[3]}</p>
        </> : <p>Nothing selected</p>}
        <button type="button" className={styles.reset} onClick={reset}>Reset library</button>
      </aside>
    </div>
  </section>;
}
