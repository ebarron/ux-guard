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
  parseUiPatternCandidate,
  parseUiPatternReview,
  prepareUiPatternReviewDraft,
  rebindUiPatternReauditContinuities,
  reconcileUiPatternEvidenceBatch,
  serializeUiPatternArtifact,
  uiPatternEvidenceApprovalReconciliations,
  uiPatternEvidenceReconciliation,
  uiPatternVisualProof,
} from './ui-patterns.mjs';
import {
  DEFAULT_UI_PATTERN_PATHS,
  inspectUiPatternReplacementProposal,
  readBoundUiPatternJourneyPolicy,
  readUiPatternEvidencePack,
  readVisualAsset,
  uiPatternQuietQualification,
  verifiedUiPatternRetirements,
  verifyUiPatternLocalIdContinuities,
} from './ui-pattern-store.mjs';

export { uiPatternRefreshApprovalReconciliations, verifyUiPatternRefreshApprovals } from './ui-pattern-store.mjs';
export { prepareProspectiveReplacementReview, prospectiveReplacementContext } from './ui-pattern-evidence-supersession.mjs';

const kind = 'ux-guard-staged-evidence-dispositions';
const choices = new Set(['correct', 'misclassified', 'not-enough-evidence']);
const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const key = (x) => `${x.useCaseId}\0${x.journeyId}`;
const handoffFrames = new WeakMap();
const replacementStages = new WeakMap();

// Only a privately rebuilt native plan can supply the stage used for owner
// supersession. An exported plan, advisory report or lookalike is not a plan.
export function verifiedEvidenceReplacementStage(plan, pin) {
  const verify = replacementStages.get(plan);
  if (!verify) throw new ReviewError('Prospective replacements require a natively rebuilt evidence plan');
  return verify(pin);
}

