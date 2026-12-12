'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { bytes, decode, delta, encode, sampleImage, type Format } from './codec';
import styles from './Gallery.module.css';

type Request = { file?: File };
type Source = { request: Request; bitmap: ImageBitmap; url: string; file: File };
type Settings = { format: Format; quality: number };
type Encoded = { source: Source; settings: Settings; url: string; blob: Blob };

function describe(error: unknown) {
  return error instanceof Error ? error.message : 'Image processing failed. Try another file.';
}

export function ImageCompressor() {
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [request, setRequest] = useState<Request>({});
  const [settings, setSettings] = useState<Settings>({ format: 'image/webp', quality: 75 });
  const [decoded, setDecoded] = useState<Source>();
  const [encoded, setEncoded] = useState<Encoded>();
  const [loadError, setLoadError] = useState('');
  const [encodeError, setEncodeError] = useState('');
  const [split, setSplit] = useState(50);
  const [drag, setDrag] = useState(false);

  // State identities invalidate visible results immediately, even before effect cleanup.
  const source = decoded?.request === request ? decoded : undefined;
  const result = encoded?.source === source && encoded?.settings === settings ? encoded : undefined;
  const { quality, format } = settings;
  const error = loadError || encodeError;

  useEffect(() => {
    let active = true;
    let bitmap: ImageBitmap | undefined;
    let url: string | undefined;
    setDecoded(undefined);
    setLoadError('');
    void (async () => {
      const file = request.file ?? await sampleImage();
      if (!active) return;
      bitmap = await decode(file);
      if (!active) { bitmap.close(); return; }
      url = URL.createObjectURL(file);
      setDecoded({ request, bitmap, url, file });
    })().catch(reason => { if (active) setLoadError(describe(reason)); });
    return () => {
      active = false;
      bitmap?.close();
      if (url) URL.revokeObjectURL(url);
    };
  }, [request]);

  useEffect(() => {
    setEncoded(undefined);
    setEncodeError('');
    if (!source) return;
    let active = true;
    let url: string | undefined;
    const timer = setTimeout(() => {
      void encode(source.bitmap, format, quality).then(blob => {
        if (!active) return;
        url = URL.createObjectURL(blob);
        setEncoded({ source, settings, url, blob });
      }).catch(reason => { if (active) setEncodeError(describe(reason)); });
    }, 100);
    return () => {
      active = false;
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [source, settings, format, quality]);

  function load(file?: File) {
    setRequest({ file });
    setSplit(50);
    if (!file) setSettings({ format: 'image/webp', quality: 75 });
  }

  const suffix = format === 'image/jpeg' ? '.jpg' : '.webp';
  const outputName = (source?.file.name.replace(/\.[^.]+$/, '') || 'image') + '-compressed' + suffix;
  const picker = <button type="button" className={styles.upload} onClick={() => fileInput.current?.click()}>Upload your image</button>;

  return <section className={styles.root} aria-labelledby={id + '-title'}>
    <header className={styles.head}>
      <h2 id={id + '-title'}>Image compressor</h2>
      <span>Processed on this device</span>
    </header>
    <div className={styles.grid}>
      <div className={styles.imageSide}>
        <div className={styles.image} data-drag={drag}
          onDragOver={event => { event.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={event => {
            event.preventDefault();
            setDrag(false);
            if (event.dataTransfer.files[0]) load(event.dataTransfer.files[0]);
          }}>
          {source ? <img alt="Original image" src={source.url} style={{ clipPath: result ? 'inset(0 ' + (100 - split) + '% 0 0)' : undefined }} />
            : <span>{error ? 'Choose a new image' : 'Preparing preview…'}</span>}
          {result && <>
            <img alt="Compressed image" src={result.url} style={{ clipPath: 'inset(0 0 0 ' + split + '%)' }} />
            <div className={styles.labels}><span>Original</span><span>Compressed</span></div>
            <div className={styles.divider} aria-hidden="true" style={{ left: split + '%' }}><span>↔</span></div>
            <input type="range" aria-label="Image comparison" min={0} max={100} value={split}
              aria-valuetext={split + '% original, ' + (100 - split) + '% compressed'}
              onChange={event => setSplit(Number(event.target.value))} />
          </>}
          {picker}
          <input ref={fileInput} hidden type="file" aria-label="Upload image file" accept="image/jpeg,image/png,image/webp"
            onChange={event => {
              if (event.target.files?.[0]) load(event.target.files[0]);
              event.target.value = '';
            }} />
        </div>
        <div className={styles.meta}>
          <span>{source?.file.name || 'Drop a photo here'}</span>
          {source && <span>{source.bitmap.width} × {source.bitmap.height} px</span>}
        </div>
        <p className={styles.hint}>Drag the divider or press the arrow keys to compare.</p>
      </div>
      <div className={styles.panel}>
        <h3>Find your balance.</h3>
        <div className={styles.row}><label htmlFor={id + '-quality'}>Quality</label><output htmlFor={id + '-quality'}>{quality}%</output></div>
        <input type="range" min={1} max={100} id={id + '-quality'} value={quality}
          onChange={event => setSettings({ ...settings, quality: Number(event.target.value) })} />
        <fieldset className={styles.format}>
          <legend>Output format</legend>
          {(['image/webp', 'image/jpeg'] as const).map(key =>
            <label key={key}><input type="radio" name={id + '-format'} checked={format === key}
              onChange={() => setSettings({ ...settings, format: key })} />{key === 'image/webp' ? 'WebP' : 'JPEG'}</label>)}
        </fieldset>
        <div className={styles.row}><span>Original</span><strong data-testid="original-size" title={source && source.file.size + ' bytes'}>{source ? bytes(source.file.size) : '—'}</strong></div>
        <div className={styles.row}><span>Compressed</span><strong data-testid="compressed-size" title={result && result.blob.size + ' bytes'}>{result ? bytes(result.blob.size) : '—'}</strong></div>
        {error ? <p className={styles.error} role="alert">{error}</p> :
          <p role="status" data-testid="size-change" className={styles.change}>
            {source && result ? delta(source.file.size, result.blob.size) : 'Processing…'}
          </p>}
        <div className={styles.actions}>
          {result ? <a href={result.url} download={outputName} className={styles.primary}>Download image</a>
            : <button type="button" className={styles.primary} disabled>Download image</button>}
          <button type="button" className={styles.reset} onClick={() => load()}>Reset sample</button>
        </div>
        <p className={styles.hint}>JPEG, PNG or WebP up to 20 MiB and 24 MP. Exports one frame without source metadata.{format === 'image/jpeg' && ' JPEG flattens transparency to white.'}</p>
      </div>
    </div>
  </section>;
}
