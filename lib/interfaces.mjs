import { canonicalize, sha256 } from './run-contract.mjs';

export const DELIVERY_INTERFACE_IDS = Object.freeze([
  'browser-ui',
  'agentic',
  'api',
]);
export const INTERFACE_INTENT_KIND = 'ux-guard-interface-intent';
export const INTERFACE_INTENT_VERSION = 2;
export const INTERFACE_AUDIT_KIND = 'ux-guard-interface-audit';
export const INTERFACE_AUDIT_VERSION = 1;

const APPLICABILITY = new Set([
  'required',
  'optional',
  'not-applicable',
  'unknown',
]);
const PRIORITIES = new Set([
  'critical',
  'high',
  'medium',
  'low',
  'deferred',
  'unknown',
]);
const DELIVERY = new Set([
  'delivered',
  'partial',
  'absent',
  'unknown',
  'not-applicable',
]);
const REQUIREMENT_STATUSES = new Set([
  'compliant',
  'noncompliant',
  'unknown',
  'unbound',
]);

export function createInterfaceIntentCandidate(useCases) {
  const definitions = normalizeUseCases(useCases);
  const legacyRequirements = definitions.reduce(
    (count, useCase) => count + useCase.legacyRequirements.length,
    0,
  );
  const intent = {
    kind: INTERFACE_INTENT_KIND,
    version: INTERFACE_INTENT_VERSION,
    canonicalHash: '',
    approval: {
      status: 'candidate',
      reviewer: null,
      reviewedAt: null,
      rationale: null,
    },
    migration: {
      status: legacyRequirements ? 'review-required' : 'not-needed',
      legacyRequirements,
      reason: legacyRequirements
        ? 'Legacy free-text requirements were preserved as unreviewed candidates; interface scope and bindings require explicit review.'
        : 'No legacy free-text requirements require migration.',
    },
    useCases: definitions.map(({ useCaseId, legacyRequirements: legacy }) => ({
      useCaseId,
      requirements: legacy.map((text) => ({
        requirementId: legacyRequirementId(useCaseId, text),
        text,
        interfaces: [],
        bindings: [],
      })),
      interfaces: DELIVERY_INTERFACE_IDS.map((interfaceId) => ({
        interfaceId,
        applicability: 'unknown',
        priority: 'unknown',
        rationale: null,
      })),
    })),
  };
  intent.canonicalHash = interfaceIntentHash(intent);
  return validateInterfaceIntent(intent);
}

export function interfaceIntentHash(intent) {
  const content = structuredClone(intent);
  delete content.canonicalHash;
  return `sha256:${sha256(content)}`;
}

export function parseInterfaceIntent(text) {
  if (typeof text !== 'string') {
    throw new TypeError('interface intent must be JSON text');
  }
  let intent;
  try {
    intent = JSON.parse(text);
  } catch {
    throw new TypeError('interface intent is not valid JSON');
  }
  return validateInterfaceIntent(intent);
}

export function serializeInterfaceIntent(intent) {
  validateInterfaceIntent(intent);
  return `${JSON.stringify(canonicalize(intent), null, 2)}\n`;
}

