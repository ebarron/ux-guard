# Test suite catalog

ux-guard has exactly 483 named generic tests. This catalog was built from the test
names discovered by Node's test runner, not from a feature checklist. Run
`npm test` to execute them and `npm run check:test-catalog` to verify that this
page still matches the test files and names.

The tests use consumer-neutral fixtures, including saved Event Hub browser
evidence. The [opt-in Event Hub browser suite](../examples/event-hub/README.md)
builds, runs, and probes the real fixtures; it is separate from this catalog and
does not add browser dependencies to `npm test`.

## `test/acceptance-scenarios.test.mjs` (9 tests)

- `acceptance 1: distinguishes valid dialog-launch Button from navigating Button of same variant` — Proves the same component and variant passes when it opens a dialog and fails when it navigates or shows a chevron.
- `acceptance 2: distinguishes quiet navigation link from button-styled anchor` — Proves quiet links pass while button classes, fills, and borders fail in both source and rendered evidence.
- `acceptance 3: distinguishes approved component in intended context from misplaced context` — Proves an approved record action fails once it is moved into the page header.
- `acceptance 4: distinguishes legitimate page-wide operation from redundant row-scoped operation` — Proves only a page action that repeats a row action is reported as redundant.
- `acceptance 5: distinguishes valid responsive arrangement from overflow or mixed navigation groups` — Proves the reference screen passes while narrow overflow and mixed navigation groups fail.
- `acceptance 6: distinguishes approved component variant from prohibited or unknown variant` — Proves approved variants pass and prohibited or unapproved variants fail.
- `acceptance 7: distinguishes proven compliant implementation from unevaluable dynamic implementation` — Proves a dynamic implementation is unresolved instead of passing or failing.
- `acceptance 8: distinguishes active executed reference audit from inactive or empty audit` — Proves the reference project audits as active while an empty project cannot pass a strict audit.
- `acceptance 9: replays nonempty Chromium prototype and production evidence offline` — Checks that independently collected browser snapshots compare cleanly with eight records and observed dialog behavior at both widths.

## `test/authoritative.test.mjs` (1 test)

- `trusted authoritative regeneration owns aggregation, policy, and verdicts` — Proves trusted regeneration derives the final advisory bundle from trusted policy and raw shards instead of accepting a candidate-authored verdict.

## `test/baselines.test.mjs` (9 tests)

- `baseline v1 is canonical, strict, hash-bound, and separates candidate from review` — Proves baseline serialization is deterministic, validates its schema and hashes, and keeps an unreviewed candidate distinct from approval.
- `baseline validation rejects unsafe paths, duplicate artifacts, and malformed approval` — Proves malformed provenance, repeated artifacts, unsafe paths, and invalid review metadata fail closed.
- `synthetic metric changes require reviewed per-metric tolerances` — Proves each interaction metric is compared only with its explicitly reviewed tolerance.
- `coverage, lifecycle, new findings, and severity cannot be offset by improvements` — Proves an improvement in one area cannot hide missing coverage, lifecycle failures, new findings, or worse severity elsewhere.
- `a known-bad baseline preserves defects as evidence without declaring them acceptable` — Proves recording current defects does not convert those defects into acceptable UX.
- `operational floor advances across generations without rewriting reviewed policy` — Proves a merged improvement becomes the next immutable execution floor and returning toward older debt is detected.
- `required unexecutable identities cannot be exchanged at the same count` — Proves one recovered path cannot compensate for another required path becoming unexecutable.
- `policy, schema, browser, and approval incompatibilities never become comparisons` — Proves incompatible evidence is reported as unavailable instead of being treated as a valid regression comparison.
- `legacy owner target requirements parse with explicit migration diagnostics` — Proves target-v2 requirement text remains readable but is explicitly deprecated as compliance authority.

## `test/browser-contracts.test.mjs` (13 tests)

- `Playwright collector only clicks explicitly authorized safe non-destructive controls` — Proves collection clicks nothing by default and never clicks a destructive control when authorized.
- `browser contract evaluator detects quiet-link styling, misplaced record actions, list ordering, nav mixing, and overflow` — Proves one broken fixture produces each expected browser rule violation.
- `HTML intent inference reads the real node and does not treat nav menu buttons as destinations` — Proves unannotated intent comes from the control's own attributes, and placeholder links or menu buttons are not navigation.
- `behavioral probes never click unsafe, ambiguous, or unapproved controls` — Proves destructive labels, submit buttons, hidden or disabled controls, non-unique selectors, and unapproved contracts are never clicked.
- `behavioral probes reset between clicks and stop when the page cannot be restored` — Proves each probe starts from a clean page and probing stops, leaving the rest unresolved, when reset fails.
- `behavioral probes separate navigation from in-page URL changes and record click failures as unresolved` — Proves query and fragment changes are not navigation, hash routes are, and a failed click is unresolved.
- `browser evidence validation rejects malformed geometry and structure instead of passing or crashing` — Proves non-finite, negative, or mistyped evidence raises a schema error, and object prototype keys are not read as hints.
- `unmeasured fixture geometry is unresolved and never proves a placement violation` — Proves placeholder positions are never evidence while the same measured layout fails.
- `every schema-valid placement and rule kind is enforced by the browser evaluator` — Proves placement targets, group separation, interactivity, and both placement rule kinds are actually executed.
- `return navigation must be visually distinct from adjacent forward navigation` — Proves identical adjacent links fail while spacing or different styling passes, and overlap is reported separately.
- `fixture CSS honours ancestors, specificity, media queries, and transparency` — Proves unrelated selectors and transparent styling do not cause findings, while matching rules and variables do.
- `browser evaluator avoids false positives for hidden, scrollable, off-canvas, and nested controls` — Proves only a genuinely clipped control is reported and row or dialog groups are not page action groups.
- `unknown, proposed, and retired bindings are distinguished and rule scope is honoured` — Proves a typo, an unapproved contract, and a retired contract have different outcomes and scoped rules stay on their routes.

## `test/catalog.test.mjs` (6 tests)

- `reads navigation surfaces from nested object literals` — Proves catalog discovery recognizes navigation entries nested in source object literals.
- `reports navigation surfaces that no use case covers` — Proves a route missing from the use-case catalog is surfaced as unmapped.
- `accepts assistant starts and deep routes under a surface` — Proves assistant entry points and deeper routes can satisfy a catalogued surface mapping.
- `accepts canonical direct routes without treating them as navigation coverage` — Proves a route-only start remains distinct from navigation-surface mapping while still binding the use case to implementation.
- `accepts use cases without owner or entry points and reports their binding as unknown` — Proves definition validity does not depend on governance metadata or implementation bindings, while legacy owner metadata remains readable and unbound coverage stays explicit.
- `rejects malformed use cases` — Proves invalid catalog records fail validation instead of being partially accepted.

## `test/cli.test.mjs` (25 tests)

- `collector doctor reports capability and fails closed on unattested proof` — Proves repository collector conformance reports checkpoint capability while rejecting legacy element-proof claims without paint attestation.
- `init, clean scan, canary, and check pass on a fresh repository` — Proves the pattern lifecycle initializes cleanly and the primary check works on a minimal configured repository.
- `growth fails the scan and update refuses it without explicit acceptance` — Proves new pattern values fail policy checks and cannot enter the baseline accidentally.
- `patterns prepare-review creates finite inactive artifacts and never overwrites` — Proves pattern discovery creates separate candidate, authoritative review, and inactive preview artifacts without replacing existing decisions.
- `patterns migrate-semantic-review preserves stable raw decisions and unrelated review bytes` — Proves semantic migration retains raw matcher IDs and decisions, leaves use-case review bytes untouched, and cannot activate policy or enforcement.
- `patterns migrate-semantic-review can write a shadow review without changing saved owner intent` — Proves advisory candidate refresh can bind a separate migrated review for local verification while preserving the authoritative saved review byte-for-byte.
- `patterns attach-visuals preserves review intent and rejects modified image bytes` — Proves generated hash-bound images can refresh candidate evidence without changing authoritative pattern decisions and that modified bytes fail closed.
- `explicit pattern refresh binds the selected review and stages an exact repeatable bundle` — Proves explicit selection ignores the conflicting default, keeps owner bytes intact, rebinds generated artifacts, retries byte-identically, and rejects an invalid preview on consumption.
- `explicit pattern refresh refuses missing selection, unsafe paths and nonmatching output` — Rejects missing or escaping selection, unsafe or conflicting output, and a fresh manifest without exact candidate provenance.
- `staged refresh verifies a disjoint prior pack when a fresh producer reuses evidence paths` — Proves the exact archived and fresh assets can share logical paths without substituting bytes, rejects an altered prior candidate or either pack’s bad asset, and preserves the selected review and archive.
- `check JSON is one deterministic document with explicit result and exit semantics` — Proves machine output is stable and states both its finding status and process exit meaning.
- `check reports configured journey lifecycle and advisory verdicts in one JSON document` — Proves policy checks include journey coverage and advisory quality results without conflating them with enforcement.
- `missing journey measurements stay advisory and malformed reports fail closed` — Proves absent evidence is reported without a hard policy failure while invalid evidence is rejected.
- `advisory journey findings render JSON and Markdown without changing exit status` — Proves human and machine reports expose UX findings while preserving advisory exit behavior.
- `journey baseline lifecycle is unapproved, inspectable, no-overwrite, and explicitly promoted` — Proves a journey snapshot requires review, can be inspected, and cannot silently replace a reviewed baseline.
- `interface intent proposal migrates legacy requirements without rewriting saved review` — Proves deterministic requirement migration is unapproved, no-overwrite, and leaves saved review state unchanged.
- `journey baseline lifecycle rejects traversal, symlinks, and malformed candidates` — Proves candidate baseline paths and contents cannot escape or bypass repository trust boundaries.
- `update removes stale entries without needing acceptance` — Proves obsolete pattern debt can be removed without authorizing new debt.
- `a complete inventory with an unmapped surface fails, and strict mode fails a partial one` — Proves catalog completeness and strict-mode mapping requirements produce enforceable findings.
- `missing policy, missing baseline, bad options, and unknown commands are errors` — Proves configuration and invocation mistakes return explicit CLI errors.
- `--base trusts committed policy while auditing working-tree source inputs` — Proves a check can use reviewed policy from a commit while evaluating candidate source from the working tree.
- `--base audits candidate catalogs and navigation without allowing policy downgrades` — Proves candidate mappings are evaluated while trusted catalog completeness cannot be weakened.
- `--base uses only the reviewed baseline from the trusted commit` — Proves working-tree edits cannot substitute candidate baselines or targets for reviewed ones.
- `policy paths cannot escape the repository` — Proves configured policy paths are constrained to repository-relative locations.
- `working-tree input symlinks cannot escape the repository` — Proves source scanning rejects symlinks that resolve outside the repository.

