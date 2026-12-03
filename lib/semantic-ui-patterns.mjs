import { canonicalize } from './run-contract.mjs';

export const ACTION_BUTTON_PROFILE = 'action-buttons-v1';
export const DESIGN_SYSTEM_PROFILE = 'design-system-v1';

const COMMON_STATES = Object.freeze([
  'normal',
  'hover',
  'keyboard-focus',
  'disabled',
  'loading',
]);

const ACTION_SPECS = Object.freeze([
  {
    key: 'primary-action',
    name: 'Primary button',
    description:
      'Starts or confirms the main task in a view with the strongest visual emphasis.',
    purpose: 'Make the single most important available action easy to find.',
    whenToUse: [
      'For the main submit, create, continue, or confirm action in a view.',
      'When one action should clearly lead the surrounding choices.',
    ],
    whenNotToUse: [
      'For destructive work, navigation, or repeated row-level commands.',
      'For multiple actions that would compete as equally primary.',
    ],
    canonicalImplementation: {
      component: 'Button',
      props: { color: 'blue', variant: 'filled' },
      visualStyle:
        'Filled product-primary blue text button with the strongest emphasis',
    },
    densityModifiers: ['standard', 'compact'],
    supportedStates: [...COMMON_STATES, 'responsive'],
    accessibilityRequirements: [
      'Use a specific visible label that describes the result.',
      'Preserve keyboard focus visibility and expose loading and disabled state.',
      'Do not use color or position as the only indication of priority.',
    ],
    allowedContexts: ['Forms', 'Dialogs', 'Page-level task headers'],
    migrationOrder: 1,
  },
  {
    key: 'secondary-action',
    name: 'Secondary button',
    description:
      'Offers an important alternative action without competing with the main task.',
    purpose: 'Keep supporting actions clear while preserving one primary path.',
    whenToUse: [
      'For cancel, back, or a meaningful alternative beside a primary button.',
      'For standalone actions that need a visible boundary but not filled emphasis.',
    ],
    whenNotToUse: [
      'For the main action when a primary button is warranted.',
      'For lightweight actions embedded directly in content.',
    ],
    canonicalImplementation: {
      component: 'Button',
      props: { variant: 'default' },
      visualStyle: 'Neutral bordered text button',
    },
    densityModifiers: ['standard', 'compact'],
    supportedStates: [...COMMON_STATES, 'responsive'],
    accessibilityRequirements: [
      'Use a visible action label.',
      'Preserve keyboard focus visibility and expose loading and disabled state.',
    ],
    allowedContexts: ['Forms', 'Dialogs', 'Page and section actions'],
    migrationOrder: 2,
  },
  {
    key: 'quiet-action',
    name: 'Quiet button',
    description:
      'Provides a low-emphasis standalone action that should remain visible without drawing focus.',
    purpose: 'Keep optional or supporting work available without crowding stronger actions.',
    whenToUse: [
      'For optional supporting actions that still benefit from a button shape.',
      'When a secondary button would be visually too prominent.',
    ],
    whenNotToUse: [
      'For an action embedded in a sentence, field, or compact content row.',
      'For the main action or destructive confirmation.',
    ],
    canonicalImplementation: {
      component: 'Button',
      props: { variant: 'light' },
      visualStyle: 'Light tinted text button',
    },
    densityModifiers: ['standard', 'compact'],
    supportedStates: [...COMMON_STATES, 'responsive'],
    accessibilityRequirements: [
      'Maintain sufficient text and focus contrast at low visual emphasis.',
      'Use a visible label that remains understandable outside surrounding color.',
    ],
    allowedContexts: ['Secondary panels', 'Optional form actions', 'Supporting page actions'],
    migrationOrder: 4,
  },
  {
    key: 'inline-action',
    name: 'Inline action',
    description:
      'Places a lightweight text action directly beside the content it affects.',
    purpose: 'Make a local action available without introducing a separate button block.',
    whenToUse: [
      'For edit, remove, retry, or reveal actions embedded in nearby content.',
      'When the action scope is obvious from the adjacent text or value.',
    ],
    whenNotToUse: [
      'For a standalone low-emphasis action; use a quiet button instead.',
      'For a primary task, destructive confirmation, or icon-only command.',
    ],
    canonicalImplementation: {
      component: 'Button',
      props: { variant: 'subtle' },
      visualStyle: 'Subtle text-like button',
    },
    densityModifiers: ['standard', 'compact', 'dense-row'],
    supportedStates: [...COMMON_STATES, 'responsive'],
    accessibilityRequirements: [
      'Keep the interactive target and keyboard focus visible even when the resting style is minimal.',
      'Use a label that identifies the local action and its target.',
    ],
    allowedContexts: ['Field help', 'Content rows', 'Local status and setting actions'],
    migrationOrder: 5,
  },
  {
    key: 'compact-choice-option',
    name: 'Choice button',
    description:
      'Selects one option in a compact choice group and visibly communicates the current selection.',
    purpose: 'Support fast switching among a small set of mutually related choices.',
    whenToUse: [
      'For a small, clearly labeled set of compact options.',
      'When selected and unselected states remain visible together.',
    ],
    whenNotToUse: [
      'For independent commands that happen to sit next to each other.',
      'For a large option set that needs radio, select, or searchable choice behavior.',
    ],
    canonicalImplementation: {
      component: 'Button',
      props: { size: 'compact-sm', variant: 'subtle-or-light' },
      visualStyle: 'Compact choice with a distinct selected state',
    },
    densityModifiers: ['compact'],
    supportedStates: [...COMMON_STATES, 'selected', 'responsive'],
    accessibilityRequirements: [
      'Expose the selected state programmatically, such as with aria-pressed or the owning selection pattern.',
      'Give the choice group and every option an accessible name.',
      'Do not rely on color alone to communicate selection.',
    ],
    allowedContexts: ['Compact option groups', 'View and mode selectors'],
    migrationOrder: 6,
  },
  {
    key: 'destructive-action',
    name: 'Destructive button',
    description:
      'Starts or confirms an action that removes data, access, configuration, or another difficult-to-reverse resource.',
    purpose:
      'Separate a lower-emphasis destructive trigger from the final consequential confirmation.',
    whenToUse: [
      'Use a subtle or light red text Button to open a destructive flow without presenting the irreversible step as already final.',
      'Use a filled red text Button only for the final confirmation, after the affected object and consequence are explicit.',
      'Name the final action and object, for example “Delete storage class”; keep Cancel as the secondary action.',
    ],
    whenNotToUse: [
      'For warnings, risk navigation, status, or non-destructive actions merely associated with red.',
      'For a final destructive action represented only by an icon, a generic “Confirm” label, or color without consequence wording.',
      'For an icon-only row command without source review of its intent, accessible name, and confirmation flow.',
    ],
    canonicalImplementation: {
      component: 'Button',
      props: { color: 'red' },
      visualStyle:
        'Red text Buttons with lower emphasis at the trigger and filled emphasis at final confirmation',
      roles: [
        {
          key: 'trigger',
          label: 'Destructive trigger',
          props: { color: 'red', variant: 'subtle' },
          exampleLabel: 'Remove monitor',
          guidance:
            'Opens or stages the destructive flow; it does not perform the final irreversible action.',
        },
        {
          key: 'final-confirmation',
          label: 'Final destructive confirmation',
          props: { color: 'red', variant: 'filled' },
          exampleLabel: 'Delete storage class',
          guidance:
            'Performs the named consequence after explicit confirmation; pair it with a secondary Cancel button.',
        },
      ],
    },
    densityModifiers: ['standard', 'compact', 'dense-row'],
    supportedStates: [...COMMON_STATES, 'responsive'],
    accessibilityRequirements: [
      'The final text Button must name the destructive action and affected object clearly.',
      'Do not rely on red alone; wording and surrounding confirmation must communicate consequence.',
      'Keep Cancel visually secondary and available before the final action runs.',
      'Expose loading and disabled state during destructive work.',
    ],
    allowedContexts: ['Destructive confirmations', 'Explicit remove and archive actions'],
    migrationOrder: 10,
  },
  {
    key: 'toolbar-icon-action',
    name: 'Toolbar icon button',
    description:
      'Runs a familiar page or list command from a toolbar, such as refresh.',
    purpose: 'Keep repeated toolbar commands compact and consistently placed.',
    whenToUse: [
      'For familiar commands in a page, list, or section toolbar.',
      'When an accessible name or adjacent tooltip makes the icon meaning explicit.',
    ],
    whenNotToUse: [
      'For an action tied to one row, field, or inline value.',
      'For an unfamiliar action that needs a visible text label.',
    ],
    canonicalImplementation: {
      component: 'ActionIcon',
      props: { size: 'md', variant: 'default' },
      visualStyle: 'Standard neutral toolbar icon button',
    },
    densityModifiers: ['standard'],
    supportedStates: [...COMMON_STATES, 'responsive'],
    accessibilityRequirements: [
      'Provide an accessible name and a visible tooltip where icon meaning is not universal.',
      'Preserve keyboard focus visibility and an adequate target size.',
    ],
    allowedContexts: ['Page toolbars', 'List headers', 'Section toolbars'],
    migrationOrder: 3,
  },
  {
    key: 'dense-row-icon-action',
    name: 'Row action button',
    description:
      'Applies an icon command to one row or entity in a dense list or table.',
    purpose: 'Keep repeated entity actions compact while preserving clear row scope.',
    whenToUse: [
      'For edit, inspect, or another entity-scoped command in a dense row.',
      'When row context and an accessible name identify the affected entity.',
    ],
    whenNotToUse: [
      'For page-level toolbar commands or controls embedded in prose.',
      'For destructive icon actions until their intent and confirmation behavior are reviewed.',
    ],
    canonicalImplementation: {
      component: 'ActionIcon',
      props: { size: 'sm', variant: 'outline' },
      visualStyle: 'Small outlined icon button in a dense row',
    },
    densityModifiers: ['dense-row'],
    supportedStates: [...COMMON_STATES, 'responsive'],
    accessibilityRequirements: [
      'Include the action and entity in the accessible name.',
      'Maintain a usable target and visible keyboard focus in dense layouts.',
    ],
    allowedContexts: ['Table rows', 'Entity cards', 'Dense repeated lists'],
    migrationOrder: 7,
  },
  {
    key: 'inline-utility-icon-action',
    name: 'Inline utility button',
    description:
      'Runs a small contextual utility beside a field, value, or compact content group.',
    purpose: 'Offer a local icon-only utility without implying page-level toolbar scope.',
    whenToUse: [
      'For reorder, copy, reveal, or similar utilities beside the content they affect.',
      'When the local context plus accessible name makes the action unambiguous.',
    ],
    whenNotToUse: [
      'For toolbar commands, persistent panel modes, or unlabeled unfamiliar icons.',
      'For transparent extra-small icons unless a later review explicitly permits them.',
    ],
    canonicalImplementation: {
      component: 'ActionIcon',
      props: { variant: 'subtle' },
      visualStyle: 'Subtle contextual icon button',
    },
    densityModifiers: ['standard', 'compact', 'dense-row'],
    supportedStates: [...COMMON_STATES, 'responsive'],
    accessibilityRequirements: [
      'Provide an accessible name specific to the utility and target.',
      'Preserve visible focus and a usable target despite the low-emphasis resting style.',
    ],
    allowedContexts: ['Fields', 'Compact editors', 'Inline value and ordering controls'],
    migrationOrder: 8,
  },
  {
    key: 'persistent-icon-toggle',
    name: 'Panel toggle',
    description:
      'Keeps a panel or mode available and visibly communicates whether it is open or active.',
    purpose: 'Provide a persistent, recognizable control for opening, closing, or changing a panel mode.',
    whenToUse: [
      'For persistent panel visibility or mode controls.',
      'When selected and unselected visual states represent the same control.',
    ],
    whenNotToUse: [
      'For one-shot commands or transient inline utilities.',
      'When state cannot be communicated programmatically and visually.',
    ],
    canonicalImplementation: {
      component: 'ActionIcon',
      props: { size: 'lg', variant: 'light-or-filled' },
      visualStyle: 'Large icon toggle with distinct inactive and active states',
    },
    densityModifiers: ['standard'],
    supportedStates: [...COMMON_STATES, 'selected', 'responsive'],
    accessibilityRequirements: [
      'Expose state with aria-pressed, aria-expanded, or the applicable controlled-panel relationship.',
      'Provide an accessible name that remains accurate as state changes.',
      'Do not rely on fill color alone to communicate active state.',
    ],
    allowedContexts: ['Persistent side panels', 'Docked or floating panel modes'],
    migrationOrder: 9,
  },
]);

