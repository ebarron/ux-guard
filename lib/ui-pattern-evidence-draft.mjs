import { canonicalJson, sha256 } from './run-contract.mjs';
import { ReviewError } from './review.mjs';
import { readRepositoryFile, writeNewFile } from './review-store.mjs';
import {
  deriveUiPatternOwnerReplacements,
  isUiPatternPrimitiveReference,
  observationSnapshotFromObservation,
  prepareUiPatternReviewDraft,
  serializeUiPatternArtifact,
  uiPatternEvidenceApprovalReconciliations,
  uiPatternEvidenceReconciliation,
  uiPatternVisualProof,
} from './ui-patterns.mjs';
import {
  DEFAULT_UI_PATTERN_PATHS,
  readUiPatternEvidencePack,
  readVisualAsset,
  uiPatternQuietQualification,
  verifiedUiPatternRetirements,
  verifyUiPatternLocalIdContinuities,
} from './ui-pattern-store.mjs';

const kind = 'ux-guard-staged-evidence-dispositions';
const choices = new Set(['correct', 'misclassified', 'not-enough-evidence']);
const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const key = (x) => `${x.useCaseId}\0${x.journeyId}`;

function assets(manifest) {
  const result = new Map();
  for (const { assets: entries } of manifest.patterns) {
    for (const asset of entries) {
      if (result.has(asset.id) && !same(asset, result.get(asset.id))) {
        throw new ReviewError(`Conflicting UI-pattern evidence asset ${asset.id}`);
      }
      result.set(asset.id, asset);
    }
  }
  return result;
}

function qualified(asset, pack) {
  if (!asset || asset.mediaType !== 'image/png' ||
      asset.source.type !== 'executed-browser-journey-context' ||
      asset.source.associationDiagnostic || !asset.source.domRef ||
      asset.paintAttestation?.version !== 2 ||
      uiPatternVisualProof(asset).mode !== 'element-observation') return false;
  const source = asset.source;
  const matching = pack.manifest.journeyCoverage.atomicCheckpoints.filter((cp) =>
    ['useCaseId', 'journeyId', 'variantId', 'checkpoint', 'step'].every((k) =>
      cp[k] === source[k]));
  return matching.length === 1 && matching[0].imageSha256 === asset.sha256 &&
    pack.report.journeys.some((j) => key(j) === key(source) && j.status === 'successful');
}

function validateCoverage(pack) {
  const coverage = pack.manifest.journeyCoverage;
  const observed = new Set(['observed-classified', 'observed-unresolved', 'observed-empty']);
  if (!coverage?.atomicCheckpoints || !pack.manifest.source.journeyPolicySha256 ||
      !pack.manifest.source.contextCollector) {
    throw new ReviewError('Evidence draft requires a complete versioned Browser context manifest');
  }
  const rows = new Map(coverage.journeys.map((row) => [key(row), row]));
  const journeys = new Map(pack.report.journeys.map((j) => [key(j), j]));
  if (rows.size !== coverage.journeys.length ||
      pack.report.journeys.some((j) => j.status === 'successful' && !observed.has(rows.get(key(j))?.status)) ||
      coverage.journeys.some((row) => observed.has(row.status) && journeys.get(key(row))?.status !== 'successful') ||
      coverage.journeys.some((row) => coverage.atomicCheckpoints.filter((cp) => key(row) === key(cp)).length !== row.checkpointCount)) {
    throw new ReviewError('Evidence draft requires one valid context per successful Browser journey');
  }
}

function replacementIdentity(asset) {
  const { source, state, paintAttestation } = asset;
  const { accessibility, ...runtime } = source.runtime;
  return canonicalJson({
    route: source.route, checkpoint: source.checkpoint, step: source.step,
    journey: [source.useCaseId, source.journeyId, source.variantId],
    runtime, text: accessibility.text, state, crop: asset.crop,
    geometry: paintAttestation.geometry.after,
  });
}

