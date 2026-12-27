# Migrating from ux-guard 0.10.0 to 0.11.0

The new capabilities in `0.11.0` are optional and work with existing `0.10.0`
configurations, catalogs, baselines, visual manifests, reviews, and design rules.
Regenerate fresh run evidence when verification requires producer and evaluator
versions to match.

Existing `.uxguard.json` v2 files without `contracts` or `designRules` continue to execute
as before, with one exception: when `--root` is a subdirectory of the Git repository, `--base`
now resolves policy paths from that subdirectory instead of from the repository top level.

## Incremental adoption checklist

### 1. Audit what is actually active today

Run `ux-guard doctor` before changing any policy:

```sh
npx ux-guard doctor
```

`doctor` surfaces registries sitting on disk that are not yet enforced (for example,
`ux-guard/ui-pattern-review.json`, `ux-guard/setup-proposal.json`, or unreferenced
`ux-guard/design-rules.json`), and highlights rules that have no executable checks.

### 2. Discover candidate component contracts

Generate an unapproved starting draft from your existing source (and wireframes, if any):

```sh
npx ux-guard contracts discover \
  --source-root src \
  --output ux-guard/component-contracts.candidate.json
```

Discovered contracts always start as `status: "proposed"` and `enforcement: "advisory"`.
Observed frequency never implies approval.

### 3. Review and approve contracts explicitly

Copy reviewed entries into `ux-guard/component-contracts.json`, tighten `approvedVariants`,
`intents`, `prohibitedIntents`, `allowedContexts`, `visualTreatment`, and `placement`, then
validate and record owner approval digests:

```sh
npx ux-guard contracts validate --contracts ux-guard/component-contracts.json
```

Add `status: "approved"`, `enforcement: "enforced"` (or keep `"advisory"` during rollout),
and `approval: { reviewer, reviewedAt, rationale, contentDigest }`.

For digest-pinned enforcement, run `contracts validate` before opting in, record the
printed digests for every approved, enforced component and policy rule, and set
`policies.requireApprovalDigests: true` in the contract registry. `check`, `doctor`,
and `contracts` then reject missing approval digests and changed content. Existing
registries need not enable this policy to retain their legacy behavior.

### 4. Isolate inherited legacy debt

If existing screens violate a newly approved contract, record a per-file debt baseline so
new regressions fail immediately while legacy debt stays visible and capped:

```sh
npx ux-guard contracts baseline \
  --contracts ux-guard/component-contracts.json \
  --output ux-guard/contract-debt.json
```

For deprecated components, set `status: "deprecated"` and
`deprecationPolicy: { disallowNewUsages: true, allowedLegacyFiles: [...] }` to block new
adoption immediately while tolerating existing legacy files until migration completes.

### 5. Wire into `.uxguard.json` v2

Add optional `contracts` and `designRules` sections to `.uxguard.json` (still `version: 2`):

```json
{
  "version": 2,
  "catalog": { "...": "unchanged from 0.10.0" },
  "patterns": { "...": "unchanged from 0.10.0" },
  "contracts": {
    "path": "ux-guard/component-contracts.json",
    "debt": "ux-guard/contract-debt.json",
    "sourceRoots": ["src"],
    "extensions": [".tsx", ".jsx", ".js", ".html"],
    "browserEvidence": ["ux-guard/evidence/production-browser.json"],
    "enforcement": "enforced"
  },
  "designRules": {
    "path": "ux-guard/design-rules.json",
    "enforcement": "advisory"
  }
}
```

If a config used `designRules.enforcement: "enforced"`, replace it with `"advisory"`
or omit it. It did not activate enforcement and now fails config validation. Use
enforced component contracts or policy rules for CI and reference them from design
criteria using `contractId` or `ruleId`. `sourceCheck` and `browserCheck` can label
those references but cannot stand on their own.

Move `components[].binding.selector` to the browser adapter's `bindings[]` passed
to the collector (or use `data-ux-contract`). Instead of
`adapters.<name>.bindings[].recordSelector`, annotate record containers with
`data-ux-record`. The unsupported selector fields now fail validation.

### 6. Add browser enforcement and prototype parity

Integrate `collectPlaywrightContractEvidence` from `@edjbarron/ux-guard/browser-contracts`
into your existing Playwright harness, and optionally compare wireframe prototypes against
production using `ux-guard contracts parity`.
The [Event Hub example](../examples/event-hub/README.md) shows live collection and
verification in Chromium.

### 7. Track retirement and rule drift

As legacy screens are redesigned:

```sh
# Identify deprecated contracts and debt entries that have reached 0 usages
npx ux-guard contracts retire

# Identify stale evidence or expired exceptions after updating design rules
npx ux-guard design-rules drift --fail-on-drift
```

### 8. Enable strict fail-closed CI checks

Once coverage is established, enforce `ux-guard doctor --strict` in CI so an empty or
misconfigured audit cannot silently pass as green. Add `--base <ref>` on pull requests so a change
cannot relax the policy that judges it.
