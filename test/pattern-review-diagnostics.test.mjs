import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse } from 'parse5';
import { sha256 } from '../lib/run-contract.mjs';
import { attr, capturedPaintIdentity, documentElements } from '../lib/ui-pattern-captured-dom.mjs';
import { assessInlineLayoutComposition, INLINE_LAYOUT_PATTERN } from '../lib/pattern-review-diagnostics.mjs';
import { TEXT_ENTRY_IDS, TEXT_ENTRY_PATTERN } from '../lib/text-entry-evidence.mjs';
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
  uiPatternEvidenceReconciliation,
  uiPatternObservationSnapshot,
  uiPatternUseCaseRelevance,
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

const domCapture = (inner) => {
  const html = `<!doctype html><html><head></head><body>${inner}</body></html>`;
  const find = (id) => documentElements(parse(html)).find((node) => attr(node, 'id') === id);
  const attest = (id, rect, display = 'block') => {
    const identity = capturedPaintIdentity(find(id));
    const attestation = paint(sample(rect, id));
    return {
      ...attestation,
      identityHash: identity.identityHash,
      semanticFacts: { nodeIdentityHash: identity.nodeIdentityHash },
      visibility: { ...attestation.visibility, display },
    };
  };
  return { html, attest, ref: { path: 'evidence/checkpoint.html', sha256: sha256(html) } };
};

test('inline layout requires a bounded row composition, not a navigation child or a flex token', () => {
  const row = (content, style = 'flex-direction:row') => `<div id="target" style="${style}">${content}</div>`;
  const controls = '<button type="button">Edit</button><button type="button">Delete</button>';
  const assess = (html, { verified = true, capture = true, crop = container, display = 'flex' } = {}) => {
    const doc = domCapture(html);
    const node = documentElements(parse(doc.html)).find((element) => attr(element, 'id') === 'target');
    const asset = {
      ...visual('inline-layout', doc.attest('target', container, display)), crop,
    };
    assert.equal(asset.source.semanticPatternId, INLINE_LAYOUT_PATTERN);
    return assessInlineLayoutComposition(asset, { mode: 'element-observation' }, {
      capture: () => capture && { node }, verifyCapture: () => verified,
    });
  };
  assert.equal(assess(row(controls)).evidence.placement, 'control-group');
  assert.equal(assess(row('<input><span>Storage</span>')).evidence.placement, 'field-and-content');
  assert.equal(assess(row('<span>Title</span><span>Status</span>',
    '--group-gap:8px;--group-align:center;--group-justify:start;--group-wrap:wrap')).evidence.placement, 'content-group');
  for (const [html, options, code] of [
    [`<nav><a href="/overview">${row('<svg></svg><span>Overview</span>')}</a></nav>`, {}, 'navigation-context'],
    [`<button type="button">${row('<svg></svg><span>About</span>')}</button>`, {}, 'control-content'],
    [row(controls, 'flex-direction:column'), {}, 'column'],
    [row(controls, ''), {}, 'inline-axis-unverified'],
    [row(controls), { display: 'block' }, 'inline-axis-unverified'],
    [row('<span hidden>First</span><svg></svg><span>Only visible branch</span>'), {}, 'single-branch'],
    [row(controls), { capture: false }, 'capture-unverified'],
    [row(controls), { verified: false }, 'capture-unverified'],
    [row(controls), { crop: { ...container, width: 120 } }, 'incomplete-bounds'],
  ]) {
    const diagnostic = assess(html, options);
    assert.equal(diagnostic.status, 'context-only');
    assert.deepEqual(diagnostic.reasonCodes, [`inline-layout-${code}`]);
    assert.equal(diagnostic.evidence, null);
  }
});

test('new Text entry attachments retain verified native radios only as context', () => {
  const base = createUiPatternCandidate({
    scan: {
      files: ['src/Example.tsx'], occurrences: [],
      componentUsages: [{ component: 'TextInput', props: {}, file: 'src/Example.tsx', line: 1, column: 1 }],
    },
    config: { patterns: { components: { module: 'example-ui' }, semantic: { profile: 'design-system-v1' } } },
    baseline: { debt: {} }, source: {},
  });
  const variant = base.implementationVariants.find(({ matcher }) => matcher.component === 'TextInput');
  const doc = domCapture('<input id="radio" type="radio"><input id="explicit" type="radio" role="radio"><input id="capacity" value="200GiB"><textarea id="notes">Notes</textarea>');
  const claim = (id, node, tag, type, role = null) => {
    const asset = visual('text-entry-field', doc.attest(node, container));
    return {
      ...asset,
      id, alt: 'Captured input', state: 'journey-visible', variantLabel: 'Form',
      path: 'evidence/checkpoint.png', mediaType: 'image/png',
      source: {
        ...asset.source,
        domRef: doc.ref, patternVariantId: variant.id, elementFingerprint: sha256(id).slice(0, 24),
        semanticClassification: 'classified', semanticReason: 'Observed form control.',
        runtime: { component: 'NativeInput', adapter: 'component-v1', role, nativeSemantics: { tag, type } },
      },
    };
  };
  const raw = [
    claim('native', 'radio', 'input', 'radio'),
    claim('explicit-role', 'explicit', 'input', 'radio', 'radio'),
    claim('capacity', 'capacity', 'input', null),
    claim('notes', 'notes', 'textarea', null),
    claim('contradicted-type', 'capacity', 'input', 'radio'),
    claim('contradicted-role', 'explicit', 'input', 'radio'),
    claim('not-the-attested-node', 'radio', 'input', 'radio'),
  ];
  raw.at(-1).paintAttestation.semanticFacts.nodeIdentityHash = 'f'.repeat(64);
  const manifest = createUiPatternVisualManifest({
    patterns: [{ patternId: variant.id, status: 'available', reason: null, assets: raw }],
  });
  const ref = {
    path: 'evidence/manifest.json', sha256: `sha256:${'b'.repeat(64)}`,
    resolveDomSnapshot: () => doc.html,
  };
  const proofIds = (value) => value.patterns.find(({ id }) =>
    id === 'ui-pattern.semantic.text-entry-field').visualEvidence.assets
    .filter((asset) => uiPatternVisualProof(asset).mode === 'element-observation')
    .map(({ id }) => id);
  const legacy = applyUiPatternVisualManifest(base, manifest, { ...ref, textEntryProofVersion: 0 });
  assert.deepEqual(proofIds(legacy), raw.map(({ id }) => id));
  assert.deepEqual(applyUiPatternVisualManifest(legacy, manifest, ref), legacy);
  const current = applyUiPatternVisualManifest(base, manifest, ref);
  assert.equal(current.visualManifest.textEntryProofVersion, 1);
  assert.deepEqual(applyUiPatternVisualManifest(current, manifest, ref), current);
  assert.deepEqual(proofIds(current), raw.slice(2).map(({ id }) => id));
  const derived = current.implementationVariants.find(({ id }) => id === variant.id).visualEvidence.assets;
  for (const [index, original] of raw.slice(0, 2).entries()) {
    const { associationDiagnostic, ...source } = derived[index].source;
    assert.match(associationDiagnostic, /attested target is an HTML radio input/);
    assert.deepEqual(derived[index], { ...original, evidenceMode: 'checkpoint-context', source: { ...source, associationDiagnostic } });
    assert.deepEqual(source, original.source);
  }
  assert.deepEqual(manifest.patterns[0].assets, raw);
  const unverified = applyUiPatternVisualManifest(base, manifest, { ...ref, resolveDomSnapshot: () => `${doc.html} ` });
  assert.deepEqual(proofIds(unverified), proofIds(legacy));
});

