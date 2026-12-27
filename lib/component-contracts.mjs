import { assertRepositoryRelativePath } from './config.mjs';
import { canonicalJson, canonicalize, policyDigest, sha256 } from './run-contract.mjs';

export const DEFAULT_COMPONENT_CONTRACTS_PATH = 'ux-guard/component-contracts.json';
export const DEFAULT_CONTRACT_DEBT_PATH = 'ux-guard/contract-debt.json';
export const COMPONENT_CONTRACTS_KIND = 'ux-guard-component-contracts';
export const COMPONENT_CONTRACTS_VERSION = 1;
export const CONTRACT_DEBT_KIND = 'ux-guard-contract-debt';
export const CONTRACT_DEBT_VERSION = 1;

export const SEMANTIC_INTENTS = Object.freeze([
  'navigation',
  'return-navigation',
  'forward-navigation',
  'dialog-launch',
  'confirmation',
  'submission',
  'in-form-utility',
  'destructive-operation',
  'status-indicator',
  'disclosure',
  'selection',
  'filtering',
  'page-management',
  'record-action',
  'operation',
]);

export const USAGE_CONTEXTS = Object.freeze([
  'page-header',
  'section-header',
  'record',
  'row',
  'table',
  'card',
  'dialog',
  'form',
  'toolbar',
  'nav-group',
  'return-nav',
  'forward-nav',
  'main',
  'sidebar',
  'footer',
]);

export const CONTRACT_STATUSES = Object.freeze([
  'proposed',
  'approved',
  'tolerated-legacy',
  'deprecated',
  'retired',
]);

export const ENFORCEMENT_MODES = Object.freeze(['advisory', 'enforced']);
export const SEVERITIES = Object.freeze(['low', 'medium', 'high', 'critical']);
export const UNRESOLVED_POLICIES = Object.freeze(['review', 'warn', 'fail']);
export const POLICY_RULE_KINDS = Object.freeze([
  'nav-uses-links',
  'ops-use-buttons',
  'no-native-bypass',
  'status-badge-noninteractive',
  'selection-control-over-toggle-buttons',
  'return-nav-separation',
  'actions-before-long-list',
  'responsive-no-overflow',
  'no-redundant-page-row-action',
  'page-actions-near-heading',
  'record-actions-within-record',
]);

const ID = /^[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const NEAR_TARGETS = new Set([
  'page-heading',
  'section-heading',
  'record',
  'table',
  'dialog',
  'nav-group',
]);
const WITHIN_TARGETS = new Set([
  'record',
  'row',
  'dialog',
  'form',
  'page-header',
  'section-header',
  'nav-group',
  'table',
  'card',
  'toolbar',
]);
const BEFORE_TARGETS = new Set(['long-list', 'data-table']);

export class ComponentContractError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ComponentContractError';
  }
}

export function parseComponentContracts(source) {
  return validateComponentContracts(parseJson(source, 'component contracts'));
}

export function serializeComponentContracts(registry) {
  validateComponentContracts(registry);
  return `${JSON.stringify(canonicalize(registry), null, 2)}\n`;
}

export function componentContractContentDigest(entry) {
  const { status, approval, retirement, ...content } = entry;
  return policyDigest(content);
}

export function componentContractsDigest(registry) {
  validateComponentContracts(registry);
  return `sha256:${sha256(serializeComponentContracts(registry))}`;
}

export function validateComponentContracts(registry) {
  fields(
    registry,
    ['kind', 'version', 'components'],
    ['name', 'description', 'policies', 'rules', 'adapters'],
    'component contracts',
  );
  if (
    registry.kind !== COMPONENT_CONTRACTS_KIND ||
    registry.version !== COMPONENT_CONTRACTS_VERSION
  ) {
    fail('unsupported component contracts schema');
  }
  if (registry.name !== undefined) text(registry.name, 'component contracts.name');
  if (registry.description !== undefined) {
    text(registry.description, 'component contracts.description');
  }
  if (registry.policies !== undefined) {
    validatePolicies(registry.policies, 'component contracts.policies');
  }
  if (registry.adapters !== undefined) {
    validateAdapters(registry.adapters, 'component contracts.adapters');
  }

  const componentIds = new Set();
  for (const [index, entry] of array(
    registry.components,
    'component contracts.components',
  ).entries()) {
    const path = `components[${index}]`;
    validateComponentContract(entry, path);
    requireEnforcedApprovalDigest(entry, path, registry.policies);
    if (componentIds.has(entry.id)) {
      fail(`duplicate component contract id ${entry.id}`);
    }
    componentIds.add(entry.id);
  }

  const ruleIds = new Set();
  for (const [index, rule] of array(
    registry.rules ?? [],
    'component contracts.rules',
  ).entries()) {
    const path = `rules[${index}]`;
    validatePolicyRule(rule, path);
    requireEnforcedApprovalDigest(rule, path, registry.policies);
    if (ruleIds.has(rule.id)) {
      fail(`duplicate component contract rule id ${rule.id}`);
    }
    ruleIds.add(rule.id);
  }

  validateContractReferences(registry, componentIds);
  return registry;
}