## `test/component-contracts.test.mjs` (9 tests)

- `component contracts validate schema and reject tampered approval digests` — Proves approved content cannot change without a new matching approval digest.
- `component contract exceptions expire deterministically and flag review requirements` — Proves exceptions stop applying after their date and keep their review flag.
- `contract debt baseline separates inherited debt, new regressions, expired debt, and reductions` — Proves debt is capped per location and excess, expired, and reduced debt remain distinct.
- `discovered component contract candidates start proposed and advisory without auto-approval` — Proves observed usage never becomes approved or enforced policy by itself.
- `component contracts reject dangling references, unscoped exceptions, and invalid rule parameters` — Proves mistyped ids, blanket exceptions, unknown scopes, and bad thresholds fail validation.
- `binding selectors are accepted only on supported adapter targets` — Rejects ignored selectors while preserving adapter CSS matching and source prop matching.
- `digest-pinned registries require approvals for approved enforced rules, not staged or legacy entries` — Checks canonical approval pins for strict policy rules without changing advisory or legacy validation.
- `a renewed exception wins over the expired one it replaces` — Proves an active exception applies even when an expired one for the same scope is listed first.
- `empty constraint objects do not make a contract executable` — Proves a contract that checks nothing is reported as having no executable checks.

## `test/design-rules.test.mjs` (12 tests)

- `design rule revisions keep reviewed content and history independent` — Checks digest-bound approvals, concurrent proposals, and explicit supersession without transferring approval.
- `design rule schema rejects ambiguous scopes and unreviewable bindings` — Refuses accidental global predicates, unsafe routes and references, incomplete cases, and implied enforcement.
- `design-rule check labels require an executable reference and do not resolve findings` — Keeps source and browser labels out of check resolution and rejects a label without a real reference.
- `design rule applicability explains matches and missing permission context` — Distinguishes unknown from empty permissions, exact routes from templates, and proposed revisions from approved ones.
- `design rule exceptions waive only the reviewed case until expiry` — Confirms an exact case exemption leaves sibling criteria untouched and ceases to apply when expired.
- `design rule verification reads exact Browser assertions without compensating outcomes` — Preserves named passes and failures independently and marks judgment evidence unverified.
- `design rule verification keeps stale and partial evidence visible` — Detects revised content, changed case or assertion binding, and unavailable build or scope information.
- `design rule verification never turns skipped missing or dirty execution into a pass` — Rejects blanket success from another variant, an unrelated assertion, or unusable execution.
- `design rule evidence rejects substitutions and cross-context assertion reuse` — Rejects changed report bytes, non-Browser evidence, duplicate cases, and assertions credited to different contexts.
- `design rules CLI is read-only with no registry and rejects unsafe or explicitly missing paths` — Confirms opt-in behavior, no setup writes, and safe artifact selection.
- `design rules CLI emits stable guidance and separates history from approved intent` — Covers repeatable machine output, explicit revisions, approved preflight, and option validation.
- `design rules CLI verifies an ignored report against the actual clean checkout` — Exercises report and receipt bindings end to end; a finding remains advisory and a dirty checkout or tampered report cannot pass.

## `test/discovery.test.mjs` (5 tests)

- `discover audits a project without policy and emits review-only JSON candidates` — Proves first-run discovery inventories a project without requiring or installing policy.
- `discover text names the approval boundary and writes nothing` — Proves human output says observed usage is not approval and leaves the working tree unchanged.
- `discover rejects trusted-revision mode` — Proves discovery is explicitly a working-tree audit rather than a trusted-baseline operation.
- `candidate writing is explicit, unapproved, repository-local, and never overwrites` — Proves creating a review candidate is opt-in, local, visibly unapproved, and no-overwrite.
- `promotion requires recorded human review and regenerates the approved baseline` — Proves policy promotion requires approval metadata and rebuilds the baseline from reviewed configuration and current source.

## `test/doctor.test.mjs` (13 tests)

- `doctor flags inactive registries on disk and fails closed on empty strict audits` — Proves unused review files are listed and a strict audit with nothing enforced exits 1.
- `design-rules drift detection identifies superseded revisions, stale bindings, and new-screen applicability` — Proves old evidence, tests, and exceptions are reported after a revision and global rules reach new screens.
- `contracts CLI supports discover, baseline, retire, and exit code 3 on unresolved with --fail-on-unresolved` — Proves the contract subcommands run end to end and unresolved findings use their own exit code.
- `check and doctor reject unenforceable design-rule config and selectors` — Ensures unsupported config fails consistently without affecting default or explicitly advisory configuration.
- `check and doctor require matching canonical approval digests when the registry opts in` — Exercises both CLI gates with missing approval, missing digest, matching digest, and policy tampering.
- `--base takes contracts, debt, and config from the trusted revision while source stays local` — Proves edited, relaxed, or deleted working-tree policy cannot excuse a violation in doctor or check.
- `--base resolves policy relative to a root nested inside the Git repository` — Proves trusted policy loads when the audited root is a subdirectory of the repository.
- `doctor --base fails when the trusted revision has no config and rejects unsafe paths` — Proves missing trusted policy, traversal, outside symlinks, bad refs, and invalid dates exit 2.
- `strict audits fail on zero matches and advisory registries never count as enforcement` — Proves every command agrees on empty and zero-match audits and that finished deprecations are not gaps.
- `unresolvedHandling fail makes unresolved findings exit 3 without masking violations` — Proves the policy option is enforced by every command and a proven violation still exits 1.
- `contracts output never follows a dangling symlink and irrelevant flags are rejected` — Proves output cannot escape or overwrite and an unsupported flag is an error, not ignored.
- `doctor reports dangling executable checks, shadowed defaults, and half-configured parity` — Proves configuration that looks active but checks nothing is listed with a specific reason.
- `screen design rules ignore other routes and design-rules drift can gate CI` — Proves another route's findings do not decide a screen and drift exits 1 only when requested.

## `test/hygiene.test.mjs` (1 test)

- `public-source hygiene rejects consumer and framework assumptions` — Proves the public package remains generic and excludes consumer-specific identifiers, private links, and fixed framework assumptions.

## `test/interface-evidence.test.mjs` (8 tests)

- `interface evidence round-trips with a canonical hash` — Proves canonical producer evidence is deterministic and independently names its use case and interface lane.
- `local candidate execution is auditable and reports exact score readiness` — Proves successful local execution produces an audit result while missing target values remain a separate, exact score-readiness blocker.
- `reviewed targets produce a provisional local score without CI provenance` — Proves local provenance does not suppress a target-backed provisional score and remains separate from ratchet enforceability.
- `executed outcome failures remain explicit and score zero` — Proves a compatible executed assertion that observes the wrong product outcome produces a non-compensating score of 0.
- `named outcomes preserve passed stages beside an aggregate failed journey` — Proves a multi-stage journey preserves named passed and failed checks so aggregate failure cannot imply that every stage failed.
- `a failed journey requires an executed finding assertion` — Proves missing or unexecuted evidence cannot be mislabeled as a product failure.
- `assessment evidence can report a discovered interface as absent` — Proves assessment evidence distinguishes a discovered but undelivered interface from unknown or merely unbound evidence.
- `local evidence cannot rewrite its mapping provenance as policy` — Proves a producer-declared observed binding cannot rewrite its machine provenance into policy while remaining usable as implementation evidence.

## `test/interfaces.test.mjs` (11 tests)

- `approved use-case intent is inherited while three interfaces audit independently` — Proves Browser UI, Agentic, and API inherit approved use-case intent while retaining independent delivery, binding, evidence, and score outcomes.
- `each interface ratchets independently without compensating regressions` — Proves a Browser improvement cannot hide an Agentic regression.
- `newly reviewed required binding fails closed` — Proves adopted required intent turns missing Agentic or API evidence bindings into an evidence failure.
- `not-applicable requires rationale, remains distinct, and is unscored` — Proves reviewed non-applicability never collapses into unknown or receives a fabricated score.
- `interface intent keeps product ownership separate from definitions` — Proves interface definitions do not reintroduce a required owner identity field.
- `requirements are optional supporting intent and never manufacture a score` — Proves a use case remains valid with no requirements and scoring still requires reviewed measurable targets.
- `requirement compliance distinguishes unbound, unknown, noncompliant, and compliant` — Proves requirement evidence states remain explicit and non-interchangeable.
- `incomplete requirement evidence follows reviewed priority and requiredness` — Proves required or high-priority evidence fails closed while optional phased intent remains explicitly advisory.
- `requirement evidence ratchets independently by interface` — Proves Browser requirement improvement cannot offset Agentic requirement regression.
- `requirement intent changes are policy candidates until reviewed` — Proves requirement additions, edits, removals, or bindings cannot self-judge.
- `legacy free-text requirements become deterministic unreviewed migration candidates` — Proves legacy text gains stable candidate IDs without inferred scope, bindings, approval, or saved-review changes.

## `test/journey-policy.test.mjs` (7 tests)

- `readiness requires every reviewed required variant, not only the canonical journey` — Proves readiness includes all required variants instead of relying on one happy path.
- `all required variants must be approved, bound, measured, and successful` — Proves enforcement readiness requires complete ownership, automation, measurement, and successful execution.
- `complete successful required coverage is enforcement-ready and round-trips` — Proves a fully reviewed policy serializes deterministically and can reach ready state.
- `failed, skipped, unexecutable, and infrastructure-error required variants differ` — Proves distinct completion failures retain their separate operational meanings.
- `unknown rule types and malformed lifecycle declarations fail closed` — Proves unsupported rules and invalid lifecycle data cannot enter policy.
- `old policy versions produce explicit migration errors` — Proves obsolete policy schemas receive an actionable version error.
- `policy serialization is deterministic and records typed rules` — Proves reviewed journey policy has stable output with explicit rule types.

## `test/journeys.test.mjs` (11 tests)

