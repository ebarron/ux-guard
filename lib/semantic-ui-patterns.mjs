import { canonicalize } from './run-contract.mjs';
import {
  assessRuntimeTableCompositeProof,
  classifyRuntimeTableAsset,
} from './table-evidence.mjs';
import { classifyRuntimeDividerAsset } from './divider-evidence.mjs';
import {
  assessRuntimeStackComposition,
  INLINE_ACTION,
  INLINE_ACTION_REVIEW_VARIANTS,
  TAB_REVIEW_VARIANTS,
  TABS_PATTERN,
} from './pattern-review-diagnostics.mjs';
import { attr } from './ui-pattern-captured-dom.mjs';
import { TEXT_ENTRY_IDS, TEXT_ENTRY_PATTERN } from './text-entry-evidence.mjs';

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
    reviewPresentation: inlineActionReviewPresentation,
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
    components: ['Table', 'NativeTable', 'InventoryTable'],
    name: 'Data table',
    description:
      'Legacy compatibility family that combined flat, grouped-header, sectioned-body, and expandable table structures.',
    purpose:
      'Preserve prior owner decisions for explicit reconciliation without transferring them to structurally distinct replacements.',
    whenToUse: [
      'Only to inspect a saved decision made before runtime Table evidence was split by DOM structure.',
    ],
    whenNotToUse: [
      'For a new decision or runtime classification; use one of the replacement Table families.',
    ],
    canonicalImplementation: {
      component: 'Table',
      props: {},
      visualStyle:
        'Superseded broad family; no canonical implementation remains approvable',
    },
    densityModifiers: ['source-defined'],
    supportedStates: ['legacy-review'],
    accessibilityRequirements: [
      'Do not infer header hierarchy, body grouping, or expansion behavior from component identity or screenshot appearance.',
    ],
    allowedContexts: ['Saved-review reconciliation only'],
    migrationOrder: 30,
    supersededBy: [
      'flat-data-table',
      'grouped-column-header-table',
      'sectioned-body-table',
      'expandable-detail-table',
      'grouped-column-header-sectioned-body-table',
      'grouped-column-header-expandable-detail-table',
      'sectioned-body-expandable-detail-table',
      'grouped-column-header-sectioned-body-expandable-detail-table',
    ],
    supersessionReason:
      'Flat records, hierarchical column headers, sectioned body groups, and expandable detail rows impose different structural and accessibility requirements.',
    supersessionUnresolvedReason:
      'Runtime Table structure must be established from the observed hash-bound DOM snapshot; static source identity and screenshot appearance remain unresolved.',
  },
  {
    key: 'flat-data-table',
    family: 'data-display',
    category: 'data-display',
    components: ['Table', 'NativeTable', 'InventoryTable'],
    name: 'Standard data table',
    description:
      'Presents comparable records with one column-header row and an unsectioned row body.',
    purpose:
      'Keep straightforward row-and-column relationships explicit without implying grouped headers, body sections, or expandable detail.',
    whenToUse: [
      'For runtime-observed tables with one column-header row and a flat record body.',
      'When sorting or row actions remain subordinate traits of an otherwise flat table structure.',
    ],
    whenNotToUse: [
      'For multi-row or spanning column-header hierarchies.',
      'For body section headings, multiple row groups, or expandable detail rows.',
    ],
    canonicalImplementation: {
      component: 'Table',
      props: {},
      visualStyle:
        'Product-themed flat data table with one explicit column-header row',
    },
    densityModifiers: ['standard', 'compact'],
    supportedStates: ['normal', 'hover', 'keyboard-focus', 'responsive', 'loading', 'empty'],
    accessibilityRequirements: [
      'Associate every data cell with the correct column header.',
      'Expose sorting state and label row actions without weakening cell relationships.',
      'Provide understandable loading, empty, and overflow behavior.',
    ],
    allowedContexts: ['Inventory', 'Administration lists', 'Comparable structured records'],
    migrationOrder: 31,
    runtimeContextOnly: true,
    legacyRuntimeSubtypes: ['flat-data-table'],
  },
  {
    key: 'grouped-column-header-table',
    family: 'data-display',
    category: 'data-display',
    components: ['Table', 'NativeTable', 'InventoryTable'],
    name: 'Grouped column-header table',
    description:
      'Presents a hierarchical column model using multiple header rows or spanning column-group headings.',
    purpose:
      'Keep parent and child column relationships understandable in dense comparative data.',
    whenToUse: [
      'For runtime-observed tables with multiple thead rows, colspan or rowspan header hierarchy, or colgroup scope.',
      'When grouped headings communicate a real parent-child relationship among columns.',
    ],
    whenNotToUse: [
      'For a single flat column-header row.',
      'For section labels inside the table body or expandable detail rows.',
    ],
    canonicalImplementation: {
      component: 'Table',
      props: {},
      visualStyle:
        'Hierarchical table header with explicit grouped and leaf column relationships',
    },
    densityModifiers: ['standard', 'compact'],
    supportedStates: ['normal', 'hover', 'keyboard-focus', 'responsive', 'loading', 'empty'],
    accessibilityRequirements: [
      'Use programmatic scope or header associations for every grouped and leaf heading.',
      'Preserve understandable reading order when headers span rows or columns.',
      'Expose sortable leaf headings without making group headings ambiguous.',
    ],
    allowedContexts: ['Comparative reports', 'Metric matrices', 'Dense grouped datasets'],
    migrationOrder: 32,
    runtimeContextOnly: true,
    legacyRuntimeSubtypes: ['grouped-column-header-table'],
  },
  {
    key: 'sectioned-body-table',
    family: 'data-display',
    category: 'data-display',
    components: ['Table', 'NativeTable', 'InventoryTable'],
    name: 'Sectioned body table',
    description:
      'Groups body rows under explicit section headings or distinct semantic row groups.',
    purpose:
      'Make related record sections understandable without presenting section labels as ordinary data rows.',
    whenToUse: [
      'For runtime-observed tables with row-group headings, body header rows, or multiple non-empty tbody groups.',
      'When section membership is part of how records are understood.',
    ],
    whenNotToUse: [
      'For an unsectioned flat record body.',
      'For hierarchy expressed only through grouped column headings or expandable detail.',
    ],
    canonicalImplementation: {
      component: 'Table',
      props: {},
      visualStyle:
        'Table body with explicit section headings and semantic row-group relationships',
    },
    densityModifiers: ['standard', 'compact'],
    supportedStates: ['normal', 'hover', 'keyboard-focus', 'responsive', 'loading', 'empty'],
    accessibilityRequirements: [
      'Expose section headings and row-group relationships programmatically.',
      'Keep column-header associations valid across every body section.',
      'Do not rely on spacing, fill, or a spanning cell alone to communicate section membership.',
    ],
    allowedContexts: ['Grouped inventories', 'Sectioned reports', 'Categorized records'],
    migrationOrder: 33,
    runtimeContextOnly: true,
    legacyRuntimeSubtypes: ['sectioned-body-table'],
  },
  {
    key: 'expandable-detail-table',
    family: 'data-display',
    category: 'data-display',
    components: ['Table', 'NativeTable', 'InventoryTable'],
    name: 'Expandable detail table',
    description:
      'Reveals or hides row-associated detail while preserving the owning record and expansion state; its nested disclosure remains a separately reviewable control.',
    purpose:
      'Keep optional record detail available without losing row identity or keyboard state.',
    whenToUse: [
      'For runtime-observed tables whose body rows or controls expose expansion state or associated detail rows.',
    ],
    whenNotToUse: [
      'For ordinary row actions that navigate or edit without expanding table detail.',
      'When the DOM does not establish expansion behavior.',
    ],
    canonicalImplementation: {
      component: 'Table',
      props: {},
      visualStyle:
        'Data table with explicit row expansion controls and associated detail content',
    },
    densityModifiers: ['standard', 'compact'],
    supportedStates: ['collapsed', 'expanded', 'keyboard-focus', 'responsive', 'loading'],
    accessibilityRequirements: [
      'Expose expanded state and the controlled detail relationship programmatically.',
      'Keep expansion controls keyboard accessible and specifically labelled.',
      'Preserve column and row context for expanded detail content.',
      'Capture each disclosure control separately; a Table container crop is not atomic control proof.',
    ],
    allowedContexts: ['Record drill-down tables', 'Inline detail inventories'],
    migrationOrder: 34,
    runtimeContextOnly: true,
    legacyRuntimeSubtypes: ['expandable-detail-table'],
  },
  tableCombinationSpec({
    key: 'grouped-column-header-sectioned-body-table',
    name: 'Grouped-header, sectioned-body table',
    description:
      'Combines hierarchical column headings with explicit body sections or row groups.',
    traits: ['grouped column-header', 'sectioned body'],
    migrationOrder: 35,
  }),
  tableCombinationSpec({
    key: 'grouped-column-header-expandable-detail-table',
    name: 'Grouped-header, expandable-detail table',
    description:
      'Combines hierarchical column headings with row-associated expandable detail.',
    traits: ['grouped column-header', 'expandable detail'],
    migrationOrder: 36,
  }),
  tableCombinationSpec({
    key: 'sectioned-body-expandable-detail-table',
    name: 'Sectioned-body, expandable-detail table',
    description:
      'Combines explicit body sections or row groups with row-associated expandable detail.',
    traits: ['sectioned body', 'expandable detail'],
    migrationOrder: 37,
  }),
  tableCombinationSpec({
    key:
      'grouped-column-header-sectioned-body-expandable-detail-table',
    name: 'Grouped-header, sectioned-body, expandable-detail table',
    description:
      'Combines hierarchical column headings, explicit body sections, and row-associated expandable detail.',
    traits: [
      'grouped column-header',
      'sectioned body',
      'expandable detail',
    ],
    migrationOrder: 38,
  }),
  {
    key: 'application-navigation',
    family: 'navigation',
    category: 'navigation',
    components: ['NavLink', 'NativeLink', 'NativeNavigation'],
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
  ...[
    {
      key: 'theme-font-treatment',
      family: 'typography',
      category: 'typography',
      components: ['ThemeFontToken'],
      name: 'Theme font treatment',
      description:
        'Records an explicit source-backed theme or CSS font-family treatment without inferring one from component frequency.',
    },
    {
      key: 'report-data-menu',
      family: 'data-display',
      category: 'data-display',
      components: ['ReportMenu', 'Menu'],
      name: 'Report and data menu',
      description:
        'Groups source-backed report or export commands associated with structured data.',
    },
    {
      key: 'empty-data-state',
      family: 'data-display',
      category: 'data-display',
      components: ['EmptyState'],
      name: 'Empty data state',
      description:
        'Explains that a data region has no current records and preserves an appropriate next action.',
    },
    {
      key: 'tabs-navigation',
      family: 'navigation',
      category: 'navigation',
      components: ['Tabs'],
      name: 'Tab navigation',
      description:
        'Switches among peer sections while preserving the current tab state.',
      reviewPresentation: tabReviewPresentation,
    },
    {
      key: 'pagination-navigation',
      family: 'navigation',
      category: 'navigation',
      components: ['Pagination'],
      name: 'Pagination navigation',
      description:
        'Moves through bounded pages of data with an explicit current page.',
    },
    {
      key: 'stepper-navigation',
      family: 'navigation',
      category: 'navigation',
      components: ['Stepper'],
      name: 'Stepper navigation',
      description:
        'Communicates ordered workflow progress and the current step.',
    },
    {
      key: 'text-entry-field',
      family: 'inputs-forms',
      category: 'interaction',
      components: ['TextInput', 'Textarea', 'NativeInput', 'NativeTextarea'],
      name: 'Text entry field',
      description:
        'Collects free-form text with a programmatic label and validation state.',
    },
    {
      key: 'number-entry-field',
      family: 'inputs-forms',
      category: 'interaction',
      components: ['NumberInput'],
      name: 'Number entry field',
      description:
        'Collects constrained numeric values with units and bounds where applicable.',
    },
    {
      key: 'password-entry-field',
      family: 'inputs-forms',
      category: 'interaction',
      components: ['PasswordInput'],
      name: 'Password entry field',
      description:
        'Collects obscured credentials with an accessible reveal control.',
    },
    {
      key: 'select-field',
      family: 'inputs-forms',
      category: 'interaction',
      components: ['Select', 'NativeSelect'],
      name: 'Select field',
      description:
        'Selects one value from a bounded option set.',
    },
    {
      key: 'multi-select-field',
      family: 'inputs-forms',
      category: 'interaction',
      components: ['MultiSelect'],
      name: 'Multi-select field',
      description:
        'Selects multiple values from a searchable bounded option set.',
    },
    {
      key: 'boolean-choice-field',
      family: 'inputs-forms',
      category: 'interaction',
      components: ['Checkbox', 'Radio', 'Switch'],
      name: 'Boolean and single-choice field',
      description:
        'Legacy compatibility family that combined checkbox selection, immediate switches, and mutually exclusive radio choices.',
      purpose:
        'Preserve prior owner decisions for explicit reconciliation without transferring them to behaviorally distinct replacements.',
      whenToUse: [
        'Only to inspect a saved decision made before Boolean controls were split by behavior and interaction commitment.',
      ],
      whenNotToUse: [
        'For a new decision or runtime classification; use one of the replacement families.',
      ],
      canonicalImplementation: {
        component: 'Checkbox, Switch, or Radio',
        props: {},
        visualStyle:
          'Superseded broad family; no canonical implementation remains approvable',
      },
      densityModifiers: ['source-defined'],
      supportedStates: ['legacy-review'],
      accessibilityRequirements: [
        'Do not infer checkbox, switch, or radio behavior from visual shape alone.',
      ],
      allowedContexts: ['Saved-review reconciliation only'],
      migrationOrder: 48,
      supersededBy: [
        'checkbox-selection',
        'switch-toggle',
        'radio-choice-group',
      ],
      supersessionReason:
        'Checkboxes stage independent form selections, switches change an immediate binary state, and radio groups choose one mutually exclusive option.',
      supersessionUnresolvedReason:
        'The superseded Boolean family lacks a consistent normalized Checkbox, Switch, or Radio identity; retain this observation as unresolved until component identity, role, or native input semantics establish the behavior.',
    },
    {
      key: 'checkbox-selection',
      family: 'inputs-forms',
      category: 'interaction',
      components: ['Checkbox'],
      name: 'Checkbox selection',
      description:
        'Stages an independent checked selection, commonly committed with its containing form or task.',
      purpose:
        'Represent an independently selectable value without implying immediate settings activation or mutual exclusion.',
      whenToUse: [
        'For an independently checked form option or a set of options where more than one may be selected.',
        'When the checked value is commonly reviewed or committed with the surrounding form or task.',
      ],
      whenNotToUse: [
        'For an immediate on/off setting whose change takes effect when toggled.',
        'For choosing exactly one option from a mutually exclusive group.',
      ],
      canonicalImplementation: {
        component: 'Checkbox',
        props: {},
        visualStyle:
          'Native or component checkbox semantics with a persistent accessible label',
      },
      densityModifiers: ['standard', 'compact'],
      supportedStates: ['unchecked', 'checked', 'indeterminate', 'disabled'],
      accessibilityRequirements: [
        'Expose checkbox semantics and checked state programmatically.',
        'Provide a persistent accessible label and group related options when needed.',
        'Do not rely on square visual treatment alone to establish checkbox behavior.',
      ],
      allowedContexts: ['Forms', 'Task configuration', 'Multi-select option sets'],
      migrationOrder: 49,
      legacyRuntimeIdentities: {
        components: ['Checkbox'],
        roles: ['checkbox'],
        nativeTypes: ['checkbox'],
      },
    },
    {
      key: 'switch-toggle',
      family: 'inputs-forms',
      category: 'interaction',
      components: ['Switch'],
      name: 'Switch or toggle',
      description:
        'Changes an immediate binary on/off state when the control is toggled.',
      purpose:
        'Make an immediately effective binary setting and its current state explicit.',
      whenToUse: [
        'For a binary setting whose state changes immediately when toggled.',
        'When the owner can understand the resulting on/off state without a separate form commit.',
      ],
      whenNotToUse: [
        'For a value staged for later form submission.',
        'For choosing one option from a mutually exclusive set.',
      ],
      canonicalImplementation: {
        component: 'Switch',
        props: {},
        visualStyle:
          'Switch semantics with an explicit on/off state and persistent accessible label',
      },
      densityModifiers: ['standard', 'compact'],
      supportedStates: ['off', 'on', 'disabled'],
      accessibilityRequirements: [
        'Expose switch semantics and checked state programmatically.',
        'Announce the resulting state without relying on track or thumb position.',
        'Do not infer immediate activation from a pill-shaped visual treatment alone.',
      ],
      allowedContexts: ['Settings', 'Immediate feature controls', 'Binary state panels'],
      migrationOrder: 50,
      legacyRuntimeIdentities: {
        components: ['Switch'],
        roles: ['switch'],
      },
    },
    {
      key: 'radio-choice-group',
      family: 'inputs-forms',
      category: 'interaction',
      components: ['Radio'],
      name: 'Radio single-choice group',
      description:
        'Chooses exactly one value from a mutually exclusive labelled option group.',
      purpose:
        'Present a bounded single-choice decision with all relevant options visible together.',
      whenToUse: [
        'For a mutually exclusive set where exactly one option may be selected.',
        'When seeing the available alternatives together helps the owner decide.',
      ],
      whenNotToUse: [
        'For independent values that may be selected together.',
        'For an immediate binary setting or an ungrouped custom control with unknown behavior.',
      ],
      canonicalImplementation: {
        component: 'Radio',
        props: {},
        visualStyle:
          'Radio items grouped under a programmatic and visible single-choice label',
      },
      densityModifiers: ['standard', 'compact'],
      supportedStates: ['unselected', 'selected', 'disabled'],
      accessibilityRequirements: [
        'Expose radio semantics, selected state, and group membership programmatically.',
        'Provide an accessible group label and support arrow-key movement within the group.',
        'Do not infer mutual exclusion from circular visual treatment alone.',
      ],
      allowedContexts: ['Forms', 'Single-choice settings', 'Option groups'],
      migrationOrder: 51,
      legacyRuntimeIdentities: {
        components: ['Radio'],
        roles: ['radio', 'radiogroup'],
        nativeTypes: ['radio'],
      },
    },
    {
      key: 'dialog-overlay',
      family: 'feedback-overlays',
      category: 'interaction',
      components: ['Modal', 'Drawer'],
      name: 'Dialog and drawer overlay',
      description:
        'Presents focused work in a labelled modal or drawer with managed focus.',
      reviewPresentation: dialogReviewPresentation,
    },
    {
      key: 'alert-feedback',
      family: 'feedback-overlays',
      category: 'interaction',
      components: ['Alert', 'Notification'],
      name: 'Alert and notification feedback',
      description:
        'Legacy compatibility family that combined persistent alerts and transient notifications.',
      purpose:
        'Preserve prior owner decisions for explicit reconciliation without transferring them to behaviorally distinct replacements.',
      whenToUse: [
        'Only to inspect a saved decision made before alert and notification feedback was split by lifecycle and placement.',
      ],
      whenNotToUse: [
        'For a new decision or runtime classification; use one of the replacement families.',
      ],
      canonicalImplementation: {
        component: 'Alert or Notification',
        props: {},
        visualStyle:
          'Superseded broad family; no canonical implementation remains approvable',
      },
      densityModifiers: ['source-defined'],
      supportedStates: ['legacy-review'],
      accessibilityRequirements: [
        'Do not infer lifecycle or interaction from a severity icon or dismissal control.',
      ],
      allowedContexts: ['Saved-review reconciliation only'],
      migrationOrder: 52,
      supersededBy: [
        'contextual-guidance-alert',
        'inline-validation-feedback',
        'toast-notification',
      ],
      supersessionReason:
        'Severity icons communicate severity and × communicates dismissal; lifecycle, placement, interaction, and accessibility distinguish these feedback patterns.',
    },
    {
      key: 'contextual-guidance-alert',
      family: 'feedback-overlays',
      category: 'interaction',
      components: ['Alert'],
      name: 'Contextual or dialog guidance alert',
      description:
        'Presents persistent guidance or warning embedded in a page, panel, or dialog.',
      purpose:
        'Keep contextual guidance close to the work it explains without implying a transient event notification.',
      whenToUse: [
        'For persistent guidance, caution, or informational callouts embedded in a page, panel, or dialog.',
        'When the message remains available while the related task or context is visible.',
      ],
      whenNotToUse: [
        'For field or region validation feedback tied to invalid input.',
        'For a transient event result presented as an overlay or live notification.',
      ],
      canonicalImplementation: {
        component: 'Alert',
        props: {},
        visualStyle:
          'Persistent in-flow callout whose placement establishes the related task context',
      },
      densityModifiers: ['standard', 'compact'],
      supportedStates: ['normal', 'keyboard-focus', 'responsive'],
      accessibilityRequirements: [
        'Associate guidance with its dialog, page, or task context.',
        'Do not rely on the information or severity icon alone to communicate meaning.',
        'Use alert or live-region semantics only when interruption and announcement are appropriate.',
      ],
      allowedContexts: ['Dialogs', 'Task panels', 'Page guidance and warnings'],
      migrationOrder: 53,
      runtimeContextOnly: true,
      legacyRuntimeSubtypes: ['dialog-guidance'],
    },
    {
      key: 'inline-validation-feedback',
      family: 'feedback-overlays',
      category: 'interaction',
      components: ['Alert'],
      name: 'Inline validation or error feedback',
      description:
        'Presents persistent local validation or error feedback tied to a field, form, table, or page region.',
      purpose:
        'Explain a local problem where the owner can understand and correct it.',
      whenToUse: [
        'For persistent validation or error feedback attached to a field, form, table, or bounded page region.',
        'When the message identifies what failed and, where possible, how to recover.',
      ],
      whenNotToUse: [
        'For general task guidance that is not reporting a local validation or error state.',
        'For transient completion or event notifications presented as overlays.',
      ],
      canonicalImplementation: {
        component: 'Alert',
        props: {},
        visualStyle:
          'Persistent in-flow feedback placed with the invalid or failed region',
      },
      densityModifiers: ['standard', 'compact'],
      supportedStates: ['error', 'warning', 'responsive'],
      accessibilityRequirements: [
        'Programmatically associate field-level errors with their controls.',
        'Provide a discoverable error summary when several controls or rows are affected.',
        'Do not rely on severity icon, color, or placement alone to identify the problem.',
      ],
      allowedContexts: ['Forms', 'Fields', 'Tables and bounded content regions'],
      migrationOrder: 54,
      runtimeContextOnly: true,
      legacyRuntimeSubtypes: ['inline-alert'],
    },
    {
      key: 'toast-notification',
      family: 'feedback-overlays',
      category: 'interaction',
      components: ['Alert', 'Notification'],
      name: 'Toast notification',
      description:
        'Presents a transient overlay or status message after an event, commonly with dismissal or timeout behavior.',
      purpose:
        'Confirm an event result without displacing the current task.',
      whenToUse: [
        'For transient success, completion, status, or failure feedback after an event.',
        'When overlay placement, lifecycle, and live-region behavior identify the message as a notification.',
      ],
      whenNotToUse: [
        'For persistent guidance embedded in a page or dialog.',
        'For local validation feedback that must remain attached to a field, form, table, or content region.',
      ],
      canonicalImplementation: {
        component: 'Notification',
        props: {},
        visualStyle:
          'Transient notification overlay with explicit announcement and lifecycle behavior',
      },
      densityModifiers: ['standard', 'compact'],
      supportedStates: ['information', 'success', 'warning', 'error', 'dismissed'],
      accessibilityRequirements: [
        'Use an appropriate live-region priority without unexpectedly moving focus.',
        'Keep critical or actionable content available through a persistent recovery path.',
        'Treat × only as dismissal evidence; it does not by itself establish a toast.',
      ],
      allowedContexts: ['Event-result overlays', 'Application notification regions'],
      migrationOrder: 55,
      runtimeContextOnly: true,
      legacyRuntimeSubtypes: ['notification-toast'],
    },
    {
      key: 'loading-feedback',
      family: 'feedback-overlays',
      category: 'interaction',
      components: ['Loader', 'Skeleton'],
      name: 'Loading feedback',
      description:
        'Communicates pending work without presenting incomplete content as ready.',
    },
    {
      key: 'status-badge',
      family: 'feedback-overlays',
      category: 'interaction',
      components: ['Badge'],
      name: 'Status badge',
      description:
        'Provides a compact text-backed status treatment.',
    },
    {
      key: 'contextual-overlay',
      family: 'feedback-overlays',
      category: 'interaction',
      components: ['Tooltip', 'Popover', 'Menu'],
      name: 'Tooltip, popover, and menu overlay',
      description:
        'Provides contextual information or commands with keyboard and focus support.',
    },
    {
      key: 'stack-layout',
      family: 'layout-spacing',
      category: 'spacing-layout',
      components: ['Stack'],
      name: 'Stack layout',
      description: 'Arranges related content vertically with theme-backed spacing.',
    },
    {
      key: 'inline-layout',
      family: 'layout-spacing',
      category: 'spacing-layout',
      components: ['Group', 'Flex'],
      name: 'Inline and flexible layout',
      description: 'Arranges related content along an inline or flexible axis.',
    },
    {
      key: 'grid-layout',
      family: 'layout-spacing',
      category: 'spacing-layout',
      components: ['Grid'],
      name: 'Grid layout',
      description: 'Arranges content in a responsive source-backed grid.',
    },
    {
      key: 'surface-layout',
      family: 'layout-spacing',
      category: 'spacing-layout',
      components: ['Box', 'Paper', 'Card'],
      name: 'Surface and container layout',
      description: 'Groups content in a theme-backed structural or elevated surface.',
    },
    {
      key: 'centered-layout',
      family: 'layout-spacing',
      category: 'spacing-layout',
      components: ['Center'],
      name: 'Centered layout',
      description: 'Centers a bounded region without implying semantic meaning from position.',
    },
    {
      key: 'application-shell-layout',
      family: 'layout-spacing',
      category: 'spacing-layout',
      components: ['AppShell'],
      name: 'Application shell layout',
      description: 'Defines stable application header, navigation, and main-content regions.',
    },
    {
      key: 'divider-layout',
      family: 'layout-spacing',
      category: 'spacing-layout',
      components: ['Divider'],
      name: 'Content divider',
      description:
        'Legacy compatibility family that combined vertical inline separators, labelled section dividers, and unlabelled horizontal rules.',
      purpose:
        'Preserve prior owner decisions for explicit reconciliation without transferring them to structurally and accessibly distinct replacements.',
      whenToUse: [
        'Only to inspect a saved decision made before Divider observations were split by runtime orientation and visible label structure.',
      ],
      whenNotToUse: [
        'For a new decision or runtime classification; use one of the replacement Divider families.',
      ],
      canonicalImplementation: {
        component: 'Divider',
        props: {},
        visualStyle:
          'Legacy broad Divider identity retained only for saved-review reconciliation',
      },
      densityModifiers: ['source-defined'],
      supportedStates: ['normal', 'responsive'],
      accessibilityRequirements: [
        'Do not transfer this broad decision to a separator with different orientation, label, or assistive-technology semantics.',
      ],
      allowedContexts: ['Saved-review reconciliation only'],
      migrationOrder: 56,
      supersededBy: [
        'vertical-inline-separator',
        'labeled-horizontal-section-divider',
        'unlabeled-horizontal-divider',
      ],
      supersessionReason:
        'Vertical inline separators, labelled section dividers, and unlabelled horizontal rules have different layout purpose and accessibility semantics.',
      supersessionUnresolvedReason:
        'Runtime role, orientation or geometry, and visible descendant label evidence must establish exactly one Divider structure.',
    },
    {
      key: 'vertical-inline-separator',
      family: 'layout-spacing',
      category: 'spacing-layout',
      components: ['Divider'],
      name: 'Vertical inline separator',
      description:
        'Separates adjacent items along a horizontal layout with a narrow vertical rule.',
      purpose:
        'Clarify boundaries between neighbouring inline items without introducing a section heading.',
      whenToUse: [
        'For runtime-observed, unlabelled separators with explicit vertical orientation or strongly vertical geometry.',
      ],
      whenNotToUse: [
        'For labelled sections, horizontal rules, or spacing that has no separator semantics.',
      ],
      canonicalImplementation: {
        component: 'Divider',
        props: { orientation: 'vertical' },
        visualStyle: 'Narrow vertical rule between adjacent inline items',
      },
      densityModifiers: ['compact', 'standard'],
      supportedStates: ['normal', 'responsive'],
      accessibilityRequirements: [
        'Hide a purely decorative rule from assistive technology or omit separator semantics when it communicates no meaningful boundary.',
        'If the boundary is semantic, expose vertical separator orientation programmatically.',
      ],
      allowedContexts: ['Inline groups', 'Toolbars', 'Adjacent summary items'],
      migrationOrder: 57,
      runtimeContextOnly: true,
      legacyRuntimeSubtypes: ['vertical-inline-separator'],
    },
    {
      key: 'labeled-horizontal-section-divider',
      family: 'layout-spacing',
      category: 'spacing-layout',
      components: ['Divider'],
      name: 'Labelled horizontal section divider',
      description:
        'Separates vertical content regions while carrying visible section text inside a horizontal divider.',
      purpose:
        'Introduce a meaningful section boundary whose label remains part of the content structure.',
      whenToUse: [
        'For runtime-observed horizontal separators with visible descendant section text.',
      ],
      whenNotToUse: [
        'For decorative rules, vertical inline separation, or text that only happens to overlap a line visually.',
      ],
      canonicalImplementation: {
        component: 'Divider',
        props: { orientation: 'horizontal', label: 'visible section text' },
        visualStyle: 'Horizontal section rule with an integrated visible label',
      },
      densityModifiers: ['standard'],
      supportedStates: ['normal', 'responsive'],
      accessibilityRequirements: [
        'Keep the section text exposed in an understandable reading order.',
        'Use heading or labelled-region semantics when the text establishes document hierarchy; separator role alone does not make text a heading.',
      ],
      allowedContexts: ['Forms', 'Detail pages', 'Sectioned content'],
      migrationOrder: 58,
      runtimeContextOnly: true,
      legacyRuntimeSubtypes: ['labeled-horizontal-section-divider'],
    },
    {
      key: 'unlabeled-horizontal-divider',
      family: 'layout-spacing',
      category: 'spacing-layout',
      components: ['Divider'],
      name: 'Unlabelled horizontal divider',
      description:
        'Separates vertically stacked content with a horizontal rule and no visible label.',
      purpose:
        'Provide a lightweight horizontal boundary without creating a named section.',
      whenToUse: [
        'For runtime-observed, unlabelled separators with explicit horizontal orientation or strongly horizontal geometry.',
      ],
      whenNotToUse: [
        'For labelled section boundaries, vertical inline separators, or spacing-only layout.',
      ],
      canonicalImplementation: {
        component: 'Divider',
        props: { orientation: 'horizontal' },
        visualStyle: 'Horizontal rule without integrated text',
      },
      densityModifiers: ['compact', 'standard'],
      supportedStates: ['normal', 'responsive'],
      accessibilityRequirements: [
        'Hide a purely decorative rule from assistive technology or omit separator semantics when no meaningful boundary is communicated.',
        'If the boundary is semantic, preserve horizontal separator orientation and surrounding reading order.',
      ],
      allowedContexts: ['Forms', 'Panels', 'Stacked content regions'],
      migrationOrder: 59,
      runtimeContextOnly: true,
      legacyRuntimeSubtypes: ['unlabeled-horizontal-divider'],
    },
  ].map(expandedDesignSystemSpec),
]);

