import { paintAttestationProof } from './ui-pattern-collector.mjs';
import { attr, documentElements, elementPath, elements, label } from './ui-pattern-captured-dom.mjs';
import { canonicalize, sha256 } from './run-contract.mjs';

export const TABS_PATTERN = 'ui-pattern.semantic.tabs-navigation';
export const TAB_REVIEW_VARIANTS = {
  workspace: {
    key: 'workspace-tabs', label: 'Closable workspace tabs',
    patternId: 'ui-pattern.semantic.workspace-tabs',
  },
  section: {
    key: 'section-tabs', label: 'Fixed in-page section tabs',
    patternId: 'ui-pattern.semantic.section-tabs',
  },
  unknown: { key: 'unverified-tabs', label: 'Tab variant not established' },
};
const STACK_PATTERN = 'ui-pattern.semantic.stack-layout';
export const INLINE_LAYOUT_PATTERN = 'ui-pattern.semantic.inline-layout';
const SECONDARY_ACTION = 'ui-pattern.semantic.secondary-action';
export const INLINE_ACTION = 'ui-pattern.semantic.inline-action';

const contains = (outer, inner) =>
  outer && inner &&
  inner.x >= outer.x && inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

const identifyingRegions = [
  {
    key: 'tab-strip',
    applies: ({ source }) =>
      source?.semanticPatternId === TABS_PATTERN ||
      source?.semanticPatternId === TAB_REVIEW_VARIANTS.section.patternId ||
      source?.semanticPatternId === TAB_REVIEW_VARIANTS.workspace.patternId ||
      source?.runtime?.component?.toLowerCase() === 'tabs',
    assess(region, asset) {
      if (region?.status !== 'recorded') {
        return region?.status === 'identity-unavailable'
          ? 'The tablist or its uniquely selected, identifiable tab was not established.'
          : 'No capture-time tab strip and selected-tab evidence was recorded; a tab panel alone does not prove Tab navigation.';
      }
      const viewport = asset.paintAttestation?.geometry?.viewport;
      const sameViewport = (paint) =>
        viewport?.width === paint?.geometry?.viewport?.width &&
        viewport?.height === paint?.geometry?.viewport?.height;
      if (
        typeof region.selectedLabel !== 'string' ||
        !region.selectedLabel.trim() ||
        region.strip?.version !== 2 ||
        region.selected?.version !== 2 ||
        !paintAttestationProof(region.strip).eligible ||
        !paintAttestationProof(region.selected).eligible ||
        !sameViewport(region.strip) ||
        !sameViewport(region.selected) ||
        !contains(region.strip.geometry.visible, region.selected.geometry.after)
      ) {
        return 'The tab strip and the complete selected tab were not both visibly paint-attested at capture time.';
      }
      return null;
    },
    crop: (region) => region.strip.geometry.visible,
    description: (region) => `Selected tab: ${region.selectedLabel}`,
  },
];

export function assessIdentifyingRegion(asset) {
  const requirement = identifyingRegions.find(({ applies }) => applies(asset));
  if (!requirement) return null;
  const region = asset.paintAttestation?.identifyingRegions?.[requirement.key];
  const diagnostic = requirement.assess(region, asset);
  if (diagnostic) return { code: `${requirement.key}-insufficient`, diagnostic };
  const rect = requirement.crop(region);
  const x = Math.floor(rect.x);
  const y = Math.floor(rect.y);
  const crop = {
    x,
    y,
    width: Math.ceil(rect.x + rect.width) - x,
    height: Math.ceil(rect.y + rect.height) - y,
  };
  if (!contains(asset.crop, crop)) {
    return {
      code: `${requirement.key}-outside-crop`,
      diagnostic: 'The attested identifying region is outside the observation crop; keep this checkpoint as context.',
    };
  }
  return { crop, description: requirement.description(region), code: `${requirement.key}-attested` };
}

const declarations = (node) => Object.fromEntries((attr(node, 'style') ?? '')
  .split(';').flatMap((rule) => {
    const split = rule.indexOf(':');
    return split > 0
      ? [[rule.slice(0, split).trim().toLowerCase(), rule.slice(split + 1).replace(/\s*!important\s*$/i, '').trim().toLowerCase()]]
      : [];
  }));
