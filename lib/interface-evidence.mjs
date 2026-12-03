import { canonicalize, sha256 } from './run-contract.mjs';

export const INTERFACE_EVIDENCE_KIND = 'ux-guard-interface-evidence';
export const INTERFACE_EVIDENCE_VERSION = 1;

const INTERFACES = new Set(['browser-ui', 'agentic', 'api']);
const DELIVERY = new Set(['delivered', 'partial', 'absent', 'unknown']);
const JOURNEY_STATUS = new Set([
  'successful',
  'failed',
  'skipped',
  'unexecutable',
  'infrastructure-error',
]);
const ASSERTION_STATUS = new Set(['pass', 'finding']);
const DIMENSIONS = new Set([
  'efficiency',
  'clarity',
  'feedback-and-recovery',
  'accessibility',
  'consistency',
]);
const ID = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const METRIC_ID = /^[a-z][A-Za-z0-9]*(?:[._-][A-Za-z0-9]+)*$/;
const USE_CASE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COMMIT = /^[a-f0-9]{40,64}$/;

export function createInterfaceEvidenceReport({
  interfaceId,
  producer,
  repository,
  useCases,
} = {}) {
  const report = {
    kind: INTERFACE_EVIDENCE_KIND,
    version: INTERFACE_EVIDENCE_VERSION,
    canonicalHash: '',
    approval: {
      status: 'candidate-untrusted',
      rationale:
        'Execution evidence has local candidate provenance rather than trusted CI provenance; this trust status does not erase its observed result.',
    },
    interfaceId,
    producer: structuredClone(producer),
    repository: structuredClone(repository),
    useCases: structuredClone(useCases),
  };
  report.canonicalHash = interfaceEvidenceHash(report);
  return validateInterfaceEvidenceReport(report);
}

export function interfaceEvidenceHash(report) {
  const content = structuredClone(report);
  content.canonicalHash = '';
  return `sha256:${sha256(content)}`;
}

export function parseInterfaceEvidenceReport(text) {
  if (typeof text !== 'string') {
    throw new TypeError('interface evidence must be JSON text');
  }
  let report;
  try {
    report = JSON.parse(text);
  } catch {
    throw new TypeError('interface evidence is not valid JSON');
  }
  return validateInterfaceEvidenceReport(report);
}

export function serializeInterfaceEvidenceReport(report) {
  validateInterfaceEvidenceReport(report);
  return `${JSON.stringify(canonicalize(report), null, 2)}\n`;
}

export function validateInterfaceEvidenceReport(report) {
  assertObject(report, 'interface evidence');
  assertExactKeys(
    report,
    [
      'kind',
      'version',
      'canonicalHash',
      'approval',
      'interfaceId',
      'producer',
      'repository',
      'useCases',
    ],
    'interface evidence',
  );
  if (
    report.kind !== INTERFACE_EVIDENCE_KIND ||
    report.version !== INTERFACE_EVIDENCE_VERSION
  ) {
    throw new TypeError('interface evidence has an unsupported contract');
  }
  if (
    !/^sha256:[a-f0-9]{64}$/.test(report.canonicalHash) ||
    report.canonicalHash !== interfaceEvidenceHash(report)
  ) {
    throw new TypeError('interface evidence canonicalHash does not match content');
  }
  assertObject(report.approval, 'interface evidence.approval');
  assertExactKeys(
    report.approval,
    ['status', 'rationale'],
    'interface evidence.approval',
  );
  if (
    report.approval.status !== 'candidate-untrusted' ||
    typeof report.approval.rationale !== 'string' ||
    !report.approval.rationale
  ) {
    throw new TypeError(
      'interface evidence approval must remain candidate-untrusted',
    );
  }
  assertInterfaceId(report.interfaceId, 'interface evidence.interfaceId');
  validateProducer(report.producer);
  validateRepository(report.repository);
  if (!Array.isArray(report.useCases) || report.useCases.length === 0) {
    throw new TypeError('interface evidence useCases must be a non-empty array');
  }
  const useCaseIds = new Set();
  for (const [index, useCase] of report.useCases.entries()) {
    validateUseCase(
      useCase,
      report.interfaceId,
      `interface evidence.useCases[${index}]`,
    );
    if (useCaseIds.has(useCase.useCaseId)) {
      throw new TypeError(
        `interface evidence repeats use case ${useCase.useCaseId}`,
      );
    }
    useCaseIds.add(useCase.useCaseId);
  }
  return report;
}

