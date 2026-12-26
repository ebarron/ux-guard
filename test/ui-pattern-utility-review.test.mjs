import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse } from 'parse5';
import { sha256 } from '../lib/run-contract.mjs';
import { capturedDomResolver, capturedPaintIdentity, documentElements } from '../lib/ui-pattern-captured-dom.mjs';
import { reconcilePaintAttestation } from '../lib/ui-pattern-collector.mjs';
import {
  applyUiPatternVisualManifest, createUiPatternCandidate, createUiPatternCatalog, createUiPatternReviewPayloadCandidate,
  createUiPatternVisualManifest, emptyUiPatternReview, finalizeUiPatternReview, migrateUiPatternReview,
  uiPatternCompliance, uiPatternEvidenceReconciliation, uiPatternObservationSnapshot, uiPatternUseCaseRelevance,
} from '../lib/ui-patterns.mjs';
import {
  FIELD_HELP_PATTERN, INLINE_UTILITY_PATTERN, SELECT_FIELD_PATTERN,
  qualifiedPopupPurpose, reviewUtilityRole, uiPatternUtilityBindings,
} from '../lib/ui-pattern-utility-review.mjs';

const manifest = 'a'.repeat(64);
const proof = { mode: 'element-observation' };
const reset = `chat-reset:reset@${manifest}`;
const pickerBinding = `picker-trigger:picker@${manifest}`;
const picker = (button, input = '<input aria-label="Any field" aria-haspopup="listbox">') =>
  `<div>${input}<div>${button}</div></div>`;

function fixture(markup, { id = 'reset', popup = null, expanded = null, ariaLabel = null, role = null } = {}) {
  const html = `<!doctype html><html><body>${markup}</body></html>`;
  const button = documentElements(parse(html)).find(({ tagName }) => tagName === 'button');
  const { identityHash, nodeIdentityHash } = capturedPaintIdentity(button);
  const asset = {
    id,
    source: {
      semanticPatternId: INLINE_UTILITY_PATTERN, semanticClassification: 'classified',
      domRef: { path: 'evidence/checkpoint.html', sha256: sha256(html) },
      runtime: {
        component: 'ActionIcon', adapter: 'test-v1', nativeSemantics: { tag: 'button' }, role,
        accessibility: { ariaLabel },
      },
    },
    paintAttestation: {
      version: 2, identityHash, identityStable: true,
      semanticFacts: {
        nodeIdentityHash, button: true, hasPopup: popup, interactionStable: true,
        interaction: JSON.stringify([false, false, false, expanded, null, null, null, null, null]),
      },
    },
  };
  const bindings = uiPatternUtilityBindings({ visualManifest: { sha256: `sha256:${manifest}` } }, [reset, pickerBinding]);
  const rules = { capture: capturedDomResolver(() => html), verifyCapture: () => true, ...bindings };
  return {
    asset, html,
    check: (changes = {}, proofInput = proof) => reviewUtilityRole(asset, proofInput, { ...rules, ...changes }),
    purpose: (binding, changes = {}, proofInput = proof) =>
      qualifiedPopupPurpose(asset, proofInput, binding, { ...rules, ...changes }),
  };
}

test('utility review distinguishes exact closed Select and dialog triggers from a bound reset annotation', () => {
  const select = fixture(picker('<button type="button" aria-label="Whatever" aria-expanded="false"></button>'),
    { id: 'picker', expanded: 'false' });
  const dialog = fixture('<button type="button" aria-label="Open menu" aria-haspopup="dialog" aria-expanded="false"></button>',
    { id: 'dialog', popup: 'dialog', expanded: 'false' });
  const command = fixture('<button type="button" aria-label="Action"></button>');
  const before = structuredClone([select.asset, dialog.asset, command.asset]);
  assert.deepEqual(select.check(), { kind: 'picker-trigger', target: 'ui-pattern.semantic.select-field' });
  assert.deepEqual(dialog.check(), { kind: 'dialog-trigger' });
  assert.deepEqual(command.check(), { kind: 'chat-reset' });
  assert.deepEqual([select.asset, dialog.asset, command.asset], before);
  assert.equal(fixture('<button type="button" aria-label="Clear"></button>', { id: 'other' }).check(), null);
});

