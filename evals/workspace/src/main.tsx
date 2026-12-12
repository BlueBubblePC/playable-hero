import { createRoot } from 'react-dom/client';
import { ThemeEditor } from '@/features/ThemeEditor';
import { Workspace } from '@/Workspace';

if (location.pathname === '/') history.replaceState(null, '', '/projects/public-project/editor');
const projectId = location.pathname.match(/^\/projects\/([^/]+)\/editor\/?$/)?.[1];
createRoot(document.getElementById('app')!).render(
  projectId
    ? <Workspace.Provider value={{ projectId, title: 'Studio Journal', user: 'sample-editor' }}>
        <ThemeEditor />
      </Workspace.Provider>
    : <a href="/projects/public-project/editor">Open the sample workspace</a>,
);
