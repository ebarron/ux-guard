import { paintAttestationProof } from './ui-pattern-collector.mjs';

const TABS_PATTERN = 'ui-pattern.semantic.tabs-navigation';
const SECONDARY_ACTION = 'ui-pattern.semantic.secondary-action';

const contains = (outer, inner) =>
  outer && inner &&
  inner.x >= outer.x && inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

const identifyingRegions = [
  {
    key: 'tab-strip',
    applies: ({ source }) =>
      source?.semanticPatternId === TABS_PATTERN ||
      source?.runtime?.component?.toLowerCase() === 'tabs',
    assess(region, asset) {
      if (region?.status !== 'recorded') {
        return region?.status === 'identity-unavailable'
          ? 'The tablist or its uniquely selected, identifiable tab was not established.'
          : 'No capture-time tab strip and selected-tab evidence was recorded; a tab panel alone does not prove Tab navigation.';
      }
      const viewport = asset.paintAttestation?.geometry?.viewport;
      const sameViewport = (paint) =>
        viewport?.width === paint?.geometry?.viewport?.width &&
        viewport?.height === paint?.geometry?.viewport?.height;
      if (
        typeof region.selectedLabel !== 'string' ||
        !region.selectedLabel.trim() ||
        region.strip?.version !== 2 ||
        region.selected?.version !== 2 ||
        !paintAttestationProof(region.strip).eligible ||
        !paintAttestationProof(region.selected).eligible ||
        !sameViewport(region.strip) ||
        !sameViewport(region.selected) ||
        !contains(region.strip.geometry.visible, region.selected.geometry.after)
      ) {
        return 'The tab strip and the complete selected tab were not both visibly paint-attested at capture time.';
      }
      return null;
    },
    crop: (region) => region.strip.geometry.visible,
    description: (region) => `Selected tab: ${region.selectedLabel}`,
  },
];

export function assessIdentifyingRegion(asset) {
  const requirement = identifyingRegions.find(({ applies }) => applies(asset));
  if (!requirement) return null;
  const region = asset.paintAttestation?.identifyingRegions?.[requirement.key];
  const diagnostic = requirement.assess(region, asset);
  if (diagnostic) return { code: `${requirement.key}-insufficient`, diagnostic };
  const rect = requirement.crop(region);
  const x = Math.floor(rect.x);
  const y = Math.floor(rect.y);
  const crop = {
    x,
    y,
    width: Math.ceil(rect.x + rect.width) - x,
    height: Math.ceil(rect.y + rect.height) - y,
  };
  if (!contains(asset.crop, crop)) {
    return {
      code: `${requirement.key}-outside-crop`,
      diagnostic: 'The attested identifying region is outside the observation crop; keep this checkpoint as context.',
    };
  }
  return { crop, description: requirement.description(region), code: `${requirement.key}-attested` };
}

// These advisories never set associationDiagnostic, classify an observation, or
// enter reconciliation. A trigger can also be a valid secondary action.
const semanticChecks = [
  {
    patternId: SECONDARY_ACTION,
    check(asset) {
      const runtime = asset.source.runtime ?? {};
      if (
        runtime.role !== 'button' &&
        runtime.nativeSemantics?.tag !== 'button' &&
        asset.paintAttestation?.semanticFacts?.button !== true
      ) return null;
      const popup = asset.paintAttestation?.semanticFacts?.hasPopup ??
        runtime.accessibility?.ariaHasPopup;
      const kind = popup === true || popup === 'true' || popup === 'menu'
        ? 'menu' : popup === 'dialog' ? 'dialog' : null;
      if (!kind) return null;
      return {
        code: 'secondary-action-popup-trigger',
        diagnostic: `Recorded trigger semantics: ${kind}. Check whether this trigger also serves as a secondary action here. Classification is unchanged.`,
      };
    },
  },
];

