# Component Usage Contracts, Browser Enforcement, and Doctor Audits

`ux-guard` supports executable component usage contracts (`ux-guard-component-contracts` v1),
context-aware static analysis across TSX/JSX and HTML/JS wireframes, framework-independent
browser enforcement, shared wireframe-to-production parity, and transparent `doctor` audits.

All conventions are project-owned policies declared in `ux-guard/component-contracts.json`
(or a path configured under `.uxguard.json` → `contracts.path`), never universal hard-coded
aesthetic opinions.

## Quick start

```sh
# 1. Discover existing component families and propose unapproved candidates
npx ux-guard contracts discover --source-root src --source-root wireframe --output ux-guard/component-contracts.candidate.json

# 2. Validate approved contracts and inspect content digests
npx ux-guard contracts validate --contracts ux-guard/component-contracts.json

# 3. Record legacy debt separately from new regressions (optional incremental rollout)
npx ux-guard contracts baseline --contracts ux-guard/component-contracts.json --output ux-guard/contract-debt.json

# 4. Evaluate source and browser evidence against approved contracts
npx ux-guard contracts evaluate --contracts ux-guard/component-contracts.json --strict

# 5. Compare approved wireframe prototype against production implementation
npx ux-guard contracts parity \
  --contracts ux-guard/component-contracts.json \
  --prototype ux-guard/evidence/prototype-browser.json \
  --production ux-guard/evidence/production-browser.json

# 6. Run full transparency audit (registries, coverage, regressions, empty-audit guard)
npx ux-guard doctor --strict --format json
```

See the [Event Hub browser workflow](../examples/event-hub/README.md) in the source
repository for a runnable React reference, independent wireframe, and snapshot regeneration.

## Executable component usage contracts

Each entry in `components[]` defines machine-verifiable usage rules:

- **Identity & variants**: `id`, `component`, `aliases`, `approvedVariants`, `prohibitedVariants`
- **Semantic intent**: `intents` and `prohibitedIntents` (`navigation`, `return-navigation`,
  `forward-navigation`, `dialog-launch`, `confirmation`, `submission`, `in-form-utility`,
  `destructive-operation`, `status-indicator`, `disclosure`, `selection`, `filtering`,
  `page-management`, `record-action`, `operation`)
- **Semantics & accessibility**: `expectedSemantics` (`elements`, `roles`, `interactive`,
  `requireAccessibleName`)
- **Usage contexts & placement**: `allowedContexts`, `prohibitedContexts`, and `placement`
  (`near`, `within`, `before`, `separateGroupFrom`, `disallowDuplicateInScope`)
- **Props & visual treatment**: `props` (`required`, `prohibited`, `prohibitedStyleOverrides`,
  `prohibitedClasses`) and `visualTreatment` (`disallowFilledBackground`,
  `disallowButtonBorder`, `disallowNavigationChevron`, `allowNavigationChevron`,
  `requireVisualSeparationFrom`, `maxFontWeight`, `minTapTargetPx`)
- **Authorized behavioral checks**: `behavioral` (`safeToTrigger`, `trigger`,
  `expectDialogOpen`, `disallowNavigation`, `expectNavigation`)
- **Governance & lifecycle**: `status` (`proposed`, `approved`, `tolerated-legacy`,
  `deprecated`, `retired`), `enforcement` (`advisory`, `enforced`), `severity`,
  `approval` (with tamper-evident `contentDigest`), `exceptions` (with `expiresOn` and
  `reviewRequired`), `equivalents`, and `deprecationPolicy` (`disallowNewUsages`,
  `allowedLegacyFiles`, `replacementContractId`).

Cross-component policy rules (`rules[]`) support:

- `nav-uses-links`
- `ops-use-buttons`
- `no-native-bypass`
- `status-badge-noninteractive`
- `selection-control-over-toggle-buttons`
- `return-nav-separation`
- `actions-before-long-list`
- `responsive-no-overflow`
- `no-redundant-page-row-action`
- `page-actions-near-heading`
- `record-actions-within-record`

