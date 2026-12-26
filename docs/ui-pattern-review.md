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

Owner-facing names use plain language for what the evidence demonstrates.
For example, the shared dialog record reads **Modal dialogs** when only modal
dialogs are verified. A source matcher or a generic dialog role does not
establish a drawer; a verified drawer is labelled separately in the evidence.
Product-authored names and captions are retained, and display copy does not
change pattern IDs, decisions, or evidence provenance.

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

For Quiet, a raw `Button` variant such as `light` is an implementation sighting,
not evidence of appropriate low emphasis. The specimen illustrates an
implementation and its states; it does not prescribe a product palette.
Producers that already have a Quiet design recipe may declare the applied
treatment on the actual rendered button (`data-uxguard-action-treatment="quiet"`;
`"other"` records a known different treatment) and its source-confirmed purpose
(`data-uxguard-action-purpose="supporting"`; `"main"`, `"embedded"`, or
`"destructive"` record a mismatch when Quiet treatment is declared). These
optional declarations describe existing design and workflow facts; do not
generate them from a vendor variant, color, label, icon, or screenshot. The
checker requires the exact DOM node, stable native/ARIA state, paint, and a
verified archive. Disabled controls qualify only with the same treatment and
purpose evidence. Missing facts stay diagnostic; prior associations and
dispositions remain recorded and cannot substitute for qualification.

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

### Staged pattern refresh

For an advisory working-tree verification that must not rewrite the saved owner
review **or its candidate and preview**, select the exact saved review and
stage a separate bundle. The directory's parent must already exist inside the
repository. Use `attach-visuals` when source discovery is unchanged, and
`migrate-semantic-review` when discovery also needs reconciliation.

```sh
ux-guard patterns migrate-semantic-review \
  --ui-pattern-review ux-guard/owner-staged.json \
  --ui-pattern-history-root /path/to/verified-prior-pack \
  --ui-pattern-output-dir ux-guard/pattern-refresh
```

The bundle contains a generated candidate, a rebound copy of the saved review
at the same revision, and an inactive preview. Explicit selection requires
that review to exist and bind the selected candidate, even if the default
review file exists. Identical retries do not rewrite files; different or
incomplete output needs a new directory. Neither command makes decisions,
appends retirement receipts, changes policy, or promotes the bundle.

`--ui-pattern-manifest <path>` selects separately generated visual evidence.
Keep the input candidate's existing manifest, images, DOM, and report intact.
A new runtime manifest must bind the exact discovery candidate bytes as well
as its canonical identity and its executed journey report. Use
`--ui-pattern-bundle ux-guard/pattern-refresh` to consume the bundle in
`patterns`, `review audit`, or `review rerun-*`; pass the same history root.
Normally this replaces `--ui-pattern-review`. If an audit supplies a journey report, it must
match the staged visual manifest's report. The CLI revalidates the historical
pack and current replacement independently; a receipt is history, not proof.
Missing or mismatched evidence cannot keep an approval valid.

After staging from the latest saved choices and closing any old writer, open the
bundle with `ux-guard review --ui-pattern-bundle ux-guard/pattern-refresh` and
the same history root. Save updates only that bundle's UI-pattern review and
preview; the existing use-case selection and the original UI-pattern files
are independent. Do not start a second owner review from the same snapshot
while the original is still accepting edits.

On new attachments, an archived Text entry claim backed by an exact attested
native radio node is retained as context, not text-entry proof. The raw
manifest, checkpoint and evidence identity remain immutable; this qualification
does not attest a replacement radio-family observation. Previously bound
candidates still rebuild under their original proof rules.

For a collector with fixed output paths, set `--ui-pattern-prior-pack-root
<repo-relative-dir>` with an explicit `--ui-pattern-manifest` and
`--ui-pattern-output-dir`. Before collection, preserve the currently selected
candidate, its manifest, images, DOM snapshots, bound report, exact journey
policy and any source files required by bound references in that directory at
their original repository-relative paths. The refresh checks the archived
policy bytes against the saved manifest and its parsed policy against the
archived report. It checks the new pack against the workspace policy; audit and
completion also require the selected trusted policy to match. The two policies
may differ. Neither pack is rewritten. This archive is not the (possibly
older) `--ui-pattern-history-root` used to verify retirement receipts, and
independently valid policies do not permit changed observations to inherit
approval or waive the stricter continuity checks below.

For an existing retirement receipt across a policy change, also preserve the
receipt archive's own bound report and exact policy. Its use-case journey
definitions, coverage, and observation rules must be identical to the new
policy for the proof's use case. The saved receipt and its old and new captures
still undergo the existing proof checks. A compatible legacy report can be
read here as archive evidence, not used as current audit or scoring input.