// A dangling id would silently disable a replacement hint or an adapter binding.
function validateContractReferences(registry, componentIds) {
  const reference = (value, path, ids = componentIds) => {
    if (value !== undefined && !ids.has(value)) fail(`${path} references unknown contract ${value}`);
  };
  const ruleIds = new Set((registry.rules ?? []).map((rule) => rule.id));
  for (const [index, entry] of registry.components.entries()) {
    const path = `components[${index}]`;
    reference(entry.deprecationPolicy?.replacementContractId, `${path}.deprecationPolicy.replacementContractId`);
    reference(entry.retirement?.supersededBy, `${path}.retirement.supersededBy`);
    if (entry.retirement?.supersededBy === entry.id || entry.deprecationPolicy?.replacementContractId === entry.id) {
      fail(`${path} cannot be replaced by itself`);
    }
  }
  for (const [index, rule] of (registry.rules ?? []).entries()) {
    reference(rule.retirement?.supersededBy, `rules[${index}].retirement.supersededBy`, ruleIds);
  }
  for (const [adapterId, adapter] of Object.entries(registry.adapters ?? {})) {
    for (const [index, binding] of (adapter.bindings ?? []).entries()) {
      reference(binding.contractId, `component contracts.adapters.${adapterId}.bindings[${index}].contractId`);
    }
  }
}

// An unscoped rule applies everywhere.
export function policyRuleAppliesToRoute(rule, route) {
  return !rule.scope?.routes || rule.scope.routes.includes(route);
}

export function policyRuleAppliesToFile(rule, file) {
  return (
    !rule.scope?.files ||
    rule.scope.files.some((path) => file === path || file.startsWith(`${path.replace(/\/$/, '')}/`))
  );
}

export function parseContractDebt(source) {
  return validateContractDebt(parseJson(source, 'contract debt baseline'));
}

export function serializeContractDebt(debt) {
  validateContractDebt(debt);
  return `${JSON.stringify(canonicalize(debt), null, 2)}\n`;
}

export function validateContractDebt(debt) {
  fields(
    debt,
    ['kind', 'version', 'entries'],
    ['generatedFrom', 'notes'],
    'contract debt baseline',
  );
  if (debt.kind !== CONTRACT_DEBT_KIND || debt.version !== CONTRACT_DEBT_VERSION) {
    fail('unsupported contract debt baseline schema');
  }
  if (debt.notes !== undefined) text(debt.notes, 'contract debt.notes');
  if (debt.generatedFrom !== undefined) {
    fields(
      debt.generatedFrom,
      [],
      ['contractsDigest', 'recordedAt'],
      'contract debt.generatedFrom',
    );
    if (debt.generatedFrom.contractsDigest !== undefined) {
      digest(
        debt.generatedFrom.contractsDigest,
        'contract debt.generatedFrom.contractsDigest',
      );
    }
    if (debt.generatedFrom.recordedAt !== undefined) {
      timestamp(
        debt.generatedFrom.recordedAt,
        'contract debt.generatedFrom.recordedAt',
      );
    }
  }
  const seen = new Set();
  for (const [index, entry] of array(
    debt.entries,
    'contract debt.entries',
  ).entries()) {
    const path = `entries[${index}]`;
    fields(
      entry,
      ['contractId', 'code', 'location', 'limit'],
      ['rationale', 'expiresOn', 'owner'],
      path,
    );
    id(entry.contractId, `${path}.contractId`);
    id(entry.code, `${path}.code`);
    text(entry.location, `${path}.location`);
    if (!Number.isInteger(entry.limit) || entry.limit < 1) {
      fail(`${path}.limit must be a positive integer`);
    }
    if (entry.rationale !== undefined) text(entry.rationale, `${path}.rationale`);
    if (entry.owner !== undefined) text(entry.owner, `${path}.owner`);
    if (entry.expiresOn !== undefined) date(entry.expiresOn, `${path}.expiresOn`);
    const key = debtEntryKey(entry.contractId, entry.code, entry.location);
    if (seen.has(key)) fail(`duplicate contract debt entry for ${key}`);
    seen.add(key);
  }
  return debt;
}

export function createContractDebtBaseline(findings, { contractsDigest, recordedAt, notes } = {}) {
  const grouped = new Map();
  for (const finding of findings) {
    if (finding.status !== 'violation' && finding.status !== 'legacy-debt') continue;
    const contractId = finding.contractId ?? finding.ruleId;
    if (!contractId || !finding.code) continue;
    const location = finding.file ?? finding.route ?? 'global';
    const key = debtEntryKey(contractId, finding.code, location);
    const existing = grouped.get(key);
    if (existing) {
      existing.limit += 1;
    } else {
      grouped.set(key, {
        contractId,
        code: finding.code,
        location,
        limit: 1,
        rationale: 'Recorded legacy implementation debt for incremental migration.',
      });
    }
  }
  const entries = [...grouped.values()].sort((a, b) =>
    compare(
      debtEntryKey(a.contractId, a.code, a.location),
      debtEntryKey(b.contractId, b.code, b.location),
    ),
  );
  return validateContractDebt({
    kind: CONTRACT_DEBT_KIND,
    version: CONTRACT_DEBT_VERSION,
    ...(contractsDigest || recordedAt
      ? {
          generatedFrom: {
            ...(contractsDigest ? { contractsDigest } : {}),
            ...(recordedAt ? { recordedAt } : {}),
          },
        }
      : {}),
    ...(notes ? { notes } : {}),
    entries,
  });
}

