import type { ReactNode } from 'react';
import { Workspace } from '@/Workspace';
export { resetDemoState } from './projects';

export function DemoProvider({ children }: { children: ReactNode }) {
  return <Workspace.Provider value={{ projectId: 'public-project', title: 'Studio Journal', user: 'sample-editor' }}>
    {children}
  </Workspace.Provider>;
}
