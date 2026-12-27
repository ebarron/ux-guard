import {
  evaluateBrowserContracts,
  hasFilledBackground,
  hasVisibleBorder,
  isRendered,
  screenOverflows,
  validateBrowserContractEvidence,
} from './browser-contracts.mjs';
import { validateComponentContracts } from './component-contracts.mjs';
import { canonicalize } from './run-contract.mjs';

export const PROTOTYPE_PARITY_KIND = 'ux-guard-prototype-parity';
export const PROTOTYPE_PARITY_VERSION = 1;

export function serializePrototypeParity(report) {
  return `${JSON.stringify(canonicalize(report), null, 2)}\n`;
}

export function comparePrototypeAndProduction({
  contracts,
  prototypeEvidence,
  productionEvidence,
  debt = null,
  asOf,
} = {}) {
  validateComponentContracts(contracts);
  validateBrowserContractEvidence(prototypeEvidence);
  validateBrowserContractEvidence(productionEvidence);

  const prototypeEval = evaluateBrowserContracts(contracts, prototypeEvidence, { asOf });
  // Debt that is already accepted in production is not a new regression.
  const productionEval = evaluateBrowserContracts(contracts, productionEvidence, { debt, asOf });

  const discrepancies = [];
  const unresolved = [];
  const matchedScreens = [];
  const productionOnly = { screens: [], controls: [] };

  for (const [side, evidence] of [['prototype', prototypeEvidence], ['production', productionEvidence]]) {
    if (evidence.adapter.target && evidence.adapter.target !== side) {
      unresolved.push({
        code: 'adapter-target-mismatch',
        side,
        message: `The ${side} evidence was collected by adapter "${evidence.adapter.id}" for target "${evidence.adapter.target}"`,
      });
    }
  }
  const protoScreensByKey = indexScreens(prototypeEvidence, 'prototype', unresolved);
  const prodScreensByKey = indexScreens(productionEvidence, 'production', unresolved);

  for (const [key, screen] of prodScreensByKey) {
    if (!protoScreensByKey.has(key)) productionOnly.screens.push(screenIdentity(screen));
  }

  for (const [key, protoScreen] of protoScreensByKey) {
    const prodScreen = prodScreensByKey.get(key);
    const identity = screenIdentity(protoScreen);
    if (!prodScreen) {
      unresolved.push({
        code: 'screen-missing-in-production',
        ...identity,
        message: `Prototype screen ${protoScreen.route} (${protoScreen.viewport.width}px) has no matching production evidence`,
      });
      continue;
    }
    matchedScreens.push(identity);
    if (!screenOverflows(protoScreen) && screenOverflows(prodScreen)) {
      discrepancies.push({
        code: 'responsive-regression',
        severity: 'high',
        route: protoScreen.route,
        viewportWidth: protoScreen.viewport.width,
        prototype: { hasHorizontalOverflow: false, scrollWidth: protoScreen.documentScrollWidth },
        production: { hasHorizontalOverflow: true, scrollWidth: prodScreen.documentScrollWidth },
        message: `${protoScreen.route} (${protoScreen.viewport.width}px): production overflows horizontally while approved prototype fits`,
      });
    }

    const { pairs, missing, added } = pairControls(protoScreen.controls, prodScreen.controls);
    for (const control of missing) {
      discrepancies.push({
        ...describe(protoScreen, control),
        code: 'missing-in-production',
        severity: 'high',
        accessibleName: nameOf(control),
        message: `${protoScreen.route}: control "${nameOf(control)}" from prototype is missing in production`,
      });
    }
    for (const control of added) {
      productionOnly.controls.push({ ...describe(prodScreen, control), accessibleName: nameOf(control) });
    }
    for (const [protoControl, prodControl] of pairs) {
      comparePair(protoScreen, protoControl, prodControl, { discrepancies, unresolved });
    }
  }

  // Surface enforced violations on compared screens that the prototype lacks.
  const matchedKeys = new Set(matchedScreens.map((s) => `${s.route}::${s.viewportWidth}`));
  const protoViolations = new Set(violationKeys(prototypeEval, prototypeEvidence).map(([key]) => key));
  const reported = new Set();
  for (const [key, finding] of violationKeys(productionEval, productionEvidence)) {
    if (finding.enforcement !== 'enforced' || protoViolations.has(key) || reported.has(key)) continue;
    if (!matchedKeys.has(`${finding.route}::${finding.viewportWidth}`)) continue;
    reported.add(key);
    discrepancies.push({
      code: 'new-contract-violation-in-production',
      severity: finding.severity ?? 'high',
      route: finding.route ?? null,
      viewportWidth: finding.viewportWidth ?? null,
      contractId: finding.contractId ?? null,
      ruleId: finding.ruleId ?? null,
      violationCode: finding.code,
      message: `Production violates contract where prototype passed: ${finding.message}`,
    });
  }

  const allUnresolved = [
    ...unresolved,
    ...prototypeEval.unresolved.map((u) => ({ ...u, side: 'prototype' })),
    ...productionEval.unresolved.map((u) => ({ ...u, side: 'production' })),
  ];
  const summarize = (evidence, evaluation) => ({
    adapter: evidence.adapter,
    screensEvaluated: evaluation.screensEvaluated,
    violations: evaluation.findings.filter((f) => f.status === 'violation').length,
    unresolved: evaluation.unresolved.length,
  });

  return {
    kind: PROTOTYPE_PARITY_KIND,
    version: PROTOTYPE_PARITY_VERSION,
    status:
      discrepancies.length > 0
        ? 'regression'
        : matchedScreens.length === 0 || allUnresolved.length > 0
          ? 'incomplete'
          : 'parity',
    prototype: summarize(prototypeEvidence, prototypeEval),
    production: summarize(productionEvidence, productionEval),
    matchedScreens,
    discrepancies,
    productionOnly,
    unresolved: allUnresolved,
  };
}

