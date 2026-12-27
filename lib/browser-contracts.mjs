import { parse } from 'parse5';
import {
  evaluateDeprecationAndDebt,
  policyRuleAppliesToRoute,
  resolveContractException,
  validateComponentContracts,
} from './component-contracts.mjs';
import { canonicalize, sha256 } from './run-contract.mjs';

export const BROWSER_CONTRACT_EVIDENCE_KIND = 'ux-guard-browser-contract-evidence';
export const BROWSER_CONTRACT_EVIDENCE_VERSION = 1;

const CHEVRON_TEXT = /[›→»]/;
const CHEVRON_CLASS = /chevron(?![-_]?(?:down|up|left))|nav-arrow|caret-right/i;
const BUTTON_STYLE_CLASS = /(?:^|[-_])(?:btn|button|filled)(?:$|[-_])|^solid$/i;
const DESTRUCTIVE_LABEL =
  /\b(?:delete|remove|destroy|revoke|purge|erase|wipe|discard|deactivate|terminate)\b/i;
const NAVIGATION_INTENTS = new Set(['navigation', 'return-navigation', 'forward-navigation']);
const OPERATION_INTENTS = new Set([
  'dialog-launch',
  'confirmation',
  'submission',
  'destructive-operation',
  'operation',
  'page-management',
  'record-action',
]);
const SELECTION_ROLES = new Set(['radio', 'radiogroup', 'tab', 'tablist', 'listbox', 'combobox', 'option']);
const CONTROL_ROLES = new Set(['button', 'link', 'status', 'radio', 'radiogroup', 'tab', 'tablist', 'listbox']);
const LANDMARK_LISTS = [
  'headings', 'pageHeaders', 'sectionHeaders', 'records', 'longLists', 'navGroups', 'actionGroups', 'dialogs',
];
// Contexts expressible by evidence that predates ancestry.contexts.
const LEGACY_CONTEXTS = new Set([
  'page-header', 'section-header', 'record', 'table', 'dialog', 'form', 'nav-group', 'return-nav', 'forward-nav',
]);
const NEAR_DISTANCE_PX = 120;
const MIN_NAV_SEPARATION_PX = 16;
const PROBE_TIMEOUT_MS = 5000;

export class BrowserContractError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BrowserContractError';
  }
}

export function parseBrowserContractEvidence(source) {
  if (typeof source !== 'string') fail('browser contract evidence must be JSON text');
  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch {
    fail('browser contract evidence is not valid JSON');
  }
  return validateBrowserContractEvidence(parsed);
}

export function serializeBrowserContractEvidence(evidence) {
  validateBrowserContractEvidence(evidence);
  return `${JSON.stringify(canonicalize(evidence), null, 2)}\n`;
}

export function browserContractEvidenceDigest(evidence) {
  return `sha256:${sha256(serializeBrowserContractEvidence(evidence))}`;
}

export function createBrowserContractEvidence({ adapter, screens, capturedAt = null } = {}) {
  return validateBrowserContractEvidence({
    kind: BROWSER_CONTRACT_EVIDENCE_KIND,
    version: BROWSER_CONTRACT_EVIDENCE_VERSION,
    adapter,
    ...(capturedAt ? { capturedAt } : {}),
    screens,
  });
}

export function validateBrowserContractEvidence(evidence) {
  if (!isRecord(evidence)) fail('browser contract evidence must be an object');
  if (
    evidence.kind !== BROWSER_CONTRACT_EVIDENCE_KIND ||
    evidence.version !== BROWSER_CONTRACT_EVIDENCE_VERSION
  ) {
    fail('unsupported browser contract evidence schema');
  }
  if (!isRecord(evidence.adapter) || typeof evidence.adapter.id !== 'string' || !evidence.adapter.id) {
    fail('browser contract evidence requires adapter.id');
  }
  if (typeof evidence.adapter.framework !== 'string' || !evidence.adapter.framework) {
    fail('browser contract evidence requires adapter.framework');
  }
  if (
    evidence.adapter.target !== undefined &&
    !['prototype', 'production'].includes(evidence.adapter.target)
  ) {
    fail('adapter.target must be prototype or production');
  }
  if (!Array.isArray(evidence.screens)) {
    fail('browser contract evidence requires a screens array');
  }
  for (const [index, screen] of evidence.screens.entries()) {
    const path = `screens[${index}]`;
    if (!isRecord(screen)) fail(`${path} must be an object`);
    if (typeof screen.route !== 'string' || !screen.route) fail(`${path}.route is required`);
    if (!isRecord(screen.viewport) || !Number.isFinite(screen.viewport.width) || screen.viewport.width <= 0) {
      fail(`${path}.viewport.width must be a positive number`);
    }
    if (!Number.isFinite(screen.viewport.height) || screen.viewport.height <= 0) {
      fail(`${path}.viewport.height must be a positive number`);
    }
    if (screen.landmarks !== undefined) {
      if (!isRecord(screen.landmarks)) fail(`${path}.landmarks must be an object`);
      for (const key of LANDMARK_LISTS) {
        const entries = screen.landmarks[key];
        if (entries === undefined) continue;
        if (!Array.isArray(entries)) fail(`${path}.landmarks.${key} must be an array`);
        for (const [index, entry] of entries.entries()) {
          if (!isRecord(entry)) fail(`${path}.landmarks.${key}[${index}] must be an object`);
          validateRect(entry.rect, `${path}.landmarks.${key}[${index}].rect`);
        }
      }
    }
    if (!Array.isArray(screen.controls)) fail(`${path}.controls must be an array`);
    for (const [cIndex, control] of screen.controls.entries()) {
      const cPath = `${path}.controls[${cIndex}]`;
      if (!isRecord(control) || typeof control.id !== 'string' || !control.id) {
        fail(`${cPath}.id is required`);
      }
      if (typeof control.tagName !== 'string' || !control.tagName) {
        fail(`${cPath}.tagName is required`);
      }
      for (const field of ['binding', 'computedStyle', 'ancestry', 'adornments', 'behavioral']) {
        if (control[field] !== undefined && control[field] !== null && !isRecord(control[field])) {
          fail(`${cPath}.${field} must be an object`);
        }
      }
      if (
        control.classes !== undefined &&
        (!Array.isArray(control.classes) || control.classes.some((c) => typeof c !== 'string'))
      ) {
        fail(`${cPath}.classes must be an array of strings`);
      }
      validateRect(control.rect, `${cPath}.rect`);
    }
  }
  return evidence;
}

// Framework-independent Playwright collector. Uses only Playwright's structural
// Page API; ux-guard has no Playwright runtime dependency.
export async function collectPlaywrightContractEvidence(
  page,
  {
    adapter = { id: 'playwright', framework: 'custom', target: 'production' },
    route = null,
    role = 'default',
    state = 'default',
    bindings = [],
    contracts = null,
    authorizeBehavioralChecks = false,
    safeFixture = false,
    settleMs = 500,
    resetPage = null,
    capturedAt = null,
  } = {},
) {
  validatePlaywrightPage(page);
  if (contracts !== null) validateComponentContracts(contracts);

  const resolvedRoute = route ?? extractRouteFromUrl(page.url());
  const snapshot = await page.evaluate(collectDomSnapshotInBrowser, { bindings });
  if (snapshot.invalidSelectors?.length) {
    fail(`invalid binding selector ${snapshot.invalidSelectors.join(', ')}`);
  }
  const viewport = page.viewportSize() ?? snapshot.viewport ?? { width: 1280, height: 800 };
  const controls = (snapshot.controls ?? []).map(normalizeSampledControl);

  // Behavioral checks ONLY run when explicitly authorized in a declared safe
  // fixture. Everything the probes decline to click stays unresolved.
  if (authorizeBehavioralChecks === true && safeFixture === true && contracts !== null) {
    await runBehavioralProbes(page, controls, contracts, { settleMs, resetPage });
  }
  for (const control of controls) {
    delete control.probeSelector;
    delete control.submitsForm;
  }

  const documentScrollWidth = snapshot.documentScrollWidth ?? viewport.width;
  return createBrowserContractEvidence({
    adapter,
    capturedAt,
    screens: [
      {
        route: resolvedRoute,
        role,
        state,
        viewport,
        documentScrollWidth,
        hasHorizontalOverflow: documentScrollWidth > viewport.width,
        landmarks: snapshot.landmarks ?? {},
        controls,
      },
    ],
  });
}

// The browser returns facts; interpretation happens here so that sampled pages
// and parsed HTML fixtures are classified by the same code.
function normalizeSampledControl(sampled) {
  const { ancestorFacts, ...control } = sampled;
  if (ancestorFacts) control.ancestry = deriveAncestry(ancestorFacts);
  control.role = control.role || inferImplicitRole(control.tagName, control.href ?? null, control.type ?? null);
  control.binding = { ...control.binding };
  control.binding.intent ??= inferControlIntent(control);
  control.binding.context ??= inferPrimaryContext(control.ancestry ?? {});
  if (control.computedStyle?.backgroundColor) {
    control.computedStyle = {
      ...control.computedStyle,
      backgroundAlpha: parseCssAlpha(control.computedStyle.backgroundColor),
    };
  }
  return control;
}

function mayProbe(control, contractsById) {
  const contract = contractsById.get(control.binding?.contractId);
  return (
    contract?.status === 'approved' &&
    contract.behavioral?.safeToTrigger === true &&
    !(contract.intents ?? []).includes('destructive-operation') &&
    control.binding.intent !== 'destructive-operation' &&
    control.destructive !== true &&
    !DESTRUCTIVE_LABEL.test(`${control.accessibleName ?? ''} ${control.text ?? ''}`) &&
    control.submitsForm !== true &&
    !['submit', 'reset'].includes(control.type) &&
    control.disabled !== true &&
    isRendered(control) &&
    Boolean(control.probeSelector)
  );
}