const hidden = (node, style = declarations(node)) =>
  ['script', 'style', 'template', 'noscript'].includes(node.tagName) ||
  attr(node, 'hidden') !== null || attr(node, 'inert') !== null ||
  attr(node, 'aria-hidden') === 'true' ||
  node.tagName === 'input' && attr(node, 'type')?.toLowerCase() === 'hidden' ||
  style.display === 'none' || ['hidden', 'collapse'].includes(style.visibility) ||
  style['content-visibility'] === 'hidden' || Number.parseFloat(style.opacity) === 0;
const isButton = (node) => node.tagName === 'button' || attr(node, 'role') === 'button';
const isField = (node) => (node.tagName === 'input' &&
  !['button', 'reset', 'submit', 'image'].includes(attr(node, 'type')?.toLowerCase())) ||
  ['select', 'textarea'].includes(node.tagName) ||
  ['combobox', 'textbox', 'spinbutton', 'slider', 'checkbox', 'switch', 'radio', 'listbox']
    .includes(attr(node, 'role'));
const distinctContent = (node) => isButton(node) ||
  node.tagName === 'a' && attr(node, 'href') !== null ||
  node.tagName === 'img' && Boolean(attr(node, 'alt')?.trim());
const structuredContent = (node) =>
  /^(?:h[1-6]|section|article|form|fieldset|table|ul|ol|dl|nav)$/.test(node.tagName) ||
  ['heading', 'region', 'table', 'list', 'alert', 'status', 'tablist'].includes(attr(node, 'role'));

function stackBranch(node) {
  const content = { fields: false, distinct: false, structured: false, text: false };
  const visit = (child) => {
    if (child.nodeName === '#text') {
      if (child.value.trim()) content.text = true;
      return;
    }
    if (!child.tagName) return;
    const style = declarations(child);
    if (hidden(child, style) || ['absolute', 'fixed'].includes(style.position)) return;
    if (isField(child)) content.fields = true;
    if (distinctContent(child)) content.distinct = true;
    if (structuredContent(child)) content.structured = true;
    for (const nested of child.childNodes ?? []) visit(nested);
  };
  visit(node);
  return content.fields ? 'field'
    : content.distinct || content.structured && content.text ? 'content'
    : content.text ? 'text' : null;
}

export function isStackEvidenceClaim({ kind, evidenceMode, source }) {
  return kind === 'context' && evidenceMode === 'element-observation' &&
    (source?.semanticPatternId === STACK_PATTERN || source?.runtime?.component === 'Stack');
}

export function assessRuntimeStackComposition(asset, capture) {
  if (!isStackEvidenceClaim(asset)) return { status: 'not-applicable' };
  const { source } = asset;
  const result = (reasonCode, diagnostic, evidence = null) => ({
    status: diagnostic ? 'context-only' : 'qualified',
    eligible: !diagnostic,
    reasonCode,
    diagnostic,
    evidence,
  });
  const target = capture?.(asset)?.node;
  if (!target) {
    return result('stack-dom-unavailable',
      'The Stack could not be tied to one node in the hash-bound capture DOM. Keep the checkpoint as context.');
  }
  const { paintAttestation: paint, crop } = asset;
  const style = declarations(target);
  const stackSpacing = source.runtime?.component === 'Stack' &&
    ['--stack-gap', '--stack-align', '--stack-justify'].every((name) => style[name]);
  const direction = style['flex-direction'] ??
    style['flex-flow']?.match(/\b(?:column|row)(?:-reverse)?\b/)?.[0];
  if (hidden(target, style) || !['flex', 'inline-flex'].includes(paint.visibility?.display) ||
      (direction ? !['column', 'column-reverse'].includes(direction) : !stackSpacing)) {
    return result('stack-column-unestablished',
      'A visible column layout was not established for this wrapper.');
  }
  const branches = elements(target).map(stackBranch).filter(Boolean);
  const fields = branches.filter((branch) => branch === 'field').length;
  const evidence = { columnEvidence: direction ? 'inline-flex-direction' : 'stack-spacing-contract', branches };
  if (branches.length < 2) {
    return result('stack-single-content-branch',
      'This Stack wraps fewer than two independent content branches. The widget or field remains checkpoint context.', evidence);
  }
  if (fields === 1 && branches.every((branch) => branch === 'text' || branch === 'field')) {
    return result('stack-field-and-help',
      'This Stack groups a single field with its surrounding text, rather than distinct layout regions.', evidence);
  }
  const gap = style['row-gap'] ?? style.gap?.split(/\s+/)[0] ?? (stackSpacing ? style['--stack-gap'] : null);
  if (branches.every((branch) => branch === 'text') &&
      /^(?:normal|0(?:\.\d*0)?(?:px|rem|em|%)?)$/.test(gap ?? '')) {
    return result('stack-ungapped-text',
      'The recorded Stack is an ungapped text cluster; that does not establish a separate layout convention.', evidence);
  }
  const visible = paint.geometry?.visible;
  const full = paint.geometry?.after;
  if (!paintAttestationProof(paint).eligible || !contains(visible, full) || !contains(crop, full)) {
    return result('stack-composition-outside-crop',
      'The whole Stack is not in the attested crop, and the capture does not establish which layout branches are visible together.', evidence);
  }
  return result('stack-column-composition', null, evidence);
}