When both packs prove a passive element's unchanged local accessibility
relationship, the refresh can reconcile a regenerated ID for the same
reviewed observation. The runtime captures must bind the same report and
policy and the new capture must name the exact selected prior candidate.
The same route, journey, checkpoint, classification, visible geometry,
paint qualification, role, content and DOM structure are required. The
captured IDREF must uniquely resolve within the element's subtree in each
pack, to the corresponding node with the same meaning. Bare IDs, dangling
or multiple targets, other references to the renamed IDs, and unqualified
captures are not accepted. The proof is output as
`verifiedLocalIdContinuities`; it does not remap that saved snapshot,
record a retirement, or approve a new observation.

To revalidate such a bundle, supply `--ui-pattern-bundle <dir>`,
`--ui-pattern-prior-pack-root <dir>` and the original
`--ui-pattern-review <path>` together to `review audit` and
`review rerun-complete`. The CLI reconstructs the staged review from that
exact saved authority, including its bound candidate path, and checks both
packs again. A proof printed by a previous command is not an input and cannot
substitute for either pack.

Legacy in-place refresh and `--ui-pattern-review-output <path>` keep their
original behavior for reviews without retirement receipts. The legacy shadow
option alone does not stage the candidate or preview and is not the path for
receipt-bearing reviews.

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
to inspect. If either crop dimension is below 24 CSS pixels, it shows a
magnified, unmarked crop of the verified element alongside a checkpoint
context crop (at least 96 × 72, with 24 pixels of padding, subject to image
bounds). An outline locates the element in context without painting over its
pixels. Nearby controls are not part of the proof. The recorded label is
reported separately from the pixels; a clipped label in the original capture
remains clipped. This display rule does not change proof eligibility or
create a nested-control `focusRect`.

In the enlarged runtime preview, **Show full screenshot** keeps the original
checkpoint image and outlines the verified crop. The preview names the
recorded target when text is available. Context-only captures show that
label without an outline or a claim that the target was verified.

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
UI-pattern drafts. Pattern intent, individual observation decisions, and
evidence defaults are separate. Choosing **Approved** never creates an
evidence default; accepting a sighting stages only that decision. An explicit
default under evidence controls applies to the bound current sightings in
that scope, preserving variant and individual exceptions. Save commits the
pending edits together, without activating policy.

The **Secondary button** detail distinguishes the neutral bordered style
reference, optional supporting-action examples, and the separate pattern-wide
intent. Related popup and unclassified sightings are context, not a required
owner checklist. The native Review can record Secondary button intent without
accepting undecided sightings; it does not waive changed or missing prior
proof, capture requirements, or strict evidence-backed checks downstream.
Legacy decisions and existing explicit evidence defaults are preserved.
Observations are grouped
by checkpoint without discarding their individual captions or provenance;
identical checkpoint bytes may still share one hash-bound server asset.

New visual attachments qualify **Stack layout** from the observed column
adapter, a fully contained paint-attested container, and two or more distinct
content branches in its exact hash-bound DOM. A single wrapped widget, a field
with its own help text, and an ungapped plain-text cluster such as a KPI value
and unit remain checkpoint context. The same applies when the crop cannot show
the whole composition and there are no independently measured child bounds.
This is composite layout evidence, not proof of any nested control. Existing
candidate attachments retain their original proof rules; applying the new rule
to an existing capture is a staged reattachment, not a rewrite or a new
approval. The original observation ID, crop, image, DOM and any owner history
are kept for inspection.

Use **Pattern family → Tabs / Tab navigation** in a concrete Tabs review.
The family groups two independent patterns, with no parent decision:
**Fixed in-page section tabs** (`ui-pattern.semantic.section-tabs`) switch
between predefined sections of the same page or item, and **Closable workspace
tabs** (`ui-pattern.semantic.workspace-tabs`) switch between open work areas
and let people dismiss a view without implying that its work is lost.
Selection, hover and the visible close affordance are states, not patterns.

Stage a copy from the latest saved bundle:

```sh
ux-guard patterns attach-visuals \
  --ui-pattern-bundle ux-guard/current-review \
  --ui-pattern-output-dir ux-guard/staged-tabs-review \
  --ui-pattern-tabs-model
```

Provide the same `--ui-pattern-history-root` if the saved review requires it.
Open the output with `review --ui-pattern-bundle ux-guard/staged-tabs-review`
and the same other review bindings. This option is staged-only; existing
unversioned reviews still show the original combined gallery. Later staged
refreshes keep the concrete model for this selection.

