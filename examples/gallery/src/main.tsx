import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ImageCompressor } from './ImageCompressor';
import { SearchableLibrary } from './SearchableLibrary';
import { TypographyPlayground } from './TypographyPlayground';
import styles from './Gallery.module.css';

const examples = [
  { key: 'compressor', label: 'Image compressor', Tool: ImageCompressor },
  { key: 'library', label: 'Searchable library', Tool: SearchableLibrary },
  { key: 'type', label: 'Type playground', Tool: TypographyPlayground },
];
const query = new URLSearchParams(location.search);
const current = examples.find(item => item.key === query.get('demo')) ?? examples[0];

function Gallery() {
  if (query.get('embed') === '1') return <current.Tool />;
  return <div className={styles.page}>
    <header className={styles.mast}>
      <a href="./" className={styles.logo}><span aria-hidden="true">▶</span> playable hero</a>
      <span>Optional gallery</span>
    </header>
    <section className={styles.intro}>
      <h1>Less explaining.<br />More <strong>experiencing.</strong></h1>
      <p>Try a product interaction with your own input. These three examples run entirely in your browser.</p>
    </section>
    <nav className={styles.tabs} aria-label="Examples">
      {examples.map((item, index) => <a key={item.key} href={'?demo=' + item.key} aria-current={item === current ? 'page' : undefined}>
        <span>0{index + 1}</span>{item.label}
      </a>)}
    </nav>
    <current.Tool />
    <footer className={styles.bottom}>
      <span>Playable Hero · React examples</span>
      <a href={'?demo=' + current.key + '&embed=1'}>Open standalone ↗</a>
    </footer>
  </div>;
}

createRoot(document.getElementById('app')!).render(<StrictMode><Gallery /></StrictMode>);
