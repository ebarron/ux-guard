import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import {
  applyUiPatternVisualManifest,
  assertUiPatternApprovalReconciliations,
  createUiPatternQuietQualification,
  deriveUiPatternLocalIdContinuities,
  deriveUiPatternProofRetirements,
  emptyUiPatternReview,
  evaluateUiPatternReview,
  finalizeUiPatternReview,
  isUiPatternPrimitiveReference,
  migrateUiPatternReview,
  uiPatternEvidenceApprovalReconciliations,
  uiPatternEvidenceReconciliation,
  uiPatternObservationSnapshot,
  uiPatternVisualProof,
  uiPatternPrimitiveMatcherIds,
  uiPatternReviewHistory,
  prepareNativeUiPatternReviewDraft,
  prepareUiPatternReviewDraft,
  createUiPatternCatalog,
  parseUiPatternCandidate,
  parseUiPatternReview,
  parseUiPatternVisualManifest,
  serializeUiPatternArtifact,
  verifyUiPatternSelectPickerReferences,
} from './ui-patterns.mjs';
import {
  readRepositoryFile,
  replaceFile,
  writeNewFile,
} from './review-store.mjs';
import { ReviewError } from './review.mjs';
import { canonicalJson, policyDigest, sha256 } from './run-contract.mjs';
import { resolveExistingRepositoryPath } from './config.mjs';
import { parseJourneyPolicy } from './journey-policy.mjs';
import { parseJourneyReport } from './journeys.mjs';
import {
  capturedLocalRelationship, capturedNotificationInstance, equivalentLocalRelationships,
  equivalentNotificationInstances, NOTIFICATION_INSTANCE_ID,
} from './ui-pattern-local-id.mjs';
import { exactProofCropDigest } from './ui-pattern-proof-png.mjs';
import { verifyAdvisoryPatternEnvelopes } from './ui-pattern-advisory.mjs';
import { QUIET_BUTTON_PATTERN } from './quiet-button-review.mjs';
import { attr, capturedDomResolver, documentElements } from './ui-pattern-captured-dom.mjs';
import { createUiPatternTabReviewVariants } from './pattern-review-diagnostics.mjs';
import { capturedTabContextIssue, capturedTabLineage, fullyPaintedObservation } from './ui-pattern-tab-lineage.mjs';
import { isReplaceableCurrentObservation, verifiedProspectiveReplacements } from './ui-pattern-evidence-supersession.mjs';
import { assessRuntimeTableCompositeProof } from './table-evidence.mjs';
import { serializeOuter } from 'parse5';

export const DEFAULT_UI_PATTERN_PATHS = Object.freeze({
  candidate: 'ux-guard/ui-pattern-candidate.json',
  review: 'ux-guard/ui-pattern-review.json',
  preview: 'ux-guard/ui-pattern-catalog.preview.json',
});

export function uiPatternBundlePaths(directory) {
  return {
    candidate: `${directory}/ui-pattern-candidate.json`,
    review: `${directory}/ui-pattern-review.json`,
    preview: `${directory}/ui-pattern-catalog.preview.json`,
  };
}

export function loadUiPatternReviewContext(
  root,
  paths = DEFAULT_UI_PATTERN_PATHS,
  { historyRoot, requireSaved = false, verifyHistory = true, evidenceRoot, retirementPolicyPath } = {},
) {
  const candidateFile = readRepositoryFile(
    root,
    paths.candidate,
    `UI-pattern candidate ${paths.candidate}`,
  );
  if (!candidateFile) {
    if (requireSaved) throw new ReviewError(`UI-pattern candidate ${paths.candidate} is unavailable`);
    return {
      status: 'no-candidate',
      root,
      paths: structuredClone(paths),
    };
  }
  const candidate = parseUiPatternCandidate(candidateFile.text);
  const reviewFile = readRepositoryFile(
    root,
    paths.review,
    `UI-pattern review ${paths.review}`,
  );
  if (requireSaved && !reviewFile) {
    throw new ReviewError(`Selected UI-pattern review ${paths.review} is unavailable`);
  }
  const review = reviewFile
    ? parseUiPatternReview(reviewFile.text, candidate)
    : emptyUiPatternReview(paths.candidate, candidate.canonicalHash);
  if (requireSaved && review.candidate.path !== paths.candidate) {
    throw new ReviewError(`Selected UI-pattern review ${paths.review} binds ${review.candidate.path}, not ${paths.candidate}`);
  }
  const context = {
    status: 'ready',
    root,
    paths: structuredClone(paths),
    candidate,
    candidateSha256: candidateFile.sha256,
    review,
    reviewSha256: reviewFile?.sha256 ?? null,
    previewSha256: null,
    historyRoot: historyRoot ? resolve(root, historyRoot) : null,
    ...(evidenceRoot ? { evidenceRoot, retirementPolicyPath } : {}),
  };
  refreshUiPatternContext(context);
  if (verifyHistory) context.retirementWitnesses = proofRetirementWitnesses(context);
  return context;
}

function requiredFile(root, path, label) {
  const file = readRepositoryFile(root, path, label);
  if (!file) throw new ReviewError(`${label} ${path} is unavailable`);
  return file;
}

export function readUiPatternEvidencePack(root, candidate, {
  requireReport = true, historical = false, archived = historical,
} = {}) {
  const ref = candidate.visualManifest;
  if (!ref) throw new ReviewError('UI-pattern evidence pack has no manifest');
  const file = requiredFile(root, ref.path, 'UI-pattern evidence manifest');
  const manifest = parseUiPatternVisualManifest(file.text);
  if (`sha256:${file.sha256}` !== ref.sha256 || manifest.canonicalHash !== ref.canonicalHash) {
    throw new ReviewError(`UI-pattern evidence manifest ${ref.path} does not match the candidate binding`);
  }
  const reportRef = manifest.source.journeyReport;
  if (requireReport && !reportRef) {
    throw new ReviewError('UI-pattern manifest has no executed journey report binding');
  }
  const reportFile = reportRef
    ? readRepositoryFile(root, reportRef.path, 'UI-pattern journey report')
    : null;
  if (reportRef && (!historical || reportFile) && `sha256:${reportFile?.sha256}` !== reportRef.sha256) {
    throw new ReviewError('UI-pattern journey report does not match its manifest');
  }
  const report = reportFile ? parseJourneyReport(reportFile.text, { archivedJourneyReport: archived }) : null;
  if (report && (report.run?.policy?.digest !== reportRef.policyDigest ||
      report.run?.completion?.status !== 'completed')) {
    throw new ReviewError('UI-pattern journey report has an incompatible run binding');
  }
  return { root, manifest, report };
}

// Manifest bytes and the report must already have been verified against the
// selected candidate by readUiPatternEvidencePack.
export function readBoundUiPatternJourneyPolicy(root, path, manifest, label) {
  const file = path && readRepositoryFile(root, path, `${label} journey policy`);
  if (!file || manifest.source.journeyPolicySha256 !== `sha256:${file.sha256}`) {
    throw new ReviewError(`${label} manifest does not match the exact journey policy bytes`);
  }
  const policy = parseJourneyPolicy(file.text);
  if (manifest.source.journeyReport && manifest.source.journeyReport.policyDigest !== policyDigest(policy)) {
    throw new ReviewError(`${label} journey report does not match the bound journey policy`);
  }
  return { file, policy };
}

function approvedCaseScope(policy, useCaseId, journeyId) {
  const journeys = policy.journeys.filter(row => row.useCaseId === useCaseId);
  if (!journeys.some(row => row.journeyId === journeyId && row.approval.status === 'owner-approved' &&
    row.automation.status === 'bound')) return null;
  return canonicalJson({
    journeys,
    coverage: policy.coverage.filter(row => row.useCaseId === useCaseId),
    rules: policy.rules.filter(row => row.useCaseId === useCaseId),
  });
}

function committedAutomationDigest(root, commit, path) {
  if (!/^[a-f0-9]{40}$/.test(commit) || typeof path !== 'string' ||
      path.split('/').some(part => !part || part === '.' || part === '..') || /[:\\\u0000-\u001f]/.test(path)) return null;
  const git = (args, encoding) => execFileSync('git', ['--no-replace-objects', '--literal-pathspecs', ...args], {
    cwd: root, encoding, stdio: ['ignore', 'pipe', 'ignore'],
  });
  try {
    const entry = git(['ls-tree', '-z', commit, '--', path], 'utf8');
    const match = /^100(?:644|755) blob ([a-f0-9]{40})\t([^\0]+)\0$/.exec(entry);
    if (match?.[2] !== path) return null;
    return `sha256:${createHash('sha256').update(git(['cat-file', 'blob', match[1]])).digest('hex')}`;
  } catch {
    return null;
  }
}

// A supporting role must match the executed archive record, not just a
// candidate's copied DOM reference. This does not produce a new observation.
export function uiPatternSupportingCaptureVerifier(root, candidate, { archived = false } = {}) {
  let pack;
  try { pack = readUiPatternEvidencePack(root, candidate, { archived }); } catch { return null; }
  const { manifest, report } = pack;
  const assets = new Map();
  for (const { assets: entries } of manifest.patterns) {
    for (const asset of entries) {
      if (asset.kind !== 'context') continue;
      if (!assets.has(asset.id)) assets.set(asset.id, asset);
      else if (canonicalJson(assets.get(asset.id)) !== canonicalJson(asset)) assets.set(asset.id, null);
    }
  }
  const imageResults = new Map();
  const checkpointKeys = ['useCaseId', 'journeyId', 'variantId', 'checkpoint', 'step'];
  const same = (left, right) => canonicalJson(left ?? null) === canonicalJson(right ?? null);
  return (asset) => {
    const raw = assets.get(asset.id);
    if (!raw || !['path', 'sha256', 'mediaType', 'state', 'crop', 'focusRect',
      'width', 'height', 'evidenceMode', 'paintAttestation'].every((key) => same(raw[key], asset[key])) ||
      ![...checkpointKeys, 'route', 'runtime', 'domRef', 'elementFingerprint', 'patternVariantId',
        'interfaceId', 'executionStatus', 'semanticPatternId', 'semanticClassification',
      ].every((key) => same(raw.source[key], asset.source[key]))) return false;
    const { source } = raw;
    if (source.interfaceId !== 'browser-ui' || source.executionStatus !== 'successful' ||
        report?.journeys.filter((item) => item.useCaseId === source.useCaseId &&
          item.journeyId === source.journeyId && item.status === 'successful').length !== 1 ||
        manifest.journeyCoverage?.atomicCheckpoints.filter((item) =>
          checkpointKeys.every((key) => item[key] === source[key]) &&
          item.imageSha256 === raw.sha256).length !== 1) return false;
    const imageKey = canonicalJson([raw.path, raw.sha256, raw.mediaType]);
    if (!imageResults.has(imageKey)) {
      try {
        readVisualAsset({ root }, { asset: raw });
        imageResults.set(imageKey, true);
      } catch {
        imageResults.set(imageKey, false);
      }
    }
    return imageResults.get(imageKey);
  };
}

