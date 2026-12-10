import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { assertRepositoryRelativePath } from './config.mjs';
import { parseInterfaceEvidenceReport } from './interface-evidence.mjs';
import { readRepositoryFile } from './review-store.mjs';
import { canonicalJson, policyDigest } from './run-contract.mjs';
import { verifyAdvisoryPatternEnvelopes } from './ui-pattern-advisory.mjs';
import { attr, capturedDomResolver, label } from './ui-pattern-captured-dom.mjs';
import { paintAttestationProof, UI_PATTERN_DESTINATION_LINK_STYLE_PROFILE } from './ui-pattern-collector.mjs';
import {
  PATTERN_CONSISTENCY_EVIDENCE_KIND, PATTERN_CONSISTENCY_VERSION, patternConsistencyDigest,
} from './ui-pattern-consistency.mjs';
import {
  DEFAULT_UI_PATTERN_PATHS, loadUiPatternReviewContext, readBoundUiPatternJourneyPolicy,
  readUiPatternEvidencePack, uiPatternQuietQualification, uiPatternSupportingCaptureVerifier,
  verifiedUiPatternRetirements, verifyUiPatternManifestAssets, verifyUiPatternRefreshApprovals,
} from './ui-pattern-store.mjs';
import {
  applyUiPatternVisualManifest, assertUiPatternEvidenceApprovals, isUiPatternPrimitiveReference,
  parseUiPatternCandidate, uiPatternEvidenceReconciliation,
} from './ui-patterns.mjs';

export const NATIVE_CONTROL_BINDINGS_KIND = 'ux-guard-native-control-bindings';
export const SCOPED_STYLE_REFERENCE_KIND = 'ux-guard-reviewed-scoped-style-reference';

const ID = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;
const SCOPED = ['useCaseId', 'journeyId', 'variantId'];
const STYLE_PROPERTIES = ['color', 'variant', 'size'];
const same = (left, right) => canonicalJson(left) === canonicalJson(right);

