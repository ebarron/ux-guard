import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  DEFAULT_DESIGN_RULES_PATH,
  DESIGN_RULES_KIND,
  DESIGN_RULES_VERSION,
  DesignRuleError,
  applicableDesignRules,
  detectSupersededRuleDrift,
  listDesignRules,
  parseDesignRuleEvidence,
  parseDesignRules,
  validateDesignRuleContext,
  verifyDesignRules,
} from './design-rules.mjs';
import { readRepositoryFile } from './review-store.mjs';
import { canonicalize } from './run-contract.mjs';
import { ConfigError } from './yaml.mjs';

const HELP = `usage: ux-guard design-rules <command> [options]

commands:
  validate               validate the registry and print content digests
  list                   list current and historical rule revisions
  show <id>              show the approved or latest revision
  applicable             resolve approved guidance for the supplied context
  verify                 report advisory outcomes from existing Browser assertions
  drift                  identify stale evidence or expired exceptions after rule changes

common options:
  --root <dir>           repository root (default: current directory)
  --rules <path>         repository-relative rule file (default: ${DEFAULT_DESIGN_RULES_PATH})
  --format text|json     output format (default: text)

scoped options:
  --revision <n>         exact revision for show
  --include-proposed     include proposed revisions in applicable
  --route <path>         literal route or single-segment :parameter template
  --feature <id>         app-defined feature (applicable and verify)
  --component <id>       app-defined component (applicable and verify)
  --interaction <id>     app-defined interaction type (applicable and verify)
  --profile <id>         app-defined viewport profile (applicable and verify)
  --state <id>           app-defined interaction state (applicable and verify)
  --role <id>            known role; repeatable (applicable and verify)
  --permission <id>      known permission; repeatable (applicable and verify)
  --no-permissions       explicitly known empty permission set
  --evidence <path>      repository-relative binding receipt (verify and drift)
  --as-of <YYYY-MM-DD>   UTC date for verify and drift (default: today)
  --fail-on-drift        exit 1 when drift finds stale or expired bindings

These commands are read-only and do not activate or enforce policy.
`;

const STRING = { type: 'string' };
const FLAG = { type: 'boolean' };
const CONTEXT_OPTIONS = ['route', 'feature', 'component', 'interaction', 'profile', 'state', 'role', 'permission', 'no-permissions'];
const SETTINGS = {
  validate: [], list: [], show: ['revision'],
  applicable: [...CONTEXT_OPTIONS, 'include-proposed'],
  verify: [...CONTEXT_OPTIONS, 'evidence', 'as-of'],
  drift: ['evidence', 'as-of', 'fail-on-drift'],
};

export function designRulesCommand(argv, io) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: true,
      options: {
        root: STRING, rules: STRING, format: STRING, help: { ...FLAG, short: 'h' },
        revision: STRING, 'include-proposed': FLAG,
        route: STRING, feature: STRING, component: STRING, interaction: STRING, profile: STRING, state: STRING,
        role: { ...STRING, multiple: true }, permission: { ...STRING, multiple: true }, 'no-permissions': FLAG,
        evidence: STRING, 'as-of': STRING, 'fail-on-drift': FLAG,
      },
    });
  } catch (error) {
    return commandError(error, io);
  }
  try {
    return run(parsed, io);
  } catch (error) {
    if (error instanceof DesignRuleError || error instanceof ConfigError || error.code?.startsWith('E')) {
      return commandError(error, io);
    }
    throw error;
  }
}

