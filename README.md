# ux-guard

ux-guard helps teams catch UI inconsistency and workflow backslide, explain the
evidence in human terms, and decide what to improve without declaring today's
defects acceptable.

It separates four questions that are often blurred together:

- Is the current UI aligned with reviewed repository policy?
- Did important user workflows get better or worse?
- Are product-owned UX targets being met?
- What evidence is missing or unexecutable?

[The ux-guard ratchet](#the-ux-guard-ratchet) ·
[Getting started](#getting-started) · [Daily use](#daily-use) ·
[Scoring and backslide protection](#scoring-and-backslide-protection) ·
[CLI reference](docs/cli-reference.md)

## What it does

- Keeps component, control-prop, icon, and styling patterns aligned with the
  conventions a team reviewed.
- Detects UX workflow backslide without treating a historical baseline as a
  declaration that the old experience was good.
- Measures interaction cost, including clicks, typing, route changes, modal
  depth, and policy-selected observations.
- Gives human-facing quality verdicts and actionable recommendations while
  preserving the underlying evidence.
- Protects reviewed visual evidence with strict profiles, checkpoint policy,
  hashes, dimensions, masks, repository boundaries, and no-overwrite
  promotion.
- Keeps baseline, target, and policy changes explicit so candidate code cannot
  silently redefine what it is judged against.
- Separates UX quality, target attainment, regression, and numerical scores so
  one signal cannot impersonate another.

ux-guard is consumer-neutral: your repository owns its use-case catalog,
policy, browser harness, reviewed baselines, targets, artifact locations, and
CI enforcement decision.

## The ux-guard ratchet

ux-guard turns reviewed intent into a one-way quality ratchet:

1. **Declare intent.** Define and approve the use cases and user flows or
   journeys that matter. Each approved use case supplies one authoritative
   intent shared by Browser UI, Agentic, and API. Interface applicability,
   optional priority, delivery bindings, and supporting requirements refine
   delivery and audit behavior; they are not separate intent approvals.
   Catalog activation, check-in, and CI enforcement remain separate decisions.
2. **Audit each interface.** `check` answers discrete compliance questions.
   `report` and `review audit` keep requirement compliance, quality,
   reviewed-target attainment, regression, evidence status, and score separate
   for each interface. A number exists only when reviewed measurable targets
   and compatible successful measurements support the approved formula.
3. **Guard the reviewed intent.** Trusted-base operation owns the evidence
   producer and loads policy, targets, and comparison rules from an immutable
   reviewed revision, so candidate changes cannot redefine their own judge.
   Missing, incompatible, invalid, or untrusted evidence fails closed.
4. **Repeat without resetting the bar.** Merged improvements automatically
   become the next operational floor without rewriting reviewed policy.
   Regressions are fixed in product code or proposed as explicit intent/judge
   candidates for separate review. Known debt stays visible and a baseline
   never turns an old defect into acceptable UX.

The CLI, JSON, Markdown, and local read-only Audit tab consume the same audit
contract. The GUI reviews use-case definitions and presents the exact saved
revision's independent Browser UI, Agentic, and API outcomes.

The detailed invariants and state transitions are in the
[ratchet model](docs/ratchet-model.md).

## Getting started

Requirements: Node.js 22 or newer, npm, and a TypeScript UI project with JSX or
TSX source.

```sh
npm install --save-dev @edjbarron/ux-guard
npx ux-guard setup
```

Or ask your agent:

> Set up ux-guard in this repo.

`npx` uses the version installed in your project. Setup inspects non-test UI
source and writes an unapproved supporting review file when it finds usable
source. It does not know whether observed patterns are intentional, and it does
not inspect or invent your important workflows.

Work through these four review stages to get a useful first result.

### 1. Define the user outcomes that matter

Start with workflows, not routes or components. Identify who is trying to do
what and what success means. Entry points are optional implementation bindings,
so an important use case can be defined before its route or prompt is known.
Known bindings may be mapped navigation surfaces, direct application routes
such as `/login`, or assistant prompts. Discovery records only bindings backed
by repository routes, workflows, or tests; it does not invent them.
Approval is recorded by the saved per-definition review decision. Catalog
activation does not repeat that approval.

> Help me define and review ux-guard use cases for this repo. Identify the
> important user workflows and each use case's Persona, Goal, Customer Outcomes,
> Tier, and Effect. Record known entry points as optional bindings and leave unknown
> bindings visible. Prepare the use-case catalog for review, but do not approve
> or activate it.

A product owner should confirm that the catalog covers the workflows whose
quality and backslide actually matter.

### 2. Decide which UI patterns are allowed

Review friendly action intent separately from implementation evidence. The
review app can consolidate raw `Button` and `ActionIcon` matcher combinations
into semantic candidates such as **Primary button**, **Inline action**, and
**Panel toggle**, while keeping every raw matcher and source occurrence
inspectable. Component props, icon libraries, styling, and repeated debt remain
evidence. Frequency and a candidate recommendation are not approval.

> Inspect ux-guard's setup findings and `ux-guard/setup-proposal.json`. Show me
> the observed controls, control props, components, icons, and styling patterns.
> Help me classify each as an approved convention, tolerated existing debt to
> record in the baseline, or a non-approved pattern to fix. Do not change policy
> or baselines.

The product or design owner makes those classifications. Approved conventions
become policy. Tolerated debt can be recorded so new debt is visible.
Non-approved patterns should not be legitimized by a baseline.

### 3. Prepare reviewed comparison evidence

A baseline records what happened; it does not declare the experience good.
Collect only evidence that really executed. If a browser journey cannot run,
leave it unknown instead of creating substitute data.

> Prepare ux-guard's baseline review work for the approved use cases and UI
> conventions. Use only real repository evidence: the setup proposal for static
> patterns and the existing browser harness for configured journeys or visuals.
> Show what each proposed baseline would tolerate, keep every artifact
> unapproved, and stop before promotion.

Review pattern, journey, and visual evidence separately. The owner should reject
unexpected controls, failed workflows, unstable screenshots, or incomplete
coverage instead of accepting them just to make a check pass.

### 4. Run the first meaningful check

Approval must name the exact review artifacts and the files they may create.
After that one-time approval, ask the agent to activate only those artifacts and
run the checks:

> These exact ux-guard review artifacts and resulting files are approved:
> [list paths]. Activate only those approvals. Run ux-guard check and, if
> journey reporting is configured, ux-guard report. Explain the first result as
> good, needs attention, and unknown. Separate enforceable policy findings from
> advisory UX findings. Do not add waivers or change policy or baselines.

You now have a result tied to product-owned workflows, reviewed UI conventions,
and actual evidence. Missing or unexecutable evidence remains visible rather
than being reported as success.

## Daily use

### Update after owner approval

After a save, the top-level **Audit refresh required** banner provides
**Copy audit rerun prompt** as the single primary rerun action. The success
banner only confirms the saved revision and inactive catalog/enforcement;
**Summary** and **Audit** do not duplicate the visible global action. Paste the
prompt into Cursor or Claude to invoke the bundled `ux-guard` Agent Skill in
update/rerun mode. The prompt contains a
`UX_GUARD_AUDIT_RERUN_CONTEXT_V1` JSON line with the exact repository root,
candidate, saved review, inactive preview, saved revision, hashes, and trusted
base. It never contains the private review URL or session token.

The skill validates that context before running current repository-local
discovery and existing product-owned evidence collectors. If the review or
candidate changed after the prompt was copied, it stops and asks for a fresh
prompt instead of guessing. If clipboard access is unavailable, the same
plain-text prompt disclosure opens and receives focus. The raw prompt stays
collapsed by default and copying does not require expanding it.

The skill brackets a rerun with validated package commands:
`review rerun-start --base <ref> --format json` writes an advisory
`in-progress` marker before collectors run, and `review rerun-complete` can
finalize it only after the saved review still matches its exact starting
revision and SHA-256, preservation checks pass, and the advisory audit
succeeds.
The marker path defaults to `<review-name>.audit-rerun.json`. It binds the
exact review path, revision, owner-intent digest and SHA-256 to candidate,
preview, trusted-base, evidence, UI-pattern, visual, and canonical-audit
identities. Missing mappings, bindings, evidence, or scores produce
`completed-with-gaps`; failed or interrupted reruns remain `in-progress`.
The app never infers freshness from timestamps or from merely rendering an
audit, and the marker has no policy or enforcement effect.

Initial assessment creates the first unapproved discovery candidate when no
saved owner review exists. Update/rerun starts from an exact saved owner review,
preserves its decisions and edits, reconciles new surfaces as unresolved,
reruns only existing bindings, and refreshes advisory candidate/audit output.
It does not activate catalog policy, baselines, waivers, targets, or
enforcement.

### Check current work

> Check my current work with ux-guard. Run the installed local check and, when
> configured, report. Summarize good, needs attention, and unknown evidence. Do
> not change policy, baselines, waivers, or enforcement.

### Compare a change with `main`

> Compare this change with `origin/main` using ux-guard's trusted-base mode.
> Explain every policy finding and advisory backslide signal, including missing
> evidence. Do not change policy or baselines.

### Explain and fix findings

> Explain the ux-guard findings in this branch, then fix the actionable UI
> issues without weakening policy, adding waivers, or updating baselines just
> to make the result green. Explain the intended user outcome before editing
> production UI, and rerun the same ux-guard checks afterward.

CLI and CI equivalents:

```sh
# Current working tree
npx ux-guard check
npx ux-guard report

# Current code against reviewed policy and baselines from main
npx ux-guard check --base origin/main
npx ux-guard report --base origin/main
```

`check` validates the use-case catalog and source patterns. Configured journey
and visual evidence appears in advisory sections. `report` explains journey
quality, evidence gaps, targets, regression, supported scores, and
recommendations. `report` requires reviewed journey policy and a configured
journey report path; until those exist, use `check` and complete the missing
setup.

A saved partial use-case review can be audited before catalog activation
without changing active policy:

```sh
npx ux-guard review audit \
  --base origin/main \
  --candidate ux-guard/use-case-candidate.json \
  --review ux-guard/use-case-review.json \
  --preview ux-guard/use-case-catalog.preview.yml \
  --interface-evidence test-results/ux-guard/interfaces/browser-ui.json \
  --interface-evidence test-results/ux-guard/interfaces/agentic.json \
  --interface-evidence test-results/ux-guard/interfaces/api.json \
  --format markdown
```

`review audit` requires the on-disk preview to match the saved review exactly.
A saved Approve decision is authoritative approval of that use-case definition;
the inactive preview is not a second, lesser approval state. The approved
definition supplies one shared intent to Browser UI, Agentic, and API. The
audit then reports each interface's delivery, binding, evidence, and independent
score or explicit no-score reason. `--journey-report <path>` can select a
versioned current Browser journey file without changing configuration.
Repeatable `--interface-evidence <path>` inputs add canonical independent
Browser UI, Agentic, and API producer evidence. The CLI only reads these
repository-local files: it does not execute commands from the GUI. Run the
product-owned evidence producers first, then refresh the Audit tab. Candidate
provenance is shown in primary UI as **Local audit run**: the outcome is valid
for review, and reviewed targets can produce a provisional local score, but
the evidence cannot establish or advance an enforceable ratchet floor until a
pinned CI producer reproduces it for a reviewed commit or artifact. The exact
machine value remains `candidate-untrusted` in canonical details. Producer-
declared and system-discovered mappings are observed implementation bindings,
not another use-case-intent approval. If no applicable reviewed at-most target
exists, the audit shows the exact `journeyRef`, metric, operator, blank target
value, and observed value that require a user choice; it never adopts the
observation as its own target. Visual
comparison is not reused implicitly;
pass `--visual-candidate <path>` only for an explicitly current visual
manifest. Missing implementation is reported as not delivered or unbound;
missing, old-version, or invalid evidence is reported as evidence unavailable
or not auditable with a next action. These states never make approved intent
unknown. Compatible successful measurements and reviewed `at-most` targets can
produce a score regardless of local or CI provenance. CI provenance and a
reviewed floor are required only for ratchet enforcement; otherwise no number
or enforceable floor is invented. The audit command remains read-only and
advisory.

For a define → save → audit loop in one local app, start the review with the
same explicit trusted base:

```sh
npx ux-guard review --base origin/main
```

For a supervised local review whose private URL must survive controlled
restarts, add an untracked private session file:

```sh
npx ux-guard review --base origin/main \
  --session-file /tmp/ux-guard-review-session.json \
  --watch
```

The file is created with mode `0600` and reuses the same random token and
assigned loopback port. `--watch` is an explicit source-development mode: it
fingerprints the review UI and model source, closes only an older server that
accepts the same private token, and restarts one child process after a source
change. The restarted child therefore reloads model modules as well as
`app.js`, `app.css`, and `index.html`. The default packaged behavior remains an
immutable startup snapshot. **Close review** ends both the child and watcher;
it does not restart or delete the session file. Delete the file to rotate the
link. Without `--session-file`, review sessions remain ephemeral.

The app exposes the exact served fingerprint and process ID in collapsed
**Build details**. Before handing off a source review, verify that exact
persistent process and a cold Chrome render:

```sh
npm run verify:review-source -- \
  --session-file /tmp/ux-guard-review-session.json \
  --require-patterns --require-audit
```

The verifier computes the current source fingerprint, queries the
token-authenticated `/api/build` response on the session's exact port, fails
on any mismatch, and only then launches a fresh headless Chrome profile for
DOM, layout, accessibility, keyboard, and overflow checks.

Its read-only **Audit** tab evaluates only the exact saved revision, marks
unsaved edits as excluded, and renders Browser UI, Agentic, and API results
independently from the same JSON contract as `review audit`. In staged
Review, Audit verifies the saved evidence when opened and offers a read-only
recheck. It exposes a deterministic local Markdown report path, and its
recommended exits remain advisory.
Pattern approval and evidence acceptance are separate decisions: approving
a pattern does not accept its individual sightings. See the [Review
guide](docs/use-case-review.md) for staged sessions and archive requirements.

## Design rules

Use the optional `ux-guard/design-rules.json` register to carry approved
design decisions across features and agent sessions. For example, record
that page-wide management actions belong in the header and item-specific
actions belong alongside the item. Link the approved UI patterns and use
cases that already explain what to reuse and what users must still be able
to do.

Start with one proposed rule. An owner reviews its scope, rationale, and
criteria, then approves the exact revision in the repository. Design Rules
are available starting in ux-guard `0.10.0`:

```sh
npx ux-guard design-rules validate
npx ux-guard design-rules applicable --route '/clubs/:slug/events' --format json
npx ux-guard design-rules verify --evidence ux-guard/evidence/design-rule-evidence.json
```

Agents can query by route, interaction, permissions, and viewport before
planning a change. Verification reads named outcomes from existing Browser
tests; it does not run those tests or treat missing evidence or subjective
guidance as a pass. The register is opt-in and does not change `check` or
enforce policy. See the [Design Rules guide](docs/design-rules.md) for a
complete sample rule, approval steps, and the evidence binding example.

## Review use cases

The use-case catalog says which user workflows matter. To define new product
intent with Claude or Cursor, ask the bundled `ux-guard` Agent Skill:

> Help me author a ux-guard use case. Interview me about the Persona, Customer
> Outcomes and how to recognize them, and Critical User Journeys. Stage it for
> review without approving it.

An outcome is what gets better for the customer; a journey is how a person
gets there; a persona tells us whose problem we're solving. The local review
app can also author this directly. Once approved in a saved review, use
`npx ux-guard review export --docx docs/use-cases.docx` to share a Word
document without activating the catalog.

To discover use cases from an existing implementation, ask your agent:

> Help me discover and review the important use cases in this repository.
> Populate every required definition field that repository evidence supports.
> Write rationale only as durable product-intent justification: why the use
> case exists distinctly, its scope boundary, persona value, tier, or effect.
> Do not restate the Goal or Customer Outcomes, and do not put route visibility,
> implementation defects, transient diagnostics, or editorial criticism in
> rationale; preserve those facts in assessmentNotes instead.
> If a field cannot be supported, mark the item as an incomplete draft, add a
> focused unresolved question, and never invent a goal. Open ux-guard’s local
> review experience, explain the proposals and drafts in plain language, and
> do not activate policy without my explicit approval.

Record only evidence-backed navigation, direct-route, or assistant entry
points. Unknown bindings stay absent and visible as unknown coverage.

The agent drafts an assessment, `ux-guard review prepare` stamps it with
repository identity, and `ux-guard review` opens a local app:

```sh
npx ux-guard review
```

Discovery distinguishes a complete **proposal** from an incomplete **draft**.
A proposal has every definition field needed for direct approval: **Use-case id**,
**Title**, **Persona**, **Goal**, **Customer Outcomes**, **Tier**, and **Effect**.
A draft is missing at least
one of those fields because repository evidence could not support it; it carries
a focused unresolved question instead of invented content. Owner metadata and
entry-point bindings do not affect this distinction.

Rationale explains why the use case exists as distinct product intent or where
its scope ends; it does not restate the **Goal** or **Customer Outcomes**. Discovery
diagnostics belong in proposal-only assessment notes, which are visible during
review but never become authoritative definition or catalog content. After a
draft changes, `ux-guard review refresh` can refresh undecided proposals while
preserving saved owner decisions and edits.

In the app, a complete proposal offers one **Approve this use case** decision.
Saving makes that approval authoritative for the complete definition currently
shown, including edits. Reset to
the assessment proposal first when that is the definition you want to approve.
Incomplete drafts lead with **Complete this draft** and field-specific
guidance; after completion, their distinct action is **Approve completed use
case**. Reject, merge, and split remain available, and merge uses an explicit
searchable target picker with a movement preview. The use-case intent is shared
by Browser UI, Agentic, and API; optional interface priority is planning
metadata, not a second intent definition. Missing implementation or bindings
remain concrete audit findings.

Later, resume with:

> Continue my ux-guard use-case review.

> Open the ux-guard review app for this repository.

> Help me resolve the remaining unmapped workflows and exclusions. Do not
> approve or activate anything.

Changing the active catalog is a separate mechanical command, `ux-guard review
activate`, which requires the saved, current, conflict-free review and its exact
preview. It does not ask for a second approval. Checking in the catalog and
enforcement remain separate decisions. The app binds only to `127.0.0.1`,
loads no external assets, and sends no telemetry. See
[use-case review](docs/use-case-review.md) and its
[design](docs/use-case-review-design.md).

## Reading a result

- **Policy finding:** current code conflicts with a reviewed catalog or static
  pattern decision.
- **Advisory finding:** journey, target, regression, score, or visual evidence
  needs attention but is not enforced by `report`.
- **Unknown:** evidence was missing, incompatible, or could not execute. Unknown
  never means clean.
- **Unchanged:** current evidence matches the reviewed comparison evidence. It
  does not mean the UX is good.

For example, if a reviewed pattern baseline contains `Button size="sm"` and a
change introduces `Button size="xl"`, `check` reports a new control value. A
journey can still receive an acceptable advisory verdict; that does not erase
the policy finding.

## Safety and approval

- `setup` never activates policy, a baseline, a waiver, or enforcement.
- Setup supporting files and baseline promotions never silently overwrite
  existing review work.
- If setup finds no executable UI source evidence, it writes nothing and
  explains the next safe action.
- Observed usage is inventory, not approval. A human must approve policy,
  tolerated debt, targets, and comparison evidence.
- A baseline can preserve known defects for comparison without declaring them
  acceptable.
- `report` is advisory. A rendered report can describe a regression or target
  breach and still exit successfully.
- Merge prevention exists only when the repository activates a reviewed
  enforcement decision and configures the relevant trusted check as required
  in CI.

### Component contracts and audits

Starting in `0.11.0`, these optional commands check how approved components are
used. Enforcement stays inactive until a repository adds reviewed contracts.

- `ux-guard contracts` validates, evaluates, and discovers contracts, records
  debt, and compares a prototype with production.
- `ux-guard doctor` reports which policy is active, what evidence covers, and
  whether an audit checked anything at all.
- `ux-guard design-rules drift` lists evidence and exceptions left behind by a
  changed design rule.

See [component contracts](docs/component-contracts.md) and the
[adoption guide](docs/migration-0.10.md).

### Exit codes

- `check` exits `0` when no enforceable catalog or static-pattern finding is
  present, `1` when one is present, and `2` when configuration, evidence, or
  execution failed.
- `contracts evaluate`, `doctor`, and `check` with configured contracts also
  exit `3` when findings are unresolved and the repository requires resolution.
- `report` exits `0` when it renders successfully, even with advisory findings.
  Missing active journey policy and malformed or unsafe inputs exit `2`.

Never interpret exit `0` as a blanket UX approval or exit `2` as clean.

## Scoring and backslide protection

Scores exist only for explicit, reviewed, product-owned metric targets. A score
describes target performance, not overall quality, and ux-guard does not create
a product-wide score. Trusted-base mode loads policy and baselines from the
resolved base commit so the change under review cannot redefine its judge.

See [scoring and backslide semantics](docs/scoring-and-backslide.md) for the
formulas, comparison signals, and enforcement boundaries.

Useful Agent Skill prompts:

> Show me where ux-guard scoring comes from and explain every score.

> Compare this branch with origin/main and explain every backslide signal; do
> not change policy or baselines.

## Setup output reference

Setup tailors its next steps to the observations it found. Pattern review is
omitted when no potential pattern problems were observed. Catalog or baseline
work appears only when that evidence is missing.

`setup` inspects non-test UI source and reports what it could establish:

```text
ux-guard setup

Inspected
  1 non-test UI source files across 1 source roots.
  TypeScript projects: tsconfig.json.
  Component libraries: (none observed).
  Icon libraries: (none observed).
  Signals: component use, control props, icons, styling, pattern debt.

Good
  - Inspected 1 non-test UI source files.
  - No inline styles were observed in the inspected files.
  - No pixel literals were observed in the inspected files.
  - No raw button elements were observed in the inspected files.
  - No icon-library uses were observed in the inspected files.

Needs attention
  - 3 hard-coded colors observed; review before deciding policy.
    src/Page.tsx: 3

Unknown
  - Observed conventions have not been approved as policy.
  - No use-case catalog was inspected, so workflow coverage is unknown.
  - No trusted baseline was used, so regression from main is unknown.
  - Enforcement is not enabled.

Next steps
  1. Define the important user workflows and use cases. Agent Skill prompt: "Help me define ux-guard use cases for this repo"
  2. Review the observed styling and pattern issues (hard-coded colors) and decide which are intentional conventions versus UX debt. Agent Skill prompt: "Review ux-guard's observed hard-coded colors in this repo and help me decide which are intentional conventions versus UX debt; do not change policy or baselines"
  3. Decide what should become reviewed policy and prepare the initial baseline. Use ux-guard/setup-proposal.json as a supporting review file; it contains observed source roots, component and icon usage, pattern counts, and unresolved policy choices. Do not activate policy or baseline until a human explicitly approves them. Agent Skill prompt: "Help me review ux-guard/setup-proposal.json, decide what should become reviewed ux-guard policy, and prepare the initial baseline; do not activate anything until I explicitly approve it"
  4. After human approval and activation, run ux-guard check. Run ux-guard report after reviewed journey policy and a journey report path are configured.
  No policy, baseline, waiver, or enforcement was activated.
```

If no executable UI source evidence is available, setup writes nothing and
gives the next safe action instead of reporting success.

## Reference

- [CLI reference and advanced maintainer commands](docs/cli-reference.md)
- [Component contracts, browser enforcement, parity, and doctor audits](docs/component-contracts.md)
- [Adopting component contracts in an existing 0.10 configuration](docs/migration-0.10.md)
- [Design rules: approved cross-feature guidance and advisory verification](docs/design-rules.md)
- [Portable runtime pattern collector and paint-attestation contract](docs/ui-pattern-collector.md)
- [Use-case review](docs/use-case-review.md)
- [Use-case review design](docs/use-case-review-design.md)
- [UI-pattern declaration and review](docs/ui-pattern-review.md)
- [Ratchet model and design invariants](docs/ratchet-model.md)
- [Scoring and backslide semantics](docs/scoring-and-backslide.md)
- [Test catalog and verification commands](docs/test-suite.md)
- [Contributing](CONTRIBUTING.md)
- [Security policy](SECURITY.md)
- [Source provenance](PROVENANCE.md)
- [Changelog](CHANGELOG.md)

Selected public module subpaths:

- `@edjbarron/ux-guard/authoritative`
- `@edjbarron/ux-guard/baselines`
- `@edjbarron/ux-guard/browser-contracts`
- `@edjbarron/ux-guard/component-contracts`
- `@edjbarron/ux-guard/design-rules`
- `@edjbarron/ux-guard/doctor`
- `@edjbarron/ux-guard/interface-evidence`
- `@edjbarron/ux-guard/interfaces`
- `@edjbarron/ux-guard/journey-policy`
- `@edjbarron/ux-guard/journeys`
- `@edjbarron/ux-guard/observations`
- `@edjbarron/ux-guard/playwright`
- `@edjbarron/ux-guard/prototype-parity`
- `@edjbarron/ux-guard/ratchet`
- `@edjbarron/ux-guard/run-contract`
- `@edjbarron/ux-guard/shards`
- `@edjbarron/ux-guard/source-analysis`
- `@edjbarron/ux-guard/table-evidence`
- `@edjbarron/ux-guard/targets`
- `@edjbarron/ux-guard/ui-pattern-collector`
- `@edjbarron/ux-guard/ui-patterns`
- `@edjbarron/ux-guard/visuals`
- `@edjbarron/ux-guard/verdicts`

TypeScript `5.9.3` is an exact runtime dependency. The ux-guard tool version
metadata is `0.11.0`; interface intent v2, owner targets v3, pattern-context
envelope v2, and paint attestation v2 remain additive contracts in this
release.

## Development

```sh
npm ci --ignore-scripts
npm run check:hygiene
npm run check:test-catalog
npm run check:package
npm test
npm pack --dry-run --ignore-scripts
npm run test:install
```

The synchronized [test catalog](docs/test-suite.md) must be updated whenever a
test file or test name changes.

## License

Apache License 2.0. See `LICENSE` and `NOTICE`.