function inlineBranch(node) {
  if (node.nodeName === '#text') return node.value.trim() ? 'content' : null;
  if (!node.tagName) return null;
  const style = declarations(node);
  if (hidden(node, style) || ['absolute', 'fixed'].includes(style.position)) return null;
  if (isField(node)) return 'field';
  if (isButton(node) || node.tagName === 'a' && attr(node, 'href') !== null) return 'control';
  // Icons and dividers do not create an independent content region.
  if (['svg', 'hr'].includes(node.tagName) || attr(node, 'role') === 'separator') return null;
  if (node.tagName === 'img' && attr(node, 'alt')?.trim()) return 'content';
  const branches = (node.childNodes ?? []).map(inlineBranch).filter(Boolean);
  if (!branches.length) return null;
  return branches.includes('field') ? 'field' : branches.includes('control') ? 'control' : 'content';
}

export function assessInlineLayoutComposition(asset, proof, { capture, verifyCapture }) {
  const { source, paintAttestation: paint, crop } = asset;
  if (asset.kind !== 'context' || source?.semanticPatternId !== INLINE_LAYOUT_PATTERN ||
      proof.mode !== 'element-observation') return null;
  const result = (code, diagnostic, placement = null) => ({
    kind: 'ux-guard-composite-evidence-quality', version: 1,
    status: diagnostic ? 'context-only' : 'qualified',
    reasonCodes: [`inline-layout-${code}`], diagnostic,
    evidence: placement ? { placement } : null,
  });
  const node = capture?.(asset)?.node;
  if (!node || !verifyCapture?.(asset)) {
    return result('capture-unverified', 'The wrapper could not be tied to one full captured DOM identity and its executed archive. Keep the original sighting as context.');
  }
  let enclosedByControl = false;
  for (let ancestor = node; ancestor?.tagName; ancestor = ancestor.parentNode) {
    const role = attr(ancestor, 'role');
    if (ancestor.tagName === 'nav' || role === 'navigation') {
      return result('navigation-context', 'This wrapper is inside navigation. It does not prove an independent layout or the behavior of any navigation control.');
    }
    if (['a', 'button', 'label', 'summary'].includes(ancestor.tagName) ||
        ['button', 'link', 'tab', 'switch', 'menuitem', 'option', 'checkbox', 'radio'].includes(role)) {
      enclosedByControl = true;
    }
  }
  if (enclosedByControl) {
    return result('control-content', 'This is part of a control or its label, not a separately usable layout. The enclosing control needs its own observation.');
  }
  const style = declarations(node);
  if (hidden(node, style)) {
    return result('wrapper-hidden', 'The captured wrapper is hidden or contradicts the paint attestation.');
  }
  const direction = style['flex-direction'] ??
    style['flex-flow']?.match(/\b(?:column|row)(?:-reverse)?\b/)?.[0];
  if (direction?.startsWith('column')) {
    return result('column', 'The captured wrapper explicitly lays out a column. This is not inline-row evidence or proof for the Stack pattern.');
  }
  // The rendered Group spacing contract corroborates the default flex row.
  // A component token alone never establishes this.
  const groupSpacing = !direction && ['--group-gap', '--group-align', '--group-justify', '--group-wrap']
    .every((name) => style[name]);
  if (!['flex', 'inline-flex'].includes(paint.visibility?.display) ||
      !(direction?.startsWith('row') || groupSpacing)) {
    return result('inline-axis-unverified', 'Visible flex display alone does not establish an inline arrangement; the capture does not establish its row axis.');
  }
  if (!contains(paint.geometry?.visible, paint.geometry?.after) || !contains(crop, paint.geometry?.after)) {
    return result('incomplete-bounds', 'The crop does not contain the fully visible wrapper; keep the checkpoint as context.');
  }
  const branches = (node.childNodes ?? []).map(inlineBranch).filter(Boolean);
  if (branches.length < 2) {
    return result('single-branch', 'Fewer than two independent content branches are established; icons, separators, and empty wrappers do not qualify.');
  }
  const placement = branches.every((branch) => branch === 'control') ? 'control-group'
    : branches.includes('field') ? 'field-and-content' : 'content-group';
  return result('composition', null, placement);
}