function run({ values, positionals }, io) {
  if (values.help || (positionals.length === 0 && !Object.keys(values).length)) {
    io.out.write(HELP);
    return 0;
  }
  const [command, selectedId, ...rest] = positionals;
  if (!Object.hasOwn(SETTINGS, command)) throw new DesignRuleError(`unknown design-rules command ${command ?? '(missing)'}`);
  if (rest.length || (command === 'show' ? !selectedId : selectedId !== undefined)) {
    throw new DesignRuleError(command === 'show' ? 'show requires exactly one rule ID' : `${command} does not take a positional argument`);
  }
  const allowed = ['root', 'rules', 'format', ...SETTINGS[command]];
  for (const flag of Object.keys(values)) {
    if (!allowed.includes(flag)) throw new DesignRuleError(`--${flag} is not valid for ${command}`);
  }
  const format = values.format ?? 'text';
  if (!['text', 'json'].includes(format)) throw new DesignRuleError('--format must be text or json');
  if (values.permission && values['no-permissions']) {
    throw new DesignRuleError('--permission and --no-permissions cannot be combined');
  }
  const selectedRevision = values.revision === undefined ? null : Number(values.revision);
  if (selectedRevision !== null &&
      (!/^[1-9]\d*$/.test(values.revision) || !Number.isSafeInteger(selectedRevision))) {
    throw new DesignRuleError('--revision must be a positive integer');
  }
  const context = validateDesignRuleContext(Object.fromEntries([
    ['route', values.route], ['feature', values.feature], ['component', values.component],
    ['interactionType', values.interaction], ['profile', values.profile], ['state', values.state], ['roles', values.role],
    ['permissions', values['no-permissions'] ? [] : values.permission],
  ].filter(([, value]) => value !== undefined)));
  const root = resolve(values.root ?? process.cwd());
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new DesignRuleError('repository root must be a directory');
  const path = values.rules ?? DEFAULT_DESIGN_RULES_PATH;
  const file = readRepositoryFile(root, path, 'design rules');
  if (!file && (values.rules !== undefined || command === 'show' || values.evidence !== undefined)) {
    throw new DesignRuleError(`design rules not found at ${path}`);
  }
  const registry = file ? parseDesignRules(file.text) : null;
  const header = {
    kind: 'ux-guard-design-rule-query', version: DESIGN_RULES_VERSION, command,
    status: registry ? 'configured' : 'not-configured', path, sha256: file ? `sha256:${file.sha256}` : null,
  };
  let output;
  if (command === 'drift') {
    const receipt = values.evidence === undefined ? null : requiredFile(root, values.evidence, 'design rule evidence');
    const evidence = receipt ? parseDesignRuleEvidence(receipt.text) : null;
    const result = detectSupersededRuleDrift(
      registry ?? { kind: DESIGN_RULES_KIND, version: DESIGN_RULES_VERSION, rules: [] },
      { evidence, asOf: values['as-of'] },
    );
    output = { ...header, ...result };
  } else if (command === 'verify') {
    const receipt = values.evidence === undefined ? null : requiredFile(root, values.evidence, 'design rule evidence');
    const evidence = receipt ? parseDesignRuleEvidence(receipt.text) : null;
    const result = verifyDesignRules(registry ?? { kind: DESIGN_RULES_KIND, version: DESIGN_RULES_VERSION, rules: [] }, {
      context, evidence, checkout: evidence ? identifyCheckout(root) : null,
      readReport: (reportPath) => requiredFile(root, reportPath, 'Browser UI evidence report').text,
      asOf: values['as-of'],
    });
    output = { ...header, ...result,
      receipt: receipt ? { path: values.evidence, sha256: `sha256:${receipt.sha256}` } : null };
  } else if (command === 'applicable') {
    const rules = registry ? applicableDesignRules(registry, context, { includeProposed: values['include-proposed'] }) : [];
    output = { ...header, context, referenceResolution: 'declared-only', rules };
  } else {
    const rules = registry ? listDesignRules(registry) : [];
    if (command === 'show') {
      const history = rules.filter(({ id }) => id === selectedId);
      const rule = selectedRevision === null
        ? history.find(({ state }) => state === 'approved') ?? history[0]
        : history.find(({ revision }) => revision === selectedRevision);
      if (!rule) throw new DesignRuleError(`design rule not found: ${selectedId}${selectedRevision === null ? '' : `@${selectedRevision}`}`);
      output = { ...header, referenceResolution: 'declared-only', rule };
    } else {
      output = { ...header, rules: rules.map(({ id, revision, state, name, contentDigest }) => ({
        id, revision, state, name, contentDigest,
      })) };
    }
  }
  io.out.write(format === 'json' ? `${JSON.stringify(canonicalize(output), null, 2)}\n` : render(output));
  return command === 'drift' && values['fail-on-drift'] && output.hasDrift ? 1 : 0;
}

function requiredFile(root, path, label) {
  const file = readRepositoryFile(root, path, label);
  if (!file) throw new DesignRuleError(`${label} not found at ${path}`);
  return file;
}

function identifyCheckout(root) {
  const options = {
    cwd: root, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  };
  try {
    const commit = execFileSync('git', ['rev-parse', '--verify', 'HEAD^{commit}'], options).trim();
    const status = execFileSync('git', [
      '-c', 'core.fsmonitor=false', 'status', '--porcelain=v1', '-z', '--untracked-files=normal', '--ignore-submodules=none',
    ], options);
    return { commit, dirty: status !== '' };
  } catch {
    return null;
  }
}

