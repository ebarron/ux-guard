# Use-case review

`ux-guard review` opens a local app for deciding which user workflows the
repository's use-case catalog should cover. The app helps people review an
assessment; it does not approve, adopt, check in, or enforce anything.
The full declare, audit, guard, and repeat contract is in the
[ratchet model](ratchet-model.md).

```sh
npx ux-guard review
```

Or ask your agent:

> Help me discover and review the important use cases in this repository.
> Populate every required definition field that repository evidence supports.
> If a field cannot be supported, mark the item as an incomplete draft, add a
> focused unresolved question, and never invent a goal. Open ux-guard’s local
> review experience, explain the proposals and drafts in plain language, and
> do not activate policy without my explicit approval.

Other prompts the bundled skill understands:

> Continue my ux-guard use-case review.

> Open the ux-guard review app for this repository.

> Help me resolve the remaining unmapped workflows and exclusions. Do not
> approve or activate anything.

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
   - approve the complete definition currently shown, including edits, with
     one approval choice;
   - complete an incomplete discovery draft and explicitly accept the
     completed use case;
   - reject, merge, or split a proposal, or add a missed use case;
   - map each surface and workflow to use cases, or exclude it with a
     rationale;
   - edit persona, goal, success outcome, tier, effect, rationale, optional
     legacy requirement text, and optional entry points;
   - see unresolved decisions, validation problems, and coverage totals;
   - preview the exact catalog diff.
4. **Save.** Saving writes the decisions to `ux-guard/use-case-review.json` and
   the generated catalog to `ux-guard/use-case-catalog.preview.yml`. Both are
   unapproved. The app shows the saved revision, UTC timestamp, path, and
   unapproved status. Saving can be repeated; reopening the app resumes from
   the saved decisions. Dirty reviews warn before browser unload or Close.
5. **Adopt, separately.** Only after explicit owner approval, the owner runs
   `ux-guard review adopt` in a terminal. The app shows the command but never
   runs it.
6. **Check in and enforce, separately.** Adoption writes only the catalog.
   Checking it in, changing inventory or enforcement, and adopting baselines
   or waivers remain separate decisions.

### Delivery-interface and requirement intent

The catalog review remains backward compatible with legacy free-text
requirements. Those strings do not become scored targets or approved
compliance rules. Prepare a separate non-adopting migration candidate with:

```sh
npx ux-guard interfaces propose \
  --candidate ux/interface-intent.candidate.json \
  --format json
```

The candidate always contains Browser UI, Agentic, and API lanes. Requirements
are optional. A migrated legacy string receives a deterministic candidate ID
but empty interface scope and bindings, requiring explicit review rather than
invented approval. Reviewers may set applicability, priority, requirement
scope, and generic evidence/rule bindings without knowing a route, endpoint,
tool, or prompt. `interfaces inspect` validates the candidate; neither command
adopts it or changes the saved use-case review.

## Commands

| Command | Writes |
| --- | --- |
| `ux-guard review` | Nothing until **Save review**; then the review and preview only |
| `ux-guard review --format json` | Nothing; reports status without starting the app |
| `ux-guard review prepare` | The candidate only, never overwriting |
| `ux-guard review audit --base <ref> --format json\|markdown` | Nothing; assesses the exact saved unapproved preview against trusted policy |
| `ux-guard review adopt` | The active catalog only, after every check passes |

Options:

- `--candidate`, `--review`, `--preview`, and `--draft` select other
  repository-relative paths. They cannot name active configuration, the
  catalog, navigation sources, baselines, journey policy, or visual policy.
- `--port <number>` selects the loopback port; the default is any free port.
- `--no-open` prints the address without opening a browser. The browser is
  also not opened when `CI` is set.

Without a candidate, `ux-guard review` explains what is missing, prints the
agent prompt above, and writes nothing. An explicit `--candidate` path that
does not exist is an error.

### Audit before adoption