test('new Stack attachments preserve real composition, not wrapped KPI widgets or a single field with help', () => {
  const base = createUiPatternCandidate({
    scan: {
      files: ['src/Example.tsx'], occurrences: [],
      componentUsages: [{ component: 'Stack', props: {}, file: 'src/Example.tsx', line: 1, column: 1 }],
    },
    config: { patterns: { components: { module: 'example-ui' }, semantic: { profile: 'design-system-v1' } } },
    baseline: { debt: {} }, source: {},
  });
  const variant = base.implementationVariants.find(({ matcher }) => matcher.component === 'Stack');
  const dom = new Map();
  const narrow = { x: 10, y: 10, width: 96, height: 45 };
  const stack = (id, parts, { gap = 'var(--spacing-sm)', box = container, focus = box } = {}) => {
    const doc = domCapture(`<div id="target" style="--stack-gap:${gap};--stack-align:stretch;--stack-justify:start">${parts}</div>`);
    dom.set(doc.ref.sha256, doc.html);
    const asset = visual('stack-layout', doc.attest('target', box, 'flex'));
    return {
      ...asset,
      id, alt: 'Captured layout', state: 'journey-visible', variantLabel: 'Stack',
      path: 'evidence/checkpoint.png', mediaType: 'image/png', crop: focus,
      source: {
        ...asset.source,
        domRef: doc.ref, patternVariantId: variant.id, elementFingerprint: sha256(id).slice(0, 24),
        semanticClassification: 'classified', semanticReason: 'Runtime Stack component observed.',
        runtime: { component: 'Stack', adapter: 'component-v1', role: null, nativeSemantics: { tag: 'div' } },
      },
    };
  };
  const form = '<div><input role="combobox"></div><div><select></select></div>';
  const claims = [
    stack('composition', '<style>p{margin:0}</style><h2>Storage summary</h2><section><p>Capacity and health</p></section>'),
    stack('narrow-independent-fields', form, { box: narrow, gap: '0px' }),
    stack('blank-sparkline', '<div><svg aria-hidden="true"></svg></div>', { box: narrow }),
    stack('single-gauge', '<div><svg></svg><p>-</p></div>', { box: narrow }),
    stack('kpi-pair', '<p>48</p><p>ms</p>', { box: narrow, gap: '0rem' }),
    stack('field-with-help', '<div><label>Choose</label><input role="combobox"></div><p>Optional guidance</p>'),
    stack('field-and-hidden', '<div><input role="combobox"></div><input type="hidden"><p hidden>Not painted</p>'),
    stack('clipped-composition', form, { focus: narrow }),
    stack('missing-identity', form),
  ];
  claims.at(-1).paintAttestation.semanticFacts.nodeIdentityHash = 'f'.repeat(64);
  const manifest = createUiPatternVisualManifest({
    patterns: [{ patternId: variant.id, status: 'available', reason: null, assets: claims }],
  });
  const ref = {
    path: 'evidence/manifest.json', sha256: `sha256:${'b'.repeat(64)}`,
    resolveDomSnapshot: ({ sha256 }) => dom.get(sha256),
  };
  const assets = (value) => value.patterns.find(({ id }) =>
    id === 'ui-pattern.semantic.stack-layout').visualEvidence.assets;
  const legacy = applyUiPatternVisualManifest(base, manifest, { ...ref, stackCompositionVersion: 0 });
  assert.equal(legacy.visualManifest.stackCompositionVersion, undefined);
  assert.deepEqual(applyUiPatternVisualManifest(legacy, manifest, ref), legacy);
  assert.ok(assets(legacy).every((asset) => uiPatternVisualProof(asset).mode === 'element-observation'));
  const current = applyUiPatternVisualManifest(base, manifest, ref);
  assert.equal(current.visualManifest.stackCompositionVersion, 1);
  assert.deepEqual(applyUiPatternVisualManifest(current, manifest, ref), current);
  assert.deepEqual(assets(current).map((asset) => [
    asset.id, asset.source.evidenceQuality.reasonCodes[0], uiPatternVisualProof(asset).mode,
  ]), [
    ['composition', 'stack-column-composition', 'element-observation'],
    ['narrow-independent-fields', 'stack-column-composition', 'element-observation'],
    ['blank-sparkline', 'stack-single-content-branch', 'checkpoint-context'],
    ['single-gauge', 'stack-single-content-branch', 'checkpoint-context'],
    ['kpi-pair', 'stack-ungapped-text', 'checkpoint-context'],
    ['field-with-help', 'stack-field-and-help', 'checkpoint-context'],
    ['field-and-hidden', 'stack-single-content-branch', 'checkpoint-context'],
    ['clipped-composition', 'stack-composition-outside-crop', 'checkpoint-context'],
    ['missing-identity', 'stack-dom-unavailable', 'checkpoint-context'],
  ]);
  assert.deepEqual(assets(current).map(({ path, source }) => ({ path, domRef: source.domRef })),
    claims.map(({ path, source }) => ({ path, domRef: source.domRef })));
  assert.ok(assets(current).every((asset) => !asset.source.associationDiagnostic));
  assert.ok(manifest.patterns[0].assets.every(({ evidenceMode }) => evidenceMode === 'element-observation'));

  const draft = emptyUiPatternReview('ux-guard/ui-pattern-candidate.json', legacy.canonicalHash);
  const previous = assets(legacy).find(({ id }) => id === 'kpi-pair');
  const stackId = previous.source.semanticPatternId;
  draft.decisions[stackId] = { status: 'approved', rationale: 'Previously accepted.', allowedContexts: [] };
  draft.evidenceReviews[stackId] = {
    snapshot: { [previous.id]: uiPatternObservationSnapshot(previous) },
    familyDefault: { disposition: 'correct', rationale: null },
    variantDefaults: {}, observationOverrides: {},
  };
  const saved = prepareUiPatternReviewDraft(draft, legacy);
  const prior = structuredClone(saved);
  const { evidence, patterns } = evaluateUiPatternReview(current, saved);
  assert.equal(patterns.find(({ id }) => id === stackId).status, 'approved');
  assert.equal(evidence[stackId].counts.missing, 1);
  assert.equal(evidence[stackId].counts.contextOnly, 7);
  assert.deepEqual(saved, prior);
});

