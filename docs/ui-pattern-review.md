# UI-pattern declaration and review

The **UI patterns** tab separates implementation discovery from human policy.
It covers controls/components, interaction behavior, styling, spacing/layout,
and iconography.

The default catalog review is semantic: it leads with plain-language intent
such as **Primary button**, **Row action button**, **Text treatment**,
**Heading hierarchy**, and **Data table** when the configured discovery
evidence supports them. A semantic pattern can group several component/property
matchers and can classify individual occurrences when one matcher contains
mixed intent. Its stable ID uses the intent key, such as
`ui-pattern.semantic.primary-action`; changing the friendly display name does
not change that ID.

An implementation matcher is different. It records a component and observed
properties such as `Button` with a particular size and variant. Matchers are
deterministic source evidence, not design intent and not one row per source
occurrence. Linked variants remain nested under their semantic pattern.
Matchers with no semantic relationship appear only in the separate
**Unmatched/raw evidence** view; neither kind inflates the catalog count.

## Artifacts and authority

`ux-guard patterns prepare-review` creates three versioned JSON artifacts:

- `ux-guard/ui-pattern-candidate.json` is generated candidate evidence. It
  records semantic pattern candidates, deterministic raw matcher variants,
  exact current memberships and source locations, visual references,
  ambiguity groups, and scan provenance. It is not policy.
- `ux-guard/ui-pattern-review.json` is authoritative human pattern intent.
  Decisions are `candidate`, `approved`, `prohibited`, or `tolerated-debt`,
  with optional rationale and allowed contexts.
- `ux-guard/ui-pattern-catalog.preview.json` is a synchronized generated view
  of candidate facts plus saved intent. It is explicitly inactive and does not
  enable enforcement.

The use-case candidate, saved review, and catalog preview are separate files.
Saving a pattern decision does not rewrite use-case review decisions. The
Audit tab and generated Markdown are read-only renderings, not authorities.

Every artifact has `kind`, `version`, and a canonical content hash.
Implementation and debt IDs have the form
`ui-pattern.<category>.<matcher-hash>` and derive only from canonical match
criteria. Semantic IDs have the form `ui-pattern.semantic.<intent-key>`.
Reordering source files or occurrences therefore does not change IDs. Usages
retain one-based file, line, and column locations.

Saving a candidate as `approved`, `prohibited`, or `tolerated-debt` records
authoritative reviewed intent. Merely generating or viewing a candidate does
not approve it. A semantic candidate remains pending in compliance until the
user explicitly chooses a decision and saves.

## Semantic intent, modifiers, and states

Semantic patterns answer **why and when** a control exists. Implementation
matchers answer **how current source spells it**. Each semantic candidate
therefore includes:

- a friendly name, purpose, when-to-use and when-not-to-use guidance;
- a proposed canonical component, properties, and visual style;
- density modifiers, supported states, accessibility requirements, and
  allowed contexts;
- source membership coverage, visual specimens, raw matcher relationships,
  migration order, confidence, and unresolved decisions.

Size and density are modifiers, not separate intent patterns. The supported
modifiers are `standard`, `compact`, and `dense-row`. Normal, hover,
keyboard-focus, selected, loading, disabled, and responsive behavior are
states or variants of the same intent. Product-themed specimen images retain
those state labels when they are surfaced through a semantic candidate.

The built-in `action-buttons-v1` candidate profile proposes ten friendly
action patterns. It never turns the proposal into policy:

1. Primary button
2. Secondary button
3. Quiet button
4. Inline action
5. Choice button
6. Destructive button
7. Toolbar icon button
8. Row action button
9. Inline utility button
10. Panel toggle

The broader `design-system-v1` profile preserves those stable action IDs and
adds source-backed families only when their configured components, explicit
adapters, native semantics, or notification-call adapters are discovered:

- `Text` supports **Text treatment**;
- `Title` supports **Heading hierarchy**;
- `Table` source identity exposes a superseded broad **Data table** record,
  while hash-bound runtime DOM evidence independently classifies standard
  tables, grouped column headers, sectioned bodies, expandable detail, and
  proven compound structures. Nested tables are classified separately, and
  clipped container fragments without enough visible header/body structure
  remain no-action context instead of element proof;
