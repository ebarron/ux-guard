import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse } from 'parse5';
import { sha256 } from '../lib/run-contract.mjs';
import { createAdvisoryPatternArtifacts } from '../lib/ui-pattern-advisory.mjs';
import { attr, capturedPaintIdentity, documentElements } from '../lib/ui-pattern-captured-dom.mjs';
import {
  applyUiPatternVisualManifest, createUiPatternCandidate, createUiPatternCatalog, createUiPatternQuietQualification,
  createUiPatternReviewPayloadCandidate, createUiPatternVisualManifest, emptyUiPatternReview, finalizeUiPatternReview,
  prepareUiPatternReviewDraft, uiPatternCompliance, uiPatternEvidenceReconciliation, uiPatternObservationSnapshot,
  uiPatternUseCaseRelevance, uiPatternVisualProof,
} from '../lib/ui-patterns.mjs';
import { reconcilePaintAttestation } from '../lib/ui-pattern-collector.mjs';

const quiet = 'ui-pattern.semantic.quiet-action';
const crop = { x: 10, y: 10, width: 100, height: 24 };

function fixture(markup, { nativeDisabled = false, runtimeDisabled, stable = true, patternId = quiet, id = 'existing-id' } = {}) {
  const html = `<!doctype html><html><body>${markup}</body></html>`;
  const node = documentElements(parse(html)).find((candidate) => attr(candidate, 'data-variant'));
  const { identityHash, nodeIdentityHash } = capturedPaintIdentity(node);
  const button = node.tagName === 'button' || attr(node, 'role') === 'button';
  const ariaDisabled = attr(node, 'aria-disabled');
  const sample = {
    identity: identityHash, nodeIdentity: 'synthetic-node',
    outcome: 'painted', reasonCodes: ['painted'],
    rect: crop, visibleRect: crop, viewport: { width: 500, height: 400 },
    intersectionRatio: 1, hitTest: { columns: 5, rows: 5, samples: 25, targetHits: 25 },
    visibility: { effectiveOpacity: 1, display: 'block', visibility: 'visible' },
  };
  const asset = {
    kind: 'context', id, evidenceMode: 'element-observation',
    path: `evidence/${id}.png`, mediaType: 'image/png',
    sha256: `sha256:${sha256(id)}`, alt: 'Captured control', variantLabel: 'Button',
    width: 500, height: 400, crop, state: 'journey-visible',
    paintAttestation: {
      ...reconcilePaintAttestation(sample, sample), identityHash,
      semanticFacts: {
        nodeIdentityHash, button, hasPopup: attr(node, 'aria-haspopup'), interactionStable: stable,
        interaction: JSON.stringify([false, false, nativeDisabled, null, null, null, null, null, ariaDisabled]),
      },
    },
    source: {
      type: 'executed-browser-journey-context', interfaceId: 'browser-ui',
      executionStatus: 'successful', useCaseId: 'example', journeyId: 'show', variantId: 'show',
      checkpoint: 'initial', step: '1', route: '/example', elementFingerprint: sha256(id).slice(0, 24),
      domRef: { path: `evidence/${id}.html`, sha256: sha256(html) },
      semanticPatternId: patternId, semanticClassification: 'classified', semanticReason: 'Historical association',
      runtime: {
        component: 'Button', role: attr(node, 'role'), nativeSemantics: { tag: node.tagName },
        props: {
          variant: attr(node, 'data-variant'), size: attr(node, 'data-size'),
          color: attr(node, 'data-color') ?? 'blue',
        },
        state: { disabled: runtimeDisabled ?? (nativeDisabled || ariaDisabled === 'true') },
      },
    },
  };
  const pattern = { id: patternId, visualEvidence: { assets: [asset] } };
  const candidate = { patterns: [pattern] };
  const render = (resolveDomSnapshot = () => html, verifySupportingCapture = () => true) =>
    createUiPatternReviewPayloadCandidate(candidate, { resolveDomSnapshot, verifySupportingCapture }).patterns[0].visualEvidence.assets[0];
  return { asset, render, html };
}

test('Quiet review separates verified native and ARIA state from Button treatment and paint', () => {
  const button = (attributes = '') => `<button data-variant="light" ${attributes}>Continue</button>`;
  for (const [markup, facts, expected] of [
    [button(), {}, 'not-disabled'],
    [button('data-disabled="true" style="opacity: .3"'), {}, 'not-disabled'],
    [button('disabled'), { nativeDisabled: true }, 'native-disabled'],
    [button('aria-disabled="true"'), {}, 'aria-disabled'],
    [`<fieldset disabled>${button()}</fieldset>`, { nativeDisabled: true }, 'native-disabled'],
    [`<div inert>${button()}</div>`, {}, null],
    [`<div aria-disabled="true">${button()}</div>`, {}, null],
    [button('disabled'), {}, null],
    [button(), { runtimeDisabled: true }, null],
  ]) {
    const { asset, render } = fixture(markup, facts);
    const observed = render();
    assert.equal(observed.reviewQuietButton.kind, 'button');
    assert.equal(observed.reviewQuietButton.state, expected);
    assert.equal(observed.reviewQuietButton.status, expected ? 'unverified-treatment' : 'unverified-control');
    assert.equal(observed.reviewProof.mode, 'element-observation');
    assert.deepEqual(observed.reviewProof, uiPatternVisualProof(asset));
    assert.deepEqual(observed.source, asset.source);
  }
});

