import { attr, label } from './ui-pattern-captured-dom.mjs';
import { ReviewError } from './review.mjs';

export const BADGE_PATTERN = 'ui-pattern.semantic.status-badge';
const missingLink = 'Runtime semantic classification has no matching static implementation variant.';
const sourceBinding = /^([a-z0-9]+(?:[._-][a-z0-9]+)*)@([a-f0-9]{64})=(ui-pattern\.[a-z0-9.-]+)#(component:Badge:[^\r\n]+:\d+:\d+)$/;

export function parseBadgeSourceVariant(binding) {
  const result = typeof binding === 'string' && sourceBinding.exec(binding);
  if (!result) return null;
  const [, id, digest, variantId, occurrenceId] = result;
  return { id, sha256: `sha256:${digest}`, variantId, occurrenceId };
}

function uniqueDeclaration(node, name) {
  const matches = (attr(node, 'style') ?? '').split(';')
    .map((declaration) => declaration.trim()).filter((declaration) => declaration.startsWith(`${name}:`));
  return matches.length === 1 ? matches[0].slice(name.length + 1).trim() : null;
}

function badgeColor(asset, proof, capture) {
  const { source } = asset;
  const runtime = source?.runtime;
  if (asset.kind !== 'context' || proof.mode !== 'element-observation' ||
      source.type !== 'executed-browser-journey-context' ||
      source.interfaceId !== 'browser-ui' || source.executionStatus !== 'successful' ||
      source.semanticClassification !== 'classified' || source.semanticPatternId !== BADGE_PATTERN ||
      source.associationDiagnostic !== missingLink || source.associationMode !== 'runtime-semantic-direct' ||
      source.patternVariantId != null || runtime?.component !== 'Badge') return null;
  const node = capture(asset)?.node;
  const roots = (attr(node ?? {}, 'class') ?? '').split(/\s+/)
    .map((token) => /^([a-z][a-z0-9-]*)-Badge-root$/.exec(token)?.[1]).filter(Boolean);
  if (!node || node.tagName !== 'div' || runtime.role != null ||
      roots.length !== 1 || runtime.adapter !== `${roots[0]}-v1` ||
      !label(node) || runtime.accessibility?.text !== label(node).slice(0, 240) ||
      ['tabindex', 'href', 'aria-haspopup', 'aria-pressed', 'aria-selected', 'aria-expanded'].some((key) => attr(node, key) !== null) ||
      (runtime.props?.color ?? null) !== null || attr(node, 'data-color') !== null ||
      runtime.props?.variant !== 'light' || attr(node, 'data-variant') !== 'light' ||
      (runtime.props.size ?? null) !== attr(node, 'data-size')) return null;
  const token = (property, suffix) => {
    const value = uniqueDeclaration(node, property) ?? '';
    const prefix = `var(--${roots[0]}-color-`;
    if (!value.startsWith(prefix) || !value.endsWith(suffix)) return null;
    const color = value.slice(prefix.length, -suffix.length);
    return /^[a-z0-9-]+$/.test(color) ? color : null;
  };
  const background = token('--badge-bg', '-light)');
  const foreground = token('--badge-color', '-light-color)');
  return background && background === foreground ? background : null;
}

// Correct the derived review association, not the captured matcher, visual
// bytes, or observation snapshot used by any saved owner dispositions.
export function reconcileBadgeVariantLinks(candidate, proof, capture, sourceBindings) {
  const badge = candidate.patterns.find(({ id }) => id === BADGE_PATTERN);
  const linked = new Set((badge?.implementationVariants ?? []).map(({ patternId }) => patternId));
  const matchers = (candidate.implementationVariants ?? []).filter(({ matcher }) => matcher.component === 'Badge');
  const remaining = new Map(sourceBindings.map((witness) => [witness.id, witness]));
  for (const asset of badge?.visualEvidence?.assets ?? []) {
    const color = badgeColor(asset, proof(asset), capture);
    if (!color) continue;
    const props = { ...asset.source.runtime.props, color };
    const exact = matchers.filter(({ matcher }) => Object.entries(matcher.props).every(([k, v]) => props[k] === v));
    const specificity = Math.max(-1, ...exact.map(({ matcher }) => Object.keys(matcher.props).length));
    const best = exact.filter(({ matcher }) => Object.keys(matcher.props).length === specificity);
    const witness = remaining.get(asset.id);
    let target = null;
    let member = null;
    if (witness && best.length === 0) {
      // Runtime color does not prove a JSX expression. Allow a dynamic-color
      // matcher only with an explicitly checked source member in this scan.
      target = matchers.find(({ id, matcher }) => id === witness.variantId &&
        matcher.props.color === 'dynamic' &&
        Object.entries(matcher.props).every(([k, v]) => k === 'color' || props[k] === v));
      member = target?.usages.memberships?.find(({ occurrenceId }) => occurrenceId === witness.occurrenceId);
      if (!member) target = null;
    } else if (!witness && best.length === 1) {
      [target] = best;
    }
    if (!target || !linked.has(target.id)) continue;
    const { associationDiagnostic, ...source } = asset.source;
    asset.source = {
      ...source,
      associationReconciliation: {
        basis: member ? 'capture-bound-dynamic-badge-source' : 'captured-badge-style',
        variantId: target.id,
        color,
        originalDiagnostic: associationDiagnostic,
        ...(member ? { occurrenceId: member.occurrenceId } : {}),
      },
    };
    if (witness) remaining.delete(asset.id);
  }
  if (remaining.size) throw new ReviewError('A source-confirmed Badge observation does not identify a qualified, uniquely linked dynamic-color source member');
  return candidate;
}