// The trusted caller supplies the pinned inputs, never the candidate or review
// client. This reads native stage artifacts; it cannot create approvals.
export function produceNativeControlConsistencyEvidence({
  root, repositoryRoot = root, candidatePath, journeyPolicyPath, bindings, bindingsHash, trusted,
} = {}) {
  if (!DIGEST.test(bindingsHash ?? '') || patternConsistencyDigest(bindings) !== bindingsHash) {
    fail('reviewed binding profile does not match its trusted digest');
  }
  validateBindings(bindings);
  if (typeof trusted?.commit !== 'string' || !COMMIT.test(trusted.commit)) fail('expected immutable checkout commit');
  const stage = exactFile(root, candidatePath, trusted.candidateHash, 'attached pattern candidate');
  const candidate = parseUiPatternCandidate(stage.text);
  const pack = readUiPatternEvidencePack(root, candidate);
  const { manifest, report } = pack;
  const { policy } = readBoundUiPatternJourneyPolicy(root, journeyPolicyPath, manifest, 'pattern consistency');
  const journey = policy.journeys.find((item) => SCOPED.slice(0, 2).every((key) => item[key] === bindings.scope[key]));
  const variant = policy.coverage.find(({ useCaseId }) => useCaseId === bindings.scope.useCaseId)
    ?.requiredVariants.find(({ journeyId }) => journeyId === bindings.scope.journeyId);
  if (
    report.run.provenance.candidate.commit !== trusted.commit || report.run.errors.length ||
    !same(report.run.browser, bindings.browser) ||
    manifest.source.theme !== bindings.theme || manifest.source.contextCollector !== bindings.collector ||
    policyDigest(policy) !== bindings.journeyPolicyDigest ||
    variant?.variantId !== bindings.scope.variantId || journey?.approval.status !== 'owner-approved' ||
    journey.automation.status !== 'bound' || journey.automation.source !== bindings.automation.path ||
    !report.journeys.some((row) => row.useCaseId === bindings.scope.useCaseId &&
      row.journeyId === bindings.scope.journeyId && row.status === 'successful')
  ) fail('pack does not bind the reviewed checkout, journey scope, renderer and automation');
  if (committedBlobHash(repositoryRoot, trusted.commit, bindings.automation.path) !== bindings.automation.sha256) {
    fail('reviewed automation source is missing or changed at the executed checkout');
  }
  const verified = verifyPinnedEnvelopes(root, trusted.envelopes, pack, policy);

  const resolveDom = capturedDomResolver(({ path }) => readRepositoryFile(root, path, 'consistency DOM capture')?.text);
  const scoped = trusted.scopedStyleReference;
  let review = null;
  if (scoped !== undefined) {
    if (trusted.referenceReview !== undefined || bindings.version !== 2) {
      fail('scoped style references require the destination-link profile and cannot be combined with a legacy reference review');
    }
    review = scopedStyleProof({ scoped, root, repositoryRoot, pack, candidate, candidateSha256: stage.sha256,
      verified, bindings, bindingsHash, resolveDom });
  } else {
    verifyUiPatternManifestAssets(root, manifest);
    if (trusted.referenceReview) review = referenceProof(root, repositoryRoot, candidatePath, trusted.referenceReview, stage.sha256);
  }
  const observations = [];
  const used = new Set();
  const links = bindings.version === 2;
  for (const asset of manifest.patterns.flatMap(({ assets }) => assets)) {
    const source = asset.source;
    if (source.type !== 'executed-browser-journey-context' ||
        !SCOPED.every((key) => bindings.scope[key] === source[key]) ||
        !bindings.routes.includes(source.route)) continue;
    const tag = source.runtime.nativeSemantics?.tag;
    if (links ? !((tag === 'a' || source.runtime.role === 'link') && source.runtime.ancestry?.nav)
      : tag !== 'button' && source.runtime.role !== 'button') continue;
    if (used.has(asset.id)) fail(`duplicate scoped source observation ${asset.id}`);
    used.add(asset.id);
    observations.push(links ? normalizeDestinationLink(asset, bindings, resolveDom, review)
      : normalizeButton(asset, bindings, resolveDom, review));
  }
  // An exact capture with no catalog association is accounted for, but is
  // never bound to a reviewed control (even if its selector happens to fit).
  // Keep the entire reviewed journey's unknowns visible, including other
  // control types and routes outside the native style extraction profile.
  for (const asset of manifest.journeyCoverage.unmappedObservations ?? []) {
    if (SCOPED.every((key) => bindings.scope[key] === asset.source[key])) {
      observations.push(unboundSighting(asset, 'unmatched', 'no-catalog-association'));
    }
  }
  observations.sort(({ id: left }, { id: right }) => left < right ? -1 : left > right ? 1 : 0);

  const browserReport = trusted.browserReport
    ? readBrowserReport(root, trusted.browserReport, trusted.commit, bindings.scope)
    : null;
  const evidence = {
    kind: PATTERN_CONSISTENCY_EVIDENCE_KIND, version: PATTERN_CONSISTENCY_VERSION, commit: trusted.commit,
    journeyPolicyDigest: bindings.journeyPolicyDigest, styleProfileDigest: bindingsHash,
    scope: structuredClone(bindings.scope), interfaceEvidenceHash: browserReport?.canonicalHash ?? null,
    observations,
  };
  return { evidence, evidenceHash: patternConsistencyDigest(evidence), browserReport };
}

function verifyPinnedEnvelopes(root, envelopes, pack, policy) {
  if (!Array.isArray(envelopes) || !envelopes.length) fail('trusted envelope digests are required');
  const expected = new Map(envelopes.map(({ path, sha256: digest }) => [path, digest]));
  if (expected.size !== envelopes.length ||
      [...expected.values()].some((digest) => !DIGEST.test(digest ?? ''))) fail('invalid or duplicate trusted envelopes');
  const verified = verifyAdvisoryPatternEnvelopes(root, [...expected.keys()], pack, policy);
  if (verified.some(({ path, sha256: digest }) => expected.get(path) !== `sha256:${digest}`)) {
    fail('verified envelopes do not match independently pinned bytes');
  }
  return verified;
}

