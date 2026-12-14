# Use-case review design

This records the design of `ux-guard review`: what it decides, what it
refuses to change, and the limits accepted for the first version. The user
workflow, draft fields, and commands are in
[use-case review](use-case-review.md).
The product-wide declaration, interface, trust, and enforcement invariants are
in the [ratchet model](ratchet-model.md).

## Goal

Give a person a local way to turn an assessment of a repository into a
reviewed use-case catalog. ux-guard validates the assessment, keeps unknowns
visible, and shows the exact catalog diff. It does not invent use cases, and
it does not treat definition approval as permission to activate policy or
enforcement.

Analysis stays deterministic. TypeScript parsing and the reviewed catalog
rules decide structure. No model is called. The optional agent explains the
proposals in plain language and stops before activation, check-in, and
enforcement.

Authoring can begin before any implementation exists. The Agent Skill
interviews the author outside ux-guard; the local app also supports direct
editing. **Persona** and **Customer Outcomes** use the existing `persona`
and `success` fields. `narrativeJourneys` captures how that persona
gets there, separately from implementation bindings, executable journey
policy, and runtime evidence. When present it must contain complete scenarios
before approval. Older definitions without the field still load and review.
`review stage-definition` can save pending intent but cannot replace approvals.
It refuses conflicting edits unless the author explicitly identifies the exact
saved review by SHA-256 and the target is an existing definition with a pending
revision. Pending revisions leave the active definition in the preview; a Word
export renders the exact saved preview only.

## Compatibility

This is an added command. `setup`, `check`, `report`, and the policy
lifecycle commands remain compatible. Catalog validation treats
entry points as optional implementation bindings and `owner` as accepted
legacy metadata rather than definition validity. There is no new runtime
dependency. TypeScript remains the only one.

Candidate definitions now carry `definitionStatus: "proposal" | "draft"`.
This is additive: candidates written before the field existed are classified
from the same completeness rule when read. An explicit status that contradicts
the fields is rejected rather than trusted.

Files appear only when someone prepares a candidate, saves a review, or runs
`review activate`. The active catalog changes only when `review activate` is
run against a current, conflict-free saved review and exact preview and, when
a catalog already exists, the current file hash.

The original review workflow shipped in `0.7.0`. The interface intent and
target-v3 contracts added in `0.8.0` preserve its files and saved decisions
without rewriting them.

## Four artifacts

| Artifact | Default path | Who writes it | What it is |
| --- | --- | --- | --- |
| Draft | `ux-guard/use-case-draft.json` | A person or an agent | The assessment. It must not carry repository identity or hashes. Definition `rationale` is durable product intent; proposal-only `assessmentNotes` hold diagnostics. |
| Candidate | `ux-guard/use-case-candidate.json` | `review prepare` | The validated draft plus identity computed by ux-guard. Always unapproved. Never overwritten. |
| Review | `ux-guard/use-case-review.json` | Save in the app | Authoritative per-definition decisions and mappings. Revisioned; its legacy envelope remains an inactive-policy marker. |
| Preview | `ux-guard/use-case-catalog.preview.yml` | Save in the app | The inactive catalog generated from those decisions. Its legacy marker remains for byte compatibility. |

The active catalog stays a separate file. Only `review activate` writes it.

`assessmentNotes` are non-authoritative proposal evidence. They retain route
visibility, implementation defects, transient diagnostics, and editorial
discovery observations without allowing those facts to become the effective
definition or catalog. Definition `rationale` instead explains why the use
case exists distinctly, its scope boundary, persona value, tier, or effect.
It does not repeat the **Goal** or **Customer Outcomes**.

`review refresh` regenerates assessment content from the draft while retaining
saved decisions exactly, retaining approved base intent where a decision
depends on it, and leaving the review revision unchanged. It updates the saved
candidate hash and inactive preview, refuses to remove any reviewed proposal,
and does not activate policy.

For compatibility, the envelope still rejects `approval.status: approved` and
`activatesCatalog: true`; those fields govern activation, not definition
approval. Saved per-definition `approve` and compatible `revise` actions are
the authoritative approval records. Activation is not another approval.

## Read-only audit contract

`review audit` is intentionally between Save and Activate. It requires the exact
saved review/preview pair and an explicit trusted Git revision. The preview
catalog is parsed and validated in memory while the active catalog, reviewed
journey policy, targets, comparison baselines, visual policy, and static
pattern baseline come from the trusted revision. Candidate source and optional
versioned journey evidence remain candidate inputs; they cannot replace
reviewed targets or an enforceable operational floor.