async function runBehavioralProbes(page, controls, contracts, { settleMs, resetPage }) {
  if (typeof page.locator !== 'function') return;
  const contractsById = new Map(contracts.components.map((c) => [c.id, c]));
  const initialUrl = page.url();

  for (const control of controls) {
    if (!mayProbe(control, contractsById)) continue;
    // A leftover dialog or a different URL means selectors may now name other
    // controls, and any observation would be attributed to the wrong click.
    if (page.url() !== initialUrl || (await readDialogState(page))?.opened !== false) return;

    const locator = page.locator(control.probeSelector);
    if (typeof locator.count === 'function' && (await locator.count()) !== 1) continue;

    const result = { authorized: true, safeFixture: true, action: 'click', urlBefore: initialUrl };
    const popups = [];
    const onPopup = (popup) => popups.push(popup);
    page.on?.('popup', onPopup);
    try {
      await locator.first().click({ timeout: PROBE_TIMEOUT_MS });
      const dialog = await settleAfterClick(page, initialUrl, settleMs, popups);
      if (!dialog) throw new Error('dialog state could not be read after click');
      const urlAfter = page.url();
      Object.assign(result, {
        navigated: popups.length > 0 || pageIdentity(urlAfter) !== pageIdentity(initialUrl),
        urlAfter,
        dialogOpened: Boolean(dialog.opened),
        dialogTitle: dialog.title ?? null,
      });
    } catch (error) {
      result.error = String(error?.message ?? error).split('\n')[0];
    } finally {
      page.off?.('popup', onPopup);
      for (const popup of popups) await popup.close?.();
    }
    control.behavioral = result;
    if (!(await restorePage(page, initialUrl, resetPage))) return;
  }
}

async function settleAfterClick(page, initialUrl, settleMs, popups) {
  const canWait = typeof page.waitForTimeout === 'function';
  let dialog = await readDialogState(page);
  for (let waited = 0; canWait && waited < settleMs; waited += 50) {
    if (dialog?.opened || popups.length || page.url() !== initialUrl) break;
    await page.waitForTimeout(50);
    dialog = await readDialogState(page);
  }
  if (canWait) {
    // One more tick catches a dialog that opens and is then navigated away from.
    await page.waitForTimeout(50);
    dialog = await readDialogState(page);
  }
  return dialog;
}

async function readDialogState(page) {
  try {
    return await page.evaluate(readOpenDialogInBrowser);
  } catch {
    // Navigation can temporarily destroy the execution context. An unreadable
    // page is not evidence that the fixture is clean or that no dialog opened.
    return null;
  }
}

async function restorePage(page, initialUrl, resetPage) {
  try {
    if (typeof resetPage === 'function') {
      await resetPage(page);
    } else if (page.url() === initialUrl && typeof page.reload === 'function') {
      // Same-URL interactions can alter DOM or application state without a dialog.
      await page.reload();
    } else if (typeof page.goto === 'function') {
      await page.goto(initialUrl);
    } else {
      return false;
    }
    return page.url() === initialUrl && (await readDialogState(page))?.opened === false;
  } catch {
    return false;
  }
}

// Query strings and plain fragments commonly deep-link an in-page dialog, so
// only a different document path (or hash-router path) counts as navigation.
function pageIdentity(urlText) {
  try {
    const url = new URL(urlText);
    return `${url.origin}${url.pathname}${/^#!?\//.test(url.hash) ? url.hash : ''}`;
  } catch {
    return urlText;
  }
}

// Framework-independent HTML/CSS fixture collector using parse5. Produces the
// exact same ux-guard-browser-contract-evidence v1 contract as Playwright so
// standalone HTML/CSS/JS wireframes can be evaluated directly without a browser.
// Rects without an explicit hint are placeholders marked `synthetic`; they are
// never used to prove a geometry violation.
export function collectHtmlContractEvidence(
  html,
  {
    adapter = { id: 'html-wireframe', framework: 'html-wireframe', target: 'prototype' },
    route = '/',
    role = 'default',
    state = 'default',
    viewport = { width: 1280, height: 800 },
    documentScrollWidth = null,
    bindings = [],
    geometry = {},
    behavioral = {},
    capturedAt = null,
  } = {},
) {
  if (typeof html !== 'string') fail('HTML source must be a string');
  for (const binding of bindings) {
    if (binding.selector && splitSelectorList(binding.selector).some((part) => !parseSelector(part))) {
      fail(`unsupported binding selector ${binding.selector} for HTML fixtures`);
    }
  }
  const doc = parse(html);
  const cssRules = extractEmbeddedCssRules(doc, viewport);
  const elementsById = indexElementsById(doc);

  const landmarks = Object.fromEntries(LANDMARK_LISTS.map((key) => [key, []]));
  const controls = [];
  let syntheticY = 24;
  let controlIndex = 0;

  const walk = (node, chain) => {
    let nextChain = chain;

    if (node.tagName) {
      const tag = node.tagName.toLowerCase();
      const uxId = getAttr(node, 'data-ux-id') || getAttr(node, 'id') || null;
      const classes = (getAttr(node, 'class') ?? '').split(/\s+/).filter(Boolean);
      const roleAttr = getAttr(node, 'role') ?? '';
      const contexts = (getAttr(node, 'data-ux-context') ?? '').split(/\s+/).filter(Boolean);
      const recAttr = getAttr(node, 'data-ux-record') ?? getAttr(node, 'data-record-id');
      const groupAttr = getAttr(node, 'data-ux-group');
      const parentTag = node.parentNode?.tagName?.toLowerCase() ?? null;

      const hintedRect =
        ownValue(geometry, uxId) ?? parseDataRect(getAttr(node, 'data-ux-rect'));
      const rectOr = (fallback) => hintedRect ?? { ...fallback, synthetic: true };
      const nodeRect = rectOr({
        x: 16,
        y: syntheticY,
        width: Math.min(viewport.width - 32, 320),
        height: 36,
      });

      const isNav = tag === 'nav' || roleAttr === 'navigation';
      const isRecordNode =
        recAttr !== null ||
        contexts.includes('record') ||
        contexts.includes('row') ||
        (tag === 'tr' && !['thead', 'tfoot'].includes(parentTag));
      const fact = {
        tag,
        role: roleAttr,
        classes,
        contexts,
        label: getAttr(node, 'aria-label') ?? '',
        recordId: isRecordNode ? recAttr || uxId || `record-${landmarks.records.length + 1}` : null,
        navGroupId: isNav ? groupAttr || uxId || `nav-${landmarks.navGroups.length + 1}` : null,
        groupId: groupAttr || null,
      };
      nextChain = [...chain, fact];
      const outer = deriveAncestry(chain);
      const ancestry = deriveAncestry(nextChain);

      if (/^h[1-6]$/.test(tag)) {
        landmarks.headings.push({ level: Number(tag[1]), text: extractText(node), rect: nodeRect });
        syntheticY += 44;
      }
      if (ancestry.inPageHeader && !outer.inPageHeader) {
        landmarks.pageHeaders.push({ id: uxId ?? `page-header-${landmarks.pageHeaders.length + 1}`, rect: nodeRect });
      }
      if (ancestry.inSectionHeader && !outer.inSectionHeader) {
        landmarks.sectionHeaders.push({
          id: uxId ?? `section-header-${landmarks.sectionHeaders.length + 1}`,
          rect: nodeRect,
        });
      }
      if (isRecordNode) landmarks.records.push({ id: fact.recordId, rect: nodeRect });

      const isTable = tag === 'table';
      const isList = tag === 'ul' || tag === 'ol' || contexts.includes('long-list');
      if (isTable || (isList && !ancestry.inNav)) {
        const itemCount = countDescendants(node, (n) => {
          const childTag = n.tagName?.toLowerCase();
          if (isTable) return childTag === 'tr' && n.parentNode?.tagName !== 'thead';
          return childTag === 'li' || (childTag && getAttr(n, 'data-ux-record') !== null);
        });
        if (itemCount > 0) {
          landmarks.longLists.push({
            id: uxId ?? `${isTable ? 'table' : 'list'}-${landmarks.longLists.length + 1}`,
            kind: isTable ? 'table' : 'list',
            itemCount,
            rect: rectOr({ x: 16, y: syntheticY, width: viewport.width - 32, height: itemCount * 44 }),
          });
        }
      }
      if (tag === 'dialog' || roleAttr === 'dialog') {
        landmarks.dialogs.push({ id: uxId ?? `dialog-${landmarks.dialogs.length + 1}`, open: getAttr(node, 'open') !== null });
      }
      if (isNav) {
        landmarks.navGroups.push({
          id: fact.navGroupId,
          kind: ancestry.navKind,
          label: getAttr(node, 'aria-label'),
          rect: nodeRect,
        });
      }
      if (groupAttr && !ancestry.inNav) {
        landmarks.actionGroups.push({
          id: groupAttr,
          rect: nodeRect,
          inRecord: ancestry.inRecord,
          inDialog: ancestry.inDialog,
        });
      }

      const explicitContract = getAttr(node, 'data-ux-contract') || null;
      const explicitIntent = getAttr(node, 'data-ux-intent') || null;
      const binding = bindings.find(
        (b) =>
          b.selector &&
          (!explicitContract || b.contractId === explicitContract) &&
          matchesSelector(b.selector, node),
      );
      const type = getAttr(node, 'type');
      const isControl =
        (['button', 'a', 'input', 'select', 'textarea'].includes(tag) && type !== 'hidden') ||
        Boolean(explicitContract) ||
        Boolean(explicitIntent) ||
        Boolean(binding) ||
        CONTROL_ROLES.has(roleAttr);

      if (isControl) {
        controlIndex += 1;
        const controlId = uxId ?? `${tag}-${controlIndex}`;
        const text = extractText(node);
        const href = getAttr(node, 'href');
        const tabIndex = getAttr(node, 'tabindex');
        const probe = ownValue(behavioral, controlId);
        const control = {
          id: controlId,
          tagName: tag,
          role: roleAttr || inferImplicitRole(tag, href, type),
          accessibleName: resolveHtmlAccessibleName(node, tag, text, elementsById),
          text,
          href,
          type,
          variant: getAttr(node, 'data-ux-variant') || getAttr(node, 'data-variant') || binding?.variant || null,
          disabled: getAttr(node, 'disabled') !== null || getAttr(node, 'aria-disabled') === 'true',
          ariaExpanded: getAttr(node, 'aria-expanded'),
          ariaHaspopup: getAttr(node, 'aria-haspopup'),
          ariaCurrent: getAttr(node, 'aria-current'),
          tabIndex: tabIndex !== null ? Number(tabIndex) : defaultTabIndex(tag, href),
          classes,
          adornments: {
            hasNavChevron:
              CHEVRON_TEXT.test(text) ||
              getAttr(node, 'data-ux-adornment') === 'nav-chevron' ||
              classes.some((c) => CHEVRON_CLASS.test(c)) ||
              hasChevronChild(node),
          },
          computedStyle: resolveHtmlComputedStyle(tag, node, cssRules),
          rect:
            ownValue(geometry, controlId) ??
            rectOr({
              x: 24,
              y: syntheticY,
              width: Math.max(88, Math.min(220, (text.length + 4) * 8)),
              height: 36,
            }),
          ancestry,
          ...(probe ? { behavioral: probe } : {}),
        };
        control.binding = {
          contractId: explicitContract ?? binding?.contractId ?? null,
          intent: explicitIntent ?? binding?.intent ?? inferControlIntent(control),
          context: contexts[0] ?? binding?.context ?? inferPrimaryContext(ancestry),
          recordId: ancestry.recordId,
          bindingMethod: explicitContract
            ? 'explicit-annotation'
            : binding
              ? 'adapter-selector'
              : 'semantic-role',
        };
        controls.push(control);
        syntheticY += 44;
      }
    }

    for (const child of node.childNodes ?? []) walk(child, nextChain);
  };

  walk(doc, []);

  const maxRight = controls.reduce((max, c) => {
    const rect = measuredRect(c);
    return rect ? Math.max(max, rect.x + rect.width) : max;
  }, viewport.width);
  const scrollWidth = documentScrollWidth ?? Math.ceil(maxRight);

  return createBrowserContractEvidence({
    adapter,
    capturedAt,
    screens: [
      {
        route,
        role,
        state,
        viewport,
        documentScrollWidth: scrollWidth,
        hasHorizontalOverflow: scrollWidth > viewport.width,
        landmarks,
        controls,
      },
    ],
  });
}