export function interfaceEvidenceEvaluations(
  report,
  {
    path,
    sha256: digest,
    targets = null,
    targetProvenance = null,
  } = {},
) {
  validateInterfaceEvidenceReport(report);
  const reportReference = `${path ?? 'interface-evidence'}#${report.canonicalHash}`;
  const scoreEvidence = {
    type: 'local-interface-evidence',
    label: 'Local audit run',
    path: path ?? null,
    sha256: digest ?? null,
    canonicalHash: report.canonicalHash,
    producer: structuredClone(report.producer),
    repository: structuredClone(report.repository),
  };
  return report.useCases.map((useCase) => {
    const statuses = useCase.journeys.map(({ status }) => status);
    const outcomes = useCase.journeys.flatMap((journey) =>
      journey.assertions.map((assertion) => ({
        journeyId: journey.journeyId,
        journeyLabel: journey.label ?? null,
        variantId: journey.variantId,
        variantLabel: journey.label ?? journey.variantId,
        assertionId: assertion.assertionId,
        label: assertion.label ?? friendlyAssertionLabel(assertion.assertionId),
        status: assertion.status === 'pass' ? 'passed' : 'failed',
        summary: assertion.summary,
        evidence: [...assertion.evidence],
      })),
    );
    const findings = useCase.journeys.flatMap((journey) =>
      journey.assertions
        .filter(({ status }) => status === 'finding')
        .map((assertion) => ({
          journeyId: journey.journeyId,
          assertionId: assertion.assertionId,
          dimension: assertion.dimension,
          summary: assertion.summary,
          evidence: [...assertion.evidence],
        })),
    );
    const executionStatus = aggregateExecutionStatus(statuses);
    const qualityStatus =
      executionStatus !== 'successful'
        ? executionStatus === 'unexecutable'
          ? 'incomplete'
          : 'failed'
        : findings.length
          ? 'needs-improvement'
          : 'acceptable';
    const scoring = evaluateInterfaceScore({
      report,
      useCase,
      executionStatus,
      targets,
      targetProvenance,
      scoreEvidence,
    });
    const evidence = [
      reportReference,
      ...useCase.delivery.evidence,
      ...useCase.journeys.flatMap((journey) => [
        `${reportReference}/journeys/${journey.journeyId}`,
        ...journey.assertions.flatMap(({ evidence: references }) => references),
      ]),
    ];
    return {
      useCaseId: useCase.useCaseId,
      interfaceId: report.interfaceId,
      delivery: {
        status: useCase.delivery.status,
        rationale: useCase.delivery.rationale,
      },
      binding: {
        status: 'observed',
        variants: useCase.journeys.map((journey) => ({
          id: journey.variantId,
          label: journey.label ?? null,
          journeyId: journey.journeyId,
          status: journey.status,
        })),
        source: useCase.mapping.source,
      },
      evidenceTrust: {
        status: 'candidate-untrusted',
        provenance: 'local-candidate',
        reference: digest ?? report.canonicalHash,
        reason:
          'This evidence was produced locally from uncommitted assessment or harness code, not by a pinned CI producer bound to a reviewed commit or artifact.',
      },
      enforceability: {
        status: 'not-eligible-local-evidence',
        reason:
          'Valid for audit review and provisional scoring; it cannot establish or advance an enforceable ratchet floor until a pinned CI producer reproduces it for a reviewed commit or artifact.',
      },
      execution: {
        status: executionStatus,
        evidence: [...new Set(evidence)],
        outcomes,
      },
      requirements: { results: [] },
      quality: {
        status: qualityStatus,
        verdict: qualityStatus,
        findings,
      },
      targets: scoring.targets,
      score: scoring.score,
      scoreReadiness: scoring.readiness,
      regression: {
        status: 'not-evaluated',
        reason:
          'No reviewed trusted operational floor exists for this interface lane.',
      },
      operationalFloor: { status: 'not-evaluated', reference: null },
      recommendations: [
        ...(scoring.readiness.status === 'target-values-required'
          ? [
              'Choose at least one explicit at-most target value for every current journey to calculate a complete provisional lane score.',
            ]
          : []),
        'If regression comparison is desired, establish a trusted operational floor.',
      ],
      evidenceGaps: [],
    };
  });
}