export function uiPatternQuietQualification(context) {
  const { root, evidenceRoot, candidate } = context;
  const hasSightings = candidate.patterns.some(({ id, visualEvidence }) =>
    id === QUIET_BUTTON_PATTERN && visualEvidence?.assets.some(({ kind }) => kind === 'context'));
  if (!hasSightings) return undefined;
  let verify;
  return createUiPatternQuietQualification(
    ({ path }) => readRepositoryFile(evidenceRoot ?? root, path, 'Quiet button DOM snapshot')?.text,
    (asset) => {
      if (verify === undefined) verify = uiPatternSupportingCaptureVerifier(evidenceRoot ?? root, candidate, { archived: Boolean(evidenceRoot) });
      return verify?.(asset) === true;
    },
  );
}

// Called only after both attachment packs have passed the stage/audit
// checks. Re-read the exact manifest/report/DOM/PNG bindings here; a
// serialized alias from a review or receipt is never an input.
export function verifyUiPatternLocalIdContinuities(context, previous, priorRoot, { reauditPolicyPath, notificationInstances = false } = {}) {
  if (requiredFile(priorRoot, previous.paths.candidate, 'UI-pattern prior candidate').sha256 !== previous.candidateSha256) {
    throw new ReviewError('Prior UI-pattern evidence pack does not bind the exact selected candidate bytes');
  }
  if (!previous.candidate.visualManifest || !context.candidate.visualManifest ||
      previous.candidate.visualManifest.sha256 === context.candidate.visualManifest.sha256) return [];
  const prior = readUiPatternEvidencePack(priorRoot, previous.candidate, { requireReport: false, archived: true });
  const current = readUiPatternEvidencePack(context.root, context.candidate, { requireReport: false });
  if (!prior.report || !current.report) return [];
  const { candidateCanonicalHash, candidateSha256, journeyReport, journeyPolicySha256, ...binding } = current.manifest.source;
  const {
    candidateCanonicalHash: _previousHash, candidateSha256: _previousBytes,
    journeyReport: previousReport, journeyPolicySha256: previousPolicySha256, ...priorBinding
  } = prior.manifest.source;
  const exactPrior = candidateCanonicalHash === previous.candidate.canonicalHash &&
    candidateSha256 === `sha256:${previous.candidateSha256}`;
  const exactRediscovery = candidateCanonicalHash === context.discovery?.canonicalHash &&
    candidateSha256 === `sha256:${context.discovery?.sha256}` &&
    (reauditPolicyPath
      // An unchanged discovery can retain its earlier migration metadata.
      // Require the stage's independently rebuilt discovery bytes instead.
      ? candidateCanonicalHash === context.discoveryCandidate?.canonicalHash &&
        candidateSha256 === `sha256:${sha256(serializeUiPatternArtifact(context.discoveryCandidate))}`
      : context.candidate.source?.semanticMigration?.fromCanonicalHash === previous.candidate.canonicalHash);
  // Each manifest report reference was independently byte-verified above.
  // A different producer namespace may change only the report's artifact
  // path. The path must still identify the same relative shard collection,
  // with identical shard digests, run identity, lifecycle and measurements.
  const reportIdentity = (report, ref) => ({
    ...report,
    run: { ...report.run, artifacts: report.run.artifacts.map((artifact) => ({
      ...artifact, path: relative(dirname(ref.path), artifact.path),
    })) },
  });
  if ((!exactPrior && !exactRediscovery) ||
      !journeyPolicySha256 || !binding.contextCollector ||
      canonicalJson(binding) !== canonicalJson(priorBinding)) return [];
  if (!reauditPolicyPath && (journeyPolicySha256 !== previousPolicySha256 ||
      journeyReport.policyDigest !== previousReport.policyDigest ||
      (journeyReport.sha256 !== previousReport.sha256 &&
        (journeyReport.path === previousReport.path ||
          canonicalJson(reportIdentity(current.report, journeyReport)) !==
          canonicalJson(reportIdentity(prior.report, previousReport)))))) return [];
  let boundPolicies;
  if (reauditPolicyPath) {
    if (requiredFile(priorRoot, previous.paths.review, 'UI-pattern prior review').sha256 !== previous.reviewSha256) {
      throw new ReviewError('Prior UI-pattern evidence pack does not bind the exact saved review bytes');
    }
    boundPolicies = [prior, current].map((pack, i) =>
      readBoundUiPatternJourneyPolicy(pack.root, reauditPolicyPath, pack.manifest, i ? 'Re-audit' : 'Archived re-audit').policy);
    const render = ({ run }) => canonicalJson([run.browser, run.adapters, run.tool]);
    if (!current.report.run.browser?.profile || render(prior.report) !== render(current.report) ||
        [prior, current].some(({ report }) => !report.run.provenance?.candidate?.commit || report.run.errors.length)) return [];
  }
  const automation = new Map();
  const notificationAction = (asset) => {
    const { useCaseId, journeyId, variantId, checkpoint, step } = asset.source;
    if (checkpoint !== 'journey-complete') return null;
    const sameJourney = row => row.useCaseId === useCaseId && row.journeyId === journeyId;
    const tails = [prior, current].map(pack => pack.manifest.journeyCoverage?.atomicCheckpoints
      .filter(row => sameJourney(row) && row.variantId === variantId));
    if (tails.some(rows => !rows?.length || rows.some(row =>
      !/^[1-9]\d*$/.test(row.step) || !Number.isSafeInteger(Number(row.step)) ||
      (row.checkpoint !== checkpoint && Number(row.step) >= Number(step))) ||
      rows.filter(row => row.checkpoint === checkpoint).length !== 1)) return null;
    const path = boundPolicies?.[0].journeys.find(sameJourney)?.automation.source;
    const commits = [prior, current].map(pack => pack.report.run.provenance.candidate.commit);
    const refs = [prior, current].map(pack => pack.report.journeys.find(sameJourney)?.stepRefs);
    if (!path || !refs[0]?.length || canonicalJson(refs[0]) !== canonicalJson(refs[1])) return null;
    const digests = commits.map(commit => {
      const key = canonicalJson([commit, path]);
      if (!automation.has(key)) automation.set(key, committedAutomationDigest(previous.sourceRoot ?? previous.root, commit, path));
      return automation.get(key);
    });
    return digests[0] && digests[0] === digests[1]
      ? { source: path, sha256: digests[0], commits, steps: refs[0] } : null;
  };
  const captures = (pack) => {
    const assets = new Map();
    const graphs = new Map();
    for (const asset of pack.manifest.patterns.flatMap(({ assets }) => assets)) {
      if (assets.has(asset.id) && canonicalJson(assets.get(asset.id)) !== canonicalJson(asset)) {
        throw new ReviewError(`UI-pattern evidence pack has conflicting declarations for ${asset.id}`);
      }
      assets.set(asset.id, asset);
    }
    return (asset, field) => {
      const key = `${field}\n${asset.id}`;
      if (graphs.has(key)) return graphs.get(key);
      const { source } = asset;
      const raw = assets.get(asset.id);
      const same = (left, right) => canonicalJson(left) === canonicalJson(right);
      const checkpoint = pack.manifest.journeyCoverage?.atomicCheckpoints.filter((item) =>
        ['useCaseId', 'journeyId', 'variantId', 'checkpoint', 'step'].every((key) => item[key] === source[key]));
      if (!raw || !['path', 'sha256', 'mediaType', 'state', 'crop', 'focusRect',
        'width', 'height', 'evidenceMode', 'paintAttestation'].every((key) => same(raw[key], asset[key])) ||
        !['useCaseId', 'journeyId', 'variantId', 'route', 'checkpoint', 'step', 'runtime',
          'domRef', 'elementFingerprint'].every((key) => same(raw.source[key], source[key])) ||
        pack.report?.journeys.filter((item) => item.useCaseId === source.useCaseId &&
          item.journeyId === source.journeyId && item.status === 'successful').length !== 1 ||
        checkpoint?.length !== 1 || checkpoint[0].imageSha256 !== asset.sha256) return null;
      if (boundPolicies && pack.manifest.journeyCoverage.journeys.filter(row =>
        ['useCaseId', 'journeyId', 'variantId'].every(key => row[key] === source[key]) &&
        row.status === 'observed-classified').length !== 1) return null;
      const dom = requiredFile(pack.root, source.domRef.path, 'UI-pattern continuity DOM');
      if (dom.sha256 !== source.domRef.sha256) throw new ReviewError('UI-pattern continuity DOM SHA-256 mismatch');
      const { bytes } = readVisualAsset({ root: pack.root }, { asset });
      const graph = field === NOTIFICATION_INSTANCE_ID
        ? capturedNotificationInstance(asset, dom.text) : capturedLocalRelationship(asset, dom.text);
      const capture = { graph, bytes };
      graphs.set(key, capture);
      return capture;
    };
  };
  const before = captures(prior);
  const after = captures(current);
  const compareVisual = (one, two, field) => {
    const crop = (asset, capture) => {
      const { geometry, hitTest } = asset.paintAttestation;
      if (geometry.viewport.width !== asset.width || geometry.viewport.height !== asset.height ||
          geometry.intersectionRatio !== 1 || hitTest.targetHits !== hitTest.samples ||
          canonicalJson(geometry.after) !== canonicalJson(geometry.visible)) return null;
      return exactProofCropDigest(capture.bytes, asset);
    };
    const first = crop(one, before(one, field)), second = crop(two, after(two, field));
    if (!first || first !== second) return null;
    const scope = approvedCaseScope(boundPolicies[0], one.source.useCaseId, one.source.journeyId);
    return {
      method: one.sha256 === two.sha256 ? 'identical-screenshot' : 'identical-target-pixels',
      scopeSha256: `sha256:${sha256(scope)}`,
      targetCrop: one.crop, targetPixelsSha256: first,
      archived: { imageSha256: one.sha256, policySha256: previousPolicySha256, report: previousReport },
      current: { imageSha256: two.sha256, policySha256: journeyPolicySha256, report: journeyReport },
      ...(field === NOTIFICATION_INSTANCE_ID ? { recordedAction: notificationAction(one) } : {}),
    };
  };
  return deriveUiPatternLocalIdContinuities(
    context.candidate, context.review, previous.candidate, previous.review,
    (old, next, field) => {
      if (boundPolicies) {
        const { useCaseId, journeyId, variantId } = old.source;
        const scope = approvedCaseScope(boundPolicies[0], useCaseId, journeyId);
        if (!scope || scope !== approvedCaseScope(boundPolicies[1], useCaseId, journeyId)) return false;
        const variants = boundPolicies[0].coverage.find(row => row.useCaseId === useCaseId)?.requiredVariants ?? [];
        if (variants.filter(row => row.journeyId === journeyId && row.variantId === variantId).length !== 1) return false;
        const variant = (candidate, asset) => candidate.implementationVariants
          ?.find(({ id }) => id === asset.source.patternVariantId)?.matcher;
        const oldVariant = variant(previous.candidate, old), newVariant = variant(context.candidate, next);
        if (!oldVariant || canonicalJson(oldVariant) !== canonicalJson(newVariant)) return false;
      }
      if (field === NOTIFICATION_INSTANCE_ID) {
        return Boolean(notificationAction(old)) &&
          equivalentNotificationInstances(before(old, field)?.graph, after(next, field)?.graph);
      }
      return equivalentLocalRelationships(before(old, field)?.graph, after(next, field)?.graph);
    },
    boundPolicies ? { verifyReauditVisual: compareVisual, notificationInstances } : undefined,
  );
}