export function evaluateBrowserContracts(contracts, evidenceList, { debt = null, asOf } = {}) {
  validateComponentContracts(contracts);
  const evidences = Array.isArray(evidenceList) ? evidenceList : [evidenceList];
  for (const ev of evidences) validateBrowserContractEvidence(ev);

  const rawFindings = [];
  const unresolved = [];
  const exempt = [];
  const compliant = [];
  const matchedContractIds = new Set();
  const matchedRuleIds = new Set();
  const coverage = [];

  const contractById = new Map(contracts.components.map((c) => [c.id, c]));
  const activeRules = (contracts.rules ?? []).filter(
    (r) => r.status !== 'proposed' && r.status !== 'retired',
  );
  const longListMinItems = contracts.policies?.longListMinItems ?? 8;

  for (const evidence of evidences) {
    for (const screen of evidence.screens) {
      coverage.push({
        adapterId: evidence.adapter.id,
        framework: evidence.adapter.framework,
        target: evidence.adapter.target ?? null,
        route: screen.route,
        role: screen.role ?? 'default',
        state: screen.state ?? 'default',
        viewportWidth: screen.viewport.width,
        viewportHeight: screen.viewport.height,
        controlCount: screen.controls.length,
      });

      for (const control of screen.controls) {
        const contractId = control.binding?.contractId;
        if (!contractId) continue;
        const contract = contractById.get(contractId);
        const location = {
          route: screen.route,
          viewportWidth: screen.viewport.width,
          controlId: control.id,
        };
        if (!contract) {
          rawFindings.push({
            status: 'violation',
            certainty: 'proven',
            severity: 'high',
            enforcement: contracts.policies?.defaultEnforcement ?? 'enforced',
            contractId,
            code: 'unknown-contract-binding',
            ...location,
            message: `${screen.route} (${screen.viewport.width}px): control "${control.id}" binds unknown contract "${contractId}"`,
          });
          continue;
        }
        if (contract.status === 'proposed') {
          unresolved.push({
            status: 'unresolved',
            certainty: 'unresolved',
            severity: contract.severity ?? 'medium',
            enforcement: 'advisory',
            contractId,
            code: 'contract-not-approved',
            ...location,
            reason: 'contract-is-proposed',
            message: `${screen.route}: control "${control.id}" binds proposed contract "${contractId}"; approve it before it can be enforced`,
          });
          continue;
        }

        matchedContractIds.add(contract.id);
        const severity = contract.severity ?? 'medium';
        const enforcement = contract.enforcement;
        let hadIssue = false;
        const issue = (code, message) => {
          hadIssue = true;
          recordBrowserIssue({
            contract, screen, control, code, message, severity, enforcement, asOf, rawFindings, exempt,
          });
        };
        const unsure = (code, reason, message) => {
          hadIssue = true;
          unresolved.push({
            status: 'unresolved',
            certainty: 'unresolved',
            severity,
            enforcement,
            contractId: contract.id,
            code,
            ...location,
            reason,
            message,
          });
        };

        evaluateControlContract({ contract, screen, control, longListMinItems, issue, unsure });

        if (!hadIssue) {
          compliant.push({
            contractId: contract.id,
            controlId: control.id,
            route: screen.route,
            viewportWidth: screen.viewport.width,
          });
        }
      }

      evaluateBrowserPolicyRules(
        activeRules.filter((rule) => policyRuleAppliesToRoute(rule, screen.route)),
        screen,
        { longListMinItems, asOf, rawFindings, exempt, unresolved, matchedRuleIds },
      );
    }
  }

  const evaluatedRoutes = new Set(coverage.map((c) => c.route));
  const debtResult = evaluateDeprecationAndDebt(contracts, rawFindings, debt, asOf);
  const unmatchedContracts = contracts.components
    .filter((c) => c.status !== 'proposed' && c.status !== 'retired' && !matchedContractIds.has(c.id))
    .map((c) => c.id)
    .sort();
  const unmatchedRules = activeRules
    .filter((r) => !matchedRuleIds.has(r.id))
    .map((r) => r.id)
    .sort();

  return {
    version: BROWSER_CONTRACT_EVIDENCE_VERSION,
    screensEvaluated: coverage.length,
    coverage,
    findings: debtResult.findings,
    newRegressions: debtResult.newRegressions,
    inheritedDebt: debtResult.inheritedDebt,
    expiredDebt: debtResult.expiredDebt,
    // Source-file debt, and routes this evidence never visited, are not fixed.
    staleDebt: debtResult.staleDebt.filter((entry) => evaluatedRoutes.has(entry.location)),
    unresolved,
    exempt,
    compliant,
    matchedContracts: [...matchedContractIds].sort(),
    unmatchedContracts,
    matchedRules: [...matchedRuleIds].sort(),
    unmatchedRules,
  };
}

function evaluateControlContract({ contract, screen, control, longListMinItems, issue, unsure }) {
  const at = screen.route;
  const label = control.accessibleName ?? control.id;
  const rendered = isRendered(control);

  if (contract.status === 'retired') {
    issue('retired-component-usage', `${at}: "${label}" still uses retired contract "${contract.id}"`);
    return;
  }

  // Variants
  if (control.variant) {
    const prohibited = matchBrowserVariant(contract.prohibitedVariants, control.variant);
    const approved = matchBrowserVariant(contract.approvedVariants, control.variant);
    if (prohibited === 'match') {
      issue('prohibited-variant', `${at}: control "${control.id}" uses prohibited variant "${control.variant}"`);
    } else if (prohibited === 'partial' || approved === 'partial') {
      unsure(
        'unresolved-variant-props',
        'variant-props-not-observable',
        `${at}: control "${control.id}" variant "${control.variant}" depends on props that browser evidence does not expose`,
      );
    } else if (contract.approvedVariants?.length && approved === 'none') {
      issue('unapproved-variant', `${at}: control "${control.id}" uses unapproved variant "${control.variant}"`);
    }
  }

  // Semantic element, role, interactivity, and accessible name
  const sem = contract.expectedSemantics ?? {};
  if (sem.elements?.length && !sem.elements.includes(control.tagName)) {
    issue('wrong-semantic-element', `${at}: "${label}" rendered as <${control.tagName}> instead of expected [${sem.elements.join(', ')}]`);
  }
  if (sem.roles?.length && control.role !== undefined && !sem.roles.includes(control.role)) {
    issue('wrong-semantic-role', `${at}: "${label}" has role "${control.role ?? 'none'}" instead of expected [${sem.roles.join(', ')}]`);
  }
  if (sem.interactive === false && isBrowserControlInteractive(control)) {
    issue('noninteractive-made-interactive', `${at}: "${label}" must be noninteractive`);
  }
  if (sem.interactive === true && !control.disabled && !isBrowserControlInteractive(control)) {
    issue('interactive-control-not-operable', `${at}: "${label}" must be interactive but is not focusable or operable`);
  }
  if (sem.requireAccessibleName === true && !control.accessibleName) {
    issue('missing-accessible-name', `${at}: control "${control.id}" lacks an accessible name`);
  }

  // Usage context
  const observed = collectObservedBrowserContexts(control);
  for (const ctx of observed) {
    if (contract.prohibitedContexts?.includes(ctx)) {
      issue('prohibited-context', `${at}: "${label}" appears in prohibited context "${ctx}"`);
    }
  }
  if (contract.allowedContexts?.length && !observed.some((ctx) => contract.allowedContexts.includes(ctx))) {
    const conclusive =
      Array.isArray(control.ancestry?.contexts) ||
      (observed.length > 0 && contract.allowedContexts.every((ctx) => LEGACY_CONTEXTS.has(ctx)));
    if (conclusive) {
      issue('disallowed-context', `${at}: "${label}" appears in [${observed.join(', ') || 'no recognized context'}], allowed: [${contract.allowedContexts.join(', ')}]`);
    } else {
      unsure('unresolved-usage-context', 'context-evidence-incomplete', `${at}: evidence for "${label}" does not record whether it is in [${contract.allowedContexts.join(', ')}]`);
    }
  }

  // Visual treatment
  const vt = contract.visualTreatment ?? {};
  const style = control.computedStyle ?? {};
  if (vt.disallowNavigationChevron && control.adornments?.hasNavChevron) {
    issue('prohibited-nav-chevron', `${at}: "${label}" must not display a navigation chevron`);
  }
  if (rendered) {
    if (vt.disallowFilledBackground) {
      if (hasFilledBackground(style, control.classes)) {
        issue('unexpected-filled-background', `${at}: "${label}" acquired a filled background (${style.backgroundColor ?? 'styled'})`);
      } else if (style.backgroundAlpha === null) {
        unsure('unresolved-computed-style', 'background-not-resolvable', `${at}: background of "${label}" (${style.backgroundColor}) could not be resolved`);
      }
    }
    if (vt.disallowButtonBorder && hasVisibleBorder(style, control.classes)) {
      issue('unexpected-button-border', `${at}: "${label}" acquired a button border (${style.borderWidth ?? 'bordered'})`);
    }
    if (vt.maxFontWeight && Number(style.fontWeight) > vt.maxFontWeight) {
      issue('excessive-visual-prominence', `${at}: "${label}" fontWeight ${style.fontWeight} exceeds max ${vt.maxFontWeight}`);
    }
    const rect = measuredRect(control);
    if (vt.minTapTargetPx) {
      if (!rect) {
        unsure('unresolved-geometry', 'geometry-not-measured', `${at}: tap target of "${label}" was not measured`);
      } else if (rect.width < vt.minTapTargetPx || rect.height < vt.minTapTargetPx) {
        issue('tap-target-too-small', `${at}: "${label}" (${rect.width}x${rect.height}px) is smaller than ${vt.minTapTargetPx}px`);
      }
    }
    for (const other of controlsInContexts(screen, control, vt.requireVisualSeparationFrom)) {
      if (lacksVisualSeparation(control, other, MIN_NAV_SEPARATION_PX)) {
        issue('insufficient-visual-separation', `${at}: "${label}" is not visually separated from "${other.accessibleName ?? other.id}"`);
      }
    }
    evaluatePlacement({ contract, screen, control, observed, longListMinItems, label, issue, unsure });
  }

  // Behavior is proven only by an authorized safe-fixture execution.
  const expected = contract.behavioral;
  if (expected && (expected.expectDialogOpen || expected.disallowNavigation || expected.expectNavigation)) {
    const beh = control.behavioral;
    if (!beh || beh.authorized !== true || beh.safeFixture !== true) {
      unsure('behavioral-check-not-authorized', 'behavioral-evidence-missing-or-unauthorized', `${at}: behavioral contract for "${label}" requires an authorized safe-fixture execution`);
    } else if (beh.error) {
      unsure('behavioral-check-failed', 'behavioral-probe-error', `${at}: behavioral probe for "${label}" could not complete (${beh.error})`);
    } else {
      if (expected.disallowNavigation && beh.navigated) {
        issue('dialog-button-navigated', `${at}: "${label}" navigated (${beh.urlBefore} -> ${beh.urlAfter}) instead of staying in place`);
      }
      if (expected.expectDialogOpen && !beh.dialogOpened) {
        issue('dialog-did-not-open', `${at}: "${label}" did not open a dialog on click`);
      }
      if (expected.expectNavigation && !beh.navigated) {
        issue('expected-navigation-did-not-occur', `${at}: "${label}" did not navigate on click`);
      }
    }
  }
}

