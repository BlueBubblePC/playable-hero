import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { initial, validTheme } from './src/theme';

// A local test API. State lasts for the lifetime of the source dev server.
function workspaceApi(): Plugin {
  let value = { ...initial };
  return {
    name: 'sample-workspace-api',
    configureServer(server) {
      server.middlewares.use('/api/projects', async (request, response) => {
        if (request.url !== '/public-project') return response.writeHead(404).end();
        if (request.method === 'GET') {
          return response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
            .end(JSON.stringify(value));
        }
        if (request.method !== 'PUT') return response.writeHead(405).end();
        if (request.headers['x-editor'] !== 'sample-editor') return response.writeHead(403).end();
        try {
          let body = '';
          for await (const chunk of request) {
            body += chunk;
            if (body.length > 4096) return response.writeHead(413).end();
          }
          const theme: unknown = JSON.parse(body);
          if (!validTheme(theme)) return response.writeHead(400).end();
          value = { brand: theme.brand, radius: theme.radius };
          response.writeHead(204).end();
        } catch {
          response.writeHead(400).end();
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), workspaceApi()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
});
