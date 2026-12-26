import {
  createInterfaceEvidenceReport,
  interfaceEvidenceEvaluations,
  validateInterfaceEvidenceReport,
} from './interface-evidence.mjs';
import { canonicalJson, canonicalize, sha256 } from './run-contract.mjs';
import { validateOwnerTargets } from './targets.mjs';

export const PATTERN_CONSISTENCY_POLICY_KIND = 'ux-guard-pattern-consistency-policy';
export const PATTERN_CONSISTENCY_EVIDENCE_KIND = 'ux-guard-pattern-consistency-evidence';
export const PATTERN_CONSISTENCY_VERSION = 1;
export const PATTERN_STYLE_DRIFT_METRIC = 'patternStyleDrift';

const ID = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const STYLE_KEY = /^[a-z][A-Za-z0-9._-]*$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40,64}$/;
const DISPOSITIONS = ['accepted', 'unmatched', 'insufficient', 'excluded'];
const STATUSES = ['compliant', 'style-drift', 'unmatched', 'insufficient', 'excluded', 'unobserved'];
const RATED = new Set(['compliant', 'style-drift']);

export function serializePatternConsistencyArtifact(artifact) {
  return `${JSON.stringify(canonicalize(artifact), null, 2)}\n`;
}

export function patternConsistencyDigest(artifact) {
  return `sha256:${sha256(serializePatternConsistencyArtifact(artifact))}`;
}

// Authority is supplied by the caller, outside the assessed evidence: policy
// from reviewed base inputs, pack digests from its verified evidence producer.
// This module cannot turn a candidate-owned hash or draft into that authority.
export function assessPatternConsistency({
  policy, referenceEvidence, evidence, policyHash, evidenceHash,
} = {}) {
  assertBound(policy, policyHash, 'reviewed policy');
  validatePolicy(policy);
  assertBound(referenceEvidence, policy.referenceEvidenceHash, 'reference evidence');
  const proof = validateEvidence(referenceEvidence);
  assertBound(evidence, evidenceHash, 'current evidence');
  validateEvidence(evidence);
  if (
    referenceEvidence.styleProfileDigest !== policy.styleProfileDigest ||
    referenceEvidence.journeyPolicyDigest !== policy.journeyPolicyDigest ||
    !same(referenceEvidence.scope, policy.scope) ||
    evidence.styleProfileDigest !== policy.styleProfileDigest ||
    evidence.journeyPolicyDigest !== policy.journeyPolicyDigest ||
    !same(evidence.scope, policy.scope)
  ) fail('evidence does not bind the reviewed journey scope and style profile');

  const references = new Map();
  for (const reference of policy.references) {
    const observation = proof.get(reference.proofObservationId);
    if (!observation || observation.disposition !== 'accepted' ||
        !observation.referenceReviewHash ||
        observation.referenceFamilyId !== reference.familyId ||
        !sameIntent(reference, observation) ||
        compareStyle(reference.style, observation.style) !== 'compliant') {
      fail(`reference ${reference.id} has no matching accepted proof`);
    }
    references.set(reference.id, reference);
  }

  const observed = Map.groupBy(evidence.observations.filter(({ controlId }) => controlId !== null), controlKey);
  const unboundSightings = evidence.observations.filter(({ controlId }) => controlId === null)
    .map(({ id, disposition, captureHash, reason }) => ({
      id, disposition, captureHash, reason,
      ...(disposition === 'unmatched' ? { nextAction: 'review-alignment-or-new-purpose' } : {}),
    }))
    .sort(byId);
  const controls = new Map(policy.controls.map((control) => [controlKey(control), control]));
  const rows = [...new Set([...controls.keys(), ...observed.keys()])].sort()
    .map((key) => classifyControl(controls.get(key), observed.get(key) ?? [], references));
  const counts = Object.fromEntries(STATUSES.map((status) => [
    status, rows.filter((row) => row.status === status).length,
  ]));
  const expected = policy.inventory === 'complete' ? controls.size : null;
  const rated = counts.compliant + counts['style-drift'];
  const complete = expected !== null && expected > 0 &&
    rated === expected && rows.length === expected && unboundSightings.length === 0;
  return {
    kind: 'ux-guard-pattern-consistency-assessment',
    version: PATTERN_CONSISTENCY_VERSION,
    policyHash,
    evidenceHash,
    commit: evidence.commit,
    scope: structuredClone(policy.scope),
    counts,
    coverage: { status: complete ? 'complete' : 'incomplete', expected, rated },
    metric: { id: PATTERN_STYLE_DRIFT_METRIC, value: complete ? counts['style-drift'] : null },
    rows,
    unboundSightings,
  };
}

