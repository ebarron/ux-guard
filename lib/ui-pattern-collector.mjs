import { createHash } from 'node:crypto';

export const UI_PATTERN_CONTEXT_ENVELOPE_VERSION = 2;
export const UI_PATTERN_PAINT_ATTESTATION_KIND =
  'ux-guard-element-paint-attestation';
export const UI_PATTERN_PAINT_ATTESTATION_VERSION = 1;

const RECT_FIELDS = Object.freeze(['x', 'y', 'width', 'height']);

export async function capturePlaywrightPaintAttestations({
  targets,
  capture,
  focusSelectors,
  stabilityTolerance = 1,
} = {}) {
  if (!Array.isArray(targets) || targets.length === 0) {
    throw new TypeError('paint attestation targets must be a non-empty array');
  }
  if (typeof capture !== 'function') {
    throw new TypeError('paint attestation capture must be a function');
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
  };
  const before = await Promise.all(
    targets.map(({ locator }) =>
      locator.evaluateAll(sampleBrowserElementPaint, options),
    ),
  );
  const captured = await capture();
  const after = await Promise.all(
    targets.map(({ locator }) =>
      locator.evaluateAll(sampleBrowserElementPaint, options),
    ),
  );
  const attestations = {};
  for (const [targetIndex, target] of targets.entries()) {
    attestations[target.id] = after[targetIndex].map((sample, index) =>
      reconcilePaintAttestation(
        before[targetIndex][index] ?? null,
        sample,
        { stabilityTolerance },
      ),
    );
  }
  return { captured, attestations };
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
    hitTest: {
      samples:
        Number.isSafeInteger(after?.hitTest?.samples)
          ? after.hitTest.samples
          : 0,
      targetHits:
        Number.isSafeInteger(after?.hitTest?.targetHits)
          ? after.hitTest.targetHits
          : 0,
    },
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
  return {
    eligible: attestation.outcome === 'painted',
    code:
      attestation.outcome === 'painted'
        ? 'paint-attested'
        : attestation.reasonCodes[0] ?? 'paint-rejected',
    diagnostics,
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
  if (attestation.version !== UI_PATTERN_PAINT_ATTESTATION_VERSION) {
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
      attestation.hitTest.targetHits <= 0
    )
  ) {
    throw new TypeError(`${path} painted outcome lacks stable visible paint proof`);
  }
  return attestation;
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
  const clipped = (rect) => {
    const left = Math.max(0, rect.x);
    const top = Math.max(0, rect.y);
    const right = Math.min(window.innerWidth, rect.x + rect.width);
    const bottom = Math.min(window.innerHeight, rect.y + rect.height);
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
    const fractions = [0.15, 0.5, 0.85];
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
    return { samples, targetHits };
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

  return nodes.map((node) => {
    const element = node;
    const rect = element.getBoundingClientRect();
    const viewport = {
      width: window.innerWidth,
      height: window.innerHeight,
    };
    const reasons = [];
    if (!finiteRect(rect)) reasons.push('invalid-geometry');
    if (rect.width <= 0 || rect.height <= 0) reasons.push('zero-area');
    const visibleRect = finiteRect(rect)
      ? clipped(rect)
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
    if (reasons.length === 0 && hits.targetHits === 0) {
      reasons.push('fully-occluded');
    }
    const outcome = reasons.length === 0 ? 'painted' : 'rejected';
    if (outcome === 'painted') reasons.push('painted');
    const focus =
      outcome === 'painted'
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
  });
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