Classification uses exact captured DOM, an attested tab strip and selected
tab, reciprocal tab-to-panel relationships, and the checkpoint inventory
of painted close controls where workspace ownership is present. It does not
use a route, caption, or raw component name as proof of the concrete pattern.
Captures that do not establish either variant are inspectable as **Unclassified
Tabs evidence**, without a decision control. The original observation IDs,
images, DOM, source matcher and manifest are unchanged. A classified projection
uses the concrete semantic ID with lineage to the original semantic ID; it
does not assert whether that pattern is appropriate for the placement.

The earlier combined review remains accessible as read-only history, with
its exact explicit decision, evidence snapshots, dispositions, and notes
when present. None transfers to either concrete pattern. An existing
decision on an equivalent concrete ID stays with that ID on refresh.

**Pattern family → Text entry** likewise groups three separate decisions:
**Search field** finds or narrows items, **Single-line form field** collects
a short task value, and **Multiline text entry** collects longer form text.
Size, add-ons, focus, and validation are not separate patterns. A textarea
alone does not establish a form or a message composer.

Use `patterns attach-visuals --ui-pattern-text-entry-model` with a saved
bundle and a new `--ui-pattern-output-dir`. Classification requires an
identified, paint-attested editable control in the exact captured DOM.
Native search semantics establish Search purpose. When a plain textbox is
known from a separate source-to-capture check to control search results, add
`--ui-pattern-search-observation <observation-id>@<manifest-sha256>` for
that exact capture (repeatable, digest without the `sha256:` prefix). Do not
add this binding based on placeholder wording, an icon, or a route alone.
Source can establish intended use, not that typing or filtering was observed.
Controls without qualified purpose, including retained radio context, remain
inspectable apart from decisions. The read-only combined Text entry decision
and its evidence notes are kept by ID; no concrete approval is inherited.

For missing Badge source-variant links, staged `--ui-pattern-badge-match`
requires an attested, text-backed Badge with consistent `light` color
tokens in its exact DOM and a unique compatible static variant. It changes
derived review association only: it preserves raw capture, original
observation identity and existing owner dispositions. When a verified exact
source occurrence uses a dynamic color and a literal match is unavailable,
use `--ui-pattern-badge-source-variant
<observation-id>@<manifest-sha256>=<variant-id>#<occurrence-id>` (repeatable).
This binds a single verified observation to an existing static source member;
`dynamic` is not a wildcard for unverified captures. Unresolved Badge links
remain approval blockers, grouped as a matching issue with a jump to the
filtered evidence. These staged options neither approve any pattern nor
rewrite the archive, and observation bindings do not carry to a new manifest.

**Inline action** also remains one family. **Expand/collapse** describes
explicit `aria-expanded` and `aria-controls` on the exact attested button
in the hash-bound DOM, not evidence that a click occurred. The same collapsed
row control template can share one tile within a checkpoint image while
every row target and its individual editor remain available on expansion.
Open states, different templates, and individually reviewed or conflicting
observations remain separate.

A plain button does not establish what its handler does. For already verified
commands, pass `review --ui-pattern-command <observation-id>@<manifest-sha256>`
once per observation (the 64 lowercase hex characters, without `sha256:`).
Only matching, paint-attested Inline action buttons in the exact attached
pack appear under **Commands**. Without matching evidence or an annotation,
the button remains under **Behavior not established**. Labels and grouping
are display only; no candidate, saved decisions, or scoring rules change.

For independent review, stage `patterns attach-visuals` with
`--ui-pattern-inline-model`, `--ui-pattern-output-dir`, and the repeatable
`--ui-pattern-command <observation-id>@<manifest-sha256>` for exact verified
commands. **Inline controls** is a filter, not an approval. It lists **Inline
command** and **Inline expand/collapse** as separate patterns, even when both
use a subtle button. Details and Close are two states of expand/collapse.
Captured button style tokens distinguish implementation choices such as `xs`
and `compact-xs` within a pattern; they do not establish behavior or add an
approval.
Captures with no established behavior stay inspectable as unclassified context
and never support or block either pattern's approval. Earlier combined
decisions and all their evidence dispositions remain read-only history;
nothing is inherited by either new pattern.

The staged candidate records command annotations against the manifest they
qualify. Same-pack reattachment and normal review startup reuse the exact
annotations; a different pack does not inherit them. No capture, audit,
policy activation, or new approval is part of staging.

Each verified Inline action evidence group shows its own proposed
**When to use** and **When not to use**. Commands act on nearby items;
disclosures show or hide related content. Unverified groups get no
behavior-specific guidance. Usage guidance does not set product policy or
check whether a pattern is used in the intended place.

For an archive-backed **Inline utility button** review, prefix the observation
ID in `--ui-pattern-command` with `picker-trigger:` or `chat-reset:` when
independently verified intent is needed. The bound manifest, successful
journey, checkpoint image, paint, and exact DOM must still agree. A Select
adornment needs the closed button and its associated listbox input. A button
advertising a collapsed dialog is shown as a closed trigger of unknown
purpose unless there is independent evidence of intent. The reset annotation
identifies the command, not a recorded activation.