export function validateInterfaceIntent(intent) {
  assertObject(intent, 'interface intent');
  assertExactKeys(
    intent,
    ['kind', 'version', 'canonicalHash', 'approval', 'migration', 'useCases'],
    'interface intent',
  );
  if (
    intent.kind !== INTERFACE_INTENT_KIND ||
    intent.version !== INTERFACE_INTENT_VERSION
  ) {
    throw new TypeError('interface intent has an unsupported contract');
  }
  if (
    !/^sha256:[a-f0-9]{64}$/.test(intent.canonicalHash) ||
    intent.canonicalHash !== interfaceIntentHash(intent)
  ) {
    throw new TypeError('interface intent canonicalHash does not match content');
  }
  validateApproval(intent.approval);
  validateMigration(intent.migration, intent.approval.status);
  if (!Array.isArray(intent.useCases)) {
    throw new TypeError('interface intent useCases must be an array');
  }
  const ids = new Set();
  for (const [index, useCase] of intent.useCases.entries()) {
    const path = `interface intent useCases[${index}]`;
    assertObject(useCase, path);
    assertExactKeys(useCase, ['useCaseId', 'requirements', 'interfaces'], path);
    assertId(useCase.useCaseId, `${path}.useCaseId`);
    if (ids.has(useCase.useCaseId)) {
      throw new TypeError(`interface intent repeats ${useCase.useCaseId}`);
    }
    ids.add(useCase.useCaseId);
    validateRequirements(
      useCase.requirements,
      `${path}.requirements`,
      intent.approval.status,
    );
    if (
      !Array.isArray(useCase.interfaces) ||
      useCase.interfaces.length !== DELIVERY_INTERFACE_IDS.length
    ) {
      throw new TypeError(`${path} must declare all delivery interfaces`);
    }
    const interfaceIds = new Set();
    for (const [interfaceIndex, declaration] of useCase.interfaces.entries()) {
      const declarationPath = `${path}.interfaces[${interfaceIndex}]`;
      validateDeclaration(declaration, declarationPath);
      interfaceIds.add(declaration.interfaceId);
    }
    if (
      DELIVERY_INTERFACE_IDS.some(
        (interfaceId) => !interfaceIds.has(interfaceId),
      )
    ) {
      throw new TypeError(`${path} must declare each delivery interface once`);
    }
  }
  return intent;
}

export function createInterfaceAudit({
  useCases,
  intent = null,
  evaluations = [],
  floorEvaluations = [],
} = {}) {
  const definitions = normalizeUseCases(useCases);
  const ids = definitions.map(({ useCaseId }) => useCaseId);
  if (intent) validateInterfaceIntent(intent);
  if (!Array.isArray(evaluations)) {
    throw new TypeError('interface evaluations must be an array');
  }
  if (!Array.isArray(floorEvaluations)) {
    throw new TypeError('interface floor evaluations must be an array');
  }
  const declarations = new Map();
  const requirements = new Map();
  for (const useCase of intent?.useCases ?? []) {
    requirements.set(useCase.useCaseId, useCase.requirements);
    for (const declaration of useCase.interfaces) {
      declarations.set(
        `${useCase.useCaseId}\0${declaration.interfaceId}`,
        declaration,
      );
    }
  }
  const evidence = new Map();
  for (const evaluation of evaluations) {
    assertId(evaluation?.useCaseId, 'interface evaluation useCaseId');
    assertInterfaceId(
      evaluation?.interfaceId,
      'interface evaluation interfaceId',
    );
    evidence.set(
      `${evaluation.useCaseId}\0${evaluation.interfaceId}`,
      evaluation,
    );
  }
  const floorEvidence = new Map();
  for (const evaluation of floorEvaluations) {
    assertId(evaluation?.useCaseId, 'interface floor evaluation useCaseId');
    assertInterfaceId(
      evaluation?.interfaceId,
      'interface floor evaluation interfaceId',
    );
    floorEvidence.set(
      `${evaluation.useCaseId}\0${evaluation.interfaceId}`,
      evaluation,
    );
  }
  const metadataReviewed = intent?.approval.status === 'reviewed';
  const results = ids.map((useCaseId) => ({
    useCaseId,
    interfaces: DELIVERY_INTERFACE_IDS.map((interfaceId) =>
      interfaceResult({
        useCaseId,
        interfaceId,
        declaration: declarations.get(`${useCaseId}\0${interfaceId}`),
        requirementDefinitions: requirements.get(useCaseId) ?? [],
        evaluation: evidence.get(`${useCaseId}\0${interfaceId}`),
        floorEvaluation: floorEvidence.get(`${useCaseId}\0${interfaceId}`),
        metadataReviewed,
      }),
    ),
  }));
  return canonicalize({
    kind: INTERFACE_AUDIT_KIND,
    version: INTERFACE_AUDIT_VERSION,
    intent: {
      status: !intent
        ? 'use-case-defined'
        : metadataReviewed
          ? 'use-case-defined-with-reviewed-interface-metadata'
          : 'use-case-defined-with-candidate-interface-metadata',
      canonicalHash: intent?.canonicalHash ?? null,
      migrationRequired: false,
      migration: intent?.migration ?? {
        status: 'not-needed',
        legacyRequirements: 0,
        reason:
          'The approved use-case definition supplies shared intent. Interface metadata is optional and does not require separate intent approval.',
      },
    },
    interfaces: [...DELIVERY_INTERFACE_IDS],
    useCases: results,
    presentation: {
      default: 'side-by-side',
      aggregateScore: null,
      aggregation: 'non-compensating',
    },
  });
}

