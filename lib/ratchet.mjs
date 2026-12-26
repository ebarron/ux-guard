import { interfaceRatchetSignals } from './interfaces.mjs';
import { comparePatternConsistency } from './ui-pattern-consistency.mjs';

export const RATCHET_DECISION_KIND = 'ux-guard-ratchet-decision';
export const RATCHET_DECISION_VERSION = 1;

const CATEGORY_NAMES = Object.freeze([
  'executionOrEvidence',
  'policyCandidate',
  'codeRegression',
  'knownDebt',
  'improvement',
  'advisory',
]);

const EXIT_STATUS = Object.freeze({
  0: 'eligible-after-explicit-enforcement-approval',
  1: 'block-code-regression',
  2: 'block-unknown-evidence',
  3: 'block-policy-review-required',
});

export function createRatchetDecision({
  authority = 'trusted-base-advisory',
  rollout = 'advisory',
  baseCommit = null,
  candidateCommit = null,
  categories = {},
} = {}) {
  const normalized = {};
  for (const name of CATEGORY_NAMES) {
    const items = categories[name] ?? [];
    if (!Array.isArray(items)) {
      throw new TypeError(`ratchet category ${name} must be an array`);
    }
    normalized[name] = items.map((item, index) =>
      normalizeSignal(item, `${name}[${index}]`),
    );
  }
  const recommendedExit = normalized.executionOrEvidence.length
    ? 2
    : normalized.policyCandidate.length
      ? 3
      : normalized.codeRegression.length
        ? 1
        : 0;
  const status =
    recommendedExit === 0 && normalized.knownDebt.length
      ? 'pass-with-known-debt'
      : recommendedExit === 0 && normalized.advisory.length
        ? 'advisory-review-incomplete'
        : EXIT_STATUS[recommendedExit];
  return {
    kind: RATCHET_DECISION_KIND,
    version: RATCHET_DECISION_VERSION,
    authority,
    rollout,
    baseCommit,
    candidateCommit,
    status,
    recommendedExit,
    categories: normalized,
    precedence: [
      'execution-or-evidence-failure',
      'policy-review-required',
      'confirmed-regression',
      'otherwise-pass',
    ],
    remediationPaths: [
      'Fix candidate product or source code, regenerate evidence, and rerun the same trusted-base check.',
      'Prepare an explicit use-case, workflow, target, control-policy, or baseline candidate with a visible diff for separate human review.',
    ],
    safety: {
      candidateDefinesJudge: false,
      baselineAutoUpdate: false,
      operationalFloorAdvancesWithTrustedBase: true,
      enforcementActivated: false,
    },
  };
}

export function createAuthoritativeRatchetDecision({
  bundle,
  policyChanges = [],
  producer = null,
  patternConsistency = [],
} = {}) {
  if (!bundle?.verdict || !bundle?.audit) {
    throw new TypeError('authoritative ratchet decision requires an audit and verdict');
  }
  const verdict = bundle.verdict;
  const categories = {
    executionOrEvidence: [],
    policyCandidate: policyChanges.map((change) => ({
      type: 'reviewed-policy-candidate',
      ...change,
    })),
    codeRegression: [],
    knownDebt: [],
    improvement: [],
    advisory: [],
  };

  classifyProducer(producer, categories);
  classifyRun(verdict, categories);
  classifyJourneyComparison(verdict.regression, categories);
  classifyTargets(
    verdict.targetAttainment,
    bundle.operationalFloor?.targets ?? null,
    categories,
  );
  classifyVisuals(verdict.visuals, categories);
  classifySourceAudit(bundle.audit, categories);
  if (bundle.interfaces) {
    mergeCategories(categories, interfaceRatchetSignals(bundle.interfaces));
  }

  const consistency = classifyPatternConsistency(patternConsistency, bundle, categories);
  const decision = createRatchetDecision({
    authority: bundle.authority,
    rollout: bundle.rollout,
    baseCommit: bundle.baseCommit,
    candidateCommit: bundle.candidateCommit,
    categories,
  });
  return consistency.length ? { ...decision, patternConsistency: consistency } : decision;
}