The utility view keeps the original crops, dispositions, and notes
inspectable without a generic family approval control. Qualified closed
utility triggers appear under the optional **Reference evidence** disclosure;
inspecting them requires no action. Unknown purpose and recorded evidence
issues remain visible, and the Clear chat design note does not request a
decision.

To correct a verified Select picker association in the exact selected archive,
pass `--ui-pattern-select-picker-reference <repo-relative-witness.json>` to
staged `patterns attach-visuals` or staged `patterns migrate-semantic-review`.
The witness binds the original trigger, separately attested Select field, and
one provisional source occurrence to the selected manifest and exact source
digests. The trigger no longer counts as utility evidence or membership. It is
an optional reference with its original disposition on **Select field**, not
proof for Select, an opened list, or a transferred decision. Same-archive
staging does not infer a new association from a legacy display annotation.

For independently confirmed popup purpose, add a repeated
`--ui-pattern-popup-purpose (field-help|utility):<id>@<manifest-sha256>` to
`patterns attach-visuals --ui-pattern-output-dir <dir>`. Bind the exact
observation after checking its implementation or behavior, not by icon,
name, or position alone. The closed button must match the executed archive,
including DOM, paint, and image; field help also requires a unique captured
field association. Utility triggers remain supporting context. Field help
gets a separate **Field help button** candidate with its own usage guidance
and only its qualified trigger sightings. Those sightings do not prove
anything about the opened popup. The raw observations and saved review
history remain intact; no disposition or approval moves to the new pattern.
On a new manifest the candidate ID remains stable, but purpose annotations
and sightings must qualify again.

Pass `--ui-pattern-inline-layout-proof` to a staged pattern refresh with a
saved bundle and a new `--ui-pattern-output-dir` to qualify the selected
archive's **Inline and flexible layout** and **Inline utility button**
evidence. Layout needs an exact captured DOM node, a fully bounded painted
flex row, and independent content branches. A navigation child or a control
label is context, not a second layout observation. Arrangement captions
describe the wrapper; they do not prove child paint, behavior, or usage.
Inline utility requires independent purpose evidence tied to the exact
bounded button capture. Pickers, state controls, row actions, unknown
popups, and annotated but unreviewed reset commands are not interchangeable
utility proof. Original captures, raw matcher membership, source inventory,
and saved review history remain separate. This does not collect new evidence
or make new decisions.

For an existing, verified visual archive, run
`patterns attach-visuals --ui-pattern-bundle <selected> --ui-pattern-output-dir <new> --ui-pattern-layout-references`
to stage the same observations as **Implementation references**. Flex/Group
are inline arrangement and Stack is vertical arrangement; Box/Paper/Card
are surfaces or shells. Their bounded sightings and context remain
inspectable under the same IDs, but do not enter pattern approval, use-case
relevance, or advisory compliance. A wrapper cannot supply evidence for a
child control or inherit a concrete pattern's approval. Previous decisions
and evidence notes remain read-only history, with no transfer. The reference
projection preserves the archived producer's original manifest and does not
recollect runtime evidence.

Use `patterns attach-visuals --ui-pattern-bundle <selected> --ui-pattern-output-dir <new> --ui-pattern-text-reference`
to stage the broad **Text treatment** record as **Text component**, an
implementation reference. Its stable ID, source memberships, matchers, and
bounded and context-only captures remain inspectable. A shared text component
or size does not establish a typography rule: prose, metadata, numbers, links,
and IDs can use the same primitive for different purposes. This projection
does not create narrower patterns or change Heading hierarchy or other
independently reviewed patterns. Any earlier Text decisions or evidence
notes remain read-only history on the original ID, not approval, relevance,
or compliance evidence. Existing layout references stay in place; both
reference flags can also be used together. Subsequent staged discovery
preserves the selected reference scope.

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

For an unreviewed, unflagged element, **Accept this evidence** adds an
observation-only draft decision directly on its evidence card. **Save pattern
review** persists it; accepting evidence does not approve the pattern.
**Notes and other decisions** still offers notes, other dispositions, and
reset to the inherited decision. Changed identities and flagged or already
decided observations stay in this detailed review flow.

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

After a verified refresh, an occluded sighting can stop counting as current
proof without requiring acknowledgement. The original observation must still
be identifiable, and a unique, already-reviewed current proof must cover the
same passive element, implementation variant, route, journey, and state. A
different checkpoint can supply that proof only when the reviewed scope is
unchanged and neither sighting carries an individual decision. A new, changed,
ambiguous, or interactive observation cannot stand in for the old proof.
Candidate remains Candidate unless the owner explicitly approves it.