function proofRetirementWitnesses(context, { strict = false, onInvalidProof = () => {} } = {}) {
  if (!context.historyRoot || !context.reviewSha256) return [];
  try {
    const prior = parseUiPatternCandidate(requiredFile(context.historyRoot,
      DEFAULT_UI_PATTERN_PATHS.candidate, 'UI-pattern historical candidate').text);
    const oldReview = parseUiPatternReview(requiredFile(context.historyRoot,
      DEFAULT_UI_PATTERN_PATHS.review, 'UI-pattern historical review').text, prior);
    if (oldReview.candidate.path !== DEFAULT_UI_PATTERN_PATHS.candidate) {
      throw new ReviewError('UI-pattern historical review does not bind the archive candidate path');
    }
    const pack = (root, candidate, historical, archived = historical) => {
      const pack = readUiPatternEvidencePack(root, candidate, { historical, archived });
      const entries = new Map();
      for (const asset of pack.manifest.patterns.flatMap(({ assets }) => assets)) {
        if (entries.has(asset.id) && canonicalJson(entries.get(asset.id)) !== canonicalJson(asset)) {
          throw new ReviewError(`UI-pattern evidence pack has conflicting declarations for ${asset.id}`);
        }
        entries.set(asset.id, asset);
      }
      return { ...pack, entries };
    };
    const packs = {
      prior: pack(context.historyRoot, prior, true),
      current: pack(context.evidenceRoot ?? context.root, context.candidate, false, Boolean(context.evidenceRoot)),
    };
    const oldSource = packs.prior.manifest.source;
    const newSource = packs.current.manifest.source;
    if (!oldSource.journeyReport.policyDigest || !oldSource.journeyPolicySha256 || !oldSource.contextCollector ||
        oldSource.contextCollector !== newSource.contextCollector ||
        oldSource.producer !== newSource.producer ||
        oldSource.theme !== newSource.theme ||
        oldSource.mockedAssessmentData !== newSource.mockedAssessmentData) {
      throw new ReviewError('UI-pattern historical and current evidence have incompatible source or policy bindings');
    }
    let unchangedScope = () => true;
    if (oldSource.journeyReport.policyDigest !== newSource.journeyReport.policyDigest ||
        oldSource.journeyPolicySha256 !== newSource.journeyPolicySha256) {
      // Only disjoint staged refresh can compare evidence across independently
      // authenticated policies. An unrelated policy edit does not invalidate a
      // receipt, but neither a changed use-case policy nor a missing historical
      // report can prove the receipt against new evidence.
      if (!context.retirementPolicyPath || !packs.prior.report || !packs.current.report) {
        throw new ReviewError('Cross-policy UI-pattern retirement verification requires both bound policies and executed journey reports');
      }
      const readPolicy = (side, label) => readBoundUiPatternJourneyPolicy(
        packs[side].root, context.retirementPolicyPath, packs[side].manifest, label,
      ).policy;
      const oldPolicy = readPolicy('prior', 'Archived retirement');
      const newPolicy = readPolicy('current', 'Current retirement');
      unchangedScope = ({ useCaseId, journeyId }) => {
        const scope = approvedCaseScope(oldPolicy, useCaseId, journeyId);
        return scope !== null && scope === approvedCaseScope(newPolicy, useCaseId, journeyId);
      };
    }
    return deriveUiPatternProofRetirements(
      context.candidate, context.review, prior, oldReview, (side, asset) => {
        const { entries, root, report } = packs[side];
        const declared = entries.get(asset.id);
        try {
          if (!declared || !['path', 'sha256', 'mediaType', 'source', 'state', 'crop', 'focusRect',
            'width', 'height', 'evidenceMode', 'paintAttestation'].every((field) =>
            canonicalJson(declared[field]) === canonicalJson(asset[field]))) {
            throw new ReviewError('capture does not match the manifest declaration');
          }
          if (report && !report.journeys.some((journey) =>
            journey.useCaseId === asset.source.useCaseId &&
            journey.journeyId === asset.source.journeyId && journey.status === 'successful')) {
            throw new ReviewError('capture is not bound to a successful journey in the report');
          }
          if (!unchangedScope(asset.source)) {
            throw new ReviewError('capture journey or use-case policy changed');
          }
          const dom = requiredFile(root, asset.source.domRef.path, 'UI-pattern proof DOM');
          if (dom.sha256 !== asset.source.domRef.sha256) {
            throw new ReviewError(`DOM snapshot ${asset.source.domRef.path} does not match its SHA-256`);
          }
          return Boolean(readVisualAsset({ root }, { asset }));
        } catch (error) {
          onInvalidProof(`${side} capture ${asset.id}: ${error.message}`);
          return false;
        }
      },
    );
  } catch (error) {
    if (strict) throw new ReviewError(`Cannot verify UI-pattern proof retirement: ${error.message}`);
    // Missing, stale, or unverifiable history is not proof. Keep the existing
    // blockers, without preventing an unrelated family from staying Candidate.
    return [];
  }
}

// Unlike Save, CLI refresh never grants approval or records a new receipt.
export function verifiedUiPatternRetirements(context) {
  const receipts = (context.review.evidenceRetirementHistory ?? [])
    .filter(({ patternId }) => context.review.decisions[patternId]?.status === 'approved');
  if (receipts.length && !context.historyRoot) {
    throw new ReviewError('Saved UI-pattern approval has retirement receipts; supply the verified archive with --ui-pattern-history-root');
  }
  const invalidProof = new Set();
  const witnesses = receipts.length
    ? proofRetirementWitnesses(context, {
        strict: true, onInvalidProof: (message) => invalidProof.add(message),
      }).filter((witness) =>
        receipts.some((receipt) =>
          receipt.patternId === witness.patternId && receipt.reason === witness.reason &&
          canonicalJson(receipt.allowedContexts) === canonicalJson(witness.allowedContexts) &&
          canonicalJson(receipt.previous) === canonicalJson(witness.previous) &&
          canonicalJson(receipt.current.snapshot) === canonicalJson(witness.current.snapshot) &&
          canonicalJson(receipt.replacement.snapshot) === canonicalJson(witness.replacement.snapshot)))
    : [];
  return { witnesses, receipts, invalidProof };
}

export function verifyUiPatternRefreshApprovals(context) {
  return verifiedRefreshApprovals(context, false).retirements;
}

export function verifyUiPatternRefreshApprovalDetails(context) {
  return verifiedRefreshApprovals(context, true);
}

function verifiedRefreshApprovals(context, includeReconciliations) {
  const { witnesses, receipts, invalidProof } = verifiedUiPatternRetirements(context);
  try {
    if ((context.supplementalProof !== undefined || context.prospectiveReplacement !== undefined) &&
        (witnesses.length !== receipts.length || invalidProof.size)) {
      throw new ReviewError('UI-pattern supplemental proof requires all existing retirement witnesses to reverify');
    }
    const rows = refreshApprovalReconciliations(context, witnesses);
    if (!includeReconciliations) return { retirements: assertUiPatternApprovalReconciliations(rows) };
    const reconciliations = [...rows];
    return { retirements: assertUiPatternApprovalReconciliations(reconciliations), reconciliations };
  } catch (error) {
    if (!receipts.length || (witnesses.length === receipts.length && !invalidProof.size)) throw error;
    const detail = [...invalidProof].sort()[0];
    throw new ReviewError(`${error.message}. A stored retirement receipt cannot stand in for missing, changed, or ambiguous proof.${detail ? ` ${detail}.` : ' Verify the archive and current replacement before proceeding.'}`);
  }
}

// Gate diagnostics use exactly the same accounting as the approval check.
export function uiPatternRefreshApprovalReconciliations(context) {
  return refreshApprovalReconciliations(context, verifiedUiPatternRetirements(context).witnesses);
}

function refreshApprovalReconciliations(context, witnesses) {
  const rows = uiPatternEvidenceApprovalReconciliations(
    context.candidate, context.review, witnesses, context.continuities, uiPatternQuietQualification(context),
  );
  if (context.supplementalProof === undefined && context.prospectiveReplacement === undefined) return rows;
  const reconciliations = [...rows];
  const links = context.supplementalProof === undefined ? [] : verifySupplementalRefreshProof(context, reconciliations);
  const linked = reconciliations.map(row => {
    const accounted = links.filter(({ patternId }) => patternId === row.patternId);
    if (!accounted.length) return row;
    const history = accounted.filter(link => link.effect !== 'current-family-coverage');
    const coverage = accounted.find(link => link.effect === 'current-family-coverage');
    const covered = new Set(history.map(({ fromObservationId }) => fromObservationId));
    const missing = row.missing.filter(({ observationId }) => !covered.has(observationId));
    // Independent effects. Neither adds or changes a current observation,
    // disposition, accepted reference, or stored receipt.
    return { ...row, missing, counts: { ...row.counts, missing: missing.length },
      blocking: row.blocking - covered.size - Number(Boolean(coverage)),
      ...(history.length ? { supplementalProof: history } : {}),
      ...(coverage ? { supplementalCoverage: coverage,
        evidenceGaps: { ...row.evidenceGaps, noAcceptedElementProof: false } } : {}) };
  });
  if (context.prospectiveReplacement === undefined) return linked;
  const accepted = verifiedProspectiveReplacements(context, context.prospectiveReplacement).flatMap(effect => {
    if (effect.continuity !== 'verified') return [effect];
    // An explicitly bound supplemental claim may already discharge a member.
    // Never double-count the history or reuse another proof's primary anchor.
    const row = linked.find(row => row.patternId === effect.patternId);
    const outstanding = effect.proofs.filter(proof => row?.missing.some(o => o.observationId === proof.fromObservationId));
    if (!outstanding.length || outstanding.some(proof => links.some(link => link.primaryObservationId === proof.primaryObservationId))) {
      return [];
    }
    return [{ ...effect, proofs: outstanding, archivedObservationIds: outstanding.map(proof => proof.fromObservationId),
      currentObservationIds: outstanding.map(proof => proof.toObservationId) }];
  });
  const usedArchive = new Set(), usedPrimary = new Set();
  for (const effect of accepted) {
    const row = linked.find(row => row.patternId === effect.patternId);
    for (const id of effect.archivedObservationIds) {
      if (usedArchive.has(id) || !row?.missing.some(({ observationId }) => observationId === id)) {
        throw new ReviewError('Prospective replacement must account for a unique, still-missing historical observation');
      }
      usedArchive.add(id);
    }
    if (effect.supersededPrimaryObservationId) {
      const id = effect.supersededPrimaryObservationId;
      if (usedPrimary.has(id) || !isReplaceableCurrentObservation(row?.observations.find(o => o.assetId === id))) {
        throw new ReviewError('Prospective replacement must account for a unique, still-pending current observation');
      }
      usedPrimary.add(id);
    }
  }
  return linked.map(row => {
    const prospectiveReplacements = accepted.filter(effect => effect.patternId === row.patternId);
    if (!prospectiveReplacements.length) return row;
    const covered = new Set(prospectiveReplacements.flatMap(effect => effect.archivedObservationIds));
    const missing = row.missing.filter(({ observationId }) => !covered.has(observationId));
    const pending = prospectiveReplacements.filter(effect => effect.supersededPrimaryObservationId).length;
    return { ...row, missing, counts: { ...row.counts, missing: missing.length },
      blocking: row.blocking - covered.size - pending, prospectiveReplacements };
  });
}

