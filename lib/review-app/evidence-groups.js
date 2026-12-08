function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, canonicalValue(value[key])]),
    );
  }
  return value;
}

// Display only. Normally equivalence requires the same image, crop and
// element. Captured row disclosures may also share one representative of an
// identical control template in the same image, not the same target or pixels.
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
    const repetition = asset.reviewDisclosure?.repeatKey;
    const decisionKey = [decision.status, decision.source, decision.flagged, decision.decision];
    const key = !equivalent
      ? asset.id
      : JSON.stringify(canonicalValue(repetition && asset.crop
        ? [
          'row-disclosure', useCaseId, checkpoint, identity.route,
          asset.sha256, asset.width, asset.height, repetition, asset.reviewDisclosure.state,
          asset.crop.x, asset.crop.width, asset.crop.height, asset.focusRect ?? null,
          asset.state, asset.evidenceMode, identity.patternVariantId, identity.runtime,
          asset.paintAttestation.visibility, asset.reviewVariant, decisionKey,
        ]
        : [
          asset.sha256, asset.width, asset.height, asset.crop ?? null,
          asset.focusRect ?? null, asset.state, asset.evidenceMode, identity,
          asset.paintAttestation, asset.reviewProof, asset.semanticAdvisories, asset.reviewVariant,
          asset.reviewDisclosure, decisionKey,
        ]));
    const group = groups.get(key) ?? { representative: asset, occurrences: [] };
    group.occurrences.push(asset);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function evidenceReviewVariantGroups(checkpoints) {
  const sections = new Map();
  for (const checkpoint of checkpoints) {
    const variant = checkpoint.checkpoint.reviewVariant ?? null;
    const section = sections.get(variant?.key) ?? { variant, checkpoints: [] };
    section.checkpoints.push(checkpoint);
    sections.set(variant?.key, section);
  }
  return [...sections.values()];
}
