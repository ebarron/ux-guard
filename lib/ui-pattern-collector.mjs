import { createHash } from 'node:crypto';

export const UI_PATTERN_CONTEXT_ENVELOPE_VERSION = 2;
export const UI_PATTERN_PAINT_ATTESTATION_KIND =
  'ux-guard-element-paint-attestation';
export const UI_PATTERN_PAINT_ATTESTATION_VERSION = 2;
export const UI_PATTERN_LEGACY_PAINT_ATTESTATION_VERSION = 1;
export const UI_PATTERN_PAINT_MIN_VISIBLE_FRACTION = 2 / 3;
export const UI_PATTERN_PAINT_MIN_LEGACY_SAMPLES = 9;
export const UI_PATTERN_PAINT_GRID_SIZE = 5;
export const UI_PATTERN_PAINT_HIT_TEST_ALGORITHM = 'area-grid-v1';
export const UI_PATTERN_ATOMIC_CONTROL_SELECTOR =
  'button,input[type="button"],input[type="submit"],input[type="reset"],[role="button"],[role="tab"],a[href]';
export const UI_PATTERN_DESTINATION_LINK_STYLE_PROFILE = 'destination-link-computed-v1';

const RECT_FIELDS = Object.freeze(['x', 'y', 'width', 'height']);

export async function capturePlaywrightPaintAttestations({
  targets,
  capture,
  focusSelectors,
  stabilityTolerance = 1,
  collectSemantics = false,
  atomicControlsLocator,
  linkStyleProfile,
} = {}) {
  if (!Array.isArray(targets) || targets.length === 0) {
    throw new TypeError('paint attestation targets must be a non-empty array');
  }
  if (typeof capture !== 'function') {
    throw new TypeError('paint attestation capture must be a function');
  }
  if (atomicControlsLocator && typeof atomicControlsLocator.evaluateAll !== 'function') {
    throw new TypeError('atomicControlsLocator must be a Playwright locator');
  }
  if (linkStyleProfile !== undefined && linkStyleProfile !== UI_PATTERN_DESTINATION_LINK_STYLE_PROFILE) {
    throw new TypeError('unsupported destination-link style capture profile');
  }
  const ids = new Set();
  for (const [index, target] of targets.entries()) {
    if (
      !target ||
      typeof target.id !== 'string' ||
      !target.id ||
      ids.has(target.id) ||
      typeof target.locator?.evaluateAll !== 'function'
    ) {
      throw new TypeError(
        `paint attestation target ${index} needs a unique id and Playwright locator`,
      );
    }
    ids.add(target.id);
  }
  const options = {
    focusSelectors:
      Array.isArray(focusSelectors) && focusSelectors.length > 0
        ? focusSelectors
        : undefined,
    hitTestGridSize: UI_PATTERN_PAINT_GRID_SIZE,
    minimumVisibleFraction: UI_PATTERN_PAINT_MIN_VISIBLE_FRACTION,
    collectSemantics: collectSemantics || Boolean(atomicControlsLocator) || Boolean(linkStyleProfile),
    collectDestinationLinkStyle: Boolean(linkStyleProfile),
  };
  const collectTargets = () => Promise.all(
    targets.map(({ locator }) => locator.evaluateAll(sampleBrowserElementPaint, options)),
  );
  const collectControls = () => atomicControlsLocator?.evaluateAll(
    sampleBrowserElementPaint,
    { ...options, atomicControls: true },
  );
  const [before, controlsBefore] = await Promise.all([collectTargets(), collectControls()]);
  const captured = await capture();
  const [after, controlsAfter] = await Promise.all([collectTargets(), collectControls()]);
  const attestations = {};
  for (const [targetIndex, target] of targets.entries()) {
    attestations[target.id] = after[targetIndex].map((sample, index) =>
      reconcileSemanticPaint(before[targetIndex][index] ?? null, sample, stabilityTolerance),
    );
  }
  return {
    captured,
    attestations,
    ...(atomicControlsLocator
      ? { atomicControls: reconcileAtomicControls(controlsBefore, controlsAfter, stabilityTolerance) }
      : {}),
  };
}

const nodeHash = (identity) => createHash('sha256').update(identity).digest('hex');

function stableSemanticIdentity(before, after) {
  return before?.nodeIdentity && before.nodeIdentity === after?.nodeIdentity &&
    before.identity === after.identity;
}

function reconcileSemanticPaint(before, after, stabilityTolerance) {
  const options = { stabilityTolerance };
  const paint = reconcilePaintAttestation(before, after, options);
  if (!stableSemanticIdentity(before, after)) return paint;
  paint.semanticFacts = {
    nodeIdentityHash: nodeHash(after.nodeIdentity),
    ...(before.button === after.button && before.hasPopup === after.hasPopup
      ? { button: after.button, hasPopup: after.hasPopup }
      : {}),
    ...(typeof after.interaction === 'string'
      ? before.interaction === after.interaction
        ? { interaction: after.interaction, interactionStable: true }
        : { interactionStable: false }
      : {}),
  };
  if (after.linkState && JSON.stringify(before.linkState) === JSON.stringify(after.linkState) &&
      validLinkRadius(after.linkRadius) && before.linkRadius === after.linkRadius &&
      paint.semanticFacts.button === false && paint.semanticFacts.interactionStable && paintAttestationProof(paint).eligible) {
    const { navIdentity, ...state } = after.linkState;
    paint.linkState = { ...state, navigationIdentityHash: nodeHash(navIdentity) };
    paint.linkStyle = { profile: UI_PATTERN_DESTINATION_LINK_STYLE_PROFILE, borderRadius: after.linkRadius };
  }
  const first = before.tabStrip;
  const last = after.tabStrip;
  if (first || last) {
    const region = stableSemanticIdentity(first?.strip, last?.strip) &&
      stableSemanticIdentity(first?.selected, last?.selected) &&
      last.selectedLabel && first.selectedLabel === last.selectedLabel
      ? {
          status: 'recorded',
          selectedLabel: last.selectedLabel,
          strip: reconcilePaintAttestation(first.strip, last.strip, options),
          selected: reconcilePaintAttestation(first.selected, last.selected, options),
        }
      : { status: 'identity-unavailable' };
    paint.identifyingRegions = { 'tab-strip': region };
  }
  return paint;
}

