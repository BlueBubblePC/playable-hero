import { initial, validTheme, type Theme } from '@/theme';

let saved = { ...initial };
let revision = 0;

export function resetDemoState() {
  revision++;
  saved = { ...initial };
}

function checkProject(projectId: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (projectId !== 'public-project') throw new Error('Could not open this theme.');
}

export async function readTheme(projectId: string, signal: AbortSignal): Promise<Theme> {
  checkProject(projectId, signal);
  return { ...saved };
}

export async function saveTheme(projectId: string, user: string, theme: Theme, signal: AbortSignal) {
  checkProject(projectId, signal);
  if (user !== 'sample-editor' || !validTheme(theme)) throw new Error('Could not save this theme.');
  const request = revision;
  // A short delay lets the independent demo exercise cancellation on restart.
  await new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, 250);
    signal.addEventListener('abort', abort, { once: true });
  });
  signal.throwIfAborted();
  if (request !== revision) throw new DOMException('Demo restarted', 'AbortError');
  saved = { ...theme };
}