function evaluatePlacement({ contract, screen, control, observed, longListMinItems, label, issue, unsure }) {
  const pl = contract.placement;
  if (!pl) return;
  const at = screen.route;
  const unmeasured = (what) =>
    unsure('unresolved-geometry', 'geometry-not-measured', `${at}: position of "${label}" relative to ${what} was not measured`);

  if (pl.within === 'record' || pl.within === 'row') {
    if (!isWithinRecord(screen, control)) {
      issue('record-action-outside-record', `${at}: record action "${label}" is not contained within its corresponding record`);
    }
  } else if (pl.within && !observed.includes(pl.within)) {
    if (Array.isArray(control.ancestry?.contexts) || LEGACY_CONTEXTS.has(pl.within)) {
      issue('placement-outside-required-context', `${at}: "${label}" must be placed within ${pl.within}`);
    } else {
      unsure('unresolved-usage-context', 'context-evidence-incomplete', `${at}: evidence for "${label}" does not record whether it is within ${pl.within}`);
    }
  }

  if (pl.near === 'page-heading') {
    const near = isNearPageHeading(screen, control);
    if (near === null) unmeasured('the page heading');
    else if (!near) {
      issue('page-action-away-from-heading', `${at}: page-wide action "${label}" is not near the page heading`);
    }
  } else if (pl.near) {
    const near = isNearTarget(screen, control, observed, pl.near);
    if (near === null) unmeasured(pl.near);
    else if (!near) issue('placement-away-from-target', `${at}: "${label}" is not near ${pl.near}`);
  }

  if (pl.before) {
    const longList = findLongList(screen, longListMinItems, pl.before === 'data-table' ? 'table' : null);
    if (longList) {
      const rect = measuredRect(control);
      const listRect = measuredRect(longList);
      if (!rect || !listRect) unmeasured(`${pl.before} "${longList.id}"`);
      else if (rect.y >= listRect.y) {
        issue('action-after-long-list', `${at}: action "${label}" appears at y=${rect.y}, after long list at y=${listRect.y}`);
      }
    }
  }

  const group = groupKey(control);
  for (const other of controlsInContexts(screen, control, pl.separateGroupFrom)) {
    if (group && group === groupKey(other)) {
      issue('group-not-separated', `${at}: "${label}" shares group "${group}" with "${other.accessibleName ?? other.id}"`);
      break;
    }
  }

  if (pl.disallowDuplicateInScope === 'record-vs-page' && control.ancestry?.inRecord) {
    const name = normalizeLabel(control.accessibleName);
    const duplicate =
      name &&
      screen.controls.find(
        (c) => isPageHeaderOperation(c) && normalizeLabel(c.accessibleName) === name,
      );
    if (duplicate) {
      issue('duplicate-page-and-record-action', `${at}: record action "${label}" is duplicated by page-header control "${duplicate.id}"`);
    }
  }
}

function evaluateBrowserPolicyRules(
  rules,
  screen,
  { longListMinItems, asOf, rawFindings, exempt, unresolved, matchedRuleIds },
) {
  const at = screen.route;
  const width = screen.viewport.width;
  const rendered = screen.controls.filter(isRendered);

  for (const rule of rules) {
    const enforcement = rule.enforcement;
    const severity = rule.severity ?? 'medium';
    const matched = () => matchedRuleIds.add(rule.id);
    const issue = (control, code, message) =>
      recordBrowserRuleIssue({ rule, screen, control, code, message, severity, enforcement, asOf, rawFindings, exempt });
    const unsure = (control, message) =>
      unresolved.push({
        status: 'unresolved',
        certainty: 'unresolved',
        severity,
        enforcement,
        ruleId: rule.id,
        code: 'unresolved-geometry',
        route: at,
        viewportWidth: width,
        controlId: control.id,
        reason: 'geometry-not-measured',
        message,
      });
    const nameOf = (control) => control.accessibleName ?? control.id;

    if (rule.kind === 'nav-uses-links') {
      for (const control of screen.controls) {
        if (!NAVIGATION_INTENTS.has(control.binding?.intent) || control.tagName === 'nav') continue;
        matched();
        if (control.role === 'link') continue;
        if (control.tagName !== 'a') {
          issue(control, 'nav-must-use-link', `${at}: navigation control "${nameOf(control)}" rendered as <${control.tagName}> instead of <a>`);
        } else if (control.href === null) {
          issue(control, 'nav-must-use-link', `${at}: navigation control "${nameOf(control)}" is an <a> without href, not a native link`);
        }
      }
    } else if (rule.kind === 'ops-use-buttons') {
      for (const control of screen.controls) {
        if (!OPERATION_INTENTS.has(control.binding?.intent)) continue;
        matched();
        if (control.role !== 'button' && (control.tagName === 'a' || control.role === 'link')) {
          issue(control, 'operation-must-use-button', `${at}: operation "${nameOf(control)}" rendered as link instead of button`);
        } else if (['div', 'span'].includes(control.tagName) && !control.role) {
          issue(control, 'operation-must-use-button', `${at}: operation "${nameOf(control)}" rendered as <${control.tagName}> instead of button`);
        }
      }
    } else if (rule.kind === 'status-badge-noninteractive') {
      for (const control of screen.controls) {
        if (control.binding?.intent !== 'status-indicator' && control.role !== 'status') continue;
        matched();
        if (isBrowserControlInteractive(control)) {
          issue(control, 'interactive-status-badge', `${at}: status badge "${nameOf(control)}" must be noninteractive`);
        }
      }
    } else if (rule.kind === 'return-nav-separation') {
      const returning = rendered.filter((c) => navDirection(c) === 'return-navigation');
      const forward = rendered.filter((c) => navDirection(c) === 'forward-navigation');
      if (!returning.length || !forward.length) continue;
      matched();
      const minSeparation = rule.params?.minSeparationPx ?? MIN_NAV_SEPARATION_PX;
      for (const ret of returning) {
        const group = ret.ancestry?.navGroupId;
        if (group && forward.some((c) => c.ancestry?.navGroupId === group)) {
          issue(ret, 'return-nav-mixed-with-forward-nav', `${at} (${width}px): return link "${nameOf(ret)}" shares navigation group "${group}" with forward navigation`);
        }
        for (const fwd of forward) {
          const a = measuredRect(ret);
          const b = measuredRect(fwd);
          if (a && b && rectsOverlap(a, b)) {
            issue(ret, 'return-nav-overlaps-forward-nav', `${at} (${width}px): return link "${nameOf(ret)}" overlaps forward link "${nameOf(fwd)}"`);
          } else if (lacksVisualSeparation(ret, fwd, minSeparation)) {
            issue(ret, 'return-nav-not-visually-distinct', `${at} (${width}px): return link "${nameOf(ret)}" is styled identically to and within ${minSeparation}px of forward link "${nameOf(fwd)}"`);
          }
        }
      }
    } else if (rule.kind === 'actions-before-long-list') {
      const longList = findLongList(screen, rule.params?.minItems ?? longListMinItems);
      // Groups inside a record or dialog are not page-level action groups.
      const groups = (screen.landmarks?.actionGroups ?? []).filter((g) => !g.inRecord && !g.inDialog);
      if (!longList || !groups.length) continue;
      matched();
      const listRect = measuredRect(longList);
      for (const group of groups) {
        const rect = measuredRect(group);
        if (!rect || !listRect) {
          unsure(group, `${at}: position of action group "${group.id}" relative to "${longList.id}" was not measured`);
        } else if (rect.y >= listRect.y) {
          issue(group, 'action-group-after-long-list', `${at}: action group "${group.id}" (y=${rect.y}) appears after long list "${longList.id}" (y=${listRect.y}, ${longList.itemCount} items)`);
        }
      }
    } else if (rule.kind === 'responsive-no-overflow') {
      matched();
      if (screenOverflows(screen)) {
        issue({ id: `viewport-${width}` }, 'responsive-horizontal-overflow', `${at} (${width}px): horizontal overflow detected (scrollWidth=${screen.documentScrollWidth} > viewport=${width})`);
      }
      for (const control of rendered) {
        const rect = measuredRect(control);
        // Scrollable regions are reachable, and content parked wholly off the
        // left edge (skip links, closed drawers) is hidden rather than clipped.
        if (!rect || rect.width <= 1 || control.inScrollContainer || rect.x + rect.width <= 0) continue;
        if (rect.x < -1 || rect.x + rect.width > width + 1) {
          issue(control, 'control-clipped-outside-viewport', `${at} (${width}px): control "${nameOf(control)}" extends outside viewport (${rect.x}..${rect.x + rect.width})`);
        }
      }
    } else if (rule.kind === 'no-redundant-page-row-action') {
      const pageActions = screen.controls.filter(isPageHeaderOperation);
      const rowActions = screen.controls.filter((c) => c.ancestry?.inRecord && !isLink(c));
      if (!pageActions.length || !rowActions.length) continue;
      matched();
      const rowLabels = new Set(rowActions.map((c) => normalizeLabel(c.accessibleName)).filter(Boolean));
      for (const action of pageActions) {
        if (rowLabels.has(normalizeLabel(action.accessibleName))) {
          issue(action, 'redundant-page-row-action', `${at}: page-header operation "${action.accessibleName}" duplicates an operation already scoped to individual rows`);
        }
      }
    } else if (rule.kind === 'selection-control-over-toggle-buttons') {
      for (const control of screen.controls) {
        if (control.binding?.intent !== 'selection') continue;
        matched();
        if (!SELECTION_ROLES.has(control.role) && (control.tagName === 'button' || control.role === 'button')) {
          issue(control, 'alternating-button-for-selection', `${at}: persistent choice "${nameOf(control)}" uses a plain action button instead of a selection control`);
        }
      }
    } else if (rule.kind === 'page-actions-near-heading') {
      for (const control of rendered) {
        if (control.binding?.intent !== 'page-management') continue;
        matched();
        const near = isNearPageHeading(screen, control);
        if (near === null) unsure(control, `${at}: position of "${nameOf(control)}" relative to the page heading was not measured`);
        else if (!near) issue(control, 'page-action-away-from-heading', `${at}: page-wide action "${nameOf(control)}" is not near the page heading`);
      }
    } else if (rule.kind === 'record-actions-within-record') {
      for (const control of rendered) {
        if (control.binding?.intent !== 'record-action') continue;
        matched();
        if (!isWithinRecord(screen, control)) {
          issue(control, 'record-action-outside-record', `${at}: record action "${nameOf(control)}" is not contained within its corresponding record`);
        }
      }
    }
  }
}

