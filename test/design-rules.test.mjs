import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { main } from '../lib/cli.mjs';
import {
  DEFAULT_DESIGN_RULES_PATH,
  applicableDesignRules,
  createDesignRuleEvidence,
  designRuleContentDigest,
  evaluateScreenDesignRules,
  listDesignRules,
  parseDesignRules,
  verifyDesignRules,
} from '../lib/design-rules.mjs';
import { createInterfaceEvidenceReport, serializeInterfaceEvidenceReport } from '../lib/interface-evidence.mjs';
import { sha256 } from '../lib/run-contract.mjs';

const ID = 'UX-DESIGN-001';
const ROUTE = '/clubs/:slug/events';
const SHA = 'a'.repeat(40);
const RECEIPT = 'ux-guard/evidence/design-rules.json';
const REPORT = 'ux-guard/evidence/browser.json';
const MANAGER = {
  route: ROUTE, interactionType: 'management-action', roles: ['manager'], permissions: ['manage-events'], profile: 'wide',
};
const PARTICIPANT = { ...MANAGER, roles: ['member'], permissions: [] };
const AS_OF = '2026-02-05';

function rule() {
  return {
    id: ID, revision: 1, state: 'proposed', name: 'Management action placement',
    description: 'Place management actions near what they manage.',
    rationale: 'Keep page controls discoverable without scrolling through the schedule.',
    severity: 'medium',
    scope: [{ routes: [ROUTE, '/clubs/:slug/discussions'], interactionTypes: ['management-action', 'participation-action'] }],
    references: { patterns: ['ui-pattern.semantic.dense-row-icon-action'], useCases: ['manage-events'] },
    criteria: [
      { id: 'header', method: 'deterministic', expectation: 'Use the page header.',
        scope: [{ permissionsAll: ['manage-events'] }],
        cases: [{ id: 'manager-wide', context: { ...MANAGER }, binding: binding('header') }] },
      { id: 'item-target', method: 'deterministic', expectation: 'Edit the selected item.',
        cases: [{ id: 'manager-wide', context: { ...MANAGER }, binding: binding('item-target') }] },
      { id: 'hidden', method: 'deterministic', expectation: 'Hide restricted controls from unauthorized members.',
        scope: [{ permissionsNone: ['manage-events'] }],
        cases: [{ id: 'member-wide', context: { ...PARTICIPANT }, binding: binding('hidden', 'member-wide') }] },
      { id: 'discoverable', method: 'evidence-review', expectation: 'Keep controls discoverable without clutter.' },
    ],
  };
}

function registry(...rules) { return { kind: 'ux-guard-design-rules', version: 1, rules }; }

function approve(input = rule()) {
  return {
    ...input, state: 'approved',
    approval: {
      reviewer: 'product-owner', reviewedAt: '2026-02-01T10:00:00Z',
      rationale: 'Reviewed for these routes and roles.', contentDigest: designRuleContentDigest(input),
    },
  };
}

function binding(assertionId, variantId = 'manager-wide') {
  return { useCaseId: 'manage-events', journeyId: variantId, variantId, assertionId };
}

function assertion(assertionId, status) {
  return { assertionId, status, dimension: 'consistency', summary: `Observed ${assertionId}`, evidence: [`test:${assertionId}`] };
}

function browserReport({ commit = SHA, dirty = false, managerStatus = 'failed', interfaceId = 'browser-ui' } = {}) {
  const report = createInterfaceEvidenceReport({
    interfaceId, producer: { name: 'fixture', version: '1', command: 'existing test runner' },
    repository: { commit, dirty },
    useCases: [{
      useCaseId: 'manage-events', mapping: { status: 'candidate', source: 'fixture', rationale: 'Exact test cases' },
      delivery: { status: 'delivered', rationale: 'Feature present', evidence: ['test:events'] },
      journeys: [
        {
          journeyId: 'manager-wide', variantId: 'manager-wide', status: managerStatus, metrics: {},
          assertions: [assertion('header', 'pass'), assertion('item-target', 'finding')],
        },
        {
          journeyId: 'member-wide', variantId: 'member-wide', status: 'successful', metrics: {},
          assertions: [assertion('hidden', 'pass')],
        },
      ],
    }],
  });
  return serializeInterfaceEvidenceReport(report);
}

