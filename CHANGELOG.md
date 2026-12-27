# Changelog

All notable changes use the structure from Keep a Changelog. Compatibility is
not guaranteed before 1.0.

## [Unreleased]

## [0.11.0] - 2026-12-27

### Added

- Add optional [component contracts](docs/component-contracts.md) for source and
  browser checks, with reviewed approval digests, legacy debt tracking, and
  an [adoption guide](docs/migration-0.10.md). Source checks cover bounded,
  statically resolvable JavaScript HTML concatenation; dynamic markup remains
  unresolved.
- Add `ux-guard contracts parity` to compare prototype and production semantics,
  layout, and authorized behavior. The Event Hub CI job enforces parity using
  fresh Chromium evidence from the independent wireframe and React app.
- Add `ux-guard doctor` to report active enforcement, audit coverage, debt,
  and empty or unresolved checks.

### Upgrading

- Existing configurations do not activate component contracts automatically.
  Browser collection is opt-in and does not add a Playwright runtime dependency.
  Keep design-rule reporting advisory and configure executable enforcement
  through component contracts.
- Regenerate fresh run evidence with `0.11.0` where verification requires
  matching producer and evaluator versions. Existing catalogs and saved owner
  decisions do not need to be reauthored.

## [0.10.0] - 2026-12-26

### Added

- Add an optional [Design Rules](docs/design-rules.md) register for approved
  cross-feature conventions, scoped applicability, revision history, and
  exceptions. The read-only CLI offers JSON for agents and advisory
  verification against existing Browser assertions, without changing CI
  enforcement.
- Add native use-case authoring and Word export from saved review decisions,
  without activating the catalog.
- Bring staged Audit, UI Patterns, and Evidence together in one local Review
  session. Inspect candidate replacements and retain verified historical
  evidence with explicit provenance.
- Add opt-in pattern style consistency reporting for explicitly reviewed
  references, with coverage gaps surfaced separately from measured drift.

### Changed

- Verify staged Audit evidence on demand and share verification across
  overlapping requests for the same saved inputs.
- Separate pattern approval from individual evidence acceptance. Reserve
  pattern badges for approval and required owner action.

### Fixed

- Show immediate verification feedback when recording an Evidence replacement
  and preserve focus in the queue. Keep recorded decisions distinct from
  pinned authority and report verified tab continuity separately from
  owner-approved replacements.
- Keep staged Evidence and Audit bound to the archived pattern review when
  the editable review advances or the session restarts.
- Keep staged rerun output separate from saved review inputs on Windows
  as well as macOS and Linux.

### Upgrading

- Regenerate fresh run evidence with `0.10.0`: current-run verification
  requires matching producer and evaluator versions. Existing catalogs and
  saved owner decisions do not need to be reauthored.

## [0.9.5] - 2026-12-04

### Added

- Require the visible tab strip and an identifiable painted selected tab for
  Tabs proof, using opt-in runtime semantics. Older captures without this
  region remain readable as context.
- Add optional checkpoint-bound atomic-control coverage and advisory
  popup-trigger semantics, without adding approval requirements.
- Group equivalent evidence in review while preserving each original
  checkpoint, distinct state, and owner disposition.

### Fixed

- Let bound reviews with unresolved migration evidence open and evaluate
  without weakening the approval checks on save.
- Preserve granular review decisions and provenance when a unique, strongly
  verified unchanged observation has a new generated identity. Changed,
  ambiguous, family-shifted, and context-only evidence stays unresolved.

## [0.9.4] - 2026-12-04

### Added

- Add paint-attestation v2 with a clipping-aware 5×5 area grid and a
  two-thirds unoccluded-visibility contract.
- Split Divider evidence into independently reviewable vertical inline,
  labelled horizontal section, and unlabelled horizontal families without
  transferring the superseded broad decision.
- Render thin and tiny element proof in padded checkpoint context with the
  attested element highlighted.
- Show independent intent and pattern-review revisions in the audit refresh
  banner when both saved reviews are present.

### Fixed

- Downgrade mostly occluded element claims to explicit no-action context while
  conservatively re-evaluating legacy attestations with sufficient samples.
