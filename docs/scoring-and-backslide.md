# Scoring and backslide protection

This page defines what ux-guard scores, what it compares, and which results can
affect a command exit code. Quality, target attainment, regression, and
numerical scores are separate signals.

## Where scoring appears

After reviewed policy and journey evidence are configured, run:

```sh
npx ux-guard report
npx ux-guard report --base origin/main
```

The Markdown report has separate **Quality verdict**, **Target attainment**,
**Regression and backslide**, and **Numerical scores** sections. JSON keeps the
same meanings in separate `quality`, `targetAttainment`, `regression`, and
`scoring` fields.

The trusted-base form loads reviewed policy, owner targets, and comparison
baselines from the resolved `origin/main` commit while evaluating candidate
source and evidence. A candidate cannot replace those reviewed inputs with
more favorable policy or baselines.

The review-audit interface lanes may additionally use the configured
working-tree owner-target artifact after its canonical hash, reviewed approval,
and trusted-policy digest validate. That artifact is identified in each score
breakdown and can produce only a provisional local score. Target attainment,
regression comparison, trusted operational floors, and enforcement eligibility
continue to use immutable trusted-base inputs.

## How scores are created

Numerical metric scores require explicit, reviewed, product-owned metric
targets and compatible successful measurements. A compatible executed journey
that proves a required outcome failed is independently scored 0 even when no
metric target applies; missing, incompatible, unexecuted, and genuinely
not-applicable evidence remains unscored. Evidence provenance is independent:
`candidate-untrusted` local evidence can produce a provisional score, while a
pinned CI run and reviewed floor are required only to establish or advance an
enforceable ratchet. Historical baselines do not produce scores. Only an
`at-most` target has an approved numerical formula:

- If `actual <= target`, the metric score is 100.
- If `actual > target`, the score is
  `round(100 * target / actual)`.
- If a zero target is breached, the score is 0.
- If compatible executed evidence proves a required journey outcome failed,
  the journey and its use-case × interface lane score 0.

For example, if a workflow should edit at most 3 fields and actually edits 4,
its metric score is `round(100 * 3 / 4)`, or 75. That score means the reviewed
interaction target was missed. It does not change or summarize the independent
quality verdict.

The aggregation is deliberately non-compensating:

- A journey score is the minimum of its scoreable configured metric scores.
- A use-case × delivery-interface score is the minimum of its scored required
  journey target scores.
- A failed executed journey scores 0 and cannot be compensated by successful
  metrics or sibling journeys.
- A missing, incompatible, unexecutable, skipped, infrastructure-error,
  unmeasured, or genuinely not-applicable journey is not scored.
- An `at-least` or `exactly` target is evaluated for attainment but is not
  numerically scored.
- Partial score coverage stays `partially-scored`; absent coverage stays
  `not-scored`.
- There is no product-wide scalar score.

The scoring unit is one approved use case × one delivery interface. Browser UI,
Agentic, and API are never blended and cannot compensate for one another.
Whenever a number is rendered, the UI's adjacent disclosure opens by hover,
keyboard focus, or click/tap and shows only canonical fields that exist:
scoring contract/version, minimum aggregation, formula, target basis/hash,
journey evidence references, measured values, targets, metric scores, and
reasons. Canonical Markdown prints the same breakdown. If those fields cannot
support a number, the result gives an explicit no-score reason and next action.
When the formula exists but no applicable threshold does, score readiness shows
the exact `journeyRef`, metric, `at-most` operator, blank `value`, and observed
value that require a user choice. Observations are never adopted as targets.

Optional supporting requirements are not numerical targets. Their independent
`compliant`, `noncompliant`, `unknown`, `unbound`, or `not-specified` result
never adds points, creates an average, or changes the score formula.

## What backslide detection compares

Reviewed comparison evidence can detect each signal independently:

- a metric increase beyond its explicitly reviewed tolerance;
- lifecycle degradation, missing required journeys, or reduced measured and
  successful coverage;
- newly introduced findings or increased finding severity;
- breaches of reviewed hard floors for evidence, completion, failures, skips,
  infrastructure errors, or critical findings;
- growth in static control values or pattern debt beyond the reviewed
  non-growth baseline;
- visual manifest, browser profile, checkpoint, image hash, image dimension,
  or related reviewed visual-contract drift.

Baseline equality means only that comparable evidence did not backslide. It
does not declare the UX good or make known defects acceptable.

### Opt-in UI pattern consistency

The `@edjbarron/ux-guard/ui-pattern-consistency` export evaluates purpose and
style separately. Its v1 artifacts are additive; existing inventories, pattern
approvals, baseline comparisons and scores are unchanged.