- navigation includes application links/navigation, Tabs, Pagination, and
  Stepper;
- inputs/forms include text, number, password, select, multi-select,
  checkbox, radio, and switch families;
- feedback/overlays include Modal, Drawer, contextual guidance alerts, inline
  validation/error feedback, toast notifications, Loader, Skeleton, Badge,
  Tooltip, Popover, and Menu;
- layout/spacing includes Stack, Group, Grid, Flex, Box, Paper, Card, Center,
  AppShell, and runtime-classified vertical inline separators, labelled
  horizontal section dividers, and unlabelled horizontal dividers. The broad
  Divider record is superseded read-only, and its decision is not inherited by
  those independently reviewable structures.

Family coverage is explicit. Missing configured navigation evidence produces
an evidence gap, not an invented candidate. Only configured native and wrapper
adapters qualify. Text and Title usage supports component-level typography
patterns, but does not prove a font family or complete token system; an
explicit theme/font token must be discovered separately. Component frequency
never makes a family canonical.

Feedback semantics are classified by behavior rather than iconography or
component name:

- `ui-pattern.semantic.contextual-guidance-alert` is persistent guidance or
  warning embedded in a page, panel, or dialog;
- `ui-pattern.semantic.inline-validation-feedback` is persistent local
  validation/error feedback tied to a field, form, table, or bounded region;
- `ui-pattern.semantic.toast-notification` is a transient event-result overlay
  or status notification, commonly dismissible or timed.

An information/severity icon communicates severity, not lifecycle. A `×`
communicates dismissal, not a semantic family. Placement, lifecycle,
interaction, and accessibility behavior establish the classification. Static
`Alert` or `Notification` identity therefore remains unresolved; an explicit
runtime subtype may establish a relationship for the observed element without
transferring that intent to every source occurrence of the component.

Boolean controls are likewise reviewed by behavior rather than shape:

- `ui-pattern.semantic.checkbox-selection` stages an independent checked value,
  commonly for later form or task commit;
- `ui-pattern.semantic.switch-toggle` changes an immediate binary on/off state;
- `ui-pattern.semantic.radio-choice-group` selects exactly one option from a
  mutually exclusive labelled group.

The old `ui-pattern.semantic.boolean-choice-field` remains only as a read-only
compatibility record. Exact normalized Checkbox, Switch, and Radio component
identity, native input type, or accessibility role may reconcile existing
runtime evidence to one replacement. Conflicting or custom identities remain
unresolved; square, pill, or circular appearance never establishes behavior.
Static source identity is source-backed implementation evidence and is not
presented as proof that the control was observed at runtime.

## Discovery and inherited debt

Component discovery groups configured components by component name and the
configured meaningful property combination. Debt discovery groups by scanner
rule. It never turns each occurrence into a separate pattern.

Consumers may configure review-only `reviewProps`, such as `color`, in
addition to operational baseline `props`. Literal and conditional review
values become part of raw review matchers; unknown expressions remain
`dynamic`. Non-matcher `evidenceProps`, such as `component`, `aria-label`, or
`aria-description`, and discovered visible text support occurrence
classification. Expanding a matcher with `reviewProps` records the prior
coarser matcher as a provenance-linked alias. Migration fans an exact prior
raw decision out to every alias-linked successor without changing semantic
pattern IDs. Conditional literal branches may produce two raw matcher
memberships at one source occurrence. The candidate accounts for every
membership and separately reports unique source occurrences and duplicate
conditional memberships.

Raw matchers can mix intent. A small outlined icon matcher can contain edit,
add, and red delete actions; a subtle icon matcher can contain utilities,
panel controls, and destructive work. The candidate records evidence-backed,
provisional, and unresolved occurrence groups rather than assigning false
certainty. Literal red is evidence, not intent. A red text Button is proposed
as Destructive only when source wording names a destructive action. Red
navigation, status, dynamic color, and icon-only controls remain unresolved
with counts and examples visible for source review.

The configured pattern baseline remains a historical growth baseline; it is
not an approved pattern catalog. During migration, only debt already encoded
in that baseline is represented as inherited `tolerated-debt`, with exact
per-file limits and explicit baseline provenance. This preserves legacy
growth checks without silently approving debt. Component patterns and other
unclassified discoveries begin as `candidate`.