function matchBrowserVariant(list, variant) {
  let result = 'none';
  for (const item of list ?? []) {
    const name = typeof item === 'string' ? item : item.variant;
    if (String(name) !== variant) continue;
    if (typeof item === 'string' || Object.keys(item).length === 1) return 'match';
    result = 'partial';
  }
  return result;
}

export function isRendered(control) {
  const style = control.computedStyle ?? {};
  return control.visible !== false && style.display !== 'none' && style.visibility !== 'hidden';
}

function measuredRect(item) {
  return item?.rect && item.rect.synthetic !== true ? item.rect : null;
}

export function screenOverflows(screen) {
  return Boolean(screen.hasHorizontalOverflow) || (screen.documentScrollWidth ?? 0) > screen.viewport.width;
}

function isLink(control) {
  return control.role === 'link' || (control.tagName === 'a' && control.role !== 'button');
}

function isPageHeaderOperation(control) {
  return Boolean(control.ancestry?.inPageHeader) && !control.ancestry?.inRecord && !isLink(control);
}

function navDirection(control) {
  const intent = control.binding?.intent;
  if (intent === 'return-navigation' || intent === 'forward-navigation') return intent;
  if (intent && intent !== 'navigation') return null;
  if (control.ancestry?.navKind === 'return-nav') return 'return-navigation';
  if (control.ancestry?.navKind === 'forward-nav') return 'forward-navigation';
  return null;
}

function groupKey(control) {
  return control.ancestry?.navGroupId ?? control.ancestry?.actionGroupId ?? null;
}

function controlsInContexts(screen, control, contexts) {
  if (!contexts?.length) return [];
  const direction = navDirection(control);
  return screen.controls.filter((other) => {
    if (other === control || !isRendered(other)) return false;
    const otherDirection = navDirection(other);
    if (direction && direction === otherDirection) return false;
    const observed = collectObservedBrowserContexts(other);
    if (otherDirection === 'forward-navigation') observed.push('forward-nav');
    if (otherDirection === 'return-navigation') observed.push('return-nav');
    return contexts.some((ctx) => observed.includes(ctx));
  });
}

// Identical styling alone is acceptable when controls are spatially separated;
// adjacency alone is acceptable when they look different.
function lacksVisualSeparation(a, b, minSeparation) {
  const ra = measuredRect(a);
  const rb = measuredRect(b);
  if (!ra || !rb || !a.computedStyle || !b.computedStyle) return false;
  const gap = Math.max(
    ra.x - (rb.x + rb.width),
    rb.x - (ra.x + ra.width),
    verticalGap(ra, rb),
  );
  if (gap >= minSeparation) return false;
  const styled = ['backgroundColor', 'borderWidth', 'borderStyle', 'fontWeight', 'color'].some(
    (key) => String(a.computedStyle[key]) !== String(b.computedStyle[key]),
  );
  return !styled && Boolean(a.adornments?.hasNavChevron) === Boolean(b.adornments?.hasNavChevron);
}

function verticalGap(a, b) {
  return Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height));
}

function isWithinRecord(screen, control) {
  if (!control.ancestry?.inRecord) return false;
  const record = (screen.landmarks?.records ?? []).find((r) => r.id === control.ancestry.recordId);
  const outer = measuredRect(record);
  const inner = measuredRect(control);
  if (!outer || !inner || outer.width === 0 || outer.height === 0) return true;
  return rectContains(outer, inner, 4);
}

function isNearPageHeading(screen, control) {
  if (control.ancestry?.inPageHeader) return true;
  const h1 = (screen.landmarks?.headings ?? []).find((h) => h.level === 1);
  if (!h1) return false;
  const a = measuredRect(control);
  const b = measuredRect(h1);
  return a && b ? Math.abs(a.y - b.y) <= NEAR_DISTANCE_PX : null;
}

function isNearTarget(screen, control, observed, target) {
  const { headings = [], records = [], longLists = [], navGroups = [] } = screen.landmarks ?? {};
  const [context, candidates] = {
    'section-heading': ['section-header', headings.filter((h) => h.level === 2 || h.level === 3)],
    record: ['record', records],
    table: ['table', longLists.filter((l) => l.kind === 'table')],
    dialog: ['dialog', []],
    'nav-group': ['nav-group', navGroups],
  }[target];
  if (observed.includes(context)) return true;
  if (!candidates.length) return false;
  const rect = measuredRect(control);
  const measured = candidates.map(measuredRect).filter(Boolean);
  if (!rect || !measured.length) return null;
  return measured.some((other) => verticalGap(rect, other) <= NEAR_DISTANCE_PX);
}

function findLongList(screen, minItems, kind = null) {
  return (screen.landmarks?.longLists ?? []).find(
    (l) => l.itemCount >= minItems && (!kind || l.kind === kind) && l.rect?.height !== 0,
  );
}

function recordBrowserIssue({
  contract,
  screen,
  control,
  code,
  message,
  severity,
  enforcement,
  asOf,
  rawFindings,
  exempt,
}) {
  const exc = resolveContractException(
    contract.exceptions,
    { route: screen.route, controlId: control.id, code },
    asOf,
  );
  if (exc?.active) {
    exempt.push({
      status: 'exempt',
      contractId: contract.id,
      code,
      route: screen.route,
      viewportWidth: screen.viewport.width,
      controlId: control.id,
      exception: exc.exception,
      message,
    });
    return;
  }
  rawFindings.push({
    status: 'violation',
    certainty: 'proven',
    severity,
    enforcement,
    contractId: contract.id,
    code,
    route: screen.route,
    viewportWidth: screen.viewport.width,
    controlId: control.id,
    ...(exc?.expired ? { expiredException: exc.exception } : {}),
    message,
  });
}

function recordBrowserRuleIssue({
  rule,
  screen,
  control,
  code,
  message,
  severity,
  enforcement,
  asOf,
  rawFindings,
  exempt,
}) {
  const exc = resolveContractException(
    rule.exceptions,
    { route: screen.route, controlId: control.id, code },
    asOf,
  );
  if (exc?.active) {
    exempt.push({
      status: 'exempt',
      ruleId: rule.id,
      code,
      route: screen.route,
      viewportWidth: screen.viewport.width,
      controlId: control.id,
      exception: exc.exception,
      message,
    });
    return;
  }
  rawFindings.push({
    status: 'violation',
    certainty: 'proven',
    severity,
    enforcement,
    ruleId: rule.id,
    code,
    route: screen.route,
    viewportWidth: screen.viewport.width,
    controlId: control.id,
    ...(exc?.expired ? { expiredException: exc.exception } : {}),
    message,
  });
}

// Runs inside the page after a probe click. Closed dialogs often stay mounted,
// so only a dialog that is actually laid out counts as open.
function readOpenDialogInBrowser() {
  const dialog = [...document.querySelectorAll('dialog, [role="dialog"], [role="alertdialog"]')].find(
    (el) =>
      el.getAttribute('aria-hidden') !== 'true' &&
      el.getClientRects().length > 0 &&
      getComputedStyle(el).visibility !== 'hidden',
  );
  if (!dialog) return { opened: false, title: null };
  const labelledBy = document.getElementById(dialog.getAttribute('aria-labelledby') || '');
  const heading = labelledBy || dialog.querySelector('h1, h2, h3, [role="heading"]');
  return {
    opened: true,
    title: (dialog.getAttribute('aria-label') || heading?.textContent || '').trim() || null,
  };
}