Existing observation snapshots do not contain runtime state. To verify the
comparison, open the review with `--ui-pattern-history-root <archive>`. Use the
exact prior `ux-guard/ui-pattern-candidate.json` and approved
`ux-guard/ui-pattern-review.json`, their bound visual manifest, and the original
screenshot and DOM files at their recorded paths. The current pack must also
have its bound executed journey report. An older archive without its report
bytes must still have the original manifest report/policy binding and the
matching saved observations and assets. The archive is never written. If the
comparison cannot be verified, the historical gap still blocks approval but
does not prevent saving other decisions with that family left Candidate.

The review shows non-blocking retirements separately from actionable historical
gaps. An explicit approval and Save preserves the old observation snapshot and
adds a receipt naming the archived and current evidence and the remaining
proof. A receipt is history, not proof: future reviews still verify coverage
against the current pack. Keep the original archive for that verification.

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
pagination is bounded. Uncovered missing observations and variants require
explicit reconciliation for approval.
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

### Reviewing new evidence after a re-audit

`patterns evidence-review` asks whether a new capture belongs to the saved
pattern or shows the same use as a proposed replacement. Expand **What
counts** for the approved definition and **Technical evidence** for the
capture identities. The page keeps partial choices in the same tab.
Recording a complete evidence draft does not change approvals.

**Carried forward automatically** requires verified original and current
packs, a unique equivalent capture in the same approved journey and pattern
scope, and an exact image or exact, fully painted target pixels. Matching
pixels alone do not qualify. Supported identity changes include an
isolated rename of a local accessibility relationship and a changed local
instance ID on an adapter-classified notification. For the latter, the
notification must be uniquely bound to unchanged markup in a portal at the terminal
`journey-complete` checkpoint, with the same recorded action sequence and
the same automation source bytes at both report-bound commits. An
unavailable source commit or an externally referenced ID cannot qualify.
Unrelated policy changes can coexist with a match only when each pack
validates under its own bound policy and the relevant case has the same
approved intent, coverage and rules. Missing, changed or ambiguous evidence
still requires review or a new capture.

A version 2 staged evidence draft records these matches separately from
human choices, including both observation IDs and the exact capture and
policy bindings. Attachment and audit recompute the matches; a serialized
receipt alone is not proof. Version 1 and earlier version 2 receipts keep
their original binding and decisions; an automatic match added later does
not replace an existing human choice. Neither format approves a pattern,
changes the archive, or activates a policy.

The desktop draft shows target crops with inline **Yes**, **No**,
**View in context**, and **Decide later**. The context view opens the
original screenshot, approved criteria, and capture metadata. **Yes**
means the control does the same job, with a matching interaction role and
meaningful state or impact, even if it is styled differently. An apparent
lookalike that does a different job is not the same use. A replacement
must also be able to stand for the archived use it would replace.
Repeated evidence is grouped
only when the verified control, semantics, and applicable scope match.
For example, the same recorded application navigation destination can
appear across journeys; a whole sidebar or different destination cannot
join that group. Each capture remains individually editable. **Yes to
remaining in this group** only fills unanswered rows that were not deferred
or flagged by the model. Optional `--review-workspace-session <file>`
opens the existing workspace directly on its **UI patterns** tab in a
new tab. Use cases and audit are available there. It doesn't start another
workspace, expose a cross-origin API, or merge its saved state.

#### One Review workspace

For a configured checkout with a prepared use-case review, add **Evidence**
to the same `ux-guard review` session:

```shell
ux-guard review --staged-evidence \
  --ui-pattern-review path/to/ui-pattern-review.json \
  --ui-pattern-prior-pack-root path/to/prior-pack \
  --ui-pattern-manifest path/to/current/manifest.json \
  --ui-pattern-output-dir path/to/evidence-draft \
  --no-open
```

Select the workspace's actual use-case `--candidate`, `--review`, and
`--preview` if they are not at the defaults. Supply
`--ui-pattern-history-root` when required by the saved pattern review and
`--ui-pattern-assessments` for optional, exact-pack suggestions. Both archives
must be in the same repository. The command checks the selected saved
pattern candidate, review, and catalog preview and verifies both evidence
packs before binding one private local session. **UI patterns** shows those
saved definitions and archived proof; **Evidence** uses the verified fresh
pack. Add `--base <trusted-ref>` and any existing Audit options (for example
`--journey-report <path>`) to enable **Audit** in this same workspace.
Audit checks the saved pattern catalog against its archived proof. Audit
measurements still use the trusted policy and the independently selected
Audit report; draft choices and the archive's report do not replace them.
Entering Evidence does not run an audit.

