import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  COMPONENT_CONTRACTS_KIND,
  COMPONENT_CONTRACTS_VERSION,
  ComponentContractError,
  componentContractContentDigest,
  createContractDebtBaseline,
  discoverComponentContractCandidates,
  evaluateDeprecationAndDebt,
  isContractExecutable,
  parseComponentContracts,
  resolveContractException,
  serializeComponentContracts,
  validateComponentContracts,
} from '../lib/component-contracts.mjs';

function approvedButtonContract(overrides = {}) {
  const base = {
    id: 'ui.button.dialog-launch',
    name: 'Dialog launch button',
    component: 'Button',
    approvedVariants: ['secondary', 'outline'],
    prohibitedVariants: ['danger'],
    intents: ['dialog-launch'],
    prohibitedIntents: ['navigation'],
    expectedSemantics: { elements: ['button'], roles: ['button'], interactive: true },
    allowedContexts: ['page-header', 'record'],
    visualTreatment: { disallowNavigationChevron: true },
    severity: 'high',
    status: 'approved',
    enforcement: 'enforced',
    ...overrides,
  };
  if (base.status === 'approved' && !base.approval) {
    base.approval = {
      reviewer: 'design-owner',
      reviewedAt: '2026-12-01T10:00:00Z',
      rationale: 'Approved for dialog triggers.',
      contentDigest: componentContractContentDigest(base),
    };
  }
  return base;
}

test('component contracts validate schema and reject tampered approval digests', () => {
  const valid = validateComponentContracts({
    kind: COMPONENT_CONTRACTS_KIND,
    version: COMPONENT_CONTRACTS_VERSION,
    components: [approvedButtonContract()],
    rules: [],
  });
  const roundTripped = parseComponentContracts(serializeComponentContracts(valid));
  assert.equal(roundTripped.components[0].id, 'ui.button.dialog-launch');
  assert.equal(isContractExecutable(roundTripped.components[0]), true);

  const tampered = structuredClone(valid);
  tampered.components[0].approvedVariants.push('filled');
  assert.throws(
    () => validateComponentContracts(tampered),
    (error) => error instanceof ComponentContractError && /contentDigest does not match/.test(error.message),
  );
});

test('component contract exceptions expire deterministically and flag review requirements', () => {
  const exceptions = [
    {
      id: 'exc-1',
      rationale: 'Temporary migration exception for legacy header.',
      file: 'src/LegacyPage.tsx',
      code: 'prohibited-nav-chevron',
      expiresOn: '2026-12-15',
      reviewRequired: true,
    },
  ];
  const active = resolveContractException(
    exceptions,
    { file: 'src/LegacyPage.tsx', code: 'prohibited-nav-chevron' },
    '2026-12-10',
  );
  assert.equal(active.active, true);
  assert.equal(active.expired, false);
  assert.equal(active.reviewRequired, true);

  const expired = resolveContractException(
    exceptions,
    { file: 'src/LegacyPage.tsx', code: 'prohibited-nav-chevron' },
    '2026-12-20',
  );
  assert.equal(expired.active, false);
  assert.equal(expired.expired, true);
});

test('contract debt baseline separates inherited debt, new regressions, expired debt, and reductions', () => {
  const contracts = validateComponentContracts({
    kind: COMPONENT_CONTRACTS_KIND,
    version: COMPONENT_CONTRACTS_VERSION,
    components: [approvedButtonContract()],
    rules: [],
  });
  const initialFindings = [
    {
      status: 'violation',
      enforcement: 'enforced',
      contractId: 'ui.button.dialog-launch',
      code: 'prohibited-nav-chevron',
      file: 'src/OldPage.tsx',
      message: 'old chevron',
    },
  ];
  const debt = createContractDebtBaseline(initialFindings);
  assert.equal(debt.entries.length, 1);
  assert.equal(debt.entries[0].limit, 1);

  // Within limit => inherited debt, 0 new regressions
  const same = evaluateDeprecationAndDebt(contracts, initialFindings, debt, '2026-12-20');
  assert.equal(same.inheritedDebt.length, 1);
  assert.equal(same.newRegressions.length, 0);

  // Second occurrence in same file => 1 inherited debt + 1 new regression
  const grew = evaluateDeprecationAndDebt(
    contracts,
    [...initialFindings, { ...initialFindings[0], message: 'new chevron' }],
    debt,
    '2026-12-20',
  );
  assert.equal(grew.inheritedDebt.length, 1);
  assert.equal(grew.newRegressions.length, 1);
  assert.equal(grew.newRegressions[0].debtStatus, 'exceeded-debt-limit');

  // Expired debt entry becomes a regression
  debt.entries[0].expiresOn = '2026-12-01';
  const expired = evaluateDeprecationAndDebt(contracts, initialFindings, debt, '2026-12-20');
  assert.equal(expired.expiredDebt.length, 1);
  assert.equal(expired.newRegressions.length, 1);

  // Fixed finding appears in staleDebt reduction list
  const reduced = evaluateDeprecationAndDebt(contracts, [], debt, '2026-12-20');
  assert.equal(reduced.staleDebt.length, 1);
  assert.equal(reduced.staleDebt[0].reduction, 1);
});

test('discovered component contract candidates start proposed and advisory without auto-approval', () => {
  const candidate = discoverComponentContractCandidates({
    controls: [
      {
        component: 'Button',
        isNative: false,
        file: 'src/A.tsx',
        variant: 'secondary',
        inferredIntents: ['dialog-launch'],
        contexts: ['page-header'],
        renderedElement: 'button',
        role: 'button',
        wrapperName: 'DialogButton',
      },
      {
        component: 'Button',
        isNative: false,
        file: 'src/B.tsx',
        variant: 'primary',
        inferredIntents: ['submission'],
        contexts: ['form'],
        renderedElement: 'button',
        role: 'button',
      },
    ],
  });
  assert.equal(candidate.components.length, 1);
  assert.equal(candidate.components[0].status, 'proposed');
  assert.equal(candidate.components[0].enforcement, 'advisory');
  assert.equal(candidate.components[0].approval, undefined);
  assert.deepEqual(candidate.components[0].aliases, ['DialogButton']);
  assert.deepEqual(candidate.components[0].approvedVariants, ['primary', 'secondary']);
});