// Browser-side DOM/style/geometry sampler executed inside Playwright page.evaluate.
// It must stay self-contained: Playwright serializes this function alone.
function collectDomSnapshotInBrowser({ bindings }) {
  const attr = (el, name) => el.getAttribute(name);
  const toRect = (el) => {
    const r = el.getBoundingClientRect();
    return {
      x: Math.round(r.x),
      y: Math.round(r.y),
      width: Math.round(r.width),
      height: Math.round(r.height),
    };
  };
  const isVisible = (el) =>
    el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const visible = (selector) => [...document.querySelectorAll(selector)].filter(isVisible);
  const idOf = (el) => attr(el, 'data-ux-id') || el.id || null;
  const contextsOf = (el) => (attr(el, 'data-ux-context') || '').split(/\s+/).filter(Boolean);
  const cleanText = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();

  const NAV = 'nav, [role="navigation"]';
  const DIALOG = 'dialog, [role="dialog"], [role="alertdialog"]';
  const RECORD =
    'tr:not(thead > tr):not(tfoot > tr), [data-ux-record], [data-record-id], [data-ux-context~="record"], [data-ux-context~="row"]';
  const PAGE_HEADER = 'header, [data-ux-context~="page-header"], .page-header';
  const SECTION_HEADER = '[data-ux-context~="section-header"], .section-header';

  const recordIds = new Map(
    [...document.querySelectorAll(RECORD)].map((el, i) => [
      el,
      attr(el, 'data-ux-record') || attr(el, 'data-record-id') || idOf(el) || `record-${i + 1}`,
    ]),
  );
  const navIds = new Map(
    [...document.querySelectorAll(NAV)].map((el, i) => [
      el,
      attr(el, 'data-ux-group') || idOf(el) || `nav-${i + 1}`,
    ]),
  );
  const factOf = (el) => ({
    tag: el.tagName.toLowerCase(),
    role: attr(el, 'role') || '',
    classes: [...el.classList],
    contexts: contextsOf(el),
    label: attr(el, 'aria-label') || '',
    recordId: recordIds.get(el) ?? null,
    navGroupId: navIds.get(el) ?? null,
    groupId: attr(el, 'data-ux-group') || null,
  });
  const chainOf = (el) => {
    const chain = [];
    for (let current = el; current; current = current.parentElement) chain.unshift(factOf(current));
    return chain;
  };
  const navKindOf = (el) => {
    const contexts = contextsOf(el);
    if (
      contexts.includes('return-nav') ||
      el.classList.contains('return-nav') ||
      /\b(?:return|back|breadcrumbs?)\b/i.test(attr(el, 'aria-label') || '')
    ) {
      return 'return-nav';
    }
    return contexts.includes('forward-nav') || el.classList.contains('forward-nav') ? 'forward-nav' : 'nav';
  };

  const landmarks = {
    headings: visible('h1,h2,h3,h4,h5,h6').map((el) => ({
      level: Number(el.tagName[1]),
      text: cleanText(el),
      rect: toRect(el),
    })),
    pageHeaders: visible(PAGE_HEADER)
      .filter((el) => !el.closest(`${DIALOG}, article, ${RECORD}`))
      .map((el, i) => ({ id: idOf(el) || `page-header-${i + 1}`, rect: toRect(el) })),
    sectionHeaders: visible(SECTION_HEADER).map((el, i) => ({
      id: idOf(el) || `section-header-${i + 1}`,
      rect: toRect(el),
    })),
    records: visible(RECORD).map((el) => ({ id: recordIds.get(el), rect: toRect(el) })),
    longLists: visible('table, ul, ol, [data-ux-context~="long-list"]')
      .filter((el) => el.tagName === 'TABLE' || !el.closest(NAV))
      .map((el, i) => {
        const isTable = el.tagName === 'TABLE';
        return {
          id: idOf(el) || `list-${i + 1}`,
          kind: isTable ? 'table' : 'list',
          itemCount: el.querySelectorAll(isTable ? 'tr:not(thead > tr)' : 'li, [data-ux-record]').length,
          rect: toRect(el),
        };
      }),
    navGroups: visible(NAV).map((el) => ({
      id: navIds.get(el),
      kind: navKindOf(el),
      label: attr(el, 'aria-label'),
      rect: toRect(el),
    })),
    actionGroups: visible('[data-ux-group]')
      .filter((el) => !el.closest(NAV))
      .map((el) => ({
        id: attr(el, 'data-ux-group'),
        rect: toRect(el),
        inRecord: Boolean(el.closest(RECORD)),
        inDialog: Boolean(el.closest(DIALOG)),
      })),
    dialogs: [...document.querySelectorAll(DIALOG)].map((el, i) => ({
      id: idOf(el) || `dialog-${i + 1}`,
      open: isVisible(el) && attr(el, 'aria-hidden') !== 'true',
    })),
  };

  const invalidSelectors = [];
  const bindingMatches = new Map();
  for (const b of bindings || []) {
    if (!b.selector) continue;
    let elements = [];
    try {
      elements = document.querySelectorAll(b.selector);
    } catch {
      invalidSelectors.push(b.selector);
    }
    for (const el of elements) {
      const explicit = attr(el, 'data-ux-contract');
      if (explicit && explicit !== b.contractId) continue;
      if (!bindingMatches.has(el)) bindingMatches.set(el, b);
    }
  }

  const candidates = new Set([
    ...document.querySelectorAll(
      'button, a, input:not([type="hidden"]), select, textarea, [role="button"], [role="link"], [role="status"], [role="radio"], [role="radiogroup"], [role="tab"], [role="tablist"], [role="listbox"], [data-ux-contract], [data-ux-intent]',
    ),
    ...bindingMatches.keys(),
  ]);

  const nameOf = (el, text) => {
    const labelledBy = (attr(el, 'aria-labelledby') || '')
      .split(/\s+/)
      .map((id) => cleanText(document.getElementById(id)))
      .filter(Boolean)
      .join(' ');
    const isButtonInput = el.tagName === 'INPUT' && ['submit', 'button', 'reset'].includes(el.type);
    return (
      labelledBy ||
      attr(el, 'aria-label') ||
      [...(el.labels || [])].map(cleanText).filter(Boolean).join(' ') ||
      (isButtonInput && el.value) ||
      attr(el, 'alt') ||
      (el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' ? '' : text) ||
      el.querySelector('img[alt]')?.getAttribute('alt') ||
      attr(el, 'title') ||
      attr(el, 'placeholder') ||
      null
    );
  };

  // A selector may be clicked only when it names exactly this element.
  const probeSelectorOf = (el) => {
    const uxId = attr(el, 'data-ux-id');
    const selectors = [
      uxId && `[data-ux-id="${CSS.escape(uxId)}"]`,
      el.id && `#${CSS.escape(el.id)}`,
      bindingMatches.get(el)?.selector,
    ];
    return (
      selectors.find((selector) => {
        if (!selector) return false;
        const found = document.querySelectorAll(selector);
        return found.length === 1 && found[0] === el;
      }) ?? null
    );
  };

  const chevronClass = /chevron(?![-_]?(?:down|up|left))|nav-arrow|caret-right/i;
  const hasNavChevron = (el, text) =>
    /[›→»]/.test(text) ||
    /[›→»]/.test(getComputedStyle(el, '::before').content + getComputedStyle(el, '::after').content) ||
    [el, ...el.querySelectorAll('*')].some(
      (node) =>
        attr(node, 'data-ux-adornment') === 'nav-chevron' || chevronClass.test(attr(node, 'class') || ''),
    );
  const inScrollContainer = (el) => {
    for (let current = el.parentElement; current && current !== document.body; current = current.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(current).overflowX) && current !== document.documentElement) return true;
    }
    return false;
  };

  const controls = [...candidates].map((el, i) => {
    const tagName = el.tagName.toLowerCase();
    const cs = getComputedStyle(el);
    const matched = bindingMatches.get(el) || null;
    const explicitContract = attr(el, 'data-ux-contract');
    const text = cleanText(el);
    const chain = chainOf(el);
    return {
      id: idOf(el) || `${tagName}-${i + 1}`,
      probeSelector: probeSelectorOf(el),
      destructive: Boolean(el.closest('[data-ux-destructive="true"]')),
      submitsForm: Boolean(el.form) && ['submit', 'reset', 'image'].includes(el.type),
      visible: isVisible(el),
      inScrollContainer: inScrollContainer(el),
      binding: {
        contractId: explicitContract || matched?.contractId || null,
        intent: attr(el, 'data-ux-intent') || matched?.intent || null,
        context: contextsOf(el)[0] || matched?.context || null,
        recordId: chain.findLast((fact) => fact.recordId)?.recordId ?? null,
        bindingMethod: explicitContract ? 'explicit-annotation' : matched ? 'adapter-selector' : 'semantic-role',
      },
      tagName,
      role: attr(el, 'role') || null,
      accessibleName: nameOf(el, text),
      text,
      href: attr(el, 'href'),
      type: attr(el, 'type'),
      variant: attr(el, 'data-ux-variant') || attr(el, 'data-variant') || matched?.variant || null,
      disabled: el.matches(':disabled') || Boolean(el.closest('[aria-disabled="true"], [inert]')),
      ariaExpanded: attr(el, 'aria-expanded'),
      ariaHaspopup: attr(el, 'aria-haspopup'),
      ariaCurrent: attr(el, 'aria-current'),
      tabIndex: el.tabIndex,
      classes: [...el.classList],
      adornments: { hasNavChevron: hasNavChevron(el, text) },
      computedStyle: {
        backgroundColor: cs.backgroundColor,
        backgroundImage: cs.backgroundImage,
        borderWidth: parseFloat(cs.borderTopWidth) || 0,
        borderStyle: cs.borderTopStyle,
        borderColor: cs.borderTopColor,
        borderRadius: cs.borderRadius,
        fontWeight: Number(cs.fontWeight) || cs.fontWeight,
        color: cs.color,
        display: cs.display,
        visibility: cs.visibility,
        opacity: Number(cs.opacity),
        cursor: cs.cursor,
      },
      rect: toRect(el),
      ancestorFacts: chain,
    };
  });

  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    documentScrollWidth: Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth ?? 0),
    landmarks,
    controls,
    invalidSelectors,
  };
}

function validatePlaywrightPage(page) {
  if (!page || typeof page.evaluate !== 'function' || typeof page.url !== 'function' || typeof page.viewportSize !== 'function') {
    fail('collectPlaywrightContractEvidence requires a Playwright Page-compatible object');
  }
}

function extractRouteFromUrl(urlText) {
  try {
    const parsed = new URL(urlText);
    return parsed.pathname || '/';
  } catch {
    return urlText || '/';
  }
}

