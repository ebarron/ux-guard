import { isAbsolute, relative, sep } from 'node:path';
import {
  assertRepositoryRelativePath,
  loadConfig,
  readTrusted,
  resolveRepositoryPath,
  resolveTrustedRevision,
} from './config.mjs';
import { previewText } from './review.mjs';
import {
  evaluateReview,
  readRepositoryFile,
  replaceFile,
  writeNewFile,
} from './review-store.mjs';
import { canonicalize, sha256 } from './run-contract.mjs';
import { ConfigError } from './yaml.mjs';

export const REVIEW_RERUN_MARKER_KIND = 'ux-guard-review-rerun-marker';
export const REVIEW_RERUN_MARKER_VERSION = 1;

const MARKER_STATUSES = new Set([
  'in-progress',
  'completed',
  'completed-with-gaps',
]);
const HASH = /^[a-f0-9]{64}$/;

export function reviewRerunMarkerPath(reviewPath) {
  assertRepositoryRelativePath(reviewPath, 'review path');
  return reviewPath.endsWith('.json')
    ? `${reviewPath.slice(0, -5)}.audit-rerun.json`
    : `${reviewPath}.audit-rerun.json`;
}

export function reviewOwnerIntentHash(review) {
  return sha256({
    approval: review.approval,
    proposals: review.proposals,
    added: review.added,
    mappings: review.mappings,
    existing: review.existing ?? {},
    reconciliations: review.reconciliations ?? [],
  });
}

// Starting a rerun freezes owner intent and the judge, not the old evidence.
// Check the selected bytes even when the caller holds an open Review context.
export function readReviewRerunAuthority(context, base) {
  if (!base) throw new ConfigError('review audit requires --base with an explicit trusted revision');
  if (context.status !== 'ready') throw new ConfigError(`candidate ${context.candidatePath} does not exist`);
  if (context.reviewSha256 === null) {
    throw new ConfigError('review audit requires a saved review; saving remains a user action');
  }
  if (!Number.isInteger(context.review.revision) || context.review.revision < 1) {
    throw new ConfigError('review audit requires a positive saved review revision');
  }
  const { root, candidatePath, reviewPath, previewPath } = context;
  const frozenState = evaluateReview(context);
  const previewFile = readRepositoryFile(root, previewPath, 'inactive preview');
  const expectedPreview = previewText(frozenState);
  if (!previewFile || expectedPreview === null || previewFile.text !== expectedPreview) {
    throw new ConfigError(
      `${previewPath} does not exactly match the saved review; do not audit or adopt it until the reviewer saves a current preview`,
    );
  }
  const trust = resolveTrustedRevision(root, base);
  const config = loadConfig(root, trust);
  if (frozenState.catalog.path !== config.catalog.path) {
    throw new ConfigError(
      `saved preview targets ${frozenState.catalog.path}, but trusted policy uses ${config.catalog.path}; a candidate configuration cannot redefine the audit judge`,
    );
  }
  const trustedCatalogText = readTrusted(root, config.catalog.path, trust);
  if (frozenState.catalog.activeSha256 !== sha256(trustedCatalogText) ||
      readRepositoryFile(root, config.catalog.path, 'active catalog')?.sha256 !== frozenState.catalog.activeSha256) {
    throw new ConfigError(
      `${config.catalog.path} differs from trusted base ${trust.ref}; keep the active reviewed catalog unchanged and assess catalog changes through the unapproved preview`,
    );
  }
  for (const [path, expected] of [
    [candidatePath, context.candidateSha256],
    [reviewPath, context.reviewSha256],
    [previewPath, previewFile.sha256],
  ]) {
    if (readRepositoryFile(root, path, 'review authority')?.sha256 !== expected) {
      throw new ConfigError(`${path} changed while loading the saved review; reopen Review before starting a rerun`);
    }
  }
  return {
    frozenState, previewFile, trust, config, trustedCatalogText,
    authority: {
      savedReview: { path: reviewPath, revision: context.review.revision, sha256: context.reviewSha256,
        ownerIntentHash: reviewOwnerIntentHash(context.review) },
      candidate: { path: candidatePath, sha256: context.candidateSha256 },
      inactivePreview: { path: previewPath, sha256: previewFile.sha256 },
      trustedBase: { ref: trust.ref, commit: trust.commit },
    },
  };
}

