import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { resolveRepositoryPath } from './config.mjs';
import {
  REVIEW_SOURCE_ROOT,
  captureReviewSource,
  servedReviewBuild,
} from './review-build.mjs';
import { reviewTiming } from './review-timing.mjs';
import { auditReadFlight } from './review-audit-flight.mjs';
import {
  renderReviewAuditMarkdown,
  reviewAuditMarkdownBodyHash,
} from './review-audit.mjs';
import { sha256 } from './run-contract.mjs';
import { ConfigError } from './yaml.mjs';
import { ReviewError } from './review.mjs';
import {
  ReviewConflictError,
  activationCommand,
  evaluateReview,
  parseReviewDraft,
  readRepositoryFile,
  refreshContext,
  saveReview,
} from './review-store.mjs';
import {
  evaluateReviewRerunMarker,
  reviewRerunMarkerPath,
} from './review-rerun.mjs';
import {
  evaluateUiPatternContext,
  readUiPatternVisualAsset,
  readUiPatternVisualContent,
  refreshUiPatternContext,
  saveUiPatternReview,
  uiPatternQuietQualification,
  uiPatternSupportingCaptureVerifier,
} from './ui-pattern-store.mjs';
import {
  createUiPatternReviewPayloadCandidate,
  uiPatternUseCaseRelevance,
} from './ui-patterns.mjs';
import { INLINE_UTILITY_PATTERN } from './ui-pattern-utility-review.mjs';
import { EVIDENCE_PANEL, EVIDENCE_PREFIX, EVIDENCE_SCRIPT, EVIDENCE_STYLES, evidenceDraftHandler } from './ui-pattern-evidence-draft-server.mjs';

export const LOOPBACK_HOST = '127.0.0.1';
export const AUDIT_RERUN_CONTEXT_PREFIX =
  'UX_GUARD_AUDIT_RERUN_CONTEXT_V1 ';
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const ASSETS = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/evidence-groups.js': ['evidence-groups.js', 'text/javascript; charset=utf-8'],
  '/proof-retirement.js': ['proof-retirement.js', 'text/javascript; charset=utf-8'],
  '/app.css': ['app.css', 'text/css; charset=utf-8'],
};
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; " +
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Cache-Control': 'no-store',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

