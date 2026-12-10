import { attr, elementPath, label } from './ui-pattern-captured-dom.mjs';
import { ReviewError } from './review.mjs';
import { sha256 } from './run-contract.mjs';

const hash = /^[a-f0-9]{64}$/;
const brief = (text, max) => typeof text === 'string' && text.trim() && text.length <= max;
const actionable = new Set(['yes', 'no']);
const rubric = {
  purpose: 'Find controls that do the same job so like uses can follow the same styling. Separately look for unexplained one-offs and jobs not covered by the supplied core catalog.',
  instructions: [
    'Decide pattern fit by the job for the user, the interaction role, and the meaningful state or impact in this checkpoint. Use the approved criterion, bound DOM, capture context and, where needed, the report-bound source. Never infer intent from color, geometry, component name or screenshot resemblance.',
    'Answer Yes when this is the same use, even if it is styled differently. For a replacement, verify that it can stand for the archived use in scope. Explain the job and the decisive evidence.',
    'Answer No when the job differs, even if the controls look identical. Distinguish navigation from commands, an action trigger from its committing control, and state or severity from the effect of an action. A distinct intent, meaningful state, or approved variant can justify a different treatment.',
    'Answer uncertain or omit the observation if its use cannot be established. Missing, occluded or unverified proof is an evidence gap, not a style violation or a catalog gap.',
  ],
  advisoryFindings: {
    format: 'Optional top-level findings array. Each entry has id, observationSha256, kind, reason, and optional reference: { id, side: "current" or "previous" }. A finding does not change the verdict or establish an approved style.',
    'style-alignment': 'With Yes only: flag a visible, unexplained treatment that may merit alignment for the same job. Explain the visible difference, the matched purpose, and what to compare. Cite another proven Yes in the same family or the verified paired archive when available. Do not flag justified state, impact or catalog variants as drift.',
    'catalog-coverage': 'With No only: flag a concrete, proven job that appears not to be covered by the supplied core purposes. Name the job and the nearest known purpose and explain why it is different. A mere false positive or lack of captured evidence is not a coverage lead.',
  },
};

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

function v1Request(bindingHash, observations) {
  return { kind: 'ux-guard-evidence-assessment-request', version: 1, bindingHash, observations };
}

export function evidenceAssessmentRequest({ plan, presentation, oldAssets, newAssets, currentFacts, priorFacts, coreCatalog = [] }) {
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
  const request = { ...v1Request(plan.bindingHash, observations), version: 2, rubric, coreCatalog };
  return { request: { ...request, requestSha256: sha256(request) }, groups };
}

export function assessmentTarget(asset, presentation, capture, verifyImage) {
  return facts(asset, presentation, capture(asset), verifyImage);
}

export function readEvidenceAssessments(request, report) {
  const expected = report?.version === 1 && request?.version === 2
    ? sha256(v1Request(request.bindingHash, request.observations)) : request?.requestSha256;
  if (!request || report?.kind !== 'ux-guard-evidence-assessments' || ![1, 2].includes(report.version) ||
      report.bindingHash !== request.bindingHash || report.requestSha256 !== expected ||
      !brief(report.reviewer?.provider, 100) || !brief(report.reviewer?.model, 100) ||
      !Array.isArray(report.assessments) || report.assessments.length > request.observations.length ||
      (report.version === 1 && Object.hasOwn(report, 'findings'))) {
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
    const digest = sha256([expected, row.observationSha256, source, verdict, reason]);
    result[row.id] = { verdict, reason, digest, source };
  }
  return { suggestions: result, advisory: report.version === 2 ? findings(request, report, ids, result) : null };
}

function proof({ snapshot, screenshot, dom }) {
  return { snapshot, screenshot, dom };
}

function findings(request, report, observations, assessments) {
  const entries = Object.hasOwn(report, 'findings') ? report.findings : [];
  if (!Array.isArray(entries) || entries.length > observations.size) {
    throw new ReviewError('Advisory findings must refer to distinct, proven assessments');
  }
  const seen = new Set();
  const list = entries.map((entry) => {
    const { id, observationSha256, kind, reason, reference } = entry ?? {};
    const row = observations.get(id);
    const expected = { 'style-alignment': 'yes', 'catalog-coverage': 'no' };
    if (!row || row.assessmentBlocked || seen.has(id) || row.observationSha256 !== observationSha256 ||
        !Object.hasOwn(expected, kind) || assessments[id]?.verdict !== expected[kind] || !brief(reason, 500)) {
      throw new ReviewError('Advisory finding does not bind a proven assessment with the matching purpose verdict');
    }
    seen.add(id);
    let comparison;
    if (reference !== undefined) {
      const other = observations.get(reference?.id);
      const current = reference?.side === 'current' && reference.id !== id && assessments[other?.id]?.verdict === 'yes';
      const archive = reference?.side === 'previous' && reference.id === id && row.previous?.verifiedTarget;
      if (kind !== 'style-alignment' || !other || other.assessmentBlocked || other.patternId !== row.patternId || !(current || archive)) {
        throw new ReviewError('Style comparison must bind proven evidence of the same assessed pattern');
      }
      comparison = { id: other.id, side: reference.side, observationSha256: other.observationSha256, ...proof(other[reference.side]) };
    }
    return { id, patternId: row.patternId, observationSha256, kind, reason, current: proof(row.current),
      ...(comparison ? { comparison } : {}) };
  }).sort((a, b) => a.id.localeCompare(b.id));
  const { provider, model } = report.reviewer;
  return { kind: 'ux-guard-evidence-advisory-findings', version: 1, status: 'advisory-only',
    bindingHash: request.bindingHash, requestSha256: request.requestSha256, reviewer: { provider, model }, findings: list };
}
