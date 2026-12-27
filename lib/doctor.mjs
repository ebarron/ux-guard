import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  DEFAULT_COMPONENT_CONTRACTS_PATH,
  DEFAULT_CONTRACT_DEBT_PATH,
  isContractExecutable,
} from './component-contracts.mjs';
import {
  CONFIG_FILE,
  resolveTrustedRevision,
  trustedFileExists,
} from './config.mjs';
import {
  assessContractAudit,
  loadBrowserEvidence,
  loadContractPolicy,
  loadOptionalConfig,
  parseAuditFile,
  readPolicyText,
  readWorkingTreeText,
  resolveAuditDate,
  runContractEvaluations,
  selectContractsPath,
  selectDebtPath,
  selectSourceRoots,
} from './contract-audit.mjs';
import {
  DEFAULT_DESIGN_RULES_PATH,
  detectSupersededRuleDrift,
  parseDesignRuleEvidence,
  parseDesignRules,
} from './design-rules.mjs';
import { comparePrototypeAndProduction } from './prototype-parity.mjs';
import { canonicalize } from './run-contract.mjs';

export const DOCTOR_REPORT_KIND = 'ux-guard-doctor-report';
export const DOCTOR_REPORT_VERSION = 1;

const KNOWN_REGISTRY_CANDIDATES = Object.freeze([
  { id: 'component-contracts', defaultPath: DEFAULT_COMPONENT_CONTRACTS_PATH },
  { id: 'design-rules', defaultPath: DEFAULT_DESIGN_RULES_PATH },
  { id: 'ui-pattern-review', defaultPath: 'ux-guard/ui-pattern-review.json' },
  { id: 'ui-pattern-catalog-preview', defaultPath: 'ux-guard/ui-pattern-catalog.preview.json' },
  { id: 'setup-proposal', defaultPath: 'ux-guard/setup-proposal.json' },
  { id: 'use-case-review', defaultPath: 'ux-guard/use-case-review.json' },
]);