export function debtEntryKey(contractId, code, location) {
  return `${contractId}::${code}::${location}`;
}

export function resolveContractException(exceptions, scope = {}, asOf = todayUtc()) {
  if (!Array.isArray(exceptions) || exceptions.length === 0) return null;
  const isExpired = (entry) => Boolean(entry.expiresOn && entry.expiresOn < asOf);
  const matching = exceptions.filter((entry) => exceptionMatchesScope(entry, scope));
  // A renewed exception must win over the expired one it replaces.
  const exception = matching.find((entry) => !isExpired(entry)) ?? matching[0];
  if (exception) {
    const expired = isExpired(exception);
    return {
      exception,
      active: !expired,
      expired,
      reviewRequired: Boolean(exception.reviewRequired),
    };
  }
  return null;
}

export function evaluateDeprecationAndDebt(contracts, findings, debt = null, asOf = todayUtc()) {
  validateComponentContracts(contracts);
  if (debt !== null) validateContractDebt(debt);

  const debtMap = new Map();
  const debtUsed = new Map();
  for (const entry of debt?.entries ?? []) {
    const key = debtEntryKey(entry.contractId, entry.code, entry.location);
    debtMap.set(key, entry);
    debtUsed.set(key, 0);
  }

  const classified = [];
  const newRegressions = [];
  const inheritedDebt = [];
  const expiredDebt = [];

  for (const finding of findings) {
    if (finding.status !== 'violation') {
      classified.push(finding);
      continue;
    }
    const contractId = finding.contractId ?? finding.ruleId;
    const location = finding.file ?? finding.route ?? 'global';
    const key = debtEntryKey(contractId, finding.code, location);
    const baselineEntry = debtMap.get(key);
    const used = debtUsed.get(key) ?? 0;

    if (baselineEntry && used < baselineEntry.limit) {
      debtUsed.set(key, used + 1);
      const isExpired = Boolean(baselineEntry.expiresOn && baselineEntry.expiresOn < asOf);
      if (isExpired) {
        const entry = {
          ...finding,
          classification: 'new-regression',
          debtStatus: 'expired-debt',
          debtEntry: baselineEntry,
        };
        classified.push(entry);
        newRegressions.push(entry);
        expiredDebt.push(entry);
      } else {
        const entry = {
          ...finding,
          status: 'legacy-debt',
          classification: 'inherited-debt',
          debtStatus: 'tolerated-within-limit',
          debtEntry: baselineEntry,
        };
        classified.push(entry);
        inheritedDebt.push(entry);
      }
      continue;
    }

    const entry = {
      ...finding,
      classification: finding.enforcement === 'enforced' ? 'new-regression' : 'advisory',
      debtStatus: baselineEntry ? 'exceeded-debt-limit' : 'new',
      ...(baselineEntry ? { debtEntry: baselineEntry } : {}),
    };
    classified.push(entry);
    if (finding.enforcement === 'enforced') {
      newRegressions.push(entry);
    }
  }

  const staleDebt = [];
  for (const entry of debt?.entries ?? []) {
    const key = debtEntryKey(entry.contractId, entry.code, entry.location);
    const observed = debtUsed.get(key) ?? 0;
    if (observed < entry.limit) {
      staleDebt.push({
        ...entry,
        observed,
        reduction: entry.limit - observed,
      });
    }
  }

  return {
    findings: classified,
    newRegressions,
    inheritedDebt,
    expiredDebt,
    staleDebt,
  };
}

export function discoverComponentContractCandidates(analysis, { name = 'Discovered component contracts' } = {}) {
  const byComponent = new Map();
  for (const control of analysis.controls ?? []) {
    const componentName = control.component ?? control.tagName;
    if (!componentName) continue;
    const key = `${control.isNative ? 'native' : 'component'}:${componentName}`;
    let group = byComponent.get(key);
    if (!group) {
      group = {
        component: componentName,
        isNative: Boolean(control.isNative),
        variants: new Set(),
        intents: new Set(),
        contexts: new Set(),
        elements: new Set(),
        roles: new Set(),
        files: new Set(),
        wrappers: new Set(),
        count: 0,
      };
      byComponent.set(key, group);
    }
    group.count += 1;
    if (control.file) group.files.add(control.file);
    for (const variant of [control.variant ?? []].flat()) group.variants.add(variant);
    for (const intent of control.inferredIntents ?? []) group.intents.add(intent);
    for (const ctx of control.contexts ?? []) group.contexts.add(ctx);
    if (control.renderedElement) group.elements.add(control.renderedElement);
    if (control.role) group.roles.add(control.role);
    if (control.wrapperName) group.wrappers.add(control.wrapperName);
  }

  const usedIds = new Map();
  const components = [...byComponent.values()]
    .sort((a, b) => compare(a.component, b.component))
    .map((group) => {
      const slug = slugify(group.component);
      const baseId = group.isNative ? `ui.native.${slug}` : `ui.component.${slug}`;
      const collisions = usedIds.get(baseId) ?? 0;
      usedIds.set(baseId, collisions + 1);
      const idValue = collisions ? `${baseId}-${collisions + 1}` : baseId;
      const approvedVariants = [...group.variants].sort();
      const intents = [...group.intents]
        .filter((intent) => SEMANTIC_INTENTS.includes(intent))
        .sort();
      const allowedContexts = [...group.contexts]
        .filter((ctx) => USAGE_CONTEXTS.includes(ctx))
        .sort();
      const elements = [...group.elements].sort();
      const roles = [...group.roles].sort();
      const aliases = [...group.wrappers].sort();

      return {
        id: idValue,
        name: `${group.component} (${group.count} observed; requires human review)`,
        component: group.component,
        ...(aliases.length ? { aliases } : {}),
        approvedVariants,
        intents: intents.length ? intents : ['operation'],
        ...(allowedContexts.length ? { allowedContexts } : {}),
        ...(elements.length || roles.length
          ? {
              expectedSemantics: {
                ...(elements.length ? { elements } : {}),
                ...(roles.length ? { roles } : {}),
              },
            }
          : {}),
        severity: 'medium',
        status: 'proposed',
        enforcement: 'advisory',
      };
    });

  return validateComponentContracts({
    kind: COMPONENT_CONTRACTS_KIND,
    version: COMPONENT_CONTRACTS_VERSION,
    name,
    description:
      'Auto-discovered candidate component contracts. Observed usage is NOT approval; review, tighten, and approve explicitly.',
    policies: {
      defaultEnforcement: 'advisory',
      unresolvedHandling: 'review',
      requireMatchedChecks: false,
    },
    components,
    rules: [],
  });
}

