import { canonicalize, sha256 } from './run-contract.mjs';
import { DEBT_RULES } from './patterns.mjs';
import { ReviewError } from './review.mjs';
import {
  createSemanticActionPatterns,
  hydrateSemanticVisualEvidence,
  semanticPatternProfile,
  semanticPatternId,
} from './semantic-ui-patterns.mjs';

export const UI_PATTERN_CANDIDATE_KIND = 'ux-guard-ui-pattern-candidate';
export const UI_PATTERN_REVIEW_KIND = 'ux-guard-ui-pattern-review';
export const UI_PATTERN_CATALOG_KIND = 'ux-guard-ui-pattern-catalog';
export const UI_PATTERN_VISUAL_MANIFEST_KIND =
  'ux-guard-ui-pattern-visual-manifest';
export const UI_PATTERN_VERSION = 2;
export const LEGACY_UI_PATTERN_VERSION = 1;
export const UI_PATTERN_VISUAL_MANIFEST_VERSION = 1;
export const UI_PATTERN_STATUSES = Object.freeze([
  'candidate',
  'approved',
  'prohibited',
  'tolerated-debt',
]);
export const UI_PATTERN_CATEGORIES = Object.freeze([
  'controls-components',
  'interaction',
  'styling',
  'spacing-layout',
  'iconography',
  'typography',
  'data-display',
  'navigation',
]);
export const UI_PATTERN_VISUAL_KINDS = Object.freeze([
  'specimen',
  'context',
  'aid',
]);
export const UI_PATTERN_VISUAL_MEDIA_TYPES = Object.freeze([
  'image/png',
  'image/jpeg',
  'image/webp',
]);
export const UI_PATTERN_CONTEXT_SOURCE_TYPE =
  'executed-browser-journey-context';

const EXECUTED_BROWSER_JOURNEY_STATUSES = new Set([
  'observed',
  'successful',
  'failed',
]);
const QUALIFIED_BROWSER_JOURNEY_STATUSES = new Set(['successful']);

const DEBT_METADATA = Object.freeze({
  'inline-style': {
    name: 'Inline style objects',
    description: 'JSX elements using inline style attributes.',
    category: 'styling',
  },
  'px-literal': {
    name: 'Pixel literals',
    description: 'Literal pixel values embedded in UI source text.',
    category: 'spacing-layout',
  },
  'raw-button': {
    name: 'Raw button elements',
    description: 'Native button elements outside the configured component system.',
    category: 'interaction',
  },
  'icon-library': {
    name: 'Non-standard icon libraries',
    description: 'Icon imports outside the configured allowed icon libraries.',
    category: 'iconography',
  },
  'hard-coded-color': {
    name: 'Hard-coded colors',
    description: 'Literal color values embedded in UI source text.',
    category: 'styling',
  },
});

export function uiPatternId(category, matcher) {
  const digest = sha256(canonicalize(matcher)).slice(0, 12);
  return `ui-pattern.${category}.${digest}`;
}

export function createUiPatternCandidate({
  scan,
  config,
  baseline,
  source,
} = {}) {
  const discovered = discoverUiPatterns(scan, config, baseline);
  const componentPatterns = discovered.filter(
    ({ matcher }) => matcher.kind === 'component-props',
  );
  const debtPatterns = discovered
    .filter(({ matcher }) => matcher.kind === 'debt-rule')
    .map((pattern) => ({ ...pattern, patternType: 'reviewed-debt' }));
  const profile = semanticPatternProfile(config);
  const semantic = profile
    ? createSemanticActionPatterns(componentPatterns, { profile })
    : null;
  const patterns = semantic
    ? [...semantic.patterns, ...debtPatterns].sort((left, right) =>
        left.id.localeCompare(right.id),
      )
    : discovered;
  const candidate = {
    kind: UI_PATTERN_CANDIDATE_KIND,
    version: UI_PATTERN_VERSION,
    canonicalHash: '',
    approval: {
      status: 'candidate-unapproved',
      activatesPolicy: false,
      activatesEnforcement: false,
    },
    source: structuredClone(source),
    scan: {
      files: scan.files.length,
      occurrences:
        (scan.componentUsages ?? []).length +
        (scan.occurrences ?? []).length,
    },
    patterns,
    ...(semantic
      ? {
          implementationVariants: semantic.implementationVariants,
          unresolvedOccurrenceGroups:
            semantic.unresolvedOccurrenceGroups,
          membershipAccounting: semantic.membershipAccounting,
          redOccurrenceEvidence: semantic.redOccurrenceEvidence,
          semanticCoverage: semantic.semanticCoverage,
        }
      : {}),
  };
  candidate.canonicalHash = uiPatternHash(candidate);
  return validateUiPatternCandidate(candidate);
}

export function createUiPatternVisualManifest({
  source,
  patterns,
  journeyCoverage,
} = {}) {
  const manifest = {
    kind: UI_PATTERN_VISUAL_MANIFEST_KIND,
    version: UI_PATTERN_VISUAL_MANIFEST_VERSION,
    canonicalHash: '',
    source: structuredClone(source),
    patterns: structuredClone(patterns),
    ...(journeyCoverage
      ? { journeyCoverage: structuredClone(journeyCoverage) }
      : {}),
  };
  manifest.canonicalHash = uiPatternHash(manifest);
  return validateUiPatternVisualManifest(manifest);
}

export function applyUiPatternVisualManifest(
  candidate,
  manifest,
  { path, sha256: manifestSha256 } = {},
) {
  validateUiPatternCandidate(candidate);
  validateUiPatternVisualManifest(manifest);
  validateRepositoryPath(path, 'visual manifest path');
  validateSha256(manifestSha256, 'visual manifest SHA-256');
  const next = structuredClone(candidate);
  const patternIds = new Set(
    [
      ...next.patterns,
      ...(next.implementationVariants ?? []),
    ].map(({ id }) => id),
  );
  for (const entry of manifest.patterns) {
    if (!patternIds.has(entry.patternId)) {
      throw new ReviewError(
        `UI-pattern visual manifest names unknown pattern ${entry.patternId}`,
      );
    }
  }
  const byId = new Map(
    manifest.patterns.map((entry) => [entry.patternId, entry]),
  );
  next.visualManifest = {
    path,
    sha256: manifestSha256,
    canonicalHash: manifest.canonicalHash,
    authoritative: false,
  };
  if (manifest.journeyCoverage) {
    next.contextCoverage = structuredClone(manifest.journeyCoverage);
  } else {
    delete next.contextCoverage;
  }
  const attach = (patterns) => patterns.map((pattern) => {
    const entry = byId.get(pattern.id);
    if (!entry) {
      if (
        pattern.patternType === 'semantic-pattern' ||
        pattern.patternType === 'semantic-control'
      ) {
        return pattern;
      }
      return {
        ...pattern,
        visualEvidence: {
          status: 'unavailable',
          reason: 'No visual evidence entry was produced for this pattern.',
          contextReason: null,
          assets: [],
        },
      };
    }
    return {
      ...pattern,
      visualEvidence: {
        status: entry.status,
        reason: entry.reason,
        contextReason: entry.contextReason ?? null,
        assets: structuredClone(entry.assets),
      },
    };
  });
  next.patterns = attach(next.patterns);
  if (next.implementationVariants) {
    next.implementationVariants = attach(next.implementationVariants);
    next.patterns = hydrateSemanticVisualEvidence(
      next.patterns,
      next.implementationVariants,
    );
  }
  next.canonicalHash = '';
  next.canonicalHash = uiPatternHash(next);
  return validateUiPatternCandidate(next);
}

