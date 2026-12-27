import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { evaluateBrowserContracts, parseBrowserContractEvidence } from './browser-contracts.mjs';
import {
  DEFAULT_COMPONENT_CONTRACTS_PATH,
  DEFAULT_CONTRACT_DEBT_PATH,
  parseComponentContracts,
  parseContractDebt,
} from './component-contracts.mjs';
import {
  CONFIG_FILE,
  loadConfig,
  loadTypeScript,
  readTrusted,
  resolveExistingRepositoryPath,
  resolveRepositoryPath,
  trustedFileExists,
} from './config.mjs';
import { analyzeProjectSources, evaluateSourceContracts } from './source-analysis.mjs';
import { ConfigError } from './yaml.mjs';

// Shared by doctor, contracts, and check so that every command agrees on where
// policy comes from and on what an empty or failing audit is.

export function resolveAuditDate(value) {
  if (value === undefined || value === null) return new Date().toISOString().slice(0, 10);
  const parsed = /^\d{4}-\d\d-\d\d$/.test(value) ? new Date(value) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new ConfigError('--as-of must be a calendar date (YYYY-MM-DD)');
  }
  return value;
}

// Policy (config, contracts, debt, design rules) comes from the trusted
// revision when one is given; otherwise from the working tree.
export function readPolicyText(root, path, label, trust) {
  resolveRepositoryPath(root, path, label);
  return readTrusted(root, path, trust);
}

// Evidence and source always come from the working tree under review.
export function readWorkingTreeText(root, path, label) {
  return readFileSync(resolveExistingRepositoryPath(root, path, label), 'utf8');
}

export function parseAuditFile(path, text, parse) {
  try {
    return parse(text);
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError(`${path}: ${error.message}`);
  }
}

// A working tree that deletes or adds the config must not change which policy
// applies, so a trusted revision is authoritative whenever either side has one.
export function loadOptionalConfig(root, trust) {
  if (trust) {
    return trustedFileExists(root, CONFIG_FILE, trust) || existsSync(join(root, CONFIG_FILE))
      ? loadConfig(root, trust)
      : null;
  }
  return existsSync(join(root, CONFIG_FILE)) ? loadConfig(root, null) : null;
}

export function selectContractsPath(root, config, explicit, trust = null) {
  const fallback = trustedFileExists(root, DEFAULT_COMPONENT_CONTRACTS_PATH, trust)
    ? DEFAULT_COMPONENT_CONTRACTS_PATH
    : null;
  return explicit ?? config?.contracts?.path ?? fallback;
}

// An unreferenced default debt file must not excuse violations of a configured
// registry; doctor reports it as inactive instead.
export function selectDebtPath(root, config, explicit, trust = null) {
  if (explicit) return explicit;
  if (config?.contracts) return config.contracts.debt ?? null;
  return trustedFileExists(root, DEFAULT_CONTRACT_DEBT_PATH, trust) ? DEFAULT_CONTRACT_DEBT_PATH : null;
}

export function loadContractPolicy(root, { contractsPath, debtPath, trust = null }) {
  return {
    contracts: parseAuditFile(
      contractsPath,
      readPolicyText(root, contractsPath, 'component contracts', trust),
      parseComponentContracts,
    ),
    debt: debtPath
      ? parseAuditFile(debtPath, readPolicyText(root, debtPath, 'contract debt baseline', trust), parseContractDebt)
      : null,
  };
}

export function loadBrowserEvidence(root, path, label = 'browser evidence') {
  return parseAuditFile(path, readWorkingTreeText(root, path, `${label} ${path}`), parseBrowserContractEvidence);
}

export function selectSourceRoots(config, explicit, fallback = []) {
  if (explicit?.length) return explicit;
  return config?.contracts?.sourceRoots ?? config?.patterns?.roots ?? fallback;
}

export function analyzeConfiguredSources(root, config, roots, ts = loadTypeScript()) {
  return analyzeProjectSources(ts, root, {
    roots,
    extensions: config?.contracts?.extensions,
    exclude: config?.contracts?.exclude,
  });
}

export function runContractEvaluations(root, { contracts, debt, config, roots, browserPaths, asOf, ts }) {
  return {
    sourceEvaluation: roots.length
      ? evaluateSourceContracts(contracts, analyzeConfiguredSources(root, config, roots, ts), { debt, asOf })
      : null,
    browserEvaluation: browserPaths.length
      ? evaluateBrowserContracts(contracts, browserPaths.map((path) => loadBrowserEvidence(root, path)), { debt, asOf })
      : null,
  };
}