export function startReviewRerun({
  root,
  markerPath,
  audit,
  review,
  authority = auditAuthority(audit, review),
  activeCatalogPath = audit?.catalogs?.active?.path,
  assessmentStage = null,
  now = () => new Date().toISOString(),
} = {}) {
  validateMarkerPath(markerPath, authority, activeCatalogPath);
  const existing = readMarker(root, markerPath);
  if (assessmentStage !== null) validateStagePath(root, markerPath, authority, assessmentStage);
  if (
    existing?.marker.status === 'in-progress' &&
    same(existing.marker.started, authority)
  ) {
    if ((existing.marker.assessmentStage ?? null) !== assessmentStage) {
      throw new ConfigError('this rerun already started with different assessment staging; keep its original marker and stage');
    }
    return existing.marker;
  }
  if (existing?.marker.assessmentStage &&
      existing.marker.started.savedReview.path === authority.savedReview.path) {
    const revision = existing.marker.started.savedReview.revision;
    if (authority.savedReview.revision < revision) {
      throw new ConfigError('cannot start a staged rerun over a rolled-back saved review revision');
    }
    if (authority.savedReview.revision === revision && !same(existing.marker.started, authority)) {
      throw new ConfigError('a staged rerun already binds this saved review to its starting inputs');
    }
  }
  if (existing) {
    throw new ConfigError('the selected marker belongs to another or completed rerun; select a fresh --rerun-marker and --rerun-stage without replacing it');
  }
  if (assessmentStage !== null) {
    for (const path of Object.values(reviewAssessmentStagePaths(assessmentStage))) {
      if (readRepositoryFile(root, path, 'existing rerun assessment output')) {
        throw new ConfigError(`rerun assessment stage already contains ${path}; select a fresh stage`);
      }
    }
  }
  const startedAt = now();
  const marker = finalizeHash({
    kind: REVIEW_RERUN_MARKER_KIND,
    version: REVIEW_RERUN_MARKER_VERSION,
    status: 'in-progress',
    run: {
      id: rerunId(markerPath, authority, startedAt, assessmentStage),
      startedAt,
      completedAt: null,
    },
    started: authority,
    ...(assessmentStage === null ? {} : { assessmentStage }),
    completion: null,
    safety: inactiveSafety(),
    canonicalHash: '',
  });
  writeMarker(root, markerPath, marker, null);
  return marker;
}