function evidenceFor(input, report, keys = ['header', 'item-target', 'hidden']) {
  return createDesignRuleEvidence({
    reports: [{ path: REPORT, sha256: `sha256:${sha256(report)}` }],
    cases: input.criteria.filter(({ id }) => keys.includes(id)).flatMap((criterion) =>
      criterion.cases.map((entry) => ({
        ruleId: input.id, revision: input.revision, contentDigest: designRuleContentDigest(input),
        criterionId: criterion.id, caseId: entry.id, context: entry.context, reportPath: REPORT,
        assertion: entry.binding,
      })),
    ),
  });
}

function verify(input, options = {}) {
  return verifyDesignRules(registry(input), { asOf: AS_OF, ...options });
}

function row(report, criterion, caseId) {
  return report.rules[0].rows.find(({ criterionId, caseId: id }) => criterionId === criterion && (caseId === undefined || id === caseId));
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'ux-guard-design-rules-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function write(root, path, value) { writeFileSync(join(root, path), `${JSON.stringify(value, null, 2)}\n`); }

async function cli(root, ...args) {
  let stdout = '';
  let stderr = '';
  const status = await main(['design-rules', ...args, '--root', root], {
    out: { write: (text) => { stdout += text; } },
    err: { write: (text) => { stderr += text; } },
  });
  return { status, stdout, stderr };
}

test('design rule revisions keep reviewed content and history independent', () => {
  const v1 = approve();
  const v2 = { ...rule(), revision: 2, rationale: 'A new proposal for the same stable rule.' };
  assert.deepEqual(listDesignRules(registry(v1, v2)).map(({ revision, state }) => [revision, state]),
    [[2, 'proposed'], [1, 'approved']]);
  assert.throws(() => listDesignRules(registry({ ...v1, description: 'Changed approved content' })), /does not bind/);
  assert.throws(() => listDesignRules(registry(v1, approve(v2))), /multiple approved/);
  assert.throws(() => listDesignRules(registry(v1, v1)), /duplicate/);
  const retired = { ...v1, state: 'superseded',
    retirement: { rationale: 'Replaced by the next revision.', supersededBy: { id: ID, revision: 2 } } };
  assert.throws(() => listDesignRules(registry(retired, v2)), /invalid supersession target/);
  assert.equal(listDesignRules(registry(retired, approve(v2)))[1].contentDigest, v1.approval.contentDigest);
  const other = approve({ ...rule(), id: 'UX-DESIGN-002' });
  const retireWith = (input, id) => ({ ...input, state: 'superseded', retirement: {
    rationale: 'Replacement', supersededBy: { id, revision: 1 },
  } });
  assert.throws(() => listDesignRules(registry(retireWith(v1, other.id), retireWith(other, ID))), /cyclic/);
});

test('design rule schema rejects ambiguous scopes and unreviewable bindings', () => {
  assert.throws(() => parseDesignRules('['), /not valid JSON/);
  assert.throws(() => parseDesignRules(JSON.stringify({ ...registry(), version: 2 })), /unsupported/);
  for (const scope of [[{}], [{ global: true, profiles: ['wide'] }], [{ routes: ['/clubs/*'] }],
    [{ routes: ['/clubs/%2e%2e'] }], [{ routes: ['/clubs/:slug/:slug'] }],
    [{ permissionsAll: ['same'], permissionsNone: ['same'] }]]) {
    assert.throws(() => listDesignRules(registry({ ...rule(), scope })), /scope/);
  }
  const input = rule();
  input.criteria[0].cases[0].context = PARTICIPANT;
  assert.throws(() => listDesignRules(registry(input)), /must establish/);
  input.criteria[0].cases[0].context = MANAGER;
  input.criteria[0].method = 'judgment';
  assert.throws(() => listDesignRules(registry(input)), /non-deterministic/);
  assert.throws(() => listDesignRules(registry({ ...rule(), blocking: true })), /not supported/);
  assert.throws(() => listDesignRules(registry({ ...rule(), references: { screenshots: ['../outside.png'] } })), /within the repository/);
  assert.throws(() => listDesignRules(registry({ ...rule(), state: 'approved' })), /exact owner approval/);
});

test('design-rule check labels require an executable reference and do not resolve findings', () => {
  const input = rule();
  const criterion = input.criteria[0];
  for (const metadata of [{ sourceCheck: 'ui.other' }, { browserCheck: 'policy.other' }]) {
    criterion.executableChecks = [metadata];
    assert.throws(() => listDesignRules(registry(input)), /requires contractId or ruleId; browserCheck and sourceCheck are metadata only/);
  }
  criterion.executableChecks = [{ contractId: 'ui.real', sourceCheck: 'ui.other', browserCheck: 'policy.other' }];
  const evaluated = evaluateScreenDesignRules(registry(approve(input)), MANAGER, {
    contractEvaluation: {
      matchedContracts: ['ui.real'],
      findings: [{ status: 'violation', contractId: 'ui.other' }],
    },
    browserEvaluation: {
      matchedRules: ['policy.other'],
      findings: [{ status: 'violation', ruleId: 'policy.other', route: ROUTE }],
    },
  });
  assert.equal(evaluated.rules[0].criteria[0].hasExecutableCheck, true);
  assert.equal(evaluated.rules[0].criteria[0].status, 'passed');
  assert.equal(evaluated.rules[0].criteria[0].findingCount, 0);
});

test('design rule applicability explains matches and missing permission context', () => {
  const input = approve();
  const draft = { ...rule(), revision: 2 };
  const artifact = registry(input, draft);
  const incomplete = applicableDesignRules(artifact, { route: '/clubs/alpha/events', interactionType: 'management-action' });
  assert.equal(incomplete.length, 1);
  assert.equal(incomplete[0].match.status, 'applies');
  assert.deepEqual(incomplete[0].criteria[0].match.scopes[1].clauses[0].missingContext, ['permissions']);
  const unauthorized = applicableDesignRules(artifact, PARTICIPANT)[0];
  assert.equal(unauthorized.criteria[0].match.status, 'not-applicable');
  assert.equal(unauthorized.criteria[2].match.status, 'applies');
  assert.equal(applicableDesignRules(artifact, { route: ROUTE })[0].match.status, 'needs-context');
  assert.equal(applicableDesignRules(artifact, { ...MANAGER, route: '/clubs/alpha/discussions' })[0].id, ID);
  assert.equal(applicableDesignRules(artifact, { route: '/clubs/alpha/events/archive' }).length, 0);
  assert.deepEqual(applicableDesignRules(artifact, MANAGER, { includeProposed: true }).map(({ state }) => state),
    ['proposed', 'approved']);
  const exact = approve({ ...rule(), scope: [{ routes: ['/clubs/alpha/events'] }],
    criteria: [{ id: 'visible', method: 'judgment', expectation: 'Review discoverability.' }] });
  assert.equal(applicableDesignRules(registry(exact), { route: ROUTE })[0].match.status, 'needs-context');
});

test('design rule exceptions waive only the reviewed case until expiry', () => {
  const input = rule();
  input.criteria[0].exceptions = [{
    id: 'temporary-layout', caseIds: ['manager-wide'], rationale: 'Temporary reviewed alternative.', expiresOn: AS_OF,
  }];
  const approved = approve(input);
  const current = verify(approved);
  assert.equal(row(current, 'header').status, 'exempt');
  assert.equal(row(current, 'item-target').status, 'unverified');
  const expired = row(verify(approved, { asOf: '2026-02-06' }), 'header');
  assert.equal(expired.status, 'unverified');
  assert.equal(expired.expiredException.id, 'temporary-layout');
  assert.equal(row(verify(approved, { context: PARTICIPANT }), 'header').status, 'not-applicable');
  assert.equal(verify(input).rules.length, 0);
  input.criteria[0].exceptions.push({ ...input.criteria[0].exceptions[0], id: 'overlap' });
  assert.throws(() => approveAndValidate(input), /overlapping exception/);
});

function approveAndValidate(input) { return listDesignRules(registry(approve(input))); }

test('design rule verification reads exact Browser assertions without compensating outcomes', () => {
  const input = approve();
  const report = browserReport();
  const evidence = evidenceFor(input, report);
  const result = verify(input, { evidence, readReport: () => report, checkout: { commit: SHA, dirty: false } });
  assert.equal(result.mode, 'advisory');
  assert.deepEqual(result.counts, { passed: 2, failed: 1, unverified: 1, stale: 0, exempt: 0, 'not-applicable': 0 });
  assert.equal(row(result, 'header').evidence.trust, 'candidate-untrusted');
  assert.equal(row(result, 'item-target').observation.summary, 'Observed item-target');
  assert.equal(row(result, 'discoverable').reason, 'review-required');
  assert.deepEqual(result.unusedCases, []);
});

test('design rule verification keeps stale and partial evidence visible', () => {
  const input = approve();
  const report = browserReport();
  const evidence = evidenceFor(input, report);
  const options = { evidence, readReport: () => report, checkout: { commit: SHA, dirty: false } };
  assert.equal(row(verify(input, { ...options, checkout: { commit: 'b'.repeat(40), dirty: false } }), 'header').status, 'stale');
  assert.equal(row(verify(input, { ...options, checkout: { commit: SHA, dirty: true } }), 'header').status, 'unverified');
  assert.equal(row(verify(input, { ...options, checkout: null }), 'header').status, 'unverified');
  const v2 = approve({ ...rule(), revision: 2 });
  assert.equal(row(verify(v2, options), 'header').reason, 'rule-revision-or-content-changed');
  const altered = structuredClone(evidence);
  altered.cases[0].context = { ...MANAGER, profile: 'narrow' };
  assert.equal(row(verify(input, { ...options, evidence: altered }), 'header').reason, 'case-context-changed');
  altered.cases[0].context = MANAGER;
  altered.cases[0].assertion = binding('unrelated');
  assert.equal(row(verify(input, { ...options, evidence: altered }), 'header').reason, 'assertion-binding-changed');
  assert.equal(row(verify(input, { ...options, context: { feature: 'unrecorded' } }), 'header').reason,
    'case-does-not-establish-query-context');
});

test('design rule verification never turns skipped missing or dirty execution into a pass', () => {
  const input = approve();
  for (const managerStatus of ['skipped', 'infrastructure-error', 'unexecutable']) {
    const report = browserReport({ managerStatus });
    const result = verify(input, { evidence: evidenceFor(input, report), readReport: () => report,
      checkout: { commit: SHA, dirty: false } });
    assert.equal(row(result, 'header').reason, `journey-${managerStatus}`);
    assert.equal(row(result, 'hidden').status, 'passed');
  }
  const dirty = browserReport({ dirty: true });
  assert.equal(row(verify(input, { evidence: evidenceFor(input, dirty), readReport: () => dirty,
    checkout: { commit: SHA, dirty: false } }), 'header').status, 'unverified');
  const missing = rule();
  missing.criteria[0].cases[0].binding = binding('not-in-report');
  const report = browserReport();
  for (const [variantId, proof] of [
    ['manager-wide', 'bound-assertion-not-observed'], ['other-variant', 'bound-journey-not-observed'],
  ]) {
    missing.criteria[0].cases[0].binding.variantId = variantId;
    const current = approve(missing);
    assert.equal(row(verify(current, { evidence: evidenceFor(current, report), readReport: () => report,
      checkout: { commit: SHA, dirty: false } }), 'header').reason, proof);
  }
});

test('design rule evidence rejects substitutions and cross-context assertion reuse', () => {
  const input = approve();
  const report = browserReport();
  const evidence = evidenceFor(input, report);
  assert.throws(() => verify(input, { evidence, readReport: () => `${report}\n` }), /does not match its SHA-256/);
  const wrongInterface = browserReport({ interfaceId: 'api' });
  assert.throws(() => verify(input, { evidence: evidenceFor(input, wrongInterface), readReport: () => wrongInterface }),
    /must be a Browser UI report/);
  const duplicate = structuredClone(evidence);
  duplicate.cases.push(duplicate.cases[0]);
  assert.throws(() => verify(input, { evidence: duplicate, readReport: () => report }), /duplicate evidence case/);
  const reused = structuredClone(evidence);
  reused.cases[2].assertion = reused.cases[0].assertion;
  assert.throws(() => verify(input, { evidence: reused, readReport: () => report }), /different case contexts/);
});

test('design rules CLI is read-only with no registry and rejects unsafe or explicitly missing paths', async (t) => {
  const root = fixture(t);
  const empty = await cli(root, 'applicable', '--route', ROUTE, '--format', 'json');
  assert.equal(empty.status, 0, empty.stderr);
  assert.equal(JSON.parse(empty.stdout).status, 'not-configured');
  assert.deepEqual(readdirSync(root), []);
  const missing = await cli(root, 'list', '--rules', 'missing.json');
  assert.equal(missing.status, 2);
  const outside = await cli(root, 'list', '--rules', '../outside.json');
  assert.equal(outside.status, 2);
  if (process.platform !== 'win32') {
    const target = fixture(t);
    write(target, 'rules.json', registry());
    symlinkSync(join(target, 'rules.json'), join(root, 'linked.json'));
    assert.match((await cli(root, 'list', '--rules', 'linked.json')).stderr, /not a symbolic link/);
  }
});

test('design rules CLI emits stable guidance and separates history from approved intent', async (t) => {
  const root = fixture(t);
  mkdirSync(join(root, 'ux-guard'));
  write(root, DEFAULT_DESIGN_RULES_PATH, registry(approve(), { ...rule(), revision: 2 }));
  const args = ['applicable', '--route', ROUTE, '--interaction', 'management-action', '--no-permissions', '--format', 'json'];
  const result = await cli(root, ...args);
  assert.equal(result.status, 0, result.stderr);
  assert.equal((await cli(root, ...args)).stdout, result.stdout);
  const context = JSON.parse(result.stdout);
  assert.equal(context.rules[0].revision, 1);
  assert.equal(context.rules[0].criteria[0].match.status, 'not-applicable');
  assert.equal(context.referenceResolution, 'declared-only');
  const withState = await cli(root, 'applicable', '--route', ROUTE, '--state', 'pending', '--format', 'json');
  assert.equal(JSON.parse(withState.stdout).context.state, 'pending');
  const proposed = await cli(root, 'show', ID, '--revision', '2');
  assert.match(proposed.stdout, /@2 \[proposed\]/);
  const current = await cli(root, 'show', ID);
  assert.match(current.stdout, /@1 \[approved\]/);
  assert.match(current.stdout, /Content digest: sha256:/);
  const validation = await cli(root, 'validate', '--format', 'json');
  assert.equal(JSON.parse(validation.stdout).rules[0].contentDigest, designRuleContentDigest({ ...rule(), revision: 2 }));
  assert.equal((await cli(root, 'verify', '--include-proposed')).status, 2);
  assert.equal((await cli(root, 'applicable', '--no-permissions', '--permission', 'manage-events')).status, 2);
});

test('design rules CLI verifies an ignored report against the actual clean checkout', async (t) => {
  const root = fixture(t);
  mkdirSync(join(root, 'ux-guard/evidence'), { recursive: true });
  const input = approve();
  write(root, DEFAULT_DESIGN_RULES_PATH, registry(input));
  writeFileSync(join(root, '.gitignore'), 'ux-guard/evidence/\n');
  const git = (...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', `core.hooksPath=${root}`, ...args],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=UX Owner', '-c', 'user.email=owner@example.invalid', 'commit', '-qm', 'Fixture');
  const commit = git('rev-parse', 'HEAD').trim();
  const report = browserReport({ commit });
  writeFileSync(join(root, REPORT), report);
  write(root, RECEIPT, evidenceFor(input, report));
  const savedRules = readFileSync(join(root, DEFAULT_DESIGN_RULES_PATH), 'utf8');
  const args = ['verify', '--evidence', RECEIPT, '--as-of', AS_OF, '--format', 'json'];
  const actual = await cli(root, ...args);
  assert.equal(actual.status, 0, actual.stderr);
  assert.deepEqual(JSON.parse(actual.stdout).checkout, { commit, dirty: false });
  assert.equal(row(JSON.parse(actual.stdout), 'item-target').status, 'failed');
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(readFileSync(join(root, DEFAULT_DESIGN_RULES_PATH), 'utf8'), savedRules);
  writeFileSync(join(root, 'app-change.js'), '// working tree differs\n');
  const dirty = await cli(root, ...args);
  assert.equal(row(JSON.parse(dirty.stdout), 'header').status, 'unverified');
  writeFileSync(join(root, REPORT), `${report}\n`);
  const corrupt = await cli(root, ...args);
  assert.equal(corrupt.status, 2);
  assert.match(corrupt.stderr, /does not match its SHA-256/);
});
