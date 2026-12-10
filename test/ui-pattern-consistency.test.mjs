import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInterfaceEvidenceReport, interfaceEvidenceEvaluations } from '../lib/interface-evidence.mjs';
import { createAuthoritativeRatchetDecision } from '../lib/ratchet.mjs';
import { policyDigest } from '../lib/run-contract.mjs';
import { ownerTargetsHash } from '../lib/targets.mjs';
import {
  assessPatternConsistency,
  comparePatternConsistency,
  evaluatePatternConsistencyScore,
  PATTERN_CONSISTENCY_EVIDENCE_KIND,
  PATTERN_CONSISTENCY_POLICY_KIND,
  PATTERN_CONSISTENCY_VERSION,
  PATTERN_STYLE_DRIFT_METRIC,
  patternConsistencyDigest,
} from '../lib/ui-pattern-consistency.mjs';
import { ownerTargets, policy as journeyPolicy } from './contract-helpers.mjs';

const BASE = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const CAPTURE = `sha256:${'c'.repeat(64)}`;
const PROFILE = `sha256:${'d'.repeat(64)}`;
const SCOPE = { useCaseId: 'create-record', journeyId: 'standard', variantId: 'standard' };
const JOURNEY_POLICY = journeyPolicy();
const JOURNEY_HASH = policyDigest(JOURNEY_POLICY);

function sighting(id, controlId, purpose, color, state = 'normal', disposition = 'accepted') {
  return {
    id, controlId, state, purpose, role: purpose === null ? null : 'button',
    style: color === null ? null : { color, treatment: 'filled' },
    disposition, captureHash: CAPTURE,
  };
}

function build({ regression = 'adopted', inventory = 'complete' } = {}) {
  const sightings = [
    sighting('create', 'submit', 'create-record', 'blue'),
    sighting('confirm-delete', 'delete', 'delete-record', 'red', 'confirming'),
    sighting('cancel-delete', 'cancel', 'cancel-delete', 'blue', 'confirming'),
    sighting('modal-create', 'submit-modal', 'create-record', 'green'),
    sighting('disabled-create', 'submit', 'create-record', 'muted', 'disabled'),
  ];
  const pack = (commit) => ({
    kind: PATTERN_CONSISTENCY_EVIDENCE_KIND,
    version: PATTERN_CONSISTENCY_VERSION,
    commit, scope: structuredClone(SCOPE), journeyPolicyDigest: JOURNEY_HASH, styleProfileDigest: PROFILE,
    interfaceEvidenceHash: null, observations: structuredClone(sightings),
  });
  const referenceEvidence = pack(BASE);
  for (const observation of referenceEvidence.observations) {
    observation.referenceReviewHash = CAPTURE;
    observation.referenceFamilyId = observation.purpose === 'create-record' ? 'primary-action' : observation.purpose;
  }
  const policy = {
    kind: PATTERN_CONSISTENCY_POLICY_KIND,
    version: PATTERN_CONSISTENCY_VERSION,
    approval: { status: 'reviewed', reviewId: 'synthetic-owner-review' },
    scope: structuredClone(SCOPE), journeyPolicyDigest: JOURNEY_HASH, styleProfileDigest: PROFILE,
    inventory, regression,
    referenceEvidenceHash: patternConsistencyDigest(referenceEvidence),
    references: referenceEvidence.observations.map(({ id, purpose, style, role, state, referenceFamilyId }) => ({
      id, purpose, role, state, style: structuredClone(style), proofObservationId: id, familyId: referenceFamilyId,
    })),
    controls: sightings.map(({ id, controlId, state }) => ({ controlId, state, referenceId: id })),
  };
  return { policy, referenceEvidence, floorEvidence: pack(BASE), candidateEvidence: pack(HEAD) };
}