export function completeReviewRerun({
  root,
  markerPath,
  audit,
  review,
  now = () => new Date().toISOString(),
} = {}) {
  const authority = auditAuthority(audit, review);
  validateMarkerPath(markerPath, authority, audit.catalogs?.active?.path);
  const existing = readMarker(root, markerPath);
  if (!existing) {
    throw new ConfigError(
      `rerun marker ${markerPath} does not exist; run review rerun-start before collectors`,
    );
  }
  const marker = existing.marker;
  if (!['in-progress', 'completed', 'completed-with-gaps'].includes(marker.status)) {
    throw new ConfigError(`rerun marker ${markerPath} is not completable`);
  }
  assertPreservedAuthority(marker.started, authority);
  if (marker.assessmentStage || audit.provenance.assessmentRefresh) {
    const refresh = audit.provenance.assessmentRefresh;
    if (!marker.assessmentStage || !refresh ||
        refresh.stage !== marker.assessmentStage || refresh.runId !== marker.run.id) {
      throw new ConfigError('rerun completion requires the verified assessment stage from its own start marker');
    }
    if (!same(marker.started, authority)) {
      throw new ConfigError('staged rerun changed the frozen candidate, inactive preview, or trusted base');
    }
  }
  const failures = incompleteExecutionFailures(audit);
  if (failures.length) {
    throw new ConfigError(
      `rerun is incomplete and cannot be marked current: ${failures.join('; ')}`,
    );
  }
  const gaps = collectReviewRerunGaps(audit);
  const status = gapCount(gaps)
    ? 'completed-with-gaps'
    : 'completed';
  const completion = {
    ...authority,
    inputs: auditInputs(audit),
    audit: {
      kind: audit.kind,
      version: audit.version,
      canonicalHash: audit.canonicalHash,
    },
    gaps,
  };
  if (
    marker.status !== 'in-progress' &&
    marker.status === status &&
    same(marker.completion, completion)
  ) {
    return marker;
  }
  if (marker.status !== 'in-progress') {
    throw new ConfigError(
      `rerun marker ${markerPath} is already complete for different audit inputs; run review rerun-start first`,
    );
  }
  const completed = finalizeHash({
    ...marker,
    status,
    run: {
      ...marker.run,
      completedAt: now(),
    },
    completion,
    canonicalHash: '',
  });
  writeMarker(root, markerPath, completed, existing);
  return completed;
}

export function evaluateReviewRerunMarker({
  root,
  markerPath,
  audit,
  authority = audit && {
    savedReview: auditReview(audit), candidate: auditCandidate(audit),
    inactivePreview: auditPreview(audit), trustedBase: auditTrustedBase(audit),
  },
  readAudit = () => audit,
  deferVerification = false,
} = {}) {
  const { path, revision, sha256: reviewHash, ownerIntentHash } = authority.savedReview;
  const latestSavedReview = { path, revision, sha256: reviewHash };
  let loaded;
  try {
    loaded = readMarker(root, markerPath);
  } catch (error) {
    return requiredStatus(
      latestSavedReview,
      `The rerun marker is invalid: ${error.message}`,
      markerPath,
    );
  }
  if (!loaded) {
    return requiredStatus(
      latestSavedReview,
      'No validated rerun completion marker exists for this saved review.',
      markerPath,
    );
  }
  const marker = loaded.marker;
  if (marker.status === 'in-progress') {
    const sameStart = same(marker.started, {
      ...authority,
      savedReview: { ...latestSavedReview, ownerIntentHash: ownerIntentHash ?? marker.started.savedReview.ownerIntentHash },
    });
    return requiredStatus(
      latestSavedReview,
      sameStart
        ? `A prompt-driven rerun started at ${marker.run.startedAt} but has not completed.`
        : `The selected in-progress rerun belongs to saved revision ${marker.started.savedReview.revision} or different starting inputs. Keep it intact and select a fresh marker and stage.`,
      markerPath,
      marker,
    );
  }
  const expected = {
    savedReview: latestSavedReview,
    candidate: authority.candidate,
    inactivePreview: authority.inactivePreview,
    trustedBase: authority.trustedBase,
  };
  for (const key of [
    'savedReview',
    'candidate',
    'inactivePreview',
    'trustedBase',
  ]) {
    const recorded =
      key === 'savedReview' && marker.completion?.savedReview
        ? {
            path: marker.completion.savedReview.path,
            revision: marker.completion.savedReview.revision,
            sha256: marker.completion.savedReview.sha256,
          }
        : marker.completion?.[key];
    if (!same(recorded, expected[key])) {
      return requiredStatus(
        latestSavedReview,
        staleReason(key, recorded, expected[key]),
        markerPath,
        marker,
      );
    }
  }
  if (deferVerification) {
    return {
      status: 'unchecked',
      latestSavedReview,
      reason: 'A completion marker matches saved intent. Open Audit to verify its report and evidence.',
    };
  }
  try {
    const result = readAudit();
    if (!same([auditReview(result), auditCandidate(result), auditPreview(result), auditTrustedBase(result)],
      [latestSavedReview, authority.candidate, authority.inactivePreview, authority.trustedBase])) {
      throw new ConfigError('the review authority changed while evaluating the advisory audit');
    }
    for (const [key, current] of Object.entries({
      inputs: auditInputs(result),
      audit: { kind: result.kind, version: result.version, canonicalHash: result.canonicalHash },
    })) {
      if (!same(marker.completion[key], current)) {
        return requiredStatus(latestSavedReview, staleReason(key, marker.completion[key], current), markerPath, marker);
      }
    }
  } catch (error) {
    if (audit) throw error;
    return requiredStatus(latestSavedReview, `Current advisory evidence could not be validated: ${error.message}`, markerPath, marker);
  }
  return {
    status: 'current',
    completion: marker.status,
    latestSavedReview,
    evidenceSavedReview: structuredClone(marker.completion.savedReview),
    marker: {
      path: markerPath,
      sha256: loaded.sha256,
      runId: marker.run.id,
      completedAt: marker.run.completedAt,
    },
    gaps: structuredClone(marker.completion.gaps),
    gapCount: gapCount(marker.completion.gaps),
    reason:
      marker.status === 'completed-with-gaps'
        ? `The advisory rerun is exactly bound to saved revision ${latestSavedReview.revision}; unresolved audit gaps remain visible.`
        : `The advisory rerun is exactly bound to saved revision ${latestSavedReview.revision} and its current audit inputs.`,
  };
}

