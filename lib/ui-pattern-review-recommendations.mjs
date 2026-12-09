import { attr, documentElements, elements, label } from './ui-pattern-captured-dom.mjs';
import { canonicalJson } from './run-contract.mjs';
import { BADGE_PATTERN } from './badge-evidence.mjs';

const navigation = 'ui-pattern.semantic.application-navigation';
const individual = (code, reason) => ({ kind: 'individual', code, reason });
const suggest = (code, reason, target) => ({ kind: 'recommend', code, reason, target });
const normalized = text => (text ?? '').replace(/\s+/g, ' ').trim();
const simplePath = /^\/(?!\/)[^\\?#\s]*$/;
const isNav = node => node.tagName === 'nav' || attr(node, 'role') === 'navigation';
const isAction = node => ['a', 'button', 'input', 'select', 'textarea', 'summary'].includes(node.tagName) ||
  ['button', 'link', 'tab', 'menuitem', 'option', 'switch', 'checkbox'].includes(attr(node, 'role')) ||
  ['href', 'aria-haspopup', 'aria-pressed', 'aria-controls', 'aria-expanded'].some(name => attr(node, name) !== null);
const ancestry = node => {
  const chain = [];
  for (let parent = node.parentNode; parent?.tagName; parent = parent.parentNode) chain.push(parent);
  return chain;
};

function badgeRecommendation(node, runtime) {
  if ([...documentElements(node), ...ancestry(node)].some(isAction)) {
    return individual('inside-action', 'This badge is inside an action or is interactive. The capture does not establish a standalone status.');
  }
  if (runtime.component !== 'Badge' || !label(node)) {
    return individual('badge-purpose', 'The capture does not establish a text-backed status badge.');
  }
  if (attr(node, 'role') === 'status') {
    return suggest('explicit-status', 'The captured badge has an explicit status role.', label(node));
  }
  const chain = ancestry(node);
  const cell = chain.find(parent => parent.tagName === 'td');
  const row = cell?.parentNode;
  const table = chain.find(parent => parent.tagName === 'table');
  const heads = elements(table).filter(el => el.tagName === 'thead');
  const [head] = heads;
  const headerRows = elements(head);
  const columns = elements(headerRows[0]);
  const cells = elements(row);
  const index = cells.indexOf(cell);
  const simpleSpan = el => ['colspan', 'rowspan'].every(name => [null, '1'].includes(attr(el, name)));
  if (row?.tagName === 'tr' && index >= 0 && heads.length === 1 && headerRows.length === 1 &&
      columns.length === cells.length && columns.every(el => el.tagName === 'th' && simpleSpan(el)) &&
      cells.every(el => el.tagName === 'td' && simpleSpan(el)) &&
      cell.attrs.every(({ name }) => name !== 'headers') && label(cell) === label(node) &&
      [null, 'col'].includes(attr(columns[index], 'scope')) && /(?:^|\s)(?:state|status)$/i.test(label(columns[index]))) {
    return suggest('state-column', 'The badge is the value of an explicitly labeled State or Status column.', label(node));
  }
  return individual('badge-purpose', 'The text may convey status, but the capture has neither an explicit status role nor an unambiguous State or Status column.');
}

function navigationRecommendation(node, runtime, graph, surfaces) {
  if (isNav(node)) return individual('whole-landmark', 'This capture is a whole navigation landmark, not one destination or section control.');
  const parents = ancestry(node);
  const name = normalized(attr(node, 'aria-label') ?? label(node));
  const nav = parents.find(isNav);
  const href = attr(node, 'href');
  if (node.tagName !== 'a' || (runtime.role && runtime.role !== 'link') || !name || !simplePath.test(href ?? '')) {
    return individual('no-destination', 'This capture does not show a named link with an internal destination.');
  }
  const localNavigation = el => ['main', 'article', 'dialog', 'ol'].includes(el.tagName) ||
    ['main', 'dialog', 'tab', 'tablist', 'menu', 'menubar'].includes(attr(el, 'role')) ||
    ['aria-haspopup', 'aria-selected', 'aria-controls'].some(key => attr(el, key) !== null);
  const landmarkName = el => [attr(el, 'aria-label'), ...(attr(el, 'aria-labelledby') ?? '').split(/\s+/)
    .filter(Boolean).map(id => {
      const matches = graph.all.filter(element => attr(element, 'id') === id);
      return matches.length === 1 ? label(matches[0]) : '';
    })].filter(Boolean).join(' ');
  if (!nav || parents.some(localNavigation) || localNavigation(node) ||
      parents.filter(isNav).some(el => /\bbreadcrumbs?\b/i.test(landmarkName(el)))) {
    return individual('local-or-unknown-navigation', 'The link is in local content, a breadcrumb, tabs or another control, or lacks standalone application navigation context.');
  }
  if (['download', 'aria-disabled'].some(key => attr(node, key) !== null) ||
      ![null, '_self'].includes(attr(node, 'target'))) {
    return individual('link-behavior', 'This link has behavior that is not established as an ordinary navigation destination.');
  }
  const matches = surfaces.filter(surface => surface.route === href && !surface.hidden && normalized(surface.label) === name);
  if (matches.length !== 1) {
    return individual('unregistered-target', 'No unique destination with this name and path is established by the configured navigation source.');
  }
  if (documentElements(nav).filter(element => element.tagName === 'a' && attr(element, 'href') === href &&
      normalized(attr(element, 'aria-label') ?? label(element)) === name).length !== 1) {
    return individual('ambiguous-target', 'More than one link in this landmark has the same name and destination.');
  }
  if (matches[0].destination) {
    return suggest('registered-destination', 'The named link is in the application navigation landmark and matches a configured destination.', `${name} → ${href}`);
  }
  const sectionChildren = elements(node.parentNode).filter(sibling => sibling !== node).flatMap(documentElements);
  const hasChild = sectionChildren.some(element => {
    const path = attr(element, 'href');
    return element.tagName === 'a' && path?.startsWith(`${href}/`) &&
      surfaces.filter(surface => !surface.hidden && surface.destination && surface.route === path &&
        normalized(surface.label) === normalized(attr(element, 'aria-label') ?? label(element))).length === 1;
  });
  return hasChild
    ? suggest('registered-section', 'The registered section contains a matching child destination in its own navigation group.', `${name} → ${href}`)
    : individual('section-purpose', 'The registered item is a section, but the capture does not establish a child destination in its group.');
}

// Presentation only. Never creates a disposition, changes a receipt/binding,
// or removes an individual choice or a proof gap.
export function evidenceRecommendations({ rows, candidate, decisions, assets, capture, surfaces = [], verifyImage }) {
  const result = {};
  for (const row of rows) {
    if (row.previous || ![BADGE_PATTERN, navigation].includes(row.patternId)) continue;
    const pattern = candidate.patterns.find(record => record.id === row.patternId);
    const decision = decisions[row.patternId];
    if (decision?.status !== 'approved' || !pattern ||
        canonicalJson([...(decision.allowedContexts ?? [])].sort()) !== canonicalJson([...(pattern.allowedContexts ?? [])].sort())) {
      result[row.id] = individual('approved-scope', 'The approved context has additional scope restrictions that need individual review.');
      continue;
    }
    const asset = assets.get(row.id);
    const source = asset?.source;
    const runtime = source?.runtime;
    const variant = candidate.implementationVariants?.find(v => v.id === source?.patternVariantId);
    if (!runtime || source.semanticClassification !== 'classified' || source.semanticPatternId !== row.patternId ||
        !variant || variant.matcher.component !== runtime.component ||
        !pattern.implementationVariants?.some(v => v.patternId === variant.id)) {
      result[row.id] = individual('source-association', 'A matching configured implementation variant is not established for this capture.');
      continue;
    }
    const paint = asset.paintAttestation;
    const graph = capture(asset);
    if (asset.evidenceMode !== 'element-observation' || !graph ||
        runtime.accessibility?.text !== (label(graph.node).slice(0, 240) || null) ||
        (runtime.accessibility?.ariaLabel ?? null) !== attr(graph.node, 'aria-label') ||
        paint?.outcome !== 'painted' || paint.semanticFacts?.interactionStable !== true ||
        !paint.geometryStable || paint.geometry.intersectionRatio !== 1 ||
        !(paint.hitTest?.samples > 0) || paint.hitTest.targetHits !== paint.hitTest.samples ||
        !verifyImage(asset)) {
      result[row.id] = individual('unverified-paint', 'The exact target is not fully visible and independently verified in this capture.');
      continue;
    }
    result[row.id] = row.patternId === BADGE_PATTERN
      ? badgeRecommendation(graph.node, runtime)
      : navigationRecommendation(graph.node, runtime, graph, surfaces);
  }
  return result;
}
