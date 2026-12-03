import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createInterfaceEvidenceReport,
  interfaceEvidenceEvaluations,
  interfaceEvidenceHash,
  parseInterfaceEvidenceReport,
  serializeInterfaceEvidenceReport,
} from '../lib/interface-evidence.mjs';

function report(interfaceId = 'agentic') {
  return createInterfaceEvidenceReport({
    interfaceId,
    producer: {
      name: 'assessment-harness',
      version: '1',
      command: 'go test ./server -run TestAssessment',
    },
    repository: {
      commit: 'a'.repeat(40),
      dirty: true,
    },
    useCases: [
      {
        useCaseId: 'maintain-monitored-device',
        mapping: {
          status: 'candidate',
          source: 'ux/candidates/maintain-device.candidate.json',
          rationale:
            'The saved review approves intent; this executable lane mapping still needs review.',
        },
        delivery: {
          status: 'delivered',
          rationale: 'The producer discovered and exercised the capability.',
          evidence: ['console-mcp/server/server.go'],
        },
        journeys: [
          {
            journeyId: 'device-lifecycle',
            variantId: 'mcp-tools',
            label: 'Monitored-device lifecycle tools',
            status: 'successful',
            metrics: { steps: 5, toolCalls: 5 },
            assertions: [
              {
                assertionId: 'discovery',
                status: 'pass',
                dimension: 'clarity',
                summary: 'The device can be discovered before mutation.',
                evidence: ['tool:list_devices'],
              },
              {
                assertionId: 'removal-approval',
                status: 'pass',
                dimension: 'feedback-and-recovery',
                summary: 'Removal is identified as destructive before execution.',
                evidence: ['tool:remove_device'],
              },
            ],
          },
        ],
      },
    ],
  });
}

test('interface evidence round-trips with a canonical hash', () => {
  const value = report();
  assert.equal(value.canonicalHash, interfaceEvidenceHash(value));
  assert.deepEqual(
    parseInterfaceEvidenceReport(serializeInterfaceEvidenceReport(value)),
    value,
  );
});

test('local candidate execution is auditable and reports exact score readiness', () => {
  const value = report();
  const [evaluation] = interfaceEvidenceEvaluations(value, {
    path: 'test-results/agentic.json',
    sha256: 'b'.repeat(64),
  });
  assert.equal(evaluation.delivery.status, 'delivered');
  assert.equal(evaluation.binding.status, 'observed');
  assert.equal(
    evaluation.binding.variants[0].label,
    'Monitored-device lifecycle tools',
  );
  assert.equal(evaluation.execution.status, 'successful');
  assert.equal(evaluation.quality.status, 'acceptable');
  assert.equal(evaluation.evidenceTrust.status, 'candidate-untrusted');
  assert.equal(evaluation.enforceability.status, 'not-eligible-local-evidence');
  assert.equal(evaluation.score.value, null);
  assert.equal(evaluation.score.status, 'pending-target-review');
  assert.equal(evaluation.scoreReadiness.status, 'target-values-required');
  assert.deepEqual(evaluation.scoreReadiness.targetProposal.fields, [
    'journeyRef',
    'metric',
    'operator',
    'value',
  ]);
  assert.deepEqual(
    evaluation.scoreReadiness.targetProposal.candidates.map(
      ({ metric, value, observedValue }) => ({
        metric,
        value,
        observedValue,
      }),
    ),
    [
      { metric: 'steps', value: null, observedValue: 5 },
      { metric: 'toolCalls', value: null, observedValue: 5 },
    ],
  );
  assert.deepEqual(evaluation.evidenceGaps, []);
});

