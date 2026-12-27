import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { main } from '../lib/cli.mjs';
import { componentContractContentDigest } from '../lib/component-contracts.mjs';
import {
  createDesignRuleEvidence,
  designRuleContentDigest,
  detectSupersededRuleDrift,
  evaluateScreenDesignRules,
} from '../lib/design-rules.mjs';
import { runDoctorAudit } from '../lib/doctor.mjs';
import { PACKAGE_ROOT } from './helpers.mjs';

function captureIo() {
  let out = '';
  let err = '';
  return {
    out: { write: (chunk) => { out += chunk; } },
    err: { write: (chunk) => { err += chunk; } },
    get stdout() { return out; },
    get stderr() { return err; },
  };
}

test('doctor flags inactive registries on disk and fails closed on empty strict audits', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ux-guard-doctor-'));
  try {
    mkdirSync(join(dir, 'ux-guard'), { recursive: true });
    writeFileSync(
      join(dir, 'ux-guard/ui-pattern-review.json'),
      JSON.stringify({ decisions: { 'ui-pattern.semantic.primary-action': { status: 'approved' } } }),
    );
    writeFileSync(
      join(dir, 'ux-guard/component-contracts.json'),
      JSON.stringify({
        kind: 'ux-guard-component-contracts',
        version: 1,
        components: [
          {
            id: 'ui.button.dialog',
            name: 'Dialog button',
            component: 'Button',
            status: 'proposed',
            enforcement: 'advisory',
          },
        ],
        rules: [],
      }),
    );

    const report = runDoctorAudit({ root: dir, strict: true });
    assert.equal(report.emptyAudit, true);
    assert.equal(report.exitCode, 1);
    assert.ok(report.inactiveRegistries.some((r) => r.id === 'ui-pattern-review'));
    assert.ok(report.rulesWithoutExecutableChecks.some((r) => r.id === 'ui.button.dialog'));

    const io = captureIo();
    const code = await main(['doctor', '--root', dir, '--strict', '--format', 'json'], io);
    assert.equal(code, 1);
    const parsed = JSON.parse(io.stdout);
    assert.equal(parsed.emptyAudit, true);
    assert.equal(parsed.status, 'inactive-or-empty');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('design-rules drift detection identifies superseded revisions, stale bindings, and new-screen applicability', () => {
  const v1 = {
    id: 'UX-DESIGN-010',
    revision: 1,
    state: 'superseded',
    name: 'Dialog launch convention v1',
    description: 'Old convention.',
    rationale: 'Replaced by v2.',
    scope: [{ global: true }],
    criteria: [{ id: 'c1', expectation: 'Old expectation.', method: 'deterministic' }],
    retirement: { rationale: 'Updated to prohibit chevrons.', supersededBy: { id: 'UX-DESIGN-010', revision: 2 } },
  };
  v1.approval = {
    reviewer: 'owner',
    reviewedAt: '2026-11-01T00:00:00Z',
    rationale: 'Initial approval.',
    contentDigest: designRuleContentDigest(v1),
  };

  const v2 = {
    id: 'UX-DESIGN-010',
    revision: 2,
    state: 'approved',
    name: 'Dialog launch convention v2',
    description: 'Dialog buttons must not use navigation chevrons.',
    rationale: 'Keep dialogs distinct from navigation.',
    scope: [{ global: true }],
    references: { contracts: ['ui.button.dialog-launch'] },
    criteria: [
      {
        id: 'c1',
        expectation: 'Dialog button has no chevron.',
        method: 'deterministic',
        executableChecks: [{ contractId: 'ui.button.dialog-launch' }],
        cases: [{ id: 'case-1', context: { route: '/events' } }],
        exceptions: [{ id: 'old-exc', caseIds: ['case-1'], rationale: 'Legacy.', expiresOn: '2026-11-30' }],
      },
    ],
  };
  v2.approval = {
    reviewer: 'owner',
    reviewedAt: '2026-12-01T00:00:00Z',
    rationale: 'Prohibit chevrons.',
    contentDigest: designRuleContentDigest(v2),
  };

  const registry = { kind: 'ux-guard-design-rules', version: 1, rules: [v1, v2] };
  const staleReceipt = createDesignRuleEvidence({
    reports: [{ path: 'evidence/browser.json', sha256: `sha256:${'a'.repeat(64)}` }],
    cases: [
      {
        ruleId: 'UX-DESIGN-010',
        revision: 1,
        contentDigest: designRuleContentDigest(v1),
        criterionId: 'c1',
        caseId: 'case-1',
        context: { route: '/events' },
        reportPath: 'evidence/browser.json',
        assertion: { useCaseId: 'manage-events', journeyId: 'j1', variantId: 'v1', assertionId: 'a1' },
      },
    ],
  });

  const drift = detectSupersededRuleDrift(registry, {
    evidence: staleReceipt,
    tests: [{ file: 'test/old.spec.ts', name: 'old test', ruleId: 'UX-DESIGN-010', revision: 1 }],
    asOf: '2026-12-27',
  });
  assert.equal(drift.hasDrift, true);
  assert.equal(drift.staleEvidence.length, 1);
  assert.equal(drift.staleTests.length, 1);
  assert.equal(drift.expiredExceptions.length, 1);

  // Newly introduced screen automatically evaluated against global approved rule without restating it
  const newScreenEval = evaluateScreenDesignRules(
    registry,
    { route: '/brand-new-screen' },
    {
      contractEvaluation: {
        matchedContracts: ['ui.button.dialog-launch'],
        matchedRules: [],
        findings: [{ status: 'violation', contractId: 'ui.button.dialog-launch', code: 'prohibited-nav-chevron' }],
        unresolved: [],
      },
    },
  );
  assert.equal(newScreenEval.applicableRuleCount, 1);
  assert.equal(newScreenEval.rules[0].criteria[0].status, 'failed');
});

test('contracts CLI supports discover, baseline, retire, and exit code 3 on unresolved with --fail-on-unresolved', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ux-guard-contracts-cli-'));
  try {
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(
      join(dir, 'src/App.tsx'),
      `
      import { Button } from './ui/Button';
      export function App({ dynamicVariant, unknownCb }) {
        return <header><Button variant={dynamicVariant} data-ux-contract="ui.button.dialog" onClick={unknownCb}>Act</Button></header>;
      }
      `,
    );
    const discoverIo = captureIo();
    assert.equal(
      await main(['contracts', 'discover', '--root', dir, '--source-root', 'src', '--output', 'ux-guard/discovered.json'], discoverIo),
      0,
    );
    assert.match(discoverIo.stdout, /Discovered/);

    writeFileSync(
      join(dir, 'ux-guard/contracts.json'),
      JSON.stringify({
        kind: 'ux-guard-component-contracts',
        version: 1,
        components: [
          {
            id: 'ui.button.dialog',
            name: 'Dialog button',
            component: 'Button',
            approvedVariants: ['secondary'],
            intents: ['dialog-launch'],
            status: 'approved',
            enforcement: 'enforced',
          },
          {
            id: 'ui.button.old',
            name: 'Old button',
            component: 'UnusedLegacyButton',
            status: 'deprecated',
            enforcement: 'enforced',
          },
        ],
        rules: [],
      }),
    );

    const evalIo = captureIo();
    const code = await main(
      ['contracts', 'evaluate', '--root', dir, '--contracts', 'ux-guard/contracts.json', '--source-root', 'src', '--fail-on-unresolved', '--format', 'json'],
      evalIo,
    );
    assert.equal(code, 3);
    const evalJson = JSON.parse(evalIo.stdout);
    assert.equal(evalJson.summary.unresolved, 2);

    const retireIo = captureIo();
    assert.equal(
      await main(['contracts', 'retire', '--root', dir, '--contracts', 'ux-guard/contracts.json', '--source-root', 'src', '--format', 'json'], retireIo),
      0,
    );
    const retireJson = JSON.parse(retireIo.stdout);
    assert.equal(retireJson.retirementReady.length, 1);
    assert.equal(retireJson.retirementReady[0].contractId, 'ui.button.old');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const CONTRACTS_FILE = 'ux-guard/contracts.json';

function auditRepo(t, { component = {}, contracts = {}, source, git = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ux-guard-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (path, value) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), typeof value === 'string' ? value : JSON.stringify(value));
  };
  const registry = (entry = {}, policies = {}) => ({
    kind: 'ux-guard-component-contracts',
    version: 1,
    policies,
    components: [{ id: 'ui.button', name: 'B', component: 'Button', prohibitedVariants: ['danger'], status: 'approved', enforcement: 'enforced', ...entry }],
  });
  const example = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'examples/event-hub/.uxguard.json'), 'utf8'));
  const config = {
    version: 2,
    catalog: example.catalog,
    patterns: example.patterns,
    contracts: { path: CONTRACTS_FILE, sourceRoots: ['src'], ...contracts },
  };
  for (const file of ['ux-guard/use-cases.yml', 'src/navigation.ts', 'ux-guard/pattern-baseline.json']) {
    write(file, readFileSync(join(PACKAGE_ROOT, 'examples/event-hub', file), 'utf8'));
  }
  write('.uxguard.json', config);
  write(CONTRACTS_FILE, registry(component));
  write('src/App.tsx', source ?? `import { Button } from './ui'; export const A = () => <Button variant="danger">x</Button>;`);
  const commit = () => {
    const run = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: dir, stdio: 'ignore' });
    run('init', '-q');
    run('add', '-A');
    run('commit', '-qm', 'base');
  };
  if (git) commit();
  return { dir, write, registry, config };
}

