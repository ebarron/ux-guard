import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createAuthoritativeRatchetDecision,
  createRatchetDecision,
} from '../lib/ratchet.mjs';

const SHA = 'a'.repeat(40);

function authoritative({
  targetStatus = 'breached',
  targetRatchet = { status: 'unchanged', reason: 'Unchanged.', summary: {} },
  regression = { status: 'unchanged', reason: 'Unchanged.', summary: {}, hardFloors: [] },
  visuals = { status: 'unchanged' },
  policyChanges = [],
  producer = trustedProducer(),
} = {}) {
  return createAuthoritativeRatchetDecision({
    bundle: {
      authority: 'trusted-base-advisory',
      rollout: 'advisory',
      baseCommit: SHA,
      candidateCommit: 'b'.repeat(40),
      audit: {
        candidateCatalog: { findings: [] },
        candidateSource: {
          patternFindings: [],
          knownDebt: [],
          improvements: [],
        },
      },
      operationalFloor: { targets: targetRatchet },
      verdict: {
        run: { completion: { expected: 31, received: 31 }, errors: [] },
        readiness: { trustedExecution: true },
        regression,
        targetAttainment: {
          status: targetStatus,
          reason: targetStatus === 'breached' ? 'Seven targets breached.' : 'Targets met.',
          summary: { breached: targetStatus === 'breached' ? 7 : 0 },
        },
        visuals,
      },
    },
    policyChanges,
    producer,
  });
}

function trustedProducer() {
  return {
    evidence: 'trusted-base-owned',
    aggregation: 'trusted-base-owned',
    candidateProductCodeExecuted: true,
    candidateHarnessExecuted: false,
  };
}

test('absolute target debt stays visible without becoming a regression', () => {
  const unchanged = authoritative();
  assert.equal(unchanged.recommendedExit, 0);
  assert.equal(unchanged.status, 'pass-with-known-debt');
  assert.equal(unchanged.categories.knownDebt.length, 1);
  assert.equal(unchanged.categories.codeRegression.length, 0);

  const improvement = authoritative({
    targetRatchet: {
      status: 'improvement',
      reason: 'The candidate improved one reviewed metric.',
      summary: { improvements: 1 },
    },
  });
  assert.equal(improvement.recommendedExit, 0);
  assert.equal(improvement.categories.knownDebt.length, 1);
  assert.equal(improvement.categories.improvement.length, 1);

  const regression = authoritative({
    targetRatchet: {
      status: 'regression',
      reason: 'The candidate worsened one reviewed metric.',
      summary: { regressions: 1 },
    },
  });
  assert.equal(regression.recommendedExit, 1);
  assert.equal(regression.categories.knownDebt.length, 1);

  const metThenRegressed = authoritative({
    targetStatus: 'met',
    targetRatchet: {
      status: 'regression',
      reason: 'The candidate moved below its trusted floor.',
      summary: { regressions: 1 },
    },
  });
  assert.equal(metThenRegressed.recommendedExit, 1);
  assert.equal(metThenRegressed.categories.knownDebt.length, 0);
});

test('exit precedence retains every category', () => {
  const decision = createRatchetDecision({
    categories: {
      executionOrEvidence: [{ type: 'evidence' }],
      policyCandidate: [{ type: 'policy' }],
      codeRegression: [{ type: 'regression' }],
      knownDebt: [{ type: 'debt' }],
      improvement: [{ type: 'improvement' }],
      advisory: [{ type: 'advisory' }],
    },
  });
  assert.equal(decision.recommendedExit, 2);
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(decision.categories).map(([name, values]) => [
        name,
        values.length,
      ]),
    ),
    {
      executionOrEvidence: 1,
      policyCandidate: 1,
      codeRegression: 1,
      knownDebt: 1,
      improvement: 1,
      advisory: 1,
    },
  );
  assert.equal(
    createRatchetDecision({
      categories: {
        policyCandidate: [{ type: 'policy' }],
        codeRegression: [{ type: 'regression' }],
      },
    }).recommendedExit,
    3,
  );
  assert.equal(
    createRatchetDecision({
      categories: { codeRegression: [{ type: 'regression' }] },
    }).recommendedExit,
    1,
  );
  assert.equal(createRatchetDecision().recommendedExit, 0);
});

test('visual changes await review unless a directional rule proves regression', () => {
  assert.equal(authoritative().recommendedExit, 0);
  const changed = authoritative({
    visuals: { status: 'changed', reason: 'Pixels differ.' },
  });
  assert.equal(changed.recommendedExit, 3);
  assert.equal(
    changed.categories.policyCandidate[0].type,
    'visual-change-awaiting-review',
  );
  assert.equal(
    authoritative({
      visuals: { status: 'incompatible', reason: 'Profile differs.' },
    }).recommendedExit,
    2,
  );
  assert.equal(
    authoritative({
      visuals: {
        status: 'directional-regression',
        reason: 'Reviewed directional rule regressed.',
      },
    }).recommendedExit,
    1,
  );
});

test('candidate-controlled evidence producer fails closed', () => {
  const decision = authoritative({
    producer: {
      evidence: 'candidate-owned',
      aggregation: 'trusted-base-owned',
      candidateProductCodeExecuted: true,
      candidateHarnessExecuted: true,
    },
  });
  assert.equal(decision.recommendedExit, 2);
  assert.equal(
    decision.categories.executionOrEvidence[0].type,
    'untrusted-evidence-producer',
  );
});