- `records deterministic metrics and typed observations with an injected clock` — Proves journey recording is reproducible and observations retain their declared types.
- `standard measurements are always present and explicit metrics stay opt-in` — Proves core interaction counts are universal while optional measurements require policy selection.
- `wall-clock elapsed data is explicitly non-deterministic report-only metadata` — Proves elapsed time cannot masquerade as deterministic policy evidence.
- `normalizes findings and evidence once and uses references from journeys` — Proves shared evidence is stored once and linked instead of copied inconsistently.
- `serializes deterministically and round-trips the explicit v5 schema` — Proves journey reports have stable serialization and strict current-schema parsing.
- `rejects old report versions with an actionable migration error` — Proves stale report contracts are rejected with upgrade guidance.
- `failed assertion, skipped, unavailable-path, and infrastructure statuses stay distinct` — Proves product failures, omissions, unavailable workflows, and runner failures are not collapsed together.
- `bindings cannot inject findings, verdicts, severity, or recommendations` — Proves measurement adapters cannot author the human-facing judgment they are meant to inform.
- `unknown observations and malformed normalized references fail closed` — Proves unsupported evidence and broken references are rejected.
- `aggregates metrics and compares data without manufacturing a regression verdict` — Proves numerical aggregation remains separate from regression classification.
- `report tampering cannot change completion counts or measured aggregates` — Proves derived completion and metric summaries are recalculated rather than trusted from input.

## `test/pattern-review-diagnostics.test.mjs` (16 tests)

- `Tabs requires an attested strip and selected tab without changing legacy proof for other patterns` — Proves panel-only, clipped, or insufficiently visible Tabs evidence is downgraded and qualifying proof uses the identifying strip without altering the captured crop.
- `optional collector reconciles capture-time tab identity and distinguishes unavailable and clipped controls` — Proves unstable identity cannot establish tab proof and that checkpoint control inventory distinguishes paint, clipping, and unstable samples.
- `inline layout requires a bounded row composition, not a navigation child or a flex token` — Verifies exact sibling arrangement evidence and keeps wrappers and unqualified controls as context.
- `new Text entry attachments retain verified native radios only as context` — Proves the saved DOM must confirm the role and type of the exact claimed node; preserves genuine text fields and rebuilds prior bindings without reinterpreting their proof.
- `new Stack attachments preserve real composition, not wrapped KPI widgets or a single field with help` — Proves new attachments keep independent layout branches, downgrade wrapper and clipped crops to context, and revalidate historical candidates under their original proof rules.
- `Tabs review variants use captured panel ownership and close affordance, without changing proof or family` — Proves exact DOM and painted close-control linkage distinguish workspace and local tabs while incomplete ownership remains unverified.
- `Inline action review groups require recorded control semantics or a pack-bound command annotation` — Proves exact DOM and evidence pack binding separate commands and disclosures, leave unsupported claims broad, and preserve the original proof and candidate.
- `Secondary treatment separates declared popup behavior from unverified usage without changing proof` — Proves popup declarations group sightings without changing the audit association or paint proof.
- `Secondary treatment keeps task-surface and ambiguous sightings separate, without label or route inference` — Proves exact task-surface structure distinguishes form and detail action groups from ambiguous or ordinary-row controls.
- `Secondary report trigger links only reciprocal, unique bound menu evidence and exact journey repeats` — Proves related context requires an archive-verified trigger/menu relationship and does not upgrade context or match by label.
- `atomic coverage links only same-checkpoint identities and leaves missing data advisory` — Proves the diagnostic joins only captured checkpoint identities, separates clipped and unavailable cases, and never mutates the candidate.
- `Tabs proof changes remain actionable in a migrated draft but cannot silently pass save` — Proves a downgraded Tabs strip and fresh replacement are independently visible during reconciliation; neither is silently accepted and unrelated decisions stay intact.
- `Concrete Tabs are independently writable and retain earlier combined decisions as history` — Qualifies structurally distinct captures with the same captions, retains unavailable or ambiguous context, and verifies stable reattachment, prior notes, and independent approval.
- `Concrete Inline patterns keep behavior, unknown evidence, and legacy decisions independent` — Verifies manifest-bound command intent, disclosure states, unclassified context, stable reattachment, legacy notes without inheritance, and independent approval despite a shared button style.
- `Text entry splits only qualified controls and does not inherit the combined decision` — Proves capture-qualified Search and form intent, preserves combined history, and rejects placeholder-only and stale or missing bindings.
- `Badge matcher repairs only proved links and leaves the saved observation identity intact` — Proves a unique captured color or a bound dynamic source member repairs the known flag without treating ambiguous, unrelated, or context-only records as resolved.

## `test/patterns.test.mjs` (8 tests)

- `records control values only for configured components from the configured module` — Proves pattern inventory ignores lookalike controls outside the reviewed component source.
- `records configured review props, semantic text, and conditional provenance honestly` — Proves review-only color joins raw review identity while visible text, navigation, and accessibility evidence retain conditional provenance.
- `discovers configured reexports, native semantics, and notification call adapters` — Proves configured wrappers, native elements, notification calls, and theme font tokens become distinct source occurrences without guessed runtime context.
- `review props preserve literal branches and honest dynamic color states` — Proves literal red and unknown dynamic color branches remain separately visible without changing operational baseline inventory.
- `counts each debt rule` — Proves inline styles, hard-coded colors, pixel literals, native controls, and icon-library use are counted independently.
- `compare blocks new control values and per-file debt growth, and reports stale entries` — Proves policy comparison catches new variation and debt while identifying removable baseline entries.
- `operational pattern floor advances after improvements without baseline rewrites` — Proves reduced source debt cannot be reintroduced under stale checked-in allowances.
- `baselines are deterministic and malformed baselines fail closed` — Proves pattern snapshots serialize stably and invalid snapshots are rejected.

## `test/playwright.test.mjs` (8 tests)

- `optional Playwright adapter flushes independent browser counts into a step` — Proves browser-observed interaction counts are captured separately and committed to the active journey step.
- `adapter ignores child frames, stops route capture on dispose, and rejects bad events` — Proves frame noise, post-disposal events, and malformed browser messages cannot contaminate measurements.
- `adapter retries a flush that races with main-frame navigation` — Proves navigation timing does not silently lose pending interaction counts.
- `adapter requires a Page-compatible object and a safe binding name` — Proves invalid browser objects and unsafe exposed-function names are rejected.
- `visual capture derives generic font readiness from the reviewed profile` — Proves screenshot readiness uses fonts declared by the reviewed visual profile.
- `visual capture rejects an unreviewed viewport` — Proves screenshots cannot be accepted under dimensions outside the reviewed profile.
- `visual capture rejects an unreviewed browser version` — Proves browser identity must match the reviewed visual profile.
- `visual capture requires every reviewed mask to match` — Proves visual masks are valid only when every reviewed selector resolves.

## `test/proof-retirement.test.mjs` (8 tests)

- `advisory evidence reports explicit exclusions without verifying or changing saved approval` — Separates a receipt-bound evidence gap from strict approval and refuses missing, stale, insufficient, or changed-scope evidence.
- `verified stale passive proof is retired without changing current proof or saved decisions` — Proves uniquely covered occluded evidence is retained as context, while saving an approval preserves the old snapshot and records a receipt.
- `unrelated, missing, changed, or ambiguous proof never covers a historical gap` — Proves loss of required proof and changes to journey scope, runtime state, or identity remain unresolved.
- `historical exceptions, scoped approvals, and unavailable archive proof fail closed` — Proves unavailable provenance and explicit family or observation scope prevent automatic retirement.
- `retirement receipts survive another refresh but do not grant approval or count as proof` — Proves receipts are deduplicated, retain provenance, and never replace archive and current proof validation.
- `changed candidate revalidates replacement without rewriting receipt or granting approval` — Preserves snapshots, decisions, and the historical receipt while verifying a new binding, and rejects altered historical capture hashes.
- `cross-policy retirement requires unchanged proof scope and both byte-bound reports` — Revalidates a same-scope retirement across an unrelated policy edit and rejects changed use-case policy, corrupted archives and incompatible historical schemas without accepting the archive as a current report.
- `staged refresh fails closed on missing archives and concurrent owner changes` — Rejects missing historical provenance and detects a newer owner save before producing a usable bundle.

## `test/prototype-parity.test.mjs` (5 tests)

- `prototype and production achieve parity despite layout/pixel differences when contracts match` — Proves parity compares contracts, not pixels or element ids.
- `prototype-to-production parity catches behavioral, semantic, and quiet-link regressions` — Proves changed behavior, link styling, and new contract violations are reported.
- `parity treats record ids and counts as data but reports removed duplicates and hidden controls` — Proves different sample data passes while a removed or hidden control is missing, and additions are informational.
- `parity pairs a control whose binding or label changed instead of calling it missing` — Proves a changed binding or name is reported as that change.
- `parity reports failed probes, mislabelled adapters, and unmatched viewports as incomplete` — Proves unusable or non-overlapping evidence never counts as parity.

## `test/quiet-button-review.test.mjs` (3 tests)

- `Quiet review separates verified native and ARIA state from Button treatment and paint` — Proves disabled state agrees with captured semantics and does not alter paint eligibility or the recorded appearance.
- `Quiet review identifies a destination link without rewriting identity, history, or neighboring families` — Proves a matching captured link is a presentation diagnostic while ambiguous or unrelated controls and stored observations are unchanged.
- `Quiet discovery, eligibility, owner dispositions and advisory counts distinguish treatment, purpose and state` — Keeps source lookalikes and native state separate from applied Quiet proof and preserves saved intent.

## `test/ratchet.test.mjs` (4 tests)

- `absolute target debt stays visible without becoming a regression` — Proves unchanged target breaches remain visible debt while only directional worsening blocks.
- `exit precedence retains every category` — Proves evidence, policy, regression, debt, improvement, and advisory signals survive deterministic exit precedence.
- `visual changes await review unless a directional rule proves regression` — Proves exact-pixel change is a review candidate rather than an invented directional regression.
- `candidate-controlled evidence producer fails closed` — Proves unattested or candidate-owned measurement production can never return a clean recommendation.

## `test/review-app.test.mjs` (34 tests)