function supplementalEvidenceFrame(context, pin, fail) {
  const { candidate, review } = context;
  const root = context.evidenceRoot ?? context.root;
  const same = (left, right) => canonicalJson(left) === canonicalJson(right);
  if (pin?.version !== 1 || pin.primary?.candidateHash !== candidate.canonicalHash ||
      pin.primary?.reviewHash !== review.canonicalHash || !Array.isArray(pin.supplements) || !pin.supplements.length) {
    fail('requires a pin for the exact primary candidate and review, and explicit observation links');
  }
  const { archive, journeyPolicyPath } = pin;
  if (!archive?.root) fail('requires an independent archive root');
  const domain = policyPack => {
    const { run } = policyPack.report;
    return [run.provenance?.candidate?.commit, run.browser, run.adapters, run.tool];
  };
  function readPack(packRoot, packPin, ref) {
    const { manifest, report } = readUiPatternEvidencePack(packRoot, { visualManifest: ref },
      { archived: packRoot === root && Boolean(context.evidenceRoot) });
    if (!same(packPin.report, manifest.source.journeyReport) || !Array.isArray(packPin.envelopes) ||
        !report.run.browser?.profile || !report.run.provenance?.candidate?.commit || report.run.errors.length) {
      fail('requires an exact report and envelope pin for each independently executed pack');
    }
    const { policy } = readBoundUiPatternJourneyPolicy(packRoot, journeyPolicyPath, manifest, 'Supplemental refresh');
    const verified = verifyAdvisoryPatternEnvelopes(packRoot, packPin.envelopes.map(f => f.path), { manifest, report }, policy);
    const expected = new Map(packPin.envelopes.map(({ path, sha256 }) => [path, sha256]));
    const associated = new Map();
    for (const { path, sha256 } of verified) {
      const file = requiredFile(packRoot, path, 'UI-pattern supplemental envelope');
      if (file.sha256 !== sha256 || sha256 !== expected.get(path)) fail('envelope SHA-256 pin does not match');
      for (const o of JSON.parse(file.text).observations) associated.set(o.id, o);
    }
    return { root: packRoot, manifest, report, associated, policy };
  }
  const primary = readPack(root, pin.primary, candidate.visualManifest);
  const sourceBinding = ({ manifest }) => {
    const { journeyReport, ...binding } = manifest.source;
    return [binding, journeyReport.policyDigest];
  };
  const discovery = requiredFile(root, pin.discoveryPath, 'Supplemental refresh discovery');
  const seed = parseUiPatternCandidate(discovery.text);
  if (`sha256:${discovery.sha256}` !== primary.manifest.source.candidateSha256 ||
      seed.canonicalHash !== primary.manifest.source.candidateCanonicalHash) fail('producer discovery does not match');
  const dom = (packRoot, { path, sha256: expected }) => {
    const file = requiredFile(packRoot, path, 'UI-pattern supplemental capture DOM');
    if (file.sha256 !== expected) fail('capture DOM SHA-256 mismatch');
    return file.text;
  };
  const attach = (packRoot, pack, ref) => applyUiPatternVisualManifest(seed, pack.manifest, {
    ...ref,
    resolveDomSnapshot: ref => dom(packRoot, ref),
    verifySupportingCapture: uiPatternSupportingCaptureVerifier(packRoot, { visualManifest: ref },
      { archived: packRoot === root && Boolean(context.evidenceRoot) }),
    resolvePickerSource: path => {
      const file = readRepositoryFile(packRoot, path, 'UI-pattern supplemental picker source');
      return file ? `sha256:${file.sha256}` : null;
    },
  });
  if (!same(attach(root, primary, candidate.visualManifest), candidate)) fail('primary attachment does not reconstruct');
  const attachmentModels = Object.fromEntries(Object.entries(candidate.visualManifest)
    .filter(([key]) => key.endsWith('Version')));
  const prior = loadUiPatternReviewContext(archive.root, archive.paths, { requireSaved: true, verifyHistory: false });
  if (archive.candidateSha256 !== prior.candidateSha256 || archive.reviewSha256 !== prior.reviewSha256) {
    fail('archive candidate or saved review pin does not match');
  }
  const archived = readUiPatternEvidencePack(archive.root, prior.candidate, { archived: true });
  const assets = pack => pack.manifest.patterns.flatMap(({ assets }) => assets);
  const primaryAssets = assets(primary);
  const criterion = ({ matcher, description, purpose, whenToUse, whenNotToUse, accessibilityRequirements,
    runtimeClassificationRequirement, supportedStates, allowedContexts }) =>
    [matcher, description, purpose, whenToUse, whenNotToUse, accessibilityRequirements,
      runtimeClassificationRequirement, supportedStates, allowedContexts];
  const checkpointKeys = ['useCaseId', 'journeyId', 'variantId', 'route', 'checkpoint', 'step'];
  const captureScope = ({ source, state, width, height }) => [
    ...[...checkpointKeys, 'interfaceId', 'executionStatus',
      'associationMode', 'patternVariantId', 'semanticPatternId', 'semanticClassification',
      'semanticSubtype', 'semanticReason'].map(key => source[key]), state, width, height,
  ];
  const coordinate = (asset, field) => {
    const runtime = structuredClone(asset.source.runtime);
    if (runtime && field !== NOTIFICATION_INSTANCE_ID && field !== undefined) delete runtime.accessibility?.[field];
    return [...captureScope(asset), runtime];
  };
  const packs = new Set([candidate.visualManifest.sha256]);
  function hasExactAssociation(pack, asset) {
    const original = pack.associated.get(asset.id);
    const declaration = pack.manifest.patterns.find(record => record.assets.includes(asset));
    const association = original?.patternVariantId ? 'runtime-static-variant' : 'runtime-semantic-direct';
    return original?.semanticClassification === 'classified' &&
      declaration?.patternId === (original.patternVariantId ?? original.semanticPatternId) &&
      asset.source.associationMode === association &&
      ['patternVariantId', 'semanticPatternId', 'semanticClassification', 'semanticReason', 'semanticSubtype']
        .every(key => (asset.source[key] ?? null) === (original[key] ?? null));
  }
  function reviewedHistory(patternId, id, row) {
    const missing = row?.missing.find(o => o.observationId === id);
    const old = prior.review.evidenceReviews?.[patternId];
    const current = review.evidenceReviews?.[patternId];
    if (!missing || !old || !current ||
        !same(review.decisions[patternId], prior.review.decisions[patternId]) ||
        !same(missing.expected, old.snapshot[id]) ||
        !same(current.observationOverrides[id], old.observationOverrides[id]) ||
        !same(current.variantDefaults, old.variantDefaults) || !same(current.familyDefault, old.familyDefault)) return null;
    return old.snapshot[id];
  }
  const family = (c, patternId) => c.patterns.find(p => p.id === patternId);
  const sameCriterion = (left, right, id) => family(left, id) && family(right, id) &&
    same(criterion(family(left, id)), criterion(family(right, id)));
  const oneById = (entries, id) => {
    const matches = entries.filter(asset => asset.id === id);
    return matches.length === 1 ? matches[0] : null;
  };
  const sameJourney = ({ useCaseId, journeyId }) => row => row.useCaseId === useCaseId && row.journeyId === journeyId;
  const support = new Map(), captures = new Map(), classifiers = new Map();
  function verifiedAsset(pack, ref, asset) {
    if (!support.has(pack)) support.set(pack,
      uiPatternSupportingCaptureVerifier(pack.root, { visualManifest: ref },
        { archived: pack === archived || (pack === primary && Boolean(context.evidenceRoot)) }));
    return asset && support.get(pack)?.(asset);
  }
  function captured(pack, asset) {
    if (!captures.has(pack)) captures.set(pack, capturedDomResolver(ref => dom(pack.root, ref)));
    return captures.get(pack)(asset);
  }
  function tabFamily(pack, asset) {
    if (!classifiers.has(pack)) classifiers.set(pack, createUiPatternTabReviewVariants(
      { contextCoverage: pack.manifest.journeyCoverage }, asset => captured(pack, asset)));
    return classifiers.get(pack)(asset, uiPatternVisualProof(asset))?.patternId;
  }
  const attachedAsset = (c, id, raw) => oneById(family(c, id)?.visualEvidence?.assets ?? [], raw.id);
  function sameCapture(attached, raw) {
    return attached &&
      ['id', 'kind', 'path', 'sha256', 'mediaType', 'state', 'width', 'height', 'crop', 'focusRect', 'paintAttestation']
        .every(k => same(attached[k], raw[k])) &&
      ['domRef', 'useCaseId', 'journeyId', 'variantId', 'route', 'checkpoint', 'step', 'runtime', 'elementFingerprint']
        .every(k => same(attached.source[k], raw.source[k]));
  }
  function checkedCurrent(extra, supplemental, narrow, patternId, id, qualifies = fullyPaintedObservation) {
    const raw = oneById(assets(extra), id);
    const attached = raw && attachedAsset(narrow, patternId, raw);
    if (!raw || !sameCapture(attached, raw) || !hasExactAssociation(extra, raw) ||
        !verifiedAsset(extra, supplemental.manifest, raw) || !qualifies(raw) ||
        uiPatternVisualProof(attached).mode !== 'element-observation' || attached.source.associationDiagnostic) {
      fail(`no qualified supplemental element for ${id}`);
    }
    const { useCaseId, journeyId, variantId } = raw.source;
    const scope = approvedCaseScope(extra.policy, useCaseId, journeyId);
    if (!scope || extra.policy.coverage.find(row => row.useCaseId === useCaseId)?.requiredVariants
        .filter(row => row.journeyId === journeyId && row.variantId === variantId).length !== 1) {
      fail(`no compatible approved journey scope for ${id}`);
    }
    return { raw, attached, scope };
  }
  let archivedPolicy;
  const savedScope = ({ useCaseId, journeyId }) => {
    archivedPolicy ??= readBoundUiPatternJourneyPolicy(archive.root, journeyPolicyPath, archived.manifest, 'Archived supplemental review').policy;
    return approvedCaseScope(archivedPolicy, useCaseId, journeyId);
  };
  function openSupplement(supplemental) {
    const extra = readPack(supplemental.root, supplemental, supplemental.manifest);
    if (packs.has(supplemental.manifest.sha256) ||
        !same(sourceBinding(primary), sourceBinding(extra)) || !same(domain(primary), domain(extra))) {
      fail('packs must be distinct captures of the same discovery, policy, commit and render profile');
    }
    packs.add(supplemental.manifest.sha256);
    const narrow = attach(supplemental.root, extra, { ...attachmentModels, ...supplemental.manifest });
    return { extra, narrow };
  }
  return { root, archive, journeyPolicyPath, primary, primaryAssets, prior, archived, assets, domain, checkpointKeys,
    captureScope, coordinate, hasExactAssociation, reviewedHistory, family, sameCriterion, oneById, sameJourney,
    dom, verifiedAsset, captured, tabFamily, attachedAsset, sameCapture, checkedCurrent, savedScope,
    get archivedPolicy() { return archivedPolicy; }, openSupplement, seed, discovery };
}