export function isContractExecutable(contract) {
  if (!contract || typeof contract !== 'object') return false;
  const populated = (value) =>
    Array.isArray(value)
      ? value.length > 0
      : isRecord(value)
        ? Object.values(value).some(populated)
        : value !== undefined && value !== null && value !== false;
  const { safeToTrigger, trigger, ...expectedBehavior } = contract.behavioral ?? {};
  return (
    contract.status === 'deprecated' ||
    contract.status === 'retired' ||
    // expectedSemantics.interactive: false is itself a constraint.
    contract.expectedSemantics?.interactive !== undefined ||
    [
      contract.approvedVariants,
      contract.prohibitedVariants,
      contract.intents,
      contract.prohibitedIntents,
      contract.allowedContexts,
      contract.prohibitedContexts,
      contract.expectedSemantics,
      contract.visualTreatment,
      contract.placement,
      expectedBehavior,
    ].some(populated) ||
    Object.values(contract.props ?? {}).some((value) =>
      Array.isArray(value) ? value.length > 0 : isRecord(value) && Object.keys(value).length > 0,
    )
  );
}

function validatePolicies(policies, path) {
  fields(
    policies,
    [],
    ['defaultEnforcement', 'unresolvedHandling', 'requireMatchedChecks', 'requireApprovalDigests', 'longListMinItems'],
    path,
  );
  if (policies.defaultEnforcement !== undefined) {
    choice(policies.defaultEnforcement, ENFORCEMENT_MODES, `${path}.defaultEnforcement`);
  }
  if (policies.unresolvedHandling !== undefined) {
    choice(policies.unresolvedHandling, UNRESOLVED_POLICIES, `${path}.unresolvedHandling`);
  }
  for (const field of ['requireMatchedChecks', 'requireApprovalDigests']) {
    if (policies[field] !== undefined && typeof policies[field] !== 'boolean') {
      fail(`${path}.${field} must be a boolean`);
    }
  }
  if (
    policies.longListMinItems !== undefined &&
    (!Number.isInteger(policies.longListMinItems) || policies.longListMinItems < 1)
  ) {
    fail(`${path}.longListMinItems must be a positive integer`);
  }
}

function validateAdapters(adapters, path) {
  if (adapters === null || typeof adapters !== 'object' || Array.isArray(adapters)) {
    fail(`${path} must be an object keyed by adapter id`);
  }
  for (const [adapterId, adapter] of Object.entries(adapters)) {
    id(adapterId, `${path}.${adapterId}`);
    const adapterPath = `${path}.${adapterId}`;
    fields(adapter, ['framework'], ['target', 'description', 'bindings'], adapterPath);
    text(adapter.framework, `${adapterPath}.framework`);
    if (adapter.target !== undefined) {
      choice(adapter.target, ['prototype', 'production'], `${adapterPath}.target`);
    }
    if (adapter.description !== undefined) {
      text(adapter.description, `${adapterPath}.description`);
    }
    if (adapter.bindings !== undefined) {
      for (const [index, binding] of array(
        adapter.bindings,
        `${adapterPath}.bindings`,
      ).entries()) {
        const bPath = `${adapterPath}.bindings[${index}]`;
        fields(
          binding,
          ['contractId'],
          ['selector', 'component', 'variant', 'intent', 'context', 'recordSelector'],
          bPath,
        );
        id(binding.contractId, `${bPath}.contractId`);
        if (binding.selector !== undefined) text(binding.selector, `${bPath}.selector`);
        if (binding.component !== undefined) text(binding.component, `${bPath}.component`);
        if (binding.variant !== undefined) text(binding.variant, `${bPath}.variant`);
        if (binding.intent !== undefined) choice(binding.intent, SEMANTIC_INTENTS, `${bPath}.intent`);
        if (binding.context !== undefined) choice(binding.context, USAGE_CONTEXTS, `${bPath}.context`);
        if (binding.recordSelector !== undefined) {
          fail(`${bPath}.recordSelector is not supported; annotate record containers with data-ux-record`);
        }
      }
    }
  }
}

