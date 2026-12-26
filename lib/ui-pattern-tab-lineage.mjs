import { attr, documentElements, elementPath, elements, label } from './ui-pattern-captured-dom.mjs';
import { canonicalJson, sha256 } from './run-contract.mjs';

export function fullyPaintedObservation({ width, height, paintAttestation: paint }) {
  const { geometry, hitTest } = paint ?? {};
  return Boolean(paint?.identityStable && geometry?.viewport?.width === width &&
    geometry.viewport.height === height && geometry.intersectionRatio === 1 &&
    canonicalJson(geometry.after) === canonicalJson(geometry.visible) &&
    hitTest?.samples > 0 && hitTest.targetHits === hitTest.samples);
}

// This relation only supports adapter-captured tabs with a shared ID
// namespace, opaque instance segment and stable suffixes. Token shape is
// not the proof. Resolve typed edges on each side before comparing them;
// never replace text, CSS, arbitrary attributes or ID substrings.
const instanceToken = /^([a-z][a-z0-9]*)-([a-z0-9]{9})(-[a-z0-9_-]+)?$/;
const idRefs = new Set([
  'aria-activedescendant', 'aria-controls', 'aria-describedby', 'aria-details', 'aria-errormessage',
  'aria-flowto', 'aria-labelledby', 'aria-owns', 'for', 'form', 'headers', 'list',
]);
const role = node => attr(node, 'role');

// Do not invent a label from the ancestor's text. In a complete snapshot a
// missing or ambiguous IDREF is still a broken relationship for lineage.
export function capturedTabContextIssue(graph) {
  if (!graph) return 'context-unavailable';
  for (let node = graph.node.parentNode; node?.tagName; node = node.parentNode) {
    const refs = attr(node, 'aria-labelledby');
    if (refs === null) continue;
    for (const id of refs.trim().split(/\s+/)) {
      const count = graph.all.filter(candidate => attr(candidate, 'id') === id).length;
      if (count !== 1) return count ? 'ambiguous-context-label' : 'missing-context-label';
    }
  }
  return null;
}

