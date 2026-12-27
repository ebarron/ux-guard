# ux-guard CLI reference

[Primary commands](#primary-commands) ·
[Scoring and backslide protection](#scoring-and-backslide-protection) ·
[Advanced policy lifecycle](#advanced-policy-lifecycle)

The primary workflow is:

```sh
ux-guard setup
ux-guard review
ux-guard check
ux-guard report
```

Use `ux-guard --help` or command-specific `--help` for current options. Setup
supporting-file writes are repository-local, reject traversal and symbolic-link
escapes, and never overwrite existing review work.

## Primary commands

### `setup`

Inspects non-test JSX and TSX source, reports good observations, potential
problems, and unknowns, then ends with ordered next steps tailored to those
findings. The policy-and-baseline review step explains the supporting review
file, which records observed source roots, components, pattern counts, and
unresolved choices without approving them. The file also records observed icon
usage when present.

Options:

- `--proposal <path>` selects the repository-relative supporting review file.
- `--format json` emits one deterministic automation document.
- `--typescript <path>` selects an explicit TypeScript package for unusual
  workspaces.

Setup does not create `.uxguard.json`, a baseline, a waiver, or enforcement. An
existing supporting review file or active policy is never overwritten.

### `check`

Validates the configured use-case catalog and compares current source patterns
with reviewed policy.

- Exit `0`: no enforceable catalog or pattern finding.
- Exit `1`: enforceable findings are present.
- Exit `2`: configuration, evidence, or execution failed.
- Exit `3`: only unresolved component-contract findings remain and the contracts
  set `policies.unresolvedHandling` to `fail`.

When `.uxguard.json` has a `contracts` section, `check` also evaluates
[component contracts](component-contracts.md). It does not run prototype parity.

Journey and visual sections remain advisory unless the repository adopts a
separate reviewed enforcement decision.

### `report`

Renders configured journey quality, evidence gaps, target attainment,
regression, scores where supported, and recommendations. Use `--format
markdown` for a review document or `--format json` for another renderer.

`report` requires configured journey policy. Missing or unexecutable evidence
stays visible as incomplete or unavailable.

### `review`

Opens a local app for reviewing proposed use cases. See
[use-case review](use-case-review.md) for the workflow, draft format, and
safety model.

- `review` starts the app on `127.0.0.1`. Without a candidate, it explains
  what is missing, prints an agent prompt, and writes nothing.
- `review --session-file <path>` creates or reuses a private mode-`0600`
  session file containing the random token and assigned loopback port, so the
  exact private URL survives controlled process restarts. Relative paths stay
  inside the repository; absolute private temporary paths are supported.
  Delete the file to rotate the link. Without this option, token and port
  behavior remains ephemeral.
- `review --watch --session-file <path>` is source-development mode. A
  supervisor fingerprints all review UI and model modules and restarts one
  child process when that source changes, preserving the fixed token and port.
  Startup cleanup closes only a prior server that accepts the same private
  token. **Close review** intentionally ends the child and supervisor without
  a restart loop. Packaged/default mode keeps its immutable startup snapshot.
  The collapsed **Build details** disclosure identifies the served
  fingerprint, mode, and process.
- `npm run verify:review-source -- --session-file <path>` compares current
  source with the authenticated build from that exact port before opening a
  cold Chrome profile. Add `--require-patterns`, `--require-audit`, and
  repeatable `--expect-text <text>` for handoff-specific DOM checks.
  `--route <hash-parameters>` opens a specific review item; pair it with
  `--expect-rationale <text>` and repeatable
  `--expect-assessment-note <text>` to verify definition intent and
  non-authoritative evidence independently.
- `review --format json` reports review status without starting the app.
- `review prepare` validates `ux-guard/use-case-draft.json` and writes an
  unapproved, identity-stamped candidate without overwriting.
- `review refresh` refreshes assessment proposals from the draft while
  preserving saved owner decisions, owner-authored definition intent, and the
  review revision. It updates only the inactive candidate reference and
  preview; it refuses to remove a reviewed proposal.
- For a rerun with a byte-exact saved-review anchor, reserve a fresh
  repository-relative `--rerun-stage <dir>` at `review rerun-start`, then pass
  that same flag to `review refresh`, `review audit` and `review rerun-complete`.
  Pass the same explicit `--base`, `--candidate`, `--review`, `--preview` and
  (if nondefault) `--rerun-marker` on each command. Refresh creates only the
  staged candidate, inactive preview and receipt; it does not rewrite the
  selected candidate, saved review or original inactive preview. Audit and
  completion revalidate the refresh against the exact saved bytes and current
  draft rather than treating staged files as owner authority.
- `review stage-definition --draft <path>` imports one authored use case into
  the existing review as a pending addition or revision. Omit `requirements`
  to keep existing text, send the complete ordered list of strings to replace
  it, or send `[]` to clear it. It never makes an approval or replaces
  conflicting saved edits.
- `review export --docx <path> [--use-case <id>]` writes a new Word document
  from the exact saved preview, including its **Customer Outcomes**,
  **Personas**, and **Critical User Journeys**. It does not activate anything.
- `review audit --base <ref> --format json|markdown` evaluates the exact saved
  preview against trusted policy without activating it. Saved Approve decisions
  are authoritative shared use-case intent. `--journey-report
  <path>` selects versioned current evidence while leaving configuration
  unchanged. Repeatable `--interface-evidence <path>` inputs select canonical
  Browser UI, Agentic, and API producer evidence. The CLI and loopback app read
  these repository-local artifacts but do not execute producer commands.
  Successful local runs produce audit outcomes, failed local runs remain
  findings, and reviewed targets can produce provisional local scores.
  Producer-declared bindings are observed implementation evidence rather than
  another intent approval. Canonical `candidate-untrusted` provenance means the
  run cannot establish an enforceable ratchet floor until reproduced by pinned
  CI; it does not suppress outcomes or scores. `--visual-candidate <path>` opts into an explicitly current visual
  manifest; historical configured visual candidates are not reused implicitly.
  The output separates active and approved-not-active state, delivery, binding,
  evidence compatibility, quality, targets, regression, and independent
  per-use-case × interface score-or-explicit-no-score status.
- `review rerun-start --base <ref> --format json` writes the validated
  advisory rerun marker as `in-progress` before prompt-driven collectors run.
  The default path is derived from the review path as
  `<review-name>.audit-rerun.json`; `--rerun-marker <path>` overrides it.
- `review rerun-complete --base <ref> --format json` requires the existing
  in-progress marker, verifies the saved review still has the exact starting
  revision and SHA-256, verifies unchanged owner intent and exact current
  candidate/preview/trusted-base/evidence/audit identities, and writes
  `completed` or `completed-with-gaps`. Pass the same `--journey-report`,
  repeatable `--interface-evidence`, and `--visual-candidate` inputs used for
  the final audit. Infrastructure failure or changed owner intent refuses
  completion. The marker is canonical, advisory-only, idempotent for the same
  run, and has no catalog, policy, baseline, target, waiver, or enforcement
  effect.
- When a staged pattern bundle relies on verified local-ID continuity, pass
  `--ui-pattern-bundle <dir>`, `--ui-pattern-prior-pack-root <dir>` and the
  original `--ui-pattern-review <path>` together to both `review audit` and
  `review rerun-complete`. Both commands recheck the archived and current
  evidence; neither reads a saved alias as proof. See [UI pattern review](ui-pattern-review.md).
- `review activate` writes the active catalog from a saved, current,
  conflict-free review and exact preview. It does not collect a second
  approval. `--replace-catalog-sha256` is required when a catalog exists.

Saving in the app writes only `ux-guard/use-case-review.json` and
`ux-guard/use-case-catalog.preview.yml`. The legacy inactive envelope remains
for compatibility; saved per-definition approvals are authoritative. No review command
changes configuration, baselines, targets, waivers, inventory, or
enforcement.

When a UI-pattern candidate exists, the app also has a separate **UI patterns**
tab. Its dedicated save action writes only
`ux-guard/ui-pattern-review.json` and the inactive
`ux-guard/ui-pattern-catalog.preview.json`; it never rewrites the use-case
review. See [UI-pattern declaration and review](ui-pattern-review.md).

### `interfaces`

- `interfaces propose --candidate <path> --format json` writes a no-overwrite,
  unapproved Browser UI/Agentic/API intent candidate. Optional legacy
  free-text requirements receive deterministic candidate IDs but no inferred
  scope, binding, or approval.
- `interfaces inspect --candidate <path> --format json` validates and renders
  the candidate without adopting it.

Stable requirements carry explicit interface scope and generic evidence/rule
bindings. Neither command changes the catalog, saved use-case review,
configuration, policy, targets, baselines, or enforcement.

`review audit` exits 0 when it renders successfully. Findings and missing or
incompatible evidence and judge candidates appear in `guard.recommendedExit`
as 1, 2, or 3; applying
that recommendation in CI requires a separate reviewed enforcement decision.
Malformed trusted policy, unsafe inputs, a missing base, or a stale preview
match exit 2.
Compatible local journey evidence remains `candidate-untrusted` in canonical
details and appears as **Local audit run** in primary UI. It can render quality
and target-backed provisional scores, while its enforcement recommendation
stays at exit 2 until pinned-base authoritative regeneration establishes
trusted execution.

### `design-rules`

Read the optional `ux-guard/design-rules.json` registry without editing
project state. Use `validate` for revision content digests, `list` for the
revision inventory, `show <id>` for a definition, and `applicable` for
approved guidance scoped to the supplied context. `verify --evidence <path>`
joins approved criteria to exact Browser assertion evidence and is advisory,
not part of `check`. See [Design rules](design-rules.md) for rule authoring,
scope and approval, agent usage, and the evidence binding example.

When `check` or `doctor` loads `.uxguard.json`, `designRules.enforcement` must
be omitted or `advisory`. Use enforced component contracts or policy rules for CI.

`drift [--evidence <path>] [--as-of <date>]` lists evidence bound to superseded
revisions and expired exceptions. It exits `0` unless `--fail-on-drift` is given,
which makes any drift exit `1`.

### `contracts`

Work with [component contracts](component-contracts.md). See the
[adoption guide](migration-0.10.md) for a gradual rollout.

- `validate` checks the file and prints content digests for approval.
- `evaluate` checks source and browser evidence.
- `discover` proposes unapproved contracts from current usage.
- `baseline` records current violations as debt.
- `parity` compares prototype and production evidence.
- `retire` lists deprecated contracts with no remaining usage.

`--output` never overwrites a file or follows a symbolic link. A flag that a
subcommand does not use is an error.
An optional registry policy, `policies.requireApprovalDigests`, makes a
missing or mismatched approval digest a schema error for approved, enforced
components and policy rules.

### `doctor`

Reports active and inactive registries, evidence coverage, checks that matched
nothing, unresolved findings, debt, and parity.

- Exit `0`: no enforced violation. Read the `emptyAudit` warning: without
  `--strict`, an audit that checked nothing also exits `0`.
- Exit `1`: enforced violation, parity regression, or, with `--strict`, an empty
  audit or an enforced check that matched nothing.
- Exit `2`: configuration, path, or execution error.
- Exit `3`: unresolved findings remain with `--fail-on-unresolved`.

### Trusted-base comparisons

`check --base <ref>` and `report --base <ref>` load reviewed policy, targets,
and baselines from the resolved commit while auditing current source and
evidence. A missing or invalid base is an error, never a clean result.
`doctor --base <ref>` does the same for its config, contracts, debt, and design
rules. Policy paths are resolved from `--root`, which may be a subdirectory of
the Git repository.

## Scoring and backslide protection

[Detailed formulas, comparison signals, and trust boundaries](scoring-and-backslide.md)

### Where scoring appears and how to get it

After reviewed policy is active, `npx ux-guard report` and
`npx ux-guard report --base origin/main` render quality, target attainment,
regression/backslide, and numerical scores as separate outputs. The trusted
base form loads reviewed main policy and baselines, so candidate code cannot
redefine its judge.

A numerical score exists only when explicit, reviewed, product-owned metric
targets are configured. An `at-most` metric scores 100 when met and otherwise
scores `round(100 * target / actual)`; a breached zero target scores 0. Thus a
target of at most 3 edited fields with an actual value of 4 scores 75. Score 75
describes target performance, not the independent quality verdict.

A journey uses its weakest scoreable configured metric. A use case uses the
minimum across its scored required journeys. Compatible executed evidence that
proves a required journey outcome failed scores 0 and cannot be compensated.
Missing, incompatible, unexecutable, skipped, infrastructure-error,
unmeasured, or genuinely not-applicable evidence is not scored and stays
partial or not-scored. ux-guard does not emit a product-wide scalar.

### How backslide is detected and enforced

Trusted comparisons detect reviewed-tolerance metric increases, lifecycle
degradation and missing journeys, new findings and severity increases,
hard-floor breaches, static pattern-debt growth, and visual manifest, profile,
hash, or dimension drift.

Detection is advisory by default. `report` returns 0 after a successful render
even when it reports regression or a target breach; it does not block a merge.
`check` returns 1 for enforceable catalog or static-pattern findings and 2 for
configuration, evidence, or execution failure. Journey, target, regression,
score, and visual results need a separate reviewed enforcement decision to
fail CI. Merge prevention occurs only when a consumer configures trusted
ux-guard execution as a required CI check; making `report` alone required does
not convert advisory signals into failures.

## Advanced policy lifecycle

These commands support maintainers and agents that need to inspect or activate
reviewed policy. They are not required for first results.

- `discover` performs read-only convention discovery.
- `discover write-candidate --candidate <path>` preserves the original v0.6
  unapproved policy-artifact interface.
- `discover promote --candidate <path>` accepts either that original artifact
  or the supporting review file written by `setup`. It requires recorded human
  review and creates policy plus a freshly generated pattern baseline without
  overwriting either.
- `patterns prepare-review` scans configured UI source and creates a finite
  no-overwrite candidate, separate pattern review, and inactive catalog
  preview. Existing historical baseline debt is inherited only to its exact
  per-file limits; newly discovered patterns remain candidates.
- `patterns migrate-semantic-review` upgrades a raw matcher review or refreshes
  an existing semantic review. It refuses raw matcher loss without a
  provenance-linked alias, preserves semantic stable-ID and prior raw
  decisions, retains compatible visual evidence, and leaves policy and
  enforcement inactive.
- `patterns attach-visuals` validates the consumer-owned UI-pattern visual
  manifest and hash-bound images, then refreshes generated candidate/preview
  evidence without changing the authoritative pattern review or its decisions.
- Both pattern refresh commands accept
  `--ui-pattern-review <path> --ui-pattern-output-dir <dir>` to bind a specific
  saved review and keep authority untouched. Select separately generated
  visuals with `--ui-pattern-manifest <path>`. For saved proof retirements,
  provide `--ui-pattern-history-root <dir>`: the verified prior candidate,
  saved review, manifest, and their referenced evidence. A subsequent
  `review audit` or `review rerun-*` can explicitly consume the result with
  `--ui-pattern-bundle <dir>` and the same history root. See
  [staged pattern refresh](ui-pattern-review.md#staged-pattern-refresh).
- `collector doctor --candidate <path> --context-envelope <path>` validates a
  repository adapter's static-discovery, checkpoint-context, and element-proof
  capability. Repeat `--context-envelope` for multiple journeys. Claimed
  element proof without versioned paint attestation fails closed. The reusable
  helper and thin-adapter template are documented in
  `docs/ui-pattern-collector.md`.
- `patterns init`, `patterns scan`, and `patterns update` manage the pattern
  snapshot. Growth requires `--accept-growth`.
- `baseline propose`, `baseline inspect`, `baseline diff`, and `baseline
  promote` manage reviewed journey comparison evidence.
- `visual inspect`, `visual diff`, and `visual promote` manage reviewed visual
  evidence.
- `authoritative --format json` regenerates trusted advisory output from raw
  shards and trusted policy. Candidate-authored verdicts are not accepted.

Promotion is not proof that current UX is good. It records an explicit human
decision about policy or comparison evidence.

## Contributor canaries

The following commands test ux-guard's own failure detection. They do not audit
the consumer repository:

```sh
ux-guard patterns canary
ux-guard baseline canary
ux-guard visual canary
```

## Other options

Run `ux-guard help advanced` for the complete advanced option list, including
trusted aggregation identity, browser profile, review metadata, and explicit
artifact paths.