Independent product-owned producers can supply repeatable canonical
`ux-guard-interface-evidence` reports for Browser UI, Agentic, and API. The
orchestrator reads these repository-local artifacts; the loopback GUI never
executes producer commands. Successful compatible execution always produces an
audit outcome, and failed execution remains a finding. Producer-declared and
system-discovered mappings are observed implementation bindings, not a second
intent-approval ceremony. Evidence provenance is independent: primary UI calls
`candidate-untrusted` a **Local audit run** and explains on demand that it is
valid for review and target-backed provisional scoring, but cannot establish or
advance an enforceable ratchet floor until reproduced by a pinned CI producer
for a reviewed commit or artifact. Missing explicit target values can block a
number; local provenance cannot.

Compatible executed evidence that proves a required outcome failed receives a
non-compensating numerical score of 0 for that use-case × interface lane.
Missing, incompatible, unexecuted, and genuinely not-applicable evidence stays
unscored; absence of evidence is never presented as a product failure.

The versioned `ux-guard-review-audit` document keeps definition/mapping
readiness, source/control compliance, evidence compatibility, quality, target
attainment, regression, and numerical scoring separate. Every approved use case
has independent Browser UI, Agentic, and API assessment records inheriting one
shared intent. Optional
supporting requirement compliance is a separate, non-compensating signal and
never manufactures a score. A use case without reviewed journey coverage or
compatible measurements is `not-evaluated` and `not-scored` with the missing
prerequisite; definition approval or an entry-point mapping alone never creates
a UX score. Missing delivery and binding are concrete findings; missing or
incompatible evidence is evidence unavailable or not auditable, never unknown
approved intent.

Evidence parser/version failures are data in this read-only report:
`incompatible` or `invalid`, with a fail-closed recommended guard exit. Unsafe
paths, malformed trusted policy, a missing trusted base, an unsaved review, or
a preview mismatch remain command errors. Rendering the audit exits 0 because
the command does not enforce; its `guard.recommendedExit` documents how a
separately approved trusted CI classifier would treat the same state.
Configured visual candidates are not assumed current: visual evidence remains
not evaluated unless the caller supplies an explicit current manifest.
Compatible local journey evidence remains `candidate-untrusted` in canonical
provenance and appears as **Local audit run** in primary UI. It can support
quality, target, regression, and provisional scoring output. The guard stays
fail-closed for enforcement until immutable-base authoritative regeneration
establishes trusted execution; that enforceability result does not rewrite the
audit outcome or suppress a local score.

No audit path writes repository state, activates policy, promotes evidence, or
changes enforcement. The local app may write its deterministic Markdown
rendering under the operating-system temporary directory.

The local app renders this contract in one read-only **Audit** tab backed by
the same JSON: active versus approved-not-active provenance, delivery, binding,
evidence, quality, target, and regression results, and one independent score or
named missing prerequisite for each use-case × interface row. Numerical scores
disclose the canonical formula, aggregation, targets, measurements, and
evidence references by hover, keyboard focus, and click/tap; Markdown renders
the same canonical fields. The tab adds no activation, baseline, target, or
enforcement controls and does not reimplement evaluation in browser JavaScript.

Optional interface metadata is available through non-activating
`interfaces propose` and `interfaces inspect` artifacts. It supports optional
stable requirement IDs, explicit interface scope, and generic evidence/rule
bindings. Legacy catalog requirement strings become deterministic unreviewed
migration candidates with empty scope and bindings; the saved catalog review
is not changed. This metadata never replaces or separately approves the shared
use-case intent. No separate requirement evaluator belongs in browser
JavaScript.

## Use-case approval and catalog activation

In the app, **Approve this use case** is a decision about the complete
definition currently shown, including edits. Save writes that decision into
the review file and makes it authoritative for that definition. Reopening the
app shows it again. The legacy review-envelope `unapproved` value remains only
as an inactive-catalog compatibility marker.

`ux-guard review activate` writes the exact saved catalog to the active catalog
after consistency checks. Its receipt references the saved review revision and
approved-definition count. It does not collect reviewer, time, rationale, or
another approval.