- Keep owned descendant paint valid while rejecting unrelated sticky headers,
  modal chrome, and overlays that cover most of an observed element.

## [0.9.3] - 2026-12-04

### Added

- Add backward-compatible UI-pattern review v3 evidence dispositions with
  semantic-family and implementation-variant defaults, stable per-observation
  overrides, rationale, corrected semantic targets, and rerun reconciliation.
- Add accessible runtime-evidence filters, scoped expand/collapse controls,
  bounded checkpoint rendering, and explicit family/variant/observation scope
  and evidence-status summaries.
- Split broad alert/notification feedback into independent contextual guidance,
  inline validation/error, and toast-notification owner-review families.
- Split broad Boolean-choice feedback into independent checkbox-selection,
  immediate switch/toggle, and radio single-choice owner-review families.
- Preserve superseded semantic decisions as read-only reconciliation records
  without transferring them to replacement IDs.
- Add explicit shadow-review paths for advisory semantic migration and local
  review sessions that must preserve the saved owner review byte-for-byte.
- Add versioned fail-closed paint attestation, control focus geometry, reusable
  Playwright capture helpers, collector conformance diagnostics, and a shipped
  thin-adapter template.
- Collapse repetitive same-checkpoint evidence to representative tiles while
  preserving every stable observation and explicit expansion path.
- Classify nested and parent Tables independently, distinguish runtime-proven
  row disclosure structures, and retain separate nested-control diagnostics.

### Fixed

- Distinguish validated element observations from checkpoint-only context and
  render runtime element crops without presenting full checkpoints as proof.
- Preserve every observation and provenance record when checkpoint image bytes
  are shared, including explicit static-variant conflict and unmatched
  diagnostics during semantic hydration.
- Exclude confirmed misclassifications, insufficient evidence, and identity
  conflicts from effective semantic evidence while preserving legacy approvals
  until the owner edits that pattern under the granular model.
- Reconcile canonicalized observation snapshots by stable field values, surface
  new/missing/changed evidence without silent decision transfer, and keep direct
  semantic observations reviewable when no static variant is mapped.
- Fail closed when a Table crop is only a clipped or structurally insufficient
  composite fragment, retaining it as no-action checkpoint context.
- Classify legacy feedback observations through explicit versioned runtime
  subtypes, while downgrading unknown lifecycle/placement intent to unresolved
  evidence instead of inferring semantics from icons or component names.
- Downgrade missing, hidden, offscreen, stale, or fully occluded element claims
  to explicit checkpoint context instead of rendering unverified crops as proof.

## [0.9.2] - 2026-12-03

### Fixed

- Serve hash-bound UI-pattern evidence when one runtime observation is
  intentionally attached to both a semantic pattern and its supporting
  implementation variant.
- Render explicit metadata and provenance when a declared evidence image is
  unavailable or cannot be decoded instead of leaving a broken image.
- Reuse hash-addressed checkpoint images across observations while retaining
  separate specimen, runtime, and source-aid evidence groups.

## [0.9.1] - 2026-12-03

### Fixed

- Render active approved intent as `Active catalog` while keeping
  `Coverage adequate` as the distinct reconciliation badge.

## [0.9.0] - 2026-12-03

### Added

- Added configurable wrapper, re-export, native-semantic, notification-call,
  and theme-font discovery with deterministic semantic families for navigation,
  forms, feedback and overlays, data display, typography, and layout.
- Added journey-wide pattern-context coverage and provenance contracts,
  including explicit empty observations and distinct absent, unexecuted,
  unsupported, unresolved, and classified states.
- Added rerun completion bindings for the UI-pattern candidate, visual
  manifest, successful-journey context coverage, and dependent artifact
  reconstruction.

### Changed

- Made approved-use-case relevance aggregate every qualified supporting
  variant while requiring successful runtime structure for contextual
  semantics such as row actions.
- Expanded the generated update/rerun prompt and bundled skill to cover
  rediscovery, three-interface evidence, global pattern discovery, approved
  Browser journeys, context envelopes, semantic attachment, advisory audit,
  and preservation in one ordered contract.