const DESIGN_SYSTEM_SPECS = Object.freeze([
  {
    key: 'text-treatment',
    family: 'typography',
    category: 'typography',
    components: ['Text'],
    name: 'Text treatment',
    description:
      'Uses the product component system for body, supporting, status, and compact interface text.',
    purpose:
      'Keep product text on a reviewable theme-backed primitive while preserving contextual hierarchy.',
    whenToUse: [
      'For product copy, labels, supporting descriptions, status text, and compact data values.',
      'When text needs theme-backed size, weight, color, alignment, or line-height treatment.',
    ],
    whenNotToUse: [
      'For document headings that establish hierarchy; use the heading pattern.',
      'As evidence of a product font family: font tokens and theme defaults require separate discovery.',
    ],
    canonicalImplementation: {
      component: 'Text',
      props: {},
      visualStyle:
        'Theme-backed product text with source variants for hierarchy and emphasis',
    },
    densityModifiers: ['standard', 'compact'],
    supportedStates: ['normal', 'responsive'],
    accessibilityRequirements: [
      'Preserve semantic structure instead of choosing text appearance alone.',
      'Maintain readable contrast, line length, and zoom behavior.',
    ],
    allowedContexts: ['Product copy', 'Labels and descriptions', 'Status and data values'],
    migrationOrder: 20,
  },
  {
    key: 'heading-hierarchy',
    family: 'typography',
    category: 'typography',
    components: ['Title'],
    name: 'Heading hierarchy',
    description:
      'Uses the product heading primitive to establish page and section hierarchy.',
    purpose:
      'Make information structure visually and programmatically understandable.',
    whenToUse: [
      'For page, panel, and section headings whose level reflects document structure.',
      'When heading appearance should remain aligned with product theme defaults.',
    ],
    whenNotToUse: [
      'For text that is merely large or bold but does not introduce a section.',
      'As evidence of a custom font system; theme and font-token discovery is separate.',
    ],
    canonicalImplementation: {
      component: 'Title',
      props: { order: 'source-defined' },
      visualStyle: 'Theme-backed heading with a source-appropriate semantic level',
    },
    densityModifiers: ['standard'],
    supportedStates: ['normal', 'responsive'],
    accessibilityRequirements: [
      'Choose heading order from document structure, not visual size alone.',
      'Do not skip levels solely to obtain a preferred appearance.',
    ],
    allowedContexts: ['Pages', 'Panels', 'Sections and dialogs'],
    migrationOrder: 21,
  },
  {
    key: 'data-table',
    family: 'data-display',
    category: 'data-display',
    components: ['Table'],
    name: 'Data table',
    description:
      'Presents structured records in a product-themed table with source-backed density and emphasis variants.',
    purpose:
      'Keep comparable data, headers, rows, and interaction affordances visually consistent.',
    whenToUse: [
      'For structured records whose columns need direct comparison.',
      'When row density, striping, borders, hover treatment, or sticky headings support scanning.',
    ],
    whenNotToUse: [
      'For layout-only grids or small key-value groups without tabular relationships.',
      'When a narrow viewport cannot preserve understandable headers and cell relationships.',
    ],
    canonicalImplementation: {
      component: 'Table',
      props: {},
      visualStyle:
        'Product-themed structured data table; source variants retain density and row treatments',
    },
    densityModifiers: ['standard', 'compact'],
    supportedStates: ['normal', 'hover', 'keyboard-focus', 'responsive', 'loading', 'empty'],
    accessibilityRequirements: [
      'Preserve programmatic header and cell relationships.',
      'Keep sorting, selection, and row actions keyboard accessible and explicitly labelled.',
      'Provide understandable loading, empty, and overflow behavior.',
    ],
    allowedContexts: ['Inventory', 'Administration lists', 'Comparable structured records'],
    migrationOrder: 30,
  },
  {
    key: 'application-navigation',
    family: 'navigation',
    category: 'navigation',
    components: ['NavLink'],
    name: 'Application navigation',
    description:
      'Provides a theme-backed navigation item with explicit current and interactive states.',
    purpose:
      'Make product destinations, hierarchy, and current location consistent and understandable.',
    whenToUse: [
      'For persistent application or section navigation backed by the configured navigation component.',
    ],
    whenNotToUse: [
      'For commands that do not change destination.',
      'When only route metadata exists without source-backed visual implementation evidence.',
    ],
    canonicalImplementation: {
      component: 'NavLink',
      props: {},
      visualStyle: 'Theme-backed navigation item with current, hover, and focus states',
    },
    densityModifiers: ['standard', 'compact'],
    supportedStates: ['normal', 'hover', 'keyboard-focus', 'active', 'disabled', 'responsive'],
    accessibilityRequirements: [
      'Expose the current destination programmatically.',
      'Preserve visible keyboard focus and a specific accessible destination name.',
    ],
    allowedContexts: ['Application navigation', 'Section navigation'],
    migrationOrder: 10,
  },
]);

