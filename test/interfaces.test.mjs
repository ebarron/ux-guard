import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createInterfaceAudit,
  createInterfaceIntentCandidate,
  interfaceIntentHash,
  interfaceRatchetSignals,
  validateInterfaceIntent,
} from '../lib/interfaces.mjs';
import { createRatchetDecision } from '../lib/ratchet.mjs';

function reviewedIntent(useCases = ['create-record']) {
  const intent = createInterfaceIntentCandidate(useCases);
  intent.approval = {
    status: 'reviewed',
    reviewer: 'product-reviewer',
    reviewedAt: '2026-12-01T12:00:00Z',
    rationale: 'Reviewed delivery-interface intent independently.',
  };
  for (const useCase of intent.useCases) {
    for (const declaration of useCase.interfaces) {
      declaration.applicability = 'required';
      declaration.priority = 'high';
    }
  }
  intent.canonicalHash = interfaceIntentHash(intent);
  return validateInterfaceIntent(intent);
}

function evaluation(
  interfaceId,
  regression = 'unchanged',
  requirementResults = [],
) {
  return {
    useCaseId: 'create-record',
    interfaceId,
    delivery: { status: 'delivered', rationale: null },
    binding: {
      status: 'bound',
      variants:
        interfaceId === 'agentic'
          ? [{ id: 'mcp', type: 'mcp', status: 'bound' }]
          : [],
    },
    execution: { status: 'successful', evidence: ['evidence.json'] },
    requirements: { results: requirementResults },
    quality: { status: 'acceptable', verdict: 'acceptable' },
    targets: { status: 'met', findings: [] },
    score: { status: 'scored', value: 100, reason: 'Reviewed target met.' },
    regression: {
      status: regression,
      reason: `${interfaceId} is ${regression}.`,
    },
    operationalFloor: { status: 'available', reference: 'base-sha' },
    recommendations: [],
    evidenceGaps: [],
  };
}

function declareRequirement(
  intent,
  {
    requirementId = 'outcome-visible',
    interfaces = ['browser-ui'],
    bindings = [],
  } = {},
) {
  intent.useCases[0].requirements.push({
    requirementId,
    text: 'The completed outcome is visible.',
    interfaces,
    bindings,
  });
  intent.canonicalHash = interfaceIntentHash(intent);
  return intent;
}

function requirementResult(requirementId, status) {
  return {
    requirementId,
    status,
    reason: `Requirement is ${status}.`,
    evidence: status === 'unbound' ? [] : ['evidence.json'],
  };
}

test('approved use-case intent is inherited while three interfaces audit independently', () => {
  const audit = createInterfaceAudit({
    useCases: ['create-record'],
    evaluations: [evaluation('browser-ui')],
  });
  assert.equal(audit.intent.status, 'use-case-defined');
  assert.deepEqual(
    audit.useCases[0].interfaces.map(({ interfaceId }) => interfaceId),
    ['browser-ui', 'agentic', 'api'],
  );
  const api = audit.useCases[0].interfaces.find(
    ({ interfaceId }) => interfaceId === 'api',
  );
  assert.equal(api.intent.reviewStatus, 'reviewed');
  assert.equal(api.intent.applicability, 'required');
  assert.equal(api.intent.priority, 'not-specified');
  assert.equal(api.delivery.status, 'unknown');
  assert.equal(api.binding.status, 'unbound');
  assert.equal(api.score.status, 'not-scored');
  assert.equal(api.score.value, null);
  assert.equal(api.requirements.status, 'not-specified');
  const signals = interfaceRatchetSignals(audit);
  assert.equal(signals.executionOrEvidence.length, 2);
  assert.equal(signals.advisory.length, 0);
  assert.equal(
    createRatchetDecision({ categories: signals }).recommendedExit,
    2,
  );
});

test('each interface ratchets independently without compensating regressions', () => {
  const audit = createInterfaceAudit({
    useCases: ['create-record'],
    intent: reviewedIntent(),
    evaluations: [
      evaluation('browser-ui', 'improvement'),
      evaluation('agentic', 'regression'),
      evaluation('api', 'unchanged'),
    ],
  });
  const signals = interfaceRatchetSignals(audit);
  assert.equal(signals.improvement[0].interfaceId, 'browser-ui');
  assert.equal(signals.codeRegression[0].interfaceId, 'agentic');
  assert.equal(
    createRatchetDecision({ categories: signals }).recommendedExit,
    1,
  );
  assert.equal(audit.presentation.aggregateScore, null);
});