function pinnedReview(root, repositoryRoot, candidatePath, reference, candidateSha256, options = {}) {
  const { path, sha256: digest, commit } = reference;
  assertRepositoryRelativePath(path, 'saved pattern review');
  exactFile(root, path, digest, 'saved pattern review');
  if (typeof commit !== 'string' || !COMMIT.test(commit) ||
      committedBlobHash(repositoryRoot, commit, path) !== digest) {
    fail('saved reference review does not match the independently trusted review commit');
  }
  const context = loadUiPatternReviewContext(root, {
    ...DEFAULT_UI_PATTERN_PATHS, candidate: candidatePath, review: path,
  }, { ...options, requireSaved: true });
  if (context.candidateSha256 !== candidateSha256 || `sha256:${context.reviewSha256}` !== digest) {
    fail('reference review is not the pinned saved decision for this pack');
  }
  return context;
}

function referenceProof(root, repositoryRoot, candidatePath, reference, candidateSha256) {
  const context = pinnedReview(root, repositoryRoot, candidatePath, reference, candidateSha256);
  verifyUiPatternRefreshApprovals(context);
  const qualify = uiPatternQuietQualification(context);
  const byPattern = new Map();
  return (patternId, observationId) => {
    const pattern = context.candidate.patterns.find(({ id }) => id === patternId);
    if (!pattern || pattern.supersededBy || context.review.decisions[patternId]?.status !== 'approved') return null;
    if (!byPattern.has(patternId)) {
      const { observations } = uiPatternEvidenceReconciliation(
        context.candidate, context.review, patternId, context.retirementWitnesses, [], qualify,
      );
      byPattern.set(patternId, new Map(observations.map((item) => [item.assetId, item])));
    }
    const row = byPattern.get(patternId).get(observationId);
    if (row?.dispositionSource !== 'observation') return null;
    if (row.effective && row.evidenceStatus === 'correct') {
      return { disposition: 'accepted', referenceReviewHash: reference.sha256, referenceFamilyId: patternId };
    }
    if (row.evidenceStatus === 'misclassified') return { disposition: 'excluded', reason: 'owner-excluded-reference' };
    return null;
  };
}

function scopedStyleProof({
  scoped, root, repositoryRoot, pack, candidate, candidateSha256, verified, bindings, bindingsHash, resolveDom,
}) {
  keys(scoped, ['decision', 'discoveryPath', 'catalog'], 'scoped reference');
  keys(scoped.decision, ['path', 'sha256', 'commit'], 'scoped visual decision pin');
  const { path, sha256: digest, commit } = scoped.decision;
  const file = exactFile(root, path, digest, 'scoped visual decision');
  if (!COMMIT.test(commit ?? '') || committedBlobHash(repositoryRoot, commit, path) !== digest) {
    fail('scoped visual decision does not match the independently trusted decision commit');
  }
  const decision = JSON.parse(file.text);
  keys(decision, ['kind', 'version', 'effect', 'reviewId', 'scope', 'styleProfileDigest', 'familyId',
    'observationId', 'controlId', 'purpose', 'role', 'state', 'style', 'capture'], 'scoped visual decision');
  if (decision.kind !== SCOPED_STYLE_REFERENCE_KIND || decision.version !== 1 ||
      decision.effect !== 'style-reference-only' || !id(decision.reviewId) ||
      !same(decision.scope, bindings.scope) || decision.styleProfileDigest !== bindingsHash ||
      !id(decision.observationId) || !id(decision.familyId)) {
    fail('scoped visual decision does not match the reviewed style effect, scope and profile');
  }

  const { manifest, report } = pack;
  const discovery = parseUiPatternCandidate(exactFile(root, scoped.discoveryPath,
    manifest.source.candidateSha256, 'scoped producer discovery').text);
  if (discovery.canonicalHash !== manifest.source.candidateCanonicalHash) {
    fail('scoped producer discovery canonical identity does not match the pack');
  }
  verifyAttachment(root, candidate, manifest, discovery, 'scoped');
  const asset = manifest.patterns.flatMap(({ assets }) => assets).find(({ id }) => id === decision.observationId);
  if (!asset || asset.source.type !== 'executed-browser-journey-context' ||
      !SCOPED.every((key) => bindings.scope[key] === asset.source[key]) ||
      !asset.source.runtime?.ancestry?.nav || asset.source.associationDiagnostic) {
    fail('scoped visual decision does not name a qualified mapped observation in this journey');
  }
  const envelope = verified.find(({ path }) => path === decision.capture?.envelope?.path);
  if (!envelope || !JSON.parse(exactFile(root, envelope.path, `sha256:${envelope.sha256}`, 'scoped capture envelope').text)
    .observations.some(({ id }) => id === asset.id)) {
    fail('scoped visual decision does not name the original envelope for this observation');
  }
  const capture = {
    commit: report.run.provenance.candidate.commit, candidateHash: `sha256:${candidateSha256}`,
    discoveryHash: manifest.source.candidateSha256, manifestHash: candidate.visualManifest.sha256,
    reportHash: manifest.source.journeyReport.sha256, journeyPolicyHash: manifest.source.journeyPolicySha256,
    envelope: { path: envelope.path, sha256: `sha256:${envelope.sha256}` },
    checkpoint: asset.source.checkpoint, step: asset.source.step, route: asset.source.route,
    screenshotHash: asset.sha256, domHash: `sha256:${asset.source.domRef.sha256}`,
    paintHash: patternConsistencyDigest(asset.paintAttestation),
  };
  if (!same(decision.capture, capture)) fail('scoped visual decision does not match the exact capture and evidence digests');

  // The mapped association accounts for the observation; the reviewed binding
  // (not the collector's family suggestion or style) supplies its purpose.
  const row = normalizeDestinationLink(asset, bindings, resolveDom, null);
  if (row.disposition !== 'accepted' ||
      !['controlId', 'purpose', 'role', 'state', 'style'].every((key) => same(row[key], decision[key])) ||
      bindings.controls.find(({ controlId }) => controlId === row.controlId)?.referencePatternId !== decision.familyId) {
    fail('scoped visual decision does not match qualified native purpose, role, state and style proof');
  }
  requireBroadApproval(scoped.catalog, repositoryRoot, decision.familyId);
  return (familyId, observationId) => familyId === decision.familyId && observationId === asset.id
    ? { disposition: 'accepted', referenceReviewHash: digest, referenceFamilyId: familyId }
    : null;
}