export function parseReviewRerunMarker(text) {
  let marker;
  try {
    marker = JSON.parse(text);
  } catch {
    throw new ConfigError('rerun marker is not valid JSON');
  }
  validateReviewRerunMarker(marker);
  return marker;
}

export function serializeReviewRerunMarker(marker) {
  validateReviewRerunMarker(marker);
  return `${JSON.stringify(canonicalize(marker), null, 2)}\n`;
}

export function validateReviewRerunMarker(marker) {
  object(marker, 'rerun marker');
  exactKeys(
    marker,
    [
      'kind',
      'version',
      'status',
      'run',
      'started',
      ...(marker.assessmentStage === undefined ? [] : ['assessmentStage']),
      'completion',
      'safety',
      'canonicalHash',
    ],
    'rerun marker',
  );
  if (
    marker.kind !== REVIEW_RERUN_MARKER_KIND ||
    marker.version !== REVIEW_RERUN_MARKER_VERSION
  ) {
    throw new ConfigError('rerun marker has an unsupported contract');
  }
  if (!MARKER_STATUSES.has(marker.status)) {
    throw new ConfigError('rerun marker status is invalid');
  }
  object(marker.run, 'rerun marker run');
  exactKeys(
    marker.run,
    ['id', 'startedAt', 'completedAt'],
    'rerun marker run',
  );
  hash(marker.run.id, 'rerun marker run id');
  timestamp(marker.run.startedAt, 'rerun marker startedAt');
  if (marker.status === 'in-progress') {
    if (marker.run.completedAt !== null || marker.completion !== null) {
      throw new ConfigError(
        'an in-progress rerun marker cannot contain completion data',
      );
    }
  } else {
    timestamp(marker.run.completedAt, 'rerun marker completedAt');
    validateCompletion(marker.completion);
    const gaps = gapCount(marker.completion.gaps);
    if (
      (marker.status === 'completed' && gaps !== 0) ||
      (marker.status === 'completed-with-gaps' && gaps === 0)
    ) {
      throw new ConfigError(
        'rerun marker completion status does not match its recorded gaps',
      );
    }
  }
  validateAuthority(marker.started, 'rerun marker started');
  if (marker.assessmentStage !== undefined) {
    assertStagePath(marker.assessmentStage);
  }
  object(marker.safety, 'rerun marker safety');
  exactKeys(
    marker.safety,
    [
      'advisoryOnly',
      'activatesCatalog',
      'changesPolicy',
      'changesEnforcement',
    ],
    'rerun marker safety',
  );
  if (
    marker.safety.advisoryOnly !== true ||
    marker.safety.activatesCatalog !== false ||
    marker.safety.changesPolicy !== false ||
    marker.safety.changesEnforcement !== false
  ) {
    throw new ConfigError('rerun marker must retain its inactive safety envelope');
  }
  if (
    !/^sha256:[a-f0-9]{64}$/.test(marker.canonicalHash) ||
    marker.canonicalHash !== markerHash(marker)
  ) {
    throw new ConfigError('rerun marker canonicalHash does not match content');
  }
  return marker;
}

