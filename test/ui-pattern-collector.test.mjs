import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  UI_PATTERN_CONTEXT_ENVELOPE_VERSION,
  UI_PATTERN_LEGACY_PAINT_ATTESTATION_VERSION,
  UI_PATTERN_PAINT_ATTESTATION_VERSION,
  UI_PATTERN_PAINT_HIT_TEST_ALGORITHM,
  UI_PATTERN_PAINT_MIN_VISIBLE_FRACTION,
  UI_PATTERN_DESTINATION_LINK_STYLE_PROFILE,
  capturePlaywrightPaintAttestations,
  inspectUiPatternCollectorConformance,
  paintAttestationProof,
  reconcilePaintAttestation,
  sampleBrowserElementPaint,
  validatePaintAttestation,
} from '../lib/ui-pattern-collector.mjs';

function areaHitTest(targetHits = 25, samples = 25) {
  const side = Math.sqrt(samples);
  assert.equal(Number.isInteger(side), true);
  return {
    algorithm: UI_PATTERN_PAINT_HIT_TEST_ALGORITHM,
    columns: side,
    rows: side,
    samples,
    targetHits,
    visibleFraction: targetHits / samples,
    minimumVisibleFraction: UI_PATTERN_PAINT_MIN_VISIBLE_FRACTION,
  };
}

test('destination-link capture pins stable computed radius only to qualified native paint', async () => {
  const linkState = {
    href: '/storage', active: 'true', current: null, disabled: null, focusVisible: false, navIdentity: 'exact nav',
  };
  const atCapture = { ...sample(), nodeIdentity: 'exact link', button: false, hasPopup: null,
    interaction: '[false,false,false,null,null,null,null,null,null]', linkRadius: '4px', linkState };
  const run = async (after = {}, profile = UI_PATTERN_DESTINATION_LINK_STYLE_PROFILE) => {
    let captured = false;
    const locator = { evaluateAll: async (_fn, options) => {
      if (!options.collectDestinationLinkStyle) {
        const { linkState, linkRadius, ...legacy } = atCapture;
        return [legacy];
      }
      return [{ ...atCapture, ...(captured ? after : {}) }];
    } };
    const { attestations } = await capturePlaywrightPaintAttestations({
      targets: [{ id: 'link', locator }], linkStyleProfile: profile ?? undefined,
      capture: async () => { captured = true; return 'checkpoint PNG'; },
    });
    return attestations.link[0];
  };
  const paint = await run();
  assert.deepEqual(paint.linkStyle, { profile: UI_PATTERN_DESTINATION_LINK_STYLE_PROFILE, borderRadius: '4px' });
  assert.equal(paint.linkState.active, 'true');
  assert.equal(paint.linkState.href, '/storage');
  assert.equal(validatePaintAttestation(paint), paint);
  assert.equal((await run({}, null)).linkStyle, undefined);
  for (const change of [
    { linkRadius: '17px' }, { linkState: { ...linkState, active: null } },
    { nodeIdentity: 'role or identity changed' }, { outcome: 'rejected' },
  ]) {
    const result = await run(change);
    assert.equal(result.linkStyle, undefined);
    assert.equal(result.linkState, undefined);
  }
  await assert.rejects(run({}, 'another-profile'), /unsupported destination-link/);
  assert.throws(() => validatePaintAttestation({ ...paint, linkState: undefined }), /exact paint/);
  assert.throws(() => validatePaintAttestation({
    ...paint, linkStyle: { ...paint.linkStyle, borderRadius: 'guessed value' },
  }), /exact paint/);
});

function sample(overrides = {}) {
  return {
    identity: 'form:nth-child(1)>label:nth-child(1)',
    outcome: 'painted',
    reasonCodes: ['painted'],
    rect: { x: 10, y: 20, width: 120, height: 24 },
    visibleRect: { x: 10, y: 20, width: 120, height: 24 },
    viewport: { width: 1440, height: 900 },
    intersectionRatio: 1,
    visibility: {
      checkVisibilitySupported: true,
      checkVisibilityResult: true,
      effectiveOpacity: 1,
      display: 'block',
      visibility: 'visible',
      contentVisibility: 'visible',
    },
    hitTest: areaHitTest(),
    focusRect: { x: 10, y: 22, width: 20, height: 20 },
    focusTarget: {
      outcome: 'validated',
      purpose: 'atomic-control-detail',
      relationship: 'label-associated-control',
      reasonCode: 'atomic-control-identity-validated',
    },
    ...overrides,
  };
}

function envelope(observations, version = UI_PATTERN_CONTEXT_ENVELOPE_VERSION) {
  return {
    kind: 'ux-guard-ui-pattern-context-envelope',
    version,
    checkpoints: [
      {
        screenshot: { sha256: 'a'.repeat(64) },
        dom: { sha256: 'b'.repeat(64) },
      },
    ],
    observations,
  };
}

