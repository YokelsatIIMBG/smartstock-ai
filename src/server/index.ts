// Entry point. Dev: Express + Vite middleware (one process, one port). Prod (--prod): serves dist/.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApp } from './app.ts';
import { JsonFileStore } from './store.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const prod = process.argv.includes('--prod');
const port = Number(process.env.PORT ?? 5180);
const host = process.env.HOST ?? '127.0.0.1';
const dataFile = process.env.SMARTSTOCK_DATA ?? path.join(root, 'server-data', 'store.json');

const store = new JsonFileStore(dataFile);
const app = createApp(store, { csp: prod, storeLabel: process.env.SMARTSTOCK_STORE_LABEL });

if (prod) {
  const dist = path.join(root, 'dist');
  if (!fs.existsSync(path.join(dist, 'index.html'))) {
    console.error('dist/ not found: run "npm run build" first.');
    process.exit(1);
  }
  app.use(express.static(dist, { index: 'index.html' }));
  app.use((_req, res) => res.sendFile(path.join(dist, 'index.html')));
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({ configFile: path.join(root, 'vite.config.ts'), server: { middlewareMode: true }, appType: 'spa' });
  app.use(vite.middlewares);
}

app.listen(port, host, () => {
  console.log(`SmartStock AI (${prod ? 'production build' : 'dev'}) on http://${host}:${port}  data: ${dataFile}  [SIMULATED DATA]`);
});
