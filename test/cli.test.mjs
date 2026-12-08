import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { main } from '../lib/cli.mjs';
import {
  createUiPatternVisualManifest,
  finalizeUiPatternReview,
  parseUiPatternCandidate,
  parseUiPatternReview,
  serializeUiPatternArtifact,
} from '../lib/ui-patterns.mjs';
import { createJourneyPolicy } from '../lib/journey-policy.mjs';
import { createJourneyRecorder, createJourneyReport } from '../lib/journeys.mjs';
import {
  REQUIREMENT,
  observationRule,
  ownerTargets,
  runFor,
} from './contract-helpers.mjs';
import { CATALOG, NAV, PAGE, capture, config, tempRepo } from './helpers.mjs';

function repo(extra = {}) {
  return tempRepo({
    '.uxguard.json': config(),
    'ux/use-cases.yml': CATALOG,
    'src/nav.tsx': NAV,
    'src/Page.tsx': PAGE,
    ...extra,
  });
}

async function run(root, ...args) {
  const output = capture();
  const code = await main(['--root', root, ...args], output.io);
  return { code, out: output.out, err: output.err };
}

test('collector doctor reports capability and fails closed on unattested proof', async () => {
  const root = tempRepo({
    'candidate.json': {
      kind: 'ux-guard-ui-pattern-candidate',
      version: 2,
      patterns: [],
    },
    'context.json': {
      kind: 'ux-guard-ui-pattern-context-envelope',
      version: 1,
      checkpoints: [
        {
          screenshot: { sha256: 'a'.repeat(64) },
          dom: { sha256: 'b'.repeat(64) },
        },
      ],
      observations: [
        {
          id: 'legacy-proof',
          visualEvidenceMode: 'element-observation',
        },
      ],
    },
  });
  const result = await run(
    root,
    'collector',
    'doctor',
    '--candidate',
    'candidate.json',
    '--context-envelope',
    'context.json',
    '--format',
    'json',
  );
  assert.equal(result.code, 1);
  const report = JSON.parse(result.out);
  assert.equal(report.status, 'failed-closed');
  assert.equal(report.level, 'checkpoint-context');
  assert.equal(report.capabilities.elementProof, false);
  assert.equal(report.counts.rejectedElementProof, 1);
});

function journeyPolicy({ rules = [] } = {}) {
  return createJourneyPolicy(
    [
      {
        useCaseId: 'create-record',
        journeyId: 'standard',
        variant: 'canonical',
        intent: {
          summary: 'Create a record.',
          steps: ['Open the form.', 'Enter the required details.', 'Create the record.'],
          success: 'The accepted record appears.',
        },
        approval: { status: 'owner-approved', approvedBy: 'product-owner' },
        automation: { status: 'bound', source: 'e2e/create-record.spec.ts' },
        measurements: { explicit: ['modalDepth'], elapsed: null },
      },
    ],
    { rules },
  );
}

function journeyReport(reviewed, { finding = false } = {}) {
  const recorder = createJourneyRecorder({
    useCaseId: 'create-record',
    journeyId: 'standard',
    metrics: ['modalDepth'],
  });
  recorder.beginStep('add');
  recorder.observeModalDepth(1);
  if (finding) {
    recorder.observe('field-required', {
      concept: 'workspace',
      label: 'Workspace',
      required: true,
      edited: true,
    });
  }
  recorder.endStep();
  return createJourneyReport([recorder.finish({ status: 'successful' })], {
    catalog: ['create-record'],
    policy: reviewed,
    run: runFor(reviewed, ['successful'], {
      adapters: { playwright: '1', repetitions: '3' },
      artifacts: [
        {
          id: 'journey-shards',
          path: 'test-results/ux-guard/shards',
          sha256: 'a'.repeat(64),
        },
      ],
    }),
  });
}

test('init, clean scan, canary, and check pass on a fresh repository', async () => {
  const root = repo();
  assert.equal((await run(root, 'patterns', 'init')).code, 0);
  assert.equal((await run(root, 'patterns', 'init')).code, 2);
  assert.equal((await run(root, 'patterns', 'scan')).code, 0);
  assert.equal((await run(root, 'patterns', 'canary')).code, 0);
  assert.equal((await run(root, 'baseline', 'canary')).code, 0);
  const check = await run(root, 'check');
  assert.equal(check.code, 0);
  assert.match(check.out, /Unmapped:\n {2}- dashboard: Dashboard \/dashboard/);
});

test('growth fails the scan and update refuses it without explicit acceptance', async () => {
  const root = repo();
  await run(root, 'patterns', 'init');
  writeFileSync(join(root, 'src/Page.tsx'), PAGE.replace('size="xs"', 'size="xl"'));
  const scan = await run(root, 'patterns', 'scan', '--format', 'json');
  assert.equal(scan.code, 1);
  assert.deepEqual(
    JSON.parse(scan.out).patterns.findings.map((finding) => [finding.rule, finding.value]),
    [['new-control-value', 'xl']],
  );
  assert.equal((await run(root, 'patterns', 'update')).code, 1);
  assert.equal((await run(root, 'patterns', 'update', '--accept-growth')).code, 0);
  assert.equal((await run(root, 'patterns', 'scan')).code, 0);
});

test('patterns prepare-review creates finite inactive artifacts and never overwrites', async () => {
  const root = repo();
  await run(root, 'patterns', 'init');
  const prepared = await run(
    root,
    'patterns',
    'prepare-review',
    '--format',
    'json',
  );
  assert.equal(prepared.code, 0);
  const summary = JSON.parse(prepared.out).uiPatterns;
  assert.ok(summary.files > 0);
  assert.ok(summary.patterns >= summary.debtPatterns);
  assert.equal(summary.paths.review, 'ux-guard/ui-pattern-review.json');
  const candidatePath = join(root, summary.paths.candidate);
  const reviewPath = join(root, summary.paths.review);
  const previewPath = join(root, summary.paths.preview);
  const before = [candidatePath, reviewPath, previewPath].map((path) =>
    readFileSync(path, 'utf8'),
  );
  const candidate = JSON.parse(before[0]);
  const review = JSON.parse(before[1]);
  const preview = JSON.parse(before[2]);
  assert.equal(candidate.approval.activatesPolicy, false);
  assert.equal(review.revision, 0);
  assert.deepEqual(review.decisions, {});
  assert.equal(preview.approval.activatesEnforcement, false);
  assert.equal((await run(root, 'patterns', 'prepare-review')).code, 2);
  assert.deepEqual(
    [candidatePath, reviewPath, previewPath].map((path) =>
      readFileSync(path, 'utf8'),
    ),
    before,
  );
});