function requireBroadApproval(catalog, repositoryRoot, familyId) {
  keys(catalog, ['root', 'candidate', 'review', 'journeyPolicyPath', 'envelopes',
    ...(Object.hasOwn(catalog ?? {}, 'history') ? ['history'] : [])], 'scoped catalog pin');
  keys(catalog.candidate, ['path', 'sha256'], 'broad candidate pin');
  keys(catalog.review, ['path', 'sha256', 'commit'], 'broad review pin');
  const { root, candidate: pin, review, journeyPolicyPath, history } = catalog;
  exactFile(root, pin.path, pin.sha256, 'broad attached candidate');
  let historyRoot;
  if (history !== undefined) {
    keys(history, ['root', 'candidateHash', 'reviewHash'], 'retirement archive pin');
    historyRoot = resolve(history.root);
    const archived = parseUiPatternCandidate(exactFile(historyRoot, DEFAULT_UI_PATTERN_PATHS.candidate,
      history.candidateHash, 'retirement archive candidate').text);
    exactFile(historyRoot, DEFAULT_UI_PATTERN_PATHS.review, history.reviewHash, 'retirement archive review');
    const archive = readUiPatternEvidencePack(historyRoot, archived, { archived: true });
    if (!archive.report) fail('retirement archive requires its exact executed report');
    readBoundUiPatternJourneyPolicy(historyRoot, journeyPolicyPath, archive.manifest, 'retirement archive');
  }
  const context = pinnedReview(root, repositoryRoot, pin.path, review, pin.sha256.slice(7),
    { verifyHistory: false, historyRoot, retirementPolicyPath: journeyPolicyPath });
  const pack = readUiPatternEvidencePack(root, context.candidate);
  const { policy } = readBoundUiPatternJourneyPolicy(root, journeyPolicyPath, pack.manifest, 'broad reference catalog');
  verifyPinnedEnvelopes(root, catalog.envelopes, pack, policy);
  verifyAttachment(root, context.candidate, pack.manifest, context.candidate, 'broad');

  const { witnesses, receipts, invalidProof } = verifiedUiPatternRetirements(context);
  if (witnesses.length !== receipts.length || invalidProof.size) fail('broad review retirement archive proof did not reverify');
  const qualify = uiPatternQuietQualification(context);
  assertUiPatternEvidenceApprovals(context.candidate, context.review, witnesses, undefined, qualify);
  const family = context.candidate.patterns.find(({ id }) => id === familyId);
  if (!family || family.supersededBy || isUiPatternPrimitiveReference(family) ||
      context.review.decisions[familyId]?.status !== 'approved' || !context.review.evidenceReviews?.[familyId] ||
      !uiPatternEvidenceReconciliation(context.candidate, context.review, familyId, witnesses, undefined, qualify)
        .observations.some((row) => row.effective && row.evidenceStatus === 'correct')) {
    fail('scoped visual reference requires an approved broad family with effective reviewed evidence');
  }
}

