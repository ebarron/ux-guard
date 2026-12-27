import { isCanonicalDirectRoute } from './catalog.mjs';
import { assertRepositoryRelativePath } from './config.mjs';
import { parseInterfaceEvidenceReport } from './interface-evidence.mjs';
import { canonicalJson, policyDigest, sha256 } from './run-contract.mjs';

export const DEFAULT_DESIGN_RULES_PATH = 'ux-guard/design-rules.json';
export const DESIGN_RULES_KIND = 'ux-guard-design-rules';
export const DESIGN_RULE_EVIDENCE_KIND = 'ux-guard-design-rule-evidence';
export const DESIGN_RULES_VERSION = 1;

const ID = /^[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*$/;
const REPORT_ID = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const USE_CASE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40,64}$/;
const PARAMETER = /^:[A-Za-z_][A-Za-z0-9_]*$/;
const SEGMENT = /^(?:[A-Za-z0-9._~!$&'()+,;=@-]|%[0-9A-Fa-f]{2})+$/;
const STATES = ['proposed', 'approved', 'deprecated', 'superseded'];
const METHODS = ['deterministic', 'evidence-review', 'judgment'];
const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const OUTCOMES = ['passed', 'failed', 'unverified', 'stale', 'exempt', 'not-applicable'];
const SCOPE_FIELDS = {
  routes: 'route',
  features: 'feature',
  components: 'component',
  interactionTypes: 'interactionType',
  profiles: 'profile',
  states: 'state',
  roles: 'roles',
  permissionsAll: 'permissions',
  permissionsNone: 'permissions',
};
const CONTEXT_FIELDS = [...new Set(Object.values(SCOPE_FIELDS))];

export class DesignRuleError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DesignRuleError';
  }
}

export function parseDesignRules(source) {
  return validateDesignRules(parseJson(source, 'design rules'));
}

export function validateDesignRules(registry) {
  fields(registry, ['kind', 'version', 'rules'], [], 'design rules');
  if (registry.kind !== DESIGN_RULES_KIND || registry.version !== DESIGN_RULES_VERSION) {
    fail('unsupported design rules contract');
  }
  const all = new Map();
  const approved = new Set();
  for (const [index, rule] of array(registry.rules, 'rules').entries()) {
    const path = `rules[${index}]`;
    validateRule(rule, path);
    const key = revisionKey(rule.id, rule.revision);
    if (all.has(key)) fail(`duplicate design rule revision ${key}`);
    all.set(key, rule);
    if (rule.state === 'approved') {
      if (approved.has(rule.id)) fail(`multiple approved revisions for ${rule.id}`);
      approved.add(rule.id);
    }
  }
  for (const rule of all.values()) {
    if (rule.state !== 'superseded') continue;
    const seen = new Set([rule]);
    let cursor = rule;
    while (cursor.state === 'superseded') {
      const { id, revision } = cursor.retirement.supersededBy;
      const target = all.get(revisionKey(id, revision));
      if (!target?.approval || (id === cursor.id && revision <= cursor.revision)) {
        fail(`invalid supersession target ${id}@${revision} for ${cursor.id}@${cursor.revision}`);
      }
      if (seen.has(target)) fail(`cyclic design rule supersession from ${rule.id}@${rule.revision}`);
      seen.add(target);
      cursor = target;
    }
  }
  return registry;
}

// Only the approved decision content is hashed. Lifecycle and provenance are
// recorded separately; retiring a revision does not change what was approved.
export function designRuleContentDigest(rule) {
  const { state, approval, retirement, ...content } = rule;
  return policyDigest(content);
}

export function validateDesignRuleContext(context, path = 'context') {
  fields(context, [], CONTEXT_FIELDS, path);
  for (const field of Object.keys(context)) {
    if (field === 'route') validateRoute(context.route, `${path}.route`);
    else if (field === 'roles' || field === 'permissions') {
      unique(context[field], (value, label) => id(value, label), `${path}.${field}`, { empty: true });
    } else id(context[field], `${path}.${field}`);
  }
  return context;
}

export function listDesignRules(registry) {
  validateDesignRules(registry);
  return ordered(registry.rules).map(withDigest);
}

export function applicableDesignRules(registry, context, { includeProposed = false } = {}) {
  validateDesignRules(registry);
  validateDesignRuleContext(context);
  return ordered(registry.rules).filter(({ state }) =>
    state === 'approved' || (includeProposed && state === 'proposed')).flatMap((rule) => {
    const match = matchScope(rule.scope, context);
    if (match.status === 'not-applicable') return [];
    return [{
      ...withDigest(rule),
      match,
      criteria: rule.criteria.map((criterion) => ({
        ...criterion,
        match: criterion.scope ? andMatch(match, matchScope(criterion.scope, context)) : match,
        ...(criterion.cases ? {
          cases: criterion.cases.map((entry) => ({ ...entry, match: matchCase(entry.context, context) })),
        } : {}),
      })),
    }];
  });
}