class UnprovenTabContinuity extends ReviewError {}

function verifySupplementalRefreshProof(context, rows, inspection) {
  const { candidate, review, supplementalProof: pin } = context;
  const fail = (detail, code = 'context-unverified') => {
    if (inspection) throw Object.assign(new UnprovenTabContinuity(detail), { code });
    throw new ReviewError(`UI-pattern supplemental proof: ${detail}`);
  };
  if (!inspection && pin?.kind === 'ux-guard-evidence-replacement-proposal') fail('inspection proposals are not approval inputs');
  const same = (left, right) => canonicalJson(left) === canonicalJson(right);
  const frame = inspection?.frame ?? supplementalEvidenceFrame(context, pin, fail);
  const { root, archive, journeyPolicyPath, primary, primaryAssets, prior, archived, assets, domain, checkpointKeys,
    captureScope, coordinate, hasExactAssociation, reviewedHistory, sameCriterion, oneById, sameJourney,
    dom, verifiedAsset, captured, tabFamily, attachedAsset, sameCapture, checkedCurrent, savedScope,
    openSupplement, seed, discovery } = frame;
  const used = [new Set(), new Set(), new Set()];
  const coveredFamilies = new Set();
  const automation = new Map();
  const sourceDigest = (commit, path) => {
    const key = canonicalJson([commit, path]);
    if (!automation.has(key)) automation.set(key, committedAutomationDigest(context.root, commit, path));
    return automation.get(key);
  };
  if (inspection) {
    const { extra, narrow, supplemental, patternId, pairs } = inspection;
    return pairs.map(([fromObservationId, toObservationId]) => {
      const current = oneById(assets(extra), toObservationId);
      const possible = primaryAssets.filter(asset => asset.id !== fromObservationId && asset.id !== toObservationId &&
        same(captureScope(asset), captureScope(current)));
      const matches = [];
      const issues = new Set();
      for (const { id: primaryObservationId } of possible) {
        try {
          matches.push(verifyTabLineage({ patternId, fromObservationId, primaryObservationId, toObservationId },
            extra, narrow, supplemental));
        } catch (error) {
          if (!(error instanceof UnprovenTabContinuity)) throw error;
          issues.add(error.code);
        }
      }
      const issue = matches.length > 1 ? 'ambiguous-primary-context' :
        possible.length === 0 ? 'primary-context-unavailable' :
        ['missing-context-label', 'ambiguous-context-label', 'scope-or-actions-changed', 'automation-unavailable', 'context-changed']
          .find(code => issues.has(code)) ?? 'context-unverified';
      return matches.length === 1 ? { proof: matches[0] } : { issue };
    });
  }
  return pin.supplements.flatMap(supplemental => {
    const { links = [], coverage = [], tabLineage = [] } = supplemental ?? {};
    if (!supplemental?.root || ![links, coverage, tabLineage].every(Array.isArray) ||
        (!links.length && !coverage.length && !tabLineage.length)) {
      fail('requires an independently pinned supplemental pack with explicit observation links');
    }
    const { extra, narrow } = openSupplement(supplemental);
    // Recompute native proof against the archive, never promote a persisted alias.
    const continuities = links.length ? verifyUiPatternLocalIdContinuities({
      root: supplemental.root, candidate: narrow,
      review: migrateUiPatternReview(prior.review, prior.candidate, narrow),
      discovery: { canonicalHash: seed.canonicalHash, sha256: discovery.sha256 }, discoveryCandidate: seed,
    }, { ...prior, root: context.root }, archive.root, { reauditPolicyPath: journeyPolicyPath, notificationInstances: true }) : [];
    const supplementalAssets = assets(extra);
    return [
      ...links.map(link => verifyLink(link, extra, narrow, continuities, supplemental, supplementalAssets)),
      ...coverage.map(claim => verifyCoverage(claim, extra, narrow, supplemental)),
      ...tabLineage.map(claim => verifyTabLineage(claim, extra, narrow, supplemental)),
    ];
  });

  function verifyCoverage({ patternId, observationId }, extra, narrow, supplemental) {
    const row = rows.find(row => row.patternId === patternId);
    if (!row?.evidenceGaps.noAcceptedElementProof || row.evidenceGaps.variantIds.length ||
        coveredFamilies.has(patternId) || !sameCriterion(candidate, narrow, patternId)) {
      fail(`no unique compatible current family proof gap for ${patternId}`);
    }
    const { raw, attached, scope } = checkedCurrent(extra, supplemental, narrow, patternId, observationId);
    if (!primaryAssets.some(asset => checkpointKeys.every(key => asset.source[key] === raw.source[key]) &&
        asset.width === raw.width && asset.height === raw.height && verifiedAsset(primary, candidate.visualManifest, asset))) {
      fail(`no primary checkpoint with a compatible viewport for ${observationId}`);
    }
    const evidence = review.evidenceReviews?.[patternId];
    const saved = prior.review.evidenceReviews?.[patternId];
    const snapshot = uiPatternObservationSnapshot(attached);
    const { patternVariantId } = raw.source;
    const defaultFor = entry => entry?.variantDefaults[patternVariantId] ?? entry?.familyDefault;
    // Only the existing applicable default and its reviewed membership
    // snapshot are eligible. An old individual judgment on other bytes, or
    // a genuinely new membership decision, cannot be supplied by a pin.
    if (!evidence || !saved || evidence.observationOverrides[observationId] || saved.observationOverrides[observationId] ||
        !same(evidence.snapshot[observationId], snapshot) ||
        !same(saved.snapshot[observationId], snapshot) || defaultFor(evidence)?.disposition !== 'correct' ||
        !same(defaultFor(saved), defaultFor(evidence)) || !sameCriterion(prior.candidate, candidate, patternId) ||
        !same(prior.review.decisions[patternId], review.decisions[patternId]) ||
        scope !== savedScope(raw.source) || !archived.report || !same(domain(archived).slice(1), domain(extra).slice(1))) {
      fail(`no applicable saved membership default and matching snapshot for ${observationId}`);
    }
    const approved = migrateUiPatternReview(review, candidate, narrow);
    const observation = uiPatternEvidenceReconciliation(narrow, approved, patternId)
      .observations.find(o => o.assetId === observationId);
    if (observation?.evidenceStatus !== 'correct' || !observation.effective || observation.flagged ||
        !['semantic-family', 'implementation-variant'].includes(observation.dispositionSource)) {
      fail(`saved membership does not cover ${observationId} in its verified scope`);
    }
    coveredFamilies.add(patternId);
    return { effect: 'current-family-coverage', patternId, observationId,
      scopeSha256: `sha256:${sha256(scope)}`, manifestSha256: supplemental.manifest.sha256 };
  }

  function verifyTabLineage({ patternId, fromObservationId, primaryObservationId, toObservationId }, extra, narrow, supplemental) {
    const ids = [fromObservationId, primaryObservationId, toObservationId];
    if (ids.some((id, i) => !id || (!inspection && used[i].has(id))) || primaryObservationId === fromObservationId ||
        primaryObservationId === toObservationId) fail('each historical, primary and supplemental observation can be linked only once');
    if (!inspection) ids.forEach((id, i) => used[i].add(id));
    const row = rows.find(row => row.patternId === patternId);
    const snapshot = reviewedHistory(patternId, fromObservationId, row);
    const old = oneById(assets(archived), fromObservationId);
    const anchor = oneById(primaryAssets, primaryObservationId);
    const accepted = old && attachedAsset(prior.candidate, patternId, old);
    const saved = prior.review.evidenceReviews?.[patternId];
    const { raw, scope } = checkedCurrent(extra, supplemental, narrow, patternId, toObservationId);
    const primaryObservation = row?.observations.find(o => o.assetId === primaryObservationId);
    const qualifiedAnchor = anchor && (uiPatternVisualProof(anchor).mode === 'checkpoint-context' ||
      (primaryObservation?.evidenceMode === 'element-observation' && primaryObservation.effective &&
        !primaryObservation.flagged && tabFamily(primary, anchor) === patternId));
    if (!snapshot || !old || !anchor || !sameCapture(accepted, old) ||
        !same(snapshot, uiPatternObservationSnapshot(accepted)) ||
        (saved.observationOverrides[fromObservationId] ?? saved.variantDefaults[snapshot.implementationVariantId] ??
          saved.familyDefault)?.disposition !== 'correct' ||
        !sameCriterion(candidate, prior.candidate, patternId) || !sameCriterion(candidate, narrow, patternId) ||
        !verifiedAsset(archived, prior.candidate.visualManifest, old) || !verifiedAsset(primary, candidate.visualManifest, anchor) ||
        !qualifiedAnchor ||
        primaryAssets.some(a => a.id === toObservationId) || !hasExactAssociation(primary, anchor) ||
        anchor.source.runtime.adapter !== raw.source.runtime.adapter ||
        !same(coordinate(old), coordinate(raw)) || !same(captureScope(anchor), captureScope(raw)) ||
        tabFamily(archived, old) !== patternId || tabFamily(extra, raw) !== patternId) {
      fail(`no matching approved tab history, criterion and primary scope for ${fromObservationId}`);
    }
    const matcher = (c, asset) => c.implementationVariants?.find(v => v.id === asset.source.patternVariantId)?.matcher;
    if (!matcher(prior.candidate, old) || !same(matcher(prior.candidate, old), matcher(narrow, raw))) {
      fail(`tab implementation matcher changed for ${fromObservationId}`);
    }
    const priorScope = savedScope(old.source);
    const findJourney = sameJourney(old.source);
    const oldRun = archived.report?.run;
    const steps = archived.report?.journeys.find(findJourney)?.stepRefs;
    const path = frame.archivedPolicy.journeys.find(findJourney)?.automation.source;
    const oldCommit = oldRun?.provenance?.candidate?.commit;
    const newCommit = extra.report.run.provenance.candidate.commit;
    if (!oldCommit || oldRun.errors.length || !steps?.length ||
        !same(domain(archived).slice(1), domain(extra).slice(1)) ||
        !['contextCollector', 'producer', 'theme', 'mockedAssessmentData']
          .every(k => same(archived.manifest.source[k], extra.manifest.source[k])) ||
        scope !== priorScope ||
        ![primary, extra].every(pack => same(steps, pack.report.journeys.find(findJourney)?.stepRefs))) {
      fail(`archived tab journey actions, scope or render profile are not identical for ${fromObservationId}`, 'scope-or-actions-changed');
    }
    const oldAutomation = sourceDigest(oldCommit, path), newAutomation = sourceDigest(newCommit, path);
    if (!oldAutomation || !newAutomation) {
      fail(`archived tab journey actions, scope or render profile could not be verified for ${fromObservationId}`, 'automation-unavailable');
    }
    if (oldAutomation !== newAutomation) {
      fail(`archived tab journey actions, scope or render profile are not identical for ${fromObservationId}`, 'scope-or-actions-changed');
    }
    const painted = asset => fullyPaintedObservation(asset) &&
      ['strip', 'selected'].every(k => fullyPaintedObservation({ ...asset,
        paintAttestation: asset.paintAttestation.identifyingRegions?.['tab-strip']?.[k] }));
    const digest = (pack, asset) => exactProofCropDigest(readVisualAsset({ root: pack.root }, { asset }).bytes, asset);
    const pixels = painted(old) && painted(raw) && same(old.crop, raw.crop) && digest(archived, old);
    if (!pixels || pixels !== digest(extra, raw)) fail(`complete archived and supplemental tab pixels do not match for ${fromObservationId}`);
    const before = captured(archived, old), after = captured(extra, raw), primaryCapture = captured(primary, anchor);
    const first = capturedTabLineage(old, before);
    const second = capturedTabLineage(raw, after);
    const primaryGraph = capturedTabLineage(anchor, primaryCapture,
      { contextAnchor: anchor.source.runtime.role !== 'tablist' });
    if (!first || !second || first.ownerId === second.ownerId || first.sha256 !== second.sha256 ||
        primaryGraph?.sha256 !== second.sha256) {
      const issue = [before, after, primaryCapture].map(capturedTabContextIssue).find(Boolean);
      fail(`no exact tab graph under generated ID renaming for ${fromObservationId}${issue ? ` (${issue})` : ''}`,
        issue ?? (first && second && primaryGraph ? 'context-changed' : 'context-unverified'));
    }
    return { effect: 'historical-continuity', patternId, fromObservationId, primaryObservationId, toObservationId,
      relationship: 'generated-tab-graph', graphSha256: first.sha256, targetPixelsSha256: pixels,
      scopeSha256: `sha256:${sha256(scope)}`, manifestSha256: supplemental.manifest.sha256 };
  }

  function verifyLink({ patternId, fromObservationId, primaryObservationId, toObservationId },
    extra, narrow, continuities, supplemental, supplementalAssets) {
    const linkIds = [fromObservationId, primaryObservationId, toObservationId];
    if (linkIds.some((id, i) => !id || used[i].has(id)) || new Set(linkIds).size !== 3) {
      fail('each historical, primary and supplemental observation can be linked only once');
    }
    linkIds.forEach((id, i) => used[i].add(id));
    const link = continuities.find(p => p.reaudit && p.patternId === patternId &&
      p.fromObservationId === fromObservationId && p.toObservationId === toObservationId);
    const row = rows.find(row => row.patternId === patternId);
    const anchor = row?.observations.find(o => o.assetId === primaryObservationId && o.evidenceMode === 'checkpoint-context');
    if (!link || !anchor || !reviewedHistory(patternId, fromObservationId, row) ||
        !sameCriterion(candidate, narrow, patternId)) {
      fail(`no matching approved historical obligation and native relation for ${fromObservationId}`);
    }
    const one = primaryAssets.find(a => a.id === primaryObservationId);
    const two = supplementalAssets.find(a => a.id === toObservationId);
    const field = link.relationship;
    if (!one || !two || one.evidenceMode !== 'checkpoint-context' ||
        primaryAssets.some(a => a.id === toObservationId) || !same(coordinate(one, field), coordinate(two, field)) ||
        !hasExactAssociation(primary, one) || !hasExactAssociation(extra, two)) {
      fail('primary observation does not match the supplemental purpose, association, state and checkpoint');
    }
    const { useCaseId, journeyId, variantId, checkpoint, step } = one.source;
    const sameJourney = item => item.useCaseId === useCaseId && item.journeyId === journeyId;
    const primarySteps = primary.report.journeys.find(sameJourney)?.stepRefs;
    if (!primarySteps?.length || !same(primarySteps, extra.report.journeys.find(sameJourney)?.stepRefs) ||
        !same(primarySteps, archived.report.journeys.find(sameJourney)?.stepRefs)) {
      fail('archive, primary and supplemental journeys do not share the same recorded actions');
    }
    const notification = field === NOTIFICATION_INSTANCE_ID;
    if (notification) {
      const tail = primary.manifest.journeyCoverage.atomicCheckpoints.filter(o => sameJourney(o) && o.variantId === variantId);
      if (!same(primarySteps, link.reaudit.recordedAction.steps) ||
          tail.filter(o => o.checkpoint === checkpoint).length !== 1 ||
          tail.some(o => o.checkpoint !== checkpoint && (!/^[1-9]\d*$/.test(o.step) || Number(o.step) >= Number(step)))) {
        fail('primary trace does not verify the same recorded completion action');
      }
    }
    const graph = notification ? capturedNotificationInstance : capturedLocalRelationship;
    const equivalent = notification ? equivalentNotificationInstances : equivalentLocalRelationships;
    const settled = graph(two, dom(supplemental.root, two.source.domRef));
    const peers = primaryAssets.filter(a => same(coordinate(a, field), coordinate(one, field)) &&
      equivalent(graph(a, dom(root, a.source.domRef), { contextAnchor: a.evidenceMode === 'checkpoint-context' }), settled));
    if (peers.length !== 1 || peers[0] !== one) fail('primary captured relationship is not uniquely bound');
    return { ...link, primaryObservationId, primaryManifestSha256: candidate.visualManifest.sha256 };
  }
}