function validateComponentContract(entry, path) {
  fields(
    entry,
    ['id', 'name', 'component', 'status', 'enforcement'],
    [
      'description',
      'rationale',
      'aliases',
      'approvedVariants',
      'prohibitedVariants',
      'intents',
      'prohibitedIntents',
      'allowedContexts',
      'prohibitedContexts',
      'expectedSemantics',
      'props',
      'visualTreatment',
      'placement',
      'behavioral',
      'equivalents',
      'exceptions',
      'severity',
      'approval',
      'retirement',
      'deprecationPolicy',
      'selector',
      'binding',
      'designRuleIds',
    ],
    path,
  );
  id(entry.id, `${path}.id`);
  text(entry.name, `${path}.name`);
  text(entry.component, `${path}.component`);
  choice(entry.status, CONTRACT_STATUSES, `${path}.status`);
  choice(entry.enforcement, ENFORCEMENT_MODES, `${path}.enforcement`);

  if (entry.description !== undefined) text(entry.description, `${path}.description`);
  if (entry.rationale !== undefined) text(entry.rationale, `${path}.rationale`);
  if (entry.severity !== undefined) choice(entry.severity, SEVERITIES, `${path}.severity`);
  if (entry.selector !== undefined) text(entry.selector, `${path}.selector`);

  if (entry.aliases !== undefined) {
    for (const [index, alias] of array(entry.aliases, `${path}.aliases`).entries()) {
      const aPath = `${path}.aliases[${index}]`;
      if (typeof alias === 'string') {
        text(alias, aPath);
      } else {
        fields(alias, ['name'], ['module', 'defaultProps'], aPath);
        text(alias.name, `${aPath}.name`);
        if (alias.module !== undefined) text(alias.module, `${aPath}.module`);
        if (alias.defaultProps !== undefined && !isRecord(alias.defaultProps)) {
          fail(`${aPath}.defaultProps must be an object`);
        }
      }
    }
  }

  if (entry.approvedVariants !== undefined) {
    validateVariants(entry.approvedVariants, `${path}.approvedVariants`);
  }
  if (entry.prohibitedVariants !== undefined) {
    validateVariants(entry.prohibitedVariants, `${path}.prohibitedVariants`);
  }
  if (entry.intents !== undefined) {
    unique(entry.intents, (v, p) => choice(v, SEMANTIC_INTENTS, p), `${path}.intents`, { empty: true });
  }
  if (entry.prohibitedIntents !== undefined) {
    unique(
      entry.prohibitedIntents,
      (v, p) => choice(v, SEMANTIC_INTENTS, p),
      `${path}.prohibitedIntents`,
      { empty: true },
    );
  }
  if (entry.allowedContexts !== undefined) {
    unique(entry.allowedContexts, (v, p) => choice(v, USAGE_CONTEXTS, p), `${path}.allowedContexts`, {
      empty: true,
    });
  }
  if (entry.prohibitedContexts !== undefined) {
    unique(
      entry.prohibitedContexts,
      (v, p) => choice(v, USAGE_CONTEXTS, p),
      `${path}.prohibitedContexts`,
      { empty: true },
    );
  }

  if (entry.expectedSemantics !== undefined) {
    validateExpectedSemantics(entry.expectedSemantics, `${path}.expectedSemantics`);
  }
  if (entry.props !== undefined) {
    validatePropContract(entry.props, `${path}.props`);
  }
  if (entry.visualTreatment !== undefined) {
    validateVisualTreatment(entry.visualTreatment, `${path}.visualTreatment`);
  }
  if (entry.placement !== undefined) {
    validatePlacement(entry.placement, `${path}.placement`);
  }
  if (entry.behavioral !== undefined) {
    validateBehavioral(entry.behavioral, `${path}.behavioral`);
  }
  if (entry.equivalents !== undefined) {
    for (const [index, eq] of array(entry.equivalents, `${path}.equivalents`).entries()) {
      const ePath = `${path}.equivalents[${index}]`;
      fields(eq, ['framework'], ['selector', 'elements', 'roles', 'classes', 'notes'], ePath);
      text(eq.framework, `${ePath}.framework`);
      if (eq.selector !== undefined) text(eq.selector, `${ePath}.selector`);
      if (eq.elements !== undefined) unique(eq.elements, text, `${ePath}.elements`, { empty: true });
      if (eq.roles !== undefined) unique(eq.roles, text, `${ePath}.roles`, { empty: true });
      if (eq.classes !== undefined) unique(eq.classes, text, `${ePath}.classes`, { empty: true });
      if (eq.notes !== undefined) text(eq.notes, `${ePath}.notes`);
    }
  }
  if (entry.exceptions !== undefined) {
    validateExceptions(entry.exceptions, `${path}.exceptions`);
  }
  if (entry.binding !== undefined) {
    fields(
      entry.binding,
      [],
      ['contractAttr', 'intentAttr', 'contextAttr', 'selector', 'matchProps'],
      `${path}.binding`,
    );
    if (entry.binding.contractAttr !== undefined) {
      text(entry.binding.contractAttr, `${path}.binding.contractAttr`);
    }
    if (entry.binding.intentAttr !== undefined) {
      text(entry.binding.intentAttr, `${path}.binding.intentAttr`);
    }
    if (entry.binding.contextAttr !== undefined) {
      text(entry.binding.contextAttr, `${path}.binding.contextAttr`);
    }
    if (entry.binding.selector !== undefined) {
      fail(`${path}.binding.selector is not supported; use data-ux-contract or pass adapters.<id>.bindings[].selector to the evidence collector`);
    }
    if (entry.binding.matchProps !== undefined && !isRecord(entry.binding.matchProps)) {
      fail(`${path}.binding.matchProps must be an object`);
    }
  }
  if (entry.designRuleIds !== undefined) {
    unique(entry.designRuleIds, (v, p) => id(v, p), `${path}.designRuleIds`, { empty: true });
  }
  if (entry.deprecationPolicy !== undefined) {
    fields(
      entry.deprecationPolicy,
      [],
      ['disallowNewUsages', 'allowedLegacyFiles', 'replacementContractId'],
      `${path}.deprecationPolicy`,
    );
    if (
      entry.deprecationPolicy.disallowNewUsages !== undefined &&
      typeof entry.deprecationPolicy.disallowNewUsages !== 'boolean'
    ) {
      fail(`${path}.deprecationPolicy.disallowNewUsages must be a boolean`);
    }
    if (entry.deprecationPolicy.allowedLegacyFiles !== undefined) {
      unique(
        entry.deprecationPolicy.allowedLegacyFiles,
        (v, p) => assertRepositoryRelativePath(v, p),
        `${path}.deprecationPolicy.allowedLegacyFiles`,
        { empty: true },
      );
    }
    if (entry.deprecationPolicy.replacementContractId !== undefined) {
      id(
        entry.deprecationPolicy.replacementContractId,
        `${path}.deprecationPolicy.replacementContractId`,
      );
    }
  }

  validateApprovalAndRetirement(entry, path);
}

