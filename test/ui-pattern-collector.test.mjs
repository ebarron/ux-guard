import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  UI_PATTERN_CONTEXT_ENVELOPE_VERSION,
  inspectUiPatternCollectorConformance,
  paintAttestationProof,
  reconcilePaintAttestation,
  validatePaintAttestation,
} from '../lib/ui-pattern-collector.mjs';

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
    hitTest: { samples: 9, targetHits: 9 },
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
  attestation.hitTest.targetHits = 0;
  assert.throws(
    () => validatePaintAttestation(attestation),
    /lacks stable visible paint proof/,
  );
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
