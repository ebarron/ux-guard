import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  capturePlaywrightPaintAttestations,
  reconcilePaintAttestation,
} from '../lib/ui-pattern-collector.mjs';
import {
  applyUiPatternVisualManifest,
  createUiPatternCandidate,
  createUiPatternReviewPayloadCandidate,
  createUiPatternVisualManifest,
  emptyUiPatternReview,
  evaluateUiPatternReview,
  finalizeUiPatternReview,
  migrateUiPatternReview,
  prepareUiPatternReviewDraft,
  uiPatternObservationSnapshot,
  uiPatternVisualProof,
} from '../lib/ui-patterns.mjs';

const checkpoint = {
  useCaseId: 'inspect', journeyId: 'default', variantId: 'desktop',
  step: '1', checkpoint: 'open', route: '/inspect',
};
const container = { x: 10, y: 10, width: 400, height: 300 };
const strip = { x: 10, y: 10, width: 400, height: 36 };
const tab = { x: 17, y: 11, width: 70, height: 32 };
const sample = (rect, id, hits = 25) => ({
  identity: id,
  nodeIdentity: `body/${id}`,
  outcome: 'painted',
  reasonCodes: ['painted'],
  rect,
  visibleRect: rect,
  viewport: { width: 500, height: 400 },
  intersectionRatio: 1,
  hitTest: { columns: 5, rows: 5, samples: 25, targetHits: hits },
  visibility: { effectiveOpacity: 1, display: 'block', visibility: 'visible' },
});
const paint = (value) => reconcilePaintAttestation(value, value);
const visual = (pattern, paintAttestation) => ({
  id: 'one',
  kind: 'context',
  evidenceMode: 'element-observation',
  width: 500,
  height: 400,
  crop: container,
  sha256: `sha256:${'a'.repeat(64)}`,
  paintAttestation,
  source: {
    ...checkpoint,
    type: 'executed-browser-journey-context',
    interfaceId: 'browser-ui',
    executionStatus: 'successful',
    elementFingerprint: 'same-element',
    semanticPatternId: `ui-pattern.semantic.${pattern}`,
    runtime: { component: pattern === 'tabs-navigation' ? 'Tabs' : 'Button' },
  },
});

test('Tabs requires an attested strip and selected tab without changing legacy proof for other patterns', () => {
  const legacy = { ...paint(sample(container, 'outer')), version: 1, hitTest: { samples: 9, targetHits: 9 } };
  const old = visual('tabs-navigation', legacy);
  assert.equal(uiPatternVisualProof(old).mode, 'checkpoint-context');
  assert.match(uiPatternVisualProof(old).diagnostics[0], /tab panel alone/);
  assert.equal(uiPatternObservationSnapshot(old).evidenceMode, 'checkpoint-context');
  assert.equal(uiPatternObservationSnapshot(visual('secondary-action', legacy)).evidenceMode, 'element-observation');
  const captureRejected = {
    ...visual('heading-hierarchy', {
      ...paint(sample(container, 'title', 15)),
      outcome: 'rejected',
      reasonCodes: ['element-mostly-occluded'],
    }),
    evidenceMode: 'checkpoint-context',
  };
  assert.equal(uiPatternVisualProof(captureRejected).mode, 'checkpoint-context');
  assert.equal(uiPatternVisualProof(captureRejected).code, 'element-mostly-occluded');
  assert.equal(uiPatternVisualProof(captureRejected).coverage.visibleFraction, 0.6);

  const proof = {
    ...paint(sample(container, 'outer')),
    identifyingRegions: { 'tab-strip': {
      status: 'recorded', selectedLabel: 'Inventory',
      strip: paint(sample(strip, 'strip')), selected: paint(sample(tab, 'tab')),
    } },
  };
  const current = visual('tabs-navigation', proof);
  assert.deepEqual(uiPatternVisualProof(current).crop, strip);
  assert.deepEqual(current.crop, container);
  assert.equal(uiPatternObservationSnapshot(current).evidenceMode, 'element-observation');
  const hidden = structuredClone(current);
  hidden.paintAttestation.identifyingRegions['tab-strip'].selected = paint(sample(tab, 'tab', 10));
  assert.match(uiPatternVisualProof(hidden).diagnostics[0], /not both visibly paint-attested/);
  const clipped = structuredClone(current);
  clipped.paintAttestation.identifyingRegions['tab-strip'].selected = paint(sample({ ...tab, x: 1 }, 'tab'));
  assert.equal(uiPatternVisualProof(clipped).mode, 'checkpoint-context');
  const otherRegion = { ...current, crop: { x: 10, y: 90, width: 400, height: 200 } };
  assert.equal(uiPatternVisualProof(otherRegion).code, 'tab-strip-outside-crop');
});