export function discoverUiPatterns(scan, config, baseline) {
  const grouped = new Map();
  for (const usage of scan.componentUsages ?? []) {
    const matcher = {
      kind: 'component-props',
      module: config.patterns.components.module,
      component: usage.component,
      props: canonicalize(usage.props),
    };
    const aliases = componentMatcherAliases(config, matcher);
    const category = 'controls-components';
    const id = uiPatternId(category, matcher);
    const entry = grouped.get(id) ?? {
      id,
      name: componentName(usage.component, usage.props),
      description:
        `Configured ${usage.component} usage with the observed property combination.`,
      category,
      matcher,
      aliases,
      usages: [],
    };
    entry.usages.push(membershipOf(usage));
    grouped.set(id, entry);
  }
  for (const rule of DEBT_RULES) {
    const metadata = DEBT_METADATA[rule];
    const matcher = { kind: 'debt-rule', rule };
    const id = uiPatternId(metadata.category, matcher);
    const usages = (scan.occurrences ?? [])
      .filter((occurrence) => occurrence.rule === rule)
      .map((occurrence) => ({
        ...locationOf(occurrence),
        occurrenceId:
          `debt:${rule}:${occurrence.file}:${occurrence.line}:${occurrence.column}`,
      }));
    const tolerance = structuredClone(baseline.debt[rule] ?? {});
    grouped.set(id, {
      id,
      name: metadata.name,
      description: metadata.description,
      category: metadata.category,
      matcher,
      tolerance,
      usages,
      inheritedDebt: Object.values(tolerance).reduce(
        (total, count) => total + count,
        0,
      ),
    });
  }
  return [...grouped.values()]
    .map((entry) => {
      const tolerated = (entry.inheritedDebt ?? 0) > 0;
      const locations = entry.usages.sort(compareLocation);
      return {
        id: entry.id,
        name: entry.name,
        description: entry.description,
        category: entry.category,
        matcher: canonicalize(entry.matcher),
        ...(entry.aliases?.length
          ? { aliases: canonicalize(entry.aliases) }
          : {}),
        ...(entry.tolerance
          ? { tolerance: canonicalize(entry.tolerance) }
          : {}),
        usages: {
          count: locations.length,
          locations: locations.map(locationOf),
          examples: locations.slice(0, 8).map(locationOf),
          memberships: locations,
        },
        status: tolerated ? 'tolerated-debt' : 'candidate',
        rationale: tolerated
          ? 'Inherited only to the exact per-file limits recorded by the historical reviewed growth baseline; this is not blanket approval.'
          : null,
        allowedContexts: [],
        provenance: {
          type: tolerated
            ? 'inherited-pattern-baseline'
            : 'current-source-discovery',
          baselineLimit: tolerated ? entry.inheritedDebt : 0,
        },
      };
    })
    .sort((left, right) => left.id.localeCompare(right.id));
}

export function emptyUiPatternReview(candidatePath, candidateHash) {
  const review = {
    kind: UI_PATTERN_REVIEW_KIND,
    version: UI_PATTERN_VERSION,
    canonicalHash: '',
    approval: {
      status: 'draft',
      activatesPolicy: false,
      activatesEnforcement: false,
    },
    candidate: { path: candidatePath, canonicalHash: candidateHash },
    revision: 0,
    decisions: {},
    legacyImplementationDecisions: {},
  };
  review.canonicalHash = uiPatternHash(review);
  return review;
}

export function migrateUiPatternReview(
  review,
  previousCandidate,
  nextCandidate,
) {
  validateUiPatternReview(review, previousCandidate);
  validateUiPatternCandidate(nextCandidate);
  const nextPatternIds = new Set(
    nextCandidate.patterns.map(({ id }) => id),
  );
  const decisions = {};
  const legacyImplementationDecisions = {};
  const rawDecisionMigrations = [];
  const nextVariants = nextCandidate.implementationVariants ?? [];
  const preserveRawDecision = (id, decision) => {
    const targets = nextVariants.filter(
      (variant) =>
        variant.id === id ||
        (variant.aliases ?? []).some((alias) => alias.id === id),
    );
    if (!targets.length) {
      throw new ReviewError(
        `UI-pattern raw decision ${id} has no preserved matcher or alias`,
      );
    }
    for (const target of targets) {
      const existing = legacyImplementationDecisions[target.id];
      if (
        existing &&
        JSON.stringify(canonicalize(existing)) !==
          JSON.stringify(canonicalize(decision))
      ) {
        throw new ReviewError(
          `UI-pattern raw decision alias ${id} conflicts at ${target.id}`,
        );
      }
      legacyImplementationDecisions[target.id] = structuredClone(decision);
    }
    if (targets.some(({ id: targetId }) => targetId !== id)) {
      rawDecisionMigrations.push({
        fromId: id,
        toIds: targets.map(({ id: targetId }) => targetId).sort(),
        reason:
          'A configured review-prop expansion split the prior raw matcher; its exact decision was preserved on every provenance-linked successor.',
      });
    }
  };
  for (const [id, decision] of Object.entries(review.decisions ?? {})) {
    if (nextPatternIds.has(id)) {
      decisions[id] = structuredClone(decision);
    } else {
      preserveRawDecision(id, decision);
    }
  }
  const previousLegacyDecisions = structuredClone(
    review.legacyImplementationDecisions ?? {},
  );
  for (const [id, decision] of Object.entries(previousLegacyDecisions)) {
    preserveRawDecision(id, decision);
  }
  const migrated = {
    kind: UI_PATTERN_REVIEW_KIND,
    version: UI_PATTERN_VERSION,
    canonicalHash: '',
    approval: structuredClone(review.approval),
    candidate: {
      path: review.candidate.path,
      canonicalHash: nextCandidate.canonicalHash,
    },
    revision: review.revision,
    decisions,
    legacyImplementationDecisions,
    migration: {
      fromVersion: review.version,
      fromCandidateCanonicalHash: previousCandidate.canonicalHash,
      semanticCandidateDecisionsPreserved: Object.keys(decisions).length,
      rawDecisionsPreserved: Object.keys(
        legacyImplementationDecisions,
      ).length,
      rawDecisionMigrations: rawDecisionMigrations.sort((left, right) =>
        left.fromId.localeCompare(right.fromId),
      ),
      policyActivated: false,
      enforcementActivated: false,
    },
  };
  migrated.canonicalHash = uiPatternHash(migrated);
  return validateUiPatternReview(migrated, nextCandidate);
}

