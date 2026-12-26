# Use-case review

`ux-guard review` opens a local app for deciding which user workflows the
repository's use-case catalog should cover. The app helps people review an
assessment. Saving an Approve decision authoritatively approves that use-case
definition; it does not activate the catalog, check in files, or enforce
anything.
The full declare, audit, guard, and repeat contract is in the
[ratchet model](ratchet-model.md).

```sh
npx ux-guard review
```

Or ask your agent:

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

Other prompts the bundled skill understands:

> Continue my ux-guard use-case review.

> Open the ux-guard review app for this repository.

> Help me resolve the remaining unmapped workflows and exclusions. Do not
> approve or activate anything.

## Measure local Review load time

- The Review terminal prints **Startup timing** once per launch, with the
  setup time before the app is ready to open.
- In the browser's Performance panel, look for `ux-guard:review-usable`,
  `ux-guard:evidence-ready`, and `ux-guard:audit-ready` under user timings.
  Review usable runs from navigation until the rendered Review controls can
  be used. Evidence ready runs from navigation for a direct Evidence link,
  or from opening the tab, until its verified workspace and controls have
  rendered. It does not wait for on-demand screenshots. Audit ready measures
  loading and rendering a saved Audit in the selected tab.
- In the browser's Network panel, inspect the `Server-Timing` response
  header on the authenticated state, draft, or audit request. It separates
  review refresh and evaluation, pattern state, evidence reconstruction and
  replacement checks, audit evaluation and report generation, and JSON
  encoding as applicable. `total` ends before response transfer and browser
  rendering, so it is not the time the user waited. Audit evaluation also
  reports assessment loading, source scan, pattern proof, interface evidence,
  model creation, and the final scoped proof check. These subphases are
  included in evaluation time, not additional to it.
- For a replacement acceptance, `ux-guard:replacement-feedback` measures
  from the click to painted verification feedback. `ux-guard:replacement-queue-ready`
  measures from the click to the updated queue after a confirmed receipt;
  `ux-guard:replacement-confirmed-to-queue` measures just the time from the
  verified response in the browser to that paint. `Server-Timing` on the
  acceptance POST separates stage rebuild, replacement verification, and
  receipt writing. These are separate from recording capture assessments.
  A recorded replacement is not a pinned replacement.

These are elapsed times and fixed phase labels only. They are kept in the
local terminal and browser; Review doesn't record or transmit a telemetry
history. Compare like-for-like loads: the same inputs and initial tab, a
fresh tab for each navigation, and no competing Review requests.

For staged Review, opening the shell does not verify Audit. A matching
completion marker only means verification is available; it is not proof
that the inputs still match. Open Audit to verify and render the report
from the same result. `ux-guard:audit-checking` measures the first paint of
that feedback, and `ux-guard:audit-verified` measures the completed paint
when the marker and verified evidence match. Returning to Audit or choosing
its read-only recheck evaluates the current inputs again; no prior report
is used as proof. This does not start a collector rerun or save any choice.

## Author a use case

Ask Claude or Cursor, with the bundled `ux-guard` Agent Skill:

> Help me author a ux-guard use case from this PRD. Start with who does the
> work, who needs the result, and how they know it's done. Show me the complete
> revision and any requirement changes before staging it for review.

An **outcome** is what gets better for the customer; a **journey** is how a
person gets there; a **persona** tells us whose problem we're solving. The
skill interviews the author one use case at a time, starting from a PRD,
an existing stable ID, or a rough idea. It establishes the intended outcome,
handoff, and consumer verification before checking today's implementation.
What is intended, what is delivered, and what was actually verified are
separate; unconfirmed details and targets stay open.

Draft and discuss inline or in the author's preferred medium; the app is not
needed for discussion. Mirror the Review editor's labels and structure in
full drafts, diffs, questions, and instructions: **Use-case id**, **Title**,
**Persona**, **Goal**, **Tier**, **Effect**, **Customer Outcomes**, **Rationale**,
**Critical User Journeys**, and **Requirements**. Put durable scope in **Rationale**.
Carry forward **Outcome group (optional)**, **Entry points (optional)**,
**Known gaps**, and existing ownership and coverage as applicable. Keep
explicit unknowns visible and **Assessment evidence and diagnostics**
separate. Use technical keys only when discussing draft JSON or CLI input.

Keep the draft version label separate from the saved Review revision. Show
exact changes from the last shown draft and identify differences from saved
intent where useful. Preserve **Requirements** verbatim and in order unless
explicitly revised; show retained and changed requirements and any conflicts
separately from evidence. If reviewed text changes, share the complete new
version and diff before staging it or recording a decision.