test('optional collector reconciles capture-time tab identity and distinguishes unavailable and clipped controls', async () => {
  const control = (id, kind, props = {}) => ({
    ...sample(tab, id), controlKind: kind, label: id, controlState: 'stable', ...props,
  });
  const outer = {
    ...sample(container, 'outer'),
    tabStrip: { strip: sample(strip, 'strip'), selected: sample(tab, 'tab'), selectedLabel: 'Overview' },
  };
  let captured = false;
  const locator = { evaluateAll: async () => [{
    ...outer,
    ...(captured ? { tabStrip: { ...outer.tabStrip, selectedLabel: 'Changed' } } : {}),
  }] };
  const controls = { evaluateAll: async () => [
    control('sort', 'sort'),
    control('pagination', 'pagination', { intersectionRatio: 0.6 }),
    ...(captured ? [] : [control('missing', 'close')]),
  ] };
  const result = await capturePlaywrightPaintAttestations({
    targets: [{ id: 'outer', locator }],
    capture: async () => { captured = true; return 'screenshot'; },
    atomicControlsLocator: controls,
  });
  assert.equal(result.captured, 'screenshot');
  const first = result.attestations.outer[0];
  assert.match(first.semanticFacts.nodeIdentityHash, /^[a-f0-9]{64}$/);
  assert.equal(first.identifyingRegions['tab-strip'].status, 'identity-unavailable');
  assert.deepEqual(result.atomicControls.controls.map(({ status }) => status).sort(), ['clipped', 'painted', 'unstable']);
});

test('Secondary action trigger semantics are an advisory, never an association or proof change', () => {
  const current = visual('secondary-action', {
    ...paint(sample(container, 'button')),
    semanticFacts: { button: true, hasPopup: 'dialog' },
  });
  const before = structuredClone(current);
  const assets = [
    current,
    { ...current, id: 'no-popup', paintAttestation: paint(sample(container, 'button')) },
    { ...current, id: 'menu', paintAttestation: {
      ...current.paintAttestation, semanticFacts: { button: true, hasPopup: 'menu' },
    } },
    { ...current, id: 'not-button', paintAttestation: {
      ...current.paintAttestation, semanticFacts: { button: false, hasPopup: 'menu' },
    } },
  ];
  const candidate = { patterns: [{ visualEvidence: { assets } }] };
  const payload = createUiPatternReviewPayloadCandidate(candidate);
  const [dialog, absent, menu, notButton] = payload.patterns[0].visualEvidence.assets;
  assert.match(dialog.semanticAdvisories[0].diagnostic, /dialog.*Classification is unchanged/);
  assert.match(menu.semanticAdvisories[0].diagnostic, /menu.*Classification is unchanged/);
  assert.deepEqual(absent.semanticAdvisories, []);
  assert.deepEqual(notButton.semanticAdvisories, []);
  assert.equal(dialog.reviewProof.mode, 'element-observation');
  assert.equal(dialog.source.associationDiagnostic, undefined);
  assert.deepEqual(current, before);
});

test('atomic coverage links only same-checkpoint identities and leaves missing data advisory', () => {
  const asset = visual('secondary-action', {
    ...paint(sample(container, 'button')),
    semanticFacts: { nodeIdentityHash: 'b'.repeat(64) },
  });
  const inventory = { version: 1, controls: [
    { nodeIdentityHash: 'b'.repeat(64), label: 'Sort name', kind: 'sort', status: 'painted' },
    { nodeIdentityHash: 'c'.repeat(64), label: 'Inventory', kind: 'tab', status: 'painted' },
    { nodeIdentityHash: 'd'.repeat(64), label: 'Close', kind: 'close', status: 'clipped' },
  ] };
  const row = { ...checkpoint, imageSha256: asset.sha256, inventory };
  const repeat = { ...asset, id: 'other', source: { ...asset.source, checkpoint: 'after' } };
  const rows = { contextCoverage: { atomicCheckpoints: [row] } };
  const candidate = { ...rows, patterns: [{ visualEvidence: { assets: [repeat, asset] } }] };
  const before = structuredClone(candidate);
  const { atomicControlCoverage: coverage } = createUiPatternReviewPayloadCandidate(candidate);
  assert.equal(coverage.recordedCheckpoints, 1);
  assert.equal(coverage.unavailableCheckpoints, 1);
  assert.equal(coverage.byKind.sort.observed, 1);
  assert.equal(coverage.byKind.tab.potential, 1);
  assert.equal(coverage.byKind.close.notReviewable, 1);
  assert.deepEqual(coverage.byKind.tab.examples[0], {
    label: 'Inventory', useCaseId: 'inspect', journeyId: 'default', variantId: 'desktop',
    step: '1', checkpoint: 'open',
  });
  assert.deepEqual(candidate, before);
  delete asset.paintAttestation.semanticFacts;
  const unlinked = createUiPatternReviewPayloadCandidate(candidate).atomicControlCoverage;
  assert.equal(unlinked.unlinkedCheckpoints, 1);
  assert.equal(unlinked.byKind.tab.potential, 0);
  const invalid = createUiPatternReviewPayloadCandidate({
    ...candidate, contextCoverage: { atomicCheckpoints: [row, row] },
  }).atomicControlCoverage;
  assert.equal(invalid.recordedCheckpoints, 0);
});