The Evidence tab keeps its own **Save draft** and **Record complete evidence
draft** actions. In Evidence, the Save keyboard shortcut checkpoints only
the draft. **Save pattern review** and **Save use-case review** remain
separate. Unsaved Evidence choices stay in the tab while navigating and
reload only for that same draft location and binding. There is no migration
from an older browser origin. Only point another session at the same output
directory if you intend to resume that exact saved checkpoint. The standalone
`patterns evidence-review` command and existing receipts still work.

#### Resume saved decisions after a rerun

Keep the old evidence pack, its exact working draft, and the saved review
archive. Prepare the rerun in a **different output directory**. With the
normal `patterns evidence-review` arguments for the new pack, add
`--format json --ui-pattern-handoff-from predecessor.json`. This explicit
action creates a successor work-in-progress checkpoint; it does not
submit the draft. Open that successor with the normal Evidence workflow
without `--ui-pattern-handoff-from`.

The local JSON file gives the old stage's coordinates, not its decisions:

```json
{
  "root": "../previous-checkout",
  "manifest": "evidence/browser/manifest.json",
  "review": "ux-guard/ui-pattern-review.json",
  "priorPackRoot": "evidence/archive",
  "outputDir": "evidence/previous-review",
  "checkpoint": "4:<64-character checkpoint SHA-256>"
}
```

Use the predecessor's exact checkpoint version shown in the draft API.
Supply `historyRoot` if its review needs a retirement archive;
`progressRoot` and `progressPath` can point at an independently stored
working draft. If the predecessor was prepared with explicit native
visual bindings, include its original `popupPurposes`,
`searchObservations`, `inlineCommands`, or `badgeSources` lists and the
applicable `tabsModel`, `inlineModel`, `textEntryModel`, or `badgeMatch`
switches. Both plans are rebuilt locally. Runners that already use
`planUiPatternEvidenceDraft` can call the packaged `handoffEvidenceProgress`
API with those native plans and checkpoint locations.

The handoff keeps a saved Yes or reasoned No only if its pattern criteria,
scope, action trace, purpose/state evidence, crop, and verified PNG and DOM
bytes still match. A replacement must match on **both** sides. Changed,
missing, ambiguous, and insufficient rows remain pending; model hints
are not carried as choices. The report names what was carried and why a
row was left behind. A later Save in the successor takes precedence over
retrying the handoff. The original slot and its decisions remain
unchanged. Directly opening an old slot against a new pack still fails;
the handoff does not carry receipts, style references, or approval and
does not change gates or scores.

#### Verify a separately captured observation

A trusted local runner using `verifyUiPatternRefreshApprovals(context)` from
`@edjbarron/ux-guard/ui-pattern-evidence-draft` can provide an optional
`context.supplementalProof` pin. Use it when the
primary run saw a control but did not obtain element proof, and a separate
run captured it fully. Do not copy observations between manifests.

- Set `version: 1`, `discoveryPath`, and `journeyPolicyPath`. Under
  `primary`, pin `candidateHash`, `reviewHash` (canonical), the exact
  manifest `report` reference, and all `{ path, sha256 }` envelope files
  (bare 64-character SHA-256).
- In `supplements`, each entry specifies its `root`, the exact `manifest`
  reference (`path`, `sha256`, `canonicalHash`), its `report` reference, and
  its own `envelopes`. It must have the same discovery, policy, commit and render
  profile. Under `archive`, set `root`, `candidateSha256` and
  `reviewSha256` (bare file hashes), and use `paths` if the archived
  candidate and review are not at their default paths.
- Each pack's `links` entry names `patternId`, `fromObservationId` (one missing
  archived proof), `primaryObservationId` (the matching context-only
  sighting), and `toObservationId` (the separate painted element).
  Existing `links` still support only native local accessibility and
  terminal-notification ID relationships.

Two optional arrays on each pack express different effects:

- `coverage: [{ patternId, observationId }]` fills just one current
  family-wide proof gap. The new capture must independently qualify at
  the primary checkpoint and viewport, with the same reviewed criterion,
  scope, membership snapshot and saved family or variant default. It can't
  stand in for a new membership judgment, an individual disposition on
  different evidence, or a historical sighting.
- `tabLineage` has the same fields as `links`. Use it for one archived
  Section or Workspace tab strip whose generated adapter IDs changed.
  The archived and supplemental strips must be fully painted with exact
  crop pixels, and both must agree with the exact primary wrapper on the
  underlying DOM graph. This includes tab order, accessible names, state,
  reciprocal panel wiring, panel content, and resolved ID relationships in
  the containing context. The archived and current journeys must have the
  same reviewed scope, recorded actions and committed automation bytes.
  Equal labels, screenshots, or observation IDs alone are not proof.