export function parseDesignRuleEvidence(source) {
  return validateDesignRuleEvidence(parseJson(source, 'design rule evidence'));
}

export function createDesignRuleEvidence({ reports, cases }) {
  return validateDesignRuleEvidence({
    kind: DESIGN_RULE_EVIDENCE_KIND, version: DESIGN_RULES_VERSION, reports, cases,
  });
}

export function validateDesignRuleEvidence(evidence) {
  fields(evidence, ['kind', 'version', 'reports', 'cases'], [], 'design rule evidence');
  if (evidence.kind !== DESIGN_RULE_EVIDENCE_KIND || evidence.version !== DESIGN_RULES_VERSION) {
    fail('unsupported design rule evidence contract');
  }
  const paths = new Set();
  for (const [index, report] of array(evidence.reports, 'evidence.reports').entries()) {
    const path = `evidence.reports[${index}]`;
    fields(report, ['path', 'sha256'], [], path);
    artifactPath(report.path, `${path}.path`);
    digest(report.sha256, `${path}.sha256`);
    if (paths.has(report.path)) fail(`duplicate evidence report ${report.path}`);
    paths.add(report.path);
  }
  const keys = new Set();
  for (const [index, entry] of array(evidence.cases, 'evidence.cases').entries()) {
    const path = `evidence.cases[${index}]`;
    fields(entry, ['ruleId', 'revision', 'contentDigest', 'criterionId', 'caseId', 'context', 'reportPath', 'assertion'], [], path);
    id(entry.ruleId, `${path}.ruleId`);
    revision(entry.revision, `${path}.revision`);
    digest(entry.contentDigest, `${path}.contentDigest`);
    id(entry.criterionId, `${path}.criterionId`);
    id(entry.caseId, `${path}.caseId`);
    validateDesignRuleContext(entry.context, `${path}.context`);
    validateBinding(entry.assertion, `${path}.assertion`);
    if (!paths.has(entry.reportPath)) fail(`${path}.reportPath must name a declared evidence report`);
    const key = caseKey(entry.ruleId, entry.criterionId, entry.caseId);
    if (keys.has(key)) fail(`duplicate evidence case ${entry.ruleId}/${entry.criterionId}/${entry.caseId}`);
    keys.add(key);
  }
  return evidence;
}

export function verifyDesignRules(registry, {
  context = {}, evidence = null, readReport, checkout = null, asOf = new Date().toISOString().slice(0, 10),
} = {}) {
  validateDesignRules(registry);
  validateDesignRuleContext(context);
  date(asOf, 'verification date');
  if (checkout !== null) {
    fields(checkout, ['commit', 'dirty'], [], 'checkout');
    if (typeof checkout.commit !== 'string' || !COMMIT.test(checkout.commit) ||
        typeof checkout.dirty !== 'boolean') fail('checkout must identify a commit and dirty status');
  }
  const reports = new Map();
  const bindings = new Map();
  if (evidence !== null) {
    validateDesignRuleEvidence(evidence);
    if (typeof readReport !== 'function') fail('evidence verification needs a report reader');
    for (const reference of evidence.reports) {
      const text = readReport(reference.path);
      if (typeof text !== 'string' || `sha256:${sha256(text)}` !== reference.sha256) {
        fail(`evidence report ${reference.path} does not match its SHA-256`);
      }
      let report;
      try {
        report = parseInterfaceEvidenceReport(text);
      } catch (error) {
        fail(`invalid evidence report ${reference.path}: ${error.message}`);
      }
      if (report.interfaceId !== 'browser-ui') fail(`evidence report ${reference.path} must be a Browser UI report`);
      reports.set(reference.path, { reference, report });
    }
    const observedContexts = new Map();
    for (const entry of evidence.cases) {
      const { report } = reports.get(entry.reportPath);
      const key = canonicalJson([report.canonicalHash, entry.assertion]);
      const identity = contextIdentity(entry.context);
      if (observedContexts.has(key) && observedContexts.get(key) !== identity) {
        fail(`evidence report ${entry.reportPath} binds the same assertion to different case contexts`);
      }
      observedContexts.set(key, identity);
      bindings.set(caseKey(entry.ruleId, entry.criterionId, entry.caseId), entry);
    }
  }

  const counts = Object.fromEntries(OUTCOMES.map((status) => [status, 0]));
  const used = new Set();
  const rules = ordered(registry.rules).filter(({ state }) => state === 'approved').map((rule) => {
    const summary = withDigest(rule);
    const ruleMatch = matchScope(rule.scope, context);
    const rows = rule.criteria.flatMap((criterion) => {
      const scopeMatch = criterion.scope ? andMatch(ruleMatch, matchScope(criterion.scope, context)) : ruleMatch;
      return (criterion.cases ?? [null]).map((entry) => {
        const key = entry && caseKey(rule.id, criterion.id, entry.id);
        const binding = key && bindings.get(key);
        if (binding) used.add(key);
        const row = {
          criterionId: criterion.id, expectation: criterion.expectation, method: criterion.method,
          severity: criterion.severity ?? rule.severity ?? null,
          caseId: entry?.id ?? null, caseContext: entry?.context ?? null,
        };
        const caseMatch = entry && matchCase(entry.context, context);
        const match = caseMatch ? andMatch(scopeMatch, caseMatch) : scopeMatch;
        const result = evaluateCase({ summary, criterion, entry, match, caseMatch, binding, reports, checkout, asOf });
        counts[result.status]++;
        return { ...row, ...result };
      });
    });
    return { id: rule.id, revision: rule.revision, name: rule.name, contentDigest: summary.contentDigest, rows };
  });
  const unusedCases = [...bindings.entries()].filter(([key]) => !used.has(key))
    .map(([, { ruleId, revision, criterionId, caseId }]) => ({ ruleId, revision, criterionId, caseId }))
    .sort((a, b) => compare(caseKey(a.ruleId, a.criterionId, a.caseId), caseKey(b.ruleId, b.criterionId, b.caseId)));
  return {
    kind: 'ux-guard-design-rule-verification', version: DESIGN_RULES_VERSION,
    mode: 'advisory', asOf, context, checkout, counts, rules, unusedCases,
  };
}

