# UI-pattern collector integration

The package owns the portable element-proof algorithm and evidence contract.
Repositories own only their browser journeys, application-specific selectors,
component adapters, mocks, and artifact paths.

## Contract

New collectors emit `ux-guard-ui-pattern-context-envelope` version 2. A runtime
observation may claim `visualEvidenceMode: "element-observation"` only when it
includes:

- finite, positive geometry and a viewport-intersecting crop;
- a stable element fingerprint used for rerun reconciliation;
- `paintAttestation` kind `ux-guard-element-paint-attestation`, version 2,
  with outcome `painted`;
- the hash-bound checkpoint screenshot and DOM snapshot;
- capture-stable identity and geometry sampled immediately before and after the
  screenshot;
- browser-standard `checkVisibility` results when available, plus the portable
  display, visibility, content-visibility, effective-opacity, viewport, and
  hit-test fallback;
- a 5 × 5 `area-grid-v1` hit-test over the visible, clipping-ancestor-
  intersected element rectangle with at least two-thirds of samples hitting
  the target or one of its descendants;
- an optional screenshot-relative `focusRect` only when `focusTarget`
  attests that the detail is the observed atomic control itself or its
  label-associated control glyph. Container and composite observations never
  magnify arbitrary nested buttons, icons, menus, or row actions.

The two-thirds default tolerates small edge overlap and anti-aliasing while
rejecting an element mostly covered by sticky headers, dialogs, or overlays.
Reason codes explain hidden, offscreen, zero-area, stale, fully occluded, or
mostly occluded records. A missing, malformed, rejected, or coverage-
insufficient attestation is never element proof. It remains readable as
explicitly labelled checkpoint context or an automation gap. This downgrade
changes the evidence snapshot and therefore reconciles visibly instead of
silently inheriting a granular decision.

Version 1 attestations with at least nine recorded samples are conservatively
re-evaluated at the same two-thirds threshold. This preserves neither their
old any-hit interpretation nor an undocumented assumption. Version 1 records
without sufficient sample counts fail closed as context. New captures always
emit version 2, its algorithm identifier, grid dimensions, target-hit count,
visible fraction, and threshold.

Unattested evidence is never element proof.

The checkpoint PNG SHA-256 binds the pixels. Crop and focus rectangles use CSS
pixel coordinates against screenshots captured with Playwright
`scale: "css"`. The manifest and candidate canonical hashes bind the complete
attestation and provenance.

Legacy assets can retain valid element proof while an untrusted `focusRect` is
suppressed. Focus detail is presentation evidence, not a second pattern and not
a prerequisite for paint proof.

## Thin adapter

Import `capturePlaywrightPaintAttestations` from
`@edjbarron/ux-guard/ui-pattern-collector`. It samples all target locators,
executes the supplied screenshot callback, samples again, and returns one
versioned attestation per post-capture element. Do not copy its visibility or
occlusion algorithm into the product repository.

The helper counts the observed element and its DOM descendants as owned paint,
so text and glyphs inside a control do not become false occluders. Unrelated
stacking content does. Sampling is area-distributed rather than based on one
center point or any visible pixel.

The shipped
`templates/ui-pattern-collector-adapter.mjs` is an intentionally incomplete,
reviewable adapter. Copy it only after discussing the destination and diff.
Replace selectors, journey metadata, mocks, and output wiring; do not alter
product code. If required intent or semantics are absent, emit unresolved or
context-only evidence and report the automation gap.

## Conformance and capability levels

`inspectUiPatternCollectorConformance` validates a candidate and one or more
context envelopes. It reports:

- `static-discovery`: source patterns exist;
- `checkpoint-context`: hash-bound screenshot and DOM checkpoints exist;
- `element-proof`: every claimed element observation uses envelope version 2
  and has valid paint attestation meeting the coverage contract.

Any claimed proof without the contract fails closed and is reported as
rejected. An unchanged repository can continue at static-discovery or
checkpoint-context capability; ux-guard does not require product
instrumentation or manufacture proof.

## Runtime Table structure

`@edjbarron/ux-guard/table-evidence` classifies Table observations from the
observed, hash-bound DOM snapshot. It matches the runtime table by accessible
identity, then records header rows, body groups, section rows, expansion
relationships, sorting, and row-action traits. Flat, grouped-column-header,
sectioned-body, expandable-detail, and proven compound structures receive
stable, independently reviewable semantic IDs. Ambiguous matches, missing DOM,
or unsupported structures remain unresolved. Static component identity and
screenshot appearance never establish runtime Table structure.

Nested tables are matched and classified independently; their header and body
rows cannot leak into their parent Table's structure. Expandability requires
runtime behavior semantics such as an interactive row or row control with
`aria-expanded`, a controlled detail target, a `details` element, or explicit
detail-row metadata. A chevron shape or row action without those semantics is
not expansion evidence.