function verifyAttachment(root, candidate, manifest, seed, label) {
  const dom = ({ path, sha256 }) =>
    exactFile(root, path, `sha256:${sha256.replace(/^sha256:/, '')}`, `${label} capture DOM`).text;
  verifyUiPatternManifestAssets(root, manifest, { resolveDomSnapshot: dom });
  const { path, sha256 } = candidate.visualManifest;
  // The consumer may have used the ordinary producer attachment, without
  // catalog-only DOM qualification. That is valid for narrow reference proof;
  // its selected link still goes through the independent native DOM checks.
  if (seed !== candidate &&
      applyUiPatternVisualManifest(seed, manifest, { path, sha256 }).canonicalHash === candidate.canonicalHash) return;
  const rebuilt = applyUiPatternVisualManifest(seed, manifest, {
    ...candidate.visualManifest, resolveDomSnapshot: dom,
    verifySupportingCapture: uiPatternSupportingCaptureVerifier(root, candidate),
    resolvePickerSource: (path) => {
      const file = readRepositoryFile(root, path, `${label} source witness`);
      return file ? `sha256:${file.sha256}` : null;
    },
  });
  if (rebuilt.canonicalHash !== candidate.canonicalHash) fail(`${label} candidate does not reconstruct from the authorized manifest`);
}

function normalizeButton(asset, bindings, resolveDom, review) {
  const core = { id: asset.id, captureHash: asset.sha256 };
  const unbound = (disposition, reason) => unboundSighting(asset, disposition, reason);
  const source = asset.source;
  const paint = asset.paintAttestation;
  if (source.runtime.nativeSemantics?.tag !== 'button') return unbound('unmatched', 'unsupported-button-role');
  if (!same(paint.geometry.viewport, bindings.viewport)) fail(`observation ${asset.id} differs from the reviewed viewport`);
  if (asset.evidenceMode !== 'element-observation' || !paintAttestationProof(paint).eligible) {
    return unbound('insufficient', 'no-qualified-element-paint');
  }
  const captured = resolveDom(asset);
  if (!captured) return unbound('insufficient', 'captured-node-not-reconciled');
  const testId = attr(captured.node, 'data-testid');
  if (testId && captured.all.filter((node) => attr(node, 'data-testid') === testId).length !== 1) {
    return unbound('insufficient', 'ambiguous-stable-selector');
  }
  const binding = bindings.controls.find(({ route, testId: selector }) => route === source.route && testId === selector);
  if (!binding) return unbound('unmatched', 'no-reviewed-control-binding');

  const state = nativeButtonState(captured.node, paint, source.runtime, binding);
  if (!state) return unbound('insufficient', 'native-role-name-type-or-state-not-reconciled');
  const row = { ...core, controlId: binding.controlId, state, purpose: binding.purpose, role: 'button', style: null };
  const acceptance = review?.(binding.referencePatternId, asset.id);
  if (review && acceptance?.disposition !== 'accepted') {
    return { ...row, ...(acceptance ?? { disposition: 'insufficient', reason: 'no-exact-owner-reference-acceptance' }) };
  }
  const style = {};
  for (const property of bindings.styleProperties) {
    const value = attr(captured.node, `data-${property}`);
    const reported = source.runtime.props?.[property];
    if (!value?.trim() || (reported != null && reported !== value)) {
      return { ...row, disposition: 'insufficient', reason: 'explicit-style-fact-not-reconciled' };
    }
    style[property] = value;
  }
  return { ...row, disposition: 'accepted', ...acceptance, style };
}

