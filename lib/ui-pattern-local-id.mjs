import { html as htmlNames, parse } from 'parse5';
import { canonicalJson, sha256 } from './run-contract.mjs';
import {
  attr, capturedDomResolver, capturedPaintIdentity, documentElements, elementPath as path, label,
} from './ui-pattern-captured-dom.mjs';

const { HTML } = htmlNames.NS;
const RELATIONSHIPS = { labelledBy: 'aria-labelledby', describedBy: 'aria-describedby' };
const simpleId = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value);
export const NOTIFICATION_INSTANCE_ID = 'notification-instance-id';

function nodeMatchesPaint(node, paint) {
  const { identityHash, nodeIdentityHash } = capturedPaintIdentity(node);
  return identityHash === paint.identityHash && nodeIdentityHash === paint.semanticFacts?.nodeIdentityHash;
}

export function capturedLocalRelationship(asset, html, { contextAnchor = false } = {}) {
  const source = asset?.source;
  const runtime = source?.runtime;
  const paint = asset?.paintAttestation;
  const accessibility = runtime?.accessibility;
  const validMode = contextAnchor
    ? asset?.evidenceMode === 'checkpoint-context' && paint?.outcome === 'rejected'
    : asset?.evidenceMode === 'element-observation' && paint?.outcome === 'painted';
  if (!accessibility || !runtime.state || !runtime.nativeSemantics || !validMode ||
      typeof html !== 'string' || sha256(html) !== source?.domRef?.sha256 ||
      !paint.identityStable || !paint.geometryStable ||
      paint.version !== 2 || paint.semanticFacts?.interactionStable !== true ||
      paint.semanticFacts.button !== false || paint.semanticFacts.hasPopup !== null ||
      ['busy', 'disabled', 'expanded', 'pressed', 'selected'].some((key) => runtime.state[key] !== false) ||
      Object.values(runtime.state).some((value) => value !== false)) return null;
  const graph = parse(html);
  const all = documentElements(graph);
  const matches = all.filter((node) => node.namespaceURI === HTML &&
    node.tagName === runtime.nativeSemantics.tag && attr(node, 'role') === runtime.role &&
    nodeMatchesPaint(node, paint));
  if (matches.length !== 1) return null;
  const [node] = matches;
  const fields = Object.entries(RELATIONSHIPS).filter(([field]) => accessibility[field] != null);
  // Only a single, local text relationship is understood. Bare IDs, IDREF
  // lists, external targets, and interactive/hidden subgraphs are not aliases.
  if (fields.length !== 1) return null;
  const [[field, attribute]] = fields;
  const reference = accessibility[field];
  const id = attr(node, 'id');
  if (!simpleId(reference) || (id !== null && !simpleId(id)) || id === reference ||
      (id && all.filter((target) => attr(target, 'id') === id).length !== 1) ||
      node.tagName !== runtime.nativeSemantics.tag || attr(node, 'role') !== runtime.role ||
      attr(node, 'type') !== runtime.nativeSemantics.type ||
      (label(node).slice(0, 240) || null) !== accessibility.text ||
      [['aria-label', 'ariaLabel'], ['aria-description', 'ariaDescription'],
        ['title', 'title'], ...Object.entries(RELATIONSHIPS).map(([k, v]) => [v, k])]
        .some(([name, key]) => attr(node, name) !== (accessibility[key] ?? null))) return null;
  const targets = all.filter((target) => attr(target, 'id') === reference);
  if (targets.length !== 1 || !label(targets[0])) return null;
  const [target] = targets;
  const graphElements = documentElements(node);
  if (target === node || target.namespaceURI !== HTML || !graphElements.includes(target) ||
      graphElements.some((entry) => entry.content ||
        ['hidden', 'inert', 'tabindex', 'contenteditable', 'href', 'aria-hidden',
          'aria-controls', 'aria-owns', 'aria-activedescendant'].some((name) => attr(entry, name) !== null) ||
        /^(?:button|input|select|textarea|script|style|iframe)$/.test(entry.tagName))) return null;
  return { graph, node, target, id, reference, field, attribute };
}