Each use case has one primary **Persona**. **Goal** says what they set out to
do; **Customer Outcomes** describe the observable result for the customer.
Multiple **Critical User Journeys** may follow that same persona; supporting
roles can participate. If a different persona needs its own journey or
perspective, author a separate use case.
Under **Critical User Journeys**, use **Journey 1**, **Journey 2**, etc., with
**Journey 1 title** (numbered to match), **Scenario steps (one per line)**
starting with the trigger, and **Observable end state**. The editor uses
**Add user journey** and **Remove journey 1** (numbered to match).
Check each scenario from the primary persona's perspective:
how they encounter the trigger, what they receive or enter, what they do or
decide, how the software responds to them, and how they hand off or learn the
result. Keep requester choices, consumer verification, and automated work
with whoever actually performs them; the persona need not do every step.
A blocked or recovery variant can have its own scenario; a different goal may
need a separate use case. These are product intent, not executable journeys,
entry points, evidence, or targets.
**Outcome group (optional)** is a grouping, separate from **Customer Outcomes**.

From the agreed full draft, the skill writes a repository-relative JSON
payload for CLI staging; the payload does not replace the human-facing draft.
For example, `ux-guard/authoring/export-records.json`:

```json
{
  "id": "export-records",
  "title": "Export a filtered record list",
  "persona": "An analyst who shares filtered data with a colleague.",
  "goal": "Share the current list without manually copying rows.",
  "success": "The analyst can share a file containing exactly the filtered records.",
  "tier": "secondary",
  "effect": "read",
  "narrativeJourneys": [{
    "title": "Export the filtered list",
    "steps": [
      "The analyst filters the record list for a handoff.",
      "They request an export and open the downloaded file."
    ],
    "success": "The file contains the same rows as the filtered list."
  }],
  "requirements": [
    "Include only records that match the filters at the time of export.",
    "Keep the columns in the same order as in the list."
  ]
}
```

`review stage-definition` accepts `id`, `title`, `persona`, `goal`, `tier`,
`effect`, `success` (**Customer Outcomes**, one text field), `rationale`, `narrativeJourneys`
(**Critical User Journeys**: `title`, `steps`, `success`), and `requirements`
(**Requirements**). For a revision, send the existing ID and the supported
fields being changed. New entries need a title; other unknowns may remain
absent when staging work in progress. An empty `narrativeJourneys` list is a
draft, and newly staged definitions need at least one complete journey before
approval. Older definitions with no journey field still load as before.