A rule can be limited with `scope.routes` (browser) or `scope.files` (source). An
exception must name at least one of `file`, `route`, `controlId`, or `code`.

### Choosing a contract for a control

`data-ux-contract` always decides. Without it, contracts that share a component
are narrowed by wrapper or alias, `binding.matchProps`, intent, context, and then
variant. If several still fit, only defects that every candidate forbids are
reported as violations; otherwise the control is `ambiguous-contract-binding`
and unresolved.

### Policies

- `unresolvedHandling`: `review` and `warn` report unresolved findings; `fail`
  makes them exit `3`.
- `requireMatchedChecks`: every enforced check must match something, as with
  `--strict`.
- `requireApprovalDigests`: opt in to exact-content approval for every `approved`,
  `enforced` component and policy rule. Each must supply an `approval` record
  with a matching canonical `contentDigest`; a missing or stale digest is a
  schema error. Use `ux-guard contracts validate` to print the digests before
  adding approvals and enabling the policy. Without this opt-in, legacy approvals
  may omit a digest, but any supplied digest still has to match.

## Context-aware static analysis

`@edjbarron/ux-guard/source-analysis` inspects TypeScript/JSX (`.tsx`, `.jsx`, `.ts`, `.js`,
`.mjs`) as well as plain HTML (`.html`, `.htm`) and JavaScript-generated HTML wireframes
(`innerHTML`, `outerHTML`, the HTML argument to `insertAdjacentHTML`, and JSX `__html`).
It can assemble `+` expressions and template literals from primitive literals and
earlier, in-scope `const` initializers. It follows JavaScript's distinction between
numeric addition and string concatenation, parses the resulting HTML once per use,
and points findings to the source of the opening tag. For `+=`, only the authored
right-hand side is analyzed; the existing DOM is not reconstructed.

If a known HTML sink or an HTML template cannot be resolved, the audit reports
`unresolved-generated-html` at the expression. It does not parse the known
pieces as if they were the complete markup. Bounded static evaluation does not
execute calls or template tags, follow imported values, read mutable bindings
or object properties, or reconstruct runtime branches and loops.

Static analysis tracks:

- Imported components, aliased imports, and local wrapper components inheriting default props
- Native controls bypassing registered components (including button-styled anchors)
- Navigation handlers (`href`, `to`, `navigate(...)`, `router.push(...)`, `window.location`)
  versus dialog-launch handlers (`aria-haspopup="dialog"`, `openDialog(...)`, `showModal()`,
  `set*DialogOpen(true)`) and submission/disclosure handlers
- Structural contexts (`page-header`, `section-header`, `record`/`row`/`.map(...)`,
  `table`, `dialog`, `form`, `return-nav`, `forward-nav`)
- Navigation chevrons and prohibited class/style overrides.

**Proven violations vs. unresolved inference**: dynamic variants (`variant={prop}`),
unknown callbacks (`onClick={props.onAction}`), and opaque style/class expressions emit
explicit `unresolved` findings rather than silently passing or falsely failing.

## Framework-independent browser enforcement

`@edjbarron/ux-guard/browser-contracts` evaluates rendered DOM, roles, accessible names,
computed styles, geometry, responsive overflow, and authorized behavior using a
framework-neutral evidence artifact (`ux-guard-browser-contract-evidence` v1).

### Playwright integration