function classifyPatternConsistency(inputs, bundle, categories) {
  if (!Array.isArray(inputs)) throw new TypeError('patternConsistency must be an array');
  const scopes = new Set();
  return inputs.map((input) => {
    const result = comparePatternConsistency({
      ...input, baseCommit: bundle.baseCommit, candidateCommit: bundle.candidateCommit,
    });
    const { policyHash, scope } = result.candidate;
    if (input.policy.journeyPolicyDigest !== bundle.journeys?.run?.policy?.digest ||
        !bundle.verdict.journeys?.some(({ useCaseId, journeyId, variantId, executionStatus }) =>
          useCaseId === scope.useCaseId && journeyId === scope.journeyId &&
          variantId === scope.variantId && executionStatus === 'successful')) {
      throw new TypeError('Pattern consistency does not bind the authoritative successful journey');
    }
    const key = JSON.stringify([scope.useCaseId, scope.journeyId, scope.variantId]);
    if (scopes.has(key)) throw new TypeError('Pattern consistency repeats a reviewed journey scope');
    scopes.add(key);
    if (!result.adopted) {
      if (result.status !== 'unchanged') {
        categories.advisory.push({ type: 'pattern-consistency-review', policyHash, scope, status: result.status });
      }
      return result;
    }
    if (result.status === 'not-evaluated') {
      categories.executionOrEvidence.push({
        type: 'pattern-consistency-coverage-unavailable', policyHash, scope,
        floor: result.floor.coverage, candidate: result.candidate.coverage,
      });
    }
    for (const { direction, ...change } of result.changes) {
      const regression = direction === 'regression';
      categories[regression ? 'codeRegression' : 'improvement'].push({
        type: regression ? 'pattern-style-regression' : 'pattern-style-improvement',
        policyHash, scope, ...change,
      });
    }
    for (const control of result.knownDebt) {
      categories.knownDebt.push({ type: 'existing-pattern-style-drift', policyHash, scope, ...control });
    }
    return result;
  });
}

function classifyProducer(producer, categories) {
  if (
    producer?.evidence === 'trusted-base-owned' &&
    producer?.aggregation === 'trusted-base-owned' &&
    producer?.candidateProductCodeExecuted === true &&
    producer?.candidateHarnessExecuted === false
  ) {
    return;
  }
  categories.executionOrEvidence.push({
    type: 'untrusted-evidence-producer',
    reason:
      'Journey evidence was not produced and aggregated by the immutable trusted-base harness.',
  });
}

function classifyRun(verdict, categories) {
  const completion = verdict.run?.completion;
  if (
    !completion ||
    completion.received !== completion.expected ||
    (verdict.run?.errors?.length ?? 0) > 0 ||
    verdict.readiness?.trustedExecution !== true
  ) {
    categories.executionOrEvidence.push({
      type: 'execution-or-evidence-failure',
      reason: 'Trusted journey execution is incomplete or contains run errors.',
    });
  }
}

function classifyJourneyComparison(comparison, categories) {
  if (!comparison) {
    categories.executionOrEvidence.push({
      type: 'journey-comparison-unavailable',
      reason: 'Trusted journey comparison is missing.',
    });
    return;
  }
  if (['unavailable', 'incompatible', 'not-evaluated'].includes(comparison.status)) {
    categories.executionOrEvidence.push({
      type: 'journey-comparison-unavailable',
      reason: comparison.reason ?? 'Trusted journey comparison is unavailable.',
    });
    return;
  }
  if (comparison.status === 'regression') {
    categories.codeRegression.push({
      type: 'trusted-journey-regression',
      reason: comparison.reason,
      regressions: comparison.summary?.regressions ?? null,
    });
  } else if (comparison.status === 'improvement') {
    categories.improvement.push({
      type: 'trusted-journey-improvement',
      reason: comparison.reason,
      improvements: comparison.summary?.improvements ?? null,
    });
  }
  for (const floor of comparison.hardFloors ?? []) {
    if (floor.id === 'unexecutable-lifecycle' && floor.current > 0) {
      categories.knownDebt.push({
        type: 'unexecutable-journey-debt',
        current: floor.current,
        operationalFloor: floor.baseline,
        status: floor.status,
      });
    }
  }
}

