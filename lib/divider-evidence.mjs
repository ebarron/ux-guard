export const UI_PATTERN_DIVIDER_STRUCTURE_VERSION = 1;
export const UI_PATTERN_DIVIDER_LABEL_MIN_HEIGHT = 12;

const DIVIDER_KEYS = Object.freeze({
  vertical: 'vertical-inline-separator',
  labelled: 'labeled-horizontal-section-divider',
  unlabelled: 'unlabeled-horizontal-divider',
});

export function classifyRuntimeDividerAsset(asset) {
  const source = asset?.source;
  if (!isRuntimeDividerSource(source)) {
    return {
      status: 'not-applicable',
      semanticKey: null,
      structure: null,
      diagnostic: null,
    };
  }
  if (
    typeof source.domRef?.path !== 'string' ||
    typeof source.domRef?.sha256 !== 'string'
  ) {
    return unresolved(
      'divider-dom-snapshot-missing',
      'Runtime Divider evidence has no hash-bound DOM snapshot; divider structure remains unresolved.',
    );
  }
  const runtime = source.runtime ?? {};
  if (runtime.role?.toLowerCase() !== 'separator') {
    return unresolved(
      'divider-separator-semantics-missing',
      'The observed Divider does not expose separator semantics in the runtime DOM record.',
    );
  }
  const rect =
    asset.paintAttestation?.geometry?.after ??
    asset.paintAttestation?.geometry?.visible ??
    asset.crop;
  if (!validPositiveRect(rect)) {
    return unresolved(
      'divider-geometry-missing',
      'The observed Divider lacks finite runtime geometry; orientation remains unresolved.',
    );
  }
  const geometryOrientation = orientationFromGeometry(rect);
  const explicitOrientation = normalizedOrientation(
    runtime.accessibility?.ariaOrientation ??
    runtime.nativeSemantics?.ariaOrientation ??
    runtime.props?.orientation,
  );
  if (
    explicitOrientation &&
    geometryOrientation &&
    explicitOrientation !== geometryOrientation
  ) {
    return unresolved(
      'divider-orientation-conflict',
      `The runtime separator declares ${explicitOrientation} orientation but its geometry is ${geometryOrientation}; the observation remains unresolved.`,
      dividerStructure({
        rect,
        orientation: null,
        label: runtime.accessibility?.text,
        reasonCodes: ['orientation-conflict'],
      }),
    );
  }
  const orientation = explicitOrientation ?? geometryOrientation;
  if (!orientation) {
    return unresolved(
      'divider-orientation-ambiguous',
      'The runtime separator has no explicit orientation and its geometry does not establish a stable horizontal or vertical axis.',
      dividerStructure({
        rect,
        orientation: null,
        label: runtime.accessibility?.text,
        reasonCodes: ['orientation-ambiguous'],
      }),
    );
  }
  const label = normalizeText(runtime.accessibility?.text);
  const labelled = label.length > 0;
  const labelGeometryVisible =
    labelled &&
    orientation === 'horizontal' &&
    rect.height >= UI_PATTERN_DIVIDER_LABEL_MIN_HEIGHT;
  if (labelled && !labelGeometryVisible) {
    return unresolved(
      'divider-label-visibility-ambiguous',
      'The separator records descendant text, but its orientation or minor-axis geometry cannot establish a visible section label.',
      dividerStructure({
        rect,
        orientation,
        label,
        reasonCodes: ['label-visibility-ambiguous'],
      }),
    );
  }
  const semanticKey =
    orientation === 'vertical'
      ? DIVIDER_KEYS.vertical
      : labelled
        ? DIVIDER_KEYS.labelled
        : DIVIDER_KEYS.unlabelled;
  const structure = dividerStructure({
    rect,
    orientation,
    label,
    reasonCodes: [
      explicitOrientation
        ? 'explicit-runtime-orientation'
        : 'geometry-derived-orientation',
      labelled ? 'visible-label-text' : 'no-visible-label-text',
    ],
  });
  return {
    status: 'classified',
    semanticKey,
    structure,
    diagnostic: null,
    reasonCode: 'divider-structure-classified',
    matchedBy:
      `${explicitOrientation ? 'runtime-orientation' : 'runtime-geometry'}+` +
      `${labelled ? 'visible-label' : 'unlabelled'}`,
  };
}

function dividerStructure({
  rect,
  orientation,
  label,
  reasonCodes,
}) {
  const normalizedLabel = normalizeText(label);
  return {
    version: UI_PATTERN_DIVIDER_STRUCTURE_VERSION,
    id:
      orientation === 'vertical'
        ? DIVIDER_KEYS.vertical
        : orientation === 'horizontal' && normalizedLabel
          ? DIVIDER_KEYS.labelled
          : orientation === 'horizontal'
            ? DIVIDER_KEYS.unlabelled
            : 'ambiguous-divider-structure',
    orientation,
    labelled: normalizedLabel.length > 0,
    labelTextLength: normalizedLabel.length,
    geometry: cloneRect(rect),
    reasonCodes,
  };
}

function orientationFromGeometry(rect) {
  if (rect.height >= rect.width * 3 && rect.width <= 8) {
    return 'vertical';
  }
  if (
    rect.width >= rect.height * 3 &&
    (
      rect.height <= 8 ||
      rect.height >= UI_PATTERN_DIVIDER_LABEL_MIN_HEIGHT
    )
  ) {
    return 'horizontal';
  }
  return null;
}

function normalizedOrientation(value) {
  const normalized = normalizeText(value).toLowerCase();
  return ['horizontal', 'vertical'].includes(normalized)
    ? normalized
    : null;
}

function isRuntimeDividerSource(source) {
  const component = source?.runtime?.component?.toLowerCase();
  const role = source?.runtime?.role?.toLowerCase();
  return component === 'divider' || role === 'separator';
}

function unresolved(reasonCode, diagnostic, structure = null) {
  return {
    status: 'unresolved',
    semanticKey: null,
    structure,
    diagnostic,
    reasonCode,
    matchedBy: null,
  };
}

function validPositiveRect(rect) {
  return (
    rect &&
    ['x', 'y', 'width', 'height'].every((field) =>
      Number.isFinite(rect[field]),
    ) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

function cloneRect(rect) {
  return {
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
  };
}

function normalizeText(value) {
  return typeof value === 'string'
    ? value.replace(/\s+/g, ' ').trim()
    : '';
}
