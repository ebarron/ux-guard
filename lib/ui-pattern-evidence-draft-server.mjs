import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { ReviewError } from './review.mjs';
import { readRepositoryFile } from './review-store.mjs';
import { writeUiPatternEvidenceReceipt } from './ui-pattern-evidence-draft.mjs';

const index = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Staged evidence decisions</title><link rel="stylesheet" href="/draft.css">
<main><h1>Review only changed evidence</h1>
<p>Choices are recorded as a separate draft. The saved pattern review, use cases, and enforcement stay unchanged.</p>
<p id="state" role="status">Loading verified evidence…</p>
<form id="review"><div id="rows"></div><button hidden id="save">Record evidence decisions</button></form>
</main><script src="/draft.js" defer></script></html>`;
const css = `body{font:1rem/1.5 system-ui,sans-serif;max-width:75rem;margin:auto;padding:1.5rem;color:#17233a}
fieldset{margin:1rem 0;padding:1rem;border:1px solid #718096}figure{display:inline-block;margin:.5rem;max-width:min(100%,32rem)}
img{max-width:100%;height:auto}select,textarea,button{font:inherit;margin:.25rem}textarea{width:min(90%,40rem);display:block}`;
const script = readFileSync(new URL('./review-app/staged-evidence.js', import.meta.url));

export async function serveUiPatternEvidenceDraft({ root, path, plan, reload, port = 0 }) {
  const token = randomBytes(32).toString('hex');
  const expected = Buffer.from(token);
  let origin;
  const server = createServer(async (req, res) => {
    try {
      if (req.headers.host !== new URL(origin).host ||
          (req.headers.origin && req.headers.origin !== origin) ||
          req.headers['sec-fetch-site'] === 'cross-site') return send(res, 403, 'Forbidden');
      const url = new URL(req.url, origin);
      if (req.method === 'GET') {
        if (url.pathname === '/') return send(res, 200, index, 'text/html; charset=utf-8');
        if (url.pathname === '/draft.css') return send(res, 200, css, 'text/css; charset=utf-8');
        if (url.pathname === '/draft.js') return send(res, 200, script, 'text/javascript; charset=utf-8');
      }
      const supplied = Buffer.from(req.headers['x-ux-guard-token'] ?? url.searchParams.get('token') ?? '');
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        return send(res, 403, 'Forbidden');
      }
      if (req.method === 'GET' && url.pathname === '/api/draft') {
        return json(res, 200, {
          rows: plan.rows, unresolved: plan.unresolved, bindingHash: plan.bindingHash,
          revision: plan.binding.savedReview.revision,
          saved: Boolean(readRepositoryFile(root, path, 'UI-pattern evidence draft receipt')),
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/image') {
        const side = url.searchParams.get('side');
        if (!['previous', 'current'].includes(side)) return send(res, 400, 'Invalid image side');
        const { asset, bytes } = plan.image(url.searchParams.get('id'), side);
        return send(res, 200, bytes, asset.mediaType);
      }
      if (req.method === 'POST' && url.pathname === '/api/draft') {
        if (req.headers.origin !== origin || !req.headers['content-type']?.startsWith('application/json')) {
          return send(res, 403, 'Expected a same-origin draft submission');
        }
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (Buffer.byteLength(body) > 256 * 1024) return send(res, 413, 'Draft is too large');
        }
        const submitted = JSON.parse(body);
        const current = reload();
        if (current.bindingHash !== plan.bindingHash) throw new ReviewError('Evidence or saved authority changed after opening; no decisions written');
        writeUiPatternEvidenceReceipt(root, path, current, submitted);
        return json(res, 201, { saved: true, draft: path });
      }
      return send(res, 404, 'Not found');
    } catch (error) {
      return json(res, 409, { error: error.message });
    }
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  await new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', ok);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  const closed = new Promise((ok) => server.once('close', ok));
  return { url: `${origin}/#token=${token}`, closed, close: () => server.close() };
}

function json(res, status, value) {
  return send(res, status, JSON.stringify(value), 'application/json; charset=utf-8');
}

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
  });
  return res.end(body);
}