function tableCombinationSpec({
  key,
  name,
  description,
  traits,
  migrationOrder,
}) {
  const traitText = traits.join(', ');
  return {
    key,
    family: 'data-display',
    category: 'data-display',
    components: ['Table', 'NativeTable', 'InventoryTable'],
    name,
    description,
    purpose:
      `Review the combined ${traitText} model as one proven runtime structure without transferring a decision from any simpler Table family.`,
    whenToUse: [
      `Only for runtime-observed tables whose hash-bound DOM proves every combined trait: ${traitText}.`,
    ],
    whenNotToUse: [
      'When one of the named structural traits is absent or only inferred from screenshot appearance.',
      'When static component identity is the only available evidence.',
    ],
    canonicalImplementation: {
      component: 'Table',
      props: {},
      visualStyle:
        `Product-themed Table with explicit ${traitText} relationships`,
    },
    densityModifiers: ['standard', 'compact'],
    supportedStates: [
      'normal',
      'hover',
      'keyboard-focus',
      'responsive',
      'loading',
      'empty',
      ...(traits.includes('expandable detail')
        ? ['collapsed', 'expanded']
        : []),
    ],
    accessibilityRequirements: [
      'Preserve programmatic associations for every column-header level and body row group that is present.',
      'Keep sorting and row actions keyboard accessible and specifically labelled.',
      ...(traits.includes('expandable detail')
        ? [
            'Expose expanded state and the controlled detail relationship programmatically.',
            'Capture each disclosure control separately; a Table container crop is not atomic control proof.',
          ]
        : []),
      'Do not rely on spacing, fill, indentation, or screenshot appearance alone to communicate structure.',
    ],
    allowedContexts: [
      'Complex inventories',
      'Hierarchical and grouped reports',
    ],
    migrationOrder,
    runtimeContextOnly: true,
    legacyRuntimeSubtypes: [key],
  };
}

