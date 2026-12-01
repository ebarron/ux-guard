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

1. **Declare intent.** Define the use cases and user flows or journeys that
   matter, then review applicability, priority, and optional supporting
   requirements independently for Browser UI, Agentic, and API delivery.
   Friendly setup, discovery, and review tools keep unsupported assumptions
   visible. Defining and reviewing intent does not activate it; adoption or
   promotion, check-in, and CI enforcement are separate explicit decisions.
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

The current audit interfaces are the CLI and its JSON and Markdown contracts.
The local GUI reviews use-case definitions; it does not yet present an audit
dashboard. A future read-only view can consume the same contract without
changing these semantics.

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
Approval provenance is recorded separately when the catalog is adopted.

> Help me define and review ux-guard use cases for this repo. Identify the
> important user workflows, personas, goals, success outcomes, priority tiers,
> and effects. Record known entry points as optional bindings and leave unknown
> bindings visible. Prepare the use-case catalog for review, but do not approve
> or activate it.

A product owner should confirm that the catalog covers the workflows whose
quality and backslide actually matter.

### 2. Decide which UI patterns are allowed

Review what setup observed: buttons and other controls, their props, component
and icon libraries, styling, and repeated pattern debt. Frequency is evidence
of current usage, not proof that a pattern is good.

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

A saved partial use-case review can be assessed before adoption without
changing active policy:

```sh
npx ux-guard review audit \
  --base origin/main \
  --candidate ux-guard/use-case-candidate.json \
  --review ux-guard/use-case-review.json \
  --preview ux-guard/use-case-catalog.preview.yml \
  --format markdown
```

`review audit` requires the on-disk preview to match the saved review exactly.
It labels active policy and the preview separately, scans candidate source
against trusted catalog/control policy, and reports review readiness, mapping,
journey evidence, quality, targets, regression, and score-or-not-scored per use
case. `--journey-report <path>` can select a versioned current evidence file
without changing configuration. Visual comparison is not reused implicitly;
pass `--visual-candidate <path>` only for an explicitly current visual
manifest. Missing, old-version, or invalid evidence is reported as unknown and
produces a fail-closed guard recommendation; the audit command itself remains
read-only and advisory. Compatible local measurements can support diagnostic
quality and scores, but their guard recommendation remains unknown until a
pinned-base authoritative runner regenerates them as trusted execution.

## Review use cases

The use-case catalog says which user workflows matter. To build or extend it,
ask your agent:

> Help me discover and review the important use cases in this repository.
> Populate every required definition field that repository evidence supports.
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
A proposal has every definition field needed for direct acceptance: id/title,
persona, goal, success outcome, tier, and effect. A draft is missing at least
one of those fields because repository evidence could not support it; it carries
a focused unresolved question instead of invented content. Owner metadata and
entry-point bindings do not affect this distinction.

In the app, a complete proposal offers one **Approve this use case** decision.
It accepts the complete definition currently shown, including edits. Reset to
the assessment proposal first when that is the definition you want to approve.
Incomplete drafts lead with **Complete this draft** and field-specific
guidance; after completion, their distinct action is **Accept completed use
case**. Reject, merge, and split remain available, and merge uses an explicit
searchable target picker with a movement preview. Saving records only an
unapproved review. Use cases without entry-point bindings remain in the preview
with implementation coverage marked unknown.

Later, resume with:

> Continue my ux-guard use-case review.

> Open the ux-guard review app for this repository.

> Help me resolve the remaining unmapped workflows and exclusions. Do not
> approve or activate anything.

Changing the active catalog is a separate owner command, `ux-guard review
adopt`, which requires a saved, current, conflict-free review and prints who
approved it. Checking in the catalog and enforcement remain separate
decisions. The app binds only to `127.0.0.1`, loads no external assets, and
sends no telemetry. See [use-case review](docs/use-case-review.md) and its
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
- Merge prevention exists only when the repository adopts a reviewed
  enforcement decision and configures the relevant trusted check as required
  in CI.

### Exit codes

- `check` exits `0` when no enforceable catalog or static-pattern finding is
  present, `1` when one is present, and `2` when configuration, evidence, or
  execution failed.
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
- [Use-case review](docs/use-case-review.md)
- [Use-case review design](docs/use-case-review-design.md)
- [Ratchet model and design invariants](docs/ratchet-model.md)
- [Scoring and backslide semantics](docs/scoring-and-backslide.md)
- [Enumerated 183-test catalog and verification commands](docs/test-suite.md)
- [Contributing](CONTRIBUTING.md)
- [Security policy](SECURITY.md)
- [Source provenance](PROVENANCE.md)
- [Changelog](CHANGELOG.md)

The package exposes thirteen explicit module subpaths:

- `@edjbarron/ux-guard/authoritative`
- `@edjbarron/ux-guard/baselines`
- `@edjbarron/ux-guard/interfaces`
- `@edjbarron/ux-guard/journey-policy`
- `@edjbarron/ux-guard/journeys`
- `@edjbarron/ux-guard/observations`
- `@edjbarron/ux-guard/playwright`
- `@edjbarron/ux-guard/ratchet`
- `@edjbarron/ux-guard/run-contract`
- `@edjbarron/ux-guard/shards`
- `@edjbarron/ux-guard/targets`
- `@edjbarron/ux-guard/visuals`
- `@edjbarron/ux-guard/verdicts`

TypeScript `5.9.3` is an exact runtime dependency. The ux-guard tool version
metadata remains `0.7.0` until a separately approved release; interface intent
v2 and owner targets v3 in this source are unreleased contracts.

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
