import { attr, documentElements, elements, label } from './ui-pattern-captured-dom.mjs';

export const INLINE_UTILITY_PATTERN = 'ui-pattern.semantic.inline-utility-icon-action';
export const FIELD_HELP_PATTERN = 'ui-pattern.semantic.field-help-trigger';
export const SELECT_FIELD_PATTERN = 'ui-pattern.semantic.select-field';
const roles = {
  picker: { kind: 'picker-trigger', target: SELECT_FIELD_PATTERN },
  popup: { kind: 'dialog-trigger' },
  utility: { kind: 'utility-dialog-trigger' },
  reset: { kind: 'chat-reset' },
};

export function parsePopupPurposeBinding(entry) {
  const match = typeof entry === 'string' &&
    /^(field-help|utility):([a-z0-9]+(?:[._-][a-z0-9]+)*)@([a-f0-9]{64})$/.exec(entry);
  return match ? { purpose: match[1], id: match[2], sha256: `sha256:${match[3]}` } : null;
}

export function uiPatternUtilityBindings(candidate, annotations) {
  const manifest = candidate.visualManifest?.sha256?.replace(/^sha256:/, '');
  const bindings = {
    resetIds: new Set(), pickerIds: new Set(), popupPurposes: new Map(),
    popupReviewEnabled: candidate.visualManifest?.fieldHelpModelVersion === 1,
  };
  if (!/^[a-f0-9]{64}$/.test(manifest ?? '')) return bindings;
  for (const entry of annotations) {
    const match = /^(chat-reset|picker-trigger):([a-z0-9]+(?:[._-][a-z0-9]+)*)@([a-f0-9]{64})$/.exec(entry);
    if (match?.[3] === manifest) {
      (match[1] === 'chat-reset' ? bindings.resetIds : bindings.pickerIds).add(match[2]);
    }
  }
  for (const { triggerId } of candidate.visualManifest.selectPickerReferences ?? []) {
    bindings.pickerIds.add(triggerId);
  }
  for (const entry of candidate.visualManifest.popupPurposeObservations ?? []) {
    const binding = parsePopupPurposeBinding(entry);
    if (binding?.sha256 === `sha256:${manifest}`) bindings.popupPurposes.set(binding.id, binding.purpose);
  }
  return bindings;
}

const interaction = [
  'aria-expanded', 'aria-pressed', 'aria-selected', 'aria-current', 'aria-busy', 'aria-disabled',
];
function closedSelectField(button) {
  // The field's input, not its extra button, advertises a listbox. The two
  // must share an exclusive wrapper. Structure corroborates an exact
  // association annotation; adjacency by itself does not identify a trigger.
  const section = button.parentNode;
  const wrapper = section?.parentNode;
  if (section?.tagName !== 'div' || wrapper?.tagName !== 'div' || elements(section).length !== 1) return null;
  const siblings = elements(wrapper).filter((node) => node !== section);
  if (siblings.length !== 1 || siblings[0].tagName !== 'input') return null;
  const [field] = siblings;
  return attr(field, 'aria-haspopup') === 'listbox' && attr(field, 'type') !== 'hidden' &&
    [null, 'false'].includes(attr(field, 'aria-expanded')) &&
    attr(field, 'aria-controls') === null && attr(field, 'disabled') === null &&
    [null, 'combobox'].includes(attr(field, 'role')) &&
    Boolean((attr(field, 'aria-label') ?? '').trim()) ? field : null;
}

// The annotation supplies the source/call-site relationship, not an owner
// disposition. Check the exact archived trigger and separately attested Select.
export function qualifiedSelectPicker(triggerAsset, fieldAsset, proof, capture, verifyCapture) {
  const trigger = stableUtilityButton(triggerAsset, proof(triggerAsset), capture);
  const source = fieldAsset.source;
  const from = triggerAsset.source;
  if (!trigger || trigger.popup !== null || trigger.expanded !== 'false' ||
      source.semanticPatternId !== SELECT_FIELD_PATTERN || source.semanticClassification !== 'classified' ||
      source.associationDiagnostic || proof(fieldAsset).mode !== 'element-observation' ||
      !['interfaceId', 'useCaseId', 'journeyId', 'variantId', 'step', 'checkpoint', 'route']
        .every((key) => from[key] === source[key]) ||
      triggerAsset.sha256 !== fieldAsset.sha256 || from.domRef?.path !== source.domRef?.path ||
      from.domRef?.sha256 !== source.domRef?.sha256) return false;
  const field = closedSelectField(trigger.node);
  const target = capture(fieldAsset)?.node;
  if (!field || !target || !verifyCapture?.(triggerAsset) || !verifyCapture(fieldAsset)) return false;
  const id = attr(field, 'id');
  if (!id || trigger.all.filter((node) => attr(node, 'id') === id).length !== 1) return false;
  for (let node = field; node?.tagName; node = node.parentNode) {
    if (node === target) return true;
    // The target may be the input or its field root, not an outer page/form.
    if (node === field.parentNode?.parentNode) break;
  }
  return false;
}

