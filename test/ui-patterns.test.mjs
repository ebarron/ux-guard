import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  applyUiPatternVisualManifest,
  createUiPatternCandidate,
  createUiPatternCatalog,
  createUiPatternVisualManifest,
  assertUiPatternEvidenceApprovals,
  deriveUiPatternLocalIdContinuities,
  emptyUiPatternReview,
  evaluateUiPatternReview,
  finalizeUiPatternReview,
  migrateUiPatternReview,
  parseUiPatternReview,
  parseUiPatternVisualManifest,
  prepareUiPatternReviewDraft,
  reconcileUiPatternEvidenceBatch,
  serializeUiPatternArtifact,
  uiPatternCompliance,
  uiPatternEvidenceReconciliation,
  uiPatternObservationSnapshot,
  uiPatternUseCaseRelevance,
  uiPatternVisualProof,
  withUiPatternPrimitiveReferences,
  uiPatternPrimitiveReferenceSelection,
} from '../lib/ui-patterns.mjs';
import { semanticPatternId } from '../lib/semantic-ui-patterns.mjs';
import { sha256 } from '../lib/run-contract.mjs';
import {
  assessRuntimeTableCompositeProof,
  classifyRuntimeTableAsset,
  classifyTableDomSnapshot,
} from '../lib/table-evidence.mjs';
import { classifyRuntimeDividerAsset } from '../lib/divider-evidence.mjs';
import {
  DEFAULT_UI_PATTERN_PATHS,
  evaluateUiPatternContext,
  loadUiPatternReviewContext,
  saveUiPatternReview,
} from '../lib/ui-pattern-store.mjs';

function validPaintAttestation(rect) {
  return {
    kind: 'ux-guard-element-paint-attestation',
    version: 1,
    outcome: 'painted',
    reasonCodes: ['capture-stable', 'painted'],
    identityHash: 'a'.repeat(24),
    identityStable: true,
    geometryStable: true,
    geometry: {
      before: { ...rect },
      after: { ...rect },
      visible: { ...rect },
      viewport: { width: 1440, height: 900 },
      intersectionRatio: 1,
    },
    visibility: {
      checkVisibilitySupported: true,
      checkVisibilityResult: true,
      effectiveOpacity: 1,
      display: 'block',
      visibility: 'visible',
      contentVisibility: 'visible',
    },
    hitTest: { samples: 9, targetHits: 9 },
  };
}

const config = {
  patterns: {
    components: {
      module: '@generic/ui',
    },
  },
};

const baseline = {
  debt: {
    'inline-style': { 'src/App.tsx': 1 },
    'px-literal': {},
    'raw-button': {},
    'icon-library': {},
    'hard-coded-color': {},
  },
};

function scan({ extraDebt = false } = {}) {
  return {
    files: ['src/App.tsx'],
    componentUsages: [
      {
        component: 'Button',
        props: { size: 'sm', variant: 'filled' },
        file: 'src/App.tsx',
        line: 8,
        column: 3,
      },
      {
        component: 'Button',
        props: { variant: 'subtle', size: 'sm' },
        file: 'src/App.tsx',
        line: 12,
        column: 5,
      },
    ],
    occurrences: [
      {
        rule: 'inline-style',
        file: 'src/App.tsx',
        line: 16,
        column: 7,
      },
      ...(extraDebt
        ? [
            {
              rule: 'inline-style',
              file: 'src/App.tsx',
              line: 20,
              column: 7,
            },
          ]
        : []),
    ],
  };
}

function booleanEvidenceFixture({ suffix = '' } = {}) {
  const usage = (size, line) => ({
    component: 'Switch',
    props: { size },
    evidence: { props: { size: [size] }, text: [`Switch ${size}`] },
    file: 'src/Fields.tsx',
    line,
    column: 1,
  });
  const candidate = createUiPatternCandidate({
    scan: {
      files: ['src/Fields.tsx'],
      componentUsages: [
        usage('sm', 1),
        usage('md', 2),
        usage('lg', 3),
      ],
      occurrences: [],
    },
    config: {
      patterns: {
        components: {
          module: '@generic/ui',
          props: ['size'],
        },
        semantic: { profile: 'design-system-v1' },
      },
    },
    baseline: { debt: {} },
    source: {},
  });
  const semanticId = semanticPatternId('switch-toggle');
  const assets = candidate.implementationVariants
    .filter(({ matcher }) => matcher.component === 'Switch')
    .map((variant, index) => {
      const size = variant.matcher.props.size;
      const identity = `switch-${size}${suffix}`;
      return {
        variant,
        asset: {
          id: `boolean-${identity}`,
          kind: 'context',
          evidenceMode: 'element-observation',
          path: `evidence/${identity}.png`,
          sha256: `sha256:${String(index + 1).repeat(64)}`,
          mediaType: 'image/png',
          width: 100,
          height: 40,
          alt: `Switch ${size} runtime evidence.`,
          state: 'journey-visible',
          variantLabel: `Switch ${size}`,
          crop: { x: 2, y: 3, width: 30, height: 18 },
          paintAttestation: validPaintAttestation({
            x: 2,
            y: 3,
            width: 30,
            height: 18,
          }),
          source: {
            type: 'executed-browser-journey-context',
            interfaceId: 'browser-ui',
            useCaseId: 'edit-settings',
            journeyId: 'default',
            variantId: 'default',
            executionStatus: 'successful',
            route: '/settings',
            checkpoint: 'fields-ready',
            step: '1',
            associationMode: 'runtime-static-variant',
            semanticPatternId: semanticId,
            semanticClassification: 'classified',
            patternVariantId: variant.id,
            elementFingerprint: String(index + 1).repeat(24),
            semanticReason: `Switch ${size} adapter is observed.`,
            semanticSubtype: null,
            domRef: {
              path: `evidence/${identity}.html`,
              sha256: String(index + 1).repeat(64),
            },
            runtime: {
              component: 'Switch',
              adapter: `switch-${size}-v1`,
              role: 'switch',
              nativeSemantics: {
                tag: 'button',
                type: 'button',
              },
              accessibility: {
                ariaLabel: `Switch ${size}`,
                text: null,
              },
              props: { size },
              state: {
                busy: false,
                disabled: false,
                expanded: false,
                pressed: false,
                selected: false,
              },
              ancestry: { form: true },
            },
          },
        },
      };
    });
  const manifest = createUiPatternVisualManifest({
    source: {},
    patterns: assets.map(({ variant, asset }) => ({
      patternId: variant.id,
      status: 'available',
      reason: null,
      contextReason: null,
      assets: [asset],
    })),
  });
  const withVisuals = applyUiPatternVisualManifest(candidate, manifest, {
    path: `evidence/boolean${suffix || '-base'}.json`,
    sha256: `sha256:${(suffix ? 'b' : 'a').repeat(64)}`,
  });
  return {
    candidate: withVisuals,
    pattern: withVisuals.patterns.find(({ id }) => id === semanticId),
    assets: withVisuals.patterns
      .find(({ id }) => id === semanticId)
      .visualEvidence.assets.filter(({ kind }) => kind === 'context'),
  };
}

test('batch reconciliation preserves individual results and revalidates each call', () => {
  const { candidate, pattern } = booleanEvidenceFixture();
  const review = emptyUiPatternReview(DEFAULT_UI_PATTERN_PATHS.candidate, candidate.canonicalHash);
  const patternIds = candidate.patterns.filter(({ matcher }) => matcher.kind === 'semantic-pattern').map(({ id }) => id);
  assert.ok(patternIds.includes(pattern.id));
  const results = [...reconcileUiPatternEvidenceBatch(candidate, review, patternIds)];
  assert.deepEqual(results, patternIds.map(id => [id, uiPatternEvidenceReconciliation(candidate, review, id)]));
  assert.throws(() => reconcileUiPatternEvidenceBatch(candidate, review, ['unbound']), /unknown semantic pattern/);
  review.revision += 1;
  assert.throws(() => reconcileUiPatternEvidenceBatch(candidate, review, patternIds), /canonicalHash does not match content/);
  review.revision -= 1;
  candidate.source.changedAfterCheck = true;
  assert.throws(() => reconcileUiPatternEvidenceBatch(candidate, review, patternIds), /canonicalHash does not match content/);
});

test('UI-pattern discovery groups matchers with stable IDs and exact locations', () => {
  const first = createUiPatternCandidate({
    scan: scan(),
    config,
    baseline,
    source: { config: '.uxguard.json' },
  });
  const second = createUiPatternCandidate({
    scan: {
      ...scan(),
      componentUsages: [...scan().componentUsages].reverse(),
    },
    config,
    baseline,
    source: { config: '.uxguard.json' },
  });
  assert.deepEqual(
    first.patterns.map(({ id }) => id),
    second.patterns.map(({ id }) => id),
  );
  const filled = first.patterns.find(
    ({ matcher }) =>
      matcher.kind === 'component-props' &&
      matcher.props.variant === 'filled',
  );
  assert.equal(filled.status, 'candidate');
  assert.deepEqual(filled.usages.locations, [
    { file: 'src/App.tsx', line: 8, column: 3 },
  ]);
  const debt = first.patterns.find(
    ({ matcher }) => matcher.rule === 'inline-style',
  );
  assert.equal(debt.status, 'tolerated-debt');
  assert.deepEqual(debt.tolerance, { 'src/App.tsx': 1 });
  assert.match(debt.rationale, /not blanket approval/);
});

test('catalog compliance distinguishes approved, prohibited, tolerated growth, and candidates', () => {
  const candidate = createUiPatternCandidate({
    scan: scan(),
    config,
    baseline,
    source: {},
  });
  const review = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    candidate.canonicalHash,
  );
  const components = candidate.patterns.filter(
    ({ category }) => category === 'controls-components',
  );
  review.decisions[components[0].id] = {
    status: 'approved',
    rationale: 'Reviewed reusable control.',
    allowedContexts: [],
  };
  review.decisions[components[1].id] = {
    status: 'prohibited',
    rationale: 'Do not add this combination.',
    allowedContexts: [],
  };
  const catalog = createUiPatternCatalog(
    candidate,
    finalizeUiPatternReview(review, candidate),
  );
  const current = createUiPatternCandidate({
    scan: scan({ extraDebt: true }),
    config,
    baseline,
    source: {},
  });
  const compliance = uiPatternCompliance(catalog, current);
  assert.equal(compliance.counts.compliant, 1);
  assert.equal(compliance.counts.violations, 2);
  assert.deepEqual(
    compliance.violations.map(({ patternStatus }) => patternStatus).sort(),
    ['prohibited', 'tolerated-debt'],
  );
  assert.equal(
    compliance.violations.find(
      ({ patternStatus }) => patternStatus === 'tolerated-debt',
    ).excess,
    1,
  );
  assert.equal(
    compliance.results.find(
      ({ patternId }) =>
        patternId ===
        candidate.patterns.find(
          ({ matcher }) => matcher.rule === 'inline-style',
        ).id,
    ).locations[0].line,
    20,
  );
  assert.ok(compliance.counts.pending > 0);
});

test('pattern review save is isolated from use-case review and reloads decisions', () => {
  const root = mkdtempSync(join(tmpdir(), 'ux-guard-pattern-review-'));
  mkdirSync(join(root, 'ux-guard'));
  const candidate = createUiPatternCandidate({
    scan: scan(),
    config,
    baseline,
    source: {},
  });
  writeFileSync(
    join(root, DEFAULT_UI_PATTERN_PATHS.candidate),
    serializeUiPatternArtifact(candidate),
  );
  const useCaseReview = join(root, 'ux-guard', 'use-case-review.json');
  writeFileSync(useCaseReview, '{"revision":4,"preserve":"exact"}\n');
  const before = readFileSync(useCaseReview, 'utf8');
  const context = loadUiPatternReviewContext(root);
  const state = evaluateUiPatternContext(context);
  const target = state.candidate.patterns.find(
    ({ category }) => category === 'controls-components',
  );
  const draft = structuredClone(state.review);
  draft.decisions[target.id] = {
    status: 'approved',
    rationale: 'Reviewed in the UI.',
    allowedContexts: ['Primary actions'],
  };
  const saved = saveUiPatternReview(context, draft);
  assert.equal(saved.review.revision, 1);
  assert.equal(saved.preview.approval.activatesPolicy, false);
  assert.equal(saved.preview.approval.activatesEnforcement, false);
  assert.equal(readFileSync(useCaseReview, 'utf8'), before);
  const reloaded = loadUiPatternReviewContext(root);
  assert.equal(reloaded.review.decisions[target.id].status, 'approved');
  assert.equal(reloaded.review.decisions[target.id].allowedContexts[0], 'Primary actions');
});

test('hash-bound visuals preserve authoritative pattern identity and review decisions', () => {
  const candidate = createUiPatternCandidate({
    scan: scan(),
    config,
    baseline,
    source: {},
  });
  const target = candidate.patterns.find(
    ({ category }) => category === 'controls-components',
  );
  const review = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    candidate.canonicalHash,
  );
  review.decisions[target.id] = {
    status: 'approved',
    rationale: 'Keep this decision through visual regeneration.',
    allowedContexts: ['Primary actions'],
  };
  const finalized = finalizeUiPatternReview(review, candidate);
  const asset = {
    id: 'button-sm-normal',
    kind: 'specimen',
    path: 'evidence/patterns/button-sm-normal.png',
    sha256: `sha256:${'a'.repeat(64)}`,
    mediaType: 'image/png',
    width: 320,
    height: 180,
    alt: 'Small filled button in its normal state.',
    state: 'normal',
    variantLabel: 'Button size small, filled',
    source: { type: 'test-themed-specimen' },
  };
  const manifest = createUiPatternVisualManifest({
    source: { producer: 'test' },
    patterns: [
      {
        patternId: target.id,
        status: 'partial',
        reason: null,
        contextReason: 'No representative journey reached this pattern.',
        assets: [asset],
      },
    ],
  });
  const parsed = parseUiPatternVisualManifest(
    serializeUiPatternArtifact(manifest),
  );
  const withVisuals = applyUiPatternVisualManifest(candidate, parsed, {
    path: 'evidence/patterns/manifest.json',
    sha256: `sha256:${'b'.repeat(64)}`,
  });
  assert.equal(withVisuals.canonicalHash, candidate.canonicalHash);
  assert.deepEqual(
    withVisuals.patterns.map(({ id }) => id),
    candidate.patterns.map(({ id }) => id),
  );
  assert.deepEqual(
    finalizeUiPatternReview(finalized, withVisuals).decisions,
    finalized.decisions,
  );
  const catalog = createUiPatternCatalog(withVisuals, finalized);
  const compliance = uiPatternCompliance(catalog, candidate);
  assert.deepEqual(
    compliance.results.find(({ patternId }) => patternId === target.id)
      .visualEvidence.assets[0],
    {
      id: asset.id,
      kind: asset.kind,
      sha256: asset.sha256,
      alt: asset.alt,
      state: asset.state,
    },
  );
});

test('approved-use-case relevance requires qualified runtime Browser context', () => {
  const candidate = createUiPatternCandidate({
    scan: scan(),
    config,
    baseline,
    source: {},
  });
  const target = candidate.patterns.find(
    ({ category }) => category === 'controls-components',
  );
  const staticOnly = candidate.patterns.find(
    ({ category }) => category === 'styling',
  );
  const contextAsset = {
    id: 'review-dashboard-context',
    kind: 'context',
    evidenceMode: 'element-observation',
    path: 'evidence/review-dashboard.png',
    sha256: `sha256:${'d'.repeat(64)}`,
    mediaType: 'image/png',
    width: 80,
    height: 24,
    alt: 'Button observed while reviewing the dashboard.',
    state: 'journey-visible',
    variantLabel: 'Dashboard button',
    crop: { x: 2, y: 3, width: 30, height: 18 },
    paintAttestation: validPaintAttestation({
      x: 2,
      y: 3,
      width: 30,
      height: 18,
    }),
    source: {
      type: 'executed-browser-journey-context',
      interfaceId: 'browser-ui',
      useCaseId: 'review-dashboard',
      journeyId: 'review-dashboard-default',
      variantId: 'default',
      executionStatus: 'successful',
      route: '/dashboard',
      elementFingerprint: 'd'.repeat(24),
      semanticReason: 'The dashboard Button is visibly observed.',
      runtime: { component: 'Button', text: 'Review' },
    },
  };
  const manifest = createUiPatternVisualManifest({
    source: { producer: 'test' },
    patterns: [
      {
        patternId: target.id,
        status: 'available',
        reason: null,
        contextReason: null,
        assets: [contextAsset],
      },
      {
        patternId: staticOnly.id,
        status: 'available',
        reason: null,
        contextReason:
          'A source-derived aid is not runtime Browser context.',
        assets: [
          {
            id: 'static-source-aid',
            kind: 'aid',
            path: 'evidence/static-aid.png',
            sha256: contextAsset.sha256,
            mediaType: contextAsset.mediaType,
            width: contextAsset.width,
            height: contextAsset.height,
            alt: 'Source-derived dashboard Button aid.',
            state: contextAsset.state,
            variantLabel: contextAsset.variantLabel,
            source: { type: 'source-derived-assessment-aid' },
          },
        ],
      },
    ],
  });
  const withVisuals = applyUiPatternVisualManifest(candidate, manifest, {
    path: 'evidence/manifest.json',
    sha256: `sha256:${'e'.repeat(64)}`,
  });
  const relevance = uiPatternUseCaseRelevance(withVisuals, {
    approvedUseCases: [
      {
        id: 'review-dashboard',
        title: 'Review the dashboard',
        approvalState: 'saved-review',
      },
    ],
  });
  assert.equal(relevance.status, 'available');
  assert.equal(relevance.byPattern[target.id].status, 'seen');
  assert.equal(
    relevance.byPattern[target.id].observations[0].journeyId,
    'review-dashboard-default',
  );
  assert.equal(relevance.byPattern[staticOnly.id].status, 'not-seen');
  assert.equal(relevance.counts.qualifiedContextEvidence, 1);
  assert.equal(relevance.counts.seen, 1);

  const notApproved = uiPatternUseCaseRelevance(withVisuals, {
    approvedUseCases: [
      { id: 'another-use-case', title: 'Another use case' },
    ],
  });
  assert.equal(notApproved.byPattern[target.id].status, 'not-seen');
  assert.equal(notApproved.counts.seen, 0);
});