function captureRef(asset, snapshot) {
  // The actual media/DOM are bound to the producer's assets, but dispositions
  // apply to the reconstructed semantic observation, not its raw parent class.
  return {
    snapshot,
    screenshot: { path: asset.path, sha256: asset.sha256, crop: asset.crop },
    dom: asset.source.domRef,
    message: asset.source.runtime.accessibility.text,
  };
}

function historyBinding(root) {
  if (!root) return null;
  return {
    root,
    ...Object.fromEntries(['candidate', 'review'].map((name) => {
      const path = DEFAULT_UI_PATTERN_PATHS[name];
      const file = readRepositoryFile(root, path, `UI-pattern historical ${name}`);
      if (!file) throw new ReviewError(`Historical ${name} is unavailable`);
      return [name, { path, sha256: file.sha256 }];
    })),
  };
}

// Called only after regular staged refresh reconstruction and asset verification.
// No output of this function is a candidate, approval, or a policy artifact.
export function planUiPatternEvidenceDraft(previous, next, priorRoot) {
  const prior = readUiPatternEvidencePack(priorRoot, previous.candidate, { archived: true });
  const current = readUiPatternEvidencePack(next.root, next.candidate);
  validateCoverage(current);
  const { candidateCanonicalHash, candidateSha256 } = current.manifest.source;
  const exactPrior = candidateCanonicalHash === previous.candidate.canonicalHash &&
    candidateSha256 === `sha256:${previous.candidateSha256}`;
  const exactDiscovery = candidateCanonicalHash === next.discovery?.canonicalHash &&
    candidateSha256 === `sha256:${next.discovery?.sha256}`;
  if (next.candidate.visualManifest.sha256 === previous.candidate.visualManifest.sha256 ||
      (!exactPrior && !exactDiscovery)) {
    throw new ReviewError('Evidence draft must bind a new complete pack to the exact selected discovery candidate');
  }
  const oldAssets = assets(prior.manifest);
  const newAssets = assets(current.manifest);
  const continuities = verifyUiPatternLocalIdContinuities(next, previous, priorRoot);
  const { witnesses, receipts } = verifiedUiPatternRetirements(next);
  if (receipts.length !== witnesses.length) {
    throw new ReviewError('Evidence draft could not reverify saved proof retirement history');
  }
  const working = [];
  const unresolved = [];
  for (const [patternId, entry] of Object.entries(next.review.evidenceReviews ?? {})) {
    if (isUiPatternPrimitiveReference(next.candidate.patterns.find(({ id }) => id === patternId))) continue;
    if (next.review.decisions[patternId].status !== 'approved') continue;
    const result = uiPatternEvidenceReconciliation(next.candidate, next.review, patternId, witnesses, continuities);
    const newbies = result.observations.filter((o) => o.evidenceStatus === 'new' &&
      !o.flagged && qualified(newAssets.get(o.assetId), current));
    const missing = result.missing.flatMap(({ observationId, expected }) => {
      const asset = oldAssets.get(observationId);
      const previousChoice = entry.observationOverrides[observationId] ??
        entry.variantDefaults[expected.implementationVariantId] ?? entry.familyDefault;
      return qualified(asset, prior) && previousChoice?.disposition === 'correct' ? [{ asset, expected }] : [];
    });
    const missingById = new Map(missing.map(({ asset, expected }) => [asset.id, expected]));
    const availableEdges = missing.flatMap(({ asset, expected }) => newbies
      .filter((o) => expected.implementationVariantId === o.implementationVariantId &&
        replacementIdentity(asset) === replacementIdentity(newAssets.get(o.assetId)))
      .map((o) => [asset.id, o.assetId]));
    const pairs = new Map(availableEdges.filter(([before, after]) =>
      availableEdges.filter(([id]) => id === before).length === 1 &&
      availableEdges.filter(([, id]) => id === after).length === 1).map(([before, after]) => [after, before]));
    for (const observation of newbies) {
      const { assetId } = observation;
      const asset = newAssets.get(assetId);
      const previousId = pairs.get(assetId);
      working.push({
        id: assetId, patternId, classification: previousId ? 'replacement' : 'new',
        current: captureRef(asset, observationSnapshotFromObservation(observation)),
        previous: previousId ? captureRef(oldAssets.get(previousId), missingById.get(previousId)) : null,
      });
    }
    const paired = new Set(pairs.values());
    const remainder = result.missing.filter(({ observationId }) => !paired.has(observationId));
    const other = result.blocking - result.missing.length - newbies.length;
    if (remainder.length || other > 0) unresolved.push({
      patternId, missing: remainder, other,
    });
  }
  const rows = working.sort((a, b) => a.id.localeCompare(b.id));
  if (new Set(rows.map(({ id }) => id)).size !== rows.length) {
    throw new ReviewError('Evidence draft observations must be uniquely associated');
  }
  const binding = {
    candidate: { path: previous.paths.candidate, sha256: previous.candidateSha256, canonicalHash: previous.candidate.canonicalHash },
    savedReview: { path: previous.paths.review, sha256: previous.reviewSha256, revision: previous.review.revision, canonicalHash: previous.review.canonicalHash },
    current: {
      root: next.root, manifest: next.candidate.visualManifest,
      report: current.manifest.source.journeyReport, candidateHash: next.candidate.canonicalHash,
      producerCandidate: { canonicalHash: candidateCanonicalHash, sha256: candidateSha256 },
    },
    prior: { root: priorRoot, manifest: previous.candidate.visualManifest, report: prior.manifest.source.journeyReport },
    history: historyBinding(next.historyRoot),
  };
  const bindingHash = sha256({ binding, rows, unresolved });
  return {
    binding, bindingHash, rows, unresolved,
    image(id, side) {
      const row = rows.find((r) => r.id === id);
      const asset = side === 'previous' ? oldAssets.get(row?.previous?.snapshot.observationId) : newAssets.get(row?.id);
      if (!row || !asset) throw new ReviewError('No verified draft image for this observation');
      return readVisualAsset({ root: side === 'previous' ? priorRoot : next.root }, { asset });
    },
  };
}

