# ux-guard ratchet model

This document defines ux-guard's declare, audit, guard, and repeat contract.
It is the canonical reference for CLI behavior, machine-readable contracts,
and any future GUI presentation.

The ratchet does not claim that every UX is good or that every change must
improve every measure. It means reviewed intent cannot be silently weakened,
and a merged improvement becomes the next operational floor.

## Declare intent

The scored unit is a use case delivered through one interface:

- `browser-ui`;
- `agentic`, with consumer-owned MCP, tool-call, or chat bindings;
- `api`, with consumer-owned endpoint or contract-journey bindings.

Every use case is evaluated across all three interfaces. Applicability,
priority, delivery, evidence, quality, targets, score, regression, operational
floor, and recommendations remain independent. There is no aggregate score and
one interface cannot compensate for another.

Requirements are optional supporting intent. A use case remains valid with no
requirements. When declared, each requirement has:

- a stable ID and human-readable text;
- explicit scope to one or more delivery interfaces;
- zero or more reviewed evidence or rule bindings.

Scope is never inferred. Definition does not require implementation bindings.
Per-interface requirement results are `compliant`, `noncompliant`, `unknown`,
or `unbound`; an interface with no requirements is `not-specified`.
Requirement compliance stays separate from quality, target attainment, score,
regression, and evidence status. Requirements do not add points or create a
numerical average.

Legacy free-text requirements are preserved in deterministic, unapproved
migration candidates with empty scope and bindings. Review must assign stable
intent explicitly; migration never rewrites an existing saved review. Legacy
`ownerTargets.requirements` remains readable only for compatibility and emits a
deprecation diagnostic. Targets own measurable metrics; interface intent,
journey policy, and reviewed bindings own requirements and compliance.

Definitions do not require a human `owner` field. Review provenance belongs to
the artifact and adoption record.

## Audit each interface

Numerical scores require explicit reviewed targets, an approved formula, and
compatible successful measurements. Missing prerequisites produce
`not-scored`, never zero, 100, or a guessed threshold.

Compliance, quality, target attainment, score, regression, and evidence are
separate signals:

- absolute target breach is visible debt, not by itself a regression;
- unchanged known-bad behavior can be non-regressed while still needing work;
- improvement can pass while still missing a target;
- requirement noncompliance cannot be offset by another requirement or
  interface;
- `unknown` and `unbound` remain distinct.

Existing consumers without interface intent see Browser UI, Agentic, and API
as unknown and unreviewed. That migration state is advisory rather than an
immediate failure. Once intent is reviewed, missing required or high-priority
bindings/evidence fails closed; optional phased intent remains visible and
cannot masquerade as a compliance pass.

## Trusted evidence ownership

The candidate may change product code, but it cannot supply its own evaluator:

- Browser evidence is produced by the immutable trusted-base Playwright
  harness against both base and candidate product builds.
- Agentic evidence uses generic MCP/tool-call and chat journey bindings; the
  consumer owns deterministic execution.
- API evidence uses generic endpoint/contract journey bindings; the consumer
  owns deterministic execution.

The producer attests its exact scope. Candidate product code executes; candidate
measurement scripts do not. Missing, corrupt, incompatible, incomplete, or
untrusted evidence fails closed. ux-guard does not invent API reasonableness,
MCP tools, prompts, endpoints, or product thresholds.

## Guard every ratchet

Reviewed checked-in baselines are only the initial debt boundary and comparison
rules. Trusted CI executes the immutable base to produce the operational floor,
then compares candidate evidence:

- unchanged known breaches and explicitly unexecutable paths stay visible but
  do not block;
- confirmed new or worsened regressions block;
- improvements pass;
- after merge, improved base execution automatically becomes the next floor
  without rewriting reviewed policy.

The same rule applies independently to journey identities, reviewed metrics,
lifecycle state, requirement evidence, source patterns, controls, visuals, and
each delivery interface. A reduction in pattern debt cannot be reintroduced
because a stale checked-in allowance was larger. Exact pixel change is
non-directional and requires review unless a reviewed directional rule proves
regression.

Recommended exit precedence is:

1. evidence, configuration, or trusted execution error: exit `2`;
2. intent, binding, policy, workflow, target, or other judge candidate: exit
   `3`;
3. confirmed code or evidence regression: exit `1`;
4. otherwise: exit `0`.

All categories remain in output even when a higher-precedence exit applies.
Exit 0 may be `pass-with-known-debt`; it is not blanket UX approval.

## Candidate judge changes

The trusted implementation, configuration, catalog, interface intent, journey
policy, targets, control policy, bindings, and comparison rules come from an
immutable reviewed revision. Adding, editing, removing, or rebinding a
requirement is an explicit judge candidate and cannot self-judge. It remains
exit 3 until separately reviewed, activated, checked in, and used by a later
base run.

A regression has two legitimate remediation paths:

1. fix candidate product code and regenerate evidence;
2. submit an explicit intent or judge change for separate review.

Automatically weakening policy, rewriting a baseline, adding a waiver, or
accepting candidate-authored evidence merely to pass is forbidden.

## Lifecycle and presentation

Definition, review, activation, check-in, trust, and enforcement are distinct.
Setup, discovery, and review prepare unapproved artifacts; they do not activate
policy. A saved use-case review remains unapproved until explicit adoption.
Making an advisory classifier required in CI is another human decision.

The current audit surfaces are the CLI and its JSON and Markdown contracts.
The local GUI reviews use-case definitions and saved decisions; it does not
provide an audit dashboard. A future read-only Audit view may render the same
contract side by side, but must not re-evaluate, approve, adopt, promote, or
enable enforcement.

The cycle is:

1. declare reviewed intent;
2. audit Browser UI, Agentic, and API independently;
3. guard each operational ratchet;
4. merge improvements and repeat from the stronger trusted floor.

See [use-case review design](use-case-review-design.md) for review artifact
lifecycle and [scoring and backslide protection](scoring-and-backslide.md) for
formula details.