test('semantic relevance aggregates every classified supporting variant and enforces row ancestry', () => {
  const usage = (component, props, line, text = []) => ({
    component,
    props,
    evidence: { props: {}, text },
    occurrence: {
      id: `component:${component}:src/Runtime.tsx:${line}:1`,
      conditionalMemberships: 1,
    },
    file: 'src/Runtime.tsx',
    line,
    column: 1,
  });
  const candidate = createUiPatternCandidate({
    scan: {
      files: ['src/Runtime.tsx'],
      componentUsages: [
        usage('Button', { variant: 'filled' }, 1, ['Create']),
        usage('Button', { size: 'sm', variant: 'filled' }, 2, ['Save']),
        usage('ActionIcon', { size: 'sm', variant: 'outline' }, 3),
      ],
      occurrences: [],
    },
    config: {
      patterns: {
        components: { module: '@generic/ui' },
        semantic: { profile: 'action-buttons-v1' },
      },
    },
    baseline: { debt: {} },
    source: {},
  });
  const mergePrimary = candidate.implementationVariants.find(
    ({ matcher }) =>
      matcher.component === 'Button' && matcher.props.size === 'sm',
  );
  const rowVariant = candidate.implementationVariants.find(
    ({ matcher }) => matcher.component === 'ActionIcon',
  );
  const context = ({
    id,
    semanticPatternId,
    ancestry,
  }) => ({
    id,
    kind: 'context',
    evidenceMode: 'element-observation',
    path: `evidence/${id}.png`,
    sha256:
      `sha256:${(id === 'merge-primary' ? 'a' : 'b').repeat(64)}`,
    mediaType: 'image/png',
    width: 100,
    height: 40,
    alt: id,
    state: 'journey-visible',
    variantLabel: id,
    crop: { x: 2, y: 3, width: 30, height: 18 },
    paintAttestation: validPaintAttestation({
      x: 2,
      y: 3,
      width: 30,
      height: 18,
    }),
    source: {
      type: 'executed-browser-journey-context',
      interfaceId: 'browser-ui',
      useCaseId: 'create-record',
      journeyId: 'default',
      variantId: 'default',
      executionStatus: 'successful',
      semanticPatternId,
      semanticClassification: 'classified',
      elementFingerprint:
        (id === 'merge-primary' ? 'a' : 'b').repeat(24),
      semanticReason: 'The runtime element is visibly paint-attested.',
      runtime: {
        component:
          id === 'merge-primary' ? 'Button' : 'ActionIcon',
        ancestry,
      },
    },
  });
  const manifest = createUiPatternVisualManifest({
    source: {},
    patterns: [
      {
        patternId: mergePrimary.id,
        status: 'available',
        reason: null,
        contextReason: null,
        assets: [
          context({
            id: 'merge-primary',
            semanticPatternId: semanticPatternId('primary-action'),
            ancestry: {},
          }),
        ],
      },
      {
        patternId: rowVariant.id,
        status: 'available',
        reason: null,
        contextReason: null,
        assets: [
          context({
            id: 'row-without-ancestry',
            semanticPatternId: semanticPatternId('dense-row-icon-action'),
            ancestry: { row: false, list: false, table: false },
          }),
        ],
      },
    ],
  });
  const withVisuals = applyUiPatternVisualManifest(candidate, manifest, {
    path: 'evidence/manifest.json',
    sha256: `sha256:${'c'.repeat(64)}`,
  });
  const relevance = uiPatternUseCaseRelevance(withVisuals, {
    approvedUseCases: [{ id: 'create-record', title: 'Create a record' }],
  });
  assert.equal(
    relevance.byPattern[semanticPatternId('primary-action')].status,
    'seen',
  );
  assert.equal(
    relevance.byPattern[semanticPatternId('dense-row-icon-action')].status,
    'not-seen',
  );
  assert.equal(relevance.byPattern[rowVariant.id].status, 'seen');
});

test('review v3 preserves legacy decisions and adds no fabricated granular evidence decisions', () => {
  const { candidate, pattern } = booleanEvidenceFixture();
  const legacy = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    candidate.canonicalHash,
  );
  legacy.version = 2;
  delete legacy.evidenceReviews;
  legacy.decisions[pattern.id] = {
    status: 'approved',
    rationale: 'Previously approved owner intent.',
    allowedContexts: ['Forms'],
  };
  const finalized = finalizeUiPatternReview(legacy, candidate);
  const parsed = parseUiPatternReview(
    serializeUiPatternArtifact(finalized),
    candidate,
  );
  assert.equal(parsed.version, 2);
  assert.equal(parsed.decisions[pattern.id].status, 'approved');
  assert.equal(parsed.evidenceReviews, undefined);
  assert.deepEqual(parsed.decisions, finalized.decisions);
});

test('checkpoint context never inherits evidence decisions or supports aggregate approval', () => {
  const { candidate, pattern, assets } = booleanEvidenceFixture();
  const contextOnly = structuredClone(assets[0]);
  contextOnly.id = 'boolean-context-only';
  contextOnly.path = 'evidence/boolean-context-only.png';
  contextOnly.sha256 = `sha256:${'d'.repeat(64)}`;
  contextOnly.source.elementFingerprint = 'd'.repeat(24);
  delete contextOnly.paintAttestation;
  const nextCandidate = applyUiPatternVisualManifest(
    candidate,
    createUiPatternVisualManifest({
      source: {},
      patterns: [
        {
          patternId: contextOnly.source.patternVariantId,
          status: 'available',
          reason: null,
          contextReason: null,
          assets: [contextOnly],
        },
      ],
    }),
    {
      path: 'evidence/context-only.json',
      sha256: `sha256:${'d'.repeat(64)}`,
    },
  );
  const nextPattern = nextCandidate.patterns.find(
    ({ id }) => id === pattern.id,
  );
  const review = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    nextCandidate.canonicalHash,
  );
  review.evidenceReviews[nextPattern.id] = {
    snapshot: {},
    familyDefault: { disposition: 'correct', rationale: null },
    variantDefaults: {},
    observationOverrides: {},
  };
  let reconciliation = uiPatternEvidenceReconciliation(
    nextCandidate,
    finalizeUiPatternReview(review, nextCandidate),
    nextPattern.id,
  );
  assert.equal(reconciliation.counts.contextOnly, 1);
  assert.equal(reconciliation.counts.effective, 0);
  assert.equal(reconciliation.counts.unreviewed, 0);
  assert.equal(reconciliation.observations[0].evidenceStatus, 'context-only');
  assert.equal(reconciliation.observations[0].dispositionSource, null);
  assert.equal(reconciliation.blocking, 1);
  review.decisions[nextPattern.id] = {
    status: 'approved',
    rationale: 'Attempted context-only approval.',
    allowedContexts: [],
  };
  assert.throws(
    () => finalizeUiPatternReview(review, nextCandidate),
    /approval has 1 unresolved/,
  );

  const mixedCandidate = applyUiPatternVisualManifest(
    candidate,
    createUiPatternVisualManifest({
      source: {},
      patterns: [
        {
          patternId: assets[0].source.patternVariantId,
          status: 'available',
          reason: null,
          contextReason: null,
          assets: [assets[0], contextOnly],
        },
      ],
    }),
    {
      path: 'evidence/mixed-proof-context.json',
      sha256: `sha256:${'e'.repeat(64)}`,
    },
  );
  const mixedPattern = mixedCandidate.patterns.find(
    ({ id }) => id === pattern.id,
  );
  const mixedReview = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    mixedCandidate.canonicalHash,
  );
  mixedReview.evidenceReviews[mixedPattern.id] = {
    snapshot: {
      [assets[0].id]: uiPatternObservationSnapshot(assets[0]),
    },
    familyDefault: { disposition: 'correct', rationale: null },
    variantDefaults: {},
    observationOverrides: {},
  };
  mixedReview.decisions[mixedPattern.id] = {
    status: 'approved',
    rationale: 'Visible element proof supports this family.',
    allowedContexts: [],
  };
  const mixedFinal = finalizeUiPatternReview(
    mixedReview,
    mixedCandidate,
  );
  reconciliation = uiPatternEvidenceReconciliation(
    mixedCandidate,
    mixedFinal,
    mixedPattern.id,
  );
  assert.equal(reconciliation.counts.correct, 1);
  assert.equal(reconciliation.counts.contextOnly, 1);
  assert.equal(reconciliation.counts.effective, 1);
  assert.equal(reconciliation.blocking, 0);
});

test('variant defaults and observation overrides exclude misclassification, retain corrections, and block insufficient approval', () => {
  const { candidate, pattern, assets } = booleanEvidenceFixture();
  const review = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    candidate.canonicalHash,
  );
  const snapshots = Object.fromEntries(
    assets.map((asset) => [
      asset.id,
      uiPatternObservationSnapshot(asset),
    ]),
  );
  const variantByAdapter = Object.fromEntries(
    assets.map((asset) => [
      asset.source.runtime.adapter,
      asset.source.patternVariantId,
    ]),
  );
  review.evidenceReviews[pattern.id] = {
    snapshot: snapshots,
    variantDefaults: Object.fromEntries(
      Object.values(variantByAdapter).map((id) => [
        id,
        { disposition: 'correct', rationale: null },
      ]),
    ),
    observationOverrides: {},
  };
  const [, checkbox, radio] = assets;
  review.evidenceReviews[pattern.id].observationOverrides[checkbox.id] = {
    disposition: 'misclassified',
    rationale: 'This runtime element belongs to status feedback.',
    correctedSemanticPatternId: semanticPatternId('status-badge'),
    expected: snapshots[checkbox.id],
  };
  review.evidenceReviews[pattern.id].observationOverrides[radio.id] = {
    disposition: 'not-enough-evidence',
    rationale: 'The crop omits the option label.',
    expected: snapshots[radio.id],
  };
  const reviewed = finalizeUiPatternReview(review, candidate);
  let reconciliation = uiPatternEvidenceReconciliation(
    candidate,
    reviewed,
    pattern.id,
  );
  assert.deepEqual(reconciliation.counts, {
    total: 3,
    effective: 1,
    inherited: 0,
    unreviewed: 0,
    correct: 1,
    misclassified: 1,
    insufficient: 1,
    new: 0,
    conflict: 0,
    contextOnly: 0,
    missing: 0,
    flagged: 0,
  });
  assert.deepEqual(reconciliation.correctionItems, [
    {
      patternId: pattern.id,
      observationId: checkbox.id,
      implementationVariantId: checkbox.source.patternVariantId,
      correctedSemanticPatternId: semanticPatternId('status-badge'),
      rationale: 'This runtime element belongs to status feedback.',
    },
  ]);
  reviewed.decisions[pattern.id] = {
    status: 'approved',
    rationale: 'Approve only reconciled evidence.',
    allowedContexts: ['Forms'],
  };
  assert.throws(
    () => finalizeUiPatternReview(reviewed, candidate),
    /approval has 1 unresolved/,
  );
  reviewed.decisions[pattern.id] = {
    status: 'prohibited',
    rationale:
      'This semantic family is prohibited as a policy decision.',
    allowedContexts: [],
  };
  assert.equal(
    finalizeUiPatternReview(reviewed, candidate).decisions[pattern.id]
      .status,
    'prohibited',
    'evidence quality does not redefine the family policy decision',
  );
  reviewed.decisions[pattern.id] = {
    status: 'approved',
    rationale: 'Approve only reconciled evidence.',
    allowedContexts: ['Forms'],
  };
  delete reviewed.evidenceReviews[pattern.id].observationOverrides[radio.id];
  const resolved = finalizeUiPatternReview(reviewed, candidate);
  reconciliation = uiPatternEvidenceReconciliation(
    candidate,
    resolved,
    pattern.id,
  );
  assert.equal(reconciliation.blocking, 0);
  assert.equal(
    resolved.decisions[pattern.id]
      .status,
    'approved',
  );
  const relevance = uiPatternUseCaseRelevance(candidate, {
    approvedUseCases: [
      { id: 'edit-settings', title: 'Edit settings' },
    ],
    review: resolved,
  });
  assert.equal(relevance.byPattern[pattern.id].observations.length, 2);
  assert.equal(
    relevance.byPattern[pattern.id].allObservations.find(
      ({ assetId }) => assetId === checkbox.id,
    ).evidenceStatus,
    'misclassified',
  );
  assert.equal(relevance.correctionItems.length, 1);
});

test('family defaults resolve direct semantic evidence while stable overrides retain precedence', () => {
  const { candidate, pattern, assets } = booleanEvidenceFixture();
  assert.equal(pattern.implementationVariants.length, 3);
  assert.ok(
    pattern.implementationVariants.every(({ rawName }) =>
      rawName.startsWith('Switch:'),
    ),
  );
  const review = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    candidate.canonicalHash,
  );
  const snapshots = Object.fromEntries(
    assets.map((asset) => [
      asset.id,
      uiPatternObservationSnapshot(asset),
    ]),
  );
  const [switchAsset, checkbox, radio] = assets;
  review.evidenceReviews[pattern.id] = {
    snapshot: snapshots,
    familyDefault: { disposition: 'correct', rationale: null },
    variantDefaults: {
      [checkbox.source.patternVariantId]: {
        disposition: 'misclassified',
        rationale: 'This implementation does not represent a boolean choice.',
      },
    },
    observationOverrides: {
      [radio.id]: {
        disposition: 'not-enough-evidence',
        rationale: 'The current crop omits the option label.',
        expected: snapshots[radio.id],
      },
    },
  };
  const finalized = finalizeUiPatternReview(review, candidate);
  const reconciliation = uiPatternEvidenceReconciliation(
    candidate,
    finalized,
    pattern.id,
  );
  assert.deepEqual(reconciliation.counts, {
    total: 3,
    effective: 1,
    inherited: 0,
    unreviewed: 0,
    correct: 1,
    misclassified: 1,
    insufficient: 1,
    new: 0,
    conflict: 0,
    contextOnly: 0,
    missing: 0,
    flagged: 0,
  });
  assert.equal(
    reconciliation.observations.find(
      ({ assetId }) => assetId === switchAsset.id,
    ).dispositionSource,
    'semantic-family',
  );
  assert.equal(
    reconciliation.observations.find(
      ({ assetId }) => assetId === checkbox.id,
    ).dispositionSource,
    'implementation-variant',
  );
  assert.equal(
    reconciliation.observations.find(
      ({ assetId }) => assetId === radio.id,
    ).dispositionSource,
    'observation',
  );
});

test('rerun reconciliation surfaces changed, new, and missing observations without transferring decisions', () => {
  const { candidate, pattern, assets } = booleanEvidenceFixture();
  const review = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    candidate.canonicalHash,
  );
  review.evidenceReviews[pattern.id] = {
    snapshot: Object.fromEntries(
      assets.map((asset) => [
        asset.id,
        uiPatternObservationSnapshot(asset),
      ]),
    ),
    variantDefaults: Object.fromEntries(
      assets.map((asset) => [
        asset.source.patternVariantId,
        { disposition: 'correct', rationale: null },
      ]),
    ),
    observationOverrides: {},
  };
  const finalized = finalizeUiPatternReview(review, candidate);
  const byAdapter = new Map(
    assets.map((asset) => [asset.source.runtime.adapter, asset]),
  );
  const changedSwitch = structuredClone(
    byAdapter.get('switch-sm-v1'),
  );
  changedSwitch.source.elementFingerprint = '9'.repeat(24);
  const checkbox = structuredClone(byAdapter.get('switch-md-v1'));
  const addedCheckbox = structuredClone(checkbox);
  addedCheckbox.id = 'boolean-checkbox-new';
  addedCheckbox.source.elementFingerprint = '8'.repeat(24);
  addedCheckbox.sha256 = `sha256:${'8'.repeat(64)}`;
  addedCheckbox.path = 'evidence/checkbox-new.png';
  const rerunManifest = createUiPatternVisualManifest({
    source: {},
    patterns: [
      {
        patternId: changedSwitch.source.patternVariantId,
        status: 'available',
        reason: null,
        contextReason: null,
        assets: [changedSwitch],
      },
      {
        patternId: checkbox.source.patternVariantId,
        status: 'available',
        reason: null,
        contextReason: null,
        assets: [checkbox, addedCheckbox],
      },
    ],
  });
  const nextCandidate = applyUiPatternVisualManifest(
    candidate,
    rerunManifest,
    {
      path: 'evidence/rerun.json',
      sha256: `sha256:${'9'.repeat(64)}`,
    },
  );
  const migrated = migrateUiPatternReview(
    finalized,
    candidate,
    nextCandidate,
  );
  const reconciliation = uiPatternEvidenceReconciliation(
    nextCandidate,
    migrated,
    pattern.id,
  );
  assert.equal(reconciliation.counts.conflict, 1);
  assert.equal(reconciliation.counts.new, 1);
  assert.equal(reconciliation.counts.missing, 1);
  assert.equal(reconciliation.blocking, 3);
  assert.equal(
    reconciliation.observations.find(
      ({ assetId }) => assetId === addedCheckbox.id,
    ).evidenceStatus,
    'new',
    'a stable variant default cannot silently approve a new observation',
  );
});