export function createUiPatternTabReviewVariants(candidate, capture) {
  const closeByCheckpoint = new Map();
  const rows = candidate.contextCoverage?.atomicCheckpoints;
  for (const row of Array.isArray(rows) ? rows : []) {
    const key = checkpointKey(row);
    if (!key) continue;
    const controls = row.inventory?.controls;
    const unambiguous = !closeByCheckpoint.has(key) &&
      row.inventory?.version === 1 && Array.isArray(controls) &&
      controls.every((control) => hash(control?.nodeIdentityHash)) &&
      new Set(controls.map(({ nodeIdentityHash }) => nodeIdentityHash)).size === controls.length;
    closeByCheckpoint.set(key, unambiguous
      ? new Set(controls.filter(({ kind, status }) => kind === 'close' && status === 'painted')
        .map(({ nodeIdentityHash }) => nodeIdentityHash))
      : null);
  }
  return (asset, proof) => uiPatternTabReviewVariant(asset, proof, capture,
    closeByCheckpoint.get(checkpointKey({ ...asset.source, imageSha256: asset.sha256 })));
}

function uiPatternTabReviewVariant(asset, proof, capture, paintedCloseControls) {
  if (asset.source?.semanticPatternId !== TABS_PATTERN) return null;
  if (proof.mode !== 'element-observation') return null;
  const graph = capture?.(asset);
  if (!graph) return TAB_REVIEW_VARIANTS.unknown;
  const stripIdentity = asset.paintAttestation.identifyingRegions?.['tab-strip']?.strip?.identityHash;
  const strips = documentElements(graph.node).filter((node) =>
    attr(node, 'role') === 'tablist' && graph.identity(node).identityHash === stripIdentity);
  if (strips.length !== 1) return TAB_REVIEW_VARIANTS.unknown;
  const [strip] = strips;
  if (attr(strip, 'aria-owns') !== null) return TAB_REVIEW_VARIANTS.unknown;
  const shownInside = (node, boundary) => {
    for (; node?.tagName; node = node.parentNode) {
      if (hidden(node)) return false;
      if (node === boundary) return true;
    }
    return false;
  };
  const owned = (node, role) => {
    for (node = node.parentNode; node?.tagName; node = node.parentNode) {
      if (attr(node, 'role') === role) return node;
    }
    return null;
  };
  const findId = (id) => {
    const matches = id && !/\s/.test(id) ? graph.all.filter((node) => attr(node, 'id') === id) : [];
    return matches.length === 1 ? matches[0] : null;
  };
  const tabs = documentElements(strip).filter((node) =>
    attr(node, 'role') === 'tab' && owned(node, 'tablist') === strip && shownInside(node, strip));
  if (tabs.length < 2) return TAB_REVIEW_VARIANTS.unknown;
  const relationships = tabs.map((tab) => {
    const id = attr(tab, 'id');
    const panel = findId(attr(tab, 'aria-controls'));
    if (findId(id) !== tab || !panel || attr(panel, 'role') !== 'tabpanel' ||
        panel.parentNode !== strip.parentNode || attr(panel, 'aria-labelledby') !== id) return null;
    const controls = documentElements(tab).filter((node) =>
      node !== tab && owned(node, 'tab') === tab && isButton(node) && shownInside(node, tab));
    return { panel, controls };
  });
  if (relationships.includes(null)) return TAB_REVIEW_VARIANTS.unknown;
  // The recorded canvas ownership marker and a separately attested close
  // affordance identify this workspace. An arbitrary action is not "close".
  if (relationships.every(({ panel }) => attr(panel, 'data-canvas-tab-id')?.trim()) &&
      relationships.some(({ controls }) => controls.some((control) =>
        paintedCloseControls?.has(graph.identity(control).nodeIdentityHash)))) {
    return TAB_REVIEW_VARIANTS.workspace;
  }
  const externalControl = documentElements(strip).some((node) =>
    isButton(node) && owned(node, 'tablist') === strip && !tabs.includes(node) &&
    !tabs.includes(owned(node, 'tab')) && shownInside(node, strip));
  if (!externalControl &&
      ![strip, ...tabs].some((node) => /\bdelete\b/i.test(attr(node, 'aria-keyshortcuts') ?? '')) &&
      relationships.every(({ panel, controls }) =>
        attr(panel, 'data-canvas-tab-id') === null && !controls.length)) return TAB_REVIEW_VARIANTS.section;
  return TAB_REVIEW_VARIANTS.unknown;
}

