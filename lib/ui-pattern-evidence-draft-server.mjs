import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { ReviewError } from './review.mjs';
import { reviewTiming } from './review-timing.mjs';
import { readRepositoryFile } from './review-store.mjs';
import { EvidenceProgressConflict, readEvidenceProgress, storeEvidenceProgress } from './ui-pattern-evidence-progress.mjs';
import { prepareProspectiveReplacementReview, recordProspectiveReplacement } from './ui-pattern-evidence-supersession.mjs';

export const EVIDENCE_PANEL = `<div><nav id="workspace" aria-label="Review workspace" hidden></nav><h2>Review new pattern evidence</h2>
<p>Match controls by the job they do, how they’re used, and the state or impact they represent. Choose <strong>Yes</strong> for the same use even if it looks different. Styling and possible catalog gaps are separate findings; unclear captures need better proof.</p>
<p id="state" role="status">Loading verified evidence…</p>
<section id="review-bar" aria-label="Draft progress" hidden>
  <div>
    <p id="checkpoint-state" role="status"></p>
    <p id="progress" aria-live="polite"></p>
  </div>
  <div class="review-actions">
    <button type="button" hidden id="save-progress" aria-describedby="checkpoint-state">Save draft</button>
    <button type="button" hidden id="next-unfinished" aria-describedby="progress">Find next unfinished item</button>
    <button type="submit" form="review" hidden id="save" aria-describedby="progress">Record complete evidence draft</button>
  </div>
  <p id="record-result" role="alert"></p>
  <button type="button" hidden id="load-saved">Discard this tab’s edits and load saved draft</button>
</section>
<section id="carried" aria-label="Carried forward automatically"></section>
<section id="replacement-proposals" aria-label="Proposed evidence replacements" hidden></section>
<p id="assessment-overview"></p>
<section id="advisory" aria-label="Advisory findings" hidden></section>
<nav id="filters" aria-label="Filter evidence" hidden>
  <label for="lane">Show</label> <select id="lane"></select>
  <label for="family">Pattern family</label> <select id="family"></select>
  <label for="find">Find a target</label> <input id="find" type="search" placeholder="Text, checkpoint, or observation ID">
  <p id="count" aria-live="polite"></p>
</nav>
<form id="review"><div id="rows"></div></form>
<section id="gaps" aria-label="Evidence gaps"></section>
<dialog id="context-view" aria-labelledby="context-heading">
  <header><h2 id="context-heading">Evidence in context</h2><button id="close-context" type="button">Close context</button></header>
  <div id="context-body"></div>
</dialog>
</div>`;
const index = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Staged evidence decisions</title><link rel="stylesheet" href="/draft.css">
<main>${EVIDENCE_PANEL}</main><script type="module" src="/draft.js"></script></html>`;
// The integrated shadow root inherits Review's theme tokens. Standalone
// Evidence has no parent theme, so use the browser's scheme-aware colors.
const css = `:root{color-scheme:light dark}
body,:host{font:1rem/1.5 system-ui,sans-serif;max-width:72rem;margin:auto;padding:1.5rem;
  background:var(--bg,Canvas);color:var(--text,CanvasText)}
:host{display:block;padding:0}
html{scroll-padding-top:7rem}
[hidden]{display:none!important}a{color:var(--accent,LinkText)}details>summary{cursor:pointer}h1{margin-bottom:.25rem}h2,h3,p{margin:.5rem 0}
nav,#advisory,#review-bar{background:var(--info-bg,Canvas);color:var(--info-text,CanvasText)}
nav{padding:.6rem 1rem;margin:.75rem 0}
#workspace a{margin-right:1rem}
#advisory{margin:.75rem 0;padding:.4rem .8rem;border-left:3px solid var(--accent,LinkText)}
#review-bar{position:sticky;top:0;z-index:2;border:1px solid var(--border,ButtonBorder);border-radius:.4rem;
  display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;column-gap:1rem;padding:.45rem .75rem;margin:.75rem 0}
#review-bar p{margin:.15rem 0}#checkpoint-state:empty,#record-result:empty{margin:0}
#record-result{flex-basis:100%}.review-actions{display:flex;align-items:center;flex-wrap:wrap}
#save-progress:not(:disabled),.tile [aria-pressed="true"]:not(:disabled){
  background:var(--accent,Highlight);color:var(--accent-text,HighlightText);border-color:var(--accent,Highlight)}