export function makeUiPatternEvidenceReceipt(plan, submitted) {
  if (!submitted || submitted.bindingHash !== plan.bindingHash || !Array.isArray(submitted.decisions) ||
      !plan.rows.length || submitted.decisions.length !== plan.rows.length) {
    throw new ReviewError('Draft submission must match all observations in the exact current evidence pack');
  }
  const decisions = new Map();
  for (const { id, disposition, rationale } of submitted.decisions) {
    if (!plan.rows.some((row) => row.id === id) || decisions.has(id) || !choices.has(disposition) ||
        typeof rationale !== 'string' || rationale.length > 2000 ||
        (disposition !== 'correct' && !rationale.trim())) {
      throw new ReviewError('Draft needs one valid disposition per observation and a reason for excluded or insufficient evidence');
    }
    decisions.set(id, { id, disposition, rationale: rationale.trim() });
  }
  return {
    kind, version: 1, status: 'draft-not-authority',
    binding: plan.binding, bindingHash: plan.bindingHash,
    decisions: plan.rows.map(({ id }) => decisions.get(id)),
  };
}

export function writeUiPatternEvidenceReceipt(root, path, plan, submitted) {
  const receipt = makeUiPatternEvidenceReceipt(plan, submitted);
  writeNewFile(root, path, serializeUiPatternArtifact(receipt), 'UI-pattern evidence draft receipt');
  return receipt;
}

