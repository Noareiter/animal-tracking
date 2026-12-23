import fs from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { applyOps } from './src/lib/ops.ts';

// Local stand-in for the hosted database: the whole dataset lives in
// data/db.json (never committed). Only used by `npm run dev`.
function localDb(): Plugin {
  const file = path.resolve(import.meta.dirname, 'data/db.json');
  const read = () => JSON.parse(fs.readFileSync(file, 'utf-8'));
  const write = (db: unknown) => {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 1), 'utf-8');
    fs.renameSync(tmp, file);
  };
  return {
    name: 'local-db',
    configureServer(server) {
      server.middlewares.use('/api/db', (_req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        if (!fs.existsSync(file)) {
          res.statusCode = 404;
          res.end(JSON.stringify({ error: 'data/db.json not found. Run: npm run import' }));
          return;
        }
        res.end(fs.readFileSync(file, 'utf-8'));
      });
      // Changes prepared on this computer (for example by importer/sync_tabs.py),
      // waiting for a signed-in member to review and apply them on the #/apply page.
      const pending = path.resolve(import.meta.dirname, 'data/pending_ops.json');
      server.middlewares.use('/api/pending', (req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        if (!fs.existsSync(pending)) {
          res.statusCode = 404;
          res.end('{"error":"nothing prepared"}');
        } else if (req.method === 'POST') {
          const stamp = new Date().toISOString().replace(/[:.]/g, '-');
          fs.renameSync(pending, pending.replace('.json', `.applied-${stamp}.json`));
          res.end('{"ok":true}');
        } else {
          res.end(fs.readFileSync(pending, 'utf-8'));
        }
      });
      server.middlewares.use('/api/ops', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end();
          return;
        }
        let body = '';
        req.setEncoding('utf-8');
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          try {
            const { ops, user, at } = JSON.parse(body);
            write(applyOps(read(), ops, user, at));
            res.setHeader('Content-Type', 'application/json');
            res.end('{"ok":true}');
          } catch (e) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: String(e) }));
          }
        });
      });
    },
  };
}

export default defineConfig(({ command }) => ({
  // the published site lives under /animal-tracking/ on GitHub Pages
  base: command === 'build' ? '/animal-tracking/' : '/',
  plugins: [react(), localDb()],
  server: { port: 5173, watch: { ignored: ['**/data/**'] } },
}));