```js
import { readFileSync, writeFileSync } from 'node:fs';
import {
  collectPlaywrightContractEvidence,
  serializeBrowserContractEvidence,
} from '@edjbarron/ux-guard/browser-contracts';
import { parseComponentContracts } from '@edjbarron/ux-guard/component-contracts';

const contracts = parseComponentContracts(
  readFileSync('ux-guard/component-contracts.json', 'utf8'),
);

const evidence = await collectPlaywrightContractEvidence(page, {
  adapter: { id: 'react-production', framework: 'react', target: 'production' },
  route: '/clubs/demo/events',
  role: 'event-manager',
  state: 'populated',
  contracts,
  bindings: contracts.adapters['react-production'].bindings,
  // Behavioral clicks are disabled by default and require explicit safe-fixture opt-in:
  authorizeBehavioralChecks: true,
  safeFixture: true,
});

writeFileSync(
  'ux-guard/evidence/production-browser.json',
  serializeBrowserContractEvidence(evidence),
);
```

**Behavioral safety invariant**: a control is clicked only when all of these hold:
1. the caller passes both `authorizeBehavioralChecks: true` and `safeFixture: true`,
2. its contract is `approved` and sets `behavioral.safeToTrigger: true`,
3. nothing marks it destructive: its intent, its contract's intents, a
   `data-ux-destructive="true"` on it or an ancestor, or a label such as "Delete",
4. it is visible, enabled, and does not submit or reset a form, and
5. a selector identifies exactly that one element.

After each click the collector reloads or returns to the original URL, even if the click
changed only in-page state. Supply `resetPage` to restore your own fixture (including any
client-side state that survives reload) and wait for it to be ready. If reset throws or
the original URL and a readable, closed-dialog state cannot be confirmed, no further
control is clicked. The label check only recognizes English words; mark destructive
controls explicitly and use disposable data.

A different path or hash route counts as navigation. A changed query string or plain fragment
does not.

If a contract defines behavioral expectations without authorized execution, `ux-guard`
reports an `unresolved` finding (`behavioral-check-not-authorized`) rather than passing.

For standalone HTML/CSS/JS wireframes or Node-side DOM fixtures, `collectHtmlContractEvidence`
emits the exact same `ux-guard-browser-contract-evidence` v1 contract. Positions that the
fixture does not supply are marked `synthetic`; checks that need them are unresolved.

### Explicit bindings and annotations

Stable bindings work across frameworks using either:
- explicit DOM attributes (`data-ux-contract`, `data-ux-intent`, `data-ux-context`,
  `data-ux-record`, `data-ux-group`, `data-ux-id`, `data-ux-variant`), or
- adapter-owned CSS selector bindings under `adapters.<name>.bindings[]` in
  `ux-guard/component-contracts.json`. Pass that array as `bindings` when collecting
  evidence. `check` and `doctor` evaluate the recorded binding; they do not
  reapply CSS selectors to saved evidence or to source.

`components[].binding.selector` and `adapters.<name>.bindings[].recordSelector` are
rejected. Use a collector adapter selector for controls and `data-ux-record` on
record containers. `components[].binding.matchProps` still works for source analysis.

## Shared wireframe-to-production contracts

`@edjbarron/ux-guard/prototype-parity` (`ux-guard contracts parity`) exercises the same
component contracts against both a prototype (e.g., HTML/JS wireframe) and production
implementation (e.g., React app) via their respective adapters.

Parity compares logical controls by contract binding and semantic role/intent/placement/
treatment/behavior without requiring pixel-perfect visual identity. Meaningful regressions
(missing controls, `<a href>` turned into `<button>`, quiet links acquiring button borders
or fills, dialog buttons navigating instead of opening dialogs, return navigation merged
with forward navigation, or responsive overflow) fail parity with exit code `1`.

Record ids and record counts are treated as sample data. Controls and screens that exist only in
production are listed under `productionOnly` and do not fail parity. Accepted contract debt is
not a regression. Screens match on route, role, state, and viewport width.

## Design decision preservation and drift

`ux-guard design-rules` now supports:
- optional `references.contracts` linking design rules to executable component contracts,
- optional `criteria[].executableChecks` binding criteria to contract or rule IDs,
- `ux-guard design-rules drift [--evidence <path>] [--as-of YYYY-MM-DD] [--fail-on-drift]` to
  detect stale evidence receipts and expired exceptions after a rule revision is superseded or
  deprecated (`detectSupersededRuleDrift` also accepts baselines and tests), and