export function interfaceRatchetSignals(audit) {
  if (
    audit?.kind !== INTERFACE_AUDIT_KIND ||
    audit.version !== INTERFACE_AUDIT_VERSION
  ) {
    throw new TypeError('interface ratchet requires a versioned interface audit');
  }
  const categories = {
    executionOrEvidence: [],
    policyCandidate: [],
    codeRegression: [],
    knownDebt: [],
    improvement: [],
    advisory: [],
  };
  if (audit.intent.status === 'use-case-defined-with-candidate-interface-metadata') {
    categories.policyCandidate.push({
      type: 'interface-intent-candidate',
      reason:
        'Interface intent is an unapproved candidate and cannot redefine the trusted judge.',
    });
  }
  for (const useCase of audit.useCases) {
    for (const result of useCase.interfaces) {
      const context = {
        useCaseId: useCase.useCaseId,
        interfaceId: result.interfaceId,
      };
      if (result.intent.applicability === 'not-applicable') continue;
      if (
        result.intent.applicability === 'required' &&
        !['bound', 'observed'].includes(result.binding.status)
      ) {
        categories.executionOrEvidence.push({
          type: 'required-interface-binding-missing',
          ...context,
          reason: 'Reviewed required delivery interface has no bound evidence.',
        });
      } else if (
        result.intent.applicability === 'required' &&
        !['successful', 'unexecutable'].includes(result.execution.status)
      ) {
        categories.executionOrEvidence.push({
          type: 'required-interface-evidence-missing',
          ...context,
          reason:
            'Reviewed required delivery interface lacks comparable execution evidence.',
        });
      }
      if (result.evidenceTrust.status === 'candidate-untrusted') {
        categories.executionOrEvidence.push({
          type: 'local-interface-evidence',
          ...context,
          reason:
            'The audit result and any target-backed score are valid for local review, but local evidence cannot establish or advance an enforceable ratchet floor.',
        });
      }
      if (result.regression.status === 'regression') {
        categories.codeRegression.push({
          type: 'interface-regression',
          ...context,
          reason: result.regression.reason,
        });
      } else if (result.regression.status === 'improvement') {
        categories.improvement.push({
          type: 'interface-improvement',
          ...context,
          reason: result.regression.reason,
        });
      }
      for (const requirement of result.requirements.results) {
        const requirementContext = {
          ...context,
          requirementId: requirement.requirementId,
        };
        if (requirement.ratchet.status === 'regression') {
          categories.codeRegression.push({
            type: 'requirement-regression',
            ...requirementContext,
            reason: requirement.ratchet.reason,
          });
        } else if (requirement.ratchet.status === 'improvement') {
          categories.improvement.push({
            type: 'requirement-improvement',
            ...requirementContext,
            reason: requirement.ratchet.reason,
          });
        }
        if (['unknown', 'unbound'].includes(requirement.status)) {
          const incomplete = {
            type: `requirement-${requirement.status}`,
            ...requirementContext,
            priority: result.intent.priority,
            reason: requirement.reason,
          };
          if (requirementIncompleteBlocks(result.intent)) {
            categories.executionOrEvidence.push(incomplete);
          } else {
            categories.advisory.push(incomplete);
          }
        } else if (requirement.status === 'noncompliant') {
          categories.knownDebt.push({
            type: 'requirement-noncompliance',
            ...requirementContext,
            reason: requirement.reason,
          });
        }
      }
      if (
        ['partial', 'absent'].includes(result.delivery.status) ||
        result.targets.status === 'breached' ||
        result.execution.status === 'unexecutable'
      ) {
        categories.knownDebt.push({
          type: 'interface-known-debt',
          ...context,
          delivery: result.delivery.status,
          targetAttainment: result.targets.status,
          execution: result.execution.status,
        });
      }
    }
  }
  return categories;
}