test('semantic migration reconciles unique strong evidence identity drift without repeating owner review', () => {
  const { candidate, pattern, assets } = booleanEvidenceFixture();
  const unrelated = candidate.patterns.find(
    ({ id, matcher, supersededBy }) =>
      id !== pattern.id &&
      matcher.kind === 'semantic-pattern' &&
      !supersededBy,
  );
  const review = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    candidate.canonicalHash,
  );
  review.decisions[pattern.id] = {
    status: 'approved',
    rationale: 'Owner-reviewed runtime evidence.',
    allowedContexts: ['Settings'],
  };
  review.decisions[unrelated.id] = {
    status: 'prohibited',
    rationale: 'Unrelated owner decision.',
    allowedContexts: [],
  };
  review.evidenceReviews[pattern.id] = {
    snapshot: Object.fromEntries(
      assets.map((asset) => [
        asset.id,
        uiPatternObservationSnapshot(asset),
      ]),
    ),
    variantDefaults: Object.fromEntries(
      assets.map((asset) => [
        asset.source.patternVariantId,
        { disposition: 'correct', rationale: null },
      ]),
    ),
    observationOverrides: {
      [assets[1].id]: {
        disposition: 'misclassified',
        rationale: 'Owner classified this exact observation elsewhere.',
        correctedSemanticPatternId: unrelated.id,
        expected: uiPatternObservationSnapshot(assets[1]),
      },
    },
  };
  const finalized = finalizeUiPatternReview(review, candidate);
  const preservedInput = structuredClone(finalized);
  const refreshedAssets = assets.map((asset, index) => {
    const refreshed = structuredClone(asset);
    refreshed.id = `${asset.id}-refreshed`;
    refreshed.sha256 = `sha256:${String(index + 4).repeat(64)}`;
    refreshed.source.domRef.sha256 = String(index + 4).repeat(64);
    refreshed.paintAttestation = {
      ...refreshed.paintAttestation,
      version: 2,
      hitTest: {
        algorithm: 'area-grid-v1',
        rows: 5,
        columns: 5,
        samples: 25,
        targetHits: 25,
        visibleFraction: 1,
        minimumVisibleFraction: 2 / 3,
      },
    };
    if (index !== 0) {
      refreshed.source.elementFingerprint =
        String(index + 7).repeat(24);
    }
    if (index !== 1) {
      refreshed.paintAttestation.identityHash =
        String(index + 7).repeat(24);
    }
    return refreshed;
  });
  const nextCandidate = applyUiPatternVisualManifest(
    candidate,
    createUiPatternVisualManifest({
      source: {},
      patterns: refreshedAssets.map((asset) => ({
        patternId: asset.source.patternVariantId,
        status: 'available',
        reason: null,
        contextReason: null,
        assets: [asset],
      })),
    }),
    {
      path: 'evidence/refreshed.json',
      sha256: `sha256:${'9'.repeat(64)}`,
    },
  );

  const migrated = migrateUiPatternReview(
    finalized,
    candidate,
    nextCandidate,
  );
  const retried = migrateUiPatternReview(
    finalized,
    candidate,
    nextCandidate,
  );
  assert.deepEqual(migrated, retried);
  assert.deepEqual(finalized, preservedInput);
  assert.deepEqual(
    migrated.decisions,
    finalized.decisions,
  );
  const reconciliation = uiPatternEvidenceReconciliation(
    nextCandidate,
    migrated,
    pattern.id,
  );
  assert.equal(reconciliation.counts.new, 0);
  assert.equal(reconciliation.counts.missing, 0);
  assert.equal(reconciliation.counts.conflict, 0);
  assert.equal(reconciliation.blocking, 0);
  assert.equal(
    migrated.migration.evidenceIdentityMigrations.length,
    3,
  );
  const refreshedAgain = migrateUiPatternReview(
    migrated,
    nextCandidate,
    nextCandidate,
  );
  assert.deepEqual(refreshedAgain.evidenceReviews, migrated.evidenceReviews);
  assert.deepEqual(
    refreshedAgain.migration.evidenceIdentityMigrations,
    migrated.migration.evidenceIdentityMigrations,
  );
  assert.deepEqual(
    new Set(
      migrated.migration.evidenceIdentityMigrations.map(
        ({ matchedBy }) => matchedBy,
      ),
    ),
    new Set([
      'stable-element-fingerprint',
      'stable-paint-identity',
      'unique-strong-evidence-continuity',
    ]),
  );
  for (const record of migrated.migration.evidenceIdentityMigrations) {
    assert.equal(record.fromCandidateCanonicalHash, candidate.canonicalHash);
    assert.equal(record.toCandidateCanonicalHash, nextCandidate.canonicalHash);
  }
  const refreshedOverride =
    migrated.evidenceReviews[pattern.id].observationOverrides[
      refreshedAssets[1].id
    ];
  assert.equal(
    refreshedOverride.rationale,
    'Owner classified this exact observation elsewhere.',
  );
  assert.equal(
    refreshedOverride.correctedSemanticPatternId,
    unrelated.id,
  );
  assert.equal(
    refreshedOverride.expected.observationId,
    refreshedAssets[1].id,
  );
  assert.equal(
    migrated.evidenceReviews[pattern.id].observationOverrides[
      assets[1].id
    ],
    undefined,
  );
  assert.doesNotThrow(() =>
    finalizeUiPatternReview(migrated, nextCandidate),
  );
});

test('verified local ID continuity reconciles approval without changing saved snapshots or accepting serialized witnesses', () => {
  const discovery = createUiPatternCandidate({
    scan: {
      files: ['src/Help.tsx'],
      componentUsages: [{ component: 'Alert', props: { variant: 'light' }, file: 'src/Help.tsx', line: 1, column: 1 }],
      occurrences: [],
    },
    config: { patterns: {
      components: { module: '@generic/ui', props: ['variant'] },
      semantic: { profile: 'design-system-v1' },
    } },
    baseline: { debt: {} }, source: {},
  });
  const family = semanticPatternId('contextual-guidance-alert');
  const variant = discovery.implementationVariants.find(({ matcher }) => matcher.component === 'Alert').id;
  const rect = { x: 4, y: 7, width: 80, height: 24 };
  function makeAsset(id, token) {
    return {
      id, kind: 'context', evidenceMode: 'element-observation', path: 'evidence/help.png',
      sha256: `sha256:${sha256(id)}`, mediaType: 'image/png', width: 1440, height: 900,
      crop: rect, alt: 'Captured guidance', state: 'journey-visible', variantLabel: 'Guide',
      paintAttestation: {
        ...validPaintAttestation(rect), version: 2, identityHash: sha256(token).slice(0, 24),
        hitTest: { algorithm: 'area-grid-v1', rows: 5, columns: 5, samples: 25, targetHits: 25,
          visibleFraction: 1, minimumVisibleFraction: 2 / 3 },
        semanticFacts: { nodeIdentityHash: sha256(token), interactionStable: true },
      },
      source: {
        type: 'executed-browser-journey-context', interfaceId: 'browser-ui', executionStatus: 'successful',
        useCaseId: 'use-help', journeyId: 'default', variantId: 'default', route: '/help', checkpoint: 'guide',
        step: '1', associationMode: 'runtime-static-variant', semanticPatternId: family,
        semanticClassification: 'classified', semanticReason: 'Guidance in the dialog.',
        semanticSubtype: 'dialog-guidance', patternVariantId: variant,
        elementFingerprint: sha256(id).slice(0, 24), domRef: { path: 'evidence/help.html', sha256: sha256(token) },
        runtime: {
          component: 'Alert', adapter: 'local-v1', role: 'alert', nativeSemantics: { tag: 'div', type: null },
          accessibility: { text: 'Read this before continuing.', describedBy: `${token}-body` },
          ancestry: { dialog: true }, props: { variant: 'light' },
          state: { busy: false, disabled: false, expanded: false, pressed: false, selected: false },
        },
      },
    };
  }
  const withAssets = (assets, pack) => applyUiPatternVisualManifest(discovery, createUiPatternVisualManifest({
    source: {}, patterns: [{ patternId: variant, status: 'available', reason: null, contextReason: null, assets }],
  }), { path: `evidence/${pack}.json`, sha256: `sha256:${sha256(pack)}` });
  const old = makeAsset('old-guide', 'old');
  const next = makeAsset('new-guide', 'new');
  const previous = withAssets([old], 'old');
  const draft = emptyUiPatternReview(DEFAULT_UI_PATTERN_PATHS.candidate, previous.canonicalHash);
  draft.decisions[family] = { status: 'approved', allowedContexts: [], rationale: 'Owner intent.' };
  const saved = uiPatternObservationSnapshot(previous.implementationVariants.find(({ id }) => id === variant)
    .visualEvidence.assets[0]);
  draft.evidenceReviews[family] = {
    snapshot: { [old.id]: saved }, variantDefaults: {}, observationOverrides: {
      [old.id]: { expected: saved, disposition: 'correct', rationale: 'Owner disposition.' },
    },
  };
  const original = finalizeUiPatternReview(draft, previous);
  const candidate = withAssets([next], 'new');
  const review = migrateUiPatternReview(original, previous, candidate);
  assert.deepEqual(review.evidenceReviews, original.evidenceReviews);
  assert.throws(() => assertUiPatternEvidenceApprovals(candidate, review), /has 2 unresolved/);
  const proof = deriveUiPatternLocalIdContinuities(candidate, review, previous, original, () => true);
  assert.equal(proof.length, 1);
  assert.doesNotThrow(() => assertUiPatternEvidenceApprovals(candidate, review, [], proof));
  assert.throws(() => assertUiPatternEvidenceApprovals(candidate, review, [], structuredClone(proof)), /has 2 unresolved/);
  const reconciled = uiPatternEvidenceReconciliation(candidate, review, family, [], proof);
  assert.equal(reconciled.observations[0].rationale, 'Owner disposition.');
  assert.equal(reconciled.observations[0].continuityFrom, old.id);
  assert.equal(reconciled.missing.length, 0);
  for (const assets of [
    [next, makeAsset('ambiguous-guide', 'new')],
    [{ ...next, source: { ...next.source, route: '/other' } }],
    [{ ...next, evidenceMode: 'checkpoint-context', crop: undefined, paintAttestation: {
      ...next.paintAttestation, outcome: 'rejected', geometryStable: false,
      reasonCodes: ['geometry-changed-during-capture'],
    } }],
  ]) {
    const changed = withAssets(assets, 'changed');
    const changedReview = migrateUiPatternReview(original, previous, changed);
    assert.deepEqual(deriveUiPatternLocalIdContinuities(changed, changedReview, previous, original, () => true), []);
  }
});

test('semantic migration leaves ambiguous, changed, inadmissible, and superseded evidence unresolved', () => {
  const { candidate, pattern, assets } = booleanEvidenceFixture();
  const review = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    candidate.canonicalHash,
  );
  review.decisions[pattern.id] = {
    status: 'approved',
    rationale: 'Owner-reviewed runtime evidence.',
    allowedContexts: [],
  };
  review.evidenceReviews[pattern.id] = {
    snapshot: Object.fromEntries(
      assets.map((asset) => [
        asset.id,
        uiPatternObservationSnapshot(asset),
      ]),
    ),
    variantDefaults: Object.fromEntries(
      assets.map((asset) => [
        asset.source.patternVariantId,
        { disposition: 'correct', rationale: null },
      ]),
    ),
    observationOverrides: {},
  };
  const finalized = finalizeUiPatternReview(review, candidate);
  const changedAsset = (suffix) => {
    const changed = structuredClone(assets[0]);
    changed.id = `${assets[0].id}-${suffix}`;
    changed.source.elementFingerprint =
      suffix.charCodeAt(0).toString(16).padStart(2, '0').repeat(12);
    changed.paintAttestation.identityHash =
      suffix.charCodeAt(0).toString(16).padStart(2, '0').repeat(12);
    changed.source.domRef.sha256 =
      suffix.charCodeAt(0).toString(16).padStart(2, '0').repeat(32);
    return changed;
  };
  const candidateWith = (replacementAssets, { superseded = false } = {}) => {
    const next = applyUiPatternVisualManifest(
      candidate,
      createUiPatternVisualManifest({
        source: {},
        patterns: [
          {
            patternId: assets[0].source.patternVariantId,
            status: 'available',
            reason: null,
            contextReason: null,
            assets: replacementAssets,
          },
          ...assets.slice(1).map((asset) => ({
            patternId: asset.source.patternVariantId,
            status: 'available',
            reason: null,
            contextReason: null,
            assets: [asset],
          })),
        ],
      }),
      {
        path: `evidence/${replacementAssets[0].id}.json`,
        sha256: `sha256:${'8'.repeat(64)}`,
      },
    );
    if (!superseded) return next;
    for (const entry of next.patterns) {
      if (entry.supersededBy?.includes(pattern.id)) {
        delete entry.supersededBy;
        delete entry.supersessionReason;
        delete entry.reviewState;
      }
    }
    const currentPattern = next.patterns.find(
      ({ id }) => id === pattern.id,
    );
    const replacement = next.patterns.find(
      ({ id, matcher, supersededBy }) =>
        id !== pattern.id &&
        matcher.kind === 'semantic-pattern' &&
        !supersededBy,
    );
    currentPattern.supersededBy = [replacement.id];
    currentPattern.supersessionReason =
      'The broad family now requires independent review.';
    currentPattern.reviewState =
      'superseded-reconciliation-required';
    const authoritative = structuredClone(next);
    authoritative.canonicalHash = '';
    delete authoritative.visualManifest;
    delete authoritative.contextCoverage;
    for (const entry of [
      ...authoritative.patterns,
      ...authoritative.implementationVariants,
    ]) {
      delete entry.visualEvidence;
    }
    next.canonicalHash = `sha256:${sha256(authoritative)}`;
    return next;
  };
  const reconcile = (nextCandidate) => {
    const migrated = migrateUiPatternReview(
      finalized,
      candidate,
      nextCandidate,
    );
    return {
      migrated,
      reconciliation: uiPatternEvidenceReconciliation(
        nextCandidate,
        migrated,
        pattern.id,
      ),
    };
  };

  const ambiguous = reconcile(
    candidateWith([
      changedAsset('alpha'),
      changedAsset('bravo'),
    ]),
  );
  assert.equal(ambiguous.reconciliation.counts.new, 2);
  assert.equal(ambiguous.reconciliation.counts.missing, 1);
  assert.equal(
    ambiguous.migrated.migration.evidenceIdentityMigrations,
    undefined,
  );

  const changedInteractionAsset = changedAsset('interaction');
  changedInteractionAsset.source.runtime.state.pressed = true;
  assert.equal(
    changedInteractionAsset.sha256,
    assets[0].sha256,
    'an equal screenshot digest must not override changed interaction state',
  );
  const changedInteraction = reconcile(
    candidateWith([changedInteractionAsset]),
  );
  assert.equal(changedInteraction.reconciliation.counts.new, 1);
  assert.equal(changedInteraction.reconciliation.counts.missing, 1);

  const withFacts = (asset, hasPopup) => ({
    ...asset,
    paintAttestation: {
      ...asset.paintAttestation,
      semanticFacts: { button: true, hasPopup, interactionStable: true },
    },
  });
  const menuCandidate = candidateWith([withFacts(assets[0], 'menu')]);
  const menuReview = migrateUiPatternReview(finalized, candidate, menuCandidate);
  const dialogCandidate = candidateWith([withFacts(changedAsset('dialog'), 'dialog')]);
  const popupChanged = migrateUiPatternReview(menuReview, menuCandidate, dialogCandidate);
  assert.equal(popupChanged.migration.evidenceIdentityMigrations, undefined,
    'new capture-time trigger facts take precedence over legacy runtime bits');

  const withUnreviewedPeer = candidateWith([assets[0], changedAsset('peer')]);
  const crowdedReview = migrateUiPatternReview(finalized, candidate, withUnreviewedPeer);
  const unambiguousOnlyAmongReviewed = migrateUiPatternReview(
    crowdedReview, withUnreviewedPeer, candidateWith([changedAsset('solo')]),
  );
  assert.equal(unambiguousOnlyAmongReviewed.migration.evidenceIdentityMigrations, undefined,
    'an unreviewed peer still makes the identity ambiguous');

  const reassigned = structuredClone(assets[0]);
  reassigned.source.semanticPatternId = candidate.patterns.find(
    ({ id, matcher, supersededBy }) =>
      id !== pattern.id && matcher.kind === 'semantic-pattern' && !supersededBy,
  ).id;
  const shifted = reconcile(candidateWith([reassigned, changedAsset('lookalike')]));
  assert.equal(shifted.reconciliation.counts.new, 1);
  assert.equal(shifted.reconciliation.counts.missing, 1);
  assert.equal(shifted.migrated.migration.evidenceIdentityMigrations, undefined,
    'a stable ID now classified elsewhere is not silently assigned to a lookalike');

  const retainedContext = structuredClone(assets[0]);
  retainedContext.paintAttestation.hitTest.targetHits = 1;
  const contextWithLookalike = reconcile(candidateWith([retainedContext, changedAsset('alternate')]));
  assert.equal(contextWithLookalike.reconciliation.counts.contextOnly, 1);
  assert.equal(contextWithLookalike.reconciliation.counts.missing, 1);
  assert.equal(contextWithLookalike.migrated.migration.evidenceIdentityMigrations, undefined);

  const changedGeometryAsset = changedAsset('geometry');
  changedGeometryAsset.crop.x += 1;
  for (const field of ['before', 'after', 'visible']) {
    changedGeometryAsset.paintAttestation.geometry[field].x += 1;
  }
  const changedGeometry = reconcile(
    candidateWith([changedGeometryAsset]),
  );
  assert.equal(changedGeometry.reconciliation.counts.new, 1);
  assert.equal(changedGeometry.reconciliation.counts.missing, 1);

  const occludedAsset = changedAsset('occluded');
  occludedAsset.paintAttestation.hitTest.targetHits = 1;
  const inadmissible = reconcile(candidateWith([occludedAsset]));
  assert.equal(inadmissible.reconciliation.counts.contextOnly, 1);
  assert.equal(inadmissible.reconciliation.counts.missing, 1);

  const superseded = reconcile(
    candidateWith([changedAsset('superseded')], {
      superseded: true,
    }),
  );
  assert.equal(superseded.reconciliation.counts.new, 1);
  assert.equal(superseded.reconciliation.counts.missing, 1);
  assert.equal(
    superseded.migrated.migration.evidenceIdentityMigrations,
    undefined,
  );
});