export function semanticPatternId(key) {
  return `ui-pattern.semantic.${key}`;
}

export function semanticPatternProfile(config) {
  const profile = config?.patterns?.semantic?.profile;
  return [ACTION_BUTTON_PROFILE, DESIGN_SYSTEM_PROFILE].includes(profile)
    ? profile
    : null;
}

export function createSemanticActionPatterns(
  implementationVariants,
  { profile = ACTION_BUTTON_PROFILE } = {},
) {
  const specs = profile === DESIGN_SYSTEM_PROFILE
    ? [
        ...ACTION_SPECS,
        ...DESIGN_SYSTEM_SPECS.filter((spec) =>
          implementationVariants.some((variant) =>
            spec.components.includes(variant.matcher.component),
          ),
        ),
      ]
    : ACTION_SPECS;
  const assignments = new Map(
    specs.map(({ key }) => [semanticPatternId(key), []]),
  );
  const unresolved = [];
  const allResults = [];
  const variants = implementationVariants.map((variant) => {
    const membershipResults = variant.usages.memberships.map((membership) =>
      classifyMembership(variant, membership, profile),
    );
    allResults.push(
      ...membershipResults.map((result) => ({
        ...result,
        component: variant.matcher.component,
        implementationVariantId: variant.id,
      })),
    );
    for (const result of membershipResults) {
      if (result.semanticId && assignments.has(result.semanticId)) {
        assignments.get(result.semanticId).push({
          ...locationOf(result.membership),
          occurrenceId: result.membership.occurrenceId,
          implementationVariantId: variant.id,
          confidence: result.confidence,
          classification: result.classification,
          sourceReviewRequired: result.sourceReviewRequired,
          reason: result.reason,
        });
      }
      if (result.unresolved) {
        unresolved.push({
          implementationVariantId: variant.id,
          occurrenceId: result.membership.occurrenceId,
          ...locationOf(result.membership),
          reason: result.reason,
          candidateSemanticIds: result.candidateSemanticIds,
          evidence: structuredClone(result.membership.evidence ?? {}),
        });
      }
    }
    const semanticEvidence = summarizeVariantEvidence(
      variant,
      membershipResults,
    );
    return {
      ...variant,
      patternType: 'implementation-variant',
      semanticEvidence,
    };
  });

  const redEvidence = redOccurrenceEvidence(allResults);
  const patterns = specs.map((spec) =>
    semanticPattern(
      spec,
      assignments.get(semanticPatternId(spec.key)),
      variants,
      unresolved,
      redEvidence,
      profile,
    ),
  );
  const total = variants.reduce(
    (sum, variant) => sum + variant.usages.count,
    0,
  );
  const occurrenceIds = new Set(
    variants.flatMap((variant) =>
      variant.usages.memberships.map(({ occurrenceId }) => occurrenceId),
    ),
  );
  const classified = [...assignments.values()].reduce(
    (sum, memberships) => sum + memberships.length,
    0,
  );
  return {
    patterns,
    implementationVariants: variants,
    unresolvedOccurrenceGroups: groupUnresolved(unresolved),
    redOccurrenceEvidence: redEvidence,
    semanticCoverage: semanticCoverage(patterns, implementationVariants, profile),
    membershipAccounting: {
      rawMatcherMemberships: total,
      uniqueSourceOccurrences: occurrenceIds.size,
      duplicateConditionalMemberships: total - occurrenceIds.size,
      classifiedSemanticMemberships: classified,
      unresolvedMemberships: unresolved.length,
      accountedMemberships: classified + unresolved.length,
      complete: classified + unresolved.length === total,
      note:
        'Conditional literal branches can contribute more than one raw matcher membership at one source occurrence; those duplicates are retained and disclosed.',
    },
  };
}