async function runCli(...args) {
  const io = captureIo();
  const code = await main(args, io);
  return { code, out: io.stdout, err: io.stderr };
}

test('check and doctor reject unenforceable design-rule config and selectors', async (t) => {
  const { dir, write, config, registry } = auditRepo(t, {
    git: false, source: `import { Button } from './ui'; export const A = () => <Button variant="ok">x</Button>;`,
  });
  const designRules = { path: 'ux-guard/design-rules.json' };
  write(designRules.path, { kind: 'ux-guard-design-rules', version: 1, rules: [] });
  for (const command of ['check', 'doctor']) {
    for (const enforcement of [undefined, 'advisory', 'enforced']) {
      write('.uxguard.json', { ...config, designRules: { ...designRules, enforcement } });
      const result = await runCli(command, '--root', dir);
      assert.equal(result.code, enforcement === 'enforced' ? 2 : 0, `${command}: ${result.err || result.out}`);
      if (enforcement === 'enforced') assert.match(result.err, /designRules\.enforcement "enforced" is not supported/);
    }
    write('.uxguard.json', { ...config, designRules });
    write(CONTRACTS_FILE, registry({ binding: { selector: '.trigger' } }));
    const result = await runCli(command, '--root', dir);
    assert.equal(result.code, 2);
    assert.match(result.err, /binding\.selector is not supported/);
    write(CONTRACTS_FILE, registry());
  }
});