export const INLINE_ACTION_REVIEW_VARIANTS = {
  command: { key: 'inline-command', label: 'Commands', patternId: 'ui-pattern.semantic.inline-command' },
  disclosure: { key: 'inline-disclosure', label: 'Expand/collapse', patternId: 'ui-pattern.semantic.inline-disclosure' },
  unknown: { key: 'unverified-inline-action', label: 'Behavior not established' },
};

// An explicit command annotation is pinned to one observation in one pack.
// It supplies intent, not approval or a claim that a click was recorded.
export function createUiPatternInlineActionReviewDetails(candidate, capture, commandObservations, { concreteDisclosure = false } = {}) {
  const annotations = new Set(commandObservations);
  const manifest = candidate.visualManifest?.sha256?.replace(/^sha256:/, '');
  const variant = (kind) => {
    const { key, label: text } = INLINE_ACTION_REVIEW_VARIANTS[kind];
    return { reviewVariant: { key, label: text } };
  };
  return (asset, proof) => {
    const patternId = asset.source?.semanticPatternId;
    if ((patternId !== INLINE_ACTION &&
        !(concreteDisclosure && patternId === INLINE_ACTION_REVIEW_VARIANTS.disclosure.patternId)) ||
        proof.mode !== 'element-observation') return null;
    const graph = capture(asset);
    const node = graph?.node;
    if (node?.tagName !== 'button' || ![null, 'button'].includes(attr(node, 'role')) ||
        asset.source.associationDiagnostic || ![null, 'false'].includes(attr(node, 'aria-haspopup')) ||
        attr(node, 'aria-pressed') !== null) return variant('unknown');

    const expanded = attr(node, 'aria-expanded');
    const controls = attr(node, 'aria-controls');
    if (expanded === null && controls === null) {
      return variant(hash(manifest) && annotations.has(`${asset.id}@${manifest}`) ? 'command' : 'unknown');
    }
    if (!['true', 'false'].includes(expanded) || !controls || /\s/.test(controls)) return variant('unknown');
    const targets = graph.all.filter((element) => attr(element, 'id') === controls);
    if (targets.length > 1 || (expanded === 'true' && targets.length !== 1) ||
        targets.some((target) => target === node || target.tagName === 'dialog' ||
          ['alertdialog', 'dialog', 'menu', 'listbox', 'tree', 'grid'].includes(attr(target, 'role')) ||
          attr(target, 'popover') !== null)) return variant('unknown');

    return {
      ...variant('disclosure'),
      reviewDisclosure: disclosurePresentation(node, controls, expanded, asset),
    };
  };
}