`patterns prepare-review` refuses to overwrite any existing pattern artifact.
Regeneration therefore cannot erase saved decisions.
`patterns migrate-semantic-review` upgrades an existing raw review or refreshes
an existing semantic review by stable ID and matcher alias. Semantic and debt
decisions retain their exact decision objects. Existing raw decisions move to
`legacyImplementationDecisions`; they remain recorded and available for legacy
audit compatibility, but they do not silently decide the semantic candidates.
The migration refuses raw matcher loss without a provenance-linked alias and
does not increment a human review revision or activate policy.

For an advisory working-tree verification that must not rewrite the saved owner
review, pass `--ui-pattern-review-output <path>` to write the migrated binding
to a clearly separate shadow artifact. Open that candidate with
`review --ui-pattern-review <path>`. Saving from that session writes only the
named shadow review; the default owner review remains untouched.

When a broad semantic family is superseded, its stable compatibility record
and any exact saved decision remain read-only and visible for reconciliation.
The decision is never copied to replacement IDs. Each replacement begins as
independent owner-review work. Granular evidence dispositions also remain on
their original semantic ID; only stable, semantically valid observation
identity may be reconciled, and changed targets surface as new, missing, or
conflicting evidence rather than inheriting silently.

Evidence reconciliation prefers exact observation IDs. During a supported
migration with both the saved review's hash-bound candidate and the refreshed
candidate available, it may also re-key an observation when there is exactly
one old and one new element proof in the same semantic family, implementation
variant, journey checkpoint, runtime semantics and interaction state, geometry,
clipping, and proof eligibility. Stable element and paint identities take
precedence; if both changed, full unoccluded attestation and the stronger
structural and semantic continuity fields must still match exactly. The
migration records both candidate bindings, observation identities, snapshots,
DOM-snapshot digests, and whether an observation override was preserved.
Later refreshes retain these records as history, never as input to matching.

Ambiguous matches, missing continuity fields, changed interaction state or
geometry, context-only evidence, and superseded semantic families remain
explicit owner reconciliation. Screenshot pixels, labels, bounding boxes, or
record counts alone never establish continuity. This migration does not change
capture fingerprints, transfer approval across taxonomy IDs, accept new
evidence, or weaken candidate, approval, and save-time concurrency guards.

The five inherited debt categories remain separate reviewed debt patterns
with their exact per-file limits. They are never merged into the semantic
catalog.

## Source, specimen, and runtime evidence

A consumer may generate actual product-themed specimens, named states,
representative runtime crops, and source-derived visual aids. Source
occurrences, canonical specimens, and approved-use-case runtime context remain
three separate evidence classes. Static source and specimens never imply that
a pattern was seen at runtime. The generated
manifest and images live in the consumer's assessment evidence area rather
than in the authoritative review JSON. Each candidate visual names a safe
repository-relative path, media type, dimensions, accessible description,
state, source provenance, and SHA-256. The review server serves only assets
declared by the current candidate, contained by the repository root, and
matching that hash. Every request still requires the session token.

Visual-manifest v2 distinguishes `element-observation` from
`checkpoint-context`. Element observations require a runtime component
identity, semantic association reason, stable element fingerprint, and a
positive integer crop fully inside the hash-bound checkpoint image. They also
require versioned paint attestation proving effective ancestor visibility and
opacity, viewport intersection, stable before/after-capture identity and
geometry, and at least two-thirds unoccluded coverage under the versioned
area-grid contract. The target's own descendants count as its paint; unrelated
overlays do not. Older records with sufficient sample counts are conservatively
re-evaluated at the same threshold, while missing or insufficient coverage
fails closed. Records below threshold remain no-action context labelled
`element-mostly-occluded`.

The review renders the element crop as the proof tile when it is large enough
to inspect. If either crop dimension is below 24 CSS pixels, it instead renders
at least a 96 × 72 checkpoint context crop with 24 pixels of padding, clipped
to the image bounds, and highlights the exact attested element rectangle. This
display rule applies to thin dividers, rules, icons, badges, and other tiny
elements without changing their proof eligibility or creating a nested-control
`focusRect`.