export function loadUiPatternEvidenceDispositions(root, path, plan, next) {
  const file = readRepositoryFile(root, path, 'UI-pattern evidence draft receipt');
  if (!file) throw new ReviewError('UI-pattern evidence draft has not been submitted');
  const document = JSON.parse(file.text);
  const receipt = makeUiPatternEvidenceReceipt(plan, document);
  if (file.text !== serializeUiPatternArtifact(receipt)) {
    throw new ReviewError('UI-pattern evidence draft does not match the exact reverified pack and saved authority');
  }
  const appended = structuredClone(next.review);
  const pairs = [];
  for (const { id, disposition, rationale } of receipt.decisions) {
    const { patternId, current, previous } = plan.rows.find((row) => row.id === id);
    const evidence = appended.evidenceReviews[patternId];
    if (Object.hasOwn(evidence.snapshot, id) || Object.hasOwn(evidence.observationOverrides, id)) {
      throw new ReviewError('Evidence draft may not replace an existing saved owner decision');
    }
    evidence.snapshot[id] = current.snapshot;
    evidence.observationOverrides[id] = { expected: current.snapshot, disposition, rationale: rationale || null };
    if (previous && disposition === 'correct') pairs.push({ patternId, previousId: previous.snapshot.observationId, currentId: id });
  }
  const review = prepareUiPatternReviewDraft(appended, next.candidate);
  return {
    review, receipt, receiptSha256: file.sha256,
    replacements: deriveUiPatternOwnerReplacements(next.candidate, review, pairs),
  };
}

// Reporting only. None of these exclusions becomes a continuity, retirement
// or approval. A scope with a different outstanding defect still fails closed.
export function assessUiPatternEvidenceDraft(previous, next, plan, draft, continuities) {
  const { witnesses, receipts, invalidProof } = verifiedUiPatternRetirements(next);
  if (plan.unresolved.length || invalidProof.size || witnesses.length !== receipts.length) {
    throw new ReviewError('Advisory pattern assessment requires fully verified evidence and retirement history');
  }
  const rows = new Map(plan.rows.map((row) => [row.id, row]));
  const exclusions = draft.receipt.decisions
    .filter(({ disposition }) => disposition === 'misclassified')
    .map((choice) => {
      const { patternId, previous, current } = rows.get(choice.id);
      return {
        patternId, observationId: choice.id, previousObservationId: previous?.snapshot.observationId ?? null,
        disposition: choice.disposition, rationale: choice.rationale, current,
        classification: 'out-of-reviewed-pattern-scope',
      };
    });
  const gaps = [];
  const retirements = [];
  for (const result of uiPatternEvidenceApprovalReconciliations(next.candidate, next.review, witnesses, continuities, uiPatternQuietQualification(next))) {
    retirements.push(...(result.retired ?? []));
    if (!result.blocking) continue;
    const { patternId, missing, observations } = result;
    const priorReconciliation = uiPatternEvidenceReconciliation(previous.candidate, previous.review, patternId, [], [], uiPatternQuietQualification(previous));
    const scope = (context) => {
      const { matcher, allowedContexts, supportedStates, supersededBy } = context.candidate.patterns
        .find(({ id }) => id === patternId);
      return { matcher, allowedContexts, supportedStates, supersededBy, decision: context.review.decisions[patternId] };
    };
    const pairs = exclusions.filter((row) => row.patternId === patternId && row.previousObservationId);
    if (!same(scope(previous), scope(next)) || !missing.length ||
        result.blocking !== missing.length || result.counts.effective || result.counts.flagged ||
        observations.some((o) => o.evidenceMode === 'element-observation' &&
          (o.evidenceStatus !== 'misclassified' || !exclusions.some((row) => row.observationId === o.assetId))) ||
        pairs.length !== missing.length || !missing.every(({ observationId, expected }) =>
          pairs.filter(({ previousObservationId }) => previousObservationId === observationId).length === 1 &&
          priorReconciliation.observations.some((o) => o.assetId === observationId && !o.flagged &&
            o.evidenceStatus === 'correct' && o.effective && same(observationSnapshotFromObservation(o), expected)))) {
      throw new ReviewError(`Advisory pattern assessment cannot account for the unresolved proof of ${patternId}`);
    }
    gaps.push({
      patternId, status: 'no-qualifying-current-proof', savedStatus: 'approved',
      reason: 'Previously accepted observations are missing; their only verified replacement candidates were explicitly misclassified by the owner.',
      priorReview: plan.binding.savedReview,
      missingObservationIds: missing.map(({ observationId }) => observationId).sort(),
      exclusions: pairs,
    });
  }
  return { gaps, exclusions, retirements };
}