export function hydrateSemanticVisualEvidence(patterns, variants) {
  const byId = new Map(variants.map((variant) => [variant.id, variant]));
  return patterns.map((pattern) => {
    if (
      pattern.patternType !== 'semantic-pattern' &&
      pattern.patternType !== 'semantic-control'
    ) {
      return pattern;
    }
    if ((pattern.visualEvidence?.assets ?? []).length > 0) {
      return pattern;
    }
    const canonical = pattern.canonicalImplementation;
    const source = pattern.implementationVariants.find(
      ({ relationship }) => relationship === 'canonical',
    ) ?? pattern.implementationVariants.find(
      ({ relationship }) => relationship === 'merge',
    );
    const evidence = source
      ? byId.get(source.patternId)?.visualEvidence
      : null;
    if (!evidence) {
      return {
        ...pattern,
        visualEvidence: {
          status: 'unavailable',
          reason:
            'No product-themed implementation specimen is available for the proposed canonical implementation.',
          contextReason: null,
          assets: [],
        },
      };
    }
    return {
      ...pattern,
      visualEvidence: {
        ...structuredClone(evidence),
        status:
          evidence.status === 'unavailable' ? 'unavailable' : 'partial',
        reason:
          evidence.status === 'unavailable'
            ? evidence.reason
            : `Candidate visual assembled from ${canonical.component} implementation evidence; semantic intent still requires review.`,
        assets: evidence.assets.map((asset) => ({
          ...structuredClone(asset),
          id: `semantic-${pattern.matcher.key}-${asset.id}`,
          alt: `${pattern.name}: ${asset.state} candidate specimen. ${asset.alt}`,
          variantLabel: pattern.name,
          source: {
            ...structuredClone(asset.source),
            semanticCandidate: pattern.id,
            implementationVariantId: source.patternId,
          },
        })),
      },
    };
  });
}

