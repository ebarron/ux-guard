function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, canonicalValue(value[key])]),
    );
  }
  return value;
}

// Display only. Byte-identical checkpoint images and the same crop establish
// pixel equivalence. Without both a stable element and recorded state, keep the
// occurrence separate. Never infer crop equality across different images.
export function groupEquivalentEvidence(assets, decisionFor, { revealId } = {}) {
  const groups = new Map();
  for (const asset of assets) {
    const {
      useCaseId, journeyId, variantId, step, checkpoint, domRef,
      ...identity
    } = asset.source ?? {};
    const decision = decisionFor(asset);
    const equivalent = asset.id !== revealId &&
      typeof identity.elementFingerprint === 'string' && identity.elementFingerprint &&
      asset.paintAttestation?.identityHash &&
      asset.paintAttestation?.semanticFacts?.interactionStable !== false &&
      identity.runtime?.state && typeof identity.runtime.state === 'object' &&
      !Array.isArray(identity.runtime.state) &&
      Object.keys(identity.runtime.state).length > 0 &&
      /^sha256:[a-f0-9]{64}$/.test(asset.sha256) &&
      !decision.individual && decision.status !== 'conflict';
    const key = equivalent
      ? JSON.stringify(canonicalValue([
          asset.sha256, asset.width, asset.height, asset.crop ?? null,
          asset.focusRect ?? null, asset.state, asset.evidenceMode, identity,
          asset.paintAttestation, asset.reviewProof, asset.semanticAdvisories,
          decision.status, decision.source, decision.flagged, decision.decision,
        ]))
      : asset.id;
    const group = groups.get(key) ?? { representative: asset, occurrences: [] };
    group.occurrences.push(asset);
    groups.set(key, group);
  }
  return [...groups.values()];
}