// Inspection by itself contributes no reconciliation effect. The opt-in
// gate rebuilds this metadata before it can consume a separate receipt.
export function inspectUiPatternReplacementProposal(context, binding, bindingHash, input) {
  const fail = detail => { throw new ReviewError(`UI-pattern replacement proposal: ${detail}`); };
  const same = (left, right) => canonicalJson(left) === canonicalJson(right);
  const pin = structuredClone(input);
  const { candidate, review } = context;
  if (pin?.kind !== 'ux-guard-evidence-replacement-proposal' || pin.bindingHash !== bindingHash ||
      pin.archive?.root !== binding.prior.root || pin.archive?.candidateSha256 !== binding.candidate.sha256 ||
      pin.archive?.reviewSha256 !== binding.savedReview.sha256 ||
      pin.journeyPolicyPath !== context.retirementPolicyPath || candidate.canonicalHash !== binding.current.candidateHash ||
      !same(pin.primary?.report, binding.current.report)) fail('does not match the exact native evidence stage and archive');
  const { receipts, witnesses, invalidProof } = verifiedUiPatternRetirements(context);
  if (receipts.length !== witnesses.length || invalidProof.size) fail('saved retirement history could not be reverified');
  const frame = supplementalEvidenceFrame(context, pin, fail);
  const { prior, archived, primary, primaryAssets, sameCriterion, oneById, attachedAsset, sameCapture,
    savedScope, verifiedAsset, reviewedHistory, checkedCurrent, checkpointKeys, domain, dom, assets, family, hasExactAssociation,
    openSupplement, tabFamily } = frame;
  if (!archived.report || archived.report.run.errors.length || !same(prior.candidate.visualManifest, binding.prior.manifest) ||
      !same(archived.manifest.source.journeyReport, binding.prior.report)) fail('archive manifest or report changed');
  const rows = new Map([...uiPatternEvidenceApprovalReconciliations(candidate, review, witnesses, context.continuities,
    uiPatternQuietQualification(context))].map(row => [row.patternId, row]));
  const bySide = { archived: new Map(), primary: new Map(), current: new Map() };
  const cropHashes = new Map();
  const tabComparisons = new Map();
  function horizontalPaint(raw) {
    const { geometry, hitTest, geometryStable, identityStable } = raw.paintAttestation ?? {};
    const { after, visible, viewport } = geometry ?? {};
    return after && visible && identityStable && geometryStable && viewport?.width === raw.width &&
      viewport.height === raw.height && after.x === visible.x && after.y === visible.y &&
      after.height === visible.height && visible.width <= after.width && visible.width > 0 &&
      hitTest?.samples > 0 && hitTest.targetHits === hitTest.samples;
  }
  function visibleTabControls(pack, raw) {
    const region = raw.paintAttestation?.identifyingRegions?.['tab-strip'];
    const graph = frame.captured(pack, raw);
    if (raw.source.runtime.role !== 'tablist' || !horizontalPaint(raw) ||
        !fullyPaintedObservation({ ...raw, paintAttestation: region?.selected }) || !graph) return false;
    const strips = documentElements(graph.node).filter(node => attr(node, 'role') === 'tablist' &&
      graph.identity(node).identityHash === region.strip?.identityHash);
    if (strips.length !== 1 || strips[0] !== graph.node) return false;
    const [strip] = strips;
    // The full wrapper can scroll out of frame. Every actual tab must still
    // be uniquely observed and completely painted in this same checkpoint.
    const atomic = pack.manifest.journeyCoverage.atomicCheckpoints.filter(cp =>
      checkpointKeys.filter(key => key !== 'route').every(key => cp[key] === raw.source[key]) &&
      cp.imageSha256 === raw.sha256);
    if (atomic.length !== 1 || atomic[0].inventory?.version !== 1) return false;
    const controls = atomic[0].inventory.controls;
    const tabs = documentElements(strip).filter(node => attr(node, 'role') === 'tab');
    const selected = tabs.filter(node => attr(node, 'aria-selected') === 'true');
    if (selected.length !== 1) return false;
    const identity = graph.identity(selected[0]);
    const selectedNode = region.selected.semanticFacts?.nodeIdentityHash;
    if (identity.identityHash !== region.selected.identityHash || (selectedNode && identity.nodeIdentityHash !== selectedNode) ||
        tabs.filter(node => graph.identity(node).identityHash === identity.identityHash).length !== 1) return false;
    return tabs.length > 1 && tabs.every(node => {
      const { nodeIdentityHash } = graph.identity(node);
      const samples = controls.filter(control => control.nodeIdentityHash === nodeIdentityHash);
      return samples.length === 1 && samples[0].kind === 'tab' && samples[0].status === 'painted';
    });
  }
  function capture(side, pack, raw, scope, snapshot) {
    if (bySide[side].has(raw.id)) fail(`observation ${raw.id} is proposed more than once on the ${side} side`);
    dom(pack.root, raw.source.domRef);
    const key = canonicalJson([pack.root, raw.path, raw.sha256, raw.crop]);
    if (!cropHashes.has(key)) cropHashes.set(key, exactProofCropDigest(readVisualAsset({ root: pack.root }, { asset: raw }).bytes, raw));
    const cropSha256 = cropHashes.get(key);
    if (!cropSha256) fail(`no verified PNG crop for ${raw.id}`);
    bySide[side].set(raw.id, { root: pack.root, raw });
    const { id, width, height, crop, path, sha256: imageSha256, state, source } = raw;
    const selectedTab = raw.paintAttestation?.identifyingRegions?.['tab-strip']?.selectedLabel;
    return { id, snapshot, state, viewport: { width, height }, role: source.runtime.role,
      ...(source.runtime.role === 'tablist' && selectedTab ? { selectedTab } : {}),
      purpose: source.runtime.accessibility.text,
      scope: Object.fromEntries([...checkpointKeys, 'interfaceId'].map(key => [key, source[key]])),
      scopeSha256: `sha256:${sha256(scope)}`, evidenceMode: uiPatternVisualProof(raw).mode,
      screenshot: { path, sha256: imageSha256, crop, cropSha256 }, dom: source.domRef };
  }
  const applicability = ({ scope, state, viewport, role, selectedTab, snapshot }) =>
    canonicalJson([scope, state, viewport, role, selectedTab ?? null, snapshot.implementationVariantId]);
  function scopeSet(captures) {
    const set = [...new Set(captures.map(applicability))].sort();
    if (set.length !== captures.length) fail('ambiguous observations in the same replacement scope');
    return set;
  }
  const groups = pin.supplements.flatMap(supplemental => {
    if (!supplemental?.root || !Array.isArray(supplemental.groups) || !supplemental.groups.length ||
        ['links', 'coverage', 'tabLineage'].some(key => Object.hasOwn(supplemental, key))) {
      fail('requires explicit proposal groups, not claims that affect approval');
    }
    const { extra, narrow } = openSupplement(supplemental);
    if (!same(domain(archived).slice(1), domain(extra).slice(1))) fail('archived render profile is not compatible');
    return supplemental.groups.map(group => {
      const { patternId, archivedObservationIds, pendingObservationId, currentObservationIds, proof } = group ?? {};
      const row = rows.get(patternId);
      const pending = typeof pendingObservationId === 'string';
      const validIds = ids => Array.isArray(ids) && ids.length && ids.every(id => typeof id === 'string');
      if (!row || review.decisions[patternId].status !== 'approved' ||
          !sameCriterion(prior.candidate, candidate, patternId) || !sameCriterion(candidate, narrow, patternId) ||
          !validIds(currentObservationIds) ||
          (pending ? archivedObservationIds !== undefined || currentObservationIds.length !== 1 || proof !== 'visible-table-composite' :
            pendingObservationId !== undefined || !validIds(archivedObservationIds) ||
            (proof !== undefined && proof !== 'visible-tab-controls'))) fail(`missing or incompatible reviewed criterion for ${patternId}`);
      const saved = prior.review.evidenceReviews[patternId];
      const old = [...(archivedObservationIds ?? [])].sort().map(id => {
        const snapshot = reviewedHistory(patternId, id, row);
        const raw = oneById(assets(archived), id);
        const accepted = raw && attachedAsset(prior.candidate, patternId, raw);
        const scope = raw && savedScope(raw.source);
        const savedDisposition = snapshot && (saved.observationOverrides[id] ??
          saved.variantDefaults[snapshot.implementationVariantId] ?? saved.familyDefault);
        if (!snapshot || !scope || !sameCapture(accepted, raw) || !same(snapshot, uiPatternObservationSnapshot(accepted)) ||
            savedDisposition?.disposition !== 'correct' ||
            !verifiedAsset(archived, prior.candidate.visualManifest, raw)) fail(`no exact accepted missing archive observation for ${id}`);
        return { ...capture('archived', archived, raw, scope, snapshot),
          savedDisposition: { disposition: savedDisposition.disposition, rationale: savedDisposition.rationale } };
      });
      let replacedPrimary;
      if (pending) {
        const observation = row.observations.find(o => o.assetId === pendingObservationId);
        const raw = oneById(primaryAssets, pendingObservationId);
        const attached = raw && attachedAsset(candidate, patternId, raw);
        const scope = raw && approvedCaseScope(primary.policy, raw.source.useCaseId, raw.source.journeyId);
        if (!isReplaceableCurrentObservation(observation)) {
          fail(`${pendingObservationId} is not an undecided primary element in this criterion`);
        }
        if (!raw || !sameCapture(attached, raw) || !scope || !hasExactAssociation(primary, raw) ||
            !verifiedAsset(primary, candidate.visualManifest, raw)) {
          fail(`could not verify the original capture and association for ${pendingObservationId}`);
        }
        replacedPrimary = capture('primary', primary, raw, scope, uiPatternObservationSnapshot(attached));
      }
      const current = [...currentObservationIds].sort().map(id => {
        let qualifies;
        if (proof === 'visible-tab-controls') qualifies = raw => visibleTabControls(extra, raw);
        if (proof === 'visible-table-composite') qualifies = raw => {
          const target = frame.captured(extra, raw)?.node;
          if (target?.tagName !== 'table' || !horizontalPaint(raw)) return false;
          // Qualify the exact captured table, not a second table in the
          // same snapshot. The full DOM is independently verified above.
          const composite = assessRuntimeTableCompositeProof(raw, { resolveDomSnapshot: () => serializeOuter(target) });
          return composite.status === 'qualified' &&
            patternId === `ui-pattern.semantic.${composite.evidence.structure.id}` &&
            composite.evidence.structure.traits.groupedColumns && composite.evidence.structure.expandedDisclosureControls > 0;
        };
        const { raw, attached, scope } = checkedCurrent(extra, supplemental, narrow, patternId, id, qualifies);
        if ((raw.source.runtime.role === 'tablist' && tabFamily(extra, raw) !== patternId) ||
            !primaryAssets.some(asset => checkpointKeys.every(key => asset.source[key] === raw.source[key]) &&
              asset.width === raw.width && asset.height === raw.height && verifiedAsset(primary, candidate.visualManifest, asset))) {
          fail(`no qualified replacement in the primary purpose and viewport scope for ${id}`);
        }
        return capture('current', extra, raw, scope, uiPatternObservationSnapshot(attached));
      });
      if (!same(scopeSet(pending ? [replacedPrimary] : old), scopeSet(current)) ||
          (pending && (replacedPrimary.scopeSha256 !== current[0].scopeSha256 ||
            replacedPrimary.screenshot.sha256 === current[0].screenshot.sha256 || replacedPrimary.dom.sha256 === current[0].dom.sha256))) {
        fail(`original and current groups differ in observation scope or do not supply a separately captured replacement for ${patternId}`);
      }
      const { name, purpose, whenToUse, whenNotToUse, supportedStates, allowedContexts } = family(candidate, patternId);
      const metadata = { patternId, criterion: { name, purpose, whenToUse, whenNotToUse, supportedStates,
        allowedContexts: review.decisions[patternId].allowedContexts ?? allowedContexts },
        continuity: 'not-proven', proposedEffect: pending ? 'prospective-current-evidence-replacement' : 'prospective-replacement-with-history-preserved',
        archived: old, ...(pending ? { primary: replacedPrimary } : {}), ...(proof ? { proof } : {}),
        current, manifest: supplemental.manifest, render: extra.report.run.browser,
        currentCommit: extra.report.run.provenance.candidate.commit };
      if (!pending && [...old, ...current].every(item => item.role === 'tablist')) {
        const byScope = new Map(current.map(item => [applicability(item), item]));
        const pairs = old.map(item => [item, byScope.get(applicability(item))]);
        const pixelsMatch = pairs.every(([a, b]) => a.screenshot.cropSha256 === b.screenshot.cropSha256);
        const issue = !pixelsMatch ? 'tab-pixels-changed' :
          pairs.some(([a, b]) => a.scopeSha256 !== b.scopeSha256) ? 'scope-or-actions-changed' :
          proof === 'visible-tab-controls' ? 'tab-strip-clipped' : null;
        const results = issue ? [] : verifySupplementalRefreshProof(context, [row], {
          frame, extra, narrow, supplemental, patternId, pairs: pairs.map(([a, b]) => [a.id, b.id]),
        });
        const issues = [...new Set(issue ? [issue] : results.flatMap(result => result.issue ? [result.issue] : []))];
        tabComparisons.set(sha256(metadata), { pixelsMatch, issues, proofs: issues.length ? [] : results.map(result => result.proof) });
      }
      return metadata;
    });
  });
  const metadata = { kind: pin.kind, version: 1, status: 'inspection-only', bindingHash, binding,
    pinSha256: `sha256:${sha256(pin)}`, pins: pin, retirementWitnesses: witnesses.map(({ patternId }) => patternId), groups,
    archivedCommit: archived.report.run.provenance?.candidate?.commit ?? null,
    unaddressedHistory: [...rows.values()].filter(row => groups.some(group => group.patternId === row.patternId)).flatMap(row => row.missing
      .filter(({ observationId }) => !bySide.archived.has(observationId))
      .map(({ observationId }) => ({ patternId: row.patternId, observationId }))),
    ownerResponse: 'unavailable-until-native-replacement-authority', gateEffect: 'none' };
  const anchorUses = new Map();
  for (const { proofs } of tabComparisons.values()) for (const { primaryObservationId } of proofs) {
    anchorUses.set(primaryObservationId, (anchorUses.get(primaryObservationId) ?? 0) + 1);
  }
  for (const entry of tabComparisons.values()) {
    if (entry.proofs.some(proof => anchorUses.get(proof.primaryObservationId) !== 1)) {
      entry.issues.push('ambiguous-primary-context');
      entry.proofs = [];
    }
  }
  // Keep the hashed, persisted proposal and receipt format byte-identical.
  return { metadata: { ...metadata, proposalHash: sha256(metadata) }, tabComparisons, image(id, side) {
    const item = Object.hasOwn(bySide, side) && bySide[side].get(id);
    if (!item) fail('no verified proposal image for this side and observation');
    return readVisualAsset({ root: item.root }, { asset: item.raw });
  } };
}