function disclosurePresentation(node, controls, expanded, asset) {
  const branch = [];
  let row = node.parentNode;
  for (; row?.tagName && row.tagName !== 'tr'; row = row.parentNode) branch.unshift(row);
  const body = row?.parentNode;
  const target = attr(row ?? {}, 'aria-label')?.trim() || null;
  const state = expanded === 'true' ? 'Expanded' : 'Collapsed';
  const repeat = expanded === 'false' &&
    asset.paintAttestation.semanticFacts?.interactionStable === true &&
    body?.tagName === 'tbody' && branch[0]?.tagName === 'td';
  return {
    state, target, targetId: controls,
    ...(repeat ? {
      // Same table body and action slot, same captured markup and styles, with
      // only the controlled row ID excluded. Keep every distinct row accessible.
      repeatKey: sha256(JSON.stringify(canonicalize([
        elementPath(body),
        elementPath(node).slice(elementPath(row).length),
        [row, ...branch].map((element) =>
          element.attrs.filter(({ name }) => element !== row || name !== 'aria-label')),
        documentElements(node).map((element) => [
          elementPath(element).slice(elementPath(node).length),
          element.attrs.filter(({ name }) => element !== node || name !== 'aria-controls'),
          label(element),
        ]),
      ]))),
    } : {}),
  };
}

const REPORT_MENU = 'ui-pattern.semantic.report-data-menu';
const popupRole = (value) => value === true || value === 'true' ? 'menu' :
  ['menu', 'dialog', 'listbox', 'tree', 'grid'].includes(value) ? value : null;
const uniqueById = (graph, id) => {
  const matches = id && !/\s/.test(id) ? graph.all.filter((node) => attr(node, 'id') === id) : [];
  return matches.length === 1 ? matches[0] : null;
};

function secondaryActionSurface(node) {
  if (!elements(node.parentNode).some((peer) =>
    peer !== node && isButton(peer) && !hidden(peer) &&
    !popupRole(attr(peer, 'aria-haspopup')) && attr(peer, 'aria-expanded') === null &&
    attr(peer, 'aria-pressed') === null)) return false;
  for (let parent = node.parentNode; parent?.tagName; parent = parent.parentNode) {
    if (['form', 'dialog'].includes(parent.tagName) ||
        ['dialog', 'alertdialog', 'form'].includes(attr(parent, 'role'))) return true;
    // A detail surface inside a spanning table cell can have its own task
    // actions. A button in an ordinary data row does not establish that.
    if (['td', 'th'].includes(parent.tagName) || ['cell', 'gridcell'].includes(attr(parent, 'role'))) {
      return parent.tagName === 'td' && Number(attr(parent, 'colspan')) > 1 &&
        parent.parentNode?.tagName === 'tr' && elements(parent.parentNode).length === 1 &&
        documentElements(parent).some((child) =>
          child.tagName === 'table' || attr(child, 'role') === 'table');
    }
  }
  return false;
}

function popupContinuityKey(asset, graph) {
  const s = asset.source;
  const identity = graph && attr(graph.node, 'id');
  if (!identity || uniqueById(graph, identity) !== graph.node) return null;
  const fields = [s.interfaceId, s.useCaseId, s.journeyId, s.variantId, s.route,
    graph.identity(graph.node).nodeIdentityHash];
  return fields.every((value) => typeof value === 'string' && value) ? JSON.stringify(fields) : null;
}