function evaluateInterfaceScore({
  report,
  useCase,
  executionStatus,
  targets,
  targetProvenance,
  scoreEvidence,
}) {
  const reviewedTargets =
    targets?.approval?.status === 'reviewed' ? targets : null;
  const targetMetrics = reviewedTargets?.metrics ?? [];
  const journeys = useCase.journeys.map((journey) => {
    const references = interfaceTargetReferences(
      useCase.useCaseId,
      report.interfaceId,
      journey,
    );
    const configured = targetMetrics.filter(
      (target) =>
        references.includes(target.journeyRef) &&
        target.operator === 'at-most' &&
        Object.hasOwn(journey.metrics, target.metric),
    );
    const metrics = configured.map((target) => {
      const actual = journey.metrics[target.metric];
      const score =
        journey.status === 'successful'
          ? atMostScore(actual, target.value)
          : null;
      return {
        metric: target.metric,
        status: score === null ? 'not-scored' : 'scored',
        target: target.value,
        actual,
        score,
        reason:
          score === null
            ? `${journey.status} execution evidence is not scoreable.`
            : actual <= target.value
              ? 'The observed value attained the reviewed at-most target.'
              : 'The observed value exceeded the reviewed at-most target.',
      };
    });
    const metricScores = metrics
      .map(({ score }) => score)
      .filter((score) => score !== null);
    const failedOutcome = journey.status === 'failed';
    const scores = failedOutcome ? [0, ...metricScores] : metricScores;
    return {
      journeyRef: references[0],
      label: journey.label ?? null,
      useCaseId: useCase.useCaseId,
      interfaceId: report.interfaceId,
      variantId: journey.variantId,
      executionStatus: journey.status,
      status:
        scores.length === 0
          ? configured.length
            ? 'not-scored'
            : 'not-targeted'
          : 'scored',
      score: scores.length ? Math.min(...scores) : null,
      configuredMetrics: configured.length,
      scoredMetrics: scores.length,
      reason:
        failedOutcome
          ? 'Compatible executed evidence proved the required journey outcome failed, so its non-compensating score is 0.'
          : scores.length
          ? 'Minimum configured metric score.'
          : configured.length
            ? `${journey.status} execution evidence is not scoreable.`
            : 'No applicable reviewed at-most target names this interface journey.',
      metrics,
    };
  });
  const scores = journeys
    .map(({ score }) => score)
    .filter((score) => score !== null);
  const configuredCount = journeys.reduce(
    (total, journey) => total + journey.configuredMetrics,
    0,
  );
  const allJourneysScored =
    journeys.length > 0 && journeys.every(({ score }) => score !== null);
  const hasFailedJourney = useCase.journeys.some(
    ({ status }) => status === 'failed',
  );
  const targetScores = journeys.flatMap((journey) =>
    journey.metrics
      .map(({ score }) => score)
      .filter((score) => score !== null),
  );
  const findings = journeys.flatMap((journey) =>
    journey.metrics
      .filter(
        ({ actual, target, score }) =>
          score !== null && actual > target,
      )
      .map(
        ({ metric, actual, target }) =>
          `${journey.journeyRef}/${metric}: observed ${actual}, at-most target ${target}`,
      ),
  );
  const targetStatus =
    targetScores.length === 0
      ? 'not-targeted'
      : findings.length
        ? 'breached'
        : allJourneysScored
          ? 'met'
          : 'partial';
  const proposal = interfaceTargetProposal(report, useCase);
  if (hasFailedJourney) {
    return {
      targets: {
        status: targetStatus,
        findings,
        reason:
          targetScores.length > 0
            ? `${targetScores.length} reviewed at-most target-backed metric score${targetScores.length === 1 ? '' : 's'} evaluated; the executed outcome failure independently fixes the lane score at 0.`
            : 'No applicable reviewed at-most target names this failed journey; the executed outcome failure independently fixes the lane score at 0.',
      },
      score: {
        status: 'scored',
        value: 0,
        reason:
          'Compatible executed evidence proved a required outcome failed; non-compensating scoring assigns 0 independently of metric targets.',
        breakdown: {
          kind: 'ux-guard-numerical-score',
          version: 1,
          aggregation: 'minimum',
          formula: {
            operator: 'at-most',
            attained: '100 when actual <= target',
            breached: 'round(100 * target / actual)',
            zeroTargetBreach: '0',
            failedExecution:
              '0 when compatible executed evidence proves a required journey outcome failed',
          },
          basis: {
            type: reviewedTargets
              ? 'reviewed-owner-targets-and-executed-outcome'
              : 'executed-outcome',
            targetHash: reviewedTargets?.canonicalHash ?? null,
            provenance: targetProvenance
              ? structuredClone(targetProvenance)
              : null,
          },
          evidence: structuredClone(scoreEvidence),
          journeys,
        },
      },
      readiness: {
        status: 'failed-outcome-scored',
        blocker: 'executed-failure',
        reason:
          'The compatible executed failure is decisively scored 0; targets remain separate and cannot compensate for it.',
        reviewedTargetBasis: reviewedTargetBasis(
          reviewedTargets,
          configuredCount,
        ),
        targetProposal: null,
      },
    };
  }
  if (executionStatus !== 'successful') {
    return {
      targets: {
        status: targetStatus,
        findings,
        reason:
          'A numerical score requires successful execution evidence in addition to an applicable reviewed at-most target.',
      },
      score: {
        status: 'not-scored',
        value: null,
        reason: `${executionStatus} execution evidence is not scoreable.`,
        breakdown: null,
      },
      readiness: {
        status: 'execution-required',
        blocker: executionStatus,
        reason:
          'Current execution did not succeed; provenance does not change this finding.',
        reviewedTargetBasis: reviewedTargetBasis(
          reviewedTargets,
          configuredCount,
        ),
        targetProposal: proposal,
      },
    };
  }
  if (scores.length === 0) {
    return {
      targets: {
        status: 'not-targeted',
        findings: [],
        reason:
          'No applicable reviewed at-most target names this interface journey.',
      },
      score: {
        status: 'pending-target-review',
        value: null,
        reason:
          'Successful compatible evidence is available. Explicit at-most target values are the sole missing prerequisite for a provisional numerical score.',
        breakdown: null,
      },
      readiness: {
        status: 'target-values-required',
        blocker: 'reviewed-at-most-targets',
        reason:
          'Choose at least one eligible metric and a non-negative at-most value for every current journey. Do not adopt observed values automatically.',
        reviewedTargetBasis: reviewedTargetBasis(
          reviewedTargets,
          configuredCount,
        ),
        targetProposal: proposal,
      },
    };
  }
  return {
    targets: {
      status: targetStatus,
      findings,
      reason: `${scores.length} reviewed at-most target-backed metric score${scores.length === 1 ? '' : 's'} calculated from current evidence.`,
    },
    score: {
      status: allJourneysScored ? 'scored' : 'partially-scored',
      value: Math.min(...scores),
      reason:
        'Calculated from compatible local evidence and reviewed at-most targets. Local provenance does not make the score eligible for ratchet enforcement.',
      breakdown: {
        kind: 'ux-guard-numerical-score',
        version: 1,
        aggregation: 'minimum',
        formula: {
          operator: 'at-most',
          attained: '100 when actual <= target',
          breached: 'round(100 * target / actual)',
          zeroTargetBreach: '0',
          failedExecution:
            '0 when compatible executed evidence proves a required journey outcome failed',
        },
        basis: {
          type: 'reviewed-owner-targets',
          targetHash: reviewedTargets.canonicalHash,
          provenance: structuredClone(targetProvenance),
        },
        evidence: structuredClone(scoreEvidence),
        journeys,
      },
    },
    readiness: {
      status: allJourneysScored ? 'ready-local' : 'partially-ready-local',
      blocker: allJourneysScored ? null : 'targets-missing-for-some-journeys',
      reason: allJourneysScored
        ? 'A provisional local score is available. Trusted CI provenance is required only for ratchet enforcement.'
        : 'A provisional local score is available for targeted journeys; add targets for every current journey for complete lane coverage.',
      reviewedTargetBasis: reviewedTargetBasis(
        reviewedTargets,
        configuredCount,
      ),
      targetProposal: allJourneysScored ? null : proposal,
    },
  };
}