export function renderInterfaceAuditMarkdown(audit) {
  const lines = [
    '## Delivery interface assessment',
    '',
    '- Intent: approved use-case definition, shared across Browser UI, Agentic, and API.',
    `- Optional interface metadata: ${audit.intent.status}.`,
    '- Scores are independent; no aggregate or compensating score is produced.',
    '',
  ];
  for (const useCase of audit.useCases) {
    lines.push(`### \`${useCase.useCaseId}\``, '');
    for (const result of useCase.interfaces) {
      lines.push(
        `- **${result.interfaceId}** — intent: approved/inherited; applicability/priority: ${result.intent.applicability}/${result.intent.priority}; delivery: ${result.delivery.status}; binding: ${result.binding.status}; execution: ${result.execution.status}; evidence trust: ${result.evidenceTrust.status}; enforceability: ${result.enforceability.status}; requirements: ${result.requirements.status}; quality: ${result.quality.status}; targets: ${result.targets.status}; score: ${result.score.value ?? `not scored (${result.score.reason})`}; score readiness: ${result.scoreReadiness.status}; regression: ${result.regression.status}; operational floor: ${result.operationalFloor.status}`,
      );
      if (result.score.value !== null && result.score.breakdown) {
        const breakdown = result.score.breakdown;
        lines.push(
          `  - Score contract: ${breakdown.kind} v${breakdown.version}; ${breakdown.aggregation} non-compensating aggregation.`,
          `  - Formula: ${breakdown.formula.attained}; when breached, ${breakdown.formula.breached}; breached zero target = ${breakdown.formula.zeroTargetBreach}.`,
          `  - Failed outcome: ${breakdown.formula.failedExecution}.`,
          ...breakdown.journeys.flatMap((journey) => [
            `  - Evidence: ${journey.journeyRef}; execution ${journey.executionStatus}; score ${journey.score ?? 'not scored'}; ${journey.reason}`,
            ...journey.metrics.map(
              (metric) =>
                `    - ${metric.metric}: actual ${metric.actual ?? 'unavailable'}, at-most target ${metric.target}, score ${metric.score ?? 'not scored'}.`,
            ),
          ]),
        );
      }
      for (const requirement of result.requirements.results) {
        lines.push(
          `  - Requirement \`${requirement.requirementId}\`: ${requirement.status}; floor: ${requirement.operationalFloor.status}; ratchet: ${requirement.ratchet.status}`,
        );
      }
      for (const gap of result.evidenceGaps) {
        lines.push(`  - Evidence gap: ${gap}`);
      }
    }
    lines.push('');
  }
  return lines.join('\n');
}