test('migrated approved reviews open for reconciliation while save remains fail closed', () => {
  const {
    candidate: baseCandidate,
    pattern: basePattern,
    assets,
  } = booleanEvidenceFixture();
  const companion = structuredClone(assets[0]);
  companion.id = `${assets[0].id}-companion`;
  companion.path = 'evidence/switch-sm-companion.png';
  companion.sha256 = `sha256:${'6'.repeat(64)}`;
  companion.source.elementFingerprint = '6'.repeat(24);
  const reviewedAssets = [...assets, companion];
  const visualManifest = (runtimeAssets) =>
    createUiPatternVisualManifest({
      source: {},
      patterns: [...Map.groupBy(
        runtimeAssets,
        (asset) => asset.source.patternVariantId,
      )].map(([patternId, groupedAssets]) => ({
        patternId,
        status: 'available',
        reason: null,
        contextReason: null,
        assets: groupedAssets,
      })),
    });
  const candidate = applyUiPatternVisualManifest(
    baseCandidate,
    visualManifest(reviewedAssets),
    {
      path: 'evidence/reviewed.json',
      sha256: `sha256:${'6'.repeat(64)}`,
    },
  );
  const pattern = candidate.patterns.find(
    ({ id }) => id === basePattern.id,
  );
  const unrelated = candidate.patterns.find(
    ({ id, matcher, supersededBy }) =>
      id !== pattern.id &&
      matcher.kind === 'semantic-pattern' &&
      !supersededBy,
  );
  const review = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    candidate.canonicalHash,
  );
  review.decisions[pattern.id] = {
    status: 'approved',
    rationale: 'Reviewed against the original element proofs.',
    allowedContexts: ['Forms'],
  };
  review.decisions[unrelated.id] = {
    status: 'prohibited',
    rationale: 'Unrelated saved owner decision.',
    allowedContexts: [],
  };
  review.evidenceReviews[pattern.id] = {
    snapshot: Object.fromEntries(
      reviewedAssets.map((asset) => [
        asset.id,
        uiPatternObservationSnapshot(asset),
      ]),
    ),
    variantDefaults: Object.fromEntries(
      reviewedAssets.map((asset) => [
        asset.source.patternVariantId,
        { disposition: 'correct', rationale: null },
      ]),
    ),
    observationOverrides: {
      [assets[1].id]: {
        disposition: 'misclassified',
        rationale: 'This one observation belongs to another stable family.',
        correctedSemanticPatternId: unrelated.id,
        expected: uiPatternObservationSnapshot(assets[1]),
      },
    },
  };
  const finalized = finalizeUiPatternReview(review, candidate);
  finalized.revision = 6;
  finalized.canonicalHash = '';
  finalized.canonicalHash = `sha256:${sha256(finalized)}`;

  const downgraded = structuredClone(assets[0]);
  downgraded.evidenceMode = 'checkpoint-context';
  delete downgraded.crop;
  delete downgraded.paintAttestation;
  const nextAssets = [downgraded, ...assets.slice(1), companion];
  const nextCandidate = applyUiPatternVisualManifest(
    candidate,
    visualManifest(nextAssets),
    {
      path: 'evidence/rerun.json',
      sha256: `sha256:${'7'.repeat(64)}`,
    },
  );
  const migrated = migrateUiPatternReview(
    finalized,
    candidate,
    nextCandidate,
  );
  const root = mkdtempSync(join(tmpdir(), 'ux-guard-reconciliation-'));
  mkdirSync(join(root, 'ux-guard'), { recursive: true });
  writeFileSync(
    join(root, DEFAULT_UI_PATTERN_PATHS.candidate),
    serializeUiPatternArtifact(nextCandidate),
  );
  writeFileSync(
    join(root, DEFAULT_UI_PATTERN_PATHS.review),
    serializeUiPatternArtifact(migrated),
  );

  const context = loadUiPatternReviewContext(root);
  const state = evaluateUiPatternContext(context);
  const reconciliation = state.summary.evidence[pattern.id];
  assert.equal(reconciliation.blocking, 1);
  assert.equal(reconciliation.counts.missing, 1);
  assert.ok(reconciliation.counts.contextOnly >= 1);
  assert.equal(state.review.decisions[pattern.id].status, 'approved');
  assert.deepEqual(
    state.review.decisions[unrelated.id],
    finalized.decisions[unrelated.id],
  );
  assert.deepEqual(
    state.review.evidenceReviews[pattern.id].observationOverrides[
      assets[1].id
    ],
    finalized.evidenceReviews[pattern.id].observationOverrides[
      assets[1].id
    ],
  );
  assert.throws(
    () => saveUiPatternReview(context, state.review),
    /approval has 1 unresolved/,
  );

  const reconciled = structuredClone(state.review);
  delete reconciled.evidenceReviews[pattern.id].snapshot[downgraded.id];
  delete reconciled.evidenceReviews[pattern.id].observationOverrides[
    downgraded.id
  ];
  const saved = saveUiPatternReview(context, reconciled);
  assert.equal(saved.review.revision, 7);
  assert.equal(saved.summary.evidence[pattern.id].blocking, 0);
  assert.equal(saved.review.decisions[pattern.id].status, 'approved');
  assert.deepEqual(
    saved.review.decisions[unrelated.id],
    finalized.decisions[unrelated.id],
  );
  const savedReviewPath = join(
    root,
    DEFAULT_UI_PATTERN_PATHS.review,
  );
  writeFileSync(
    savedReviewPath,
    `${readFileSync(savedReviewPath, 'utf8')}\n`,
  );
  assert.throws(
    () => saveUiPatternReview(context, saved.review),
    /changed after the UI-pattern review opened/,
  );
});

test('visual manifests reject unsafe paths, malformed hashes, crops, and duplicate assets', () => {
  const candidate = createUiPatternCandidate({
    scan: scan(),
    config,
    baseline,
    source: {},
  });
  const ids = candidate.patterns.slice(0, 2).map(({ id }) => id);
  const validAsset = {
    id: 'safe-asset',
    kind: 'context',
    path: 'evidence/safe.png',
    sha256: `sha256:${'c'.repeat(64)}`,
    mediaType: 'image/png',
    width: 40,
    height: 20,
    alt: 'Safe context crop.',
    state: 'visible',
    variantLabel: 'Safe pattern',
    source: { route: '/safe' },
    crop: { x: 0, y: 0, width: 40, height: 20 },
  };
  const entry = (patternId, asset) => ({
    patternId,
    status: 'available',
    reason: null,
    contextReason: null,
    assets: [asset],
  });
  for (const [label, mutate] of [
    ['repository-relative', (asset) => ({ ...asset, path: '../secret.png' })],
    ['canonical SHA-256', (asset) => ({ ...asset, sha256: 'bad' })],
    [
      'crop dimensions',
      (asset) => ({ ...asset, crop: { x: 0, y: 0, width: 0, height: 20 } }),
    ],
  ]) {
    assert.throws(
      () =>
        createUiPatternVisualManifest({
          source: {},
          patterns: [entry(ids[0], mutate(validAsset))],
        }),
      new RegExp(label),
    );
  }
  assert.throws(
    () =>
      createUiPatternVisualManifest({
        source: {},
        patterns: [
          entry(ids[0], validAsset),
          entry(ids[1], { ...validAsset }),
        ],
      }),
    /repeats asset safe-asset/,
  );
});

test('visual manifest v2 validates element identity and geometry while v1 remains context-only compatible', () => {
  const candidate = createUiPatternCandidate({
    scan: scan(),
    config,
    baseline,
    source: {},
  });
  const patternId = candidate.patterns[0].id;
  const elementAsset = {
    id: 'runtime-element',
    kind: 'context',
    evidenceMode: 'element-observation',
    path: 'evidence/runtime.png',
    sha256: `sha256:${'4'.repeat(64)}`,
    mediaType: 'image/png',
    width: 100,
    height: 60,
    alt: 'Runtime Button element.',
    state: 'journey-visible',
    variantLabel: 'Button element',
    crop: { x: 10, y: 8, width: 40, height: 20 },
    paintAttestation: validPaintAttestation({
      x: 10,
      y: 8,
      width: 40,
      height: 20,
    }),
    source: {
      type: 'executed-browser-journey-context',
      interfaceId: 'browser-ui',
      useCaseId: 'review-dashboard',
      journeyId: 'default',
      variantId: 'default',
      executionStatus: 'successful',
      elementFingerprint: 'a'.repeat(24),
      semanticReason: 'The runtime Button has primary action semantics.',
      runtime: { component: 'Button' },
    },
  };
  const entry = (asset) => ({
    patternId,
    status: 'available',
    reason: null,
    contextReason: null,
    assets: [asset],
  });
  const manifest = createUiPatternVisualManifest({
    source: {},
    patterns: [entry(elementAsset)],
  });
  assert.equal(manifest.version, 2);
  assert.equal(uiPatternVisualProof(elementAsset).mode, 'element-observation');
  const legacyUnattested = structuredClone(elementAsset);
  delete legacyUnattested.paintAttestation;
  assert.equal(
    uiPatternVisualProof(legacyUnattested).mode,
    'checkpoint-context',
  );
  assert.equal(
    uiPatternObservationSnapshot(elementAsset).evidenceMode,
    'element-observation',
  );
  assert.equal(
    uiPatternObservationSnapshot(legacyUnattested).evidenceMode,
    'checkpoint-context',
    'proof downgrade changes the reconciliation snapshot visibly',
  );
  assert.match(
    uiPatternVisualProof(legacyUnattested).diagnostics.join(' '),
    /legacy evidence is context only/i,
  );
  const focused = {
    ...elementAsset,
    focusRect: { x: 10, y: 8, width: 16, height: 16 },
    paintAttestation: {
      ...elementAsset.paintAttestation,
      focusRect: { x: 10, y: 8, width: 16, height: 16 },
    },
  };
  assert.doesNotThrow(() =>
    createUiPatternVisualManifest({
      source: {},
      patterns: [entry(focused)],
    }),
  );
  assert.throws(
    () =>
      createUiPatternVisualManifest({
        source: {},
        patterns: [
          entry({
            ...focused,
            focusRect: { x: 70, y: 8, width: 16, height: 16 },
          }),
        ],
      }),
    /inside the element crop/,
  );
  for (const [asset, message] of [
    [
      { ...elementAsset, crop: { x: 90, y: 8, width: 40, height: 20 } },
      /inside the declared image/,
    ],
    [
      {
        ...elementAsset,
        source: { ...elementAsset.source, elementFingerprint: null },
      },
      /must identify the runtime element/,
    ],
    [
      {
        ...elementAsset,
        source: { ...elementAsset.source, semanticReason: '' },
      },
      /must explain the association/,
    ],
  ]) {
    assert.throws(
      () =>
        createUiPatternVisualManifest({
          source: {},
          patterns: [entry(asset)],
        }),
      message,
    );
  }

  const legacy = structuredClone(manifest);
  legacy.version = 1;
  delete legacy.patterns[0].assets[0].evidenceMode;
  legacy.patterns[0].assets[0].crop = {
    x: 90,
    y: 8,
    width: 40,
    height: 20,
  };
  delete legacy.patterns[0].assets[0].source.elementFingerprint;
  delete legacy.patterns[0].assets[0].source.semanticReason;
  legacy.canonicalHash = '';
  legacy.canonicalHash = `sha256:${sha256(legacy)}`;
  assert.equal(
    parseUiPatternVisualManifest(JSON.stringify(legacy)).version,
    1,
  );
});