function expandedDesignSystemSpec(spec, index) {
  const component = spec.components[0];
  return {
    ...spec,
    purpose:
      spec.purpose ??
      `Keep ${spec.name.toLowerCase()} usage explicit, reviewable, and consistent.`,
    whenToUse:
      spec.whenToUse ?? [`When ${spec.description.toLowerCase()}`],
    whenNotToUse:
      spec.whenNotToUse ?? [
        'When component identity or frequency is the only evidence for a more specific product intent.',
      ],
    canonicalImplementation:
      spec.canonicalImplementation ?? {
        component,
        props: {},
        visualStyle:
          `Source-backed ${spec.name.toLowerCase()} family; no canonical treatment is approved by discovery alone`,
      },
    densityModifiers: spec.densityModifiers ?? ['source-defined'],
    supportedStates:
      spec.supportedStates ?? ['normal', 'keyboard-focus', 'responsive'],
    accessibilityRequirements:
      spec.accessibilityRequirements ?? [
        'Preserve the native or component accessibility semantics.',
        'Do not rely on visual treatment alone to communicate meaning or state.',
      ],
    allowedContexts:
      spec.allowedContexts ?? ['Source-backed product interfaces'],
    migrationOrder: spec.migrationOrder ?? 40 + index,
  };
}

// Owner-facing names describe what the evidence can show. Keep artifact
// metadata (including its legacy names) out of this presentation contract.
const DIALOG_REVIEW_COPY = {
  unknown: {
    name: 'Dialogs',
    description: 'A dialog puts a task or message in focus.',
    whenToUse: 'When a task or message needs a dedicated window.',
  },
  modal: {
    name: 'Modal dialogs',
    component: 'Modal dialog',
    description: 'A modal dialog blocks interaction with the page until it closes.',
    whenToUse: 'When people need to finish or dismiss a task before returning to the page.',
  },
  drawer: {
    name: 'Drawers',
    component: 'Drawer',
    description: 'A drawer opens from an edge of the page to show related content or controls.',
    whenToUse: 'When related content or controls need a panel that opens from the edge of the page.',
  },
  mixed: {
    name: 'Dialogs and drawers',
    description: 'Modal dialogs block interaction with the page; drawers open from an edge of the page.',
    whenToUse: 'Review modal dialogs and drawers for their distinct uses.',
  },
};