function validatePolicyRule(rule, path) {
  fields(
    rule,
    ['id', 'name', 'kind', 'status', 'enforcement'],
    [
      'description',
      'rationale',
      'params',
      'severity',
      'scope',
      'exceptions',
      'approval',
      'retirement',
      'designRuleIds',
    ],
    path,
  );
  id(rule.id, `${path}.id`);
  text(rule.name, `${path}.name`);
  choice(rule.kind, POLICY_RULE_KINDS, `${path}.kind`);
  choice(rule.status, CONTRACT_STATUSES, `${path}.status`);
  choice(rule.enforcement, ENFORCEMENT_MODES, `${path}.enforcement`);
  if (rule.description !== undefined) text(rule.description, `${path}.description`);
  if (rule.rationale !== undefined) text(rule.rationale, `${path}.rationale`);
  if (rule.severity !== undefined) choice(rule.severity, SEVERITIES, `${path}.severity`);
  if (rule.params !== undefined && !isRecord(rule.params)) {
    fail(`${path}.params must be an object`);
  }
  if (rule.scope !== undefined) {
    fields(rule.scope, [], ['routes', 'files'], `${path}.scope`);
    if (rule.scope.routes !== undefined) unique(rule.scope.routes, text, `${path}.scope.routes`);
    if (rule.scope.files !== undefined) {
      unique(rule.scope.files, (v, p) => assertRepositoryRelativePath(v, p), `${path}.scope.files`);
    }
  }
  for (const key of ['minItems', 'minSeparationPx']) {
    const value = rule.params?.[key];
    if (value !== undefined && (!Number.isFinite(value) || value < (key === 'minItems' ? 1 : 0))) {
      fail(`${path}.params.${key} must be a ${key === 'minItems' ? 'positive' : 'non-negative'} number`);
    }
  }
  if (rule.exceptions !== undefined) validateExceptions(rule.exceptions, `${path}.exceptions`);
  if (rule.designRuleIds !== undefined) {
    unique(rule.designRuleIds, (v, p) => id(v, p), `${path}.designRuleIds`, { empty: true });
  }
  validateApprovalAndRetirement(rule, path);
}

function requireEnforcedApprovalDigest(entry, path, policies) {
  if (
    policies?.requireApprovalDigests &&
    entry.status === 'approved' && entry.enforcement === 'enforced' && !entry.approval?.contentDigest
  ) {
    fail(`${path}.approval.contentDigest is required by policies.requireApprovalDigests for approved, enforced entries`);
  }
}

