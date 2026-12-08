// The server supplies verified witnesses. The browser only rechecks whether
// the owner's current draft still allows that proof to cover the old sighting.
export function coveredProofRetirements(entry, decision, witnesses, isAccepted) {
  const sameSnapshot = (left, right) =>
    Boolean(left && right) &&
    Object.keys(left).length === Object.keys(right).length &&
    Object.keys(right).every((key) => left[key] === right[key]);
  const plainCorrect = (id, variantId) => {
    const disposition = entry.variantDefaults[variantId] ?? entry.familyDefault;
    return !entry.observationOverrides[id] &&
      disposition?.disposition === 'correct' && !disposition.rationale?.trim();
  };
  return witnesses.filter(({ previous, replacement, allowedContexts }) => {
    const id = previous.snapshot.observationId;
    const replacementId = replacement.snapshot.observationId;
    return (
      Boolean(entry) &&
      !decision?.rationale?.trim() &&
      JSON.stringify(decision?.allowedContexts) === JSON.stringify(allowedContexts) &&
      sameSnapshot(entry.snapshot[id], previous.snapshot) &&
      plainCorrect(id, previous.snapshot.implementationVariantId) &&
      sameSnapshot(entry.snapshot[replacementId], replacement.snapshot) &&
      plainCorrect(replacementId, replacement.snapshot.implementationVariantId) &&
      isAccepted(replacementId)
    );
  });
}