// Project review guidance only. The canonical candidate, audit association,
// image proof, and owner decisions still describe the original record.
export function createUiPatternSemanticAdvisories(candidate, capture, proofFor, verifyCapture) {
  const secondary = candidate.patterns.find(({ id }) => id === SECONDARY_ACTION);
  const report = candidate.patterns.find(({ id }) => id === REPORT_MENU);
  const reportContexts = (report?.visualEvidence?.assets ?? []).filter(({ kind, source }) =>
    kind === 'context' && source?.semanticPatternId === REPORT_MENU);
  const reportByTrigger = new Map();
  for (const asset of verifyCapture && reportContexts.length ? secondary?.visualEvidence?.assets ?? [] : []) {
    if (asset.kind !== 'context' || proofFor(asset).mode !== 'element-observation') continue;
    const graph = capture(asset);
    const node = graph?.node;
    if (!node || !isButton(node) || popupRole(attr(node, 'aria-haspopup')) !== 'menu' ||
        attr(node, 'aria-expanded') !== 'true') continue;
    const menu = uniqueById(graph, attr(node, 'aria-controls'));
    const triggerId = attr(node, 'id');
    const key = popupContinuityKey(asset, graph);
    const checkpoint = checkpointKey({ ...asset.source, imageSha256: asset.sha256 });
    if (!key || !checkpoint || !menu || attr(menu, 'role') !== 'menu' ||
        attr(menu, 'aria-labelledby') !== triggerId ||
        !documentElements(menu).some((item) => attr(item, 'role') === 'menuitem')) continue;
    const matches = reportContexts.filter((record) =>
      record.sha256 === asset.sha256 &&
      record.source.domRef?.path === asset.source.domRef.path &&
      record.source.domRef?.sha256 === asset.source.domRef.sha256 &&
      checkpointKey({ ...record.source, imageSha256: record.sha256 }) === checkpoint &&
      record.source.runtime?.role === 'menu' &&
      record.source.runtime.nativeSemantics?.tag === menu.tagName &&
      record.source.runtime.accessibility?.labelledBy === triggerId &&
      (!record.paintAttestation?.identityStable ||
        capture(record)?.node === menu));
    if (matches.length === 1 && verifyCapture(asset) && verifyCapture(matches[0])) {
      const entries = reportByTrigger.get(key) ?? new Set();
      entries.add(matches[0].id);
      reportByTrigger.set(key, entries);
    }
  }

  return (asset) => {
    if (asset.kind !== 'context' || asset.source?.semanticPatternId !== SECONDARY_ACTION) return null;
    const runtime = asset.source.runtime ?? {};
    const facts = asset.paintAttestation?.semanticFacts;
    const graph = capture(asset);
    const node = graph?.node;
    const button = node ? isButton(node) : runtime.role === 'button' ||
      runtime.nativeSemantics?.tag === 'button' || facts?.button === true;
    if (!button) return null;
    const popup = popupRole(node ? attr(node, 'aria-haspopup') :
      facts?.hasPopup ?? runtime.accessibility?.ariaHasPopup);
    const scoped = (key, text, code, diagnostic, relatedPattern) => ({
      reviewVariant: { key: `secondary-${key}`, label: text },
      semanticAdvisories: [{ code, diagnostic, ...(relatedPattern ? { relatedPattern } : {}) }],
    });
    if (popup) {
      const related = popup === 'menu' && reportByTrigger.get(popupContinuityKey(asset, graph));
      if (related?.size === 1 && verifyCapture(asset)) {
        return scoped('report-menu', 'Report menu triggers', 'secondary-action-popup-trigger',
          'A bound capture ties this trigger to the Report and data menu. The related record keeps its own proof status; this crop alone does not establish secondary-action usage.',
          { id: report.id, name: report.name, observationId: [...related][0] });
      }
      return scoped(`${popup}-trigger`, `${popup === 'dialog' ? 'Dialog/popover' : `${popup[0].toUpperCase()}${popup.slice(1)}`} triggers`,
        'secondary-action-popup-trigger', `Declared popup: ${popup}. A popup declaration and shared button treatment do not establish its purpose or prove secondary-action usage.`);
    }
    if (node && [null, 'false'].includes(attr(node, 'aria-haspopup')) &&
        attr(node, 'aria-expanded') === null && attr(node, 'aria-controls') === null &&
        attr(node, 'aria-pressed') === null && secondaryActionSurface(node)) {
      return scoped('surface-action', 'Task-surface actions', 'secondary-action-task-surface',
        'The control is paired with another action on a task surface. This supports reviewing the secondary treatment in context; the capture does not expose the click handler.');
    }
    return scoped('unverified-usage', 'Usage not established', 'secondary-action-usage-unverified',
      'The capture does not establish what this control does. Check its handler or interaction evidence before treating this as an example of secondary-action usage.');
  };
}