function interfaceTargetReferences(useCaseId, interfaceId, journey) {
  return [
    `journey.${useCaseId}.${interfaceId}.${journey.variantId}`,
    ...(interfaceId === 'browser-ui'
      ? [`journey.${useCaseId}.${journey.variantId}`]
      : []),
  ];
}

function interfaceTargetProposal(report, useCase) {
  const candidates = useCase.journeys.flatMap((journey) => {
    const journeyRef = interfaceTargetReferences(
      useCase.useCaseId,
      report.interfaceId,
      journey,
    )[0];
    return Object.entries(journey.metrics)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([metric, observedValue]) => ({
        journeyRef,
        label: journey.label ?? null,
        metric,
        operator: 'at-most',
        value: null,
        observedValue,
      }));
  });
  return {
    requirement:
      'Choose at least one candidate metric per current journey and set value to a non-negative integer.',
    fields: ['journeyRef', 'metric', 'operator', 'value'],
    candidates,
  };
}

function reviewedTargetBasis(targets, configuredMetrics) {
  return targets
    ? {
        status:
          configuredMetrics > 0
            ? 'reviewed-applicable-targets'
            : 'reviewed-no-applicable-targets',
        canonicalHash: targets.canonicalHash,
        configuredMetrics,
        reason:
          configuredMetrics > 0
            ? `${configuredMetrics} applicable reviewed target${configuredMetrics === 1 ? '' : 's'} name this use case, interface, and current journey.`
            : 'The reviewed target artifact was checked, but none of its metric targets names this use case, interface, and current journey.',
      }
    : {
        status: 'not-configured',
        canonicalHash: null,
        configuredMetrics: 0,
        reason: 'No reviewed owner-target artifact was available.',
      };
}