- A reviewed `ux-guard-pattern-consistency-policy` names one exact Browser
  use case, journey and variant, its journey-policy digest, and a
  `styleProfileDigest` (capture profile and style extraction/normalization
  contract). It declares `partial` or `complete` inventory, lists stable
  `controlId` × `state` slots, and links each slot to an approved reference
  (or `null` for a slot awaiting alignment). A reference names the family,
  purpose, role, state, compared style properties and an exact accepted
  observation carrying the matching `referenceFamilyId` and a pinned
  `referenceReviewHash` in a separately pinned reference pack for the same
  scope and policies. Contextual and state-specific variants can have
  different references within a family.
- `ux-guard-pattern-consistency-evidence` binds normalized observations to a
  commit, journey policy, exact scope and style profile. Each observation
  includes its source ID and capture digest, a verified logical control and
  state, a disposition and explicit facts. Once a control and state are
  verified they count once, even if several checkpoints or matchers report
  them. A purpose or role conflict is unmatched; an accepted style
  difference for the same purpose, role and state is style drift. Unmatched
  observations remain alignment/new-purpose candidates; excluded,
  insufficient and unobserved evidence are not counted as compliant. Records
  without a verified logical identity remain `unboundSightings`, not guessed
  control IDs or extra denominator entries.
- `assessPatternConsistency` takes independently supplied `policyHash` and
  `evidenceHash`. Store the canonical bytes by using
  `serializePatternConsistencyArtifact`; `patternConsistencyDigest` hashes
  those bytes. It returns nominal counts even for partial inventory;
  `patternStyleDrift` is a numeric observation only when coverage is complete
  and non-empty. Incomplete coverage never becomes an observed zero.
- A trusted producer can pass comparisons through the opt-in
  `patternConsistency` array of `createAuthoritativeAdvisory`. Each entry binds
  `policy`, `policyHash`, `referenceEvidence`, `floorEvidence` and
  `floorEvidenceHash`, and `candidateEvidence` and `candidateEvidenceHash`.
  The generic ratchet verifies the commit and journey bindings. A compliant
  control that drifts is directional regression only when the reviewed policy
  sets `regression: "adopted"`; otherwise it is advisory. Incomplete coverage
  of an adopted scope produces unavailable evidence. The option does not
  enable enforcement or change the unconfigured CLI.
- To score, use `evaluatePatternConsistencyScore` with the exact successful
  Browser interface report named by the normalized pack's
  `interfaceEvidenceHash`, and a separate reviewed owner-target artifact and
  its trusted canonical hash. Its `pattern-consistency-policy` source artifact
  must name the SHA-256 of the canonical consistency policy bytes. A reviewed
  `at-most` target on `journey.<use-case>.browser-ui.<variant>` for
  `patternStyleDrift` uses the ordinary provisional interface scoring formula.
  Keep this target artifact separate from existing journey targets; the adapter
  scores this measurement without rewriting the Browser report or scoring any
  other metric.

The model/review handoff is an **input producer**, not the authority for either
artifact. After normal pack verification, an adapter must resolve exact
source observations to stable logical controls (including repeated
checkpoints), obtain independently established purpose, role and state, and
extract explicit style facts under the approved profile. Preserve verified
unmatched observations separately rather than dropping them at the manifest
join or pretending they have element proof. Use `accepted` for a reference
only when exact capture proof is eligible and the owner explicitly accepted
it for that intent and treatment. Never use a draft receipt, inferred model
default, specimen, or candidate-provided digest as authority. Without those
bindings, report the relevant gap; do not activate the scope or synthesize a
reference.

#### Native Browser producer

`produceNativeControlConsistencyEvidence` from
`@edjbarron/ux-guard/ui-pattern-consistency-browser` supports native
`<button>` observations with a unique, reviewed `data-testid`, exact route,
label, and explicit `type`. It supports neutral enabled and disabled states
and reads only explicitly recorded `data-color`, `data-variant`, and
`data-size` values selected by the reviewed profile. It does not infer a
computed style, default, accessible-name relationship, or purpose from a
component matcher or the captured style.

1. Provide a pinned `ux-guard-native-control-bindings` v1 profile containing
   the approved Browser scope, journey-policy digest, renderer, viewport,
   theme, collector, allowed routes, immutable automation source digest and
   owner-established `controlId`/purpose per selector. Use its
   `patternConsistencyDigest` as the consistency policy's `styleProfileDigest`.
   Set `referencePatternId` and the slot's `referenceId` to `null` for a known
   control that is still awaiting alignment.
2. Provide `root`, `repositoryRoot` (if the stage is outside the product
   checkout), `candidatePath`, `journeyPolicyPath`, `bindings`, `bindingsHash`,
   and a trusted receipt with the exact `commit`, `candidateHash`, and
   `envelopes` (`{ path, sha256 }` for each successful journey). The adapter
   re-verifies pack/DOM/image bytes and committed automation. Add the paired
   clean `browserReport` (`{ path, sha256 }`) for opt-in scoring.