test('Tabs review variants use captured panel ownership and close affordance, without changing proof or family', () => {
  const make = ({ workspace = false, close = '', closePanel = 'p1', shortcut = '', closeStatus = 'painted' } = {}) => {
    const doc = domCapture(`<div><div role="tablist" id="list" ${shortcut}>
      <button role="tab" id="t1" aria-controls="${closePanel}" aria-selected="true">Alpha${close}</button>
      <button role="tab" id="t2" aria-controls="p2" aria-selected="false">Beta</button>
      </div><div role="tabpanel" id="p1" aria-labelledby="t1" ${workspace ? 'data-canvas-tab-id="a"' : ''}></div>
      <div role="tabpanel" id="p2" aria-labelledby="t2" style="display:none" ${workspace ? 'data-canvas-tab-id="b"' : ''}></div></div>`);
    const observation = visual('tabs-navigation', {
      ...doc.attest('list', strip),
      identifyingRegions: { 'tab-strip': {
        status: 'recorded', selectedLabel: 'Alpha',
        strip: doc.attest('list', strip), selected: doc.attest('t1', tab),
      } },
    });
    observation.source.domRef = doc.ref;
    observation.source.runtime = {
      component: 'Tabs', adapter: 'component-v1', role: 'tablist',
      nativeSemantics: { tag: 'div' }, props: { variant: 'outline' },
    };
    const candidate = {
      patterns: [{ visualEvidence: { assets: [observation] } }],
      contextCoverage: { atomicCheckpoints: [{
        ...checkpoint, imageSha256: observation.sha256, inventory: {
          version: 1,
          controls: close ? [{
            kind: 'close', status: closeStatus, label: 'Schließen',
            nodeIdentityHash: doc.attest('close', tab).semanticFacts.nodeIdentityHash,
          }] : [],
        },
      }] },
    };
    const before = structuredClone(candidate);
    const payload = (html) => {
      const current = createUiPatternReviewPayloadCandidate(candidate, { resolveDomSnapshot: () => html })
        .patterns[0].visualEvidence.assets[0];
      assert.equal(current.reviewProof.mode, 'element-observation');
      assert.equal(current.source.semanticPatternId, observation.source.semanticPatternId);
      assert.deepEqual(candidate, before);
      return current.reviewVariant.key;
    };
    return { html: doc.html, payload };
  };
  const close = '<span id="close" role="button" aria-label="Schließen"></span>';
  for (const [options, expected] of [
    [{ workspace: true, close }, 'workspace-tabs'],
    [{}, 'section-tabs'],
    [{ workspace: true }, 'unverified-tabs'],
    [{ workspace: true, close, closeStatus: 'clipped' }, 'unverified-tabs'],
    [{ close }, 'unverified-tabs'],
    [{ closePanel: 'not-here' }, 'unverified-tabs'],
    [{ shortcut: 'aria-keyshortcuts="Delete"' }, 'unverified-tabs'],
  ]) {
    const { html, payload } = make(options);
    assert.equal(payload(html), expected);
    assert.equal(payload(`${html} `), 'unverified-tabs');
  }
});

test('Inline action review groups require recorded control semantics or a pack-bound command annotation', () => {
  const manifest = 'c'.repeat(64);
  const check = ({ markup, tag = 'button', annotation, changedDom = false, contextOnly = false }, expected) => {
    const doc = domCapture(markup);
    const observation = visual('inline-action', doc.attest('action', container));
    if (contextOnly) observation.evidenceMode = 'checkpoint-context';
    observation.source.domRef = doc.ref;
    observation.source.runtime = { component: 'Button', nativeSemantics: { tag } };
    const candidate = {
      visualManifest: { sha256: `sha256:${manifest}` },
      patterns: [{ visualEvidence: { assets: [observation] } }],
    };
    const before = structuredClone(candidate);
    const payload = createUiPatternReviewPayloadCandidate(candidate, {
      resolveDomSnapshot: () => doc.html + (changedDom ? ' ' : ''),
      commandObservations: annotation ? [`one@${annotation}`] : [],
    });
    const { reviewVariant, reviewDisclosure, reviewProof, semanticAdvisories, ...saved } =
      payload.patterns[0].visualEvidence.assets[0];
    assert.equal(reviewVariant?.label, expected);
    assert.equal(reviewProof.mode, observation.evidenceMode);
    assert.deepEqual(saved, observation);
    assert.deepEqual(candidate, before);
    return reviewDisclosure;
  };
  const plain = '<button id="action" type="button">Edit</button>';
  check({ markup: plain, annotation: manifest }, 'Commands');
  check({ markup: plain }, 'Behavior not established');
  check({ markup: plain, annotation: '0'.repeat(64) }, 'Behavior not established');
  check({ markup: plain, annotation: manifest, changedDom: true }, 'Behavior not established');
  check({ markup: plain, annotation: manifest, contextOnly: true }, undefined);
  check({ markup: '<a id="action" href="/edit">Edit</a>', tag: 'a', annotation: manifest }, 'Behavior not established');
  check({ markup: '<button id="action">Details ▾</button>' }, 'Behavior not established');
  const collapsed = check({
    markup: '<button id="action" aria-expanded="false" aria-controls="panel">Localized label</button>',
    annotation: manifest,
  }, 'Expand/collapse');
  assert.deepEqual(collapsed, { state: 'Collapsed', target: null, targetId: 'panel' });
  const expanded = check({
    markup: '<button id="action" aria-expanded="true" aria-controls="panel">Any label</button><section id="panel"></section>',
  }, 'Expand/collapse');
  assert.equal(expanded.state, 'Expanded');
  for (const markup of [
    '<button id="action" aria-expanded="true" aria-controls="absent">Close</button>',
    '<button id="action" aria-expanded="false">Details</button>',
    '<button id="action" aria-expanded="false" aria-controls="popup" aria-haspopup="menu">Details</button>',
    '<button id="action" aria-expanded="false" aria-controls="action">Details</button>',
    '<button id="action" aria-expanded="false" aria-controls="modal">Details</button><dialog id="modal"></dialog>',
  ]) check({ markup, annotation: manifest }, 'Behavior not established');
});

test('Secondary treatment separates declared popup behavior from unverified usage without changing proof', () => {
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
  assert.equal(dialog.reviewVariant.key, 'secondary-dialog-trigger');
  assert.equal(menu.reviewVariant.key, 'secondary-menu-trigger');
  assert.match(dialog.semanticAdvisories[0].diagnostic, /Declared popup: dialog.*do not.*prove secondary-action usage/);
  assert.deepEqual(absent.semanticAdvisories, []);
  assert.deepEqual(notButton.semanticAdvisories, []);
  assert.equal(dialog.reviewProof.mode, 'element-observation');
  assert.equal(dialog.source.associationDiagnostic, undefined);
  assert.deepEqual(current, before);
});