function reconcileAtomicControls(before, after, stabilityTolerance) {
  const byIdentity = (samples) => new Map(samples.map((sample) => [sample.nodeIdentity, sample]));
  const first = byIdentity(before);
  const last = byIdentity(after);
  const controls = [...new Set([...first.keys(), ...last.keys()])].sort().map((id) => {
    const a = first.get(id);
    const b = last.get(id);
    const paint = reconcilePaintAttestation(a, b, { stabilityTolerance });
    const sample = b ?? a;
    const status = !stableSemanticIdentity(a, b) ||
      a.controlKind !== b.controlKind || a.label !== b.label ||
      a.controlState !== b.controlState ||
      a.semanticHidden !== b.semanticHidden || a.outcome !== b.outcome
      ? 'unstable'
      : sample.semanticHidden || (a.outcome === 'rejected' &&
          a.reasonCodes.join(',') === b.reasonCodes.join(',')) ? 'not-painted'
      : !paint.geometryStable ? 'unstable'
      : !paintAttestationProof(paint).eligible ? 'not-painted'
      : a.intersectionRatio < 1 || b.intersectionRatio < 1 ? 'clipped'
      : 'painted';
    return { nodeIdentityHash: nodeHash(id), kind: sample.controlKind, label: sample.label, status };
  });
  return { version: 1, controls };
}

export function reconcilePaintAttestation(
  before,
  after,
  { stabilityTolerance = 1 } = {},
) {
  if (!Number.isFinite(stabilityTolerance) || stabilityTolerance < 0) {
    throw new TypeError('paint attestation stabilityTolerance must be non-negative');
  }
  const reasons = new Set([
    ...(before?.reasonCodes ?? ['capture-target-missing-before']),
    ...(after?.reasonCodes ?? ['capture-target-missing-after']),
  ]);
  const identityStable =
    typeof before?.identity === 'string' &&
    before.identity.length > 0 &&
    before.identity === after?.identity;
  if (!identityStable) reasons.add('identity-changed-during-capture');
  const geometryStable =
    validRuntimeRect(before?.rect) &&
    validRuntimeRect(after?.rect) &&
    RECT_FIELDS.every(
      (field) =>
        Math.abs(before.rect[field] - after.rect[field]) <=
        stabilityTolerance,
    );
  if (!geometryStable) reasons.add('geometry-changed-during-capture');
  const painted =
    before?.outcome === 'painted' &&
    after?.outcome === 'painted' &&
    identityStable &&
    geometryStable;
  if (painted) reasons.add('capture-stable');
  else reasons.delete('painted');
  const focusRect =
    painted &&
    validRuntimeRect(after.focusRect) &&
    after.focusTarget?.outcome === 'validated' &&
    ['self', 'label-associated-control'].includes(
      after.focusTarget.relationship,
    ) &&
    after.focusTarget.purpose === 'atomic-control-detail' &&
    rectContains(after.visibleRect, after.focusRect)
      ? structuredClone(after.focusRect)
      : null;
  const hitTest = normalizeCapturedHitTest(after?.hitTest);
  const attestation = {
    kind: UI_PATTERN_PAINT_ATTESTATION_KIND,
    version: UI_PATTERN_PAINT_ATTESTATION_VERSION,
    outcome: painted ? 'painted' : 'rejected',
    reasonCodes: [...reasons].sort(),
    identityHash:
      typeof after?.identity === 'string'
        ? createHash('sha256').update(after.identity).digest('hex').slice(0, 24)
        : null,
    identityStable,
    geometryStable,
    geometry: {
      before: cloneRect(before?.rect),
      after: cloneRect(after?.rect),
      visible: cloneRect(after?.visibleRect),
      viewport: cloneSize(after?.viewport),
      intersectionRatio:
        Number.isFinite(after?.intersectionRatio)
          ? after.intersectionRatio
          : 0,
    },
    visibility: {
      checkVisibilitySupported:
        after?.visibility?.checkVisibilitySupported === true,
      checkVisibilityResult:
        typeof after?.visibility?.checkVisibilityResult === 'boolean'
          ? after.visibility.checkVisibilityResult
          : null,
      effectiveOpacity:
        Number.isFinite(after?.visibility?.effectiveOpacity)
          ? after.visibility.effectiveOpacity
          : null,
      display: after?.visibility?.display ?? null,
      visibility: after?.visibility?.visibility ?? null,
      contentVisibility:
        after?.visibility?.contentVisibility ?? null,
    },
    hitTest,
    focusTarget: normalizeFocusTarget(
      painted ? after?.focusTarget : null,
    ),
  };
  if (focusRect) attestation.focusRect = focusRect;
  return attestation;
}