3. For the reference pack only, pin `referenceReview` (`{ path, sha256, commit }`)
   to an exact saved native pattern review. The bytes in the pack must match
   the review at that separately trusted Git commit in `repositoryRoot`; this
   is not the commit measured by the pack. The family must be approved and the
   specific observation expressly accepted, effective, and qualified. Set
   `bindings.controls[].referencePatternId` and the consistency policy's
   reference `familyId` to that native catalog ID. Drafts, broad defaults, and
   exclusions cannot establish a reference. This adapter does not resolve
   archived retirement proofs.
4. Pass `evidence` and `evidenceHash` to the consistency assessment or
   comparison APIs. The GUI may display the resulting diagnostics without
   activating a scope or sending candidate-owned receipts into the trusted
   producer. Keep its exact-bound model/owner advisory findings separate;
   they are input for review, not normalized evidence or scoring approval.

Frozen review packs alone do not enable this route. The fast review output
does not supply independently reviewed and pinned journey/selector/purpose
bindings, a matching adopted consistency scope, or reviewed pattern numeric
targets. Choose proof with the supported stable DOM/state/style fields; where
those fields are absent, it remains unobserved or insufficient.

For native destination links, consumers may instead opt into binding profile
**v2** (links only; v1 button profiles are unchanged). Use the same common
fields as v1 plus `linkStyleProfile: "destination-link-computed-v1"` and
`styleProperties: ["border-radius"]`. The collector must explicitly enable
that same profile at screenshot capture. A control contains `controlId`,
`route`, `purpose`, `name`, and `referencePatternId`, plus:

- `markerId`: a unique HTML ID on the native anchor or one of its descendants.
- `navigationTestId`: a unique `data-testid` on the anchor's enclosing
  navigation region or an ancestor of that region.
- `href`: the exact plain root-relative destination; no query or fragment.
- `currentSource`: `aria-current` (page) or `data-active` (true), declared by
  the reviewer. Conflicting signals cannot resolve a state. `data-active`
  verifies visual state only; it is not proof of `aria-current` accessibility.

The adapter verifies the original envelope against the exact manifest,
captured DOM, and report. It independently checks link role, markers, nearest
navigation identity, destination, name and state. It distinguishes
`current-enabled` and `regular-enabled` (and the corresponding `-disabled`
states), with separate `-hover`, `-focus`, and `-focus-visible` suffixes when
observed. Popup, expansion and command behavior are not inferred from link
style. Unsupported or unmapped evidence stays diagnostic. Only the recorded
simple computed radius is measured by v2; a passed comparison is not a
review of other CSS properties, accessibility, or unobserved controls.
The same exact saved family reconciliation and explicit effective
per-observation reference acceptance remain required for `referenceReview`.

### A separate scoped visual reference

When the reviewed link capture and the broad catalog review are in different
runs, pass `trusted.scopedStyleReference` on the **reference** call only,
instead of `trusted.referenceReview`. The main call still describes the
exact narrow capture and reviewed v2 binding. Supply the following from the
trusted runner, never from candidate or advisory review input:

- `discoveryPath`: the original producer discovery JSON relative to the
  narrow stage. Its bytes and canonical identity must match the manifest
  and original envelopes.
- `decision: { path, sha256, commit }`: the reviewed visual-only decision
  file, present in the narrow stage and byte-identical to the file at the
  independently selected decision commit in `repositoryRoot`. Do not pin a
  self-reported hash or turn a draft/proposal into this input.
- `catalog: { root, candidate: { path, sha256 }, review: { path, sha256, commit },
  journeyPolicyPath, envelopes, history? }`: the independent broad evidence
  root, exact attached candidate and committed saved review, policy path and
  `{ path, sha256 }` for every successful journey envelope. If the review
  contains approved retirement receipts, also supply
  `history: { root, candidateHash, reviewHash }` for the pinned archive at
  the usual native candidate/review paths, with the original executed report
  and policy. The original approval gate runs against the reconstructed
  broad pack with its reverified witnesses. An unsaved plan or transient carry
  is not a saved broad approval. Unresolved evidence is not discarded or
  replaced by the link decision.