test('Tabs proof changes remain actionable in a migrated draft but cannot silently pass save', () => {
  const baseline = createUiPatternCandidate({
    scan: {
      files: ['src/Example.tsx'],
      occurrences: [],
      componentUsages: ['Tabs', 'Title'].map((component) => ({
        component, props: {}, file: 'src/Example.tsx', line: 1, column: 1,
      })),
    },
    config: { patterns: {
      components: { module: 'example-ui' },
      semantic: { profile: 'design-system-v1' },
    } },
    baseline: { debt: {} }, source: {},
  });
  const variant = baseline.implementationVariants.find(({ matcher }) => matcher.component === 'Tabs');
  const old = visual('tabs-navigation', {
    ...paint(sample(container, 'outer')),
    identifyingRegions: { 'tab-strip': {
      status: 'recorded', selectedLabel: 'Inventory',
      strip: paint(sample(strip, 'strip')), selected: paint(sample(tab, 'tab')),
    } },
  });
  old.path = 'evidence/tabs.png';
  old.mediaType = 'image/png';
  old.alt = 'Inventory tabs';
  old.state = 'journey-visible';
  old.variantLabel = 'Tabs';
  old.source.elementFingerprint = 'a'.repeat(24);
  old.source.patternVariantId = variant.id;
  old.source.semanticClassification = 'classified';
  old.source.semanticReason = 'Tabs runtime observation.';
  const snapshot = uiPatternObservationSnapshot(old);
  const tabsId = snapshot.semanticPatternId;
  const headingId = 'ui-pattern.semantic.heading-hierarchy';
  const candidateWith = (assets, digest) => applyUiPatternVisualManifest(
    baseline,
    createUiPatternVisualManifest({
      source: {},
      patterns: [{ patternId: variant.id, status: 'available', reason: null, assets }],
    }),
    { path: 'evidence/manifest.json', sha256: `sha256:${digest.repeat(64)}` },
  );
  const previous = candidateWith([old], 'b');
  const draft = emptyUiPatternReview('ux-guard/ui-pattern-candidate.json', previous.canonicalHash);
  draft.decisions[tabsId] = { status: 'approved', rationale: 'Previously verified strip.', allowedContexts: [] };
  draft.decisions[headingId] = { status: 'prohibited', rationale: 'Unrelated owner decision.', allowedContexts: [] };
  draft.evidenceReviews[tabsId] = {
    snapshot: { [old.id]: snapshot },
    familyDefault: { disposition: 'correct', rationale: null },
    variantDefaults: {},
    observationOverrides: {},
  };
  const reviewed = finalizeUiPatternReview(draft, previous);

  const downgraded = structuredClone(old);
  delete downgraded.paintAttestation.identifyingRegions;
  const recollected = { ...old, id: 'new-proof' };
  const current = candidateWith([downgraded, recollected], 'c');
  const migrated = migrateUiPatternReview(reviewed, previous, current);
  const prepared = prepareUiPatternReviewDraft(migrated, current);
  const { evidence } = evaluateUiPatternReview(current, prepared);
  assert.equal(evidence[tabsId].counts.missing, 1);
  assert.equal(evidence[tabsId].counts.new, 1);
  assert.equal(evidence[tabsId].counts.contextOnly, 1);
  assert.equal(evidence[tabsId].counts.effective, 0);
  assert.deepEqual(prepared.decisions[headingId], reviewed.decisions[headingId]);
  assert.deepEqual(prepared.evidenceReviews[tabsId].snapshot, { [old.id]: snapshot });
  assert.throws(() => finalizeUiPatternReview(prepared, current), /approval has .* unresolved/);
});