Supply pins from the runner's trusted configuration, not from suggestions or
the supplemental pack itself. `uiPatternRefreshApprovalReconciliations(context)`
reports current credit as `supplementalCoverage` and historical credit as
`supplementalProof`. Neither writes a receipt or changes the primary
observations, retirement witnesses, review decisions, style or score inputs.
Omit the pin to run the original standalone check.

#### Review a separately captured replacement

Use the existing staged Evidence review with
`--ui-pattern-replacement-proposal <repo-relative-json>` (`--format json`
for a read-only export through `patterns evidence-review`). The panel shows
the archived and current examples side by side, with verified crops and full
context links. By default it is read-only. A proposal is not historical
continuity, coverage credit, retirement, or approval.

Use the same version-1 pack coordinates as above, bound to the exact native
stage: add `kind: "ux-guard-evidence-replacement-proposal"` and the
`bindingHash` from the staged Evidence JSON. `primary.reviewHash` is the
native stage's migrated review hash **before** applying new draft choices.
Use explicit absolute pack roots from the trusted runner. Supply
`groups: [{ patternId, archivedObservationIds, currentObservationIds }]`
on each supplemental pack in place of `links`, `coverage`, or `tabLineage`.
Each historical ID must be an exact accepted observation still missing in
that pattern. Each current ID must independently qualify under the same
reviewed criterion, role, checkpoint, state, implementation variant and
render scope. The sets of observation scopes must match without ambiguity.
The history and its retirement witnesses stay bound; archive and current
journey policy digests are shown separately, not required to be equivalent.
Leave unrelated or unproven scopes out of the groups.

For a horizontally scrollable tablist, `proof: "visible-tab-controls"`
requires independently verified paint of the complete selected tab and a
unique painted atomic record for every tab in the exact captured strip.
Clipped tabs, unstable controls, or a tablist with unproved semantics do not
qualify. For a new, undecided grouped-header table with expanded detail,
use `pendingObservationId` instead of `archivedObservationIds`, exactly
one `currentObservationIds` entry, and `proof: "visible-table-composite"`.
The new capture must independently show the structural traits at the same
profile. This proves the visible structure, not every scrollable column.
It does not decide the original observation.

In the packaged runner, `planUiPatternEvidenceDraft(...).inspectReplacements(pin)`
returns the verified `metadata` and a pinned `image(id, side)` reader without
starting Review. To review an actionable proposal in the unified app, use
`review --staged-evidence` with the same stage and proposal arguments, plus
`--ui-pattern-replacement-policy <repo-relative-json>`. Start with this JSON,
using the verified proposal hash:

```json
{
  "kind": "ux-guard-prospective-replacement-policy",
  "version": 1,
  "proposalHash": "<proposalHash>",
  "receipts": []
}
```

An explicit Yes records one separate receipt bound to the exact group and
latest saved draft or ordinary receipt. Leave pending does not write
anything. After review, the trusted runner pins the disclosed `path` and bare
`sha256` in `receipts`. A draft change requires the group to be reopened against
that draft. A pinned Yes settles only the named obligation for this
prospective baseline: it does not change previous decisions, carry history,
set a style reference, or activate anything.

Run `patterns evidence-review --format json` with the same proposal and policy
to check the result without staging or activating a baseline. If earlier
independently verified supplemental proof also applies, pass its pin document
with `--ui-pattern-supplemental-proof <repo-relative-json>`. `prospective`
reports the approval gate's blocking count, receipt effects and eligibility;
an eligible result is not a recorded baseline approval. For packaged callers,
pass `prospectiveReplacementContext({root, path, plan, pin, policy})` to
`verifyUiPatternRefreshApprovals`, along with any separate `supplementalProof`.
Without the explicit policy and trusted receipt pins the standard check is
unchanged.

#### Optional model first pass

Use the same `patterns evidence-review` arguments with `--format json`
to export `assessmentRequest`. It identifies the exact current and archived
media and DOM hashes, crop bounds, matched DOM semantics, case and
checkpoint, and applicable pattern criterion. The version 2 request
supplies the saved core pattern purposes and a rubric for judging job,
role, state and impact separately from style. Give the relevant byte-checked
crops and context to a model you choose; the CLI does not choose a provider
or transmit data. Write a local `ux-guard-evidence-assessments` JSON document
with `version: 2`, the request's `bindingHash` and `requestSha256`,
`reviewer: { provider, model }`, and an `assessments` array. Each entry
must have the exact `id` and `observationSha256` of an assessed observation,
a `verdict` (`yes`, `no`, or `uncertain`), and a short evidence-based `reason`.
The model may abstain or omit observations. An input marked
`assessmentBlocked` cannot receive a Yes or No suggestion.

