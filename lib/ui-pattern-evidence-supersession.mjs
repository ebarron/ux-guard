import { resolve } from 'node:path';
import { canonicalJson, sha256 } from './run-contract.mjs';
import { ReviewError } from './review.mjs';
import { readRepositoryFile, ReviewConflictError, writeNewFile } from './review-store.mjs';
import { loadUiPatternEvidenceDispositions, projectEvidenceChoices, verifiedEvidenceReplacementStage } from './ui-pattern-evidence-draft.mjs';
import { readEvidenceProgress } from './ui-pattern-evidence-progress.mjs';
import { rebindUiPatternReauditContinuities, reconcileUiPatternEvidenceBatch, serializeUiPatternArtifact } from './ui-patterns.mjs';

const policyKind = 'ux-guard-prospective-replacement-policy';
const receiptKind = 'ux-guard-prospective-replacement-receipt';
const label = 'UI-pattern prospective replacement receipt';
const same = (left, right) => canonicalJson(left) === canonicalJson(right);
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const fail = detail => { throw new ReviewError(`Prospective replacements: ${detail}`); };

export function isReplaceableCurrentObservation(observation) {
  return observation?.evidenceMode === 'element-observation' && observation.evidenceStatus === 'new' &&
    !observation.flagged && !observation.effective;
}

function frame({ root, path, plan, pin, policy }) {
  const { inspection, next, continuities, machine } = verifiedEvidenceReplacementStage(plan, pin);
  const { proposalHash, groups } = inspection.metadata;
  if (policy?.kind !== policyKind || policy.version !== 1 || policy.proposalHash !== proposalHash ||
      !Array.isArray(policy.receipts) ||
      policy.receipts.some(entry => !entry || typeof entry.path !== 'string' || !digest(entry.sha256) ||
        !same(Object.keys(entry).sort(), ['path', 'sha256'])) ||
      new Set(policy.receipts.map(entry => entry.path)).size !== policy.receipts.length) {
    fail('requires explicit policy opt-in and unique pins for the exact proposal');
  }
  const checkpoint = readEvidenceProgress(root, path, plan);
  const terminal = readRepositoryFile(root, path, 'UI-pattern evidence draft receipt');
  const submitted = terminal && loadUiPatternEvidenceDispositions(root, path, plan, next);
  if ((checkpoint?.completing && !submitted) || (checkpoint && submitted &&
      (!checkpoint.completing || !same(checkpoint.decisions.map(({ id, disposition, rationale }) =>
        ({ id, disposition, rationale })), submitted.receipt.decisions)))) fail('latest native draft and submission disagree');
  const review = submitted?.review ?? projectEvidenceChoices(next, plan, checkpoint?.decisions ?? []).review;
  const basis = { root: resolve(root), path, checkpoint: checkpoint?.version ?? null,
    ordinaryReceiptSha256: submitted?.receiptSha256 ?? null, reviewHash: review.canonicalHash };
  const basisHash = sha256(basis);
  const byGroup = new Map(groups.map(group => [sha256(group), group]));
  const context = { ...next, review, continuities: [...continuities, ...(submitted?.replacements ??
    rebindUiPatternReauditContinuities(next.candidate, next.review, review, machine))] };
  const reconciled = reconcileUiPatternEvidenceBatch(next.candidate, review,
    groups.map(({ patternId }) => patternId), [], context.continuities);
  const compatible = (group) => {
    const row = reconciled.get(group.patternId);
    return (!group.primary || isReplaceableCurrentObservation(row.observations.find(o => o.assetId === group.primary.id))) &&
      group.archived.every(o => row.missing.some(({ observationId, expected }) =>
      observationId === o.id && same(expected, o.snapshot))) &&
      group.current.every(({ id, snapshot }) => {
        const override = review.evidenceReviews[group.patternId]?.observationOverrides[id];
        return !override || !same(override.expected, snapshot) || override.disposition === 'correct';
      });
  };
  const receiptPath = groupHash => `${path}.prospective-replacements/${proposalHash}-${basisHash}-${groupHash}.json`;
  function receipt(groupHash) {
    const group = byGroup.get(groupHash);
    if (!group || !compatible(group)) fail('group is unknown, no longer missing, or conflicts with a saved disposition');
    return { kind: receiptKind, version: 1,
      effect: group.primary ? 'prospective-current-evidence-replacement' : 'prospective-supersession', decision: 'affirmative',
      proposalHash, bindingHash: plan.bindingHash, basis, groupHash, patternId: group.patternId,
      archivedObservationIds: group.archived.map(o => o.id),
      ...(group.primary ? { supersededPrimaryObservationId: group.primary.id } : {}),
      currentObservationIds: group.current.map(o => o.id) };
  }
  return { proposalHash, basisHash, byGroup, compatible, receiptPath, receipt, context,
    tabComparisons: inspection.tabComparisons };
}