function validateApprovalAndRetirement(entry, path) {
  if (entry.approval !== undefined) {
    if (entry.status === 'proposed') {
      fail(`${path} proposed contract cannot carry approval`);
    }
    fields(
      entry.approval,
      ['reviewer', 'reviewedAt', 'rationale'],
      ['contentDigest'],
      `${path}.approval`,
    );
    text(entry.approval.reviewer, `${path}.approval.reviewer`);
    timestamp(entry.approval.reviewedAt, `${path}.approval.reviewedAt`);
    text(entry.approval.rationale, `${path}.approval.rationale`);
    if (entry.approval.contentDigest !== undefined) {
      digest(entry.approval.contentDigest, `${path}.approval.contentDigest`);
      if (entry.approval.contentDigest !== componentContractContentDigest(entry)) {
        fail(
          `${path}.approval.contentDigest does not match contract content; re-approve changed content explicitly`,
        );
      }
    }
  }
  if (entry.retirement !== undefined) {
    if (entry.status !== 'deprecated' && entry.status !== 'retired') {
      fail(`${path}.retirement is only valid for deprecated or retired contracts`);
    }
    fields(
      entry.retirement,
      ['rationale'],
      ['supersededBy', 'retiredAt'],
      `${path}.retirement`,
    );
    text(entry.retirement.rationale, `${path}.retirement.rationale`);
    if (entry.retirement.supersededBy !== undefined) {
      id(entry.retirement.supersededBy, `${path}.retirement.supersededBy`);
    }
    if (entry.retirement.retiredAt !== undefined) {
      timestamp(entry.retirement.retiredAt, `${path}.retirement.retiredAt`);
    }
  }
}

function validateVariants(variants, path) {
  for (const [index, variant] of array(variants, path).entries()) {
    const vPath = `${path}[${index}]`;
    if (typeof variant === 'string') {
      text(variant, vPath);
    } else if (isRecord(variant) && Object.keys(variant).length > 0) {
      for (const [key, value] of Object.entries(variant)) {
        text(key, `${vPath}.${key}`);
        if (typeof value !== 'string' && typeof value !== 'boolean' && typeof value !== 'number') {
          fail(`${vPath}.${key} must be a string, boolean, or number`);
        }
      }
    } else {
      fail(`${vPath} must be a variant name or non-empty prop map`);
    }
  }
}

function validateExpectedSemantics(semantics, path) {
  fields(
    semantics,
    [],
    ['elements', 'roles', 'interactive', 'requireAccessibleName'],
    path,
  );
  if (semantics.elements !== undefined) {
    unique(semantics.elements, text, `${path}.elements`, { empty: true });
  }
  if (semantics.roles !== undefined) {
    unique(semantics.roles, text, `${path}.roles`, { empty: true });
  }
  if (semantics.interactive !== undefined && typeof semantics.interactive !== 'boolean') {
    fail(`${path}.interactive must be a boolean`);
  }
  if (
    semantics.requireAccessibleName !== undefined &&
    typeof semantics.requireAccessibleName !== 'boolean'
  ) {
    fail(`${path}.requireAccessibleName must be a boolean`);
  }
}

function validatePropContract(props, path) {
  fields(
    props,
    [],
    ['required', 'prohibited', 'prohibitedStyleOverrides', 'prohibitedClasses'],
    path,
  );
  if (props.required !== undefined && !isRecord(props.required)) {
    fail(`${path}.required must be an object`);
  }
  if (props.prohibited !== undefined && !isRecord(props.prohibited)) {
    fail(`${path}.prohibited must be an object`);
  }
  if (props.prohibitedStyleOverrides !== undefined) {
    unique(props.prohibitedStyleOverrides, text, `${path}.prohibitedStyleOverrides`, {
      empty: true,
    });
  }
  if (props.prohibitedClasses !== undefined) {
    unique(props.prohibitedClasses, text, `${path}.prohibitedClasses`, { empty: true });
  }
}

function validateVisualTreatment(vt, path) {
  fields(
    vt,
    [],
    [
      'disallowFilledBackground',
      'disallowButtonBorder',
      'disallowNavigationChevron',
      'allowNavigationChevron',
      'requireVisualSeparationFrom',
      'maxFontWeight',
      'minTapTargetPx',
    ],
    path,
  );
  for (const flag of [
    'disallowFilledBackground',
    'disallowButtonBorder',
    'disallowNavigationChevron',
    'allowNavigationChevron',
  ]) {
    if (vt[flag] !== undefined && typeof vt[flag] !== 'boolean') {
      fail(`${path}.${flag} must be a boolean`);
    }
  }
  if (vt.requireVisualSeparationFrom !== undefined) {
    unique(
      vt.requireVisualSeparationFrom,
      (v, p) => choice(v, USAGE_CONTEXTS, p),
      `${path}.requireVisualSeparationFrom`,
      { empty: true },
    );
  }
  if (vt.maxFontWeight !== undefined && (!Number.isFinite(vt.maxFontWeight) || vt.maxFontWeight <= 0)) {
    fail(`${path}.maxFontWeight must be a positive number`);
  }
  if (vt.minTapTargetPx !== undefined && (!Number.isFinite(vt.minTapTargetPx) || vt.minTapTargetPx <= 0)) {
    fail(`${path}.minTapTargetPx must be a positive number`);
  }
}

function validatePlacement(placement, path) {
  fields(
    placement,
    [],
    ['near', 'within', 'before', 'separateGroupFrom', 'disallowDuplicateInScope'],
    path,
  );
  if (placement.near !== undefined && !NEAR_TARGETS.has(placement.near)) {
    fail(`${path}.near must be one of ${[...NEAR_TARGETS].join(', ')}`);
  }
  if (placement.within !== undefined && !WITHIN_TARGETS.has(placement.within)) {
    fail(`${path}.within must be one of ${[...WITHIN_TARGETS].join(', ')}`);
  }
  if (placement.before !== undefined && !BEFORE_TARGETS.has(placement.before)) {
    fail(`${path}.before must be one of ${[...BEFORE_TARGETS].join(', ')}`);
  }
  if (placement.separateGroupFrom !== undefined) {
    unique(
      placement.separateGroupFrom,
      (v, p) => choice(v, USAGE_CONTEXTS, p),
      `${path}.separateGroupFrom`,
      { empty: true },
    );
  }
  if (
    placement.disallowDuplicateInScope !== undefined &&
    placement.disallowDuplicateInScope !== 'record-vs-page'
  ) {
    fail(`${path}.disallowDuplicateInScope only supports record-vs-page`);
  }
}