test('only exact purpose proof distinguishes field help and utility from an unknown closed popup', () => {
  const closed = '<button type="button" aria-label="About capacity" aria-haspopup="dialog" aria-expanded="false"></button>';
  const fieldLabel = `<label for="capacity">Capacity<span>${closed}</span></label>`;
  const input = '<input id="capacity">';
  const evidence = { id: 'help', popup: 'dialog', expanded: 'false', ariaLabel: 'About capacity' };
  const help = fixture(`${fieldLabel}${input}`, evidence);
  const popup = fixture(closed, { ...evidence, id: 'utility' });
  const annotations = [`field-help:help@${manifest}`, `utility:utility@${manifest}`];
  const bound = uiPatternUtilityBindings({
    visualManifest: { sha256: `sha256:${manifest}`, popupPurposeObservations: annotations },
  }, []);
  const stale = uiPatternUtilityBindings({
    visualManifest: { sha256: `sha256:${'b'.repeat(64)}`, popupPurposeObservations: annotations },
  }, []);
  assert.equal(stale.popupPurposes.size, 0);
  assert.deepEqual(help.check(), { kind: 'dialog-trigger' }, 'label and icon are not proof of intent');
  assert.equal(help.purpose(bound.popupPurposes.get('help')), 'field-help');
  assert.deepEqual(popup.check(bound), { kind: 'utility-dialog-trigger' });
  assert.equal(popup.purpose('field-help'), null, 'unassociated help is not qualified');
  assert.equal(fixture(fieldLabel, evidence).purpose('field-help'), null);
  assert.equal(fixture(`${fieldLabel}${input}${input}`, evidence).purpose('field-help'), null);
  assert.equal(fixture(`${fieldLabel}${input}`, { ...evidence, ariaLabel: 'Wrong name' }).purpose('field-help'), null);
  assert.equal(help.purpose('field-help', { verifyCapture: () => false }), null);
  assert.equal(help.purpose('field-help', {}, { mode: 'checkpoint-context' }), null);
  assert.equal(help.purpose('field-help', { capture: capturedDomResolver(() => `${help.html}<!-- changed -->`) }), null);
});

test('utility review fails closed on unbound intent, missing proof, conflicting DOM and menu lookalikes', () => {
  const original = '<button type="button" aria-label="Open" aria-expanded="false"></button>';
  const closed = fixture(picker(original), { id: 'picker', expanded: 'false' });
  assert.equal(closed.check(uiPatternUtilityBindings(
    { visualManifest: { sha256: `sha256:${'b'.repeat(64)}` } }, [reset, pickerBinding, `reset@${'b'.repeat(64)}`])), null);
  assert.equal(closed.check({ pickerIds: new Set() }), null);
  assert.equal(closed.check({ verifyCapture: () => false }), null);
  assert.equal(closed.check({ verifyCapture: undefined }), null);
  assert.equal(closed.check({}, { mode: 'checkpoint-context' }), null);
  assert.equal(closed.check({ capture: capturedDomResolver(() => `${closed.html}<!-- changed -->`) }), null);
  assert.equal(fixture(`${original}<input aria-haspopup="listbox">`, { id: 'picker', expanded: 'false' }).check(), null);
  assert.equal(fixture(picker(original, '<input aria-label="Field" aria-haspopup="menu">'),
    { id: 'picker', expanded: 'false' }).check(), null);
  assert.equal(fixture(picker(original.replace('false', 'true')), { id: 'picker', expanded: 'false' }).check(), null);
  for (const [popup, expanded, attr] of [
    ['menu', 'false', ''],
    ['dialog', 'true', ''],
    ['dialog', 'false', ' aria-controls="actual-target"'],
  ]) {
    assert.equal(fixture(`<button type="button" aria-label="Clear" aria-haspopup="${popup}" aria-expanded="${expanded}"${attr}></button>`,
      { popup, expanded }).check(), null);
  }
  const popup = '<button type="button" aria-label="Settings" aria-haspopup="dialog" aria-expanded="false"></button>';
  const options = { id: 'command', popup: 'dialog', expanded: 'false', ariaLabel: 'Settings' };
  assert.equal(fixture(popup, options).purpose('utility'), 'utility');
  for (const [markup, kind, role] of [
    [`<nav>${popup}</nav>`, 'navigation-context'],
    [`<div role="row">${popup}</div>`, 'row-context'],
    [popup.replace('<button ', '<button aria-checked="false" role="switch" '), 'state-control', 'switch'],
  ]) {
    const observed = fixture(markup, { ...options, role });
    assert.equal(observed.purpose('utility'), null);
    assert.deepEqual(observed.check(), { kind });
    assert.equal(observed.check({ verifyCapture: () => false }), null);
  }
  assert.equal(fixture(popup.replace('</button>', '<span tabindex="0">Focus</span></button>'), options).purpose('utility'), null);
});