function input(fixture) {
  return {
    policy: fixture.policy, referenceEvidence: fixture.referenceEvidence,
    policyHash: patternConsistencyDigest(fixture.policy),
    evidence: fixture.candidateEvidence,
    evidenceHash: patternConsistencyDigest(fixture.candidateEvidence),
  };
}

function comparison(fixture) {
  return {
    ...fixture,
    policyHash: patternConsistencyDigest(fixture.policy),
    floorEvidenceHash: patternConsistencyDigest(fixture.floorEvidence),
    candidateEvidenceHash: patternConsistencyDigest(fixture.candidateEvidence),
  };
}

function decision(...patternConsistency) {
  return createAuthoritativeRatchetDecision({
    bundle: {
      authority: 'trusted-base-advisory', rollout: 'advisory',
      baseCommit: BASE, candidateCommit: HEAD, audit: {},
      journeys: { run: { policy: { digest: JOURNEY_HASH } } },
      verdict: {
        run: { completion: { expected: 1, received: 1 }, errors: [] },
        readiness: { trustedExecution: true },
        journeys: [{ ...SCOPE, executionStatus: 'successful' }],
        regression: { status: 'unchanged' }, targetAttainment: { status: 'met' },
      },
    },
    producer: {
      evidence: 'trusted-base-owned', aggregation: 'trusted-base-owned',
      candidateProductCodeExecuted: true, candidateHarnessExecuted: false,
    },
    patternConsistency,
  });
}

function browserReport() {
  return createInterfaceEvidenceReport({
    interfaceId: 'browser-ui',
    producer: { name: 'synthetic-browser', version: '1', command: 'test fixture' },
    repository: { commit: HEAD, dirty: false },
    useCases: [{
      useCaseId: SCOPE.useCaseId,
      mapping: { status: 'candidate', source: 'test/synthetic', rationale: 'Synthetic journey.' },
      delivery: { status: 'delivered', rationale: 'Outcome verified.', evidence: ['journey:standard'] },
      journeys: [{
        journeyId: SCOPE.journeyId, variantId: SCOPE.variantId, status: 'successful',
        metrics: { editedFields: 4 },
        assertions: [{
          assertionId: 'created', status: 'pass', dimension: 'efficiency',
          summary: 'The record was created.', evidence: ['journey:standard'],
        }],
      }],
    }],
  });
}

test('adopted same-purpose style drift reaches the generic ratchet without changing family', () => {
  const fixture = build();
  fixture.candidateEvidence.observations[0].style.color = 'red';
  const result = decision(comparison(fixture));
  assert.equal(result.recommendedExit, 1);
  assert.deepEqual(result.categories.codeRegression.map(({ type, controlId }) => [type, controlId]),
    [['pattern-style-regression', 'submit']]);
  const [detail] = result.patternConsistency;
  assert.equal(detail.status, 'regression');
  assert.equal(detail.candidate.rows.find(({ status }) => status === 'style-drift').familyId, 'primary-action');
  assert.equal(detail.candidate.metric.value, 1);
  assert.equal(result.safety.enforcementActivated, false);

  const changedBack = build();
  changedBack.floorEvidence.observations[0].style.color = 'red';
  const improvement = decision(comparison(changedBack));
  assert.equal(improvement.recommendedExit, 0);
  assert.equal(improvement.categories.improvement[0].type, 'pattern-style-improvement');
  changedBack.candidateEvidence.observations[0].style.color = 'red';
  const debt = decision(comparison(changedBack));
  assert.equal(debt.status, 'pass-with-known-debt');
  assert.equal(debt.categories.knownDebt[0].type, 'existing-pattern-style-drift');
});