// Read-only until an explicit affirmative request arrives on the native
// Review action. It never writes to the ordinary draft or its terminal slot.
export function prepareProspectiveReplacementReview(input) {
  const state = frame(input);
  const { proposalHash, basisHash, byGroup, compatible, receiptPath, receipt, tabComparisons } = state;
  const { root, policy } = input;
  const groups = [...byGroup].map(([groupHash, group]) => {
    const path = receiptPath(groupHash);
    const file = readRepositoryFile(root, path, label);
    const applicable = compatible(group);
    if (file && (!applicable || file.text !== serializeUiPatternArtifact(receipt(groupHash)))) fail('existing receipt does not match scoped authority');
    const record = file && { path, sha256: file.sha256 };
    const comparison = tabComparisons.get(groupHash);
    const automatic = applicable && Boolean(comparison?.proofs.length);
    return { groupHash, actionable: applicable && !automatic, record,
      pinned: Boolean(record && policy.receipts.some(pin => same(pin, record))),
      ...(comparison ? { tabComparison: { pixelsMatch: comparison.pixelsMatch, issues: comparison.issues, automatic } } : {}) };
  });
  return { proposalHash, basisHash, groups };
}

export function recordProspectiveReplacement(input, submitted, { openedProposalHash, timing } = {}) {
  const { root } = input;
  const verify = () => {
    const { proposalHash, basisHash, receiptPath, receipt } = frame(input);
    if ((openedProposalHash !== undefined && openedProposalHash !== proposalHash) ||
        submitted?.decision !== 'affirmative' || submitted.proposalHash !== proposalHash || submitted.basisHash !== basisHash ||
        !same(Object.keys(submitted).sort(), ['basisHash', 'decision', 'groupHash', 'proposalHash'])) {
      fail('requires an explicit affirmative choice on the latest draft and exact opened proposal');
    }
    return { path: receiptPath(submitted.groupHash), text: serializeUiPatternArtifact(receipt(submitted.groupHash)) };
  };
  // Keep the fresh proof, latest draft and receipt creation in the same
  // synchronous operation. A retry may only reuse a byte-identical receipt.
  const { path, text } = timing ? timing.span('replacement-verify', verify) : verify();
  const persist = () => {
    try {
      writeNewFile(root, path, text, label, { atomic: true, mode: 0o600 });
    } catch (error) {
      if (!(error instanceof ReviewConflictError) || readRepositoryFile(root, path, label)?.text !== text) throw error;
    }
    return { path, sha256: sha256(text) };
  };
  return timing ? timing.span('receipt-write', persist) : persist();
}

export function prospectiveReplacementContext(input) {
  return { ...frame(input).context, prospectiveReplacement: input };
}

// Enrollment and receipt discovery are not authority. The gate uses explicitly
// pinned owner decisions or independently reconstructed native continuity;
// both bind the exact current stage and reviewed context.
export function verifiedProspectiveReplacements(context, input) {
  const state = frame(input);
  const expected = state.context;
  if ((context.evidenceRoot ?? context.root) !== expected.root || context.historyRoot !== expected.historyRoot ||
      context.retirementPolicyPath !== expected.retirementPolicyPath ||
      !same(context.candidate, expected.candidate) || !same(context.review, expected.review)) {
    fail('gate candidate or review does not match the latest verified native stage');
  }
  const used = new Set();
  const recorded = input.policy.receipts.map(pin => {
    const file = readRepositoryFile(input.root, pin.path, label);
    if (!file || file.sha256 !== pin.sha256) fail('missing or changed authority-pinned receipt');
    const document = JSON.parse(file.text);
    if (pin.path !== state.receiptPath(document.groupHash) ||
        file.text !== serializeUiPatternArtifact(state.receipt(document.groupHash)) || used.has(document.groupHash)) {
      fail('stale, duplicate or wrong-scope affirmative receipt');
    }
    used.add(document.groupHash);
    return { ...document, receipt: pin, continuity: document.supersededPrimaryObservationId ? 'not-applicable' : 'not-proven' };
  });
  const automatic = [...state.tabComparisons].flatMap(([groupHash, { proofs }]) => {
    const group = state.byGroup.get(groupHash);
    if (used.has(groupHash) || !proofs.length || !state.compatible(group)) return [];
    return [{ effect: 'verified-historical-continuity', continuity: 'verified', groupHash, patternId: group.patternId,
      archivedObservationIds: proofs.map(proof => proof.fromObservationId),
      currentObservationIds: proofs.map(proof => proof.toObservationId), proofs }];
  });
  return [...recorded, ...automatic];
}