test('check and doctor require matching canonical approval digests when the registry opts in', async (t) => {
  const { dir, write, registry } = auditRepo(t, {
    git: false, source: `import { Button } from './ui'; export const A = () => <Button variant="ok">x</Button>;`,
  });
  const approval = { reviewer: 'owner', reviewedAt: '2026-12-01T00:00:00Z', rationale: 'Reviewed fixture.' };
  const policies = { requireApprovalDigests: true };
  const pinned = registry({ approval }, policies);
  pinned.components[0].approval.contentDigest = componentContractContentDigest(pinned.components[0]);
  const tampered = structuredClone(pinned);
  tampered.components[0].prohibitedVariants = ['other'];
  for (const [fixture, expected, message] of [
    [registry({ approval: { ...approval, contentDigest: undefined } }), 0],
    [registry({}, policies), 2, /approval\.contentDigest is required/],
    [registry({ approval: { ...approval, contentDigest: undefined } }, policies), 2, /approval\.contentDigest is required/],
    [pinned, 0],
    [tampered, 2, /does not match contract content/],
  ]) {
    write(CONTRACTS_FILE, fixture);
    for (const command of ['check', 'doctor']) {
      const result = await runCli(command, '--root', dir);
      assert.equal(result.code, expected, `${command}: ${result.err || result.out}`);
      if (message) assert.match(result.err, message);
    }
  }
});