export function uiPatternSemanticAdvisories(asset) {
  if (asset.kind !== 'context') return [];
  return semanticChecks
    .filter(({ patternId }) => patternId === asset.source?.semanticPatternId)
    .map(({ check }) => check(asset))
    .filter(Boolean);
}

const controlKinds = ['sort', 'tab', 'pagination', 'close'];
const hash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function checkpointKey(value) {
  const fields = ['useCaseId', 'journeyId', 'variantId', 'step', 'checkpoint'];
  if (fields.some((key) => typeof value?.[key] !== 'string' || !value[key])) {
    return null;
  }
  const image = typeof value.imageSha256 === 'string'
    ? value.imageSha256.replace(/^sha256:/, '')
    : null;
  if (!hash(image)) return null;
  return JSON.stringify([...fields.map((key) => value[key]), image]);
}

export function uiPatternAtomicCoverage(candidate) {
  const checkpoints = new Map();
  const unkeyed = new Set();
  for (const entry of [...candidate.patterns, ...(candidate.implementationVariants ?? [])]) {
    for (const asset of entry.visualEvidence?.assets ?? []) {
      if (asset.kind !== 'context') continue;
      const key = checkpointKey({ ...asset.source, imageSha256: asset.sha256 });
      if (!key) {
        unkeyed.add(asset.id);
        continue;
      }
      const row = checkpoints.get(key) ?? { linked: new Set(), completeLinkage: true };
      const identity = asset.paintAttestation?.semanticFacts?.nodeIdentityHash;
      if (hash(identity)) row.linked.add(identity);
      else row.completeLinkage = false;
      checkpoints.set(key, row);
    }
  }

  const inventories = new Map();
  const rows = candidate.contextCoverage?.atomicCheckpoints;
  for (const row of Array.isArray(rows) ? rows : []) {
    const key = checkpointKey(row);
    if (!key || !checkpoints.has(key)) continue;
    // Ambiguous inventory is unavailable, not an empty checkpoint.
    inventories.set(key, inventories.has(key) ? null : row.inventory);
  }
  const byKind = Object.fromEntries(controlKinds.map((kind) =>
    [kind, { observed: 0, potential: 0, notReviewable: 0, examples: [] }],
  ));
  let recordedCheckpoints = 0;
  let unlinkedCheckpoints = 0;
  for (const [key, { linked, completeLinkage }] of [...checkpoints].sort(([a], [b]) => a.localeCompare(b))) {
    const inventory = inventories.get(key);
    if (inventory?.version !== 1 || !Array.isArray(inventory.controls)) continue;
    if (inventory.controls.some((control) =>
      !controlKinds.includes(control?.kind) || !hash(control.nodeIdentityHash) ||
      !['painted', 'clipped', 'not-painted', 'unstable'].includes(control.status) ||
      typeof control.label !== 'string'
    )) continue;
    const ids = new Set(inventory.controls.map(({ nodeIdentityHash }) => nodeIdentityHash));
    if (ids.size !== inventory.controls.length) continue;
    recordedCheckpoints += 1;
    if (!completeLinkage) unlinkedCheckpoints += 1;
    const [useCaseId, journeyId, variantId, step, checkpoint] = JSON.parse(key);
    for (const control of [...inventory.controls].sort((a, b) =>
      a.nodeIdentityHash.localeCompare(b.nodeIdentityHash))) {
      if (linked.has(control.nodeIdentityHash)) byKind[control.kind].observed += 1;
      else if (control.status !== 'painted') byKind[control.kind].notReviewable += 1;
      else if (completeLinkage) {
        byKind[control.kind].potential += 1;
        if (byKind[control.kind].examples.length < 3) {
          byKind[control.kind].examples.push({
            label: control.label || 'No label recorded',
            useCaseId, journeyId, variantId, step, checkpoint,
          });
        }
      }
    }
  }
  return {
    recordedCheckpoints,
    unavailableCheckpoints: checkpoints.size - recordedCheckpoints,
    unlinkedCheckpoints,
    unkeyedObservations: unkeyed.size,
    byKind,
  };
}