test('Quiet review identifies a destination link without rewriting identity, history, or neighboring families', () => {
  const anchor = (attributes) => `<a data-variant="light" ${attributes}>Same label</a>`;
  const { asset, render } = fixture(anchor('href="/next"'));
  const rendered = render();
  assert.equal(rendered.reviewQuietButton.kind, 'destination-link');
  assert.equal(rendered.reviewQuietButton.state, 'not-disabled');
  assert.equal(rendered.reviewQuietButton.status, 'destination-link');
  assert.deepEqual(rendered.reviewProof, uiPatternVisualProof(asset));
  assert.deepEqual(rendered.source, asset.source);
  assert.equal(rendered.id, asset.id);
  assert.equal(render(() => '<a href="/tampered">Same label</a>').reviewQuietButton.status, 'unverified-control');
  assert.equal(render(() => undefined).reviewQuietButton.status, 'unverified-control');
  for (const [attrs, facts] of [
    ['', {}],
    ['href="#"', {}],
    ['href="mailto:review@example.com"', {}],
    ['href="/next" role="button"', {}],
    ['href="/next" aria-haspopup="menu"', {}],
    ['href="/next" download', {}],
    ['href="/next"', { stable: false }],
    ['href="/next"', { patternId: 'ui-pattern.semantic.inline-action' }],
  ]) assert.equal(fixture(anchor(attrs), facts).render().reviewQuietButton?.status,
    facts.patternId ? undefined : 'unverified-control', attrs);
});