test('reviewed targets produce a provisional local score without CI provenance', () => {
  const value = report();
  const [evaluation] = interfaceEvidenceEvaluations(value, {
    path: 'test-results/agentic.json',
    sha256: 'b'.repeat(64),
    targets: {
      approval: { status: 'reviewed' },
      canonicalHash: `sha256:${'c'.repeat(64)}`,
      metrics: [
        {
          journeyRef:
            'journey.maintain-monitored-device.agentic.mcp-tools',
          metric: 'steps',
          operator: 'at-most',
          value: 5,
        },
      ],
    },
    targetProvenance: {
      type: 'working-tree-reviewed-targets',
      path: 'ux/journey-targets.json',
      sha256: 'd'.repeat(64),
      canonicalHash: `sha256:${'c'.repeat(64)}`,
    },
  });
  assert.equal(evaluation.evidenceTrust.status, 'candidate-untrusted');
  assert.equal(evaluation.score.status, 'scored');
  assert.equal(evaluation.score.value, 100);
  assert.equal(
    evaluation.score.breakdown.journeys[0].label,
    'Monitored-device lifecycle tools',
  );
  assert.equal(evaluation.scoreReadiness.status, 'ready-local');
  assert.equal(
    evaluation.score.breakdown.basis.targetHash,
    `sha256:${'c'.repeat(64)}`,
  );
  assert.equal(
    evaluation.score.breakdown.basis.provenance.path,
    'ux/journey-targets.json',
  );
  assert.deepEqual(evaluation.score.breakdown.evidence, {
    type: 'local-interface-evidence',
    label: 'Local audit run',
    path: 'test-results/agentic.json',
    sha256: 'b'.repeat(64),
    canonicalHash: value.canonicalHash,
    producer: value.producer,
    repository: value.repository,
  });
});

test('executed outcome failures remain explicit and score zero', () => {
  const value = report('browser-ui');
  value.useCases[0].journeys[0].status = 'failed';
  value.useCases[0].journeys[0].assertions[0].status = 'finding';
  value.canonicalHash = interfaceEvidenceHash(value);
  const [evaluation] = interfaceEvidenceEvaluations(value);
  assert.equal(evaluation.execution.status, 'failed');
  assert.equal(evaluation.quality.status, 'failed');
  assert.equal(evaluation.quality.findings.length, 1);
  assert.equal(evaluation.evidenceTrust.status, 'candidate-untrusted');
  assert.equal(evaluation.score.status, 'scored');
  assert.equal(evaluation.score.value, 0);
  assert.equal(
    evaluation.score.breakdown.journeys[0].executionStatus,
    'failed',
  );
  assert.equal(
    evaluation.score.breakdown.formula.failedExecution,
    '0 when compatible executed evidence proves a required journey outcome failed',
  );
  assert.equal(
    evaluation.scoreReadiness.status,
    'failed-outcome-scored',
  );
});

test('named outcomes preserve passed stages beside an aggregate failed journey', () => {
  const value = report('browser-ui');
  const journey = value.useCases[0].journeys[0];
  journey.status = 'failed';
  journey.assertions[0].label = 'Login';
  journey.assertions[1].label = 'Logout';
  journey.assertions[1].status = 'finding';
  journey.assertions[1].summary =
    'Logout left the protected session usable.';
  value.canonicalHash = interfaceEvidenceHash(value);
  const [evaluation] = interfaceEvidenceEvaluations(value);
  assert.deepEqual(
    evaluation.execution.outcomes.map(({ label, status }) => ({
      label,
      status,
    })),
    [
      { label: 'Login', status: 'passed' },
      { label: 'Logout', status: 'failed' },
    ],
  );
  assert.equal(evaluation.quality.findings.length, 1);
  assert.equal(evaluation.quality.findings[0].assertionId, 'removal-approval');
  assert.equal(evaluation.score.value, 0);
});

test('a failed journey requires an executed finding assertion', () => {
  const value = report('browser-ui');
  value.useCases[0].journeys[0].status = 'failed';
  value.canonicalHash = interfaceEvidenceHash(value);
  assert.throws(
    () => parseInterfaceEvidenceReport(JSON.stringify(value)),
    /failed requires an executed finding assertion/,
  );
});

test('assessment evidence can report a discovered interface as absent', () => {
  const value = report();
  value.useCases[0].delivery = {
    status: 'absent',
    rationale:
      'Tool discovery found no implementation for the approved capability.',
    evidence: ['console-mcp/server/server.go'],
  };
  value.useCases[0].journeys[0].status = 'unexecutable';
  value.canonicalHash = interfaceEvidenceHash(value);
  const [evaluation] = interfaceEvidenceEvaluations(value);
  assert.equal(evaluation.delivery.status, 'absent');
  assert.equal(evaluation.execution.status, 'unexecutable');
  assert.equal(evaluation.score.status, 'not-scored');
  assert.equal(evaluation.score.value, null);
});

test('local evidence cannot rewrite its mapping provenance as policy', () => {
  const value = report();
  value.useCases[0].mapping.status = 'reviewed';
  value.canonicalHash = interfaceEvidenceHash(value);
  assert.throws(
    () => parseInterfaceEvidenceReport(JSON.stringify(value)),
    /mapping\.status must be candidate/,
  );
});