export function paintAttestationProof(attestation) {
  const diagnostics = [];
  if (!attestation) {
    return {
      eligible: false,
      code: 'attestation-missing',
      diagnostics: [
        'Element paint attestation is missing; legacy evidence is context only.',
      ],
    };
  }
  try {
    validatePaintAttestation(attestation);
  } catch (error) {
    return {
      eligible: false,
      code: 'attestation-invalid',
      diagnostics: [error.message],
    };
  }
  if (attestation.outcome !== 'painted') {
    diagnostics.push(
      `Element proof was rejected: ${attestation.reasonCodes.join(', ')}.`,
    );
  }
  const coverage = paintAttestationCoverage(attestation);
  if (attestation.outcome === 'painted' && !coverage.sufficient) {
    diagnostics.push(
      'Element proof lacks enough recorded hit-test samples to establish unoccluded visible coverage.',
    );
    return {
      eligible: false,
      code: 'attestation-coverage-insufficient',
      diagnostics,
      coverage,
    };
  }
  if (
    attestation.outcome === 'painted' &&
    coverage.visibleFraction + Number.EPSILON <
      coverage.minimumVisibleFraction
  ) {
    diagnostics.push(
      `Element proof is mostly occluded: ${coverage.targetHits} of ` +
      `${coverage.samples} area-grid samples are visible ` +
      `(${formatPercent(coverage.visibleFraction)}; ` +
      `${formatPercent(coverage.minimumVisibleFraction)} required).`,
    );
    return {
      eligible: false,
      code: 'element-mostly-occluded',
      diagnostics,
      coverage,
    };
  }
  return {
    eligible: attestation.outcome === 'painted',
    code:
      attestation.outcome === 'painted'
        ? 'paint-attested'
        : attestation.reasonCodes[0] ?? 'paint-rejected',
    diagnostics,
    coverage,
  };
}

export function paintAttestationCoverage(attestation) {
  const hitTest = attestation?.hitTest;
  const samples =
    Number.isSafeInteger(hitTest?.samples) && hitTest.samples > 0
      ? hitTest.samples
      : 0;
  const targetHits =
    Number.isSafeInteger(hitTest?.targetHits) &&
    hitTest.targetHits >= 0 &&
    hitTest.targetHits <= samples
      ? hitTest.targetHits
      : 0;
  const version = attestation?.version;
  if (version === UI_PATTERN_PAINT_ATTESTATION_VERSION) {
    return {
      version,
      algorithm: hitTest?.algorithm ?? null,
      columns: hitTest?.columns ?? null,
      rows: hitTest?.rows ?? null,
      samples,
      targetHits,
      visibleFraction:
        Number.isFinite(hitTest?.visibleFraction)
          ? hitTest.visibleFraction
          : samples > 0
            ? targetHits / samples
            : 0,
      minimumVisibleFraction:
        Number.isFinite(hitTest?.minimumVisibleFraction)
          ? hitTest.minimumVisibleFraction
          : UI_PATTERN_PAINT_MIN_VISIBLE_FRACTION,
      sufficient:
        hitTest?.algorithm === UI_PATTERN_PAINT_HIT_TEST_ALGORITHM &&
        Number.isSafeInteger(hitTest?.columns) &&
        Number.isSafeInteger(hitTest?.rows) &&
        hitTest.columns > 0 &&
        hitTest.rows > 0 &&
        samples === hitTest.columns * hitTest.rows,
      legacy: false,
    };
  }
  return {
    version,
    algorithm: 'legacy-uniform-grid-v1',
    columns: samples === 9 ? 3 : null,
    rows: samples === 9 ? 3 : null,
    samples,
    targetHits,
    visibleFraction: samples > 0 ? targetHits / samples : 0,
    minimumVisibleFraction: UI_PATTERN_PAINT_MIN_VISIBLE_FRACTION,
    sufficient:
      version === UI_PATTERN_LEGACY_PAINT_ATTESTATION_VERSION &&
      samples >= UI_PATTERN_PAINT_MIN_LEGACY_SAMPLES,
    legacy: true,
  };
}