const reviewPresentationSpecs = new Map([...ACTION_SPECS, ...DESIGN_SYSTEM_SPECS]
  .filter(({ reviewPresentation }) => reviewPresentation)
  .map((spec) => [spec.key, spec]));

export function withSemanticPatternReviewPresentation(pattern) {
  if (pattern.matcher?.kind !== 'semantic-pattern') return pattern;
  const spec = reviewPresentationSpecs.get(pattern.matcher.key);
  return spec ? spec.reviewPresentation(pattern, spec) : pattern;
}

function inlineActionReviewPresentation(pattern, spec) {
  return {
    ...pattern,
    reviewPresentation: {
      // Remove only the built-in sentence that combined commands and reveals.
      whenToUse: pattern.whenToUse?.filter((rule) => rule !== spec.whenToUse[0]),
      usageVariants: inlineUsageGuidance,
    },
  };
}

const inlineUsageGuidance = {
  'inline-command': {
    whenToUse: 'Run or start an action on the nearby item, such as Edit or Discard draft.',
    whenNotToUse: 'Do not use a command to show or hide content, toggle a setting, open a menu, or navigate.',
  },
  'inline-disclosure': {
    whenToUse: 'Show or hide nearby content, such as Details and Close. Make the expanded or collapsed state clear and expose it to assistive technology.',
    whenNotToUse: 'Do not use disclosure for commands, menus, or links. A chevron alone does not establish expand/collapse behavior.',
  },
};

function tabReviewPresentation(pattern, spec) {
  return {
    ...pattern,
    reviewPresentation: {
      whenToUse: pattern.whenToUse?.map((rule) => rule === spec.whenToUse[0]
        ? 'Let people switch between related views within the same interface.' : rule),
      whenNotToUse: pattern.whenNotToUse?.map((rule) => rule === spec.whenNotToUse[0]
        ? 'Do not use tabs for required sequential steps or links to unrelated destinations.' : rule),
      usageVariants: {
        'section-tabs': {
          whenToUse: 'Switch between predefined sections of the same page. Individual tabs are not dismissible.',
          whenNotToUse: 'Do not use fixed section tabs for work areas people open and dismiss individually.',
        },
        'workspace-tabs': {
          whenToUse: 'Switch between individually opened work areas or views. Closing a tab dismisses that view.',
          whenNotToUse: 'Do not use workspace tabs for fixed page sections or to delete the underlying resource.',
        },
      },
    },
  };
}