// Computes what an audit proved. `active` is false when the registry is not one
// that `check` would enforce; an inactive audit can never count as evidence.
export function assessContractAudit(
  contracts,
  { sourceEvaluation = null, browserEvaluation = null },
  { strict = false, failOnUnresolved = false, active = true, extraUnresolved = [] } = {},
) {
  const evaluations = [sourceEvaluation, browserEvaluation].filter(Boolean);
  const collect = (key) => evaluations.flatMap((evaluation) => evaluation[key] ?? []);
  const findings = collect('findings');
  const unresolved = [];
  const seen = new Set();
  for (const item of [...collect('unresolved'), ...extraUnresolved]) {
    // Parity re-evaluates the production evidence that was already evaluated.
    const key = [item.code, item.contractId ?? item.ruleId, item.controlId, item.file ?? item.route, item.line ?? item.viewportWidth, item.message].join('::');
    if (item.side === 'production' && seen.has(key)) continue;
    seen.add(key);
    unresolved.push(item);
  }

  const matchedContracts = new Set(collect('matchedContracts'));
  const matchedRules = new Set(collect('matchedRules'));
  const isActive = (entry) => entry.status !== 'proposed' && entry.status !== 'retired';
  const checks = contracts
    ? [
        ...contracts.components.filter(isActive).map((entry) => ({ kind: 'component', entry, matched: matchedContracts.has(entry.id) })),
        ...(contracts.rules ?? []).filter(isActive).map((entry) => ({ kind: 'policy-rule', entry, matched: matchedRules.has(entry.id) })),
      ]
    : [];
  const zeroMatchChecks = evaluations.length
    ? checks
        // A deprecated contract with no remaining usage is the goal, not a gap.
        .filter(({ entry, matched }) => !matched && entry.status !== 'deprecated')
        .map(({ kind, entry }) => ({ kind, id: entry.id, enforcement: entry.enforcement }))
    : [];
  const enforcedZeroMatches = zeroMatchChecks.filter((check) => check.enforcement === 'enforced');
  const controlsEvaluated =
    (sourceEvaluation?.controlsAnalyzed ?? 0) +
    (browserEvaluation?.coverage ?? []).reduce((sum, screen) => sum + screen.controlCount, 0);
  const emptyAudit =
    !active ||
    controlsEvaluated === 0 ||
    !checks.some(({ entry, matched }) => entry.enforcement === 'enforced' && matched);

  const enforcedViolations = findings.filter((f) => f.status === 'violation' && f.enforcement === 'enforced');
  const requireMatched = Boolean(strict || contracts?.policies?.requireMatchedChecks);
  const mustResolve = Boolean(failOnUnresolved || contracts?.policies?.unresolvedHandling === 'fail');

  let exitCode = 0;
  let status = 'healthy';
  const exitReasons = [];
  if (enforcedViolations.length) {
    exitCode = 1;
    status = 'violations';
    exitReasons.push(`${enforcedViolations.length} enforced contract violation(s)`);
  }
  if (emptyAudit) {
    status = 'inactive-or-empty';
    if (requireMatched) exitCode = 1;
    exitReasons.push(
      requireMatched
        ? 'audit evaluated no active enforced checks (fail-closed)'
        : 'no active enforced contract checks were executed',
    );
  } else if (requireMatched && enforcedZeroMatches.length) {
    if (exitCode === 0) status = 'zero-match-checks';
    exitCode = 1;
    exitReasons.push(
      `${enforcedZeroMatches.length} enforced check(s) unexpectedly matched nothing: ${enforcedZeroMatches.map((check) => check.id).join(', ')}`,
    );
  }
  if (mustResolve && unresolved.length) {
    if (exitCode === 0) {
      exitCode = 3;
      status = 'unresolved';
    }
    exitReasons.push(`${unresolved.length} unresolved finding(s) require review`);
  }

  return {
    exitCode,
    status,
    exitReasons,
    emptyAudit,
    findings,
    unresolved,
    enforcedViolations,
    newRegressions: collect('newRegressions'),
    inheritedDebt: collect('inheritedDebt'),
    expiredDebt: collect('expiredDebt'),
    staleDebt: collect('staleDebt'),
    zeroMatchChecks,
    matchedChecks: matchedContracts.size + matchedRules.size,
  };
}