export function verifyUiPatternManifestAssets(root, manifest, { resolveDomSnapshot } = {}) {
  const checked = new Set();
  const checkedDom = new Set();
  const assets = [
    ...manifest.patterns.flatMap(({ assets }) => assets),
    ...(manifest.journeyCoverage?.unmappedObservations ?? []),
  ];
  for (const asset of assets) {
    const dom = asset.source?.domRef;
    if (resolveDomSnapshot && dom) {
      const key = canonicalJson([dom.path, dom.sha256]);
      if (!checkedDom.has(key)) {
        resolveDomSnapshot(dom, asset);
        checkedDom.add(key);
      }
    }
    const key = canonicalJson([asset.path, asset.sha256, asset.mediaType]);
    if (checked.has(key)) continue;
    readVisualAsset({ root }, { asset });
    checked.add(key);
  }
}

export function refreshUiPatternContext(context) {
  if (context.status !== 'ready') return context;
  const candidateFile = readRepositoryFile(
    context.root,
    context.paths.candidate,
    `UI-pattern candidate ${context.paths.candidate}`,
  );
  if (!candidateFile || candidateFile.sha256 !== context.candidateSha256) {
    throw new ReviewError(
      `${context.paths.candidate} changed after the UI-pattern review opened; restart before saving`,
    );
  }
  const reviewFile = readRepositoryFile(
    context.root,
    context.paths.review,
    `UI-pattern review ${context.paths.review}`,
  );
  if (
    (context.reviewSha256 === null && reviewFile) ||
    (context.reviewSha256 !== null &&
      reviewFile?.sha256 !== context.reviewSha256)
  ) {
    throw new ReviewError(
      `${context.paths.review} changed after the UI-pattern review opened; reload before saving`,
    );
  }
  context.previewSha256 =
    readRepositoryFile(
      context.root,
      context.paths.preview,
      `UI-pattern preview ${context.paths.preview}`,
    )?.sha256 ?? null;
  return context;
}