test('newly reviewed required binding fails closed', () => {
  const audit = createInterfaceAudit({
    useCases: ['create-record'],
    intent: reviewedIntent(),
    evaluations: [evaluation('browser-ui')],
  });
  const signals = interfaceRatchetSignals(audit);
  assert.deepEqual(
    signals.executionOrEvidence.map(({ interfaceId }) => interfaceId).sort(),
    ['agentic', 'api'],
  );
  assert.equal(
    createRatchetDecision({ categories: signals }).recommendedExit,
    2,
  );
});

test('not-applicable requires rationale, remains distinct, and is unscored', () => {
  const intent = reviewedIntent();
  const api = intent.useCases[0].interfaces.find(
    ({ interfaceId }) => interfaceId === 'api',
  );
  api.applicability = 'not-applicable';
  api.rationale = 'The reviewed outcome cannot reasonably be delivered by API.';
  intent.canonicalHash = interfaceIntentHash(intent);
  validateInterfaceIntent(intent);
  const audit = createInterfaceAudit({
    useCases: ['create-record'],
    intent,
    evaluations: [
      evaluation('browser-ui'),
      evaluation('agentic'),
    ],
  });
  const result = audit.useCases[0].interfaces.find(
    ({ interfaceId }) => interfaceId === 'api',
  );
  assert.equal(result.delivery.status, 'not-applicable');
  assert.equal(result.score.value, null);
  assert.match(result.score.reason, /not applicable/);
  assert.equal(
    interfaceRatchetSignals(audit).executionOrEvidence.length,
    0,
  );

  api.rationale = null;
  intent.canonicalHash = interfaceIntentHash(intent);
  assert.throws(() => validateInterfaceIntent(intent), /requires a rationale/);
});

test('interface intent keeps product ownership separate from definitions', () => {
  const intent = createInterfaceIntentCandidate(['create-record']);
  const definition = intent.useCases[0];
  assert.equal(Object.hasOwn(definition, 'owner'), false);
  assert.ok(
    definition.interfaces.every(
      (declaration) => !Object.hasOwn(declaration, 'owner'),
    ),
  );
});

test('requirements are optional supporting intent and never manufacture a score', () => {
  const intent = reviewedIntent();
  const audit = createInterfaceAudit({
    useCases: ['create-record'],
    intent,
    evaluations: [
      {
        ...evaluation('browser-ui'),
        targets: { status: 'not-evaluated', findings: [] },
        score: {
          status: 'not-scored',
          value: null,
          reason: 'No reviewed measurable targets exist.',
        },
      },
      evaluation('agentic'),
      evaluation('api'),
    ],
  });
  const browser = audit.useCases[0].interfaces[0];
  assert.equal(browser.requirements.status, 'not-specified');
  assert.deepEqual(browser.requirements.results, []);
  assert.equal(browser.score.status, 'not-scored');
  assert.equal(browser.score.value, null);
});

test('requirement compliance distinguishes unbound, unknown, noncompliant, and compliant', () => {
  const statuses = {};
  for (const status of ['unbound', 'unknown', 'noncompliant', 'compliant']) {
    const intent = reviewedIntent();
    declareRequirement(intent, {
      bindings:
        status === 'unbound'
          ? []
          : [
              {
                bindingId: 'browser-rule',
                interfaceId: 'browser-ui',
                kind: 'journey-rule',
                reference: 'create-record.outcome-visible',
              },
            ],
    });
    const results =
      ['noncompliant', 'compliant'].includes(status)
        ? [requirementResult('outcome-visible', status)]
        : [];
    const audit = createInterfaceAudit({
      useCases: ['create-record'],
      intent,
      evaluations: [
        evaluation('browser-ui', 'unchanged', results),
        evaluation('agentic'),
        evaluation('api'),
      ],
    });
    statuses[status] = audit.useCases[0].interfaces[0].requirements;
  }
  assert.equal(statuses.unbound.status, 'unbound');
  assert.equal(statuses.unknown.status, 'unknown');
  assert.equal(statuses.noncompliant.status, 'noncompliant');
  assert.equal(statuses.compliant.status, 'compliant');
});

test('incomplete requirement evidence follows reviewed priority and requiredness', () => {
  const phased = reviewedIntent();
  const browserIntent = phased.useCases[0].interfaces.find(
    ({ interfaceId }) => interfaceId === 'browser-ui',
  );
  browserIntent.applicability = 'optional';
  browserIntent.priority = 'medium';
  declareRequirement(phased);
  const phasedSignals = interfaceRatchetSignals(
    createInterfaceAudit({
      useCases: ['create-record'],
      intent: phased,
      evaluations: [
        evaluation('browser-ui'),
        evaluation('agentic'),
        evaluation('api'),
      ],
    }),
  );
  assert.equal(phasedSignals.executionOrEvidence.length, 0);
  assert.equal(
    phasedSignals.advisory.some(
      ({ type }) => type === 'requirement-unbound',
    ),
    true,
  );

  const critical = structuredClone(phased);
  critical.useCases[0].interfaces.find(
    ({ interfaceId }) => interfaceId === 'browser-ui',
  ).priority = 'critical';
  critical.canonicalHash = interfaceIntentHash(critical);
  const criticalSignals = interfaceRatchetSignals(
    createInterfaceAudit({
      useCases: ['create-record'],
      intent: validateInterfaceIntent(critical),
      evaluations: [
        evaluation('browser-ui'),
        evaluation('agentic'),
        evaluation('api'),
      ],
    }),
  );
  assert.equal(
    criticalSignals.executionOrEvidence.some(
      ({ type }) => type === 'requirement-unbound',
    ),
    true,
  );
});

