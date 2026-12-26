# Design rules

Design rules make approved, cross-feature UX decisions discoverable without
reconstructing a conversation. A rule says where a convention applies, why
it exists, and what would verify it. Use cases still own user outcomes,
journeys own executable coverage, and the UI-pattern review owns reusable
patterns. Link those records instead of repeating their definitions.

The register is optional. Its default path is `ux-guard/design-rules.json`;
`--rules <path>` selects another repository-relative file. It works before
`.uxguard.json` exists. These commands do not update the Review workspace,
invoke tests, reinterpret existing free text, write files, or change `setup`,
`review`, `check`, `report`, scores, baselines, or enforcement.

## Author and review a decision

Start with one proposed rule. An event-management example:

```json
{
  "kind": "ux-guard-design-rules",
  "version": 1,
  "rules": [{
    "id": "UX-DESIGN-001",
    "revision": 1,
    "state": "proposed",
    "name": "Management action placement",
    "description": "Place each management action near what it manages.",
    "rationale": "Managers should not have to scroll a long schedule to find page controls.",
    "severity": "medium",
    "scope": [{
      "routes": ["/clubs/:slug/events"],
      "interactionTypes": ["management-action", "participation-action"]
    }],
    "references": {
      "patterns": ["ui-pattern.semantic.dense-row-icon-action"],
      "useCases": ["manage-events", "enter-event"]
    },
    "examples": {
      "positive": ["Page-level management actions are in the page header."],
      "negative": ["Item-specific commands are grouped under general administration."]
    },
    "criteria": [{
      "id": "page-action-in-header",
      "expectation": "Show page-wide administrative controls in the page header for authorized managers.",
      "method": "deterministic",
      "cases": [{
        "id": "manager-desktop",
        "context": {
          "route": "/clubs/:slug/events",
          "interactionType": "management-action",
          "roles": ["event-manager"],
          "permissions": ["manage-events"],
          "profile": "desktop-wide"
        },
        "binding": {
          "useCaseId": "manage-events",
          "journeyId": "manage-schedule",
          "variantId": "manager-desktop",
          "assertionId": "page-action-in-header"
        }
      }]
    }, {
      "id": "page-action-discoverable",
      "expectation": "Prefer the trailing side of the header and keep actions discoverable without overwhelming participants.",
      "method": "evidence-review"
    }]
  }]
}
```

In the existing app's tests, add separate named cases for item placement and
correct targeting, restricted controls absent for an authenticated member
without permission, and event entry still available to an eligible manager.
A narrow-layout alternative such as a named header overflow should have its
own approved criterion or profile case, with a matching test. It does not
exempt visibility, targeting, or access. UI visibility is not proof of
backend authorization.

1. Run `ux-guard design-rules validate --format json` and review the exact
   proposed content and digest.
2. To approve, the owner changes `state` to `approved` and adds `approval`
   with `reviewer`, `reviewedAt` (UTC ISO timestamp), `rationale`, and the
   `contentDigest` printed by `validate`. Record that change through the
   project's usual review process. The digest identifies content; it is not
   authentication. No CLI command creates approvals.
3. Keep a proposed next `revision` beside the last approved revision. There
   can be at most one approved revision per ID. On replacement, set the old
   state to `superseded` and add `retirement: { rationale, supersededBy:
   { id, revision } }`. `deprecated` only requires `retirement.rationale`.
   Preserve original approval and content when you retire an approved
   revision. Git tracks decision history; edited content cannot reuse the
   old approval digest.

## Scope, criteria, and references

- Each rule has at least one scope clause; any clause may match. Inside a
  clause, declared predicates must all match. Fields are `routes`, `features`,
  `components`, `interactionTypes`, `profiles`, `states`, `roles` (any assigned role),
  `permissionsAll` (every listed permission), and `permissionsNone` (none of
  those permissions). Use the sole clause `{ "global": true }` for a rule
  that intentionally applies everywhere.
- Routes use literal segments and distinct single-segment `:parameters`.
  `/clubs/:slug/events` includes `/clubs/example/events` but not
  `/clubs/example/events/archive`. Matching is case-sensitive, without
  wildcards or implicit query/trailing-slash normalization. A template query
  can overlap a more specific literal scope without establishing it.
- Querying with incomplete scope returns `needs-context` plus clause reasons.
  An omitted permission set is not the same as `--no-permissions`. Repeat
  `--role` or `--permission` to supply the complete known sets. No rule takes
  precedence over another; inspect all matches.
- Each criterion has an independent `id`, `expectation`, and method
  (`deterministic`, `evidence-review`, or `judgment`). Optional criterion scope
  narrows the parent scope. Declared cases describe finite scenarios rather
  than every possible route parameter, role, and viewport. Each case must
  establish the rule and criterion scope. Severity (`low`, `medium`, `high`, `critical`) is
  optional and advisory, with a criterion override.
- An exception lives on one criterion and names its exact `caseIds`, stable
  `id`, and `rationale`; optional `expiresOn` is an inclusive UTC date
  (`YYYY-MM-DD`). It is approved only with that revision, and cannot overlap
  another exception for that case or waive a sibling criterion. A tested
  alternative layout is a case, not necessarily an exception.