export function capturedTabLineage(asset, graph, { contextAnchor = false } = {}) {
  const { runtime } = asset.source;
  if (!graph || !runtime?.adapter || runtime.component !== 'Tabs') return null;
  const region = asset.paintAttestation.identifyingRegions?.['tab-strip'];
  const attests = (node, paint) => paint?.identityHash &&
    graph.identity(node).identityHash === paint.identityHash &&
    (!paint.semanticFacts?.nodeIdentityHash ||
      graph.identity(node).nodeIdentityHash === paint.semanticFacts.nodeIdentityHash) &&
    graph.all.filter(n => n.tagName === node.tagName &&
      graph.identity(n).identityHash === paint.identityHash).length === 1;
  const strips = contextAnchor
    ? elements(graph.node).filter(node => role(node) === 'tablist')
    : role(graph.node) === 'tablist' && region?.status === 'recorded' &&
      attests(graph.node, region.strip) ? [graph.node] : [];
  if (strips.length !== 1) return null;
  const [strip] = strips;
  const owner = strip.parentNode;
  const ownerId = attr(owner, 'id');
  const ownerToken = instanceToken.exec(ownerId);
  if (!ownerToken || ownerToken[3] || attr(strip, 'aria-owns') !== null) return null;
  const generated = value => {
    const token = instanceToken.exec(value);
    return token?.[1] === ownerToken[1] ? token : null;
  };
  const ids = new Map(), refs = new Map(), names = new Map();
  const index = (map, key, value) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  };
  for (const node of graph.all) {
    const id = attr(node, 'id'), name = attr(node, 'name');
    if (id) index(ids, id, node);
    if (generated(name)) index(names, name, node);
    for (const { name, value } of node.attrs) {
      if (idRefs.has(name)) {
        value.trim().split(/\s+/).forEach(id => index(refs, id, [node, name]));
      } else if (['href', 'xlink:href'].includes(name) && value.includes('#')) {
        index(refs, value.slice(value.lastIndexOf('#') + 1), [node, name]);
      }
    }
  }
  const target = id => ids.get(id)?.length === 1 ? ids.get(id)[0] : null;
  if (target(ownerId) !== owner) return null;
  const accessibleName = node => {
    const ref = attr(node, 'aria-labelledby');
    if (ref === null) return (attr(node, 'aria-label') ?? label(node)).trim();
    const terms = ref.trim().split(/\s+/).map(target);
    return terms.every(Boolean) ? terms.map(label).join(' ').trim() : null;
  };
  if (accessibleName(strip) === null) return null;
  const tabs = documentElements(strip).filter(node => role(node) === 'tab');
  if (tabs.length < 2 || documentElements(strip).some(node => node !== strip && role(node) === 'tablist')) return null;
  const selected = tabs.filter(node => attr(node, 'aria-selected') === 'true');
  if (selected.length !== 1 || tabs.some(node => !['true', 'false'].includes(attr(node, 'aria-selected'))) ||
      (!contextAnchor && !attests(selected[0], region.selected))) return null;
  const keys = new Set(), purposes = new Set();
  const panels = tabs.map(tab => {
    const id = attr(tab, 'id'), controls = attr(tab, 'aria-controls');
    const key = id?.startsWith(`${ownerId}-tab-`) && id.slice(ownerId.length + 5);
    const panel = target(controls);
    const purpose = accessibleName(tab);
    if (!key || keys.has(key) || !purpose || purposes.has(purpose) || target(id) !== tab ||
        controls !== `${ownerId}-panel-${key}` || !panel || role(panel) !== 'tabpanel' || panel.parentNode !== owner ||
        attr(panel, 'aria-labelledby') !== id || attr(tab, 'aria-owns') !== null ||
        !panel.childNodes.some(child => child.tagName || child.value?.trim())) return null;
    keys.add(key);
    purposes.add(purpose);
    return panel;
  });
  if (panels.includes(null) || elements(owner).filter(node => role(node) === 'tabpanel').length !== panels.length) return null;

  const path = elementPath;
  const projectionRoots = [strip, ...panels];
  const contained = new Set(projectionRoots.flatMap(documentElements));
  const ancestors = [];
  for (let node = owner; node?.tagName; node = node.parentNode) ancestors.push(node);
  let invalid = false;
  const rank = nodes => nodes.map(path);
  const bindings = new Map();
  const binding = id => {
    const token = generated(id);
    if (!token) return id;
    const node = target(id);
    if (!node) {
      invalid = true;
      return id;
    }
    if (!bindings.has(id)) bindings.set(id, [
      token[3] ?? '', path(node), role(node), attr(node, 'aria-label'), attr(node, 'data-canvas-tab-id'),
      role(node) === 'tab' ? [accessibleName(node), attr(node, 'aria-selected'), attr(node, 'aria-disabled'),
        attr(node, 'disabled')] : null,
      // Bind incoming ID references too, including a surrounding tab that
      // controls an ancestor panel. A broken or switched edge cannot compare.
      (refs.get(id) ?? []).map(([from, name]) => [path(from), name, role(from),
        attr(from, 'aria-selected'), attr(from, 'aria-disabled'), attr(from, 'aria-label'),
        role(from) === 'tab' ? label(from) : null]),
    ]);
    return bindings.get(id);
  };
  const attributes = node => Object.fromEntries(node.attrs.map(({ name, value, namespace }) => {
    const key = namespace ? `${namespace}:${name}` : name;
    if (namespace) return [key, value];
    if (name === 'id') return [key, binding(value)];
    if (idRefs.has(name)) return [key, value.trim().split(/\s+/).map(binding)];
    if (name === 'name' && generated(value)) {
      const members = names.get(value);
      if (members.some(n => !contained.has(n) || n.tagName !== 'input' || attr(n, 'type') !== 'radio' ||
          attr(n, 'form') !== null)) invalid = true;
      return [key, [generated(value)[3] ?? '', rank(members)]];
    }
    return [key, value];
  }));
  const tree = node => node.tagName
    ? [node.namespaceURI, node.tagName, attributes(node), (node.content ?? node).childNodes.map(tree)]
    : [node.nodeName, node.value ?? node.data ?? null];
  const context = ancestors.map(node => {
    const named = attr(node, 'aria-labelledby') !== null || attr(node, 'aria-label') !== null;
    const name = named ? accessibleName(node) : null;
    if (named && name === null) invalid = true;
    return [path(node), name, attributes(node)];
  });
  const projection = [ownerToken[1], accessibleName(strip), tabs.map(accessibleName), context,
    projectionRoots.map(node => [path(node), tree(node)])];
  return !invalid ? { ownerId, sha256: `sha256:${sha256(projection)}` } : null;
}
