import { createContext, useContext } from 'react';

type Identity = { user: string; projectId: string; title: string };
export const Workspace = createContext<Identity | null>(null);

export function useProject() {
  const project = useContext(Workspace);
  if (!project) throw new Error('ThemeEditor needs workspace identity and a project route.');
  return project;
}