export function runDoctorAudit({
  root = process.cwd(),
  base = null,
  contractsPath = null,
  designRulesPath = null,
  designRuleEvidencePath = null,
  debtPath = null,
  browserEvidencePaths = null,
  prototypeEvidencePath = null,
  productionEvidencePath = null,
  sourceRoots = null,
  strict = false,
  failOnUnresolved = false,
  asOf: requestedDate,
} = {}) {
  const asOf = resolveAuditDate(requestedDate);
  const resolvedRoot = resolve(root);
  const trust = base ? resolveTrustedRevision(resolvedRoot, base) : null;

  const config = loadOptionalConfig(resolvedRoot, trust);
  const loadedBy = trust ? `trusted:${trust.ref}` : 'working-tree';

  const selectedContractsPath = selectContractsPath(resolvedRoot, config, contractsPath, trust);
  const selectedDebtPath = selectedContractsPath
    ? selectDebtPath(resolvedRoot, config, debtPath, trust)
    : debtPath;
  const selectedDesignRulesPath =
    designRulesPath ??
    config?.designRules?.path ??
    (trustedFileExists(resolvedRoot, DEFAULT_DESIGN_RULES_PATH, trust) ? DEFAULT_DESIGN_RULES_PATH : null);
  const selectedDesignRuleEvidencePath =
    designRuleEvidencePath ?? config?.designRules?.evidence ?? null;
  const selectedBrowserEvidencePaths =
    browserEvidencePaths !== null
      ? browserEvidencePaths
      : (config?.contracts?.browserEvidence ?? []);
  const selectedPrototypePath =
    prototypeEvidencePath ?? config?.contracts?.prototypeEvidence ?? null;
  const selectedProductionPath =
    productionEvidencePath ?? config?.contracts?.productionEvidence ?? null;

  const registriesLoaded = [];
  const inactiveRegistries = [];

  if (config) {
    registriesLoaded.push({
      id: 'config',
      path: CONFIG_FILE,
      active: true,
      loadedBy,
    });
  } else {
    inactiveRegistries.push({
      id: 'config',
      path: CONFIG_FILE,
      reason: 'config-not-present',
      message: `${CONFIG_FILE} is not configured; core catalog and pattern enforcement are inactive.`,
    });
  }

  const reportInactive = (id, path, reason, message) => inactiveRegistries.push({ id, path, reason, message });
  const reportUnreferenced = (id, path, field) =>
    reportInactive(
      id,
      path,
      'present-on-disk-not-configured',
      `${path} exists but is not referenced by ${CONFIG_FILE} ("${field}"); ux-guard check will not enforce it.`,
    );

  // Load component contracts and their debt baseline
  let contracts = null;
  let debt = null;
  const contractsConfigured = Boolean(config?.contracts) && config.contracts.path === selectedContractsPath;
  const contractsActive =
    Boolean(contractsPath) || (contractsConfigured && config.contracts.enforcement !== 'advisory');
  if (selectedContractsPath) {
    ({ contracts, debt } = loadContractPolicy(resolvedRoot, {
      contractsPath: selectedContractsPath,
      debtPath: selectedDebtPath,
      trust,
    }));
    registriesLoaded.push({
      id: 'component-contracts',
      path: selectedContractsPath,
      active: contractsActive,
      configuredInConfig: contractsConfigured,
      componentCount: contracts.components.length,
      ruleCount: (contracts.rules ?? []).length,
      loadedBy,
    });
    if (debt) {
      registriesLoaded.push({
        id: 'contract-debt',
        path: selectedDebtPath,
        active: Boolean(debtPath) || contractsConfigured,
        entryCount: debt.entries.length,
        loadedBy,
      });
    }
    if (contractsConfigured && config.contracts.enforcement === 'advisory' && !contractsPath) {
      reportInactive('component-contracts', selectedContractsPath, 'advisory-only', `${selectedContractsPath} is configured with enforcement "advisory"; violations are reported but never fail.`);
    }
    if (!contractsConfigured && !contractsPath) reportUnreferenced('component-contracts', selectedContractsPath, 'contracts.path');
  }
  const reportShadowed = (id, defaultPath, selected, field) => {
    if (selected !== defaultPath && existsSync(join(resolvedRoot, defaultPath))) reportUnreferenced(id, defaultPath, field);
  };
  reportShadowed('component-contracts', DEFAULT_COMPONENT_CONTRACTS_PATH, selectedContractsPath, 'contracts.path');
  reportShadowed('contract-debt', DEFAULT_CONTRACT_DEBT_PATH, selectedDebtPath, 'contracts.debt');
  reportShadowed('design-rules', DEFAULT_DESIGN_RULES_PATH, selectedDesignRulesPath, 'designRules.path');
  if (Boolean(selectedPrototypePath) !== Boolean(selectedProductionPath)) {
    reportInactive(
      'prototype-parity',
      selectedPrototypePath ?? selectedProductionPath,
      'parity-half-configured',
      `Parity needs both prototype and production evidence; only ${selectedPrototypePath ? 'prototype' : 'production'} evidence is configured.`,
    );
  }

  // Load design rules
  let designRules = null;
  let designRuleDrift = null;
  if (selectedDesignRulesPath) {
    designRules = parseAuditFile(
      selectedDesignRulesPath,
      readPolicyText(resolvedRoot, selectedDesignRulesPath, 'design rules', trust),
      parseDesignRules,
    );
    const configuredInConfig = config?.designRules?.path === selectedDesignRulesPath;
    registriesLoaded.push({
      id: 'design-rules',
      path: selectedDesignRulesPath,
      active: configuredInConfig || Boolean(designRulesPath),
      configuredInConfig,
      ruleCount: designRules.rules.length,
      loadedBy,
    });
    if (!configuredInConfig && !designRulesPath) {
      reportUnreferenced('design-rules', selectedDesignRulesPath, 'designRules.path');
    }
    const evidence = selectedDesignRuleEvidencePath
      ? parseAuditFile(
          selectedDesignRuleEvidencePath,
          readWorkingTreeText(resolvedRoot, selectedDesignRuleEvidencePath, 'design rule evidence'),
          parseDesignRuleEvidence,
        )
      : null;
    designRuleDrift = detectSupersededRuleDrift(designRules, { evidence, asOf });
  }

  // Detect unconfigured or inactive proposed registries on disk (the exact real-world trap)
  for (const candidate of KNOWN_REGISTRY_CANDIDATES) {
    if (candidate.id === 'component-contracts' || candidate.id === 'design-rules') continue;
    const full = join(resolvedRoot, candidate.defaultPath);
    if (!existsSync(full)) continue;
    if (candidate.id === 'ui-pattern-review' || candidate.id === 'ui-pattern-catalog-preview') {
      let summary = null;
      try {
        const parsed = JSON.parse(readFileSync(full, 'utf8'));
        const decisions = parsed?.decisions ?? {};
        const total = Object.keys(decisions).length;
        const approved = Object.values(decisions).filter((d) => d?.status === 'approved').length;
        summary = { totalDecisions: total, approvedDecisions: approved };
      } catch {
        summary = null;
      }
      inactiveRegistries.push({
        id: candidate.id,
        path: candidate.defaultPath,
        reason: 'review-artifact-not-enforced-by-check',
        ...(summary ? { summary } : {}),
        message: `${candidate.defaultPath} exists on disk as a review/preview artifact; convert approved decisions into active component contracts to enforce them during audits.`,
      });
    } else if (candidate.id === 'setup-proposal' && !config) {
      inactiveRegistries.push({
        id: candidate.id,
        path: candidate.defaultPath,
        reason: 'unapproved-proposal-only',
        message: `${candidate.defaultPath} is an unapproved setup proposal; no active policy is enforced.`,
      });
    }
  }

  // Component & variant approval inventory + enforcement split + non-executable rules
  const approvedComponents = [];
  const nonApprovedComponents = [];
  const enforcedRules = [];
  const advisoryRules = [];
  const rulesWithoutExecutableChecks = [];

  if (contracts) {
    for (const c of contracts.components) {
      const entry = {
        id: c.id,
        component: c.component,
        status: c.status,
        enforcement: c.enforcement,
        approvedVariants: c.approvedVariants ?? [],
        prohibitedVariants: c.prohibitedVariants ?? [],
        approval: c.approval?.contentDigest ? 'digest-bound' : c.approval ? 'recorded-without-digest' : 'not-recorded',
        executable: isContractExecutable(c),
      };
      if (c.status === 'approved') approvedComponents.push(entry);
      else nonApprovedComponents.push(entry);

      if (c.status !== 'proposed' && c.status !== 'retired') {
        if (c.enforcement === 'enforced') enforcedRules.push({ kind: 'component', id: c.id, status: c.status });
        else advisoryRules.push({ kind: 'component', id: c.id, status: c.status });
      }
      if (!entry.executable) {
        rulesWithoutExecutableChecks.push({
          source: 'component-contracts',
          id: c.id,
          reason: 'no-executable-predicates',
        });
      }
    }
    for (const r of contracts.rules ?? []) {
      if (r.status !== 'proposed' && r.status !== 'retired') {
        if (r.enforcement === 'enforced') enforcedRules.push({ kind: 'policy-rule', id: r.id, status: r.status });
        else advisoryRules.push({ kind: 'policy-rule', id: r.id, status: r.status });
      }
    }
  }

  if (designRules) {
    const activeIds = (entries) => new Set(
      (entries ?? [])
        .filter((entry) => entry.status !== 'proposed' && entry.status !== 'retired')
        .map((entry) => entry.id),
    );
    const activeContractIds = activeIds(contracts?.components);
    const activeRuleIds = activeIds(contracts?.rules);
    for (const r of designRules.rules) {
      if (r.state !== 'approved') continue;
      advisoryRules.push({ kind: 'design-rule', id: `${r.id}@${r.revision}`, status: r.state });
      for (const criterion of r.criteria) {
        const checks = criterion.executableChecks ?? [];
        const checkIds = checks.flatMap((check) =>
          [check.contractId, check.ruleId].filter(Boolean),
        );
        const dangling = checks.flatMap(({ contractId, ruleId }) => [
          ...(contractId && !activeContractIds.has(contractId) ? [contractId] : []),
          ...(ruleId && !activeRuleIds.has(ruleId) ? [ruleId] : []),
        ]);
        if (dangling.length) {
          rulesWithoutExecutableChecks.push({
            source: 'design-rules',
            id: `${r.id}@${r.revision}/${criterion.id}`,
            method: criterion.method,
            reason: 'executable-check-not-active',
            checkIds: dangling,
          });
          continue;
        }
        const hasExec =
          checkIds.length > 0 ||
          (criterion.method === 'deterministic' && (criterion.cases ?? []).some((c) => Boolean(c.binding)));
        if (!hasExec) {
          rulesWithoutExecutableChecks.push({
            source: 'design-rules',
            id: `${r.id}@${r.revision}/${criterion.id}`,
            method: criterion.method,
            reason: criterion.method === 'deterministic' ? 'missing-assertion-or-contract-binding' : `method-is-${criterion.method}`,
          });
        }
      }
    }
  }

  // Source and browser evidence always come from the working tree.
  let sourceEvaluation = null;
  let browserEvaluation = null;
  if (contracts) {
    ({ sourceEvaluation, browserEvaluation } = runContractEvaluations(resolvedRoot, {
      contracts,
      debt,
      config,
      roots: selectSourceRoots(config, sourceRoots),
      browserPaths: selectedBrowserEvidencePaths,
      asOf,
    }));
    for (const path of selectedBrowserEvidencePaths) {
      registriesLoaded.push({ id: 'browser-evidence', path, active: true, loadedBy: 'working-tree' });
    }
  }

  // Run prototype-to-production parity if both are supplied/configured
  let parityReport = null;
  if (contracts && selectedPrototypePath && selectedProductionPath) {
    parityReport = comparePrototypeAndProduction({
      contracts,
      prototypeEvidence: loadBrowserEvidence(resolvedRoot, selectedPrototypePath, 'prototype evidence'),
      productionEvidence: loadBrowserEvidence(resolvedRoot, selectedProductionPath, 'production evidence'),
      debt,
      asOf,
    });
    registriesLoaded.push(
      { id: 'prototype-evidence', path: selectedPrototypePath, active: true, loadedBy: 'working-tree' },
      { id: 'production-evidence', path: selectedProductionPath, active: true, loadedBy: 'working-tree' },
    );
  }

  // Build evidence coverage matrix
  const evidenceCoverage = buildEvidenceCoverage(browserEvaluation, parityReport);

  const audit = assessContractAudit(
    contracts,
    { sourceEvaluation, browserEvaluation },
    { strict, failOnUnresolved, active: contractsActive, extraUnresolved: parityReport?.unresolved },
  );
  let { exitCode, status } = audit;
  const exitReasons = [...audit.exitReasons];
  if (parityReport?.status === 'regression') {
    exitCode = 1;
    if (!audit.emptyAudit) status = 'violations';
    exitReasons.push(`${parityReport.discrepancies.length} prototype-to-production regression(s)`);
  } else if (strict && parityReport && parityReport.matchedScreens.length === 0) {
    if (exitCode !== 1) status = 'zero-match-checks';
    exitCode = 1;
    exitReasons.push('prototype and production evidence have no screen in common');
  }

  return {
    kind: DOCTOR_REPORT_KIND,
    version: DOCTOR_REPORT_VERSION,
    asOf,
    status,
    exitCode,
    exitReasons,
    emptyAudit: audit.emptyAudit,
    trustedBase: trust,
    registriesLoaded,
    inactiveRegistries,
    components: {
      approved: approvedComponents,
      nonApproved: nonApprovedComponents,
    },
    enforcementSplit: {
      enforcedCount: enforcedRules.length,
      advisoryCount: advisoryRules.length,
      enforced: enforcedRules,
      advisory: advisoryRules,
    },
    evidenceCoverage,
    rulesWithoutExecutableChecks,
    unresolved: audit.unresolved,
    zeroMatchChecks: audit.zeroMatchChecks,
    findings: {
      total: audit.findings.length,
      enforcedViolations: audit.enforcedViolations.length,
      items: audit.findings,
      newRegressions: audit.newRegressions,
      inheritedDebt: audit.inheritedDebt,
      expiredDebt: audit.expiredDebt,
      staleDebt: audit.staleDebt,
      retirementReady: sourceEvaluation?.retirementReady ?? [],
    },
    sourceSummary: sourceEvaluation
      ? {
          filesScanned: sourceEvaluation.filesScanned,
          controlsAnalyzed: sourceEvaluation.controlsAnalyzed,
          matchedContracts: sourceEvaluation.matchedContracts,
          unmatchedContracts: sourceEvaluation.unmatchedContracts,
        }
      : null,
    browserSummary: browserEvaluation
      ? {
          screensEvaluated: browserEvaluation.screensEvaluated,
          matchedContracts: browserEvaluation.matchedContracts,
          unmatchedContracts: browserEvaluation.unmatchedContracts,
        }
      : null,
    parity: parityReport,
    designRuleDrift,
  };
}