// Interprets an element's ancestor chain (outermost first, element included).
function deriveAncestry(chain) {
  let contexts = new Set();
  let recordId = null;
  let navGroupId = null;
  let navKind = null;
  let actionGroupId = null;
  for (const fact of chain) {
    const has = (name) => fact.contexts.includes(name) || fact.classes.includes(name);
    if (fact.tag === 'dialog' || ['dialog', 'alertdialog'].includes(fact.role) || fact.contexts.includes('dialog')) {
      // A dialog is its own surface regardless of where it is mounted.
      contexts = new Set(['dialog']);
      recordId = navGroupId = navKind = actionGroupId = null;
    }
    const nested = ['dialog', 'record', 'card'].some((name) => contexts.has(name));
    for (const context of fact.contexts) contexts.add(context);
    if (has('page-header') || (fact.tag === 'header' && !nested)) contexts.add('page-header');
    if (has('section-header')) contexts.add('section-header');
    if (fact.recordId) {
      contexts.add('record');
      recordId = fact.recordId;
    }
    if (fact.tag === 'tr' && fact.recordId) contexts.add('row');
    if (fact.tag === 'table') contexts.add('table');
    if (fact.tag === 'article' || fact.classes.includes('card')) contexts.add('card');
    if (fact.tag === 'form') contexts.add('form');
    if (fact.role === 'toolbar' || fact.classes.includes('toolbar')) contexts.add('toolbar');
    if (fact.tag === 'main') contexts.add('main');
    if (fact.tag === 'aside') contexts.add('sidebar');
    if (fact.tag === 'footer') contexts.add('footer');
    if (fact.navGroupId) {
      navGroupId = fact.navGroupId;
      navKind =
        has('return-nav') || /\b(?:return|back|breadcrumbs?)\b/i.test(fact.label)
          ? 'return-nav'
          : has('forward-nav')
            ? 'forward-nav'
            : 'nav';
      contexts.add('nav-group');
      if (navKind !== 'nav') contexts.add(navKind);
    } else if (fact.groupId && !navGroupId) {
      actionGroupId = fact.groupId;
    }
  }
  return {
    inPageHeader: contexts.has('page-header'),
    inSectionHeader: contexts.has('section-header'),
    inRecord: contexts.has('record'),
    recordId,
    inTable: contexts.has('table'),
    inDialog: contexts.has('dialog'),
    inForm: contexts.has('form'),
    inNav: navGroupId !== null,
    navGroupId,
    navKind,
    actionGroupId,
    contexts: [...contexts].sort(),
  };
}

// Infers intent for a control without an explicit or bound intent. Operation
// signals win over navigation containers: a menu button inside a nav is not a
// destination.
function inferControlIntent({ tagName, role, type, href, ariaHaspopup, ariaExpanded, ancestry }) {
  if (role === 'status') return 'status-indicator';
  if (SELECTION_ROLES.has(role)) return 'selection';
  if (ariaHaspopup === 'dialog') return 'dialog-launch';
  if (type === 'submit') return 'submission';
  if (ariaExpanded !== null && ariaExpanded !== undefined) return 'disclosure';
  const isDestination = isNavigableHref(href);
  // <a href="#"> has the link role but goes nowhere.
  const isLinkWidget = role === 'link' && tagName !== 'a';
  if (!isDestination && !isLinkWidget && tagName !== 'button') return null;
  if (ancestry?.navKind === 'return-nav') return 'return-navigation';
  if (ancestry?.navKind === 'forward-nav') return 'forward-navigation';
  return isDestination || isLinkWidget ? 'navigation' : null;
}

function isNavigableHref(href) {
  return typeof href === 'string' && href !== '' && href !== '#' && !/^\s*javascript:/i.test(href);
}

function getAttr(node, name) {
  return node.attrs?.find((a) => a.name.toLowerCase() === name.toLowerCase())?.value ?? null;
}

function ownValue(map, key) {
  return key && Object.hasOwn(map, key) ? map[key] : null;
}

function indexElementsById(doc) {
  const index = { ids: new Map(), labels: new Map() };
  const walk = (node) => {
    const id = node.tagName ? getAttr(node, 'id') : null;
    if (id && !index.ids.has(id)) index.ids.set(id, node);
    const labelFor = node.tagName === 'label' ? getAttr(node, 'for') : null;
    if (labelFor) index.labels.set(labelFor, node);
    for (const child of node.childNodes ?? []) walk(child);
  };
  walk(doc);
  return index;
}

function resolveHtmlAccessibleName(node, tag, text, { ids, labels }) {
  const labelledBy = (getAttr(node, 'aria-labelledby') ?? '')
    .split(/\s+/)
    .map((id) => (ids.has(id) ? extractText(ids.get(id)) : ''))
    .filter(Boolean)
    .join(' ');
  let label = null;
  if (['input', 'select', 'textarea', 'button'].includes(tag)) {
    label = labels.get(getAttr(node, 'id')) ?? null;
    for (let parent = node.parentNode; !label && parent; parent = parent.parentNode) {
      if (parent.tagName === 'label') label = parent;
    }
  }
  const isButtonInput = tag === 'input' && ['submit', 'button', 'reset'].includes(getAttr(node, 'type'));
  return (
    labelledBy ||
    getAttr(node, 'aria-label') ||
    (label && extractText(label)) ||
    (isButtonInput && getAttr(node, 'value')) ||
    getAttr(node, 'alt') ||
    (['select', 'textarea'].includes(tag) ? '' : text) ||
    findDescendantAlt(node) ||
    getAttr(node, 'title') ||
    getAttr(node, 'placeholder') ||
    null
  );
}

function findDescendantAlt(node) {
  for (const child of node.childNodes ?? []) {
    const alt = child.tagName === 'img' ? getAttr(child, 'alt') : findDescendantAlt(child);
    if (alt) return alt;
  }
  return null;
}