export function finalizeUiPatternReview(review, candidate) {
  const finalized = structuredClone(review);
  finalized.canonicalHash = '';
  finalized.canonicalHash = uiPatternHash(finalized);
  return validateUiPatternReview(finalized, candidate);
}

export function evaluateUiPatternReview(candidate, review) {
  validateUiPatternCandidate(candidate);
  validateUiPatternReview(review, candidate);
  const decisions = review.decisions;
  const patterns = candidate.patterns.map((pattern) => {
    const decision = decisions[pattern.id];
    return {
      ...structuredClone(pattern),
      status: decision?.status ?? pattern.status,
      rationale: decision?.rationale ?? pattern.rationale,
      allowedContexts:
        decision?.allowedContexts ?? structuredClone(pattern.allowedContexts),
      provenance: {
        ...structuredClone(pattern.provenance),
        reviewDecision: decision ? 'saved-or-draft-decision' : 'inherited',
      },
    };
  });
  const counts = Object.fromEntries(
    UI_PATTERN_STATUSES.map((status) => [
      status,
      patterns.filter((pattern) => pattern.status === status).length,
    ]),
  );
  return {
    patterns,
    counts,
    total: patterns.length,
    decided: Object.keys(decisions).length,
    pending: counts.candidate,
  };
}

export function createUiPatternCatalog(candidate, review) {
  const evaluated = evaluateUiPatternReview(candidate, review);
  const variants = new Map(
    (candidate.implementationVariants ?? []).map((variant) => [
      variant.id,
      variant,
    ]),
  );
  const legacyImplementationPolicies = Object.entries(
    review.legacyImplementationDecisions ?? {},
  )
    .map(([id, decision]) => ({
      ...structuredClone(variants.get(id)),
      status: decision.status,
      rationale: decision.rationale ?? null,
      allowedContexts: structuredClone(decision.allowedContexts ?? []),
      legacyCompatibility: true,
      provenance: {
        ...structuredClone(variants.get(id)?.provenance ?? {}),
        reviewDecision: 'preserved-raw-implementation-decision',
      },
    }))
    .sort((left, right) => left.id.localeCompare(right.id));
  const catalog = {
    kind: UI_PATTERN_CATALOG_KIND,
    version: UI_PATTERN_VERSION,
    canonicalHash: '',
    approval: {
      status: 'reviewed-intent-not-active',
      activatesPolicy: false,
      activatesEnforcement: false,
    },
    source: {
      candidateCanonicalHash: candidate.canonicalHash,
      reviewCanonicalHash: review.canonicalHash,
      reviewRevision: review.revision,
    },
    patterns: evaluated.patterns,
    ...(candidate.implementationVariants
      ? {
          implementationVariants: structuredClone(
            candidate.implementationVariants,
          ),
          legacyImplementationPolicies,
          unresolvedOccurrenceGroups: structuredClone(
            candidate.unresolvedOccurrenceGroups ?? [],
          ),
          membershipAccounting: structuredClone(
            candidate.membershipAccounting,
          ),
          redOccurrenceEvidence: structuredClone(
            candidate.redOccurrenceEvidence,
          ),
          semanticCoverage: structuredClone(
            candidate.semanticCoverage,
          ),
        }
      : {}),
  };
  catalog.canonicalHash = uiPatternHash(catalog);
  return validateUiPatternCatalog(catalog);
}

export function serializeUiPatternArtifact(value) {
  return `${JSON.stringify(canonicalize(value), null, 2)}\n`;
}

export function parseUiPatternCandidate(text) {
  return validateUiPatternCandidate(parse(text, 'UI-pattern candidate'));
}

export function parseUiPatternReview(text, candidate) {
  return validateUiPatternReview(parse(text, 'UI-pattern review'), candidate);
}

export function parseUiPatternCatalog(text) {
  return validateUiPatternCatalog(parse(text, 'UI-pattern catalog'));
}

export function parseUiPatternVisualManifest(text) {
  return validateUiPatternVisualManifest(
    parse(text, 'UI-pattern visual manifest'),
  );
}

export function uiPatternCompliance(catalog, currentCandidate) {
  validateUiPatternCatalog(catalog);
  validateUiPatternCandidate(currentCandidate);
  const currentById = new Map(
    [
      ...currentCandidate.patterns,
      ...(currentCandidate.implementationVariants ?? []),
    ].map((pattern) => [pattern.id, pattern]),
  );
  const results = [];
  const reviewedPatterns = [
    ...catalog.patterns,
    ...(catalog.legacyImplementationPolicies ?? []),
  ];
  for (const pattern of reviewedPatterns) {
    const current = currentById.get(pattern.id);
    const count = current?.usages.count ?? 0;
    const locations = current?.usages.locations ?? [];
    if (pattern.status === 'approved') {
      results.push(result(pattern, 'compliant', count, locations, 0));
    } else if (pattern.status === 'prohibited') {
      results.push(
        result(
          pattern,
          count > 0 ? 'violation' : 'compliant',
          count,
          locations,
          count,
        ),
      );
    } else if (pattern.status === 'tolerated-debt') {
      const tolerance = pattern.tolerance ?? {};
      const byFile = countByFile(locations);
      const growthLocations = locations.filter(
        (location, index, all) =>
          all
            .filter(({ file }) => file === location.file)
            .indexOf(location) >= (tolerance[location.file] ?? 0),
      );
      const growth = Object.entries(byFile).reduce(
        (total, [file, value]) =>
          total + Math.max(0, value - (tolerance[file] ?? 0)),
        0,
      );
      results.push(
        result(
          pattern,
          growth ? 'violation' : 'tolerated-debt',
          count,
          growthLocations,
          growth,
        ),
      );
    } else {
      results.push(result(pattern, 'pending', count, locations, 0));
    }
  }
  for (const pattern of currentCandidate.patterns) {
    if (!reviewedPatterns.some(({ id }) => id === pattern.id)) {
      results.push(result(pattern, 'pending', pattern.usages.count, pattern.usages.locations, 0));
    }
  }
  const violations = results.filter(({ compliance }) => compliance === 'violation');
  return {
    status: violations.length ? 'violations' : 'review-required',
    counts: {
      compliant: results.filter(({ compliance }) => compliance === 'compliant').length,
      violations: violations.length,
      toleratedDebt: results.filter(({ compliance }) => compliance === 'tolerated-debt').length,
      pending: results.filter(({ compliance }) => compliance === 'pending').length,
    },
    violations,
    results: results.sort((left, right) => left.patternId.localeCompare(right.patternId)),
  };
}