function comparePair(screen, protoControl, prodControl, { discrepancies, unresolved }) {
  const name = nameOf(protoControl);
  const at = screen.route;
  const report = (code, severity, prototype, production, message) =>
    discrepancies.push({ ...describe(screen, protoControl), code, severity, prototype, production, message: `${at}: "${name}" ${message}` });

  const protoLabel = normalizeLabel(name);
  const prodLabel = normalizeLabel(nameOf(prodControl));
  if (protoLabel !== prodLabel) {
    report('accessible-name-regression', 'medium', { accessibleName: name }, { accessibleName: nameOf(prodControl) }, `is named "${nameOf(prodControl)}" in production`);
  }

  const protoContract = protoControl.binding?.contractId ?? null;
  const prodContract = prodControl.binding?.contractId ?? null;
  const protoIntent = protoControl.binding?.intent ?? null;
  const prodIntent = prodControl.binding?.intent ?? null;
  if (protoContract !== prodContract) {
    report('contract-binding-regression', 'high', { contractId: protoContract }, { contractId: prodContract }, `is bound to ${prodContract ?? 'no contract'} instead of ${protoContract ?? 'no contract'}`);
  } else if (protoIntent && prodIntent && protoIntent !== prodIntent) {
    report('intent-regression', 'high', { intent: protoIntent }, { intent: prodIntent }, `changed intent from ${protoIntent} to ${prodIntent}`);
  }

  const semantics = (control) => ({ tagName: control.tagName, role: control.role ?? null });
  const proto = semantics(protoControl);
  const prod = semantics(prodControl);
  if (proto.tagName !== prod.tagName || proto.role !== prod.role) {
    report('semantic-element-regression', 'high', proto, prod, `changed semantics from <${proto.tagName}> (${proto.role ?? 'none'}) in prototype to <${prod.tagName}> (${prod.role ?? 'none'}) in production`);
  }

  const protoContext = primaryPlacement(protoControl);
  const prodContext = primaryPlacement(prodControl);
  if (protoContext !== prodContext) {
    report('placement-regression', 'medium', { context: protoContext }, { context: prodContext }, `moved from "${protoContext}" in prototype to "${prodContext}" in production`);
  }

  // Treatment is compared as a contract property, not as pixel identity.
  if (!protoControl.adornments?.hasNavChevron && prodControl.adornments?.hasNavChevron) {
    report('visual-treatment-regression', 'medium', { hasNavChevron: false }, { hasNavChevron: true }, 'acquired a navigation chevron in production');
  }
  if (protoControl.tagName === 'a' && isQuiet(protoControl) && !isQuiet(prodControl)) {
    report(
      'visual-treatment-regression',
      'medium',
      { quiet: true },
      {
        quiet: false,
        backgroundColor: prodControl.computedStyle?.backgroundColor ?? null,
        borderWidth: prodControl.computedStyle?.borderWidth ?? 0,
      },
      'acquired filled/bordered button styling in production',
    );
  }

  const protoProbe = completedProbe(protoControl);
  const prodProbe = completedProbe(prodControl);
  if (protoProbe && prodProbe) {
    if (protoProbe.dialogOpened !== prodProbe.dialogOpened || protoProbe.navigated !== prodProbe.navigated) {
      report('behavioral-regression', 'critical', protoProbe, prodProbe, `behavior regressed (prototype: dialog=${protoProbe.dialogOpened}, navigated=${protoProbe.navigated}; production: dialog=${prodProbe.dialogOpened}, navigated=${prodProbe.navigated})`);
    }
  } else if (protoProbe || prodProbe) {
    unresolved.push({
      ...describe(screen, protoControl),
      code: 'behavioral-evidence-asymmetry',
      message: `${at}: "${name}" has completed, authorized behavioral evidence on only one side`,
    });
  }
}