function interfaceResult({
  useCaseId,
  interfaceId,
  declaration,
  requirementDefinitions,
  evaluation,
  floorEvaluation,
  metadataReviewed,
}) {
  const reviewedDeclaration = declaration && metadataReviewed;
  const intent = reviewedDeclaration
    ? {
        reviewStatus: 'reviewed',
        applicability: declaration.applicability,
        priority:
          declaration.priority === 'unknown'
            ? 'not-specified'
            : declaration.priority,
        rationale: declaration.rationale,
      }
    : {
        reviewStatus: 'reviewed',
        applicability: 'required',
        priority: 'not-specified',
        rationale: null,
      };
  if (intent.applicability === 'not-applicable') {
    return {
      interfaceId,
      intent,
      delivery: {
        status: 'not-applicable',
        rationale: intent.rationale,
      },
      binding: { status: 'not-applicable', variants: [] },
      evidenceTrust: {
        status: 'not-applicable',
        provenance: 'not-applicable',
        reference: null,
        reason: intent.rationale,
      },
      enforceability: {
        status: 'not-applicable',
        reason: intent.rationale,
      },
      execution: { status: 'not-applicable', evidence: [] },
      requirements: { status: 'not-applicable', results: [] },
      quality: { status: 'not-applicable', verdict: null },
      targets: { status: 'not-applicable', findings: [] },
      score: {
        status: 'not-scored',
        value: null,
        reason: 'Reviewed as not applicable for this use case and interface.',
      },
      scoreReadiness: {
        status: 'not-applicable',
        blocker: null,
        reason: intent.rationale,
        reviewedTargetBasis: null,
        targetProposal: null,
      },
      regression: { status: 'not-applicable', reason: intent.rationale },
      operationalFloor: { status: 'not-applicable', reference: null },
      recommendations: [],
      evidenceGaps: [],
    };
  }
  const normalized = normalizeEvaluation(evaluation);
  normalized.requirements = normalizeRequirementCompliance({
    interfaceId,
    definitions: requirementDefinitions.filter(({ interfaces }) =>
      interfaces.includes(interfaceId),
    ),
    evaluation: evaluation?.requirements,
    floorEvaluation: floorEvaluation?.requirements,
  });
  const gaps = [...normalized.evidenceGaps];
  if (!evaluation) {
    gaps.unshift(
      'No delivery discovery, mapping, or execution evidence was supplied for this interface.',
    );
  }
  return {
    interfaceId,
    intent,
    ...normalized,
    evidenceGaps: [...new Set(gaps)],
  };
}

function normalizeEvaluation(evaluation) {
  const delivery = evaluation?.delivery ?? {
    status: 'unknown',
    rationale:
      'No discovery or execution evidence was supplied for this interface; delivery was not evaluated.',
  };
  if (!DELIVERY.has(delivery.status)) {
    throw new TypeError('interface evaluation delivery status is invalid');
  }
  const score = evaluation?.score ?? {
    status: 'not-scored',
    value: null,
    reason:
      'Reviewed targets and compatible successful measurements are required.',
  };
  if (
    score.value !== null &&
    (!Number.isFinite(score.value) || score.value < 0 || score.value > 100)
  ) {
    throw new TypeError('interface evaluation score must be null or 0..100');
  }
  return {
    delivery: structuredClone(delivery),
    binding: structuredClone(
      evaluation?.binding ?? { status: 'unbound', variants: [] },
    ),
    evidenceTrust: structuredClone(
      evaluation?.evidenceTrust ?? {
        status: 'unknown',
        provenance: 'none',
        reference: null,
        reason: 'No current compatible execution evidence was supplied.',
      },
    ),
    enforceability: structuredClone(
      evaluation?.enforceability ?? {
        status: 'not-eligible-no-evidence',
        reason:
          'No current compatible execution evidence is available for scoring or enforcement.',
      },
    ),
    execution: structuredClone(
      evaluation?.execution ?? { status: 'not-evaluated', evidence: [] },
    ),
    quality: structuredClone(
      evaluation?.quality ?? { status: 'not-evaluated', verdict: null },
    ),
    targets: structuredClone(
      evaluation?.targets ?? { status: 'not-evaluated', findings: [] },
    ),
    score: structuredClone(score),
    scoreReadiness: structuredClone(
      evaluation?.scoreReadiness ?? {
        status: 'evidence-required',
        blocker: 'compatible-successful-evidence',
        reason:
          'Provide compatible successful execution evidence before evaluating score readiness.',
        reviewedTargetBasis: null,
        targetProposal: null,
      },
    ),
    regression: structuredClone(
      evaluation?.regression ?? {
        status: 'not-evaluated',
        reason: 'No compatible operational floor is available.',
      },
    ),
    operationalFloor: structuredClone(
      evaluation?.operationalFloor ?? {
        status: 'not-evaluated',
        reference: null,
      },
    ),
    recommendations: [...(evaluation?.recommendations ?? [])],
    evidenceGaps: [...(evaluation?.evidenceGaps ?? [])],
  };
}

