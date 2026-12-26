import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { request } from 'node:http';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { main } from '../lib/cli.mjs';
import { auditReadFlight } from '../lib/review-audit-flight.mjs';
import { ReviewError } from '../lib/review.mjs';
import {
  renderReviewAuditMarkdown,
  reviewAuditMarkdownBodyHash,
} from '../lib/review-audit.mjs';
import { DEFAULT_REVIEW_PATHS, saveReview } from '../lib/review-store.mjs';
import { sha256 } from '../lib/run-contract.mjs';
import {
  AUDIT_RERUN_CONTEXT_PREFIX,
  createAuditRerunHandoff,
  parseAuditRerunPrompt,
  startReviewServer,
} from '../lib/review-server.mjs';
import {
  completeReviewRerun,
  reviewRerunMarkerPath,
  startReviewRerun,
} from '../lib/review-rerun.mjs';
import {
  loadOrCreateReviewSession,
  persistReviewSessionPort,
} from '../lib/review-session.mjs';
import {
  applyUiPatternVisualManifest,
  createUiPatternCandidate,
  createUiPatternCatalog,
  createUiPatternVisualManifest,
  emptyUiPatternReview,
  finalizeUiPatternReview,
  serializeUiPatternArtifact,
  uiPatternObservationSnapshot,
} from '../lib/ui-patterns.mjs';
import {
  DEFAULT_UI_PATTERN_PATHS,
  loadUiPatternReviewContext,
} from '../lib/ui-pattern-store.mjs';
import { capture } from './helpers.mjs';
import { reviewAuditFixture, reviewRerunAuthorityFixture } from './review-audit-helpers.mjs';
import { freshReview, listFiles, prepared, reviewRepo } from './review-helpers.mjs';

function call(server, { method = 'GET', path = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const outgoing = request(
      {
        host: '127.0.0.1',
        port: server.port,
        method,
        path,
        headers: { host: `127.0.0.1:${server.port}`, ...headers },
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          const bytes = Buffer.concat(chunks);
          const text = bytes.toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // Static assets are not JSON.
          }
          resolve({
            status: response.statusCode,
            headers: response.headers,
            bytes,
            text,
            json,
          });
        });
      },
    );
    outgoing.on('error', reject);
    if (body !== undefined) outgoing.write(typeof body === 'string' ? body : JSON.stringify(body));
    outgoing.end();
  });
}

function api(server, path, body) {
  return call(server, {
    method: body === undefined ? 'GET' : 'POST',
    path,
    headers: {
      'x-ux-guard-token': server.token,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body,
  });
}

function assertTiming(response, expected) {
  const entries = response.headers['server-timing'].split(', ');
  assert.deepEqual(entries.map(entry => {
    const match = /^([a-z-]+);dur=(\d+\.\d\d)$/.exec(entry);
    assert.ok(match, 'timing contains only a phase name and milliseconds');
    return match[1];
  }), [...expected, 'total']);
}

async function started() {
  const ctx = prepared(reviewRepo());
  const server = await startReviewServer(ctx);
  return { ctx, server };
}

async function startedWithPatternVisual({ secondary = false } = {}) {
  const ctx = prepared(reviewRepo());
  const bytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );
  const digest = createHash('sha256').update(bytes).digest('hex');
  const visualPath = 'ux-guard/evidence/runtime images/button.png';
  mkdirSync(join(ctx.root, 'ux-guard/evidence'), { recursive: true });
  mkdirSync(join(ctx.root, 'ux-guard/evidence/runtime images'), {
    recursive: true,
  });
  writeFileSync(join(ctx.root, visualPath), bytes);
  let candidate = createUiPatternCandidate({
    scan: {
      files: ['src/App.tsx'],
      componentUsages: [
        {
          component: 'Button',
          props: { size: 'sm', variant: secondary ? 'default' : 'filled' },
          file: 'src/App.tsx',
          line: 4,
          column: 3,
        },
      ],
      occurrences: [],
    },
    config: {
      patterns: {
        components: { module: '@generic/ui' },
        semantic: { profile: 'design-system-v1' },
      },
    },
    baseline: {
      debt: {
        'inline-style': {},
        'px-literal': {},
        'raw-button': {},
        'icon-library': {},
        'hard-coded-color': {},
      },
    },
    source: {},
  });
  const target = candidate.implementationVariants.find(
    ({ category }) => category === 'controls-components',
  );
  const visual = {
    source: {},
    patterns: [
      {
        patternId: target.id,
        status: 'available',
        reason: null,
        contextReason: null,
        assets: [
          {
            id: 'button-sm-normal',
            kind: 'specimen',
            path: visualPath,
            sha256: `sha256:${digest}`,
            mediaType: 'image/png',
            width: 1,
            height: 1,
            alt: 'Small button normal specimen.',
            state: 'normal',
            variantLabel: 'Button small',
            source: { type: 'test' },
          },
          {
            id: 'button-dashboard-context',
            kind: 'context',
            evidenceMode: 'element-observation',
            path: visualPath,
            sha256: `sha256:${digest}`,
            mediaType: 'image/png',
            width: 1,
            height: 1,
            alt: 'Small button in an approved Browser journey.',
            state: 'journey-visible',
            variantLabel: 'Dashboard Button',
            source: {
              type: 'executed-browser-journey-context',
              interfaceId: 'browser-ui',
              useCaseId: 'review-dashboard',
              journeyId: 'review-dashboard-default',
              variantId: 'default',
              executionStatus: 'successful',
              route: '/dashboard',
              checkpoint: 'dashboard-ready',
              semanticPatternId: secondary ? 'ui-pattern.semantic.secondary-action' : 'ui-pattern.semantic.primary-action',
              semanticClassification: 'classified',
              ...(secondary ? { patternVariantId: target.id } : {}),
              elementFingerprint: 'a'.repeat(24),
              semanticReason: 'The runtime Button is the primary action.',
              runtime: { component: 'Button' },
            },
            crop: { x: 0, y: 0, width: 1, height: 1 },
          },
        ],
      },
    ],
  };
  if (secondary) {
    const observed = visual.patterns[0].assets.find(({ kind }) => kind === 'context');
    observed.paintAttestation = {
      kind: 'ux-guard-element-paint-attestation', version: 1, outcome: 'painted',
      reasonCodes: ['capture-stable', 'painted'],
      identityHash: 'a'.repeat(24), identityStable: true, geometryStable: true,
      geometry: {
        before: observed.crop, after: observed.crop, visible: observed.crop,
        viewport: { width: 1, height: 1 }, intersectionRatio: 1,
      },
      visibility: {
        checkVisibilitySupported: true, checkVisibilityResult: true, effectiveOpacity: 1,
        display: 'block', visibility: 'visible', contentVisibility: 'visible',
      },
      hitTest: { samples: 9, targetHits: 9 },
    };
    const other = structuredClone(observed);
    other.id = 'button-popup-context';
    other.source.elementFingerprint = 'b'.repeat(24);
    other.paintAttestation.identityHash = 'b'.repeat(24);
    visual.patterns[0].assets.push(other);
  }
  const manifest = createUiPatternVisualManifest(visual);
  candidate = applyUiPatternVisualManifest(candidate, manifest, {
    path: 'ux-guard/evidence/manifest.json',
    sha256: `sha256:${'d'.repeat(64)}`,
  });
  const review = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    candidate.canonicalHash,
  );
  const preview = createUiPatternCatalog(candidate, review);
  for (const [path, value] of [
    [DEFAULT_UI_PATTERN_PATHS.candidate, candidate],
    [DEFAULT_UI_PATTERN_PATHS.review, review],
    [DEFAULT_UI_PATTERN_PATHS.preview, preview],
  ]) {
    writeFileSync(join(ctx.root, path), serializeUiPatternArtifact(value));
  }
  ctx.uiPatterns = loadUiPatternReviewContext(ctx.root);
  const server = await startReviewServer(ctx);
  return { ctx, server, bytes, digest, visualPath };
}