function semanticCoverage(patterns, implementationVariants, profile) {
  const families = [
    {
      id: 'actions',
      label: 'Actions',
      components: ['Button', 'ActionIcon'],
      gap:
        'No configured Button or ActionIcon source evidence was discovered.',
      limitation:
        'Semantic intent can remain unresolved even when component styling is known.',
    },
    {
      id: 'navigation',
      label: 'Navigation',
      components: ['NavLink'],
      gap:
        'No configured navigation-component source evidence was discovered. Route/workflow metadata alone is not visual-pattern evidence, and native element/CSS navigation is outside the current component matcher.',
      limitation:
        'A generic native-navigation and CSS evidence adapter is needed before custom navigation treatments can become approvable candidates.',
    },
    {
      id: 'typography',
      label: 'Typography',
      components: ['Text', 'Title'],
      gap:
        'No configured Text or Title component source evidence was discovered.',
      limitation:
        'Component usage supports text and heading candidates, but theme tokens and font-family assets are not scanned; this is not evidence of a complete font system.',
    },
    {
      id: 'data-display',
      label: 'Data display',
      components: ['Table'],
      gap:
        'No configured Table component source evidence was discovered.',
      limitation:
        'The candidate covers source-backed table structure and treatment variants, not every chart, list, grid, loading, or empty-state family.',
    },
  ];
  return {
    profile,
    semantics:
      'Candidate counts describe semantic approvable patterns. Component/property matcher records are subordinate implementation evidence and never increase the semantic pattern count.',
    families: families
      .filter(({ id }) => profile === DESIGN_SYSTEM_PROFILE || id === 'actions')
      .map((family) => {
        const familyPatterns = patterns.filter(
          ({ patternFamily }) => patternFamily === family.id,
        );
        const variants = implementationVariants.filter(({ matcher }) =>
          family.components.includes(matcher.component),
        );
        return {
          id: family.id,
          label: family.label,
          status: familyPatterns.length ? 'discovered' : 'evidence-gap',
          candidateCount: familyPatterns.length,
          implementationVariantCount: variants.length,
          sourceMemberships: variants.reduce(
            (sum, variant) => sum + variant.usages.count,
            0,
          ),
          gap: familyPatterns.length ? null : family.gap,
          limitation: family.limitation,
        };
      }),
  };
}

function semanticPattern(
  spec,
  memberships,
  variants,
  unresolved,
  redEvidence,
  profile,
) {
  const id = semanticPatternId(spec.key);
  const related = variants
    .map((variant) => variantRelationship(spec.key, variant, profile))
    .filter(Boolean)
    .sort((left, right) =>
      relationshipOrder(left.relationship) -
        relationshipOrder(right.relationship) ||
      left.patternId.localeCompare(right.patternId),
    );
  const locations = memberships
    .map(locationOf)
    .sort(compareLocation);
  const provisional = memberships.filter(
    ({ classification }) => classification === 'proposed',
  ).length;
  const unresolvedForPattern = unresolved.filter(({ candidateSemanticIds }) =>
    candidateSemanticIds.includes(id),
  );
  return {
    id,
    patternType: 'semantic-pattern',
    patternFamily: spec.family ?? 'actions',
    name: spec.name,
    description: spec.description,
    purpose: spec.purpose,
    whenToUse: [...spec.whenToUse],
    whenNotToUse: [...spec.whenNotToUse],
    category: spec.category ?? 'controls-components',
    matcher: { kind: 'semantic-pattern', key: spec.key },
    canonicalImplementation: structuredClone(spec.canonicalImplementation),
    densityModifiers: [...spec.densityModifiers],
    supportedStates: [...spec.supportedStates],
    accessibilityRequirements: [...spec.accessibilityRequirements],
    allowedContexts: [...spec.allowedContexts],
    sourceEvidence: {
      implementationVariantCount: related.length,
      rawMatcherMemberships: related.reduce(
        (sum, relationship) => sum + relationship.membershipCount,
        0,
      ),
      classifiedMemberships: memberships.length,
      provisionalMemberships: provisional,
      unresolvedRelatedMemberships: unresolvedForPattern.length,
      examples: memberships.slice(0, 8).map((membership) => ({
        ...locationOf(membership),
        implementationVariantId: membership.implementationVariantId,
        confidence: membership.confidence,
      })),
      ...(spec.key === 'destructive-action'
        ? { literalRedOccurrences: structuredClone(redEvidence) }
        : {}),
    },
    implementationVariants: related,
    migrationRecommendation: {
      order: spec.migrationOrder,
      proposal:
        'Review intent first, then migrate evidence-backed occurrences in this order; do not activate enforcement or rewrite baselines as part of this candidate.',
      dispositionCounts: countBy(related, ({ proposedDisposition }) =>
        proposedDisposition,
      ),
    },
    confidence: confidenceFor(memberships, unresolvedForPattern),
    unresolvedDecisions: unresolvedDecisions(
      spec.key,
      provisional,
      unresolvedForPattern.length,
      related,
    ),
    usages: {
      count: locations.length,
      locations,
      examples: locations.slice(0, 8),
      memberships: memberships.map((membership) => structuredClone(membership)),
    },
    status: 'candidate',
    rationale: null,
    provenance: {
      type: 'semantic-candidate-recommendation',
      profile,
      baselineLimit: 0,
      policyApproved: false,
    },
  };
}