// Only the same independently reviewed denominator and references are
// compared. Known transitions are retained even when a different row is
// unavailable; the ratchet gives incomplete coverage its normal precedence.
export function comparePatternConsistency({
  policy, referenceEvidence, policyHash, floorEvidence, floorEvidenceHash,
  candidateEvidence, candidateEvidenceHash, baseCommit, candidateCommit,
} = {}) {
  const shared = { policy, referenceEvidence, policyHash };
  const floor = assessPatternConsistency({
    ...shared, evidence: floorEvidence, evidenceHash: floorEvidenceHash,
  });
  const candidate = assessPatternConsistency({
    ...shared, evidence: candidateEvidence, evidenceHash: candidateEvidenceHash,
  });
  if (floor.commit !== baseCommit || candidate.commit !== candidateCommit) {
    fail('floor or candidate evidence does not bind the comparison commit');
  }
  const previous = new Map(floor.rows.map((row) => [controlKey(row), row.status]));
  const changes = candidate.rows.flatMap((row) => {
    const before = previous.get(controlKey(row));
    if (!RATED.has(before) || !RATED.has(row.status) || before === row.status) return [];
    return [{
      controlId: row.controlId, state: row.state, referenceId: row.referenceId,
      direction: row.status === 'style-drift' ? 'regression' : 'improvement',
    }];
  });
  const knownDebt = candidate.rows.filter((row) =>
    row.status === 'style-drift' && previous.get(controlKey(row)) === 'style-drift')
    .map(({ controlId, state, referenceId }) => ({ controlId, state, referenceId }));
  const incomplete = [floor, candidate].some(({ coverage }) => coverage.status !== 'complete');
  const status = incomplete ? 'not-evaluated'
    : changes.some(({ direction }) => direction === 'regression') ? 'regression'
    : changes.length ? 'improvement' : 'unchanged';
  return { status, adopted: policy.regression === 'adopted', floor, candidate, changes, knownDebt };
}

// Reader for a separate, opt-in metric lane. It preserves the input Browser
// report and does not replace the ordinary interface or historical scores.
export function evaluatePatternConsistencyScore(input, { report, targets, targetsHash } = {}) {
  const assessment = assessPatternConsistency(input);
  const { useCaseId, journeyId, variantId } = assessment.scope;
  const journeyRef = `journey.${useCaseId}.browser-ui.${variantId}`;
  if (targets === undefined) {
    return { status: 'not-scored', reason: 'No reviewed pattern metric target supplied.', assessment };
  }
  validateOwnerTargets(targets);
  if (targets.approval.status !== 'reviewed' || targets.canonicalHash !== targetsHash ||
      targets.policy.digest !== input.policy.journeyPolicyDigest ||
      !targets.sourceArtifacts.some(({ id, sha256: digest }) =>
        id === 'pattern-consistency-policy' && `sha256:${digest}` === assessment.policyHash)) {
    fail('numeric targets do not bind the reviewed pattern and journey policies');
  }
  if (!targets.metrics.some((metric) =>
    metric.journeyRef === journeyRef && metric.metric === PATTERN_STYLE_DRIFT_METRIC &&
    metric.operator === 'at-most')) {
    return { status: 'not-scored', reason: 'No reviewed at-most target for this pattern scope.', assessment };
  }
  if (assessment.metric.value === null) {
    return { status: 'not-scored', reason: 'Pattern coverage is incomplete.', assessment };
  }
  validateInterfaceEvidenceReport(report);
  const useCase = report.useCases.find((item) => item.useCaseId === useCaseId);
  const journey = useCase?.journeys.find((item) => item.journeyId === journeyId && item.variantId === variantId);
  if (report.interfaceId !== 'browser-ui' ||
      report.canonicalHash !== input.evidence.interfaceEvidenceHash ||
      report.repository.dirty || report.repository.commit !== assessment.commit ||
      journey?.status !== 'successful') {
    fail('Browser interface report does not bind the successful measured journey and checkout');
  }
  const source = `pattern-consistency#${assessment.evidenceHash}`;
  const metricEvidence = createInterfaceEvidenceReport({
    interfaceId: report.interfaceId,
    producer: report.producer,
    repository: report.repository,
    useCases: [{
      ...useCase,
      journeys: [{
        ...journey,
        metrics: { [PATTERN_STYLE_DRIFT_METRIC]: assessment.metric.value },
        assertions: [{
          assertionId: 'pattern-consistency-coverage',
          status: 'pass',
          dimension: 'consistency',
          summary: 'Every reviewed control and state in this scope was evaluated.',
          evidence: [source, `interface-evidence#${report.canonicalHash}`],
        }],
      }],
    }],
  });
  const [evaluation] = interfaceEvidenceEvaluations(metricEvidence, { path: source, targets });
  return { status: evaluation.score.status, score: evaluation.score, assessment };
}