.evidence-band{margin:1rem 0}.evidence-band h2{font-size:1.15rem}.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(18rem,100%),1fr));gap:.65rem}
.tile{align-content:start;margin:0;padding:.6rem .75rem;min-width:0}.tile h3,.tile p{margin:.2rem 0}.tile h3{font-size:1rem}
.tile .evidence-preview{min-height:2.4rem;max-width:100%;margin:.25rem 0}.tile canvas{max-height:6rem;width:auto;outline:1px solid var(--muted,CanvasText)}
.tile textarea{width:95%}.tile fieldset{margin:.25rem 0}.tile button{margin-left:0}
.tile .question,.tile .hint{font-size:.875rem}.choice-status{font-weight:600}
.row,#context-view{background:var(--surface,Canvas);color:var(--text,CanvasText);
  border:1px solid var(--border,ButtonBorder);border-radius:.4rem}
#context-view{width:min(65rem,90vw);max-height:85vh}
#context-view header{position:sticky;top:0;background:inherit;display:flex;justify-content:space-between;align-items:center}
#context-view img{max-width:100%;height:auto}#context-view::backdrop{background:rgb(0 0 0 / 55%)}
.row{margin:.75rem 0;padding:.65rem 1rem;overflow-wrap:anywhere}
.row>summary{font-weight:650}.hint{color:var(--muted,CanvasText)}.criterion{border-left:3px solid var(--accent,LinkText);padding-left:.65rem}
.captures{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(26rem,100%),1fr));gap:1rem;margin:.75rem 0}
figure{margin:0;min-width:0}canvas{display:block;max-width:100%;height:auto;outline:2px solid var(--accent,LinkText);outline-offset:1px;margin:.45rem 0}
figcaption{font-size:.875rem;overflow-wrap:anywhere}
select,textarea,button,input{font:inherit;margin:.25rem;background:var(--surface,Field);color:var(--text,FieldText);
  border:1px solid var(--muted,ButtonBorder);border-radius:.25rem}