- `evaluateScreenDesignRules(...)` to relate supplied source or browser results to
  applicable approved rules.

`executableChecks` entries require `contractId` and/or `ruleId`. Optional
`sourceCheck` and `browserCheck` IDs label that reference for readers; they do not
select a source/browser engine, filter findings, or run independently. For a CI
gate, enable the referenced component contract or policy rule in `contracts`.

## Transparency and CI integration

`ux-guard doctor` reports:
- registries loaded versus present-on-disk-but-inactive (such as unconfigured
  `component-contracts.json` or review-only `ui-pattern-review.json` files),
- approved versus proposed/deprecated components and variants,
- enforced versus advisory rule split,
- route, role, state, and viewport-width evidence coverage,
- rules without executable checks,
- unresolved component identities and dynamic inferences,
- new regressions versus inherited debt and retirement-ready deprecated contracts, and
- zero-match checks and empty audits.

### Deterministic CI exit codes

| Exit code | Meaning |
|---|---|
| `0` | No enforced violations. Without `--strict`, an empty audit also exits `0` with a warning. |
| `1` | Enforced violations, new regressions, prototype-production regressions, or an empty/zero-match audit under `--strict` / `policies.requireMatchedChecks`. |
| `2` | Configuration, schema, digest, path, or execution error. |
| `3` | Unresolved findings remain with `--fail-on-unresolved` or `policies.unresolvedHandling: "fail"`. |

Example CI gate:

```sh
npx ux-guard check --base origin/main --format json
npx ux-guard doctor --base origin/main --strict --format json
npx ux-guard design-rules drift --fail-on-drift
```

With `--base`, the config, contracts, and debt come from the trusted revision, as does the
design-rule registry loaded by `doctor`. Source and browser evidence come from the working
tree. `check` and `doctor` reject `designRules.enforcement: "enforced"`; omit it or use
`"advisory"` and put executable gates in `contracts`.

## Remaining limitations

- **Static inter-procedural dataflow is intentionally bounded**: static analysis resolves
  imports, aliases, local wrappers, `const` values, local handler functions, and conditional
  expressions for JSX within a file. Cross-file prop drilling, dynamic component maps,
  and opaque handler indirection emit
  `unresolved` findings rather than guessing.
- **No bundled browser binary**: consistent with `ux-guard`'s consumer-neutral design,
  Playwright and browser binaries are owned by the consuming repository. Real computed CSS
  layout and interactive behavioral checks require the consumer's Playwright suite to invoke
  `collectPlaywrightContractEvidence`.
- **HTML fixture collector uses lightweight CSS/geometry resolution**:
  `collectHtmlContractEvidence` parses embedded `<style>` rules (tag, id, class, and attribute
  selectors with descendant and child combinators, and width media queries), inline styles,
  and explicit geometry hints (`data-ux-rect` or caller-supplied `geometry`); full CSS
  cascade/flex/grid computation requires Playwright.
- **Annotations are trusted**: `data-ux-intent` and `data-ux-contract` are taken as the author's
  declaration. Behavioral evidence is what tests that claim.
- **Evidence is not tied to a commit**: ux-guard cannot tell whether a browser evidence file was
  collected from the code under review. Collect it in the same CI run.
- **Prototype-to-production matching relies on stable bindings**: when neither explicit
  `data-ux-*` annotations nor adapter selector bindings exist, control pairing falls back to
  semantic roles and normalized accessible names, which can surface `unresolved` entries if
  labels change significantly between prototype and production.
- **Design-rule reporting is advisory**: CI enforcement comes from the component
  contracts and policy rules that actually run. Criteria without an executable
  reference or deterministic case binding appear under `rulesWithoutExecutableChecks`.