test('staging separates the exact help sighting without inheriting source counts or saved review', () => {
  const component = 'ActionIcon';
  const props = { variant: 'subtle' };
  const base = createUiPatternCandidate({
    scan: { files: ['src/Form.tsx'], occurrences: [],
      componentUsages: [{ component, props, file: 'src/Form.tsx', line: 1, column: 1 }] },
    config: { patterns: { components: { module: 'example-ui' }, semantic: { profile: 'design-system-v1' } } },
    baseline: { debt: {} }, source: {},
  });
  const rawId = base.implementationVariants.find(({ matcher }) => matcher.component === component).id;
  const { asset, html } = fixture(
    '<label for="field">Capacity<span><button type="button" aria-label="About capacity" aria-haspopup="dialog" aria-expanded="false"></button></span></label><input id="field">',
    { id: 'help', popup: 'dialog', expanded: 'false', ariaLabel: 'About capacity' },
  );
  const crop = { x: 10, y: 10, width: 30, height: 30 };
  const sample = {
    identity: 'button', outcome: 'painted', reasonCodes: ['painted'],
    rect: crop, visibleRect: crop, viewport: { width: 500, height: 400 },
    intersectionRatio: 1, hitTest: { columns: 5, rows: 5, samples: 25, targetHits: 25 },
    visibility: { effectiveOpacity: 1, display: 'block', visibility: 'visible' },
  };
  Object.assign(asset, {
    kind: 'context', evidenceMode: 'element-observation', state: 'journey-visible',
    alt: 'Closed field help', variantLabel: 'ActionIcon', path: 'evidence/checkpoint.png', mediaType: 'image/png',
    width: 500, height: 400, crop, sha256: `sha256:${manifest}`,
    paintAttestation: { ...reconcilePaintAttestation(sample, sample), ...asset.paintAttestation },
  });
  Object.assign(asset.source, {
    type: 'executed-browser-journey-context', interfaceId: 'browser-ui', executionStatus: 'successful',
    route: '/form', useCaseId: 'edit', journeyId: 'edit', variantId: 'default', checkpoint: 'open', step: '1',
    patternVariantId: rawId, elementFingerprint: sha256('help').slice(0, 24),
    semanticReason: 'Observed subtle ActionIcon.',
  });
  asset.source.runtime.props = props;
  const pack = createUiPatternVisualManifest({
    source: {}, patterns: [{ patternId: rawId, status: 'available', reason: null, assets: [asset] }],
  });
  const attach = {
    path: 'evidence/manifest.json', sha256: `sha256:${manifest}`,
    resolveDomSnapshot: () => html, verifySupportingCapture: ({ id }) => id === 'help',
  };
  const previous = applyUiPatternVisualManifest(base, pack, attach);
  const options = { ...attach, popupPurposeObservations: [`field-help:help@${manifest}`] };
  const find = (candidate, id) => candidate.patterns.find((pattern) => pattern.id === id);
  assert.throws(() => applyUiPatternVisualManifest(previous, pack, { ...options, verifySupportingCapture: undefined }), /does not match qualified/);
  assert.throws(() => applyUiPatternVisualManifest(previous, pack, {
    ...options, popupPurposeObservations: [...options.popupPurposeObservations, `utility:help@${manifest}`],
  }), /unique purposes/);
  const next = applyUiPatternVisualManifest(previous, pack, options);
  assert.deepEqual(applyUiPatternVisualManifest(next, pack, attach), next);
  assert.equal(find(next, INLINE_UTILITY_PATTERN).visualEvidence.assets.length, 0);
  assert.equal(find(next, FIELD_HELP_PATTERN).usages.count, 0);
  assert.equal(find(next, FIELD_HELP_PATTERN).visualEvidence.assets[0].id, asset.id);
  assert.equal(find(next, FIELD_HELP_PATTERN).visualEvidence.assets[0].source.semanticTaxonomyMigration.fromSemanticPatternId, INLINE_UTILITY_PATTERN);
  assert.deepEqual(next.implementationVariants, previous.implementationVariants);
  const changedPack = applyUiPatternVisualManifest(next, pack, { ...attach, sha256: `sha256:${'b'.repeat(64)}` });
  assert.equal(find(changedPack, FIELD_HELP_PATTERN).visualEvidence.assets.length, 0);
  assert.equal(find(changedPack, INLINE_UTILITY_PATTERN).visualEvidence.assets[0].id, asset.id);

  const draft = emptyUiPatternReview('ux-guard/ui-pattern-candidate.json', previous.canonicalHash);
  const old = find(previous, INLINE_UTILITY_PATTERN).visualEvidence.assets[0];
  const snapshot = uiPatternObservationSnapshot(old);
  draft.evidenceReviews[INLINE_UTILITY_PATTERN] = {
    snapshot: { help: snapshot }, familyDefault: null, variantDefaults: {},
    observationOverrides: { help: { disposition: 'misclassified', rationale: 'Not a utility', expected: snapshot } },
  };
  const saved = finalizeUiPatternReview(draft, previous);
  const migrated = migrateUiPatternReview(saved, previous, next);
  assert.deepEqual(migrated.evidenceReviews, saved.evidenceReviews);
  assert.equal(migrated.decisions[FIELD_HELP_PATTERN], undefined);
  assert.equal(migrated.evidenceReviews[FIELD_HELP_PATTERN], undefined);

  const scoped = applyUiPatternVisualManifest(previous, pack, { ...attach, inlineLayoutProofVersion: 1 });
  const unproven = find(scoped, INLINE_UTILITY_PATTERN).visualEvidence.assets[0];
  assert.equal(uiPatternObservationSnapshot(unproven).evidenceMode, 'checkpoint-context');
  assert.deepEqual(unproven.paintAttestation, old.paintAttestation);
  assert.deepEqual(scoped.implementationVariants, previous.implementationVariants);
  const scopedReview = migrateUiPatternReview(saved, previous, scoped);
  assert.deepEqual(scopedReview.evidenceReviews, saved.evidenceReviews);
  const relevance = uiPatternUseCaseRelevance(scoped, {
    approvedUseCases: [{ id: 'edit', title: 'Edit' }], review: scopedReview,
  }).byPattern[INLINE_UTILITY_PATTERN];
  assert.equal(relevance.status, 'not-seen');
  assert.equal(relevance.allObservations.length, 1, 'context cannot be replaced by raw matcher proof');
  assert.equal(relevance.allObservations[0].evidenceStatus, 'context-only');
});