function stableUtilityButton(asset, proof, capture) {
  const source = asset.source;
  const facts = asset.paintAttestation?.semanticFacts;
  if (source?.semanticPatternId !== INLINE_UTILITY_PATTERN ||
      source.semanticClassification !== 'classified' || source.associationDiagnostic ||
      source.runtime?.component !== 'ActionIcon' || proof.mode !== 'element-observation' ||
      facts?.button !== true || facts.interactionStable !== true) return null;

  const captured = capture(asset);
  const node = captured?.node;
  if (node?.tagName !== 'button' || ![null, 'button'].includes(attr(node, 'role')) ||
      attr(node, 'type') !== 'button' || attr(node, 'disabled') !== null ||
      attr(node, 'aria-controls') !== null || attr(node, 'href') !== null ||
      distinctUtilityContext(node) ||
      documentElements(node).some((child) => child !== node &&
        (['a', 'button', 'input', 'textarea', 'select', 'summary'].includes(child.tagName) ||
          attr(child, 'tabindex') !== null)) ||
      !(attr(node, 'aria-label') ?? '').trim()) return null;

  const popup = attr(node, 'aria-haspopup');
  const expanded = attr(node, 'aria-expanded');
  let state;
  try { state = JSON.parse(facts.interaction); } catch { return null; }
  if (popup !== facts.hasPopup || !Array.isArray(state) || state.length !== 9 ||
      !state.slice(0, 3).every((item) => typeof item === 'boolean') || state[2] ||
      !interaction.every((name, i) => attr(node, name) === state[i + 3]) ||
      state.slice(4).some((item) => item !== null)) return null;

  return { ...captured, popup, expanded };
}

function distinctUtilityContext(node) {
  const role = attr(node, 'role');
  if (['switch', 'checkbox', 'radio', 'option'].includes(role) ||
      ['aria-checked', 'aria-pressed'].some((name) => attr(node, name) !== null) ||
      node.tagName === 'input' && ['checkbox', 'radio'].includes(attr(node, 'type'))) return 'state-control';
  for (let ancestor = node; ancestor?.tagName; ancestor = ancestor.parentNode) {
    const role = attr(ancestor, 'role');
    if (['nav', 'a'].includes(ancestor.tagName) || ['navigation', 'link', 'tab', 'tablist'].includes(role)) {
      return 'navigation-context';
    }
    if (ancestor.tagName === 'tr' || role === 'row') return 'row-context';
  }
  return null;
}

function isFieldLabelTrigger(node, all) {
  // Corroborate the source-confirmed purpose with a unique, native field
  // association. Neither an information-looking icon nor "About" proves help.
  let fieldLabel = node.parentNode;
  while (fieldLabel?.tagName === 'span') fieldLabel = fieldLabel.parentNode;
  if (fieldLabel?.tagName !== 'label') return false;
  const targetId = attr(fieldLabel, 'for');
  if (!targetId) return false;
  const targets = all.filter((element) => attr(element, 'id') === targetId);
  const [field] = targets;
  return targets.length === 1 && ['input', 'textarea', 'select'].includes(field.tagName) &&
    attr(field, 'type') !== 'hidden' && Boolean(label(fieldLabel));
}

export function qualifiedPopupPurpose(asset, proof, binding, { capture, verifyCapture }) {
  if ((binding !== 'field-help' && binding !== 'utility') || !verifyCapture) return null;
  const trigger = stableUtilityButton(asset, proof, capture);
  if (trigger?.popup !== 'dialog' || trigger.expanded !== 'false' ||
      attr(trigger.node, 'aria-label') !== asset.source.runtime.accessibility?.ariaLabel) return null;
  if (binding === 'field-help' && !isFieldLabelTrigger(trigger.node, trigger.all)) return null;
  return verifyCapture(asset) ? binding : null;
}

export function reviewUtilityRole(asset, proof, { capture, verifyCapture, resetIds, pickerIds, popupPurposes, popupReviewEnabled }) {
  if (!verifyCapture || asset.source?.semanticPatternId !== INLINE_UTILITY_PATTERN) return null;
  const captured = capture(asset);
  const trigger = stableUtilityButton(asset, proof, () => captured);
  if (!trigger) {
    const kind = captured && proof.mode === 'element-observation' && distinctUtilityContext(captured.node);
    return kind && verifyCapture(asset) ? { kind } : null;
  }
  const { node, popup, expanded } = trigger;
  let role = null;
  if (popup === 'dialog' && expanded === 'false') {
    const purpose = popupPurposes?.get(asset.id);
    if (purpose) {
      return qualifiedPopupPurpose(asset, proof, purpose, { capture, verifyCapture }) === 'utility'
        ? { ...roles.utility } : null;
    }
    if (popupReviewEnabled || resetIds.size || pickerIds.size || popupPurposes?.size) role = roles.popup;
  }
  if (popup === null && expanded === 'false' && pickerIds.has(asset.id) &&
      closedSelectField(node)) role = roles.picker;
  // Absence of popup/toggle semantics is not evidence that a command resets
  // chat. An external, exact observation annotation supplies intent only.
  if (popup === null && expanded === null && resetIds.has(asset.id)) role = roles.reset;
  return role && verifyCapture(asset) ? { ...role } : null;
}

export function withUtilityReviewRoles(pattern, rules) {
  if (pattern.id !== INLINE_UTILITY_PATTERN || !pattern.visualEvidence || !rules.verifyCapture) return pattern;
  return {
    ...pattern,
    visualEvidence: {
      ...pattern.visualEvidence,
      assets: pattern.visualEvidence.assets.map((asset) => {
        const proof = asset.utilityCaptureProof ?? asset.reviewProof;
        const role = proof && reviewUtilityRole(asset, proof, rules);
        return role ? { ...asset, reviewUtilityRole: role } : asset;
      }),
    },
  };
}