`review audit` makes later assessment work usable while decisions are still
pending. It requires a saved review, an on-disk preview that exactly matches
that review, and an explicit trusted base. It evaluates the preview in memory;
it never copies the preview over the active catalog.

The audit reports:

- candidate, review, preview, trusted-base, and evidence provenance;
- complete proposals, incomplete drafts, pending decisions, mapping readiness,
  unbound use cases, and blocking issues;
- active reviewed catalog and unapproved preview as separate states;
- source/control-policy findings from candidate source against trusted policy;
- journey compatibility and coverage, quality, reviewed-target attainment,
  regression, and score-or-not-scored per preview use case;
- independent Browser UI, Agentic, and API results, including optional
  requirement compliance as `compliant`, `noncompliant`, `unknown`, `unbound`,
  or `not-specified`;
- a non-activating guard recommendation and the two remediation paths: fix
  candidate product/source code, or prepare a visible policy/catalog/workflow,
  target, or baseline candidate for separate review.

The working active catalog must still match the trusted base. Catalog changes
belong in the saved unapproved preview; a changed working active catalog is
refused so candidate policy cannot silently replace the judge.

Use `--journey-report <repository-relative-path>` to point at new versioned
runtime evidence without replacing the configured report. Evidence produced by
another ux-guard version, malformed evidence, and missing evidence remain
`incompatible`, `invalid`, or `missing`; none is treated as a pass. JSON and
Markdown are rendering formats for the same source-of-truth contract. Visual
evidence is `not-evaluated` unless an explicitly current manifest is supplied
with `--visual-candidate`; the audit never silently reuses a historical
configured visual candidate.

Schema-compatible local journey evidence can render diagnostic quality,
targets, regression, and scores, but it is labelled `candidate-untrusted`. Its
recommended check-in result stays fail-closed until the consumer's pinned-base
authoritative runner regenerates and classifies the evidence.

The command exits 0 when it renders the audit successfully, even when its
`guard.recommendedExit` is 1, 2, or 3. That guard value is advice only. A consumer
must separately review and activate a pinned trusted-base CI classifier before
it can block check-in.

### Adoption

```sh
npx ux-guard review adopt \
  --reviewer <owner> \
  --reviewed-at 2026-01-31T12:00:00Z \
  --rationale "Reviewed with design and engineering." \
  --replace-catalog-sha256 <current catalog sha256>
```

Adoption refuses unless:

- the review is saved, and the saved preview exactly matches what the saved
  decisions generate;
- the candidate is not stale;
- no blocking issues remain;
- the reviewer, a UTC review time, and a rationale are recorded;
- an existing catalog is replaced only with `--replace-catalog-sha256` equal to
  its current hash. The app and `review --format json` show the exact command,
  including the hash.

The catalog path comes from `.uxguard.json`. Before configuration exists, pass
`--catalog <path>`. Adoption keeps the existing catalog's `inventory` value, or
uses `partial` for a new catalog, so enforcement does not change. Unresolved
items are reported as unresolved, never as covered. The printed adoption
record names the approval; keep it with the change for review.

## Draft format