test('requirement evidence ratchets independently by interface', () => {
  const intent = reviewedIntent();
  declareRequirement(intent, {
    interfaces: ['browser-ui', 'agentic'],
    bindings: [
      {
        bindingId: 'browser-rule',
        interfaceId: 'browser-ui',
        kind: 'journey-rule',
        reference: 'create-record.outcome-visible',
      },
      {
        bindingId: 'agentic-rule',
        interfaceId: 'agentic',
        kind: 'mcp-journey-rule',
        reference: 'create-record.outcome-visible',
      },
    ],
  });
  const audit = createInterfaceAudit({
    useCases: ['create-record'],
    intent,
    floorEvaluations: [
      evaluation(
        'browser-ui',
        'unchanged',
        [requirementResult('outcome-visible', 'noncompliant')],
      ),
      evaluation(
        'agentic',
        'unchanged',
        [requirementResult('outcome-visible', 'compliant')],
      ),
      evaluation('api'),
    ],
    evaluations: [
      evaluation(
        'browser-ui',
        'unchanged',
        [requirementResult('outcome-visible', 'compliant')],
      ),
      evaluation(
        'agentic',
        'unchanged',
        [requirementResult('outcome-visible', 'noncompliant')],
      ),
      evaluation('api'),
    ],
  });
  const signals = interfaceRatchetSignals(audit);
  assert.equal(
    signals.improvement.find(({ interfaceId }) => interfaceId === 'browser-ui')
      .requirementId,
    'outcome-visible',
  );
  assert.equal(
    signals.codeRegression.find(({ interfaceId }) => interfaceId === 'agentic')
      .requirementId,
    'outcome-visible',
  );
  assert.equal(
    createRatchetDecision({ categories: signals }).recommendedExit,
    1,
  );
});

test('requirement intent changes are policy candidates until reviewed', () => {
  const candidate = createInterfaceIntentCandidate(['create-record']);
  declareRequirement(candidate, { interfaces: [] });
  const audit = createInterfaceAudit({
    useCases: ['create-record'],
    intent: validateInterfaceIntent(candidate),
  });
  const signals = interfaceRatchetSignals(audit);
  assert.equal(signals.policyCandidate[0].type, 'interface-intent-candidate');
  assert.equal(
    createRatchetDecision({ categories: signals }).recommendedExit,
    2,
  );
});

test('legacy free-text requirements become deterministic unreviewed migration candidates', () => {
  const savedReview = {
    revision: 4,
    proposals: { 'create-record': { action: 'approve' } },
  };
  const before = structuredClone(savedReview);
  const first = createInterfaceIntentCandidate([
    {
      id: 'create-record',
      requirements: ['The completed outcome is visible.'],
    },
  ]);
  const second = createInterfaceIntentCandidate([
    {
      id: 'create-record',
      requirements: ['The completed outcome is visible.'],
    },
  ]);
  assert.equal(first.migration.status, 'review-required');
  assert.equal(first.migration.legacyRequirements, 1);
  assert.deepEqual(first, second);
  assert.deepEqual(first.useCases[0].requirements[0].interfaces, []);
  assert.deepEqual(first.useCases[0].requirements[0].bindings, []);
  assert.deepEqual(savedReview, before);

  const reviewed = structuredClone(first);
  reviewed.approval = {
    status: 'reviewed',
    reviewer: 'product-reviewer',
    reviewedAt: '2026-12-01T12:00:00Z',
    rationale: 'Reviewed legacy requirement scope.',
  };
  reviewed.useCases[0].requirements[0].interfaces = ['browser-ui'];
  reviewed.canonicalHash = interfaceIntentHash(reviewed);
  assert.throws(
    () => validateInterfaceIntent(reviewed),
    /migration must be explicitly reviewed/,
  );
  reviewed.migration.status = 'reviewed';
  reviewed.migration.reason =
    'Legacy requirement scope and binding gaps were explicitly reviewed.';
  reviewed.canonicalHash = interfaceIntentHash(reviewed);
  validateInterfaceIntent(reviewed);
});