function normalizeRequirementCompliance({
  interfaceId,
  definitions,
  evaluation,
  floorEvaluation,
}) {
  if (definitions.length === 0) {
    return {
      status: 'not-specified',
      results: [],
      reason:
        'No optional supporting requirements were declared for this use case and interface.',
    };
  }
  const current = requirementResultMap(evaluation);
  const floor = requirementResultMap(floorEvaluation);
  const declared = new Set(
    definitions.map(({ requirementId }) => requirementId),
  );
  for (const requirementId of [...current.keys(), ...floor.keys()]) {
    if (!declared.has(requirementId)) {
      throw new TypeError(
        `interface requirement evaluation names undeclared ${requirementId}`,
      );
    }
  }
  const results = definitions.map((definition) => {
    const scopedBindings = definition.bindings.filter(
      (binding) => binding.interfaceId === interfaceId,
    );
    const supplied = current.get(definition.requirementId);
    const floorResult = floor.get(definition.requirementId);
    const status =
      scopedBindings.length === 0
        ? 'unbound'
        : supplied?.status ?? 'unknown';
    const reason =
      status === 'unbound'
        ? 'No reviewed evidence or rule binding exists for this requirement and interface.'
        : supplied?.reason ??
          'A reviewed binding exists, but compatible requirement evidence is unavailable.';
    const floorStatus = floorResult?.status ?? 'not-evaluated';
    return {
      requirementId: definition.requirementId,
      text: definition.text,
      bindings: scopedBindings,
      status,
      reason,
      evidence: [...(supplied?.evidence ?? [])],
      operationalFloor: {
        status: floorStatus,
      },
      ratchet: compareRequirementStatus(floorStatus, status),
    };
  });
  return {
    status: combinedRequirementStatus(results.map(({ status }) => status)),
    results,
    reason:
      'Requirement compliance is reported independently and does not change quality, target attainment, or numerical score.',
  };
}

function requirementResultMap(evaluation) {
  if (evaluation === undefined || evaluation === null) return new Map();
  assertObject(evaluation, 'interface requirement evaluation');
  assertExactKeys(
    evaluation,
    ['results'],
    'interface requirement evaluation',
  );
  if (!Array.isArray(evaluation.results)) {
    throw new TypeError('interface requirement evaluation results must be an array');
  }
  const result = new Map();
  for (const [index, item] of evaluation.results.entries()) {
    const path = `interface requirement evaluation results[${index}]`;
    assertObject(item, path);
    assertExactKeys(item, ['requirementId', 'status', 'reason', 'evidence'], path);
    assertId(item.requirementId, `${path}.requirementId`);
    if (!REQUIREMENT_STATUSES.has(item.status)) {
      throw new TypeError(`${path}.status is invalid`);
    }
    if (typeof item.reason !== 'string' || !item.reason) {
      throw new TypeError(`${path}.reason must be non-empty text`);
    }
    if (
      !Array.isArray(item.evidence) ||
      item.evidence.some((reference) => typeof reference !== 'string' || !reference)
    ) {
      throw new TypeError(`${path}.evidence must be a list of non-empty references`);
    }
    if (result.has(item.requirementId)) {
      throw new TypeError(`${path} repeats ${item.requirementId}`);
    }
    result.set(item.requirementId, item);
  }
  return result;
}

function combinedRequirementStatus(statuses) {
  for (const status of ['noncompliant', 'unbound', 'unknown']) {
    if (statuses.includes(status)) return status;
  }
  return 'compliant';
}