test('distinct destructive purposes and reviewed same-family variants remain compliant', () => {
  const fixture = build();
  const result = decision(comparison(fixture));
  assert.equal(result.recommendedExit, 0);
  assert.deepEqual(result.categories.codeRegression, []);
  const { candidate } = result.patternConsistency[0];
  assert.equal(candidate.counts.compliant, 5);
  assert.equal(candidate.metric.value, 0);
  assert.equal(candidate.rows.find(({ controlId }) => controlId === 'delete').familyId, 'delete-record');
  assert.equal(candidate.rows.find(({ controlId }) => controlId === 'submit-modal').familyId, 'primary-action');
  assert.equal(candidate.rows.filter(({ controlId }) => controlId === 'submit').length, 2);
  assert.equal(Object.hasOwn(decision(), 'patternConsistency'), false);

  const confused = build();
  confused.candidateEvidence.observations[0].purpose = 'delete-record';
  assert.equal(assessPatternConsistency(input(confused)).counts.unmatched, 1);
  assert.equal(assessPatternConsistency(input(confused)).counts['style-drift'], 0);
});

test('unmatched excluded insufficient and unobserved evidence stays out of compliance and scores', () => {
  const fixture = build();
  fixture.candidateEvidence.observations = [
    sighting('outlier', 'one-off', null, null, 'normal', 'unmatched'),
    sighting('excluded-submit', 'submit', 'create-record', 'blue', 'normal', 'excluded'),
    sighting('partial-delete', 'delete', null, null, 'confirming', 'insufficient'),
    fixture.candidateEvidence.observations[2],
  ];
  const assessment = assessPatternConsistency(input(fixture));
  assert.deepEqual(assessment.counts, {
    compliant: 1, 'style-drift': 0, unmatched: 1, insufficient: 1, excluded: 1, unobserved: 2,
  });
  assert.equal(assessment.rows.find(({ controlId }) => controlId === 'one-off').nextAction, 'review-alignment-or-new-purpose');
  assert.equal(assessment.metric.value, null);
  const result = decision(comparison(fixture));
  assert.equal(result.recommendedExit, 2);
  assert.equal(result.categories.executionOrEvidence[0].type, 'pattern-consistency-coverage-unavailable');
  assert.deepEqual(result.categories.codeRegression, []);

  const partial = build({ inventory: 'partial' });
  assert.deepEqual(assessPatternConsistency(input(partial)).coverage, {
    status: 'incomplete', expected: null, rated: 5,
  });
  assert.equal(assessPatternConsistency(input(partial)).metric.value, null);

  const noColor = build();
  delete noColor.candidateEvidence.observations[0].style.color;
  assert.equal(assessPatternConsistency(input(noColor)).counts.insufficient, 1);
  assert.equal(assessPatternConsistency(input(noColor)).metric.value, null);
});

test('reference proof must be accepted and pinned independently of runtime and drafts', () => {
  const fixture = build();
  fixture.referenceEvidence.observations[0].disposition = 'excluded';
  delete fixture.referenceEvidence.observations[0].referenceReviewHash;
  delete fixture.referenceEvidence.observations[0].referenceFamilyId;
  fixture.policy.referenceEvidenceHash = patternConsistencyDigest(fixture.referenceEvidence);
  assert.throws(() => assessPatternConsistency(input(fixture)), /no matching accepted proof/);
  const unapproved = build();
  unapproved.policy.approval.status = 'draft';
  assert.throws(() => assessPatternConsistency(input(unapproved)), /explicit reviewed approval/);
  const changed = input(build());
  changed.policy.references[0].style.color = 'pink';
  assert.throws(() => assessPatternConsistency(changed), /reviewed policy does not match/);
  const changedPack = input(build());
  changedPack.evidence.observations[0].style.color = 'pink';
  assert.throws(() => assessPatternConsistency(changedPack), /current evidence does not match/);
});