// Handoffs accept plans rebuilt in this process, never exported plan JSON. This
// also protects the plan's bound rows from changes after reconstruction.
export function verifiedEvidenceHandoffFrame(plan) {
  const verify = handoffFrames.get(plan);
  if (!verify) throw new ReviewError('Evidence handoff requires a natively rebuilt evidence plan');
  return verify();
}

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
  const families = Object.keys(next.review.evidenceReviews ?? {}).filter(patternId =>
    !isUiPatternPrimitiveReference(next.candidate.patterns.find(({ id }) => id === patternId)) &&
    next.review.decisions[patternId].status === 'approved');
  const reconciliations = reconcileUiPatternEvidenceBatch(next.candidate, next.review, families, witnesses, continuities);
  for (const [patternId, result] of reconciliations) {
    const entry = next.review.evidenceReviews[patternId];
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
  const stageReviewHash = next.review.canonicalHash;
  const result = {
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
    inspectReplacements(pin) {
      return verifiedEvidenceReplacementStage(result, pin).inspection;
    },
  };
  const signature = sha256([result.bindingHash, result.binding, result.rows, result.unresolved, result.carried]);
  replacementStages.set(result, pin => {
    if (next.review.canonicalHash !== stageReviewHash ||
        signature !== sha256([result.bindingHash, result.binding, result.rows, result.unresolved, result.carried]) ||
        !same(historyBinding(next.historyRoot), result.binding.history)) {
      throw new ReviewError('Replacement proposal stage or archive changed after verification');
    }
    const inspection = inspectUiPatternReplacementProposal({ ...next, continuities: [...continuities, ...currentPlan.machine] },
      result.binding, result.bindingHash, pin);
    return { inspection, next, continuities, machine: currentPlan.machine };
  });
  // Only Save-as-successor uses this stricter, read-only path. Legacy planning,
  // working slots and completed receipt verification retain their contracts.
  handoffFrames.set(result, () => {
    if (signature !== sha256([result.bindingHash, result.binding, result.rows, result.unresolved, result.carried])) {
      throw new ReviewError('Evidence handoff plan changed after verification');
    }
    const savedCandidate = readRepositoryFile(priorRoot, previous.paths.candidate, 'UI-pattern candidate for evidence handoff');
    const savedReview = readRepositoryFile(priorRoot, previous.paths.review, 'UI-pattern review for evidence handoff');
    if (savedCandidate?.sha256 !== result.binding.candidate.sha256 || savedReview?.sha256 !== result.binding.savedReview.sha256) {
      throw new ReviewError('Evidence handoff requires the exact archived candidate and saved review');
    }
    const baseCandidate = parseUiPatternCandidate(savedCandidate.text);
    const baseReview = parseUiPatternReview(savedReview.text, baseCandidate);
    const currentCandidate = parseUiPatternCandidate(serializeUiPatternArtifact(next.candidate));
    const currentReview = parseUiPatternReview(serializeUiPatternArtifact(next.review), currentCandidate);
    if (!same(baseCandidate, previous.candidate) || !same(baseReview, previous.review) ||
        currentCandidate.canonicalHash !== result.binding.current.candidateHash) {
      throw new ReviewError('Evidence handoff cannot use a different candidate or saved pattern decisions');
    }
    const freshPrior = readUiPatternEvidencePack(priorRoot, baseCandidate, { archived: true });
    const freshCurrent = readUiPatternEvidencePack(next.root, currentCandidate);
    if (!same(freshPrior.manifest, prior.manifest) || !same(freshCurrent.manifest, current.manifest) ||
        !same(historyBinding(next.historyRoot), result.binding.history)) {
      throw new ReviewError('Evidence handoff pack or archived history changed after verification');
    }
    const retirement = verifiedUiPatternRetirements(next);
    if (retirement.invalidProof.size || retirement.receipts.length !== retirement.witnesses.length) {
      throw new ReviewError('Evidence handoff archive retirement proof did not reverify');
    }
    const policy = (pack) => readBoundUiPatternJourneyPolicy(pack.root, next.retirementPolicyPath, pack.manifest, 'Evidence handoff').policy;
    if (!next.retirementPolicyPath) throw new ReviewError('Evidence handoff requires a bound Browser journey policy');
    const oldPolicy = policy(freshPrior), newPolicy = policy(freshCurrent);
    const pattern = (patterns, id) => {
      const { name, description, purpose, whenToUse, whenNotToUse, supportedStates, allowedContexts, matcher, supersededBy } =
        patterns.find(row => row.id === id);
      return { name, description, purpose, whenToUse, whenNotToUse, supportedStates, allowedContexts, matcher, supersededBy };
    };
    const runtime = (pack, bound, candidate, asset, ref) => {
      if (!qualified(asset, pack) || !same(captureRef(asset, ref.snapshot), ref)) return null;
      const { state, width, height, paintAttestation, focusRect, source } = asset;
      const journal = bound.journeys.filter(row => key(row) === key(source));
      const execution = pack.report.journeys.filter(row => key(row) === key(source));
      const coverage = bound.coverage.filter(row => row.useCaseId === source.useCaseId)
        .flatMap(row => row.requiredVariants.filter(v => v.journeyId === source.journeyId && v.variantId === source.variantId));
      if (journal.length !== 1 || coverage.length !== 1 || execution.length !== 1 ||
          journal[0].approval.status !== 'owner-approved' || journal[0].automation.status !== 'bound') return null;
      const dom = readRepositoryFile(pack.root, ref.dom.path, 'Evidence handoff context DOM');
      if (dom?.sha256 !== ref.dom.sha256) return null;
      try { readVisualAsset({ root: pack.root }, { asset }); } catch { return null; }
      const { domRef: _location, ...association } = source;
      const { path: _image, ...screenshot } = ref.screenshot;
      const variant = candidate.implementationVariants?.find(v => v.id === ref.snapshot.implementationVariantId);
      return { snapshot: ref.snapshot, screenshot, domSha256: dom.sha256, message: ref.message, state, width, height,
        paintAttestation, focusRect, association, variantMatcher: variant?.matcher ?? null, journal: journal[0], coverage: coverage[0],
        steps: execution[0].stepRefs, caseRules: bound.rules.filter(row => row.useCaseId === source.useCaseId),
        profile: pack.report.run.browser, collector: pack.manifest.source.contextCollector, theme: pack.manifest.source.theme };
    };
    const captureIdentity = ({ snapshot, screenshot, dom }) => {
      const { observationId: _id, semanticPatternId: _family, implementationVariantId: _variant, ...capture } = snapshot;
      return sha256([capture, screenshot.sha256, screenshot.crop, dom.sha256]);
    };
    const counts = new Map();
    for (const { current } of originalRows) {
      const capture = captureIdentity(current);
      counts.set(capture, (counts.get(capture) ?? 0) + 1);
    }
    return {
      ambiguous: row => counts.get(captureIdentity(row.current)) !== 1,
      row(row) {
        const now = runtime(freshCurrent, newPolicy, currentCandidate, newAssets.get(row.id), row.current);
        const before = row.previous && runtime(freshPrior, oldPolicy, baseCandidate, oldAssets.get(row.previous.snapshot.observationId), row.previous);
        if (!now || (row.previous && !before)) return null;
        const id = row.patternId;
        return {
          criterion: sha256([pattern(baseCandidate.patterns, id), pattern(currentCandidate.patterns, id), baseReview.decisions[id],
            currentReview.decisions[id]]),
          relationship: row.classification,
          current: sha256(now),
          previous: before && sha256(before),
        };
      },
    };
  });
  return result;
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

export function readUiPatternEvidenceReceipt(root, path, plan) {
  const file = readRepositoryFile(root, path, 'UI-pattern evidence draft receipt');
  if (!file) return null;
  const document = JSON.parse(file.text);
  const selected = receiptPlan(plan, document);
  const receipt = makeUiPatternEvidenceReceipt(selected, document);
  if (file.text !== serializeUiPatternArtifact(receipt)) {
    throw new ReviewError('UI-pattern evidence draft does not match the exact reverified pack and saved authority');
  }
  return { receipt, selected, receiptSha256: file.sha256 };
}

export function loadUiPatternEvidenceDispositions(root, path, plan, next) {
  const saved = readUiPatternEvidenceReceipt(root, path, plan);
  if (!saved) throw new ReviewError('UI-pattern evidence draft has not been submitted');
  const { receipt, selected, receiptSha256 } = saved;
  const { review, pairs } = projectEvidenceChoices(next, selected, receipt.decisions);
  const carry = rebindUiPatternReauditContinuities(next.candidate, next.review, review, selected.machine ?? []);
  return {
    review, receipt, receiptSha256,
    replacements: [...deriveUiPatternOwnerReplacements(next.candidate, review, pairs), ...carry],
  };
}

// Project a validated native checkpoint without treating unfinished rows as
// decisions or emitting a terminal receipt.
export function projectEvidenceChoices(next, plan, decisions) {
  const appended = structuredClone(next.review);
  const pairs = [];
  for (const { id, disposition, rationale: note } of decisions) {
    const rationale = note.trim();
    if (!choices.has(disposition) || (disposition !== 'correct' && !rationale)) continue;
    const { patternId, current, previous } = plan.rows.find((row) => row.id === id);
    const evidence = appended.evidenceReviews[patternId];
    if (Object.hasOwn(evidence.snapshot, id) || Object.hasOwn(evidence.observationOverrides, id)) {
      throw new ReviewError('Evidence draft may not replace an existing saved owner decision');
    }
    evidence.snapshot[id] = current.snapshot;
    evidence.observationOverrides[id] = { expected: current.snapshot, disposition, rationale: rationale || null };
    if (previous && disposition === 'correct') pairs.push({ patternId, previousId: previous.snapshot.observationId, currentId: id });
  }
  return { review: prepareUiPatternReviewDraft(appended, next.candidate), pairs };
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