export function validatePaintAttestation(attestation, path = 'paintAttestation') {
  if (
    !attestation ||
    typeof attestation !== 'object' ||
    Array.isArray(attestation)
  ) {
    throw new TypeError(`${path} must be an object`);
  }
  if (attestation.kind !== UI_PATTERN_PAINT_ATTESTATION_KIND) {
    throw new TypeError(`${path}.kind is invalid`);
  }
  if (
    ![
      UI_PATTERN_LEGACY_PAINT_ATTESTATION_VERSION,
      UI_PATTERN_PAINT_ATTESTATION_VERSION,
    ].includes(attestation.version)
  ) {
    throw new TypeError(`${path}.version is unsupported`);
  }
  if (!['painted', 'rejected'].includes(attestation.outcome)) {
    throw new TypeError(`${path}.outcome is invalid`);
  }
  if (
    !Array.isArray(attestation.reasonCodes) ||
    attestation.reasonCodes.length === 0 ||
    attestation.reasonCodes.some(
      (code) =>
        typeof code !== 'string' ||
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(code),
    )
  ) {
    throw new TypeError(`${path}.reasonCodes must be non-empty reason codes`);
  }
  if (
    attestation.identityHash !== null &&
    !/^[a-f0-9]{24}$/.test(attestation.identityHash ?? '')
  ) {
    throw new TypeError(`${path}.identityHash is invalid`);
  }
  for (const field of ['identityStable', 'geometryStable']) {
    if (typeof attestation[field] !== 'boolean') {
      throw new TypeError(`${path}.${field} must be boolean`);
    }
  }
  for (const field of ['before', 'after', 'visible']) {
    if (
      attestation.geometry?.[field] !== null &&
      !validRuntimeRect(attestation.geometry?.[field])
    ) {
      throw new TypeError(`${path}.geometry.${field} is invalid`);
    }
  }
  if (!validRuntimeSize(attestation.geometry?.viewport)) {
    throw new TypeError(`${path}.geometry.viewport is invalid`);
  }
  if (
    !Number.isFinite(attestation.geometry?.intersectionRatio) ||
    attestation.geometry.intersectionRatio < 0 ||
    attestation.geometry.intersectionRatio > 1
  ) {
    throw new TypeError(`${path}.geometry.intersectionRatio is invalid`);
  }
  if (
    typeof attestation.visibility?.checkVisibilitySupported !== 'boolean' ||
    (
      attestation.visibility.checkVisibilityResult !== null &&
      typeof attestation.visibility.checkVisibilityResult !== 'boolean'
    ) ||
    (
      attestation.visibility.effectiveOpacity !== null &&
      (
        !Number.isFinite(attestation.visibility.effectiveOpacity) ||
        attestation.visibility.effectiveOpacity < 0 ||
        attestation.visibility.effectiveOpacity > 1
      )
    )
  ) {
    throw new TypeError(`${path}.visibility is invalid`);
  }
  for (const field of ['display', 'visibility', 'contentVisibility']) {
    if (
      attestation.visibility[field] !== null &&
      typeof attestation.visibility[field] !== 'string'
    ) {
      throw new TypeError(`${path}.visibility.${field} is invalid`);
    }
  }
  for (const field of ['samples', 'targetHits']) {
    if (
      !Number.isSafeInteger(attestation.hitTest?.[field]) ||
      attestation.hitTest[field] < 0
    ) {
      throw new TypeError(`${path}.hitTest.${field} is invalid`);
    }
  }
  if (attestation.hitTest.targetHits > attestation.hitTest.samples) {
    throw new TypeError(`${path}.hitTest.targetHits exceeds samples`);
  }
  const coverage = paintAttestationCoverage(attestation);
  if (attestation.version === UI_PATTERN_PAINT_ATTESTATION_VERSION) {
    const emptyRejectedCoverage =
      attestation.outcome === 'rejected' &&
      attestation.hitTest.columns === 0 &&
      attestation.hitTest.rows === 0 &&
      attestation.hitTest.samples === 0 &&
      attestation.hitTest.targetHits === 0 &&
      attestation.hitTest.visibleFraction === 0;
    if (
      attestation.hitTest.algorithm !==
        UI_PATTERN_PAINT_HIT_TEST_ALGORITHM ||
      (
        !emptyRejectedCoverage &&
        (
          !Number.isSafeInteger(attestation.hitTest.columns) ||
          attestation.hitTest.columns < 1 ||
          !Number.isSafeInteger(attestation.hitTest.rows) ||
          attestation.hitTest.rows < 1 ||
          attestation.hitTest.samples !==
            attestation.hitTest.columns * attestation.hitTest.rows
        )
      ) ||
      !Number.isFinite(attestation.hitTest.visibleFraction) ||
      Math.abs(
        attestation.hitTest.visibleFraction -
          attestation.hitTest.targetHits / attestation.hitTest.samples,
      ) > 1e-9 ||
      attestation.hitTest.minimumVisibleFraction !==
        UI_PATTERN_PAINT_MIN_VISIBLE_FRACTION
    ) {
      throw new TypeError(`${path}.hitTest coverage contract is invalid`);
    }
  }
  if (
    attestation.focusRect !== undefined &&
    (
      !validRuntimeRect(attestation.focusRect) ||
      !rectContains(attestation.geometry.visible, attestation.focusRect)
    )
  ) {
    throw new TypeError(`${path}.focusRect must be inside visible geometry`);
  }
  if (attestation.focusTarget !== undefined) {
    validateFocusTarget(attestation.focusTarget, `${path}.focusTarget`);
  }
  if (
    attestation.focusRect !== undefined &&
    attestation.focusTarget !== undefined &&
    (
      attestation.focusTarget?.outcome !== 'validated' ||
      !['self', 'label-associated-control'].includes(
        attestation.focusTarget.relationship,
      ) ||
      attestation.focusTarget.purpose !== 'atomic-control-detail'
    )
  ) {
    throw new TypeError(
      `${path}.focusRect lacks validated atomic-control identity`,
    );
  }
  if (
    attestation.outcome === 'painted' &&
    (
      !attestation.identityStable ||
      !attestation.geometryStable ||
      !validRuntimeRect(attestation.geometry.visible) ||
      attestation.geometry.intersectionRatio <= 0 ||
      attestation.hitTest.targetHits <= 0 ||
      (
        attestation.version === UI_PATTERN_PAINT_ATTESTATION_VERSION &&
        (
          !coverage.sufficient ||
          coverage.visibleFraction + Number.EPSILON <
            coverage.minimumVisibleFraction
        )
      )
    )
  ) {
    throw new TypeError(`${path} painted outcome lacks stable visible paint proof`);
  }
  if (Object.hasOwn(attestation, 'linkState') || Object.hasOwn(attestation, 'linkStyle')) {
    const state = attestation.linkState;
    const style = attestation.linkStyle;
    if (attestation.version !== UI_PATTERN_PAINT_ATTESTATION_VERSION ||
        attestation.outcome !== 'painted' || !attestation.semanticFacts?.interactionStable ||
        attestation.semanticFacts.button !== false ||
        !/^[0-9a-f]{64}$/.test(attestation.semanticFacts.nodeIdentityHash ?? '') ||
        !linkRecord(state, ['href', 'active', 'current', 'disabled', 'focusVisible', 'navigationIdentityHash']) ||
        !/^\/(?!\/)[^?#\\\s]*$/.test(state.href ?? '') ||
        ![null, 'true', 'false'].includes(state.active) ||
        ![null, 'page', 'false'].includes(state.current) ||
        ![null, 'true', 'false'].includes(state.disabled) ||
        typeof state.focusVisible !== 'boolean' || !/^[0-9a-f]{64}$/.test(state.navigationIdentityHash ?? '') ||
        !linkRecord(style, ['profile', 'borderRadius']) || style.profile !== UI_PATTERN_DESTINATION_LINK_STYLE_PROFILE ||
        !validLinkRadius(style.borderRadius)) {
      throw new TypeError(`${path} destination-link style facts require qualified exact paint and known state`);
    }
  }
  return attestation;
}

function validLinkRadius(value) {
  // Only the browser's simple computed px/% shorthand is in this profile.
  // An unsupported serialization is missing evidence, not a guessed value.
  if (typeof value !== 'string' || value.length > 160) return false;
  const axes = value.split(' / ');
  return axes.length <= 2 && axes.every((axis) => {
    const corners = axis.split(' ');
    return corners.length <= 4 && corners.every((corner) => /^(?:\d+|\d*\.\d+)(?:px|%)$/.test(corner));
  });
}

function linkRecord(value, fields) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every((key) => Object.hasOwn(value, key));
}