Activation, check-in, and enforcement remain separate decisions. Activation keeps
the existing catalog `inventory` value, or uses `partial` for a new catalog,
so enforcement does not change. Configuration, baselines, targets, and
waivers are not modified.

## Decision model

Discovered definitions are grouped by the user outcome they serve. A complete
definition is a **proposal** and can be left undecided, approved, rejected,
merged into an approved use case, or split into parts. Its single approval
choice applies to the complete definition currently shown. Reset restores the
assessment proposal; editing or resetting approved content keeps the approval
choice while automatically selecting the compatible stored action:
`approve` when unchanged and `revise` when fields differ. Existing review
files using either action load into the same choice. An incomplete definition
is a **draft**: it cannot be directly approved and instead leads with
field-specific completion guidance. Once complete, its explicit affirmative
decision is **Approve completed use case**. Internally that decision uses the
existing `revise` action, preserving review-file compatibility. Undecided edits
can be saved or reset and never imply approval. The reviewer can also add a
use case the assessment missed.

A surface or workflow is mapped to one or more use cases, excluded with its
own rationale, or left unresolved. An exclusion does not inherit the
assessment's reason for mapping that item. Without a rationale it stays
unresolved.

Rejecting or splitting a proposal leaves anything mapped to it unresolved
until it is remapped. A merge contributes the proposal's entry points,
legacy requirement text, and gaps to an approved target. Stable scoped
requirements live in the separate interface-intent artifact. A mapped navigation surface
becomes a `starts` binding on its use cases, including use cases already in the
active catalog. A manual `{ entry: "route", route: "/path" }` binding represents
a direct application route without a navigation id. It is intentionally
distinct from `{ nav_id, route }`, so route evidence cannot masquerade as
navigation-surface coverage. A mapped surface explicitly classified as
`hidden` derives this direct-route form and is excluded from navigation
coverage obligations. Assistant prompt bindings remain unchanged.

Direct routes are serialized exactly as canonical absolute paths. `/` is
valid; other paths have one leading slash and no trailing or repeated slash,
query, fragment, whitespace, backslash, dot traversal segment, or encoded dot
or separator. This narrow form is deterministic and consumer-neutral.

A use case enters the generated catalog when it has an id, **Title**, **Persona**,
**Goal**, **Customer Outcomes**, **Tier**, and **Effect**. Tier and effect remain required
because existing generic policy uses them to classify reviewed scope. `starts`
is optional: missing entry points produce a concrete not-delivered or unbound
audit finding, never omission. `owner` is not required and is not shown in
the form. Legacy owner metadata is accepted and preserved in existing
catalogs and candidates so opening or activating a review does not perform a
destructive migration. Approval provenance is the saved per-definition review
decision.
Generated entries pass the same catalog validation as `ux-guard check`.

Completeness is computed from those same definition requirements for every
decision surface. Candidate parsing derives legacy status from completeness,
canonical preparation writes the status, and contradictory explicit status
fails closed. Discovery authors populate every inferable required field from
repository evidence. If a field cannot be supported, the item remains a draft
with a focused question linked by use-case id and missing fields; neither the
agent nor prepare invents definition content. Prepare adds a deterministic
focused question if needed and warns prominently when every definition is
incomplete. Discovery similarly records direct routes only when repository
routes, workflow entry evidence, or tests establish a true user start. Action
labels and incidental URLs are not starts; unknown bindings stay absent.

An incomplete source cannot use direct approval. Approving a completed draft
or storing an edited complete-proposal approval requires at least one changed
field and a complete effective definition. The server rejects stale clients
or hand-authored review payloads that attempt either invalid action. For a
complete proposal, editing approved content changes stored `approve` to
`revise`; restoring every field changes it back to `approve`. For an incomplete
draft, editing an approved completion still returns it to undecided until the
reviewer explicitly approves it again.

Merge selection is intentionally two-phase. Opening merge changes no decision.
A searchable picker shows existing entries and complete proposals, but only
approved targets can complete the merge. Self, rejected, merged, split, and
incomplete targets are excluded. The preview states which surface/workflow
mappings, manual and derived entry points, requirements, and gaps move, which
duplicates collapse, and whether navigation bindings conflict. The engine's
one-hop resolution and broken-target checks remain authoritative.

Coverage totals count discovered, mapped, awaiting decision, excluded, and
unresolved items. Definition progress separately counts complete proposals,
incomplete drafts, completed drafts, and decisions still needed. Unresolved
items and exclusions without a rationale are never reported as covered. Open
questions from the assessment stay visible.