export function uiPatternUseCaseRelevance(
  candidate,
  { approvedUseCases = [] } = {},
) {
  validateUiPatternCandidate(candidate);
  if (!Array.isArray(approvedUseCases)) {
    throw new TypeError('approvedUseCases must be an array');
  }
  const approvedById = new Map();
  for (const [index, useCase] of approvedUseCases.entries()) {
    if (
      !useCase ||
      typeof useCase !== 'object' ||
      Array.isArray(useCase) ||
      typeof useCase.id !== 'string' ||
      !useCase.id ||
      typeof useCase.title !== 'string' ||
      !useCase.title
    ) {
      throw new TypeError(
        `approvedUseCases[${index}] must identify an approved use case`,
      );
    }
    if (approvedById.has(useCase.id)) {
      throw new TypeError(`approvedUseCases repeats ${useCase.id}`);
    }
    approvedById.set(useCase.id, structuredClone(useCase));
  }

  const patterns = [
    ...candidate.patterns,
    ...(candidate.implementationVariants ?? []),
  ];
  const byPattern = {};
  let qualifiedContextEvidence = 0;
  let unqualifiedContextEvidence = 0;
  for (const pattern of patterns) {
    const observations = [];
    for (const asset of pattern.visualEvidence?.assets ?? []) {
      if (asset.kind !== 'context') continue;
      const observation = browserContextObservation(asset);
      if (!observation) {
        unqualifiedContextEvidence += 1;
        continue;
      }
      const useCase = approvedById.get(observation.useCaseId);
      if (!useCase) {
        unqualifiedContextEvidence += 1;
        continue;
      }
      qualifiedContextEvidence += 1;
      if (
        pattern.matcher.kind === 'semantic-pattern' &&
        (
          observation.semanticPatternId !== pattern.id ||
          observation.semanticClassification !== 'classified'
        )
      ) {
        continue;
      }
      observations.push({
        ...observation,
        useCaseTitle: useCase.title,
        approvalState: useCase.approvalState ?? 'approved',
      });
    }
    byPattern[pattern.id] = {
      status: observations.length ? 'seen' : 'not-seen',
      observations,
      reason: observations.length
        ? null
        : 'No successful approved Browser-journey runtime context classified this pattern.',
    };
  }
  const semanticPatterns = candidate.patterns.filter(
    ({ matcher }) => matcher.kind === 'semantic-pattern',
  );
  const catalogPatterns = candidate.patterns.filter(
    ({ matcher }) => matcher.kind !== 'debt-rule',
  );
  const debtPatterns = candidate.patterns.filter(
    ({ matcher }) => matcher.kind === 'debt-rule',
  );
  const linkedVariantIds = new Set(
    semanticPatterns.flatMap(({ implementationVariants = [] }) =>
      implementationVariants.map(({ patternId }) => patternId),
    ),
  );
  const supportingVariants = (candidate.implementationVariants ?? []).filter(
    ({ id }) => linkedVariantIds.has(id),
  );
  const unmatchedVariants = (candidate.implementationVariants ?? []).filter(
    ({ id }) => !linkedVariantIds.has(id),
  );
  for (const pattern of semanticPatterns) {
    byPattern[pattern.id].supportingVariants =
      pattern.implementationVariants.map((relationship) => ({
        patternId: relationship.patternId,
        relationship: relationship.relationship,
        status:
          byPattern[relationship.patternId]?.status ?? 'not-seen',
        observations:
          byPattern[relationship.patternId]?.observations ?? [],
      }));
    byPattern[pattern.id].supportingSeen = byPattern[
      pattern.id
    ].supportingVariants.filter(({ status }) => status === 'seen').length;
    const classifiedSupportingObservations = byPattern[
      pattern.id
    ].supportingVariants.flatMap(({ observations }) =>
      observations.filter(
        (observation) =>
          observation.semanticPatternId === pattern.id &&
          observation.semanticClassification === 'classified',
      ),
    );
    if (classifiedSupportingObservations.length > 0) {
      byPattern[pattern.id].status = 'seen';
      byPattern[pattern.id].observations = [
        ...byPattern[pattern.id].observations,
        ...classifiedSupportingObservations,
      ].filter(
        (observation, index, values) =>
          values.findIndex(
            ({ assetId }) => assetId === observation.assetId,
          ) === index,
      );
      byPattern[pattern.id].reason = null;
    } else if (byPattern[pattern.id].status !== 'seen') {
      byPattern[pattern.id].reason =
        'Supporting source variants were absent, unresolved, or lacked a successful approved Browser-journey semantic classification.';
    }
  }
  const seenAfterSemanticAggregation = Object.values(byPattern).filter(
    ({ status }) => status === 'seen',
  ).length;
  const hierarchyCounts = (items) => ({
    total: items.length,
    seen: items.filter(({ id }) => byPattern[id]?.status === 'seen').length,
    notSeen: items.filter(({ id }) => byPattern[id]?.status !== 'seen').length,
  });
  const available = qualifiedContextEvidence > 0;
  return {
    status: available ? 'available' : 'unavailable',
    reason: available
      ? null
      : 'No supplied visual asset contains qualified executed Browser-journey context with an explicit use-case association.',
    semantics: {
      seen:
        'Observed at runtime in an executed Browser journey associated with an approved use case.',
      notSeen:
        'Not observed in the supplied approved-use-case Browser journey context; this does not mean the pattern is absent from the product.',
      excluded:
        'Static source matcher membership, approval without a runtime observation, and non-Browser evidence do not qualify.',
      hierarchy:
        'Semantic approvable patterns are counted separately from their supporting implementation variants. Observed raw variants remain subordinate evidence and do not inflate the semantic pattern count.',
    },
    counts: {
      total: patterns.length,
      seen: seenAfterSemanticAggregation,
      notSeen: patterns.length - seenAfterSemanticAggregation,
      qualifiedContextEvidence,
      unqualifiedContextEvidence,
    },
    hierarchy: {
      semanticPatterns: hierarchyCounts(catalogPatterns),
      supportingVariants: hierarchyCounts(supportingVariants),
      unmatchedVariants: hierarchyCounts(unmatchedVariants),
      reviewedDebt: hierarchyCounts(debtPatterns),
    },
    byPattern,
    journeyCoverage: structuredClone(candidate.contextCoverage ?? null),
  };
}