export function serializeDoctorReport(report) {
  return `${JSON.stringify(canonicalize(report), null, 2)}\n`;
}

export function renderDoctorReportText(report) {
  const lines = [
    `ux-guard doctor (${report.status}; exit ${report.exitCode})`,
    '',
    'Registries loaded:',
    ...(report.registriesLoaded.length
      ? report.registriesLoaded.map((r) => `  - ${r.id}: ${r.path} (${r.active ? 'active' : 'loaded-not-enforced'})`)
      : ['  (none)']),
    '',
    'Inactive or unconfigured registries:',
    ...(report.inactiveRegistries.length
      ? report.inactiveRegistries.map((r) => `  - ${r.id}: ${r.path} — ${r.message}`)
      : ['  (none)']),
    '',
    `Approved components: ${report.components.approved.length} (non-approved: ${report.components.nonApproved.length})`,
    `Rules: ${report.enforcementSplit.enforcedCount} enforced, ${report.enforcementSplit.advisoryCount} advisory`,
    `Rules without executable checks: ${report.rulesWithoutExecutableChecks.length}`,
    `Evidence coverage: ${report.evidenceCoverage.routes.length} route(s), ${report.evidenceCoverage.roles.length} role(s), ${report.evidenceCoverage.states.length} state(s), ${report.evidenceCoverage.viewportWidths.length} viewport width(s)`,
    `Findings: ${report.findings.enforcedViolations} enforced violation(s), ${report.findings.newRegressions.length} new regression(s), ${report.findings.inheritedDebt.length} inherited debt, ${report.unresolved.length} unresolved`,
    `Zero-match checks: ${report.zeroMatchChecks.length}`,
  ];
  for (const finding of report.findings.items.filter((f) => f.status === 'violation')) {
    lines.push(`  - [${finding.enforcement}] ${finding.code}: ${finding.message}`);
  }
  for (const item of report.unresolved) lines.push(`  - [unresolved] ${item.code}: ${item.message}`);
  if (report.emptyAudit) {
    lines.push('WARNING: Audit is empty or inactive — a zero violation count does NOT prove compliance.');
  }
  if (report.parity) {
    lines.push(`Prototype/Production parity: ${report.parity.status} (${report.parity.discrepancies.length} discrepancy(ies), ${report.parity.unresolved.length} unresolved)`);
  }
  if (report.designRuleDrift?.hasDrift) {
    lines.push(`Design rule drift: ${report.designRuleDrift.staleEvidence.length} stale evidence, ${report.designRuleDrift.expiredExceptions.length} expired exception(s)`);
  }
  if (report.exitReasons.length) {
    lines.push('', 'Summary:', ...report.exitReasons.map((r) => `  - ${r}`));
  }
  return `${lines.join('\n')}\n`;
}

function buildEvidenceCoverage(browserEvaluation, parityReport) {
  const entries = [...(browserEvaluation?.coverage ?? [])];
  for (const screen of parityReport?.matchedScreens ?? []) {
    entries.push({
      adapterId: 'parity',
      route: screen.route,
      role: screen.role,
      state: screen.state,
      viewportWidth: screen.viewportWidth,
    });
  }
  const routes = [...new Set(entries.map((e) => e.route))].sort();
  const roles = [...new Set(entries.map((e) => e.role))].sort();
  const states = [...new Set(entries.map((e) => e.state))].sort();
  const viewportWidths = [...new Set(entries.map((e) => e.viewportWidth))].sort((a, b) => a - b);
  return { routes, roles, states, viewportWidths, entries };
}
