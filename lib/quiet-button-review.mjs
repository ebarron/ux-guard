import { attr } from './ui-pattern-captured-dom.mjs';

export const QUIET_BUTTON_PATTERN = 'ui-pattern.semantic.quiet-action';

const reasons = {
  qualified: 'The bound capture declares a Quiet treatment and a supporting action.',
  'destination-link': 'Button styling on a destination link does not make it a Quiet button. No link pattern is assigned.',
  'no-painted-control': 'This checkpoint does not establish a visible control.',
  'unverified-control': 'The exact capture does not establish native button semantics and state.',
  'unverified-archive': 'The observation is not verified against the executed evidence pack.',
  'unverified-treatment': 'No Quiet treatment is declared for this implementation. A library variant or a disabled palette is not enough.',
  'other-treatment': 'The captured implementation declares a different treatment. It is not Quiet evidence.',
  'unverified-purpose': 'The Quiet treatment is declared, but supporting use is not established.',
  'usage-mismatch': 'The captured control uses a declared Quiet treatment for a role outside its supporting purpose.',
};

function webDestination(href) {
  if (!href || href === '#') return false;
  try {
    return ['http:', 'https:'].includes(new URL(href, 'https://capture.invalid/').protocol);
  } catch {
    return false;
  }
}

export function quietButtonReviewDetail(asset, proof, capture, verifyCapture) {
  const { source, paintAttestation } = asset;
  const facts = paintAttestation?.semanticFacts;
  if (asset.kind !== 'context' || source?.semanticPatternId !== QUIET_BUTTON_PATTERN) return null;
  const detail = (status, kind = null, state = null) =>
    ({ status, kind, state, reason: reasons[status] });
  if (proof.mode !== 'element-observation') return detail('no-painted-control');
  if (!facts?.interactionStable) return detail('unverified-control');

  // Use the uniquely matched node from the checksum-bound DOM, not the label,
  // component class, tint, icon, or the journey's generic "visible" state.
  const node = capture(asset)?.node;
  if (!node) return detail('unverified-control');
  const role = attr(node, 'role');
  const href = attr(node, 'href')?.trim();
  const isButton = node.tagName === 'button' && [null, 'button'].includes(role) && facts.button === true;
  const isDestinationLink = node.tagName === 'a' && [null, 'link'].includes(role) &&
    facts.button === false && webDestination(href) && attr(node, 'download') === null &&
    [null, 'false'].includes(facts.hasPopup) && facts.hasPopup === attr(node, 'aria-haspopup');
  if (!isButton && !isDestinationLink) return detail('unverified-control');

  let interaction;
  try { interaction = JSON.parse(facts.interaction); } catch { interaction = null; }
  const disabled = interaction?.[2];
  const ariaDisabled = attr(node, 'aria-disabled');
  let state = null;
  if (Array.isArray(interaction) && interaction.length === 9 && typeof disabled === 'boolean' &&
      interaction[8] === ariaDisabled &&
      !(isButton && !disabled && attr(node, 'disabled') !== null) &&
      source.runtime.state?.disabled === (disabled || ariaDisabled === 'true')) {
    if (isButton && disabled) state = 'native-disabled';
    else if (!disabled && ariaDisabled === 'true') state = 'aria-disabled';
    else if (!disabled && [null, 'false'].includes(ariaDisabled)) {
      let blockedByAncestor = attr(node, 'inert') !== null;
      for (let ancestor = node.parentNode; ancestor?.tagName; ancestor = ancestor.parentNode) {
        blockedByAncestor ||= attr(ancestor, 'aria-disabled') === 'true' || attr(ancestor, 'inert') !== null;
      }
      if (!blockedByAncestor) state = 'not-disabled';
    }
  }
  if (isDestinationLink) return detail('destination-link', 'destination-link', state);
  if (!state) return detail('unverified-control', 'button');
  if (verifyCapture?.(asset) !== true) return detail('unverified-archive', 'button', state);

  // Optional design-system declarations, not the vendor's variant name. The
  // producer must declare the applied treatment recipe and this occurrence's
  // purpose at the identified node; the archive authenticates the capture.
  // A disabled palette, a specimen, or neighboring actions cannot supply
  // either declaration or make it transfer to another occurrence.
  const treatment = attr(node, 'data-uxguard-action-treatment');
  if (treatment === 'other') return detail('other-treatment', 'button', state);
  if (treatment !== 'quiet') return detail('unverified-treatment', 'button', state);
  const purpose = attr(node, 'data-uxguard-action-purpose');
  if (['main', 'embedded', 'destructive'].includes(purpose)) return detail('usage-mismatch', 'button', state);
  if (purpose !== 'supporting') return detail('unverified-purpose', 'button', state);
  return detail('qualified', 'button', state);
}