test('--base takes contracts, debt, and config from the trusted revision while source stays local', async (t) => {
  const { dir, write, registry, config } = auditRepo(t);
  // A change under review tries to excuse its own violation three ways.
  write(CONTRACTS_FILE, registry({ prohibitedVariants: [], approvedVariants: ['danger'] }));
  for (const command of ['doctor', 'check']) {
    assert.equal((await runCli(command, '--root', dir)).code, 0, `${command} trusts the working tree without a base`);
    const trusted = await runCli(command, '--root', dir, '--base', 'HEAD', '--format', 'json');
    assert.equal(trusted.code, 1, `${command} --base must use trusted contracts`);
    assert.match(trusted.out, /prohibited-variant/);
  }

  write('ux-guard/debt.json', {
    kind: 'ux-guard-contract-debt', version: 1,
    entries: [{ contractId: 'ui.button', code: 'prohibited-variant', location: 'src/App.tsx', limit: 5 }],
  });
  write('.uxguard.json', { ...config, contracts: { ...config.contracts, debt: 'ux-guard/debt.json', enforcement: 'advisory' } });
  assert.equal(runDoctorAudit({ root: dir, base: 'HEAD' }).exitCode, 1);

  rmSync(join(dir, '.uxguard.json'));
  const deleted = runDoctorAudit({ root: dir, base: 'HEAD' });
  assert.equal(deleted.exitCode, 1);
  assert.equal(deleted.registriesLoaded.find((r) => r.id === 'component-contracts').loadedBy, 'trusted:HEAD');

  // Fixing the working-tree source clears the finding without touching policy.
  write('src/App.tsx', `import { Button } from './ui'; export const A = () => <Button variant="ok">x</Button>;`);
  assert.equal(runDoctorAudit({ root: dir, base: 'HEAD' }).exitCode, 0);
});

test('--base resolves policy relative to a root nested inside the Git repository', (t) => {
  const { dir } = auditRepo(t, { git: false });
  const outer = mkdtempSync(join(tmpdir(), 'ux-guard-outer-'));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  cpSync(dir, join(outer, 'packages/app'), { recursive: true });
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: outer, stdio: 'ignore' });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'base');
  assert.equal(runDoctorAudit({ root: join(outer, 'packages/app'), base: 'HEAD' }).exitCode, 1);
});

test('doctor --base fails when the trusted revision has no config and rejects unsafe paths', async (t) => {
  const { dir, write } = auditRepo(t, { git: false });
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: dir, stdio: 'ignore' });
  git('init', '-q');
  git('add', 'src');
  git('commit', '-qm', 'base');
  const missing = await runCli('doctor', '--root', dir, '--base', 'HEAD');
  assert.equal(missing.code, 2);
  assert.match(missing.err, /not present at trusted revision/);

  for (const args of [['--contracts', '../x.json'], ['--contracts', '/etc/hosts'], ['--browser-evidence', '../x.json'], ['--base', 'nope'], ['--as-of', '2026-02-31']]) {
    assert.equal((await runCli('doctor', '--root', dir, ...args)).code, 2, args.join(' '));
  }
  symlinkSync(join(PACKAGE_ROOT, 'package.json'), join(dir, 'outside.json'));
  assert.equal((await runCli('contracts', 'validate', '--root', dir, '--contracts', 'outside.json')).code, 2);
  write('ux-guard/evil.json', '{');
  assert.equal((await runCli('contracts', 'validate', '--root', dir, '--contracts', 'ux-guard/evil.json')).code, 2);
});

