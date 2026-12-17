import { defineConfig } from 'vite';
import { env } from 'node:process';

const repository = env.GITHUB_REPOSITORY?.split('/')[1];
const base = repository && !repository.endsWith('.github.io') ? `/${repository}/` : '/';

export default defineConfig({
  base,
  build: {
    rollupOptions: {
      input: ['index.html', 'export-local-data.html'],
    },
  },
});