function evaluateCase({ summary, criterion, entry, match, caseMatch, binding, reports, checkout, asOf }) {
  if (match.status === 'not-applicable') return outcome('not-applicable', 'outside-query-scope', { match });
  // Verify a complete declared case even if a query omitted some of its facts.
  // A supplied filter that the case cannot establish is different.
  if (caseMatch?.status === 'needs-context') {
    return outcome('unverified', 'case-does-not-establish-query-context', { match });
  }
  const exception = criterion.exceptions?.find(({ caseIds }) => caseIds.includes(entry?.id));
  if (exception && (!exception.expiresOn || exception.expiresOn >= asOf)) {
    return outcome('exempt', 'approved-case-exception', { exception });
  }
  const expired = exception ? { expiredException: exception } : {};
  const result = (status, reason, details) => outcome(status, reason, { ...expired, ...details });
  if (criterion.method !== 'deterministic') return result('unverified', 'review-required');
  if (!entry) return result('unverified', 'no-declared-case');
  if (!entry.binding) return result('unverified', 'no-assertion-binding');
  if (!binding) return result('unverified', 'no-evidence-for-case');

  const { reference, report } = reports.get(binding.reportPath);
  const provenance = {
    path: reference.path, sha256: reference.sha256, canonicalHash: report.canonicalHash,
    trust: report.approval.status, producer: report.producer, repository: report.repository,
    assertion: binding.assertion,
  };
  const observed = (status, reason, details) => result(status, reason, { evidence: provenance, ...details });
  if (binding.revision !== summary.revision || binding.contentDigest !== summary.contentDigest) {
    return observed('stale', 'rule-revision-or-content-changed');
  }
  if (contextIdentity(binding.context) !== contextIdentity(entry.context)) return observed('stale', 'case-context-changed');
  if (canonicalJson(binding.assertion) !== canonicalJson(entry.binding)) return observed('stale', 'assertion-binding-changed');
  if (report.repository.commit && checkout?.commit && report.repository.commit !== checkout.commit) {
    return observed('stale', 'different-application-commit');
  }
  if (!report.repository.commit || report.repository.dirty || !checkout?.commit || checkout.dirty !== false) {
    return observed('unverified', 'clean-build-identity-unavailable');
  }
  const { useCaseId, journeyId, variantId, assertionId } = entry.binding;
  const journey = report.useCases.find((item) => item.useCaseId === useCaseId)
    ?.journeys.find((item) => item.journeyId === journeyId && item.variantId === variantId);
  if (!journey) return observed('unverified', 'bound-journey-not-observed');
  if (!['successful', 'failed'].includes(journey.status)) return observed('unverified', `journey-${journey.status}`);
  const assertion = journey.assertions.find((item) => item.assertionId === assertionId);
  if (!assertion) return observed('unverified', 'bound-assertion-not-observed');
  return observed(assertion.status === 'pass' ? 'passed' : 'failed', 'executed-bound-assertion', {
    observation: { summary: assertion.summary, references: assertion.evidence },
  });
}