function atMostScore(actual, target) {
  if (actual <= target) return 100;
  if (target === 0) return 0;
  return Math.round((100 * target) / actual);
}

function validateProducer(producer) {
  assertObject(producer, 'interface evidence.producer');
  assertExactKeys(
    producer,
    ['name', 'version', 'command'],
    'interface evidence.producer',
  );
  for (const field of ['name', 'version', 'command']) {
    if (typeof producer[field] !== 'string' || !producer[field]) {
      throw new TypeError(`interface evidence.producer.${field} is required`);
    }
  }
}

function validateRepository(repository) {
  assertObject(repository, 'interface evidence.repository');
  assertExactKeys(
    repository,
    ['commit', 'dirty'],
    'interface evidence.repository',
  );
  if (
    repository.commit !== null &&
    (typeof repository.commit !== 'string' || !COMMIT.test(repository.commit))
  ) {
    throw new TypeError('interface evidence.repository.commit is invalid');
  }
  if (typeof repository.dirty !== 'boolean') {
    throw new TypeError('interface evidence.repository.dirty must be boolean');
  }
}

function validateUseCase(useCase, interfaceId, path) {
  assertObject(useCase, path);
  assertExactKeys(
    useCase,
    ['useCaseId', 'mapping', 'delivery', 'journeys'],
    path,
  );
  assertId(useCase.useCaseId, USE_CASE_ID, `${path}.useCaseId`);
  assertObject(useCase.mapping, `${path}.mapping`);
  assertExactKeys(
    useCase.mapping,
    ['status', 'source', 'rationale'],
    `${path}.mapping`,
  );
  if (useCase.mapping.status !== 'candidate') {
    throw new TypeError(`${path}.mapping.status must be candidate`);
  }
  for (const field of ['source', 'rationale']) {
    if (
      typeof useCase.mapping[field] !== 'string' ||
      !useCase.mapping[field]
    ) {
      throw new TypeError(`${path}.mapping.${field} is required`);
    }
  }
  assertObject(useCase.delivery, `${path}.delivery`);
  assertExactKeys(
    useCase.delivery,
    ['status', 'rationale', 'evidence'],
    `${path}.delivery`,
  );
  if (!DELIVERY.has(useCase.delivery.status)) {
    throw new TypeError(`${path}.delivery.status is invalid`);
  }
  if (
    typeof useCase.delivery.rationale !== 'string' ||
    !useCase.delivery.rationale
  ) {
    throw new TypeError(`${path}.delivery.rationale is required`);
  }
  validateReferences(useCase.delivery.evidence, `${path}.delivery.evidence`);
  if (!Array.isArray(useCase.journeys) || useCase.journeys.length === 0) {
    throw new TypeError(`${path}.journeys must be a non-empty array`);
  }
  const journeyIds = new Set();
  for (const [index, journey] of useCase.journeys.entries()) {
    validateJourney(
      journey,
      interfaceId,
      `${path}.journeys[${index}]`,
    );
    if (journeyIds.has(journey.journeyId)) {
      throw new TypeError(`${path}.journeys repeats ${journey.journeyId}`);
    }
    journeyIds.add(journey.journeyId);
  }
}