- `review app bounds repeated checkpoint rendering while preserving expansion` — Proves only equivalent sightings share a representative, retaining original occurrences while differences in image, interaction state, family, and granular decisions remain separate.
- `Tabs review sections group by observed variant without merging proof or inventing a family` — Proves display groups separate supported tab variants while retaining equivalent sightings within each group.
- `Repeated row disclosures retain each target and do not collapse different states, styles or decisions` — Proves repeated controls keep each original occurrence and that state, style, image, conflict, and row-specific decisions remain distinct.
- `review startup shows static loading feedback and can retry a failed state request` — Proves loading feedback is available before scripts or data, and a failed state request can be retried without duplicate loads or exposing review controls early.
- `private Review links recover a blocked Audit route and keep credentials out of navigation` — Covers a fresh tab with no session link, pasting a private link into a blocked tab, Audit area history and same-tab reload, and explicit invalid or expired credentials.
- `the review page has landmarks, a skip link, live regions, and a labelled tab pattern` — Proves the review page exposes a skip link, header, navigation, and main landmarks, polite status and alert regions, and tabs that control labelled panels.
- `every rendered control is labelled and every reference resolves across views` — Proves every input, select, and textarea in every use-case and coverage view has a label, every ARIA or label reference names an element that exists, and no empty placeholder renders as visible text.
- `UI patterns support deep-link detail, decision save feedback, and isolated persistence` — Proves pattern review deep links, source detail, decision editing, save confirmation, reload, and separation from use-case decisions.
- `semantic pattern catalog reviews variants and observations with accessible lazy evidence controls` — Proves semantic families expose implementation and observation decisions, accessible filters and expansion controls, explicit missing-evidence reconciliation, and bounded crop rendering while unmatched matchers remain read-only.
- `utility reference disclosures keep original sightings, saved notes, and unresolved evidence separate` — Proves the exact picker is reference only on Select, closed utilities are optional, and uncertain roles or saved exceptions remain visible.
- `proposed usage guidance stays with the verified review group, not unknown evidence` — Proves each verified Inline action and Tabs group receives its own proposal, broad guidance stays separate, and unrelated families and saved artifacts are unchanged.
- `Secondary treatment usage groups expose related context without changing original decisions` — Proves the landing distinguishes the optional example question from the policy decision, keeps it out of the action queue, and preserves the grouped context and related menu's context-only status.
- `context-only diagnostics stay outside approval while mixed element proof saves cleanly` — Proves high-volume checkpoint context remains collapsed, bounded, disposition-free, and excluded from approval while valid mixed element proof can save and context-only families fail with a focused actionable issue.
- `feedback taxonomy renders independent families and a read-only superseded reconciliation record` — Proves owner badges and the Needs review filter lead to working decision, evidence, and save controls; an approved pattern with new proof retains its saved decision while awaiting review. Completed and terminal decisions stay out of the task queue, and the legacy record keeps its saved history and independently labelled successor links.
- `Boolean taxonomy renders independent behavior families and a read-only superseded reconciliation record` — Proves Checkbox, Switch/toggle, and Radio-group evidence have independent family, variant, and observation controls while the broad legacy family remains read-only and cannot receive transferred decisions.
- `direct-route entry points edit, persist, and reject malformed paths accessibly` — Proves reviewers can enter and save a canonical direct route while malformed paths receive linked inline errors, preserve focus, and cannot be accepted or saved.
- `tabs and lists follow the arrow, Home, and End keyboard pattern` — Proves keyboard users can move between tabs and through inbox items across outcome groups without a pointer.
- `the Audit tab shows the saved advisory result and excludes unsaved edits` — Proves the integrated read-only use-case area uses the exact saved revision, keeps unsaved edits out, exposes the prominent refresh-required banner, keeps the fallback prompt collapsed while copy works, opens/focuses it after clipboard denial, and exposes independent interface scores without repository writes.
- `Audit area routes, nested tabs, history, and main-tab status links stay aligned` — Proves a validated completed-with-gaps marker downgrades the top banner truthfully, while the compact Overview and five keyboard-accessible audit areas preserve routes, history, exact selection, and matching status links. Reported pattern compliance totals are distinct from owner tasks.
- `incomplete discovery drafts lead with completion and require explicit approval` — Proves incomplete assessment drafts and new owner-added definitions persist as undecided drafts, remain outside authority/catalog output, and require their explicit approval controls before becoming authoritative.
- `Review shows staged requirements and Critical User Journeys through owner approval and reload` — Proves pending text stays out of the preview until approval and save, reopening preserves the exact wording, journeys, and active catalog, and a stale candidate with an unavailable rerun handoff shows the blocker without a placeholder or copy controls.
- `existing catalog definitions are searchable and owner overlap reconciles through the stable-ID revision flow` — Proves Sites and Platform Blueprints appear in the searchable existing-catalog group and an overlapping owner addition transfers through an explicit stable-ID revision, traceable reconciliation, single preview entry, and revision-bound rerun handoff.
- `one approval follows the current definition and reset preserves approval intent` — Proves one approval choice stores edited content compatibly, remains selected through later edits, and changes back to original approval data when reset restores the assessment proposal.
- `owner queue separates saved decisions from remaining review work across reloads` — Exercises explicit merge targets and movement previews, filtering, approval, rejection, split parts, coverage exclusion, legacy approval, deep links, and the caught-up state using disposable saved reviews.
- `decisions keep focus and save leaves one lifecycle-aware rerun action` — Proves focus survives server re-evaluation, the success banner confirms the authoritative save without repeating rerun instructions, and the global lifecycle banner remains the only visible rerun action across Summary and Audit while catalog activation remains unchanged.
- `dirty reviews warn on browser unload and require confirmation before close` — Proves unsaved state triggers browser protection, Close requires an explicit discard confirmation, cancellation focuses Save, and confirmation closes without saving.
- `a clean stale client reloads when the stable server fingerprint changes` — Proves a clean long-lived tab cannot keep rendering an obsolete review bundle after the stable watch process begins serving a newer source fingerprint.
- `closing cancels queued and in-flight evaluation before a new review session` — Proves closing or tearing down a review invalidates delayed evaluation work so an old session cannot send its token to or update a later session.
- `an exclusion without a rationale is flagged in place and stays unresolved` — Proves excluding an item demands its own rationale, marks the field invalid with a linked message, and keeps the item unresolved.
- `Evidence opens on one capture assessment and four separate replacement decisions, with full context and filters on demand` — Proves the actionable queue keeps unlike decisions separate, bounds the complete capture view, and preserves direct proposal and contextual image access.
- `Evidence moves verified repeats out of the queue and explains an exact visual match with missing context` — Shows retained decisions without an approval button and explains recapture needs on still-pending matches.
- `Evidence refreshes the proposal basis on either ordinary save and never changes previously saved choices` — Proves ordinary saves update proposal controls without a second GET, retain the exact earlier choices, and use the newly validated basis for any separate replacement action.
- `Evidence shows replacement verification immediately and advances only on a confirmed receipt` — Keeps the decision pending during verification, handles stale or uncertain results without claiming success, and advances the queue only after receiving a valid receipt.
- `the stylesheet provides visible focus, reduced motion, and dark mode without external assets` — Proves the app ships visible focus, reduced-motion, and dark-mode styles and loads no external resources or HTML-injection paths.

## `test/review-build.test.mjs` (2 tests)

- `review source fingerprint is deterministic and changes with UI or model source` — Proves the source manifest is stable for unchanged files and changes for either review assets or model modules.
- `served review build separates deterministic source identity from process identity` — Proves restarts retain source identity while exposing a distinct process ID and start time.

## `test/review-cli.test.mjs` (24 tests)

- `review without a candidate explains what is missing, offers the agent prompt, and writes nothing` — Proves the default command explains the missing assessment, prints the copyable agent prompt in text and JSON, and leaves the repository untouched.
- `an explicit candidate path that does not exist is an input error with guidance` — Proves a named but missing candidate fails with exit 2 and a next step instead of falling back silently.
- `review --format json reports status without starting the app or writing files` — Proves automation can read review progress and the activation command without a server or any write.
- `review app selects the exact staged pattern candidate and owner file` — Proves staging does not fall back to default paths and refuses missing, misbound or conflicting explicit selections.
- `review stage-definition saves only pending additions and stable-ID revisions` — Proves staging preserves saved decisions, refuses conflicting edits, and excludes new definitions and their requirements from the catalog preview.
- `stage-definition preserves omitted requirements and stages exact replacement or clear for the stable ID` — Proves retention on omission, ordered verbatim replacement, explicit clear, idempotency, stale retry protection, and preservation of old approvals, owner data, and bindings.
- `stage-definition can replace fields only in an exact saved pending revision` — Proves guarded replacement can clear rationale and update requirements without touching other fields, the preview, active catalog, or approved decisions.
- `stage-definition rejects invalid requirements and out-of-scope authoring input without writes` — Proves malformed or unrepresentable requirements, unknown fields, approval options, and escaping draft paths cannot write review state.
- `review export renders approved persona outcome and journeys to Word without activating` — Proves Word export reads the exact saved preview, escapes document text, excludes pending intent, and leaves active policy unchanged.
- `review audit assesses the exact saved preview against an explicit trusted base without writing` — Proves canonical JSON and deterministic Markdown keep active policy separate from approved definitions in the exact saved inactive preview, expose compact use-case/control groups and synchronized hashes, report readiness and guard advice, and leave review artifacts byte-for-byte unchanged.
- `review rerun commands own the validated in-progress and completion marker lifecycle` — Proves the package, not an agent-authored JSON file, writes the advisory marker, preserves review/preview bytes, and derives completed-with-gaps from the exact current audit.
- `rerun stages a changed assessment and completes over the byte-exact owner review` — Proves refresh and completion use separately generated assessment files, preserve frozen owner bytes, and repeat without mutation.
- `rerun audit and completion revalidate the explicit pattern archive and original saved review` — Proves the prior candidate must match byte-for-byte, the selected owner revision cannot be substituted, and missing journey context still prevents completion.
- `staged rerun verifies distinct historical and current pattern policies without replacing the saved review` — Checks staged carry-forward and completion with independent policy bindings, rejects policy swaps, manifest changes and a report linked to the wrong policy, and preserves both the saved review and staged outputs.
- `combined Review verifies the archived pattern catalog apart from the staged draft and the current Audit report` — Exercises both native routes with deliberately different archive, draft, and Audit report bindings. Confirms standalone behavior, refuses swapped or tampered manifests, and checks that loading and refreshing Audit does not start a rerun or write the checkout.
- `staged rerun rejects bypasses, partial outputs, substitutes and owner changes` — Proves stage and marker ties fail closed on missing receipts, modified outputs, rehashed substitutions, same-intent byte edits, and real later saves.
- `a stale finding permits a fresh handoff and marker but cannot be audited or completed` — Proves stale requirement bindings cannot suppress Copy or a fresh start, existing runs remain untouched, and audit and completion still reject those findings; a mismatched preview blocks the handoff and start.
- `review audit separates local outcomes, score readiness, trust, and incompatible journey evidence` — Proves successful and failed local execution remain explicit audit outcomes, target readiness and provenance stay independent, and unrelated old-version journey evidence remains incompatible and fail-closed for enforcement.
- `approved saved-review intent can use reviewed journey coverage before catalog activation` — Proves an approved inactive preview use case can consume its reviewed journey policy without waiting for active catalog membership.
- `review audit rejects stale previews and a working active catalog that differs from its trusted judge` — Proves audit provenance cannot silently use a stale preview or let candidate policy replace the trusted active catalog.
- `prepare and activate run end to end without a second approval or enforcement change` — Proves activation uses authoritative saved approvals, requires the exact catalog hash, and changes no configuration, baselines, or enforcement.
- `prepare clearly warns when every discovered definition is an incomplete draft` — Proves preparation separately counts complete proposals and incomplete drafts, records focused questions, and warns rather than presenting an all-draft assessment as proposal-ready.
- `review options are rejected outside review and incompatible options are rejected inside it` — Proves review-only flags cannot leak into other commands and each review subcommand rejects options it does not use.
- `review help and documentation describe authoritative approval and activation with the exact agent prompts` — Proves help states the loopback and activation boundary and that the README and review guide carry the exact agent prompts the CLI prints.