function unboundSighting(asset, disposition, reason) {
  return {
    id: asset.id, captureHash: asset.sha256, controlId: null, state: null, purpose: null,
    role: null, style: null, disposition, reason,
  };
}

function normalizeDestinationLink(asset, bindings, resolveDom, review) {
  const unbound = (disposition, reason) => unboundSighting(asset, disposition, reason);
  const { source, paintAttestation: paint } = asset;
  const { runtime } = source;
  if (runtime.nativeSemantics?.tag !== 'a') return unbound('unmatched', 'unsupported-native-link-role');
  if (!same(paint.geometry.viewport, bindings.viewport)) fail(`observation ${asset.id} differs from the reviewed viewport`);
  if (asset.evidenceMode !== 'element-observation' || !paintAttestationProof(paint).eligible) {
    return unbound('insufficient', 'no-qualified-element-paint');
  }
  const captured = resolveDom(asset);
  if (!captured) return unbound('insufficient', 'captured-node-not-reconciled');
  const { node, all, identity } = captured;
  const nav = ancestor(node, (parent) => parent.tagName === 'nav' || attr(parent, 'role') === 'navigation');
  if (!nav || ![null, 'navigation'].includes(attr(nav, 'role'))) {
    return unbound('insufficient', 'native-navigation-container-not-reconciled');
  }
  const matching = bindings.controls.filter(({ route, markerId, navigationTestId }) => route === source.route &&
    all.some((element) => attr(element, 'id') === markerId && ancestor(element, (entry) => entry === node)) &&
    ancestor(nav, (entry) => attr(entry, 'data-testid') === navigationTestId));
  if (!matching.length) return unbound('unmatched', 'no-reviewed-control-binding');
  const [binding] = matching;
  if (matching.length !== 1 || all.filter((element) => attr(element, 'id') === binding.markerId).length !== 1 ||
      all.filter((element) => attr(element, 'data-testid') === binding.navigationTestId).length !== 1) {
    return unbound('insufficient', 'ambiguous-stable-selector');
  }
  if (!paint.linkState || paint.linkStyle?.profile !== UI_PATTERN_DESTINATION_LINK_STYLE_PROFILE) {
    return unbound('insufficient', 'native-link-style-facts-unavailable');
  }
  const state = nativeLinkState(node, identity(nav).nodeIdentityHash, paint, runtime, binding);
  if (!state) return unbound('insufficient', 'native-link-role-destination-or-state-not-reconciled');
  const row = { id: asset.id, captureHash: asset.sha256, controlId: binding.controlId, state,
    purpose: binding.purpose, role: 'link', style: null };
  const acceptance = review?.(binding.referencePatternId, asset.id);
  if (review && acceptance?.disposition !== 'accepted') {
    return { ...row, ...(acceptance ?? { disposition: 'insufficient', reason: 'no-exact-owner-reference-acceptance' }) };
  }
  return { ...row, disposition: 'accepted', ...acceptance, style: { 'border-radius': paint.linkStyle.borderRadius } };
}