function classifyMembership(variant, membership, profile = ACTION_BUTTON_PROFILE) {
  const component = variant.matcher.component;
  const props = variant.matcher.props;
  const evidence = membership.evidence?.props ?? {};
  const colorEvidence = evidence.color ?? [];
  const matcherColor = props.color;
  const red =
    matcherColor === 'red' ||
    (matcherColor === undefined &&
      colorEvidence.length === 1 &&
      colorEvidence[0] === 'red');
  const ambiguousRed =
    (matcherColor === 'dynamic' && colorEvidence.includes('red')) ||
    (matcherColor === undefined &&
      colorEvidence.includes('red') &&
      !red);
  const semanticText = [
    ...(membership.evidence?.text ?? []),
    ...(evidence['aria-label'] ?? []),
    ...(evidence['aria-description'] ?? []),
    ...(evidence.title ?? []),
    ...(evidence.id ?? []),
    ...(evidence.onClick ?? []),
  ];
  const destructiveIntent = semanticText.some((value) =>
    /\b(?:archive|clear|delete|destroy|disable|discard|remove|revoke|terminate|unassign)\b/i.test(
      value,
    ),
  );
  const navigation =
    (evidence.component ?? []).some((value) =>
      /(?:^|:)Link$|^(?:a|anchor)$/i.test(value),
    ) ||
    (evidence.href ?? []).length > 0 ||
    (evidence.to ?? []).length > 0;
  const base = {
    membership,
    semanticId: null,
    classification: 'proposed',
    confidence: 'medium',
    sourceReviewRequired: false,
    unresolved: false,
    candidateSemanticIds: [],
    reason: '',
    literalRed: red,
    semanticText,
  };
  if (component === 'Button') {
    const byVariant = buttonSemantic(props);
    if (ambiguousRed) {
      return unresolvedResult(
        base,
        'Color can resolve to red and another value; source review must distinguish destructive from non-destructive intent.',
        compact([semanticPatternId('destructive-action'), byVariant]),
      );
    }
    if (red && navigation) {
      return unresolvedResult(
        base,
        'A red Button also exposes navigation evidence; red navigation must not be classified as destructive without source review.',
        compact([semanticPatternId('destructive-action'), byVariant]),
      );
    }
    if (red && destructiveIntent) {
      return assignedResult(
        base,
        'destructive-action',
        'high',
        'Literal color="red" and explicit action wording support a high-confidence destructive text Button classification; review still distinguishes trigger from final confirmation.',
      );
    }
    if (red) {
      return unresolvedResult(
        base,
        'Literal color="red" is present, but source wording does not establish a destructive consequence; risk navigation and status controls must not be silently classified as Destructive.',
        compact([semanticPatternId('destructive-action'), byVariant]),
      );
    }
    if (destructiveIntent) {
      return unresolvedResult(
        base,
        'Source wording indicates a destructive action, but the implementation does not provide literal red treatment; review its role and migration separately.',
        compact([semanticPatternId('destructive-action'), byVariant]),
      );
    }
    if (
      matcherColor !== undefined &&
      matcherColor !== 'blue' &&
      matcherColor !== 'dynamic'
    ) {
      return unresolvedResult(
        base,
        `Literal color="${matcherColor}" changes the semantic treatment; source review must confirm the intended non-destructive pattern.`,
        compact([byVariant]),
      );
    }
    if (matcherColor === 'dynamic') {
      return unresolvedResult(
        base,
        'Dynamic Button color remains unknown and cannot establish a semantic action pattern.',
        compact([semanticPatternId('destructive-action'), byVariant]),
      );
    }
    if (!props.variant) {
      return unresolvedResult(
        base,
        'Implicit/default or size-only Button usage does not establish primary versus secondary intent.',
        [
          semanticPatternId('primary-action'),
          semanticPatternId('secondary-action'),
        ],
      );
    }
    if (
      props.size === 'compact-sm' &&
      ['subtle', 'light'].includes(props.variant)
    ) {
      return assignedResult(
        base,
        'compact-choice-option',
        'medium',
        'Compact-sm subtle/light styling is proposed as choice-state evidence, but each occurrence needs source review for actual selection behavior.',
        true,
      );
    }
    if (byVariant) {
      return assignedResult(
        base,
        byVariant.slice('ui-pattern.semantic.'.length),
        'high',
        'Explicit Button variant supplies deterministic implementation evidence for this candidate; it does not approve intent.',
      );
    }
    return unresolvedResult(
      base,
      'This Button matcher has no evidence-backed semantic recommendation.',
      [],
    );
  }
  if (component === 'ActionIcon') {
    const labels = evidence['aria-label'] ?? [];
    if (red || ambiguousRed) {
      return unresolvedResult(
        base,
        'Red icon-only actions can be destructive row actions or inline utilities; color alone is insufficient to classify intent.',
        compact([
          semanticPatternId('destructive-action'),
          props.variant === 'outline'
            ? semanticPatternId('dense-row-icon-action')
            : semanticPatternId('inline-utility-icon-action'),
        ]),
      );
    }
    if (
      props.size === 'lg' &&
      ['light', 'filled'].includes(props.variant)
    ) {
      return assignedResult(
        base,
        'persistent-icon-toggle',
        'high',
        'Large light/filled icon states provide evidence for the proposed panel toggle.',
      );
    }
    if (
      labels.some((label) => /\b(?:dock|float|panel)\b/i.test(label))
    ) {
      return assignedResult(
        base,
        'persistent-icon-toggle',
        'medium',
        'The accessible label describes persistent panel behavior; source review should confirm state semantics.',
        true,
      );
    }
    if (props.variant === 'default' && !props.size) {
      return assignedResult(
        base,
        'toolbar-icon-action',
        'high',
        'Default-size default-variant ActionIcon evidence matches the toolbar proposal.',
      );
    }
    if (props.variant === 'outline' && props.size === 'sm') {
      return assignedResult(
        base,
        'dense-row-icon-action',
        'medium',
        'Small outlined icons are proposed as row actions, but the raw matcher also appears outside dense entity rows.',
        true,
      );
    }
    if (props.variant === 'subtle') {
      return assignedResult(
        base,
        'inline-utility-icon-action',
        'medium',
        'Subtle ActionIcon usage is proposed as an inline utility; toolbar, panel, and destructive intent still require source review.',
        true,
      );
    }
    if (props.variant === 'transparent' && props.size === 'xs') {
      return unresolvedResult(
        base,
        'Transparent extra-small ActionIcon is proposed for future prohibition, but remains an unreviewed candidate implementation.',
        [semanticPatternId('inline-utility-icon-action')],
      );
    }
  }
  if (profile === DESIGN_SYSTEM_PROFILE) {
    const designSystemKey = {
      Text: 'text-treatment',
      Title: 'heading-hierarchy',
      Table: 'data-table',
      NavLink: 'application-navigation',
    }[component];
    if (designSystemKey) {
      return assignedResult(
        base,
        designSystemKey,
        'high',
        `${component} component identity supplies stable source evidence for this semantic family; its visual variants remain subordinate implementation evidence.`,
      );
    }
  }
  return unresolvedResult(
    base,
    'No semantic action recommendation applies to this matcher membership.',
    [],
  );
}