function classifyControl(control, sightings, references) {
  const { controlId, state } = control ?? sightings[0];
  const reference = references.get(control?.referenceId);
  const details = sightings.map((sighting) => {
    const { id, disposition, captureHash, purpose, role, style, reason } = sighting;
    const result = disposition !== 'accepted' ? disposition
      : reference && sameIntent(reference, sighting) ? compareStyle(reference.style, style)
      : 'unmatched';
    return { id, disposition, captureHash, purpose, role, style: structuredClone(style), result, ...(reason ? { reason } : {}) };
  });
  const results = new Set(details.map(({ result }) => result));
  const status = !sightings.length ? 'unobserved'
    : results.has('unmatched') ? 'unmatched'
    : results.has('style-drift') ? 'style-drift'
    : results.has('compliant') ? 'compliant'
    : results.has('insufficient') ? 'insufficient' : 'excluded';
  return {
    controlId, state, status, referenceId: reference?.id ?? null,
    familyId: reference?.familyId ?? null,
    ...(status === 'unmatched' ? { nextAction: 'review-alignment-or-new-purpose' } : {}),
    sightings: details.sort(byId),
  };
}

function compareStyle(reference, measured) {
  if (!Object.keys(reference).every((key) => Object.hasOwn(measured, key))) return 'insufficient';
  return Object.entries(reference).every(([key, value]) => measured[key] === value)
    ? 'compliant' : 'style-drift';
}