- Separated source inventory, canonical specimens, and approved-use-case
  runtime context in the review UI, including prominent relevance counts,
  journey coverage explanations, distinct active-catalog and coverage labels,
  and one lifecycle rerun action.
- Expanded the generic suite to 245 tests and allowed bounded larger
  UI-pattern artifacts produced by comprehensive runtime evidence.

## [0.8.0] - 2026-12-03

### Added

- Added the versioned generic ratchet decision and delivery-interface
  contracts, including independent Browser UI, Agentic, and API results,
  automatic trusted operational floors, base-owned Browser evidence
  production, requirement compliance, and explicit exit-3 judge candidates.
- Added no-overwrite `interfaces propose` and read-only `interfaces inspect`
  migration tooling.
- Added review update/rerun lifecycle commands: `review rerun-start` records an
  advisory in-progress marker before evidence writes, and
  `review rerun-complete` validates exact owner intent, trusted-base and
  evidence bindings before recording completed or completed-with-gaps.
- Added a machine-readable, token-free rerun handoff prompt for Cursor or
  Claude, with revision- and SHA-bound stale-context rejection.
- Added provenance-bound interface evidence and semantic UI-pattern review,
  including separate global source discovery and Browser-journey runtime
  context.
- Added exact-source and cold-browser verification for saved review sessions,
  visible existing-catalog definitions, search, stale-client refresh, and
  revision-safe rerun status.

### Changed

- Made optional requirements stable-ID, explicitly interface-scoped supporting
  intent with generic evidence/rule bindings. Requirements no longer create
  scores or live as target authority.
- Added owner-target v3 without `requirements`; v2 remains readable with an
  explicit migration diagnostic.
- Expanded use-case review with active catalog definitions, stable-ID revision,
  semantic overlap detection, traceable reconciliation, explicit owner-added
  approval, and preservation-safe `review refresh`.
- Made saved review state and audit freshness lifecycle-aware. The review app
  prominently requests a rerun when evidence does not match the saved revision
  and reports current or current-with-gaps only from a validated completion
  marker.
- Expanded the serial generic suite to 239 tests and strengthened package,
  install, documentation, accessibility, and browser-DOM verification.

## [0.7.0] - 2026-12-01

### Added

- Added `ux-guard review`, a local use-case review app bound to `127.0.0.1`
  with no external assets or telemetry. Owners approve, reject, merge,
  split, or add use cases, map every surface and workflow to a use case or an
  explicit exclusion, see unresolved decisions and coverage totals, and
  preview the exact catalog diff. Saving records an unapproved review.
- Added `ux-guard review prepare`, which validates an assessment draft and
  stamps an unapproved candidate with repository and source identity so stale
  candidates are detected.
- Added `ux-guard review adopt`, the separate owner command that writes the
  catalog from a saved, current, conflict-free review with recorded approval
  and an exact-hash replacement guard. It leaves configuration, inventory,
  baselines, targets, waivers, and enforcement unchanged.
- Added use-case review guidance and prompts to the bundled skill,
  `docs/use-case-review.md`, and `docs/use-case-review-design.md`.
- Added canonical direct-route entry points alongside navigation and assistant
  bindings, without counting route-only evidence as navigation coverage.
- Added `review audit`, a read-only JSON/Markdown assessment of the exact saved
  unapproved preview against an explicit trusted base. It separates active and
  preview state, reports incompatible evidence as unknown, and emits
  non-activating check-in guard guidance.
- Added 48 tests for the review model, storage safety, local-server security,
  CLI, and keyboard and labelling behavior.

### Changed

- Use-case validity now requires identity/title, persona, goal, success, tier,
  and effect. Entry points are optional implementation bindings; missing
  bindings remain in catalog previews with unknown implementation coverage.
- Removed `owner` from use-case requirements and the review form. Existing
  owner metadata remains readable and is preserved without migration; approval
  provenance stays in the separate adoption record.
- Made dirty and saved state prominent in the review app, including revision,
  UTC timestamp, path, unapproved status, `Saved ✓` feedback, unload
  protection, and explicit confirmation before discarding dirty edits.