function buttonSemantic(props) {
  return {
    filled: semanticPatternId('primary-action'),
    default: semanticPatternId('secondary-action'),
    light: semanticPatternId('quiet-action'),
    subtle: semanticPatternId('inline-action'),
  }[props.variant] ?? null;
}

function assignedResult(
  base,
  key,
  confidence,
  reason,
  sourceReviewRequired = false,
) {
  return {
    ...base,
    semanticId: semanticPatternId(key),
    classification: sourceReviewRequired ? 'proposed' : 'evidence-backed',
    confidence,
    sourceReviewRequired,
    candidateSemanticIds: [semanticPatternId(key)],
    reason,
  };
}

function unresolvedResult(base, reason, candidateSemanticIds) {
  return {
    ...base,
    unresolved: true,
    classification: 'unresolved',
    confidence: 'low',
    sourceReviewRequired: true,
    candidateSemanticIds,
    reason,
  };
}

function redOccurrenceEvidence(results) {
  const literal = results.filter(({ literalRed }) => literalRed);
  const unresolved = literal.filter(({ unresolved: value }) => value);
  const unique = new Set(
    literal.map(({ membership }) => membership.occurrenceId),
  );
  const unresolvedUnique = new Set(
    unresolved.map(({ membership }) => membership.occurrenceId),
  );
  const byComponent = Object.fromEntries(
    ['Button', 'ActionIcon'].map((component) => {
      const componentLiteral = literal.filter(
        (result) => result.component === component,
      );
      const componentUnresolved = componentLiteral.filter(
        ({ unresolved: value }) => value,
      );
      return [
        component,
        {
          literalRedMemberships: componentLiteral.length,
          uniqueLiteralRedOccurrences: new Set(
            componentLiteral.map(({ membership }) => membership.occurrenceId),
          ).size,
          classifiedDestructiveMemberships: componentLiteral.filter(
            ({ semanticId }) =>
              semanticId === semanticPatternId('destructive-action'),
          ).length,
          unresolvedRedMemberships: componentUnresolved.length,
          uniqueUnresolvedRedOccurrences: new Set(
            componentUnresolved.map(
              ({ membership }) => membership.occurrenceId,
            ),
          ).size,
        },
      ];
    }),
  );
  const seenExamples = new Set();
  const examples = unresolved
    .filter(({ membership }) => {
      if (seenExamples.has(membership.occurrenceId)) return false;
      seenExamples.add(membership.occurrenceId);
      return true;
    })
    .slice(0, 8)
    .map((result) => ({
      occurrenceId: result.membership.occurrenceId,
      implementationVariantId: result.implementationVariantId,
      ...locationOf(result.membership),
      sourceText: [...result.semanticText],
      reason: result.reason,
    }));
  return {
    literalRedMemberships: literal.length,
    uniqueLiteralRedOccurrences: unique.size,
    classifiedDestructiveMemberships: literal.filter(
      ({ semanticId }) =>
        semanticId === semanticPatternId('destructive-action'),
    ).length,
    unresolvedRedMemberships: unresolved.length,
    uniqueUnresolvedRedOccurrences: unresolvedUnique.size,
    byComponent,
    examples,
    warning:
      'Red is review evidence, not destructive intent. Risk navigation, status, and icon-only controls remain unresolved unless source semantics establish the action.',
  };
}

function summarizeVariantEvidence(variant, results) {
  const semanticCounts = countBy(
    results.filter(({ semanticId }) => semanticId),
    ({ semanticId }) => semanticId,
  );
  const proposed = results.filter(
    ({ classification }) => classification === 'proposed',
  ).length;
  const unresolved = results.filter((result) => result.unresolved).length;
  return {
    semanticMemberships: semanticCounts,
    evidenceBackedMemberships:
      results.length - proposed - unresolved,
    proposedMemberships: proposed,
    unresolvedMemberships: unresolved,
    mixedIntent:
      Object.keys(semanticCounts).length > 1 ||
      (Object.keys(semanticCounts).length > 0 && unresolved > 0),
    note:
      unresolved || proposed
        ? 'Matcher shape is implementation evidence, not proof that every occurrence has the same intent.'
        : 'Every current membership has the same evidence-backed candidate mapping; review is still required.',
  };
}

function variantRelationship(key, variant, profile) {
  const id = semanticPatternId(key);
  const classified =
    variant.semanticEvidence.semanticMemberships[id] ?? 0;
  const unresolvedCandidate = variant.usages.memberships.filter((membership) => {
    const result = classifyMembership(variant, membership, profile);
    return result.unresolved && result.candidateSemanticIds.includes(id);
  }).length;
  if (!classified && !unresolvedCandidate) return null;
  const transparent =
    variant.matcher.component === 'ActionIcon' &&
    variant.matcher.props.size === 'xs' &&
    variant.matcher.props.variant === 'transparent';
  const canonical = canonicalVariant(key, variant);
  const relationship = canonical
    ? 'canonical'
    : transparent
      ? 'prohibit-later'
      : unresolvedCandidate && !classified
        ? 'source-review'
        : 'merge';
  return {
    patternId: variant.id,
    rawName: variant.name,
    membershipCount: variant.usages.count,
    classifiedMemberships: classified,
    unresolvedMemberships: unresolvedCandidate,
    relationship,
    proposedDisposition:
      relationship === 'prohibit-later'
        ? 'prohibit later'
        : relationship === 'source-review'
          ? 'review occurrence intent'
          : relationship === 'canonical'
            ? 'keep as canonical'
            : 'merge after review',
    visualDifference: implementationDifference(variant),
    recommendation:
      relationship === 'prohibit-later'
        ? 'Proposal only: prohibit this implementation after explicit review; it remains candidate now.'
        : relationship === 'source-review'
          ? 'Inspect source intent before assigning or migrating these occurrences.'
          : relationship === 'canonical'
            ? 'Proposed canonical implementation; no policy is active until saved approval.'
            : 'Migrate evidence-backed occurrences after semantic intent is reviewed.',
  };
}