test('Secondary treatment keeps task-surface and ambiguous sightings separate, without label or route inference', () => {
  const doc = domCapture(`
    <div role="dialog"><div><button id="modal">One</button><button>Other</button></div></div>
    <table><tbody><tr><td colspan="3"><table><tbody><tr><td>
      <button id="row">One</button><button>Other</button>
    </td></tr></tbody></table><div><button id="editor">One</button><button>Other</button></div>
    </td></tr></tbody></table>
    <div><button id="outside">One</button><button>Other</button></div>`);
  const assets = ['modal', 'row', 'editor', 'outside'].map((id) => {
    const asset = visual('secondary-action', doc.attest(id, container));
    asset.id = id;
    asset.source.domRef = doc.ref;
    asset.source.runtime = { component: 'Button', nativeSemantics: { tag: 'button' } };
    return asset;
  });
  const candidate = { patterns: [{ visualEvidence: { assets } }] };
  const before = structuredClone(candidate);
  const groups = (resolveDomSnapshot) => createUiPatternReviewPayloadCandidate(candidate, { resolveDomSnapshot })
    .patterns[0].visualEvidence.assets.map(({ reviewVariant, reviewProof, semanticAdvisories, ...record }) => {
      assert.equal(reviewProof.mode, 'element-observation');
      assert.deepEqual(record, assets.find(({ id }) => id === record.id));
      return reviewVariant.key;
    });
  assert.deepEqual(groups(() => doc.html), [
    'secondary-surface-action', 'secondary-unverified-usage',
    'secondary-surface-action', 'secondary-unverified-usage',
  ]);
  assert.deepEqual(groups(() => `${doc.html} `), Array(4).fill('secondary-unverified-usage'));
  assert.deepEqual(candidate, before);
});