function validateRule(rule, path) {
  fields(rule, ['id', 'revision', 'state', 'name', 'description', 'rationale', 'scope', 'criteria'],
    ['severity', 'approval', 'retirement', 'references', 'examples'], path);
  id(rule.id, `${path}.id`);
  revision(rule.revision, `${path}.revision`);
  choice(rule.state, STATES, `${path}.state`);
  for (const field of ['name', 'description', 'rationale']) text(rule[field], `${path}.${field}`);
  if (rule.severity !== undefined) choice(rule.severity, SEVERITIES, `${path}.severity`);
  validateScope(rule.scope, `${path}.scope`);
  if (rule.references !== undefined) validateReferences(rule.references, `${path}.references`);
  if (rule.examples !== undefined) {
    fields(rule.examples, [], ['positive', 'negative'], `${path}.examples`);
    for (const [key, values] of Object.entries(rule.examples)) unique(values, text, `${path}.examples.${key}`);
  }
  const criteria = new Set();
  for (const [index, criterion] of array(rule.criteria, `${path}.criteria`, false).entries()) {
    validateCriterion(criterion, rule.scope, `${path}.criteria[${index}]`);
    if (criteria.has(criterion.id)) fail(`${path}.criteria repeats ${criterion.id}`);
    criteria.add(criterion.id);
  }
  if (rule.state === 'approved' && !rule.approval) fail(`${path} requires an exact owner approval`);
  if (rule.approval !== undefined) {
    if (rule.state === 'proposed') fail(`${path} proposed revisions cannot carry approval`);
    fields(rule.approval, ['reviewer', 'reviewedAt', 'rationale', 'contentDigest'], [], `${path}.approval`);
    text(rule.approval.reviewer, `${path}.approval.reviewer`);
    text(rule.approval.rationale, `${path}.approval.rationale`);
    timestamp(rule.approval.reviewedAt, `${path}.approval.reviewedAt`);
    if (rule.approval.contentDigest !== designRuleContentDigest(rule)) {
      fail(`${path}.approval.contentDigest does not bind this revision; propose and review changed content separately`);
    }
  }
  if (rule.state === 'deprecated' || rule.state === 'superseded') {
    const required = rule.state === 'superseded' ? ['rationale', 'supersededBy'] : ['rationale'];
    fields(rule.retirement, required, [], `${path}.retirement`);
    text(rule.retirement.rationale, `${path}.retirement.rationale`);
    if (rule.state === 'superseded') {
      fields(rule.retirement.supersededBy, ['id', 'revision'], [], `${path}.retirement.supersededBy`);
      id(rule.retirement.supersededBy.id, `${path}.retirement.supersededBy.id`);
      revision(rule.retirement.supersededBy.revision, `${path}.retirement.supersededBy.revision`);
    }
  } else if (rule.retirement !== undefined) fail(`${path} is not retired`);
}