function extractEmbeddedCssRules(doc, viewport) {
  const styles = [];
  const walk = (node) => {
    if (node.tagName?.toLowerCase() === 'style') styles.push(extractText(node));
    for (const child of node.childNodes ?? []) walk(child);
  };
  walk(doc);

  const rules = [];
  const variables = {};
  const visit = (css) => {
    let cursor = 0;
    for (let open = css.indexOf('{'); open !== -1; open = css.indexOf('{', cursor)) {
      const prelude = css.slice(cursor, open).split(';').at(-1).trim();
      let depth = 1;
      let end = open + 1;
      for (; end < css.length && depth > 0; end += 1) {
        if (css[end] === '{') depth += 1;
        else if (css[end] === '}') depth -= 1;
      }
      const body = css.slice(open + 1, depth === 0 ? end - 1 : end);
      cursor = end;
      if (prelude.startsWith('@')) {
        if (/^@(?:layer|supports)\b/i.test(prelude)) visit(body);
        else if (/^@media\b/i.test(prelude) && mediaMatches(prelude.slice(6), viewport)) visit(body);
        continue;
      }
      const props = parseCssDeclarations(body);
      for (const part of splitSelectorList(prelude)) {
        if (part === ':root' || part === 'html') {
          for (const [key, value] of Object.entries(props)) {
            if (key.startsWith('--')) variables[key] = value;
          }
        }
        const selector = parseSelector(part);
        if (selector) rules.push({ selector, props, order: rules.length });
      }
    }
  };
  visit(styles.join('\n').replace(/\/\*[\s\S]*?\*\//g, ''));
  rules.sort((a, b) => a.selector.specificity - b.selector.specificity || a.order - b.order);
  return { rules, variables };
}

function mediaMatches(query, viewport) {
  return query.split(',').some((part) => {
    const conditions = part.trim().toLowerCase().replace(/^only\s+/, '').split(/\s+and\s+/);
    return conditions.every((condition) => {
      if (condition === 'all' || condition === 'screen') return true;
      const bound = condition.match(/^\(\s*(min|max)-width\s*:\s*(\d+(?:\.\d+)?)px\s*\)$/);
      if (!bound) return false;
      return bound[1] === 'min' ? viewport.width >= Number(bound[2]) : viewport.width <= Number(bound[2]);
    });
  });
}

function splitSelectorList(text) {
  const selectors = [];
  let start = 0;
  let inAttribute = false;
  for (let cursor = 0; cursor < text.length; cursor += 1) {
    const char = text[cursor];
    if (char === '[') inAttribute = true;
    else if (char === ']') inAttribute = false;
    else if (char === ',' && !inAttribute) {
      selectors.push(text.slice(start, cursor).trim());
      start = cursor + 1;
    }
  }
  selectors.push(text.slice(start).trim());
  return selectors.filter(Boolean);
}

// Supports tag, #id, .class, and [attr] / [attr="value"] / [attr~="value"]
// compounds joined by descendant and child combinators. Anything else returns
// null so an unsupported selector is never mistaken for a match.
function parseSelector(text) {
  const input = text.trim();
  // Sticky tokens consume from the current cursor; malformed input cannot
  // restart the search at every character or be skipped to find a later match.
  const type = /(?:\*|[a-z][a-z0-9-]*)/iy;
  const qualifier = /[.#][\w-]+|\[[^\]]+\]/y;
  const whitespace = /\s+/y;
  const steps = [];
  let combinator = null;
  let cursor = 0;
  let specificity = 0;
  const skipWhitespace = () => {
    whitespace.lastIndex = cursor;
    if (whitespace.test(input)) cursor = whitespace.lastIndex;
  };
  while (cursor < input.length) {
    const start = cursor;
    const step = { combinator, tag: null, id: null, classes: [], attrs: [] };
    type.lastIndex = cursor;
    const tag = type.exec(input)?.[0];
    if (tag) {
      cursor = type.lastIndex;
      if (tag !== '*') {
        step.tag = tag.toLowerCase();
        specificity += 1;
      }
    }
    qualifier.lastIndex = cursor;
    for (let match = qualifier.exec(input); match; match = qualifier.exec(input)) {
      const [part] = match;
      cursor = qualifier.lastIndex;
      if (part[0] === '#') {
        step.id = part.slice(1);
        specificity += 10000;
        continue;
      }
      specificity += 100;
      if (part[0] === '.') {
        step.classes.push(part.slice(1));
        continue;
      }
      const attribute = part.match(/^\[\s*([\w-]+)\s*(?:(~?=)\s*(?:"([^"]*)"|'([^']*)'|([\w-]+))\s*)?\]$/);
      if (!attribute) return null;
      step.attrs.push({
        name: attribute[1],
        operator: attribute[2] ?? null,
        value: attribute[3] ?? attribute[4] ?? attribute[5] ?? '',
      });
    }
    if (cursor === start) return null;
    steps.push(step);
    if (cursor === input.length) break;
    const end = cursor;
    skipWhitespace();
    if (input[cursor] === '>') {
      cursor += 1;
      skipWhitespace();
      if (cursor === input.length) return null;
      combinator = '>';
    } else {
      if (cursor === end) return null;
      combinator = ' ';
    }
  }
  return steps.length ? { steps, specificity } : null;
}

function matchesSelector(selectorText, node) {
  return splitSelectorList(selectorText).some((part) => {
    const selector = parseSelector(part);
    return selector !== null && matchesParsedSelector(selector, node);
  });
}

function matchesParsedSelector({ steps }, node) {
  const matchFrom = (index, element) => {
    if (!element?.tagName || !matchesCompound(steps[index], element)) return false;
    if (index === 0) return true;
    if (steps[index].combinator === '>') return matchFrom(index - 1, element.parentNode);
    for (let parent = element.parentNode; parent; parent = parent.parentNode) {
      if (matchFrom(index - 1, parent)) return true;
    }
    return false;
  };
  return matchFrom(steps.length - 1, node);
}

function matchesCompound(step, node) {
  const classes = (getAttr(node, 'class') ?? '').split(/\s+/);
  return (
    (!step.tag || step.tag === node.tagName.toLowerCase()) &&
    (!step.id || step.id === getAttr(node, 'id')) &&
    step.classes.every((name) => classes.includes(name)) &&
    step.attrs.every(({ name, operator, value }) => {
      const actual = getAttr(node, name);
      if (actual === null) return false;
      if (operator === '=') return actual === value;
      if (operator === '~=') return actual.split(/\s+/).includes(value);
      return true;
    })
  );
}

function resolveHtmlComputedStyle(tag, node, { rules, variables }) {
  const merged = {
    backgroundColor: 'rgba(0, 0, 0, 0)',
    backgroundAlpha: 0,
    borderWidth: 0,
    borderStyle: 'none',
    borderColor: 'transparent',
    borderRadius: '0px',
    fontWeight: 400,
    color: 'rgb(17, 24, 39)',
    display: tag === 'a' || tag === 'span' ? 'inline' : 'inline-block',
    visibility: 'visible',
    opacity: 1,
    cursor: tag === 'a' || tag === 'button' ? 'pointer' : 'default',
  };
  const undeclared = new Set(['background', 'border']);
  const apply = (props) => {
    const resolved = Object.fromEntries(
      Object.entries(props).map(([key, value]) => [
        key,
        value.replace(/var\(\s*(--[\w-]+)\s*\)/g, (whole, name) => variables[name] ?? whole),
      ]),
    );
    if (resolved.background || resolved['background-color']) undeclared.delete('background');
    if (resolved.border || resolved['border-width'] || resolved['border-style']) undeclared.delete('border');
    applyCssProps(merged, resolved);
  };
  for (const rule of rules) {
    if (matchesParsedSelector(rule.selector, node)) apply(rule.props);
  }
  apply(parseCssDeclarations(getAttr(node, 'style') ?? ''));
  // Without a declaration (for example an external stylesheet), class names are
  // the only remaining hint for these properties.
  return undeclared.size ? { ...merged, undeclared: [...undeclared].sort() } : merged;
}

function parseCssDeclarations(text) {
  const props = {};
  for (const part of text.split(';')) {
    const idx = part.indexOf(':');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim().toLowerCase();
    const val = part.slice(idx + 1).replace(/!\s*important\s*$/i, '').trim();
    if (key && val) props[key] = val;
  }
  return props;
}

function applyCssProps(target, props) {
  const bg = props['background-color'] ?? props.background;
  if (bg) {
    target.backgroundColor = bg;
    target.backgroundAlpha = parseCssAlpha(bg);
  }
  if (props.border) {
    if (/^(?:none|0(?:px)?)$/i.test(props.border)) {
      target.borderWidth = 0;
      target.borderStyle = 'none';
      target.borderColor = 'transparent';
    } else {
      const width = props.border.match(/(?:^|\s)(\d+(?:\.\d+)?)(?:px)?(?=\s|$)/);
      const style = props.border.match(/\b(?:none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset)\b/i);
      target.borderWidth = width ? Number(width[1]) : 1;
      target.borderStyle = style ? style[0].toLowerCase() : 'none';
      target.borderColor =
        props.border.replace(width?.[0] ?? '', '').replace(style?.[0] ?? '', '').trim() || 'currentcolor';
    }
  }
  if (props['border-width']) target.borderWidth = parseFloat(props['border-width']) || 0;
  if (props['border-style']) target.borderStyle = props['border-style'];
  if (props['border-color']) target.borderColor = props['border-color'];
  if (props['border-radius']) target.borderRadius = props['border-radius'];
  if (props['font-weight']) {
    target.fontWeight = props['font-weight'] === 'bold' ? 700 : Number(props['font-weight']) || 400;
  }
  if (props.color) target.color = props.color;
  if (props.display) target.display = props.display;
  if (props.visibility) target.visibility = props.visibility;
  if (props.opacity) target.opacity = Number(props.opacity);
  if (props.cursor) target.cursor = props.cursor;
}

// Returns null when the value depends on context this module cannot resolve.
function parseCssAlpha(value) {
  const lower = value.trim().toLowerCase();
  if (['', 'transparent', 'none', 'initial', 'unset', 'revert'].includes(lower)) return 0;
  if (lower === 'inherit' || lower.includes('var(')) return null;
  const hex = lower.match(/^#(?:[0-9a-f]{3}([0-9a-f])|[0-9a-f]{6}([0-9a-f]{2}))$/);
  if (hex) return parseInt(hex[1] ? hex[1].repeat(2) : hex[2], 16) / 255;
  const alpha =
    lower.match(/^[a-z]+\([^()]*\/\s*([\d.]+)(%?)\s*\)/) ??
    lower.match(/^(?:rgb|hsl)a?\((?:[^,()]+,){3}\s*([\d.]+)(%?)\s*\)/);
  if (alpha) return Number(alpha[1]) / (alpha[2] ? 100 : 1);
  return 1;
}

export function hasFilledBackground(style, classes = []) {
  if (/gradient/i.test(style.backgroundImage ?? '')) return true;
  const alpha =
    typeof style.backgroundAlpha === 'number'
      ? style.backgroundAlpha
      : style.backgroundColor
        ? parseCssAlpha(style.backgroundColor)
        : undefined;
  if (alpha > 0.05) return true;
  if (alpha !== undefined && !style.undeclared?.includes('background')) return false;
  return classes.some((c) => BUTTON_STYLE_CLASS.test(c));
}

export function hasVisibleBorder(style, classes = []) {
  if (style.borderWidth !== undefined && !style.undeclared?.includes('border')) {
    return (
      Number(style.borderWidth) > 0 &&
      Boolean(style.borderStyle) &&
      !['none', 'hidden'].includes(style.borderStyle) &&
      parseCssAlpha(style.borderColor ?? 'currentcolor') !== 0
    );
  }
  return classes.some((c) => /(?:^|[-_])(?:btn|button|bordered)(?:$|[-_])/i.test(c));
}

function isBrowserControlInteractive(control) {
  if (control.disabled) return false;
  if (['button', 'input', 'select', 'textarea'].includes(control.tagName)) return true;
  if (control.tagName === 'a' && control.href !== null) return true;
  if (['button', 'link', 'tab', 'radio', 'checkbox', 'menuitem'].includes(control.role ?? '')) return true;
  // Composite widgets are operated through their descendants.
  if (['radiogroup', 'tablist', 'listbox'].includes(control.role ?? '')) return true;
  return typeof control.tabIndex === 'number' && control.tabIndex >= 0;
}

function collectObservedBrowserContexts(control) {
  const a = control.ancestry ?? {};
  const set = new Set(a.contexts ?? []);
  for (const ctx of (control.binding?.context ?? '').split(/\s+/)) if (ctx) set.add(ctx);
  if (a.inPageHeader) set.add('page-header');
  if (a.inSectionHeader) set.add('section-header');
  if (a.inRecord) set.add('record');
  if (a.inTable) set.add('table');
  if (a.inDialog) set.add('dialog');
  if (a.inForm) set.add('form');
  if (a.inNav) set.add('nav-group');
  if (a.navKind === 'return-nav') set.add('return-nav');
  if (a.navKind === 'forward-nav') set.add('forward-nav');
  return [...set];
}

function inferPrimaryContext(ancestry) {
  if (ancestry.navKind) return ancestry.navKind === 'nav' ? 'nav-group' : ancestry.navKind;
  if (ancestry.inDialog) return 'dialog';
  if (ancestry.inRecord) return 'record';
  if (ancestry.inPageHeader) return 'page-header';
  if (ancestry.inSectionHeader) return 'section-header';
  if (ancestry.inForm) return 'form';
  return null;
}

function inferImplicitRole(tag, href, type) {
  if (tag === 'button') return 'button';
  if (tag === 'a') return href !== null ? 'link' : null;
  if (tag === 'select') return 'combobox';
  if (tag === 'textarea') return 'textbox';
  if (tag === 'input') {
    if (type === 'radio' || type === 'checkbox') return type;
    if (['submit', 'button', 'reset', 'image'].includes(type)) return 'button';
    if (!type || ['text', 'email', 'tel', 'url'].includes(type)) return 'textbox';
  }
  return null;
}

function defaultTabIndex(tag, href) {
  if (['button', 'input', 'select', 'textarea'].includes(tag)) return 0;
  return tag === 'a' && href !== null ? 0 : -1;
}

// An unusable hint is an authoring error; ignoring it would silently replace a
// measured rect with a placeholder.
function parseDataRect(value) {
  if (value === null) return null;
  const parts = value.split(',').map((part) => part.trim());
  const [x, y, width, height] = parts.map(Number);
  const rect = { x, y, width, height };
  if (parts.length !== 4 || parts.includes('') || !isValidRect(rect)) {
    fail(`data-ux-rect "${value}" must be "x,y,width,height" with non-negative dimensions`);
  }
  return rect;
}

function isValidRect(rect) {
  return (
    isRecord(rect) &&
    ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(rect[key])) &&
    rect.width >= 0 &&
    rect.height >= 0
  );
}

function validateRect(rect, path) {
  if (rect !== undefined && rect !== null && !isValidRect(rect)) {
    fail(`${path} must have finite x, y and non-negative width, height`);
  }
}

function rectContains(outer, inner, tolerance = 0) {
  return (
    inner.x >= outer.x - tolerance &&
    inner.y >= outer.y - tolerance &&
    inner.x + inner.width <= outer.x + outer.width + tolerance &&
    inner.y + inner.height <= outer.y + outer.height + tolerance
  );
}

function rectsOverlap(a, b) {
  return !(
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y
  );
}

function countDescendants(node, predicate) {
  let count = 0;
  for (const child of node.childNodes ?? []) {
    if (predicate(child)) count += 1;
    count += countDescendants(child, predicate);
  }
  return count;
}

function hasChevronChild(node) {
  return (node.childNodes ?? []).some(
    (child) =>
      child.tagName &&
      (CHEVRON_CLASS.test(getAttr(child, 'class') ?? '') ||
        getAttr(child, 'data-ux-adornment') === 'nav-chevron' ||
        hasChevronChild(child)),
  );
}

function extractText(node) {
  const parts = [];
  const walk = (n) => {
    if (n.nodeName === '#text' && typeof n.value === 'string') {
      const cleaned = n.value.replace(/\s+/g, ' ').trim();
      if (cleaned) parts.push(cleaned);
      return;
    }
    for (const child of n.childNodes ?? []) walk(child);
  };
  walk(node);
  return parts.join(' ').trim();
}

function normalizeLabel(label) {
  if (!label) return null;
  return label.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fail(message) {
  throw new BrowserContractError(message);
}