function dialogReviewPresentation(pattern, spec) {
  const observed = new Set();
  const assets = pattern.visualEvidence?.assets.map((asset) => {
    const { source, reviewProof } = asset;
    const runtime = source?.runtime;
    // Both variants can have role=dialog. Require a verified capture of the
    // named runtime component, not a matcher, generic role, or context image.
    if (
      reviewProof?.mode !== 'element-observation' ||
      source?.semanticPatternId !== pattern.id ||
      source.semanticClassification !== 'classified' ||
      source.associationDiagnostic ||
      typeof runtime?.adapter !== 'string' ||
      !runtime.adapter.trim() ||
      typeof runtime.role !== 'string' ||
      !['dialog', 'alertdialog'].includes(runtime.role.toLowerCase())
    ) return asset;
    const kind = runtime.component?.toLowerCase();
    if (kind !== 'modal' && kind !== 'drawer') return asset;
    observed.add(kind);
    return { ...asset, reviewComponentName: DIALOG_REVIEW_COPY[kind].component };
  });
  const copy = DIALOG_REVIEW_COPY[
    observed.size > 1 ? 'mixed' : [...observed][0] ?? 'unknown'
  ];
  const canonical = pattern.canonicalImplementation;
  return {
    ...pattern,
    ...(assets ? { visualEvidence: { ...pattern.visualEvidence, assets } } : {}),
    reviewPresentation: {
      // Only replace built-in defaults, leaving explicitly authored copy alone.
      ...(pattern.name === spec.name ? { name: copy.name } : {}),
      ...(pattern.description === spec.description ? { description: copy.description } : {}),
      ...(pattern.whenToUse?.length === 1 && pattern.whenToUse[0] === spec.whenToUse[0]
        ? { whenToUse: [copy.whenToUse] } : {}),
      ...(canonical?.component === spec.canonicalImplementation.component &&
        canonical.visualStyle === spec.canonicalImplementation.visualStyle
        ? { implementation: 'Source evidence alone does not establish a visual style.' } : {}),
      scope: 'This decision still covers the linked source variants. A source link does not mean that variant was observed.',
    },
  };
}

export function semanticPatternId(key) {
  return `ui-pattern.semantic.${key}`;
}

const concreteTabSpecs = [
  {
    ...TAB_REVIEW_VARIANTS.section,
    description: 'Switches between predefined sections on the same page or item. Individual tabs are not dismissible.',
    whenToUse: ['Use for peer sections of one page or item, such as Settings, Monitoring, and Automation.'],
    whenNotToUse: ['Do not use for independently opened work areas, unrelated destinations, or required sequential steps.'],
    supportedStates: ['selected', 'unselected', 'hover', 'keyboard-focus'],
  },
  {
    ...TAB_REVIEW_VARIANTS.workspace,
    description: 'Switches between independently opened work areas and lets people close an individual view.',
    whenToUse: ['Use for open work areas, such as Storage Provisioning. Closing a tab dismisses that view; it does not by itself imply its work is lost.'],
    whenNotToUse: ['Do not use for fixed page sections, or use closing a tab to delete the underlying item.'],
    supportedStates: ['selected', 'unselected', 'hover', 'keyboard-focus', 'close-available'],
    accessibilityRequirements: ['Give each close control a programmatic name and move focus predictably after closing the view.'],
  },
];

export function attachConcreteTabs(candidate, classify) {
  return attachConcreteReviewPatterns(candidate, classify, {
    legacyId: TABS_PATTERN, specs: concreteTabSpecs, family: 'tabs',
    parentFamily: 'navigation', label: 'Tabs / Tab navigation', category: 'navigation',
    subject: 'Tabs', migrationNamespace: 'captured-tab-structure',
    supersessionReason: 'The earlier combined Tab navigation record is retained for review history. Tabs is a filter, not an approval.',
    sourceVariants: (variant) => variant.matcher.component === 'Tabs',
    implementation: (spec) => ({ component: 'Tabs', props: {}, visualStyle: spec.label }),
    accessibility: ['Expose the tablist, selected tab, and labelling relationship to its panel; support keyboard navigation.'],
    runtimeRequirement: 'Qualify the tab strip and the tab-to-panel relationships against the exact captured DOM and paint; component identity alone is insufficient.',
  });
}

const concreteInlineSpecs = [
  {
    ...INLINE_ACTION_REVIEW_VARIANTS.command, label: 'Inline command',
    description: 'Runs an action on nearby content without navigating away or toggling content.',
    supportedStates: COMMON_STATES,
  },
  {
    ...INLINE_ACTION_REVIEW_VARIANTS.disclosure, label: 'Inline expand/collapse',
    description: 'Shows or hides nearby content. Details and Close are two states of this pattern.',
    supportedStates: [...COMMON_STATES, 'collapsed', 'expanded'],
    accessibilityRequirements: ['Expose the expanded state and identify the content that the control reveals or hides.'],
  },
].map((spec) => ({
  ...spec,
  whenToUse: [inlineUsageGuidance[spec.key].whenToUse, 'Use when the affected item is clear from the adjacent text or value.'],
  whenNotToUse: [inlineUsageGuidance[spec.key].whenNotToUse, 'Do not substitute for a primary action, destructive confirmation, or standalone quiet action.'],
}));

export function attachConcreteInlineActions(candidate, classify) {
  return attachConcreteReviewPatterns(candidate, classify, {
    legacyId: INLINE_ACTION, specs: concreteInlineSpecs, family: 'inline-controls',
    parentFamily: 'actions', label: 'Inline controls', category: 'interaction',
    subject: 'Inline controls', migrationNamespace: 'qualified-inline-behavior',
    supersessionReason: 'The earlier combined Inline action record is retained for review history. Inline controls is a filter, not an approval.',
    sourceVariants: (variant, legacy) => legacy.implementationVariants?.some(({ patternId }) => patternId === variant.id),
    implementation: (_spec, legacy) => legacy.canonicalImplementation,
    accessibility: [
      'Keep the interactive target and keyboard focus visible even when the resting style is minimal.',
      'Use a label that identifies the local action and its target.',
    ],
    runtimeRequirement: 'Require qualified capture evidence and exact DOM control semantics, or a command annotation bound to that capture and manifest. Caption, style, or icon alone is insufficient.',
  });
}

const concreteTextEntrySpecs = [
  {
    key: 'search-field', patternId: TEXT_ENTRY_IDS.search, label: 'Search field', component: 'TextInput',
    description: 'Finds or narrows items in an existing result set.',
    whenToUse: ['Use to find or filter existing items, such as storage classes. Make it clear what is being searched.'],
    whenNotToUse: ['Do not use it to enter or change a value saved on the item, or to send a message.'],
    supportedStates: ['empty', 'query-entered', 'keyboard-focus'],
  },
  {
    key: 'single-line-form-field', patternId: TEXT_ENTRY_IDS.single, label: 'Single-line form field', component: 'TextInput',
    description: 'Collects one short value for an item or task.',
    whenToUse: ['Use for a short value that belongs to the task, such as Name, Hostname, or a capacity value that includes a unit.'],
    whenNotToUse: ['Do not use it for a query that narrows results or for long text that needs more than one line.'],
    supportedStates: ['empty', 'filled', 'keyboard-focus', 'validation-error'],
  },
  {
    key: 'multiline-text-entry', patternId: TEXT_ENTRY_IDS.multiline, label: 'Multiline text entry', component: 'Textarea',
    description: 'Collects a longer item or task value over multiple lines.',
    whenToUse: ['Use for descriptions, notes, or other form text that may need multiple lines.'],
    whenNotToUse: ['Do not use it for short identifiers, searches, or to infer a message-composer pattern from a textarea alone.'],
    supportedStates: ['empty', 'filled', 'keyboard-focus', 'validation-error'],
  },
];

export function attachConcreteTextEntry(candidate, classify) {
  const components = ['TextInput', 'Textarea', 'NativeInput', 'NativeTextarea'];
  return attachConcreteReviewPatterns(candidate, classify, {
    legacyId: TEXT_ENTRY_PATTERN, specs: concreteTextEntrySpecs, family: 'text-entry',
    parentFamily: 'inputs-forms', label: 'Text entry', category: 'interaction', subject: 'Text entry',
    identity: (variant) => variant.basis,
    supersessionReason: 'The earlier combined Text entry field record is retained for review history. Text entry is a filter, not an approval.',
    sourceVariants: ({ matcher }) => components.includes(matcher.component),
    components,
    implementation: (spec) => ({ component: spec.component, props: {}, visualStyle: spec.label }),
    accessibility: ['Provide an accessible name; associate any help or error text with the control.'],
    runtimeRequirement: 'Require capture-bound purpose and a visible identified control. Input shape, placeholder, and component name do not establish purpose.',
  });
}

export function attachFieldHelpPattern(candidate, utilityId, helpId, helpAssets) {
  const legacy = candidate.patterns.find(({ id }) => id === utilityId);
  const ids = new Set(helpAssets.map(({ id }) => id));
  const assets = helpAssets.map((asset) => ({
    ...asset,
    source: {
      ...asset.source,
      semanticPatternId: helpId,
      semanticTaxonomyMigration: {
        fromSemanticPatternId: utilityId,
        identity: 'source-confirmed:field-help-trigger',
        status: 'classified',
      },
    },
  }));
  const key = helpId.slice('ui-pattern.semantic.'.length);
  const family = 'feedback-overlays';
  const pattern = semanticPattern(expandedDesignSystemSpec({
    key, family, category: 'interaction', components: ['ActionIcon'], name: 'Field help button',
    description: 'Reveals optional explanation about a specific form field without changing its value.',
    whenToUse: ['Use beside a field label for supplemental guidance that can stay hidden until requested.'],
    whenNotToUse: ['Keep required instructions visible. Use a picker or utility button for choosing, editing, or configuring something.'],
    canonicalImplementation: { component: 'ActionIcon', props: { variant: 'subtle' }, visualStyle: 'Button attached to a field label for on-demand help' },
    supportedStates: ['collapsed', 'expanded', 'keyboard-focus'],
    accessibilityRequirements: ['Name the associated field in the button’s accessible name. Support keyboard activation and expose the expanded state.'],
    allowedContexts: [],
    runtimeContextOnly: true,
    runtimeClassificationRequirement: 'Require source-confirmed purpose, a verified button observation, and an exact captured field association. A closed capture does not show the opened help.',
    legacyRuntimeSubtypes: [key],
  }, 0), [], [], [], null, candidate.semanticCoverage?.profile ?? DESIGN_SYSTEM_PROFILE);
  const counts = countBy(assets.filter(({ source }) => source.patternVariantId), ({ source }) => source.patternVariantId);
  const patterns = candidate.patterns.map((entry) => entry !== legacy || !ids.size ? entry : {
    ...entry,
    implementationVariants: entry.implementationVariants.map((variant) => {
      const count = counts[variant.patternId];
      if (!count || variant.runtimeObservationCount === undefined) return variant;
      const { runtimeObservationCount, ...rest } = variant;
      return runtimeObservationCount > count ? { ...rest, runtimeObservationCount: runtimeObservationCount - count } : rest;
    }),
    visualEvidence: {
      ...entry.visualEvidence,
      assets: entry.visualEvidence.assets.filter(({ id }) => !ids.has(id)),
    },
  });
  patterns.push({
    ...pattern,
    visualEvidence: {
      status: assets.length ? 'partial' : 'unavailable',
      reason: assets.length
        ? 'Source-confirmed trigger purpose. The capture shows the trigger closed, not the opened help or its contents.'
        : 'No source-confirmed field help trigger is bound to this manifest.',
      contextReason: null,
      assets,
    },
  });
  return {
    ...candidate,
    patterns: patterns.sort((a, b) => a.id.localeCompare(b.id)),
    semanticCoverage: {
      ...candidate.semanticCoverage,
      families: candidate.semanticCoverage.families.map((entry) => entry.id === family
        ? { ...entry, candidateCount: patterns.filter(({ patternFamily }) => patternFamily === family).length }
        : entry),
    },
  };
}