test('the review server binds only to loopback and serves self-contained assets with strict headers', async (t) => {
  const { server } = await started();
  t.after(() => server.close());
  assert.equal(server.address, '127.0.0.1');
  assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+\/#token=[0-9a-f]{64}$/);
  assert.equal((await api(server, '/api/review-evidence/draft')).status, 404);
  assert.equal((await call(server, { path: '/review-evidence.js' })).status, 404);

  for (const [path, type] of [
    ['/', /text\/html/],
    ['/app.js', /text\/javascript/],
    ['/app.css', /text\/css/],
  ]) {
    const response = await call(server, { path });
    assert.equal(response.status, 200);
    assert.match(response.headers['content-type'], type);
    assert.match(response.headers['content-security-policy'], /default-src 'none'; script-src 'self'/);
    assert.match(response.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assert.equal(response.headers['referrer-policy'], 'no-referrer');
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.doesNotMatch(response.text, /https?:\/\/|\/\/[a-z0-9.-]+\.[a-z]{2,}\//i);
    assert.equal(response.headers['x-ux-guard-build'], server.build.fingerprint);
  }
  assert.equal(server.build.mode, 'immutable');
  assert.match(server.build.fingerprint, /^sha256:[a-f0-9]{64}$/);
  const build = await api(server, '/api/build');
  assert.equal(build.status, 200);
  assert.equal(build.json.build.fingerprint, server.build.fingerprint);
  assert.equal(build.json.build.processId, process.pid);
  assert.ok(
    build.json.build.files.some(
      ({ path }) => path === 'lib/review-app/app.js',
    ),
  );
  assert.ok(
    build.json.build.files.some(
      ({ path }) => path === 'lib/review-audit.mjs',
    ),
  );

  // A VPN or proxy may accept any TCP connection on a non-loopback address, so
  // the check is that the review app itself never answers there.
  const external = Object.values(networkInterfaces())
    .flat()
    .filter((entry) => entry && entry.family === 'IPv4' && !entry.internal)
    .map(({ address }) => address);
  for (const address of external.slice(0, 3)) {
    const answer = await new Promise((resolve) => {
      const outgoing = request({ host: address, port: server.port, path: '/', timeout: 2000 }, (response) => {
        let text = '';
        response.on('data', (chunk) => (text += chunk));
        response.on('end', () => resolve(text));
        response.on('error', () => resolve(''));
      });
      outgoing.on('timeout', () => {
        outgoing.destroy();
        resolve('');
      });
      outgoing.on('error', () => resolve(''));
      outgoing.end();
    });
    assert.doesNotMatch(answer, /ux-guard use-case review/, `review app answered on ${address}`);
  }
});

test('one Review session serves exact archived catalog proof and isolated evidence decisions', async (t) => {
  const { ctx, server: original, bytes, digest, visualPath } = await startedWithPatternVisual();
  await original.close();
  saveReview(ctx, freshReview(ctx));
  t.after(() => rmSync(ctx.root, { recursive: true, force: true }));
  const archive = join(ctx.root, 'archive');
  mkdirSync(dirname(join(archive, visualPath)), { recursive: true });
  writeFileSync(join(archive, visualPath), bytes);
  writeFileSync(join(ctx.root, visualPath), 'Current bytes are different');
  ctx.uiPatterns.evidenceRoot = archive;
  const catalog = ctx.uiPatterns;
  const plan = {
    bindingHash: sha256('fixture'), rows: [{ id: 'a' }, { id: 'b' }], unresolved: [],
    replacementProposal: { metadata: { proposalHash: sha256('proposal') } },
    binding: { candidate: { path: catalog.paths.candidate, sha256: catalog.candidateSha256 },
      savedReview: { path: catalog.paths.review, sha256: catalog.reviewSha256, revision: catalog.review.revision },
      prior: { root: archive }, current: { root: ctx.root } },
    image: (id, side) => {
      if (id !== 'a' || side !== 'current') throw new ReviewError('No matching evidence');
      return { asset: { mediaType: 'image/png' }, bytes };
    },
  };
  let stale = false;
  const stage = { root: ctx.root, path: 'stage/evidence-dispositions.draft.json', plan,
    reload: () => stale ? { ...plan, bindingHash: sha256('new binding'),
      replacementProposal: { metadata: { proposalHash: sha256('new proposal') } } } : plan };
  for (const invalid of [{ ...stage, root: dirname(ctx.root) }, { ...stage, path: '../evidence-dispositions.draft.json' },
    { ...stage, path: 'archive/evidence-dispositions.draft.json' }, { ...stage, path: catalog.paths.review },
    { ...stage, plan: { ...plan, binding: { ...plan.binding, savedReview: { ...plan.binding.savedReview, sha256: sha256('other') } } } }]) {
    await assert.rejects(startReviewServer(ctx, { stagedEvidence: invalid }));
  }
  const server = await startReviewServer(ctx, {
    stagedEvidence: stage,
    audit: () => reviewAuditFixture(ctx),
    rerunAuthority: () => reviewRerunAuthorityFixture(ctx),
  });
  t.after(() => server.close());
  const headers = { origin: server.origin, 'x-ux-guard-token': server.token, 'content-type': 'application/json' };
  const reviewScopes = [ctx.candidatePath, ctx.reviewPath, ctx.previewPath, catalog.paths.review, catalog.paths.preview];
  const snapshots = () => reviewScopes.map(path => existsSync(join(ctx.root, path)) ? readFileSync(join(ctx.root, path)) : null);
  const before = snapshots();
  const draft = '/api/review-evidence/draft';
  const progress = `${draft}/progress`;
  const send = (path, body, extra) => call(server, { path, method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(body) });
  assert.equal((await call(server, { path: '/' })).headers['content-security-policy'].includes("frame-ancestors 'none'"), true);
  const stateResponse = await api(server, '/api/state');
  assertTiming(stateResponse, ['review-refresh', 'rerun-handoff', 'review-evaluation', 'pattern-state', 'json']);
  const state = stateResponse.json;
  assert.equal(state.evidenceDraft, true);
  assert.equal(state.rerunHandoff.context.savedReview.revision, ctx.review.revision);
  const audited = await api(server, '/api/audit');
  assert.equal(audited.status, 200);
  assertTiming(audited, ['review-refresh', 'audit-authority', 'audit-evaluation', 'audit-publish-check', 'rerun-marker', 'audit-report', 'json']);
  assert.deepEqual((await api(server, `/api/pattern-visual-content/${digest}`)).bytes, bytes);
  const unauthorized = await call(server, { path: draft });
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.headers['server-timing'], undefined);
  assert.equal((await call(server, { path: `${draft}?token=${server.token}` })).status, 401);
  const read = await api(server, draft);
  assertTiming(read, ['stage-rebuild', 'draft-progress', 'json']);
  assert.equal(read.json.bindingHash, plan.bindingHash);
  assert.equal(read.json.checkpoint, null);
  const other = await startReviewServer(ctx, { stagedEvidence: { ...stage, path: 'other/evidence-dispositions.draft.json' } });
  t.after(() => other.close());
  assert.notEqual((await api(other, draft)).json.workingScope, read.json.workingScope);
  assert.equal((await call(server, { path: `/api/review-evidence/image?id=a&side=current&token=${server.token}` })).status, 200);
  assert.equal((await api(server, '/api/review-evidence/image?path=../../.git/config&id=b&side=current')).status, 409);

  const body = { bindingHash: plan.bindingHash, decisions: [{ id: 'a', disposition: 'correct', rationale: '' }], skipped: [] };
  assert.equal((await send(progress, body, { origin: other.origin })).status, 403);
  assert.equal((await send(progress, body, { origin: 'null' })).status, 403);
  assert.equal((await send(draft, body)).status, 409, 'pending blocks completion only');
  const checkpoint = (await send(progress, body)).json.checkpoint;
  assert.deepEqual(checkpoint.decisions, body.decisions);
  assert.equal((await api(other, draft)).json.checkpoint, null);
  stale = true;
  assert.equal((await api(server, draft)).status, 409);
  const complete = { ...body, baseVersion: checkpoint.version, decisions: [...body.decisions, { id: 'b', disposition: 'correct', rationale: '' }] };
  assert.equal((await send(draft, complete)).status, 409);
  stale = false;
  assert.equal((await send(draft, complete)).status, 201);
  assert.deepEqual(snapshots(), before);
  assert.equal((await api(server, draft)).json.saved, true);
  const refreshed = await api(server, '/api/audit');
  assert.equal(refreshed.status, 200);
  assert.equal(refreshed.json.audit.canonicalHash, audited.json.audit.canonicalHash);
  assert.deepEqual(refreshed.json.rerunHandoff, audited.json.rerunHandoff);
});

test('the review API requires the session token and a loopback Host header', async (t) => {
  const { server } = await started();
  t.after(() => server.close());
  assert.equal((await call(server, { path: '/api/state' })).status, 401);
  assert.equal(
    (await call(server, { path: '/api/state', headers: { 'x-ux-guard-token': 'f'.repeat(64) } })).status,
    401,
  );
  const rebound = await call(server, {
    path: '/api/state',
    headers: { host: `attacker.invalid:${server.port}`, 'x-ux-guard-token': server.token },
  });
  assert.equal(rebound.status, 403);
  assert.match(rebound.json.error, /loopback review address/);
  assert.equal((await call(server, { path: '/', headers: { host: 'attacker.invalid' } })).status, 403);

  const state = await api(server, '/api/state');
  assert.equal(state.status, 200);
  assert.equal(state.json.build.fingerprint, server.build.fingerprint);
  assert.equal(state.json.state.approval.status, 'definition-review');
  assert.equal(state.json.paths.review, DEFAULT_REVIEW_PATHS.review);
  assert.match(state.json.activateCommand, /^npx ux-guard review activate/);
  const local = await call(server, {
    path: '/api/state',
    headers: { host: `localhost:${server.port}`, 'x-ux-guard-token': server.token },
  });
  assert.equal(local.status, 200);
});

test('pattern visual endpoint serves only token-authorized declared hash-verified assets', async (t) => {
  const { ctx, server, bytes, digest, visualPath } =
    await startedWithPatternVisual();
  t.after(() => server.close());
  const path =
    `/api/pattern-visual/button-sm-normal?token=${server.token}`;
  assert.equal((await call(server, { path: path.split('?')[0] })).status, 401);
  const response = await call(server, { path });
  assert.equal(response.status, 200);
  assert.equal(response.headers['content-type'], 'image/png');
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.equal(
    response.headers['cache-control'],
    'private, max-age=31536000, immutable',
  );
  assert.equal(response.headers.etag, `"sha256:${digest}"`);
  assert.equal(
    createHash('sha256').update(response.bytes).digest('hex'),
    digest,
  );
  assert.deepEqual(response.bytes, bytes);
  const encoded = await call(server, {
    path:
      `/api/pattern-visual/%62utton-sm-normal?token=${server.token}`,
  });
  assert.equal(encoded.status, 200);
  const contentPath =
    `/api/pattern-visual-content/${digest}?token=${server.token}`;
  const specimenContent = await call(server, { path: contentPath });
  assert.equal(specimenContent.status, 200);
  assert.equal(specimenContent.headers['content-type'], 'image/png');
  assert.equal(specimenContent.headers.etag, `"sha256:${digest}"`);
  assert.equal(
    (
      await call(server, {
        path:
          `/api/pattern-visual-content/${'f'.repeat(64)}?token=${server.token}`,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await call(server, {
        path:
          `/api/pattern-visual-content/%2e%2e%2fsecret?token=${server.token}`,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await call(server, {
        path:
          `/api/pattern-visual/button-dashboard-context?token=${server.token}`,
      })
    ).status,
    200,
    'runtime and specimen declarations remain distinct while sharing bytes',
  );
  assert.equal(
    (
      await call(server, {
        path: `/api/pattern-visual/not-declared?token=${server.token}`,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await call(server, {
        path: `/api/pattern-visual/%2e%2e%2fsecret?token=${server.token}`,
      })
    ).status,
    400,
  );
  writeFileSync(join(ctx.root, visualPath), 'modified');
  assert.equal((await call(server, { path })).status, 400);
  assert.equal((await call(server, { path: contentPath })).status, 400);
  rmSync(join(ctx.root, visualPath));
  writeFileSync(join(ctx.root, 'symlink-target.png'), bytes);
  symlinkSync(
    join(ctx.root, 'symlink-target.png'),
    join(ctx.root, visualPath),
  );
  assert.equal(
    (await call(server, { path })).status,
    400,
    'manifest-bound assets cannot traverse through a symbolic link',
  );
});

test('pattern review API presents unresolved granular approval but rejects saving it', async (t) => {
  const { ctx, server } = await startedWithPatternVisual();
  t.after(() => server.close());
  const oldBinding = structuredClone(ctx.uiPatterns.review);
  oldBinding.candidate.path = 'ux-guard/other/ui-pattern-candidate.json';
  const staleSave = await api(server, '/api/patterns/save', { review: oldBinding });
  assert.equal(staleSave.status, 400);
  assert.match(staleSave.json.error, /different candidate path.*reload/);
  const pattern = ctx.uiPatterns.candidate.patterns.find(
    ({ id }) => id === 'ui-pattern.semantic.primary-action',
  );
  const asset = pattern.visualEvidence.assets.find(
    ({ id }) => id === 'button-dashboard-context',
  );
  const legacy = structuredClone(ctx.uiPatterns.review);
  legacy.version = 2;
  delete legacy.evidenceReviews;
  legacy.decisions[pattern.id] = {
    status: 'approved',
    rationale: 'Previously approved owner intent.',
    allowedContexts: ['Forms'],
  };
  const finalizedLegacy = finalizeUiPatternReview(
    legacy,
    ctx.uiPatterns.candidate,
  );
  const legacyResponse = await api(
    server,
    '/api/patterns/evaluate',
    { review: finalizedLegacy },
  );
  assert.equal(legacyResponse.status, 200);
  assert.equal(legacyResponse.json.patterns.review.version, 3);
  assert.equal(
    legacyResponse.json.patterns.review.decisions[pattern.id].status,
    'approved',
  );
  assert.equal(
    legacyResponse.json.patterns.review.evidenceReviews[pattern.id].familyDefault,
    null,
  );
  const legacySave = await api(server, '/api/patterns/save', { review: finalizedLegacy });
  assert.equal(legacySave.status, 400, 'new approvals cannot use the legacy fallback');
  assert.match(legacySave.json.error, /approval has 1 unresolved/);

  const granular = structuredClone(ctx.uiPatterns.review);
  granular.decisions[pattern.id] = {
    status: 'approved',
    rationale: 'Approve reconciled runtime evidence.',
    allowedContexts: ['Forms'],
  };
  granular.evidenceReviews[pattern.id] = {
    snapshot: {
      [asset.id]: uiPatternObservationSnapshot(asset),
    },
    familyDefault: null,
    variantDefaults: {},
    observationOverrides: {},
  };
  const unresolvedResponse = await api(
    server,
    '/api/patterns/evaluate',
    { review: granular },
  );
  assert.equal(unresolvedResponse.status, 200);
  assert.equal(
    unresolvedResponse.json.patterns.summary.evidence[pattern.id]
      .blocking,
    1,
  );
  assert.equal(
    unresolvedResponse.json.patterns.review.decisions[pattern.id]
      .status,
    'approved',
  );
  const unresolvedSave = await api(
    server,
    '/api/patterns/save',
    { review: granular },
  );
  assert.equal(unresolvedSave.status, 400);
  assert.match(
    unresolvedSave.json.error,
    /approval has 1 unresolved.*evidence item/,
  );
});

test('native Secondary review persists independent scopes without weakening evidence checks', async (t) => {
  const { ctx, server } = await startedWithPatternVisual({ secondary: true });
  t.after(() => server.close());
  const id = 'ui-pattern.semantic.secondary-action';
  const pattern = ctx.uiPatterns.candidate.patterns.find(({ id: key }) => key === id);
  const sightings = pattern.visualEvidence.assets.filter(({ kind }) => kind === 'context');
  assert.equal(sightings.length, 2);
  const snapshot = Object.fromEntries(sightings.map((asset) => [asset.id, uiPatternObservationSnapshot(asset)]));
  const example = 'button-dashboard-context';
  async function save(review) {
    const response = await api(server, '/api/patterns/save', { review });
    assert.equal(response.status, 200, response.json?.error);
    return loadUiPatternReviewContext(ctx.root).review;
  }

  const individual = structuredClone(ctx.uiPatterns.review);
  individual.evidenceReviews[id] = {
    snapshot, familyDefault: null, variantDefaults: {},
    observationOverrides: { [example]: { disposition: 'correct', rationale: 'Exact example.', expected: snapshot[example] } },
  };
  const afterExample = await save(individual);
  assert.equal(afterExample.decisions[id], undefined);
  assert.deepEqual(afterExample.evidenceReviews[id], individual.evidenceReviews[id]);

  const intent = structuredClone(afterExample);
  intent.decisions[id] = { status: 'approved', rationale: 'Supporting actions only.', allowedContexts: ['Forms'] };
  const evaluated = await api(server, '/api/patterns/evaluate', { review: intent });
  const evidence = evaluated.json.patterns.summary.evidence[id];
  assert.equal(evidence.counts.unreviewed, 1);
  assert.equal(evidence.counts.flagged, 0,
    JSON.stringify(evidence.observations.map(({ associationDiagnostic }) => associationDiagnostic)));
  const afterIntent = await save(intent);
  assert.deepEqual(afterIntent.evidenceReviews[id], afterExample.evidenceReviews[id]);
  assert.equal(afterIntent.decisions[id].status, 'approved');
  assert.throws(() => finalizeUiPatternReview(afterIntent, ctx.uiPatterns.candidate), /1 unresolved/);
  const stale = await api(server, '/api/patterns/save', { review: intent });
  assert.match(stale.json.error, /revision changed/);
  assert.deepEqual(loadUiPatternReviewContext(ctx.root).review, afterIntent);

  const bulk = structuredClone(afterIntent);
  bulk.evidenceReviews[id].familyDefault = { disposition: 'correct', rationale: 'Explicitly reviewed both.' };
  const afterBulk = await save(bulk);
  assert.deepEqual(afterBulk.evidenceReviews[id], bulk.evidenceReviews[id]);
  const olderShape = structuredClone(afterBulk);
  delete olderShape.evidenceReviews;
  olderShape.version = 2;
  olderShape.decisions[id].rationale = 'Clarified pattern intent independently.';
  const retry = await save(olderShape);
  assert.deepEqual(retry.evidenceReviews[id], afterBulk.evidenceReviews[id]);
  assert.equal(retry.decisions[id].rationale, olderShape.decisions[id].rationale);
});

test('the review API rejects cross-origin, cross-site, non-JSON, and oversized requests', async (t) => {
  const { ctx, server } = await started();
  t.after(() => server.close());
  const review = ctx.review;
  const post = (headers, body = { review }) =>
    call(server, {
      method: 'POST',
      path: '/api/evaluate',
      headers: { 'x-ux-guard-token': server.token, 'content-type': 'application/json', ...headers },
      body,
    });
  assert.equal((await post({ origin: 'http://attacker.invalid' })).status, 403);
  assert.equal((await post({ 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await post({ 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post({}, `{"review":"${'x'.repeat(5 * 1024 * 1024)}"}`)).status, 413);
  assert.equal((await post({}, '{not json')).status, 400);
  assert.equal((await post({ origin: server.origin, 'sec-fetch-site': 'same-origin' })).status, 200);
  assert.equal((await call(server, { method: 'DELETE', path: '/api/state', headers: { 'x-ux-guard-token': server.token } })).status, 405);
  assert.equal((await call(server, { path: '/../.uxguard.json' })).status, 404);
  const invalid = await post({}, { review: { ...review, approval: { status: 'approved', activatesCatalog: true } } });
  assert.equal(invalid.status, 400);
  assert.match(invalid.json.error, /inactive activation envelope/);
});

test('the review API preserves undecided drafts and rejects stale incomplete approval choices', async (t) => {
  const { ctx, server } = await started();
  t.after(() => server.close());
  const draft = {
    ...ctx.review,
    proposals: {
      'archive-record': {
        action: 'pending',
        fields: {
          goal: 'Remove an old record from active work.',
          success: 'The record is archived.',
        },
      },
    },
  };
  const evaluated = await api(server, '/api/evaluate', { review: draft });
  assert.equal(evaluated.status, 200);
  const archive = evaluated.json.state.useCases.find(({ id }) => id === 'archive-record');
  assert.equal(archive.definitionStatus, 'draft');
  assert.equal(archive.action, 'pending');
  assert.equal(archive.draftCompleteness.complete, true);
  assert.deepEqual(archive.changedFields, ['goal', 'success']);
  assert.deepEqual(evaluated.json.state.summary.definitions, {
    active: 1,
    adequatelyCovered: 1,
    activeNeedsReconciliation: 0,
    activeRevisionDrafts: 0,
    activeRevisions: 0,
    completeProposals: 2,
    incompleteDrafts: 1,
    completedDrafts: 1,
    acceptedCompletedDrafts: 0,
    approvedRevisedProposals: 0,
    decisionsNeeded: 3,
  });

  const invalidOriginal = await api(server, '/api/evaluate', {
    review: { ...ctx.review, proposals: { 'archive-record': { action: 'approve' } } },
  });
  assert.equal(invalidOriginal.status, 400);
  assert.match(invalidOriginal.json.error, /incomplete draft and cannot be approved as proposed; complete Goal, Customer Outcomes/);

  const invalidRevision = await api(server, '/api/save', {
    review: {
      ...ctx.review,
      proposals: { 'archive-record': { action: 'revise', fields: { goal: 'Archive it.' } } },
    },
  });
  assert.equal(invalidRevision.status, 400);
  assert.match(invalidRevision.json.error, /cannot approve the completed use case until Customer Outcomes/);
  assert.equal(ctx.reviewSha256, null);
});

test('evaluate never writes files and save writes only the review and its preview', async (t) => {
  const ctx = prepared(reviewRepo());
  const server = await startReviewServer(ctx, {
    rerunAuthority: reviewRerunAuthorityFixture,
    audit: () => assert.fail('an unstarted rerun does not evaluate evidence on Save or GET state'),
  });
  t.after(() => server.close());
  const before = listFiles(ctx.root);
  const decisions = { ...ctx.review, proposals: { 'review-dashboard': { action: 'approve' } } };
  const evaluated = await api(server, '/api/evaluate', { review: decisions });
  assert.equal(evaluated.status, 200);
  assert.equal(evaluated.json.state.summary.proposals.approve, 1);
  assert.equal(evaluated.json.saved, false);
  assert.deepEqual(listFiles(ctx.root), before);

  const saved = await api(server, '/api/save', { review: decisions });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.saved.revision, 1);
  assert.match(saved.json.saved.savedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(saved.json.saved.path, DEFAULT_REVIEW_PATHS.review);
  assert.deepEqual(
    listFiles(ctx.root).filter((path) => !before.includes(path)),
    [DEFAULT_REVIEW_PATHS.preview, DEFAULT_REVIEW_PATHS.review],
  );
  assert.equal(JSON.parse(readFileSync(join(ctx.root, DEFAULT_REVIEW_PATHS.review), 'utf8')).approval.status, 'unapproved');
  assert.equal(saved.json.rerunHandoff.context.savedReview.revision, 1);
  assert.equal(
    saved.json.rerunHandoff.context.savedReview.sha256,
    ctx.reviewSha256,
    'the post-save handoff is rebuilt from the just-saved review bytes',
  );
  assert.equal(saved.json.auditRefresh.status, 'required');
  assert.match(saved.json.auditRefresh.reason, /No validated rerun completion marker/);
  assert.doesNotMatch(saved.json.rerunHandoff.prompt, new RegExp(server.token));
  const reloaded = await api(server, '/api/state');
  assert.equal(reloaded.json.rerunHandoff.context.savedReview.revision, 1);
  assert.equal(
    reloaded.json.rerunHandoff.context.savedReview.sha256,
    ctx.reviewSha256,
    'the Summary handoff remains revision-safe after reload',
  );
  const replay = await api(server, '/api/save', { review: decisions });
  assert.equal(replay.status, 409);
  assert.match(replay.json.error, /reload before saving/);

  const failedCtx = prepared(reviewRepo());
  const failedServer = await startReviewServer(failedCtx, {
    rerunAuthority: () => {
      throw new Error('trusted revision does not resolve');
    },
  });
  t.after(() => failedServer.close());
  const savedWithoutHandoff = await api(failedServer, '/api/save', {
    review: {
      ...failedCtx.review,
      proposals: { 'review-dashboard': { action: 'approve' } },
    },
  });
  assert.equal(
    savedWithoutHandoff.status,
    200,
    'a completed save is not misreported as failed when handoff generation has a gap',
  );
  assert.equal(savedWithoutHandoff.json.rerunHandoff, null);
  assert.match(
    savedWithoutHandoff.json.rerunHandoffError,
    /review was saved.*trusted revision does not resolve/i,
  );
});

test('Audit readers batch before verification and recheck when arriving after dispatch or failure', async () => {
  const started = [Promise.withResolvers(), Promise.withResolvers(), Promise.withResolvers()];
  const work = started.map(() => Promise.withResolvers());
  let runs = 0;
  const flight = auditReadFlight(() => {
    const index = runs++;
    started[index].resolve();
    return work[index].promise;
  });
  const first = flight.read();
  const same = flight.read();
  await started[0].promise;
  const later = flight.read();
  assert.equal(first, same);
  assert.notEqual(first, later);
  assert.equal(runs, 1, 'a late reader does not launch a competing verifier');
  work[0].resolve('first verified result');
  assert.equal(await same, 'first verified result');
  await started[1].promise;
  assert.equal(runs, 2, 'a late reader cannot receive an already-started verification');
  work[1].reject(new Error('proof changed'));
  await assert.rejects(later, /proof changed/);
  const retry = flight.read();
  await started[2].promise;
  work[2].resolve('reverified');
  assert.equal(await retry, 'reverified');
  flight.close();
  await assert.rejects(flight.read(), /closed/);
});

test('Review does not verify Audit for shell or save and does not publish an in-flight result after authority changes', async (t) => {
  const ctx = prepared(reviewRepo());
  saveReview(ctx, freshReview(ctx));
  const markerPath = reviewRerunMarkerPath(ctx.reviewPath);
  const markerAudit = reviewAuditFixture(ctx);
  startReviewRerun({ root: ctx.root, markerPath, audit: markerAudit, review: ctx.review });
  completeReviewRerun({ root: ctx.root, markerPath, audit: markerAudit, review: ctx.review });
  let calls = 0;
  let hold;
  let started;
  const server = await startReviewServer(ctx, {
    async audit() {
      calls++;
      const current = reviewAuditFixture(ctx);
      started?.resolve();
      await hold?.promise;
      return current;
    },
    rerunAuthority: reviewRerunAuthorityFixture,
  });
  t.after(() => server.close());
  const state = () => api(server, '/api/state');
  const audit = () => api(server, '/api/audit');
  assert.equal((await state()).json.auditRefresh.status, 'unchecked');
  assert.equal(calls, 0, 'a matching completion marker alone never runs or verifies Audit');
  assert.equal((await audit()).json.auditRefresh.status, 'current');
  assert.equal((await state()).json.auditRefresh.status, 'unchecked', 'a prior result does not verify new readers');
  assert.equal(calls, 1);
  hold = Promise.withResolvers();
  started = Promise.withResolvers();
  const old = audit();
  await started.promise;
  try {
    assert.equal((await state()).status, 200, 'the shell responds while Audit is in flight');
    const saved = await api(server, '/api/save', { review: ctx.review });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.saved.revision, 2);
    assert.equal(saved.json.auditRefresh.status, 'required');
    assert.equal(calls, 2, 'saving does not run advisory evaluation or depend on an old result');
  } finally {
    hold.resolve();
  }
  assert.equal((await old).status, 409);
  const current = await audit();
  assert.equal(current.status, 200);
  assert.equal(current.json.audit.provenance.review.revision, 2);
  assert.equal(current.json.auditRefresh.status, 'required');
  assert.equal(calls, 3);

  hold = Promise.withResolvers();
  started = Promise.withResolvers();
  const inFlight = audit();
  await started.promise;
  try {
    writeFileSync(join(ctx.root, markerPath), '{}\n');
  } finally {
    hold.resolve();
  }
  assert.equal((await inFlight).status, 409, 'an external marker edit also invalidates publication');
  const retry = await audit();
  assert.equal(retry.status, 200);
  assert.equal(retry.json.auditRefresh.status, 'required');
  assert.match(retry.json.auditRefresh.reason, /marker is invalid/);
  assert.equal(calls, 5);
});

test('the Audit API renders one saved JSON result as Markdown without repository writes', async (t) => {
  const ctx = prepared(reviewRepo());
  saveReview(ctx, {
    ...freshReview(ctx),
    proposals: { 'review-dashboard': { action: 'approve' } },
  });
  const markerPath = reviewRerunMarkerPath(ctx.reviewPath);
  const markerAudit = reviewAuditFixture(ctx);
  startReviewRerun({
    root: ctx.root,
    markerPath,
    audit: markerAudit,
    review: ctx.review,
  });
  completeReviewRerun({
    root: ctx.root,
    markerPath,
    audit: markerAudit,
    review: ctx.review,
  });
  const before = listFiles(ctx.root);
  const server = await startReviewServer(ctx, {
    audit: () => reviewAuditFixture(ctx),
    rerunAuthority: reviewRerunAuthorityFixture,
    rerunMarkerPath: markerPath,
  });
  t.after(() => server.close());

  const response = await api(server, '/api/audit');
  assert.equal(response.status, 200);
  assert.equal(response.json.audit.provenance.review.revision, 1);
  assert.equal(
    response.json.markdown,
    renderReviewAuditMarkdown(response.json.audit),
  );
  assert.equal(response.json.report.sha256, sha256(response.json.markdown));
  assert.equal(
    response.json.report.canonicalAuditSha256,
    response.json.audit.canonicalHash,
  );
  assert.equal(
    response.json.report.markdownBodySha256,
    reviewAuditMarkdownBodyHash(response.json.audit),
  );
  assert.equal(
    response.json.report.fileSha256,
    sha256(response.json.markdown),
  );
  assert.match(response.json.report.path, /review-audit-v4/);
  assert.equal(readFileSync(response.json.report.path, 'utf8'), response.json.markdown);
  assert.doesNotMatch(response.json.markdown, new RegExp(server.token));
  assert.equal(response.json.rerunHandoff.mode, 'update');
  assert.equal(response.json.auditRefresh.status, 'current');
  assert.equal(
    response.json.auditRefresh.completion,
    'completed-with-gaps',
  );
  assert.ok(response.json.auditRefresh.gapCount > 0);
  assert.match(
    response.json.rerunHandoff.prompt,
    new RegExp(
      `^Run the ux-guard Agent Skill[\\s\\S]+^${AUDIT_RERUN_CONTEXT_PREFIX}`,
      'm',
    ),
  );
  const rerunContext = parseAuditRerunPrompt(
    response.json.rerunHandoff.prompt,
  );
  assert.deepEqual(rerunContext, response.json.rerunHandoff.context);
  assert.equal(rerunContext.repositoryRoot, ctx.root);
  assert.deepEqual(rerunContext.candidate, {
    path: ctx.candidatePath,
    sha256: ctx.candidateSha256,
  });
  assert.deepEqual(rerunContext.savedReview, {
    path: ctx.reviewPath,
    revision: 1,
    sha256: ctx.reviewSha256,
  });
  assert.deepEqual(rerunContext.inactivePreview, {
    path: ctx.previewPath,
    sha256: 'b'.repeat(64),
  });
  assert.deepEqual(rerunContext.trustedBase, {
    ref: 'HEAD',
    commit: 'a'.repeat(40),
  });
  assert.deepEqual(rerunContext.safety, {
    advisoryOnly: true,
    activateCatalog: false,
    changePolicy: false,
    changeEnforcement: false,
  });
  assert.equal(
    createAuditRerunHandoff(ctx.root, reviewRerunAuthorityFixture(ctx)).prompt,
    response.json.rerunHandoff.prompt,
    'the same saved audit deterministically produces the same handoff prompt',
  );
  assert.doesNotMatch(
    response.json.rerunHandoff.prompt,
    new RegExp(server.token),
  );
  assert.doesNotMatch(
    response.json.rerunHandoff.prompt,
    /https?:\/\/127\.0\.0\.1|#token=/,
  );
  assert.match(
    response.json.rerunHandoff.prompt,
    /If any value changed, stop and ask me to copy/,
  );
  assert.match(
    response.json.rerunHandoff.prompt,
    /missing\s+mappings, missing bindings, unobserved evidence, unscored interfaces/,
  );
  assert.match(
    response.json.rerunHandoff.prompt,
    /policy and enforcement stayed inactive/,
  );
  assert.match(
    response.json.rerunHandoff.prompt,
    /exactly\s+one versioned pattern-context envelope for every successful journey/,
  );
  assert.match(
    response.json.rerunHandoff.prompt,
    /stale candidate\/manifest provenance.*leave the marker in progress/s,
  );
  assert.deepEqual(listFiles(ctx.root), before);

  const rejected = await api(server, '/api/audit', {});
  assert.equal(rejected.status, 405);
  assert.deepEqual(listFiles(ctx.root), before);
});

test('closing from the app stops the server and the review command exits cleanly', async () => {
  const root = prepared(reviewRepo()).root;
  const output = capture();
  const running = main(['--root', root, 'review', '--no-open'], output.io);
  let url = null;
  for (let attempt = 0; attempt < 200 && !url; attempt += 1) {
    url = /Open (http:\/\/127\.0\.0\.1:\d+\/#token=[0-9a-f]+)/.exec(output.out)?.[1] ?? null;
    if (!url) await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.ok(url, output.out + output.err);
  assert.match(output.out, /Bound to 127\.0\.0\.1 only/);
  assert.match(output.out, /Saved Approve decisions are authoritative use-case intent/);
  assert.match(output.out, /does not activate the\s+catalog, check in files, or enable enforcement/);
  const { port } = new URL(url);
  const token = url.split('#token=')[1];
  const closed = await call({ port: Number(port), token }, {
    method: 'POST',
    path: '/api/close',
    headers: { 'x-ux-guard-token': token, 'content-type': 'application/json' },
    body: {},
  });
  assert.equal(closed.status, 200);
  assert.equal(await running, 0);
  assert.match(output.out, /closed\. Saved approvals remain authoritative; catalog activation is unchanged/);
});

test('persistent review sessions are private, reusable, port-bound, and rotate only when deleted', () => {
  const root = reviewRepo();
  const relativePath = '.runtime/review-session.json';
  const path = join(root, relativePath);
  const created = loadOrCreateReviewSession(root, relativePath);
  assert.match(created.token, /^[0-9a-f]{64}$/);
  assert.equal(created.port, null);
  if (process.platform !== 'win32') {
    assert.equal(statSync(path).mode & 0o777, 0o600);
  }

  const assigned = persistReviewSessionPort(created, 62510);
  assert.equal(assigned.port, 62510);
  const reused = loadOrCreateReviewSession(root, relativePath);
  assert.equal(reused.token, created.token);
  assert.equal(reused.port, 62510);
  assert.throws(
    () =>
      loadOrCreateReviewSession(root, relativePath, {
        requestedPort: 62511,
      }),
    /conflicts with persistent review session port 62510/,
  );

  rmSync(path);
  const rotated = loadOrCreateReviewSession(root, relativePath, {
    requestedPort: 62510,
  });
  assert.notEqual(rotated.token, created.token);
  assert.equal(rotated.port, 62510);
});

test('persistent review sessions reject traversal, symlinks, permissive modes, and invalid schemas', () => {
  const root = reviewRepo();
  assert.throws(
    () => loadOrCreateReviewSession(root, '../review-session.json'),
    /must stay inside the repository root/,
  );
  const linkedDirectoryTarget = join(root, 'linked-directory-target');
  mkdirSync(linkedDirectoryTarget);
  symlinkSync(linkedDirectoryTarget, join(root, 'linked-directory'));
  assert.throws(
    () =>
      loadOrCreateReviewSession(
        root,
        'linked-directory/review-session.json',
      ),
    /directory .* must not be a symbolic link/,
  );

  const path = join(root, 'session.json');
  writeFileSync(path, '{}\n', { mode: 0o600 });
  assert.throws(
    () => loadOrCreateReviewSession(root, path),
    /unsupported schema/,
  );

  writeFileSync(
    path,
    `${JSON.stringify({
      kind: 'ux-guard-review-session',
      version: 1,
      token: 'too-short',
      port: 62510,
      createdAt: new Date().toISOString(),
    })}\n`,
  );
  assert.throws(
    () => loadOrCreateReviewSession(root, path),
    /32 random bytes encoded as 64 lowercase hexadecimal/,
  );

  writeFileSync(
    path,
    `${JSON.stringify({
      kind: 'ux-guard-review-session',
      version: 1,
      token: 'a'.repeat(64),
      port: 62510,
      createdAt: new Date().toISOString(),
    })}\n`,
  );
  if (process.platform !== 'win32') {
    chmodSync(path, 0o644);
    assert.throws(
      () => loadOrCreateReviewSession(root, path),
      /permissions 0600; found 644/,
    );
  }

  rmSync(path);
  const target = join(root, 'target.json');
  writeFileSync(target, '{}\n', { mode: 0o600 });
  symlinkSync(target, path);
  assert.throws(
    () => loadOrCreateReviewSession(root, path),
    /must not be a symbolic link/,
  );
});

test('one persistent CLI link cold-loads before and after a controlled restart', async () => {
  const root = prepared(reviewRepo()).root;
  const sessionFile = join(root, '.runtime/review-session.json');
  const start = async () => {
    const output = capture();
    const running = main(
      [
        '--root',
        root,
        'review',
        '--session-file',
        sessionFile,
        '--no-open',
      ],
      output.io,
    );
    let url = null;
    for (let attempt = 0; attempt < 200 && !url; attempt += 1) {
      url =
        /Open (http:\/\/127\.0\.0\.1:\d+\/#token=[0-9a-f]+)/.exec(
          output.out,
        )?.[1] ?? null;
      if (!url) await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.ok(url, output.out + output.err);
    return { output, running, url };
  };
  const stop = async ({ running, url }) => {
    const parsed = new URL(url);
    const token = url.split('#token=')[1];
    const response = await call(
      { port: Number(parsed.port), token },
      {
        method: 'POST',
        path: '/api/close',
        headers: {
          'x-ux-guard-token': token,
          'content-type': 'application/json',
        },
        body: {},
      },
    );
    assert.equal(response.status, 200);
    assert.equal(await running, 0);
  };

  const first = await start();
  const firstUrl = new URL(first.url);
  const firstToken = first.url.split('#token=')[1];
  assert.equal(
    (
      await call(
        { port: Number(firstUrl.port), token: firstToken },
        { path: '/' },
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await call(
        { port: Number(firstUrl.port), token: firstToken },
        {
          path: '/api/state',
          headers: { 'x-ux-guard-token': firstToken },
        },
      )
    ).status,
    200,
  );
  if (process.platform !== 'win32') {
    assert.equal(statSync(sessionFile).mode & 0o777, 0o600);
  }
  assert.match(first.output.out, /private, persistent URL/);
  assert.match(first.output.out, /Delete the\s+session file to rotate/);
  await stop(first);

  const second = await start();
  assert.equal(second.url, first.url);
  const secondUrl = new URL(second.url);
  const secondToken = second.url.split('#token=')[1];
  assert.equal(
    (
      await call(
        { port: Number(secondUrl.port), token: secondToken },
        { path: '/app.js' },
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await call(
        { port: Number(secondUrl.port), token: secondToken },
        {
          path: '/api/state',
          headers: { 'x-ux-guard-token': secondToken },
        },
      )
    ).status,
    200,
  );
  await stop(second);
});

test('review sessions remain ephemeral by default', async () => {
  const ctx = prepared(reviewRepo());
  const first = await startReviewServer(ctx);
  const firstToken = first.token;
  await first.close();
  const second = await startReviewServer(ctx);
  assert.notEqual(second.token, firstToken);
  await second.close();
});
