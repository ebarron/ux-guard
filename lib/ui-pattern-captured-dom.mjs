import { html as htmlNames, parse } from 'parse5';
import { sha256 } from './run-contract.mjs';

const { HTML } = htmlNames.NS;
export const attr = (node, name) =>
  node.attrs?.find((item) => item.name === name && !item.namespace)?.value ?? null;
export const elements = (node) => (node?.childNodes ?? []).filter(({ tagName }) => tagName);
const text = (node) => node.nodeName === '#text' ? node.value :
  (node.childNodes ?? []).map(text).join('');
export const label = (node) => text(node).replace(/\s+/g, ' ').trim();

export function documentElements(root) {
  const found = [];
  const visit = (node) => {
    if (node.tagName) found.push(node);
    for (const child of node.childNodes ?? []) visit(child);
  };
  visit(root);
  return found;
}

export function elementPath(node) {
  const result = [];
  while (node?.tagName) {
    result.unshift([node.tagName, elements(node.parentNode).indexOf(node)]);
    node = node.parentNode;
  }
  return result;
}

// Reconstruct the existing collector identities from the exact capture, not
// from a selector guessed with a label, component styling, or a generated ID.
export function capturedPaintIdentity(node) {
  const position = elementPath(node);
  const identity = JSON.stringify({
    path: position.slice(-10).map(([tag, index]) => `${tag}:nth-child(${index + 1})`),
    tag: node.tagName,
    id: attr(node, 'id') || null,
    role: attr(node, 'role'),
    type: attr(node, 'type'),
    name: attr(node, 'name'),
    testId: attr(node, 'data-testid'),
    ariaLabel: attr(node, 'aria-label'),
    text: label(node).slice(0, 160),
  });
  return {
    identityHash: sha256(identity).slice(0, 24),
    nodeIdentityHash: sha256(
      `${position.map(([tag, index]) => `${tag}:${index}`).join('/')}\n${identity}`,
    ),
  };
}

// Cache only within one review or normalization pass. An absent, changed, or
// ambiguous snapshot cannot contribute structural claims.
export function capturedDomResolver(resolveDomSnapshot) {
  const documents = new Map();
  return (asset) => {
    const ref = asset.source?.domRef;
    const runtime = asset.source?.runtime;
    const paint = asset.paintAttestation;
    if (typeof resolveDomSnapshot !== 'function' || typeof ref?.path !== 'string' ||
        typeof ref.sha256 !== 'string' || typeof runtime?.nativeSemantics?.tag !== 'string' ||
        paint?.version !== 2 || !paint.identityStable || !paint.semanticFacts?.nodeIdentityHash) return null;
    const key = JSON.stringify([ref.path, ref.sha256]);
    if (!documents.has(key)) {
      let document = null;
      try {
        const html = resolveDomSnapshot(ref, asset);
        if (typeof html === 'string' && sha256(html) === ref.sha256.replace(/^sha256:/, '')) {
          const all = documentElements(parse(html));
          const identities = new WeakMap();
          const identity = (node) => {
            if (!identities.has(node)) identities.set(node, capturedPaintIdentity(node));
            return identities.get(node);
          };
          document = { all, identity };
        }
      } catch {
        // The resolver reports unavailable or unverifiable bytes.
      }
      documents.set(key, document);
    }
    const document = documents.get(key);
    if (!document) return null;
    const matches = document.all.filter((node) => {
      if (node.namespaceURI !== HTML || node.tagName !== runtime.nativeSemantics.tag ||
          attr(node, 'role') !== (runtime.role ?? null)) return false;
      const { identityHash, nodeIdentityHash } = document.identity(node);
      return identityHash === paint.identityHash &&
        nodeIdentityHash === paint.semanticFacts.nodeIdentityHash;
    });
    return matches.length === 1 ? { ...document, node: matches[0] } : null;
  };
}