function nativeLinkState(node, navigationIdentityHash, paint, runtime, binding) {
  const captured = paint.linkState;
  if (captured.navigationIdentityHash !== navigationIdentityHash ||
      attr(node, 'href') !== binding.href || captured.href !== binding.href ||
      ![null, 'link'].includes(attr(node, 'role')) || runtime.nativeSemantics.type !== null ||
      ['aria-labelledby', 'aria-haspopup', 'aria-expanded', 'aria-pressed', 'aria-selected', 'aria-busy',
        'target', 'download'].some((key) => attr(node, key) !== null) ||
      ancestor(node, (entry) => attr(entry, 'inert') !== null || attr(entry, 'hidden') !== null ||
        attr(entry, 'aria-hidden') === 'true' || (entry !== node && attr(entry, 'aria-disabled') === 'true')) ||
      (attr(node, 'aria-label') ?? label(node)) !== binding.name ||
      !same([captured.active, captured.current, captured.disabled],
        ['data-active', 'aria-current', 'aria-disabled'].map((key) => attr(node, key)))) return null;
  let interaction;
  try { interaction = JSON.parse(paint.semanticFacts.interaction); } catch { return null; }
  if (!Array.isArray(interaction)) return null;
  const [focused, hovered] = interaction;
  const disabled = captured.disabled === 'true';
  if (typeof focused !== 'boolean' || typeof hovered !== 'boolean' || (captured.focusVisible && !focused) ||
      !same(interaction, [focused, hovered, false, null, null, null, captured.current, null, captured.disabled]) ||
      runtime.state?.disabled !== disabled || runtime.state?.expanded !== false ||
      runtime.state?.pressed !== false || runtime.state?.selected !== false || runtime.state?.busy !== false ||
      (captured.active !== null && captured.current !== null &&
        (captured.active === 'true') !== (captured.current === 'page'))) return null;
  // The chosen state source is part of the reviewed profile. An observed
  // alternative signal cannot silently stand in for the selected one.
  if ((binding.currentSource === 'aria-current' && captured.active === 'true' && captured.current === null) ||
      (binding.currentSource === 'data-active' && captured.current === 'page' && captured.active === null)) return null;
  const current = binding.currentSource === 'aria-current' ? captured.current === 'page' : captured.active === 'true';
  return [current ? 'current' : 'regular', disabled ? 'disabled' : 'enabled',
    ...(hovered ? ['hover'] : []), ...(focused ? [captured.focusVisible ? 'focus-visible' : 'focus'] : [])].join('-');
}

function ancestor(node, predicate) {
  for (let entry = node; entry?.tagName; entry = entry.parentNode) {
    if (predicate(entry)) return entry;
  }
  return null;
}

function nativeButtonState(node, paint, runtime, binding) {
  const disabled = attr(node, 'disabled') !== null;
  let interaction;
  try { interaction = JSON.parse(paint.semanticFacts?.interaction); } catch { return null; }
  if (paint.version !== 2 || paint.semanticFacts?.button !== true || !paint.semanticFacts.interactionStable ||
      paint.semanticFacts.hasPopup !== null ||
      ![null, 'button'].includes(attr(node, 'role')) ||
      attr(node, 'type') !== binding.type || runtime.nativeSemantics.type !== binding.type ||
      ['aria-labelledby', 'aria-haspopup', 'aria-expanded', 'aria-pressed', 'aria-selected',
        'aria-current', 'aria-busy', 'aria-disabled'].some((key) => attr(node, key) !== null) ||
      (attr(node, 'aria-label') ?? label(node)) !== binding.name ||
      runtime.state?.disabled !== disabled ||
      !same(interaction, [false, false, disabled, null, null, null, null, null, null])) return null;
  for (let ancestor = node; ancestor?.tagName; ancestor = ancestor.parentNode) {
    if (attr(ancestor, 'inert') !== null || attr(ancestor, 'aria-hidden') === 'true' ||
        attr(ancestor, 'aria-disabled') === 'true' ||
        (ancestor.tagName === 'fieldset' && attr(ancestor, 'disabled') !== null)) return null;
  }
  return disabled ? 'disabled' : 'enabled';
}

function readBrowserReport(root, { path, sha256: digest }, commit, scope) {
  const report = parseInterfaceEvidenceReport(exactFile(root, path, digest, 'Browser interface report').text);
  if (report.interfaceId !== 'browser-ui' || report.repository.dirty || report.repository.commit !== commit ||
      !report.useCases.some(({ useCaseId, journeys }) => useCaseId === scope.useCaseId &&
        journeys.some(({ journeyId, variantId, status }) =>
          journeyId === scope.journeyId && variantId === scope.variantId && status === 'successful'))) {
    fail('Browser interface report does not bind the clean successful scoped checkout');
  }
  return report;
}