function attachConcreteReviewPatterns(candidate, classify, model) {
  const { legacyId, specs, family, parentFamily, label, category, subject } = model;
  const legacy = candidate.patterns.find(({ id }) => id === legacyId);
  if (!legacy) return candidate;
  const assigned = new Map(specs.map(({ patternId }) => [patternId, []]));
  const unclassifiedObservationIds = [];
  for (const asset of legacy.visualEvidence?.assets ?? []) {
    const { source } = asset;
    if (asset.kind !== 'context') continue;
    const qualifiedContext = source?.semanticClassification === 'classified' &&
      source.executionStatus === 'successful' && source.interfaceId === 'browser-ui' &&
      !source.associationDiagnostic;
    const variant = qualifiedContext ? classify(asset) : null;
    if (!assigned.has(variant?.patternId)) {
      unclassifiedObservationIds.push(asset.id);
      continue;
    }
    assigned.get(variant.patternId).push({
      ...asset,
      source: {
        ...source,
        semanticPatternId: variant.patternId,
        semanticTaxonomyMigration: {
          fromSemanticPatternId: legacy.id,
          identity: model.identity?.(variant) ?? `${model.migrationNamespace}:${variant.key}`,
          status: 'classified',
        },
      },
    });
  }
  const superseded = {
    ...legacy,
    patternFamily: family,
    supersededBy: specs.map(({ patternId }) => patternId),
    supersessionReason: model.supersessionReason,
    reviewState: 'superseded-reconciliation-required',
    ...(legacy.visualEvidence ? {
      visualEvidence: { ...legacy.visualEvidence, unclassifiedObservationIds },
    } : {}),
  };
  const patterns = candidate.patterns.map((pattern) => pattern === legacy ? superseded : pattern);
  for (const spec of specs) {
    const assets = assigned.get(spec.patternId);
    const implementation = model.implementation(spec, legacy);
    const pattern = semanticPattern(expandedDesignSystemSpec({
      ...spec,
      name: spec.label,
      family,
      category,
      components: model.components ?? [implementation.component],
      canonicalImplementation: implementation,
      allowedContexts: [],
      accessibilityRequirements: [
        ...model.accessibility,
        ...(spec.accessibilityRequirements ?? []),
      ],
      runtimeContextOnly: true,
      runtimeClassificationRequirement: model.runtimeRequirement,
      legacyRuntimeSubtypes: [spec.key],
    }, 0), [], [], [], null, candidate.semanticCoverage?.profile ?? DESIGN_SYSTEM_PROFILE);
    const counts = countBy(assets.filter(({ source }) => source.patternVariantId), ({ source }) => source.patternVariantId);
    patterns.push({
      ...pattern,
      implementationVariants: (legacy.implementationVariants ?? [])
        .filter(({ patternId }) => counts[patternId])
        .map(({ patternId, rawName, membershipCount, visualDifference }) => ({
          patternId, rawName, membershipCount, visualDifference,
          classifiedMemberships: 0,
          unresolvedMemberships: 0,
          runtimeObservationCount: counts[patternId],
          relationship: 'runtime-context',
          proposedDisposition: 'review runtime context',
          recommendation: 'The raw component is shared; only the qualified captures support this pattern.',
        })),
      visualEvidence: {
        status: assets.length ? 'partial' : 'unavailable',
        reason: assets.length
          ? 'Qualified runtime evidence only. A shared component does not establish the same pattern at other placements.'
          : `No capture established this concrete ${subject} pattern.`,
        contextReason: null,
        assets,
      },
    });
  }
  const rawVariants = (candidate.implementationVariants ?? []).filter((variant) => model.sourceVariants(variant, legacy));
  return {
    ...candidate,
    patterns: patterns.sort((a, b) => a.id.localeCompare(b.id)),
    semanticCoverage: {
      ...candidate.semanticCoverage,
      families: [
        ...(candidate.semanticCoverage?.families ?? []).filter(({ id }) => id !== family)
          .map((entry) => entry.id === parentFamily && !legacy.supersededBy
            ? { ...entry, candidateCount: entry.candidateCount - 1 }
            : entry),
        {
          id: family, label, reviewFilter: true,
          status: 'discovered', candidateCount: specs.length,
          implementationVariantCount: rawVariants.length,
          sourceMemberships: rawVariants.reduce((count, item) => count + item.usages.count, 0),
          gap: null,
          limitation: `Groups independently reviewed patterns. Shared source matchers and unclassified captures are not proof for ${specs.length === 2 ? 'either pattern' : 'any pattern'}.`,
        },
      ],
    },
  };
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
          implementationVariants.some((variant) => {
            if (spec.components.includes(variant.matcher.component)) {
              return true;
            }
            return (
              [
                'alert-feedback',
                'contextual-guidance-alert',
                'inline-validation-feedback',
                'toast-notification',
              ].includes(spec.key) &&
              ['Alert', 'Notification'].includes(
                variant.matcher.component,
              )
            ) || (
              [
                'boolean-choice-field',
                'checkbox-selection',
                'switch-toggle',
                'radio-choice-group',
              ].includes(spec.key) &&
              ['Checkbox', 'Switch', 'Radio'].includes(
                variant.matcher.component,
              )
            );
          }),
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

  const redEvidence = redOccurrenceEvidence(
    allResults.filter(({ component }) =>
      ['Button', 'ActionIcon'].includes(component),
    ),
  );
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

export function hydrateSemanticVisualEvidence(
  patterns,
  variants,
  options = {},
) {
  const byId = new Map(variants.map((variant) => [variant.id, variant]));
  const allRuntimeAssets = [...patterns, ...variants]
    .flatMap((entry) =>
      structuredClone(entry.visualEvidence?.assets ?? [])
        .filter(({ kind }) => kind === 'context')
        .map((asset) => normalizeRuntimeSemanticAsset(asset, options)),
    )
    .filter(
      (asset, index, values) =>
        values.findIndex(({ id }) => id === asset.id) === index,
    );
  return patterns.map((pattern) => {
    if (
      pattern.patternType !== 'semantic-pattern' &&
      pattern.patternType !== 'semantic-control'
    ) {
      return pattern;
    }
    const runtimeAssets = allRuntimeAssets.filter(
      (asset) =>
        asset.source?.semanticPatternId === pattern.id &&
        asset.source?.semanticClassification === 'classified',
    );
    const runtimeVariantCounts = countBy(
      runtimeAssets.filter(
        (asset) =>
          asset.source?.patternVariantId &&
          byId.has(asset.source.patternVariantId),
      ),
      (asset) => asset.source.patternVariantId,
    );
    const implementationVariants = pattern.implementationVariants.map(
      (relationship) => ({
        ...structuredClone(relationship),
        ...(runtimeVariantCounts[relationship.patternId]
          ? {
              runtimeObservationCount:
                runtimeVariantCounts[relationship.patternId],
            }
          : {}),
      }),
    );
    for (const [patternId, runtimeObservationCount] of Object.entries(
      runtimeVariantCounts,
    )) {
      if (
        implementationVariants.some(
          (relationship) => relationship.patternId === patternId,
        )
      ) {
        continue;
      }
      if (pattern.runtimeContextOnly !== true) continue;
      const variant = byId.get(patternId);
      implementationVariants.push({
        patternId,
        rawName: variant.name,
        membershipCount: variant.usages.count,
        classifiedMemberships: 0,
        unresolvedMemberships: 0,
        runtimeObservationCount,
        relationship: 'runtime-context',
        proposedDisposition: 'review runtime context',
        visualDifference: implementationDifference(variant),
        recommendation:
          'Runtime evidence establishes this semantic relationship for the observed element; component identity alone does not transfer it to other occurrences.',
      });
    }
    implementationVariants.sort(
      (left, right) =>
        relationshipOrder(left.relationship) -
          relationshipOrder(right.relationship) ||
        left.patternId.localeCompare(right.patternId),
    );
    const specimenSource = implementationVariants.find(
      ({ relationship }) => relationship === 'canonical',
    ) ?? implementationVariants.find(
      ({ relationship }) => relationship === 'merge',
    );
    const directAssets = structuredClone(
      pattern.visualEvidence?.assets ?? [],
    )
      .map((asset) =>
        asset.kind === 'context'
          ? normalizeRuntimeSemanticAsset(asset, options)
          : asset,
      )
      .filter(
        (asset) =>
          asset.kind !== 'context' ||
          (
            asset.source?.semanticPatternId === pattern.id &&
            asset.source?.semanticClassification === 'classified'
          ),
      );
    const specimenAssets = specimenSource
      ? structuredClone(
          byId.get(specimenSource.patternId)?.visualEvidence?.assets ?? [],
        ).filter(({ kind }) => kind !== 'context')
      : [];
    const relatedVariantIds = new Set(
      implementationVariants.map(({ patternId }) => patternId),
    );
    const assets = [...directAssets, ...specimenAssets, ...runtimeAssets]
      .filter(
        (asset, index, values) =>
          values.findIndex(({ id }) => id === asset.id) === index,
      )
      .map((asset) =>
        asset.kind === 'context'
          ? {
              ...asset,
              source: {
                ...structuredClone(asset.source),
                ...(
                  asset.source?.associationDiagnostic
                    ? {}
                    : asset.source?.patternVariantId === null ||
                        asset.source?.patternVariantId === undefined
                      ? {
                          associationDiagnostic:
                            'Runtime semantic classification has no matching static implementation variant.',
                        }
                      : !relatedVariantIds.has(
                          asset.source.patternVariantId,
                        )
                        ? {
                            associationDiagnostic:
                              'Runtime semantic classification conflicts with the static implementation-variant relationship.',
                          }
                        : {}
                ),
              },
            }
          : {
              ...asset,
              id: asset.id.startsWith(`semantic-${pattern.matcher.key}-`)
                ? asset.id
                : `semantic-${pattern.matcher.key}-${asset.id}`,
              alt: `${pattern.name}: ${asset.state} candidate specimen. ${asset.alt}`,
              variantLabel: pattern.name,
              source: {
                ...structuredClone(asset.source),
                semanticCandidate: pattern.id,
                implementationVariantId:
                  specimenSource?.patternId ?? null,
              },
            },
      );
    if (assets.length === 0) {
      return {
        ...pattern,
        implementationVariants,
        visualEvidence: {
          status: 'unavailable',
          reason:
            'No product-themed implementation specimen is available for the proposed canonical implementation.',
          contextReason: null,
          assets: [],
        },
      };
    }
    const hasContext = assets.some(({ kind }) => kind === 'context');
    const hasSpecimen = assets.some(({ kind }) => kind !== 'context');
    return {
      ...pattern,
      implementationVariants,
      visualEvidence: {
        status: hasContext && hasSpecimen ? 'available' : 'partial',
        reason:
          'Source occurrences, canonical specimens, and classified runtime contexts are retained as separate evidence classes.',
        contextReason: hasContext
          ? null
          : 'No qualified classified runtime context was attached for this semantic candidate.',
        assets,
      },
    };
  });
}

export function normalizeSemanticRuntimeVisualEvidence(
  entries,
  options = {},
) {
  return entries.map((entry) => ({
    ...entry,
    ...(entry.visualEvidence
      ? {
          visualEvidence: {
            ...entry.visualEvidence,
            assets: entry.visualEvidence.assets.map((asset) =>
              asset.kind === 'context'
                ? normalizeRuntimeSemanticAsset(
                    structuredClone(asset),
                    options,
                  )
                : asset,
            ),
          },
        }
      : {}),
  }));
}

function normalizeRuntimeSemanticAsset(asset, options = {}) {
  asset = normalizeRuntimeFocusDetail(asset);
  asset = normalizeRuntimeCompositeProof(asset, options);
  if (options.captureTextDom && isNativeRadioTextEntryClaim(asset)) {
    const captured = options.captureTextDom(asset);
    if (captured?.node.tagName === 'input' &&
        attr(captured.node, 'type')?.toLowerCase() === 'radio') {
      // Retain the observation, historical association and raw capture. A
      // separately reviewed radio-family observation is not inferred here.
      asset = {
        ...asset,
        evidenceMode: 'checkpoint-context',
        source: {
          ...asset.source,
          associationDiagnostic:
            'The attested target is an HTML radio input, not a text-entry control. The original observation is retained as checkpoint context.',
        },
      };
    }
  }
  const source = asset.source;
  if (source?.semanticClassification !== 'classified') {
    return asset;
  }
  const supersededSpec = DESIGN_SYSTEM_SPECS.find(
    (spec) =>
      semanticPatternId(spec.key) === source.semanticPatternId &&
      spec.supersededBy,
  );
  if (!supersededSpec) return asset;
  const replacement = runtimeReplacementFor(
    supersededSpec,
    source,
    asset,
    options,
  );
  const replacementSpec = replacement.spec;
  if (!replacementSpec) {
    return {
      ...asset,
      source: {
        ...structuredClone(source),
        semanticPatternId: null,
        semanticClassification: 'unresolved',
        associationDiagnostic:
          replacement.diagnostic,
        semanticTaxonomyMigration: {
          fromSemanticPatternId: source.semanticPatternId,
          status: replacement.status,
          ...(replacement.evidence
            ? { evidence: structuredClone(replacement.evidence) }
            : {}),
        },
      },
    };
  }
  return {
    ...asset,
    source: {
      ...structuredClone(source),
      semanticPatternId: semanticPatternId(replacementSpec.key),
      semanticTaxonomyMigration: {
        fromSemanticPatternId: source.semanticPatternId,
        ...(source.semanticSubtype
          ? { subtype: source.semanticSubtype }
          : {}),
        ...(replacement.identity
          ? { identity: replacement.identity }
          : {}),
        ...(replacement.evidence
          ? { evidence: structuredClone(replacement.evidence) }
          : {}),
        status: 'classified',
      },
    },
  };
}

export function isNativeRadioTextEntryClaim(asset) {
  const { source } = asset;
  const runtime = source?.runtime;
  return asset.kind === 'context' &&
    asset.evidenceMode === 'element-observation' &&
    source?.semanticClassification === 'classified' &&
    source?.semanticPatternId === semanticPatternId('text-entry-field') &&
    runtime?.nativeSemantics?.tag === 'input' &&
    runtime.nativeSemantics.type?.toLowerCase() === 'radio' &&
    (runtime.role == null || runtime.role === 'radio');
}

function normalizeRuntimeCompositeProof(asset, options) {
  const table = assessRuntimeTableCompositeProof(asset, options);
  const isTable = table.status !== 'not-applicable';
  const assessment = isTable
    ? table
    : options.captureStackDom
      ? assessRuntimeStackComposition(asset, options.captureStackDom)
      : table;
  if (assessment.status === 'not-applicable') return asset;
  const source = asset.source ?? {};
  const evidenceQuality = {
    kind: 'ux-guard-composite-evidence-quality',
    version: 1,
    status: assessment.eligible ? 'qualified' : 'context-only',
    reasonCodes: [assessment.reasonCode],
    diagnostic: assessment.diagnostic,
    evidence: structuredClone(assessment.evidence),
  };
  const nestedDisclosures =
    assessment.evidence?.structure?.disclosureControls ?? 0;
  const nestedControlDiagnostic = nestedDisclosures > 0
    ? {
        status: 'separate-observation-required',
        reasonCode: 'nested-disclosure-separate-observation-required',
        count: nestedDisclosures,
        diagnostic:
          'Row disclosure controls establish expandable Table structure, but remain separate atomic controls that require their own attested observations.',
      }
    : null;
  return {
    ...asset,
    ...(assessment.eligible
      ? {}
      : { evidenceMode: 'checkpoint-context' }),
    source: {
      ...structuredClone(source),
      evidenceQuality,
      ...(nestedControlDiagnostic
        ? { nestedControlDiagnostic }
        : {}),
      ...(
        !isTable || assessment.eligible || source.associationDiagnostic
          ? {}
          : { associationDiagnostic: assessment.diagnostic }
      ),
    },
  };
}

function normalizeRuntimeFocusDetail(asset) {
  if (!asset.focusRect || asset.kind !== 'context') return asset;
  const source = asset.source ?? {};
  const runtime = source.runtime ?? {};
  const focusTarget = asset.paintAttestation?.focusTarget;
  const freshValidated =
    focusTarget?.outcome === 'validated' &&
    focusTarget.purpose === 'atomic-control-detail' &&
    ['self', 'label-associated-control'].includes(
      focusTarget.relationship,
    );
  const atomicLegacyIdentity = runtimeAtomicControlIdentity(runtime);
  const composite = runtimeCompositeIdentity(runtime);
  if (!composite && (freshValidated || atomicLegacyIdentity)) {
    return {
      ...asset,
      source: {
        ...structuredClone(source),
        focusDetail: {
          status: 'validated',
          purpose: 'atomic-control-detail',
          relationship:
            focusTarget?.relationship ??
            'legacy-atomic-control-identity',
          reasonCode:
            focusTarget?.reasonCode ??
            'legacy-atomic-control-identity',
        },
      },
    };
  }
  const normalized = {
    ...asset,
    source: {
      ...structuredClone(source),
      focusDetail: {
        status: 'suppressed',
        purpose: null,
        relationship: null,
        reasonCode: composite
          ? 'composite-pattern-descendant'
          : 'focus-target-identity-unproven',
        diagnostic: composite
          ? 'Nested control detail was suppressed because it does not prove the observed container or composite pattern.'
          : 'Legacy focus detail was suppressed because its atomic control identity and purpose were not established.',
      },
    },
  };
  delete normalized.focusRect;
  return normalized;
}

function runtimeAtomicControlIdentity(runtime) {
  const component = runtime.component?.toLowerCase();
  const tag = runtime.nativeSemantics?.tag?.toLowerCase();
  const role = runtime.role?.toLowerCase();
  const type = runtime.nativeSemantics?.type?.toLowerCase();
  return (
    [
      'button',
      'actionicon',
      'checkbox',
      'radio',
      'switch',
      'select',
      'nativeselect',
      'textinput',
      'numberinput',
      'passwordinput',
      'textarea',
      'nativeinput',
      'nativetextarea',
    ].includes(component) ||
    ['button', 'input', 'select', 'textarea'].includes(tag) ||
    [
      'button',
      'checkbox',
      'radio',
      'switch',
      'textbox',
      'combobox',
      'spinbutton',
    ].includes(role) ||
    ['button', 'checkbox', 'radio'].includes(type)
  );
}

function runtimeCompositeIdentity(runtime) {
  const component = runtime.component?.toLowerCase();
  const tag = runtime.nativeSemantics?.tag?.toLowerCase();
  const role = runtime.role?.toLowerCase();
  return (
    [
      'table',
      'nativetable',
      'inventorytable',
      'navlink',
      'nativenavigation',
      'modal',
      'drawer',
      'menu',
      'tabs',
      'appshell',
      'grid',
      'card',
      'stack',
      'group',
      'flex',
    ].includes(component) ||
    [
      'table',
      'nav',
      'main',
      'section',
      'article',
      'aside',
      'form',
      'dialog',
      'ul',
      'ol',
    ].includes(tag) ||
    [
      'table',
      'grid',
      'treegrid',
      'navigation',
      'dialog',
      'alertdialog',
      'region',
      'main',
      'form',
      'list',
      'listbox',
      'menu',
      'toolbar',
    ].includes(role)
  );
}

function runtimeReplacementFor(
  supersededSpec,
  source,
  asset,
  options,
) {
  const replacements = DESIGN_SYSTEM_SPECS.filter((spec) =>
    supersededSpec.supersededBy.includes(spec.key),
  );
  if (supersededSpec.key === 'data-table') {
    const table = classifyRuntimeTableAsset(asset, options);
    if (table.status !== 'classified') {
      return {
        spec: null,
        identity: null,
        status: table.status,
        diagnostic: `${table.diagnostic} ${supersededSpec.supersessionUnresolvedReason}`,
        evidence: table.structure
          ? {
              matchedBy: table.matchedBy ?? null,
              structure: structuredClone(table.structure),
            }
          : null,
      };
    }
    return {
      spec: replacements.find(
        (spec) => spec.key === table.semanticKey,
      ),
      identity: `dom-structure:${table.semanticKey}`,
      status: 'classified',
      diagnostic: null,
      evidence: {
        matchedBy: table.matchedBy,
        structure: structuredClone(table.structure),
      },
    };
  }
  if (supersededSpec.key === 'divider-layout') {
    const divider = classifyRuntimeDividerAsset(asset);
    if (divider.status !== 'classified') {
      return {
        spec: null,
        identity: null,
        status: divider.status,
        diagnostic:
          `${divider.diagnostic} ${supersededSpec.supersessionUnresolvedReason}`,
        evidence: divider.structure
          ? {
              matchedBy: divider.matchedBy ?? null,
              structure: structuredClone(divider.structure),
            }
          : null,
      };
    }
    return {
      spec: replacements.find(
        (spec) => spec.key === divider.semanticKey,
      ),
      identity: `runtime-structure:${divider.semanticKey}`,
      status: 'classified',
      diagnostic: null,
      evidence: {
        matchedBy: divider.matchedBy,
        structure: structuredClone(divider.structure),
      },
    };
  }
  const matches = new Map();
  for (const spec of replacements) {
    if (
      spec.legacyRuntimeSubtypes?.includes(source.semanticSubtype)
    ) {
      matches.set(spec.key, `subtype:${source.semanticSubtype}`);
    }
  }
  const identitySignals = [
    ['component', source.runtime?.component, 'components'],
    ['role', source.runtime?.role, 'roles'],
    [
      'native-type',
      source.runtime?.nativeSemantics?.type,
      'nativeTypes',
    ],
  ];
  for (const [label, rawValue, identityKey] of identitySignals) {
    if (typeof rawValue !== 'string' || rawValue.length === 0) {
      continue;
    }
    const value = rawValue.toLowerCase();
    for (const spec of replacements) {
      if (
        spec.legacyRuntimeIdentities?.[identityKey]
          ?.some((candidate) => candidate.toLowerCase() === value)
      ) {
        matches.set(spec.key, `${label}:${rawValue}`);
      }
    }
  }
  if (matches.size === 1) {
    const [[key, identity]] = matches;
    return {
      spec: replacements.find((spec) => spec.key === key),
      identity,
      status: 'classified',
      diagnostic: null,
    };
  }
  const baseDiagnostic =
    supersededSpec.supersessionUnresolvedReason ??
    'The superseded semantic family lacks a recognized replacement subtype; recollect or classify lifecycle, placement, interaction, and accessibility before using this observation as semantic proof.';
  if (matches.size > 1) {
    return {
      spec: null,
      identity: null,
      status: 'conflict',
      diagnostic:
        `Conflicting normalized runtime identities match multiple replacement semantic families (${[...matches.keys()].join(', ')}). ${baseDiagnostic}`,
    };
  }
  return {
    spec: null,
    identity: null,
    status: 'unresolved',
    diagnostic: baseDiagnostic,
  };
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
      components: ['NavLink', 'NativeLink', 'NativeNavigation', 'Tabs', 'Pagination', 'Stepper'],
      gap:
        'No configured component, adapter, or native navigation source evidence was discovered. Route/workflow metadata alone is not visual-pattern evidence.',
      limitation:
        'Only configured source-backed adapters qualify; route metadata and static frequency do not establish navigation intent.',
    },
    {
      id: 'typography',
      label: 'Typography',
      components: ['Text', 'Title', 'ThemeFontToken'],
      gap:
        'No configured Text or Title component source evidence was discovered.',
      limitation:
        'Text and heading components do not prove a font system. Only an explicitly discovered theme/CSS font-family token can add font-treatment evidence; absence remains visible.',
    },
    {
      id: 'data-display',
      label: 'Data display',
      components: ['Table', 'NativeTable', 'InventoryTable', 'Menu', 'ReportMenu', 'EmptyState'],
      gap:
        'No configured Table component source evidence was discovered.',
      limitation:
        'The candidate covers source-backed table structure and treatment variants, not every chart, list, grid, loading, or empty-state family.',
    },
    {
      id: 'inputs-forms',
      label: 'Inputs and forms',
      components: [
        'TextInput', 'Textarea', 'NativeInput', 'NativeTextarea',
        'NumberInput', 'PasswordInput', 'Select', 'NativeSelect',
        'MultiSelect', 'Checkbox', 'Radio', 'Switch',
      ],
      gap: 'No configured input or form-control source evidence was discovered.',
      limitation:
        'Component identity does not prove label quality, validation behavior, or form workflow correctness.',
    },
    {
      id: 'feedback-overlays',
      label: 'Feedback and overlays',
      components: [
        'Modal', 'Drawer', 'Alert', 'Notification', 'Loader', 'Skeleton',
        'Badge', 'Tooltip', 'Popover', 'Menu',
      ],
      gap: 'No configured feedback or overlay source evidence was discovered.',
      limitation:
        'Runtime state and focus behavior require Browser evidence; static discovery records implementation families only.',
    },
    {
      id: 'layout-spacing',
      label: 'Layout and spacing',
      components: [
        'Stack', 'Group', 'Grid', 'Flex', 'Box', 'Paper', 'Card',
        'Center', 'AppShell', 'Divider',
      ],
      gap: 'No configured layout or spacing primitive source evidence was discovered.',
      limitation:
        'Primitive frequency is not a canonical spacing system; token and runtime layout evidence remain distinct.',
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
          ({ patternFamily, supersededBy }) =>
            patternFamily === family.id && !supersededBy,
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
    ...(spec.supersededBy
      ? {
          supersededBy: spec.supersededBy.map(semanticPatternId),
          supersessionReason: spec.supersessionReason,
          reviewState: 'superseded-reconciliation-required',
        }
      : {}),
    ...(spec.runtimeContextOnly
      ? {
          runtimeContextOnly: true,
          runtimeClassificationRequirement:
            spec.runtimeClassificationRequirement ??
            'Lifecycle, placement, interaction, and accessibility context must be observed; component identity alone remains unresolved.',
          legacyRuntimeSubtypes: [
            ...(spec.legacyRuntimeSubtypes ?? []),
          ],
        }
      : {}),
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
    if (props.variant === 'light') {
      return unresolvedResult(
        base,
        'The library light variant identifies an implementation, not a Quiet treatment or supporting purpose.',
        [semanticPatternId('quiet-action')],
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
    if (component === 'Alert' || component === 'Notification') {
      return unresolvedResult(
        base,
        `${component} component identity does not establish persistent guidance, local validation feedback, or transient notification lifecycle; only explicit runtime context can classify this occurrence.`,
        [],
      );
    }
    if (['Table', 'NativeTable', 'InventoryTable'].includes(component)) {
      return unresolvedResult(
        base,
        `${component} source identity does not establish flat rows, grouped column headers, sectioned body groups, or expandable detail; only hash-bound runtime DOM structure can classify this occurrence.`,
        [],
      );
    }
    if (component === 'Divider') {
      return unresolvedResult(
        base,
        'Divider source identity does not establish vertical inline separation, labelled horizontal section structure, or an unlabelled horizontal rule; only hash-bound runtime role, label, and geometry evidence can classify this occurrence.',
        [],
      );
    }
    const textEvidence = [
      ...(membership.evidence?.text ?? []),
      ...Object.values(membership.evidence?.props ?? {}).flat(),
    ].join(' ');
    const designSystemKey =
      component === 'Menu' &&
      /\b(?:report|download|export|csv|excel|pdf)\b/i.test(textEvidence)
        ? 'report-data-menu'
        : component === 'Menu'
          ? 'contextual-overlay'
          : DESIGN_SYSTEM_SPECS.find(
              (spec) =>
                !spec.supersededBy &&
                spec.components.includes(component),
            )?.key;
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
    'runtime-context': 2,
    'source-review': 3,
    'prohibit-later': 4,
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