## `test/review-rerun.test.mjs` (5 tests)

- `rerun marker finalizes an exact completed-with-gaps audit and validates every bound input` — Proves completion records the saved review, owner-intent digest, candidate, preview, trusted base, evidence, audit identity, explicit gaps, and inactive safety envelope.
- `rerun marker rejects stale revision, same-revision hash drift, and evidence drift` — Proves revision, review-content, and collector-input changes each invalidate a previously completed marker.
- `infrastructure failure cannot finalize and leaves the marker in progress` — Proves a partial or failed collector run cannot become current and retains the required-refresh state.
- `pattern context coverage and manifest provenance bind completion and unsupported collection blocks it` — Proves rerun completion requires fresh candidate, manifest, and one attempted context envelope per successful journey while explicit empty observation remains valid.
- `clean completion becomes current and any new save invalidates it immediately` — Proves a gap-free rerun produces current status while the next authoritative save invalidates it by exact revision binding.

## `test/review-server.test.mjs` (17 tests)

- `the review server binds only to loopback and serves self-contained assets with strict headers` — Proves the app is bound to 127.0.0.1, never answers on other interfaces, and serves assets with a restrictive content security policy and no external URLs.
- `one Review session serves exact archived catalog proof and isolated evidence decisions` — Checks the scoped archive, token and origin controls, independent evidence checkpoints, and stale or foreign binding rejection without touching saved approvals.
- `the review API requires the session token and a loopback Host header` — Proves API calls without the session token or with a rebinding Host header are refused.
- `pattern visual endpoint serves only token-authorized declared hash-verified assets` — Proves visual serving requires the exact token and candidate declaration, rejects traversal, and rechecks image hashes before returning safe media.
- `pattern review API presents unresolved granular approval but rejects saving it` — Proves a new approval in a legacy request gets a neutral evidence snapshot, and unresolved granular approval is rejected on save.
- `native Secondary review persists independent scopes without weakening evidence checks` — Proves individual acceptance, pattern intent, and explicit bulk defaults save independently; strict verification still sees pending evidence, stale revisions fail, and an older payload cannot drop genuine defaults.
- `the review API rejects cross-origin, cross-site, non-JSON, and oversized requests` — Proves cross-origin and cross-site requests, wrong content types, oversized or malformed bodies, unknown methods and paths, and approval claims are rejected.
- `the review API preserves undecided drafts and rejects stale incomplete approval choices` — Proves server evaluation accepts draft fields without approval while refusing incomplete original or revised approval payloads without writing.
- `evaluate never writes files and save writes only the review and its preview` — Proves evaluation is read-only, saving writes exactly the authoritative decisions and inactive preview, returns/reloads a handoff bound to the just-saved revision/hash, and refuses a replayed stale revision.
- `Audit readers batch before verification and recheck when arriving after dispatch or failure` — Proves pre-dispatch readers share one result, later reads cannot reuse work that started earlier, and a failed run does not poison retry.
- `Review does not verify Audit for shell or save and does not publish an in-flight result after authority changes` — Proves a matching marker is not verification, state and save respond during Audit, and changes to saved revision or marker invalidate publication.
- `the Audit API renders one saved JSON result as Markdown without repository writes` — Proves the token-protected GET renders Markdown from the same evaluator result, binds canonical JSON, Markdown body, and file hashes, models refresh-required/current lifecycle only from an exact collector-run review binding, and does not change repository files.
- `closing from the app stops the server and the review command exits cleanly` — Proves Close review ends the local process and reports that saved approvals remain authoritative while activation is unchanged.
- `persistent review sessions are private, reusable, port-bound, and rotate only when deleted` — Proves first use creates a mode-0600 256-bit token, assigned ports and tokens survive reload, conflicting ports fail closed, and deletion rotates the token.
- `persistent review sessions reject traversal, symlinks, permissive modes, and invalid schemas` — Proves the session secret cannot escape through a relative path, follow a symbolic link, use group/other permissions, or load malformed data.
- `one persistent CLI link cold-loads before and after a controlled restart` — Proves the CLI persists an automatically assigned port, Close stops the first server, and the exact original private URL serves bundled assets and authorized API state after restart.
- `review sessions remain ephemeral by default` — Proves omitting `--session-file` continues to generate a fresh random token for every server.

## `test/review-store.test.mjs` (10 tests)

- `large runtime-backed UI-pattern artifacts retain a bounded dedicated read limit` — Proves comprehensive runtime pattern evidence can exceed the generic artifact ceiling while remaining subject to a finite UI-pattern-specific limit.
- `prepare stamps repository identity and input hashes without overwriting` — Proves prepare records root commits, the current commit, and hashes of every assessed file, and never overwrites a candidate.
- `prepare rejects forged identity, missing or escaping inputs, and policy destinations` — Proves agent-authored identity, missing or escaping source paths, and candidate paths that name active policy are refused.
- `stale candidates are detected from changed inputs and from a different repository` — Proves edited or deleted assessed files and a foreign repository mark the candidate stale while unrelated commits do not.
- `saves are atomic, revisioned, and refuse concurrent or foreign overwrites` — Proves saves replace files atomically, advance the revision, reject a stale revision, and never overwrite a preview ux-guard did not generate.
- `review artifact paths cannot target active policy, escape the repository, or follow symbolic links` — Proves review, preview, and candidate paths are confined to safe repository-local destinations.
- `a review recorded against another candidate is refused instead of silently reapplied` — Proves decisions bound to a different candidate hash are not applied to a new assessment.
- `refresh updates undecided assessment content while preserving saved owner decisions and revision` — Proves refresh updates assessment evidence, keeps serialized proposal decisions, owner additions, active-definition revisions, and reconciliation records unchanged, preserves revision and approved intent, surfaces newly detected active-definition overlap, and refuses to remove a reviewed proposal.
- `activation requires a saved, current, conflict-free review with an exact preview` — Proves activation refuses unsaved or stale reviews, blocking issues, and a preview that differs from the saved decisions.
- `activation replaces an existing catalog only with its exact current hash and changes nothing else` — Proves catalog replacement requires the current hash, an unconfigured repository needs an explicit catalog path, and nothing outside the catalog changes.

## `test/review-verification.test.mjs` (5 tests)

- `handoff verification binds fingerprint and rendered DOM to the exact persistent process` — Proves authenticated process identity and cold-browser DOM checks use the same fixed token and port, and visible existing-definition cards/search/detail assertions cannot be satisfied by hidden or unrelated page text.
- `handoff verification distinguishes rationale from assessment evidence` — Proves a cold-browser deep link can assert the exact authoritative rationale and assessment notes independently and cannot override the private session token.
- `handoff verification fails stale source before opening Chrome` — Proves a served/current fingerprint mismatch stops handoff before browser validation can mask stale assets.
- `handoff verification rejects a different browser-rendered snapshot` — Proves the cold browser must render the same fingerprint returned by the authenticated process.
- `handoff verification rejects a duplicate visible rerun action` — Proves cold-browser handoff rejects any page that exposes more than the single primary rerun action in the global lifecycle banner.

## `test/review-watch.test.mjs` (3 tests)

- `source watch restarts one child with the same persistent session and exits after intentional Close` — Proves source changes restart one child without URL churn and an intentional Close cannot loop.
- `watch child arguments retain review evidence and force one non-opening child` — Proves supervised restarts preserve audit inputs while browser opening remains a one-time parent action.
- `competing server cleanup accepts only the persistent token owner` — Proves startup cleanup closes only a server authenticated by the private session and refuses unrelated port occupants.

## `test/review.test.mjs` (16 tests)