const candidate = {
  kind: 'ux-guard-ui-pattern-candidate',
  patterns: [],
};

test('paint attestation accepts stable visible paint and retains a focus rectangle', () => {
  const attestation = reconcilePaintAttestation(sample(), sample());
  assert.equal(attestation.outcome, 'painted');
  assert.equal(attestation.identityStable, true);
  assert.equal(attestation.geometryStable, true);
  assert.deepEqual(attestation.focusRect, {
    x: 10,
    y: 22,
    width: 20,
    height: 20,
  });
  assert.equal(paintAttestationProof(attestation).eligible, true);
  assert.equal(validatePaintAttestation(attestation), attestation);
});

test('focus detail is retained only for an attested atomic control identity', () => {
  const suppressed = reconcilePaintAttestation(
    sample(),
    sample({
      focusTarget: {
        outcome: 'suppressed',
        purpose: null,
        relationship: null,
        reasonCode: 'composite-pattern-descendant',
      },
    }),
  );
  assert.equal(suppressed.outcome, 'painted');
  assert.equal(suppressed.focusRect, undefined);
  assert.equal(suppressed.focusTarget.outcome, 'suppressed');
  assert.equal(
    suppressed.focusTarget.reasonCode,
    'composite-pattern-descendant',
  );

  const invalid = reconcilePaintAttestation(sample(), sample());
  invalid.focusTarget.relationship = 'descendant';
  assert.throws(
    () => validatePaintAttestation(invalid),
    /lacks atomic-control identity/,
  );
});

test('paint attestation rejects geometry or identity changes around capture', () => {
  const moved = reconcilePaintAttestation(
    sample(),
    sample({ rect: { x: 14, y: 20, width: 120, height: 24 } }),
  );
  assert.equal(moved.outcome, 'rejected');
  assert.match(moved.reasonCodes.join(' '), /geometry-changed-during-capture/);

  const replaced = reconcilePaintAttestation(
    sample(),
    sample({ identity: 'form:nth-child(1)>label:nth-child(2)' }),
  );
  assert.equal(replaced.outcome, 'rejected');
  assert.match(replaced.reasonCodes.join(' '), /identity-changed-during-capture/);
});

test('missing and malformed attestation fail closed without throwing in consumers', () => {
  assert.deepEqual(paintAttestationProof(null), {
    eligible: false,
    code: 'attestation-missing',
    diagnostics: [
      'Element paint attestation is missing; legacy evidence is context only.',
    ],
  });
  const invalid = paintAttestationProof({ version: 99 });
  assert.equal(invalid.eligible, false);
  assert.equal(invalid.code, 'attestation-invalid');
});

test('painted outcome requires stable viewport-intersecting hit-test proof', () => {
  const attestation = reconcilePaintAttestation(sample(), sample());
  attestation.hitTest = areaHitTest(0);
  assert.throws(
    () => validatePaintAttestation(attestation),
    /lacks stable visible paint proof/,
  );
});

test('paint proof requires two-thirds unoccluded area-grid coverage', () => {
  const smallEdgeOverlap = reconcilePaintAttestation(
    sample(),
    sample({ hitTest: areaHitTest(24) }),
  );
  assert.equal(smallEdgeOverlap.version, UI_PATTERN_PAINT_ATTESTATION_VERSION);
  assert.equal(paintAttestationProof(smallEdgeOverlap).eligible, true);

  const boundary = reconcilePaintAttestation(
    sample(),
    sample({ hitTest: areaHitTest(6, 9) }),
  );
  assert.equal(paintAttestationProof(boundary).eligible, true);

  const mostlyCovered = reconcilePaintAttestation(
    sample(),
    sample({
      outcome: 'rejected',
      reasonCodes: ['element-mostly-occluded'],
      hitTest: areaHitTest(16),
    }),
  );
  const rejected = paintAttestationProof(mostlyCovered);
  assert.equal(rejected.eligible, false);
  assert.equal(rejected.code, 'element-mostly-occluded');
});

test('legacy paint coverage is re-evaluated conservatively and insufficient data fails closed', () => {
  const legacy = reconcilePaintAttestation(sample(), sample());
  legacy.version = UI_PATTERN_LEGACY_PAINT_ATTESTATION_VERSION;
  legacy.hitTest = { samples: 9, targetHits: 5 };
  assert.equal(validatePaintAttestation(legacy), legacy);
  assert.equal(paintAttestationProof(legacy).eligible, false);
  assert.equal(
    paintAttestationProof(legacy).code,
    'element-mostly-occluded',
  );

  legacy.hitTest = { samples: 9, targetHits: 6 };
  assert.equal(paintAttestationProof(legacy).eligible, true);

  legacy.hitTest = { samples: 1, targetHits: 1 };
  assert.equal(paintAttestationProof(legacy).eligible, false);
  assert.equal(
    paintAttestationProof(legacy).code,
    'attestation-coverage-insufficient',
  );
});