// Search the whole capture, including template contents and encoded references.
function idsAreLocal(root, renamed, allowed) {
  const mentions = (value) => {
    // Include HTML URL fragments and CSS escapes, whose decoded spelling
    // would otherwise evade the check. Local IDs accepted above are ASCII.
    const decoded = value.replace(/%([a-f0-9]{2})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
      .replace(/\\(?:([a-f0-9]{1,6})\s?|([^\r\n]))/gi, (_, hex, escaped) =>
        hex ? String.fromCharCode(parseInt(hex, 16)) : escaped);
    return renamed.some((token) => value.includes(token) || decoded.includes(token));
  };
  const visit = (node) => {
    if (node.content && !visit(node.content)) return false;
    if (node.nodeName === '#text' && mentions(node.value)) return false;
    if ((node.attrs ?? []).some(({ namespace, name, value }) =>
      mentions(value) && (namespace || !allowed(node, name)))) return false;
    return (node.childNodes ?? []).every(visit);
  };
  return visit(root);
}

export function equivalentLocalRelationships(previous, current) {
  if (!previous || !current || previous.field !== current.field ||
      previous.reference === current.reference ||
      Boolean(previous.id) !== Boolean(current.id) ||
      canonicalJson(path(previous.node)) !== canonicalJson(path(current.node)) ||
      canonicalJson(path(previous.target)) !== canonicalJson(path(current.target))) return false;
  const renamed = [previous.reference, current.reference];
  if (previous.id !== current.id) renamed.push(previous.id, current.id);
  if (![previous, current].every(side => idsAreLocal(side.graph, renamed, (node, name) =>
    (node === side.node && [side.attribute, 'id'].includes(name)) || (node === side.target && name === 'id')))) return false;
  const project = (side, node) => [
    node.nodeName,
    node.namespaceURI ?? null,
    node.value ?? node.data ?? null,
    (node.attrs ?? []).map(({ name, namespace, prefix, value }) => [
      namespace ?? null, prefix ?? null, name,
      node === side.node && name === side.attribute ? ['local-target'] :
        node === side.target && name === 'id' ? ['local-target'] :
          node === side.node && name === 'id' && previous.id !== current.id ? ['local-root'] : value,
    ]).sort((a, b) => canonicalJson(a).localeCompare(canonicalJson(b))),
    (node.childNodes ?? []).map((child) => project(side, child)),
  ];
  return canonicalJson(project(previous, previous.node)) === canonicalJson(project(current, current.node));
}

const instanceToken = /^([a-z][a-z0-9_-]*-)([a-z0-9]{8,32})$/;

// Only an adapter-classified passive notification in a captured portal is
// eligible. Token shape is not the proof: both DOMs, action, scope and
// pixels must agree. No assertion is made about descendant control behavior.
export function capturedNotificationInstance(asset, html) {
  const { runtime, semanticSubtype } = asset.source;
  const { semanticFacts } = asset.paintAttestation ?? {};
  const accessibility = runtime?.accessibility;
  if (!runtime?.adapter || runtime.component !== 'Notification' ||
      runtime.role !== 'alert' || runtime.nativeSemantics?.tag !== 'div' ||
      runtime.ancestry?.notification !== true || semanticSubtype !== 'notification-toast' ||
      !accessibility?.text || [accessibility.labelledBy, accessibility.describedBy].some(value => value != null) ||
      !runtime.state || Object.values(runtime.state).some(value => value !== false) ||
      semanticFacts?.button !== false || semanticFacts.hasPopup !== null || semanticFacts.interactionStable !== true) return null;
  const captured = capturedDomResolver(() => html)(asset);
  if (!captured) return null;
  const { node, all } = captured;
  const id = attr(node, 'id');
  const token = instanceToken.exec(id ?? '');
  if (!token ||
      all.filter(element => attr(element, 'id') === id).length !== 1 ||
      all.some(element => element !== node && element.tagName === node.tagName &&
        attr(element, 'role') === runtime.role && label(element) === label(node)) ||
      label(node).slice(0, 240) !== accessibility.text ||
      [['aria-label', 'ariaLabel'], ['aria-description', 'ariaDescription'],
        ['aria-labelledby', 'labelledBy'], ['aria-describedby', 'describedBy'], ['title', 'title']]
        .some(([name, key]) => attr(node, name) !== (accessibility[key] ?? null))) return null;
  const lineage = [];
  for (let ancestor = node.parentNode; ancestor?.tagName; ancestor = ancestor.parentNode) lineage.push(ancestor);
  const portal = lineage.findIndex(ancestor => attr(ancestor, 'data-portal') === 'true');
  if (portal < 1 || !lineage.slice(0, portal).some(ancestor => attr(ancestor, 'data-position')?.trim())) return null;
  const descendants = documentElements(node);
  const controls = descendants.filter(element => element.tagName === 'button');
  if (controls.length > 1 || controls.some(element => attr(element, 'type') !== 'button') ||
      descendants.some(element => element.content ||
        /^(?:a|form|input|select|textarea|iframe|script|style)$/.test(element.tagName) ||
        element.attrs.some(({ name }) => /^on/i.test(name) ||
          /^(?:href|contenteditable|tabindex|aria-controls|aria-owns|aria-haspopup|aria-activedescendant)$/.test(name)))) return null;
  return { node, id, lineage, prefix: token[1], tokenLength: token[2].length };
}

export function equivalentNotificationInstances(previous, current) {
  if (!previous || !current || previous.id === current.id ||
      previous.prefix !== current.prefix || previous.tokenLength !== current.tokenLength ||
      canonicalJson(path(previous.node)) !== canonicalJson(path(current.node))) return false;
  const renamed = [previous.id, current.id];
  const attributeSignature = (attrs = []) => attrs.map(({ namespace, prefix, name, value }) =>
    [namespace ?? null, prefix ?? null, name, value]).sort((a, b) => canonicalJson(a).localeCompare(canonicalJson(b)));
  const signature = (side) => {
    const project = (node) => [node.nodeName, node.namespaceURI ?? null, node.value ?? node.data ?? null,
      attributeSignature(node === side.node ? node.attrs.filter(({ name, namespace }) => name !== 'id' || namespace) : node.attrs),
      (node.childNodes ?? []).map(project)];
    return canonicalJson({
      ancestors: side.lineage.map(node => [node.tagName, node.namespaceURI, attributeSignature(node.attrs)]),
      subtree: project(side.node),
    });
  };
  return [previous, current].every(side => idsAreLocal(side.lineage.at(-1), renamed,
    (node, name) => side.node === node && name === 'id')) && signature(previous) === signature(current);
}