function compareRequirementStatus(floor, current) {
  if (floor === 'not-evaluated') {
    return {
      status: 'not-evaluated',
      reason: 'No compatible trusted-base requirement floor is available.',
    };
  }
  if (floor === current) {
    return {
      status: 'unchanged',
      reason: `Requirement evidence remains ${current}.`,
    };
  }
  const rank = { unbound: 0, unknown: 1, noncompliant: 2, compliant: 3 };
  return {
    status: rank[current] > rank[floor] ? 'improvement' : 'regression',
    reason: `Requirement evidence changed from ${floor} to ${current}.`,
  };
}

function requirementIncompleteBlocks(intent) {
  return (
    intent.applicability === 'required' ||
    ['critical', 'high'].includes(intent.priority)
  );
}

function validateDeclaration(declaration, path) {
  assertObject(declaration, path);
  assertExactKeys(
    declaration,
    [
      'interfaceId',
      'applicability',
      'priority',
      'rationale',
    ],
    path,
  );
  assertInterfaceId(declaration.interfaceId, `${path}.interfaceId`);
  if (!APPLICABILITY.has(declaration.applicability)) {
    throw new TypeError(`${path}.applicability is invalid`);
  }
  if (!PRIORITIES.has(declaration.priority)) {
    throw new TypeError(`${path}.priority is invalid`);
  }
  if (
    declaration.rationale !== null &&
    (typeof declaration.rationale !== 'string' || !declaration.rationale)
  ) {
    throw new TypeError(`${path}.rationale must be null or non-empty text`);
  }
  if (
    declaration.applicability === 'not-applicable' &&
    !declaration.rationale
  ) {
    throw new TypeError(`${path} not-applicable requires a rationale`);
  }
}

function validateRequirements(requirements, path, approvalStatus) {
  if (!Array.isArray(requirements)) {
    throw new TypeError(`${path} must be an array`);
  }
  const ids = new Set();
  for (const [index, requirement] of requirements.entries()) {
    const requirementPath = `${path}[${index}]`;
    assertObject(requirement, requirementPath);
    assertExactKeys(
      requirement,
      ['requirementId', 'text', 'interfaces', 'bindings'],
      requirementPath,
    );
    assertId(requirement.requirementId, `${requirementPath}.requirementId`);
    if (ids.has(requirement.requirementId)) {
      throw new TypeError(`${path} repeats ${requirement.requirementId}`);
    }
    ids.add(requirement.requirementId);
    if (typeof requirement.text !== 'string' || !requirement.text.trim()) {
      throw new TypeError(`${requirementPath}.text must be non-empty`);
    }
    if (
      !Array.isArray(requirement.interfaces) ||
      new Set(requirement.interfaces).size !== requirement.interfaces.length ||
      requirement.interfaces.some(
        (interfaceId) => !DELIVERY_INTERFACE_IDS.includes(interfaceId),
      )
    ) {
      throw new TypeError(`${requirementPath}.interfaces is invalid`);
    }
    if (approvalStatus === 'reviewed' && requirement.interfaces.length === 0) {
      throw new TypeError(
        `${requirementPath} needs explicit interface scope before review`,
      );
    }
    validateRequirementBindings(requirement, requirementPath);
  }
}

function validateRequirementBindings(requirement, path) {
  if (!Array.isArray(requirement.bindings)) {
    throw new TypeError(`${path}.bindings must be an array`);
  }
  const ids = new Set();
  for (const [index, binding] of requirement.bindings.entries()) {
    const bindingPath = `${path}.bindings[${index}]`;
    assertObject(binding, bindingPath);
    assertExactKeys(
      binding,
      ['bindingId', 'interfaceId', 'kind', 'reference'],
      bindingPath,
    );
    assertId(binding.bindingId, `${bindingPath}.bindingId`);
    if (ids.has(binding.bindingId)) {
      throw new TypeError(`${path}.bindings repeats ${binding.bindingId}`);
    }
    ids.add(binding.bindingId);
    assertInterfaceId(binding.interfaceId, `${bindingPath}.interfaceId`);
    if (!requirement.interfaces.includes(binding.interfaceId)) {
      throw new TypeError(`${bindingPath} is outside the requirement scope`);
    }
    assertId(binding.kind, `${bindingPath}.kind`);
    if (typeof binding.reference !== 'string' || !binding.reference.trim()) {
      throw new TypeError(`${bindingPath}.reference must be non-empty`);
    }
  }
}