function validateCriterion(criterion, ruleScope, path) {
  fields(
    criterion,
    ['id', 'expectation', 'method'],
    ['severity', 'scope', 'cases', 'exceptions', 'executableChecks'],
    path,
  );
  id(criterion.id, `${path}.id`);
  text(criterion.expectation, `${path}.expectation`);
  choice(criterion.method, METHODS, `${path}.method`);
  if (criterion.severity !== undefined) choice(criterion.severity, SEVERITIES, `${path}.severity`);
  if (criterion.scope !== undefined) validateScope(criterion.scope, `${path}.scope`);
  if (criterion.executableChecks !== undefined) {
    for (const [index, check] of array(criterion.executableChecks, `${path}.executableChecks`, false).entries()) {
      const cPath = `${path}.executableChecks[${index}]`;
      fields(check, [], ['contractId', 'ruleId', 'browserCheck', 'sourceCheck'], cPath);
      if (check.contractId !== undefined) id(check.contractId, `${cPath}.contractId`);
      if (check.ruleId !== undefined) id(check.ruleId, `${cPath}.ruleId`);
      if (check.browserCheck !== undefined) id(check.browserCheck, `${cPath}.browserCheck`);
      if (check.sourceCheck !== undefined) id(check.sourceCheck, `${cPath}.sourceCheck`);
      if (check.contractId === undefined && check.ruleId === undefined) {
        fail(`${cPath} requires contractId or ruleId; browserCheck and sourceCheck are metadata only`);
      }
    }
  }
  const cases = new Set();
  const declaredCases = criterion.cases === undefined ? [] : array(criterion.cases, `${path}.cases`, false);
  for (const [index, entry] of declaredCases.entries()) {
    const pathForCase = `${path}.cases[${index}]`;
    fields(entry, ['id', 'context'], ['binding'], pathForCase);
    id(entry.id, `${pathForCase}.id`);
    if (cases.has(entry.id)) fail(`${path}.cases repeats ${entry.id}`);
    cases.add(entry.id);
    validateDesignRuleContext(entry.context, `${pathForCase}.context`);
    if (matchScope(ruleScope, entry.context).status !== 'applies' ||
        (criterion.scope && matchScope(criterion.scope, entry.context).status !== 'applies')) {
      fail(`${pathForCase}.context must establish the rule and criterion scope`);
    }
    if (entry.binding !== undefined) {
      if (criterion.method !== 'deterministic') fail(`${pathForCase} cannot bind a non-deterministic criterion to an assertion`);
      validateBinding(entry.binding, `${pathForCase}.binding`);
    }
  }
  const waived = new Set();
  const exceptions = new Set();
  for (const [index, entry] of array(criterion.exceptions === undefined ? [] : criterion.exceptions, `${path}.exceptions`).entries()) {
    const label = `${path}.exceptions[${index}]`;
    fields(entry, ['id', 'caseIds', 'rationale'], ['expiresOn'], label);
    id(entry.id, `${label}.id`);
    if (exceptions.has(entry.id)) fail(`${path}.exceptions repeats ${entry.id}`);
    exceptions.add(entry.id);
    text(entry.rationale, `${label}.rationale`);
    unique(entry.caseIds, (value, key) => id(value, key), `${label}.caseIds`);
    for (const caseId of entry.caseIds) {
      if (!cases.has(caseId) || waived.has(caseId)) fail(`${label} must name declared cases with no overlapping exception`);
      waived.add(caseId);
    }
    if (entry.expiresOn !== undefined) date(entry.expiresOn, `${label}.expiresOn`);
  }
}

function validateBinding(binding, path) {
  fields(binding, ['useCaseId', 'journeyId', 'variantId', 'assertionId'], [], path);
  for (const [key, value] of Object.entries(binding)) {
    id(value, `${path}.${key}`, key === 'useCaseId' ? USE_CASE_ID : REPORT_ID);
  }
}

function validateReferences(references, path) {
  const simple = ['patterns', 'useCases', 'contracts'];
  const resources = ['specifications', 'wireframes', 'screenshots'];
  fields(references, [], [...simple, ...resources, 'journeys', 'requirements'], path);
  for (const key of simple) {
    if (references[key] !== undefined) unique(references[key], (value, label) => id(value, label), `${path}.${key}`);
  }
  for (const key of resources) {
    if (references[key] === undefined) continue;
    unique(references[key], (value, label) => {
      text(value, label);
      if (/^https:\/\//.test(value)) {
        if (!URL.canParse(value) || /\s/.test(value)) fail(`${label} must be a valid HTTPS reference`);
      } else {
        artifactPath(value.split('#')[0], label);
      }
    }, `${path}.${key}`);
  }
  for (const key of ['journeys', 'requirements']) {
    if (references[key] === undefined) continue;
    const required = ['useCaseId', key === 'journeys' ? 'journeyId' : 'requirementId'];
    const optional = key === 'journeys' ? ['variantId'] : [];
    unique(references[key], (value, label) => {
      fields(value, required, optional, label);
      for (const [field, part] of Object.entries(value)) id(part, `${label}.${field}`);
    }, `${path}.${key}`);
  }
}

function validateScope(scope, path) {
  const identity = [];
  for (const [index, clause] of array(scope, path, false).entries()) {
    const label = `${path}[${index}]`;
    fields(clause, [], ['global', ...Object.keys(SCOPE_FIELDS)], label);
    if (Object.hasOwn(clause, 'global')) {
      if (clause.global !== true || Object.keys(clause).length !== 1 || scope.length !== 1) {
        fail(`${label}.global must be the sole, explicit scope`);
      }
    } else {
      if (Object.keys(clause).length === 0) fail(`${label} must contain a scope predicate or explicit global: true`);
      for (const [key, values] of Object.entries(clause)) {
        unique(values, key === 'routes' ? validateRoute : (value, name) => id(value, name), `${label}.${key}`);
      }
      if (clause.permissionsAll?.some((permission) => clause.permissionsNone?.includes(permission))) {
        fail(`${label} both requires and excludes the same permission`);
      }
    }
    const key = canonicalJson(Object.fromEntries(Object.entries(clause)
      .map(([field, value]) => [field, Array.isArray(value) ? [...value].sort() : value])));
    if (identity.includes(key)) fail(`${label} repeats a scope clause`);
    identity.push(key);
  }
}