function validateJourney(journey, interfaceId, path) {
  assertObject(journey, path);
  assertOptionalExactKeys(
    journey,
    ['journeyId', 'variantId', 'status', 'metrics', 'assertions'],
    ['label'],
    path,
  );
  assertId(journey.journeyId, ID, `${path}.journeyId`);
  assertId(journey.variantId, ID, `${path}.variantId`);
  if (
    journey.label !== undefined &&
    (typeof journey.label !== 'string' || !journey.label.trim())
  ) {
    throw new TypeError(`${path}.label must be a non-empty string`);
  }
  if (!JOURNEY_STATUS.has(journey.status)) {
    throw new TypeError(`${path}.status is invalid`);
  }
  assertObject(journey.metrics, `${path}.metrics`);
  for (const [metric, value] of Object.entries(journey.metrics)) {
    assertId(metric, METRIC_ID, `${path}.metrics key`);
    if (!Number.isFinite(value) || value < 0) {
      throw new TypeError(`${path}.metrics.${metric} must be non-negative`);
    }
  }
  if (!Array.isArray(journey.assertions) || journey.assertions.length === 0) {
    throw new TypeError(`${path}.assertions must be a non-empty array`);
  }
  const assertionIds = new Set();
  for (const [index, assertion] of journey.assertions.entries()) {
    const assertionPath = `${path}.assertions[${index}]`;
    assertObject(assertion, assertionPath);
    assertOptionalExactKeys(
      assertion,
      ['assertionId', 'status', 'dimension', 'summary', 'evidence'],
      ['label'],
      assertionPath,
    );
    assertId(assertion.assertionId, ID, `${assertionPath}.assertionId`);
    if (
      assertion.label !== undefined &&
      (typeof assertion.label !== 'string' || !assertion.label.trim())
    ) {
      throw new TypeError(`${assertionPath}.label must be a non-empty string`);
    }
    if (!ASSERTION_STATUS.has(assertion.status)) {
      throw new TypeError(`${assertionPath}.status is invalid`);
    }
    if (!DIMENSIONS.has(assertion.dimension)) {
      throw new TypeError(`${assertionPath}.dimension is invalid`);
    }
    if (typeof assertion.summary !== 'string' || !assertion.summary) {
      throw new TypeError(`${assertionPath}.summary is required`);
    }
    validateReferences(assertion.evidence, `${assertionPath}.evidence`);
    if (assertionIds.has(assertion.assertionId)) {
      throw new TypeError(
        `${path}.assertions repeats ${assertion.assertionId}`,
      );
    }
    assertionIds.add(assertion.assertionId);
  }
  if (
    journey.status === 'failed' &&
    !journey.assertions.some(({ status }) => status === 'finding')
  ) {
    throw new TypeError(
      `${path}.status failed requires an executed finding assertion`,
    );
  }
  if (interfaceId === 'api' && journey.metrics.clicks !== undefined) {
    throw new TypeError('API interface evidence cannot report browser clicks');
  }
}

function friendlyAssertionLabel(assertionId) {
  return assertionId
    .split(/[-_.]+/)
    .filter(Boolean)
    .map((word, index) =>
      index === 0 ? `${word[0]?.toUpperCase() ?? ''}${word.slice(1)}` : word,
    )
    .join(' ');
}

function aggregateExecutionStatus(statuses) {
  for (const status of [
    'infrastructure-error',
    'failed',
    'skipped',
    'unexecutable',
  ]) {
    if (statuses.includes(status)) return status;
  }
  return 'successful';
}

function validateReferences(references, path) {
  if (
    !Array.isArray(references) ||
    references.some(
      (reference) => typeof reference !== 'string' || !reference,
    )
  ) {
    throw new TypeError(`${path} must be a list of non-empty references`);
  }
}

function assertInterfaceId(value, path) {
  if (!INTERFACES.has(value)) {
    throw new TypeError(`${path} must be browser-ui, agentic, or api`);
  }
}

function assertId(value, pattern, path) {
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new TypeError(`${path} is invalid`);
  }
}

function assertObject(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${path} must be an object`);
  }
}

function assertExactKeys(value, expected, path) {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (
    actual.length !== wanted.length ||
    actual.some((key, index) => key !== wanted[index])
  ) {
    throw new TypeError(`${path} has unexpected or missing fields`);
  }
}

function assertOptionalExactKeys(value, required, optional, path) {
  const actual = Object.keys(value);
  const allowed = new Set([...required, ...optional]);
  if (
    required.some((key) => !Object.hasOwn(value, key)) ||
    actual.some((key) => !allowed.has(key))
  ) {
    throw new TypeError(`${path} has unexpected or missing fields`);
  }
}