Omit `requirements` to keep existing text, including pending edits. To replace
it, send the complete ordered array of non-blank, single-line strings (no
tabs), one per **Requirements** line. Wording, whitespace and order are
preserved. Send `[]` to intentionally remove all requirements; `null`, a single
string, and structured entries are not accepted. The CLI rejects fields
outside the supported list and cannot change approval, owner metadata, or
bindings. **Requirements** are supporting use-case intent. Use the separate
[interface intent](#delivery-interface-and-requirement-intent) workflow for
scoped requirements tied to audited rules or evidence.

If a review candidate already exists, use its exact candidate, review, and
preview paths. If none exists, prepare the repository's existing assessment
draft first. If there is no assessment draft either, put the authored use case
in `proposals` in a new assessment draft (see [draft format](#draft-format)),
using the real `source.catalog` and any known `source.navigation`. Include the
agreed `requirements` directly in the proposal. Run
`review prepare`; the proposal is already pending, so no staging command is
needed. Omit unobserved subjects; configured navigation outside that assessment
is still visible as unresolved. To revise an active case when no candidate
exists, prepare an assessment of the existing implementation first, then stage
against the active ID.

```sh
npx ux-guard review stage-definition --draft ux-guard/authoring/export-records.json
npx ux-guard review
```

Staging saves a pending addition or revision via the same review store as the
app. An identical pending draft can be retried without advancing the review
revision. By default, conflicting pending edits are refused. To update an
existing-definition revision after inspecting its current pending edits, pass
`--replace-pending-review-sha256 <hash>` with the SHA-256 of that exact saved
review file. Supply only the fields to change; use `"rationale": ""` to clear
Rationale explicitly. Staging never overwrites an approval or a concurrent
save. The previous intent still appears in the inactive preview; a pending
addition is not in the preview at all.

Reopen Review with the same paths to load the staged definition draft in
**Use cases → Needs review**. Check the pending **Use-case id** and complete
definition, including **Requirements**, against the reviewed draft. The owner
chooses **Approve revised use case**, **Approve this added use case**, or the
applicable assessment approval (**Approve this use case** or **Approve completed
use case**), then **Save use-case review**. This saves the approved **Requirements** and
**Critical User Journeys** in the inactive catalog preview; the active catalog does
not change. Inline discussion, staging, and catalog activation remain separate.

### Export to Word

```sh
npx ux-guard review export --docx docs/use-cases.docx
npx ux-guard review export --docx docs/export-records.docx --use-case export-records
```

The `.docx` organizes the exact saved review preview into **Customer Outcomes**,
**Personas**, and **Critical User Journeys**. It includes approved
and already active definitions, not pending additions or revisions. The
document identifies the saved review revision and marks legacy definitions
that have no narrative journey. Export writes a new repository-relative file,
never activates the catalog, and never overwrites an existing document.

## Workflow

1. **Assess.** An agent or a person writes an assessment draft to
   `ux-guard/use-case-draft.json`: the navigation surfaces and workflows
   found in the repository, complete proposals and incomplete drafts grouped by
   user outcome, and a
   proposed mapping or exclusion for each surface and workflow. ux-guard does
   not guess these.
2. **Prepare.** `ux-guard review prepare` validates the draft and writes an
   unapproved candidate to `ux-guard/use-case-candidate.json`, stamped with the
   repository's root commits, the current commit, and a SHA-256 of every
   assessed file. Navigation surfaces found in source but missing from the
   draft are listed and later appear as unresolved. Prepare stamps every
   definition with its deterministic proposal-or-draft status and adds a
   field-linked unresolved question when an incomplete draft lacks one. If all
   definitions are drafts, prepare prints a prominent warning.
3. **Review.** `ux-guard review` starts the local app. In it, people:
   - inspect active authoritative definitions in the **Existing catalog**
     group alongside proposals and owner additions;
   - leave an active definition with **Coverage adequate** reconciliation or explicitly choose
     **Revise this use case**, retaining its stable ID, mappings, and any
     unchanged fields;
   - approve the complete definition currently shown, including edits, with
     one approval choice;
   - complete an incomplete discovery draft and explicitly approve the
     completed use case;
   - reject, merge, or split a proposal, or add a missed use case;
   - classify each surface and workflow as covered by a use case, supporting
     a named use case without being a distinct goal, excluded with a rationale,
     or unresolved;
   - reconcile evidence-backed semantic overlap by revising an existing stable
     definition or explicitly retaining a genuinely distinct proposal; the app
     never chooses a merge from title similarity alone;
   - edit **Persona**, **Goal**, **Customer Outcomes**, **Tier**, **Effect**, **Rationale**, optional
     legacy requirement text, and optional entry points;
   - see unresolved decisions, validation problems, and coverage totals;
   - preview the exact catalog diff.
   - separately review a finite discovered pattern registry in **UI patterns**
     when `patterns prepare-review` artifacts are present.
4. **Save and approve.** Saving writes the decisions to
   `ux-guard/use-case-review.json` and the generated inactive catalog to
   `ux-guard/use-case-catalog.preview.yml`. Saved per-definition Approve
   decisions are authoritative. Reopening the app resumes from them. Dirty
   reviews warn before browser unload or Close.
   `review refresh` can later refresh undecided assessment proposals from the
   draft while preserving saved decisions, approved definition intent, active-
   definition revisions, traceable reconciliation records, review revision,
   and owner-authored fields. Newly detected overlap remains an owner-review
   item.
5. **Activate, separately.** `ux-guard review activate` copies the catalog
   represented by the exact saved review/preview into the active catalog. It
   is a mechanical lifecycle step, not a second approval ceremony. The app
   shows the command but never runs it.
6. **Check in and enforce, separately.** Activation writes only the catalog.
   Checking it in, changing inventory or enforcement, and activating baselines
   or waivers remain separate decisions.

UI-pattern review has its own authoritative review and inactive preview, so it
cannot overwrite use-case decisions. Pattern discovery, migration from the
historical growth baseline, compliance semantics, and artifact contracts are
documented in [UI-pattern declaration and review](ui-pattern-review.md).

### Delivery-interface and requirement intent

The catalog review remains backward compatible with legacy free-text
requirements. Those strings do not become scored targets or approved
compliance rules. Prepare a separate non-activating migration candidate with:

```sh
npx ux-guard interfaces propose \
  --candidate ux/interface-intent.candidate.json \
  --format json
```

An approved use case supplies one authoritative intent shared by Browser UI,
Agentic, and API. Those lanes are independent delivery, evidence, and scoring
dimensions. Optional interface metadata and requirements can refine
applicability, planning priority, compliance scope, and generic evidence/rule
bindings, but they do not create separate intent approvals. Priority may be
unspecified without making intent unknown or blocking an audit. A migrated
legacy requirement receives a deterministic candidate ID but empty scope and
bindings rather than invented compliance data. `interfaces inspect` validates
the candidate; neither command changes the saved use-case review.

## Commands

| Command | Writes |
| --- | --- |
| `ux-guard review` | Nothing until **Save review**; then the review and preview only |
| `ux-guard review --base <ref>` | Same save behavior, plus a read-only Audit tab and a versioned Markdown report under the operating-system temporary directory |
| `ux-guard review --format json` | Nothing; reports status without starting the app |
| `ux-guard review prepare` | The candidate only, never overwriting |
| `ux-guard review refresh` | The candidate, review reference, and inactive preview; saved owner decisions and revision are preserved |
| `ux-guard review stage-definition --draft <path>` | The saved review and its generated preview; pending definition edits stay out of the preview until approval |
| `ux-guard review export --docx <path>` | The new Word document only |
| `ux-guard review audit --base <ref> --format json\|markdown` | Nothing; audits approved definitions in the exact saved inactive preview against trusted policy |
| `ux-guard review activate` | The active catalog only, after every consistency check passes |

Options:

- `--candidate`, `--review`, `--preview`, and `--draft` select other
  repository-relative paths. They cannot name active configuration, the
  catalog, navigation sources, baselines, journey policy, or visual policy.
- `--port <number>` selects the loopback port; the default is any free port.
- `--session-file <path>` securely stores a 256-bit private token and the
  assigned loopback port with mode `0600`. The first run creates the file; a
  controlled restart with the same file reuses the exact URL. Relative paths
  must remain inside the repository; an absolute path such as one under a
  user-private temporary directory is also supported. Keep the file untracked,
  do not share it, and delete it to rotate the link.
- `--watch` requires `--session-file` and enables source-development
  supervision. Review UI assets and model modules are fingerprinted together;
  a change restarts one child on the same token and port. Startup closes only
  a stale server authenticated by that session. **Close review** ends the
  supervisor intentionally, while the default non-watch server remains an
  immutable startup snapshot.
- `--no-open` prints the address without opening a browser. The browser is
  also not opened when `CI` is set.
- `--base <ref>` enables the Audit tab against an explicit trusted revision.
  `--journey-report`, repeatable `--interface-evidence`, and
  `--visual-candidate` optionally select current evidence for that tab.

Collapsed **Build details** shows the exact source fingerprint, mode, process
ID, and start time served by the current socket. Source handoff should run
`npm run verify:review-source -- --session-file <path>`; it fails before
opening Chrome if current source and the authenticated exact process differ.
`--require-patterns`, `--require-audit`, and repeatable `--expect-text` add
review-specific cold-browser assertions. Use `--route` with
`--expect-rationale` and `--expect-assessment-note` when handoff must verify a
specific use-case definition and its separate assessment evidence. For visible
master-list handoff, use `--expect-existing-count`,
`--expect-proposal-count`, `--expect-use-case-total`, repeatable
`--expect-existing-use-case <id>=<title>`, and repeatable
`--expect-use-case-search <query>=<id>`. These options assert actual visible
cards, group/count text, search selection, full active definition fields,
starts/mapping context, audit access, and revision control; text elsewhere in
the page cannot satisfy them.

A clean open tab polls the authenticated build fingerprint and reloads itself
when the stable watch process begins serving newer review source. A tab with
unsaved review or pattern edits never auto-reloads; it displays a prominent
instruction to save or discard those edits and reload.

Without a candidate, `ux-guard review` explains what is missing, prints the
agent prompt above, and writes nothing. An explicit `--candidate` path that
does not exist is an error.

### Audit before activation

`review audit` makes later assessment work usable while decisions are still
pending. It requires a saved review, an on-disk preview that exactly matches
that review, and an explicit trusted base. It evaluates the preview in memory;
it never copies the preview over the active catalog.

The audit reports:

- candidate, review, preview, trusted-base, and evidence provenance;
- complete proposals, incomplete drafts, pending decisions, mapping readiness,
  unbound use cases, and blocking issues;
- active catalog and approved definitions in the inactive preview as separate lifecycle states;
- source/control-policy findings from candidate source against trusted policy;
- delivery, binding, journey compatibility and coverage, quality,
  reviewed-target attainment, regression, and score-or-explicit-no-score
  status per approved use case × interface;
- independent Browser UI, Agentic, and API results, including optional
  requirement compliance as `compliant`, `noncompliant`, `unknown`, `unbound`,
  or `not-specified`;
- a non-activating guard recommendation and the two remediation paths: fix
  candidate product/source code, or prepare a visible policy/catalog/workflow,
  target, or baseline candidate for separate review.

The working active catalog must still match the trusted base. Approved
definitions that are not active belong in the saved preview; a changed working active catalog is
refused so candidate policy cannot silently replace the judge.

Use `--journey-report <repository-relative-path>` to point at new versioned
runtime evidence without replacing the configured report. Evidence produced by
another ux-guard version, malformed evidence, and missing evidence remain
`incompatible`, `invalid`, or `missing`; none is treated as a pass. JSON and
Markdown are rendering formats for the same source-of-truth contract. Visual
evidence is `not-evaluated` unless an explicitly current manifest is supplied
with `--visual-candidate`; the audit never silently reuses a historical
configured visual candidate.

Use one repeatable `--interface-evidence <repository-relative-path>` argument
for each canonical Browser UI, Agentic, or API producer report. Producers run
outside the read-only app; the app only refreshes and reads the named files, so
it never exposes arbitrary command execution. A successful
`candidate-untrusted` producer run is a valid local audit result. A failed run
is likewise a finding; provenance never turns it into unknown. Primary UI says
**Local audit run** and explains that local evidence is valid for review and
target-backed provisional scoring, but is not eligible to establish or advance
an enforceable ratchet floor. Producer-declared and system-discovered mappings
are observed implementation bindings, not a second use-case-intent approval.
For these local interface scores, the configured working-tree owner-target
artifact must itself carry reviewed approval, a valid canonical hash, and the
trusted journey-policy digest. Its path and hash appear in the score breakdown;
it does not replace trusted-base targets for attainment, regression, or
enforcement.
When no applicable reviewed at-most threshold exists, the lane remains passed
or failed while score readiness names the exact target fields and blank values
that require a user choice.

Schema-compatible local journey evidence can render quality, targets,
regression, and provisional scores. Canonical details retain
`candidate-untrusted`; the recommended enforcement result stays fail-closed
until the consumer's pinned-base authoritative runner regenerates and
classifies the evidence.

The command exits 0 when it renders the audit successfully, even when its
`guard.recommendedExit` is 1, 2, or 3. That guard value is advice only. A consumer
must separately review and activate a pinned trusted-base CI classifier before
it can block check-in.

The same evaluator is available in the local review app when it starts with
`--base <ref>`. The top-level **Audit** tab reads only the exact saved revision;
unsaved edits remain visibly excluded until the reviewer chooses **Save
review**. Stable hash routes preserve selected audit details, while the
global lifecycle banner above the top-level navigation keeps the
saved-revision rerun handoff discoverable from **Summary** and **Audit** without
duplicating it inside either tab. Do not rely on or instruct operators to use
an `Audit → Overview` navigation path.

The Use cases area shows the three interface results without an aggregate
score. Missing delivery is `not delivered` or `unbound`; missing, incompatible,
or unexecutable evidence is `evidence unavailable` or `not auditable`, never
unreviewed intent.
An owner-added use case begins as **Undecided** and may be saved as a draft,
but it does not become authoritative or enter the inactive preview until the
owner chooses **Approve this added use case**. Legacy saved additions that
predate this explicit field remain approved under the original add-and-save
semantics; the app displays that preserved state without rewriting the saved
entry.
When compatible successful evidence and reviewed scoreable targets exist, each
use-case × interface score is prominent
and exposes its canonical formula and contributors by hover, keyboard focus,
and click/tap. Otherwise the UI gives a no-score reason and next action.
UI-pattern compliance distinguishes unchanged tolerated debt from no debt,
while Catalog & evidence labels the recommendation as what a future guard
*would* do. The app remains a thin, area-routed rendering of the same JSON
contract, not a separate GUI policy engine. Its Markdown view is rendered from
that same JSON result in the same area order, with a compact table of contents,
and stored at a deterministic versioned path in the operating-system temporary
directory; it never overwrites review, preview, policy, baseline, target, or
evidence files.

### Prompt-driven audit reruns

After saving owner decisions, use **Copy audit rerun prompt** in the top-level
**Audit refresh required** banner and paste the complete prompt into Cursor or
Claude. This global lifecycle banner is the single primary rerun action; the
save-success banner only confirms the save, and **Summary** and **Audit** do
not repeat the action in the same viewport. This is the primary supported
rerun path; the generic review server does not execute collectors or expose
arbitrary shell execution.

The prompt carries one machine-readable
`UX_GUARD_AUDIT_RERUN_CONTEXT_V1` line. It selects update mode and identifies
the exact repository root, candidate, saved review, inactive preview, saved
revision, artifact hashes, and trusted base. It contains no review-session
token or private URL. The Agent Skill re-reads those files and rejects a stale
revision, hash, preview relationship, or trusted-base resolution. Copy a fresh
prompt after any saved-review change.

The handoff and `rerun-start` validate the saved authority and trusted base
without requiring old evidence to pass the audit again. A failed verdict
does not make the saved approval unavailable. It still cannot be used for
scoring or completion.

The rest of the prompt directs the skill to rediscover current repository
commands and product-owned evidence collectors rather than embedding stale
collector commands or evidence paths. New surfaces and workflows stay
unresolved for owner review, and missing bindings, unobserved evidence, and
unscored interfaces remain explicit. The raw prompt is collapsed under
**Show rerun prompt** by default. Copying does not expand it; if clipboard
access is denied, the disclosure opens and the selectable prompt receives
focus.

The prompt-driven workflow uses a validated two-phase marker rather than
agent-authored JSON. Before collectors, `review rerun-start --base <ref>
--format json` writes an advisory `in-progress` marker. After every supported
step, the saved review still matches its exact starting revision and SHA-256,
and the owner-intent preservation comparison succeeds, `review
rerun-complete` reruns the advisory evaluator and finalizes the marker as
`completed` or `completed-with-gaps`. The latter acknowledges a valid refresh
while preserving missing mappings, missing bindings, unobserved evidence,
unscored interfaces, unbound catalog entries, and pending patterns as gaps.

For a rerun that refreshes candidate assessment, use the same explicit
candidate, saved review, preview and base with all four commands. Select a
fresh repository-local generated directory at start and reuse it:

1. `review rerun-start --rerun-stage <dir> --format json`
2. `review refresh --rerun-stage <dir> --draft <path> --format json`
3. `review audit --rerun-stage <dir> --format json` with the regenerated evidence
4. `review rerun-complete --rerun-stage <dir> --format json` with the same evidence

The generated candidate, inactive preview and receipt belong to that run
only. Keep the saved selections at their original paths. An identical
refresh can safely retry an interrupted write while the marker is in
progress; altered files, a different stage, or changed saved authority are
rejected. For the app audit to follow this run, include the same stage and
selection in the app launch.

For an Audit that depends on scoped UI-pattern proof, first produce an
inactive bundle with `patterns migrate-semantic-review`. Supply a separate
`--ui-pattern-output-dir`, the selected pattern review, prior pack, current
manifest and the same model bindings used for the evidence draft. Select the
exact submitted `--ui-pattern-evidence-draft`, its
`--ui-pattern-replacement-proposal` and `--ui-pattern-replacement-policy`,
and `--ui-pattern-supplemental-proof` only when applicable. Supply one
`--context-envelope` per successful Browser journey. A recorded choice that
isn't independently pinned, a pending draft, and a copied old staged-gate
result do not confer Audit authority.

Use the resulting `--ui-pattern-bundle` for `review audit` and
`review rerun-complete`, with the same prior review, pack, model bindings,
proof inputs and envelopes, its bound `--journey-report`, and one
`--interface-evidence` report each for Browser UI, Agentic, and API from the
same assessment checkout. The Audit rederives the bundle and reports
prospective replacements separately from verified continuity. Proof can
only account for its verified observation or family scope; the normal
independent approval and advisory-gap rules remain in force otherwise.
To view this run in an integrated Review session, keep the same
`--staged-evidence` inputs and add the scoped Audit bundle and rerun
selections. The selected submitted draft must match the open Evidence
stage; mounting the bundle does not replace that stage's saved choices.

In an integrated `--staged-evidence` session, the review path has two
separate uses. The copy at that path in `--ui-pattern-prior-pack-root`
is the historical pattern review for Evidence and its Audit proof. The
copy in the workspace is the editable UI Patterns review. Both must
belong to the same candidate; the editable copy can advance without
changing the archived proof. If they have the same revision, the bytes
must match. Keep the archived review, submitted decisions, and proof
inputs intact on restart. A missing or changed archive is not replaced
by the editable review. Editing UI Patterns does not refresh the saved
Audit or change which pattern review it assessed.

The default marker path is derived from the exact review path:
`<review-name>.audit-rerun.json`. Start never replaces an existing run. To
start a different run, select an unused repository-local `--rerun-marker`
and a fresh stage; only an exact in-progress retry reuses its marker and
stage. The canonical schema binds the starting and
completed saved-review path, revision, owner-intent digest, and SHA-256, plus
candidate, preview, trusted-base, journey/interface evidence, reviewed
UI-pattern, visual, and canonical-audit identities. A new save, changed hash,
changed evidence input, or incomplete marker returns the banner to **Audit
refresh required**. Infrastructure failure and preservation failure cannot
finalize it. The marker is advisory-only and cannot activate catalog policy or
enforcement.

### Activation

```sh
npx ux-guard review activate \
  --replace-catalog-sha256 <current catalog sha256>
```

Activation refuses unless:

- the review is saved, and the saved preview exactly matches what the saved
  decisions generate;
- the candidate is not stale;
- no blocking issues remain;
- an existing catalog is replaced only with `--replace-catalog-sha256` equal to
  its current hash. The app and `review --format json` show the exact command,
  including the hash.

The catalog path comes from `.uxguard.json`. Before configuration exists, pass
`--catalog <path>`. Activation keeps the existing catalog's `inventory` value, or
uses `partial` for a new catalog, so enforcement does not change. Unresolved
items are reported as unresolved, never as covered. The activation record
references the authoritative saved-review revision and approved-definition
count; it does not manufacture another approval.

## Draft format

The draft is JSON. Unknown fields are rejected, so mistakes are reported
instead of ignored.

`rationale` is durable definition intent. It explains why the use case exists
as a distinct user outcome, where its scope ends, or why its persona, tier, or
effect matters. It should not repeat `goal` or `success`.
`assessmentNotes` is non-authoritative evidence for route visibility,
implementation limitations, transient diagnostics, and editorial discovery
observations. Assessment notes remain visible in review but never enter the
effective definition or catalog.

```json
{
  "kind": "ux-guard-use-case-draft",
  "version": 1,
  "approval": { "status": "unapproved", "activatesCatalog": false },
  "source": { "catalog": "ux/use-cases.yml", "navigation": ["src/nav.tsx"] },
  "outcomes": [{ "id": "manage-records", "title": "Manage records" }],
  "proposals": [
    {
      "id": "export-records",
      "definitionStatus": "proposal",
      "outcome": "manage-records",
      "title": "Export records",
      "persona": "Analyst",
      "tier": "tertiary",
      "effect": "read",
      "goal": "Export the record list.",
      "success": "A file with the visible records downloads.",
      "rationale": "Export is a distinct completion task for people who need a portable record outside the interactive list.",
      "assessmentNotes": [
        "The current export control is reached from the record-list toolbar."
      ],
      "starts": [{ "entry": "route", "route": "/records/export" }],
      "capability": "present"
    }
  ],
  "surfaces": [
    {
      "id": "records",
      "label": "Records",
      "route": "/records",
      "sources": ["src/nav.tsx"],
      "classification": {
        "disposition": "proposed-use-case",
        "useCaseIds": ["export-records"],
        "rationale": "Top-level destination."
      }
    }
  ],
  "workflows": [
    {
      "id": "debug-panel",
      "title": "Developer debug panel",
      "sources": ["src/Debug.tsx"],
      "capability": "not-applicable",
      "classification": { "disposition": "excluded", "rationale": "Developer-only diagnostics." }
    }
  ],
  "questions": [{ "id": "export-scope", "question": "Is export in scope?", "impact": "Changes the tier list." }]
}
```

Fields:

- `source.catalog` is the catalog the assessment targets; `source.navigation`
  lists the navigation sources it read. The draft must not contain
  `repository`, `commit`, or `inputs`; `prepare` computes them.
- `outcomes` group proposals by the user outcome they serve.
- Every discovered definition needs `id` (lowercase words separated by
  hyphens) and `title`. A complete proposal also has `persona`, `tier`
  (`primary`, `secondary`, `tertiary`), `effect` (`read`, `create`, `change`),
  `goal`, and `success`, and declares `"definitionStatus": "proposal"`. If any
  required definition field is not supported by evidence, omit that content
  and declare `"definitionStatus": "draft"`. Prepare and the parser infer the
  same status for older files without the field, but reject an explicit status
  that contradicts completeness. New Agent Skill proposals include
  `narrativeJourneys`; an empty or partial list keeps the proposal a draft.
  `starts` is
  an optional implementation binding whose entries are `{ "nav_id", "route" }`
  for navigation, `{ "entry": "route", "route" }` for a direct application
  route, or `{ "entry": "assistant", "prompt" }`. Direct routes are canonical
  absolute paths: `/` or a path such as `/login`, without a query, fragment,
  traversal segment, encoded separator, repeated slash, or trailing slash.
  They do not count as navigation-surface coverage. A use case without
  `starts` remains valid and appears in the preview with implementation
  coverage marked unknown. Legacy free-text `requirements`, `gaps`, `rationale`, and
  `capability` (`present`,
  `partial`, `absent`, `deployment-dependent`, `not-applicable`, `unknown`)
  are optional. Free-text requirements remain valid compatibility input but
  require a separate interface-intent migration review before they become
  stable, scoped, bound compliance intent.
- Assessment authors should populate every required field supported by
  repository evidence. They must never invent a goal or success statement.
  Add a direct-route binding only when repository routes, workflows, or tests
  show that the route is a true user entry point. Do not turn action labels or
  incidental URLs into starts, and leave an unknown binding absent.
  Each incomplete draft needs a focused question with `useCaseId` and
  `missingFields`, for example:

  ```json
  {
    "id": "archive-record-definition",
    "question": "What evidence-supported Goal should complete “Archive a record”?",
    "impact": "Until answered, archive-record remains an incomplete draft and cannot be approved as proposed.",
    "useCaseId": "archive-record",
    "missingFields": ["goal"]
  }
  ```

  Prepare adds this question deterministically when the author omitted it,
  reports complete proposals separately from incomplete drafts, and warns when
  every discovered definition is incomplete.
- Legacy `owner` metadata is accepted and preserved when it already exists in
  a catalog or candidate, but the review form does not collect or require it.
  Definition approval provenance is the saved review decision. No migration
  removes legacy metadata.
- A surface needs `id`, `label`, and `classification`; `route`, `kind`
  (`destination`, `group`, `subtree`, `hidden`, `other`), and `sources` are
  optional. A workflow needs `id`, `title`, and `classification`; `entry`,
  `capability`, and `sources` are optional.
- `classification.disposition` is `existing-use-case`, `proposed-use-case`,
  `supporting-workflow`, `excluded`, or `unresolved`. A supporting workflow
  must name at least one use case and explain why it supports that use case
  without representing a distinct user goal. Use `unresolved` when ownership
  or scope is unclear; ux-guard keeps it visible rather than counting it as
  covered.
- `sources` and `navigation` are repository-relative files. Each is hashed by
  `prepare` so later edits mark the candidate stale.

## What the app shows

- **Summary**: discovered, mapped, awaiting decision, excluded, and unresolved
  coverage totals; links with **Needs review**, **Approved**, and **Closed**
  use-case counts; every unresolved decision with a link to it;
  blocking issues and warnings; open questions from the assessment.
- **Use cases**: opens to **Needs review**, the owner queue for undecided
  proposals, pending revisions or reconciliation, and decisions still to save.
  **Approved** shows saved approvals and active definitions with no open work.
  **Closed** keeps rejected proposals and originals superseded by a saved merge
  or split, with the reason and links to the destination or parts. **All** makes
  every row searchable together. Surface and workflow exclusions belong to
  Coverage, not proposal rejection. Coverage observations stay in details and
  do not create review work. Active definitions offer **Revise this use case**
  without changing their stable IDs or mappings. Evidence-backed overlap offers explicit
  **Revise existing** and **Keep as distinct proposal** choices. The same view
  also provides draft-first editable definition fields, a leading
  **Complete this draft** path with field links, one approval choice for the
  complete definition currently shown, **Approve completed use case**, reset
  controls, searchable merge targets with movement previews, split controls,
  and the source surfaces and workflows beside the resulting catalog entry.
  Each view shows the number of matching cards. A search that hides the
  current detail selects its first matching card; plural
  searches such as `Sites` and `Blueprints` match their active definitions.
- **Surfaces and workflows**: each item with its route, sources, and the
  assessment's proposal; mark it as covered by use cases, a supporting
  workflow, excluded with a required rationale, or unresolved.
- **Catalog preview**: the exact unified diff against the active catalog, the
  full generated catalog, entries that cannot be included yet and why, and the
  activation steps.

A mapped navigation surface becomes a `starts` entry of its use cases,
including use cases already in the active catalog. Manual direct-route and
assistant bindings remain supported. A direct route describes a route entry
without claiming a navigation mapping; a mapped surface explicitly classified
as `hidden` therefore derives a direct route rather than a navigation id. A
merged proposal contributes its entry points,
legacy requirement text, and gaps to its target. Stable scoped requirements
remain in interface intent. A use case with no manual or derived
entry point stays in the catalog while its implementation coverage is shown as
not delivered or unbound. Rejecting or splitting a proposal leaves anything mapped to it
unresolved until it is remapped. An exclusion without a rationale counts as
unresolved.

Editing an undecided candidate stores `fields` on an `action: "pending"`
decision. Saving preserves those edits without approving them. A complete
source proposal offers one **Approve this use case** choice, which approves the
complete definition currently shown. The existing **Reset to assessment
proposal** control restores the source definition; the same approval choice
then approves that definition. Internally unchanged content remains the
compatible `action: "approve"` representation and changed content remains
`action: "revise"`. Editing or resetting an already approved complete
definition automatically switches between those representations while keeping
the reviewer’s approval choice. Existing saved reviews using either action
continue to load. An incomplete source draft retains its distinct **Approve
completed use case** action once all required fields are present. Stale or
hand-authored approval choices for incomplete definitions are rejected by the
local API.

Merge does not choose a target automatically. Its picker lists active and
reviewed targets, shows complete undecided proposals as unavailable until they
are approved, excludes self/rejected/incomplete targets, and displays title,
id, status, goal or outcome, mapping counts, entry points, and a preview of
mappings, bindings, requirements, gaps, duplicates, and conflicts.

Semantic-overlap detection uses shared surfaces/workflows, entry points,
definition fields, and authoring intent rather than title equality alone.
Uncertain overlap stays reviewable and blocks readiness until the owner chooses
a stable-ID revision or records a distinct boundary. Reconciling an owner-added
definition archives its exact definition and source-review identity in the
saved review, removes the duplicate from the inactive preview, and transfers
only explicit owner-authored changes. Existing mappings, starts, ownership,
and gaps remain unless the approved revision changes them.

## Safety model

- **Distinct artifacts.** The candidate, the review decisions, the preview,
  and the active catalog are separate files. Only `review activate` writes the
  active catalog. For backward-compatible byte stability, the candidate,
  review envelope, and preview marker retain `"status": "unapproved"` as an
  activation boundary. That legacy envelope does not negate authoritative
  per-definition saved Approve decisions.
- **Stale detection.** The review records the candidate's SHA-256, so a review
  saved against another candidate is refused rather than reapplied. If an
  assessed file changes, disappears, or the repository's root commits differ,
  the candidate is stale: the app keeps working, but activation is blocked until
  a fresh candidate is prepared. New commits that leave every assessed file
  unchanged are reported but do not block.
- **Writes.** All paths are repository-relative and refuse traversal, symbolic
  links, and policy destinations. New files are created atomically without
  overwriting. A save replaces the review only when its revision and hash
  still match, so a concurrent save is reported instead of lost; a preview
  that ux-guard did not generate is never overwritten.
- **Trusted policy.** The candidate can propose catalog entries only. It
  cannot change configuration, inventory, baselines, targets, waivers, or
  enforcement, and generated entries pass the same catalog validation as
  `ux-guard check`. Comments in an existing catalog are not preserved by
  activation; the diff shows every removed line.
- **Local only.** The server binds to `127.0.0.1` and serves only its bundled
  page, script, and stylesheet. By default, its port and token are ephemeral.
  With `--session-file`, a private mode-`0600` file reuses the 256-bit token
  and assigned port across controlled restarts. Every API request needs the
  token from the printed link, a loopback `Host`
  header, and a same-origin JSON request. Responses forbid framing, caching,
  sniffing, and external resources. There is no telemetry and no external
  asset. The browser removes the token from its visible hash only after storing
  it for that origin; the original private link remains valid for a cold load.
  Choose **Close review** or press Ctrl+C to stop the server. Closing does not
  delete a persistent session file; delete that file explicitly to rotate the
  link.

Design decisions, schema boundaries, and accepted limits are recorded in
[use-case review design](use-case-review-design.md).

## Accessibility

The app uses native controls with visible labels, a skip link, landmark
regions, the tab pattern with arrow, Home, and End keys, arrow-key navigation
in lists, visible focus, polite live status for every change and save, a
focusable save confirmation, an alert region for errors, and text labels on
every status color. Dirty state is prominent, browser unload and Close warn
before discarding edits, and the clean Save button stays disabled. It follows
the system dark-mode and reduced-motion preferences. Ctrl+S or Cmd+S saves.