function browserContextObservation(asset) {
  const source = asset.source;
  if (
    asset.kind !== 'context' ||
    source?.type !== UI_PATTERN_CONTEXT_SOURCE_TYPE ||
    source.interfaceId !== 'browser-ui' ||
    !QUALIFIED_BROWSER_JOURNEY_STATUSES.has(source.executionStatus)
  ) {
    return null;
  }
  let semanticPatternId = source.semanticPatternId ?? null;
  let semanticClassification =
    source.semanticClassification ?? 'unresolved';
  if (
    semanticPatternId === 'ui-pattern.semantic.dense-row-icon-action' &&
    !['row', 'list', 'table'].some(
      (kind) => source.runtime?.ancestry?.[kind] === true,
    )
  ) {
    semanticPatternId = null;
    semanticClassification = 'unresolved';
  }
  return {
    assetId: asset.id,
    useCaseId: source.useCaseId,
    journeyId: source.journeyId,
    variantId: source.variantId,
    executionStatus: source.executionStatus,
    route: source.route ?? null,
    checkpoint: source.checkpoint ?? null,
    step: source.step ?? null,
    semanticPatternId,
    semanticClassification,
    ancestry: structuredClone(source.runtime?.ancestry ?? {}),
  };
}

function result(pattern, compliance, count, locations, excess) {
  return {
    patternId: pattern.id,
    name: pattern.name,
    category: pattern.category,
    patternType: pattern.patternType ?? (
      pattern.matcher?.kind === 'debt-rule'
        ? 'reviewed-debt'
        : 'implementation-variant'
    ),
    patternStatus: pattern.status,
    legacyCompatibility: pattern.legacyCompatibility === true,
    compliance,
    count,
    excess,
    locations: structuredClone(locations),
    visualEvidence: pattern.visualEvidence
      ? {
          status: pattern.visualEvidence.status,
          reason: pattern.visualEvidence.reason,
          assets: pattern.visualEvidence.assets.map((asset) => ({
            id: asset.id,
            kind: asset.kind,
            sha256: asset.sha256,
            alt: asset.alt,
            state: asset.state,
          })),
        }
      : {
          status: 'unavailable',
          reason: 'No visual evidence was generated for this catalog pattern.',
          assets: [],
        },
  };
}

function countByFile(locations) {
  const counts = {};
  for (const { file } of locations) counts[file] = (counts[file] ?? 0) + 1;
  return counts;
}

export function validateUiPatternCandidate(value) {
  validateArtifact(
    value,
    UI_PATTERN_CANDIDATE_KIND,
    [LEGACY_UI_PATTERN_VERSION, UI_PATTERN_VERSION],
  );
  if (value.visualManifest !== undefined) {
    validateVisualManifestReference(
      value.visualManifest,
      'candidate.visualManifest',
    );
  }
  if (!Array.isArray(value.patterns) || value.patterns.length === 0) {
    throw new ReviewError('UI-pattern candidate needs patterns');
  }
  validatePatterns(value.patterns, 'candidate.patterns');
  for (const pattern of value.patterns) {
    if (
      pattern.matcher?.kind === 'semantic-pattern' &&
      pattern.status !== 'candidate'
    ) {
      throw new ReviewError(
        'generated semantic intent must remain candidate',
      );
    }
  }
  if (value.version === UI_PATTERN_VERSION && value.implementationVariants) {
    validatePatterns(
      value.implementationVariants,
      'candidate.implementationVariants',
      { implementationOnly: true },
    );
    const topIds = new Set(value.patterns.map(({ id }) => id));
    for (const { id } of value.implementationVariants) {
      if (topIds.has(id)) {
        throw new ReviewError(
          `candidate repeats implementation variant ${id} as a review pattern`,
        );
      }
    }
    validateMembershipAccounting(value);
    validateRedOccurrenceEvidence(value);
  }
  return value;
}

export function validateUiPatternReview(value, candidate) {
  validateArtifact(
    value,
    UI_PATTERN_REVIEW_KIND,
    [LEGACY_UI_PATTERN_VERSION, UI_PATTERN_VERSION],
  );
  if (!Number.isSafeInteger(value.revision) || value.revision < 0) {
    throw new ReviewError('UI-pattern review revision must be non-negative');
  }
  if (
    value.candidate?.canonicalHash !== candidate.canonicalHash ||
    typeof value.candidate?.path !== 'string'
  ) {
    throw new ReviewError(
      'UI-pattern review candidate reference does not match the candidate',
    );
  }
  const ids = new Set(candidate.patterns.map(({ id }) => id));
  for (const [id, decision] of Object.entries(value.decisions ?? {})) {
    if (!ids.has(id)) throw new ReviewError(`UI-pattern review names unknown pattern ${id}`);
    validateDecision(decision, `UI-pattern review ${id}`);
  }
  const variantIds = new Set(
    (candidate.implementationVariants ?? []).map(({ id }) => id),
  );
  for (const [id, decision] of Object.entries(
    value.legacyImplementationDecisions ?? {},
  )) {
    if (!variantIds.has(id)) {
      throw new ReviewError(
        `UI-pattern review names unknown legacy implementation ${id}`,
      );
    }
    validateDecision(
      decision,
      `UI-pattern review legacy implementation ${id}`,
    );
  }
  return value;
}

export function validateUiPatternCatalog(value) {
  validateArtifact(
    value,
    UI_PATTERN_CATALOG_KIND,
    [LEGACY_UI_PATTERN_VERSION, UI_PATTERN_VERSION],
  );
  validatePatterns(value.patterns, 'catalog.patterns');
  if (value.implementationVariants) {
    validatePatterns(
      value.implementationVariants,
      'catalog.implementationVariants',
      { implementationOnly: true },
    );
  }
  if (value.legacyImplementationPolicies) {
    validatePatterns(
      value.legacyImplementationPolicies,
      'catalog.legacyImplementationPolicies',
      { implementationOnly: true },
    );
  }
  return value;
}