The review may magnify an attested `focusRect` only when its identity and
purpose belong to the observed atomic control. Table,
navigation, dialog, layout, and other container/composite evidence suppresses
nested-control detail with a diagnostic; nested controls require their own
observations. Runtime row disclosures may establish an expandable-detail Table
structure, but the Table tile explicitly does not prove that atomic disclosure
control. Legacy
assets and assets with missing, invalid, hidden, offscreen, stale, or occluded
attestation remain readable as checkpoint context, but are explicitly labelled
as not proving the named element. See `docs/ui-pattern-collector.md`.
Checkpoint context is a journey screenshot and DOM snapshot where no visible
element proof was established. It is a diagnostic only: it never inherits an
owner evidence disposition, enters accepted/effective evidence counts, or
blocks approval by itself. A family or implementation variant with only
checkpoint context still reports `Not enough element evidence`, because an
owner default cannot convert context into proof.

The review header exposes one context-aware save action for use-case or
UI-pattern intent. Choosing Approved for a semantic family accepts current
paint-attested element evidence through a family default while preserving
variant and observation exceptions. New, changed, flagged, insufficient, or
missing element evidence remains explicit and reopens review; legacy Approved
decisions load without fabricated granular evidence decisions until the owner
edits them.
Observations are grouped
by checkpoint without discarding their individual captions or provenance;
identical checkpoint bytes may still share one hash-bound server asset.

`patterns attach-visuals` validates
`ux-guard/evidence/ui-patterns/manifest.json`, reconciles entries
by stable pattern ID, and refreshes the generated candidate and inactive
preview. Visual fields are deliberately excluded from the candidate's
authoritative canonical identity: regenerated screenshots therefore do not
rewrite the review artifact, revision, decisions, rationale, or allowed
contexts. The manifest and each image remain independently hash-bound.

Every successful approved Browser journey must produce exactly one versioned
pattern-context envelope at stable checkpoints. An explicit `observed-empty`
envelope is valid. Coverage distinguishes journey absent, not executed,
collector unsupported, observed empty, observed unresolved, and observed
classified. Failed, unexecuted, and unapproved journeys cannot claim successful
context. Each observation retains route/checkpoint, a stable element
fingerprint, native role semantics, resolved adapter, state and props,
accessibility metadata, row/list/table/nav/form/dialog/layout ancestry,
screenshot and DOM references, and candidate/policy provenance. Row action
semantics require runtime row, list, or table ancestry; ambiguous controls stay
unresolved.

Manifest generation validates policy approval, successful journey-report
status, envelope multiplicity, candidate and policy hashes, routes,
checkpoints, and report provenance. Stale candidate/manifest inputs fail
closed. Deduplication is allowed only for truly identical observations.

Visuals support review; they do not prove compliance or activate policy.
Unavailable context must carry an explanation. Broad debt categories should
use a truthful representative aid rather than imply that every occurrence has
one visual meaning. Markdown and audit JSON may reference captions and hashes,
but never embed binary image data.

The canonical Primary specimen uses the product-primary filled blue Button.
The Destructive specimen visibly separates a subtle red trigger from a filled
red final confirmation with a consequence-oriented object label and secondary
Cancel action.

Successful Browser journey context can also establish approved-use-case
relevance. **Seen** requires a classified context asset with an explicit
Browser interface, use-case, journey, variant, successful execution, and
runtime payload, joined to approved use-case intent. Static source membership,
approval without a successful observation, unresolved controls, specimens, and
source-derived aids do not qualify.
**Not seen** means only that supplied approved-use-case journeys did not
observe the pattern; it never claims that the pattern is absent. Semantic
patterns and supporting implementation variants are counted separately.

Tab navigation requires a capture-time attested tab strip and identifiable
selected tab; a tab-panel crop cannot establish Tab navigation. The
tab strip is shown as proof when it qualifies, while the original checkpoint
remains inspectable. Secondary action popup-trigger advisories display
recorded semantics without changing families or blocking approval.

The read-only **Atomic-control coverage** overview separates linked
observations from potential unlinked sort, tab, pagination, and close
controls. It also distinguishes clipped, hidden, or unstable candidates and
checkpoints without comparable observations. The overview never creates proof,
decisions, or enforcement. Uncaptured interaction states are unknown.