test('strict audits fail on zero matches and advisory registries never count as enforcement', async (t) => {
  const clean = `import { Card } from './ui'; export const A = () => <Card>x</Card>;`;
  const { dir, write, registry } = auditRepo(t, { source: clean, git: false });
  const empty = runDoctorAudit({ root: dir });
  assert.deepEqual([empty.emptyAudit, empty.exitCode], [true, 0]);
  for (const command of [['doctor'], ['check'], ['contracts', 'evaluate']]) {
    assert.equal((await runCli(...command, '--root', dir, '--strict')).code, 1, command.join(' '));
  }

  // One enforced check matching must not hide another that never ran.
  write('src/App.tsx', `import { Button } from './ui'; export const A = () => <Button variant="ok">x</Button>;`);
  const partial = registry();
  partial.components.push({ ...partial.components[0], id: 'ui.other', component: 'Other' });
  partial.components.push({ ...partial.components[0], id: 'ui.old', component: 'Old', status: 'deprecated' });
  write(CONTRACTS_FILE, partial);
  const zero = runDoctorAudit({ root: dir, strict: true });
  assert.deepEqual([zero.status, zero.exitCode], ['zero-match-checks', 1]);
  assert.deepEqual(zero.zeroMatchChecks.map((z) => z.id), ['ui.other']);

  const advisory = auditRepo(t, { contracts: { enforcement: 'advisory' }, git: false });
  const report = runDoctorAudit({ root: advisory.dir });
  assert.equal(report.emptyAudit, true);
  assert.ok(report.inactiveRegistries.some((r) => r.reason === 'advisory-only'));
  assert.equal((await runCli('check', '--root', advisory.dir)).code, 0);
});

test('unresolvedHandling fail makes unresolved findings exit 3 without masking violations', async (t) => {
  const unresolved = `import { Button } from './ui'; export const A = ({ v }) => <Button variant={v}>x</Button>;`;
  const { dir, write, registry } = auditRepo(t, { source: unresolved, git: false });
  assert.equal((await runCli('check', '--root', dir)).code, 0);
  assert.equal((await runCli('doctor', '--root', dir, '--fail-on-unresolved')).code, 3);
  write(CONTRACTS_FILE, registry({}, { unresolvedHandling: 'fail' }));
  for (const command of [['doctor'], ['check'], ['contracts', 'evaluate']]) {
    assert.equal((await runCli(...command, '--root', dir)).code, 3, command.join(' '));
  }
  write('src/App.tsx', `import { Button } from './ui'; export const A = () => <Button variant="ok">x</Button>;`);
  write('src/Markup.js', `export function fill(el, text) { el.innerHTML = "<button>" + text + "</button>"; }`);
  for (const command of [['doctor'], ['check'], ['contracts', 'evaluate']]) {
    const result = await runCli(...command, '--root', dir, '--format', 'json');
    assert.equal(result.code, 3, command.join(' '));
    assert.match(result.out, /unresolved-generated-html/);
  }
  write('src/Bad.tsx', `import { Button } from './ui'; export const B = () => <Button variant="danger">x</Button>;`);
  for (const command of [['doctor'], ['check'], ['contracts', 'evaluate']]) {
    assert.equal((await runCli(...command, '--root', dir)).code, 1, command.join(' '));
  }
});