The optional `findings` array is independent of choices. Each entry has
the exact `id` and `observationSha256`, a `kind`, and a specific `reason`.
Use `style-alignment` only for a proven Yes where a visible treatment
appears out of step for the same job, after accounting for allowed states
and variants. When there is a verified comparison, use `reference` with the
other Yes observation’s `id` and `side: "current"`, or the same observation’s
`id` and `side: "previous"` for a verified replacement pair. Use
`catalog-coverage` only for a proven No with a distinct job that appears
uncovered by the supplied core definitions. Not every No is a gap: there
may be an existing better match or a legitimate reason for separate
treatment. Weak captures belong in evidence gaps, not either findings lane.
Older version 1 reports still replay against their exact original request
projection, without findings.

Open the interactive draft with `--ui-pattern-assessments <repo-relative-file>`.
Supported Yes and No suggestions start selected in a fresh draft, are
clearly attributed, and remain editable. Existing drafts and older tab
choices (including pending and skipped items) take priority; importing
suggestions does not fill them. **Save capture choices in progress** is an
explicit action that can keep these selections in one pass. Model attribution stays in the work
in progress, not the completed receipt. It is not approval or
automatic carry-forward.

**Advisory findings** can be filtered in the draft and inspected in
context without any additional decision. **Download findings JSON** (or
run `--format json --ui-pattern-assessments <repo-relative-file>` and
read `assessmentAdvisory`) returns the bound observation, screenshot and
DOM hashes, optional comparison proof, and original manifest, report and
catalog binding. This is a work list, not a catalog change, baseline,
scoring input or replacement receipt. For a deterministic regression check,
first adopt the intended family/variant and its expected style for an
explicit role, state and impact in the catalog. Then bind the applicable
check to that reference and verify independently captured evidence in
that scope. A model finding or unresolved proof is not an expected value.

**Needs your attention** counts proposed replacement groups and unfinished
assessments separately. Use **Browse all captures and saved choices** to
search and review the full set in batches. **More evidence details** keeps
proof gaps, carried captures, and advisory findings available without making
them review actions.

**Save capture choices in progress** keeps the choices and notes you've
entered, including unfinished reasons and skipped recommendations. Select
**Decide later** on any capture you want to leave pending. Pending items
don't need a reason.
Open the same private review in a new tab to resume the saved draft. If
another tab has saved changes, the older tab cannot overwrite them. Its edits
stay in that tab so you can compare with the saved version before using
**Discard this tab’s edits and load saved draft**.

**Go to next unfinished capture** focuses the first remaining assessment or
unfinished reason, including skipped recommendations. **Record completed
capture assessments** appears once every required choice and reason is present.
It writes the validated draft receipt without taking screenshots, accepting
replacements, or completing the audit.

Use **Proposed evidence replacements** to inspect and explicitly accept
qualified new captures for the specific obligations in a group. Accepting a
group records a separate replacement decision; it does not change the
original assessment or pin the replacement for use. Saving capture choices
refreshes the proposals in place. A proposal that can no longer be accepted
because of a saved assessment stays visible under **Other proposals**.

Saved progress lives beside the receipt in its private `.work-in-progress`
directory, bound to the exact staged evidence. That directory is not a
receipt and is not an input to replay, audit, or promotion. Reopening the
same review with the same staged output location can resume it. A stale
evidence or authority binding cannot be saved or recorded.

### Advisory reporting for explicitly misclassified proof

The framework component or accessibility role alone does not establish a
product convention. For example, an informational callout implemented with an
Alert component may be outside the scope of a reviewed alert pattern. Keep
the recorded observation and the owner's explanation; do not infer a new
classification or approval from a component name or free-text note.

For a complete staged pack, provide the existing evidence draft together
with `--advisory-pattern-receipt-sha256 <hash>` and one `--context-envelope`
per successful Browser journey to `patterns migrate-semantic-review`. This
opts into separate advisory catalog and compliance outputs. A saved approval
is shown as **not rated — no qualifying current proof** only when its missing
prior proof has exact, qualified, uniquely paired replacement candidates that
the owner explicitly marked misclassified, and no other qualified proof or
unexplained blockers remain in that scope. The original snapshots, decisions
and proof requirements are unchanged. Strict attachment cannot use this
advisory catalog.

Use the same receipt and envelope arguments with `review audit` and
`review rerun-complete`, plus the original assessment stage, current journey
report and all three independent interface reports. Both commands rederive
and verify the dependent artifacts byte-for-byte. The gap contributes to
`completed-with-gaps`; this means the advisory audit executed, not that the
old pattern has current proof or is eligible for promotion.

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