function validateBindings(value) {
  keys(value, ['kind', 'version', 'approval', 'scope', 'journeyPolicyDigest', 'browser', 'theme',
    'viewport', 'collector', 'routes', 'automation', 'styleProperties', 'controls',
    ...(value?.version === 2 ? ['linkStyleProfile'] : [])]);
  const links = value.version === 2;
  keys(value.approval, ['status', 'reviewId']);
  keys(value.scope, SCOPED);
  keys(value.browser, ['name', 'profile']);
  keys(value.viewport, ['width', 'height']);
  keys(value.automation, ['path', 'sha256']);
  if (value.kind !== NATIVE_CONTROL_BINDINGS_KIND || ![1, 2].includes(value.version) || value.approval.status !== 'reviewed' ||
      !id(value.approval.reviewId) || !SCOPED.every((key) => id(value.scope[key])) ||
      ![value.automation.sha256, value.journeyPolicyDigest].every((digest) => DIGEST.test(digest ?? '')) ||
      ![value.theme, value.collector, value.browser.name, value.browser.profile].every(text) ||
      ![value.viewport.width, value.viewport.height].every((side) => Number.isSafeInteger(side) && side > 0) ||
      !distinct(value.routes, (route) => typeof route === 'string' && /^\/[^?#]*$/.test(route)) ||
      (links ? value.linkStyleProfile !== UI_PATTERN_DESTINATION_LINK_STYLE_PROFILE ||
        !same(value.styleProperties, ['border-radius']) : !distinct(value.styleProperties, (name) => STYLE_PROPERTIES.includes(name))) ||
      !Array.isArray(value.controls) || !value.controls.length) fail('invalid or unreviewed native binding profile');
  assertRepositoryRelativePath(value.automation.path, 'consistency automation');
  const ids = [], selectors = [];
  for (const binding of value.controls) {
    keys(binding, ['controlId', 'route', 'purpose', 'name', 'referencePatternId',
      ...(links ? ['markerId', 'navigationTestId', 'href', 'currentSource'] : ['testId', 'type'])]);
    if (!id(binding.controlId) || !id(binding.purpose) ||
        (binding.referencePatternId !== null &&
          !(id(binding.referencePatternId) && binding.referencePatternId.startsWith('ui-pattern.semantic.'))) ||
        !text(binding.name) ||
        (links ? !text(binding.markerId) || !text(binding.navigationTestId) ||
          typeof binding.href !== 'string' || !/^\/(?!\/)[^?#\\\s]*$/.test(binding.href) ||
          !['aria-current', 'data-active'].includes(binding.currentSource)
          : !['button', 'submit', 'reset'].includes(binding.type) || !text(binding.testId)) ||
        !value.routes.includes(binding.route)) fail('invalid reviewed native control binding');
    ids.push(binding.controlId);
    selectors.push(canonicalJson([binding.route, links ? binding.markerId : binding.testId]));
  }
  if (!distinct(ids, text) || !distinct(selectors, text)) fail('ambiguous duplicate control binding');
}

function committedBlobHash(root, commit, path) {
  const git = (...args) => execFileSync('git', ['--no-replace-objects', '--literal-pathspecs', ...args], {
    cwd: root, stdio: ['ignore', 'pipe', 'ignore'],
  });
  try {
    const entry = /^100(?:644|755) blob ([a-f0-9]{40})\t([^\0]+)\0$/.exec(
      git('ls-tree', '-z', commit, '--', path).toString('utf8'),
    );
    if (entry?.[2] !== path) return null;
    return `sha256:${createHash('sha256').update(git('cat-file', 'blob', entry[1])).digest('hex')}`;
  } catch {
    return null;
  }
}

function exactFile(root, path, digest, label) {
  if (!DIGEST.test(digest ?? '')) fail(`${label} requires an exact trusted digest`);
  const file = readRepositoryFile(root, path, label);
  if (!file || `sha256:${file.sha256}` !== digest) fail(`${label} does not match trusted bytes`);
  return file;
}

function keys(value, expected, label = 'binding') {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !same(Object.keys(value).sort(), [...expected].sort())) fail(`invalid ${label} fields`);
}

function text(value) {
  return typeof value === 'string' && Boolean(value.trim());
}

function id(value) {
  return typeof value === 'string' && ID.test(value);
}

function distinct(values, valid) {
  return Array.isArray(values) && values.length > 0 &&
    values.every(valid) && new Set(values).size === values.length;
}

function fail(message) {
  throw new TypeError(`Native pattern consistency: ${message}`);
}