test('Secondary report trigger links only reciprocal, unique bound menu evidence and exact journey repeats', () => {
  const trigger = (attrs = '') => `<button id="trigger" aria-haspopup="menu" ${attrs}>Neutral</button>`;
  const open = domCapture(`${trigger('aria-controls="popup" aria-expanded="true"')}
    <div id="popup" role="menu" aria-labelledby="trigger"><button role="menuitem">Item</button></div>
    <button id="other" aria-haspopup="menu">Neutral</button>`);
  const closed = domCapture(trigger('aria-expanded="false"'));
  const button = (doc, id, fields = {}, node = 'trigger') => {
    const asset = visual('secondary-action', doc.attest(node, container));
    asset.id = id;
    Object.assign(asset.source, {
      domRef: doc.ref, runtime: { component: 'Button', nativeSemantics: { tag: 'button' } },
      ...fields,
    });
    return asset;
  };
  const assets = [
    button(open, 'open'),
    button(closed, 'closed', { step: '2', checkpoint: 'next' }),
    button(closed, 'other-journey', { journeyId: 'other' }),
    button(open, 'other-trigger', {}, 'other'),
  ];
  const record = visual('report-data-menu', {
    ...open.attest('popup', container), identityStable: false, outcome: 'rejected',
  });
  Object.assign(record, { id: 'report-context', evidenceMode: 'checkpoint-context' });
  Object.assign(record.source, {
    domRef: open.ref, runtime: { role: 'menu', nativeSemantics: { tag: 'div' }, accessibility: { labelledBy: 'trigger' } },
  });
  const candidate = { patterns: [
    { id: 'ui-pattern.semantic.secondary-action', visualEvidence: { assets } },
    { id: 'ui-pattern.semantic.report-data-menu', name: 'Report and data menu', visualEvidence: { assets: [record] } },
  ] };
  const resolveDomSnapshot = (ref) => [open, closed].find(({ ref: docRef }) => docRef.sha256 === ref.sha256)?.html;
  const project = (input = candidate, resolve = resolveDomSnapshot, verifySupportingCapture = () => true) => {
    const { patterns: [secondary, report] } = createUiPatternReviewPayloadCandidate(input, {
      resolveDomSnapshot: resolve, verifySupportingCapture,
    });
    for (const asset of report.visualEvidence.assets) {
      assert.equal(asset.reviewProof.mode, 'checkpoint-context');
    }
    return secondary.visualEvidence.assets.map((asset) =>
      asset.semanticAdvisories[0]?.relatedPattern?.observationId ?? null);
  };
  assert.deepEqual(project(), ['report-context', 'report-context', null, null]);
  assert.deepEqual(project(candidate, resolveDomSnapshot, null), [null, null, null, null]);
  assert.deepEqual(project(candidate, resolveDomSnapshot, ({ id }) => id !== 'report-context'), [null, null, null, null]);
  assert.deepEqual(project(candidate, resolveDomSnapshot, ({ id }) => id !== 'closed'), ['report-context', null, null, null]);
  assert.deepEqual(project(candidate, (ref) => `${resolveDomSnapshot(ref)} `), [null, null, null, null]);
  const duplicate = structuredClone(candidate);
  duplicate.patterns[1].visualEvidence.assets.push({ ...record, id: 'another-menu' });
  assert.deepEqual(project(duplicate), [null, null, null, null]);
  const differentCheckpoint = structuredClone(candidate);
  differentCheckpoint.patterns[1].visualEvidence.assets[0].source.checkpoint = 'elsewhere';
  assert.deepEqual(project(differentCheckpoint), [null, null, null, null]);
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

test('Concrete Tabs are independently writable and retain earlier combined decisions as history', () => {
  const key = (name) => `ui-pattern.semantic.${name}`;
  const legacyId = key('tabs-navigation');
  const sectionId = key('section-tabs');
  const workspaceId = key('workspace-tabs');
  const base = createUiPatternCandidate({
    scan: {
      files: ['src/Example.tsx'], occurrences: [],
      componentUsages: ['Tabs', 'Title'].map((component) => ({
        component, props: {}, file: 'src/Example.tsx', line: 1, column: 1,
      })),
    },
    config: { patterns: { components: { module: 'example-ui' }, semantic: { profile: 'design-system-v1' } } },
    baseline: { debt: {} }, source: {},
  });
  const rawId = base.implementationVariants.find(({ matcher }) => matcher.component === 'Tabs').id;
  const cases = [
    { id: 'fixed', ids: ['one', 'two'], close: false },
    { id: 'workspace', ids: ['three', 'four'], close: true, useCaseId: 'workspace-work' },
    { id: 'ambiguous', ids: ['five', 'six'], close: true, omitInventory: true, useCaseId: 'ambiguous-case' },
    { id: 'not-attested', ids: ['seven', 'eight'], close: false, contextOnly: true },
    { id: 'dom-missing', ids: ['nine', 'ten'], close: false, missingDom: true },
  ];
  const domByPath = new Map();
  const assets = [];
  const atomicCheckpoints = [];
  for (const { id, ids: [first, second], close, omitInventory, contextOnly, missingDom, useCaseId = 'inspect' } of cases) {
    const doc = domCapture(`<div><div role="tablist" id="list">
      <button role="tab" id="${first}" aria-controls="p1" aria-selected="true">Same tab caption${close ? '<span role="button" id="close" aria-label="×"></span>' : ''}</button>
      <button role="tab" id="${second}" aria-controls="p2">Same other caption</button></div>
      <div role="tabpanel" id="p1" aria-labelledby="${first}" ${close ? 'data-canvas-tab-id="a"' : ''}></div>
      <div role="tabpanel" id="p2" aria-labelledby="${second}" ${close ? 'data-canvas-tab-id="b"' : ''}></div></div>`);
    const observation = visual('tabs-navigation', {
      ...doc.attest('list', strip),
      identifyingRegions: { 'tab-strip': {
        status: 'recorded', selectedLabel: 'Same tab caption',
        strip: doc.attest('list', strip), selected: doc.attest(first, tab),
      } },
    });
    const domPath = `evidence/${id}.html`;
    if (!missingDom) domByPath.set(domPath, doc.html);
    assets.push({
      ...observation, id, alt: 'Tab observation', state: 'journey-visible', variantLabel: 'Tabs',
      path: 'evidence/checkpoint.png', mediaType: 'image/png',
      evidenceMode: contextOnly ? 'checkpoint-context' : 'element-observation',
      source: {
        ...observation.source, checkpoint: id, useCaseId,
        semanticClassification: 'classified', semanticReason: 'Observed Tabs component.',
        patternVariantId: rawId, domRef: { ...doc.ref, path: domPath },
        elementFingerprint: sha256(id).slice(0, 24),
        runtime: { component: 'Tabs', adapter: 'test-v1', role: 'tablist', nativeSemantics: { tag: 'div' } },
      },
    });
    atomicCheckpoints.push({
      ...checkpoint, checkpoint: id, useCaseId, imageSha256: observation.sha256, inventory: {
        version: 1, controls: close && !omitInventory ? [{
          kind: 'close', status: 'painted', label: '×',
          nodeIdentityHash: doc.attest('close', tab).semanticFacts.nodeIdentityHash,
        }] : [],
      },
    });
  }
  const manifest = createUiPatternVisualManifest({
    source: {},
    patterns: [{ patternId: rawId, status: 'available', reason: null, assets }],
    journeyCoverage: { version: 1, journeys: [], atomicCheckpoints },
  });
  const archived = structuredClone(manifest);
  const binding = {
    path: 'evidence/manifest.json', sha256: `sha256:${'b'.repeat(64)}`,
    resolveDomSnapshot: ({ path }) => domByPath.get(path),
  };
  const previous = applyUiPatternVisualManifest(base, manifest, binding);
  const candidate = applyUiPatternVisualManifest(base, manifest, { ...binding, tabPatternModelVersion: 1 });
  assert.deepEqual(applyUiPatternVisualManifest(candidate, manifest, binding), candidate, 'exact reattachment reproduces the model');
  assert.deepEqual(manifest, archived);
  const find = (value, id) => value.patterns.find((pattern) => pattern.id === id);
  const history = find(candidate, legacyId);
  assert.deepEqual(history.visualEvidence.assets, find(previous, legacyId).visualEvidence.assets);
  assert.deepEqual(history.visualEvidence.unclassifiedObservationIds, ['ambiguous', 'not-attested', 'dom-missing']);
  const presented = createUiPatternReviewPayloadCandidate(candidate);
  assert.deepEqual(find(presented, legacyId).unclassifiedFamilyEvidence.map(({ reviewProof }) => reviewProof.mode),
    ['checkpoint-context', 'checkpoint-context', 'checkpoint-context']);
  assert.deepEqual(candidate.implementationVariants, previous.implementationVariants);
  assert.deepEqual(find(candidate, key('heading-hierarchy')), find(previous, key('heading-hierarchy')));
  const concrete = [find(candidate, sectionId), find(candidate, workspaceId)];
  assert.ok(concrete.every(({ status, patternFamily }) => status === 'candidate' && patternFamily === 'tabs'));
  assert.notDeepEqual(concrete[0].whenToUse, concrete[1].whenToUse);
  for (const [pattern, expected] of concrete.map((pattern, i) => [pattern, assets[i]])) {
    assert.equal(pattern.visualEvidence.assets.length, 1);
    const [asset] = pattern.visualEvidence.assets;
    assert.deepEqual({ ...asset, source: expected.source }, expected);
    assert.deepEqual(asset.source.semanticTaxonomyMigration.fromSemanticPatternId, legacyId);
    assert.equal(uiPatternObservationSnapshot(asset).semanticPatternId, pattern.id);
  }
  const late = emptyUiPatternReview('ux-guard/ui-pattern-candidate.json', previous.canonicalHash);
  late.revision = 10;
  late.decisions[legacyId] = { status: 'approved', rationale: 'Late combined decision.', allowedContexts: ['Prior scope'] };
  const snapshot = Object.fromEntries(assets.filter(({ evidenceMode }) => evidenceMode === 'element-observation')
    .map((asset) => [asset.id, uiPatternObservationSnapshot(asset)]));
  late.evidenceReviews[legacyId] = {
    snapshot, familyDefault: { disposition: 'correct', rationale: 'Combined default note.' }, variantDefaults: {},
    observationOverrides: { fixed: { disposition: 'correct', rationale: 'Late sighting note.', expected: snapshot.fixed } },
  };
  const saved = finalizeUiPatternReview(late, previous);
  const migrated = migrateUiPatternReview(saved, previous, candidate);
  assert.equal(migrated.revision, 10);
  assert.deepEqual(migrated.decisions, saved.decisions);
  assert.deepEqual(migrated.evidenceReviews, saved.evidenceReviews);
  assert.deepEqual(migrated.migration.supersededSemanticDecisions, [legacyId]);
  assert.notEqual(migrated.candidate.canonicalHash, saved.candidate.canonicalHash);
  const inspectCase = { id: 'inspect', title: 'Inspect' };
  const workspaceCase = { id: 'workspace-work', title: 'Workspace work' };
  const ambiguousCase = { id: 'ambiguous-case', title: 'Ambiguous capture only' };
  const pending = uiPatternUseCaseRelevance(candidate, { review: migrated, approvedUseCases: [inspectCase] }).byPattern;
  assert.equal(pending[sectionId].status, 'seen');
  assert.deepEqual(pending[sectionId].observations.map(({ assetId, useCaseTitle }) => [assetId, useCaseTitle]),
    [['fixed', 'Inspect']]);
  assert.equal(pending[sectionId].allObservations[0].evidenceStatus, 'unreviewed');
  assert.equal(pending[sectionId].evidenceReview.observations[0].effective, false, 'Seen does not accept evidence');
  assert.equal(pending[workspaceId].status, 'not-seen');
  const ambiguous = uiPatternUseCaseRelevance(candidate, { review: migrated, approvedUseCases: [ambiguousCase] }).byPattern;
  assert.equal(ambiguous[legacyId].status, 'seen', 'Earlier combined proof still belongs to the old record');
  assert.equal(ambiguous[sectionId].status, 'not-seen');
  assert.equal(ambiguous[workspaceId].status, 'not-seen');

  const [fixedAsset] = concrete[0].visualEvidence.assets;
  const ownProof = uiPatternObservationSnapshot(fixedAsset);
  const rejected = structuredClone(migrated);
  rejected.evidenceReviews[sectionId] = {
    snapshot: { fixed: ownProof },
    familyDefault: null, variantDefaults: {},
    observationOverrides: { fixed: { disposition: 'not-enough-evidence', rationale: 'Owner excluded this sighting.', expected: ownProof } },
  };
  const rejectedReview = finalizeUiPatternReview(rejected, candidate);
  const excluded = uiPatternUseCaseRelevance(candidate, { review: rejectedReview, approvedUseCases: [inspectCase] }).byPattern;
  assert.equal(excluded[sectionId].status, 'not-seen');
  assert.match(excluded[sectionId].reason, /explicitly excluded/);
  assert.equal(excluded[sectionId].allObservations[0].evidenceStatus, 'not-enough-evidence');

  migrated.decisions[sectionId] = { status: 'approved', rationale: 'Fixed only', allowedContexts: [] };
  assert.throws(() => finalizeUiPatternReview(migrated, candidate), /approval has .* unresolved/);
  migrated.evidenceReviews[sectionId] = {
    snapshot: { fixed: ownProof },
    familyDefault: { disposition: 'correct', rationale: null }, variantDefaults: {}, observationOverrides: {},
  };
  const approved = finalizeUiPatternReview(migrated, candidate);
  const evaluated = evaluateUiPatternReview(candidate, approved);
  assert.equal(find(evaluated, sectionId).status, 'approved');
  assert.equal(find(evaluated, workspaceId).status, 'candidate');
  const relevance = uiPatternUseCaseRelevance(candidate, {
    review: approved, approvedUseCases: [inspectCase, workspaceCase],
  });
  assert.equal(relevance.byPattern[sectionId].allObservations[0].semanticPatternId, sectionId);
  assert.equal(relevance.byPattern[workspaceId].allObservations[0].semanticPatternId, workspaceId);
  assert.equal(relevance.byPattern[workspaceId].status, 'seen');
  assert.deepEqual(migrateUiPatternReview(approved, candidate, candidate).decisions, approved.decisions);
});

test('Concrete Inline patterns keep behavior, unknown evidence, and legacy decisions independent', () => {
  const key = (name) => `ui-pattern.semantic.${name}`;
  const legacyId = key('inline-action');
  const commandId = key('inline-command');
  const disclosureId = key('inline-disclosure');
  const base = createUiPatternCandidate({
    scan: {
      files: ['src/Example.tsx'], occurrences: [],
      componentUsages: [{ component: 'Button', props: { variant: 'subtle' }, file: 'src/Example.tsx', line: 1, column: 1 }],
    },
    config: { patterns: { components: { module: 'example-ui' }, semantic: { profile: 'design-system-v1' } } },
    baseline: { debt: {} }, source: {},
  });
  const rawId = base.implementationVariants.find(({ matcher }) => matcher.component === 'Button').id;
  const domByPath = new Map();
  const assets = [
    ['command', '<button id="action">Same caption ▾</button>'],
    ['collapsed', '<button id="action" aria-expanded="false" aria-controls="panel">Same caption ▾</button>'],
    ['expanded', '<button id="action" aria-expanded="true" aria-controls="panel">Same caption ▾</button><section id="panel"></section>'],
    ['unknown', '<button id="action">Same caption ▾</button>'],
    ['menu', '<button id="action" aria-haspopup="menu" aria-expanded="false" aria-controls="panel">Same caption ▾</button>'],
    ['context-only', '<button id="action">Same caption ▾</button>'],
  ].map(([id, html]) => {
    const doc = domCapture(html);
    const observation = visual('inline-action', doc.attest('action', container));
    const domPath = `evidence/${id}.html`;
    domByPath.set(domPath, doc.html);
    return {
      ...observation, id, alt: 'Button observation', state: 'journey-visible', variantLabel: 'Button',
      path: 'evidence/checkpoint.png', mediaType: 'image/png',
      evidenceMode: id === 'context-only' ? 'checkpoint-context' : 'element-observation',
      source: {
        ...observation.source, checkpoint: id,
        semanticClassification: 'classified', semanticReason: 'Observed subtle Button.',
        patternVariantId: rawId, domRef: { ...doc.ref, path: domPath },
        elementFingerprint: sha256(id).slice(0, 24),
        runtime: { component: 'Button', props: { variant: 'subtle' }, adapter: 'test-v1', nativeSemantics: { tag: 'button' } },
      },
    };
  });
  const manifest = createUiPatternVisualManifest({
    source: {}, patterns: [{ patternId: rawId, status: 'available', reason: null, assets }],
  });
  const archived = structuredClone(manifest);
  const digest = 'b'.repeat(64);
  const binding = {
    path: 'evidence/manifest.json', sha256: `sha256:${digest}`,
    resolveDomSnapshot: ({ path }) => domByPath.get(path),
  };
  const previous = applyUiPatternVisualManifest(base, manifest, binding);
  const options = { ...binding, inlinePatternModelVersion: 1, inlineCommandObservations: [`command@${digest}`] };
  for (const [annotation, reason] of [
    [`command@${'0'.repeat(64)}`, /unbound Inline command annotations/],
    [`menu@${digest}`, /does not bind qualified command evidence/],
    [`context-only@${digest}`, /does not bind qualified command evidence/],
  ]) {
    assert.throws(() => applyUiPatternVisualManifest(base, manifest, { ...options, inlineCommandObservations: [annotation] }), reason);
  }
  const candidate = applyUiPatternVisualManifest(base, manifest, options);
  assert.deepEqual(applyUiPatternVisualManifest(candidate, manifest, binding), candidate, 'bound annotation survives reattachment');
  assert.deepEqual(manifest, archived);
  const find = (value, id) => value.patterns.find((pattern) => pattern.id === id);
  const history = find(candidate, legacyId);
  assert.deepEqual(history.visualEvidence.assets, find(previous, legacyId).visualEvidence.assets);
  assert.deepEqual(history.visualEvidence.unclassifiedObservationIds, ['unknown', 'menu', 'context-only']);
  const command = find(candidate, commandId);
  const expand = find(candidate, disclosureId);
  assert.deepEqual(command.visualEvidence.assets.map(({ id }) => id), ['command']);
  assert.deepEqual(expand.visualEvidence.assets.map(({ id }) => id), ['collapsed', 'expanded']);
  assert.deepEqual(command.canonicalImplementation, expand.canonicalImplementation, 'same primitive and style is not proof of the same intent');
  assert.notDeepEqual(command.whenToUse, expand.whenToUse);
  const nextPack = applyUiPatternVisualManifest(candidate, manifest, { ...binding, sha256: `sha256:${'c'.repeat(64)}` });
  assert.deepEqual(nextPack.visualManifest.inlineCommandObservations, []);
  assert.equal(find(nextPack, commandId).visualEvidence.assets.length, 0, 'old command annotations do not carry to a different manifest');
  const presentation = createUiPatternReviewPayloadCandidate(candidate, binding);
  assert.deepEqual(find(presentation, disclosureId).visualEvidence.assets.map(({ reviewDisclosure }) => reviewDisclosure.state), ['Collapsed', 'Expanded']);
  assert.ok(find(presentation, legacyId).unclassifiedFamilyEvidence.every(({ reviewProof }) => reviewProof.mode === 'checkpoint-context'));

  const late = emptyUiPatternReview('ux-guard/ui-pattern-candidate.json', previous.canonicalHash);
  late.decisions[legacyId] = { status: 'approved', rationale: 'Earlier broad decision.', allowedContexts: ['Prior scope'] };
  const snapshot = Object.fromEntries(assets.filter(({ evidenceMode }) => evidenceMode === 'element-observation')
    .map((asset) => [asset.id, uiPatternObservationSnapshot(asset)]));
  late.evidenceReviews[legacyId] = {
    snapshot, familyDefault: { disposition: 'correct', rationale: 'Earlier broad default.' }, variantDefaults: {},
    observationOverrides: { unknown: { disposition: 'misclassified', rationale: 'Not established.', expected: snapshot.unknown } },
  };
  const saved = finalizeUiPatternReview(late, previous);
  const migrated = migrateUiPatternReview(saved, previous, candidate);
  assert.deepEqual(migrated.decisions, saved.decisions);
  assert.deepEqual(migrated.evidenceReviews, saved.evidenceReviews);
  migrated.decisions[commandId] = { status: 'approved', rationale: 'Command only.', allowedContexts: [] };
  assert.throws(() => finalizeUiPatternReview(migrated, candidate), /approval has .* unresolved/);
  migrated.evidenceReviews[commandId] = {
    snapshot: { command: uiPatternObservationSnapshot(command.visualEvidence.assets[0]) },
    familyDefault: { disposition: 'correct', rationale: null }, variantDefaults: {}, observationOverrides: {},
  };
  const approved = finalizeUiPatternReview(migrated, candidate);
  const evaluated = evaluateUiPatternReview(candidate, approved);
  assert.equal(find(evaluated, commandId).status, 'approved');
  assert.equal(find(evaluated, disclosureId).status, 'candidate');
  assert.equal(approved.evidenceReviews[disclosureId], undefined);
  assert.deepEqual(approved.evidenceReviews[legacyId], saved.evidenceReviews[legacyId]);
});

test('Text entry splits only qualified controls and does not inherit the combined decision', () => {
  const base = createUiPatternCandidate({
    scan: {
      files: ['src/Example.tsx'], occurrences: [],
      componentUsages: ['TextInput', 'Textarea', 'NativeInput'].map((component) => ({
        component, props: {}, file: 'src/Example.tsx', line: 1, column: 1,
      })),
    },
    config: { patterns: { components: { module: 'example-ui' }, semantic: { profile: 'design-system-v1' } } },
    baseline: { debt: {} }, source: {},
  });
  const cases = [
    ['explicit-search', '<input id="target" type="search">', 'TextInput', 'input'],
    ['source-search', '<div id="target"><input placeholder="Find"></div>', 'TextInput', 'div'],
    ['placeholder-only', '<div id="target"><input placeholder="Search resources"></div>', 'TextInput', 'div'],
    ['labelled-field', '<form><div id="target"><label for="field">Name</label><input id="field"></div></form>', 'TextInput', 'div'],
    ['wrapped-field', '<label>Capacity <input id="target" required></label>', 'NativeInput', 'input'],
    ['description', '<section role="dialog"><div id="target"><label for="field">Description</label><textarea id="field"></textarea></div></section>', 'Textarea', 'div'],
    ['composer', '<div id="target"><textarea placeholder="Message"></textarea></div>', 'Textarea', 'div'],
    ['radio', '<label>Choice <input id="target" type="radio"></label>', 'NativeInput', 'input'],
    ['unavailable', '<input id="target" type="search">', 'TextInput', 'input'],
  ];
  const domByPath = new Map();
  const get = (value, id) => value.patterns.find((pattern) => pattern.id === id);
  const assets = cases.map(([id, html, component, tag]) => {
    const doc = domCapture(html);
    const path = `evidence/${id}.html`;
    if (id !== 'unavailable') domByPath.set(path, doc.html);
    const asset = visual('text-entry-field', doc.attest('target', container));
    const raw = base.implementationVariants.find(({ matcher }) => matcher.component === component);
    return {
      ...asset, id, alt: 'Captured element', state: 'journey-visible', variantLabel: component,
      path: 'evidence/checkpoint.png', mediaType: 'image/png',
      source: {
        ...asset.source, checkpoint: id,
        semanticClassification: 'classified', semanticReason: 'Observed control.',
        patternVariantId: raw.id, domRef: { ...doc.ref, path },
        elementFingerprint: sha256(id).slice(0, 24),
        runtime: { component, adapter: 'test-v1', role: null, nativeSemantics: { tag } },
      },
    };
  });
  const manifest = createUiPatternVisualManifest({
    source: {},
    patterns: [{ patternId: TEXT_ENTRY_PATTERN, status: 'available', reason: null, assets }],
  });
  const before = structuredClone(manifest);
  const hash = 'b'.repeat(64);
  const binding = {
    path: 'evidence/manifest.json', sha256: `sha256:${hash}`,
    resolveDomSnapshot: ({ path }) => domByPath.get(path),
  };
  const legacy = applyUiPatternVisualManifest(base, manifest, binding);
  const split = applyUiPatternVisualManifest(legacy, manifest, {
    ...binding, textEntryModelVersion: 1, textEntrySearchObservations: [`source-search@${hash}`],
  });
  assert.deepEqual(manifest, before);
  assert.deepEqual(applyUiPatternVisualManifest(split, manifest, binding), split);
  assert.throws(() => applyUiPatternVisualManifest(split, manifest, {
    ...binding, textEntrySearchObservations: [`source-search@${'c'.repeat(64)}`],
  }), /exact evidence manifest/);
  assert.throws(() => applyUiPatternVisualManifest(split, manifest, {
    ...binding, textEntrySearchObservations: [`unavailable@${hash}`],
  }), /does not identify a qualified input/);
  assert.deepEqual(get(split, TEXT_ENTRY_PATTERN).visualEvidence.assets, get(legacy, TEXT_ENTRY_PATTERN).visualEvidence.assets);
  const assetsOf = (id) => get(split, id).visualEvidence.assets.map((a) => a.id);
  assert.deepEqual(assetsOf(TEXT_ENTRY_IDS.search), ['explicit-search', 'source-search']);
  assert.deepEqual(assetsOf(TEXT_ENTRY_IDS.single), ['labelled-field', 'wrapped-field']);
  assert.deepEqual(assetsOf(TEXT_ENTRY_IDS.multiline), ['description']);
  const view = get(createUiPatternReviewPayloadCandidate(split), TEXT_ENTRY_PATTERN);
  assert.deepEqual(view.unclassifiedFamilyEvidence.map(({ id }) => id), ['placeholder-only', 'composer', 'radio', 'unavailable']);
  assert.ok(view.unclassifiedFamilyEvidence.every(({ reviewProof }) => reviewProof.mode === 'checkpoint-context'));

  const draft = emptyUiPatternReview('ux-guard/ui-pattern-candidate.json', legacy.canonicalHash);
  draft.decisions[TEXT_ENTRY_PATTERN] = { status: 'approved', rationale: 'Previously accepted combined.', allowedContexts: [] };
  const previous = prepareUiPatternReviewDraft(draft, legacy);
  const review = migrateUiPatternReview(previous, legacy, split);
  assert.deepEqual(review.decisions, previous.decisions);
  assert.deepEqual(review.evidenceReviews, previous.evidenceReviews);
  assert.ok(Object.values(TEXT_ENTRY_IDS).every((id) => !review.decisions[id]));
  review.decisions[TEXT_ENTRY_IDS.search] = { status: 'approved', rationale: null, allowedContexts: [] };
  assert.throws(() => finalizeUiPatternReview(review, split), /approval has 2 unresolved/);
  review.evidenceReviews[TEXT_ENTRY_IDS.search] = {
    snapshot: Object.fromEntries(get(split, TEXT_ENTRY_IDS.search).visualEvidence.assets
      .map((asset) => [asset.id, uiPatternObservationSnapshot(asset)])),
    familyDefault: { disposition: 'correct', rationale: null }, variantDefaults: {}, observationOverrides: {},
  };
  assert.deepEqual(finalizeUiPatternReview(review, split).decisions, review.decisions);
});

test('Badge matcher repairs only proved links and leaves the saved observation identity intact', () => {
  const badgeId = 'ui-pattern.semantic.status-badge';
  const base = createUiPatternCandidate({
    scan: {
      files: ['src/Example.tsx'], occurrences: [],
      componentUsages: [
        { color: 'red', size: 'sm', variant: 'light' },
        { color: 'green', size: 'sm' },
        { color: 'green', variant: 'light' },
        { color: 'dynamic', variant: 'light' },
      ].map((props, i) => ({ component: 'Badge', props, file: 'src/Example.tsx', line: i + 1, column: 1 })),
    },
    config: { patterns: { components: { module: 'example-ui' }, semantic: { profile: 'design-system-v1' } } },
    baseline: { debt: {} }, source: {},
  });
  const docByPath = new Map();
  const make = (id, color, size, { fg = color, dom = true, eligible = true, diagnostic } = {}) => {
    const doc = domCapture(`<div id="target" class="fixtureui-Badge-root" data-variant="light"
      ${size ? `data-size="${size}"` : ''}
      style="--badge-bg: var(--fixtureui-color-${color}-light); --badge-color: var(--fixtureui-color-${fg}-light-color)">Observed</div>`);
    const path = `evidence/${id}.html`;
    if (dom) docByPath.set(path, doc.html);
    const asset = visual('status-badge', doc.attest('target', container));
    return {
      ...asset, id, alt: 'Captured Badge', state: 'journey-visible', variantLabel: 'Badge',
      path: 'evidence/checkpoint.png', mediaType: 'image/png',
      evidenceMode: eligible ? 'element-observation' : 'checkpoint-context',
      source: {
        ...asset.source, checkpoint: id,
        semanticClassification: 'classified', semanticReason: 'Observed Badge.',
        patternVariantId: null, associationMode: 'runtime-semantic-direct',
        ...(diagnostic ? { associationDiagnostic: diagnostic } : {}),
        domRef: { ...doc.ref, path }, elementFingerprint: sha256(id).slice(0, 24),
        runtime: { component: 'Badge', adapter: 'fixtureui-v1', role: null, nativeSemantics: { tag: 'div' },
          props: { color: null, size, variant: 'light' }, accessibility: { text: 'Observed' } },
      },
    };
  };
  const assets = [
    make('literal', 'red', 'sm'), make('ambiguous', 'green', 'sm'),
    make('source-only', 'teal', null), make('unknown', 'grape', null),
    make('contradictory', 'red', 'sm', { fg: 'green' }),
    make('wrong-diagnostic', 'red', 'sm', { diagnostic: 'A separate proof problem.' }),
    make('missing-dom', 'red', 'sm', { dom: false }),
    make('context', 'red', 'sm', { eligible: false }),
  ];
  const pack = createUiPatternVisualManifest({
    source: {}, patterns: [{ patternId: badgeId, status: 'available', reason: null, assets }],
  });
  const original = structuredClone(pack);
  const hash = 'a'.repeat(64);
  const binding = {
    path: 'evidence/manifest.json', sha256: `sha256:${hash}`,
    resolveDomSnapshot: ({ path }) => docByPath.get(path),
  };
  const get = (c, id) => c.patterns.find((pattern) => pattern.id === badgeId).visualEvidence.assets.find((asset) => asset.id === id);
  const legacy = applyUiPatternVisualManifest(base, pack, binding);
  const styleOnly = applyUiPatternVisualManifest(legacy, pack, { ...binding, badgeVariantLinkVersion: 1 });
  assert.equal(get(styleOnly, 'literal').source.associationReconciliation.basis, 'captured-badge-style');
  for (const id of assets.slice(1).map(({ id }) => id)) {
    assert.deepEqual(get(styleOnly, id), get(legacy, id));
  }
  const source = base.implementationVariants.find(({ matcher }) => matcher.props.color === 'dynamic');
  const witness = `source-only@${hash}=${source.id}#${source.usages.memberships[0].occurrenceId}`;
  const repaired = applyUiPatternVisualManifest(legacy, pack, {
    ...binding, badgeVariantLinkVersion: 1, badgeSourceVariants: [witness],
  });
  const resolved = get(repaired, 'source-only');
  assert.equal(resolved.source.associationReconciliation.basis, 'capture-bound-dynamic-badge-source');
  assert.equal(resolved.source.associationReconciliation.variantId, source.id);
  assert.ok(!resolved.source.associationDiagnostic);
  assert.deepEqual(uiPatternObservationSnapshot(resolved), uiPatternObservationSnapshot(get(legacy, 'source-only')));
  assert.deepEqual(applyUiPatternVisualManifest(repaired, pack, binding), repaired);
  assert.deepEqual(pack, original);
  assert.throws(() => applyUiPatternVisualManifest(legacy, pack, {
    ...binding, badgeVariantLinkVersion: 1, badgeSourceVariants: [witness.replace(':4:1', ':5:1')],
  }), /qualified, uniquely linked/);

  const review = emptyUiPatternReview('ux-guard/ui-pattern-candidate.json', legacy.canonicalHash);
  const previous = uiPatternObservationSnapshot(get(legacy, 'source-only'));
  review.evidenceReviews[badgeId] = {
    snapshot: { 'source-only': previous },
    familyDefault: null, variantDefaults: {},
    observationOverrides: { 'source-only': { disposition: 'misclassified', rationale: 'Keep exact prior exclusion.', expected: previous } },
  };
  const draft = prepareUiPatternReviewDraft(review, legacy);
  const migrated = migrateUiPatternReview(draft, legacy, repaired);
  const rec = uiPatternEvidenceReconciliation(repaired, migrated, badgeId);
  assert.deepEqual(migrated.evidenceReviews, draft.evidenceReviews);
  assert.equal(rec.observations.find(({ assetId }) => assetId === 'source-only').evidenceStatus, 'misclassified');
  assert.equal(rec.counts.contextOnly, 1);
});