function canonicalVariant(key, variant) {
  const { component, props } = variant.matcher;
  return {
    'primary-action':
      component === 'Button' &&
      props.variant === 'filled' &&
      [undefined, 'blue'].includes(props.color) &&
      props.size === undefined,
    'secondary-action':
      component === 'Button' &&
      props.variant === 'default' &&
      props.size === undefined,
    'quiet-action':
      component === 'Button' &&
      props.variant === 'light' &&
      props.size === undefined,
    'inline-action':
      component === 'Button' &&
      props.variant === 'subtle' &&
      props.size === undefined,
    'compact-choice-option':
      component === 'Button' &&
      props.size === 'compact-sm' &&
      props.variant === 'subtle',
    'destructive-action':
      component === 'Button' &&
      props.color === 'red' &&
      [undefined, 'filled', 'light', 'subtle'].includes(props.variant) &&
      props.size === undefined,
    'toolbar-icon-action':
      component === 'ActionIcon' &&
      props.variant === 'default' &&
      props.size === undefined,
    'dense-row-icon-action':
      component === 'ActionIcon' &&
      props.variant === 'outline' &&
      props.size === 'sm',
    'inline-utility-icon-action':
      component === 'ActionIcon' &&
      props.variant === 'subtle' &&
      props.size === undefined,
    'persistent-icon-toggle':
      component === 'ActionIcon' &&
      props.size === 'lg' &&
      ['light', 'filled'].includes(props.variant),
    'text-treatment':
      component === 'Text' && Object.keys(props).length === 0,
    'heading-hierarchy': component === 'Title',
    'data-table': component === 'Table',
    'application-navigation': component === 'NavLink',
  }[key] ?? false;
}

function implementationDifference(variant) {
  const props = Object.entries(variant.matcher.props)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, value]) => `${name}=${value}`)
    .join(', ');
  return props
    ? `${variant.matcher.component} implementation differs by ${props}.`
    : `${variant.matcher.component} relies on component defaults.`;
}

function confidenceFor(memberships, unresolved) {
  if (!memberships.length) {
    return {
      level: 'low',
      rationale:
        'The canonical recommendation is defined, but no current occurrence was classified to it.',
    };
  }
  const provisional = memberships.filter(
    ({ classification }) => classification === 'proposed',
  ).length;
  return {
    level:
      unresolved.length || provisional === memberships.length
        ? 'medium'
        : provisional
          ? 'medium-high'
          : 'high',
    rationale:
      `${memberships.length} occurrence membership(s) support this candidate; ` +
      `${provisional} are provisional and ${unresolved.length} related membership(s) remain unresolved.`,
  };
}

function unresolvedDecisions(key, provisional, unresolved, related) {
  const decisions = [];
  if (provisional) {
    decisions.push(
      `Confirm the intent of ${provisional} provisionally classified occurrence membership(s) from source context.`,
    );
  }
  if (unresolved) {
    decisions.push(
      `Resolve ${unresolved} ambiguous related occurrence membership(s) before migration or policy approval.`,
    );
  }
  if (key === 'compact-choice-option') {
    decisions.push(
      'Confirm selected-state behavior and programmatic selection semantics for each proposed choice group.',
    );
  }
  if (key === 'destructive-action') {
    decisions.push(
      'Confirm that red occurrences are consequential actions rather than navigation, warning, or status.',
      'Decide how destructive icon-only actions relate to the canonical text button.',
    );
  }
  if (key === 'inline-utility-icon-action' && related.some(
    ({ relationship }) => relationship === 'prohibit-later',
  )) {
    decisions.push(
      'Decide whether to prohibit the transparent extra-small icon implementation in a later reviewed policy.',
    );
  }
  return decisions;
}

function groupUnresolved(unresolved) {
  const groups = new Map();
  for (const entry of unresolved) {
    const key = canonicalize({
      implementationVariantId: entry.implementationVariantId,
      reason: entry.reason,
      candidateSemanticIds: entry.candidateSemanticIds,
    });
    const serialized = JSON.stringify(key);
    const group = groups.get(serialized) ?? {
      id: `unresolved.${entry.implementationVariantId.split('.').at(-1)}.${groups.size + 1}`,
      implementationVariantId: entry.implementationVariantId,
      reason: entry.reason,
      candidateSemanticIds: [...entry.candidateSemanticIds],
      memberships: [],
    };
    group.memberships.push({
      occurrenceId: entry.occurrenceId,
      ...locationOf(entry),
      evidence: structuredClone(entry.evidence),
    });
    groups.set(serialized, group);
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      count: group.memberships.length,
      memberships: group.memberships.sort(compareLocation),
    }))
    .sort((left, right) =>
      left.implementationVariantId.localeCompare(
        right.implementationVariantId,
      ) || left.reason.localeCompare(right.reason),
    );
}

function relationshipOrder(value) {
  return {
    canonical: 0,
    merge: 1,
    'source-review': 2,
    'prohibit-later': 3,
  }[value] ?? 9;
}

function countBy(items, select) {
  const counts = {};
  for (const item of items) {
    const key = select(item);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

function compact(values) {
  return [...new Set(values.filter(Boolean))];
}

function locationOf(value) {
  return { file: value.file, line: value.line, column: value.column };
}

function compareLocation(left, right) {
  return (
    left.file.localeCompare(right.file) ||
    left.line - right.line ||
    left.column - right.column
  );
}