function minimalRegistry(entry = {}, extra = {}) {
  return {
    kind: COMPONENT_CONTRACTS_KIND,
    version: COMPONENT_CONTRACTS_VERSION,
    components: [{ id: 'ui.a', name: 'A', component: 'A', status: 'approved', enforcement: 'enforced', ...entry }],
    ...extra,
  };
}

test('component contracts reject dangling references, unscoped exceptions, and invalid rule parameters', () => {
  const rule = { id: 'r', name: 'R', kind: 'nav-uses-links', status: 'approved', enforcement: 'enforced' };
  for (const [registry, pattern] of [
    [minimalRegistry({ deprecationPolicy: { replacementContractId: 'ui.missing' } }), /unknown contract ui\.missing/],
    [minimalRegistry({ status: 'deprecated', retirement: { rationale: 'x', supersededBy: 'ui.a' } }), /replaced by itself/],
    [minimalRegistry({}, { adapters: { web: { framework: 'react', bindings: [{ contractId: 'ui.typo' }] } } }), /unknown contract ui\.typo/],
    [minimalRegistry({ exceptions: [{ id: 'e', rationale: 'Everything.' }] }), /must be scoped/],
    [minimalRegistry({}, { rules: [{ ...rule, scope: { route: '/x' } }] }), /scope\.route is not supported/],
    [minimalRegistry({}, { rules: [{ ...rule, params: { minItems: 'many' } }] }), /minItems/],
  ]) {
    assert.throws(() => validateComponentContracts(registry), pattern);
  }
});

test('binding selectors are accepted only on supported adapter targets', () => {
  const withAdapter = (binding) => minimalRegistry({}, {
    adapters: { web: { framework: 'react', bindings: [{ contractId: 'ui.a', ...binding }] } },
  });
  assert.doesNotThrow(() => validateComponentContracts(withAdapter({ selector: '.trigger' })));
  assert.throws(() => validateComponentContracts(withAdapter({ recordSelector: 'tr' })), /recordSelector is not supported/);
  assert.throws(() => validateComponentContracts(minimalRegistry({ binding: { selector: '.trigger' } })), /binding\.selector is not supported/);
  assert.doesNotThrow(() => validateComponentContracts(minimalRegistry({ binding: { matchProps: { variant: 'quiet' } } })));
});

test('digest-pinned registries require approvals for approved enforced rules, not staged or legacy entries', () => {
  const policies = { requireApprovalDigests: true };
  const rule = { id: 'r', name: 'R', kind: 'nav-uses-links', status: 'approved', enforcement: 'enforced' };
  const advisory = { enforcement: 'advisory' };
  const withRule = (overrides) => minimalRegistry(advisory, { policies, rules: [{ ...rule, ...overrides }] });
  const approval = { reviewer: 'owner', reviewedAt: '2026-12-01T00:00:00Z', rationale: 'Reviewed fixture.' };
  assert.throws(() => validateComponentContracts(withRule({})), /rules\[0\]\.approval\.contentDigest is required/);
  assert.throws(() => validateComponentContracts(withRule({ approval })), /rules\[0\]\.approval\.contentDigest is required/);
  const pinned = { ...approval, contentDigest: componentContractContentDigest(rule) };
  assert.doesNotThrow(() => validateComponentContracts(withRule({ approval: pinned })));
  assert.throws(() => validateComponentContracts(withRule({ approval: pinned, scope: { routes: ['/elsewhere'] } })), /does not match contract content/);
  assert.doesNotThrow(() => validateComponentContracts(withRule({ ...advisory, approval })));
  assert.doesNotThrow(() => validateComponentContracts(withRule({ status: 'deprecated' })));
  assert.doesNotThrow(() => validateComponentContracts(minimalRegistry({ approval }, { rules: [rule] })));
  assert.throws(() => validateComponentContracts(minimalRegistry({}, { policies: { requireApprovalDigests: 'true' } })), /must be a boolean/);
});

test('a renewed exception wins over the expired one it replaces', () => {
  const exceptions = [
    { id: 'old', rationale: 'Old.', file: 'src/a.tsx', expiresOn: '2026-01-01' },
    { id: 'new', rationale: 'Renewed.', file: 'src/a.tsx', expiresOn: '2027-01-01' },
  ];
  const active = resolveContractException(exceptions, { file: 'src/a.tsx' }, '2026-06-01');
  assert.equal(active.exception.id, 'new');
  assert.equal(active.active, true);
  assert.equal(resolveContractException(exceptions, { file: 'src/a.tsx' }, '2028-01-01').expired, true);
});

test('empty constraint objects do not make a contract executable', () => {
  const base = { status: 'approved' };
  assert.equal(isContractExecutable({ ...base, props: {}, placement: {}, visualTreatment: {}, expectedSemantics: {} }), false);
  assert.equal(isContractExecutable({ ...base, behavioral: { safeToTrigger: true } }), false);
  assert.equal(isContractExecutable({ ...base, visualTreatment: { disallowFilledBackground: false } }), false);
  assert.equal(isContractExecutable({ ...base, expectedSemantics: { interactive: false } }), true);
  assert.equal(isContractExecutable({ ...base, behavioral: { safeToTrigger: true, expectDialogOpen: true } }), true);
});