test('bound Select picker is excluded from utility membership, proof and compliance without transferring saved intent', () => {
  const props = { variant: 'subtle' };
  const base = createUiPatternCandidate({
    scan: { files: ['src/Form.tsx', 'src/Picker.tsx'], occurrences: [],
      componentUsages: [
        { component: 'ActionIcon', props, file: 'src/Picker.tsx', line: 1, column: 1 },
        { component: 'ActionIcon', props, file: 'src/Form.tsx', line: 2, column: 1 },
        { component: 'Select', props: {}, file: 'src/Form.tsx', line: 3, column: 1 },
      ] },
    config: { patterns: { components: { module: 'example-ui' }, semantic: { profile: 'design-system-v1' } } },
    baseline: { debt: {} }, source: {},
  });
  const find = (candidate, id) => candidate.patterns.find((pattern) => pattern.id === id);
  const variant = (component) => base.implementationVariants.find(({ matcher }) => matcher.component === component).id;
  const { asset, html } = fixture(`${picker('<button type="button" aria-label="Any" aria-expanded="false"></button>',
    '<input id="field" aria-label="Field" aria-haspopup="listbox">')}<button type="button" aria-label="Another action"></button>`,
  { id: 'picker', expanded: 'false' });
  const nodes = documentElements(parse(html));
  const fieldNode = nodes.find(({ tagName }) => tagName === 'input');
  const fieldIdentity = capturedPaintIdentity(fieldNode);
  const crop = { x: 10, y: 10, width: 30, height: 30 };
  const sample = {
    identity: 'test', outcome: 'painted', reasonCodes: ['painted'], rect: crop, visibleRect: crop,
    viewport: { width: 500, height: 400 }, intersectionRatio: 1,
    hitTest: { columns: 5, rows: 5, samples: 25, targetHits: 25 },
    visibility: { effectiveOpacity: 1, display: 'block', visibility: 'visible' },
  };
  Object.assign(asset, {
    kind: 'context', evidenceMode: 'element-observation', state: 'journey-visible', alt: 'Recorded trigger',
    variantLabel: 'ActionIcon', path: 'evidence/checkpoint.png', mediaType: 'image/png',
    width: 500, height: 400, crop, sha256: `sha256:${manifest}`,
    paintAttestation: { ...reconcilePaintAttestation(sample, sample), ...asset.paintAttestation },
  });
  Object.assign(asset.source, {
    type: 'executed-browser-journey-context', interfaceId: 'browser-ui', executionStatus: 'successful',
    route: '/form', useCaseId: 'edit', journeyId: 'edit', variantId: 'default', checkpoint: 'open', step: '1',
    patternVariantId: variant('ActionIcon'), elementFingerprint: sha256('picker').slice(0, 24),
    semanticReason: 'Raw ActionIcon association.',
  });
  asset.source.runtime.props = props;
  const field = {
    ...asset, id: 'field',
    paintAttestation: { ...asset.paintAttestation, ...fieldIdentity, semanticFacts: { nodeIdentityHash: fieldIdentity.nodeIdentityHash } },
    source: { ...asset.source, semanticPatternId: SELECT_FIELD_PATTERN, patternVariantId: variant('Select'),
      elementFingerprint: sha256('field').slice(0, 24),
      runtime: { component: 'Select', nativeSemantics: { tag: 'input' }, props: {} } },
  };
  delete field.paintAttestation.nodeIdentityHash;
  const { identityHash, nodeIdentityHash } = capturedPaintIdentity(nodes.filter(({ tagName }) => tagName === 'button')[1]);
  const action = {
    ...asset, id: 'action',
    paintAttestation: { ...asset.paintAttestation, identityHash, semanticFacts: {
      ...asset.paintAttestation.semanticFacts, nodeIdentityHash,
      interaction: JSON.stringify([false, false, false, null, null, null, null, null, null]),
    } },
    source: { ...asset.source, elementFingerprint: sha256('action').slice(0, 24) },
  };
  const pack = createUiPatternVisualManifest({
    source: {}, patterns: [[asset, action], [field]].map((assets) => ({
      patternId: assets[0].source.patternVariantId, status: 'available', reason: null, assets,
    })),
  });
  const digest = `sha256:${manifest}`;
  const attach = {
    path: 'evidence/manifest.json', sha256: digest, resolveDomSnapshot: () => html, verifySupportingCapture: () => true,
    resolvePickerSource: (path) => `sha256:${sha256(path)}`,
  };
  const previous = applyUiPatternVisualManifest(base, pack, attach);
  const member = find(previous, INLINE_UTILITY_PATTERN).usages.memberships.find(({ file }) => file === 'src/Picker.tsx');
  const ref = { triggerId: asset.id, fieldId: field.id, manifestSha256: digest, occurrenceId: member.occurrenceId,
    sourceFiles: ['src/Form.tsx', 'src/Picker.tsx'].map((path) => ({ path, sha256: attach.resolvePickerSource(path) })) };
  const options = { ...attach, selectPickerReferences: [ref] };
  for (const invalid of [
    { ...options, resolvePickerSource: () => null },
    { ...options, resolveDomSnapshot: () => `${html} ` },
    { ...options, verifySupportingCapture: ({ id }) => id === asset.id },
    { ...options, selectPickerReferences: [{ ...ref, fieldId: 'other' }] },
    { ...options, selectPickerReferences: [{ ...ref, manifestSha256: ref.sourceFiles[0].sha256 }] },
  ]) assert.throws(() => applyUiPatternVisualManifest(previous, pack, invalid), /bound|unbound/);
  const next = applyUiPatternVisualManifest(previous, pack, options);
  assert.deepEqual(applyUiPatternVisualManifest(next, pack, attach), next);
  assert.deepEqual(next.implementationVariants, previous.implementationVariants);
  const draft = emptyUiPatternReview('ux-guard/ui-pattern-candidate.json', previous.canonicalHash);
  const [old, other] = [asset.id, action.id].map((id) =>
    find(previous, INLINE_UTILITY_PATTERN).visualEvidence.assets.find((row) => row.id === id));
  const snapshot = uiPatternObservationSnapshot(old);
  draft.evidenceReviews[INLINE_UTILITY_PATTERN] = {
    snapshot: { picker: snapshot, action: uiPatternObservationSnapshot(other) },
    familyDefault: { disposition: 'correct', rationale: null },
    variantDefaults: {}, observationOverrides: { picker: { disposition: 'correct', rationale: 'Previously accepted.', expected: snapshot } },
  };
  const saved = finalizeUiPatternReview(draft, previous);
  const migrated = migrateUiPatternReview(saved, previous, next);
  assert.deepEqual(migrated.evidenceReviews, saved.evidenceReviews);
  assert.deepEqual(migrated.decisions, saved.decisions);
  const scoped = uiPatternEvidenceReconciliation(next, migrated, INLINE_UTILITY_PATTERN);
  assert.deepEqual(scoped.observations.map(({ assetId }) => assetId), [action.id]);
  assert.deepEqual(scoped.missing, []);
  assert.equal(scoped.counts.effective, 1);
  assert.deepEqual(scoped.pickerReferences[0].historicalDisposition,
    saved.evidenceReviews[INLINE_UTILITY_PATTERN].observationOverrides.picker);
  assert.deepEqual(scoped.pickerReferences[0].historicalSnapshot, snapshot);
  const select = uiPatternEvidenceReconciliation(next, migrated, SELECT_FIELD_PATTERN);
  assert.deepEqual(select.observations.map(({ assetId }) => assetId), ['field']);
  const combined = applyUiPatternVisualManifest(previous, pack, { ...options, inlineLayoutProofVersion: 1 });
  const combinedReview = migrateUiPatternReview(saved, previous, combined);
  assert.deepEqual(combinedReview.evidenceReviews, saved.evidenceReviews);
  const combinedUtility = uiPatternEvidenceReconciliation(combined, combinedReview, INLINE_UTILITY_PATTERN);
  assert.equal(combinedUtility.counts.effective, 0);
  assert.deepEqual(combinedUtility.pickerReferences, scoped.pickerReferences, 'qualification cannot erase exact physical history');
  const combinedRelevance = uiPatternUseCaseRelevance(combined, {
    approvedUseCases: [{ id: 'edit', title: 'Edit' }], review: combinedReview,
  });
  assert.deepEqual(combinedRelevance.byPattern[INLINE_UTILITY_PATTERN].observations, []);
  const view = createUiPatternReviewPayloadCandidate(combined, { ...attach, review: combinedReview });
  const visual = find(view, INLINE_UTILITY_PATTERN);
  assert.equal(visual.usages.count, 1);
  assert.ok(!visual.visualEvidence.assets.some(({ id }) => id === asset.id));
  const selectView = find(view, SELECT_FIELD_PATTERN);
  assert.deepEqual(selectView.visualEvidence.assets.map(({ id }) => id), ['field']);
  const [reference] = selectView.selectPickerReferences;
  assert.equal(reference.asset.id, asset.id);
  assert.equal(reference.asset.reviewProof.mode, 'checkpoint-context');
  assert.equal(reference.asset.utilityCaptureProof.mode, 'element-observation');
  assert.equal(reference.fieldId, 'field');
  assert.deepEqual(reference.historicalDisposition, scoped.pickerReferences[0].historicalDisposition);
  const relevance = uiPatternUseCaseRelevance(next, { approvedUseCases: [{ id: 'edit', title: 'Edit' }], review: migrated });
  assert.deepEqual(relevance.byPattern[INLINE_UTILITY_PATTERN].observations.map(({ assetId }) => assetId), [action.id]);
  const approved = finalizeUiPatternReview({
    ...migrated, decisions: { ...migrated.decisions, [INLINE_UTILITY_PATTERN]: {
      status: 'approved', rationale: 'Uses the eligible utility observation.', allowedContexts: [],
    } },
  }, next);
  const catalog = createUiPatternCatalog(next, approved);
  const check = (bindings, current = base) => uiPatternCompliance(catalog, current, bindings).results
    .find(({ patternId }) => patternId === INLINE_UTILITY_PATTERN);
  assert.deepEqual(check(attach).locations.map(({ file }) => file), ['src/Form.tsx']);
  assert.equal(check(attach).count, 1);
  assert.equal(check(attach).compliance, 'compliant');
  for (const result of [check(), check({ resolvePickerSource: () => 'changed' }, next)]) {
    assert.equal(result.count, 2, 'missing or changed source bytes cannot exclude a source member');
    assert.equal(result.compliance, 'pending');
    assert.equal(result.evidenceStatus, 'picker-source-unverified');
  }
});