export function collectReviewRerunGaps(audit) {
  const rows = audit.assessment?.useCaseAudit?.rows ?? [];
  const lanes = rows.flatMap((row) =>
    (row.interfaces ?? []).map((lane) => ({
      useCaseId: row.useCaseId,
      interfaceId: lane.interfaceId,
      status: lane.status,
      evidence: lane.evidence,
      scoreStatus: lane.scoreStatus,
      score: lane.score,
    })),
  );
  return {
    pendingDefinitions: (audit.assessment?.useCaseAudit?.pendingDefinitions ?? [])
      .map(({ useCaseId }) => useCaseId)
      .sort(),
    missingMappings: (audit.review?.subjects ?? [])
      .filter(({ status }) => ['unresolved', 'proposed'].includes(status))
      .map(({ key, status }) => ({ key, status }))
      .sort(byKey),
    missingBindings: lanes
      .filter(({ status }) => ['unbound', 'not-delivered'].includes(status))
      .map(laneGap)
      .sort(byLane),
    unobservedEvidence: lanes
      .filter(({ status, evidence }) =>
        ['evidence-unavailable', 'not-auditable'].includes(status) ||
        [
          'not-auditable',
          'evidence-unavailable',
          'not-evaluated',
          'not-collected-not-delivered',
          'not-auditable-unbound',
        ].includes(evidence),
      )
      .map(laneGap)
      .sort(byLane),
    unscoredInterfaces: lanes
      .filter(({ score, scoreStatus }) =>
        score === null ||
        !['scored', 'failed-outcome-scored'].includes(scoreStatus),
      )
      .map(laneGap)
      .sort(byLane),
    unboundCatalogUseCases: [
      ...(audit.catalogs?.preview?.unboundUseCases ?? []),
    ].sort(),
    omittedCatalogUseCases: (audit.catalogs?.preview?.omitted ?? [])
      .map(({ id }) => id)
      .sort(),
    pendingUiPatterns: (
      audit.controls?.audit?.compliance?.results ?? []
    )
      .filter(({ compliance }) => compliance === 'pending')
      .map(({ patternId }) => patternId)
      .sort(),
  };
}

function validateCompletion(completion) {
  object(completion, 'rerun marker completion');
  exactKeys(
    completion,
    [
      'savedReview',
      'candidate',
      'inactivePreview',
      'trustedBase',
      'inputs',
      'audit',
      'gaps',
    ],
    'rerun marker completion',
  );
  validateAuthority(completion, 'rerun marker completion', {
    allowExtra: true,
  });
  object(completion.inputs, 'rerun marker completion inputs');
  object(completion.audit, 'rerun marker completion audit');
  if (
    typeof completion.audit.kind !== 'string' ||
    !Number.isSafeInteger(completion.audit.version)
  ) {
    throw new ConfigError('rerun marker completion audit identity is invalid');
  }
  prefixedHash(
    completion.audit.canonicalHash,
    'rerun marker completion audit canonicalHash',
  );
  validateGaps(completion.gaps);
}

