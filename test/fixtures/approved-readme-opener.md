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

