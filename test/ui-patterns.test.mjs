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
  emptyUiPatternReview,
  finalizeUiPatternReview,
  migrateUiPatternReview,
  parseUiPatternVisualManifest,
  serializeUiPatternArtifact,
  uiPatternCompliance,
  uiPatternUseCaseRelevance,
} from '../lib/ui-patterns.mjs';
import { semanticPatternId } from '../lib/semantic-ui-patterns.mjs';
import {
  DEFAULT_UI_PATTERN_PATHS,
  evaluateUiPatternContext,
  loadUiPatternReviewContext,
  saveUiPatternReview,
} from '../lib/ui-pattern-store.mjs';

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
    path: 'evidence/review-dashboard.png',
    sha256: `sha256:${'d'.repeat(64)}`,
    mediaType: 'image/png',
    width: 80,
    height: 24,
    alt: 'Button observed while reviewing the dashboard.',
    state: 'journey-visible',
    variantLabel: 'Dashboard button',
    source: {
      type: 'executed-browser-journey-context',
      interfaceId: 'browser-ui',
      useCaseId: 'review-dashboard',
      journeyId: 'review-dashboard-default',
      variantId: 'default',
      executionStatus: 'successful',
      route: '/dashboard',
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
            ...contextAsset,
            id: 'static-source-aid',
            kind: 'aid',
            path: 'evidence/static-aid.png',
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
    path: `evidence/${id}.png`,
    sha256:
      `sha256:${(id === 'merge-primary' ? 'a' : 'b').repeat(64)}`,
    mediaType: 'image/png',
    width: 100,
    height: 40,
    alt: id,
    state: 'journey-visible',
    variantLabel: id,
    source: {
      type: 'executed-browser-journey-context',
      interfaceId: 'browser-ui',
      useCaseId: 'create-record',
      journeyId: 'default',
      variantId: 'default',
      executionStatus: 'successful',
      semanticPatternId,
      semanticClassification: 'classified',
      runtime: { ancestry },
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

test('design-system profile emits source-backed typography and table candidates and discloses navigation and font gaps', () => {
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
  assert.equal(semantic.length, 13);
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
      'data-display': 1,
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
      ({ id, usages }) =>
        id === semanticPatternId('data-table') && usages.count === 1,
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
  assert.equal(candidate.membershipAccounting.classifiedSemanticMemberships, 5);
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
    'inputs-forms': 6,
    'feedback-overlays': 5,
    'layout-spacing': 7,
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