function validateAuthority(authority, label, { allowExtra = false } = {}) {
  object(authority, label);
  const keys = [
    'savedReview',
    'candidate',
    'inactivePreview',
    'trustedBase',
  ];
  if (!allowExtra) exactKeys(authority, keys, label);
  for (const key of ['savedReview', 'candidate', 'inactivePreview']) {
    const artifact = authority[key];
    object(artifact, `${label} ${key}`);
    if (typeof artifact.path !== 'string' || !artifact.path) {
      throw new ConfigError(`${label} ${key} path is invalid`);
    }
    hash(artifact.sha256, `${label} ${key} sha256`);
  }
  if (
    !Number.isSafeInteger(authority.savedReview.revision) ||
    authority.savedReview.revision < 1
  ) {
    throw new ConfigError(`${label} savedReview revision is invalid`);
  }
  hash(
    authority.savedReview.ownerIntentHash,
    `${label} savedReview ownerIntentHash`,
  );
  object(authority.trustedBase, `${label} trustedBase`);
  if (
    typeof authority.trustedBase.ref !== 'string' ||
    !authority.trustedBase.ref ||
    !/^[a-f0-9]{40,64}$/.test(authority.trustedBase.commit)
  ) {
    throw new ConfigError(`${label} trustedBase is invalid`);
  }
}

function validateGaps(gaps) {
  object(gaps, 'rerun marker gaps');
  exactKeys(
    gaps,
    [
      'pendingDefinitions',
      'missingMappings',
      'missingBindings',
      'unobservedEvidence',
      'unscoredInterfaces',
      'unboundCatalogUseCases',
      'omittedCatalogUseCases',
      'pendingUiPatterns',
    ],
    'rerun marker gaps',
  );
  for (const [key, values] of Object.entries(gaps)) {
    if (!Array.isArray(values)) {
      throw new ConfigError(`rerun marker gaps ${key} must be an array`);
    }
  }
}

function auditAuthority(audit, review) {
  const savedReview = auditReview(audit);
  savedReview.ownerIntentHash = reviewOwnerIntentHash(review);
  return {
    savedReview,
    candidate: auditCandidate(audit),
    inactivePreview: auditPreview(audit),
    trustedBase: auditTrustedBase(audit),
  };
}

function auditReview(audit) {
  return {
    path: audit.provenance.review.path,
    revision: audit.provenance.review.revision,
    sha256: audit.provenance.review.sha256,
  };
}

function auditCandidate(audit) {
  return {
    path: audit.provenance.candidate.path,
    sha256: audit.provenance.candidate.sha256,
  };
}

function auditPreview(audit) {
  return {
    path: audit.provenance.preview.path,
    sha256: audit.provenance.preview.sha256,
  };
}

function auditTrustedBase(audit) {
  return {
    ref: audit.provenance.trustedBase.ref,
    commit: audit.provenance.trustedBase.commit,
  };
}

function auditInputs(audit) {
  const patternArtifacts =
    audit.controls?.audit?.reviewedCatalog ?? null;
  return canonicalize({
    ...(audit.provenance.assessmentRefresh
      ? { assessmentRefresh: audit.provenance.assessmentRefresh }
      : {}),
    journeyEvidence: audit.provenance.journeyEvidence ?? null,
    interfaceEvidence: audit.provenance.interfaceEvidence ?? [],
    reviewedUiPatterns: patternArtifacts,
    uiPatternVisualManifest:
      patternArtifacts?.candidate?.visualManifest ?? null,
    uiPatternContextCoverage:
      patternArtifacts?.candidate?.contextCoverage ?? null,
    visuals: audit.assessment?.visuals ?? null,
  });
}