function validateBehavioral(behavioral, path) {
  fields(
    behavioral,
    ['safeToTrigger'],
    ['trigger', 'expectDialogOpen', 'disallowNavigation', 'expectNavigation'],
    path,
  );
  if (typeof behavioral.safeToTrigger !== 'boolean') {
    fail(`${path}.safeToTrigger must be a boolean`);
  }
  if (behavioral.trigger !== undefined && behavioral.trigger !== 'click') {
    fail(`${path}.trigger must be click`);
  }
  for (const flag of ['expectDialogOpen', 'disallowNavigation', 'expectNavigation']) {
    if (behavioral[flag] !== undefined && typeof behavioral[flag] !== 'boolean') {
      fail(`${path}.${flag} must be a boolean`);
    }
  }
}

function validateExceptions(exceptions, path) {
  const seen = new Set();
  for (const [index, entry] of array(exceptions, path).entries()) {
    const ePath = `${path}[${index}]`;
    fields(
      entry,
      ['id', 'rationale'],
      ['file', 'route', 'controlId', 'code', 'expiresOn', 'reviewRequired'],
      ePath,
    );
    id(entry.id, `${ePath}.id`);
    if (seen.has(entry.id)) fail(`${path} repeats exception id ${entry.id}`);
    seen.add(entry.id);
    text(entry.rationale, `${ePath}.rationale`);
    if (!['file', 'route', 'controlId', 'code'].some((key) => entry[key] !== undefined)) {
      fail(`${ePath} must be scoped by file, route, controlId, or code`);
    }
    if (entry.file !== undefined) assertRepositoryRelativePath(entry.file, `${ePath}.file`);
    if (entry.route !== undefined) text(entry.route, `${ePath}.route`);
    if (entry.controlId !== undefined) text(entry.controlId, `${ePath}.controlId`);
    if (entry.code !== undefined) id(entry.code, `${ePath}.code`);
    if (entry.expiresOn !== undefined) date(entry.expiresOn, `${ePath}.expiresOn`);
    if (entry.reviewRequired !== undefined && typeof entry.reviewRequired !== 'boolean') {
      fail(`${ePath}.reviewRequired must be a boolean`);
    }
  }
}

function exceptionMatchesScope(exception, scope) {
  if (exception.file !== undefined && exception.file !== scope.file) return false;
  if (exception.route !== undefined && exception.route !== scope.route) return false;
  if (exception.controlId !== undefined && exception.controlId !== scope.controlId) return false;
  if (exception.code !== undefined && exception.code !== scope.code) return false;
  return true;
}

function parseJson(source, label) {
  if (typeof source !== 'string') fail(`${label} must be JSON text`);
  try {
    return JSON.parse(source);
  } catch {
    fail(`${label} is not valid JSON`);
  }
}

function fields(value, required, optional, path) {
  if (!isRecord(value)) fail(`${path} must be an object`);
  for (const key of required) {
    if (!Object.hasOwn(value, key)) fail(`${path}.${key} is required`);
  }
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) {
      fail(`${path}.${key} is not supported`);
    }
  }
}

function array(value, path) {
  if (!Array.isArray(value)) fail(`${path} must be an array`);
  return value;
}

function unique(value, validator, path, { empty = false } = {}) {
  if (!Array.isArray(value) || (!empty && value.length === 0)) {
    fail(`${path} must be ${empty ? 'an array' : 'a non-empty array'}`);
  }
  const seen = new Set();
  for (const [index, part] of value.entries()) {
    validator(part, `${path}[${index}]`);
    const key = canonicalJson(part);
    if (seen.has(key)) fail(`${path} must not contain duplicates`);
    seen.add(key);
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function id(value, path) {
  if (typeof value !== 'string' || !ID.test(value)) {
    fail(`${path} must be a stable id`);
  }
}

function text(value, path) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
  ) {
    fail(`${path} must contain non-empty text`);
  }
}

function choice(value, options, path) {
  if (!options.includes(value)) {
    fail(`${path} must be one of ${options.join(', ')}`);
  }
}

function digest(value, path) {
  if (typeof value !== 'string' || !DIGEST.test(value)) {
    fail(`${path} must be a prefixed SHA-256 digest`);
  }
}

function date(value, path) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\d$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  ) {
    fail(`${path} must be a calendar date (YYYY-MM-DD)`);
  }
}

function timestamp(value, path) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().replace(/\.000Z$/, 'Z') !== value.replace(/\.000Z$/, 'Z')
  ) {
    fail(`${path} must be a UTC timestamp`);
  }
}

function slugify(value) {
  return String(value)
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'control';
}

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function fail(message) {
  throw new ComponentContractError(message);
}