export function validateUiPatternVisualManifest(value) {
  validateArtifact(
    value,
    UI_PATTERN_VISUAL_MANIFEST_KIND,
    UI_PATTERN_VISUAL_MANIFEST_VERSION,
  );
  if (!Array.isArray(value.patterns)) {
    throw new ReviewError('UI-pattern visual manifest patterns must be an array');
  }
  if (value.journeyCoverage !== undefined) {
    validateJourneyContextCoverage(value.journeyCoverage);
  }
  const ids = new Set();
  const assetIds = new Set();
  for (const [index, entry] of value.patterns.entries()) {
    const path = `visual manifest.patterns[${index}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new ReviewError(`${path} must be an object`);
    }
    if (typeof entry.patternId !== 'string' || !entry.patternId) {
      throw new ReviewError(`${path}.patternId is required`);
    }
    if (ids.has(entry.patternId)) {
      throw new ReviewError(
        `UI-pattern visual manifest repeats ${entry.patternId}`,
      );
    }
    ids.add(entry.patternId);
    validateVisualEvidence(entry, path);
    for (const asset of entry.assets) {
      if (assetIds.has(asset.id)) {
        throw new ReviewError(
          `UI-pattern visual manifest repeats asset ${asset.id}`,
        );
      }
      assetIds.add(asset.id);
    }
  }
  return value;
}

function validateJourneyContextCoverage(coverage) {
  const states = new Set([
    'journey-absent',
    'not-executed',
    'collector-unsupported',
    'observed-empty',
    'observed-unresolved',
    'observed-classified',
  ]);
  if (
    !coverage ||
    typeof coverage !== 'object' ||
    Array.isArray(coverage) ||
    coverage.version !== 1 ||
    !Array.isArray(coverage.journeys)
  ) {
    throw new ReviewError('visual manifest journeyCoverage is invalid');
  }
  const ids = new Set();
  for (const [index, journey] of coverage.journeys.entries()) {
    const path = `visual manifest.journeyCoverage.journeys[${index}]`;
    if (
      !journey ||
      typeof journey !== 'object' ||
      Array.isArray(journey) ||
      !states.has(journey.status)
    ) {
      throw new ReviewError(`${path} has an invalid coverage status`);
    }
    for (const field of ['useCaseId', 'journeyId', 'variantId']) {
      if (typeof journey[field] !== 'string' || !journey[field]) {
        throw new ReviewError(`${path}.${field} is required`);
      }
    }
    const id = `${journey.useCaseId}:${journey.journeyId}:${journey.variantId}`;
    if (ids.has(id)) {
      throw new ReviewError(`${path} repeats journey coverage ${id}`);
    }
    ids.add(id);
  }
}

function validateArtifact(value, kind, versions = UI_PATTERN_VERSION) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ReviewError(`${kind} must be an object`);
  }
  const supported = Array.isArray(versions) ? versions : [versions];
  if (value.kind !== kind || !supported.includes(value.version)) {
    throw new ReviewError(`${kind} has an unsupported contract`);
  }
  if (
    typeof value.canonicalHash !== 'string' ||
    value.canonicalHash !== uiPatternHash(value)
  ) {
    throw new ReviewError(`${kind} canonicalHash does not match content`);
  }
}

function validatePatterns(
  patterns,
  path,
  { implementationOnly = false } = {},
) {
  const ids = new Set();
  for (const pattern of patterns) {
    const expectedId =
      pattern.matcher?.kind === 'semantic-pattern'
        ? semanticPatternId(pattern.matcher.key)
        : uiPatternId(pattern.category, pattern.matcher);
    if (
      typeof pattern.id !== 'string' ||
      pattern.id !== expectedId
    ) {
      throw new ReviewError(`${path} has an unstable pattern ID`);
    }
    if (
      implementationOnly &&
      pattern.matcher?.kind !== 'component-props'
    ) {
      throw new ReviewError(`${path} contains a non-implementation pattern`);
    }
    if (pattern.matcher?.kind === 'component-props') {
      validatePatternAliases(pattern, `${path}.${pattern.id}`);
    }
    if (ids.has(pattern.id)) throw new ReviewError(`${path} repeats ${pattern.id}`);
    ids.add(pattern.id);
    if (!UI_PATTERN_CATEGORIES.includes(pattern.category)) {
      throw new ReviewError(`${path} has an invalid category`);
    }
    if (!UI_PATTERN_STATUSES.includes(pattern.status)) {
      throw new ReviewError(`${path} has an invalid status`);
    }
    if (pattern.matcher?.kind === 'semantic-pattern') {
      validateSemanticPattern(pattern, `${path}.${pattern.id}`);
    }
    if (pattern.visualEvidence !== undefined) {
      validateVisualEvidence(
        pattern.visualEvidence,
        `${path}.${pattern.id}.visualEvidence`,
      );
    }
    if (
      !pattern.usages ||
      pattern.usages.count !== pattern.usages.locations.length
    ) {
      throw new ReviewError(`${path} has inconsistent usage counts`);
    }
    for (const location of pattern.usages.locations) {
      if (
        typeof location.file !== 'string' ||
        !Number.isSafeInteger(location.line) ||
        location.line < 1 ||
        !Number.isSafeInteger(location.column) ||
        location.column < 1
      ) {
        throw new ReviewError(`${path} has an invalid source location`);
      }
    }
  }
}

function validatePatternAliases(pattern, path) {
  if (pattern.aliases === undefined) return;
  if (!Array.isArray(pattern.aliases)) {
    throw new ReviewError(`${path}.aliases must be an array`);
  }
  const ids = new Set();
  for (const [index, alias] of pattern.aliases.entries()) {
    const aliasPath = `${path}.aliases[${index}]`;
    if (
      !alias ||
      typeof alias !== 'object' ||
      Array.isArray(alias) ||
      alias.matcher?.kind !== 'component-props' ||
      alias.id !== uiPatternId(pattern.category, alias.matcher) ||
      alias.id === pattern.id
    ) {
      throw new ReviewError(`${aliasPath} is not a valid prior matcher identity`);
    }
    if (
      alias.matcher.module !== pattern.matcher.module ||
      alias.matcher.component !== pattern.matcher.component
    ) {
      throw new ReviewError(`${aliasPath} changes component identity`);
    }
    if (
      !alias.provenance ||
      alias.provenance.type !== 'configured-prop-projection' ||
      typeof alias.provenance.reason !== 'string'
    ) {
      throw new ReviewError(`${aliasPath} lacks matcher migration provenance`);
    }
    if (ids.has(alias.id)) {
      throw new ReviewError(`${path} repeats matcher alias ${alias.id}`);
    }
    ids.add(alias.id);
  }
}

function validateSemanticPattern(pattern, path) {
  for (const field of ['name', 'description', 'purpose']) {
    if (typeof pattern[field] !== 'string' || !pattern[field].trim()) {
      throw new ReviewError(`${path}.${field} is required`);
    }
  }
  for (const field of [
    'whenToUse',
    'whenNotToUse',
    'densityModifiers',
    'supportedStates',
    'accessibilityRequirements',
    'allowedContexts',
    'implementationVariants',
    'unresolvedDecisions',
  ]) {
    if (!Array.isArray(pattern[field])) {
      throw new ReviewError(`${path}.${field} must be an array`);
    }
  }
  if (
    !pattern.canonicalImplementation ||
    typeof pattern.canonicalImplementation.component !== 'string' ||
    typeof pattern.canonicalImplementation.visualStyle !== 'string'
  ) {
    throw new ReviewError(`${path}.canonicalImplementation is required`);
  }
  if (
    !pattern.migrationRecommendation ||
    !Number.isSafeInteger(pattern.migrationRecommendation.order) ||
    !pattern.confidence ||
    typeof pattern.confidence.level !== 'string' ||
    !pattern.sourceEvidence
  ) {
    throw new ReviewError(`${path} lacks candidate review metadata`);
  }
}

function validateMembershipAccounting(candidate) {
  const accounting = candidate.membershipAccounting;
  const rawCount = candidate.implementationVariants.reduce(
    (sum, pattern) => sum + pattern.usages.count,
    0,
  );
  if (
    !accounting ||
    accounting.rawMatcherMemberships !== rawCount ||
    accounting.accountedMemberships !== rawCount ||
    accounting.complete !== true ||
    accounting.classifiedSemanticMemberships +
      accounting.unresolvedMemberships !==
      rawCount ||
    accounting.uniqueSourceOccurrences +
      accounting.duplicateConditionalMemberships !==
      rawCount
  ) {
    throw new ReviewError(
      'candidate semantic membership accounting is incomplete',
    );
  }
}

function validateRedOccurrenceEvidence(candidate) {
  const evidence = candidate.redOccurrenceEvidence;
  if (!evidence) return;
  for (const field of [
    'literalRedMemberships',
    'uniqueLiteralRedOccurrences',
    'classifiedDestructiveMemberships',
    'unresolvedRedMemberships',
    'uniqueUnresolvedRedOccurrences',
  ]) {
    if (!Number.isSafeInteger(evidence[field]) || evidence[field] < 0) {
      throw new ReviewError(
        `candidate red occurrence evidence has invalid ${field}`,
      );
    }
  }
  if (
    evidence.classifiedDestructiveMemberships +
      evidence.unresolvedRedMemberships !==
      evidence.literalRedMemberships ||
    evidence.uniqueUnresolvedRedOccurrences >
      evidence.uniqueLiteralRedOccurrences ||
    !Array.isArray(evidence.examples) ||
    typeof evidence.warning !== 'string'
  ) {
    throw new ReviewError('candidate red occurrence evidence is inconsistent');
  }
  const componentCounts = Object.values(evidence.byComponent ?? {});
  if (
    componentCounts.length === 0 ||
    componentCounts.some((counts) =>
      [
        'literalRedMemberships',
        'uniqueLiteralRedOccurrences',
        'classifiedDestructiveMemberships',
        'unresolvedRedMemberships',
        'uniqueUnresolvedRedOccurrences',
      ].some(
        (field) =>
          !Number.isSafeInteger(counts[field]) || counts[field] < 0,
      ),
    ) ||
    componentCounts.reduce(
      (sum, counts) => sum + counts.literalRedMemberships,
      0,
    ) !== evidence.literalRedMemberships ||
    componentCounts.reduce(
      (sum, counts) => sum + counts.unresolvedRedMemberships,
      0,
    ) !== evidence.unresolvedRedMemberships ||
    componentCounts.reduce(
      (sum, counts) => sum + counts.classifiedDestructiveMemberships,
      0,
    ) !== evidence.classifiedDestructiveMemberships
  ) {
    throw new ReviewError(
      'candidate red occurrence component evidence is inconsistent',
    );
  }
}

function validateDecision(decision, path) {
  if (!UI_PATTERN_STATUSES.includes(decision.status)) {
    throw new ReviewError(`${path} has invalid status`);
  }
  if (
    decision.rationale !== null &&
    decision.rationale !== undefined &&
    typeof decision.rationale !== 'string'
  ) {
    throw new ReviewError(`${path} rationale must be text`);
  }
  if (
    !Array.isArray(decision.allowedContexts ?? []) ||
    (decision.allowedContexts ?? []).some(
      (context) => typeof context !== 'string',
    )
  ) {
    throw new ReviewError(`${path} allowed contexts must be text`);
  }
}

function validateVisualManifestReference(reference, path) {
  if (!reference || typeof reference !== 'object' || Array.isArray(reference)) {
    throw new ReviewError(`${path} must be an object`);
  }
  validateRepositoryPath(reference.path, `${path}.path`);
  validateSha256(reference.sha256, `${path}.sha256`);
  validateSha256(reference.canonicalHash, `${path}.canonicalHash`);
  if (reference.authoritative !== false) {
    throw new ReviewError(`${path} must remain non-authoritative`);
  }
}

function validateVisualEvidence(evidence, path) {
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
    throw new ReviewError(`${path} must be an object`);
  }
  if (!['available', 'partial', 'unavailable'].includes(evidence.status)) {
    throw new ReviewError(`${path}.status is invalid`);
  }
  if (
    evidence.reason !== null &&
    evidence.reason !== undefined &&
    (typeof evidence.reason !== 'string' || !evidence.reason.trim())
  ) {
    throw new ReviewError(`${path}.reason must be explanatory text`);
  }
  if (
    evidence.contextReason !== null &&
    evidence.contextReason !== undefined &&
    (typeof evidence.contextReason !== 'string' ||
      !evidence.contextReason.trim())
  ) {
    throw new ReviewError(`${path}.contextReason must be explanatory text`);
  }
  if (!Array.isArray(evidence.assets)) {
    throw new ReviewError(`${path}.assets must be an array`);
  }
  if (evidence.status === 'unavailable' && !evidence.reason) {
    throw new ReviewError(`${path} unavailable evidence needs a reason`);
  }
  const assetIds = new Set();
  for (const [index, asset] of evidence.assets.entries()) {
    validateVisualAsset(asset, `${path}.assets[${index}]`);
    if (assetIds.has(asset.id)) {
      throw new ReviewError(`${path} repeats visual asset ${asset.id}`);
    }
    assetIds.add(asset.id);
  }
}

function validateVisualAsset(asset, path) {
  if (!asset || typeof asset !== 'object' || Array.isArray(asset)) {
    throw new ReviewError(`${path} must be an object`);
  }
  if (
    typeof asset.id !== 'string' ||
    !/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/.test(asset.id)
  ) {
    throw new ReviewError(`${path}.id is invalid`);
  }
  if (!UI_PATTERN_VISUAL_KINDS.includes(asset.kind)) {
    throw new ReviewError(`${path}.kind is invalid`);
  }
  validateRepositoryPath(asset.path, `${path}.path`);
  validateSha256(asset.sha256, `${path}.sha256`);
  if (!UI_PATTERN_VISUAL_MEDIA_TYPES.includes(asset.mediaType)) {
    throw new ReviewError(`${path}.mediaType is not a supported safe image type`);
  }
  for (const dimension of ['width', 'height']) {
    if (!Number.isSafeInteger(asset[dimension]) || asset[dimension] < 1) {
      throw new ReviewError(`${path}.${dimension} must be a positive integer`);
    }
  }
  for (const field of ['alt', 'state', 'variantLabel']) {
    if (typeof asset[field] !== 'string' || !asset[field].trim()) {
      throw new ReviewError(`${path}.${field} is required`);
    }
  }
  if (
    !asset.source ||
    typeof asset.source !== 'object' ||
    Array.isArray(asset.source)
  ) {
    throw new ReviewError(`${path}.source must be an object`);
  }
  validateBrowserContextSource(asset, path);
  if (asset.crop !== undefined) {
    if (!asset.crop || typeof asset.crop !== 'object' || Array.isArray(asset.crop)) {
      throw new ReviewError(`${path}.crop must be an object`);
    }
    for (const field of ['x', 'y', 'width', 'height']) {
      if (!Number.isSafeInteger(asset.crop[field]) || asset.crop[field] < 0) {
        throw new ReviewError(`${path}.crop.${field} must be non-negative`);
      }
    }
    if (asset.crop.width < 1 || asset.crop.height < 1) {
      throw new ReviewError(`${path}.crop dimensions must be positive`);
    }
  }
}

function validateBrowserContextSource(asset, path) {
  const source = asset.source;
  if (
    asset.kind !== 'context' ||
    source.type !== UI_PATTERN_CONTEXT_SOURCE_TYPE
  ) {
    return;
  }
  if (source.interfaceId !== 'browser-ui') {
    throw new ReviewError(
      `${path}.source.interfaceId must be browser-ui for executed Browser context`,
    );
  }
  for (const field of ['useCaseId', 'journeyId', 'variantId']) {
    if (
      typeof source[field] !== 'string' ||
      !/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/.test(source[field])
    ) {
      throw new ReviewError(`${path}.source.${field} is invalid`);
    }
  }
  if (!EXECUTED_BROWSER_JOURNEY_STATUSES.has(source.executionStatus)) {
    throw new ReviewError(
      `${path}.source.executionStatus must prove an executed Browser journey`,
    );
  }
  if (
    !source.runtime ||
    typeof source.runtime !== 'object' ||
    Array.isArray(source.runtime)
  ) {
    throw new ReviewError(
      `${path}.source.runtime must contain contextual Browser evidence`,
    );
  }
}

function validateRepositoryPath(value, path) {
  if (
    typeof value !== 'string' ||
    !value ||
    value.startsWith('/') ||
    value.includes('\\') ||
    value.split('/').some((part) => part === '..' || part === '.')
  ) {
    throw new ReviewError(`${path} must be a safe repository-relative path`);
  }
}

function validateSha256(value, path) {
  if (
    typeof value !== 'string' ||
    !/^sha256:[a-f0-9]{64}$/.test(value)
  ) {
    throw new ReviewError(`${path} must be a canonical SHA-256`);
  }
}

function uiPatternHash(value) {
  const content = structuredClone(value);
  content.canonicalHash = '';
  if (content.kind === UI_PATTERN_CANDIDATE_KIND) {
    delete content.visualManifest;
    delete content.contextCoverage;
    content.patterns = content.patterns.map((pattern) => {
      const authoritativePattern = { ...pattern };
      delete authoritativePattern.visualEvidence;
      return authoritativePattern;
    });
    if (content.implementationVariants) {
      content.implementationVariants =
        content.implementationVariants.map((pattern) => {
          const authoritativePattern = { ...pattern };
          delete authoritativePattern.visualEvidence;
          return authoritativePattern;
        });
    }
  }
  return `sha256:${sha256(canonicalize(content))}`;
}

function parse(text, label) {
  try {
    return JSON.parse(text);
  } catch {
    throw new ReviewError(`${label} is not valid JSON`);
  }
}

function componentName(component, props) {
  const details = Object.entries(props)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, value]) => `${name}=${value}`)
    .join(', ');
  return details ? `${component}: ${details}` : `${component}: defaults`;
}

function componentMatcherAliases(config, matcher) {
  const reviewProps = config.patterns.components.reviewProps ?? [];
  if (!reviewProps.length) return [];
  const legacyProps = Object.fromEntries(
    Object.entries(matcher.props).filter(([name]) =>
      config.patterns.components.props.includes(name),
    ),
  );
  const legacyMatcher = canonicalize({
    ...matcher,
    props: legacyProps,
  });
  const id = uiPatternId('controls-components', legacyMatcher);
  if (id === uiPatternId('controls-components', matcher)) return [];
  return [
    {
      id,
      matcher: legacyMatcher,
      provenance: {
        type: 'configured-prop-projection',
        retainedProps: [...config.patterns.components.props].sort(),
        excludedReviewProps: [...reviewProps].sort(),
        reason:
          'Preserves the prior raw matcher identity while configured review-only props add visual and semantic evidence.',
      },
    },
  ];
}

function locationOf(value) {
  return { file: value.file, line: value.line, column: value.column };
}

function membershipOf(value) {
  const location = locationOf(value);
  return {
    ...location,
    occurrenceId:
      value.occurrence?.id ??
      `component:${value.component}:${value.file}:${value.line}:${value.column}`,
    conditionalMemberships:
      value.occurrence?.conditionalMemberships ?? 1,
    evidence: structuredClone(value.evidence ?? { props: {} }),
  };
}

function compareLocation(left, right) {
  return (
    left.file.localeCompare(right.file) ||
    left.line - right.line ||
    left.column - right.column
  );
}