function matchScope(scope, query) {
  const clauses = scope.map((clause, index) => {
    const matched = new Set();
    const missing = new Set();
    const mismatched = new Set();
    for (const [field, dimension] of Object.entries(SCOPE_FIELDS)) {
      if (!Object.hasOwn(clause, field)) continue;
      const expected = clause[field];
      const actual = query[dimension];
      let result;
      if (actual === undefined) result = null;
      else if (field === 'routes') result = routeMatch(expected, actual);
      else if (field === 'roles') result = expected.some((role) => actual.includes(role));
      else if (field === 'permissionsAll') result = expected.every((permission) => actual.includes(permission));
      else if (field === 'permissionsNone') result = expected.every((permission) => !actual.includes(permission));
      else result = expected.includes(actual);
      (result === null ? missing : result ? matched : mismatched).add(dimension);
    }
    return { index, status: matchStatus(mismatched, missing), matched: [...matched],
      missingContext: [...missing], mismatched: [...mismatched] };
  });
  const matching = clauses.find(({ status }) => status === 'applies');
  return {
    status: matching?.status ?? (clauses.some(({ status }) => status === 'needs-context') ? 'needs-context' : 'not-applicable'),
    clauses,
  };
}

function matchCase(context, query) {
  const missing = new Set();
  const mismatched = new Set();
  for (const [field, expected] of Object.entries(query)) {
    const actual = context[field];
    if (actual === undefined) missing.add(field);
    else if (field === 'route') {
      const match = routeMatch([actual], expected);
      if (match === null) missing.add(field);
      else if (!match) mismatched.add(field);
    } else if (Array.isArray(expected) ? canonicalJson([...expected].sort()) !== canonicalJson([...actual].sort()) : expected !== actual) {
      mismatched.add(field);
    }
  }
  return { status: matchStatus(mismatched, missing), missingContext: [...missing], mismatched: [...mismatched] };
}

function andMatch(left, right) {
  return {
    status: [left.status, right.status].includes('not-applicable') ? 'not-applicable' :
      [left.status, right.status].includes('needs-context') ? 'needs-context' : 'applies',
    scopes: [left, right],
  };
}

function matchStatus(mismatched, missing) {
  return mismatched.size ? 'not-applicable' : missing.size ? 'needs-context' : 'applies';
}

function routeMatch(templates, query) {
  let possible = false;
  const right = routeSegments(query);
  for (const template of templates) {
    const left = routeSegments(template);
    if (left.length !== right.length) continue;
    if (left.every((segment, i) => PARAMETER.test(segment) || segment === right[i])) return true;
    if (left.every((segment, i) => PARAMETER.test(segment) || PARAMETER.test(right[i]) || segment === right[i])) {
      possible = true;
    }
  }
  return possible ? null : false;
}

function routeSegments(route) {
  return route === '/' ? [] : route.slice(1).split('/');
}

function validateRoute(route, path) {
  if (!isCanonicalDirectRoute(route)) fail(`${path} must be a canonical route or route template`);
  const segments = routeSegments(route);
  const parameters = segments.filter((segment) => PARAMETER.test(segment));
  if (segments.some((segment) => !PARAMETER.test(segment) && !SEGMENT.test(segment)) ||
      new Set(parameters).size !== parameters.length) {
    fail(`${path} must use literal route segments and distinct single-segment :parameters`);
  }
}

function contextIdentity(context) {
  return canonicalJson(Object.fromEntries(Object.entries(context)
    .map(([key, value]) => [key, Array.isArray(value) ? [...value].sort() : value])));
}

function artifactPath(path, label) {
  assertRepositoryRelativePath(path, label);
  if (path.split('/').includes('.') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(path) || /[\u0000-\u001f\u007f]/.test(path)) {
    fail(`${label} must be a canonical repository-relative path`);
  }
}

function parseJson(source, path) {
  if (typeof source !== 'string') fail(`${path} must be JSON text`);
  try {
    return JSON.parse(source);
  } catch {
    fail(`${path} is not valid JSON`);
  }
}

function fields(value, required, optional, path) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(`${path} must be an object`);
  for (const key of required) if (!Object.hasOwn(value, key)) fail(`${path}.${key} is required`);
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) fail(`${path}.${key} is not supported`);
  }
}

function array(value, path, empty = true) {
  if (!Array.isArray(value) || (!empty && value.length === 0)) fail(`${path} must be ${empty ? 'an array' : 'a non-empty array'}`);
  return value;
}

