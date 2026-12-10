import { attr, elementPath, label } from './ui-pattern-captured-dom.mjs';
import { ReviewError } from './review.mjs';
import { sha256 } from './run-contract.mjs';

const hash = /^[a-f0-9]{64}$/;
const brief = (text, max) => typeof text === 'string' && text.trim() && text.length <= max;
const actionable = new Set(['yes', 'no']);

function facts(asset, presentation, graph, verifyImage) {
  const { source, paintAttestation: paint, state } = asset;
  const runtime = source.runtime;
  if (!graph || !presentation?.bounds || paint?.outcome !== 'painted' ||
      paint.semanticFacts?.interactionStable !== true || !paint.geometryStable ||
      paint.geometry?.intersectionRatio !== 1 || !(paint.hitTest?.samples > 0) ||
      paint.hitTest.targetHits !== paint.hitTest.samples ||
      runtime.accessibility?.text !== (label(graph.node).slice(0, 240) || null) ||
      (runtime.accessibility?.ariaLabel ?? null) !== attr(graph.node, 'aria-label') ||
      !verifyImage(asset)) return null;
  const { node } = graph;
  const attributes = Object.fromEntries([
    'href', 'type', 'name', 'title', 'aria-label', 'aria-current', 'aria-expanded', 'aria-checked',
    'aria-selected', 'aria-pressed', 'aria-disabled', 'aria-haspopup', 'data-testid',
  ].flatMap(key => attr(node, key) === null ? [] : [[key, attr(node, key)]]));
  const ancestors = [];
  for (let parent = node.parentNode; parent?.tagName; parent = parent.parentNode) {
    ancestors.push({ tag: parent.tagName, role: attr(parent, 'role'), name: attr(parent, 'aria-label') });
  }
  const inNav = ancestors.some(({ tag, role }) => tag === 'nav' || role === 'navigation');
  // The text of a whole landmark is not the text of one destination.
  return { tag: node.tagName, role: attr(node, 'role'), attributes, ancestors,
    position: elementPath(node), text: label(node).slice(0, 240), state, inNav,
    locator: source.locator ?? null, uniqueTestId: Boolean(attributes['data-testid'] &&
      graph.all.filter(element => attr(element, 'data-testid') === attributes['data-testid']).length === 1),
  };
}

function controlKey(row, evidence, recommendation) {
  if (!evidence || row.previous) return null;
  const { snapshot } = row.current;
  const { tag, role, attributes, ancestors, position, text, state, uniqueTestId } = evidence;
  const pattern = [row.patternId, snapshot.implementationVariantId];
  if (!snapshot.implementationVariantId) return null;
  const semantics = [tag, role, attributes, ancestors, text, state];
  if (['registered-destination', 'registered-section'].includes(recommendation?.code) && recommendation.kind === 'recommend') {
    // This is a unique named configured destination in the verified app
    // navigation, not a local tab or a whole landmark. Keep state/ancestry.
    return sha256([pattern, recommendation.code, recommendation.target, semantics, position]);
  }
  if (!uniqueTestId) return null;
  return sha256([pattern, snapshot.route, snapshot.useCaseId, snapshot.journeyId, snapshot.checkpoint, semantics, position]);
}

export function evidenceAssessmentRequest({ plan, presentation, oldAssets, newAssets, currentFacts, priorFacts }) {
  const byControl = new Map();
  const observations = plan.rows.map(row => {
    const here = currentFacts(newAssets.get(row.id), presentation.captures[row.id].current);
    const there = row.previous ? priorFacts(oldAssets.get(row.previous.snapshot.observationId), presentation.captures[row.id].previous) : null;
    const recommendation = presentation.recommendations?.[row.id] ?? null;
    const control = controlKey(row, here, recommendation);
    if (control) {
      if (!byControl.has(control)) byControl.set(control, []);
      byControl.get(control).push(row.id);
    }
    const input = {
      id: row.id, patternId: row.patternId, relationship: row.classification,
      criterion: presentation.families[row.patternId],
      current: { ...row.current, verifiedTarget: here, bounds: presentation.captures[row.id].current.bounds },
      previous: row.previous ? { ...row.previous, verifiedTarget: there, bounds: presentation.captures[row.id].previous.bounds } : null,
      assessmentBlocked: !here ? 'Current target is not fully proven and visible.' :
        row.previous && !there ? 'Archived target is not fully proven and visible.' : null,
      control,
    };
    return { ...input, observationSha256: sha256(input) };
  });
  const groups = [...byControl].filter(([, ids]) => ids.length > 1).map(([id, ids]) => ({ id, ids }));
  const request = { kind: 'ux-guard-evidence-assessment-request', version: 1, bindingHash: plan.bindingHash, observations };
  return { request: { ...request, requestSha256: sha256(request) }, groups };
}

export function assessmentTarget(asset, presentation, capture, verifyImage) {
  return facts(asset, presentation, capture(asset), verifyImage);
}

export function readEvidenceAssessments(request, report) {
  if (!request || report?.kind !== 'ux-guard-evidence-assessments' || report.version !== 1 ||
      report.bindingHash !== request.bindingHash || report.requestSha256 !== request.requestSha256 ||
      !brief(report.reviewer?.provider, 100) || !brief(report.reviewer?.model, 100) ||
      !Array.isArray(report.assessments) || report.assessments.length > request.observations.length) {
    throw new ReviewError('Model assessments do not bind the exact current evidence request');
  }
  const ids = new Map(request.observations.map(row => [row.id, row]));
  const result = {};
  const source = `${report.reviewer.provider} · ${report.reviewer.model}`;
  for (const assessment of report.assessments) {
    const row = ids.get(assessment?.id);
    if (!row || Object.hasOwn(result, row.id) || !hash.test(assessment.observationSha256) ||
        assessment.observationSha256 !== row.observationSha256 ||
        (!actionable.has(assessment.verdict) && assessment.verdict !== 'uncertain') ||
        (row.assessmentBlocked && actionable.has(assessment.verdict)) || !brief(assessment.reason, 500)) {
      throw new ReviewError('Model assessment is duplicate, unbound, unproven, or invalid');
    }
    const { verdict, reason } = assessment;
    const digest = sha256([request.requestSha256, row.observationSha256, source, verdict, reason]);
    result[row.id] = { verdict, reason, digest, source };
  }
  return result;
}