test('patterns migrate-semantic-review preserves stable raw decisions and unrelated review bytes', async () => {
  const rawConfig = config();
  rawConfig.patterns.components = {
    module: '@example/ui',
    names: ['Button', 'ActionIcon'],
    props: ['size', 'variant'],
  };
  const root = repo({
    '.uxguard.json': rawConfig,
    'src/Page.tsx':
      `import { Button, ActionIcon } from '@example/ui';\n` +
      `export function Page() { return <><Button variant="filled">Create</Button>` +
      `<ActionIcon size="sm" variant="outline" aria-label="Edit" /></>; }\n`,
    'ux/review/use-case-review.json': '{"revision":4,"preserve":"exact"}\n',
  });
  await run(root, 'patterns', 'init');
  await run(root, 'patterns', 'prepare-review');
  const candidatePath = join(root, 'ux-guard/ui-pattern-candidate.json');
  const reviewPath = join(root, 'ux-guard/ui-pattern-review.json');
  const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
  const review = JSON.parse(readFileSync(reviewPath, 'utf8'));
  const rawPattern = candidate.patterns.find(
    ({ matcher }) => matcher.kind === 'component-props',
  );
  review.decisions[rawPattern.id] = {
    status: 'approved',
    rationale: 'Preserve this raw decision.',
    allowedContexts: ['Legacy context'],
  };
  writeFileSync(
    reviewPath,
    serializeUiPatternArtifact(
      finalizeUiPatternReview(review, candidate),
    ),
  );
  const unrelatedPath = join(root, 'ux/review/use-case-review.json');
  const unrelatedBefore = readFileSync(unrelatedPath, 'utf8');

  rawConfig.patterns.components.evidenceProps = ['color', 'component'];
  rawConfig.patterns.semantic = { profile: 'action-buttons-v1' };
  writeFileSync(
    join(root, '.uxguard.json'),
    `${JSON.stringify(rawConfig, null, 2)}\n`,
  );
  const migrated = await run(
    root,
    'patterns',
    'migrate-semantic-review',
  );
  assert.equal(migrated.code, 0, migrated.err);
  assert.match(migrated.out, /10 semantic candidates/);
  assert.match(migrated.out, /policy and enforcement remain inactive/);
  const nextCandidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
  const nextReview = JSON.parse(readFileSync(reviewPath, 'utf8'));
  assert.equal(
    nextCandidate.source.configuration.sha256,
    createHash('sha256')
      .update(readFileSync(join(root, '.uxguard.json')))
      .digest('hex'),
  );
  assert.equal(nextCandidate.implementationVariants.length, 2);
  assert.equal(
    nextCandidate.patterns.filter(
      ({ patternType }) => patternType === 'semantic-pattern',
    ).length,
    10,
  );
  assert.deepEqual(
    nextReview.legacyImplementationDecisions[rawPattern.id],
    review.decisions[rawPattern.id],
  );
  assert.deepEqual(nextReview.decisions, {});
  assert.equal(nextReview.revision, 0);
  assert.equal(readFileSync(unrelatedPath, 'utf8'), unrelatedBefore);
  assert.equal(
    JSON.parse(
      readFileSync(
        join(root, 'ux-guard/ui-pattern-catalog.preview.json'),
        'utf8',
      ),
    ).approval.activatesEnforcement,
    false,
  );
});

test('patterns migrate-semantic-review can write a shadow review without changing saved owner intent', async () => {
  const rawConfig = config();
  rawConfig.patterns.components = {
    module: '@example/ui',
    names: [
      'Button',
      'ActionIcon',
      'Text',
      'Alert',
      'Notification',
    ],
    props: ['variant'],
  };
  const root = repo({
    '.uxguard.json': rawConfig,
    'src/Page.tsx':
      `import { Alert } from '@example/ui';\n` +
      `export function Page() { return <Alert>Guidance</Alert>; }\n`,
  });
  await run(root, 'patterns', 'init');
  await run(root, 'patterns', 'prepare-review');
  const savedReviewPath = join(root, 'ux-guard/ui-pattern-review.json');
  const savedReviewBefore = readFileSync(savedReviewPath, 'utf8');
  rawConfig.patterns.semantic = { profile: 'design-system-v1' };
  writeFileSync(
    join(root, '.uxguard.json'),
    `${JSON.stringify(rawConfig, null, 2)}\n`,
  );
  const shadowPath = 'ux-guard/ui-pattern-review.shadow.json';
  const migrated = await run(
    root,
    'patterns',
    'migrate-semantic-review',
    '--ui-pattern-review-output',
    shadowPath,
  );
  assert.equal(migrated.code, 0, migrated.err);
  assert.equal(readFileSync(savedReviewPath, 'utf8'), savedReviewBefore);
  const candidate = JSON.parse(
    readFileSync(
      join(root, 'ux-guard/ui-pattern-candidate.json'),
      'utf8',
    ),
  );
  const shadow = JSON.parse(
    readFileSync(join(root, shadowPath), 'utf8'),
  );
  assert.equal(shadow.candidate.canonicalHash, candidate.canonicalHash);
  assert.equal(shadow.revision, 0);
  assert.ok(
    candidate.patterns.some(
      ({ id }) =>
        id === 'ui-pattern.semantic.contextual-guidance-alert',
    ),
  );
  assert.match(migrated.out, new RegExp(shadowPath));

  const refreshed = await run(
    root,
    'patterns',
    'migrate-semantic-review',
    '--ui-pattern-review-output',
    shadowPath,
  );
  assert.equal(refreshed.code, 0, refreshed.err);
  assert.equal(readFileSync(savedReviewPath, 'utf8'), savedReviewBefore);
  const refreshedCandidate = JSON.parse(
    readFileSync(
      join(root, 'ux-guard/ui-pattern-candidate.json'),
      'utf8',
    ),
  );
  const refreshedShadow = JSON.parse(
    readFileSync(join(root, shadowPath), 'utf8'),
  );
  assert.equal(
    refreshedShadow.candidate.canonicalHash,
    refreshedCandidate.canonicalHash,
  );
  assert.equal(refreshedShadow.revision, 0);
});