- `use-case candidates validate strictly and reject approval, forged identity, and unsafe paths` — Proves drafts and candidates reject unknown fields, approval claims, agent-written identity, and unsafe paths.
- `candidate direct-route starts validate and round-trip without impersonating navigation starts` — Proves direct routes survive candidate validation and catalog emission while malformed or navigation-disguised variants fail closed.
- `candidate definition status is inferred for legacy files and contradictory declarations fail closed` — Proves old candidates gain deterministic proposal-or-draft status from completeness while explicit status that conflicts with fields is rejected.
- `review decisions round-trip canonically and reject unknown proposals, subjects, and actions` — Proves saved decisions serialize deterministically, legacy owner-added approval remains unchanged, and invalid proposal, subject, action, or owner-added decision references fail closed.
- `incomplete drafts remain undecided until explicitly completed and approved` — Proves pending completion edits affect a draft without catalog inclusion, explicit completed-use-case approval can include it, and incomplete or stale approval choices fail semantic validation.
- `complete proposals approve directly while incomplete drafts stay out until completed` — Proves complete proposals support direct approval while drafts enter the catalog only after all missing definition fields are completed and explicitly approved.
- `reject and split leave dependent mappings unresolved until they are remapped` — Proves removing or dividing a proposal does not silently keep its surfaces covered.
- `merge folds starts and mappings into an approved target and rejects unapproved targets` — Proves merged proposals contribute their starts and coverage to an approved use case and cannot merge into an undecided one.
- `added use cases and split parts must be complete and cannot collide with the catalog` — Proves new owner-added entries begin pending and stay outside authority/catalog output until explicit approval, legacy saved additions remain approved, and all additions are validated against active/proposed identifiers.
- `active definitions stay visible and semantic overlap reconciles to one stable definition` — Proves active Sites and Platform Blueprint definitions remain visible, evidence-backed storage overlap blocks readiness, and reconciliation preserves one stable-ID preview definition plus unchanged bindings and metadata.
- `supporting workflows require an explicit relationship and do not become use cases` — Proves supporting-workflow classification requires a named use case and rationale while remaining distinct from a catalog definition.
- `unresolved and exclusion accounting keeps unknowns visible instead of reporting success` — Proves coverage totals count unresolved items and rationale-free exclusions as unresolved rather than covered.
- `mapped surfaces become catalog starts that the catalog check accepts` — Proves surface mappings become catalog starts that the existing catalog validation accepts.
- `the generated catalog diff is exact, deterministic, and keeps the active entries` — Proves the preview diff matches the generated catalog exactly and preserves existing entries and inventory.
- `catalog YAML emission round-trips through the strict parser or refuses to write` — Proves generated YAML parses back to the same catalog or is refused before writing.
- `unified diffs use minimal hunks with three lines of context` — Proves diff hunks are minimal and correctly positioned for additions, removals, and new files.

## `test/run-contract.test.mjs` (5 tests)

- `policy digests use canonicalized content and Node cryptographic hashes` — Proves equivalent policy content has a stable cryptographic identity.
- `run envelope records provenance, versions, profile, completion, errors, and hashes` — Proves every evidence run carries the context needed for later trust decisions.
- `unexecutable product paths are completion evidence, not infrastructure errors` — Proves an unavailable user workflow is distinguished from runner failure.
- `tampered completion, traversal artifacts, and bad digests fail closed` — Proves altered summaries, unsafe artifact paths, and invalid hashes are rejected.
- `completion result is derived rather than journey-authored` — Proves the final run result is computed from evidence rather than accepted from a producer.

## `test/setup.test.mjs` (8 tests)

- `setup explains insufficient evidence in an empty repository without writing files` — Proves setup reports unknown evidence honestly and leaves an empty repository unchanged.
- `setup tailors next steps and keeps the README transcript exact` — Proves the terminal flow omits irrelevant work, explains its supporting file, and stays byte-for-byte synchronized with the documented hard-coded-color example.
- `setup JSON is deterministic, noninteractive, and keeps approval boundaries explicit` — Proves automation output is stable and cannot imply policy, baseline, waiver, or enforcement approval.
- `setup never overwrites an existing supporting review file or active policy` — Proves setup preserves prior review work and refuses to replace active policy.
- `setup supporting review paths reject traversal and symlink escapes` — Proves supporting review writes remain within real repository directories.
- `primary help leads with setup, check, and report while advanced help preserves reference commands` — Proves everyday help stays outcome-focused while existing maintainer commands remain discoverable.
- `check and report errors point unconfigured repositories to the safe first step` — Proves daily commands give actionable guidance without bypassing review.
- `legacy discovery output and schema remain backward compatible` — Proves the additive setup flow leaves the original discovery artifact contract intact.

## `test/shards.test.mjs` (8 tests)

- `immutable per-test shards aggregate deterministically independent of file order` — Proves parallel evidence fragments produce one stable aggregate regardless of directory order.
- `aggregation records a consumer-neutral default artifact path` — Proves aggregate provenance uses a generic default location rather than a product-specific path.
- `parallel shard paths are safe and collision-resistant from policy ids` — Proves policy identifiers become repository-safe shard names without collisions.
- `immutable writes reject duplicate expected shard output` — Proves a test cannot silently overwrite another evidence fragment.
- `aggregation fails closed on missing, malformed, and unstable shards` — Proves incomplete, invalid, or changing evidence directories are rejected.
- `aggregation rejects symlinks and filename/content mismatches` — Proves shard identity cannot be redirected or mislabeled through filesystem tricks.
- `corruption canary detects a duplicate shard id under another path` — Proves duplicate logical evidence is detected even when stored under a different filename.
- `aggregation distinguishes forged run identity from a tool or policy upgrade` — Proves tampering is reported separately from a legitimate contract-version mismatch.

## `test/skill.test.mjs` (3 tests)

- `ux-guard skill metadata is concise, valid, and trigger-rich` — Proves the distributable skill follows metadata conventions and advertises the requested user intents.
- `ux-guard skill preserves approval, evidence, and production-UI guardrails` — Proves agent guidance cannot hide missing evidence, silently approve artifacts, or modify UI merely to pass.
- `ux-guard skill is included by the npm package allowlist` — Proves the project skill is selected for distribution with the package.

## `test/source-analysis.test.mjs` (17 tests)

- `source analysis distinguishes dialog-launch Button from navigating Button and tracks local wrappers` — Proves aliases and wrappers resolve, and the wrapper's usage is judged instead of its definition.
- `source analysis distinguishes unresolved dynamic variants and unknown handlers from proven violations` — Proves runtime variants and opaque callbacks are unresolved, not violations.
- `source analysis covers JS-generated HTML wireframes and catches button-styled anchors and deprecated adoption` — Proves generated markup is checked and deprecated components are blocked outside allowed files.
- `contracts sharing one component are disambiguated without explicit bindings` — Proves intent, context, and variant select a contract, and ambiguity only proves defects common to every candidate.
- `matchProps rules out contradicted contracts and alias modules must match` — Proves a contract does not apply when its identifying prop or import source differs.
- `default, namespace, and shadowed component names resolve correctly` — Proves each import form reaches its contract and an unrelated import with the same local name does not.
- `constant resolution respects reassignment, scope, and every conditional branch` — Proves only true constants resolve and one invalid branch is enough to fail.
- `spread props make absence unresolved instead of a proven violation` — Proves a missing prop or name is proven only when no unknown spread could supply it.
- `handler intent comes from calls, not from strings, comments, or closing a dialog` — Proves handler text is not evidence and local helper functions are followed.
- `controls in slots and render props are analyzed and layout classes are not records` — Proves nested JSX is visited and headings, layout classes, and menus do not create false contexts.
- `dynamic generated HTML reports the sink without proving a partial control` — Reports unresolved sinks without re-scanning their fragments or mistaking them for complete controls.
- `static HTML concatenation assembles controls and keeps their authored locations` — Checks nested local strings, good and bad controls, parent context, and source locations after escapes.
- `generated markup handles insertAdjacentHTML and JSX __html without re-scanning fragments` — Exercises both sinks and ensures the original string fragments are not counted as separate controls.
- `generated HTML addition follows JavaScript primitive and grouping semantics` — Checks numeric and string addition, grouping, and unresolved mixed BigInt/Number addition.
- `generated HTML resolves only initialized lexical constants and never mutable references` — Rejects parameters, reassignment, a hoisted shadow, early reads, and mutable object lookups.
- `project source audits retain unresolved generated HTML across files` — Verifies that unresolved HTML diagnostics survive file aggregation and contract evaluation.
- `static rules flag toggle buttons and hrefless anchors but not dynamic or linked duplicates` — Proves the static rules catch real misuse without matching on incomplete labels.

## `test/targets.test.mjs` (8 tests)

- `target attainment evaluates hard floors and strict at-most metrics` — Proves reviewed measurable targets and interaction ceilings are evaluated with their declared strictness.
- `at-most score is 100 when met, proportional when breached, and zero for a breached zero target` — Proves score arithmetic handles success, proportional overage, and zero-limit breaches deterministically.
- `journey and use-case scores use non-compensating minimum aggregation` — Proves a strong metric cannot hide a weaker one in rolled-up scores.
- `partial and absent target coverage remain explicit without a global score` — Proves incomplete target definitions do not produce a misleading overall number.
- `unexecutable and unmeasured target journeys are not scored` — Proves missing evidence does not become a fabricated low or high score.
- `interface journeys may target producer-specific observed metrics` — Proves reviewed Agentic and API targets may name canonical producer metrics such as tool calls without weakening standard Browser metric validation.
- `target ratchet compares direction from the immutable operational floor` — Proves an improvement advances the target floor and later movement toward old debt is a regression.
- `target breaches render independently with actionable recommendations` — Proves target failures remain separate from quality findings and receive specific remediation text.

## `test/ui-pattern-collector.test.mjs` (12 tests)

- `destination-link capture pins stable computed radius only to qualified native paint` — Checks opt-in stable style capture across the PNG boundary and rejects unstable state, geometry proof, or unsupported style data.
- `paint attestation accepts stable visible paint and retains a focus rectangle` — Proves capture-stable visible geometry produces eligible element proof and preserves optional control-detail geometry.
- `focus detail is retained only for an attested atomic control identity` — Proves composite or unrelated descendant controls cannot become a misleading magnified proof inset.
- `paint attestation rejects geometry or identity changes around capture` — Proves stale elements and moving rectangles fail closed across the screenshot boundary.
- `missing and malformed attestation fail closed without throwing in consumers` — Proves legacy and invalid proof data downgrades safely with actionable diagnostics.
- `painted outcome requires stable viewport-intersecting hit-test proof` — Proves a painted claim cannot validate without an unobscured target hit.
- `paint proof requires two-thirds unoccluded area-grid coverage` — Proves mostly occluded element records downgrade to explicit context while sufficient distributed target coverage remains valid proof.
- `legacy paint coverage is re-evaluated conservatively and insufficient data fails closed` — Proves prior attestations use the current visibility threshold only when their recorded sample data is sufficient.
- `area-grid hit testing handles overlays, owned descendants, and overflow clipping` — Proves distributed hit testing distinguishes unrelated occluders from small edge overlap and owned paint while sampling only the viewport- and clipping-ancestor-intersected region.
- `collector conformance reports complete element-proof capability` — Proves versioned envelopes with valid attestation reach the highest supported capability.
- `collector conformance downgrades legacy envelopes to checkpoint context` — Proves legacy proof claims remain readable but cannot qualify as element evidence.
- `collector conformance reports unchanged repositories at supported lower levels` — Proves repositories without runtime integration degrade to static or checkpoint capability rather than requiring product changes.