function incompleteExecutionFailures(audit) {
  const failures = [];
  if (audit.assessment?.evidence?.status === 'incompatible') {
    failures.push('journey evidence is incompatible');
  }
  for (const row of audit.assessment?.useCaseAudit?.rows ?? []) {
    for (const lane of row.interfaces ?? []) {
      if (lane.details?.execution?.status === 'infrastructure-error') {
        failures.push(
          `${row.useCaseId}/${lane.interfaceId} collector ended with infrastructure-error`,
        );
      }
    }
  }
  const patternCandidate =
    audit.controls?.audit?.reviewedCatalog?.candidate;
  if (patternCandidate?.visualManifest) {
    if (!patternCandidate.contextCoverage?.journeys) {
      failures.push(
        'UI-pattern dependent artifacts were not rebuilt with journey context coverage',
      );
    } else {
      for (const journey of patternCandidate.contextCoverage.journeys) {
        if (journey.status === 'collector-unsupported') {
          failures.push(
            `${journey.useCaseId}/${journey.journeyId} pattern collector was unsupported`,
          );
        }
      }
    }
  }
  return failures.sort();
}

function assertPreservedAuthority(started, current) {
  if (started.savedReview.path !== current.savedReview.path) {
    throw new ConfigError('rerun review path changed after rerun-start');
  }
  if (started.savedReview.revision !== current.savedReview.revision) {
    throw new ConfigError(
      `rerun started from saved revision ${started.savedReview.revision}, but current revision is ${current.savedReview.revision}`,
    );
  }
  if (started.savedReview.sha256 !== current.savedReview.sha256) {
    throw new ConfigError(
      `saved review content changed after rerun-start for revision ${current.savedReview.revision}`,
    );
  }
  if (
    started.savedReview.ownerIntentHash !==
    current.savedReview.ownerIntentHash
  ) {
    throw new ConfigError(
      'saved owner decisions or owner-authored fields changed during the rerun',
    );
  }
}

function requiredStatus(
  latestSavedReview,
  reason,
  markerPath,
  marker = null,
) {
  return {
    status: 'required',
    completion: marker?.status ?? null,
    latestSavedReview,
    evidenceSavedReview:
      marker?.completion?.savedReview ??
      marker?.started?.savedReview ??
      null,
    marker: marker
      ? {
          path: markerPath,
          runId: marker.run.id,
          completedAt: marker.run.completedAt,
        }
      : { path: markerPath },
    gaps: null,
    gapCount: null,
    reason,
  };
}

function staleReason(key, recorded, current) {
  if (key === 'savedReview') {
    if (recorded?.revision !== current.revision) {
      return `The rerun marker records saved revision ${recorded?.revision ?? 'unknown'}, not current revision ${current.revision}.`;
    }
    if (recorded?.sha256 !== current.sha256) {
      return `The rerun marker review hash does not match current saved revision ${current.revision}.`;
    }
  }
  return `The rerun marker ${key} binding does not match the current advisory audit inputs.`;
}

function validateMarkerPath(markerPath, authority, activeCatalogPath) {
  assertRepositoryRelativePath(markerPath, 'rerun marker path');
  if (markerPath.split('/').some((part) => part === '.' || part === '.git')) {
    throw new ConfigError('rerun marker path must use a clean repository-relative path');
  }
  if ([authority.candidate.path, authority.savedReview.path, authority.inactivePreview.path, activeCatalogPath].includes(markerPath)) {
    throw new ConfigError(
      `rerun marker path ${markerPath} collides with a review or policy artifact`,
    );
  }
}

function assertStagePath(stage) {
  assertRepositoryRelativePath(stage, 'rerun assessment stage');
  if (stage.split('/').some((part) => part === '.' || part === '.git')) {
    throw new ConfigError('rerun assessment stage must use a clean repository-relative directory');
  }
}

function validateStagePath(root, markerPath, authority, stage) {
  assertStagePath(stage);
  const stageDirectory = resolveRepositoryPath(root, stage, 'rerun assessment stage');
  for (const path of [markerPath, authority.savedReview.path, authority.candidate.path, authority.inactivePreview.path]) {
    const input = resolveRepositoryPath(root, path, 'rerun binding');
    const fromStage = relative(stageDirectory, input);
    if (fromStage !== '..' && !fromStage.startsWith(`..${sep}`) && !isAbsolute(fromStage)) {
      throw new ConfigError('rerun assessment stage must be separate from frozen authority and the marker');
    }
  }
}