test('Quiet discovery, eligibility, owner dispositions and advisory counts distinguish treatment, purpose and state', () => {
  const button = (attributes = '') => `<button data-variant="light" ${attributes}>Same label</button>`;
  const treatment = 'data-uxguard-action-treatment="quiet"';
  const supporting = 'data-uxguard-action-purpose="supporting"';
  const fixtures = [
    ['normal', button(`${treatment} ${supporting}`), 'qualified', 'not-disabled'],
    ['disabled', button(`${treatment} ${supporting} disabled`), 'qualified', 'native-disabled'],
    ['compact', button(`${treatment} ${supporting} data-color="green" data-size="compact-xs"`), 'qualified', 'not-disabled'],
    ['emphasized', button(`data-uxguard-action-treatment="other" ${supporting}`), 'other-treatment', 'not-disabled'],
    ['emphasized-disabled', button(`data-uxguard-action-treatment="other" ${supporting} disabled`), 'other-treatment', 'native-disabled'],
    ['unmapped', button(), 'unverified-treatment', 'not-disabled'],
    ['missing-purpose', button(treatment), 'unverified-purpose', 'not-disabled'],
    ['wrong-purpose', button(`${treatment} data-uxguard-action-purpose="main"`), 'usage-mismatch', 'not-disabled'],
    ['unverified-archive', button(`${treatment} ${supporting}`), 'unverified-archive', 'not-disabled'],
    ['missing-dom', button(`${treatment} ${supporting}`), 'unverified-control', null],
  ].map(([id, markup, status, state]) => ({
    id, status, state, ...fixture(markup, { id, nativeDisabled: / disabled>/.test(markup) }),
  }));
  const scan = createUiPatternCandidate({
    scan: {
      files: ['src/Example.tsx'], occurrences: [],
      componentUsages: [
        { component: 'Button', props: { variant: 'light' }, file: 'src/Example.tsx', line: 1, column: 1 },
        { component: 'Button', props: { variant: 'light', size: 'compact-xs', color: 'green' }, file: 'src/Example.tsx', line: 2, column: 1 },
      ],
    },
    config: { patterns: { components: { module: 'example-ui' }, semantic: { profile: 'action-buttons-v1' } } },
    baseline: { debt: {} }, source: {},
  });
  const [variant, compact] = [undefined, 'compact-xs'].map((size) =>
    scan.implementationVariants.find(({ matcher }) => matcher.component === 'Button' && matcher.props.size === size));
  const quietPattern = scan.patterns.find(({ id }) => id === quiet);
  assert.equal(variant.usages.count, 1);
  assert.equal(compact.usages.count, 1);
  assert.equal(quietPattern.usages.count, 0);
  assert.equal(quietPattern.sourceEvidence.unresolvedRelatedMemberships, 2);
  for (const { id, asset } of fixtures) asset.source.patternVariantId = id === 'compact' ? compact.id : variant.id;
  const manifest = createUiPatternVisualManifest({
    source: {},
    patterns: [variant, compact].map(({ id }) => ({
      patternId: id, status: 'available', reason: null,
      assets: fixtures.map(({ asset }) => asset).filter(({ source }) => source.patternVariantId === id),
    })),
  });
  const candidate = applyUiPatternVisualManifest(scan, manifest, { path: 'manifest.json', sha256: `sha256:${'a'.repeat(64)}` });
  const domByPath = new Map(fixtures.filter(({ id }) => id !== 'missing-dom').map(({ asset, html }) => [asset.source.domRef.path, html]));
  const qualify = createUiPatternQuietQualification(({ path }) => domByPath.get(path), ({ id }) => id !== 'unverified-archive');
  const assets = candidate.patterns.find(({ id }) => id === quiet).visualEvidence.assets;
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  for (const { id, status, state } of fixtures) {
    const observed = qualify(byId.get(id));
    assert.equal(observed.status, status, id);
    assert.equal(observed.state, state, id);
  }
  const review = emptyUiPatternReview('candidate.json', candidate.canonicalHash);
  const rejected = uiPatternEvidenceReconciliation(candidate, review, quiet, [], [], qualify);
  assert.deepEqual(rejected.observations.filter(({ effective }) => effective).map(({ assetId }) => assetId).sort(),
    ['compact', 'disabled', 'normal']);
  const snapshot = Object.fromEntries(rejected.observations.map(({ assetId }) => [assetId, uiPatternObservationSnapshot(byId.get(assetId))]));
  review.evidenceReviews[quiet] = {
    snapshot, familyDefault: { disposition: 'correct' }, variantDefaults: {},
    observationOverrides: { unmapped: { disposition: 'correct', expected: snapshot.unmapped, rationale: 'Previously accepted.' } },
  };
  review.decisions[quiet] = { status: 'approved', allowedContexts: [] };
  const saved = prepareUiPatternReviewDraft(review, candidate);
  assert.throws(() => finalizeUiPatternReview(saved, candidate), /approval has 1 unresolved/);
  const reconciled = uiPatternEvidenceReconciliation(candidate, saved, quiet, [], [], qualify);
  assert.equal(reconciled.counts.effective, 3);
  assert.equal(reconciled.counts.qualificationDiagnostics, 7);
  assert.equal(reconciled.counts.missing, 0);
  assert.equal(reconciled.observations.find(({ assetId }) => assetId === 'unmapped').evidenceStatus, 'correct');
  assert.equal(reconciled.blocking, 0);
  assert.deepEqual(finalizeUiPatternReview(saved, candidate, [], qualify), saved);
  assert.deepEqual(uiPatternUseCaseRelevance(candidate, {
    review: saved, qualifyQuiet: qualify, approvedUseCases: [{ id: 'example', title: 'Example' }],
  }).byPattern[quiet].observations.map(({ assetId }) => assetId).sort(), ['compact', 'disabled', 'normal']);
  const compliance = uiPatternCompliance(createUiPatternCatalog(candidate, saved), scan, {
    quietEvidenceCandidate: candidate, quietEvidenceReview: saved, qualifyQuiet: qualify,
  }).results.find(({ patternId }) => patternId === quiet);
  assert.equal(compliance.count, 3);
  assert.equal(compliance.compliance, 'pending', 'confirmed wrong use must be visible and cannot read as compliant');
  assert.equal(compliance.quietDiagnostics.find(({ observationId }) => observationId === 'wrong-purpose').status, 'usage-mismatch');
  const excluded = structuredClone(saved);
  excluded.evidenceReviews[quiet].observationOverrides.compact = {
    disposition: 'misclassified', expected: snapshot.compact, rationale: 'Previously excluded.',
  };
  const excludedReview = prepareUiPatternReviewDraft(excluded, candidate);
  const afterExclusion = uiPatternCompliance(createUiPatternCatalog(candidate, excludedReview), scan, {
    quietEvidenceCandidate: candidate, quietEvidenceReview: excludedReview, qualifyQuiet: qualify,
  }).results.find(({ patternId }) => patternId === quiet);
  assert.equal(afterExclusion.count, 2, 'the advisory count honors an existing disposition');
  for (const id of ['normal', 'disabled']) {
    excluded.evidenceReviews[quiet].observationOverrides[id] = {
      disposition: 'misclassified', expected: snapshot[id], rationale: 'Previously excluded.',
    };
  }
  const noAccepted = prepareUiPatternReviewDraft(excluded, candidate);
  assert.equal(uiPatternEvidenceReconciliation(candidate, noAccepted, quiet, [], [], qualify).evidenceGaps.noAcceptedElementProof, true);
  assert.throws(() => finalizeUiPatternReview(noAccepted, candidate, [], qualify), /approval has 1 unresolved/);

  // The actual advisory adapter must not double-count a pending Quiet rule
  // when no qualified capture is available and the staged review has a gap.
  const context = { candidate, review: saved };
  const advisory = (gaps) => createAdvisoryPatternArtifacts(context, { gaps }, scan).compliance;
  const withoutGap = advisory([]);
  const withGap = advisory([{ patternId: quiet, status: 'insufficient-current-evidence' }]);
  assert.equal(withoutGap.results.find(({ patternId }) => patternId === quiet).compliance, 'pending');
  assert.equal(withGap.results.find(({ patternId }) => patternId === quiet).compliance, 'pending');
  assert.deepEqual(withGap.counts, withoutGap.counts);
});