## `test/ui-pattern-consistency-browser.test.mjs` (10 tests)

- `independent scoped style reference preserves verified broad history and reports one drift without a score` — Verifies independent captures, a saved broad review with retirement proof, one scoped visual decision, and a deduplicated drift with incomplete coverage.
- `scoped style references reject draft authority, altered capture identity and mixed packs` — Rejects unauthorized choices and mismatched discovery, envelope, scope, profile, observed state or two-sided style facts.
- `scoped style references never waive broad evidence blockers or missing retirement proof` — Requires the pinned archive and still applies the family gate to unresolved evidence.
- `native destination-link style keeps retained purpose and state and reports one drift with partial coverage` — Exercises an explicitly accepted link reference, one drift across repeated sightings, and unavailable numerical evidence for incomplete coverage.
- `destination-link capture does not infer unavailable facts, reconcile altered nesting, or relabel hover as rest` — Rejects missing computed style, ambiguous markers, altered navigation identity, and default-only reference acceptance; hover remains a distinct state.
- `native saved proof and repeated changed captures reach the adopted ratchet and reviewed metric` — Verifies stage envelopes, DOM, PNGs, and a committed native owner decision before producing one same-family drift and a separate score.
- `exact unmapped sightings prevent complete coverage without hiding known adopted style drift` — An accounted but unassigned sighting cannot establish a reference or complete a scoreable denominator, even when its selector fits a known control.
- `native adapter rejects unbound commit scope profile authority and edited source` — Rejects a wrong checkout, variant, viewport, candidate or envelope digest, mismatched Browser report, changed committed automation, or altered capture bytes.
- `native adapter preserves unmatched and ambiguous sightings without fabricating a bound control` — Keeps unbound sightings separate from control counts and reports missing observations, style facts, and controls awaiting alignment without a score.
- `observed style and advisory or excluded native review cannot establish a reference` — Requires an exact effective saved owner decision for the matching family, not a candidate observation, uncommitted review, draft, broad default, or exclusion.

## `test/ui-pattern-consistency.test.mjs` (7 tests)

- `adopted same-purpose style drift reaches the generic ratchet without changing family` — Shows both directional regression and recovery within one reviewed family.
- `distinct destructive purposes and reviewed same-family variants remain compliant` — Differentiates destructive intent, contextual variants and state-specific styles.
- `unmatched excluded insufficient and unobserved evidence stays out of compliance and scores` — Preserves classification gaps and withholds the metric without complete coverage.
- `reference proof must be accepted and pinned independently of runtime and drafts` — Rejects excluded-only proof, unapproved drafts and changed artifacts.
- `repeated sightings count by verified control and state rather than capture or matcher` — Counts one drift per control-state while retaining traceable sightings.
- `advisory and incompatible pattern assessments cannot change the active ratchet` — Exercises advisory behavior and rejects wrong commits, scopes and profiles.
- `reviewed pattern targets consume complete measurements without rescoring the original lane` — Applies the ordinary score formula to the opt-in metric without changing historical or unrelated scores.

## `test/ui-pattern-evidence-draft.test.mjs` (7 tests)

- `staged evidence receipt accepts only the exact verified rows and writes exclusively` — Rejects missing or changed bindings, duplicate or unrecognized observations, missing rationales, and overwrite or escape attempts.
- `staged evidence server requires owner session and fresh evidence at submit` — Exercises loopback authorization, refusal after a stale change, and exclusive draft save.
- `work-in-progress saves bind exact human rows and reopen without a complete receipt` — Tests authenticated partial saves, unfinished choices and notes, reopen, exact retries, and concurrent edit conflicts without writing a complete receipt.
- `interrupted completion retries only identical decisions and preserves the existing receipt contract` — Checks the completion gate, exact recovery after interruption, and byte-identical exclusive receipt publication.
- `model evidence groups preserve control identity and bind each assessment to proven input` — Groups only exact control contexts, and rejects duplicate, stale and unsupported model answers.
- `model rubric separates same use from style, different intent, and proof gaps` — Checks the bound rubric and independent model findings, justified style variants, distinct lookalikes, unproven evidence, and legacy report compatibility.
- `saved model selections retain attribution but never alter completed receipt replay` — Rejects forged suggestion attribution, preserves it on resume, and checks the published receipt format stays unchanged.

## `test/ui-pattern-local-id.test.mjs` (3 tests)

- `local ID proof verifies a renamed, uniquely resolved captured description without rewriting either graph` — Proves local accessibility graph identity survives renaming only when both DOMs match their captured identities.
- `local ID proof rejects duplicate, dangling, multiple and changed accessibility targets` — Proves ambiguous descriptions, broken references, changed meaning and unrelated references remain unmatched.
- `local ID proof does not match bare IDs, changed structure or attributes, and unqualified paint` — Proves neither unstable visual context nor a different element can reuse an existing disposition.

## `test/ui-pattern-reaudit-carry.test.mjs` (22 tests)

- `pinned supplemental notification proof discharges only its exact historical approval obligation` — Verifies a separate paint capture clears one historical obligation without granting membership or altering the legacy gate.
- `supplemental approval proof rejects changed meaning, mixed pins, tampering and repeat claims` — Verifies the independently bound proof fails for changed state, scope, association, incompatible artifacts, or reuse.
- `supplemental current coverage and verified tab lineage affect different obligations` — Checks separate and combined credit, unchanged observations, legacy defaults, and duplicate rejection.
- `tab lineage rejects equal-pixel screenshots with changed or ambiguous relationships` — Checks panel wiring and content, purpose, state, scope, committed actions, and render profile.
- `current family evidence cannot cast or borrow an individual membership choice` — Rejects a new membership, inadequate or individual decisions, and the wrong manifest pin.
- `replacement proposals verify separate captures without taking approval or lineage credit` — Reopens exact separate images in native Review without changing the saved draft, archive, or approval gate.
- `replacement proposals reject stale pins and altered, ambiguous, or out-of-scope evidence` — Requires the exact archived authority and current scope, validated report and envelopes, and unique archived and current observations.
- `exact qualified tab proposals reuse the old decision, without writing or requiring a receipt` — Reuses verified nested tab history, preserves independent coverage gaps and existing receipt bytes, and never writes an ordinary choice.
- `matching tab pixels explain unverified or changed context without granting continuity` — Reports absent or ambiguous panel labels, changed context or authority, and clipped strips without treating visual equality as approval.
- `only an explicitly recorded and independently pinned replacement clears its historical obligation` — Requires a same-origin affirmative receipt and trusted pin, and leaves separate family coverage and original history intact.
- `prospective replacement authority fails closed on newer drafts, edits and cross-scope pins` — Binds authority to the latest exact native stage and ordinary draft or receipt.
- `native draft reads reverify prospective proof without a separate inspection` — Returns the exact verified proposal and latest replacement basis once and rejects a different stage without writing progress.
- `native replacement writes verify the fresh opened proposal once and time only confirmed receipt writes` — Skips redundant inspection but still checks exact opened proof and the latest draft, rejects changed inputs without writing, and reuses an identical receipt on retry.
- `scrolling tab replacements need a fully painted selected tab and every uniquely identified control` — Rejects missing or clipped tab controls and missing panel relationships.
- `a same-profile table replacement covers one undecided current row without voting or covering its history` — Requires expanded detail at the exact profile, preserves the original, and rejects subsequently decided rows.
- `native handoff persists only exact unchanged choices and preserves provenance on reopen and later Save` — Carries an exact scoped decision, leaves changed state pending, and preserves newer successor work.
- `native handoff separates changed previous proof and criteria from insufficiency and cannot use a caller plan or unbound proof` — Rejects a forged plan and changed report, and distinguishes missing, insufficient, and changed evidence without overwriting separate work.
- `a fresh independently bound re-audit carries exact reviewed screenshots or only identical target pixels` — Rebinds uniquely matched archived proof across unrelated policy changes without adding an owner choice or accepting a forged receipt.
- `changed or ambiguous context stays human-reviewable and corrupt artifacts fail closed` — Rejects changed scope, target, semantics, paint, pixels, renderer or prior decisions, and rejects corrupt evidence in either pack.
- `a carry-only v2 draft needs no owner choices and v1 exact receipts remain readable` — Records machine proof separately and replays the original human receipt format exactly.
- `a generated notification instance carries only with equal committed automation and the same terminal action trace` — Verifies a changed adapter instance ID and replays the earlier v2 projection, including its recorded human choice.
- `lookalike toasts never carry across actions, scope, ambiguous targets, changed content, or invalid paint` — Leaves a decision or a proof gap when same-looking toast evidence cannot be verified.

## `test/ui-pattern-review-recommendations.test.mjs` (3 tests)

- `recommend status badges only with affirmative status semantics, not branding or static categories` — Requires bound paint and explicit context or status semantics and excludes lookalike or interactive badges.
- `recommend registered application links and sections, but not breadcrumbs, tabs, commands or landmarks` — Requires exact configured targets and ownership context, leaving unsupported or ambiguous navigation individual.
- `recommendation presentation cannot supply a missing choice, alter saved choices, or replace proof gaps` — Keeps the exact draft receipt separate from suggested choices and automatic continuity.

## `test/ui-pattern-utility-review.test.mjs` (5 tests)

- `utility review distinguishes exact closed Select and dialog triggers from a bound reset annotation` — Proves the same appearance does not establish a role, and role labels do not change the original evidence.
- `only exact purpose proof distinguishes field help and utility from an unknown closed popup` — Requires the bound purpose and capture, and rules out unassociated help and ambiguous field targets.
- `utility review fails closed on unbound intent, missing proof, conflicting DOM and menu lookalikes` — Proves mismatching capture bytes, unavailable paint, ambiguous association and unsupported popup states cannot produce supporting evidence.
- `staging separates the exact help sighting without inheriting source counts or saved review` — Keeps the candidate ID stable across manifests, verifies original IDs and provenance, and preserves earlier evidence decisions without transferring them.
- `bound Select picker is excluded from utility membership, proof and compliance without transferring saved intent` — Requires the exact archived DOM, paint and source occurrence, preserves historical disposition through utility scope qualification, and does not add approval proof to Select.