export function inspectUiPatternCollectorConformance({
  candidate,
  envelopes = [],
} = {}) {
  const staticDiscovery =
    candidate?.kind === 'ux-guard-ui-pattern-candidate' &&
    Array.isArray(candidate.patterns);
  const contexts = Array.isArray(envelopes) ? envelopes : [];
  const validEnvelopes = contexts.filter(
    (envelope) =>
      envelope?.kind === 'ux-guard-ui-pattern-context-envelope' &&
      [1, UI_PATTERN_CONTEXT_ENVELOPE_VERSION].includes(envelope.version) &&
      Array.isArray(envelope.checkpoints) &&
      Array.isArray(envelope.observations),
  );
  const observations = validEnvelopes.flatMap(
    (envelope) => envelope.observations,
  );
  const claimed = observations.filter(
    ({ visualEvidenceMode }) => visualEvidenceMode === 'element-observation',
  );
  const proven = claimed.filter(
    ({ paintAttestation }) =>
      paintAttestationProof(paintAttestation).eligible,
  );
  const rejected = claimed
    .filter(
      ({ paintAttestation }) =>
        !paintAttestationProof(paintAttestation).eligible,
    )
    .map((observation) => ({
      observationId: observation.id ?? null,
      diagnostics: paintAttestationProof(observation.paintAttestation)
        .diagnostics,
    }));
  const checkpointContext =
    validEnvelopes.length > 0 &&
    validEnvelopes.every((envelope) =>
      envelope.checkpoints.every(
        (checkpoint) =>
          typeof checkpoint.screenshot?.sha256 === 'string' &&
          typeof checkpoint.dom?.sha256 === 'string',
      ),
    );
  const elementProof =
    claimed.length > 0 &&
    proven.length === claimed.length &&
    validEnvelopes.every(
      ({ version }) => version === UI_PATTERN_CONTEXT_ENVELOPE_VERSION,
    );
  const level = elementProof
    ? 'element-proof'
    : checkpointContext
      ? 'checkpoint-context'
      : staticDiscovery
        ? 'static-discovery'
        : 'unsupported';
  return {
    kind: 'ux-guard-ui-pattern-collector-conformance',
    version: 1,
    status: rejected.length > 0 ? 'failed-closed' : 'valid',
    level,
    capabilities: {
      staticDiscovery,
      checkpointContext,
      elementProof,
    },
    counts: {
      envelopes: validEnvelopes.length,
      checkpoints: validEnvelopes.reduce(
        (count, envelope) => count + envelope.checkpoints.length,
        0,
      ),
      observations: observations.length,
      claimedElementProof: claimed.length,
      attestedElementProof: proven.length,
      rejectedElementProof: rejected.length,
    },
    diagnostics: [
      ...rejected,
      ...(contexts.length !== validEnvelopes.length
        ? [{ code: 'invalid-context-envelope' }]
        : []),
    ],
  };
}

