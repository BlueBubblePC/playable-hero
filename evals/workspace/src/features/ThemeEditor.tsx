import { useEffect, useId, useRef, useState } from 'react';
import { useProject } from '@/Workspace';
import { readTheme, saveTheme } from '@/projects';
import { exportCss, hexColor, initial, textOn, type Theme } from '@/theme';
import styles from './ThemeEditor.module.css';

export function ThemeEditor() {
  const { projectId, title, user } = useProject();
  const id = useId();
  const [theme, setTheme] = useState({ ...initial });
  const [input, setInput] = useState(initial.brand);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    const task = new AbortController();
    setLoaded(false);
    setError('');
    setSaving(false);
    setStatus('');
    void readTheme(projectId, task.signal).then(next => {
      if (task.signal.aborted) return;
      setTheme(next);
      setInput(next.brand);
      setLoaded(true);
    }).catch(() => {
      if (!task.signal.aborted) setError('Could not open this theme.');
    });
    return () => { task.abort(); pending.current?.abort(); };
  }, [projectId]);

  function update(next: Theme, draft = next.brand) {
    pending.current?.abort();
    setTheme(next);
    setInput(draft);
    setSaving(false);
    setError('');
    setStatus('');
  }

  const valid = hexColor.test(input);
  const { color, contrast } = textOn(theme.brand);

  async function save() {
    if (!valid || saving) return;
    const task = new AbortController();
    pending.current = task;
    setSaving(true);
    setStatus('');
    setError('');
    try {
      await saveTheme(projectId, user, theme, task.signal);
      if (!task.signal.aborted) setStatus('Saved');
    } catch {
      if (!task.signal.aborted) setError('Could not save this theme.');
    } finally {
      if (!task.signal.aborted) setSaving(false);
    }
  }

  function download() {
    if (!valid) return;
    const link = document.createElement('a');
    link.href = 'data:text/css;charset=utf-8,' + encodeURIComponent(exportCss(theme));
    link.download = 'theme.css';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  return <section className={styles.root} aria-labelledby={id + '-title'}>
    <header className={styles.header}>
      <h1 id={id + '-title'}>Theme editor</h1>
      <span>{title}</span>
    </header>
    {!loaded && !error && <p role="status">Loading theme…</p>}
    {loaded && <div className={styles.body}>
      <article className={styles.cover} data-testid="preview" style={{ backgroundColor: theme.brand, color, borderRadius: theme.radius }}>
        <div><span>{title}</span><span>Vol. 12</span></div>
        <h2>Letters<br />on light</h2>
        <div><span>Field notes</span><span>Winter edition</span></div>
      </article>
      <div className={styles.panel}>
        <h2>Cover style</h2>
        <label htmlFor={id + '-color'}>Brand color</label>
        <div className={styles.color}>
          <input aria-label="Choose brand color" type="color" value={theme.brand}
            onChange={event => update({ ...theme, brand: event.target.value })} />
          <input id={id + '-color'} type="text" spellCheck={false} maxLength={7} value={input}
            aria-invalid={!valid} aria-describedby={!valid ? id + '-error' : undefined}
            onChange={event => {
              const draft = event.target.value;
              update(hexColor.test(draft) ? { ...theme, brand: draft.toLowerCase() } : theme, draft);
            }} />
        </div>
        {!valid && <p id={id + '-error'} role="alert" data-testid="invalid">Enter a six-digit hex color.</p>}
        <div className={styles.row}>
          <label htmlFor={id + '-radius'}>Corner radius</label>
          <output htmlFor={id + '-radius'}>{theme.radius} px</output>
        </div>
        <input id={id + '-radius'} type="range" min={0} max={28} value={theme.radius}
          onChange={event => update({ ...theme, radius: Number(event.target.value) }, input)} />
        <div className={styles.row}>
          <span>Text contrast</span>
          <strong data-testid="contrast">{contrast.toFixed(2)}:1</strong>
        </div>
        <div className={styles.actions}>
          <button type="button" onClick={save} disabled={!valid || saving}>{saving ? 'Saving…' : 'Save'}</button>
          <button type="button" onClick={download} disabled={!valid}>Export</button>
        </div>
        <div className={styles.row}>
          <button type="button" className={styles.reset} onClick={() => update({ ...initial })}>Reset theme</button>
          <span role="status" data-testid="result">{status}</span>
        </div>
      </div>
    </div>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