test('contracts output never follows a dangling symlink and irrelevant flags are rejected', async (t) => {
  const { dir } = auditRepo(t, { git: false });
  const outside = mkdtempSync(join(tmpdir(), 'ux-guard-contracts-output-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  const target = join(outside, 'escaped.json');
  symlinkSync(target, join(dir, 'ux-guard/link.json'), 'file');
  const escaped = await runCli('contracts', 'discover', '--root', dir, '--output', 'ux-guard/link.json');
  assert.equal(escaped.code, 2);
  assert.match(escaped.err, /refusing to overwrite/);
  assert.equal(existsSync(target), false);
  assert.match((await runCli('contracts', 'baseline', '--root', dir, '--output', CONTRACTS_FILE)).err, /refusing to overwrite/);
  assert.equal((await runCli('contracts', 'discover', '--root', dir, '--output', '../out.json')).code, 2);
  assert.match((await runCli('contracts', 'validate', '--root', dir, '--strict')).err, /--strict is not supported/);
  assert.equal((await runCli('contracts', 'nonsense', '--root', dir)).code, 2);
});

test('doctor reports dangling executable checks, shadowed defaults, and half-configured parity', (t) => {
  const { dir, write, registry } = auditRepo(t, { contracts: { prototypeEvidence: 'ux-guard/p.json' }, git: false });
  write('ux-guard/component-contracts.json', registry());
  write('ux-guard/contract-debt.json', { kind: 'ux-guard-contract-debt', version: 1, entries: [] });
  const rule = {
    id: 'UX-1', revision: 1, state: 'approved', name: 'N', description: 'D', rationale: 'R', scope: [{ global: true }],
    criteria: [{
      id: 'c1', expectation: 'E', method: 'deterministic',
      executableChecks: [{ contractId: 'ui.typo', sourceCheck: 'ui.button' }, { ruleId: 'ui.button' }],
    }],
  };
  rule.approval = { reviewer: 'o', reviewedAt: '2026-12-01T00:00:00Z', rationale: 'R', contentDigest: designRuleContentDigest(rule) };
  write('ux-guard/design-rules.json', { kind: 'ux-guard-design-rules', version: 1, rules: [rule] });
  const report = runDoctorAudit({ root: dir });
  const inactive = report.inactiveRegistries.map((r) => `${r.id}:${r.reason}`).sort();
  assert.deepEqual(inactive, [
    'component-contracts:present-on-disk-not-configured',
    'contract-debt:present-on-disk-not-configured',
    'design-rules:present-on-disk-not-configured',
    'prototype-parity:parity-half-configured',
  ]);
  const dangling = report.rulesWithoutExecutableChecks.find((r) => r.source === 'design-rules');
  assert.deepEqual([dangling.reason, dangling.checkIds], ['executable-check-not-active', ['ui.typo', 'ui.button']]);
});

test('screen design rules ignore other routes and design-rules drift can gate CI', async (t) => {
  const { dir, write } = auditRepo(t, { git: false });
  const criterion = (id, executableChecks) => ({
    id, expectation: 'E', method: 'deterministic', cases: [{ id: 'k', context: { route: '/a' } }],
    ...(executableChecks ? { executableChecks } : {}),
    exceptions: [{ id: 'x', caseIds: ['k'], rationale: 'R', expiresOn: '2026-01-01' }],
  });
  const rule = {
    id: 'UX-1', revision: 1, state: 'approved', name: 'N', description: 'D', rationale: 'R', scope: [{ global: true }],
    references: { contracts: ['ui.button'] },
    criteria: [criterion('c1', [{ contractId: 'ui.button' }]), criterion('c2')],
  };
  rule.approval = { reviewer: 'o', reviewedAt: '2025-12-01T00:00:00Z', rationale: 'R', contentDigest: designRuleContentDigest(rule) };
  const rules = { kind: 'ux-guard-design-rules', version: 1, rules: [rule] };
  const browserEvaluation = {
    coverage: [{ route: '/b' }],
    matchedContracts: ['ui.button'],
    findings: [{ status: 'violation', contractId: 'ui.button', code: 'x', route: '/b' }],
  };
  const statuses = (route) =>
    evaluateScreenDesignRules(rules, { route }, { browserEvaluation }).rules[0].criteria.map((c) => c.status);
  assert.deepEqual(statuses('/a'), ['unverified', 'no-executable-check']);
  assert.deepEqual(statuses('/b'), ['failed', 'no-executable-check']);

  write('ux-guard/design-rules.json', rules);
  const drift = (...args) => runCli('design-rules', 'drift', '--root', dir, '--as-of', '2026-06-01', ...args);
  assert.equal((await drift()).code, 0);
  assert.equal((await drift('--fail-on-drift')).code, 1);
});