test('area-grid hit testing handles overlays, owned descendants, and overflow clipping', () => {
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    getComputedStyle: globalThis.getComputedStyle,
  };
  const descendant = { id: 'owned-content' };
  const overlay = { id: 'sticky-overlay' };
  const element = {
    tagName: 'DIV',
    id: 'target',
    parentElement: null,
    children: [descendant],
    textContent: 'Observed content',
    getBoundingClientRect: () => ({
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    }),
    getAttribute: (name) => name === 'role' ? 'alert' : null,
    contains: (entry) => entry === descendant,
    matches: () => false,
    querySelectorAll: () => [],
    checkVisibility: () => true,
  };
  globalThis.window = { innerWidth: 100, innerHeight: 100 };
  globalThis.getComputedStyle = () => ({
    display: 'block',
    visibility: 'visible',
    contentVisibility: 'visible',
    opacity: '1',
  });
  try {
    globalThis.document = {
      elementsFromPoint: (_x, y) =>
        y < 80 ? [overlay, element] : [descendant, element],
    };
    const sticky = sampleBrowserElementPaint([element])[0];
    assert.equal(sticky.outcome, 'rejected');
    assert.equal(sticky.hitTest.targetHits, 5);
    assert.ok(sticky.reasonCodes.includes('element-mostly-occluded'));

    globalThis.document = {
      elementsFromPoint: (_x, y) =>
        y < 12 ? [overlay, element] : [descendant, element],
    };
    const edge = sampleBrowserElementPaint([element])[0];
    assert.equal(edge.outcome, 'painted');
    assert.equal(edge.hitTest.targetHits, 20);

    globalThis.document = {
      elementsFromPoint: () => [descendant, element],
    };
    const owned = sampleBrowserElementPaint([element])[0];
    assert.equal(owned.outcome, 'painted');
    assert.equal(owned.hitTest.targetHits, 25);

    const clippingParent = {
      tagName: 'DIV',
      parentElement: null,
      children: [element],
      textContent: 'Clipped target',
      getBoundingClientRect: () => ({
        x: 0,
        y: 50,
        width: 100,
        height: 50,
      }),
      getAttribute: () => null,
    };
    element.parentElement = clippingParent;
    globalThis.getComputedStyle = (entry) => ({
      display: 'block',
      visibility: 'visible',
      contentVisibility: 'visible',
      opacity: '1',
      overflow: entry === clippingParent ? 'hidden' : 'visible',
      overflowX: entry === clippingParent ? 'hidden' : 'visible',
      overflowY: entry === clippingParent ? 'hidden' : 'visible',
    });
    globalThis.document = {
      elementsFromPoint: (_x, y) => y >= 50 ? [element] : [],
    };
    const clipped = sampleBrowserElementPaint([element])[0];
    assert.equal(clipped.outcome, 'painted');
    assert.equal(clipped.hitTest.targetHits, 25);
    assert.deepEqual(clipped.visibleRect, {
      x: 0,
      y: 50,
      width: 100,
      height: 50,
    });
    assert.equal(clipped.intersectionRatio, 0.5);
  } finally {
    globalThis.window = previous.window;
    globalThis.document = previous.document;
    globalThis.getComputedStyle = previous.getComputedStyle;
  }
});

test('collector conformance reports complete element-proof capability', () => {
  const paintAttestation = reconcilePaintAttestation(sample(), sample());
  const report = inspectUiPatternCollectorConformance({
    candidate,
    envelopes: [
      envelope([
        {
          id: 'observation-one',
          visualEvidenceMode: 'element-observation',
          paintAttestation,
        },
      ]),
    ],
  });
  assert.equal(report.status, 'valid');
  assert.equal(report.level, 'element-proof');
  assert.equal(report.capabilities.elementProof, true);
  assert.equal(report.counts.attestedElementProof, 1);
});

test('collector conformance downgrades legacy envelopes to checkpoint context', () => {
  const report = inspectUiPatternCollectorConformance({
    candidate,
    envelopes: [
      envelope(
        [{ id: 'legacy', visualEvidenceMode: 'element-observation' }],
        1,
      ),
    ],
  });
  assert.equal(report.status, 'failed-closed');
  assert.equal(report.level, 'checkpoint-context');
  assert.equal(report.capabilities.elementProof, false);
  assert.equal(report.counts.rejectedElementProof, 1);
});

test('collector conformance reports unchanged repositories at supported lower levels', () => {
  const staticOnly = inspectUiPatternCollectorConformance({
    candidate,
    envelopes: [],
  });
  assert.equal(staticOnly.level, 'static-discovery');
  assert.equal(staticOnly.status, 'valid');

  const contextOnly = inspectUiPatternCollectorConformance({
    candidate,
    envelopes: [envelope([])],
  });
  assert.equal(contextOnly.level, 'checkpoint-context');
  assert.equal(contextOnly.capabilities.elementProof, false);
});
