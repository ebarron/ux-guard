import { lstatSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { BrowserContractError } from './browser-contracts.mjs';
import {
  ComponentContractError,
  DEFAULT_COMPONENT_CONTRACTS_PATH,
  componentContractContentDigest,
  componentContractsDigest,
  createContractDebtBaseline,
  discoverComponentContractCandidates,
  serializeComponentContracts,
  serializeContractDebt,
} from './component-contracts.mjs';
import { ensureLocalDirectory, resolveRepositoryPath } from './config.mjs';
import {
  analyzeConfiguredSources,
  assessContractAudit,
  loadBrowserEvidence,
  loadContractPolicy,
  loadOptionalConfig,
  resolveAuditDate,
  runContractEvaluations,
  selectContractsPath,
  selectDebtPath,
  selectSourceRoots,
} from './contract-audit.mjs';
import { DesignRuleError } from './design-rules.mjs';
import {
  renderDoctorReportText,
  runDoctorAudit,
  serializeDoctorReport,
} from './doctor.mjs';
import {
  comparePrototypeAndProduction,
  serializePrototypeParity,
} from './prototype-parity.mjs';
import { canonicalize } from './run-contract.mjs';
import { ConfigError } from './yaml.mjs';

const DOCTOR_HELP = `usage: ux-guard doctor [options]

Report loaded and inactive registries, approved components and variants,
advisory versus enforced rules, evidence coverage, rules without executable
checks, unresolved identities, regressions versus inherited debt, and
zero-match or empty audits.

options:
  --root <dir>                   repository root (default: current directory)
  --base <ref>                   load config, contracts, debt, and design rules from a
                                 trusted Git revision; source and evidence stay local
  --contracts <path>             repository-relative component contracts file
  --design-rules <path>          repository-relative design rules file
  --design-rule-evidence <path>  repository-relative design rule evidence receipt
  --debt <path>                  repository-relative contract debt baseline
  --browser-evidence <path>      browser contract evidence file (repeatable)
  --prototype-evidence <path>    prototype browser evidence for parity checks
  --production-evidence <path>   production browser evidence for parity checks
  --source-root <dir>            source root to analyze (repeatable)
  --strict                       fail closed on empty audits or zero-match enforced checks
  --fail-on-unresolved           exit 3 when unresolved findings remain
  --as-of <YYYY-MM-DD>           UTC date for exception/debt expiry checks
  --format text|json             output format (default: text)

exit codes:
  0  no enforced violations (without --strict, also for an empty audit)
  1  enforced violations, parity regressions, or strict empty/zero-match audit
  2  configuration, schema, path, or execution error
  3  unresolved findings remain (with --fail-on-unresolved or an
     unresolvedHandling policy of fail)
`;

const CONTRACTS_HELP = `usage: ux-guard contracts <command> [options]

commands:
  validate               validate component contracts and print content digests
  evaluate               evaluate source and/or browser evidence against contracts
  discover               scan TSX/JSX/JS/HTML and propose unapproved contracts
  baseline               build a legacy debt baseline from current findings
  parity                 compare prototype and production evidence against contracts
  retire                 report deprecated contracts ready for retirement

options:
  --root <dir>                   repository root (default: current directory)
  --contracts <path>             component contracts path (default: ${DEFAULT_COMPONENT_CONTRACTS_PATH})
  --debt <path>                  contract debt baseline path
  --source-root <dir>            source root to scan (repeatable)
  --browser-evidence <path>      browser contract evidence file (repeatable)
  --prototype <path>             prototype browser evidence (parity)
  --production <path>            production browser evidence (parity)
  --output <path>                no-overwrite output file (discover, baseline)
  --strict                       fail closed on empty audits or zero-match enforced checks
  --fail-on-unresolved           exit 3 when unresolved findings remain
  --as-of <YYYY-MM-DD>           UTC date for expiry checks
  --format text|json             output format (default: text)
`;

const STRING = { type: 'string' };
const FLAG = { type: 'boolean' };
const COMMON_OPTIONS = ['root', 'format', 'help'];
const CONTRACT_COMMANDS = {
  validate: ['contracts'],
  evaluate: ['contracts', 'debt', 'source-root', 'browser-evidence', 'strict', 'fail-on-unresolved', 'as-of'],
  discover: ['source-root', 'output'],
  baseline: ['contracts', 'source-root', 'browser-evidence', 'output', 'as-of'],
  parity: ['contracts', 'debt', 'prototype', 'production', 'strict', 'fail-on-unresolved', 'as-of'],
  retire: ['contracts', 'debt', 'source-root', 'as-of'],
};

export function doctorCommand(argv, io) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: true,
      options: {
        root: STRING,
        base: STRING,
        contracts: STRING,
        'design-rules': STRING,
        'design-rule-evidence': STRING,
        debt: STRING,
        'browser-evidence': { ...STRING, multiple: true },
        'prototype-evidence': STRING,
        'production-evidence': STRING,
        'source-root': { ...STRING, multiple: true },
        strict: FLAG,
        'fail-on-unresolved': FLAG,
        'as-of': STRING,
        format: STRING,
        help: { ...FLAG, short: 'h' },
      },
    });
  } catch (error) {
    io.err.write(`ux-guard doctor: ${error.message}\n`);
    return 2;
  }

  try {
    const { values, positionals } = parsed;
    if (values.help) {
      io.out.write(DOCTOR_HELP);
      return 0;
    }
    if (positionals.length > 0) {
      throw new ConfigError(`unexpected argument ${positionals[0]}`);
    }
    const format = values.format ?? 'text';
    if (!['text', 'json'].includes(format)) {
      throw new ConfigError('--format must be text or json');
    }
    const root = resolve(values.root ?? process.cwd());
    if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
      throw new ConfigError('repository root must be a directory');
    }
    const report = runDoctorAudit({
      root,
      base: values.base ?? null,
      contractsPath: values.contracts ?? null,
      designRulesPath: values['design-rules'] ?? null,
      designRuleEvidencePath: values['design-rule-evidence'] ?? null,
      debtPath: values.debt ?? null,
      browserEvidencePaths: values['browser-evidence'] ?? null,
      prototypeEvidencePath: values['prototype-evidence'] ?? null,
      productionEvidencePath: values['production-evidence'] ?? null,
      sourceRoots: values['source-root'] ?? null,
      strict: Boolean(values.strict),
      failOnUnresolved: Boolean(values['fail-on-unresolved']),
      asOf: values['as-of'],
    });
    io.out.write(
      format === 'json' ? serializeDoctorReport(report) : renderDoctorReportText(report),
    );
    return report.exitCode;
  } catch (error) {
    if (isKnownCommandError(error)) {
      io.err.write(`ux-guard doctor: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
}

export function contractsCommand(argv, io) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: true,
      options: {
        root: STRING,
        contracts: STRING,
        debt: STRING,
        'source-root': { ...STRING, multiple: true },
        'browser-evidence': { ...STRING, multiple: true },
        prototype: STRING,
        production: STRING,
        output: STRING,
        strict: FLAG,
        'fail-on-unresolved': FLAG,
        'as-of': STRING,
        format: STRING,
        help: { ...FLAG, short: 'h' },
      },
    });
  } catch (error) {
    io.err.write(`ux-guard contracts: ${error.message}\n`);
    return 2;
  }

  try {
    return runContracts(parsed, io);
  } catch (error) {
    if (isKnownCommandError(error)) {
      io.err.write(`ux-guard contracts: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
}

function runContracts({ values, positionals }, io) {
  if (values.help || (positionals.length === 0 && Object.keys(values).length === 0)) {
    io.out.write(CONTRACTS_HELP);
    return 0;
  }
  const [sub, ...rest] = positionals;
  if (!Object.hasOwn(CONTRACT_COMMANDS, sub ?? '')) {
    throw new ConfigError(`unknown contracts command ${sub ?? '(missing)'}`);
  }
  if (rest.length > 0) throw new ConfigError(`unexpected argument ${rest[0]}`);
  // An ignored flag would look like a check that ran.
  const unsupported = Object.keys(values).find(
    (name) => !COMMON_OPTIONS.includes(name) && !CONTRACT_COMMANDS[sub].includes(name),
  );
  if (unsupported) throw new ConfigError(`--${unsupported} is not supported by contracts ${sub}`);
  const format = values.format ?? 'text';
  if (!['text', 'json'].includes(format)) {
    throw new ConfigError('--format must be text or json');
  }
  const root = resolve(values.root ?? process.cwd());
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    throw new ConfigError('repository root must be a directory');
  }
  const asOf = resolveAuditDate(values['as-of']);
  const config = loadOptionalConfig(root, null);
  const write = (json, lines) =>
    io.out.write(format === 'json' ? json : `${lines.join('\n')}\n`);
  const toJson = (output) => `${JSON.stringify(canonicalize(output), null, 2)}\n`;

  if (sub === 'discover') {
    const analysis = analyzeConfiguredSources(root, config, selectSourceRoots(config, values['source-root'], ['.']));
    const candidate = discoverComponentContractCandidates(analysis);
    if (values.output) {
      writeNoOverwrite(root, values.output, serializeComponentContracts(candidate), 'discovered contracts');
    }
    write(serializeComponentContracts(candidate), [
      `Discovered ${candidate.components.length} candidate component contract(s) across ${analysis.files.length} file(s).`,
      'All discovered contracts start as status="proposed" (unapproved; advisory).',
      ...(values.output ? [`Wrote unapproved candidate to ${values.output}`] : []),
      ...candidate.components.map((c) => `  - ${c.id}: ${c.name}`),
    ]);
    return 0;
  }

  const contractsPath = selectContractsPath(root, config, values.contracts) ?? DEFAULT_COMPONENT_CONTRACTS_PATH;
  const usesDebt = CONTRACT_COMMANDS[sub].includes('debt');
  const { contracts, debt } = loadContractPolicy(root, {
    contractsPath,
    debtPath: usesDebt ? selectDebtPath(root, config, values.debt) : null,
  });

  if (sub === 'validate') {
    const describe = (entry, extra) => ({
      id: entry.id,
      ...extra,
      status: entry.status,
      enforcement: entry.enforcement,
      contentDigest: componentContractContentDigest(entry),
    });
    const output = {
      kind: 'ux-guard-component-contracts-validation',
      version: 1,
      path: contractsPath,
      digest: componentContractsDigest(contracts),
      components: contracts.components.map((c) => describe(c, { component: c.component })),
      rules: (contracts.rules ?? []).map((r) => describe(r, { kind: r.kind })),
    };
    write(toJson(output), [
      `Component contracts valid: ${contractsPath} (${output.digest})`,
      ...output.components.map((c) => `  component ${c.id} [${c.status}; ${c.enforcement}] — ${c.contentDigest}`),
      ...output.rules.map((r) => `  rule ${r.id} [${r.status}; ${r.enforcement}] — ${r.contentDigest}`),
    ]);
    return 0;
  }

  if (sub === 'parity') {
    const protoPath = values.prototype ?? config?.contracts?.prototypeEvidence;
    const prodPath = values.production ?? config?.contracts?.productionEvidence;
    if (!protoPath || !prodPath) {
      throw new ConfigError('contracts parity requires --prototype and --production evidence paths');
    }
    const report = comparePrototypeAndProduction({
      contracts,
      prototypeEvidence: loadBrowserEvidence(root, protoPath, 'prototype evidence'),
      productionEvidence: loadBrowserEvidence(root, prodPath, 'production evidence'),
      debt,
      asOf,
    });
    write(serializePrototypeParity(report), [
      `Prototype-to-production parity: ${report.status}`,
      `  Matched screens: ${report.matchedScreens.length}`,
      `  Discrepancies: ${report.discrepancies.length}`,
      `  Unresolved: ${report.unresolved.length}`,
      ...report.discrepancies.map((d) => `  - [${d.code}] ${d.message}`),
      ...report.unresolved.map((u) => `  - [unresolved/${u.code}] ${u.message}`),
    ]);
    if (report.status === 'regression') return 1;
    if (report.matchedScreens.length === 0 && (values.strict || contracts.policies?.requireMatchedChecks)) return 1;
    const mustResolve = values['fail-on-unresolved'] || contracts.policies?.unresolvedHandling === 'fail';
    return report.status === 'incomplete' && mustResolve ? 3 : 0;
  }

  const evaluations = runContractEvaluations(root, {
    contracts,
    debt,
    config,
    roots: selectSourceRoots(config, values['source-root'], sub === 'evaluate' ? [] : ['.']),
    browserPaths: sub === 'retire' ? [] : (values['browser-evidence'] ?? config?.contracts?.browserEvidence ?? []),
    asOf,
  });
  const { sourceEvaluation, browserEvaluation } = evaluations;

  if (sub === 'evaluate') {
    const audit = assessContractAudit(contracts, evaluations, {
      strict: values.strict,
      failOnUnresolved: values['fail-on-unresolved'],
    });
    const output = {
      kind: 'ux-guard-component-contracts-evaluation',
      version: 1,
      contractsPath,
      exitCode: audit.exitCode,
      exitReasons: audit.exitReasons,
      emptyAudit: audit.emptyAudit,
      summary: {
        enforcedViolations: audit.enforcedViolations.length,
        totalFindings: audit.findings.length,
        inheritedDebt: audit.inheritedDebt.length,
        unresolved: audit.unresolved.length,
        matchedChecks: audit.matchedChecks,
      },
      zeroMatchChecks: audit.zeroMatchChecks,
      source: sourceEvaluation,
      browser: browserEvaluation,
    };
    write(toJson(output), [
      `Component contract evaluation (${contractsPath}): exit ${audit.exitCode}`,
      `  Enforced violations: ${output.summary.enforcedViolations}`,
      `  Inherited debt: ${output.summary.inheritedDebt}`,
      `  Unresolved for review: ${output.summary.unresolved}`,
      `  Matched checks: ${output.summary.matchedChecks}`,
      ...(audit.emptyAudit ? ['  WARNING: No enforced check matched any control; audit is empty.'] : []),
      ...audit.exitReasons.map((reason) => `  ${reason}`),
      ...audit.findings.map((f) => `  - [${f.status}/${f.enforcement}] ${f.code}: ${f.message}`),
      ...audit.unresolved.map((u) => `  - [unresolved] ${u.code}: ${u.message}`),
    ]);
    return audit.exitCode;
  }

  if (sub === 'baseline') {
    const recorded = createContractDebtBaseline(
      [...(sourceEvaluation?.findings ?? []), ...(browserEvaluation?.findings ?? [])],
      { contractsDigest: componentContractsDigest(contracts), recordedAt: new Date().toISOString() },
    );
    if (values.output) {
      writeNoOverwrite(root, values.output, serializeContractDebt(recorded), 'contract debt baseline');
    }
    write(serializeContractDebt(recorded), [
      `Recorded ${recorded.entries.length} legacy debt baseline entry(ies).${values.output ? ` Wrote ${values.output}.` : ''}`,
    ]);
    return 0;
  }

  const output = {
    kind: 'ux-guard-contract-retirement-report',
    version: 1,
    contractsPath,
    retirementReady: sourceEvaluation.retirementReady,
    staleDebt: sourceEvaluation.staleDebt,
  };
  write(toJson(output), [
    `Deprecated contracts ready for retirement: ${output.retirementReady.length}`,
    ...output.retirementReady.map((r) => `  - ${r.contractId} (${r.component}): 0 remaining usages`),
    `Reducible debt baseline entries: ${output.staleDebt.length}`,
    ...output.staleDebt.map((s) => `  - ${s.contractId} / ${s.code} in ${s.location}: ${s.observed}/${s.limit} remaining`),
  ]);
  return 0;
}

function writeNoOverwrite(root, relPath, contents, label) {
  const full = resolveRepositoryPath(root, relPath, label);
  ensureLocalDirectory(root, dirname(full), label, true);
  const alreadyExists = () => new ConfigError(`${label} already exists at ${relPath}; refusing to overwrite`);
  // Inspect the entry itself: existsSync misses dangling symlinks, and
  // exclusive creation alone does not reject them on all platforms.
  if (lstatSync(full, { throwIfNoEntry: false })) throw alreadyExists();
  try {
    writeFileSync(full, contents, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw alreadyExists();
  }
}

function isKnownCommandError(error) {
  return (
    error instanceof ConfigError ||
    error instanceof ComponentContractError ||
    error instanceof BrowserContractError ||
    error instanceof DesignRuleError ||
    // Filesystem errors only; ERR_* codes are defects and must surface.
    /^E(?!RR_)[A-Z]+$/.test(error?.code ?? '')
  );
}