test('repeated sightings count by verified control and state rather than capture or matcher', () => {
  const fixture = build();
  const [first] = fixture.candidateEvidence.observations;
  fixture.candidateEvidence.observations.push(
    { ...first, id: 'same-control-next-checkpoint' },
    { ...first, id: 'same-control-other-matcher', style: { ...first.style, color: 'pink' } },
    { ...first, id: 'same-control-third-checkpoint', style: { ...first.style, color: 'pink' } },
  );
  const assessment = assessPatternConsistency(input(fixture));
  assert.equal(assessment.coverage.rated, 5);
  assert.equal(assessment.counts.compliant, 4);
  assert.equal(assessment.counts['style-drift'], 1);
  assert.equal(assessment.rows.find(({ status }) => status === 'style-drift').sightings.length, 4);
  fixture.candidateEvidence.observations.push(first);
  assert.throws(() => assessPatternConsistency(input(fixture)), /duplicate observation/);
});

test('advisory and incompatible pattern assessments cannot change the active ratchet', () => {
  const fixture = build({ regression: 'advisory' });
  fixture.candidateEvidence.observations[0].style.color = 'red';
  const result = decision(comparison(fixture));
  assert.equal(result.recommendedExit, 0);
  assert.deepEqual(result.categories.codeRegression, []);
  assert.equal(result.categories.advisory[0].status, 'regression');
  assert.throws(() => decision(comparison(fixture), comparison(fixture)), /repeats a reviewed journey scope/);
  assert.throws(() => comparePatternConsistency({
    ...comparison(fixture), baseCommit: HEAD, candidateCommit: HEAD,
  }), /does not bind the comparison commit/);
  fixture.candidateEvidence.styleProfileDigest = CAPTURE;
  assert.throws(() => decision(comparison(fixture)), /does not bind the reviewed journey scope and style profile/);
  fixture.candidateEvidence.styleProfileDigest = PROFILE;
  fixture.candidateEvidence.scope.variantId = 'somewhere-else';
  assert.throws(() => decision(comparison(fixture)), /does not bind the reviewed journey scope/);
});

test('reviewed pattern targets consume complete measurements without rescoring the original lane', () => {
  const fixture = build();
  const report = browserReport();
  const baseTargets = ownerTargets(JOURNEY_POLICY, { metrics: [
    { journeyRef: 'journey.create-record.standard', metric: 'editedFields', operator: 'at-most', value: 3 },
  ] });
  const [original] = interfaceEvidenceEvaluations(report, { targets: baseTargets });
  assert.equal(original.score.value, 75);
  fixture.candidateEvidence.interfaceEvidenceHash = report.canonicalHash;
  for (const index of [0, 3]) fixture.candidateEvidence.observations[index].style.color = 'red';
  const measured = input(fixture);
  const targets = ownerTargets(JOURNEY_POLICY, { metrics: [
    { journeyRef: 'journey.create-record.browser-ui.standard', metric: PATTERN_STYLE_DRIFT_METRIC, operator: 'at-most', value: 1 },
  ] });
  targets.sourceArtifacts.push({
    id: 'pattern-consistency-policy', path: 'policy/pattern-consistency.json', sha256: measured.policyHash.slice(7),
  });
  targets.canonicalHash = ownerTargetsHash(targets);
  const opts = { report, targets, targetsHash: targets.canonicalHash };
  assert.equal(evaluatePatternConsistencyScore(measured).status, 'not-scored');
  const result = evaluatePatternConsistencyScore(measured, opts);
  assert.equal(result.assessment.metric.value, 2);
  assert.equal(result.score.value, 50);
  assert.deepEqual(interfaceEvidenceEvaluations(report, { targets: baseTargets }), [original]);
  assert.throws(() => evaluatePatternConsistencyScore(measured, {
    ...opts, targets: baseTargets, targetsHash: baseTargets.canonicalHash,
  }), /numeric targets do not bind/);
  const staleReport = browserReport();
  staleReport.useCases[0].journeys[0].metrics.editedFields++;
  assert.throws(() => evaluatePatternConsistencyScore(measured, {
    ...opts, report: createInterfaceEvidenceReport(staleReport),
  }), /Browser interface report does not bind/);

  fixture.candidateEvidence.observations.pop();
  assert.equal(evaluatePatternConsistencyScore(input(fixture), opts).status, 'not-scored');
});