function render(output) {
  if (output.status === 'not-configured') return `No design rules configured (${output.path}).\n`;
  if (output.rule) {
    const rule = output.rule;
    return `${[
      heading(rule), rule.description, `Rationale: ${rule.rationale}`, `Content digest: ${rule.contentDigest}`,
      ...(rule.approval ? [`Approved by ${rule.approval.reviewer} at ${rule.approval.reviewedAt}: ${rule.approval.rationale}`] : []),
      ...(rule.retirement ? [`Retirement: ${rule.retirement.rationale}${rule.retirement.supersededBy
        ? ` → ${rule.retirement.supersededBy.id}@${rule.retirement.supersededBy.revision}` : ''}`] : []),
      `Scope: ${JSON.stringify(rule.scope)}`,
      ...renderReferences(rule),
      ...Object.entries(rule.examples ?? {}).flatMap(([key, entries]) => entries.map((entry) => `${key} example: ${entry}`)),
      ...rule.criteria.flatMap(renderCriterion),
    ].join('\n')}\n`;
  }
  if (output.command === 'drift') return `${[
    `Design rule drift check (as of ${output.asOf}): ${output.hasDrift ? 'drift detected' : 'no drift detected'}`,
    `Superseded/deprecated rules: ${output.supersededRules.length}`,
    `Stale evidence bindings: ${output.staleEvidence.length}`,
    `Stale baselines: ${output.staleBaselines.length}`,
    `Stale tests: ${output.staleTests.length}`,
    `Expired exceptions: ${output.expiredExceptions.length}`,
    ...output.staleEvidence.map((item) => `  - stale evidence: ${item.ruleId}@${item.revision} (${item.criterionId}/${item.caseId}) — ${item.reason}`),
    ...output.expiredExceptions.map((item) => `  - expired exception: ${item.ruleId}@${item.revision} ${item.exceptionId} (expired ${item.expiresOn})`),
  ].join('\n')}\n`;
  if (output.command === 'verify') return `${[
    'Design rule verification (advisory; not enforcement)',
    ...output.rules.flatMap((rule) => [
      `${rule.id}@${rule.revision} — ${rule.name}`,
      ...rule.rows.map(({ criterionId, caseId, method, status, reason, observation }) =>
        `  ${criterionId}${caseId ? ` / ${caseId}` : ''}: ${status} (${method}; ${reason})${observation ? ` — ${observation.summary}` : ''}`),
    ]),
    Object.entries(output.counts).map(([status, count]) => `${count} ${status}`).join(', '),
    ...(output.unusedCases.length ? [`${output.unusedCases.length} evidence case(s) not bound to a current criterion.`] : []),
  ].join('\n')}\n`;
  if (!output.rules.length) return 'No design rules match.\n';
  return `${output.rules.flatMap((rule) => {
    if (output.command === 'applicable') return [
      `${heading(rule)} — ${formatMatch(rule.match)}`, `  ${rule.description}`, `  Rationale: ${rule.rationale}`,
      ...renderReferences(rule).map((line) => `  ${line}`),
      ...rule.criteria.flatMap(renderCriterion),
    ];
    return [`${heading(rule)}${output.command === 'validate' ? ` — ${rule.contentDigest}` : ''}`];
  }).join('\n')}\n`;
}

function renderReferences(rule) {
  return Object.entries(rule.references ?? {}).map(([category, references]) =>
    `${category}: ${references.map((reference) => typeof reference === 'string' ? reference : JSON.stringify(reference)).join(', ')}`);
}

function renderCriterion(criterion) {
  return [
    `  ${criterion.id} (${criterion.method}${criterion.match ? `; ${formatMatch(criterion.match)}` : ''}): ${criterion.expectation}`,
    ...(criterion.cases ?? []).map(({ id, context, match, binding }) =>
      `    ${id}${match ? ` (${formatMatch(match)})` : ''}: ${JSON.stringify(context)}${binding
        ? ` → ${[binding.useCaseId, binding.journeyId, binding.variantId, binding.assertionId].join('/')}` : ''}`),
    ...(criterion.exceptions ?? []).map((entry) =>
      `    Exception ${entry.id} (${entry.caseIds.join(', ')}${entry.expiresOn ? ` through ${entry.expiresOn}` : ''}): ${entry.rationale}`),
  ];
}

function formatMatch(match) {
  const missing = (item) => item.scopes?.flatMap(missing) ??
    item.clauses?.filter(({ status }) => status === 'needs-context').flatMap(({ missingContext }) => missingContext) ??
    item.missingContext ?? [];
  return match.status === 'needs-context' ? `${match.status}: ${[...new Set(missing(match))].join(', ')}` : match.status;
}

function heading(rule) { return `${rule.id}@${rule.revision} [${rule.state}] ${rule.name}`; }

function commandError(error, io) {
  io.err.write(`ux-guard design-rules: ${error.message}\n`);
  return 2;
}