An attested Table container is element proof only when its clipped visible
region can include the DOM-proven column headers, body content, and any
structural row needed for a claimed section or disclosure. The check compares
the full and visible paint geometry with normalized structural row positions;
it does not accept a container merely because a few pixels hit-test. A viewport
sliver that cannot retain meaningful structure is downgraded to context with
`composite-content-clipped`; an empty or structurally insufficient container
uses `insufficient-visible-structure`. The diagnostic remains inspectable and
requires no owner disposition.

Row disclosures and other nested controls can establish the Table's expandable
structure, but the Table crop is never atomic proof of those controls. Each
control needs its own observation, bounding box, stable identity, and paint
attestation. When that separate observation is absent, adapters report an
automation gap rather than manufacturing a control record from Table text.

## Identifying regions and atomic-control coverage

For Tabs, use a locator for the actual `[role="tablist"]` when possible. A
wrapper can also qualify when its observation crop contains the identifying
region. Pass `collectSemantics: true` to `capturePlaywrightPaintAttestations`
and preserve the returned attestation. The helper samples the owned tablist
and its uniquely selected, identifiable `[role="tab"]` on both sides of the
screenshot. Review displays the attested tab strip rather than the whole
wrapper, and a panel-only or legacy record without this region remains
context. Sampling Tabs does not produce observations for the individual tabs.

The same option records stable `aria-haspopup` and interaction facts when
available. Popup-trigger advisories are not reclassifications or review
blockers.

To opt into diagnostic inventory, also pass
`atomicControlsLocator: page.locator(UI_PATTERN_ATOMIC_CONTROL_SELECTOR)`.
Keep the returned `atomicControls` as `inventory` on a
`journeyCoverage.atomicCheckpoints` row in the visual manifest, together with
the exact `useCaseId`, `journeyId`, `variantId`, `step`, `checkpoint`, and
`imageSha256` of the captured checkpoint. `journeyCoverage` retains its existing
`version` and `journeys` fields. Preserve `paintAttestation.semanticFacts` on
every observation for that checkpoint so review can match a candidate control
to its own recorded observation. This is additive; existing collectors and
manifests need no structural migration.

The inventory recognizes rendered tab roles, candidate sort buttons in
column headers, links/buttons in explicitly named pagination navigation
(or links with `rel="next"`/`rel="prev"`), and buttons with a recorded
Close label. It is not a census of all controls or an accessible-name audit.
Painted but unlinked candidates, clipped/hidden/unstable candidates, and
unavailable or incompletely linked checkpoints are distinguished. A static
snapshot without capture-time identity and paint does not establish a gap.
For actual atomic visual evidence, adapters can target supported locators
with the same helper and emit distinct observations; collecting the inventory
never creates proof or changes approval.

For destination-link consistency, opt in with `linkStyleProfile:
UI_PATTERN_DESTINATION_LINK_STYLE_PROFILE` when calling
`capturePlaywrightPaintAttestations`. Include native anchors inside navigation
in the existing observation targets. The helper adds paired `linkState` and
`linkStyle` facts only if the physical node, interaction state, navigation
ancestor, and simple computed `border-radius` are stable around the screenshot
and ordinary element paint qualifies. Preserve both fields on that exact
observation and its corresponding manifest asset; do not reconstruct the
computed value afterward. Opting out preserves the old attestation bytes.
Computed style neither assigns semantic purpose nor approves a reference.

## Runtime Divider structure

`@edjbarron/ux-guard/divider-evidence` classifies hash-bound runtime separator
records into independently reviewable vertical inline separators, labelled
horizontal section dividers, and unlabelled horizontal dividers. Classification
uses `role="separator"`, explicit runtime orientation when available, attested
geometry, and visible runtime label text. Conflicting or ambiguous semantics
remain unresolved. Paths, journey labels, screenshot glyph guesses, and source
frequency never select a Divider family.

Decorative separators should be hidden from assistive technology where they do
not convey structure. A labelled section divider carries visible section text
and requires an accessible structure appropriate to that heading relationship.
The broad Divider decision is retained only as a superseded reconciliation
record; no approval transfers to the structural replacements.

Repository adapters should pass a safe resolver that verifies `domRef.path`
and `domRef.sha256`; the package CLI does this during visual attachment and
semantic review migration.

## Migration

Envelope version 1 and older visual manifests remain readable. Treat their
element crops as legacy context until the repository collector adopts the
helper and regenerates advisory evidence. Preserve saved reviews; changed
effective evidence mode must surface as new/conflicting reconciliation work.

Before proposing product changes, show why repository-local selectors, journey
state, mocks, or context-only evidence cannot supply truthful proof. Discuss
the behavior and portability trade-offs with the owner and obtain explicit
approval. Setup, migration, and update work must not silently edit product
code, journeys, policy, reviews, baselines, waivers, or enforcement.