function validateApproval(approval) {
  assertObject(approval, 'interface intent approval');
  assertExactKeys(
    approval,
    ['status', 'reviewer', 'reviewedAt', 'rationale'],
    'interface intent approval',
  );
  if (!['candidate', 'reviewed'].includes(approval.status)) {
    throw new TypeError('interface intent approval status is invalid');
  }
  if (approval.status === 'candidate') {
    if (
      approval.reviewer !== null ||
      approval.reviewedAt !== null ||
      approval.rationale !== null
    ) {
      throw new TypeError('candidate interface intent cannot claim review');
    }
    return;
  }
  for (const field of ['reviewer', 'reviewedAt', 'rationale']) {
    if (typeof approval[field] !== 'string' || !approval[field]) {
      throw new TypeError(`reviewed interface intent needs ${field}`);
    }
  }
}

function validateMigration(migration, approvalStatus) {
  assertObject(migration, 'interface intent migration');
  assertExactKeys(
    migration,
    ['status', 'legacyRequirements', 'reason'],
    'interface intent migration',
  );
  if (!['not-needed', 'review-required', 'reviewed'].includes(migration.status)) {
    throw new TypeError('interface intent migration status is invalid');
  }
  if (
    !Number.isInteger(migration.legacyRequirements) ||
    migration.legacyRequirements < 0 ||
    typeof migration.reason !== 'string' ||
    !migration.reason
  ) {
    throw new TypeError('interface intent migration is invalid');
  }
  if (
    approvalStatus === 'reviewed' &&
    migration.legacyRequirements > 0 &&
    migration.status !== 'reviewed'
  ) {
    throw new TypeError(
      'legacy requirement migration must be explicitly reviewed',
    );
  }
}

function normalizeUseCases(useCases) {
  if (!Array.isArray(useCases)) {
    throw new TypeError('use cases must be an array');
  }
  const definitions = useCases.map((useCase) => {
    const useCaseId =
      typeof useCase === 'string'
        ? useCase
        : useCase?.id ?? useCase?.useCaseId;
    assertId(useCaseId, 'use case id');
    const legacyRequirements =
      typeof useCase === 'string' ? [] : useCase.requirements ?? [];
    if (
      !Array.isArray(legacyRequirements) ||
      legacyRequirements.some(
        (requirement) =>
          typeof requirement !== 'string' || !requirement.trim(),
      )
    ) {
      throw new TypeError(`${useCaseId} legacy requirements must be text`);
    }
    return {
      useCaseId,
      legacyRequirements: [...new Set(legacyRequirements)].sort(),
    };
  });
  if (
    new Set(definitions.map(({ useCaseId }) => useCaseId)).size !==
    definitions.length
  ) {
    throw new TypeError('use cases must be unique');
  }
  return definitions.sort((left, right) =>
    left.useCaseId.localeCompare(right.useCaseId),
  );
}

function normalizeUseCaseIds(useCases) {
  return normalizeUseCases(useCases).map(({ useCaseId }) => useCaseId);
}

function legacyRequirementId(useCaseId, text) {
  return `legacy-${sha256({ useCaseId, text }).slice(0, 16)}`;
}

function assertInterfaceId(value, path) {
  if (!DELIVERY_INTERFACE_IDS.includes(value)) {
    throw new TypeError(`${path} must be browser-ui, agentic, or api`);
  }
}

function assertId(value, path) {
  if (
    typeof value !== 'string' ||
    !/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/.test(value)
  ) {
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
