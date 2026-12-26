import { canonicalize, sha256 } from './run-contract.mjs';
import { DEBT_RULES } from './patterns.mjs';
import { ReviewError } from './review.mjs';
import { coveredProofRetirements } from './review-app/proof-retirement.js';
import {
  paintAttestationProof,
  validatePaintAttestation,
} from './ui-pattern-collector.mjs';
import {
  assessIdentifyingRegion,
  assessInlineLayoutComposition,
  createUiPatternInlineActionReviewDetails,
  createUiPatternSemanticAdvisories,
  createUiPatternTabReviewVariants,
  INLINE_ACTION,
  INLINE_ACTION_REVIEW_VARIANTS,
  INLINE_LAYOUT_PATTERN,
  isStackEvidenceClaim,
  TAB_REVIEW_VARIANTS,
  TABS_PATTERN,
  uiPatternAtomicCoverage,
} from './pattern-review-diagnostics.mjs';
import { capturedDomResolver } from './ui-pattern-captured-dom.mjs';
import { NOTIFICATION_INSTANCE_ID } from './ui-pattern-local-id.mjs';
import { QUIET_BUTTON_PATTERN, quietButtonReviewDetail } from './quiet-button-review.mjs';
import { parseBadgeSourceVariant, reconcileBadgeVariantLinks } from './badge-evidence.mjs';
import { classifyTextEntry, TEXT_ENTRY_IDS, TEXT_ENTRY_PATTERN } from './text-entry-evidence.mjs';
import {
  FIELD_HELP_PATTERN, INLINE_UTILITY_PATTERN, SELECT_FIELD_PATTERN, parsePopupPurposeBinding,
  qualifiedPopupPurpose, qualifiedSelectPicker, uiPatternUtilityBindings, withUtilityReviewRoles,
} from './ui-pattern-utility-review.mjs';
import {
  attachConcreteInlineActions,
  attachConcreteTabs,
  attachConcreteTextEntry,
  attachFieldHelpPattern,
  createSemanticActionPatterns,
  hydrateSemanticVisualEvidence,
  isNativeRadioTextEntryClaim,
  normalizeSemanticRuntimeVisualEvidence,
  semanticPatternProfile,
  semanticPatternId,
  withSemanticPatternReviewPresentation,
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
const CONCRETE_REVIEW_MODELS = [
  {
    legacy: TABS_PATTERN,
    version: 'tabPatternModelVersion',
    variants: TAB_REVIEW_VARIANTS,
    label: 'Tab navigation', code: 'tab-variant-unclassified',
    diagnostic: 'The capture does not establish a fixed section or closable workspace pattern. It is not proof or a failure for either pattern.',
  },
  {
    legacy: INLINE_ACTION,
    version: 'inlinePatternModelVersion',
    variants: INLINE_ACTION_REVIEW_VARIANTS,
    label: 'Inline action', code: 'inline-behavior-unclassified',
    diagnostic: 'The capture does not establish an inline command or inline expand/collapse pattern. It is not proof or a failure for either pattern.',
  },
  {
    legacy: TEXT_ENTRY_PATTERN,
    version: 'textEntryModelVersion',
    concrete: Object.values(TEXT_ENTRY_IDS),
    label: 'Text entry', code: 'text-entry-unclassified',
    diagnostic: 'The capture does not establish a qualified Search, single-line form, or multiline form field. It is not proof or a failure for any of these patterns.',
  },
].map((model) => ({
  ...model,
  concrete: model.concrete ?? Object.values(model.variants).flatMap(({ patternId }) => patternId ? [patternId] : []),
}));

export function uiPatternReviewHistory(candidate, id) {
  return CONCRETE_REVIEW_MODELS.find(({ legacy, version }) =>
    id === legacy && candidate.visualManifest?.[version] === 1);
}

function isConcreteReviewPattern(candidate, id) {
  return (id === FIELD_HELP_PATTERN && candidate.visualManifest?.fieldHelpModelVersion === 1) ||
    CONCRETE_REVIEW_MODELS.some(({ version, concrete }) =>
    candidate.visualManifest?.[version] === 1 && concrete.includes(id));
}

const boundObservation = /^[a-z0-9]+(?:[._-][a-z0-9]+)*@[a-f0-9]{64}$/;

const TEXT_COMPONENT_REFERENCE_ID = 'ui-pattern.semantic.text-treatment';
const PRIMITIVE_REFERENCES = Object.freeze({
  'ui-pattern.semantic.inline-layout': 'inline-arrangement',
  'ui-pattern.semantic.stack-layout': 'vertical-arrangement',
  'ui-pattern.semantic.surface-layout': 'surface-shell',
  [TEXT_COMPONENT_REFERENCE_ID]: 'text-component',
});

export function isUiPatternPrimitiveReference(pattern) {
  return Boolean(pattern?.primitiveReference &&
    PRIMITIVE_REFERENCES[pattern.id] === pattern.primitiveReference);
}

export function uiPatternPrimitiveReferenceSelection(candidate) {
  const references = candidate.patterns.filter(isUiPatternPrimitiveReference);
  return {
    layout: references.some(({ id }) => id !== TEXT_COMPONENT_REFERENCE_ID),
    text: references.some(({ id }) => id === TEXT_COMPONENT_REFERENCE_ID),
  };
}

export function withUiPatternPrimitiveReferences(candidate, { layout = true, text = false } = {}) {
  validateUiPatternCandidate(candidate);
  const next = structuredClone(candidate);
  for (const pattern of next.patterns) {
    if (Object.hasOwn(PRIMITIVE_REFERENCES, pattern.id) &&
        (pattern.id === TEXT_COMPONENT_REFERENCE_ID ? text : layout)) {
      pattern.primitiveReference = PRIMITIVE_REFERENCES[pattern.id];
    }
  }
  for (const family of next.semanticCoverage?.families ?? []) {
    const references = next.patterns.filter((pattern) =>
      pattern.patternFamily === family.id && isUiPatternPrimitiveReference(pattern));
    if (!references.length) continue;
    family.candidateCount += (family.referenceCount ?? 0) - references.length;
    family.referenceCount = references.length;
  }
  next.canonicalHash = uiPatternHash(next);
  return validateUiPatternCandidate(next);
}

export function uiPatternPrimitiveMatcherIds(patterns, isReference = isUiPatternPrimitiveReference) {
  const references = new Set();
  const concrete = new Set();
  for (const pattern of patterns) {
    const membership = isReference(pattern) ? references : concrete;
    for (const { patternId } of pattern.implementationVariants ?? []) membership.add(patternId);
  }
  return [...references].filter((id) => !concrete.has(id));
}

export function uiPatternVisualProof(asset, { physicalUtilityCapture = false } = {}) {
  const utilityScope = asset?.source?.evidenceQuality;
  if (!physicalUtilityCapture && utilityScope?.status === 'context-only' &&
      utilityScope.reasonCodes?.[0] === 'inline-utility-purpose-not-proven') {
    return { mode: 'checkpoint-context', code: utilityScope.reasonCodes[0], diagnostics: [utilityScope.diagnostic] };
  }
  if (
    asset?.kind !== 'context' ||
    asset.evidenceMode !== 'element-observation'
  ) {
    const quality = asset?.source?.evidenceQuality;
    const reason = quality?.reasonCodes?.[0];
    if (asset?.kind === 'context' && quality?.status === 'context-only' &&
        typeof reason === 'string' && /^(?:stack|inline-layout)-/.test(reason) &&
        typeof quality.diagnostic === 'string') {
      return {
        mode: 'checkpoint-context',
        code: reason,
        diagnostics: [quality.diagnostic],
      };
    }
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

export function createUiPatternReviewPayloadCandidate(candidate, {
  review, resolveDomSnapshot, commandObservations = [], verifySupportingCapture,
  qualifyQuiet = createUiPatternQuietQualification(resolveDomSnapshot, verifySupportingCapture),
} = {}) {
  const capture = capturedDomResolver(resolveDomSnapshot);
  const tabReviewVariant = createUiPatternTabReviewVariants(candidate, capture);
  const inlineModel = candidate.visualManifest?.inlinePatternModelVersion === 1;
  const inlineActionDetails = createUiPatternInlineActionReviewDetails(candidate, capture,
    inlineModel ? candidate.visualManifest.inlineCommandObservations : commandObservations,
    { concreteDisclosure: inlineModel });
  const semanticAdvisories = createUiPatternSemanticAdvisories(candidate, capture, uiPatternVisualProof, verifySupportingCapture);
  const utilityBindings = uiPatternUtilityBindings(candidate, commandObservations);
  const pickerRefs = candidate.visualManifest?.selectPickerReferences ?? [];
  const pickerIds = new Set(pickerRefs.map(({ triggerId }) => triggerId));
  const utility = pickerIds.size && candidate.patterns.find(({ id }) => id === INLINE_UTILITY_PATTERN);
  const pickerHistory = utility && review
    ? new Map(historicalPickerReferences(candidate, utility, review.evidenceReviews?.[utility.id])
        .map((record) => [record.observationId, record]))
    : new Map();
  const decorateAsset = (asset) => {
    if (asset.kind !== 'context') return structuredClone(asset);
    const reviewProof = uiPatternVisualProof(asset);
    const utilityCaptureProof = asset.source?.evidenceQuality?.reasonCodes?.[0] === 'inline-utility-purpose-not-proven'
      ? uiPatternVisualProof(asset, { physicalUtilityCapture: true }) : null;
    const quietButton = qualifyQuiet(asset, reviewProof);
    const tabVariant = tabReviewVariant(asset, reviewProof);
    const inline = inlineActionDetails(asset, reviewProof);
    return {
      ...structuredClone(asset),
      reviewProof,
      ...(utilityCaptureProof ? { utilityCaptureProof } : {}),
      semanticAdvisories: [],
      ...semanticAdvisories(asset),
      ...(quietButton ? { reviewQuietButton: quietButton } : {}),
      ...(tabVariant ? { reviewVariant: { key: tabVariant.key, label: tabVariant.label } } : {}),
      ...(asset.source?.semanticPatternId === INLINE_ACTION_REVIEW_VARIANTS.disclosure.patternId
        ? (inline?.reviewDisclosure ? { reviewDisclosure: inline.reviewDisclosure } : {})
        : inline),
    };
  };
  const decorate = (entry) => ({
    ...structuredClone(entry),
    ...(entry.visualEvidence
      ? {
          visualEvidence: {
            ...structuredClone(entry.visualEvidence),
            assets: entry.visualEvidence.assets
              .filter((asset) => !selectPickerReference(candidate, asset))
              .map(decorateAsset),
          },
        }
      : {}),
  });
  return {
    ...structuredClone(candidate),
    patterns: candidate.patterns.map((pattern) => {
      const presented = withSemanticPatternReviewPresentation(decorate(
        effectivePickerUsage(pattern, pickerRefs),
      ));
      if (pattern.id === SELECT_FIELD_PATTERN && pickerRefs.length) {
        const references = pickerRefs.flatMap(({ triggerId, fieldId }) => {
          const asset = utility?.visualEvidence?.assets.find(({ id }) => id === triggerId);
          if (!asset) return [];
          const { historicalDisposition } = pickerHistory.get(triggerId) ?? {};
          return [{ asset: decorateAsset(asset), fieldId, historicalDisposition }];
        });
        return { ...presented, selectPickerReferences: references };
      }
      const history = uiPatternReviewHistory(candidate, pattern.id);
      if (!history) {
        const withRoles = withUtilityReviewRoles(presented, { capture, verifyCapture: verifySupportingCapture, ...utilityBindings });
        return pattern === utility ? { ...withRoles, excludedPickerReferenceCount: pickerIds.size } : withRoles;
      }
      const unclassified = new Set(pattern.visualEvidence?.unclassifiedObservationIds ?? []);
      return {
        ...presented,
        unclassifiedFamilyEvidence: (presented.visualEvidence?.assets ?? [])
          .filter(({ id, kind }) => kind === 'context' && unclassified.has(id))
          .map((asset) => ({
            ...asset,
            reviewProof: {
              mode: 'checkpoint-context',
              code: history.code,
              diagnostics: [
                history.diagnostic,
                ...asset.reviewProof.diagnostics,
              ],
            },
          })),
      };
    }),
    atomicControlCoverage: uiPatternAtomicCoverage(candidate),
    ...(candidate.implementationVariants
      ? {
          implementationVariants:
            candidate.implementationVariants.map(decorate),
        }
      : {}),
  };
}

export function createUiPatternQuietQualification(resolveDomSnapshot, verifyCapture) {
  const capture = capturedDomResolver(resolveDomSnapshot);
  return (asset, proof = uiPatternVisualProof(asset)) =>
    quietButtonReviewDetail(asset, proof, capture, verifyCapture);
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
  primitiveReferences = false,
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
  return primitiveReferences
    ? withUiPatternPrimitiveReferences(candidate, primitiveReferences === true ? undefined : primitiveReferences)
    : validateUiPatternCandidate(candidate);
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
    stackCompositionVersion,
    inlineLayoutProofVersion = candidate.visualManifest?.inlineLayoutProofVersion,
    textEntryProofVersion,
    tabPatternModelVersion = candidate.visualManifest?.tabPatternModelVersion,
    inlinePatternModelVersion = candidate.visualManifest?.inlinePatternModelVersion,
    inlineCommandObservations = candidate.visualManifest?.sha256 === manifestSha256
      ? candidate.visualManifest?.inlineCommandObservations : undefined,
    textEntryModelVersion = candidate.visualManifest?.textEntryModelVersion,
    textEntrySearchObservations,
    badgeVariantLinkVersion = candidate.visualManifest?.badgeVariantLinkVersion,
    badgeSourceVariants,
    fieldHelpModelVersion = candidate.visualManifest?.fieldHelpModelVersion,
    popupPurposeObservations,
    verifySupportingCapture,
    selectPickerReferences,
    resolvePickerSource,
  } = {},
) {
  validateUiPatternCandidate(candidate);
  validateUiPatternVisualManifest(manifest);
  validateRepositoryPath(path, 'visual manifest path');
  validateSha256(manifestSha256, 'visual manifest SHA-256');
  const next = structuredClone(candidate);
  next.patterns = next.patterns.filter(({ id }) => id !== FIELD_HELP_PATTERN);
  const versions = { tabPatternModelVersion, inlinePatternModelVersion, textEntryModelVersion };
  for (const { legacy, version, concrete, label } of CONCRETE_REVIEW_MODELS) {
    if (versions[version] !== 1) continue;
    if (!next.patterns.some(({ id }) => id === legacy)) {
      throw new ReviewError(`The concrete model needs an existing ${label} discovery pattern`);
    }
    // The producer still declares the original observations against their
    // original matcher. Rebuild both concrete projections from the bound pack.
    next.patterns = next.patterns.filter(({ id }) => !concrete.includes(id));
  }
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
  // Revalidating an exact archived candidate uses its original proof rules.
  // Only new attachments opt into current qualification by default.
  const bound = candidate.visualManifest?.canonicalHash === manifest.canonicalHash &&
    candidate.visualManifest?.sha256 === manifestSha256;
  const pickerRefs = selectPickerReferences ?? (bound ? candidate.visualManifest.selectPickerReferences : undefined);
  if (pickerRefs !== undefined) validateSelectPickerReferences(pickerRefs, 'selectPickerReferences', manifestSha256);
  const popupBindings = (popupPurposeObservations ??
    (bound ? candidate.visualManifest?.popupPurposeObservations ?? [] : [])).slice().sort();
  if (popupBindings.some((entry) => parsePopupPurposeBinding(entry)?.purpose === 'field-help')) {
    fieldHelpModelVersion ??= 1;
  }
  const badgeBindings = [...new Set(badgeSourceVariants ??
    (bound ? candidate.visualManifest?.badgeSourceVariants ?? [] : []))].sort();
  const badgeWitnesses = badgeBindings.map(parseBadgeSourceVariant);
  if ((badgeBindings.length && badgeVariantLinkVersion !== 1) ||
      badgeWitnesses.some((witness) => witness?.sha256 !== manifestSha256) ||
      new Set(badgeWitnesses.map((witness) => witness.id)).size !== badgeWitnesses.length) {
    throw new ReviewError('Badge source members must bind unique observations to the exact evidence manifest and opted-in Badge matching');
  }
  const searchObservations = [...new Set(textEntrySearchObservations ??
    (bound ? candidate.visualManifest?.textEntrySearchObservations ?? [] : []))].sort();
  if (searchObservations.some((observation) => !boundObservation.test(observation) ||
      !observation.endsWith(`@${manifestSha256.slice(7)}`)) ||
      (searchObservations.length && textEntryModelVersion !== 1)) {
    throw new ReviewError('Text entry search observations must bind this exact evidence manifest and the concrete Text entry model');
  }
  stackCompositionVersion ??= bound ? candidate.visualManifest.stackCompositionVersion ?? 0 : 1;
  textEntryProofVersion ??= bound ? candidate.visualManifest.textEntryProofVersion ?? 0 : 1;
  const compositionalStack = stackCompositionVersion !== 0 &&
    manifest.patterns.some(({ assets }) => assets.some(isStackEvidenceClaim));
  const qualifiedTextEntry = textEntryProofVersion !== 0 &&
    manifest.patterns.some(({ assets }) => assets.some(isNativeRadioTextEntryClaim));
  const captureDom = capturedDomResolver(resolveDomSnapshot);
  const normalization = {
    resolveDomSnapshot,
    ...(compositionalStack ? { captureStackDom: captureDom } : {}),
    ...(qualifiedTextEntry ? { captureTextDom: captureDom } : {}),
  };
  next.visualManifest = {
    path,
    sha256: manifestSha256,
    canonicalHash: manifest.canonicalHash,
    authoritative: false,
    ...(compositionalStack ? { stackCompositionVersion } : {}),
    ...(inlineLayoutProofVersion !== undefined ? { inlineLayoutProofVersion } : {}),
    ...(qualifiedTextEntry ? { textEntryProofVersion } : {}),
    ...(tabPatternModelVersion !== undefined ? { tabPatternModelVersion } : {}),
    ...(inlinePatternModelVersion !== undefined ? {
      inlinePatternModelVersion, inlineCommandObservations: [...new Set(inlineCommandObservations ?? [])].sort(),
    } : {}),
    ...(textEntryModelVersion !== undefined ? { textEntryModelVersion } : {}),
    ...(searchObservations.length ? { textEntrySearchObservations: searchObservations } : {}),
    ...(badgeVariantLinkVersion !== undefined ? { badgeVariantLinkVersion } : {}),
    ...(badgeBindings.length ? { badgeSourceVariants: badgeBindings } : {}),
    ...(fieldHelpModelVersion !== undefined ? { fieldHelpModelVersion } : {}),
    ...(popupBindings.length ? { popupPurposeObservations: popupBindings } : {}),
    ...(pickerRefs?.length ? { selectPickerReferences: structuredClone(pickerRefs) } : {}),
  };
  validateVisualManifestReference(next.visualManifest, 'candidate.visualManifest');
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
    normalization,
  );
  if (next.implementationVariants) {
    next.implementationVariants =
      normalizeSemanticRuntimeVisualEvidence(
        attach(next.implementationVariants),
        normalization,
      );
    next.patterns = hydrateSemanticVisualEvidence(
      next.patterns,
      next.implementationVariants,
      normalization,
    );
  }
  const classifyTab = tabPatternModelVersion === 1 && createUiPatternTabReviewVariants(next, captureDom);
  let result = classifyTab
    ? attachConcreteTabs(next, (asset) => classifyTab(asset, uiPatternVisualProof(asset)))
    : next;
  if (inlinePatternModelVersion === 1) {
    const annotations = next.visualManifest.inlineCommandObservations;
    const classifyInline = createUiPatternInlineActionReviewDetails(next, captureDom, annotations);
    const byKey = new Map(Object.values(INLINE_ACTION_REVIEW_VARIANTS).map((variant) => [variant.key, variant]));
    result = attachConcreteInlineActions(result, (asset) => {
      const detail = classifyInline(asset, uiPatternVisualProof(asset));
      return byKey.get(detail?.reviewVariant.key);
    });
    const commandProof = new Set(result.patterns.find(({ id }) => id === INLINE_ACTION_REVIEW_VARIANTS.command.patternId)
      .visualEvidence.assets.map(({ id }) => `${id}@${manifestSha256.slice(7)}`));
    if (annotations.some((annotation) => !commandProof.has(annotation))) {
      throw new ReviewError('An Inline command annotation does not bind qualified command evidence in the selected manifest');
    }
  }
  if (textEntryModelVersion === 1) {
    const witnesses = new Set(searchObservations.map((observation) => observation.split('@')[0]));
    result = attachConcreteTextEntry(result,
      (asset) => classifyTextEntry(asset, uiPatternVisualProof(asset), captureDom, witnesses));
    const included = new Set(result.patterns.find(({ id }) => id === TEXT_ENTRY_IDS.search)
      .visualEvidence.assets.map(({ id }) => id));
    if ([...witnesses].some((id) => !included.has(id))) {
      throw new ReviewError('A source-confirmed Search observation does not identify a qualified input in this evidence pack');
    }
  }
  if (badgeVariantLinkVersion === 1) {
    reconcileBadgeVariantLinks(result, uiPatternVisualProof, captureDom, badgeWitnesses);
  }
  if (popupBindings.length || fieldHelpModelVersion === 1) {
    const source = result.patterns.find(({ id }) => id === INLINE_UTILITY_PATTERN);
    if (!source) throw new ReviewError('The popup-purpose model needs the Inline utility button discovery pattern');
    const help = [];
    for (const binding of popupBindings.map(parsePopupPurposeBinding)) {
      const matches = (source?.visualEvidence?.assets ?? []).filter(({ id }) => id === binding.id);
      if (matches.length !== 1 || !qualifiedPopupPurpose(matches[0], uiPatternVisualProof(matches[0]),
        binding.purpose, { capture: captureDom, verifyCapture: verifySupportingCapture })) {
        throw new ReviewError(`Popup-purpose annotation ${binding.id} does not match qualified closed-trigger evidence`);
      }
      if (binding.purpose === 'field-help') help.push(matches[0]);
    }
    if (fieldHelpModelVersion === 1) {
      result = attachFieldHelpPattern(result, INLINE_UTILITY_PATTERN, FIELD_HELP_PATTERN, help);
    }
  }
  if (inlineLayoutProofVersion === 1) {
    const purposes = uiPatternUtilityBindings(result, []).popupPurposes;
    result.patterns = result.patterns.map((pattern) => {
      if (![INLINE_LAYOUT_PATTERN, INLINE_UTILITY_PATTERN].includes(pattern.id) || !pattern.visualEvidence) return pattern;
      const assets = pattern.visualEvidence.assets.map((asset) => {
        const proof = uiPatternVisualProof(asset);
        const rules = { capture: captureDom, verifyCapture: verifySupportingCapture };
        const quality = pattern.id === INLINE_LAYOUT_PATTERN
          ? assessInlineLayoutComposition(asset, proof, rules)
          : asset.kind === 'context' && proof.mode === 'element-observation' &&
              qualifiedPopupPurpose(asset, proof, purposes.get(asset.id), rules) !== 'utility'
            ? {
                kind: 'ux-guard-composite-evidence-quality', version: 1, status: 'context-only',
                reasonCodes: ['inline-utility-purpose-not-proven'],
                diagnostic: 'This bounded capture does not establish an inline utility purpose. The original observation and any separate role or review history remain available.',
                evidence: null,
              } : null;
        return quality ? {
          ...asset,
            ...(pattern.id === INLINE_LAYOUT_PATTERN && quality.status === 'context-only'
            ? { evidenceMode: 'checkpoint-context' } : {}),
          source: { ...asset.source, evidenceQuality: quality },
        } : asset;
      });
      return { ...pattern, visualEvidence: { ...pattern.visualEvidence, assets } };
    });
  }
  verifyUiPatternSelectPickerReferences(result, { capture: captureDom, resolvePickerSource, verifySupportingCapture });
  result.canonicalHash = '';
  result.canonicalHash = uiPatternHash(result);
  return validateUiPatternCandidate(result);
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
    ...(review.evidenceRetirementHistory
      ? { evidenceRetirementHistory: structuredClone(review.evidenceRetirementHistory) }
      : {}),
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
      isUiPatternPrimitiveReference(previousPattern) ||
      isUiPatternPrimitiveReference(nextPattern) ||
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

function evidenceContinuityIdentity(asset, observation, localRelationship) {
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
  const geometry = structuredClone(attestation.geometry);
  if (localRelationship) {
    // Both samples must already pass the collector's 1px stability bound.
    // Cross-run equivalence is exact at capture, not at the earlier sample.
    if (attestation.version !== 2 || !semanticFacts?.interactionStable ||
        !['x', 'y', 'width', 'height'].every((key) =>
          Math.abs(geometry.before?.[key] - geometry.after?.[key]) <= 1)) return null;
    delete geometry.before;
    if (localRelationship !== NOTIFICATION_INSTANCE_ID) {
      stableSource.runtime.accessibility[localRelationship] = null;
    }
  }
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
        geometry,
        visibility: structuredClone(attestation.visibility),
        ...(localRelationship ? { hitTest } : {}),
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

export const SECONDARY_BUTTON_PATTERN = 'ui-pattern.semantic.secondary-action';

// The native Review can record Secondary button style/usage intent without
// vouching for every sighting of the same bordered treatment. This is not a
// waiver for an evidence-backed approval, report, or continuity check.
export function secondaryButtonIntentOnly(patternId, evidence) {
  return patternId === SECONDARY_BUTTON_PATTERN && Boolean(evidence) &&
    !evidence.familyDefault && !Object.keys(evidence.variantDefaults ?? {}).length;
}

function nativePatternSaveReconciliations(rows, review) {
  return rows.map((row) => {
    if (!secondaryButtonIntentOnly(row.patternId, review.evidenceReviews?.[row.patternId])) return row;
    const undecided = row.observations.filter(({ evidenceMode, evidenceStatus, flagged }) =>
      evidenceMode === 'element-observation' && !flagged &&
      ['new', 'unreviewed'].includes(evidenceStatus)).length;
    return { ...row, blocking: row.blocking - undecided };
  });
}

export function finalizeUiPatternReview(review, candidate, witnesses = [], qualifyQuiet, { nativeIntent = false } = {}) {
  const finalized = prepareUiPatternReviewDraft(review, candidate);
  const rows = uiPatternEvidenceApprovalReconciliations(candidate, finalized, witnesses, [], qualifyQuiet);
  const retirements = assertUiPatternApprovalReconciliations(
    nativeIntent ? nativePatternSaveReconciliations(rows, finalized) : rows,
  );
  if (retirements.length) {
    const history = finalized.evidenceRetirementHistory ?? [];
    // A semantic refresh can change the candidate hash while re-verifying
    // the same retirement from identical evidence. Keep the original receipt
    // (including its original hash); do not record a second retirement on Save.
    const receiptIdentity = ({ current, ...record }) => {
      const { candidateCanonicalHash: _binding, ...capture } = current;
      return uiPatternHash({ ...record, current: capture });
    };
    const seen = new Set(history.map(receiptIdentity));
    finalized.evidenceRetirementHistory = [
      ...history,
      ...retirements.filter((record) => !seen.has(receiptIdentity(record))),
    ];
    return prepareUiPatternReviewDraft(finalized, candidate);
  }
  return finalized;
}

export function prepareUiPatternReviewDraft(review, candidate) {
  const prepared = structuredClone(review);
  prepared.canonicalHash = '';
  prepared.canonicalHash = uiPatternHash(prepared);
  return validateUiPatternReview(prepared, candidate);
}

// A draft missing an evidence entry cannot erase a saved explicit decision or
// make a new approval fall back to legacy inheritance. Snapshot identity
// is not a disposition.
export function prepareNativeUiPatternReviewDraft(review, saved, candidate, qualifyQuiet) {
  let result;
  for (const pattern of candidate.patterns) {
    const id = pattern.id;
    if (pattern.matcher.kind !== 'semantic-pattern' || isUiPatternPrimitiveReference(pattern) ||
        uiPatternReviewHistory(candidate, id) || review.evidenceReviews?.[id]) continue;
    const savedEvidence = saved.evidenceReviews?.[id];
    if (!savedEvidence && (review.decisions[id]?.status !== 'approved' ||
        saved.decisions[id]?.status === 'approved')) continue;
    result ??= structuredClone(review);
    result.version = UI_PATTERN_REVIEW_VERSION;
    result.evidenceReviews ??= {};
    if (savedEvidence) {
      result.evidenceReviews[id] = structuredClone(savedEvidence);
      continue;
    }
    const snapshot = Object.fromEntries(semanticPatternObservations(candidate, pattern, qualifyQuiet)
      .filter(({ evidenceMode }) => evidenceMode === 'element-observation')
      .map((observation) => [observation.assetId, observationSnapshotFromObservation(observation)]));
    result.evidenceReviews[id] = { snapshot, familyDefault: null, variantDefaults: {}, observationOverrides: {} };
  }
  return result ? prepareUiPatternReviewDraft(result, candidate) : review;
}

function reviewedUiPatternEntries(candidate, review) {
  const decisions = review.decisions;
  return candidate.patterns.filter((pattern) => !isUiPatternPrimitiveReference(pattern)).map((pattern) => {
    const decision = decisions[pattern.id];
    return {
      ...structuredClone(effectivePickerUsage(pattern, candidate.visualManifest?.selectPickerReferences)),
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
}

export function evaluateUiPatternReview(candidate, review, witnesses = [], qualifyQuiet) {
  validateUiPatternCandidate(candidate);
  validateUiPatternReview(review, candidate);
  const decisions = review.decisions;
  const references = candidate.patterns.filter(isUiPatternPrimitiveReference);
  const patterns = reviewedUiPatternEntries(candidate, review);
  const counts = Object.fromEntries(
    UI_PATTERN_STATUSES.map((status) => [
      status,
      patterns.filter((pattern) => pattern.status === status).length,
    ]),
  );
  const evidence = Object.fromEntries(
    candidate.patterns
      .filter((pattern) => pattern.matcher.kind === 'semantic-pattern' && !isUiPatternPrimitiveReference(pattern))
      .map((pattern) => [
        pattern.id,
        reconcileValidatedUiPattern(candidate, review, pattern.id, witnesses, [], qualifyQuiet),
      ]),
  );
  return {
    patterns,
    counts,
    total: patterns.length,
    decided: patterns.filter(({ id }) => Object.hasOwn(decisions, id)).length,
    ...(references.length ? { referenceCount: references.length } : {}),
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
  validateUiPatternCandidate(candidate);
  validateUiPatternReview(review, candidate);
  const variants = new Map(
    (candidate.implementationVariants ?? []).map((variant) => [
      variant.id,
      variant,
    ]),
  );
  const referenceMatchers = new Set(uiPatternPrimitiveMatcherIds(candidate.patterns));
  const references = candidate.patterns.filter(isUiPatternPrimitiveReference);
  const legacyImplementationPolicies = Object.entries(
    review.legacyImplementationDecisions ?? {},
  )
    .filter(([id]) => !referenceMatchers.has(id))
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
      ...(candidate.visualManifest?.selectPickerReferences?.length ? {
        selectPickerReferences: structuredClone(candidate.visualManifest.selectPickerReferences),
      } : {}),
    },
    patterns: reviewedUiPatternEntries(candidate, review),
    ...(references.length ? {
      primitiveReferences: structuredClone(references),
    } : {}),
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

function pickerSourceMembers(pattern, ref) {
  if (pattern?.id !== INLINE_UTILITY_PATTERN) return [];
  return (pattern.usages.memberships ?? []).filter(({ occurrenceId }) => occurrenceId === ref.occurrenceId);
}

function provisionalPickerSource(member) {
  return member?.classification === 'proposed' && member.sourceReviewRequired;
}

function pickerSourceMatches(ref, resolvePickerSource) {
  return typeof resolvePickerSource === 'function' &&
    ref.sourceFiles.every(({ path, sha256 }) => resolvePickerSource(path) === sha256);
}

export function verifyUiPatternSelectPickerReferences(candidate, {
  resolveDomSnapshot, capture = capturedDomResolver(resolveDomSnapshot), resolvePickerSource, verifySupportingCapture,
} = {}) {
  const refs = candidate.visualManifest?.selectPickerReferences;
  if (!refs?.length) return;
  const utility = candidate.patterns.find(({ id }) => id === INLINE_UTILITY_PATTERN);
  const select = candidate.patterns.find(({ id }) => id === SELECT_FIELD_PATTERN);
  const assets = (pattern, id) => (pattern?.visualEvidence?.assets ?? []).filter((row) => row.id === id);
  for (const ref of refs) {
    const [trigger, ...otherTriggers] = assets(utility, ref.triggerId);
    const [field, ...otherFields] = assets(select, ref.fieldId);
    const [member, ...otherMembers] = pickerSourceMembers(utility, ref);
    if (!trigger || !field || !member || otherTriggers.length || otherFields.length || otherMembers.length ||
        !provisionalPickerSource(member) ||
        member.implementationVariantId !== trigger.source.patternVariantId ||
        !ref.sourceFiles.some(({ path }) => path === member.file) ||
        !pickerSourceMatches(ref, resolvePickerSource) ||
        !qualifiedSelectPicker(trigger, field,
          (asset) => uiPatternVisualProof(asset, { physicalUtilityCapture: true }), capture, verifySupportingCapture)) {
      throw new ReviewError(`Select picker reference ${ref.triggerId} does not match the bound trigger, Select and source member`);
    }
  }
}

function effectivePickerUsage(pattern, refs = []) {
  if (!pattern || pattern.id !== INLINE_UTILITY_PATTERN || !refs.length) return pattern;
  const removed = [...new Set(refs.flatMap((ref) => {
    const members = pickerSourceMembers(pattern, ref);
    return members.length === 1 && provisionalPickerSource(members[0]) ? members : [];
  }))];
  if (!removed.length) return pattern;
  const { usages, sourceEvidence } = pattern;
  const locations = usages.locations.slice();
  for (const member of removed) {
    const index = locations.findIndex(({ file, line, column }) =>
      member.file === file && member.line === line && member.column === column);
    if (index >= 0) locations.splice(index, 1);
  }
  const memberships = usages.memberships.filter((member) => !removed.includes(member));
  return {
    ...pattern,
    usages: { ...usages, count: locations.length, locations, examples: locations.slice(0, 8), memberships },
    implementationVariants: (pattern.implementationVariants ?? []).map((variant) => {
      const sourceCount = removed.filter(({ implementationVariantId }) => implementationVariantId === variant.patternId).length;
      const runtimeCount = (pattern.visualEvidence?.assets ?? []).filter(({ id, source }) =>
        source?.patternVariantId === variant.patternId && refs.some(({ triggerId }) => id === triggerId)).length;
      if (!sourceCount && !runtimeCount) return variant;
      return {
        ...variant,
        classifiedMemberships: Math.max(0, variant.classifiedMemberships - sourceCount),
        ...(variant.runtimeObservationCount === undefined ? {} : {
          runtimeObservationCount: Math.max(0, variant.runtimeObservationCount - runtimeCount),
        }),
      };
    }),
    sourceEvidence: {
      ...sourceEvidence,
      classifiedMemberships: memberships.length,
      provisionalMemberships: memberships.filter(({ classification }) => classification === 'proposed').length,
      examples: memberships.slice(0, 8).map(({ file, line, column, implementationVariantId, confidence }) =>
        ({ file, line, column, implementationVariantId, confidence })),
    },
  };
}

function selectPickerReference(candidate, asset) {
  return asset.source?.semanticPatternId === INLINE_UTILITY_PATTERN &&
    candidate.visualManifest?.selectPickerReferences?.find(({ triggerId }) => triggerId === asset.id);
}

function historicalPickerReferences(candidate, pattern, evidenceReview) {
  if (pattern.id !== INLINE_UTILITY_PATTERN) return [];
  const { snapshot = {}, observationOverrides = {}, variantDefaults = {}, familyDefault = null } = evidenceReview ?? {};
  return (pattern.visualEvidence?.assets ?? []).flatMap((asset) => {
    const ref = selectPickerReference(candidate, asset);
    if (!ref) return [];
    // The historical comparison uses the original painted target. It does not
    // grant current semantic proof to either gallery.
    const physical = browserContextObservation(asset, null, { physicalUtilityCapture: true });
    const current = physical && observationSnapshotFromObservation(physical);
    const prior = snapshot[asset.id];
    const override = observationOverrides[asset.id];
    return [{
      observationId: asset.id, targetPatternId: SELECT_FIELD_PATTERN, targetObservationId: ref.fieldId,
      ...(prior && current && sameObservationSnapshot(prior, current) &&
          (!override || sameObservationSnapshot(override.expected, current)) ? {
        historicalSnapshot: structuredClone(prior),
        historicalDisposition: structuredClone(override ?? variantDefaults[current.implementationVariantId] ?? familyDefault),
      } : {}),
    }];
  });
}

export function uiPatternCompliance(catalog, currentCandidate, {
  resolvePickerSource, quietEvidenceCandidate, quietEvidenceReview, qualifyQuiet,
} = {}) {
  validateUiPatternCatalog(catalog);
  validateUiPatternCandidate(currentCandidate);
  const currentById = new Map(
    [
      ...currentCandidate.patterns,
      ...(currentCandidate.implementationVariants ?? []),
    ].map((pattern) => [pattern.id, pattern]),
  );
  const results = [];
  const referenceIds = new Set([
    ...(catalog.primitiveReferences ?? []).filter(isUiPatternPrimitiveReference).map(({ id }) => id),
    ...currentCandidate.patterns.filter(isUiPatternPrimitiveReference).map(({ id }) => id),
  ]);
  const references = new Set([...referenceIds, ...uiPatternPrimitiveMatcherIds(
    [...catalog.patterns, ...(catalog.primitiveReferences ?? []), ...currentCandidate.patterns],
    ({ id }) => referenceIds.has(id),
  )]);
  const reviewedPatterns = [
    ...catalog.patterns,
    ...(catalog.legacyImplementationPolicies ?? []),
  ].filter(({ id }) => !references.has(id));
  for (const pattern of reviewedPatterns) {
    const current = currentById.get(pattern.id);
    if (pattern.id === QUIET_BUTTON_PATTERN) {
      const evidenceCandidate = quietEvidenceCandidate ?? currentCandidate;
      const evidencePattern = evidenceCandidate.patterns.find(({ id }) => id === pattern.id);
      const sightings = evidencePattern
        ? uiPatternEvidenceReconciliation(evidenceCandidate, quietEvidenceReview, pattern.id, [], [], qualifyQuiet).observations
        : [];
      const count = sightings.filter(({ effective }) => effective).length;
      const usageMismatches = sightings.filter(({ quietQualification }) => quietQualification?.status === 'usage-mismatch');
      const resultStatus = pattern.status === 'approved' && count && !usageMismatches.length
        ? 'compliant' : pattern.status === 'prohibited' && count ? 'violation' : 'pending';
      results.push({
        ...result(pattern, resultStatus, count, [], resultStatus === 'violation' ? count : 0),
        observationBasis: 'qualified-runtime',
        sourceMatcherCount: current?.sourceEvidence?.rawMatcherMemberships ?? 0,
        quietDiagnostics: sightings.filter(({ quietQualification }) => quietQualification?.status !== 'qualified')
          .map(({ assetId, quietQualification }) => ({ observationId: assetId, ...quietQualification })),
      });
      continue;
    }
    const refs = pattern.id === INLINE_UTILITY_PATTERN ? catalog.source?.selectPickerReferences ?? [] : [];
    const confirmed = refs.filter((ref) => pickerSourceMatches(ref, resolvePickerSource));
    const effective = effectivePickerUsage(current, confirmed);
    const count = effective?.usages.count ?? 0;
    const locations = effective?.usages.locations ?? [];
    const stalePicker = refs.some((ref) => {
      const members = pickerSourceMembers(current, ref);
      return !confirmed.includes(ref) || members.length > 1 ||
        (members.length === 1 && !provisionalPickerSource(members[0]));
    });
    if (pattern.status === 'approved' && stalePicker) {
      results.push({ ...result(pattern, 'pending', count, locations, 0), evidenceStatus: 'picker-source-unverified' });
    } else if (pattern.status === 'approved') {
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
    if (!references.has(pattern.id) && !reviewedPatterns.some(({ id }) => id === pattern.id)) {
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
    ...(catalog.primitiveReferences?.length ? { referenceCount: catalog.primitiveReferences.length } : {}),
    results: results.sort((left, right) => left.patternId.localeCompare(right.patternId)),
  };
}

export function uiPatternUseCaseRelevance(
  candidate,
  { approvedUseCases = [], review = null, qualifyQuiet } = {},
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
  const referenceMatchers = new Set(uiPatternPrimitiveMatcherIds(candidate.patterns));
  const isReference = (pattern) => isUiPatternPrimitiveReference(pattern) || referenceMatchers.has(pattern.id);
  let qualifiedContextEvidence = 0;
  let contextOnlyDiagnostics = 0;
  let unqualifiedContextEvidence = 0;
  for (const pattern of patterns) {
    if (isReference(pattern)) {
      byPattern[pattern.id] = { status: 'reference', observations: [], reason: 'Implementation reference is not use-case proof.' };
      continue;
    }
    const observations = [];
    for (const asset of pattern.visualEvidence?.assets ?? []) {
      if (asset.kind !== 'context') continue;
      if (selectPickerReference(candidate, asset)) continue;
      const observation = browserContextObservation(asset, qualifyQuiet);
      if (!observation) {
        unqualifiedContextEvidence += 1;
        continue;
      }
      const useCase = approvedById.get(observation.useCaseId);
      if (!useCase) {
        unqualifiedContextEvidence += 1;
        continue;
      }
      if (observation.evidenceMode === 'element-observation' &&
          (pattern.id !== QUIET_BUTTON_PATTERN || observation.quietQualification?.status === 'qualified')) {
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
    (pattern) => pattern.matcher.kind !== 'debt-rule' && !pattern.supersededBy && !isUiPatternPrimitiveReference(pattern),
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
    ({ id }) => linkedVariantIds.has(id) && !referenceMatchers.has(id),
  );
  const unmatchedVariants = (candidate.implementationVariants ?? []).filter(
    ({ id }) => !linkedVariantIds.has(id),
  );
  for (const pattern of semanticPatterns) {
    if (isUiPatternPrimitiveReference(pattern)) continue;
    const concrete = isConcreteReviewPattern(candidate, pattern.id);
    const directProofOnly = concrete || candidate.visualManifest?.inlineLayoutProofVersion === 1 &&
      [INLINE_LAYOUT_PATTERN, INLINE_UTILITY_PATTERN].includes(pattern.id);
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
    if (!directProofOnly && classifiedSupportingObservations.length > 0) {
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
    } else if (!directProofOnly && byPattern[pattern.id].status !== 'seen') {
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
    // A qualified sighting makes a concrete pattern discoverable before its
    // first decision. This does not accept evidence for approval, borrow
    // supporting variants' proof, or resolve exclusions and conflicts.
    byPattern[pattern.id].observations = evidenceReview.observations
      .filter(({ effective, flagged, evidenceStatus }) =>
        concrete ? !flagged && (effective || evidenceStatus === 'unreviewed') : effective)
      .map(({ evidenceStatus, effective, dispositionSource, ...observation }) =>
        observation,
      );
    byPattern[pattern.id].evidenceReview = evidenceReview;
    if (byPattern[pattern.id].observations.length === 0) {
      byPattern[pattern.id].status = 'not-seen';
      byPattern[pattern.id].reason =
        pattern.id === QUIET_BUTTON_PATTERN && evidenceReview.evidenceGaps.noAcceptedElementProof
          ? 'No successful approved Browser capture established both Quiet treatment and supporting purpose.'
          : evidenceReview.counts.misclassified > 0 ||
        evidenceReview.counts.insufficient > 0
          ? 'Current runtime records were explicitly excluded as misclassified or insufficient evidence.'
          : byPattern[pattern.id].reason ??
            (concrete ? 'Current approved-use-case sightings still require evidence reconciliation.' : null);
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
      total: patterns.filter((pattern) => !isReference(pattern)).length,
      seen: seenAfterSemanticAggregation,
      notSeen: patterns.filter((pattern) => !isReference(pattern)).length - seenAfterSemanticAggregation,
      qualifiedContextEvidence,
      contextOnlyDiagnostics,
      unqualifiedContextEvidence,
    },
    hierarchy: {
      semanticPatterns: hierarchyCounts(catalogPatterns),
      supportingVariants: hierarchyCounts(supportingVariants),
      unmatchedVariants: hierarchyCounts(unmatchedVariants),
      reviewedDebt: hierarchyCounts(debtPatterns),
      ...(patterns.some(isUiPatternPrimitiveReference) ? {
        implementationReferences: patterns.filter(isUiPatternPrimitiveReference).length,
      } : {}),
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
  return observation ? observationSnapshotFromObservation(observation) : null;
}

export function uiPatternEvidenceReconciliation(
  candidate,
  review,
  patternId,
  witnesses = [],
  continuities = [],
  qualifyQuiet,
) {
  validateUiPatternCandidate(candidate);
  if (review) validateUiPatternReview(review, candidate);
  return reconcileValidatedUiPattern(candidate, review, patternId, witnesses, continuities, qualifyQuiet);
}

// Batch within one synchronous operation. Validate the entire candidate and
// review once before any reconciliation, with no reusable validation cache.
export function reconcileUiPatternEvidenceBatch(
  candidate, review, patternIds, witnesses = [], continuities = [],
) {
  validateUiPatternCandidate(candidate);
  if (review) validateUiPatternReview(review, candidate);
  return new Map([...new Set(patternIds)].map(id => [
    id, reconcileValidatedUiPattern(candidate, review, id, witnesses, continuities),
  ]));
}

function reconcileValidatedUiPattern(candidate, review, patternId, witnesses, continuities, qualifyQuiet) {
  const pattern = candidate.patterns.find(({ id }) => id === patternId);
  if (!pattern || pattern.matcher.kind !== 'semantic-pattern') {
    throw new ReviewError(
      `UI-pattern evidence review names unknown semantic pattern ${patternId}`,
    );
  }
  if (isUiPatternPrimitiveReference(pattern)) {
    const preserved = reconcileEvidenceObservations(candidate, null, pattern, []);
    return { ...preserved, legacyInherited: false, blocking: 0, referenceOnly: true };
  }
  const observations = semanticPatternObservations(candidate, pattern, qualifyQuiet);
  return reconcileEvidenceObservations(
    candidate,
    review,
    pattern,
    observations,
    witnesses,
    continuities,
  );
}

function semanticPatternObservations(candidate, pattern, qualifyQuiet) {
  return semanticPatternObservationEntries(candidate, pattern, qualifyQuiet).map(
    ({ observation }) => observation,
  );
}

function semanticPatternObservationEntries(candidate, pattern, qualifyQuiet) {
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
      const observation = browserContextObservation(asset, qualifyQuiet);
      if (
        observation?.semanticPatternId === pattern.id &&
        observation.semanticClassification === 'classified' &&
        !selectPickerReference(candidate, asset)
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

// Runtime-only: no serialized alias or changed snapshot can be used as proof.
const verifiedContinuities = new WeakSet();

// Only the staged evidence receipt loader supplies these pairs. Keep the
// original snapshots/overrides and distinguish an owner's new choice from
// automatic continuity. A receipt is not a retirement or a family approval.
export function deriveUiPatternOwnerReplacements(candidate, review, verifiedPairs) {
  return verifiedPairs.map(({ patternId, previousId, currentId }) => {
    const entry = review.evidenceReviews[patternId];
    if (!entry?.snapshot[previousId] ||
        entry.observationOverrides[currentId]?.disposition !== 'correct') {
      throw new ReviewError('Staged replacement does not preserve old and explicitly reviewed current evidence');
    }
    const proof = Object.freeze({
      patternId, fromObservationId: previousId, toObservationId: currentId,
      reviewCanonicalHash: review.canonicalHash,
      currentManifestSha256: candidate.visualManifest.sha256,
      ownerReviewed: true,
    });
    verifiedContinuities.add(proof);
    return proof;
  });
}

export function deriveUiPatternLocalIdContinuities(
  candidate, review, priorCandidate, priorReview, verifyRelationship, { verifyReauditVisual, notificationInstances = false } = {},
) {
  validateUiPatternCandidate(candidate);
  validateUiPatternCandidate(priorCandidate);
  validateUiPatternReview(review, candidate);
  validateUiPatternReview(priorReview, priorCandidate);
  if (!candidate.visualManifest || !priorCandidate.visualManifest ||
      candidate.visualManifest.sha256 === priorCandidate.visualManifest.sha256 ||
      review.revision !== priorReview.revision) return [];
  const same = (left, right) => JSON.stringify(canonicalize(left)) === JSON.stringify(canonicalize(right));
  const allIds = (value) => new Set([...value.patterns, ...(value.implementationVariants ?? [])]
    .flatMap((record) => (record.visualEvidence?.assets ?? []).map(({ id }) => id)));
  const previousIds = allIds(priorCandidate);
  const currentIds = allIds(candidate);
  const results = [];
  const approvalScope = ({ description, purpose, whenToUse, whenNotToUse, accessibilityRequirements, runtimeClassificationRequirement }) =>
    ({ description, purpose, whenToUse, whenNotToUse, accessibilityRequirements, runtimeClassificationRequirement });
  for (const [patternId, entry] of Object.entries(review.evidenceReviews ?? {})) {
    const decision = review.decisions[patternId];
    const priorEntry = priorReview.evidenceReviews?.[patternId];
    const pattern = candidate.patterns.find(({ id }) => id === patternId);
    const priorPattern = priorCandidate.patterns.find(({ id }) => id === patternId);
    if (decision?.status !== 'approved' || !same(decision, priorReview.decisions[patternId]) ||
        !priorEntry || !pattern || !priorPattern ||
        pattern.supersededBy || priorPattern.supersededBy ||
        !same(pattern.matcher, priorPattern.matcher) ||
        !same(pattern.supportedStates, priorPattern.supportedStates) ||
        !same(pattern.allowedContexts, priorPattern.allowedContexts) ||
        (verifyReauditVisual && !same(approvalScope(pattern), approvalScope(priorPattern)))) continue;
    const sameEntry = same(entry, priorEntry);
    if (!sameEntry && !notificationInstances) continue;
    const entries = (owner, record) => semanticPatternObservationEntries(owner, record)
      .filter(({ observation }) => !observation.associationDiagnostic)
      .flatMap(({ asset, observation }) => {
        const fields = ['labelledBy', 'describedBy'].filter((key) =>
          typeof asset.source.runtime?.accessibility?.[key] === 'string');
        if (notificationInstances && verifyReauditVisual && !fields.length &&
            asset.source.runtime?.component === 'Notification' && asset.source.semanticSubtype === 'notification-toast') {
          fields.push(NOTIFICATION_INSTANCE_ID);
        }
        if (fields.length !== 1) return [];
        const [field] = fields;
        if (!sameEntry && field !== NOTIFICATION_INSTANCE_ID) return [];
        const key = evidenceContinuityIdentity(asset, observation, field);
        return key ? [{ asset, observation, key: `${field}\n${key}`, field }] : [];
      });
    const prior = entries(priorCandidate, priorPattern);
    const current = entries(candidate, pattern);
    // Include all comparable peers, including ones without a saved
    // disposition. Only after uniqueness is proved may a decision apply.
    const edges = prior.flatMap((left) => current.filter((right) =>
      left.key === right.key && verifyRelationship(left.asset, right.asset, left.field))
      .map((right) => [left, right]));
    for (const [left, right] of edges) {
      const oldId = left.asset.id;
      const newId = right.asset.id;
      const snapshot = entry.snapshot[oldId];
      const override = entry.observationOverrides[oldId];
      const disposition = override ?? entry.variantDefaults[left.observation.implementationVariantId] ?? entry.familyDefault;
      // Another toast in the approved family can already have an unrelated
      // exact identity migration. Authenticate this specific reviewed proof.
      if (left.field === NOTIFICATION_INSTANCE_ID &&
          (!same(snapshot, priorEntry.snapshot[oldId]) ||
            !same(override, priorEntry.observationOverrides[oldId]) ||
            !same(entry.variantDefaults, priorEntry.variantDefaults) || !same(entry.familyDefault, priorEntry.familyDefault) ||
            priorEntry.snapshot[newId] || priorEntry.observationOverrides[newId])) continue;
      if (currentIds.has(oldId) || previousIds.has(newId) || entry.snapshot[newId] ||
          entry.observationOverrides[newId] || disposition?.disposition !== 'correct' ||
          !snapshot || !sameObservationSnapshot(snapshot, observationSnapshotFromObservation(left.observation)) ||
          (override && !sameObservationSnapshot(override.expected, snapshot)) ||
          edges.filter(([from]) => from.asset.id === oldId).length !== 1 ||
          edges.filter(([, to]) => to.asset.id === newId).length !== 1) continue;
      const reaudit = verifyReauditVisual?.(left.asset, right.asset, left.field);
      if (verifyReauditVisual && !reaudit) continue;
      const proof = {
        patternId, fromObservationId: oldId, toObservationId: newId,
        relationship: left.field, reviewCanonicalHash: review.canonicalHash,
        priorManifestSha256: priorCandidate.visualManifest.sha256,
        currentManifestSha256: candidate.visualManifest.sha256,
        priorDomSha256: left.asset.source.domRef.sha256,
        currentDomSha256: right.asset.source.domRef.sha256,
        ...(reaudit ? { reaudit } : {}),
      };
      verifiedContinuities.add(proof);
      results.push(Object.freeze(proof));
    }
  }
  return results.sort((a, b) => a.fromObservationId.localeCompare(b.fromObservationId));
}

// Only rebind freshly checked machine proof to a shadow review which added
// other owner choices. An on-disk receipt can never mint a runtime proof.
export function rebindUiPatternReauditContinuities(candidate, before, after, proofs) {
  const same = (left, right) => JSON.stringify(canonicalize(left)) === JSON.stringify(canonicalize(right));
  return proofs.map(proof => {
    const { patternId, fromObservationId: from, toObservationId: to } = proof;
    const original = before.evidenceReviews[patternId];
    const appended = after.evidenceReviews[patternId];
    if (!verifiedContinuities.has(proof) || !proof.reaudit ||
        proof.reviewCanonicalHash !== before.canonicalHash ||
        proof.currentManifestSha256 !== candidate.visualManifest?.sha256 ||
        !same(before.decisions[patternId], after.decisions[patternId]) ||
        !original?.snapshot[from] || !same(original.snapshot[from], appended?.snapshot[from]) ||
        !same(original.observationOverrides[from], appended.observationOverrides[from]) ||
        !same(original.variantDefaults, appended.variantDefaults) ||
        !same(original.familyDefault, appended.familyDefault) ||
        appended.snapshot[to] || appended.observationOverrides[to]) {
      throw new ReviewError('Automatic evidence carry cannot change a reviewed decision or replace a human choice');
    }
    const rebound = Object.freeze({ ...proof, reviewCanonicalHash: after.canonicalHash });
    verifiedContinuities.add(rebound);
    return rebound;
  });
}

// A legacy observation snapshot names a sighting, not its runtime state.
// Use the original reviewed pack, supplied and verified by the caller.
export function deriveUiPatternProofRetirements(
  candidate, review, priorCandidate, priorReview, verifyAsset,
) {
  validateUiPatternCandidate(candidate);
  validateUiPatternCandidate(priorCandidate);
  validateUiPatternReview(review, candidate);
  validateUiPatternReview(priorReview, priorCandidate);
  const priorManifest = priorCandidate.visualManifest;
  const manifest = candidate.visualManifest;
  if (!priorManifest || !manifest || priorManifest.sha256 === manifest.sha256 ||
      typeof verifyAsset !== 'function') return [];
  const directRefresh =
    review.migration?.fromCandidateCanonicalHash === priorCandidate.canonicalHash &&
    candidate.source?.semanticMigration?.fromCanonicalHash === priorCandidate.canonicalHash;
  const same = (left, right) => JSON.stringify(canonicalize(left)) === JSON.stringify(canonicalize(right));
  // Candidate canonical identity alone does not distinguish every historical
  // evidence attachment. The archived pack must also fit the saved review.
  for (const [patternId, entry] of Object.entries(priorReview.evidenceReviews ?? {})) {
    const pattern = priorCandidate.patterns.find(({ id }) => id === patternId);
    const snapshots = new Map(semanticPatternObservations(priorCandidate, pattern).map(
      (observation) => [observation.assetId, observationSnapshotFromObservation(observation)],
    ));
    if (Object.entries(entry.snapshot).some(([id, snapshot]) => !same(snapshot, snapshots.get(id)))) {
      return [];
    }
  }
  const witnesses = [];
  for (const [patternId, entry] of Object.entries(review.evidenceReviews ?? {})) {
    const old = priorReview.evidenceReviews?.[patternId];
    const oldDecision = priorReview.decisions?.[patternId];
    const previousPattern = priorCandidate.patterns.find(({ id }) => id === patternId);
    const pattern = candidate.patterns.find(({ id }) => id === patternId);
    if (!old || oldDecision?.status !== 'approved' || oldDecision.rationale?.trim() ||
        !previousPattern || !pattern || previousPattern.supersededBy || pattern.supersededBy ||
        !same(previousPattern.matcher, pattern.matcher) ||
        !same(previousPattern.supportedStates, pattern.supportedStates) ||
        !same(oldDecision.allowedContexts, previousPattern.allowedContexts) ||
        !same(oldDecision.allowedContexts, pattern.allowedContexts)) continue;
    const previous = new Map(semanticPatternObservationEntries(priorCandidate, previousPattern)
      .map((item) => [item.observation.assetId, item]));
    const current = semanticPatternObservationEntries(candidate, pattern);
    const byId = new Map(current.map((item) => [item.observation.assetId, item]));
    const oldCorrect = (item) => {
      if (!item || item.observation.evidenceMode !== 'element-observation' ||
          item.observation.associationDiagnostic) return false;
      const { observation } = item;
      const override = old.observationOverrides[observation.assetId];
      const decision = override ?? old.variantDefaults[observation.implementationVariantId] ?? old.familyDefault;
      const snapshot = observationSnapshotFromObservation(observation);
      return same(old.snapshot[observation.assetId] ?? null, snapshot) &&
        (!override || same(override.expected, snapshot)) &&
        decision?.disposition === 'correct' && !decision.rationale?.trim();
    };
    for (const [id, snapshot] of Object.entries(entry.snapshot)) {
      const prior = previous.get(id);
      const stale = byId.get(id);
      if (!oldCorrect(prior) || old.observationOverrides[id] || !stale ||
          !same(old.snapshot[id], snapshot) ||
          !same(snapshot, {
            ...observationSnapshotFromObservation(stale.observation),
            evidenceMode: 'element-observation',
          }) ||
          !same(prior.observation.step, stale.observation.step) ||
          !sameCoverageIntent(prior.asset, stale.asset, same) ||
          !stablePassiveCapture(prior.asset, true) ||
          !stablePassiveCapture(stale.asset) ||
          !['element-mostly-occluded', 'fully-occluded'].includes(uiPatternVisualProof(stale.asset).code) ||
          stale.observation.evidenceMode !== 'checkpoint-context') continue;
      const anchored = directRefresh || review.evidenceRetirementHistory?.some((record) =>
        record.patternId === patternId &&
        record.previous.candidateCanonicalHash === priorCandidate.canonicalHash &&
        record.previous.manifestSha256 === priorManifest.sha256 &&
        record.previous.reviewCanonicalHash === priorReview.canonicalHash &&
        record.previous.imageSha256 === prior.asset.sha256 &&
        record.previous.domSha256 === prior.asset.source.domRef.sha256 &&
        same(record.previous.snapshot, snapshot));
      if (!anchored) continue;
      // Include *all* comparable proofs in the ambiguity check, regardless
      // of disposition. A new sighting or changed state cannot substitute.
      const comparable = current.filter(({ observation, asset }) =>
        observation.evidenceMode === 'element-observation' &&
        sameCoverageIntent(stale.asset, asset, same));
      if (comparable.length !== 1) continue;
      const replacement = comparable[0];
      const oldReplacement = previous.get(replacement.observation.assetId);
      if (!oldCorrect(oldReplacement) || old.observationOverrides[replacement.observation.assetId] ||
          replacement.observation.associationDiagnostic ||
          !same(old.snapshot[replacement.observation.assetId], observationSnapshotFromObservation(replacement.observation)) ||
          !stablePassiveCapture(oldReplacement.asset, true) ||
          !sameCoverageIntent(prior.asset, oldReplacement.asset, same) ||
          !stablePassiveCapture(replacement.asset) ||
          !same(stale.asset.paintAttestation.semanticFacts, replacement.asset.paintAttestation.semanticFacts) ||
          ![prior.asset, oldReplacement.asset].every((asset) => verifyAsset('prior', asset)) ||
          ![stale.asset, replacement.asset].every((asset) => verifyAsset('current', asset))) continue;
      const ref = (asset, observation) => ({
        snapshot: observationSnapshotFromObservation(observation),
        imageSha256: asset.sha256,
        domSha256: asset.source.domRef.sha256,
      });
      witnesses.push({
        patternId,
        reason: 'occluded-capture-covered-by-already-reviewed-proof',
        allowedContexts: structuredClone(oldDecision.allowedContexts),
        previous: {
          ...ref(prior.asset, prior.observation),
          candidateCanonicalHash: priorCandidate.canonicalHash,
          reviewCanonicalHash: priorReview.canonicalHash,
          manifestSha256: priorManifest.sha256,
        },
        current: {
          ...ref(stale.asset, stale.observation),
          candidateCanonicalHash: candidate.canonicalHash,
          manifestSha256: manifest.sha256,
        },
        replacement: ref(replacement.asset, replacement.observation),
      });
    }
  }
  return witnesses;
}

function sameCoverageIntent(left, right, same) {
  const fields = ['useCaseId', 'journeyId', 'variantId', 'route',
    'patternVariantId', 'semanticPatternId', 'elementFingerprint', 'associationMode',
    'interfaceId', 'type', 'executionStatus', 'semanticClassification'];
  return fields.every((key) => typeof left.source[key] === 'string' &&
      left.source[key].trim() && left.source[key] === right.source[key]) &&
    left.source.executionStatus === 'successful' &&
    left.source.semanticClassification === 'classified' &&
    Boolean(left.paintAttestation?.identityHash) &&
    left.paintAttestation.identityHash === right.paintAttestation?.identityHash &&
    typeof left.state === 'string' && left.state === right.state &&
    (left.source.semanticSubtype ?? null) === (right.source.semanticSubtype ?? null) &&
    same(left.source.runtime, right.source.runtime);
}

function stablePassiveCapture(asset, historical = false) {
  const runtime = asset.source.runtime;
  const paint = asset.paintAttestation;
  const facts = paint?.semanticFacts;
  // Cross-checkpoint substitution is presently supported only for passive,
  // native text/heading roles. Interactive states need a stronger contract.
  return Boolean(runtime && /^(?:h[1-6]|p|span)$/.test(runtime.nativeSemantics?.tag ?? '') &&
    (!runtime.role || runtime.role === 'heading') &&
    [runtime.accessibility?.text, runtime.accessibility?.ariaLabel]
      .some((value) => typeof value === 'string' && value.trim()) &&
    runtime.state && ['busy', 'disabled', 'expanded', 'pressed', 'selected']
      .every((key) => runtime.state[key] === false) &&
    asset.source.domRef?.sha256 && paint?.identityStable && paint.geometryStable &&
    !paint.identifyingRegions &&
    ((historical && facts === undefined) ||
      (paint.version === 2 && facts?.button === false && facts.hasPopup === null &&
        facts.interactionStable === true && facts.nodeIdentityHash &&
        facts.interaction === JSON.stringify([false, false, false, null, null, null, null, null, null]))));
}

function reconcileEvidenceObservations(
  candidate,
  review,
  pattern,
  observations,
  witnesses = [],
  continuities = [],
) {
  const evidenceReview = review?.evidenceReviews?.[pattern.id] ?? null;
  const requiresOwnEvidence = isConcreteReviewPattern(candidate, pattern.id);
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
  const related = new Map(continuities.filter((proof) =>
    verifiedContinuities.has(proof) && proof.patternId === pattern.id &&
    proof.reviewCanonicalHash === review?.canonicalHash &&
    proof.currentManifestSha256 === candidate.visualManifest?.sha256 &&
    currentById.has(proof.toObservationId))
    .map((proof) => [proof.toObservationId, proof]));
  const reviewed = observations.map((observation) => {
    const elementProof =
      observation.evidenceMode === 'element-observation';
    const currentSnapshot = observationSnapshotFromObservation(observation);
    const previousSnapshot = snapshot[observation.assetId] ?? null;
    const override = overrides[observation.assetId] ?? null;
    const variantDefault =
      variantDefaults[observation.implementationVariantId] ?? null;
    const continuity = related.get(observation.assetId);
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
    } else if (continuity) {
      decision = continuity.ownerReviewed
        ? override
        : overrides[continuity.fromObservationId] ?? variantDefault ?? familyDefault;
      evidenceStatus = decision.disposition;
      dispositionSource = continuity.ownerReviewed ? 'staged-owner-replacement'
        : continuity.reaudit ? 'verified-reaudit-carry' : 'verified-local-id-continuity';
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
    } else if (!evidenceReview && !requiresOwnEvidence) {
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
      (!observation.quietQualification || (
        observation.quietQualification.status === 'qualified' &&
        (!flagged || (evidenceStatus === 'correct' && dispositionSource === 'observation'))
      )) &&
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
      ...(continuity ? { continuityFrom: continuity.fromObservationId } : {}),
      rationale: decision?.rationale ?? null,
      correctedSemanticPatternId:
        decision?.correctedSemanticPatternId ?? null,
    };
  });
  const retired = coveredProofRetirements(
    evidenceReview,
    review?.decisions?.[pattern.id],
    witnesses.filter(({ patternId, current }) =>
      patternId === pattern.id && current.candidateCanonicalHash === candidate.canonicalHash &&
      current.manifestSha256 === candidate.visualManifest?.sha256),
    (id) => reviewed.some((item) =>
      item.assetId === id && item.evidenceStatus === 'correct' && !item.flagged),
  );
  const retiredIds = new Set(retired.map(({ previous }) => previous.snapshot.observationId));
  const continuousIds = new Set([...related.values()].map(({ fromObservationId }) => fromObservationId));
  const pickerReferences = historicalPickerReferences(candidate, pattern, evidenceReview);
  const historicalPickerIds = new Set(pickerReferences
    .filter(({ historicalSnapshot }) => historicalSnapshot).map(({ observationId }) => observationId));
  const missing = Object.entries(snapshot)
    .filter(
      ([observationId, expected]) =>
        expected.evidenceMode === 'element-observation' &&
        !currentById.has(observationId) &&
        !continuousIds.has(observationId) &&
        !historicalPickerIds.has(observationId) &&
        !retiredIds.has(observationId),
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
    ...(pattern.id === QUIET_BUTTON_PATTERN ? {
      qualificationDiagnostics: reviewed.filter(({ quietQualification }) => quietQualification?.status !== 'qualified').length,
    } : {}),
    ...(retired.length ? { retired: retired.length } : {}),
    flagged: reviewed.filter(({ flagged }) => flagged).length,
  };
  const elementProof = reviewed.filter(
    ({ evidenceMode, effective }) => evidenceMode === 'element-observation' &&
      (pattern.id !== QUIET_BUTTON_PATTERN || effective),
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
      pattern.id !== QUIET_BUTTON_PATTERN &&
      currentVariantIds.has(variantId) &&
      !elementProofVariantIds.has(variantId),
  );
  const proofGapBlocking =
    elementProof.length === 0 ? 1 : evidenceGapVariants.length;
  const blocking =
    reviewed.filter(
      ({ flagged, evidenceStatus, dispositionSource, evidenceMode, quietQualification }) =>
        (!quietQualification || quietQualification.status === 'qualified') && (
          (evidenceMode === 'element-observation' &&
            ['unreviewed', 'not-enough-evidence', 'new', 'conflict'].includes(evidenceStatus)) ||
          (
            flagged &&
            !(evidenceStatus === 'correct' && dispositionSource === 'observation')
          )
        ),
    ).length +
    missing.length +
    missingVariantDefaults.length +
    proofGapBlocking;
  return {
    patternId: pattern.id,
    legacyInherited: !evidenceReview && !requiresOwnEvidence,
    observations: reviewed,
    missing,
    ...(pickerReferences.length ? { pickerReferences } : {}),
    ...(retired.length ? { retired } : {}),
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

export function observationSnapshotFromObservation(observation) {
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

function browserContextObservation(asset, qualifyQuiet, proofOptions) {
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
  const visualProof = uiPatternVisualProof(asset, proofOptions);
  const quietQualification = semanticPatternId === QUIET_BUTTON_PATTERN
    ? (qualifyQuiet ?? unverifiedQuietQualification)(asset, visualProof)
    : null;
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
    ...(source.associationReconciliation ? {
      resolvedImplementationVariantId: source.associationReconciliation.variantId,
    } : {}),
    elementFingerprint: source.elementFingerprint ?? null,
    component: source.runtime?.component ?? null,
    adapter: source.runtime?.adapter ?? null,
    evidenceMode: visualProof.mode,
    ...(quietQualification ? { quietQualification } : {}),
    associationDiagnostic:
      associationDiagnostics.length > 0
        ? associationDiagnostics.join(' ')
        : null,
    ancestry: structuredClone(source.runtime?.ancestry ?? {}),
  };
}

const unverifiedQuietQualification = createUiPatternQuietQualification();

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
    (value.evidenceReviews !== undefined || value.evidenceRetirementHistory !== undefined)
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
  if (value.evidenceRetirementHistory !== undefined) {
    validateEvidenceRetirementHistory(value.evidenceRetirementHistory);
  }
  return value;
}

function validateEvidenceRetirementHistory(history) {
  if (!Array.isArray(history)) throw new ReviewError('UI-pattern retirement history must be an array');
  for (const record of history) {
    if (!record || record.reason !== 'occluded-capture-covered-by-already-reviewed-proof' ||
        typeof record.patternId !== 'string' || !Array.isArray(record.allowedContexts) ||
        record.allowedContexts.some((context) => typeof context !== 'string')) {
      throw new ReviewError('invalid UI-pattern evidence retirement');
    }
    for (const [name, mode] of [
      ['previous', 'element-observation'], ['current', 'checkpoint-context'],
      ['replacement', 'element-observation'],
    ]) {
      const ref = record[name];
      const path = `retirement ${name}`;
      validateObservationSnapshot(ref?.snapshot, `${path}.snapshot`);
      if (ref.snapshot.semanticPatternId !== record.patternId || ref.snapshot.evidenceMode !== mode) {
        throw new ReviewError(`${path} has invalid family or proof mode`);
      }
      validateSha256(ref.imageSha256, `${path} image`);
      validateSha256(`sha256:${ref.domSha256}`, `${path} DOM`);
      if (name !== 'replacement') {
        validateSha256(ref.candidateCanonicalHash, `${path} candidate`);
        validateSha256(ref.manifestSha256, `${path} manifest`);
      }
      if (name === 'previous') validateSha256(ref.reviewCanonicalHash, `${path} review`);
    }
    const stale = record.previous.snapshot;
    if (stale.observationId !== record.current.snapshot.observationId ||
        stale.observationId === record.replacement.snapshot.observationId) {
      throw new ReviewError('invalid observation identity in retirement history');
    }
  }
}

export function validateUiPatternCatalog(value) {
  validateArtifact(
    value,
    UI_PATTERN_CATALOG_KIND,
    [LEGACY_UI_PATTERN_VERSION, UI_PATTERN_VERSION],
  );
  validatePatterns(value.patterns, 'catalog.patterns');
  if (value.patterns.some(isUiPatternPrimitiveReference)) {
    throw new ReviewError('catalog.patterns must not include implementation references');
  }
  if (value.primitiveReferences !== undefined) {
    if (!Array.isArray(value.primitiveReferences) || !value.primitiveReferences.length ||
        !value.primitiveReferences.every(isUiPatternPrimitiveReference)) {
      throw new ReviewError('catalog.primitiveReferences contains a non-reference pattern');
    }
    validatePatterns(value.primitiveReferences, 'catalog.primitiveReferences');
    const referenceIds = new Set(value.primitiveReferences.map(({ id }) => id));
    if (value.patterns.some(({ id }) => referenceIds.has(id))) {
      throw new ReviewError('catalog implementation references cannot also be review patterns');
    }
  }
  if (value.source?.selectPickerReferences !== undefined) {
    validateSelectPickerReferences(value.source.selectPickerReferences, 'catalog.source.selectPickerReferences');
  }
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
      if (asset.source.associationMode === 'runtime-unmapped') {
        throw new ReviewError(`${path} cannot claim unmapped observation ${asset.id} as pattern evidence`);
      }
      if (assetIds.has(asset.id)) {
        throw new ReviewError(
          `UI-pattern visual manifest repeats asset ${asset.id}`,
        );
      }
      assetIds.add(asset.id);
    }
  }
  const unmapped = value.journeyCoverage?.unmappedObservations;
  if (unmapped !== undefined) {
    if (value.version !== UI_PATTERN_VISUAL_MANIFEST_VERSION || !Array.isArray(unmapped)) {
      throw new ReviewError('visual manifest unmappedObservations requires a v2 manifest and an array');
    }
    for (const [index, asset] of unmapped.entries()) {
      validateUnmappedObservation(asset, `visual manifest.journeyCoverage.unmappedObservations[${index}]`);
      if (assetIds.has(asset.id)) throw new ReviewError(`UI-pattern visual manifest repeats asset ${asset.id}`);
      assetIds.add(asset.id);
    }
  }
  return value;
}

function validateUnmappedObservation(asset, path) {
  validateVisualAsset(asset, path);
  const { source } = asset;
  const assetFields = ['id', 'kind', 'path', 'sha256', 'mediaType', 'width', 'height', 'alt', 'state',
    'variantLabel', 'evidenceMode', 'crop', 'focusRect', 'paintAttestation', 'source'];
  const sourceFields = ['type', 'interfaceId', 'executionStatus', 'useCaseId', 'journeyId', 'variantId', 'route',
    'checkpoint', 'step', 'domRef', 'runtime', 'elementFingerprint', 'associationMode', 'associationDiagnostic',
    'patternVariantId', 'semanticPatternId', 'semanticClassification', 'semanticReason', 'semanticSubtype'];
  if (Object.keys(asset).some((key) => !assetFields.includes(key)) ||
      Object.keys(source).some((key) => !sourceFields.includes(key)) ||
      asset.kind !== 'context' || asset.mediaType !== 'image/png' ||
      !asset.evidenceMode || !asset.paintAttestation ||
      (asset.evidenceMode === 'checkpoint-context' && asset.crop !== undefined) ||
      source.type !== UI_PATTERN_CONTEXT_SOURCE_TYPE || source.executionStatus !== 'successful' ||
      source.associationMode !== 'runtime-unmapped' ||
      source.patternVariantId !== null || source.semanticPatternId !== null ||
      source.semanticClassification !== 'unresolved' ||
      typeof source.semanticReason !== 'string' || !source.semanticReason.trim() ||
      typeof source.elementFingerprint !== 'string' || !/^[a-f0-9]{24}$/.test(source.elementFingerprint) ||
      typeof source.route !== 'string' || !source.route.startsWith('/') ||
      typeof source.checkpoint !== 'string' || !source.checkpoint.trim() ||
      typeof source.step !== 'string' || !/^[1-9][0-9]*$/.test(source.step) ||
      typeof source.domRef?.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(source.domRef.sha256) ||
      Object.keys(source.domRef).some((key) => !['path', 'sha256'].includes(key))) {
    throw new ReviewError(`${path} must be an unassigned executed Browser observation`);
  }
  validateRepositoryPath(source.domRef.path, `${path}.source.domRef.path`);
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
    if (pattern.primitiveReference !== undefined &&
        (!isUiPatternPrimitiveReference(pattern) || pattern.matcher.kind !== 'semantic-pattern' ||
          pattern.category !== (pattern.primitiveReference === 'text-component' ? 'typography' : 'spacing-layout') ||
          pattern.supersededBy)) {
      throw new ReviewError(`${path} has an invalid implementation reference`);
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

export function* uiPatternEvidenceApprovalReconciliations(candidate, review, witnesses = [], continuities = [], qualifyQuiet) {
  validateUiPatternReview(review, candidate);
  for (const [patternId, decision] of Object.entries(
    review.decisions ?? {},
  )) {
    if (decision.status !== 'approved' || uiPatternReviewHistory(candidate, patternId) ||
        (!review.evidenceReviews?.[patternId] && !isConcreteReviewPattern(candidate, patternId) && patternId !== QUIET_BUTTON_PATTERN)) {
      continue;
    }
    const pattern = candidate.patterns.find(
      ({ id }) => id === patternId,
    );
    if (isUiPatternPrimitiveReference(pattern)) continue;
    yield reconcileEvidenceObservations(
      candidate,
      review,
      pattern,
      semanticPatternObservations(candidate, pattern, qualifyQuiet),
      witnesses,
      continuities,
    );
  }
}

export function assertUiPatternEvidenceApprovals(candidate, review, witnesses = [], continuities = [], qualifyQuiet) {
  return assertUiPatternApprovalReconciliations(
    uiPatternEvidenceApprovalReconciliations(candidate, review, witnesses, continuities, qualifyQuiet),
  );
}

export function assertUiPatternApprovalReconciliations(reconciliations) {
  const retirements = [];
  for (const reconciliation of reconciliations) {
    if (reconciliation.blocking > 0) {
      throw new ReviewError(
        `UI-pattern ${reconciliation.patternId} approval has ${reconciliation.blocking} unresolved, insufficient, conflicting, flagged, new, or missing evidence item(s)`,
      );
    }
    retirements.push(...(reconciliation.retired ?? []));
  }
  return retirements;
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
  if (reference.stackCompositionVersion !== undefined && reference.stackCompositionVersion !== 1) {
    throw new ReviewError(`${path}.stackCompositionVersion is unsupported`);
  }
  if (reference.inlineLayoutProofVersion !== undefined && reference.inlineLayoutProofVersion !== 1) {
    throw new ReviewError(`${path}.inlineLayoutProofVersion is unsupported`);
  }
  if (reference.textEntryProofVersion !== undefined && reference.textEntryProofVersion !== 1) {
    throw new ReviewError(`${path}.textEntryProofVersion is unsupported`);
  }
  if (reference.tabPatternModelVersion !== undefined && reference.tabPatternModelVersion !== 1) {
    throw new ReviewError(`${path}.tabPatternModelVersion is unsupported`);
  }
  if (reference.inlinePatternModelVersion !== undefined && reference.inlinePatternModelVersion !== 1) {
    throw new ReviewError(`${path}.inlinePatternModelVersion is unsupported`);
  }
  const annotations = reference.inlineCommandObservations;
  if (reference.inlinePatternModelVersion === 1
    ? !Array.isArray(annotations) || annotations.some((value, i) =>
        typeof value !== 'string' || !/^[a-z0-9]+(?:[._-][a-z0-9]+)*@[a-f0-9]{64}$/.test(value) ||
        !value.endsWith(`@${reference.sha256.slice(7)}`) || (i > 0 && value <= annotations[i - 1]))
    : annotations !== undefined) {
    throw new ReviewError(`${path} has invalid or unbound Inline command annotations`);
  }
  if (reference.textEntryModelVersion !== undefined && reference.textEntryModelVersion !== 1) {
    throw new ReviewError(`${path}.textEntryModelVersion is unsupported`);
  }
  if (reference.textEntrySearchObservations !== undefined &&
      (reference.textEntryModelVersion !== 1 || !Array.isArray(reference.textEntrySearchObservations) ||
        reference.textEntrySearchObservations.some((entry) => typeof entry !== 'string' ||
          !boundObservation.test(entry) || !entry.endsWith(`@${reference.sha256.slice(7)}`)) ||
        new Set(reference.textEntrySearchObservations).size !== reference.textEntrySearchObservations.length)) {
    throw new ReviewError(`${path}.textEntrySearchObservations must bind unique observations to the exact manifest`);
  }
  if (reference.badgeVariantLinkVersion !== undefined && reference.badgeVariantLinkVersion !== 1) {
    throw new ReviewError(`${path}.badgeVariantLinkVersion is unsupported`);
  }
  if (reference.badgeSourceVariants !== undefined &&
      (reference.badgeVariantLinkVersion !== 1 || !Array.isArray(reference.badgeSourceVariants) ||
        reference.badgeSourceVariants.some((entry) => parseBadgeSourceVariant(entry)?.sha256 !== reference.sha256) ||
        new Set(reference.badgeSourceVariants.map((entry) => parseBadgeSourceVariant(entry).id)).size !== reference.badgeSourceVariants.length)) {
    throw new ReviewError(`${path}.badgeSourceVariants must bind unique observations to the exact manifest`);
  }
  const popup = reference.popupPurposeObservations;
  if (reference.fieldHelpModelVersion !== undefined && reference.fieldHelpModelVersion !== 1) {
    throw new ReviewError(`${path}.fieldHelpModelVersion is unsupported`);
  }
  if (popup !== undefined && (!Array.isArray(popup) || !popup.length ||
      popup.some((entry, i) => parsePopupPurposeBinding(entry)?.sha256 !== reference.sha256 ||
        (i > 0 && entry <= popup[i - 1])) ||
      new Set(popup.map((entry) => parsePopupPurposeBinding(entry).id)).size !== popup.length)) {
    throw new ReviewError(`${path}.popupPurposeObservations must bind unique purposes to the exact manifest`);
  }
  if (reference.selectPickerReferences !== undefined) {
    validateSelectPickerReferences(reference.selectPickerReferences, `${path}.selectPickerReferences`, reference.sha256);
  }
}

function validateSelectPickerReferences(refs, path, manifestSha256) {
  const observationId = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
  const unique = new Set();
  if (!Array.isArray(refs) || !refs.length) throw new ReviewError(`${path} needs bound references`);
  for (const ref of refs) {
    if (typeof ref?.triggerId !== 'string' || typeof ref.fieldId !== 'string' ||
        !observationId.test(ref.triggerId) || !observationId.test(ref.fieldId) ||
        ref.triggerId === ref.fieldId || unique.has(ref.triggerId) ||
        typeof ref.occurrenceId !== 'string' || !/^component:[\w.]+:[^\r\n]+:\d+:\d+$/.test(ref.occurrenceId) ||
        (manifestSha256 && ref.manifestSha256 !== manifestSha256) ||
        !Array.isArray(ref.sourceFiles) || !ref.sourceFiles.length) {
      throw new ReviewError(`${path} has an invalid or unbound picker reference`);
    }
    validateSha256(ref.manifestSha256, `${path}.manifestSha256`);
    unique.add(ref.triggerId);
    const files = new Set();
    for (const item of ref.sourceFiles) {
      const { path: file, sha256: digest } = item ?? {};
      validateRepositoryPath(file, `${path} source path`);
      validateSha256(digest, `${path} source SHA-256`);
      if (files.has(file)) throw new ReviewError(`${path} repeats a source file`);
      files.add(file);
    }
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
  // sha256 already recursively canonicalizes JSON objects.
  return `sha256:${sha256(content)}`;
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