## `test/ui-patterns.test.mjs` (40 tests)

- `batch reconciliation preserves individual results and revalidates each call` — Proves batched family results match individual reconciliation and reject unknown families and changed canonical inputs.
- `UI-pattern discovery groups matchers with stable IDs and exact locations` — Proves finite discovery groups meaningful matchers deterministically while retaining exact source locations and inherited baseline provenance.
- `catalog compliance distinguishes approved, prohibited, tolerated growth, and candidates` — Proves catalog intent yields compliant, violation, known-debt, and pending states without treating candidates as compliant.
- `pattern review save is isolated from use-case review and reloads decisions` — Proves authoritative pattern intent and its inactive preview persist independently without rewriting the use-case review.
- `hash-bound visuals preserve authoritative pattern identity and review decisions` — Proves generated visual evidence and compliance references remain non-authoritative while stable IDs and saved decisions survive regeneration.
- `approved-use-case relevance requires qualified runtime Browser context` — Proves only explicit runtime Browser observations joined to approved use-case intent count as seen, while static source-derived evidence and unapproved associations do not.
- `semantic relevance aggregates every classified supporting variant and enforces row ancestry` — Proves any qualified supporting variant can establish semantic relevance while row actions require observed row, list, or table ancestry.
- `review v3 preserves legacy decisions and adds no fabricated granular evidence decisions` — Proves legacy review roundtrips preserve version, approval, and decisions without invented evidence dispositions.
- `checkpoint context never inherits evidence decisions or supports aggregate approval` — Proves context-only diagnostics remain ineffective and disposition-free, cannot support approval alone, and do not block a family when valid element proof is also present.
- `variant defaults and observation overrides exclude misclassification, retain corrections, and block insufficient approval` — Proves stable variant defaults and observation overrides reconcile by identity, emit corrected targets, exclude non-proving evidence, and enforce aggregate approval blockers.
- `family defaults resolve direct semantic evidence while stable overrides retain precedence` — Proves family defaults cover current direct semantic evidence while stable implementation-variant and observation decisions retain precedence.
- `rerun reconciliation surfaces changed, new, and missing observations without transferring decisions` — Proves changed identities conflict, new and missing evidence remain unresolved, and prior defaults never transfer silently.
- `semantic migration reconciles unique strong evidence identity drift without repeating owner review` — Proves stable identities take precedence, unique continuity preserves a bound granular decision and records both identities, and retries and later refreshes retain that lineage.
- `verified local ID continuity reconciles approval without changing saved snapshots or accepting serialized witnesses` — Proves distinct evidence IDs preserve the original disposition only through verified runtime continuity, and forged, changed or ambiguous evidence remains unresolved.
- `semantic migration leaves ambiguous, changed, inadmissible, and superseded evidence unresolved` — Proves ambiguity including unreviewed peers, changed capture-time interaction or geometry, a family shift, context-only evidence, and supersession cannot transfer prior dispositions.
- `migrated approved reviews open for reconciliation while save remains fail closed` — Proves a valid migrated review can present actionable missing/context-only evidence without weakening save-time approval blockers, losing unrelated decisions or granular exceptions, or bypassing concurrent-write guards.
- `visual manifests reject unsafe paths, malformed hashes, crops, and duplicate assets` — Proves the visual contract fails closed for traversal, invalid content hashes, impossible crop geometry, and ambiguous asset identities.
- `visual manifest v2 validates element identity and geometry while v1 remains context-only compatible` — Proves element claims require hash-bound in-image geometry, semantic provenance, and stable identity while legacy evidence remains readable only as checkpoint context.
- `semantic hydration keeps exact runtime classifications despite static-variant conflicts or no variant` — Proves exact runtime semantic observations survive conflicting or absent static matcher relationships with explicit association diagnostics.
- `semantic visual manifest keeps distinct canonical Primary and Destructive specimens` — Proves direct semantic visuals preserve blue Primary and labelled trigger/final Destructive evidence instead of inheriting one generic raw specimen.
- `semantic action candidates group raw matchers without losing ambiguous memberships` — Proves ten stable friendly action candidates account for every raw membership while red navigation, destructive icons, and conditional duplicates remain explicit.
- `design-system profile emits source-backed typography and runtime-gated Table candidates` — Proves static Table identity remains unresolved while hash-bound runtime structure gates independently reviewable families.
- `expanded design-system families classify deterministic source-backed fixtures without treating frequency as canonical` — Proves navigation, inputs, feedback, data-display, typography, and layout source evidence classify deterministically without making frequency a canonical-pattern claim.
- `implementation primitives are references, not approval, compliance, or relevance proof` — Proves the three reference scopes preserve source and runtime captures and do not become pending findings, borrow concrete evidence, or remove unrelated diagnostics.
- `implementation reference history survives migration and cannot be changed by review saves` — Proves historical decisions, raw membership intent, and granular notes stay intact and are not scored or overwriteable, even through a stale draft.
- `Divider taxonomy classifies runtime orientation and visible labels with zero overlap` — Proves runtime separator semantics, geometry, and visible text assign vertical inline, labelled horizontal, and unlabelled horizontal Divider evidence exactly once while ambiguity remains unresolved.
- `Divider taxonomy migration preserves a broad decision without transferring approval` — Proves the broad Divider decision remains as read-only reconciliation history while each structural replacement starts independently unapproved.
- `feedback taxonomy splits persistent guidance, local validation, and transient notifications without source-name inference` — Proves explicit runtime subtype evidence assigns each observation exactly once, ambiguous legacy feedback fails unresolved, and icons or dismissal affordances never determine lifecycle.
- `Boolean taxonomy independently classifies checkbox, switch, and radio behavior while ambiguous custom controls remain unresolved` — Proves normalized component, role, and native-input evidence assigns each runtime observation exactly once while conflicting or custom control identities fail unresolved rather than being guessed from shape.
- `Boolean taxonomy migration preserves the broad decision without inheritance and keeps replacement approvals independent` — Proves the broad compatibility decision remains on its stable ID, new Checkbox, Switch/toggle, and Radio-group families receive no fabricated decisions, and each replacement can be reviewed independently.
- `semantic review migration preserves a superseded decision without inheriting it into replacements` — Proves an exact broad-family decision remains on its stable compatibility ID while every replacement begins with independent unresolved intent and evidence.
- `literal red risk navigation remains unresolved instead of silently destructive` — Proves color alone cannot classify a risk-navigation control as Destructive.
- `review-prop matcher expansion preserves semantic IDs and raw decisions through aliases` — Proves a color-aware raw matcher split retains semantic stable IDs and exact prior raw decisions with explicit alias provenance.
- `semantic migration preserves raw decisions separately and semantic candidates stay pending` — Proves legacy raw intent remains auditable by raw ID without silently approving the new semantic candidate or reporting it compliant.
- `runtime DOM table classifier distinguishes structural families and traits` — Proves flat, grouped-header, sectioned-body, expandable-detail, sorting, row-action, and compound structures derive from generic DOM semantics.
- `nested tables classify independently without leaking structure into their parent` — Proves a parent expandable Table and its nested detail Table retain independent identities, rows, and semantic families.
- `runtime table classification fails closed on ambiguous or unavailable DOM identity` — Proves duplicate matches and missing hash-bound DOM snapshots remain unresolved rather than guessed.
- `Table composite proof rejects clipped fragments and keeps visible structural descendants` — Proves normalized DOM rows plus full/clipped paint geometry reject viewport slivers and empty composites while retaining meaningful visible Table proof.
- `Table runtime evidence splits with zero loss and suppresses nested focus detail` — Proves every Table observation attaches exactly once while nested icon or action focus rectangles cannot masquerade as Table proof.
- `superseded broad Table decisions do not transfer to structural replacements` — Proves the broad compatibility decision remains read-only while structural families and their accessibility requirements stay independently reviewable.

## `test/verdicts.test.mjs` (9 tests)

- `policy-evaluated observations change verdicts and emit one recommendation` — Proves reviewed rules, not raw adapters, determine quality verdicts and recommendations.
- `shared cross-variant findings render once with per-variant evidence` — Proves repeated issues are deduplicated while preserving each affected journey variant.
- `missing and unexecutable required variants stay incomplete, not unmeasured success` — Proves absent required workflows cannot be interpreted as a clean UX result.
- `normalized output uses references rather than repeated findings` — Proves report structure links normalized evidence consistently.
- `Markdown orders run errors, incomplete, needs improvement, then acceptable` — Proves human reports prioritize the most urgent and least complete results.
- `JSON and Markdown preserve no-score and advisory semantics` — Proves both formats avoid implying enforcement or a score when neither exists.
- `pattern growth is regression evidence without changing the quality verdict` — Proves code-pattern backslide is reported independently from human UX quality judgment.
- `human wording separates quality, unknown evidence, and recommendations` — Proves report language distinguishes observed quality, evidence gaps, and proposed action.
- `unknown references and old report versions fail closed` — Proves broken links and obsolete report contracts cannot render as trusted advice.

## `test/visuals.test.mjs` (5 tests)

- `strict visual profiles and checkpoint policies are canonical and versioned` — Proves visual capture settings and checkpoint rules are explicit, stable contracts.
- `manifest validation fails closed for missing checkpoints and profile mismatch` — Proves incomplete evidence and captures from the wrong profile are rejected.
- `image path, symlink, hash, and dimensions are validated` — Proves screenshot files are repository-local regular files with expected content and geometry.
- `candidate write and owner promotion never overwrite artifacts` — Proves visual evidence promotion preserves review history and refuses silent replacement.
- `comparison reports individual changes without aggregate masking` — Proves each checkpoint change remains visible instead of disappearing into one aggregate number.

## `test/yaml.test.mjs` (3 tests)

- `parses mappings, nested list mappings, and quoted text` — Proves the supported catalog YAML subset handles its required structural forms.
- `ignores comments outside quotes and keeps hashes inside quotes` — Proves comment parsing does not corrupt quoted values containing hash characters.
- `rejects input outside the supported subset` — Proves unsupported YAML constructs fail explicitly instead of being misread.