test('semantic hydration keeps exact runtime classifications despite static-variant conflicts or no variant', () => {
  const candidate = createUiPatternCandidate({
    scan: {
      files: ['src/Runtime.tsx'],
      componentUsages: [
        {
          component: 'Button',
          props: { variant: 'filled' },
          file: 'src/Runtime.tsx',
          line: 1,
          column: 1,
        },
        {
          component: 'Badge',
          props: { variant: 'outline' },
          file: 'src/Runtime.tsx',
          line: 2,
          column: 1,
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
    baseline: { debt: {} },
    source: {},
  });
  const buttonVariant = candidate.implementationVariants.find(
    ({ matcher }) => matcher.component === 'Button',
  );
  const runtimeAsset = ({
    id,
    component,
    semanticId,
    patternVariantId,
    fingerprint,
  }) => ({
    id,
    kind: 'context',
    evidenceMode: 'element-observation',
    path: `evidence/${id}.png`,
    sha256: `sha256:${fingerprint[0].repeat(64)}`,
    mediaType: 'image/png',
    width: 100,
    height: 60,
    alt: `${component} runtime element.`,
    state: 'journey-visible',
    variantLabel: component,
    crop: { x: 2, y: 3, width: 30, height: 18 },
    paintAttestation: validPaintAttestation({
      x: 2,
      y: 3,
      width: 30,
      height: 18,
    }),
    source: {
      type: 'executed-browser-journey-context',
      interfaceId: 'browser-ui',
      useCaseId: 'review-dashboard',
      journeyId: 'default',
      variantId: 'default',
      executionStatus: 'successful',
      semanticPatternId: semanticId,
      semanticClassification: 'classified',
      patternVariantId,
      elementFingerprint: fingerprint.repeat(24),
      semanticReason: `${component} runtime semantics were observed.`,
      runtime: { component },
    },
  });
  const quietId = semanticPatternId('quiet-action');
  const statusId = semanticPatternId('status-badge');
  const manifest = createUiPatternVisualManifest({
    source: {},
    patterns: [
      {
        patternId: buttonVariant.id,
        status: 'available',
        reason: null,
        contextReason: null,
        assets: [
          runtimeAsset({
            id: 'quiet-static-conflict',
            component: 'Button',
            semanticId: quietId,
            patternVariantId: buttonVariant.id,
            fingerprint: '5',
          }),
        ],
      },
      {
        patternId: statusId,
        status: 'available',
        reason: null,
        contextReason: null,
        assets: [
          runtimeAsset({
            id: 'badge-direct-semantic',
            component: 'Badge',
            semanticId: statusId,
            patternVariantId: null,
            fingerprint: '6',
          }),
        ],
      },
    ],
  });
  const hydrated = applyUiPatternVisualManifest(candidate, manifest, {
    path: 'evidence/manifest.json',
    sha256: `sha256:${'7'.repeat(64)}`,
  });
  const quiet = hydrated.patterns.find(({ id }) => id === quietId);
  const status = hydrated.patterns.find(({ id }) => id === statusId);
  assert.match(
    quiet.visualEvidence.assets.find(
      ({ id }) => id === 'quiet-static-conflict',
    ).source.associationDiagnostic,
    /conflicts with the static implementation-variant relationship/,
  );
  assert.match(
    status.visualEvidence.assets.find(
      ({ id }) => id === 'badge-direct-semantic',
    ).source.associationDiagnostic,
    /no matching static implementation variant/,
  );
  const directAsset = status.visualEvidence.assets.find(
    ({ id }) => id === 'badge-direct-semantic',
  );
  const directReview = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    hydrated.canonicalHash,
  );
  directReview.evidenceReviews[statusId] = {
    snapshot: {
      [directAsset.id]: uiPatternObservationSnapshot(directAsset),
    },
    familyDefault: { disposition: 'correct', rationale: null },
    variantDefaults: {},
    observationOverrides: {},
  };
  let directReconciliation = uiPatternEvidenceReconciliation(
    hydrated,
    finalizeUiPatternReview(directReview, hydrated),
    statusId,
  );
  assert.equal(
    directReconciliation.blocking,
    1,
    'a family default does not silently clear a flagged semantic association',
  );
  assert.equal(
    directReconciliation.observations[0].dispositionSource,
    'semantic-family',
    'direct semantic observations can be reviewed without a static variant default',
  );
  directReview.evidenceReviews[statusId].observationOverrides[
    directAsset.id
  ] = {
    disposition: 'correct',
    rationale: 'The owner confirmed this direct semantic association.',
    expected: uiPatternObservationSnapshot(directAsset),
  };
  directReconciliation = uiPatternEvidenceReconciliation(
    hydrated,
    finalizeUiPatternReview(directReview, hydrated),
    statusId,
  );
  assert.equal(directReconciliation.blocking, 0);
  assert.equal(
    directReconciliation.observations[0].dispositionSource,
    'observation',
    'an explicit observation decision can resolve a flagged association',
  );
  const refreshedManifest = createUiPatternVisualManifest({
    source: {},
    patterns: [manifest.patterns[0]],
  });
  const refreshed = applyUiPatternVisualManifest(
    hydrated,
    refreshedManifest,
    {
      path: 'evidence/refreshed-manifest.json',
      sha256: `sha256:${'8'.repeat(64)}`,
    },
  );
  assert.equal(
    refreshed.patterns
      .find(({ id }) => id === statusId)
      .visualEvidence.assets.some(
        ({ id }) => id === 'badge-direct-semantic',
      ),
    false,
    'a refreshed manifest cannot retain stale direct semantic evidence',
  );
});

test('semantic visual manifest keeps distinct canonical Primary and Destructive specimens', () => {
  const candidate = createUiPatternCandidate({
    scan: {
      files: ['src/Actions.tsx'],
      componentUsages: [
        {
          component: 'Button',
          props: { color: 'blue', variant: 'filled' },
          evidence: { props: { color: ['blue'] }, text: ['Create monitor'] },
          file: 'src/Actions.tsx',
          line: 8,
          column: 3,
        },
        {
          component: 'Button',
          props: { color: 'red', variant: 'filled' },
          evidence: {
            props: { color: ['red'] },
            text: ['Delete storage class'],
          },
          file: 'src/Actions.tsx',
          line: 12,
          column: 3,
        },
      ],
      occurrences: [],
    },
    config: {
      patterns: {
        components: {
          module: '@generic/ui',
          props: ['variant'],
          reviewProps: ['color'],
        },
        semantic: { profile: 'action-buttons-v1' },
      },
    },
    baseline: { debt: {} },
    source: {},
  });
  const primaryId = semanticPatternId('primary-action');
  const destructiveId = semanticPatternId('destructive-action');
  const visual = (id, path, alt, variantLabel, role) => ({
    id,
    kind: 'specimen',
    path,
    sha256: `sha256:${role === 'primary' ? '1' : '2'}`.padEnd(71, role === 'primary' ? '1' : '2'),
    mediaType: 'image/png',
    width: 320,
    height: 180,
    alt,
    state: 'normal',
    variantLabel,
    source: { type: 'semantic-canonical-specimen', role },
  });
  const manifest = createUiPatternVisualManifest({
    source: { producer: 'test' },
    patterns: [
      {
        patternId: primaryId,
        status: 'available',
        reason: null,
        contextReason: null,
        assets: [
          visual(
            'semantic-primary-normal',
            'evidence/primary.png',
            'Primary button as a filled blue action.',
            'Primary action',
            'primary',
          ),
        ],
      },
      {
        patternId: destructiveId,
        status: 'available',
        reason: null,
        contextReason: null,
        assets: [
          visual(
            'semantic-destructive-normal',
            'evidence/destructive.png',
            'Destructive trigger and final destructive confirmation.',
            'Destructive trigger and final confirmation',
            'destructive',
          ),
        ],
      },
    ],
  });
  const hydrated = applyUiPatternVisualManifest(candidate, manifest, {
    path: 'evidence/manifest.json',
    sha256: `sha256:${'3'.repeat(64)}`,
  });
  const primary = hydrated.patterns.find(({ id }) => id === primaryId);
  const destructive = hydrated.patterns.find(
    ({ id }) => id === destructiveId,
  );
  assert.equal(primary.canonicalImplementation.props.color, 'blue');
  assert.equal(
    destructive.canonicalImplementation.roles[1].props.variant,
    'filled',
  );
  assert.equal(primary.visualEvidence.assets[0].source.role, 'primary');
  assert.equal(
    destructive.visualEvidence.assets[0].source.role,
    'destructive',
  );
  assert.notEqual(
    primary.visualEvidence.assets[0].sha256,
    destructive.visualEvidence.assets[0].sha256,
  );
});

test('semantic action candidates group raw matchers without losing ambiguous memberships', () => {
  const candidate = createUiPatternCandidate({
    scan: {
      files: ['src/Actions.tsx'],
      componentUsages: [
        {
          component: 'Button',
          props: { variant: 'filled' },
          evidence: { props: {} },
          occurrence: {
            id: 'component:Button:src/Actions.tsx:10:3',
            conditionalMemberships: 1,
          },
          file: 'src/Actions.tsx',
          line: 10,
          column: 3,
        },
        {
          component: 'Button',
          props: { variant: 'subtle', size: 'xs' },
          evidence: {
            props: { color: ['red'] },
            text: ['Delete storage class'],
          },
          occurrence: {
            id: 'component:Button:src/Actions.tsx:20:3',
            conditionalMemberships: 1,
          },
          file: 'src/Actions.tsx',
          line: 20,
          column: 3,
        },
        {
          component: 'Button',
          props: { variant: 'light' },
          evidence: {
            props: {
              color: ['red'],
              component: ['identifier:Link'],
              to: ['dynamic'],
            },
          },
          occurrence: {
            id: 'component:Button:src/Actions.tsx:30:3',
            conditionalMemberships: 2,
          },
          file: 'src/Actions.tsx',
          line: 30,
          column: 3,
        },
        {
          component: 'Button',
          props: { variant: 'filled' },
          evidence: { props: {} },
          occurrence: {
            id: 'component:Button:src/Actions.tsx:30:3',
            conditionalMemberships: 2,
          },
          file: 'src/Actions.tsx',
          line: 30,
          column: 3,
        },
        {
          component: 'ActionIcon',
          props: { size: 'sm', variant: 'outline' },
          evidence: { props: { color: ['red'] } },
          occurrence: {
            id: 'component:ActionIcon:src/Actions.tsx:40:3',
            conditionalMemberships: 1,
          },
          file: 'src/Actions.tsx',
          line: 40,
          column: 3,
        },
      ],
      occurrences: [],
    },
    config: {
      patterns: {
        components: { module: '@generic/ui' },
        semantic: { profile: 'action-buttons-v1' },
      },
    },
    baseline: { debt: {} },
    source: {},
  });
  const semantic = candidate.patterns.filter(
    ({ patternType }) => patternType === 'semantic-pattern',
  );
  assert.equal(semantic.length, 10);
  assert.deepEqual(
    semantic.map(({ name }) => name).sort(),
    [
      'Choice button',
      'Destructive button',
      'Inline action',
      'Inline utility button',
      'Panel toggle',
      'Primary button',
      'Quiet button',
      'Row action button',
      'Secondary button',
      'Toolbar icon button',
    ],
  );
  assert.equal(candidate.implementationVariants.length, 4);
  assert.deepEqual(candidate.membershipAccounting, {
    rawMatcherMemberships: 5,
    uniqueSourceOccurrences: 4,
    duplicateConditionalMemberships: 1,
    classifiedSemanticMemberships: 3,
    unresolvedMemberships: 2,
    accountedMemberships: 5,
    complete: true,
    note:
      'Conditional literal branches can contribute more than one raw matcher membership at one source occurrence; those duplicates are retained and disclosed.',
  });
  const destructive = semantic.find(
    ({ id }) => id === semanticPatternId('destructive-action'),
  );
  assert.equal(destructive.usages.count, 1);
  assert.equal(destructive.status, 'candidate');
  assert.ok(destructive.whenNotToUse.some((text) => /navigation/.test(text)));
  assert.ok(destructive.accessibilityRequirements.length > 0);
  assert.equal(
    destructive.sourceEvidence.literalRedOccurrences
      .uniqueUnresolvedRedOccurrences,
    2,
  );
  assert.match(
    destructive.sourceEvidence.literalRedOccurrences.warning,
    /not destructive intent/,
  );
  assert.ok(
    candidate.unresolvedOccurrenceGroups.some(
      ({ reason }) => /red Button also exposes navigation/.test(reason),
    ),
  );
  assert.ok(
    candidate.unresolvedOccurrenceGroups.some(
      ({ reason }) => /Red icon-only actions/.test(reason),
    ),
  );
});

test('design-system profile emits source-backed typography and runtime-gated Table candidates', () => {
  const usage = (component, props, line) => ({
    component,
    props,
    evidence: { props: {} },
    occurrence: {
      id: `component:${component}:src/Design.tsx:${line}:3`,
      conditionalMemberships: 1,
    },
    file: 'src/Design.tsx',
    line,
    column: 3,
  });
  const candidate = createUiPatternCandidate({
    scan: {
      files: ['src/Design.tsx'],
      componentUsages: [
        usage('Button', { variant: 'filled' }, 10),
        usage('Text', {}, 20),
        usage('Text', { size: 'sm' }, 30),
        usage('Title', { order: '2' }, 40),
        usage('Table', { striped: 'true' }, 50),
      ],
      occurrences: [],
    },
    config: {
      patterns: {
        components: { module: '@generic/ui' },
        semantic: { profile: 'design-system-v1' },
      },
    },
    baseline: { debt: {} },
    source: {},
  });
  const semantic = candidate.patterns.filter(
    ({ matcher }) => matcher.kind === 'semantic-pattern',
  );
  assert.equal(semantic.length, 21);
  assert.deepEqual(
    Object.fromEntries(
      ['actions', 'typography', 'data-display', 'navigation'].map(
        (family) => [
          family,
          semantic.filter(({ patternFamily }) => patternFamily === family)
            .length,
        ],
      ),
    ),
    {
      actions: 10,
      typography: 2,
      'data-display': 9,
      navigation: 0,
    },
  );
  assert.ok(
    semantic.some(
      ({ id, usages }) =>
        id === semanticPatternId('text-treatment') && usages.count === 2,
    ),
  );
  assert.ok(
    semantic.some(
      ({ id, usages }) =>
        id === semanticPatternId('heading-hierarchy') &&
        usages.count === 1,
    ),
  );
  assert.ok(
    semantic.some(
      ({ id, usages, supersededBy }) =>
        id === semanticPatternId('data-table') &&
        usages.count === 0 &&
        supersededBy.length === 8,
    ),
  );
  assert.ok(
    candidate.unresolvedOccurrenceGroups.some(
      ({ reason }) =>
        /only hash-bound runtime DOM structure can classify/.test(reason),
    ),
  );
  const navigation = candidate.semanticCoverage.families.find(
    ({ id }) => id === 'navigation',
  );
  const typography = candidate.semanticCoverage.families.find(
    ({ id }) => id === 'typography',
  );
  assert.equal(navigation.status, 'evidence-gap');
  assert.match(navigation.gap, /component, adapter, or native navigation/);
  assert.equal(typography.candidateCount, 2);
  assert.match(typography.limitation, /explicitly discovered theme\/CSS font-family token/);
  assert.equal(candidate.membershipAccounting.complete, true);
  assert.equal(candidate.membershipAccounting.rawMatcherMemberships, 5);
  assert.equal(candidate.membershipAccounting.classifiedSemanticMemberships, 4);
  assert.equal(candidate.membershipAccounting.unresolvedMemberships, 1);
});

test('expanded design-system families classify deterministic source-backed fixtures without treating frequency as canonical', () => {
  const components = [
    'ThemeFontToken', 'Menu', 'EmptyState', 'NativeLink', 'Tabs',
    'Pagination', 'Stepper', 'TextInput', 'NumberInput', 'PasswordInput',
    'Select', 'MultiSelect', 'Checkbox', 'Modal', 'Notification', 'Loader',
    'Badge', 'Tooltip', 'Stack', 'Group', 'Grid', 'Paper', 'Center',
    'AppShell', 'Divider',
  ];
  const candidate = createUiPatternCandidate({
    scan: {
      files: ['src/Expanded.tsx'],
      componentUsages: components.map((component, index) => ({
        component,
        props: {},
        evidence: {
          props: {},
          text:
            component === 'Menu'
              ? ['Download report', 'Download CSV']
              : [],
        },
        occurrence: {
          id: `component:${component}:src/Expanded.tsx:${index + 1}:1`,
          conditionalMemberships: 1,
        },
        file: 'src/Expanded.tsx',
        line: index + 1,
        column: 1,
      })),
      occurrences: [],
    },
    config: {
      patterns: {
        components: { module: '@generic/ui' },
        semantic: { profile: 'design-system-v1' },
      },
    },
    baseline: { debt: {} },
    source: {},
  });
  const familyCounts = Object.fromEntries(
    candidate.semanticCoverage.families.map(({ id, candidateCount }) => [
      id,
      candidateCount,
    ]),
  );
  assert.deepEqual(familyCounts, {
    actions: 10,
    navigation: 4,
    typography: 1,
    'data-display': 2,
    'inputs-forms': 8,
    'feedback-overlays': 7,
    'layout-spacing': 9,
  });
  const reportMenu = candidate.patterns.find(
    ({ id }) => id === semanticPatternId('report-data-menu'),
  );
  assert.equal(reportMenu.usages.count, 1);
  assert.ok(
    reportMenu.implementationVariants.every(
      ({ relationship }) => relationship !== 'canonical',
    ),
  );
  assert.equal(candidate.membershipAccounting.complete, true);
});

function primitiveFixture(primitiveReferences) {
  const components = ['Flex', 'Group', 'Stack', 'Paper', 'Box', 'Card', 'Radio', 'Modal', 'Switch', 'Grid', 'Text', 'Title'];
  const candidate = createUiPatternCandidate({
    scan: {
      files: ['src/Demo.tsx'],
      componentUsages: components.map((component, index) => ({
        component, props: {}, file: 'src/Demo.tsx', line: index + 1, column: 1,
        evidence: { props: {} },
      })),
      occurrences: [],
    },
    config: { patterns: { components: { module: '@generic/ui' }, semantic: { profile: 'design-system-v1' } } },
    baseline: { debt: {} }, source: {}, primitiveReferences,
  });
  const template = booleanEvidenceFixture().assets[0];
  const kinds = new Map([
    ['Group', 'inline-layout'], ['Stack', 'stack-layout'], ['Paper', 'surface-layout'],
    ['Radio', 'radio-choice-group'], ['Modal', 'dialog-overlay'], ['Switch', 'switch-toggle'],
    ['Text', 'text-treatment'], ['Title', 'heading-hierarchy'],
  ]);
  const manifest = createUiPatternVisualManifest({
    source: {},
    patterns: candidate.implementationVariants.filter(({ matcher }) => kinds.has(matcher.component)).map((variant) => {
      const { component } = variant.matcher;
      const element = structuredClone(template);
      element.id = `fixture-${component.toLowerCase()}`;
      Object.assign(element.source, {
        patternVariantId: variant.id,
        semanticPatternId: semanticPatternId(kinds.get(component)),
        runtime: { ...element.source.runtime, component, adapter: component, role: null },
      });
      delete element.source.runtime.nativeSemantics;
      if (component === 'Group') {
        element.evidenceMode = 'checkpoint-context';
        delete element.crop;
        delete element.paintAttestation;
      }
      return { patternId: variant.id, status: 'available', reason: null, contextReason: null, assets: [element] };
    }),
  });
  return applyUiPatternVisualManifest(candidate, manifest, { path: 'evidence/demo.json', sha256: `sha256:${'a'.repeat(64)}` });
}

test('implementation primitives are references, not approval, compliance, or relevance proof', () => {
  const base = primitiveFixture();
  const layouts = withUiPatternPrimitiveReferences(base);
  const textId = semanticPatternId('text-treatment');
  const textOnly = { layout: false, text: true };
  assert.equal(layouts.patterns.find(({ id }) => id === textId).primitiveReference, undefined);
  const next = withUiPatternPrimitiveReferences(layouts, textOnly);
  assert.notEqual(next.canonicalHash, base.canonicalHash);
  assert.deepEqual(withUiPatternPrimitiveReferences(next, textOnly), next);
  const selection = uiPatternPrimitiveReferenceSelection(next);
  assert.deepEqual(selection, { layout: true, text: true });
  assert.deepEqual(primitiveFixture(selection), next, 'staged rediscovery can retain the same reference scope');
  assert.deepEqual(primitiveFixture(textOnly).patterns.filter(({ primitiveReference }) => primitiveReference).map(({ id }) => id), [textId]);
  assert.deepEqual(next.visualManifest, layouts.visualManifest);
  const review = emptyUiPatternReview(DEFAULT_UI_PATTERN_PATHS.candidate, next.canonicalHash);
  const catalog = createUiPatternCatalog(next, review);
  const evaluation = evaluateUiPatternReview(next, review);
  const relevance = uiPatternUseCaseRelevance(next, { approvedUseCases: [{ id: 'edit-settings', title: 'Settings' }], review });
  const before = uiPatternUseCaseRelevance(base, { approvedUseCases: [{ id: 'edit-settings', title: 'Settings' }] });
  const compliance = uiPatternCompliance(catalog, base);
  assert.equal(catalog.primitiveReferences.length, 4);
  assert.deepEqual(next.implementationVariants, base.implementationVariants);
  assert.equal(next.semanticCoverage.families.find(({ id }) => id === 'layout-spacing').referenceCount, 3);
  const typography = (candidate) => candidate.semanticCoverage.families.find(({ id }) => id === 'typography');
  assert.equal(typography(next).referenceCount, 1);
  assert.equal(typography(next).candidateCount, typography(layouts).candidateCount - 1);
  for (const reference of catalog.primitiveReferences) {
    const original = base.patterns.find(({ id }) => id === reference.id);
    assert.ok(original.visualEvidence.assets.length > 0);
    assert.deepEqual(reference.visualEvidence, original.visualEvidence);
    assert.deepEqual(reference.sourceEvidence, original.sourceEvidence);
    assert.equal(evaluation.evidence[reference.id], undefined);
    assert.equal(relevance.byPattern[reference.id].status, 'reference');
    assert.deepEqual(relevance.byPattern[reference.id].observations, []);
    assert.ok(!catalog.patterns.some(({ id }) => id === reference.id));
    assert.ok(!compliance.results.some(({ patternId }) => patternId === reference.id));
  }
  for (const key of ['radio-choice-group', 'dialog-overlay', 'switch-toggle', 'grid-layout', 'heading-hierarchy']) {
    const id = semanticPatternId(key);
    assert.deepEqual(relevance.byPattern[id], before.byPattern[id], key);
    assert.deepEqual(next.patterns.find((p) => p.id === id), layouts.patterns.find((p) => p.id === id), key);
    assert.ok(compliance.results.some(({ patternId }) => patternId === id), key);
  }
  assert.deepEqual(relevance.correctionItems, before.correctionItems);
});

test('implementation reference history survives migration and cannot be changed by review saves', () => {
  const base = withUiPatternPrimitiveReferences(primitiveFixture());
  const original = base.patterns.find(({ id }) => id === semanticPatternId('text-treatment'));
  const asset = original.visualEvidence.assets.find(({ kind }) => kind === 'context');
  const evidence = uiPatternObservationSnapshot(asset);
  assert.ok(evidence, 'fixture must contain a distinct historical element');
  const old = emptyUiPatternReview(DEFAULT_UI_PATTERN_PATHS.candidate, base.canonicalHash);
  const decision = { status: 'approved', rationale: 'Original owner Text notes', allowedContexts: ['Text use'] };
  old.decisions[original.id] = decision;
  old.evidenceReviews[original.id] = {
    familyDefault: { disposition: 'correct', rationale: 'Owner default' },
    variantDefaults: {},
    snapshot: { [asset.id]: evidence },
    observationOverrides: { [asset.id]: { disposition: 'correct', expected: evidence, rationale: 'Owner exception' } },
  };
  old.legacyImplementationDecisions = {
    [asset.source.patternVariantId]: { ...decision, rationale: 'Original implementation note' },
  };
  const next = withUiPatternPrimitiveReferences(base, { layout: false, text: true });
  const review = migrateUiPatternReview(prepareUiPatternReviewDraft(old, base), base, next);
  assert.deepEqual(review.decisions, old.decisions);
  assert.deepEqual(review.evidenceReviews, old.evidenceReviews);
  assert.deepEqual(review.legacyImplementationDecisions, old.legacyImplementationDecisions);
  const catalog = createUiPatternCatalog(next, review);
  assert.ok(!catalog.legacyImplementationPolicies.some(({ id }) => id === asset.source.patternVariantId));
  assert.equal(evaluateUiPatternReview(next, review).counts.approved, 0);
  assert.deepEqual(assertUiPatternEvidenceApprovals(next, review), []);

  const root = mkdtempSync(join(tmpdir(), 'ux-guard-primitives-'));
  mkdirSync(join(root, 'ux-guard'));
  writeFileSync(join(root, DEFAULT_UI_PATTERN_PATHS.candidate), serializeUiPatternArtifact(next));
  writeFileSync(join(root, DEFAULT_UI_PATTERN_PATHS.review), serializeUiPatternArtifact(review));
  const context = loadUiPatternReviewContext(root);
  const fabricated = structuredClone(review);
  fabricated.decisions[semanticPatternId('inline-layout')] = decision;
  assert.throws(() => saveUiPatternReview(context, fabricated), /read-only implementation reference/);
  const removed = structuredClone(review);
  delete removed.evidenceReviews[original.id].observationOverrides[asset.id];
  assert.throws(() => saveUiPatternReview(context, removed), /read-only implementation reference/);
  const raw = structuredClone(review);
  delete raw.legacyImplementationDecisions[asset.source.patternVariantId];
  assert.throws(() => saveUiPatternReview(context, raw), /read-only history/);
  const saved = saveUiPatternReview(context, review);
  assert.deepEqual(saved.review.decisions, old.decisions);
  assert.deepEqual(saved.review.evidenceReviews, old.evidenceReviews);
  assert.throws(() => saveUiPatternReview(context, review), /revision changed/);
});

test('Divider taxonomy classifies runtime orientation and visible labels with zero overlap', () => {
  const usage = {
    component: 'Divider',
    props: {},
    evidence: { props: {}, text: ['Divider source'] },
    occurrence: {
      id: 'component:Divider:src/Layout.tsx:1:1',
      conditionalMemberships: 1,
    },
    file: 'src/Layout.tsx',
    line: 1,
    column: 1,
  };
  const candidate = createUiPatternCandidate({
    scan: {
      files: ['src/Layout.tsx'],
      componentUsages: [usage],
      occurrences: [],
    },
    config: {
      patterns: {
        components: { module: '@generic/ui' },
        semantic: { profile: 'design-system-v1' },
      },
    },
    baseline: { debt: {} },
    source: {},
  });
  const ids = {
    legacy: semanticPatternId('divider-layout'),
    vertical: semanticPatternId('vertical-inline-separator'),
    labelled: semanticPatternId('labeled-horizontal-section-divider'),
    unlabelled: semanticPatternId('unlabeled-horizontal-divider'),
  };
  const legacy = candidate.patterns.find(({ id }) => id === ids.legacy);
  assert.deepEqual(legacy.supersededBy, [
    ids.vertical,
    ids.labelled,
    ids.unlabelled,
  ]);
  assert.equal(legacy.reviewState, 'superseded-reconciliation-required');
  assert.equal(candidate.membershipAccounting.classifiedSemanticMemberships, 0);
  assert.equal(candidate.membershipAccounting.unresolvedMemberships, 1);
  const variant = candidate.implementationVariants.find(
    ({ matcher }) => matcher.component === 'Divider',
  );
  const runtimeAsset = ({
    id,
    rect,
    text = null,
    orientation = null,
  }) => ({
    id,
    kind: 'context',
    evidenceMode: 'element-observation',
    path: `evidence/${id}.png`,
    sha256: `sha256:${id.at(-1).repeat(64)}`,
    mediaType: 'image/png',
    width: 1200,
    height: 800,
    alt: 'Runtime Divider evidence.',
    state: 'journey-visible',
    variantLabel: 'Divider',
    crop: {
      x: Math.floor(rect.x),
      y: Math.floor(rect.y),
      width: Math.max(1, Math.ceil(rect.width)),
      height: Math.max(1, Math.ceil(rect.height)),
    },
    paintAttestation: validPaintAttestation(rect),
    source: {
      type: 'executed-browser-journey-context',
      interfaceId: 'browser-ui',
      useCaseId: 'generic-layout-review',
      journeyId: 'default',
      variantId: 'default',
      executionStatus: 'successful',
      route: '/layout',
      checkpoint: id,
      domRef: {
        path: `evidence/${id}.html`,
        sha256: id.at(-1).repeat(64),
      },
      semanticPatternId: ids.legacy,
      semanticClassification: 'classified',
      semanticReason: 'Runtime Divider adapter is observed.',
      patternVariantId: variant.id,
      elementFingerprint: id.at(-1).repeat(24),
      runtime: {
        component: 'Divider',
        role: 'separator',
        nativeSemantics: {
          tag: 'div',
          ...(orientation
            ? { ariaOrientation: orientation }
            : {}),
        },
        accessibility: { text },
      },
    },
  });
  const assets = [
    runtimeAsset({
      id: 'divider1',
      rect: { x: 100, y: 100, width: 2, height: 61 },
    }),
    runtimeAsset({
      id: 'divider2',
      rect: { x: 20, y: 200, width: 1100, height: 20 },
      text: 'Settings',
    }),
    runtimeAsset({
      id: 'divider3',
      rect: { x: 20, y: 300, width: 560, height: 2 },
    }),
    runtimeAsset({
      id: 'divider4',
      rect: { x: 20, y: 400, width: 20, height: 20 },
    }),
  ];
  assert.equal(
    classifyRuntimeDividerAsset(assets[0]).semanticKey,
    'vertical-inline-separator',
  );
  assert.equal(
    classifyRuntimeDividerAsset(assets[1]).semanticKey,
    'labeled-horizontal-section-divider',
  );
  assert.equal(
    classifyRuntimeDividerAsset(assets[2]).semanticKey,
    'unlabeled-horizontal-divider',
  );
  assert.equal(classifyRuntimeDividerAsset(assets[3]).status, 'unresolved');

  const hydrated = applyUiPatternVisualManifest(
    candidate,
    createUiPatternVisualManifest({
      source: {},
      patterns: [{
        patternId: variant.id,
        status: 'available',
        reason: null,
        contextReason: null,
        assets,
      }],
    }),
    {
      path: 'evidence/divider-manifest.json',
      sha256: `sha256:${'d'.repeat(64)}`,
    },
  );
  const contextIds = (id) =>
    hydrated.patterns
      .find((pattern) => pattern.id === id)
      .visualEvidence.assets
      .filter(({ kind }) => kind === 'context')
      .map(({ id: assetId }) => assetId);
  assert.deepEqual(contextIds(ids.vertical), ['divider1']);
  assert.deepEqual(contextIds(ids.labelled), ['divider2']);
  assert.deepEqual(contextIds(ids.unlabelled), ['divider3']);
  assert.deepEqual(contextIds(ids.legacy), []);
  const classified = [
    ...contextIds(ids.vertical),
    ...contextIds(ids.labelled),
    ...contextIds(ids.unlabelled),
  ];
  assert.equal(new Set(classified).size, classified.length);
  assert.equal(classified.length, 3);
  const unresolved = hydrated.implementationVariants
    .find(({ id }) => id === variant.id)
    .visualEvidence.assets.find(({ id }) => id === 'divider4');
  assert.equal(unresolved.source.semanticClassification, 'unresolved');
  assert.equal(unresolved.source.semanticPatternId, null);
  assert.match(
    unresolved.source.associationDiagnostic,
    /orientation.*(?:unresolved|does not establish)/i,
  );
});

test('Divider taxonomy migration preserves a broad decision without transferring approval', () => {
  const nextCandidate = createUiPatternCandidate({
    scan: {
      files: ['src/Layout.tsx'],
      componentUsages: [{
        component: 'Divider',
        props: {},
        file: 'src/Layout.tsx',
        line: 1,
        column: 1,
        occurrence: {
          id: 'component:Divider:src/Layout.tsx:1:1',
          conditionalMemberships: 1,
        },
        evidence: { props: {}, text: ['Divider'] },
      }],
      occurrences: [],
    },
    config: {
      patterns: {
        components: { module: '@generic/ui' },
        semantic: { profile: 'design-system-v1' },
      },
    },
    baseline: { debt: {} },
    source: {},
  });
  const legacyId = semanticPatternId('divider-layout');
  const replacementIds = [
    semanticPatternId('vertical-inline-separator'),
    semanticPatternId('labeled-horizontal-section-divider'),
    semanticPatternId('unlabeled-horizontal-divider'),
  ];
  const previousCandidate = structuredClone(nextCandidate);
  previousCandidate.patterns = previousCandidate.patterns.filter(
    ({ id }) => !replacementIds.includes(id),
  );
  const previousLegacy = previousCandidate.patterns.find(
    ({ id }) => id === legacyId,
  );
  delete previousLegacy.supersededBy;
  delete previousLegacy.supersessionReason;
  delete previousLegacy.reviewState;
  previousCandidate.canonicalHash = '';
  previousCandidate.canonicalHash =
    `sha256:${sha256(previousCandidate)}`;
  const review = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    previousCandidate.canonicalHash,
  );
  review.revision = 1;
  review.decisions[legacyId] = {
    status: 'approved',
    rationale: 'Previously reviewed broad Divider convention.',
    allowedContexts: ['Layouts'],
  };
  review.canonicalHash = '';
  review.canonicalHash = `sha256:${sha256(review)}`;
  const migrated = migrateUiPatternReview(
    review,
    previousCandidate,
    nextCandidate,
  );
  assert.equal(migrated.decisions[legacyId].status, 'approved');
  for (const id of replacementIds) {
    assert.equal(migrated.decisions[id], undefined);
  }
});

test('feedback taxonomy splits persistent guidance, local validation, and transient notifications without source-name inference', () => {
  const usage = (component, line) => ({
    component,
    props: {},
    evidence: { props: {}, text: [`${component} source`] },
    occurrence: {
      id: `component:${component}:src/Feedback.tsx:${line}:1`,
      conditionalMemberships: 1,
    },
    file: 'src/Feedback.tsx',
    line,
    column: 1,
  });
  const candidate = createUiPatternCandidate({
    scan: {
      files: ['src/Feedback.tsx'],
      componentUsages: [
        usage('Alert', 1),
        usage('Notification', 2),
      ],
      occurrences: [],
    },
    config: {
      patterns: {
        components: { module: '@generic/ui' },
        semantic: { profile: 'design-system-v1' },
      },
    },
    baseline: { debt: {} },
    source: {},
  });
  const ids = {
    legacy: semanticPatternId('alert-feedback'),
    guidance: semanticPatternId('contextual-guidance-alert'),
    validation: semanticPatternId('inline-validation-feedback'),
    toast: semanticPatternId('toast-notification'),
  };
  const legacy = candidate.patterns.find(({ id }) => id === ids.legacy);
  assert.deepEqual(legacy.supersededBy, [
    ids.guidance,
    ids.validation,
    ids.toast,
  ]);
  assert.equal(legacy.reviewState, 'superseded-reconciliation-required');
  for (const id of [ids.guidance, ids.validation, ids.toast]) {
    const pattern = candidate.patterns.find((entry) => entry.id === id);
    assert.equal(pattern.runtimeContextOnly, true);
    assert.equal(pattern.usages.count, 0);
    assert.equal(pattern.implementationVariants.length, 0);
  }
  assert.equal(candidate.membershipAccounting.classifiedSemanticMemberships, 0);
  assert.equal(candidate.membershipAccounting.unresolvedMemberships, 2);

  const variantByComponent = Object.fromEntries(
    candidate.implementationVariants.map((variant) => [
      variant.matcher.component,
      variant,
    ]),
  );
  const runtimeAsset = ({
    id,
    component,
    subtype,
    checkpoint,
    accessibleText,
  }) => ({
    id,
    kind: 'context',
    evidenceMode: 'element-observation',
    path: `evidence/${id}.png`,
    sha256: `sha256:${id.at(-1).repeat(64)}`,
    mediaType: 'image/png',
    width: 120,
    height: 80,
    alt: `${component} runtime element.`,
    state: 'journey-visible',
    variantLabel: `${component} · ${subtype}`,
    crop: { x: 4, y: 5, width: 40, height: 24 },
    paintAttestation: validPaintAttestation({
      x: 4,
      y: 5,
      width: 40,
      height: 24,
    }),
    source: {
      type: 'executed-browser-journey-context',
      interfaceId: 'browser-ui',
      useCaseId: 'generic-feedback-review',
      journeyId: 'default',
      variantId: 'default',
      executionStatus: 'successful',
      route: '/feedback',
      checkpoint,
      semanticPatternId: ids.legacy,
      semanticClassification: 'classified',
      semanticSubtype: subtype,
      semanticReason:
        'Runtime lifecycle and placement establish the feedback behavior.',
      patternVariantId: variantByComponent[component].id,
      elementFingerprint: id.at(-1).repeat(24),
      runtime: {
        component,
        accessibleText,
        ancestry: {
          dialog: subtype === 'dialog-guidance',
          notification: subtype === 'notification-toast',
        },
      },
    },
  });
  const assets = [
    runtimeAsset({
      id: 'feedback1',
      component: 'Alert',
      subtype: 'dialog-guidance',
      checkpoint: 'dialog-open',
      accessibleText: '(i) Keep this dialog open ×',
    }),
    runtimeAsset({
      id: 'feedback2',
      component: 'Alert',
      subtype: 'inline-alert',
      checkpoint: 'validation-failed',
      accessibleText: 'Name is required',
    }),
    runtimeAsset({
      id: 'feedback3',
      component: 'Notification',
      subtype: 'notification-toast',
      checkpoint: 'save-complete',
      accessibleText: 'Saved successfully',
    }),
    runtimeAsset({
      id: 'feedback4',
      component: 'Notification',
      subtype: 'unknown-feedback',
      checkpoint: 'unknown-state',
      accessibleText: '(i) Ambiguous feedback ×',
    }),
  ];
  const manifest = createUiPatternVisualManifest({
    source: {},
    patterns: Object.values(variantByComponent).map((variant) => ({
      patternId: variant.id,
      status: 'available',
      reason: null,
      contextReason: null,
      assets: assets.filter(
        ({ source }) => source.patternVariantId === variant.id,
      ),
    })),
  });
  const hydrated = applyUiPatternVisualManifest(candidate, manifest, {
    path: 'evidence/feedback-manifest.json',
    sha256: `sha256:${'f'.repeat(64)}`,
  });
  const contextIds = (id) =>
    hydrated.patterns
      .find((pattern) => pattern.id === id)
      .visualEvidence.assets
      .filter(({ kind }) => kind === 'context')
      .map(({ id: assetId }) => assetId);
  assert.deepEqual(contextIds(ids.guidance), ['feedback1']);
  assert.deepEqual(contextIds(ids.validation), ['feedback2']);
  assert.deepEqual(contextIds(ids.toast), ['feedback3']);
  assert.deepEqual(contextIds(ids.legacy), []);
  assert.equal(
    new Set([
      ...contextIds(ids.guidance),
      ...contextIds(ids.validation),
      ...contextIds(ids.toast),
    ]).size,
    3,
  );
  for (const id of [ids.guidance, ids.validation, ids.toast]) {
    const pattern = hydrated.patterns.find((entry) => entry.id === id);
    assert.equal(pattern.implementationVariants.length, 1);
    assert.equal(
      pattern.implementationVariants[0].relationship,
      'runtime-context',
    );
    assert.equal(
      pattern.visualEvidence.assets.find(
        ({ kind }) => kind === 'context',
      ).source.associationDiagnostic,
      undefined,
    );
  }
  const ambiguous = hydrated.implementationVariants
    .find(({ matcher }) => matcher.component === 'Notification')
    .visualEvidence.assets.find(({ id }) => id === 'feedback4');
  assert.equal(ambiguous.source.semanticClassification, 'unresolved');
  assert.equal(ambiguous.source.semanticPatternId, null);
  assert.match(
    ambiguous.source.associationDiagnostic,
    /lacks a recognized replacement subtype/,
  );
  assert.equal(
    hydrated.patterns.some((pattern) =>
      pattern.visualEvidence?.assets.some(({ id }) => id === ambiguous.id),
    ),
    false,
  );
});

test('Boolean taxonomy independently classifies checkbox, switch, and radio behavior while ambiguous custom controls remain unresolved', () => {
  const usage = (component, line) => ({
    component,
    props: {},
    evidence: { props: {}, text: [`${component} source`] },
    occurrence: {
      id: `component:${component}:src/Choices.tsx:${line}:1`,
      conditionalMemberships: 1,
    },
    file: 'src/Choices.tsx',
    line,
    column: 1,
  });
  const candidate = createUiPatternCandidate({
    scan: {
      files: ['src/Choices.tsx'],
      componentUsages: [
        usage('Checkbox', 1),
        usage('Switch', 2),
        usage('Radio', 3),
        usage('CustomToggle', 4),
      ],
      occurrences: [],
    },
    config: {
      patterns: {
        components: { module: '@generic/ui' },
        semantic: { profile: 'design-system-v1' },
      },
    },
    baseline: { debt: {} },
    source: {},
  });
  const ids = {
    legacy: semanticPatternId('boolean-choice-field'),
    checkbox: semanticPatternId('checkbox-selection'),
    switch: semanticPatternId('switch-toggle'),
    radio: semanticPatternId('radio-choice-group'),
  };
  const legacy = candidate.patterns.find(
    ({ id }) => id === ids.legacy,
  );
  assert.deepEqual(legacy.supersededBy, [
    ids.checkbox,
    ids.switch,
    ids.radio,
  ]);
  assert.equal(legacy.reviewState, 'superseded-reconciliation-required');
  const expectedComponents = new Map([
    [ids.checkbox, 'Checkbox'],
    [ids.switch, 'Switch'],
    [ids.radio, 'Radio'],
  ]);
  for (const [id, component] of expectedComponents) {
    const pattern = candidate.patterns.find((entry) => entry.id === id);
    assert.equal(pattern.usages.count, 1);
    assert.equal(pattern.implementationVariants.length, 1);
    assert.match(
      pattern.implementationVariants[0].rawName,
      new RegExp(`^${component}(?::|$)`),
    );
  }
  assert.equal(candidate.membershipAccounting.classifiedSemanticMemberships, 3);
  assert.equal(candidate.membershipAccounting.unresolvedMemberships, 1);

  const variantByComponent = Object.fromEntries(
    candidate.implementationVariants.map((variant) => [
      variant.matcher.component,
      variant,
    ]),
  );
  const runtimeAsset = ({
    id,
    component,
    checkpoint,
    role = null,
    nativeType = null,
    variantComponent = component,
  }) => ({
    id,
    kind: 'context',
    evidenceMode: 'element-observation',
    path: `evidence/${id}.png`,
    sha256: `sha256:${id.at(-1).repeat(64)}`,
    mediaType: 'image/png',
    width: 120,
    height: 80,
    alt: `${component} runtime element.`,
    state: 'journey-visible',
    variantLabel: `${component} · ${checkpoint}`,
    crop: { x: 4, y: 5, width: 40, height: 24 },
    paintAttestation: validPaintAttestation({
      x: 4,
      y: 5,
      width: 40,
      height: 24,
    }),
    source: {
      type: 'executed-browser-journey-context',
      interfaceId: 'browser-ui',
      useCaseId: 'generic-choice-review',
      journeyId: 'default',
      variantId: 'default',
      executionStatus: 'successful',
      route: '/choices',
      checkpoint,
      semanticPatternId: ids.legacy,
      semanticClassification: 'classified',
      semanticSubtype: null,
      semanticReason:
        'Normalized runtime control identity establishes the interaction behavior.',
      patternVariantId: variantByComponent[variantComponent].id,
      elementFingerprint: id.at(-1).repeat(24),
      runtime: {
        component,
        adapter: 'generic-v1',
        role,
        nativeSemantics: {
          tag: nativeType ? 'input' : 'div',
          type: nativeType,
        },
        ancestry: { form: true },
      },
    },
  });
  const assets = [
    runtimeAsset({
      id: 'choice1',
      component: 'Checkbox',
      checkpoint: 'checkbox-visible',
      role: 'checkbox',
    }),
    runtimeAsset({
      id: 'choice2',
      component: 'Switch',
      checkpoint: 'switch-visible',
      role: 'switch',
    }),
    runtimeAsset({
      id: 'choice3',
      component: 'Radio',
      checkpoint: 'radio-visible',
      nativeType: 'radio',
    }),
    runtimeAsset({
      id: 'choice4',
      component: 'CustomToggle',
      checkpoint: 'custom-visible',
    }),
    runtimeAsset({
      id: 'choice5',
      component: 'Switch',
      checkpoint: 'conflicting-visible',
      role: 'checkbox',
    }),
  ];
  const manifest = createUiPatternVisualManifest({
    source: {},
    patterns: Object.values(variantByComponent).map((variant) => ({
      patternId: variant.id,
      status: 'available',
      reason: null,
      contextReason: null,
      assets: assets.filter(
        ({ source }) => source.patternVariantId === variant.id,
      ),
    })),
  });
  const hydrated = applyUiPatternVisualManifest(candidate, manifest, {
    path: 'evidence/boolean-taxonomy.json',
    sha256: `sha256:${'6'.repeat(64)}`,
  });
  const contextIds = (id) =>
    hydrated.patterns
      .find((pattern) => pattern.id === id)
      .visualEvidence.assets
      .filter(({ kind }) => kind === 'context')
      .map(({ id: assetId }) => assetId);
  assert.deepEqual(contextIds(ids.checkbox), ['choice1']);
  assert.deepEqual(contextIds(ids.switch), ['choice2']);
  assert.deepEqual(contextIds(ids.radio), ['choice3']);
  assert.deepEqual(contextIds(ids.legacy), []);
  assert.equal(
    new Set([
      ...contextIds(ids.checkbox),
      ...contextIds(ids.switch),
      ...contextIds(ids.radio),
    ]).size,
    3,
    'runtime observations have zero overlap or loss across replacements',
  );
  const unresolved = hydrated.implementationVariants
    .flatMap((variant) => variant.visualEvidence?.assets ?? [])
    .filter(({ id }) => ['choice4', 'choice5'].includes(id));
  assert.equal(unresolved.length, 2);
  assert.ok(
    unresolved.every(
      ({ source }) =>
        source.semanticClassification === 'unresolved' &&
        source.semanticPatternId === null,
    ),
  );
  assert.match(
    unresolved.find(({ id }) => id === 'choice4')
      .source.associationDiagnostic,
    /lacks a consistent normalized Checkbox, Switch, or Radio identity/,
  );
  assert.match(
    unresolved.find(({ id }) => id === 'choice5')
      .source.associationDiagnostic,
    /Conflicting normalized runtime identities/,
  );
});

test('Boolean taxonomy migration preserves the broad decision without inheritance and keeps replacement approvals independent', () => {
  const nextCandidate = createUiPatternCandidate({
    scan: {
      files: ['src/Choices.tsx'],
      componentUsages: [
        {
          component: 'Checkbox',
          props: {},
          file: 'src/Choices.tsx',
          line: 1,
          column: 1,
        },
        {
          component: 'Switch',
          props: {},
          file: 'src/Choices.tsx',
          line: 2,
          column: 1,
        },
        {
          component: 'Radio',
          props: {},
          file: 'src/Choices.tsx',
          line: 3,
          column: 1,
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
    baseline: { debt: {} },
    source: {},
  });
  const legacyId = semanticPatternId('boolean-choice-field');
  const replacementIds = [
    semanticPatternId('checkbox-selection'),
    semanticPatternId('switch-toggle'),
    semanticPatternId('radio-choice-group'),
  ];
  const previousCandidate = structuredClone(nextCandidate);
  previousCandidate.patterns = previousCandidate.patterns.filter(
    ({ id }) => !replacementIds.includes(id),
  );
  const previousLegacy = previousCandidate.patterns.find(
    ({ id }) => id === legacyId,
  );
  delete previousLegacy.supersededBy;
  delete previousLegacy.supersessionReason;
  delete previousLegacy.reviewState;
  previousCandidate.canonicalHash = '';
  previousCandidate.canonicalHash =
    `sha256:${sha256(previousCandidate)}`;

  const candidateOnlyReview = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    previousCandidate.canonicalHash,
  );
  candidateOnlyReview.revision = 1;
  candidateOnlyReview.canonicalHash = '';
  candidateOnlyReview.canonicalHash =
    `sha256:${sha256(candidateOnlyReview)}`;
  const candidateOnlyMigration = migrateUiPatternReview(
    candidateOnlyReview,
    previousCandidate,
    nextCandidate,
  );
  assert.equal(candidateOnlyMigration.decisions[legacyId], undefined);
  for (const id of replacementIds) {
    assert.equal(candidateOnlyMigration.decisions[id], undefined);
    assert.equal(candidateOnlyMigration.evidenceReviews[id], undefined);
  }

  const previousReview = structuredClone(candidateOnlyReview);
  previousReview.decisions[legacyId] = {
    status: 'approved',
    rationale: 'Legacy broad Boolean decision.',
    allowedContexts: ['Legacy forms'],
  };
  previousReview.canonicalHash = '';
  previousReview.canonicalHash = `sha256:${sha256(previousReview)}`;
  const migrated = migrateUiPatternReview(
    previousReview,
    previousCandidate,
    nextCandidate,
  );
  assert.deepEqual(
    migrated.decisions[legacyId],
    previousReview.decisions[legacyId],
  );
  for (const id of replacementIds) {
    assert.equal(migrated.decisions[id], undefined);
    assert.equal(migrated.evidenceReviews[id], undefined);
  }
  assert.deepEqual(
    migrated.migration.supersededSemanticDecisions,
    [legacyId],
  );

  migrated.decisions[replacementIds[0]] = {
    status: 'approved',
    rationale: 'Approve checkbox selection independently.',
    allowedContexts: ['Forms'],
  };
  const independentlyApproved = finalizeUiPatternReview(
    migrated,
    nextCandidate,
  );
  assert.equal(
    independentlyApproved.decisions[replacementIds[0]].status,
    'approved',
  );
  assert.equal(
    independentlyApproved.decisions[replacementIds[1]],
    undefined,
  );
  assert.equal(
    independentlyApproved.decisions[replacementIds[2]],
    undefined,
  );
});

test('semantic review migration preserves a superseded decision without inheriting it into replacements', () => {
  const nextCandidate = createUiPatternCandidate({
    scan: {
      files: ['src/Feedback.tsx'],
      componentUsages: [
        {
          component: 'Alert',
          props: {},
          file: 'src/Feedback.tsx',
          line: 1,
          column: 1,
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
    baseline: { debt: {} },
    source: {},
  });
  const legacyId = semanticPatternId('alert-feedback');
  const replacementIds = [
    semanticPatternId('contextual-guidance-alert'),
    semanticPatternId('inline-validation-feedback'),
    semanticPatternId('toast-notification'),
  ];
  const previousCandidate = structuredClone(nextCandidate);
  previousCandidate.patterns = previousCandidate.patterns.filter(
    ({ id }) => !replacementIds.includes(id),
  );
  const previousLegacy = previousCandidate.patterns.find(
    ({ id }) => id === legacyId,
  );
  delete previousLegacy.supersededBy;
  delete previousLegacy.supersessionReason;
  delete previousLegacy.reviewState;
  previousCandidate.canonicalHash = '';
  previousCandidate.canonicalHash = `sha256:${sha256(previousCandidate)}`;
  const previousReview = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    previousCandidate.canonicalHash,
  );
  previousReview.revision = 1;
  previousReview.decisions[legacyId] = {
    status: 'approved',
    rationale: 'Legacy broad-family decision.',
    allowedContexts: ['Legacy context'],
  };
  previousReview.canonicalHash = '';
  previousReview.canonicalHash = `sha256:${sha256(previousReview)}`;
  const migrated = migrateUiPatternReview(
    previousReview,
    previousCandidate,
    nextCandidate,
  );
  assert.equal(migrated.revision, 1);
  assert.deepEqual(
    migrated.decisions[legacyId],
    previousReview.decisions[legacyId],
  );
  for (const id of replacementIds) {
    assert.equal(migrated.decisions[id], undefined);
    assert.equal(migrated.evidenceReviews[id], undefined);
  }
  assert.deepEqual(migrated.migration.supersededSemanticDecisions, [
    legacyId,
  ]);
  assert.deepEqual(
    migrated.migration.newSemanticPatterns,
    replacementIds.sort(),
  );
  assert.match(
    migrated.migration.semanticDecisionInheritance,
    /stable-id-only/,
  );
});

test('literal red risk navigation remains unresolved instead of silently destructive', () => {
  const candidate = createUiPatternCandidate({
    scan: {
      files: ['src/Risks.tsx'],
      componentUsages: [
        {
          component: 'Button',
          props: { color: 'red', variant: 'light' },
          evidence: {
            props: {
              color: ['red'],
              component: ['identifier:Link'],
              to: ['/risks'],
            },
            text: ['View critical risks'],
          },
          occurrence: {
            id: 'component:Button:src/Risks.tsx:8:3',
            conditionalMemberships: 1,
          },
          file: 'src/Risks.tsx',
          line: 8,
          column: 3,
        },
      ],
      occurrences: [],
    },
    config: {
      patterns: {
        components: {
          module: '@generic/ui',
          props: ['variant'],
          reviewProps: ['color'],
        },
        semantic: { profile: 'action-buttons-v1' },
      },
    },
    baseline: { debt: {} },
    source: {},
  });
  const destructive = candidate.patterns.find(
    ({ id }) => id === semanticPatternId('destructive-action'),
  );
  assert.equal(destructive.usages.count, 0);
  assert.equal(candidate.redOccurrenceEvidence.unresolvedRedMemberships, 1);
  assert.equal(
    candidate.redOccurrenceEvidence.examples[0].file,
    'src/Risks.tsx',
  );
  assert.match(
    candidate.unresolvedOccurrenceGroups[0].reason,
    /red Button also exposes navigation/,
  );
});

test('review-prop matcher expansion preserves semantic IDs and raw decisions through aliases', () => {
  const sourceUsage = {
    component: 'Button',
    props: { variant: 'filled' },
    evidence: {
      props: { color: ['red'] },
      text: ['Delete storage class'],
    },
    occurrence: {
      id: 'component:Button:src/Actions.tsx:10:3',
      conditionalMemberships: 1,
    },
    file: 'src/Actions.tsx',
    line: 10,
    column: 3,
  };
  const oldConfig = {
    patterns: {
      components: {
        module: '@generic/ui',
        props: ['variant'],
      },
      semantic: { profile: 'action-buttons-v1' },
    },
  };
  const previous = createUiPatternCandidate({
    scan: {
      files: ['src/Actions.tsx'],
      componentUsages: [sourceUsage],
      occurrences: [],
    },
    config: oldConfig,
    baseline: { debt: {} },
    source: {},
  });
  const oldVariant = previous.implementationVariants[0];
  const review = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    previous.canonicalHash,
  );
  review.decisions[semanticPatternId('destructive-action')] = {
    status: 'approved',
    rationale: 'Keep the semantic decision exactly.',
    allowedContexts: ['Final confirmation'],
  };
  review.legacyImplementationDecisions[oldVariant.id] = {
    status: 'tolerated-debt',
    rationale: 'Preserve the coarse raw matcher decision.',
    allowedContexts: ['Legacy'],
  };
  const finalized = finalizeUiPatternReview(review, previous);
  const next = createUiPatternCandidate({
    scan: {
      files: ['src/Actions.tsx'],
      componentUsages: [
        {
          ...sourceUsage,
          props: { color: 'red', variant: 'filled' },
        },
      ],
      occurrences: [],
    },
    config: {
      patterns: {
        ...oldConfig.patterns,
        components: {
          ...oldConfig.patterns.components,
          reviewProps: ['color'],
        },
      },
    },
    baseline: { debt: {} },
    source: {},
  });
  const nextVariant = next.implementationVariants[0];
  assert.notEqual(nextVariant.id, oldVariant.id);
  assert.equal(nextVariant.aliases[0].id, oldVariant.id);
  assert.deepEqual(
    previous.patterns
      .filter(({ patternType }) => patternType === 'semantic-pattern')
      .map(({ id }) => id),
    next.patterns
      .filter(({ patternType }) => patternType === 'semantic-pattern')
      .map(({ id }) => id),
  );
  const migrated = migrateUiPatternReview(finalized, previous, next);
  assert.deepEqual(
    migrated.decisions[semanticPatternId('destructive-action')],
    finalized.decisions[semanticPatternId('destructive-action')],
  );
  assert.deepEqual(
    migrated.legacyImplementationDecisions[nextVariant.id],
    finalized.legacyImplementationDecisions[oldVariant.id],
  );
  assert.deepEqual(migrated.migration.rawDecisionMigrations[0].toIds, [
    nextVariant.id,
  ]);
});

test('semantic migration preserves raw decisions separately and semantic candidates stay pending', () => {
  const rawCandidate = createUiPatternCandidate({
    scan: scan(),
    config,
    baseline,
    source: {},
  });
  const rawReview = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    rawCandidate.canonicalHash,
  );
  const rawPattern = rawCandidate.patterns.find(
    ({ matcher }) => matcher.kind === 'component-props',
  );
  rawReview.decisions[rawPattern.id] = {
    status: 'approved',
    rationale: 'Previously reviewed raw intent.',
    allowedContexts: ['Legacy context'],
  };
  const finalizedRaw = finalizeUiPatternReview(rawReview, rawCandidate);
  const semanticCandidate = createUiPatternCandidate({
    scan: scan(),
    config: {
      patterns: {
        components: { module: '@generic/ui' },
        semantic: { profile: 'action-buttons-v1' },
      },
    },
    baseline,
    source: {},
  });
  const migrated = migrateUiPatternReview(
    finalizedRaw,
    rawCandidate,
    semanticCandidate,
  );
  assert.deepEqual(
    migrated.legacyImplementationDecisions[rawPattern.id],
    finalizedRaw.decisions[rawPattern.id],
  );
  assert.deepEqual(migrated.decisions, {});
  assert.equal(migrated.revision, finalizedRaw.revision);
  const catalog = createUiPatternCatalog(semanticCandidate, migrated);
  const compliance = uiPatternCompliance(catalog, semanticCandidate);
  assert.equal(
    compliance.results.find(
      ({ patternId }) => patternId === semanticPatternId('primary-action'),
    ).compliance,
    'pending',
  );
  assert.equal(
    compliance.results.find(({ patternId }) => patternId === rawPattern.id)
      .legacyCompatibility,
    true,
  );
});

test('runtime DOM table classifier distinguishes structural families and traits', () => {
  const classify = (table) =>
    classifyTableDomSnapshot(
      `<main><table aria-label="Records">${table}</table></main>`,
      { ariaLabel: 'Records' },
    );
  const flat = classify(
    '<thead><tr><th>Name</th><th aria-sort="ascending">State</th></tr></thead>' +
      '<tbody><tr><td>A</td><td><button>Edit</button></td></tr></tbody>',
  );
  assert.equal(flat.status, 'classified');
  assert.equal(flat.semanticKey, 'flat-data-table');
  assert.deepEqual(flat.structure.traits, {
    groupedColumns: false,
    sectionedBody: false,
    expandable: false,
    sortable: true,
    rowActions: true,
  });

  const grouped = classify(
    '<thead><tr><th rowspan="2">Name</th><th colspan="2">Capacity</th></tr>' +
      '<tr><th>Used</th><th>Free</th></tr></thead>' +
      '<tbody><tr><td>A</td><td>1</td><td>2</td></tr></tbody>',
  );
  assert.equal(grouped.semanticKey, 'grouped-column-header-table');

  const sectioned = classify(
    '<thead><tr><th>Name</th><th>State</th></tr></thead>' +
      '<tbody><tr><th scope="rowgroup" colspan="2">Online</th></tr>' +
      '<tr><td>A</td><td>Ready</td></tr></tbody>',
  );
  assert.equal(sectioned.semanticKey, 'sectioned-body-table');

  const expandable = classify(
    '<thead><tr><th>Name</th><th>Detail</th></tr></thead>' +
      '<tbody><tr><td>A</td><td><button aria-expanded="false" aria-controls="detail-a">Show</button></td></tr>' +
      '<tr><td colspan="2"><div id="detail-a">Detail</div></td></tr></tbody>',
  );
  assert.equal(expandable.semanticKey, 'expandable-detail-table');
  assert.equal(expandable.structure.disclosureControls, 1);
  assert.equal(expandable.structure.firstDisclosureBodyRow, 1);

  const rowDisclosure = classify(
    '<thead><tr><th>Name</th><th>State</th></tr></thead>' +
      '<tbody><tr tabindex="0" aria-expanded="false" aria-label="Expand A">' +
      '<td>A</td><td>Ready</td></tr></tbody>',
  );
  assert.equal(
    rowDisclosure.semanticKey,
    'expandable-detail-table',
  );

  const visualChevronOnly = classify(
    '<thead><tr><th>Name</th><th>State</th></tr></thead>' +
      '<tbody><tr><td>› A</td><td>Ready</td></tr></tbody>',
  );
  assert.equal(visualChevronOnly.semanticKey, 'flat-data-table');

  const compound = classify(
    '<thead><tr><th colspan="2">Group</th></tr><tr><th>Name</th><th>State</th></tr></thead>' +
      '<tbody><tr><th scope="rowgroup" colspan="2">Online</th></tr></tbody>',
  );
  assert.equal(compound.status, 'classified');
  assert.equal(
    compound.semanticKey,
    'grouped-column-header-sectioned-body-table',
  );

  const groupedExpandable = classify(
    '<thead><tr><th colspan="2">Group</th></tr><tr><th>Name</th><th>State</th></tr></thead>' +
      '<tbody><tr tabindex="0" aria-expanded="false" aria-label="Expand A"><td>A</td><td>Ready</td></tr></tbody>',
  );
  assert.equal(
    groupedExpandable.semanticKey,
    'grouped-column-header-expandable-detail-table',
  );

  const sectionedExpandable = classify(
    '<thead><tr><th>Name</th><th>State</th></tr></thead>' +
      '<tbody><tr><th scope="rowgroup" colspan="2">Online</th></tr>' +
      '<tr tabindex="0" aria-expanded="true" aria-label="Collapse A"><td>A</td><td>Ready</td></tr></tbody>',
  );
  assert.equal(
    sectionedExpandable.semanticKey,
    'sectioned-body-expandable-detail-table',
  );
  assert.equal(
    sectionedExpandable.structure.expandedDisclosureControls,
    1,
  );

  const lexical = classify(
    '<thead><tr><th>Name<script>ignored <th>Fake</th></script></th>' +
      '<th>State<!-- ignored <th>Fake</th> --></th></tr></thead>' +
      '<tbody><tr><td>A</td><td><span role="button">Edit</span></td></tr></tbody>',
  );
  assert.equal(lexical.semanticKey, 'flat-data-table');
  assert.equal(lexical.structure.headerRows, 1);
  assert.equal(lexical.structure.headerTextLength, 10);
  assert.equal(lexical.structure.bodyTextLength, 6);
  assert.equal(lexical.structure.traits.rowActions, true);
});

test('nested tables classify independently without leaking structure into their parent', () => {
  const html =
    '<table aria-label="Parent">' +
      '<thead><tr><th>Name</th><th>Detail</th></tr></thead>' +
      '<tbody><tr tabindex="0" aria-expanded="true" aria-label="Collapse A">' +
      '<td>A</td><td>Open</td></tr><tr><td colspan="2">' +
      '<table aria-label="Nested settings">' +
      '<thead><tr><th>Setting</th><th>Value</th></tr></thead>' +
      '<tbody><tr><td>Timezone</td><td>UTC</td></tr></tbody>' +
      '</table></td></tr></tbody></table>';
  const parent = classifyTableDomSnapshot(html, {
    ariaLabel: 'Parent',
  });
  const nested = classifyTableDomSnapshot(html, {
    ariaLabel: 'Nested settings',
  });
  assert.equal(parent.semanticKey, 'expandable-detail-table');
  assert.equal(parent.structure.headerRows, 1);
  assert.equal(parent.structure.bodyGroups, 1);
  assert.equal(parent.structure.nestedTables, 1);
  assert.equal(parent.structure.traits.groupedColumns, false);
  assert.equal(parent.structure.traits.sectionedBody, false);
  assert.equal(nested.semanticKey, 'flat-data-table');
  assert.equal(nested.structure.nestedTables, 0);
});

test('runtime table classification fails closed on ambiguous or unavailable DOM identity', () => {
  const repeated =
    '<table aria-label="Records"><thead><tr><th>Name</th></tr></thead><tbody></tbody></table>';
  const ambiguous = classifyTableDomSnapshot(
    `<main>${repeated}${repeated}</main>`,
    { ariaLabel: 'Records' },
  );
  assert.equal(ambiguous.status, 'unresolved');
  assert.equal(ambiguous.reasonCode, 'table-element-match-ambiguous');
  const unknown = classifyTableDomSnapshot(
    '<table aria-label="Records"><tbody><tr><td>A</td></tr></tbody></table>',
    { ariaLabel: 'Records' },
  );
  assert.equal(unknown.status, 'unresolved');
  assert.equal(
    unknown.structure.reasonCodes.includes(
      'column-header-structure-missing',
    ),
    true,
  );

  const asset = {
    source: {
      semanticPatternId: semanticPatternId('data-table'),
      runtime: {
        component: 'Table',
        nativeSemantics: { tag: 'table' },
        accessibility: { ariaLabel: 'Records' },
      },
    },
  };
  assert.equal(
    classifyRuntimeTableAsset(asset).reasonCode,
    'table-dom-snapshot-missing',
  );
});

test('Table composite proof rejects clipped fragments and keeps visible structural descendants', () => {
  const html =
    '<table aria-label="Records">' +
    '<thead><tr><th>Name</th><th>State</th></tr></thead>' +
    '<tbody><tr><td>A</td><td>Ready</td></tr></tbody></table>';
  const asset = {
    kind: 'context',
    evidenceMode: 'element-observation',
    crop: { x: 10, y: 20, width: 800, height: 120 },
    paintAttestation: validPaintAttestation({
      x: 10,
      y: 20,
      width: 800,
      height: 120,
    }),
    source: {
      domRef: {
        path: 'evidence/records.html',
        sha256: 'a'.repeat(64),
      },
      runtime: {
        component: 'Table',
        nativeSemantics: { tag: 'table' },
        accessibility: {
          ariaLabel: 'Records',
          text: 'Name State A Ready',
        },
      },
    },
  };
  const visible = assessRuntimeTableCompositeProof(asset, {
    resolveDomSnapshot: () => html,
  });
  assert.equal(visible.status, 'qualified');
  assert.equal(visible.eligible, true);

  const clipped = structuredClone(asset);
  clipped.crop = { x: 10, y: 20, width: 800, height: 15 };
  clipped.paintAttestation.geometry.visible = {
    x: 10,
    y: 20,
    width: 800,
    height: 15,
  };
  clipped.paintAttestation.geometry.intersectionRatio = 0.125;
  const rejected = assessRuntimeTableCompositeProof(clipped, {
    resolveDomSnapshot: () => html,
  });
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.eligible, false);
  assert.equal(rejected.reasonCode, 'composite-content-clipped');

  const topClipped = structuredClone(asset);
  topClipped.crop = { x: 10, y: 90, width: 800, height: 50 };
  topClipped.paintAttestation.geometry.visible = {
    x: 10,
    y: 90,
    width: 800,
    height: 50,
  };
  topClipped.paintAttestation.geometry.intersectionRatio = 5 / 12;
  assert.equal(
    assessRuntimeTableCompositeProof(topClipped, {
      resolveDomSnapshot: () => html,
    }).reasonCode,
    'composite-content-clipped',
  );

  const blank = structuredClone(asset);
  const insufficient = assessRuntimeTableCompositeProof(blank, {
    resolveDomSnapshot: () =>
      '<table aria-label="Records"><thead><tr><th></th></tr></thead>' +
      '<tbody><tr><td></td></tr></tbody></table>',
  });
  assert.equal(insufficient.eligible, false);
  assert.equal(
    insufficient.reasonCode,
    'insufficient-visible-structure',
  );
});

test('Table runtime evidence splits with zero loss and suppresses nested focus detail', () => {
  const tableUsage = {
    component: 'Table',
    props: { striped: 'true' },
    evidence: { props: { striped: ['true'] } },
    file: 'src/Records.tsx',
    line: 10,
    column: 1,
  };
  const candidate = createUiPatternCandidate({
    scan: {
      files: ['src/Records.tsx'],
      componentUsages: [tableUsage],
      occurrences: [],
    },
    config: {
      patterns: {
        components: {
          module: '@generic/ui',
          props: ['striped'],
        },
        semantic: { profile: 'design-system-v1' },
      },
    },
    baseline: { debt: {} },
    source: {},
  });
  const variant = candidate.implementationVariants.find(
    ({ matcher }) => matcher.component === 'Table',
  );
  const structures = [
    [
      'flat',
      '<table aria-label="Flat"><thead><tr><th>Name</th></tr></thead><tbody><tr><td>A</td></tr></tbody></table>',
    ],
    [
      'grouped',
      '<table aria-label="Grouped"><thead><tr><th colspan="2">Capacity</th></tr><tr><th>Used</th><th>Free</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>',
    ],
    [
      'sectioned',
      '<table aria-label="Sectioned"><thead><tr><th>Name</th></tr></thead><tbody><tr><th scope="rowgroup">Online</th></tr><tr><td>A</td></tr></tbody></table>',
    ],
    [
      'expandable',
      '<table aria-label="Expandable"><thead><tr><th>Name</th></tr></thead><tbody><tr tabindex="0" aria-expanded="false" aria-label="Expand A"><td>A</td></tr></tbody></table>',
    ],
    [
      'clipped',
      '<table aria-label="Clipped"><thead><tr><th>Name</th></tr></thead><tbody><tr><td>A</td></tr></tbody></table>',
    ],
  ];
  const dom = Object.fromEntries(
    structures.map(([key, html]) => [`evidence/${key}.html`, html]),
  );
  const assets = structures.map(([key], index) => {
    const clipped = key === 'clipped';
    const rect = clipped
      ? { x: 10, y: 480, width: 800, height: 20 }
      : { x: 10, y: 20, width: 800, height: 240 };
    const paintAttestation = validPaintAttestation(rect);
    if (clipped) {
      paintAttestation.geometry.before = {
        x: 10,
        y: 480,
        width: 800,
        height: 100,
      };
      paintAttestation.geometry.after = {
        x: 10,
        y: 480,
        width: 800,
        height: 100,
      };
      paintAttestation.geometry.viewport = {
        width: 1000,
        height: 500,
      };
      paintAttestation.geometry.intersectionRatio = 0.2;
    } else {
      paintAttestation.focusRect = {
        x: 760,
        y: 30,
        width: 20,
        height: 20,
      };
    }
    return {
      id: `table-${key}`,
      kind: 'context',
      evidenceMode: 'element-observation',
      path: `evidence/${key}.png`,
      sha256: `sha256:${String(index + 1).repeat(64)}`,
      mediaType: 'image/png',
      width: 1000,
      height: 500,
      alt: `${key} table`,
      state: 'visible',
      variantLabel: 'Table',
      crop: rect,
      ...(paintAttestation.focusRect
        ? { focusRect: paintAttestation.focusRect }
        : {}),
      paintAttestation,
      source: {
        type: 'executed-browser-journey-context',
        interfaceId: 'browser-ui',
        useCaseId: 'review-records',
        journeyId: 'default',
        variantId: 'default',
        executionStatus: 'successful',
        route: '/records',
        checkpoint: key,
        semanticPatternId: semanticPatternId('data-table'),
        semanticClassification: 'classified',
        patternVariantId: variant.id,
        elementFingerprint: String(index + 1).repeat(24),
        semanticReason: 'Legacy broad Table runtime classification.',
        domRef: {
          path: `evidence/${key}.html`,
          sha256: 'a'.repeat(64),
        },
        runtime: {
          component: 'Table',
          adapter: 'generic-v1',
          role: null,
          nativeSemantics: { tag: 'table', type: null },
          accessibility: {
            ariaLabel: `${key[0].toUpperCase()}${key.slice(1)}`,
            text: `${key} header and row`,
          },
          ancestry: { table: true },
        },
      },
    };
  });
  const hydrated = applyUiPatternVisualManifest(
    candidate,
    createUiPatternVisualManifest({
      source: {},
      patterns: [
        {
          patternId: variant.id,
          status: 'available',
          reason: null,
          contextReason: null,
          assets,
        },
      ],
    }),
    {
      path: 'evidence/manifest.json',
      sha256: `sha256:${'a'.repeat(64)}`,
      resolveDomSnapshot: ({ path }) => dom[path],
    },
  );
  const expected = {
    [semanticPatternId('flat-data-table')]: [
      'table-flat',
      'table-clipped',
    ],
    [semanticPatternId('grouped-column-header-table')]: ['table-grouped'],
    [semanticPatternId('sectioned-body-table')]: ['table-sectioned'],
    [semanticPatternId('expandable-detail-table')]: [
      'table-expandable',
    ],
  };
  const observed = [];
  for (const [id, ids] of Object.entries(expected)) {
    const pattern = hydrated.patterns.find((entry) => entry.id === id);
    const actual = (pattern.visualEvidence?.assets ?? [])
      .filter(({ kind }) => kind === 'context')
      .map((asset) => asset.id);
    assert.deepEqual(actual, ids);
    observed.push(...actual);
  }
  assert.equal(new Set(observed).size, assets.length);
  const clipped = hydrated.patterns
    .find(
      ({ id }) => id === semanticPatternId('flat-data-table'),
    )
    .visualEvidence.assets.find(({ id }) => id === 'table-clipped');
  assert.equal(clipped.evidenceMode, 'checkpoint-context');
  assert.equal(
    clipped.source.evidenceQuality.reasonCodes[0],
    'composite-content-clipped',
  );
  const expandable = hydrated.patterns
    .find(
      ({ id }) =>
        id === semanticPatternId('expandable-detail-table'),
    )
    .visualEvidence.assets.find(
      ({ id }) => id === 'table-expandable',
    );
  assert.equal(
    expandable.source.nestedControlDiagnostic.reasonCode,
    'nested-disclosure-separate-observation-required',
  );
  const rawAssets = hydrated.implementationVariants
    .find(({ id }) => id === variant.id)
    .visualEvidence.assets;
  assert.equal(rawAssets.length, assets.length);
  for (const asset of rawAssets) {
    assert.equal(asset.focusRect, undefined);
    if (asset.id === 'table-clipped') continue;
    assert.equal(asset.source.focusDetail.status, 'suppressed');
    assert.equal(
      asset.source.focusDetail.reasonCode,
      'composite-pattern-descendant',
    );
  }
});

test('superseded broad Table decisions do not transfer to structural replacements', () => {
  const candidate = createUiPatternCandidate({
    scan: {
      files: ['src/Table.tsx'],
      componentUsages: [{
        component: 'Table',
        props: {},
        file: 'src/Table.tsx',
        line: 1,
        column: 1,
      }],
      occurrences: [],
    },
    config: {
      patterns: {
        components: { module: '@generic/ui' },
        semantic: { profile: 'design-system-v1' },
      },
    },
    baseline: { debt: {} },
    source: {},
  });
  const review = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    candidate.canonicalHash,
  );
  review.decisions[semanticPatternId('data-table')] = {
    status: 'approved',
    rationale: 'Legacy broad decision.',
    allowedContexts: [],
  };
  const finalized = finalizeUiPatternReview(review, candidate);
  const migrated = migrateUiPatternReview(
    finalized,
    candidate,
    structuredClone(candidate),
  );
  assert.equal(
    migrated.decisions[semanticPatternId('data-table')].status,
    'approved',
  );
  const replacementKeys = [
    'flat-data-table',
    'grouped-column-header-table',
    'sectioned-body-table',
    'expandable-detail-table',
    'grouped-column-header-sectioned-body-table',
    'grouped-column-header-expandable-detail-table',
    'sectioned-body-expandable-detail-table',
    'grouped-column-header-sectioned-body-expandable-detail-table',
  ];
  for (const key of replacementKeys) {
    assert.equal(migrated.decisions[semanticPatternId(key)], undefined);
  }
  migrated.decisions[semanticPatternId('flat-data-table')] = {
    status: 'approved',
    rationale: 'Independent flat-table decision.',
    allowedContexts: [],
  };
  assert.equal(
    migrated.decisions[semanticPatternId('flat-data-table')].status,
    'approved',
  );
  assert.equal(
    migrated.decisions[
      semanticPatternId('grouped-column-header-table')
    ],
    undefined,
  );
  const combined = candidate.patterns.find(
    ({ id }) =>
      id ===
      semanticPatternId(
        'grouped-column-header-sectioned-body-expandable-detail-table',
      ),
  );
  assert.ok(
    combined.accessibilityRequirements.some((requirement) =>
      /column-header level and body row group/.test(requirement),
    ),
  );
  assert.ok(
    combined.accessibilityRequirements.some((requirement) =>
      /expanded state/.test(requirement),
    ),
  );
  assert.ok(
    migrated.migration.supersededSemanticDecisions.includes(
      semanticPatternId('data-table'),
    ),
  );
});