function completedProbe(control) {
  const probe = control.behavioral;
  if (probe?.authorized !== true || probe.safeFixture !== true || probe.error) return null;
  return { dialogOpened: Boolean(probe.dialogOpened), navigated: Boolean(probe.navigated) };
}

// Pairs controls by contract (or intent) and label first, then by label, then
// by an unambiguous contract. Repeated controls pair in document order. Record
// ids are data, so they never decide whether a control exists.
function pairControls(protoControls, prodControls) {
  const eligible = (control) => isRendered(control) && Boolean(control.binding?.contractId || control.binding?.intent);
  const proto = protoControls.filter(eligible);
  let available = prodControls.filter(isRendered);
  const pairs = [];
  let remaining = proto;
  const pairBy = (keyOf, { unique = false } = {}) => {
    const next = [];
    const count = (list, key) => list.filter((control) => keyOf(control) === key).length;
    for (const control of remaining) {
      const key = keyOf(control);
      const match =
        key && (!unique || (count(remaining, key) === 1 && count(available, key) === 1))
          ? available.find((candidate) => keyOf(candidate) === key)
          : undefined;
      if (!match) {
        next.push(control);
        continue;
      }
      pairs.push([control, match]);
      available = available.filter((candidate) => candidate !== match);
    }
    remaining = next;
  };
  const scope = (control) => (control.ancestry?.inRecord ? 'record' : 'page');
  const label = (control) => normalizeLabel(nameOf(control));
  pairBy((c) => `${logicalKey(c)}@${scope(c)}`);
  pairBy(logicalKey);
  // A sample with fewer records is not a missing control.
  remaining = remaining.filter(
    (control) => !(control.ancestry?.inRecord && pairs.some(([paired]) => logicalKey(paired) === logicalKey(control))),
  );
  pairBy((c) => label(c) && `${label(c)}@${scope(c)}`);
  pairBy((c) => c.binding?.contractId && `${c.binding.contractId}@${scope(c)}`, { unique: true });

  const pairedKeys = new Set(pairs.map(([, control]) => logicalKey(control)));
  return {
    pairs,
    missing: remaining,
    added: available.filter((control) => eligible(control) && !(control.ancestry?.inRecord && pairedKeys.has(logicalKey(control)))),
  };
}

function logicalKey(control) {
  return `${control.binding?.contractId ?? control.binding?.intent}::${normalizeLabel(nameOf(control))}`;
}

function violationKeys(evaluation, evidence) {
  const names = new Map();
  for (const screen of evidence.screens) {
    for (const control of screen.controls) {
      names.set(`${screen.route}::${screen.viewport.width}::${control.id}`, normalizeLabel(nameOf(control)));
    }
  }
  return evaluation.findings
    .filter((finding) => finding.status === 'violation')
    .map((finding) => {
      const place = `${finding.route}::${finding.viewportWidth}`;
      const label = names.get(`${place}::${finding.controlId}`) ?? finding.controlId;
      return [`${finding.contractId ?? finding.ruleId}::${finding.code}::${place}::${label}`, finding];
    });
}

function indexScreens(evidence, side, unresolved) {
  const index = new Map();
  for (const screen of evidence.screens) {
    const key = JSON.stringify(screenIdentity(screen));
    if (index.has(key)) {
      unresolved.push({
        code: 'duplicate-screen-evidence',
        side,
        ...screenIdentity(screen),
        message: `${side} evidence repeats ${screen.route} (${screen.viewport.width}px); only the first capture was compared`,
      });
      continue;
    }
    index.set(key, screen);
  }
  return index;
}

function screenIdentity(screen) {
  return {
    route: screen.route,
    role: screen.role ?? 'default',
    state: screen.state ?? 'default',
    viewportWidth: screen.viewport.width,
  };
}

function describe(screen, control) {
  return {
    route: screen.route,
    viewportWidth: screen.viewport.width,
    controlKey: logicalKey(control),
    contractId: control.binding?.contractId ?? null,
  };
}

function nameOf(control) {
  return control.accessibleName || control.text || control.id;
}

function primaryPlacement(control) {
  const a = control.ancestry ?? {};
  if (a.inDialog) return 'dialog';
  if (a.inRecord) return 'record';
  if (a.navKind === 'return-nav' || a.navKind === 'forward-nav') return a.navKind;
  if (a.inPageHeader) return 'page-header';
  if (a.inSectionHeader) return 'section-header';
  if (a.inForm) return 'form';
  if (a.inNav) return 'nav-group';
  return control.binding?.context ?? 'main';
}

function isQuiet(control) {
  const style = control.computedStyle ?? {};
  return !hasFilledBackground(style, control.classes) && !hasVisibleBorder(style, control.classes);
}

function normalizeLabel(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