export function sampleBrowserElementPaint(nodes, options = {}) {
  const hitTestGridSize =
    Number.isSafeInteger(options.hitTestGridSize) &&
    options.hitTestGridSize >= 3
      ? options.hitTestGridSize
      : 5;
  const minimumVisibleFraction =
    Number.isFinite(options.minimumVisibleFraction) &&
    options.minimumVisibleFraction > 0 &&
    options.minimumVisibleFraction <= 1
      ? options.minimumVisibleFraction
      : 2 / 3;
  const hitTestAlgorithm = 'area-grid-v1';
  const focusSelectors =
    Array.isArray(options.focusSelectors) && options.focusSelectors.length > 0
      ? options.focusSelectors
      : [
          'input',
          'button',
          'select',
          'textarea',
          '[role="checkbox"]',
          '[role="radio"]',
          '[role="switch"]',
          '[role="button"]',
        ];
  const finiteRect = (rect) =>
    rect &&
    [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite);
  const plainRect = (rect) => ({
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
  });
  const clipped = (rect, element) => {
    let left = Math.max(0, rect.x);
    let top = Math.max(0, rect.y);
    let right = Math.min(window.innerWidth, rect.x + rect.width);
    let bottom = Math.min(window.innerHeight, rect.y + rect.height);
    const clips = (value) =>
      ['auto', 'clip', 'hidden', 'scroll'].includes(value);
    for (
      let ancestor = element.parentElement;
      ancestor;
      ancestor = ancestor.parentElement
    ) {
      const style = getComputedStyle(ancestor);
      const ancestorRect = ancestor.getBoundingClientRect?.();
      if (!finiteRect(ancestorRect)) continue;
      const overflow = style.overflow ?? 'visible';
      if (clips(style.overflowX ?? overflow)) {
        left = Math.max(left, ancestorRect.x);
        right = Math.min(right, ancestorRect.x + ancestorRect.width);
      }
      if (clips(style.overflowY ?? overflow)) {
        top = Math.max(top, ancestorRect.y);
        bottom = Math.min(bottom, ancestorRect.y + ancestorRect.height);
      }
    }
    return {
      x: left,
      y: top,
      width: Math.max(0, right - left),
      height: Math.max(0, bottom - top),
    };
  };
  const identity = (element) => {
    const path = [];
    let current = element;
    while (current && path.length < 10) {
      const parent = current.parentElement;
      const index = parent
        ? Array.from(parent.children).indexOf(current) + 1
        : 1;
      path.unshift(`${current.tagName.toLowerCase()}:nth-child(${index})`);
      current = parent;
    }
    return JSON.stringify({
      path,
      tag: element.tagName.toLowerCase(),
      id: element.id || null,
      role: element.getAttribute('role'),
      type: element.getAttribute('type'),
      name: element.getAttribute('name'),
      testId: element.getAttribute('data-testid'),
      ariaLabel: element.getAttribute('aria-label'),
      text:
        element.textContent?.replace(/\s+/g, ' ').trim().slice(0, 160) ??
        null,
    });
  };
  const visibleStyle = (element) => {
    let effectiveOpacity = 1;
    let display = null;
    let visibility = null;
    let contentVisibility = null;
    const reasons = [];
    for (let current = element; current; current = current.parentElement) {
      const style = getComputedStyle(current);
      display ??= style.display;
      visibility ??= style.visibility;
      contentVisibility ??= style.contentVisibility || null;
      const opacity = Number.parseFloat(style.opacity);
      if (Number.isFinite(opacity)) effectiveOpacity *= opacity;
      if (style.display === 'none') reasons.push('display-none');
      if (['hidden', 'collapse'].includes(style.visibility)) {
        reasons.push('visibility-hidden');
      }
      if (style.contentVisibility === 'hidden') {
        reasons.push('content-visibility-hidden');
      }
    }
    if (effectiveOpacity <= 0.001) reasons.push('opacity-zero');
    let checkVisibilitySupported = false;
    let checkVisibilityResult = null;
    if (typeof element.checkVisibility === 'function') {
      checkVisibilitySupported = true;
      try {
        checkVisibilityResult = element.checkVisibility({
          checkOpacity: true,
          checkVisibilityCSS: true,
          contentVisibilityAuto: true,
        });
      } catch {
        checkVisibilityResult = element.checkVisibility();
      }
      if (!checkVisibilityResult) reasons.push('check-visibility-failed');
    }
    return {
      reasons,
      facts: {
        checkVisibilitySupported,
        checkVisibilityResult,
        effectiveOpacity: Math.max(0, Math.min(1, effectiveOpacity)),
        display,
        visibility,
        contentVisibility,
      },
    };
  };
  const hitTest = (element, rect) => {
    const fractions = Array.from(
      { length: hitTestGridSize },
      (_, index) => (index + 0.5) / hitTestGridSize,
    );
    let samples = 0;
    let targetHits = 0;
    for (const xFraction of fractions) {
      for (const yFraction of fractions) {
        const x = Math.min(
          window.innerWidth - 0.5,
          Math.max(0.5, rect.x + rect.width * xFraction),
        );
        const y = Math.min(
          window.innerHeight - 0.5,
          Math.max(0.5, rect.y + rect.height * yFraction),
        );
        samples += 1;
        const stack = document.elementsFromPoint(x, y);
        const targetIndex = stack.findIndex(
          (entry) => entry === element || element.contains(entry),
        );
        if (
          targetIndex >= 0 &&
          stack
            .slice(0, targetIndex)
            .every((entry) => element.contains(entry))
        ) {
          targetHits += 1;
        }
      }
    }
    return {
      algorithm: hitTestAlgorithm,
      columns: fractions.length,
      rows: fractions.length,
      samples,
      targetHits,
      visibleFraction: samples > 0 ? targetHits / samples : 0,
      minimumVisibleFraction,
    };
  };
  const focusRectFor = (element, visibleRect) => {
    const composite =
      ['table', 'nav', 'main', 'section', 'article', 'aside', 'form', 'dialog', 'ul', 'ol'].includes(
        element.tagName.toLowerCase(),
      ) ||
      [
        'table',
        'grid',
        'treegrid',
        'navigation',
        'dialog',
        'alertdialog',
        'region',
        'main',
        'form',
        'list',
        'listbox',
        'menu',
        'toolbar',
      ].includes(element.getAttribute('role'));
    if (composite) {
      return {
        rect: null,
        target: {
          outcome: 'suppressed',
          purpose: null,
          relationship: null,
          reasonCode: 'composite-pattern-descendant',
        },
      };
    }
    const selfMatches = focusSelectors.some((selector) =>
      element.matches(selector),
    );
    const candidates = selfMatches
      ? [element]
      : [...element.querySelectorAll(focusSelectors.join(','))];
    if (!selfMatches && candidates.length !== 1) {
      return {
        rect: null,
        target: {
          outcome: 'suppressed',
          purpose: null,
          relationship: null,
          reasonCode:
            candidates.length === 0
              ? 'no-atomic-control-target'
              : 'multiple-descendant-controls',
        },
      };
    }
    const relationship = selfMatches
      ? 'self'
      : labelOwnsControl(element, candidates[0])
        ? 'label-associated-control'
        : null;
    if (!relationship) {
      return {
        rect: null,
        target: {
          outcome: 'suppressed',
          purpose: null,
          relationship: null,
          reasonCode: 'descendant-control-identity-unproven',
        },
      };
    }
    const valid = candidates
      .map((candidate) => {
        const rect = candidate.getBoundingClientRect();
        const style = getComputedStyle(candidate);
        const area = rect.width * rect.height;
        return {
          rect,
          area,
          visible:
            finiteRect(rect) &&
            rect.width > 0 &&
            rect.height > 0 &&
            style.display !== 'none' &&
            !['hidden', 'collapse'].includes(style.visibility) &&
            Number.parseFloat(style.opacity || '1') > 0,
        };
      })
      .filter(
        ({ rect, visible }) =>
          visible &&
          rect.x >= visibleRect.x &&
          rect.y >= visibleRect.y &&
          rect.x + rect.width <= visibleRect.x + visibleRect.width &&
          rect.y + rect.height <= visibleRect.y + visibleRect.height,
      )
      .sort((left, right) => left.area - right.area);
    if (!valid.length) {
      return {
        rect: null,
        target: {
          outcome: 'suppressed',
          purpose: null,
          relationship: null,
          reasonCode: 'atomic-control-not-visible',
        },
      };
    }
    const chosen = valid[0].rect;
    if (
      chosen.width >= visibleRect.width * 0.9 &&
      chosen.height >= visibleRect.height * 0.9
    ) {
      return {
        rect: null,
        target: {
          outcome: 'suppressed',
          purpose: null,
          relationship: null,
          reasonCode: 'atomic-control-fills-observation',
        },
      };
    }
    return {
      rect: plainRect(chosen),
      target: {
        outcome: 'validated',
        purpose: 'atomic-control-detail',
        relationship,
        reasonCode: 'atomic-control-identity-validated',
      },
    };
  };
  const labelOwnsControl = (element, control) => {
    const label = control.closest('label');
    if (label && (label === element || element.contains(label))) return true;
    if (element.tagName.toLowerCase() === 'label') return true;
    const labelled = control.id
      ? element.querySelector(
          `label[for="${CSS.escape(control.id)}"]`,
        )
      : null;
    return Boolean(labelled);
  };

  const sample = (element, { focusDetail = true } = {}) => {
    const rect = element.getBoundingClientRect();
    const viewport = {
      width: window.innerWidth,
      height: window.innerHeight,
    };
    const reasons = [];
    if (!finiteRect(rect)) reasons.push('invalid-geometry');
    if (rect.width <= 0 || rect.height <= 0) reasons.push('zero-area');
    const visibleRect = finiteRect(rect)
      ? clipped(rect, element)
      : { x: 0, y: 0, width: 0, height: 0 };
    const area = rect.width * rect.height;
    const visibleArea = visibleRect.width * visibleRect.height;
    const intersectionRatio =
      area > 0 ? Math.max(0, Math.min(1, visibleArea / area)) : 0;
    if (visibleArea <= 0) reasons.push('offscreen');
    const visibility = visibleStyle(element);
    reasons.push(...visibility.reasons);
    const hits =
      reasons.length === 0
        ? hitTest(element, visibleRect)
        : { samples: 0, targetHits: 0 };
    if (reasons.length === 0) {
      if (hits.targetHits === 0) {
        reasons.push('fully-occluded');
      } else if (
        hits.visibleFraction + Number.EPSILON <
        minimumVisibleFraction
      ) {
        reasons.push('element-mostly-occluded');
      }
    }
    const outcome = reasons.length === 0 ? 'painted' : 'rejected';
    if (outcome === 'painted') reasons.push('painted');
    const focus =
      outcome === 'painted' && focusDetail
        ? focusRectFor(element, visibleRect)
        : {
            rect: null,
            target: {
              outcome: 'suppressed',
              purpose: null,
              relationship: null,
              reasonCode: 'element-paint-rejected',
            },
          };
    return {
      identity: identity(element),
      outcome,
      reasonCodes: [...new Set(reasons)].sort(),
      rect: plainRect(rect),
      visibleRect,
      viewport,
      intersectionRatio,
      visibility: visibility.facts,
      hitTest: hits,
      focusRect: focus.rect,
      focusTarget: focus.target,
    };
  };
  if (!options.collectSemantics) return nodes.map((element) => sample(element));

  const fullPath = (element) => {
    const path = [];
    let node = element;
    while (node) {
      const parent = node.parentNode;
      const index = parent?.children ? Array.from(parent.children).indexOf(node) : 0;
      path.push(`${node.localName}:${index}`);
      if (parent?.host) path.push('shadow');
      node = node.parentElement ?? parent?.host;
    }
    return path.reverse().join('/');
  };
  const nodeIdentity = (element) => `${fullPath(element)}\n${identity(element)}`;
  const hasRole = (element, role) => element.getAttribute('role')?.trim() === role;
  const semanticHidden = (element) =>
    Boolean(element.closest('[aria-hidden="true"],[hidden],[inert]'));
  const label = (element) => {
    const labelled = element.getAttribute('aria-labelledby')
      ?.trim().split(/\s+/)
      .map((id) => element.getRootNode().getElementById?.(id)?.textContent ?? '')
      .join(' ').trim();
    return (
      labelled || element.getAttribute('aria-label') ||
      (element.localName === 'input' ? element.value : null) ||
      element.textContent?.trim() || element.getAttribute('title') || ''
    ).replace(/\s+/g, ' ').trim().slice(0, 100);
  };
  const isButton = (element) => element.matches(
    'button,input[type="button"],input[type="submit"],input[type="reset"],[role="button"]',
  );
  const sampleIdentity = (element) => ({
    ...sample(element, { focusDetail: false }),
    nodeIdentity: nodeIdentity(element),
  });
  if (options.atomicControls) {
    return nodes.flatMap((element) => {
      const name = label(element);
      const nav = element.closest('nav,[role="navigation"]');
      const header = element.closest('th,[role="columnheader"]');
      const kind = hasRole(element, 'tab') ? 'tab'
        : isButton(element) && header && (
            /\bsort\b/i.test(name) || header.hasAttribute('aria-sort') &&
              header.querySelectorAll('button,[role="button"],input[type="button"]').length === 1
          ) ? 'sort'
        : isButton(element) && /^close(?:\s|$)/i.test(name) ? 'close'
        : (isButton(element) || element.matches('a[href]')) && (
            nav && /^(?:pagination|pages?)(?:\s|$)/i.test(label(nav)) ||
            element.matches('a[href][rel~="next"],a[href][rel~="prev"]')
          ) ? 'pagination' : null;
      if (!kind) return [];
      return [{
        ...sampleIdentity(element),
        controlKind: kind,
        label: name,
        semanticHidden: semanticHidden(element),
        controlState: JSON.stringify([
          element.matches(':disabled'),
          ...['aria-disabled', 'aria-selected', 'aria-current', 'aria-expanded'].map(
            (attr) => element.getAttribute(attr),
          ),
          header?.getAttribute('aria-sort'),
        ]),
      }];
    });
  }
  return nodes.map((element) => {
    const sampled = {
      ...sample(element),
      nodeIdentity: nodeIdentity(element),
      button: isButton(element),
      hasPopup: element.getAttribute('aria-haspopup'),
      interaction: JSON.stringify([
        element.matches(':focus'), element.matches(':hover'), element.matches(':disabled'),
        ...['aria-expanded', 'aria-pressed', 'aria-selected', 'aria-current', 'aria-busy', 'aria-disabled'].map(
          (attr) => element.getAttribute(attr),
        ),
      ]),
    };
    if (options.collectDestinationLinkStyle && element.matches('a[href]') &&
        [null, 'link'].includes(element.getAttribute('role')) && !semanticHidden(element)) {
      const nav = element.closest('nav,[role="navigation"]');
      const href = element.getAttribute('href');
      const active = element.getAttribute('data-active');
      const current = element.getAttribute('aria-current');
      const disabled = element.getAttribute('aria-disabled');
      // Unsupported destinations/states remain ordinary observations.
      if (nav && /^\/(?!\/)[^?#\\\s]*$/.test(href) &&
          [null, 'true', 'false'].includes(active) && [null, 'page', 'false'].includes(current) &&
          [null, 'true', 'false'].includes(disabled)) {
        sampled.linkState = { href, active, current, disabled, focusVisible: element.matches(':focus-visible'),
          navIdentity: nodeIdentity(nav) };
        sampled.linkRadius = getComputedStyle(element).borderRadius;
      }
    }
    if (hasRole(element, 'tablist') || !element.closest('[role="tabpanel"]')) {
      const strips = hasRole(element, 'tablist')
        ? [element]
        : [...element.querySelectorAll('[role="tablist"]')].filter(
            (strip) => !strip.closest('[role="tabpanel"],[role="tablist"] [role="tablist"]'),
          );
      if (strips.length) {
        sampled.tabStrip = {};
        if (strips.length === 1 && !semanticHidden(strips[0])) {
          const strip = strips[0];
          const selected = [...strip.querySelectorAll('[role="tab"][aria-selected="true"]')]
            .filter((tab) => tab.closest('[role="tablist"]') === strip);
          if (selected.length === 1 && !semanticHidden(selected[0])) {
            sampled.tabStrip = {
              strip: sampleIdentity(strip),
              selected: sampleIdentity(selected[0]),
              selectedLabel: label(selected[0]),
            };
          }
        }
      }
    }
    return sampled;
  });
}

function normalizeCapturedHitTest(value) {
  const samples =
    Number.isSafeInteger(value?.samples) && value.samples >= 0
      ? value.samples
      : 0;
  const targetHits =
    Number.isSafeInteger(value?.targetHits) &&
    value.targetHits >= 0 &&
    value.targetHits <= samples
      ? value.targetHits
      : 0;
  const columns =
    Number.isSafeInteger(value?.columns) && value.columns > 0
      ? value.columns
      : 0;
  const rows =
    Number.isSafeInteger(value?.rows) && value.rows > 0
      ? value.rows
      : 0;
  return {
    algorithm:
      value?.algorithm === UI_PATTERN_PAINT_HIT_TEST_ALGORITHM
        ? value.algorithm
        : UI_PATTERN_PAINT_HIT_TEST_ALGORITHM,
    columns,
    rows,
    samples,
    targetHits,
    visibleFraction: samples > 0 ? targetHits / samples : 0,
    minimumVisibleFraction: UI_PATTERN_PAINT_MIN_VISIBLE_FRACTION,
  };
}

function formatPercent(value) {
  return `${Math.round(value * 100)}%`;
}

function normalizeFocusTarget(value) {
  if (
    value?.outcome === 'validated' &&
    value.purpose === 'atomic-control-detail' &&
    ['self', 'label-associated-control'].includes(value.relationship) &&
    value.reasonCode === 'atomic-control-identity-validated'
  ) {
    return structuredClone(value);
  }
  return {
    outcome: 'suppressed',
    purpose: null,
    relationship: null,
    reasonCode:
      typeof value?.reasonCode === 'string'
        ? value.reasonCode
        : 'focus-target-unavailable',
  };
}

function validateFocusTarget(value, path) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !['validated', 'suppressed'].includes(value.outcome) ||
    typeof value.reasonCode !== 'string' ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.reasonCode)
  ) {
    throw new TypeError(`${path} is invalid`);
  }
  if (value.outcome === 'validated') {
    if (
      value.purpose !== 'atomic-control-detail' ||
      !['self', 'label-associated-control'].includes(value.relationship)
    ) {
      throw new TypeError(`${path} lacks atomic-control identity`);
    }
  } else if (value.purpose !== null || value.relationship !== null) {
    throw new TypeError(`${path} suppressed target must not claim identity`);
  }
}

function validRuntimeRect(rect) {
  return (
    rect &&
    RECT_FIELDS.every((field) => Number.isFinite(rect[field])) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

function validRuntimeSize(size) {
  return (
    size &&
    Number.isFinite(size.width) &&
    Number.isFinite(size.height) &&
    size.width > 0 &&
    size.height > 0
  );
}

function rectContains(outer, inner) {
  return (
    validRuntimeRect(outer) &&
    validRuntimeRect(inner) &&
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

function cloneRect(rect) {
  return validRuntimeRect(rect) ? structuredClone(rect) : null;
}

function cloneSize(size) {
  return validRuntimeSize(size) ? structuredClone(size) : null;
}
