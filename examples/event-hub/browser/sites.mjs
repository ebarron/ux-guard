import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

export const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const EVENTS_ROUTE = '/clubs/demo/events';
export const WIREFRAME_PATH = '/wireframe/events.html';
export const ARCHIVE_ROUTE = `${EVENTS_ROUTE}/archive`;
const DESTINATIONS = { '/clubs/demo': 'Demo club', [ARCHIVE_ROUTE]: 'Past events' };
const HTML = 'text/html; charset=utf-8';
const JS = 'text/javascript; charset=utf-8';

export async function serveFiles(files, port = 0) {
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = files.get(path);
    if (!file) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-store' }).end(file.source);
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

export async function serveWireframe(port) {
  const files = new Map([
    [WIREFRAME_PATH, { type: HTML, source: await readFile(new URL('../wireframe/events.html', import.meta.url)) }],
    ['/wireframe/events.js', { type: JS, source: await readFile(new URL('../wireframe/events.js', import.meta.url)) }],
  ]);
  for (const [path, title] of Object.entries(DESTINATIONS)) {
    files.set(path, { type: HTML, source: `<!doctype html><meta charset="utf-8"><h1>${title}</h1>` });
  }
  return serveFiles(files, port);
}

export async function serveReact() {
  const { output } = await build({ root: ROOT, configFile: false, logLevel: 'error', build: { write: false } });
  const files = new Map();
  for (const asset of output) {
    const type = asset.fileName.endsWith('.html') ? HTML
      : asset.fileName.endsWith('.css') ? 'text/css; charset=utf-8' : JS;
    files.set(`/${asset.fileName}`, { type, source: asset.type === 'asset' ? asset.source : asset.code });
  }
  for (const path of [EVENTS_ROUTE, ...Object.keys(DESTINATIONS)]) files.set(path, files.get('/index.html'));
  return serveFiles(files);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { origin } = await serveWireframe(4174);
  console.log(`Standalone wireframe: ${origin}${WIREFRAME_PATH}`);
}