function byId(a, b) {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function validatePolicy(value) {
  fields(value, ['kind', 'version', 'approval', 'referenceEvidenceHash', 'journeyPolicyDigest',
    'styleProfileDigest', 'scope', 'inventory', 'regression', 'references', 'controls'], 'policy');
  artifactKind(value, PATTERN_CONSISTENCY_POLICY_KIND);
  fields(value.approval, ['status', 'reviewId'], 'approval');
  if (value.approval.status !== 'reviewed') fail('policy must have an explicit reviewed approval');
  token(value.approval.reviewId, ID, 'approval reviewId');
  token(value.referenceEvidenceHash, DIGEST, 'reference evidence digest');
  token(value.journeyPolicyDigest, DIGEST, 'journey policy digest');
  token(value.styleProfileDigest, DIGEST, 'style profile digest');
  scope(value.scope);
  choice(value.inventory, ['partial', 'complete'], 'inventory');
  choice(value.regression, ['advisory', 'adopted'], 'regression mode');
  const referenceStates = new Map();
  for (const reference of list(value.references, 'references')) {
    fields(reference, ['id', 'familyId', 'purpose', 'role', 'state', 'style', 'proofObservationId'], 'reference');
    for (const key of ['id', 'familyId', 'purpose', 'role', 'state', 'proofObservationId']) {
      token(reference[key], ID, `reference ${key}`);
    }
    styleMap(reference.style);
    if (referenceStates.has(reference.id)) fail('duplicate reference');
    referenceStates.set(reference.id, reference.state);
  }
  const controls = new Set();
  for (const control of list(value.controls, 'controls')) {
    fields(control, ['controlId', 'state', 'referenceId'], 'control');
    token(control.controlId, ID, 'control id');
    token(control.state, ID, 'control state');
    if (control.referenceId !== null && referenceStates.get(control.referenceId) !== control.state) {
      fail('control reference does not match its state');
    }
    unique(controls, controlKey(control), 'control and state');
  }
}

function validateEvidence(value) {
  fields(value, ['kind', 'version', 'commit', 'journeyPolicyDigest', 'styleProfileDigest',
    'scope', 'interfaceEvidenceHash', 'observations'], 'evidence');
  artifactKind(value, PATTERN_CONSISTENCY_EVIDENCE_KIND);
  token(value.commit, COMMIT, 'evidence commit');
  token(value.journeyPolicyDigest, DIGEST, 'evidence journey policy digest');
  token(value.styleProfileDigest, DIGEST, 'style profile digest');
  if (value.interfaceEvidenceHash !== null) token(value.interfaceEvidenceHash, DIGEST, 'Browser interface evidence digest');
  scope(value.scope);
  const byId = new Map();
  for (const row of list(value.observations, 'observations')) {
    const baseKeys = ['id', 'controlId', 'state', 'purpose', 'role', 'style', 'disposition', 'captureHash'];
    const optional = ['referenceReviewHash', 'referenceFamilyId', 'reason'].filter((key) => Object.hasOwn(row ?? {}, key));
    fields(row, [...baseKeys, ...optional], 'observation');
    token(row.id, ID, 'observation id');
    if (row.controlId === null) {
      if (row.disposition === 'accepted' || row.state !== null || !row.reason) {
        fail('unbound observations must be diagnostic sightings');
      }
    } else {
      token(row.controlId, ID, 'observation controlId');
      token(row.state, ID, 'observation state');
    }
    for (const key of ['purpose', 'role']) {
      if (row[key] !== null || row.disposition === 'accepted') token(row[key], ID, `observation ${key}`);
    }
    choice(row.disposition, DISPOSITIONS, 'observation disposition');
    if (row.style !== null || row.disposition === 'accepted') styleMap(row.style);
    token(row.captureHash, DIGEST, 'observation capture digest');
    if (Object.hasOwn(row, 'reason')) token(row.reason, ID, 'observation reason');
    if (Object.hasOwn(row, 'referenceReviewHash') || Object.hasOwn(row, 'referenceFamilyId')) {
      token(row.referenceReviewHash, DIGEST, 'reference review digest');
      token(row.referenceFamilyId, ID, 'reference family id');
      if (row.disposition !== 'accepted') fail('reference review digest requires accepted evidence');
    }
    if (byId.has(row.id)) fail(`duplicate observation ${row.id}`);
    byId.set(row.id, row);
  }
  return byId;
}

function scope(value) {
  const keys = ['useCaseId', 'journeyId', 'variantId'];
  fields(value, keys, 'scope');
  token(value.useCaseId, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'scope useCaseId');
  for (const key of keys.slice(1)) token(value[key], ID, `scope ${key}`);
}

function styleMap(value) {
  if (!record(value) || !Object.keys(value).length) fail('style must contain explicit measured properties');
  for (const [key, style] of Object.entries(value)) {
    token(key, STYLE_KEY, 'style key');
    if (style !== null && typeof style !== 'string') fail('style values must be strings or explicit null');
  }
}

function sameIntent(a, b) {
  return a.purpose === b.purpose && a.role === b.role && a.state === b.state;
}

function controlKey({ controlId, state }) {
  return `${controlId}\0${state}`;
}

function assertBound(artifact, digest, label) {
  token(digest, DIGEST, `${label} digest`);
  if (!record(artifact) || digest !== patternConsistencyDigest(artifact)) fail(`${label} does not match its trusted digest`);
}

function artifactKind(value, kind) {
  if (value.kind !== kind || value.version !== PATTERN_CONSISTENCY_VERSION) fail(`expected ${kind} v1`);
}

function fields(value, keys, label) {
  if (!record(value) || Object.keys(value).length !== keys.length ||
      !keys.every((key) => Object.hasOwn(value, key))) fail(`${label} has unexpected or missing fields`);
}

function record(value) {
  return value !== null && typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function list(value, label) {
  if (!Array.isArray(value)) fail(`${label} must be an array`);
  return value;
}

function token(value, pattern, label) {
  if (typeof value !== 'string' || !pattern.test(value)) fail(`invalid ${label}`);
}

function choice(value, options, label) {
  if (!options.includes(value)) fail(`invalid ${label}`);
}

function unique(seen, value, label) {
  if (seen.has(value)) fail(`duplicate ${label}`);
  seen.add(value);
}

function same(a, b) {
  return canonicalJson(a) === canonicalJson(b);
}

function fail(message) {
  throw new TypeError(`Pattern consistency: ${message}`);
}