export function reviewAssessmentStagePaths(stage) {
  return {
    candidate: `${stage}/use-case-candidate.json`,
    preview: `${stage}/use-case-catalog.preview.yml`,
    receipt: `${stage}/assessment-refresh.json`,
  };
}

export function readReviewRerunStageAnchor({ root, markerPath, authority, stage, inProgress = false }) {
  validateStagePath(root, markerPath, authority, stage);
  const loaded = readMarker(root, markerPath);
  const marker = loaded?.marker;
  if (!marker || marker.assessmentStage !== stage || (inProgress && marker.status !== 'in-progress')) {
    throw new ConfigError('rerun assessment stage requires its matching rerun-start marker');
  }
  if (!same(marker.started, authority)) {
    throw new ConfigError('rerun assessment stage does not match the byte-exact starting authority and trusted base');
  }
  const expectedId = rerunId(markerPath, marker.started, marker.run.startedAt, stage);
  if (expectedId !== marker.run.id) {
    throw new ConfigError('rerun assessment stage marker run identity does not match');
  }
  return loaded;
}

function rerunId(markerPath, authority, startedAt, stage) {
  return sha256(stage === null
    ? { markerPath, savedReview: authority.savedReview, trustedBase: authority.trustedBase, startedAt }
    : { markerPath, authority, startedAt, assessmentStage: stage });
}

function readMarker(root, path) {
  const file = readRepositoryFile(root, path, `rerun marker ${path}`);
  if (!file) return null;
  return {
    marker: parseReviewRerunMarker(file.text),
    sha256: file.sha256,
  };
}

function writeMarker(root, path, marker, existing) {
  const text = serializeReviewRerunMarker(marker);
  if (existing) {
    replaceFile(root, path, text, existing.sha256, 'rerun marker');
  } else {
    writeNewFile(root, path, text, 'rerun marker');
  }
}

function inactiveSafety() {
  return {
    advisoryOnly: true,
    activatesCatalog: false,
    changesPolicy: false,
    changesEnforcement: false,
  };
}

function markerHash(marker) {
  const content = structuredClone(marker);
  content.canonicalHash = '';
  return `sha256:${sha256(content)}`;
}

function finalizeHash(marker) {
  marker.canonicalHash = markerHash(marker);
  validateReviewRerunMarker(marker);
  return marker;
}

function gapCount(gaps) {
  return Object.values(gaps).reduce(
    (total, values) => total + values.length,
    0,
  );
}

function laneGap({
  useCaseId,
  interfaceId,
  status,
  evidence,
  scoreStatus,
}) {
  return {
    useCaseId,
    interfaceId,
    status,
    evidence,
    scoreStatus,
  };
}

function byKey(left, right) {
  return left.key.localeCompare(right.key);
}

function byLane(left, right) {
  return (
    left.useCaseId.localeCompare(right.useCaseId) ||
    left.interfaceId.localeCompare(right.interfaceId)
  );
}

function same(left, right) {
  return (
    JSON.stringify(canonicalize(left)) ===
    JSON.stringify(canonicalize(right))
  );
}

function exactKeys(value, keys, label) {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (!same(actual, expected)) {
    throw new ConfigError(`${label} fields are invalid`);
  }
}

function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ConfigError(`${label} must be an object`);
  }
}

function hash(value, label) {
  if (typeof value !== 'string' || !HASH.test(value)) {
    throw new ConfigError(`${label} must be a SHA-256 value`);
  }
}

function prefixedHash(value, label) {
  if (typeof value !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(value)) {
    throw new ConfigError(`${label} must be a canonical SHA-256 value`);
  }
}

function timestamp(value, label) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  ) {
    throw new ConfigError(`${label} must be an ISO timestamp`);
  }
}