## Identity and staleness

`review prepare` stamps the candidate with the repository's root commits, the
current commit, and a SHA-256 of every navigation file and source the
assessment named. An agent cannot supply those values. A draft that contains
them is rejected.

The review stores the candidate's SHA-256. Decisions saved against a
different candidate are refused rather than applied to a new assessment.

If an assessed file changes, disappears, or the repository's root commits
differ, the candidate is stale. The app still opens and can save, and
activation is blocked until a fresh candidate is prepared. New commits that
leave every assessed file unchanged are reported and do not block. Without
Git history, identity is unverified; assessed file hashes are still checked.

Navigation surfaces found in source but missing from the draft are listed at
prepare time and appear as unresolved subjects.

## Activation guards

`review activate` writes the catalog only when all of these hold:

- the review has been saved;
- the saved preview matches the catalog the saved decisions generate;
- the candidate is not stale;
- no blocking issue remains;
- an existing catalog is replaced only when `--replace-catalog-sha256` equals
  the hash of the file about to be replaced.

The catalog path comes from `.uxguard.json`. Before configuration exists,
`--catalog` chooses the path. That path cannot be the configuration file, the
candidate, the review, or the preview.

Writes stay inside the repository. Paths cannot traverse out, follow a
symbolic link, or name active configuration, navigation sources, baselines,
journey policy, or visual policy. New files are created atomically and are
not overwritten. Replacing the review or the catalog succeeds only when the
expected hash is still current, so a concurrent save is reported instead of
lost. A preview that ux-guard did not generate is not overwritten.

## Local app

The server binds to `127.0.0.1` and serves only its bundled page, script, and
stylesheet. By default, the port and cryptographically random session token
are ephemeral. `--session-file <path>` instead creates a private mode-`0600`
versioned JSON file that owns the 256-bit token and assigned port. The file is
reused across controlled restarts, rejects traversal, symbolic links, invalid
schema, foreign ownership, and group/other permissions, and is never read from
checked-in configuration. Deleting it rotates the link.

The session token is in the printed URL fragment. The page stores it for this
tab and origin so navigation and reloads can use it, then removes it from the
address bar. To open another tab, use the original private link. Pasting that
link into an unloaded Review page restarts its session bootstrap. API requests
must carry that token, a loopback `Host` header, and a same-origin JSON body
within the size limit.
Responses set a restrictive
content security policy and forbid framing, caching, and content sniffing.
There is no telemetry and no external asset.

The page is a view. Decision rules, validation, coverage totals, and the diff
run in the ux-guard process. Evaluation writes nothing. Save writes the
review and the preview. Dirty state is prominent, browser unload and Close
warn before discarding edits, and a successful save shows the revision, UTC
timestamp, path, authoritative approved-definition count, and inactive-catalog
status while briefly changing the button to
`Saved ✓`. Close, or Ctrl+C, stops the server but leaves an explicitly named
persistent session file in place so the same link works after restart. The
browser is not opened when `--no-open` is set or `CI` is set.

Without a candidate, `review` explains what is missing, prints the agent
prompt, and writes nothing. An explicit `--candidate` path that does not
exist is an error.

The app uses native controls, a skip link, landmarks, the tab keyboard
pattern, arrow keys in lists, visible focus, a polite status region, and an
alert region. Status is also written in text, not only in color. It follows
the system dark-mode and reduced-motion preferences.

## Accepted limits

- **Catalog rewrite.** Activation emits the whole catalog. Comments are not
  kept, and quoting or wrapping can change. The preview diff shows every
  changed line, and the app warns that comments are dropped.
- **Existing entries.** A use case already in the catalog can gain `starts`
  from a mapped surface. Its other fields, including legacy `owner` metadata,
  are preserved and are not edited in the app.
- **Activation receipt.** The activation receipt is printed, not stored as a file.
- **Working files.** The draft, candidate, review, and preview are ordinary
  repository files. They are written only by prepare or save. Leaving them
  untracked is safe. The catalog is the file activation changes.
- **Diff details.** A line-ending-only change is not shown. The exact-hash
  replacement has a small window between the hash check and the write.
- **Browser checks in CI.** The package tests keyboard and labelling behavior
  with a small in-process document. A real browser pass is run locally and is
  not a package dependency.