The decision document has `kind: "ux-guard-reviewed-scoped-style-reference"`,
`version: 1`, `effect: "style-reference-only"`, and `reviewId`. It names the
exact `scope`, `styleProfileDigest`, `familyId`, `observationId`, `controlId`,
`purpose`, `role`, `state` and `style` (the measured `border-radius`). Its
`capture` contains `commit`, `candidateHash`, `discoveryHash`, `manifestHash`,
`reportHash`, `journeyPolicyHash`, `envelope: { path, sha256 }`, `checkpoint`,
`step` (the observation's string step), `route`, `screenshotHash`, `domHash`
and `paintHash` (`patternConsistencyDigest` of the native paint attestation).
All hashes use the `sha256:` prefix. The target must be an original mapped
observation with qualified native two-sided style facts. Its selector,
purpose, role and state come from the reviewed binding, not its style or
collector association.

Only that observation gets reference authority (its `referenceReviewHash`
is the decision file hash). The packs are never merged. This input neither
records a membership disposition nor adopts a rule, establishes complete
coverage, waives accessibility, or enables scoring. Use independent normal
measurement calls for floor/current evidence and the existing reviewed
consistency policy and targets for adoption and scoring.

A v2 visual manifest can retain observations with no static variant or
semantic association in `journeyCoverage.unmappedObservations`. These are
executed context assets with `associationMode: "runtime-unmapped"`, a null
variant and semantic pattern, and an unresolved classification. They stay
outside `patterns`; the strict verifier accounts for the two sets of assets
one-to-one against the original envelopes and rechecks their media copies
and original associations. Dropping, duplicating, or reassigning an observation
is rejected. The native producer keeps these sightings as unbound diagnostics
for their journey, even when a selector fits a known control. They cannot
establish a reference or complete a denominator. Known style drift stays
visible in an adopted comparison, but incomplete coverage remains unavailable
and cannot be scored.

## Detection versus merge prevention

ux-guard defaults to detection and advisory reporting:

- `report` exits 0 whenever it renders successfully, including when it reports
  a quality problem, target breach, regression, or unavailable comparison
  evidence. Missing active journey policy and malformed or unsafe inputs exit
  2; missing or unexecutable run evidence remains visible in the report.
- `check` exits 0 when there is no enforceable catalog or static-pattern
  finding, 1 when those findings exist, and 2 for configuration, evidence, or
  execution failure.
- Journey, target, regression, score, and visual sections remain advisory
  unless the consumer adopts a separate, reviewed enforcement decision.

A merge is prevented only when the consumer runs a pinned, trusted ux-guard
configuration in CI and makes that check required.
Requiring `report` alone does not block advisory backslide because a successful
report returns 0.
Consumers that choose to enforce advisory signals need a trusted classifier or
wrapper with an explicit reviewed failure policy.

## Prepared trusted check-in guard

`review audit` exposes a non-activating `guard.recommendedExit` for approved
definitions in the saved inactive preview. A check-in guard should use the same meanings only after a
separate enforcement review:

- exit 0: trusted execution completed and no confirmed regression applies;
  unchanged target breaches and explicitly known unexecutable debt remain
  visible as `pass-with-known-debt`;
- exit 1: candidate code or evidence has a confirmed new or worsened
  regression;
- exit 2: trusted configuration, evidence, or execution is missing,
  incompatible, invalid, or failed, so the result is unknown rather than
  clean;
- exit 3: candidate catalog, workflow, interface intent, requirement binding,
  target, control policy, or comparison-rule files differ from the trusted
  base and require a separate visible policy review. The candidate version is
  never used to judge itself.

If several categories apply, the report must retain all of them. Execution or
evidence failure takes exit 2 precedence, explicit policy-review work takes
exit 3 precedence over code findings, and code findings take exit 1. A
consumer can choose a stricter reviewed policy, but it must not silently turn
unknown evidence into success.

The trusted implementation, configuration, policy, targets, bindings, and
comparison rules must be extracted from an immutable base commit such as
`origin/main`. The immutable base-owned harness produces both floor and
candidate evidence against their product builds; candidate measurement scripts
are not inputs. The repository should first run the
classifier as advisory, inspect its JSON/Markdown artifacts, then require the
check only after an explicit human approval names the command, selected
blocking signals, trusted base, and CI job. Neither ux-guard nor an agent should
enable that requirement automatically.

Every blocking result has two legitimate remediation paths:

1. fix candidate product/source code and regenerate evidence;
2. prepare an explicit policy, use-case, workflow, target, control, or baseline
   candidate with a visible diff for separate review.

Automatically updating a baseline, target, waiver, or policy to make the same
candidate pass is never a remediation.

See the [ratchet model](ratchet-model.md) for automatic floor advancement,
delivery-interface separation, and requirement-compliance semantics.

Useful Agent Skill prompts:

> Show me where ux-guard scoring comes from and explain every score

> Compare this branch with origin/main and explain every backslide signal; do
> not change policy or baselines

See the [CLI reference](cli-reference.md#scoring-and-backslide-protection) for
commands and exit behavior.