function classifyTargets(attainment, ratchet, categories) {
  if (!attainment) {
    categories.executionOrEvidence.push({
      type: 'target-evidence-unavailable',
      reason: 'Reviewed target attainment is missing.',
    });
    return;
  }
  if (['partial', 'incompatible', 'not-evaluated'].includes(attainment.status)) {
    categories.executionOrEvidence.push({
      type: 'target-evidence-unavailable',
      reason: attainment.reason ?? 'Reviewed target evidence is incomplete.',
    });
  }
  if (attainment.status === 'breached') {
    categories.knownDebt.push({
      type: 'reviewed-target-breach',
      reason: attainment.reason,
      breached: attainment.summary?.breached ?? null,
    });
  }
  if (!ratchet) return;
  if (ratchet.status === 'regression') {
    categories.codeRegression.push({
      type: 'reviewed-target-regression',
      reason: ratchet.reason,
      regressions: ratchet.summary?.regressions ?? null,
    });
  } else if (ratchet.status === 'improvement') {
    categories.improvement.push({
      type: 'reviewed-target-improvement',
      reason: ratchet.reason,
      improvements: ratchet.summary?.improvements ?? null,
    });
  } else if (['incompatible', 'not-evaluated'].includes(ratchet.status)) {
    categories.executionOrEvidence.push({
      type: 'target-ratchet-unavailable',
      reason: ratchet.reason,
    });
  }
}

function classifyVisuals(visuals, categories) {
  if (
    !visuals ||
    visuals.status === 'not-configured' ||
    visuals.status === 'unchanged' ||
    (visuals.status === 'not-evaluated' &&
      visuals.candidate?.status === 'unavailable' &&
      visuals.comparison?.reason === 'visual policy is not configured')
  ) {
    return;
  }
  if (visuals.status === 'changed' || visuals.status === 'added' || visuals.status === 'missing') {
    categories.policyCandidate.push({
      type: 'visual-change-awaiting-review',
      reason:
        'Exact-pixel change is non-directional and requires explicit visual review.',
      status: visuals.status,
    });
    return;
  }
  if (visuals.status === 'directional-regression') {
    categories.codeRegression.push({
      type: 'reviewed-directional-visual-regression',
      reason: visuals.reason,
    });
    return;
  }
  categories.executionOrEvidence.push({
    type: 'visual-evidence-unavailable',
    reason: `Trusted visual status is ${visuals.status}.`,
  });
}

function classifySourceAudit(audit, categories) {
  for (const finding of audit.candidateCatalog?.findings ?? []) {
    categories.codeRegression.push({
      type: 'catalog-policy-finding',
      finding,
    });
  }
  for (const finding of audit.candidateSource?.patternFindings ?? []) {
    categories.codeRegression.push({
      type: 'source-pattern-regression',
      finding,
    });
  }
  for (const debt of audit.candidateSource?.knownDebt ?? []) {
    categories.knownDebt.push({
      type: 'source-pattern-known-debt',
      ...debt,
    });
  }
  for (const improvement of audit.candidateSource?.improvements ?? []) {
    categories.improvement.push({
      type: 'source-pattern-improvement',
      ...improvement,
    });
  }
}

function normalizeSignal(item, path) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw new TypeError(`ratchet signal ${path} must be an object`);
  }
  if (typeof item.type !== 'string' || item.type.length === 0) {
    throw new TypeError(`ratchet signal ${path} needs a type`);
  }
  return structuredClone(item);
}

function mergeCategories(target, source) {
  for (const name of CATEGORY_NAMES) {
    target[name].push(...(source[name] ?? []));
  }
}