- `references` may also link `journeys` (`useCaseId`, `journeyId`, optional
  `variantId`), `requirements` (`useCaseId`, `requirementId`), and
  `specifications`, `wireframes`, and `screenshots` (repo-relative references
  with optional anchors, or HTTPS links). Core queries return references
  as declared, not independently resolved or approved. Inspect linked
  records through existing catalog and review commands. Published
  specifications that are normative should link an exact revision.

## Agent preflight and verification

```sh
ux-guard design-rules list --format json
ux-guard design-rules show UX-DESIGN-001
ux-guard design-rules applicable --route '/clubs/:slug/events' --format json
ux-guard design-rules applicable --route /clubs/example/events \
  --interaction management-action --profile desktop-wide \
  --role event-manager --permission manage-events
ux-guard design-rules verify --evidence ux-guard/evidence/design-rule-evidence.json --format json
```

`list` shows revision history. `show` prefers the approved revision; use
`--revision <n>` for exact history. `applicable` returns only approved
matches and possible matches by default; `--include-proposed` displays
proposals separately by state. Use `--format json` for versioned output and
machine-readable match reasons, criteria, exceptions, and evidence bindings.
If there is no default registry, discovery reports `not-configured` and
does not create it. A missing explicitly selected file is an input error.

`verify` evaluates the declared cases of approved rules, optionally filtered
with the same context flags. It doesn't run Playwright. Use the existing
test runner and emit named outcomes in the versioned Browser UI
`ux-guard-interface-evidence` report. The package's existing
`createInterfaceEvidenceReport` helper can build that report from product
fixtures. Only emit a finding or pass for a named expectation that actually
executed. Do not write a pass for all expectations merely because a spec was
green, or map a skipped, flaky or infrastructure-failed check to a pass.
Use app-owned tests for placement, accessible roles, permission contexts,
responsive behavior, and preservation of actions.

An evidence binding receipt links that existing report to the rule case
without duplicating its result. For example, from a product-owned reporter
after it has exported a Browser report:

```js
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  createDesignRuleEvidence, designRuleContentDigest, parseDesignRules,
} from '@edjbarron/ux-guard/design-rules';

const registry = parseDesignRules(readFileSync('ux-guard/design-rules.json', 'utf8'));
const rule = registry.rules.find(({ id, state }) => id === 'UX-DESIGN-001' && state === 'approved');
const reportPath = 'ux-guard/evidence/browser.json';
const reportBytes = readFileSync(reportPath);
const receipt = createDesignRuleEvidence({
  reports: [{
    path: reportPath,
    sha256: `sha256:${createHash('sha256').update(reportBytes).digest('hex')}`,
  }],
  cases: [{
    ruleId: rule.id,
    revision: rule.revision,
    contentDigest: designRuleContentDigest(rule),
    criterionId: 'page-action-in-header',
    caseId: 'manager-desktop',
    // Record these from the actual execution fixture and emitted assertion.
    context: {
      route: '/clubs/:slug/events',
      interactionType: 'management-action',
      roles: ['event-manager'],
      permissions: ['manage-events'],
      profile: 'desktop-wide',
    },
    reportPath,
    assertion: {
      useCaseId: 'manage-events',
      journeyId: 'manage-schedule',
      variantId: 'manager-desktop',
      assertionId: 'page-action-in-header',
    },
  }],
});
writeFileSync('ux-guard/evidence/design-rule-evidence.json', JSON.stringify(receipt, null, 2));
```

The example receipt cannot manufacture a pass: the exact tuple must exist in
the bound report, it must be executed, and the case, rule digest, and commit
must agree. Record context from the fixture, not from intended scope or a
test name. One assertion in a report cannot attest different contexts.
Generate reports from a clean checkout and keep generated evidence out of
Git status (for example, in the app's existing ignored evidence directory).
If the checkout or executed build is dirty or cannot be identified, the
result is unverified. Local evidence remains `candidate-untrusted`; passing
does not certify producer honesty or authorize a CI gate.

| Result | Meaning |
|---|---|
| `passed`, `failed` | Current, compatible, executed named assertion outcome. |
| `unverified` | No binding or qualifying execution, or a criterion needs a design review. |
| `stale` | A linked result no longer matches approved content, case context, assertion binding, or application commit. |
| `exempt` | Current matching exception in the approved revision. |
| `not-applicable` | Supplied context definitely excludes the rule, criterion, or case. |

Screenshots, wireframes, and AI observations can inform human judgment but
do not produce a deterministic result. The first release leaves
`evidence-review` and `judgment` criteria unverified unless explicitly
exempt. Use `--as-of <YYYY-MM-DD>` to make the exception-date check
reproducible. Report results per criterion and case; a passed desktop check
does not offset a failed item-target check or missing mobile evidence. Exit
`0` means the advisory report rendered, regardless of findings. Invalid
arguments, malformed artifacts, unsafe paths and hash mismatches exit `2`.

For redesign preservation, keep the capability inventory with the app's
use cases and workflows: preserved, relocated, improved, intentionally
removed (with approval), or not yet assessed. Link the old and new entry
points and evidence; a placement rule is not proof that the underlying
capability remains available.
