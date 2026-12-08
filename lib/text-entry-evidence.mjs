import { attr, documentElements, label } from './ui-pattern-captured-dom.mjs';

export const TEXT_ENTRY_PATTERN = 'ui-pattern.semantic.text-entry-field';
export const TEXT_ENTRY_IDS = Object.freeze({
  search: 'ui-pattern.semantic.search-field',
  single: 'ui-pattern.semantic.single-line-form-field',
  multiline: 'ui-pattern.semantic.multiline-text-entry',
});

function ancestors(node) {
  const result = [];
  for (let cursor = node; cursor?.tagName; cursor = cursor.parentNode) result.push(cursor);
  return result;
}

function linkedLabel(control, all) {
  const id = attr(control, 'id');
  const explicit = id && all.filter((node) => attr(node, 'id') === id).length === 1 &&
    all.some((node) => node.tagName === 'label' && attr(node, 'for') === id && label(node));
  const implicit = ancestors(control).slice(1).find((node) => node.tagName === 'label');
  return Boolean(explicit || (implicit && !attr(implicit, 'for') && label(implicit) &&
    documentElements(implicit).filter(({ tagName }) => ['input', 'textarea', 'select', 'button'].includes(tagName)).length === 1));
}

export function classifyTextEntry(asset, proof, capture, witnessedSearchIds = new Set()) {
  if (proof.mode !== 'element-observation' || asset.source?.associationDiagnostic) return null;
  const captured = capture(asset);
  if (!captured) return null;
  const controls = documentElements(captured.node).filter((node) =>
    ['input', 'textarea', 'select'].includes(node.tagName) || attr(node, 'contenteditable') === 'true');
  if (controls.length !== 1) return null;
  const [control] = controls;
  const tree = ancestors(control);
  if (tree.some((node) => ['hidden', 'inert'].some((key) => attr(node, key) !== null) ||
      attr(node, 'aria-hidden') === 'true')) return null;
  const role = attr(control, 'role');
  const type = (attr(control, 'type') ?? 'text').toLowerCase();
  const searchStructure = type === 'search' || role === 'searchbox' ||
    tree.some((node) => node.tagName === 'search' || attr(node, 'role') === 'search');
  if (control.tagName === 'input' && ['text', 'search'].includes(type) &&
      [null, 'textbox', 'searchbox'].includes(role) &&
      (searchStructure || witnessedSearchIds.has(asset.id))) {
    return { key: 'search', patternId: TEXT_ENTRY_IDS.search,
      basis: searchStructure ? 'captured-search-semantics' : 'capture-bound-source-search-purpose' };
  }
  // Do not turn a plain textbox into a form field based on its shape or
  // placeholder. Likewise a textarea could be an unlabelled message composer.
  const editor = tree.slice(1).some((node) => ['form', 'dialog'].includes(node.tagName) ||
    ['form', 'dialog', 'group'].includes(attr(node, 'role')));
  const requiredWrappedField = attr(control, 'required') !== null &&
    tree.slice(1).some((node) => node.tagName === 'label');
  if (searchStructure || !(editor || requiredWrappedField) || !linkedLabel(control, captured.all)) return null;
  if (control.tagName === 'input' && type === 'text' && [null, 'textbox'].includes(role)) {
    return { key: 'single', patternId: TEXT_ENTRY_IDS.single, basis: 'captured-single-line-labelled-field' };
  }
  if (control.tagName === 'textarea' && [null, 'textbox'].includes(role)) {
    return { key: 'multiline', patternId: TEXT_ENTRY_IDS.multiline, basis: 'captured-multiline-labelled-field' };
  }
  return null;
}