export function evaluateUiPatternContext(context, draft = context.review) {
  if (context.status !== 'ready') {
    return {
      available: false,
      reason:
        `Generate ${context.paths.candidate} from the configured pattern scan to review UI patterns.`,
    };
  }
  verifyContextPickerReferences(context);
  const qualify = uiPatternQuietQualification(context);
  const review = prepareNativeUiPatternReviewDraft(normalizeDraft(context, draft), context.review, context.candidate, qualify);
  const witnesses = context.retirementWitnesses ?? [];
  const evaluation = evaluateUiPatternReview(context.candidate, review, witnesses, qualify);
  const catalog = createUiPatternCatalog(context.candidate, review);
  return {
    available: true,
    paths: structuredClone(context.paths),
    candidate: context.candidate,
    review,
    saved: context.reviewSha256 !== null,
    summary: evaluation,
    ...(witnesses.length ? { retirementWitnesses: witnesses } : {}),
    preview: catalog,
  };
}

function verifyContextPickerReferences({ root, evidenceRoot, candidate }) {
  if (!candidate.visualManifest?.selectPickerReferences?.length) return;
  const proofRoot = evidenceRoot ?? root;
  verifyUiPatternSelectPickerReferences(candidate, {
    resolveDomSnapshot: ({ path }) => readRepositoryFile(proofRoot, path, 'UI-pattern picker DOM snapshot')?.text,
    resolvePickerSource: (path) => {
      const file = readRepositoryFile(proofRoot, path, 'UI-pattern picker source');
      return file ? `sha256:${file.sha256}` : null;
    },
    verifySupportingCapture: uiPatternSupportingCaptureVerifier(proofRoot, candidate, { archived: Boolean(evidenceRoot) }),
  });
}

export function saveUiPatternReview(context, draft) {
  refreshUiPatternContext(context);
  verifyContextPickerReferences(context);
  const parsed = normalizeDraft(context, draft);
  if (parsed.revision !== context.review.revision) {
    throw new ReviewError('UI-pattern review revision changed; keep your draft and reload before saving');
  }
  const qualify = uiPatternQuietQualification(context);
  const next = {
    ...prepareNativeUiPatternReviewDraft(parsed, context.review, context.candidate, qualify),
    candidate: {
      path: context.paths.candidate,
      canonicalHash: context.candidate.canonicalHash,
    },
    revision: context.review.revision + 1,
  };
  const witnesses = proofRetirementWitnesses(context);
  const finalized = finalizeUiPatternReview(next, context.candidate, witnesses, qualify, { nativeIntent: true });
  const reviewText = serializeUiPatternArtifact(finalized);
  if (context.reviewSha256 === null) {
    writeNewFile(
      context.root,
      context.paths.review,
      reviewText,
      'UI-pattern review',
    );
  } else {
    replaceFile(
      context.root,
      context.paths.review,
      reviewText,
      context.reviewSha256,
      'UI-pattern review',
    );
  }
  const catalog = createUiPatternCatalog(context.candidate, finalized);
  const previewText = serializeUiPatternArtifact(catalog);
  if (context.previewSha256 === null) {
    writeNewFile(
      context.root,
      context.paths.preview,
      previewText,
      'UI-pattern preview',
    );
  } else {
    replaceFile(
      context.root,
      context.paths.preview,
      previewText,
      context.previewSha256,
      'UI-pattern preview',
    );
  }
  context.review = finalized;
  context.reviewSha256 = sha256(reviewText);
  context.retirementWitnesses = witnesses;
  context.previewSha256 = sha256(previewText);
  return evaluateUiPatternContext(context);
}

export function readUiPatternVisualAsset(context, assetId) {
  if (context.status !== 'ready') {
    throw new ReviewError('UI-pattern review is not configured');
  }
  if (
    typeof assetId !== 'string' ||
    !/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/.test(assetId)
  ) {
    throw new ReviewError('UI-pattern visual asset ID is invalid');
  }
  refreshUiPatternContext(context);
  const matches = visualAssets(context)
    .filter(({ asset }) => asset.id === assetId);
  if (matches.length === 0) {
    throw new ReviewError(
      `UI-pattern visual asset ${assetId} is not candidate-declared`,
    );
  }
  const identities = new Set(
    matches.map(({ asset }) =>
      [asset.path, asset.sha256, asset.mediaType].join('\0'),
    ),
  );
  if (identities.size !== 1) {
    throw new ReviewError(
      `UI-pattern visual asset ${assetId} has conflicting candidate declarations`,
    );
  }
  return readVisualAsset(context, matches[0]);
}

export function readUiPatternVisualContent(context, sha256) {
  if (context.status !== 'ready') {
    throw new ReviewError('UI-pattern review is not configured');
  }
  if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new ReviewError('UI-pattern visual content SHA-256 is invalid');
  }
  refreshUiPatternContext(context);
  const matches = visualAssets(context)
    .filter(({ asset }) => asset.sha256 === `sha256:${sha256}`)
    .sort((left, right) => left.asset.id.localeCompare(right.asset.id));
  if (matches.length === 0) {
    throw new ReviewError(
      `UI-pattern visual content sha256:${sha256} is not candidate-declared`,
    );
  }
  const mediaTypes = new Set(matches.map(({ asset }) => asset.mediaType));
  if (mediaTypes.size !== 1) {
    throw new ReviewError(
      `UI-pattern visual content sha256:${sha256} has conflicting media types`,
    );
  }
  return readVisualAsset(context, matches[0]);
}

function visualAssets(context) {
  return [
    ...context.candidate.patterns,
    ...(context.candidate.implementationVariants ?? []),
  ].flatMap((pattern) =>
    (pattern.visualEvidence?.assets ?? [])
      .map((asset) => ({ patternId: pattern.id, asset })),
  );
}

export function readVisualAsset(context, { patternId, asset }) {
  const full = resolveExistingRepositoryPath(
    context.evidenceRoot ?? context.root,
    asset.path,
    `UI-pattern visual asset ${asset.id}`,
  );
  const stats = lstatSync(full);
  if (!stats.isFile() || stats.isSymbolicLink()) {
    throw new ReviewError(
      `UI-pattern visual asset ${asset.id} must be a regular file`,
    );
  }
  const bytes = readFileSync(full);
  const digest =
    `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
  if (digest !== asset.sha256) {
    throw new ReviewError(
      `UI-pattern visual asset ${asset.id} does not match its candidate SHA-256`,
    );
  }
  if (!hasImageSignature(bytes, asset.mediaType)) {
    throw new ReviewError(
      `UI-pattern visual asset ${asset.id} is not valid ${asset.mediaType} content`,
    );
  }
  return {
    patternId,
    asset: structuredClone(asset),
    bytes,
  };
}

function hasImageSignature(bytes, mediaType) {
  if (mediaType === 'image/png') {
    return bytes.length >= 24 &&
      bytes.subarray(0, 8).equals(
        Buffer.from('89504e470d0a1a0a', 'hex'),
      );
  }
  if (mediaType === 'image/jpeg') {
    return bytes.length >= 4 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff;
  }
  if (mediaType === 'image/webp') {
    return bytes.length >= 12 &&
      bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
      bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}

function normalizeDraft(context, draft) {
  const review = {
    ...structuredClone(context.review),
    ...structuredClone(draft),
    decisions: structuredClone(draft?.decisions ?? {}),
  };
  // Evidence-only staging can keep the semantic candidate hash. The candidate
  // path distinguishes the owner's old tab from the newly selected bundle.
  if (review.candidate?.path !== context.paths.candidate) {
    throw new ReviewError('UI-pattern review targets a different candidate path; reload before saving');
  }
  if (
    !Object.prototype.hasOwnProperty.call(
      draft ?? {},
      'evidenceReviews',
    )
  ) {
    delete review.evidenceReviews;
  }
  for (const pattern of context.candidate.patterns) {
    const { id } = pattern;
    const history = uiPatternReviewHistory(context.candidate, id);
    const reference = isUiPatternPrimitiveReference(pattern);
    if (!history && !reference) continue;
    for (const field of ['decisions', 'evidenceReviews']) {
      if (canonicalJson(review[field]?.[id] ?? null) !==
          canonicalJson(context.review[field]?.[id] ?? null)) {
        throw new ReviewError(reference
          ? `${pattern.name} is a read-only implementation reference; its historical decisions and evidence cannot be changed`
          : `The earlier combined ${history.label} review is read-only history`);
      }
    }
  }
  for (const id of uiPatternPrimitiveMatcherIds(context.candidate.patterns)) {
    if (canonicalJson(review.legacyImplementationDecisions?.[id] ?? null) !==
        canonicalJson(context.review.legacyImplementationDecisions?.[id] ?? null)) {
      throw new ReviewError('The original decision on this reference-only matcher is read-only history');
    }
  }
  // Only Save can append a server-derived receipt.
  delete review.evidenceRetirementHistory;
  if (context.review.evidenceRetirementHistory) {
    review.evidenceRetirementHistory = structuredClone(context.review.evidenceRetirementHistory);
  }
  return prepareUiPatternReviewDraft(review, context.candidate);
}