function unique(value, validator, path, { empty = false } = {}) {
  const seen = new Set();
  for (const [index, part] of array(value, path, empty).entries()) {
    validator(part, `${path}[${index}]`);
    const key = canonicalJson(part);
    if (seen.has(key)) fail(`${path} must not contain duplicates`);
    seen.add(key);
  }
}

function id(value, path, pattern = ID) {
  if (typeof value !== 'string' || !pattern.test(value)) fail(`${path} must be a stable id`);
}

function text(value, path) {
  if (typeof value !== 'string' || !value.trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
    fail(`${path} must contain text`);
  }
}

function revision(value, path) {
  if (!Number.isSafeInteger(value) || value <= 0) fail(`${path} must be a positive integer`);
}

function choice(value, options, path) {
  if (!options.includes(value)) fail(`${path} must be one of ${options.join(', ')}`);
}

function digest(value, path) {
  if (typeof value !== 'string' || !DIGEST.test(value)) fail(`${path} must be a prefixed SHA-256 digest`);
}

function date(value, path) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    fail(`${path} must be a calendar date (YYYY-MM-DD)`);
  }
}

function timestamp(value, path) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) ||
      !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().replace(/\.000Z$/, 'Z') !== value.replace(/\.000Z$/, 'Z')) {
    fail(`${path} must be a UTC timestamp`);
  }
}

export function detectSupersededRuleDrift(
  registry,
  {
    evidence = null,
    baselines = [],
    tests = [],
    asOf = new Date().toISOString().slice(0, 10),
  } = {},
) {
  validateDesignRules(registry);
  date(asOf, 'drift check date');
  if (evidence !== null) validateDesignRuleEvidence(evidence);

  const byKey = new Map(registry.rules.map((r) => [revisionKey(r.id, r.revision), withDigest(r)]));
  const approvedById = new Map(
    registry.rules.filter((r) => r.state === 'approved').map((r) => [r.id, withDigest(r)]),
  );

  const supersededRules = ordered(registry.rules)
    .filter((r) => r.state === 'superseded' || r.state === 'deprecated')
    .map((r) => ({
      id: r.id,
      revision: r.revision,
      state: r.state,
      contentDigest: designRuleContentDigest(r),
      supersededBy: r.retirement?.supersededBy ?? null,
      currentApproved: approvedById.has(r.id)
        ? {
            revision: approvedById.get(r.id).revision,
            contentDigest: approvedById.get(r.id).contentDigest,
          }
        : null,
    }));

  const classifyBinding = (entry, kind) => {
    const active = approvedById.get(entry.ruleId);
    const exact = entry.revision !== undefined ? byKey.get(revisionKey(entry.ruleId, entry.revision)) : null;
    if (!active) {
      return {
        kind,
        ...entry,
        reason: exact ? `rule-is-${exact.state}` : 'no-approved-rule',
        supersededBy: exact?.retirement?.supersededBy ?? null,
      };
    }
    if (entry.revision !== undefined && entry.revision !== active.revision) {
      return {
        kind,
        ...entry,
        reason: 'superseded-revision',
        currentRevision: active.revision,
        currentDigest: active.contentDigest,
      };
    }
    if (entry.contentDigest !== undefined && entry.contentDigest !== active.contentDigest) {
      return {
        kind,
        ...entry,
        reason: 'content-digest-changed',
        currentRevision: active.revision,
        currentDigest: active.contentDigest,
      };
    }
    return null;
  };

  const staleEvidence = [];
  for (const item of evidence?.cases ?? []) {
    const drift = classifyBinding(
      {
        ruleId: item.ruleId,
        revision: item.revision,
        contentDigest: item.contentDigest,
        criterionId: item.criterionId,
        caseId: item.caseId,
        reportPath: item.reportPath,
      },
      'evidence',
    );
    if (drift) staleEvidence.push(drift);
  }

  const staleBaselines = [];
  for (const item of baselines ?? []) {
    const drift = classifyBinding(item, 'baseline');
    if (drift) staleBaselines.push(drift);
  }

  const staleTests = [];
  for (const item of tests ?? []) {
    const drift = classifyBinding(item, 'test');
    if (drift) staleTests.push(drift);
  }

  const expiredExceptions = [];
  for (const rule of approvedById.values()) {
    for (const criterion of rule.criteria) {
      for (const exc of criterion.exceptions ?? []) {
        if (exc.expiresOn && exc.expiresOn < asOf) {
          expiredExceptions.push({
            ruleId: rule.id,
            revision: rule.revision,
            criterionId: criterion.id,
            exceptionId: exc.id,
            caseIds: exc.caseIds,
            expiresOn: exc.expiresOn,
          });
        }
      }
    }
  }

  const hasDrift =
    staleEvidence.length > 0 ||
    staleBaselines.length > 0 ||
    staleTests.length > 0 ||
    expiredExceptions.length > 0;

  return {
    kind: 'ux-guard-design-rule-drift',
    version: DESIGN_RULES_VERSION,
    asOf,
    supersededRules,
    staleEvidence,
    staleBaselines,
    staleTests,
    expiredExceptions,
    hasDrift,
  };
}

