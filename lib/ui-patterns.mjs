import { canonicalize, sha256 } from './run-contract.mjs';
import { DEBT_RULES } from './patterns.mjs';
import { ReviewError } from './review.mjs';
import {
  paintAttestationProof,
  validatePaintAttestation,
} from './ui-pattern-collector.mjs';
import {
  assessIdentifyingRegion,
  uiPatternAtomicCoverage,
  uiPatternSemanticAdvisories,
} from './pattern-review-diagnostics.mjs';
import {
  createSemanticActionPatterns,
  hydrateSemanticVisualEvidence,
  normalizeSemanticRuntimeVisualEvidence,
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
export const UI_PATTERN_REVIEW_VERSION = 3;
export const UI_PATTERN_VISUAL_MANIFEST_VERSION = 2;
export const LEGACY_UI_PATTERN_VISUAL_MANIFEST_VERSION = 1;
export const UI_PATTERN_VISUAL_EVIDENCE_MODES = Object.freeze([
  'element-observation',
  'checkpoint-context',
]);
export const UI_PATTERN_STATUSES = Object.freeze([
  'candidate',
  'approved',
  'prohibited',
  'tolerated-debt',
]);
export const UI_PATTERN_EVIDENCE_DISPOSITIONS = Object.freeze([
  'correct',
  'misclassified',
  'not-enough-evidence',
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

export function uiPatternVisualProof(asset) {
  if (
    asset?.kind !== 'context' ||
    asset.evidenceMode !== 'element-observation'
  ) {
    // Collectors may already have rejected the crop and declared context.
    // Surface that capture-time reason without promoting the record to proof
    // or replacing a more specific composite-evidence diagnostic.
    if (
      asset?.kind === 'context' &&
      !asset.source?.evidenceQuality?.diagnostic &&
      asset.paintAttestation?.outcome === 'rejected'
    ) {
      const rejected = paintAttestationProof(asset.paintAttestation);
      return {
        mode: 'checkpoint-context',
        code: rejected.code,
        diagnostics: rejected.diagnostics,
        coverage: rejected.coverage ?? null,
      };
    }
    return {
      mode: 'checkpoint-context',
      code: 'not-an-element-observation',
      diagnostics: [],
    };
  }
  const crop = asset.crop;
  const validCrop =
    crop &&
    Number.isSafeInteger(crop.x) &&
    Number.isSafeInteger(crop.y) &&
    Number.isSafeInteger(crop.width) &&
    Number.isSafeInteger(crop.height) &&
    crop.x >= 0 &&
    crop.y >= 0 &&
    crop.width > 0 &&
    crop.height > 0 &&
    crop.x + crop.width <= asset.width &&
    crop.y + crop.height <= asset.height;
  if (!validCrop) {
    return {
      mode: 'checkpoint-context',
      code: 'crop-invalid',
      diagnostics: ['Element crop is missing or outside the checkpoint image.'],
    };
  }
  const proof = paintAttestationProof(asset.paintAttestation);
  const region = proof.eligible ? assessIdentifyingRegion(asset) : null;
  return {
    mode: proof.eligible && !region?.diagnostic
      ? 'element-observation'
      : 'checkpoint-context',
    code: region?.code ?? proof.code,
    diagnostics: region?.diagnostic ? [region.diagnostic] : proof.diagnostics,
    coverage: proof.coverage ?? null,
    ...(region?.crop
      ? { crop: region.crop, identifyingRegion: region.description }
      : {}),
  };
}

export function createUiPatternReviewPayloadCandidate(candidate) {
  const decorate = (entry) => ({
    ...structuredClone(entry),
    ...(entry.visualEvidence
      ? {
          visualEvidence: {
            ...structuredClone(entry.visualEvidence),
            assets: entry.visualEvidence.assets.map((asset) => ({
              ...structuredClone(asset),
              ...(asset.kind === 'context'
                ? {
                    reviewProof: uiPatternVisualProof(asset),
                    semanticAdvisories: uiPatternSemanticAdvisories(asset),
                  }
                : {}),
            })),
          },
        }
      : {}),
  });
  return {
    ...structuredClone(candidate),
    patterns: candidate.patterns.map(decorate),
    atomicControlCoverage: uiPatternAtomicCoverage(candidate),
    ...(candidate.implementationVariants
      ? {
          implementationVariants:
            candidate.implementationVariants.map(decorate),
        }
      : {}),
  };
}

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
  {
    path,
    sha256: manifestSha256,
    resolveDomSnapshot,
  } = {},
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
        const refreshed = { ...pattern };
        delete refreshed.visualEvidence;
        return refreshed;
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
  next.patterns = normalizeSemanticRuntimeVisualEvidence(
    attach(next.patterns),
    { resolveDomSnapshot },
  );
  if (next.implementationVariants) {
    next.implementationVariants =
      normalizeSemanticRuntimeVisualEvidence(
        attach(next.implementationVariants),
        { resolveDomSnapshot },
      );
    next.patterns = hydrateSemanticVisualEvidence(
      next.patterns,
      next.implementationVariants,
      { resolveDomSnapshot },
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
    version: UI_PATTERN_REVIEW_VERSION,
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
    evidenceReviews: {},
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
  const previousPatternIds = new Set(
    previousCandidate.patterns.map(({ id }) => id),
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
  const {
    evidenceReviews,
    evidenceIdentityMigrations,
  } = migrateEvidenceReviewIdentities(
    review,
    previousCandidate,
    nextCandidate,
    nextPatternIds,
  );
  // Lineage is review history, never an input to a future match. A refresh
  // that finds nothing to remap must not erase the original observations.
  const priorEvidenceIdentityMigrations =
    review.migration?.evidenceIdentityMigrations;
  const evidenceIdentityHistory = [
    ...(Array.isArray(priorEvidenceIdentityMigrations)
      ? structuredClone(priorEvidenceIdentityMigrations)
      : []),
    ...evidenceIdentityMigrations.map((record) => ({
      ...record,
      fromCandidateCanonicalHash: previousCandidate.canonicalHash,
      toCandidateCanonicalHash: nextCandidate.canonicalHash,
    })),
  ];
  const migrated = {
    kind: UI_PATTERN_REVIEW_KIND,
    version: UI_PATTERN_REVIEW_VERSION,
    canonicalHash: '',
    approval: structuredClone(review.approval),
    candidate: {
      path: review.candidate.path,
      canonicalHash: nextCandidate.canonicalHash,
    },
    revision: review.revision,
    decisions,
    legacyImplementationDecisions,
    evidenceReviews,
    migration: {
      fromVersion: review.version,
      fromCandidateCanonicalHash: previousCandidate.canonicalHash,
      semanticCandidateDecisionsPreserved: Object.keys(decisions).length,
      supersededSemanticDecisions: Object.keys(decisions)
        .filter((id) =>
          nextCandidate.patterns.find(
            (pattern) => pattern.id === id && pattern.supersededBy,
          ),
        )
        .sort(),
      newSemanticPatterns: nextCandidate.patterns
        .filter(
          (pattern) =>
            pattern.matcher.kind === 'semantic-pattern' &&
            !pattern.supersededBy &&
            !previousPatternIds.has(pattern.id),
        )
        .map(({ id }) => id)
        .sort(),
      semanticDecisionInheritance:
        'stable-id-only; superseded decisions and evidence dispositions never transfer to replacement semantic IDs',
      rawDecisionsPreserved: Object.keys(
        legacyImplementationDecisions,
      ).length,
      rawDecisionMigrations: rawDecisionMigrations.sort((left, right) =>
        left.fromId.localeCompare(right.fromId),
      ),
      ...(evidenceIdentityHistory.length > 0
        ? { evidenceIdentityMigrations: evidenceIdentityHistory }
        : {}),
      policyActivated: false,
      enforcementActivated: false,
    },
  };
  migrated.canonicalHash = uiPatternHash(migrated);
  return validateUiPatternReview(migrated, nextCandidate);
}

function migrateEvidenceReviewIdentities(
  review,
  previousCandidate,
  nextCandidate,
  nextPatternIds,
) {
  const evidenceReviews = Object.fromEntries(
    Object.entries(review.evidenceReviews ?? {})
      .filter(([id]) => nextPatternIds.has(id))
      .map(([id, evidenceReview]) => [
        id,
        structuredClone(evidenceReview),
      ]),
  );
  const migrations = [];
  const contextAssetIds = (candidate) => new Set(
    [...candidate.patterns, ...(candidate.implementationVariants ?? [])]
      .flatMap((entry) => entry.visualEvidence?.assets ?? [])
      .filter(({ kind }) => kind === 'context')
      .map(({ id }) => id),
  );
  const previousIds = contextAssetIds(previousCandidate);
  const nextIds = contextAssetIds(nextCandidate);
  for (const patternId of Object.keys(evidenceReviews).sort()) {
    const previousPattern = previousCandidate.patterns.find(
      ({ id }) => id === patternId,
    );
    const nextPattern = nextCandidate.patterns.find(
      ({ id }) => id === patternId,
    );
    if (
      !previousPattern ||
      !nextPattern ||
      previousPattern.matcher.kind !== 'semantic-pattern' ||
      nextPattern.matcher.kind !== 'semantic-pattern' ||
      previousPattern.supersededBy ||
      nextPattern.supersededBy
    ) {
      continue;
    }
    const evidenceReview = evidenceReviews[patternId];
    const previousEntries = semanticPatternObservationEntries(
      previousCandidate,
      previousPattern,
    );
    const nextEntries = semanticPatternObservationEntries(
      nextCandidate,
      nextPattern,
    );
    // An ID still present anywhere belongs to normal reconciliation, even
    // when it is now context only, unresolved, or in a different family.
    // Keep unreviewed peers in the candidate pool so they can establish
    // ambiguity without becoming eligible for a disposition transfer.
    const previous = previousEntries
      .filter(({ observation }) => !nextIds.has(observation.assetId))
      .map((entry) => {
        const observationId = entry.observation.assetId;
        const savedSnapshot = evidenceReview.snapshot[observationId] ?? null;
        const previousSnapshot =
          observationSnapshotFromObservation(entry.observation);
        const override =
          evidenceReview.observationOverrides[observationId] ?? null;
        const transferable =
          savedSnapshot &&
          sameObservationSnapshot(savedSnapshot, previousSnapshot) &&
          (!override || sameObservationSnapshot(override.expected, previousSnapshot));
        const continuity = evidenceContinuityIdentity(
          entry.asset,
          entry.observation,
        );
        return continuity
          ? {
              ...entry,
              continuity,
              savedSnapshot,
              override,
              transferable,
            }
          : null;
      })
      .filter(Boolean);
    const reviewedIds = new Set(Object.keys(evidenceReview.snapshot));
    const current = nextEntries
      .filter(
        ({ observation }) =>
          !previousIds.has(observation.assetId) &&
          !reviewedIds.has(observation.assetId) &&
          !Object.hasOwn(evidenceReview.observationOverrides, observation.assetId),
      )
      .map((entry) => {
        const continuity = evidenceContinuityIdentity(
          entry.asset,
          entry.observation,
        );
        return continuity ? { ...entry, continuity } : null;
      })
      .filter(Boolean);
    const matchedPrevious = new Set();
    const matchedCurrent = new Set();
    const applyMatches = (pairs, matchedBy) => {
      for (const [prior, next] of pairs) {
        matchedPrevious.add(prior.observation.assetId);
        matchedCurrent.add(next.observation.assetId);
        if (!prior.transferable) continue;
        remapEvidenceReviewObservation(
          evidenceReview,
          prior,
          next,
        );
        migrations.push(
          evidenceIdentityMigrationRecord(
            patternId,
            prior,
            next,
            matchedBy,
          ),
        );
      }
    };
    const availablePrevious = () =>
      previous.filter(
        ({ observation }) =>
          !matchedPrevious.has(observation.assetId),
      );
    const availableCurrent = () =>
      current.filter(
        ({ observation }) =>
          !matchedCurrent.has(observation.assetId),
      );
    applyMatches(
      uniqueContinuityPairs(
        availablePrevious(),
        availableCurrent(),
        (entry) =>
          entry.observation.elementFingerprint
            ? `${entry.continuity}\n${entry.observation.elementFingerprint}`
            : null,
      ),
      'stable-element-fingerprint',
    );
    applyMatches(
      uniqueContinuityPairs(
        availablePrevious(),
        availableCurrent(),
        (entry) => {
          const identityHash =
            entry.asset.paintAttestation?.identityHash;
          return typeof identityHash === 'string' && identityHash
            ? `${entry.continuity}\n${identityHash}`
            : null;
        },
      ),
      'stable-paint-identity',
    );
    applyMatches(
      uniqueContinuityPairs(
        availablePrevious(),
        availableCurrent(),
        (entry) => entry.continuity,
        (prior, next) => {
          const previousPaintIdentity =
            prior.asset.paintAttestation?.identityHash;
          const nextPaintIdentity =
            next.asset.paintAttestation?.identityHash;
          return (
            prior.observation.elementFingerprint !==
              next.observation.elementFingerprint &&
            typeof previousPaintIdentity === 'string' &&
            typeof nextPaintIdentity === 'string' &&
            previousPaintIdentity !== nextPaintIdentity
          );
        },
      ),
      'unique-strong-evidence-continuity',
    );
  }
  return {
    evidenceReviews,
    evidenceIdentityMigrations: migrations.sort(
      (left, right) =>
        left.patternId.localeCompare(right.patternId) ||
        left.fromObservationId.localeCompare(right.fromObservationId) ||
        left.toObservationId.localeCompare(right.toObservationId),
    ),
  };
}

function uniqueContinuityPairs(
  previous,
  current,
  keyOf,
  eligible = () => true,
) {
  const group = (entries) => {
    const grouped = new Map();
    for (const entry of entries) {
      const key = keyOf(entry);
      if (!key) continue;
      const values = grouped.get(key) ?? [];
      values.push(entry);
      grouped.set(key, values);
    }
    return grouped;
  };
  const previousByKey = group(previous);
  const currentByKey = group(current);
  return [...previousByKey.keys()]
    .sort()
    .flatMap((key) => {
      const prior = previousByKey.get(key);
      const next = currentByKey.get(key) ?? [];
      return prior.length === 1 &&
        next.length === 1 &&
        eligible(prior[0], next[0])
        ? [[prior[0], next[0]]]
        : [];
    });
}

function evidenceContinuityIdentity(asset, observation) {
  const source = asset.source;
  const runtime = source?.runtime;
  const attestation = asset.paintAttestation;
  const hitTest = attestation?.hitTest;
  const requiredText = [
    observation.semanticPatternId,
    observation.implementationVariantId,
    source?.useCaseId,
    source?.journeyId,
    source?.variantId,
    source?.step,
    source?.checkpoint,
    source?.route,
    source?.associationMode,
    source?.domRef?.path,
    runtime?.component,
    runtime?.adapter,
  ];
  const requiredRuntimeObjects = [
    runtime?.accessibility,
    runtime?.ancestry,
    runtime?.nativeSemantics,
    runtime?.props,
    runtime?.state,
  ];
  if (
    observation.evidenceMode !== 'element-observation' ||
    source?.semanticClassification !== 'classified' ||
    requiredText.some(
      (value) => typeof value !== 'string' || !value.trim(),
    ) ||
    requiredRuntimeObjects.some(
      (value) =>
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value),
    ) ||
    attestation?.outcome !== 'painted' ||
    attestation.identityStable !== true ||
    attestation.geometryStable !== true ||
    !attestation.geometry ||
    !attestation.visibility ||
    !Number.isSafeInteger(hitTest?.samples) ||
    hitTest.samples < 1 ||
    hitTest.targetHits !== hitTest.samples
  ) {
    return null;
  }
  const stableSource = structuredClone(source);
  delete stableSource.elementFingerprint;
  if (stableSource.domRef) delete stableSource.domRef.sha256;
  const semanticFacts = structuredClone(attestation.semanticFacts ?? null);
  if (semanticFacts) delete semanticFacts.nodeIdentityHash;
  if (semanticFacts?.interactionStable === false) return null;
  return JSON.stringify(
    canonicalize({
      source: stableSource,
      visual: {
        kind: asset.kind,
        evidenceMode: observation.evidenceMode,
        path: asset.path,
        mediaType: asset.mediaType,
        width: asset.width,
        height: asset.height,
        crop: structuredClone(asset.crop),
        focusRect: structuredClone(asset.focusRect ?? null),
        state: asset.state,
      },
      paint: {
        kind: attestation.kind,
        outcome: attestation.outcome,
        reasonCodes: structuredClone(attestation.reasonCodes),
        identityStable: attestation.identityStable,
        geometryStable: attestation.geometryStable,
        geometry: structuredClone(attestation.geometry),
        visibility: structuredClone(attestation.visibility),
        focusTarget: structuredClone(
          attestation.focusTarget ?? null,
        ),
        semanticFacts,
        identifyingRegions: structuredClone(attestation.identifyingRegions ?? null),
        fullyUnoccluded: true,
      },
    }),
  );
}

function remapEvidenceReviewObservation(
  evidenceReview,
  previous,
  current,
) {
  const fromId = previous.observation.assetId;
  const toId = current.observation.assetId;
  const currentSnapshot =
    observationSnapshotFromObservation(current.observation);
  delete evidenceReview.snapshot[fromId];
  evidenceReview.snapshot[toId] = currentSnapshot;
  if (previous.override) {
    delete evidenceReview.observationOverrides[fromId];
    evidenceReview.observationOverrides[toId] = {
      ...structuredClone(previous.override),
      expected: structuredClone(currentSnapshot),
    };
  }
}

function evidenceIdentityMigrationRecord(
  patternId,
  previous,
  current,
  matchedBy,
) {
  return {
    contractVersion: 1,
    patternId,
    fromObservationId: previous.observation.assetId,
    toObservationId: current.observation.assetId,
    matchedBy,
    reason:
      'Unique one-to-one continuity within the same semantic family, implementation variant, journey checkpoint, runtime semantics and state, geometry, clipping, and proof eligibility.',
    previous: {
      snapshot: structuredClone(previous.savedSnapshot),
      paintIdentityHash:
        previous.asset.paintAttestation.identityHash,
      domSnapshotSha256:
        previous.asset.source.domRef.sha256,
    },
    current: {
      snapshot: observationSnapshotFromObservation(
        current.observation,
      ),
      paintIdentityHash:
        current.asset.paintAttestation.identityHash,
      domSnapshotSha256:
        current.asset.source.domRef.sha256,
    },
    observationOverridePreserved: previous.override !== null,
  };
}

export function finalizeUiPatternReview(review, candidate) {
  const finalized = prepareUiPatternReviewDraft(review, candidate);
  assertUiPatternEvidenceApprovals(candidate, finalized);
  return finalized;
}

export function prepareUiPatternReviewDraft(review, candidate) {
  const prepared = structuredClone(review);
  prepared.canonicalHash = '';
  prepared.canonicalHash = uiPatternHash(prepared);
  return validateUiPatternReview(prepared, candidate);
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
  const evidence = Object.fromEntries(
    candidate.patterns
      .filter(({ matcher }) => matcher.kind === 'semantic-pattern')
      .map((pattern) => [
        pattern.id,
        uiPatternEvidenceReconciliation(candidate, review, pattern.id),
      ]),
  );
  return {
    patterns,
    counts,
    total: patterns.length,
    decided: Object.keys(decisions).length,
    pending: counts.candidate,
    evidence,
    correctionItems: Object.values(evidence)
      .flatMap(({ correctionItems }) => correctionItems)
      .sort((left, right) =>
        left.observationId.localeCompare(right.observationId),
      ),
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
  { approvedUseCases = [], review = null } = {},
) {
  validateUiPatternCandidate(candidate);
  if (review) validateUiPatternReview(review, candidate);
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
  let contextOnlyDiagnostics = 0;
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
      if (observation.evidenceMode === 'element-observation') {
        qualifiedContextEvidence += 1;
      } else {
        contextOnlyDiagnostics += 1;
      }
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
      status: observations.some(
        ({ evidenceMode }) => evidenceMode === 'element-observation',
      )
        ? 'seen'
        : 'not-seen',
      observations,
      reason: observations.some(
        ({ evidenceMode }) => evidenceMode === 'element-observation',
      )
        ? null
        : 'No successful approved Browser-journey element proof classified this pattern.',
    };
  }
  const semanticPatterns = candidate.patterns.filter(
    ({ matcher }) => matcher.kind === 'semantic-pattern',
  );
  const catalogPatterns = candidate.patterns.filter(
    ({ matcher, supersededBy }) =>
      matcher.kind !== 'debt-rule' && !supersededBy,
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
    const rawObservations = byPattern[pattern.id].observations;
    const evidenceReview = reconcileEvidenceObservations(
      candidate,
      review,
      pattern,
      rawObservations,
    );
    byPattern[pattern.id].allObservations =
      structuredClone(evidenceReview.observations);
    byPattern[pattern.id].observations = evidenceReview.observations
      .filter(({ effective }) => effective)
      .map(({ evidenceStatus, effective, dispositionSource, ...observation }) =>
        observation,
      );
    byPattern[pattern.id].evidenceReview = evidenceReview;
    if (byPattern[pattern.id].observations.length === 0) {
      byPattern[pattern.id].status = 'not-seen';
      byPattern[pattern.id].reason =
        evidenceReview.counts.misclassified > 0 ||
        evidenceReview.counts.insufficient > 0
          ? 'Current runtime records were explicitly excluded as misclassified or insufficient evidence.'
          : byPattern[pattern.id].reason;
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
  const available =
    qualifiedContextEvidence > 0 || contextOnlyDiagnostics > 0;
  return {
    status: available ? 'available' : 'unavailable',
    reason: available
      ? null
      : 'No supplied visual asset contains qualified executed Browser-journey context with an explicit use-case association.',
    semantics: {
      seen:
        'Observed as visible element proof in an executed Browser journey associated with an approved use case.',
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
      contextOnlyDiagnostics,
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
    correctionItems: semanticPatterns
      .flatMap(({ id }) =>
        byPattern[id].evidenceReview?.correctionItems ?? [],
      )
      .sort((left, right) =>
        left.observationId.localeCompare(right.observationId),
      ),
  };
}

export function uiPatternObservationSnapshot(asset) {
  const observation = browserContextObservation(asset);
  if (!observation) return null;
  return {
    observationId: observation.assetId,
    semanticPatternId: observation.semanticPatternId ?? null,
    implementationVariantId:
      observation.implementationVariantId ?? null,
    elementFingerprint: observation.elementFingerprint ?? null,
    useCaseId: observation.useCaseId ?? null,
    journeyId: observation.journeyId ?? null,
    journeyVariantId: observation.variantId ?? null,
    checkpoint: observation.checkpoint ?? null,
    route: observation.route ?? null,
    component: observation.component ?? null,
    adapter: observation.adapter ?? null,
    evidenceMode: observation.evidenceMode ?? null,
  };
}

export function uiPatternEvidenceReconciliation(
  candidate,
  review,
  patternId,
) {
  validateUiPatternCandidate(candidate);
  if (review) validateUiPatternReview(review, candidate);
  const pattern = candidate.patterns.find(({ id }) => id === patternId);
  if (!pattern || pattern.matcher.kind !== 'semantic-pattern') {
    throw new ReviewError(
      `UI-pattern evidence review names unknown semantic pattern ${patternId}`,
    );
  }
  const observations = semanticPatternObservations(candidate, pattern);
  return reconcileEvidenceObservations(
    candidate,
    review,
    pattern,
    observations,
  );
}

function semanticPatternObservations(candidate, pattern) {
  return semanticPatternObservationEntries(candidate, pattern).map(
    ({ observation }) => observation,
  );
}

function semanticPatternObservationEntries(candidate, pattern) {
  const linked = new Set(
    (pattern.implementationVariants ?? []).map(
      ({ patternId }) => patternId,
    ),
  );
  const patterns = [
    pattern,
    ...(candidate.implementationVariants ?? []).filter(({ id }) =>
      linked.has(id),
    ),
  ];
  const entries = [];
  for (const sourcePattern of patterns) {
    for (const asset of sourcePattern.visualEvidence?.assets ?? []) {
      const observation = browserContextObservation(asset);
      if (
        observation?.semanticPatternId === pattern.id &&
        observation.semanticClassification === 'classified'
      ) {
        entries.push({ asset, observation });
      }
    }
  }
  return entries.filter(
    ({ observation }, index, values) =>
      values.findIndex(
        ({ observation: value }) =>
          value.assetId === observation.assetId,
      ) === index,
  );
}

function reconcileEvidenceObservations(
  candidate,
  review,
  pattern,
  observations,
) {
  const evidenceReview = review?.evidenceReviews?.[pattern.id] ?? null;
  const snapshot = evidenceReview?.snapshot ?? {};
  const familyDefault = evidenceReview?.familyDefault ?? null;
  const variantDefaults = evidenceReview?.variantDefaults ?? {};
  const overrides = evidenceReview?.observationOverrides ?? {};
  const currentById = new Map(
    observations
      .filter(
        ({ evidenceMode }) => evidenceMode === 'element-observation',
      )
      .map((observation) => [
        observation.assetId,
        observation,
      ]),
  );
  const reviewed = observations.map((observation) => {
    const elementProof =
      observation.evidenceMode === 'element-observation';
    const currentSnapshot = observationSnapshotFromObservation(observation);
    const previousSnapshot = snapshot[observation.assetId] ?? null;
    const override = overrides[observation.assetId] ?? null;
    const variantDefault =
      variantDefaults[observation.implementationVariantId] ?? null;
    let evidenceStatus;
    let decision = null;
    let dispositionSource = null;
    if (!elementProof) {
      evidenceStatus = 'context-only';
    } else if (
      previousSnapshot &&
      !sameObservationSnapshot(previousSnapshot, currentSnapshot)
    ) {
      evidenceStatus = 'conflict';
    } else if (
      override &&
      !sameObservationSnapshot(override.expected, currentSnapshot)
    ) {
      evidenceStatus = 'conflict';
    } else if (evidenceReview && !previousSnapshot) {
      evidenceStatus = 'new';
    } else if (override) {
      evidenceStatus = override.disposition;
      decision = override;
      dispositionSource = 'observation';
    } else if (variantDefault) {
      evidenceStatus = variantDefault.disposition;
      decision = variantDefault;
      dispositionSource = 'implementation-variant';
    } else if (familyDefault) {
      evidenceStatus = familyDefault.disposition;
      decision = familyDefault;
      dispositionSource = 'semantic-family';
    } else if (!evidenceReview) {
      evidenceStatus = 'inherited';
    } else {
      evidenceStatus = 'unreviewed';
    }
    const flagged =
      elementProof &&
      typeof observation.associationDiagnostic === 'string' &&
      observation.associationDiagnostic.length > 0;
    const effective =
      elementProof &&
      ![
        'misclassified',
        'not-enough-evidence',
        'unreviewed',
        'new',
        'conflict',
      ].includes(evidenceStatus);
    return {
      ...structuredClone(observation),
      evidenceStatus,
      effective,
      flagged,
      dispositionSource,
      rationale: decision?.rationale ?? null,
      correctedSemanticPatternId:
        decision?.correctedSemanticPatternId ?? null,
    };
  });
  const missing = Object.entries(snapshot)
    .filter(
      ([observationId, expected]) =>
        expected.evidenceMode === 'element-observation' &&
        !currentById.has(observationId),
    )
    .map(([observationId, expected]) => ({
      observationId,
      expected: structuredClone(expected),
      evidenceStatus: 'missing',
    }));
  const currentVariantIds = new Set(
    (pattern.implementationVariants ?? []).map(
      ({ patternId }) => patternId,
    ),
  );
  const missingVariantDefaults = Object.entries(variantDefaults)
    .filter(([variantId]) => !currentVariantIds.has(variantId))
    .map(([variantId, decision]) => ({
      variantId,
      decision: structuredClone(decision),
      evidenceStatus: 'missing',
    }));
  const count = (status) =>
    reviewed.filter(({ evidenceStatus }) => evidenceStatus === status)
      .length;
  const counts = {
    total: reviewed.length,
    effective: reviewed.filter(({ effective }) => effective).length,
    inherited: count('inherited'),
    unreviewed: count('unreviewed'),
    correct: count('correct'),
    misclassified: count('misclassified'),
    insufficient: count('not-enough-evidence'),
    new: count('new'),
    conflict: count('conflict'),
    contextOnly: count('context-only'),
    missing: missing.length,
    flagged: reviewed.filter(({ flagged }) => flagged).length,
  };
  const elementProof = reviewed.filter(
    ({ evidenceMode }) => evidenceMode === 'element-observation',
  );
  const elementProofVariantIds = new Set(
    elementProof
      .map(({ implementationVariantId }) => implementationVariantId)
      .filter(Boolean),
  );
  const contextOnlyVariantIds = new Set(
    reviewed
      .filter(
        ({ evidenceMode }) => evidenceMode !== 'element-observation',
      )
      .map(({ implementationVariantId }) => implementationVariantId)
      .filter(Boolean),
  );
  const evidenceGapVariants = [...contextOnlyVariantIds].filter(
    (variantId) =>
      currentVariantIds.has(variantId) &&
      !elementProofVariantIds.has(variantId),
  );
  const proofGapBlocking =
    elementProof.length === 0 ? 1 : evidenceGapVariants.length;
  const blocking =
    reviewed.filter(
      ({ flagged, evidenceStatus, dispositionSource, evidenceMode }) =>
        evidenceMode === 'element-observation' &&
        [
          'unreviewed',
          'not-enough-evidence',
          'new',
          'conflict',
        ].includes(evidenceStatus) ||
        (
          flagged &&
          !(
            evidenceStatus === 'correct' &&
            dispositionSource === 'observation'
          )
        ),
    ).length +
    missing.length +
    missingVariantDefaults.length +
    proofGapBlocking;
  return {
    patternId: pattern.id,
    legacyInherited: !evidenceReview,
    observations: reviewed,
    missing,
    missingVariantDefaults,
    counts,
    blocking,
    evidenceGaps: {
      noAcceptedElementProof: elementProof.length === 0,
      variantIds: evidenceGapVariants,
    },
    correctionItems: reviewed
      .filter(
        ({ evidenceStatus }) =>
          evidenceStatus === 'misclassified',
      )
      .map((observation) => ({
        patternId: pattern.id,
        observationId: observation.assetId,
        implementationVariantId:
          observation.implementationVariantId,
        correctedSemanticPatternId:
          observation.correctedSemanticPatternId,
        rationale: observation.rationale,
      })),
  };
}

function observationSnapshotFromObservation(observation) {
  return {
    observationId: observation.assetId,
    semanticPatternId: observation.semanticPatternId ?? null,
    implementationVariantId:
      observation.implementationVariantId ?? null,
    elementFingerprint: observation.elementFingerprint ?? null,
    useCaseId: observation.useCaseId ?? null,
    journeyId: observation.journeyId ?? null,
    journeyVariantId: observation.variantId ?? null,
    checkpoint: observation.checkpoint ?? null,
    route: observation.route ?? null,
    component: observation.component ?? null,
    adapter: observation.adapter ?? null,
    evidenceMode: observation.evidenceMode ?? null,
  };
}

function sameObservationSnapshot(left, right) {
  return (
    JSON.stringify(canonicalize(left)) ===
    JSON.stringify(canonicalize(right))
  );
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
  const visualProof = uiPatternVisualProof(asset);
  const associationDiagnostics = [
    source.associationDiagnostic,
    ...visualProof.diagnostics,
  ].filter(Boolean);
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
    implementationVariantId: source.patternVariantId ?? null,
    elementFingerprint: source.elementFingerprint ?? null,
    component: source.runtime?.component ?? null,
    adapter: source.runtime?.adapter ?? null,
    evidenceMode: visualProof.mode,
    associationDiagnostic:
      associationDiagnostics.length > 0
        ? associationDiagnostics.join(' ')
        : null,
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
  validateSemanticSupersessions(value.patterns);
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
    [
      LEGACY_UI_PATTERN_VERSION,
      UI_PATTERN_VERSION,
      UI_PATTERN_REVIEW_VERSION,
    ],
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
  if (
    value.version < UI_PATTERN_REVIEW_VERSION &&
    value.evidenceReviews !== undefined
  ) {
    throw new ReviewError(
      'UI-pattern review evidence decisions require review version 3',
    );
  }
  if (value.version === UI_PATTERN_REVIEW_VERSION) {
    if (
      !value.evidenceReviews ||
      typeof value.evidenceReviews !== 'object' ||
      Array.isArray(value.evidenceReviews)
    ) {
      throw new ReviewError(
        'UI-pattern review version 3 requires evidenceReviews',
      );
    }
    for (const [patternId, evidenceReview] of Object.entries(
      value.evidenceReviews,
    )) {
      const pattern = candidate.patterns.find(
        ({ id }) => id === patternId,
      );
      if (!pattern || pattern.matcher.kind !== 'semantic-pattern') {
        throw new ReviewError(
          `UI-pattern evidence review names unknown semantic pattern ${patternId}`,
        );
      }
      validateEvidenceReview(
        evidenceReview,
        `UI-pattern evidence review ${patternId}`,
      );
    }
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
    [
      LEGACY_UI_PATTERN_VISUAL_MANIFEST_VERSION,
      UI_PATTERN_VISUAL_MANIFEST_VERSION,
    ],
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
  if (
    pattern.runtimeContextOnly !== undefined &&
    (
      pattern.runtimeContextOnly !== true ||
      typeof pattern.runtimeClassificationRequirement !== 'string' ||
      !pattern.runtimeClassificationRequirement.trim() ||
      !Array.isArray(pattern.legacyRuntimeSubtypes) ||
      pattern.legacyRuntimeSubtypes.length === 0 ||
      new Set(pattern.legacyRuntimeSubtypes).size !==
        pattern.legacyRuntimeSubtypes.length ||
      pattern.legacyRuntimeSubtypes.some(
        (subtype) => typeof subtype !== 'string' || !subtype.trim(),
      )
    )
  ) {
    throw new ReviewError(
      `${path} has invalid runtime-context classification metadata`,
    );
  }
}

function validateSemanticSupersessions(patterns) {
  const semanticById = new Map(
    patterns
      .filter(({ matcher }) => matcher.kind === 'semantic-pattern')
      .map((pattern) => [pattern.id, pattern]),
  );
  for (const pattern of semanticById.values()) {
    if (pattern.supersededBy === undefined) continue;
    if (
      !Array.isArray(pattern.supersededBy) ||
      pattern.supersededBy.length === 0 ||
      new Set(pattern.supersededBy).size !== pattern.supersededBy.length ||
      typeof pattern.supersessionReason !== 'string' ||
      !pattern.supersessionReason.trim() ||
      pattern.reviewState !== 'superseded-reconciliation-required'
    ) {
      throw new ReviewError(
        `candidate semantic pattern ${pattern.id} has invalid supersession metadata`,
      );
    }
    const replacementSubtypes = new Set();
    for (const replacementId of pattern.supersededBy) {
      const replacement = semanticById.get(replacementId);
      if (
        replacementId === pattern.id ||
        !replacement ||
        replacement.supersededBy !== undefined
      ) {
        throw new ReviewError(
          `candidate semantic pattern ${pattern.id} names invalid replacement ${replacementId}`,
        );
      }
      for (const subtype of replacement.legacyRuntimeSubtypes ?? []) {
        if (replacementSubtypes.has(subtype)) {
          throw new ReviewError(
            `candidate semantic pattern ${pattern.id} repeats replacement subtype ${subtype}`,
          );
        }
        replacementSubtypes.add(subtype);
      }
    }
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

function assertUiPatternEvidenceApprovals(candidate, review) {
  for (const [patternId, decision] of Object.entries(
    review.decisions ?? {},
  )) {
    if (
      decision.status !== 'approved' ||
      !review.evidenceReviews?.[patternId]
    ) {
      continue;
    }
    const pattern = candidate.patterns.find(
      ({ id }) => id === patternId,
    );
    const reconciliation = reconcileEvidenceObservations(
      candidate,
      review,
      pattern,
      semanticPatternObservations(candidate, pattern),
    );
    if (reconciliation.blocking > 0) {
      throw new ReviewError(
        `UI-pattern ${patternId} approval has ${reconciliation.blocking} unresolved, insufficient, conflicting, flagged, new, or missing evidence item(s)`,
      );
    }
  }
}

function validateEvidenceReview(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ReviewError(`${path} must be an object`);
  }
  for (const [field, entries] of [
    ['snapshot', value.snapshot],
    ['variantDefaults', value.variantDefaults],
    ['observationOverrides', value.observationOverrides],
  ]) {
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) {
      throw new ReviewError(`${path}.${field} must be an object`);
    }
  }
  if (value.familyDefault !== undefined && value.familyDefault !== null) {
    validateEvidenceDecision(
      value.familyDefault,
      `${path}.familyDefault`,
    );
  }
  for (const [observationId, snapshot] of Object.entries(value.snapshot)) {
    validateObservationSnapshot(
      snapshot,
      `${path}.snapshot.${observationId}`,
    );
    if (snapshot.observationId !== observationId) {
      throw new ReviewError(
        `${path}.snapshot.${observationId} identity does not match its key`,
      );
    }
  }
  for (const [variantId, decision] of Object.entries(
    value.variantDefaults,
  )) {
    if (!/^ui-pattern\.[a-z-]+\.[a-f0-9]{12}$/.test(variantId)) {
      throw new ReviewError(
        `${path}.variantDefaults has invalid implementation variant ${variantId}`,
      );
    }
    validateEvidenceDecision(
      decision,
      `${path}.variantDefaults.${variantId}`,
    );
  }
  for (const [observationId, decision] of Object.entries(
    value.observationOverrides,
  )) {
    validateEvidenceDecision(
      decision,
      `${path}.observationOverrides.${observationId}`,
    );
    validateObservationSnapshot(
      decision.expected,
      `${path}.observationOverrides.${observationId}.expected`,
    );
    if (
      decision.expected.observationId !== observationId ||
      value.snapshot[observationId] === undefined
    ) {
      throw new ReviewError(
        `${path}.observationOverrides.${observationId} must reference its saved snapshot`,
      );
    }
  }
}

function validateEvidenceDecision(decision, path) {
  if (
    !decision ||
    typeof decision !== 'object' ||
    Array.isArray(decision) ||
    !UI_PATTERN_EVIDENCE_DISPOSITIONS.includes(decision.disposition)
  ) {
    throw new ReviewError(`${path} has invalid evidence disposition`);
  }
  if (
    decision.rationale !== undefined &&
    decision.rationale !== null &&
    typeof decision.rationale !== 'string'
  ) {
    throw new ReviewError(`${path}.rationale must be text`);
  }
  if (
    decision.disposition !== 'correct' &&
    !decision.rationale?.trim()
  ) {
    throw new ReviewError(
      `${path}.rationale is required for excluded or insufficient evidence`,
    );
  }
  if (
    decision.correctedSemanticPatternId !== undefined &&
    decision.correctedSemanticPatternId !== null
  ) {
    if (
      decision.disposition !== 'misclassified' ||
      !/^ui-pattern\.semantic\.[a-z0-9]+(?:-[a-z0-9]+)*$/.test(
        decision.correctedSemanticPatternId,
      )
    ) {
      throw new ReviewError(
        `${path}.correctedSemanticPatternId requires a misclassified disposition and semantic pattern ID`,
      );
    }
  }
}

function validateObservationSnapshot(snapshot, path) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    throw new ReviewError(`${path} must be an observation snapshot`);
  }
  const fields = [
    'observationId',
    'semanticPatternId',
    'implementationVariantId',
    'elementFingerprint',
    'useCaseId',
    'journeyId',
    'journeyVariantId',
    'checkpoint',
    'route',
    'component',
    'adapter',
    'evidenceMode',
  ];
  for (const field of fields) {
    if (
      snapshot[field] !== null &&
      typeof snapshot[field] !== 'string'
    ) {
      throw new ReviewError(`${path}.${field} must be text or null`);
    }
  }
  if (!snapshot.observationId) {
    throw new ReviewError(`${path}.observationId is required`);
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
  const evidenceMode = asset.evidenceMode ?? 'checkpoint-context';
  if (!UI_PATTERN_VISUAL_EVIDENCE_MODES.includes(evidenceMode)) {
    throw new ReviewError(`${path}.evidenceMode is invalid`);
  }
  if (
    asset.evidenceMode !== undefined &&
    asset.kind !== 'context'
  ) {
    throw new ReviewError(
      `${path}.evidenceMode is only supported for runtime context`,
    );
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
    if (
      asset.evidenceMode !== undefined &&
      (
        asset.crop.x >= asset.width ||
        asset.crop.y >= asset.height ||
        asset.crop.x + asset.crop.width > asset.width ||
        asset.crop.y + asset.crop.height > asset.height
      )
    ) {
      throw new ReviewError(`${path}.crop must be inside the declared image`);
    }
  }
  if (asset.paintAttestation !== undefined) {
    if (asset.kind !== 'context') {
      throw new ReviewError(
        `${path}.paintAttestation is only supported for runtime context`,
      );
    }
    try {
      validatePaintAttestation(
        asset.paintAttestation,
        `${path}.paintAttestation`,
      );
    } catch (error) {
      throw new ReviewError(error.message);
    }
  }
  if (asset.focusRect !== undefined) {
    if (
      !asset.focusRect ||
      typeof asset.focusRect !== 'object' ||
      Array.isArray(asset.focusRect)
    ) {
      throw new ReviewError(`${path}.focusRect must be an object`);
    }
    for (const field of ['x', 'y', 'width', 'height']) {
      if (
        !Number.isSafeInteger(asset.focusRect[field]) ||
        asset.focusRect[field] < 0
      ) {
        throw new ReviewError(
          `${path}.focusRect.${field} must be non-negative`,
        );
      }
    }
    if (
      asset.focusRect.width < 1 ||
      asset.focusRect.height < 1 ||
      asset.focusRect.x + asset.focusRect.width > asset.width ||
      asset.focusRect.y + asset.focusRect.height > asset.height ||
      !asset.crop ||
      asset.focusRect.x < asset.crop.x ||
      asset.focusRect.y < asset.crop.y ||
      asset.focusRect.x + asset.focusRect.width >
        asset.crop.x + asset.crop.width ||
      asset.focusRect.y + asset.focusRect.height >
        asset.crop.y + asset.crop.height
    ) {
      throw new ReviewError(
        `${path}.focusRect must be positive and inside the element crop`,
      );
    }
  }
  if (evidenceMode === 'element-observation') {
    if (
      asset.kind !== 'context' ||
      asset.source.type !== UI_PATTERN_CONTEXT_SOURCE_TYPE
    ) {
      throw new ReviewError(
        `${path} element observation must be executed Browser context`,
      );
    }
    if (!asset.crop) {
      throw new ReviewError(
        `${path} element observation requires in-bounds crop geometry`,
      );
    }
    if (
      typeof asset.source.elementFingerprint !== 'string' ||
      !/^[a-f0-9]{24}$/.test(asset.source.elementFingerprint)
    ) {
      throw new ReviewError(
        `${path}.source.elementFingerprint must identify the runtime element`,
      );
    }
    if (
      typeof asset.source.semanticReason !== 'string' ||
      !asset.source.semanticReason.trim()
    ) {
      throw new ReviewError(
        `${path}.source.semanticReason must explain the association`,
      );
    }
    if (
      typeof asset.source.runtime?.component !== 'string' ||
      !asset.source.runtime.component.trim()
    ) {
      throw new ReviewError(
        `${path}.source.runtime.component must identify the observed element`,
      );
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