const controlKinds = ['sort', 'tab', 'pagination', 'close'];
const hash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function checkpointKey(value) {
  const fields = ['useCaseId', 'journeyId', 'variantId', 'step', 'checkpoint'];
  if (fields.some((key) => typeof value?.[key] !== 'string' || !value[key])) {
    return null;
  }
  const image = typeof value.imageSha256 === 'string'
    ? value.imageSha256.replace(/^sha256:/, '')
    : null;
  if (!hash(image)) return null;
  return JSON.stringify([...fields.map((key) => value[key]), image]);
}

export function uiPatternAtomicCoverage(candidate) {
  const checkpoints = new Map();
  const unkeyed = new Set();
  for (const entry of [...candidate.patterns, ...(candidate.implementationVariants ?? [])]) {
    for (const asset of entry.visualEvidence?.assets ?? []) {
      if (asset.kind !== 'context') continue;
      const key = checkpointKey({ ...asset.source, imageSha256: asset.sha256 });
      if (!key) {
        unkeyed.add(asset.id);
        continue;
      }
      const row = checkpoints.get(key) ?? { linked: new Set(), completeLinkage: true };
      const identity = asset.paintAttestation?.semanticFacts?.nodeIdentityHash;
      if (hash(identity)) row.linked.add(identity);
      else row.completeLinkage = false;
      checkpoints.set(key, row);
    }
  }

  const inventories = new Map();
  const rows = candidate.contextCoverage?.atomicCheckpoints;
  for (const row of Array.isArray(rows) ? rows : []) {
    const key = checkpointKey(row);
    if (!key || !checkpoints.has(key)) continue;
    // Ambiguous inventory is unavailable, not an empty checkpoint.
    inventories.set(key, inventories.has(key) ? null : row.inventory);
  }
  const byKind = Object.fromEntries(controlKinds.map((kind) =>
    [kind, { observed: 0, potential: 0, notReviewable: 0, examples: [] }],
  ));
  let recordedCheckpoints = 0;
  let unlinkedCheckpoints = 0;
  for (const [key, { linked, completeLinkage }] of [...checkpoints].sort(([a], [b]) => a.localeCompare(b))) {
    const inventory = inventories.get(key);
    if (inventory?.version !== 1 || !Array.isArray(inventory.controls)) continue;
    if (inventory.controls.some((control) =>
      !controlKinds.includes(control?.kind) || !hash(control.nodeIdentityHash) ||
      !['painted', 'clipped', 'not-painted', 'unstable'].includes(control.status) ||
      typeof control.label !== 'string'
    )) continue;
    const ids = new Set(inventory.controls.map(({ nodeIdentityHash }) => nodeIdentityHash));
    if (ids.size !== inventory.controls.length) continue;
    recordedCheckpoints += 1;
    if (!completeLinkage) unlinkedCheckpoints += 1;
    const [useCaseId, journeyId, variantId, step, checkpoint] = JSON.parse(key);
    for (const control of [...inventory.controls].sort((a, b) =>
      a.nodeIdentityHash.localeCompare(b.nodeIdentityHash))) {
      if (linked.has(control.nodeIdentityHash)) byKind[control.kind].observed += 1;
      else if (control.status !== 'painted') byKind[control.kind].notReviewable += 1;
      else if (completeLinkage) {
        byKind[control.kind].potential += 1;
        if (byKind[control.kind].examples.length < 3) {
          byKind[control.kind].examples.push({
            label: control.label || 'No label recorded',
            useCaseId, journeyId, variantId, step, checkpoint,
          });
        }
      }
    }
  }
  return {
    recordedCheckpoints,
    unavailableCheckpoints: checkpoints.size - recordedCheckpoints,
    unlinkedCheckpoints,
    unkeyedObservations: unkeyed.size,
    byKind,
  };
}