export function evaluateScreenDesignRules(
  registry,
  screenContext,
  { contractEvaluation = null, browserEvaluation = null } = {},
) {
  validateDesignRules(registry);
  validateDesignRuleContext(screenContext);
  const matched = applicableDesignRules(registry, screenContext, { includeProposed: false });
  const route = screenContext.route;
  const evaluations = [contractEvaluation, browserEvaluation].filter(Boolean);
  // Evidence from another route says nothing about this screen.
  const onScreen = (item) => !route || !item.route || item.route === route;
  const allFindings = evaluations.flatMap((e) => e.findings ?? []).filter(onScreen);
  const allUnresolved = evaluations.flatMap((e) => e.unresolved ?? []).filter(onScreen);
  const matchedOnScreen = (evaluation, key) =>
    route && evaluation.coverage && !evaluation.coverage.some((screen) => screen.route === route)
      ? []
      : (evaluation[key] ?? []);

  const rules = matched.map((rule) => {
    const referencedContracts = new Set(rule.references?.contracts ?? []);
    const criteria = rule.criteria.map((criterion) => {
      const boundContractIds = new Set(
        (criterion.executableChecks ?? [])
          .map((c) => c.contractId)
          .filter(Boolean),
      );
      const boundRuleIds = new Set(
        (criterion.executableChecks ?? [])
          .map((c) => c.ruleId)
          .filter(Boolean),
      );
      // A rule-level reference identifies its criterion only when there is one.
      if (rule.criteria.length === 1 && !criterion.executableChecks) {
        for (const cid of referencedContracts) boundContractIds.add(cid);
      }

      const hasExecutableCheck =
        boundContractIds.size > 0 ||
        boundRuleIds.size > 0 ||
        (criterion.cases ?? []).some((c) => Boolean(c.binding));

      const relatedFindings = allFindings.filter(
        (f) =>
          (f.contractId && boundContractIds.has(f.contractId)) ||
          (f.ruleId && boundRuleIds.has(f.ruleId)),
      );
      const relatedUnresolved = allUnresolved.filter(
        (f) =>
          (f.contractId && boundContractIds.has(f.contractId)) ||
          (f.ruleId && boundRuleIds.has(f.ruleId)),
      );

      let status = 'no-executable-check';
      if (relatedFindings.some((f) => f.status === 'violation')) {
        status = 'failed';
      } else if (relatedUnresolved.length > 0) {
        status = 'unresolved';
      } else if (relatedFindings.some((f) => f.status === 'legacy-debt')) {
        status = 'inherited-debt';
      } else if (hasExecutableCheck && (contractEvaluation || browserEvaluation)) {
        const matchedAny = evaluations.some(
          (evaluation) =>
            matchedOnScreen(evaluation, 'matchedContracts').some((id) => boundContractIds.has(id)) ||
            matchedOnScreen(evaluation, 'matchedRules').some((id) => boundRuleIds.has(id)),
        );
        status = matchedAny ? 'passed' : 'unverified';
      } else if (hasExecutableCheck) {
        status = 'unverified';
      }

      return {
        id: criterion.id,
        expectation: criterion.expectation,
        method: criterion.method,
        hasExecutableCheck,
        status,
        findingCount: relatedFindings.length,
        unresolvedCount: relatedUnresolved.length,
      };
    });

    return {
      id: rule.id,
      revision: rule.revision,
      name: rule.name,
      contentDigest: rule.contentDigest,
      matchStatus: rule.match.status,
      criteria,
    };
  });

  return {
    kind: 'ux-guard-screen-design-rule-evaluation',
    version: DESIGN_RULES_VERSION,
    context: screenContext,
    applicableRuleCount: rules.length,
    rules,
  };
}

function ordered(rules) {
  return [...rules].sort((a, b) => compare(a.id, b.id) || b.revision - a.revision);
}

function withDigest(rule) { return { ...rule, contentDigest: designRuleContentDigest(rule) }; }
function revisionKey(ruleId, number) { return `${ruleId}@${number}`; }
function caseKey(ruleId, criterionId, caseId) { return `${ruleId}/${criterionId}/${caseId}`; }
function compare(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
function outcome(status, reason, details = {}) { return { status, reason, ...details }; }
function fail(message) { throw new DesignRuleError(message); }
