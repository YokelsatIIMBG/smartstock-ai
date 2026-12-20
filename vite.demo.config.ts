// Browser-only demo build (npm run build:demo → dist-demo/). The real API handlers in src/server/app.ts run
// in the page: 'express' is swapped for src/demo/mini-express.ts and the file store for src/demo/browser-store.ts.
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const demo = (f: string) => fileURLToPath(new URL(`./src/demo/${f}`, import.meta.url));

const swap: Plugin = {
  name: 'smartstock-demo-swap',
  enforce: 'pre',
  resolveId(source, importer) {
    if (source === 'express') return demo('mini-express.ts');
    if (source === './store.ts' && importer && /[\\/]server[\\/]app\.ts$/.test(importer)) return demo('browser-store.ts');
    return null;
  },
};

export default defineConfig({
  root: 'src/demo',
  base: './',
  plugins: [swap, react()],
  build: { outDir: '../../dist-demo', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 2500 },
});