The draft is JSON. Unknown fields are rejected, so mistakes are reported
instead of ignored.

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
      "rationale": "Export is offered from the record list.",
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
  that contradicts completeness. `starts` is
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
    "impact": "Until answered, archive-record remains an incomplete draft and cannot be accepted as proposed.",
    "useCaseId": "archive-record",
    "missingFields": ["goal"]
  }
  ```

  Prepare adds this question deterministically when the author omitted it,
  reports complete proposals separately from incomplete drafts, and warns when
  every discovered definition is incomplete.
- Legacy `owner` metadata is accepted and preserved when it already exists in
  a catalog or candidate, but the review form does not collect or require it.
  Approval provenance belongs to the separate adoption record. No migration
  removes legacy metadata.
- A surface needs `id`, `label`, and `classification`; `route`, `kind`
  (`destination`, `group`, `subtree`, `hidden`, `other`), and `sources` are
  optional. A workflow needs `id`, `title`, and `classification`; `entry`,
  `capability`, and `sources` are optional.
- `classification.disposition` is `existing-use-case`, `proposed-use-case`,
  `excluded`, or `unresolved`. Use `unresolved` when ownership or scope is
  unclear; ux-guard keeps it visible rather than counting it as covered.
- `sources` and `navigation` are repository-relative files. Each is hashed by
  `prepare` so later edits mark the candidate stale.

## What the app shows

- **Summary**: discovered, mapped, awaiting decision, excluded, and unresolved
  totals; separate complete-proposal, incomplete-draft, and decisions-needed
  progress; every unresolved decision with a link to it;
  blocking issues and warnings; open questions from the assessment.
- **Use cases**: proposals and drafts grouped by outcome with search and
  decision filters, draft-first editable definition fields, a leading
  **Complete this draft** path with field links, one approval choice for the
  complete definition currently shown, **Accept completed use case**, reset
  controls, searchable merge targets with movement previews, split controls,
  and the source surfaces and workflows beside the resulting catalog entry.
- **Surfaces and workflows**: each item with its route, sources, and the
  assessment's proposal; map it to use cases, exclude it with a required
  rationale, or leave it unresolved.
- **Catalog preview**: the exact unified diff against the active catalog, the
  full generated catalog, entries that cannot be included yet and why, and the
  adoption steps.

A mapped navigation surface becomes a `starts` entry of its use cases,
including use cases already in the active catalog. Manual direct-route and
assistant bindings remain supported. A direct route describes a route entry
without claiming a navigation mapping; a mapped surface explicitly classified
as `hidden` therefore derives a direct route rather than a navigation id. A
merged proposal contributes its entry points,
legacy requirement text, and gaps to its target. Stable scoped requirements
remain in interface intent. A use case with no manual or derived
entry point stays in the catalog while its implementation coverage is shown as
unknown. Rejecting or splitting a proposal leaves anything mapped to it
unresolved until it is remapped. An exclusion without a rationale counts as
unresolved.

Editing an undecided candidate stores `fields` on an `action: "pending"`
decision. Saving preserves those edits without accepting them. A complete
source proposal offers one **Approve this use case** choice, which accepts the
complete definition currently shown. The existing **Reset to assessment
proposal** control restores the source definition; the same approval choice
then accepts that definition. Internally unchanged content remains the
compatible `action: "approve"` representation and changed content remains
`action: "revise"`. Editing or resetting an already approved complete
definition automatically switches between those representations while keeping
the reviewer’s approval choice. Existing saved reviews using either action
continue to load. An incomplete source draft retains its distinct **Accept
completed use case** action once all required fields are present. Stale or
hand-authored approval choices for incomplete definitions are rejected by the
local API.

Merge does not choose a target automatically. Its picker lists active and
reviewed targets, shows complete undecided proposals as unavailable until they
are accepted, excludes self/rejected/incomplete targets, and displays title,
id, status, goal or outcome, mapping counts, entry points, and a preview of
mappings, bindings, requirements, gaps, duplicates, and conflicts.

## Safety model

- **Distinct artifacts.** The candidate, the review decisions, the preview,
  and the active catalog are separate files. Only `review adopt` writes the
  active catalog. The candidate and review always record
  `"status": "unapproved"`, and a file claiming approval is rejected.
- **Stale detection.** The review records the candidate's SHA-256, so a review
  saved against another candidate is refused rather than reapplied. If an
  assessed file changes, disappears, or the repository's root commits differ,
  the candidate is stale: the app keeps working, but adoption is blocked until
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
  adoption; the diff shows every removed line.
- **Local only.** The server binds to `127.0.0.1` on an ephemeral port and
  serves only its bundled page, script, and stylesheet. Every API request
  needs the per-session token from the printed link, a loopback `Host`
  header, and a same-origin JSON request. Responses forbid framing, caching,
  sniffing, and external resources. There is no telemetry and no external
  asset. Choose **Close review** or press Ctrl+C to stop the server.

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