// startReviewServer serves the review app on the loopback interface only.
// Every API call needs the per-session token, a loopback Host header, and a
// same-origin request, which blocks other local sites and DNS rebinding.
export async function startReviewServer(
  context,
  {
    port = 0,
    token = randomBytes(32).toString('hex'),
    log = () => {},
    audit = null,
    rerunAuthority = null,
    commandObservations = [],
    rerunMarkerPath = reviewRerunMarkerPath(context.reviewPath),
    sourceMode = 'immutable',
    build = null,
    stagedEvidence = null,
  } = {},
) {
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) {
    throw new ConfigError('--port must be an integer from 0 to 65535');
  }
  if (!/^[0-9a-f]{64}$/.test(token)) {
    throw new ConfigError(
      'review session token must be 32 random bytes encoded as 64 lowercase hexadecimal characters',
    );
  }
  const stage = stagedEvidence ? bindEvidenceWorkspace(context, stagedEvidence) : null;
  const source = build === null ? captureReviewSource() : null;
  const currentBuild =
    build ??
    servedReviewBuild({
      mode: sourceMode,
      snapshot: source.snapshot,
    });
  const assets = Object.fromEntries(
    Object.entries(stage ? { ...ASSETS, [EVIDENCE_SCRIPT]: ['staged-evidence.js', 'text/javascript; charset=utf-8'] } : ASSETS)
      .map(([path, [file, type]]) => [
      path,
      {
        type,
        body:
          source?.bodies.get(
            join(REVIEW_SOURCE_ROOT, 'lib', 'review-app', file),
          ) ??
          readFileSync(new URL(`./review-app/${file}`, import.meta.url)),
      },
    ]),
  );
  if (stage) {
    assets['/'].body = Buffer.from(assets['/'].body.toString().replace('<!-- UX_GUARD_EVIDENCE_PANEL -->',
      `<template id="evidence-panel-template">${EVIDENCE_PANEL}</template>`));
    assets['/review-evidence.css'] = { type: 'text/css; charset=utf-8', body: Buffer.from(EVIDENCE_STYLES) };
  }
  const expectedToken = Buffer.from(token, 'utf8');
  let origin = '';
  let allowedHosts = new Set();
  let allowedOrigins = new Set();
  let auditWriteVersion = 0;
  let auditWrites = 0;
  const auditFlight = audit && auditReadFlight(verifyAudit);
  let resolveClosed;
  const closed = new Promise((resolve) => {
    resolveClosed = resolve;
  });

  const server = createServer(async (request, response) => {
    try {
      await handle(request, response);
    } catch (error) {
      if (error instanceof ReviewConflictError) send(response, 409, { error: error.message });
      else if (error instanceof ReviewError) send(response, 400, { error: error.message });
      else if (error instanceof ConfigError) send(response, 400, { error: error.message });
      else if (error instanceof RequestError) send(response, error.status, { error: error.message });
      else {
        log(`ux-guard review: internal error: ${error?.message ?? error}`);
        send(response, 500, { error: 'internal error; see the terminal running ux-guard review' });
      }
    }
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  server.on('close', () => {
    auditFlight?.close();
    resolveClosed();
  });

  function beginAuditWrite() {
    auditWriteVersion++;
    auditWrites++;
    return () => { auditWrites--; };
  }

  async function handle(request, response) {
    if (!allowedHosts.has(request.headers.host ?? '')) {
      throw new RequestError(403, 'requests must use the loopback review address');
    }
    const requestUrl = new URL(request.url ?? '/', origin);
    const { pathname } = requestUrl;
    const asset = assets[pathname];
    if (asset) {
      if (request.method !== 'GET' && request.method !== 'HEAD') throw new RequestError(405, 'method not allowed');
      response.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': asset.type,
        'Content-Length': asset.body.length,
        'X-UX-Guard-Build': currentBuild.fingerprint,
      });
      response.end(request.method === 'HEAD' ? undefined : asset.body);
      return;
    }
    if (!pathname.startsWith('/api/')) throw new RequestError(404, 'not found');
    if (pathname.startsWith(EVIDENCE_PREFIX)) {
      if (!stage) throw new RequestError(404, 'no staged evidence is configured');
      const route = pathname.slice(EVIDENCE_PREFIX.length);
      const mediaToken = request.method === 'GET' && ['image', 'advisory-findings'].includes(route)
        ? requestUrl.searchParams.get('token') : null;
      authorize(request, mediaToken);
      const requestHostOrigin = `http://${request.headers.host}`;
      const finish = request.method === 'POST' ? beginAuditWrite() : null;
      try {
        await stage(request, response, requestUrl, route, requestHostOrigin);
      } finally {
        finish?.();
      }
      return;
    }
    if (
      pathname.startsWith('/api/pattern-visual-content/') ||
      pathname.startsWith('/api/pattern-visual/')
    ) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        throw new RequestError(405, 'method not allowed');
      }
      authorize(request, requestUrl.searchParams.get('token'));
      if (!context.uiPatterns) {
        throw new RequestError(409, 'UI-pattern review is not configured');
      }
      const byContent =
        pathname.startsWith('/api/pattern-visual-content/');
      const prefix = byContent
        ? '/api/pattern-visual-content/'
        : '/api/pattern-visual/';
      const encodedReference = pathname.slice(prefix.length);
      let reference;
      try {
        reference = decodeURIComponent(encodedReference);
      } catch {
        throw new RequestError(
          400,
          byContent
            ? 'UI-pattern visual content SHA-256 is invalid'
            : 'UI-pattern visual asset ID is invalid',
        );
      }
      const visual = byContent
        ? readUiPatternVisualContent(context.uiPatterns, reference)
        : readUiPatternVisualAsset(context.uiPatterns, reference);
      response.writeHead(200, {
        ...SECURITY_HEADERS,
        'Cache-Control': 'private, max-age=31536000, immutable',
        'Content-Type': visual.asset.mediaType,
        'Content-Length': visual.bytes.length,
        ETag: `"${visual.asset.sha256}"`,
      });
      response.end(request.method === 'HEAD' ? undefined : visual.bytes);
      return;
    }
    authorize(request);
    if (pathname === '/api/build' && request.method === 'GET') {
      send(response, 200, { build: currentBuild });
      return;
    }
    if (pathname === '/api/state' && request.method === 'GET') {
      const timing = reviewTiming();
      timing.span('review-refresh', () => refreshContext(context));
      const status = timing.span('rerun-handoff', reviewAuditStatus);
      const state = timing.span('review-evaluation', () => evaluateReview(context));
      send(response, 200, payload(state, status, timing), timing);
      return;
    }
    if (pathname === '/api/audit') {
      if (request.method !== 'GET') throw new RequestError(405, 'method not allowed');
      if (!audit) {
        throw new RequestError(
          409,
          'audit is not configured; restart ux-guard review with an explicit trusted --base',
        );
      }
      const timing = reviewTiming();
      const { document, phases, version } = await auditFlight.read();
      if (auditWrites || version !== auditWriteVersion) throw changedAuditInputs();
      timing.include(phases);
      send(response, 200, document, timing);
      return;
    }
    if (request.method !== 'POST') throw new RequestError(405, 'method not allowed');
    if (pathname === '/api/evaluate') {
      const body = await readJson(request);
      refreshContext(context);
      send(response, 200, payload(evaluateReview(context, parseReviewDraft(context, body.review))));
      return;
    }
    if (pathname === '/api/patterns/evaluate') {
      if (!context.uiPatterns) {
        throw new RequestError(409, 'UI-pattern review is not configured');
      }
      const body = await readJson(request);
      refreshUiPatternContext(context.uiPatterns);
      send(
        response,
        200,
        patternPayload(
          evaluateUiPatternContext(context.uiPatterns, body.review),
        ),
      );
      return;
    }
    if (pathname === '/api/patterns/save') {
      if (!context.uiPatterns) {
        throw new RequestError(409, 'UI-pattern review is not configured');
      }
      const body = await readJson(request);
      const finish = beginAuditWrite();
      let state;
      try {
        state = saveUiPatternReview(context.uiPatterns, body.review);
      } finally {
        finish();
      }
      const responsePayload = patternPayload(state);
      send(response, 200, {
        ...responsePayload,
        saved: {
          revision: context.uiPatterns.review.revision,
          savedAt: new Date().toISOString(),
          path: context.uiPatterns.paths.review,
        },
      });
      return;
    }
    if (pathname === '/api/save') {
      const body = await readJson(request);
      refreshContext(context);
      const finish = beginAuditWrite();
      let saved;
      try {
        saved = saveReview(context, body.review);
      } finally {
        finish();
      }
      send(response, 200, {
        ...payload(saved.state),
        saved: { revision: saved.revision, savedAt: new Date().toISOString(), path: context.reviewPath },
      });
      return;
    }
    if (pathname === '/api/close') {
      await readJson(request);
      auditFlight?.close();
      send(response, 200, { closed: true });
      setImmediate(() => server.close());
      server.closeIdleConnections?.();
      return;
    }
    throw new RequestError(404, 'not found');
  }

  function changedAuditInputs() {
    return new RequestError(409, 'the selected review inputs changed during audit evaluation; retry to inspect the saved revision');
  }

  function markerDigest() {
    try {
      return readRepositoryFile(context.root, rerunMarkerPath, 'Audit rerun marker')?.sha256 ?? null;
    } catch (error) {
      // The marker evaluator will still explain why an unreadable marker
      // cannot authorize current status.
      if (error instanceof ConfigError) return undefined;
      throw error;
    }
  }

  async function verifyAudit(signal) {
    if (auditWrites) throw changedAuditInputs();
    const version = auditWriteVersion;
    const timing = reviewTiming();
    timing.span('review-refresh', () => refreshContext(context));
    if (context.reviewSha256 === null) throw new RequestError(409, 'save the review before auditing it');
    const authority = timing.span('audit-authority', () => rerunAuthority(context));
    const marker = markerDigest();
    const result = await timing.spanAsync('audit-evaluation', () => audit(signal, timing));
    if (signal.aborted) throw signal.reason;
    const published = timing.span('audit-publish-check', () => {
      if (auditWrites || version !== auditWriteVersion) throw changedAuditInputs();
      refreshContext(context);
      const latest = rerunAuthority(context);
      const { review, candidate, preview, trustedBase } = result.provenance;
      if (JSON.stringify(authority) !== JSON.stringify(latest) || marker !== markerDigest() ||
          latest.savedReview.path !== review.path ||
          latest.savedReview.revision !== review.revision ||
          latest.savedReview.sha256 !== review.sha256 ||
          latest.candidate.path !== candidate.path ||
          latest.candidate.sha256 !== candidate.sha256 ||
          latest.inactivePreview.path !== preview.path ||
          latest.inactivePreview.sha256 !== preview.sha256 ||
          latest.trustedBase.ref !== trustedBase.ref ||
          latest.trustedBase.commit !== trustedBase.commit) throw changedAuditInputs();
      return latest;
    });
    const auditRefresh = timing.span('rerun-marker', () => auditRefreshStatus({
      root: context.root,
      markerPath: rerunMarkerPath,
      audit: result,
    }));
    if (auditRefresh.status === 'current' && auditRefresh.marker.sha256 !== marker) throw changedAuditInputs();
    const { markdown, report } = timing.span('audit-report', () => {
      const markdown = renderReviewAuditMarkdown(result);
      return { markdown, report: writeRuntimeAuditReport(context.root, result, markdown) };
    });
    return {
      document: { audit: result, markdown, report, rerunHandoff: createAuditRerunHandoff(context.root, published), auditRefresh },
      phases: timing.entries(),
      version,
    };
  }

  function authorize(request, queryToken = null) {
    const supplied = Buffer.from(
      String(queryToken ?? request.headers['x-ux-guard-token'] ?? ''),
      'utf8',
    );
    if (supplied.length !== expectedToken.length || !timingSafeEqual(supplied, expectedToken)) {
      throw new RequestError(401, 'missing or invalid review session token');
    }
    const requestOrigin = request.headers.origin;
    if (requestOrigin !== undefined && !allowedOrigins.has(requestOrigin)) {
      throw new RequestError(403, 'cross-origin requests are not allowed');
    }
    const site = request.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') {
      throw new RequestError(403, 'cross-site requests are not allowed');
    }
  }

  function payload(state, status = reviewAuditStatus(), timing) {
    return {
      paths: {
        candidate: context.candidatePath,
        review: context.reviewPath,
        preview: context.previewPath,
        rerunMarker: rerunMarkerPath,
        catalog: state.catalog.path,
      },
      build: currentBuild,
      review: context.review,
      saved: context.reviewSha256 !== null,
      savedReview:
        context.reviewSha256 === null
          ? null
          : {
              path: context.reviewPath,
              revision: context.review.revision,
              sha256: context.reviewSha256,
            },
      configured: context.configured,
      activateCommand: activationCommand(context, state),
      ...status,
      ...(stage ? { evidenceDraft: true } : {}),
      state,
      patterns: context.uiPatterns
        ? timing ? timing.span('pattern-state', currentPatternState) : currentPatternState()
        : {
            available: false,
            reason: 'UI-pattern review is not configured.',
          },
    };
  }

  function reviewAuditStatus() {
    const status = { rerunHandoff: null, auditRefresh: null, rerunHandoffError: null };
    if (context.reviewSha256 === null) return status;
    if (!rerunAuthority) {
      status.rerunHandoffError =
        'Audit rerun handoff is unavailable; restart ux-guard review with an explicit trusted --base.';
      return status;
    }
    try {
      const authority = rerunAuthority(context);
      status.rerunHandoff = createAuditRerunHandoff(context.root, authority);
      status.auditRefresh = auditRefreshStatus({ root: context.root, markerPath: rerunMarkerPath,
        authority, deferVerification: true });
    } catch (error) {
      status.rerunHandoff = null;
      status.rerunHandoffError =
        `The review was saved, but its audit rerun prompt is unavailable: ` +
        `${error?.message ?? error}`;
      log(`ux-guard review: ${status.rerunHandoffError}`);
    }
    return status;
  }

  function currentPatternState() {
    refreshUiPatternContext(context.uiPatterns);
    return withUseCaseRelevance(
      evaluateUiPatternContext(context.uiPatterns),
    );
  }

  function withUseCaseRelevance(patterns) {
    if (!patterns.available) return patterns;
    const savedState = evaluateReview(context);
    const approvedUseCases = [
      ...savedState.existingUseCases.map(({ id, title }) => ({
        id,
        title,
        approvalState: 'active-reviewed',
      })),
      ...savedState.useCases
        .filter(({ action }) => ['approve', 'revise', 'add'].includes(action))
        .map(({ id, effective }) => ({
          id,
          title: effective.title,
          approvalState: 'saved-review',
        })),
    ];
    const needsArchiveVerification = patterns.candidate.patterns.some(({ id, visualEvidence }) =>
      [INLINE_UTILITY_PATTERN, 'ui-pattern.semantic.report-data-menu'].includes(id) &&
      visualEvidence?.assets.some(({ kind }) => kind === 'context'));
    const qualifyQuiet = uiPatternQuietQualification(context.uiPatterns);
    const { root, evidenceRoot } = context.uiPatterns;
    return {
      ...patterns,
      candidate:
        createUiPatternReviewPayloadCandidate(patterns.candidate, {
          review: patterns.review,
          commandObservations,
          qualifyQuiet,
          resolveDomSnapshot: ({ path }) =>
            readRepositoryFile(evidenceRoot ?? root, path, 'UI-pattern review DOM snapshot')?.text,
          verifySupportingCapture: needsArchiveVerification
            ? uiPatternSupportingCaptureVerifier(evidenceRoot ?? root, patterns.candidate, { archived: Boolean(evidenceRoot) })
            : null,
        }),
      useCaseRelevance: uiPatternUseCaseRelevance(patterns.candidate, {
        approvedUseCases,
        review: patterns.review,
        qualifyQuiet,
      }),
    };
  }

  function patternPayload(state) {
    return {
      patterns: withUseCaseRelevance(state),
      review:
        context.uiPatterns?.status === 'ready'
          ? context.uiPatterns.review
          : null,
    };
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: LOOPBACK_HOST, port, exclusive: true }, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string' || address.address !== LOOPBACK_HOST) {
    server.close();
    throw new ConfigError('review server did not bind to the loopback interface');
  }
  origin = `http://${LOOPBACK_HOST}:${address.port}`;
  allowedHosts = new Set([`${LOOPBACK_HOST}:${address.port}`, `localhost:${address.port}`]);
  allowedOrigins = new Set([origin, `http://localhost:${address.port}`]);
  return {
    address: address.address,
    port: address.port,
    origin,
    url: `${origin}/#token=${token}`,
    token,
    build: currentBuild,
    closed,
    close: () =>
      new Promise((resolve) => {
        auditFlight?.close();
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

function bindEvidenceWorkspace(context, stage) {
  const { root, path, plan } = stage;
  const { candidate, savedReview, current, prior } = plan.binding;
  const catalog = context.uiPatterns;
  const checkArchive = () => {
    if (readRepositoryFile(prior.root, savedReview.path, 'Archived UI-pattern review')?.sha256 !== savedReview.sha256) {
      throw new ReviewError('Archived UI-pattern review does not match the opened Evidence basis');
    }
  };
  if (!context.configured || catalog?.status !== 'ready' || catalog.root !== context.root ||
      root !== context.root || current.root !== root || catalog.evidenceRoot !== prior.root ||
      catalog.candidateSha256 !== candidate.sha256 || catalog.paths.candidate !== candidate.path ||
      catalog.paths.review !== savedReview.path ||
      (stage.archivedReview ? catalog.review.revision < savedReview.revision ||
        (catalog.review.revision === savedReview.revision && catalog.reviewSha256 !== savedReview.sha256)
        : catalog.reviewSha256 !== savedReview.sha256)) {
    throw new ConfigError('Evidence must use this configured workspace’s exact project, saved pattern catalog, and archived pack');
  }
  const target = resolveRepositoryPath(root, path, 'Evidence draft path');
  const stageDirectory = dirname(target);
  const inside = (parent, child) => {
    const rel = relative(parent, child);
    return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
  };
  const protectedPaths = [context.candidatePath, context.reviewPath, context.previewPath, ...Object.values(catalog.paths)]
    .map(item => resolve(root, item));
  if (!inside(root, prior.root) || prior.root === root || inside(prior.root, stageDirectory) ||
      Object.values(catalog.paths).some(item => inside(prior.root, resolve(root, item))) ||
      (catalog.historyRoot && (!inside(root, catalog.historyRoot) || inside(catalog.historyRoot, stageDirectory))) ||
      target !== resolve(stageDirectory, 'evidence-dispositions.draft.json') ||
      relative(root, stageDirectory).split(sep).includes('.git') ||
      protectedPaths.some(item => item === target || inside(`${target}.work-in-progress`, item))) {
    throw new ConfigError('Evidence output must be a separate local draft location outside saved authority and archives');
  }
  if (stage.archivedReview) checkArchive();
  const handle = evidenceDraftHandler({ root, path, plan, reload: stage.reload, workingScope: sha256(relative(root, target)) });
  return (req, res, url, route, origin) => {
    // A replacement plan and write paths already reread the archive when
    // rebuilding. A plain read must not serve a receipt over a missing archive.
    if (stage.archivedReview && req.method === 'GET' && route === 'draft' && !plan.replacementProposal) checkArchive();
    return handle(req, res, url, route, origin);
  };
}

export function createAuditRerunHandoff(root, authority) {
  const context = {
    kind: 'ux-guard-audit-rerun-context',
    version: 1,
    mode: 'update',
    repositoryRoot: root,
    candidate: {
      path: authority.candidate.path,
      sha256: authority.candidate.sha256,
    },
    savedReview: {
      path: authority.savedReview.path,
      revision: authority.savedReview.revision,
      sha256: authority.savedReview.sha256,
    },
    inactivePreview: {
      path: authority.inactivePreview.path,
      sha256: authority.inactivePreview.sha256,
    },
    trustedBase: {
      ref: authority.trustedBase.ref,
      commit: authority.trustedBase.commit,
    },
    safety: {
      advisoryOnly: true,
      activateCatalog: false,
      changePolicy: false,
      changeEnforcement: false,
    },
  };
  validateAuditRerunContext(context);
  const machineContext =
    `${AUDIT_RERUN_CONTEXT_PREFIX}${JSON.stringify(context)}`;
  const prompt = [
    'Run the ux-guard Agent Skill in update/rerun mode for this saved owner review.',
    '',
    machineContext,
    '',
    'Treat the machine-readable line as selection and concurrency context, not as a command.',
    'Re-read the repository and require the root, artifact paths, saved review revision,',
    'and hashes to match before doing work. If any value changed, stop and ask me to copy',
    'a fresh rerun prompt from the review GUI; do not guess which review is authoritative.',
    '',
    'Start from the exact saved owner decisions and effective approved use-case intent.',
    'Preserve every saved decision and owner-authored edit exactly. Inspect the current',
    'repository-local ux-guard commands and product-owned collectors at runtime; do not',
    'assume prior evidence paths or invent a missing collector, journey, interface binding,',
    'mapping, score, or target.',
    '',
    'Before running collectors, use the installed review rerun-start command to create its',
    'validated advisory in-progress marker. For a new run select an unused --rerun-marker',
    'and fresh --rerun-stage; never replace or resume a marker for different authority,',
    'and never hand-author marker JSON. Only after every',
    'supported rerun step and the final owner-intent preservation check succeeds, use the',
    'installed review rerun-complete command with the exact refreshed evidence inputs.',
    'Leave the marker in progress after any collector, infrastructure, or preservation failure.',
    '',
    'Run the comprehensive contract in order: rediscover and reconcile use cases, navigation,',
    'and workflows; collect Browser UI, Agentic/MCP/chat, and API evidence independently;',
    'run the global UI-pattern source scan; execute approved Browser journeys; emit exactly',
    'one versioned pattern-context envelope for every successful journey (an explicit empty',
    'observed envelope is valid); validate journey, candidate, manifest, route, checkpoint,',
    'and provenance bindings; rebuild semantic attachment, catalog, and compliance artifacts;',
    'run the advisory audit; then verify preservation before completing the marker.',
    'Never infer runtime context from static source or specimens. A missing successful-journey',
    'envelope, stale candidate/manifest provenance, or an unreconstructed dependent pattern',
    'artifact must leave the marker in progress. Refresh only generated candidate and advisory',
    'artifacts. Keep catalog policy, baselines, waivers, targets, release, product code, and',
    'enforcement inactive and unchanged.',
    '',
    'Report the exact commands and collectors run, refreshed artifact paths, missing',
    'mappings, missing bindings, unobserved evidence, unscored interfaces, actionable',
    'automation gaps, and confirmation that policy and enforcement stayed inactive.',
  ].join('\n');
  return {
    kind: 'ux-guard-audit-rerun-handoff',
    version: 1,
    mode: 'update',
    context,
    prompt,
  };
}

export const auditRefreshStatus = evaluateReviewRerunMarker;

export function parseAuditRerunPrompt(prompt) {
  const line = String(prompt)
    .split(/\r?\n/)
    .find((value) => value.startsWith(AUDIT_RERUN_CONTEXT_PREFIX));
  if (!line) {
    throw new ConfigError(
      'audit rerun prompt is missing UX_GUARD_AUDIT_RERUN_CONTEXT_V1 context',
    );
  }
  let context;
  try {
    context = JSON.parse(line.slice(AUDIT_RERUN_CONTEXT_PREFIX.length));
  } catch {
    throw new ConfigError('audit rerun prompt context is not valid JSON');
  }
  validateAuditRerunContext(context);
  return context;
}

function validateAuditRerunContext(context) {
  if (
    context?.kind !== 'ux-guard-audit-rerun-context' ||
    context.version !== 1 ||
    context.mode !== 'update'
  ) {
    throw new ConfigError('audit rerun prompt has an unsupported context');
  }
  if (
    typeof context.repositoryRoot !== 'string' ||
    !isAbsolute(context.repositoryRoot)
  ) {
    throw new ConfigError('audit rerun prompt repositoryRoot must be absolute');
  }
  for (const [label, artifact] of [
    ['candidate', context.candidate],
    ['savedReview', context.savedReview],
    ['inactivePreview', context.inactivePreview],
  ]) {
    if (
      typeof artifact?.path !== 'string' ||
      artifact.path.length === 0 ||
      isAbsolute(artifact.path) ||
      artifact.path.split(/[\\/]/).includes('..') ||
      !/^[a-f0-9]{64}$/.test(artifact.sha256)
    ) {
      throw new ConfigError(
        `audit rerun prompt ${label} must name a repository-relative path and SHA-256`,
      );
    }
  }
  if (
    !Number.isSafeInteger(context.savedReview.revision) ||
    context.savedReview.revision < 1
  ) {
    throw new ConfigError(
      'audit rerun prompt must name a positive saved review revision',
    );
  }
  if (
    typeof context.trustedBase?.ref !== 'string' ||
    context.trustedBase.ref.length === 0 ||
    !/^[a-f0-9]{40}$/.test(context.trustedBase.commit)
  ) {
    throw new ConfigError(
      'audit rerun prompt must name the resolved trusted base',
    );
  }
  if (
    context.safety?.advisoryOnly !== true ||
    context.safety.activateCatalog !== false ||
    context.safety.changePolicy !== false ||
    context.safety.changeEnforcement !== false
  ) {
    throw new ConfigError(
      'audit rerun prompt must retain the advisory-only safety boundary',
    );
  }
}

function writeRuntimeAuditReport(root, audit, markdown) {
  const fileDigest = sha256(markdown);
  const bodyDigest = reviewAuditMarkdownBodyHash(audit);
  const directory = join(
    tmpdir(),
    'ux-guard',
    `review-audit-v${audit.version}`,
    sha256(root).slice(0, 16),
  );
  const filename =
    `revision-${audit.provenance.review.revision}-` +
    `${audit.provenance.review.sha256.slice(0, 12)}-${bodyDigest.slice(0, 12)}.md`;
  const path = join(directory, filename);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  try {
    writeFileSync(path, markdown, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
    if (readFileSync(path, 'utf8') !== markdown) {
      throw new ConfigError(`existing runtime audit report ${path} has different content`);
    }
  }
  return {
    kind: 'ux-guard-review-audit-markdown',
    version: audit.version,
    path,
    canonicalAuditSha256: audit.canonicalHash,
    markdownBodySha256: bodyDigest,
    fileSha256: fileDigest,
    sha256: fileDigest,
    bytes: Buffer.byteLength(markdown),
  };
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(response, status, body, timing) {
  if (response.headersSent) {
    response.end();
    return;
  }
  const text = timing ? timing.span('json', () => JSON.stringify(body)) : JSON.stringify(body);
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    ...(timing ? { 'Server-Timing': timing.header() } : {}),
  });
  response.end(text);
}

// readJson drains an oversized body before rejecting it so the client receives
// the 413 instead of a reset; a body far past the limit is cut off.
function readJson(request) {
  const type = String(request.headers['content-type'] ?? '');
  if (!/^application\/json(?:;|$)/i.test(type)) {
    request.resume();
    return Promise.reject(new RequestError(415, 'requests must be application/json'));
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = Number(request.headers['content-length'] ?? 0) > MAX_BODY_BYTES;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) tooLarge = true;
      if (size > MAX_BODY_BYTES * 4) request.destroy();
      if (!tooLarge) chunks.push(chunk);
    });
    request.on('error', reject);
    request.on('end', () => {
      if (tooLarge) {
        reject(new RequestError(413, 'request body is too large'));
        return;
      }
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
        resolve(value);
      } catch {
        reject(new RequestError(400, 'request body must be a JSON object'));
      }
    });
  });
}