## Granular runtime-evidence review

UI-pattern review v3 adds evidence dispositions without changing candidate or
catalog version 2. Versions 1 and 2 remain readable and retain their saved
pattern decisions exactly; no granular decisions are fabricated during load.
Legacy approved patterns remain valid until an owner edits that pattern's
evidence review.

An owner may set a semantic-family default for current evidence, a more
specific stable implementation-variant default, and a per-runtime-observation
override. The most specific decision wins. Dispositions are `correct`,
`misclassified`, and `not-enough-evidence`; excluded or insufficient evidence
requires rationale, and a misclassification may name a corrected semantic
target. The family policy decision `prohibited` remains separate and must not
be used to report bad evidence.

Each runtime observation is reconciled by its asset ID plus a snapshot of its
semantic and implementation IDs, element fingerprint, journey/checkpoint,
component/adapter, route, and evidence mode. A future rerun preserves exact
matches, marks unseen IDs as missing, marks new IDs as new, and creates a
conflict when an existing ID changes identity. New or changed evidence never
inherits a prior correction silently. Confirmed misclassifications,
insufficient evidence, and conflicts are excluded from effective semantic
evidence. Missing, new, conflicting, insufficient, and unresolved diagnostic
records block a newly edited aggregate approval until the owner resolves them;
confirmed misclassifications instead become actionable correction items.
An already saved approval with changed evidence still opens for inspection,
as long as its review is valid and bound to the current candidate. Viewing or
evaluating the draft preserves the saved decision and shows its blockers.
Saving runs the stricter proof and reconciliation checks and will not persist
the draft while those blockers remain.

The review UI explains semantic-family, implementation-variant, and individual
observation scope. It exposes component/adapter, variant, use-case/journey,
checkpoint, and evidence-status filters, plus expand/collapse controls for the
visible checkpoint groups. Groups are collapsed by default for large evidence
sets. Equivalent sightings use one representative tile, with their original
IDs, journey/checkpoint history, and individual editors available on expansion.
Equivalence requires matching stable element identity, recorded interaction
state, screenshot bytes, crop, and review state. Different pixels or states,
individual decisions, and conflicts remain separate. Filtering still matches
the original sightings. Only expanded groups create crop canvases, and checkpoint
pagination is bounded. Missing observations and variants require explicit acknowledgement.
This keeps bulk acceptance practical while preserving stable exceptions.

## Compliance semantics

The read-only **UI-pattern compliance** audit applies saved catalog intent:

- approved matching usages are compliant;
- prohibited matching usages are violations;
- tolerated debt within its reviewed per-file limit stays visible known debt;
- growth beyond a tolerated limit is a violation;
- candidate or unmatched usages remain pending classification and are never
  called compliant.

For semantic catalogs, findings group by semantic stable ID after that
candidate is reviewed. Raw matcher IDs remain available for preserved legacy
decisions and baseline compatibility. It is therefore possible during
migration to see a semantic candidate as pending while a separately reviewed
legacy raw decision still reports its own result; the latter does not approve
the former.

Violations are grouped by stable pattern ID and category with exact source
locations. Legacy baseline-growth results remain visible during migration.
The local review app presents these results in the dedicated **UI patterns**
area under **Audit**, with searchable compliance groups and stable selected-
pattern hash routes. Each pattern review detail links to that exact read-only
result, and each audit finding links back to the pattern declaration. The
top-level **UI patterns** tab remains the authoring view; its compact audit
status card never replaces or hides review actions.

Saving review intent does not activate the preview, enable enforcement,
establish a floor, create a waiver, or alter a baseline.

## Ratchet migration

Use the candidate as a review and migration queue, not as a bulk rewrite:

1. Resolve ambiguous occurrence groups from source and visual context.
2. Approve, prohibit, tolerate, or leave each semantic candidate pending.
3. Migrate evidence-backed variants in the candidate's proposed order.
4. Re-scan and reduce unresolved or non-canonical implementation evidence.
5. Activate catalog policy or advance an enforcement floor only in a separate,
   explicitly approved operation.

Do not make a baseline, floor, or waiver change merely to make a candidate
green. Candidate review and ratchet enforcement are separate lifecycles.