button{cursor:pointer;padding:.25rem .7rem}
:is(button,select,textarea,input):disabled{background:var(--muted-bg,Field);color:var(--muted,FieldText);cursor:not-allowed;opacity:1}
:is(input,textarea)::placeholder{color:var(--muted,FieldText);opacity:1}
textarea{width:min(90%,40rem);display:block}fieldset{border:0;margin:.75rem 0;padding:0}
:is(button,summary,a,select,textarea,input):focus-visible{outline:2px solid var(--focus,LinkText);outline-offset:3px}`;
const scriptUrl = new URL('./review-app/staged-evidence.js', import.meta.url);
export const EVIDENCE_PREFIX = '/api/review-evidence/';
export const EVIDENCE_SCRIPT = '/review-evidence.js';
export const EVIDENCE_STYLES = css;

// Both entry points use this handler, after their own session authorization.
export function evidenceDraftHandler({ root, path, plan, reload, workspaceUrl, workingScope }) {
  return async (req, res, url, route, origin) => {
    try {
      if (req.method === 'GET' && route === 'draft') {
        const timing = reviewTiming();
        const proposal = plan.replacementProposal?.metadata;
        // The prospective read independently inspects the freshly rebuilt
        // proposal before checking any receipts. Do that expensive proof once
        // here. All writes still use a full reload and validate their binding.
        const current = proposal ? timing.span('stage-rebuild', () =>
          reload({ inspectProposal: !plan.replacementAuthority })) : plan;
        if (proposal && (current.bindingHash !== plan.bindingHash ||
            Boolean(current.replacementAuthority) !== Boolean(plan.replacementAuthority))) {
          throw new ReviewError('Replacement proposal or bound evidence changed after opening; reopen the staged inspection');
        }
        const replacementReview = current.replacementAuthority &&
          timing.span('replacement-review', () => prepareProspectiveReplacementReview(current.replacementAuthority));
        if (proposal && (replacementReview?.proposalHash ?? current.replacementProposal?.metadata.proposalHash) !== proposal.proposalHash) {
          throw new ReviewError('Replacement proposal or bound evidence changed after opening; reopen the staged inspection');
        }
        const { saved, checkpoint } = timing.span('draft-progress', () => {
          const saved = Boolean(readRepositoryFile(root, path, 'UI-pattern evidence draft receipt'));
          return { saved, checkpoint: saved ? null : readEvidenceProgress(root, path, plan) };
        });
        return json(res, 200, {
          rows: plan.rows, unresolved: plan.unresolved, bindingHash: plan.bindingHash,
          presentation: plan.presentation, carried: plan.carried ?? [],
          previousBindingHash: plan.carried?.length ? plan.legacy?.bindingHash : undefined,
          ...(plan.preNotification ? { previousCarryBindingHash: plan.preNotification.bindingHash } : {}),
          revision: plan.binding.savedReview.revision,
          ...(workspaceUrl ? { workspaceUrl } : {}),
          ...(workingScope ? { workingScope } : {}),
          ...(proposal ? { replacementProposal: proposal } : {}),
          ...(replacementReview ? { replacementReview } : {}),
          saved,
          checkpoint,
        }, timing);
      }
      if (req.method === 'GET' && route === 'image') {
        const side = url.searchParams.get('side');
        const id = url.searchParams.get('id');
        const proposal = url.searchParams.get('proposal');
        if (proposal !== null) {
          if (plan.replacementProposal?.metadata.proposalHash !== proposal) {
            throw new ReviewError('Replacement proposal image does not match the opened proposal');
          }
          const { asset, bytes } = plan.replacementProposal.image(id, side);
          return send(res, 200, bytes, asset.mediaType);
        }
        if (!['previous', 'current'].includes(side)) return send(res, 400, 'Invalid image side');
        const { asset, bytes } = plan.image(id, side);
        return send(res, 200, bytes, asset.mediaType);
      }
      if (req.method === 'GET' && route === 'advisory-findings' && plan.presentation?.advisory) {
        return json(res, 200, plan.presentation.advisory);
      }
      if (req.method === 'POST' && ['draft', 'draft/progress', 'draft/replacement'].includes(route)) {
        if (req.headers.origin !== origin || !req.headers['content-type']?.startsWith('application/json')) {
          return send(res, 403, 'Expected a same-origin draft submission');
        }
        req.setEncoding('utf8');
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (Buffer.byteLength(body) > 256 * 1024) return send(res, 413, 'Draft is too large');
        }
        const submitted = JSON.parse(body);
        const current = reload();
        if (current.bindingHash !== plan.bindingHash) throw new ReviewError('Evidence or saved authority changed after opening; no decisions written');
        if (route === 'draft/replacement') {
          if (!plan.replacementAuthority || !current.replacementAuthority ||
              plan.replacementProposal.metadata.proposalHash !== current.replacementProposal?.metadata.proposalHash) {
            throw new ReviewError('No matching prospective replacement policy is enabled for this stage');
          }
          return json(res, 201, { record: recordProspectiveReplacement(current.replacementAuthority, submitted) });
        }
        if (readRepositoryFile(root, path, 'UI-pattern evidence draft receipt')) {
          return json(res, 409, { code: 'already-recorded', error: 'The complete evidence draft was already recorded.' });
        }
        const complete = route === 'draft';
        const result = storeEvidenceProgress(root, path, current, submitted, { complete });
        return complete ? json(res, 201, { saved: true, draft: path }) : json(res, 200, { checkpoint: result });
      }
      return send(res, 404, 'Not found');
    } catch (error) {
      return json(res, 409, {
        ...(error instanceof EvidenceProgressConflict ? { code: 'draft-conflict' } : {}),
        error: error.message,
      });
    }
  };
}

export async function serveUiPatternEvidenceDraft({ root, path, plan, reload, workspaceUrl, port = 0 }) {
  if (workspaceUrl && !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/#token=[a-f0-9]{64}(?:&tab=ui-patterns)?$/.test(workspaceUrl)) {
    throw new ReviewError('Review workspace must be an explicit private loopback session');
  }
  const token = randomBytes(32).toString('hex');
  const expected = Buffer.from(token);
  const script = readFileSync(scriptUrl);
  const handle = evidenceDraftHandler({ root, path, plan, reload, workspaceUrl });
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
      if (url.pathname.startsWith('/api/')) return await handle(req, res, url, url.pathname.slice(5), origin);
      return send(res, 404, 'Not found');
    } catch (error) {
      return json(res, 409, {
        ...(error instanceof EvidenceProgressConflict ? { code: 'draft-conflict' } : {}),
        error: error.message,
      });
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

function json(res, status, value, timing) {
  const body = timing ? timing.span('json', () => JSON.stringify(value)) : JSON.stringify(value);
  return send(res, status, body, 'application/json; charset=utf-8', timing);
}

function send(res, status, body, type = 'text/plain; charset=utf-8', timing) {
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    ...(timing ? { 'Server-Timing': timing.header() } : {}),
  });
  return res.end(body);
}
