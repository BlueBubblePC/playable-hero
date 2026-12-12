import { type Theme, validTheme } from './theme';

export async function readTheme(projectId: string, signal: AbortSignal): Promise<Theme> {
  const response = await fetch('/api/projects/' + encodeURIComponent(projectId), { signal });
  if (!response.ok) throw new Error('Could not open this theme.');
  const theme: unknown = await response.json();
  if (!validTheme(theme)) throw new Error('The saved theme is invalid.');
  return theme;
}

export async function saveTheme(projectId: string, user: string, theme: Theme, signal: AbortSignal): Promise<void> {
  const response = await fetch('/api/projects/' + encodeURIComponent(projectId), {
    method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Editor': user },
    signal, body: JSON.stringify(theme),
  });
  if (!response.ok) throw new Error('Could not save this theme.');
}