- Made proposal editing draft-first: undecided drafts are saveable, incomplete
  approvals are unavailable and rejected server-side, and saving never implies
  acceptance.
- Unified complete-proposal approval into one choice for the definition
  currently shown. The stored action remains `approve` for unchanged content
  and `revise` for edits; editing or resetting preserves approval intent while
  switching that representation automatically.
- Distinguished complete discovery proposals from incomplete drafts. Legacy
  candidates infer the distinction from definition completeness; new
  candidates record it explicitly and reject contradictions. Incomplete drafts
  carry focused unresolved questions and become acceptable only through
  **Accept completed use case**.
- Replaced automatic merge targeting with a searchable, explicit picker that
  reports target status and mapping counts and previews moved bindings,
  requirements, gaps, duplicates, and conflicts.

## [0.6.1] - 2026-11-18

### Changed

- Setup keeps the Good, Needs attention, and Unknown sections, then ends with
  ordered next steps tailored to actual catalog, baseline, and pattern findings.
- The supporting setup review file is explained only where policy and baseline
  decisions need it; no policy, baseline, waiver, or enforcement is activated.
- The README terminal transcript is verified against actual CLI output. Public
  schema versions are unchanged.
- Restored the detailed adoption overview and added linked scoring/backslide
  guidance covering formulas, trusted-base detection, advisory results, and
  consumer-owned CI enforcement. Scoring and enforcement behavior is unchanged.

### Distribution

- First permanent OIDC-only release through `.github/workflows/release.yml` and
  the protected `npm` environment, validating tokenless trusted publishing.
- Supersedes the `0.6.0` bootstrap artifact.

## [0.6.0] - 2026-11-17

### Added

- Added the safe `setup` first-run command with human and JSON results,
  no-overwrite supporting review files, and explicit approval boundaries.
- Added the distributable `skills/ux-guard` project skill.
- Fresh public-source extraction of the generic CLI, library modules, and 100
  generic tests.
- Eleven explicit module subpath exports and the `ux-guard` executable.
- Deterministic journey, evidence, visual, baseline, target, and advisory
  report contracts.
- Public-source hygiene, package-boundary verification, install smoke testing,
  multi-platform compatibility testing, and code scanning.

### Changed

- Reframed primary help and documentation around setup, daily checks, and
  human-readable reports while retaining advanced v0.6 interfaces.
- Expanded package, install, and test-catalog validation for onboarding.

### Documentation

- Reworked the README around outcomes, one first-results flow, result
  interpretation, and daily use.
- Expanded the synchronized catalog to describe all 111 generic tests.

### Distribution

- Releases use the protected `npm` environment and npm OIDC trusted publishing
  with provenance; no long-lived npm publish token is stored.
- The immutable GitHub release carries the exact npm tarball, SHA-256 checksums,
  a CycloneDX SBOM, package manifest, and GitHub/Sigstore attestations.

[Unreleased]: https://github.com/ebarron/ux-guard/commits/main
[0.11.0]: https://github.com/ebarron/ux-guard/releases/tag/v0.11.0
[0.10.0]: https://github.com/ebarron/ux-guard/releases/tag/v0.10.0
[0.9.5]: https://github.com/ebarron/ux-guard/releases/tag/v0.9.5
[0.9.4]: https://github.com/ebarron/ux-guard/releases/tag/v0.9.4
[0.9.3]: https://github.com/ebarron/ux-guard/releases/tag/v0.9.3
[0.9.2]: https://github.com/ebarron/ux-guard/releases/tag/v0.9.2
[0.9.1]: https://github.com/ebarron/ux-guard/releases/tag/v0.9.1
[0.9.0]: https://github.com/ebarron/ux-guard/releases/tag/v0.9.0
[0.8.0]: https://github.com/ebarron/ux-guard/releases/tag/v0.8.0
[0.7.0]: https://github.com/ebarron/ux-guard/releases/tag/v0.7.0
[0.6.1]: https://github.com/ebarron/ux-guard/releases/tag/v0.6.1
[0.6.0]: https://github.com/ebarron/ux-guard/releases/tag/v0.6.0
