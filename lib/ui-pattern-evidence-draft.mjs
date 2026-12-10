import { NOTIFICATION_INSTANCE_ID } from './ui-pattern-local-id.mjs';
import { capturedDomResolver } from './ui-pattern-captured-dom.mjs';
import { assessmentTarget, evidenceAssessmentRequest } from './ui-pattern-evidence-assessment.mjs';
import { evidenceRecommendations } from './ui-pattern-review-recommendations.mjs';
import { canonicalJson, sha256 } from './run-contract.mjs';
import { ReviewError } from './review.mjs';
import { readRepositoryFile, writeNewFile } from './review-store.mjs';
import {
  deriveUiPatternOwnerReplacements,
  isUiPatternPrimitiveReference,
  observationSnapshotFromObservation,
  prepareUiPatternReviewDraft,
  rebindUiPatternReauditContinuities,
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

function capturePresentation(asset) {
  const { runtime, semanticReason } = asset.source;
  const { crop, width, height, paintAttestation } = asset;
  // This is a view onto the exact PNG. Do not guess from the page layout
  // if the producer did not supply valid screenshot-relative coordinates.
  const bounds = [width, height].every(n => Number.isInteger(n) && n > 0) && crop &&
    [crop.x, crop.y, crop.width, crop.height].every(Number.isFinite) &&
    crop.x >= 0 && crop.y >= 0 && crop.width > 0 && crop.height > 0 &&
    crop.x + crop.width <= width && crop.y + crop.height <= height ? { crop, width, height } : null;
  return {
    bounds,
    role: runtime.role,
    tag: runtime.nativeSemantics?.tag ?? null,
    ariaLabel: runtime.accessibility.ariaLabel,
    ancestry: Object.keys(runtime.ancestry ?? {}).filter(key => runtime.ancestry[key]),
    reason: semanticReason,
    paint: paintAttestation?.hitTest ? {
      hits: paintAttestation.hitTest.targetHits, samples: paintAttestation.hitTest.samples,
    } : null,
  };
}

function patternCriterion(pattern, decisions) {
  return {
    name: pattern.name,
    definition: pattern.description,
    purpose: pattern.purpose,
    whenToUse: pattern.whenToUse,
    whenNotToUse: pattern.whenNotToUse,
    allowedContexts: decisions[pattern.id]?.allowedContexts ?? [],
  };
}

function draftPresentation(previous, rows, unresolved, oldAssets, newAssets) {
  const relevant = new Set([...rows, ...unresolved].map(row => row.patternId));
  const families = Object.fromEntries(previous.candidate.patterns.filter(pattern => relevant.has(pattern.id))
    .map(pattern => [pattern.id, patternCriterion(pattern, previous.review.decisions)]));
  return {
    families,
    captures: Object.fromEntries(rows.map(row => [row.id, {
      current: capturePresentation(newAssets.get(row.id)),
      previous: row.previous ? capturePresentation(oldAssets.get(row.previous.snapshot.observationId)) : null,
    }])),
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

function receiptPlan(plan, { version, bindingHash }) {
  if (version === 1 && plan.legacy) return plan.legacy;
  return version === 2 && plan.preNotification && plan.preNotification.bindingHash === bindingHash
    ? plan.preNotification : plan;
}

// Called only after regular staged refresh reconstruction and asset verification.
// No output of this function is a candidate, approval, or a policy artifact.
export function planUiPatternEvidenceDraft(previous, next, priorRoot, { recommendationSurfaces } = {}) {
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
  const reaudit = next.retirementPolicyPath ? verifyUiPatternLocalIdContinuities(next, previous, priorRoot, {
    reauditPolicyPath: next.retirementPolicyPath, notificationInstances: true,
  }) : [];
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
  const originalRows = working.sort((a, b) => a.id.localeCompare(b.id));
  if (new Set(originalRows.map(({ id }) => id)).size !== originalRows.length) {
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
  // Only an exact, uniquely paired draft row can become machine-verified
  // continuity. Keep the v1 projection byte-identical for old receipts.
  const byCurrent = new Map(reaudit.map(proof => [proof.toObservationId, proof]));
  const verified = originalRows.flatMap(row => {
    const proof = byCurrent.get(row.id);
    if (!proof || proof.patternId !== row.patternId ||
        proof.fromObservationId !== row.previous?.snapshot.observationId) return [];
    const { patternId, relationship, fromObservationId, toObservationId,
      priorManifestSha256, currentManifestSha256, priorDomSha256, currentDomSha256, reaudit } = proof;
    return [{ proof, row, match: { patternId, relationship, fromObservationId, toObservationId,
      priorManifestSha256, currentManifestSha256, priorDomSha256, currentDomSha256, ...reaudit } }];
  });
  function projection(items) {
    const carried = items.map(({ row, match }) => ({ row, match }));
    const carriedIds = new Set(carried.map(({ row }) => row.id));
    const rows = originalRows.filter(({ id }) => !carriedIds.has(id));
    const bindingHash = sha256({ binding, rows, unresolved,
      ...(carried.length ? { carried: carried.map(({ match }) => match) } : {}),
    });
    return { binding, bindingHash, rows, unresolved, carried, machine: items.map(({ proof }) => proof) };
  }
  const currentPlan = projection(verified);
  const oldMatches = verified.filter(({ proof }) => proof.relationship !== NOTIFICATION_INSTANCE_ID);
  // An existing v2 draft may already contain the owner's choice for a new
  // automatic match. Recompute the exact old projection; never replace it.
  const preNotification = oldMatches.length && oldMatches.length < verified.length ? projection(oldMatches) : null;
  const presentation = draftPresentation(previous, originalRows, unresolved, oldAssets, newAssets);
  let assessmentRequest;
  if (recommendationSurfaces) {
    const verifiedImages = new Map();
    const resolveCapture = (root) => capturedDomResolver(ref => readRepositoryFile(root, ref.path, 'Evidence DOM capture')?.text);
    const currentCapture = resolveCapture(next.root);
    const previousCapture = resolveCapture(priorRoot);
    const verify = (root, asset) => {
      const key = canonicalJson([root, asset.path, asset.sha256, asset.mediaType]);
      if (!verifiedImages.has(key)) {
        try {
          readVisualAsset({ root }, { asset });
          verifiedImages.set(key, true);
        } catch { verifiedImages.set(key, false); }
      }
      return verifiedImages.get(key);
    };
    presentation.recommendations = evidenceRecommendations({
      rows: currentPlan.rows, candidate: next.candidate, decisions: next.review.decisions, assets: newAssets,
      surfaces: recommendationSurfaces(current.report.run.provenance.candidate.commit),
      capture: currentCapture,
      verifyImage: asset => verify(next.root, asset),
    });
    const decisions = previous.review.decisions;
    const coreCatalog = previous.candidate.patterns
      .filter(pattern => decisions[pattern.id]?.status === 'approved' && !isUiPatternPrimitiveReference(pattern))
      .map(pattern => ({ id: pattern.id, ...patternCriterion(pattern, decisions), supportedStates: pattern.supportedStates }))
      .sort((a, b) => a.id.localeCompare(b.id));
    const { request, groups } = evidenceAssessmentRequest({ plan: currentPlan, presentation, oldAssets, newAssets, coreCatalog,
      currentFacts: (asset, capture) => assessmentTarget(asset, capture, currentCapture, value => verify(next.root, value)),
      priorFacts: (asset, capture) => assessmentTarget(asset, capture, previousCapture, value => verify(priorRoot, value)),
    });
    presentation.controlGroups = groups;
    presentation.assessmentBlockers = Object.fromEntries(request.observations.filter(row => row.assessmentBlocked)
      .map(row => [row.id, row.assessmentBlocked]));
    assessmentRequest = request;
  }
  return {
    ...currentPlan,
    legacy: projection([]),
    preNotification,
    assessmentRequest,
    // Display data is verified from the same packs, but is not part of the
    // existing draft format and cannot become an evidence disposition.
    presentation,
    image(id, side) {
      const row = originalRows.find((r) => r.id === id);
      const asset = side === 'previous' ? oldAssets.get(row?.previous?.snapshot.observationId) : newAssets.get(row?.id);
      if (!row || !asset) throw new ReviewError('No verified draft image for this observation');
      return readVisualAsset({ root: side === 'previous' ? priorRoot : next.root }, { asset });
    },
  };
}

export function makeUiPatternEvidenceReceipt(plan, submitted) {
  const carried = plan.carried ?? [];
  if (!submitted || submitted.bindingHash !== plan.bindingHash || !Array.isArray(submitted.decisions) ||
      (!plan.rows.length && !carried.length) || submitted.decisions.length !== plan.rows.length) {
    throw new ReviewError('Draft submission must match all human decisions in the exact current evidence pack');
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
    kind, version: carried.length ? 2 : 1, status: 'draft-not-authority',
    binding: plan.binding, bindingHash: plan.bindingHash,
    decisions: plan.rows.map(({ id }) => decisions.get(id)),
    ...(carried.length ? { carried: carried.map(({ match }) => match) } : {}),
  };
}

export function writeUiPatternEvidenceReceipt(root, path, plan, submitted) {
  const receipt = makeUiPatternEvidenceReceipt(plan, submitted);
  writeNewFile(root, path, serializeUiPatternArtifact(receipt), 'UI-pattern evidence draft receipt', { atomic: true, mode: 0o600 });
  return receipt;
}

export function loadUiPatternEvidenceDispositions(root, path, plan, next) {
  const file = readRepositoryFile(root, path, 'UI-pattern evidence draft receipt');
  if (!file) throw new ReviewError('UI-pattern evidence draft has not been submitted');
  const document = JSON.parse(file.text);
  const selected = receiptPlan(plan, document);
  const receipt = makeUiPatternEvidenceReceipt(selected, document);
  if (file.text !== serializeUiPatternArtifact(receipt)) {
    throw new ReviewError('UI-pattern evidence draft does not match the exact reverified pack and saved authority');
  }
  const appended = structuredClone(next.review);
  const pairs = [];
  for (const { id, disposition, rationale } of receipt.decisions) {
    const { patternId, current, previous } = selected.rows.find((row) => row.id === id);
    const evidence = appended.evidenceReviews[patternId];
    if (Object.hasOwn(evidence.snapshot, id) || Object.hasOwn(evidence.observationOverrides, id)) {
      throw new ReviewError('Evidence draft may not replace an existing saved owner decision');
    }
    evidence.snapshot[id] = current.snapshot;
    evidence.observationOverrides[id] = { expected: current.snapshot, disposition, rationale: rationale || null };
    if (previous && disposition === 'correct') pairs.push({ patternId, previousId: previous.snapshot.observationId, currentId: id });
  }
  const review = prepareUiPatternReviewDraft(appended, next.candidate);
  const carry = rebindUiPatternReauditContinuities(next.candidate, next.review, review, selected.machine ?? []);
  return {
    review, receipt, receiptSha256: file.sha256,
    replacements: [...deriveUiPatternOwnerReplacements(next.candidate, review, pairs), ...carry],
  };
}

// Reporting only. None of these exclusions becomes a continuity, retirement
// or approval. A scope with a different outstanding defect still fails closed.
export function assessUiPatternEvidenceDraft(previous, next, plan, draft, continuities) {
  const { witnesses, receipts, invalidProof } = verifiedUiPatternRetirements(next);
  if (plan.unresolved.length || invalidProof.size || witnesses.length !== receipts.length) {
    throw new ReviewError('Advisory pattern assessment requires fully verified evidence and retirement history');
  }
  const rows = new Map(receiptPlan(plan, draft.receipt).rows.map((row) => [row.id, row]));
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