test('patterns attach-visuals preserves review intent and rejects modified image bytes', async () => {
  const root = repo();
  await run(root, 'patterns', 'init');
  await run(root, 'patterns', 'prepare-review');
  const candidatePath = join(root, 'ux-guard/ui-pattern-candidate.json');
  const reviewPath = join(root, 'ux-guard/ui-pattern-review.json');
  const candidateBefore = JSON.parse(readFileSync(candidatePath, 'utf8'));
  const reviewBefore = readFileSync(reviewPath, 'utf8');
  const pattern = candidateBefore.patterns.find(
    ({ category }) => category === 'controls-components',
  );
  const bytes = Buffer.from('assessment image');
  const assetPath =
    'ux-guard/evidence/ui-patterns/assets/button.png';
  mkdirSync(join(root, 'ux-guard/evidence/ui-patterns/assets'), {
    recursive: true,
  });
  writeFileSync(join(root, assetPath), bytes);
  const manifest = createUiPatternVisualManifest({
    source: { producer: 'test' },
    patterns: [
      {
        patternId: pattern.id,
        status: 'available',
        reason: null,
        contextReason: null,
        assets: [
          {
            id: 'button-normal',
            kind: 'specimen',
            path: assetPath,
            sha256:
              `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
            mediaType: 'image/png',
            width: 10,
            height: 10,
            alt: 'Product-themed Button specimen.',
            state: 'normal',
            variantLabel: 'Button normal',
            source: { type: 'test' },
          },
        ],
      },
    ],
  });
  writeFileSync(
    join(root, 'ux-guard/evidence/ui-patterns/manifest.json'),
    serializeUiPatternArtifact(manifest),
  );
  const attached = await run(root, 'patterns', 'attach-visuals');
  assert.equal(attached.code, 0);
  assert.equal(readFileSync(reviewPath, 'utf8'), reviewBefore);
  const candidateAfter = JSON.parse(readFileSync(candidatePath, 'utf8'));
  assert.equal(
    candidateAfter.canonicalHash,
    candidateBefore.canonicalHash,
  );
  assert.equal(
    candidateAfter.patterns.find(({ id }) => id === pattern.id)
      .visualEvidence.assets[0].id,
    'button-normal',
  );

  writeFileSync(join(root, assetPath), 'modified');
  const rejected = await run(root, 'patterns', 'attach-visuals');
  assert.equal(rejected.code, 2);
  assert.match(rejected.err, /does not match its manifest SHA-256/);
  assert.equal(readFileSync(reviewPath, 'utf8'), reviewBefore);
});

test('explicit pattern refresh binds the selected review and stages an exact repeatable bundle', async () => {
  const rawConfig = config();
  rawConfig.patterns.components = {
    module: '@example/ui', names: ['Button', 'ActionIcon', 'Alert', 'Text'], props: ['variant'],
  };
  rawConfig.patterns.semantic = { profile: 'design-system-v1' };
  const root = repo({
    '.uxguard.json': rawConfig,
    'src/Page.tsx': `import { Alert } from '@example/ui'; export const Page = () => <Alert>Guidance</Alert>;`,
  });
  const initialized = await run(root, 'patterns', 'init');
  assert.equal(initialized.code, 0, initialized.err);
  assert.equal((await run(root, 'patterns', 'prepare-review')).code, 0);
  const directory = 'ux-guard/assessment';
  const candidatePath = 'ux-guard/ui-pattern-candidate.json';
  const reviewPath = 'ux-guard/ui-pattern-review.json';
  const previewPath = 'ux-guard/ui-pattern-catalog.preview.json';
  const selected = 'ux-guard/owner-staged.json';
  const bytes = (path) => readFileSync(join(root, path), 'utf8');
  const candidate = parseUiPatternCandidate(bytes(candidatePath));
  const review = parseUiPatternReview(bytes(reviewPath), candidate);
  review.revision = 9;
  const patternId = candidate.patterns.find(({ matcher }) => matcher.kind === 'semantic-pattern').id;
  review.decisions[patternId] = {
    status: 'candidate', allowedContexts: [], rationale: 'Keep my pending assessment.',
  };
  const ownerBytes = serializeUiPatternArtifact(finalizeUiPatternReview(review, candidate));
  writeFileSync(join(root, selected), ownerBytes);
  writeFileSync(join(root, reviewPath), 'conflicting default');
  const protectedPaths = [candidatePath, previewPath, reviewPath, selected];
  const before = protectedPaths.map(bytes);

  const cmd = ['patterns', 'migrate-semantic-review', '--ui-pattern-review', selected,
    '--ui-pattern-output-dir', directory];
  const first = await run(root, ...cmd);
  assert.equal(first.code, 0, first.err);
  const { paths, sourceReview, reviewRevision } = JSON.parse(first.out);
  assert.equal(sourceReview, selected);
  assert.equal(reviewRevision, 9);
  const reboundCandidate = parseUiPatternCandidate(bytes(paths.candidate));
  const rebound = parseUiPatternReview(bytes(paths.review), reboundCandidate);
  assert.equal(rebound.candidate.path, paths.candidate);
  assert.deepEqual(rebound.decisions, review.decisions);
  assert.equal(JSON.parse(bytes(paths.preview)).source.reviewCanonicalHash, rebound.canonicalHash);
  assert.deepEqual(protectedPaths.map(bytes), before);
  const outputs = Object.values(paths).map(bytes);
  const retry = await run(root, ...cmd);
  assert.deepEqual(retry, first);
  assert.deepEqual(Object.values(paths).map(bytes), outputs);

  writeFileSync(join(root, paths.preview), 'not the generated preview');
  const consumption = await run(root, 'patterns', 'migrate-semantic-review',
    '--ui-pattern-bundle', directory, '--ui-pattern-output-dir', 'ux-guard/next');
  assert.equal(consumption.code, 2);
  assert.match(consumption.err, /preview.*does not bind/);
  assert.ok(!existsSync(join(root, 'ux-guard/next')));
});

test('explicit pattern refresh refuses missing selection, unsafe paths and nonmatching output', async () => {
  const root = repo();
  assert.equal((await run(root, 'patterns', 'init')).code, 0);
  assert.equal((await run(root, 'patterns', 'prepare-review')).code, 0);
  const attach = ['patterns', 'attach-visuals'];
  const defaultReview = 'ux-guard/ui-pattern-review.json';
  const manifestPath = 'ux-guard/evidence/ui-patterns/manifest.json';
  mkdirSync(join(root, 'ux-guard/evidence/ui-patterns'), { recursive: true });
  const manifest = serializeUiPatternArtifact(createUiPatternVisualManifest({
    source: { producer: 'test' }, patterns: [],
  }));
  writeFileSync(join(root, manifestPath), manifest);
  const saved = readFileSync(join(root, defaultReview), 'utf8');
  const cases = [
    [['--ui-pattern-review', 'ux-guard/absent.json', '--ui-pattern-output-dir', 'ux-guard/out'], /Selected UI-pattern review.*unavailable/],
    [['--ui-pattern-review', '../review.json', '--ui-pattern-output-dir', 'ux-guard/out'], /must stay within/],
    [['--ui-pattern-review', defaultReview], /requires --ui-pattern-output-dir/],
    [['--ui-pattern-review', defaultReview, '--ui-pattern-output-dir', 'ux-guard'], /already exists with different/],
    [['--ui-pattern-review', defaultReview, '--ui-pattern-output-dir', 'ux-guard/out', '--ui-pattern-manifest', manifestPath], /exact discovery candidate bytes/],
  ];
  for (const [args, error] of cases) {
    const result = await run(root, ...attach, ...args);
    assert.equal(result.code, 2, result.err);
    assert.match(result.err, error);
    assert.equal(readFileSync(join(root, defaultReview), 'utf8'), saved);
    assert.ok(!existsSync(join(root, 'ux-guard/out')));
  }
  symlinkSync('evidence', join(root, 'ux-guard/link'));
  const symbolic = await run(root, ...attach, '--ui-pattern-output-dir', 'ux-guard/link/out');
  assert.equal(symbolic.code, 2);
  assert.match(symbolic.err, /not a symbolic link/);
  assert.ok(!existsSync(join(root, 'ux-guard/evidence/out')));

  const candidateBytes = readFileSync(join(root, 'ux-guard/ui-pattern-candidate.json'), 'utf8');
  writeFileSync(join(root, manifestPath), serializeUiPatternArtifact(createUiPatternVisualManifest({
    source: {
      producer: 'test',
      candidateCanonicalHash: parseUiPatternCandidate(candidateBytes).canonicalHash,
      candidateSha256: `sha256:${createHash('sha256').update(candidateBytes).digest('hex')}`,
    },
    patterns: [],
  })));
  const valid = await run(root, ...attach, '--ui-pattern-review', defaultReview,
    '--ui-pattern-manifest', manifestPath, '--ui-pattern-output-dir', 'ux-guard/out');
  assert.equal(valid.code, 0, valid.err);
  const staged = parseUiPatternCandidate(readFileSync(join(root, JSON.parse(valid.out).paths.candidate), 'utf8'));
  assert.equal(staged.visualManifest.path, manifestPath);
  assert.equal(readFileSync(join(root, defaultReview), 'utf8'), saved);
});

test('staged refresh verifies a disjoint prior pack when a fresh producer reuses evidence paths', async () => {
  const root = repo();
  const write = (path, contents) => {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contents);
  };
  const read = (path) => readFileSync(join(root, path));
  const hash = (bytes) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
  assert.equal((await run(root, 'patterns', 'init')).code, 0);
  assert.equal((await run(root, 'patterns', 'prepare-review')).code, 0);
  const candidatePath = 'ux-guard/ui-pattern-candidate.json';
  const review = 'ux-guard/ui-pattern-review.json';
  const evidence = 'ux-guard/evidence/ui-patterns';
  const manifestPath = `${evidence}/manifest.json`;
  const assetPath = `${evidence}/button.png`;
  const archive = 'ux-guard/archived';
  const discovered = parseUiPatternCandidate(read(candidatePath).toString('utf8'));
  const patternId = discovered.patterns.find(({ category }) => category === 'controls-components').id;
  const screenshot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l3sAAAAASUVORK5CYII=', 'base64');
  const fresh = Buffer.concat([screenshot, Buffer.from([0])]);
  function manifest(image, source) {
    return serializeUiPatternArtifact(createUiPatternVisualManifest({
      source,
      patterns: [{ patternId, status: 'available', reason: null, contextReason: null, assets: [{
        id: 'button-normal', kind: 'specimen', path: assetPath, sha256: hash(image),
        mediaType: 'image/png', width: 1, height: 1, alt: 'Product specimen.',
        state: 'normal', variantLabel: 'Button normal', source: { type: 'test' },
      }] }],
    }));
  }
  write(assetPath, screenshot);
  write(manifestPath, manifest(screenshot, { producer: 'test' }));
  const attached = await run(root, 'patterns', 'attach-visuals');
  assert.equal(attached.code, 0, attached.err);
  const selectedCandidate = read(candidatePath);
  const selectedReview = read(review);
  const priorManifest = read(manifestPath);
  for (const [path, bytes] of [[candidatePath, selectedCandidate], [manifestPath, priorManifest], [assetPath, screenshot]]) {
    write(`${archive}/${path}`, bytes);
  }
  write(assetPath, fresh);
  write(manifestPath, manifest(fresh, {
    producer: 'test', candidateSha256: hash(selectedCandidate),
    candidateCanonicalHash: parseUiPatternCandidate(selectedCandidate.toString('utf8')).canonicalHash,
  }));
  const attach = ['patterns', 'attach-visuals', '--ui-pattern-review', review, '--ui-pattern-manifest', manifestPath];
  const unisolated = await run(root, ...attach, '--ui-pattern-output-dir', 'ux-guard/none');
  assert.equal(unisolated.code, 2);
  assert.match(unisolated.err, /does not match the candidate binding/);
  const scoped = [...attach, '--ui-pattern-prior-pack-root', archive];
  const cmd = [...scoped, '--ui-pattern-output-dir', 'ux-guard/refreshed'];
  const result = await run(root, ...cmd);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(await run(root, ...cmd), result);
  const paths = JSON.parse(result.out).paths;
  const candidate = parseUiPatternCandidate(read(paths.candidate).toString('utf8'));
  assert.equal(candidate.visualManifest.sha256, hash(read(manifestPath)));
  assert.equal(candidate.patterns.find(({ id }) => id === patternId).visualEvidence.assets[0].sha256, hash(fresh));
  assert.deepEqual(read(review), selectedReview);
  assert.deepEqual(read(candidatePath), selectedCandidate);
  assert.deepEqual(read(`${archive}/${manifestPath}`), priorManifest);
  assert.deepEqual(read(`${archive}/${assetPath}`), screenshot);

  const inside = await run(root, ...scoped, '--ui-pattern-output-dir', `${archive}/out`);
  assert.equal(inside.code, 2);
  assert.match(inside.err, /may not be written into the prior/);
  write(`${archive}/${candidatePath}`, Buffer.concat([selectedCandidate, Buffer.from('\n')]));
  const wrongCandidate = await run(root, ...scoped, '--ui-pattern-output-dir', 'ux-guard/invalid');
  assert.equal(wrongCandidate.code, 2);
  assert.match(wrongCandidate.err, /exact selected candidate bytes/);
  write(`${archive}/${candidatePath}`, selectedCandidate);
  write(`${archive}/${assetPath}`, fresh);
  const wrongAsset = await run(root, ...scoped, '--ui-pattern-output-dir', 'ux-guard/invalid');
  assert.equal(wrongAsset.code, 2);
  assert.match(wrongAsset.err, /does not match its candidate SHA-256/);
  write(`${archive}/${assetPath}`, screenshot);
  write(manifestPath, priorManifest);
  const conflictingFreshAsset = await run(root, ...scoped, '--ui-pattern-output-dir', 'ux-guard/invalid');
  assert.equal(conflictingFreshAsset.code, 2);
  assert.match(conflictingFreshAsset.err, /does not match its candidate SHA-256/);
  assert.ok(!existsSync(join(root, 'ux-guard/invalid')));
});

test('check JSON is one deterministic document with explicit result and exit semantics', async () => {
  const failed = await run(repo(), 'check', '--format', 'json');
  assert.equal(failed.code, 2);
  assert.equal(failed.out, '');

  const root = repo();
  await run(root, 'patterns', 'init');

  const clean = await run(root, 'check', '--format', 'json');
  assert.equal(clean.code, 0);
  assert.equal(clean.err, '');
  assert.equal((await run(root, 'check', '--format', 'json')).out, clean.out);
  const cleanDocument = JSON.parse(clean.out);
  assert.deepEqual(
    {
      version: cleanDocument.version,
      command: cleanDocument.command,
      status: cleanDocument.status,
      exitCode: cleanDocument.exitCode,
      catalog: cleanDocument.catalog.status,
      patterns: cleanDocument.patterns.status,
    },
    {
      version: 2,
      command: 'check',
      status: 'clean',
      exitCode: 0,
      catalog: 'clean',
      patterns: 'clean',
    },
  );
  assert.ok(Array.isArray(cleanDocument.catalog.findings));
  assert.ok(Array.isArray(cleanDocument.patterns.findings));

  writeFileSync(join(root, 'src/Page.tsx'), PAGE.replace('size="xs"', 'size="xl"'));
  const findings = await run(root, 'check', '--format', 'json');
  assert.equal(findings.code, 1);
  const findingsDocument = JSON.parse(findings.out);
  assert.equal(findingsDocument.status, 'findings');
  assert.equal(findingsDocument.exitCode, 1);
  assert.equal(findingsDocument.catalog.status, 'clean');
  assert.equal(findingsDocument.patterns.status, 'findings');
  assert.deepEqual(
    findingsDocument.patterns.findings.map(({ rule, value }) => [rule, value]),
    [['new-control-value', 'xl']],
  );
});

test('check reports configured journey lifecycle and advisory verdicts in one JSON document', async () => {
  const reviewed = journeyPolicy();
  const root = repo({
    '.uxguard.json': config({
      journeys: {
        policy: 'ux/journey-policy.json',
        report: 'test-results/ux-guard/journeys.json',
      },
    }),
    'ux/journey-policy.json': reviewed,
    'test-results/ux-guard/journeys.json': journeyReport(reviewed),
  });
  await run(root, 'patterns', 'init');

  const result = await run(root, 'check', '--format', 'json');
  assert.equal(result.code, 0);
  const document = JSON.parse(result.out);
  assert.equal(document.status, 'clean');
  assert.equal(document.journeys.status, 'measurement-only');
  assert.equal(document.journeys.rollout, 'advisory');
  assert.equal(document.journeys.reportPresent, true);
  assert.equal(document.journeys.coverage.measuredVariants, 1);
  assert.deepEqual(document.journeys.coverage.findings, []);
  assert.equal(document.journeys.verdicts.rollout, 'advisory');
  assert.equal(document.journeys.verdicts.quality.verdict, 'acceptable');
  assert.equal(document.journeys.verdicts.useCases[0].verdict, 'acceptable');
  assert.equal(Object.hasOwn(document.journeys, 'passed'), false);
  assert.equal(Object.hasOwn(document.journeys, 'score'), false);
});

test('missing journey measurements stay advisory and malformed reports fail closed', async () => {
  const reviewed = journeyPolicy();
  const files = {
    '.uxguard.json': config({
      journeys: {
        policy: 'ux/journey-policy.json',
        report: 'test-results/ux-guard/journeys.json',
      },
    }),
    'ux/journey-policy.json': reviewed,
  };
  const root = repo(files);
  await run(root, 'patterns', 'init');

  const missing = await run(root, 'check', '--format', 'json');
  assert.equal(missing.code, 0);
  const document = JSON.parse(missing.out);
  assert.equal(document.journeys.reportPresent, false);
  assert.deepEqual(
    document.journeys.coverage.findings.map(({ rule }) => rule),
    ['required-variant-measurement-missing'],
  );

  mkdirSync(join(root, 'test-results/ux-guard'), { recursive: true });
  writeFileSync(join(root, 'test-results/ux-guard/journeys.json'), '{}\n');
  const malformed = await run(root, 'check', '--format', 'json');
  assert.equal(malformed.code, 2);
  assert.equal(malformed.out, '');
  assert.match(malformed.err, /journeys\.json/);
});

test('advisory journey findings render JSON and Markdown without changing exit status', async () => {
  const catalog = CATALOG.replace(
    '        route: /records\n',
    `        route: /records
    requirements:
      - "${REQUIREMENT}"
`,
  );
  const reviewed = journeyPolicy({ rules: [observationRule()] });
  const root = repo({
    '.uxguard.json': config({
      journeys: {
        policy: 'ux/journey-policy.json',
        report: 'test-results/ux-guard/journeys.json',
      },
    }),
    'ux/use-cases.yml': catalog,
    'ux/journey-policy.json': reviewed,
    'test-results/ux-guard/journeys.json': journeyReport(reviewed, { finding: true }),
  });
  await run(root, 'patterns', 'init');

  const json = await run(root, 'report', '--format', 'json');
  assert.equal(json.code, 0);
  const verdict = JSON.parse(json.out);
  assert.equal(verdict.useCases[0].verdict, 'needs-improvement');
  assert.deepEqual(verdict.useCases[0].recommendationRefs, [
    'recommendation.create-record.required-inputs',
  ]);
  assert.equal(
    verdict.recommendations.items[0].findingRef,
    'finding.create-record.required-inputs',
  );

  const markdown = await run(root, 'report', '--format', 'markdown');
  assert.equal(markdown.code, 0);
  assert.match(markdown.out, /Needs improvement/);
  assert.match(markdown.out, /Allow Workspace to remain empty/);

  const check = await run(root, 'check', '--format', 'json');
  assert.equal(check.code, 0);
  assert.equal(JSON.parse(check.out).exitCode, 0);
  assert.equal(
    JSON.parse(check.out).journeys.verdicts.useCases[0].verdict,
    'needs-improvement',
  );
});

test('journey baseline lifecycle is unapproved, inspectable, no-overwrite, and explicitly promoted', async () => {
  const reviewed = journeyPolicy();
  const root = repo({
    '.uxguard.json': config({
      journeys: {
        policy: 'ux/journey-policy.json',
        report: 'test-results/ux-guard/journeys.json',
        targets: 'ux/journey-targets.json',
        baseline: 'ux/journey-baseline.json',
      },
    }),
    'ux/journey-policy.json': reviewed,
    'test-results/ux-guard/journeys.json': journeyReport(reviewed),
  });
  const candidatePath = 'test-results/ux-guard/journey-baseline.candidate.json';
  const proposed = await run(
    root,
    'baseline',
    'propose',
    '--candidate',
    candidatePath,
    '--format',
    'json',
  );
  assert.equal(proposed.code, 0);
  assert.equal(JSON.parse(proposed.out).status, 'unapproved');
  assert.equal(
    JSON.parse(readFileSync(join(root, candidatePath), 'utf8')).approval.status,
    'candidate',
  );
  assert.equal(
    (await run(root, 'baseline', 'propose', '--candidate', candidatePath)).code,
    2,
  );

  const inspected = await run(
    root,
    'baseline',
    'inspect',
    '--candidate',
    candidatePath,
    '--format',
    'markdown',
  );
  assert.equal(inspected.code, 0);
  assert.match(inspected.out, /Unapproved candidate/);
  assert.match(inspected.out, /not approval of existing defects/);

  const unavailableDiff = await run(
    root,
    'baseline',
    'diff',
    '--candidate',
    candidatePath,
    '--format',
    'json',
  );
  assert.equal(unavailableDiff.code, 0);
  assert.equal(JSON.parse(unavailableDiff.out).status, 'unavailable');

  const missingApproval = await run(
    root,
    'baseline',
    'promote',
    '--candidate',
    candidatePath,
  );
  assert.equal(missingApproval.code, 2);
  const promoted = await run(
    root,
    'baseline',
    'promote',
    '--candidate',
    candidatePath,
    '--reviewer',
    'product-owner',
    '--reviewed-at',
    '2026-11-16T18:00:00Z',
    '--rationale',
    'Reviewed current-state evidence without accepting existing defects.',
    '--format',
    'json',
  );
  assert.equal(promoted.code, 0);
  assert.equal(
    JSON.parse(readFileSync(join(root, 'ux/journey-baseline.json'), 'utf8'))
      .approval.status,
    'reviewed',
  );
  assert.equal(
    (
      await run(
        root,
        'baseline',
        'promote',
        '--candidate',
        candidatePath,
        '--reviewer',
        'product-owner',
        '--reviewed-at',
        '2026-11-16T18:00:00Z',
        '--rationale',
        'Second promotion must not overwrite.',
      )
    ).code,
    2,
  );
});

test('interface intent proposal migrates legacy requirements without rewriting saved review', async () => {
  const savedReview = `${JSON.stringify({
    kind: 'ux-guard-use-case-review',
    version: 1,
    revision: 4,
    proposals: {},
  })}\n`;
  const root = repo({
    'ux/use-cases.yml': CATALOG.replace(
      '      - nav_id: records\n        route: /records\n',
      `      - nav_id: records
        route: /records
    requirements:
      - "The completed outcome is visible."
`,
    ),
    'ux/review/saved-review.json': savedReview,
  });
  const candidatePath = 'ux/interface-intent.candidate.json';
  const proposed = await run(
    root,
    'interfaces',
    'propose',
    '--candidate',
    candidatePath,
    '--format',
    'json',
  );
  assert.equal(proposed.code, 0);
  const candidate = JSON.parse(
    readFileSync(join(root, candidatePath), 'utf8'),
  );
  assert.equal(candidate.approval.status, 'candidate');
  assert.equal(candidate.migration.status, 'review-required');
  assert.equal(candidate.migration.legacyRequirements, 1);
  assert.deepEqual(candidate.useCases[0].requirements[0].interfaces, []);
  assert.deepEqual(candidate.useCases[0].requirements[0].bindings, []);
  assert.equal(
    readFileSync(join(root, 'ux/review/saved-review.json'), 'utf8'),
    savedReview,
  );
  assert.equal(
    (
      await run(
        root,
        'interfaces',
        'propose',
        '--candidate',
        candidatePath,
      )
    ).code,
    2,
  );
  assert.equal(
    (
      await run(
        root,
        'interfaces',
        'inspect',
        '--candidate',
        candidatePath,
        '--format',
        'json',
      )
    ).code,
    0,
  );
});

test('journey baseline lifecycle rejects traversal, symlinks, and malformed candidates', async () => {
  const reviewed = journeyPolicy();
  const root = repo({
    '.uxguard.json': config({
      journeys: {
        policy: 'ux/journey-policy.json',
        report: 'test-results/ux-guard/journeys.json',
        baseline: 'ux/journey-baseline.json',
      },
    }),
    'ux/journey-policy.json': reviewed,
    'test-results/ux-guard/journeys.json': journeyReport(reviewed),
    'test-results/ux-guard/malformed.json': '{}\n',
  });
  assert.equal(
    (
      await run(
        root,
        'baseline',
        'propose',
        '--candidate',
        '../outside.json',
      )
    ).code,
    2,
  );
  assert.equal(
    (
      await run(
        root,
        'baseline',
        'inspect',
        '--candidate',
        'test-results/ux-guard/malformed.json',
      )
    ).code,
    2,
  );

  const outside = tempRepo({ 'candidate.json': '{}\n' });
  symlinkSync(
    join(outside, 'candidate.json'),
    join(root, 'test-results/ux-guard/linked.json'),
  );
  const linked = await run(
    root,
    'baseline',
    'inspect',
    '--candidate',
    'test-results/ux-guard/linked.json',
  );
  assert.equal(linked.code, 2);
  assert.match(linked.err, /symbolic link/);
});

test('update removes stale entries without needing acceptance', async () => {
  const root = repo({ 'src/Styled.tsx': 'export const S = () => <div style={{}} />;\n' });
  await run(root, 'patterns', 'init');
  writeFileSync(join(root, 'src/Styled.tsx'), 'export const S = () => <div />;\n');
  assert.equal((await run(root, 'patterns', 'update')).code, 0);
  const baseline = JSON.parse(readFileSync(join(root, 'ux/patterns-baseline.json'), 'utf8'));
  assert.deepEqual(baseline.debt['inline-style'], {});
});

test('a complete inventory with an unmapped surface fails, and strict mode fails a partial one', async () => {
  const root = repo();
  await run(root, 'patterns', 'init');
  assert.equal((await run(root, 'catalog', '--strict')).code, 1);
  writeFileSync(join(root, 'ux/use-cases.yml'), CATALOG.replace('inventory: partial', 'inventory: complete'));
  assert.equal((await run(root, 'catalog')).code, 1);
});

test('missing policy, missing baseline, bad options, and unknown commands are errors', async () => {
  assert.equal((await run(tempRepo({ 'x.txt': '' }), 'check')).code, 2);
  const root = repo();
  assert.equal((await run(root, 'patterns', 'scan')).code, 2);
  assert.equal((await run(root, 'bogus')).code, 2);
  assert.equal((await run(root, '--format', 'xml', 'check')).code, 2);
  assert.equal((await run(root, '--base')).code, 2);
  assert.equal((await run(root, 'check', 'extra')).code, 2);
  assert.equal((await run(root, 'patterns', 'scan', '--strict')).code, 2);
  const jsonError = await run(root, 'patterns', 'scan', '--format', 'json');
  assert.equal(jsonError.code, 2);
  assert.equal(jsonError.out, '');
});

test('--base trusts committed policy while auditing working-tree source inputs', async () => {
  const root = repo();
  await run(root, 'patterns', 'init');
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  git('init', '-q');
  git('-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'add', '.');
  git('-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-qm', 'base');
  writeFileSync(join(root, 'src/Page.tsx'), PAGE.replace('size="xs"', 'size="xl"'));
  await run(root, 'patterns', 'update', '--accept-growth');
  assert.equal((await run(root, 'patterns', 'scan')).code, 0);
  writeFileSync(join(root, '.uxguard.json'), '{ candidate policy is intentionally invalid\n');
  writeFileSync(join(root, 'ux/patterns-baseline.json'), '{"version":1}\n');
  const trusted = await run(root, 'patterns', 'scan', '--base', 'HEAD', '--format', 'json');
  assert.equal(trusted.code, 1);
  assert.deepEqual(
    JSON.parse(trusted.out).patterns.findings.map(({ rule, value }) => [rule, value]),
    [['new-control-value', 'xl']],
  );
  assert.equal((await run(root, 'patterns', 'scan', '--base', 'no-such-ref')).code, 2);
  assert.equal((await run(root, 'patterns', 'scan', '--base', '-h')).code, 2);
  assert.equal((await run(root, 'patterns', 'init', '--base', 'HEAD')).code, 2);
  assert.equal((await run(root, 'patterns', 'update', '--base', 'HEAD')).code, 2);
});

test('--base audits candidate catalogs and navigation without allowing policy downgrades', async () => {
  const completeCatalog = CATALOG.replace('inventory: partial', 'inventory: complete').replace(
    '      - nav_id: records\n        route: /records\n',
    '      - nav_id: records\n        route: /records\n      - nav_id: dashboard\n        route: /dashboard\n',
  );
  const root = repo({ 'ux/use-cases.yml': completeCatalog });
  await run(root, 'patterns', 'init');
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  git('init', '-q');
  git('-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'add', '.');
  git('-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-qm', 'base');

  writeFileSync(join(root, 'ux/use-cases.yml'), completeCatalog.replace('inventory: complete', 'inventory: partial'));
  const downgrade = await run(root, 'catalog', '--base', 'HEAD', '--format', 'json');
  assert.equal(downgrade.code, 1);
  assert.deepEqual(
    JSON.parse(downgrade.out).catalog.findings.map(({ rule }) => rule),
    ['catalog-policy-downgrade'],
  );

  writeFileSync(join(root, 'ux/use-cases.yml'), 'version: 1\ninventory: complete\n');
  const malformedCandidate = await run(root, 'catalog', '--base', 'HEAD', '--format', 'json');
  assert.equal(malformedCandidate.code, 2);
  assert.equal(malformedCandidate.out, '');

  writeFileSync(join(root, 'ux/use-cases.yml'), completeCatalog);
  writeFileSync(
    join(root, 'src/nav.tsx'),
    NAV.replace('];', "  { id: 'settings', label: 'Settings', route: '/settings' },\n];"),
  );
  const candidateNavigation = await run(root, 'catalog', '--base', 'HEAD', '--format', 'json');
  assert.equal(candidateNavigation.code, 1);
  assert.deepEqual(
    JSON.parse(candidateNavigation.out).catalog.unmapped.map(({ id }) => id),
    ['settings'],
  );
});

test('--base uses only the reviewed baseline from the trusted commit', async () => {
  const reviewed = journeyPolicy();
  const root = repo({
    '.uxguard.json': config({
      journeys: {
        policy: 'ux/journey-policy.json',
        report: 'test-results/ux-guard/journeys.json',
        targets: 'ux/journey-targets.json',
        baseline: 'ux/journey-baseline.json',
      },
    }),
    'ux/journey-policy.json': reviewed,
    'ux/journey-targets.json': ownerTargets(reviewed, {
      hardFloors: { minimumSuccessfulVariants: 2 },
      metrics: [
        {
          journeyRef: 'journey.create-record.standard',
          metric: 'clicks',
          operator: 'at-most',
          value: 0,
        },
      ],
    }),
    'test-results/ux-guard/journeys.json': journeyReport(reviewed),
  });
  await run(root, 'patterns', 'init');
  const candidatePath = 'test-results/ux-guard/journey-baseline.candidate.json';
  assert.equal(
    (
      await run(
        root,
        'baseline',
        'propose',
        '--candidate',
        candidatePath,
      )
    ).code,
    0,
  );
  assert.equal(
    (
      await run(
        root,
        'baseline',
        'promote',
        '--candidate',
        candidatePath,
        '--reviewer',
        'product-owner',
        '--reviewed-at',
        '2026-11-16T18:00:00Z',
        '--rationale',
        'Reviewed synthetic evidence.',
      )
    ).code,
    0,
  );
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  git('init', '-q');
  git('-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'add', '.');
  git('-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-qm', 'base');

  writeFileSync(
    join(root, 'ux/journey-baseline.json'),
    '{"kind":"candidate baseline in PR must not be trusted"}\n',
  );
  writeFileSync(
    join(root, 'ux/journey-targets.json'),
    '{"kind":"candidate targets in PR must not be trusted"}\n',
  );
  const result = await run(root, 'report', '--base', 'HEAD', '--format', 'json');
  assert.equal(result.code, 0);
  const document = JSON.parse(result.out);
  assert.equal(document.regression.baseline.status, 'reviewed');
  assert.equal(document.regression.journeyComparison.status, 'unavailable');
  assert.equal(document.targetAttainment.status, 'breached');
  assert.equal(document.scoring.journeys[0].score, 100);
  assert.equal(document.readiness.state, 'stable');
  assert.equal(document.readiness.trustedExecution, false);
  assert.equal(document.readiness.enforcementApproved, false);
  assert.equal(document.rollout, 'advisory');
});

test('policy paths cannot escape the repository', async () => {
  const root = repo({
    '.uxguard.json': config({
      catalog: { path: '../outside.yml', navigation: ['src/nav.tsx'] },
    }),
  });
  const result = await run(root, 'catalog');
  assert.equal(result.code, 2);
  assert.match(result.err, /catalog\.path must stay within the repository/);
});

test('working-tree input symlinks cannot escape the repository', async () => {
  const root = repo();
  const outside = tempRepo({ 'Outside.tsx': 'export const Outside = () => <button />;\n' });
  symlinkSync(join(outside, 'Outside.tsx'), join(root, 'src/Linked.tsx'));
  const result = await run(root, 'patterns', 'init');
  assert.equal(result.code, 2);
  assert.match(result.err, /pattern source src\/Linked\.tsx resolves outside the repository/);
});
