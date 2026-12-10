import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { parse } from 'parse5';
import { createInterfaceEvidenceReport, interfaceEvidenceEvaluations } from '../lib/interface-evidence.mjs';
import { createJourneyRecorder, createJourneyReport } from '../lib/journeys.mjs';
import { createAuthoritativeRatchetDecision } from '../lib/ratchet.mjs';
import { createRunEnvelope, policyDigest, resolveRunIdentity, sha256 } from '../lib/run-contract.mjs';
import { ownerTargetsHash } from '../lib/targets.mjs';
import { attr, capturedPaintIdentity, documentElements, elementPath, label } from '../lib/ui-pattern-captured-dom.mjs';
import { capturePlaywrightPaintAttestations, UI_PATTERN_DESTINATION_LINK_STYLE_PROFILE } from '../lib/ui-pattern-collector.mjs';
import {
  NATIVE_CONTROL_BINDINGS_KIND, SCOPED_STYLE_REFERENCE_KIND, produceNativeControlConsistencyEvidence,
} from '../lib/ui-pattern-consistency-browser.mjs';
import {
  assessPatternConsistency, evaluatePatternConsistencyScore, PATTERN_CONSISTENCY_POLICY_KIND,
  PATTERN_STYLE_DRIFT_METRIC, patternConsistencyDigest,
} from '../lib/ui-pattern-consistency.mjs';
import {
  applyUiPatternVisualManifest, createUiPatternCandidate, createUiPatternVisualManifest,
  emptyUiPatternReview, finalizeUiPatternReview, migrateUiPatternReview, prepareUiPatternReviewDraft,
  serializeUiPatternArtifact, uiPatternObservationSnapshot,
} from '../lib/ui-patterns.mjs';
import { DEFAULT_UI_PATTERN_PATHS, loadUiPatternReviewContext, verifyUiPatternRefreshApprovals } from '../lib/ui-pattern-store.mjs';
import { ownerTargets, policy as journeyPolicy } from './contract-helpers.mjs';
import { tempRepo } from './helpers.mjs';

const policy = journeyPolicy();
const JUDGE = policyDigest(policy);
const SCOPE = { useCaseId: 'create-record', journeyId: 'standard', variantId: 'standard' };
const BROWSER = { name: 'chromium', profile: 'Fixture desktop' };
const VIEWPORT = { width: 4, height: 4 };
const RECT = { x: 0, y: 0, ...VIEWPORT };
const THEME = 'fixture-light';
const COLLECTOR = 'fixture-v2';
const PRIMARY = 'ui-pattern.semantic.primary-action';
const QUIET = 'ui-pattern.semantic.quiet-action';
const NAVIGATION = 'ui-pattern.semantic.application-navigation';
const HEADING = 'ui-pattern.semantic.heading-hierarchy';
const AUTOMATION = 'e2e/standard.spec.ts';
const SOURCE = 'export const operation = { testId: "create", action: "create-record" };\n';
const CANDIDATE = 'evidence/candidate.json';
const DISCOVERY = 'evidence/discovery.json';
const POLICY = 'evidence/journeys-policy.json';
const REVIEW = 'evidence/saved-review.json';
const ENVELOPE = 'evidence/context.json';
const INTERFACE = 'evidence/browser-interface.json';
const digest = (bytes) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
const text = (value) => `${JSON.stringify(value, null, 2)}\n`;
const file = (root, path) => readFileSync(join(root, path));
const liveLink = '<a href="/records" aria-current="page"><span id="current-records">Records</span></a>';
const linkDom = (body) => `<div data-testid="sidebar"><nav>${body}</nav></div>`;

function png(red) {
  const chunk = (name, data) => {
    const prefix = Buffer.alloc(8);
    prefix.writeUInt32BE(data.length);
    prefix.write(name, 4);
    let crc = -1;
    for (const byte of Buffer.concat([prefix.subarray(4), data])) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    const suffix = Buffer.alloc(4);
    suffix.writeUInt32BE((crc ^ -1) >>> 0);
    return Buffer.concat([prefix, data, suffix]);
  };
  const rows = Buffer.alloc(4 * 13);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) rows[row * 13 + 1 + col * 3 + (red ? 0 : 2)] = 255;
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', Buffer.from([0, 0, 0, 4, 0, 0, 0, 4, 8, 2, 0, 0, 0])),
    chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

function repository() {
  const root = tempRepo({ [AUTOMATION]: SOURCE });
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const commit = () => {
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
      '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '--no-verify', '-qm', 'Fixture checkout');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q'); git('add', '--', AUTOMATION);
  return { root, base: commit(), head: commit(), commitFile: (path, contents) => {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contents);
    git('add', '--', path);
    return commit();
  } };
}

function bindings() {
  return {
    kind: NATIVE_CONTROL_BINDINGS_KIND, version: 1,
    approval: { status: 'reviewed', reviewId: 'fixture-owner' },
    scope: SCOPE, journeyPolicyDigest: JUDGE, browser: BROWSER, theme: THEME,
    viewport: VIEWPORT, collector: COLLECTOR, routes: ['/records'],
    automation: { path: AUTOMATION, sha256: digest(SOURCE) },
    styleProperties: ['variant', 'color'],
    controls: [{
      controlId: 'create-record', route: '/records', testId: 'create', purpose: 'create-record',
      type: 'submit', name: 'Create record', referencePatternId: PRIMARY,
    }],
  };
}

function linkBindings() {
  return {
    ...bindings(), version: 2, linkStyleProfile: UI_PATTERN_DESTINATION_LINK_STYLE_PROFILE,
    styleProperties: ['border-radius'],
    controls: [{
      controlId: 'record-list', route: '/records', markerId: 'current-records', navigationTestId: 'sidebar',
      purpose: 'navigate-to-record-list', href: '/records', name: 'Records', currentSource: 'aria-current',
      referencePatternId: NAVIGATION,
    }],
  };
}

function nativeStage(repo, commit, {
  drift = false, sightings = 1, missing = false, unmatched = false, duplicate = false, absentColor = false,
  disposition = 'correct', detachedDraft = false, familyDefaultOnly = false, interfaceCommit = commit,
  coverageOnly = false, unmappedLast = false, link = false, missingStyle = false, badNavigation = false, hover = false,
  contextOnly = false, capturedLink, captureName = 'capture', headingHistory, from,
} = {}) {
  const color = drift ? 'red' : 'blue';
  const variant = drift ? 'light' : 'filled';
  const component = link ? 'NativeLink' : 'Button';
  const familyId = link ? NAVIGATION : PRIMARY;
  const seed = createUiPatternCandidate({
    scan: {
      files: ['src/Form.tsx'], occurrences: [],
      componentUsages: [{ component, props: link ? {} : { color, variant }, file: 'src/Form.tsx', line: 1, column: 1 },
        ...(headingHistory ? [{ component: 'Title', props: {}, file: 'src/Form.tsx', line: 2, column: 1 }] : [])],
    },
    config: { patterns: { components: { module: '@product/base' }, semantic: { profile: link ? 'design-system-v1' : 'action-buttons-v1' } } },
    baseline: { debt: {} }, source: { ...(from ? { semanticMigration: { fromCanonicalHash: from } } : {}) },
  });
  const patternVariantId = seed.implementationVariants.find(({ matcher }) => matcher.component === component).id;
  const reportPath = 'evidence/journeys.json';
  const policyText = text(policy);
  const recorder = createJourneyRecorder(SCOPE);
  recorder.beginStep('open'); recorder.record('editedFields', 4); recorder.endStep();
  const report = createJourneyReport([recorder.finish({ status: 'successful' })], {
    catalog: ['create-record'], policy,
    run: createRunEnvelope(resolveRunIdentity(repo.root, { policy, candidateCommit: commit, browser: BROWSER }), {
      statuses: ['successful'],
    }),
  });
  const reportText = text(report);
  const files = { [POLICY]: policyText, [reportPath]: reportText, [DISCOVERY]: serializeUiPatternArtifact(seed) };
  const images = new Map();
  const assets = [], unmappedObservations = [], observations = [], checkpoints = [];
  for (let step = 1; step <= sightings; step++) {
    const checkpoint = `${captureName}-${step}`;
    const heading = Boolean(headingHistory && step > 1);
    const occluded = headingHistory === 'current' && step === 3;
    const tag = heading ? 'h3' : link ? 'a' : 'button';
    const button = `<button type="submit" data-testid="${unmatched ? 'one-off' : 'create'}" data-variant="${variant}"${absentColor ? '' : ` data-color="${color}"`}>Create record</button>`;
    const anchor = unmatched ? liveLink.replace('current-records', 'one-off') : liveLink;
    const html = heading ? '<main><h3>Results</h3></main>'
      : link ? linkDom(`${missing ? '' : anchor}${duplicate ? anchor : ''}`)
      : `<main>${missing ? '' : button}${duplicate ? button : ''}</main>`;
    const imageBytes = capturedLink?.captured ?? png(drift);
    const imagePath = `evidence/${checkpoint}.png`;
    const domPath = `evidence/${checkpoint}.html`;
    const screenshot = { path: imagePath, sha256: createHash('sha256').update(imageBytes).digest('hex'), ...VIEWPORT };
    const dom = { path: domPath, sha256: sha256(html) };
    images.set(imagePath, imageBytes);
    files[domPath] = html;
    const cp = { name: checkpoint, step, route: '/records', screenshot, dom,
      atomicControls: { version: 1, controls: [] }, observationIds: [] };
    checkpoints.push(cp);
    if (missing) continue;
    const id = `observation-${step}`;
    const unmapped = unmappedLast && step === sightings;
    const evidenceMode = contextOnly || occluded ? 'checkpoint-context' : 'element-observation';
    const nodes = documentElements(parse(html));
    const node = nodes.find(({ tagName }) => tagName === tag);
    const { identityHash, nodeIdentityHash } = capturedPaintIdentity(node);
    const paintAttestation = capturedLink?.attestations.link[0] ?? {
      kind: 'ux-guard-element-paint-attestation', version: 2, outcome: occluded ? 'rejected' : 'painted',
      identityStable: true, geometryStable: true, identityHash, reasonCodes: occluded ? ['fully-occluded'] : ['capture-stable', 'painted'],
      hitTest: { algorithm: 'area-grid-v1', rows: 5, columns: 5, samples: 25, targetHits: occluded ? 0 : 25,
        visibleFraction: occluded ? 0 : 1, minimumVisibleFraction: 2 / 3 },
      geometry: { before: RECT, after: RECT, visible: RECT, viewport: VIEWPORT, intersectionRatio: 1 },
      visibility: { checkVisibilitySupported: true, checkVisibilityResult: true, effectiveOpacity: 1,
        display: 'block', visibility: 'visible', contentVisibility: 'visible' },
      semanticFacts: { nodeIdentityHash, interactionStable: true, button: tag === 'button', hasPopup: null,
        interaction: JSON.stringify([false, hover, false, null, null, null, tag === 'a' ? 'page' : null, null, null]) },
      ...(tag === 'a' && !missingStyle ? {
        linkState: { href: '/records', active: null, current: 'page', disabled: null, focusVisible: false,
          navigationIdentityHash: badNavigation ? 'f'.repeat(64) : capturedPaintIdentity(nodes.find(({ tagName }) => tagName === 'nav')).nodeIdentityHash },
        linkStyle: { profile: UI_PATTERN_DESTINATION_LINK_STYLE_PROFILE, borderRadius: drift ? '17px' : '4px' },
      } : {}),
    };
    const runtime = {
      component: heading ? 'Title' : component, adapter: COLLECTOR, role: null,
      nativeSemantics: { tag, type: tag === 'button' ? 'submit' : null },
      props: tag !== 'button' ? {} : { variant, ...(absentColor ? {} : { color }) },
      ancestry: tag === 'a' ? { nav: true } : {}, accessibility: { text: label(node) },
      state: { busy: false, disabled: false, expanded: false, pressed: false, selected: false },
    };
    (unmapped ? unmappedObservations : assets).push({
      id, kind: 'context', evidenceMode, path: imagePath,
      sha256: `sha256:${screenshot.sha256}`, mediaType: 'image/png', ...VIEWPORT, alt: 'Submit record',
      state: 'journey-visible', variantLabel: 'Fixture control', ...(evidenceMode === 'element-observation' ? { crop: RECT } : {}),
      paintAttestation,
      source: {
        type: 'executed-browser-journey-context', interfaceId: 'browser-ui', executionStatus: 'successful',
        ...SCOPE, route: cp.route, checkpoint, step: `${step}`, domRef: dom, runtime,
        patternVariantId: unmapped ? null : heading
          ? seed.implementationVariants.find(({ matcher }) => matcher.component === 'Title').id : patternVariantId,
        associationMode: unmapped ? 'runtime-unmapped' : 'runtime-static-variant',
        semanticPatternId: unmapped || unmatched ? null : heading ? HEADING : drift && !link ? QUIET : familyId,
        semanticClassification: unmapped || unmatched ? 'unresolved' : 'classified',
        semanticReason: 'Fixture records the collector styling suggestion.',
        semanticSubtype: null, elementFingerprint: identityHash,
      },
    });
    cp.observationIds.push(id);
    observations.push({
      id, useCaseId: SCOPE.useCaseId, journeyId: SCOPE.journeyId, journeyVariantId: SCOPE.variantId,
      checkpoint, step, route: cp.route, executionStatus: 'successful', fingerprint: identityHash,
      screenshot, dom, visualEvidenceMode: evidenceMode, crop: evidenceMode === 'element-observation' ? RECT : null, paintAttestation,
      resolvedComponent: runtime.component, adapter: runtime.adapter, role: runtime.role, props: runtime.props,
      ancestry: runtime.ancestry, accessibility: runtime.accessibility, state: runtime.state, nativeSemantics: runtime.nativeSemantics,
      ...(unmappedLast ? {
        patternVariantId: unmapped ? null : patternVariantId,
        semanticPatternId: unmapped || unmatched ? null : drift && !link ? QUIET : familyId,
        semanticClassification: unmapped || unmatched ? 'unresolved' : 'classified',
        semanticReason: 'Fixture records the collector styling suggestion.', semanticSubtype: null,
      } : {}),
    });
  }
  const collectionStatus = missing ? 'observed-empty' : unmatched ? 'observed-unresolved' : 'observed-classified';
  const provenance = {
    candidateCanonicalHash: seed.canonicalHash, candidateSha256: sha256(serializeUiPatternArtifact(seed)),
    journeyPolicySha256: sha256(policyText), collector: COLLECTOR,
  };
  const envelope = {
    kind: 'ux-guard-ui-pattern-context-envelope', version: 2, canonicalHash: '',
    ...SCOPE, attempted: true, interfaceId: 'browser-ui', executionStatus: 'successful',
    collectionStatus, errors: [], provenance, checkpoints, observations,
  };
  envelope.canonicalHash = sha256(envelope);
  files[ENVELOPE] = text(envelope);
  const manifest = createUiPatternVisualManifest({
    source: {
      candidateCanonicalHash: provenance.candidateCanonicalHash, candidateSha256: `sha256:${provenance.candidateSha256}`,
      journeyPolicySha256: `sha256:${provenance.journeyPolicySha256}`, contextCollector: COLLECTOR,
      theme: THEME, producer: 'fixture', journeyReport: { path: reportPath, sha256: digest(reportText), policyDigest: JUDGE },
    },
    journeyCoverage: {
      version: 1, journeys: [{ ...SCOPE, status: collectionStatus, checkpointCount: checkpoints.length, observationCount: observations.length }],
      atomicCheckpoints: checkpoints.map((cp) => ({
        ...SCOPE, step: `${cp.step}`, checkpoint: cp.name, imageSha256: `sha256:${cp.screenshot.sha256}`, inventory: cp.atomicControls,
      })),
      ...(unmappedObservations.length ? { unmappedObservations } : {}),
    },
    patterns: [...Map.groupBy(assets, (asset) => asset.source.patternVariantId)].map(([patternId, assets]) =>
      ({ patternId, status: 'available', reason: null, contextReason: null, assets })),
  });
  const path = 'evidence/manifest.json';
  files[path] = serializeUiPatternArtifact(manifest);
  const candidate = applyUiPatternVisualManifest(seed, manifest, { path, sha256: digest(files[path]) });
  files[CANDIDATE] = serializeUiPatternArtifact(candidate);
  let referenceReview;
  if (!headingHistory && !drift && !unmatched && !contextOnly && assets.length) {
    const review = emptyUiPatternReview(CANDIDATE, candidate.canonicalHash);
    const family = candidate.patterns.find(({ id }) => id === familyId);
    const evidence = family.visualEvidence.assets.filter(({ kind }) => kind === 'context');
    review.decisions[familyId] = { status: 'approved', allowedContexts: family.allowedContexts };
    const snapshot = Object.fromEntries(evidence.map((asset) => [asset.id, uiPatternObservationSnapshot(asset)]));
    review.evidenceReviews[familyId] = {
      snapshot, familyDefault: familyDefaultOnly ? { disposition: 'correct', rationale: null } : null,
      variantDefaults: {},
      observationOverrides: familyDefaultOnly ? {} : Object.fromEntries(Object.entries(snapshot).map(([id, expected]) => [id, {
        expected, disposition, rationale: disposition === 'correct' ? null : 'Outside this reviewed purpose.',
      }])),
    };
    files[REVIEW] = detachedDraft ? text({ kind: 'ux-guard-ui-pattern-evidence-draft', status: 'draft-not-authority' })
      : serializeUiPatternArtifact(finalizeUiPatternReview(review, candidate));
    referenceReview = { path: REVIEW, sha256: digest(files[REVIEW]), commit: repo.commitFile(REVIEW, files[REVIEW]) };
  }
  files[INTERFACE] = text(createInterfaceEvidenceReport({
    interfaceId: 'browser-ui', producer: { name: 'native-fixture', version: '1', command: 'test fixture' },
    repository: { commit: interfaceCommit, dirty: false },
    useCases: [{
      useCaseId: SCOPE.useCaseId, mapping: { status: 'candidate', source: AUTOMATION, rationale: 'Fixture.' },
      delivery: { status: 'delivered', rationale: 'Executed outcome.', evidence: [reportPath] },
      journeys: [{
        journeyId: SCOPE.journeyId, variantId: SCOPE.variantId, status: 'successful', metrics: { editedFields: 4 },
        assertions: [{ assertionId: 'created', status: 'pass', dimension: 'efficiency', summary: 'Created.', evidence: [reportPath] }],
      }],
    }],
  }));
  const root = tempRepo(files);
  for (const [imagePath, imageBytes] of images) writeFileSync(join(root, imagePath), imageBytes);
  const baseArgs = {
    root, repositoryRoot: repo.root, candidatePath: CANDIDATE, journeyPolicyPath: POLICY, bindings: link ? linkBindings() : bindings(),
    trusted: {
      commit, candidateHash: digest(files[CANDIDATE]), envelopes: [{ path: ENVELOPE, sha256: digest(files[ENVELOPE]) }],
      browserReport: { path: INTERFACE, sha256: digest(files[INTERFACE]) },
    },
  };
  if (coverageOnly) baseArgs.bindings.controls[0].referencePatternId = null;
  baseArgs.bindingsHash = patternConsistencyDigest(baseArgs.bindings);
  return {
    report, args: baseArgs, referenceReview, candidate, manifest, envelope,
    produce(reference = false) {
      return produceNativeControlConsistencyEvidence({
        ...baseArgs, trusted: {
          ...baseArgs.trusted,
          ...(reference ? { referenceReview } : {}),
        },
      });
    },
  };
}

function reviewedPolicy(reference) {
  return {
    kind: PATTERN_CONSISTENCY_POLICY_KIND, version: 1, approval: { status: 'reviewed', reviewId: 'fixture-pattern-review' },
    referenceEvidenceHash: reference.evidenceHash, journeyPolicyDigest: JUDGE,
    styleProfileDigest: reference.evidence.styleProfileDigest, scope: SCOPE, inventory: 'complete', regression: 'adopted',
    references: [{
      id: 'primary-create', familyId: PRIMARY, purpose: 'create-record', role: 'button', state: 'enabled',
      style: { variant: 'filled', color: 'blue' }, proofObservationId: 'observation-1',
    }],
    controls: [{ controlId: 'create-record', state: 'enabled', referenceId: 'primary-create' }],
  };
}

function normalizedInput(reference, current) {
  const policy = reviewedPolicy(reference);
  return { policy, policyHash: patternConsistencyDigest(policy), referenceEvidence: reference.evidence,
    evidence: current.evidence, evidenceHash: current.evidenceHash };
}

function adoptedRatchet(repo, candidate, reference, current, input) {
  return createAuthoritativeRatchetDecision({
    bundle: {
      authority: 'trusted-base-advisory', rollout: 'advisory', audit: {},
      baseCommit: repo.base, candidateCommit: repo.head, journeys: candidate.report,
      verdict: {
        run: candidate.report.run, readiness: { trustedExecution: true },
        journeys: [{ ...SCOPE, executionStatus: 'successful' }],
        targetAttainment: { status: 'met' }, regression: { status: 'unchanged' },
      },
    },
    producer: { evidence: 'trusted-base-owned', aggregation: 'trusted-base-owned',
      candidateProductCodeExecuted: true, candidateHarnessExecuted: false },
    patternConsistency: [{
      policy: input.policy, policyHash: input.policyHash, referenceEvidence: reference.evidence,
      floorEvidence: reference.evidence, floorEvidenceHash: reference.evidenceHash,
      candidateEvidence: current.evidence, candidateEvidenceHash: current.evidenceHash,
    }],
  });
}

function driftTargets(input) {
  const targets = ownerTargets(policy, { metrics: [
    { metric: PATTERN_STYLE_DRIFT_METRIC, journeyRef: 'journey.create-record.browser-ui.standard', operator: 'at-most', value: 0 },
  ] });
  targets.sourceArtifacts.push({ id: 'pattern-consistency-policy', path: 'fixture/policy.json', sha256: input.policyHash.slice(7) });
  targets.canonicalHash = ownerTargetsHash(targets);
  return targets;
}

// Exercise the real two-sample collector against the fixture DOM. The browser
// sampler boundary is injected; the native paint result is not hand-authored.
async function capturedRadius(before = '4px', after = before) {
  const nodes = documentElements(parse(linkDom(liveLink)));
  const identities = (node) => {
    const position = elementPath(node);
    const identity = JSON.stringify({
      path: position.slice(-10).map(([tag, index]) => `${tag}:nth-child(${index + 1})`),
      tag: node.tagName, id: attr(node, 'id'), role: null, type: null, name: null,
      testId: null, ariaLabel: null, text: label(node),
    });
    return { identity, nodeIdentity: `${position.map(([tag, index]) => `${tag}:${index}`).join('/')}\n${identity}` };
  };
  let captured = false;
  const locator = { evaluateAll: async (_, options) => {
    assert.equal(options.collectDestinationLinkStyle, true);
    return [{
      ...identities(nodes.find(({ tagName }) => tagName === 'a')), outcome: 'painted', reasonCodes: ['painted'],
      rect: RECT, visibleRect: RECT, viewport: VIEWPORT, intersectionRatio: 1,
      visibility: { checkVisibilitySupported: true, checkVisibilityResult: true, effectiveOpacity: 1,
        display: 'block', visibility: 'visible', contentVisibility: 'visible' },
      hitTest: { algorithm: 'area-grid-v1', rows: 5, columns: 5, samples: 25, targetHits: 25,
        visibleFraction: 1, minimumVisibleFraction: 2 / 3 },
      button: false, hasPopup: null, interaction: '[false,false,false,null,null,null,"page",null,null]',
      linkState: { href: '/records', active: null, current: 'page', disabled: null, focusVisible: false,
        navIdentity: identities(nodes.find(({ tagName }) => tagName === 'nav')).nodeIdentity },
      linkRadius: captured ? after : before,
    }];
  } };
  return capturePlaywrightPaintAttestations({
    targets: [{ id: 'link', locator }], linkStyleProfile: UI_PATTERN_DESTINATION_LINK_STYLE_PROFILE,
    capture: async () => { captured = true; return png(before === '17px'); },
  });
}

async function scopedFixture() {
  const repo = repository();
  const old = nativeStage(repo, repo.base, { link: true, missingStyle: true, headingHistory: 'prior', sightings: 3, captureName: 'broad' });
  const broadCommit = repo.commitFile('src/broad-marker', 'independent broader capture\n');
  const broad = nativeStage(repo, broadCommit, {
    link: true, missingStyle: true, headingHistory: 'current', sightings: 3,
    from: old.candidate.canonicalHash, captureName: 'broad',
  });
  const defaults = DEFAULT_UI_PATTERN_PATHS;
  const archive = emptyUiPatternReview(defaults.candidate, old.candidate.canonicalHash);
  for (const id of [NAVIGATION, HEADING]) {
    const pattern = old.candidate.patterns.find((pattern) => pattern.id === id);
    archive.decisions[id] = { status: 'approved', allowedContexts: pattern.allowedContexts };
    archive.evidenceReviews[id] = { snapshot: Object.fromEntries(pattern.visualEvidence.assets
      .filter(({ kind }) => kind === 'context').map((asset) => [asset.id, uiPatternObservationSnapshot(asset)])),
    familyDefault: { disposition: 'correct', rationale: null }, variantDefaults: {}, observationOverrides: {} };
  }
  const historyRoot = old.args.root;
  mkdirSync(join(historyRoot, dirname(defaults.candidate)), { recursive: true });
  writeFileSync(join(historyRoot, defaults.candidate), file(historyRoot, CANDIDATE));
  writeFileSync(join(historyRoot, defaults.review), serializeUiPatternArtifact(finalizeUiPatternReview(archive, old.candidate)));
  const draft = migrateUiPatternReview(finalizeUiPatternReview(archive, old.candidate), old.candidate, broad.candidate);
  draft.candidate.path = CANDIDATE;
  const broadRoot = broad.args.root;
  const putBroad = (contents) => {
    writeFileSync(join(broadRoot, REVIEW), contents);
    return { path: REVIEW, sha256: digest(contents), commit: repo.commitFile(REVIEW, contents) };
  };
  writeFileSync(join(broadRoot, REVIEW), serializeUiPatternArtifact(prepareUiPatternReviewDraft(draft, broad.candidate)));
  const context = loadUiPatternReviewContext(broadRoot, { candidate: CANDIDATE, review: REVIEW, preview: defaults.preview },
    { historyRoot, retirementPolicyPath: POLICY, requireSaved: true });
  assert.equal(context.retirementWitnesses.length, 1);
  const saved = finalizeUiPatternReview(context.review, broad.candidate, context.retirementWitnesses);
  assert.equal(saved.evidenceRetirementHistory.length, 1);
  const review = putBroad(serializeUiPatternArtifact(saved));
  assert.equal(verifyUiPatternRefreshApprovals({ ...context, review: saved }).length, 1);
  const catalog = {
    root: broadRoot, candidate: { path: CANDIDATE, sha256: broad.args.trusted.candidateHash }, review,
    journeyPolicyPath: POLICY, envelopes: broad.args.trusted.envelopes,
    history: { root: historyRoot, candidateHash: digest(file(historyRoot, defaults.candidate)),
      reviewHash: digest(file(historyRoot, defaults.review)) },
  };
  const pilot = nativeStage(repo, repo.base, {
    link: true, sightings: 2, familyDefaultOnly: true, capturedLink: await capturedRadius(), captureName: 'pilot',
  });
  const { args } = pilot;
  const decision = styleChoice(pilot);
  const pin = (value, target = args.root) => {
    const path = 'evidence/scoped-visual-choice.json';
    const bytes = text(value);
    writeFileSync(join(target, path), bytes);
    return { path, sha256: digest(bytes), commit: repo.commitFile(path, bytes) };
  };
  const scopedStyleReference = { decision: pin(decision), discoveryPath: DISCOVERY, catalog };
  const produce = (scoped = scopedStyleReference, override = args) => produceNativeControlConsistencyEvidence({
    ...override, trusted: { ...override.trusted, scopedStyleReference: scoped },
  });
  return { repo, produce, pilot, broad, saved, catalog, decision, pin, putBroad, scopedStyleReference };
}

function styleChoice({ args, candidate, manifest, report }) {
  const [asset] = manifest.patterns.flatMap(({ assets }) => assets);
  return {
    kind: SCOPED_STYLE_REFERENCE_KIND, version: 1, effect: 'style-reference-only', reviewId: 'independent-owner-review',
    scope: SCOPE, styleProfileDigest: args.bindingsHash, familyId: NAVIGATION, observationId: asset.id,
    controlId: 'record-list', purpose: 'navigate-to-record-list', role: 'link', state: 'current-enabled',
    style: { 'border-radius': '4px' },
    capture: {
      commit: report.run.provenance.candidate.commit,
      candidateHash: args.trusted.candidateHash, discoveryHash: manifest.source.candidateSha256,
      manifestHash: candidate.visualManifest.sha256, reportHash: manifest.source.journeyReport.sha256,
      journeyPolicyHash: manifest.source.journeyPolicySha256, envelope: args.trusted.envelopes[0],
      checkpoint: asset.source.checkpoint, step: asset.source.step, route: asset.source.route, screenshotHash: asset.sha256,
      domHash: `sha256:${asset.source.domRef.sha256}`, paintHash: patternConsistencyDigest(asset.paintAttestation),
    },
  };
}

test('independent scoped style reference preserves verified broad history and reports one drift without a score', async () => {
  const { repo, produce, pilot, decision } = await scopedFixture();
  const reference = produce();
  assert.deepEqual(reference.evidence.observations[0].style, { 'border-radius': '4px' });
  assert.equal(reference.evidence.observations[0].referenceFamilyId, NAVIGATION);
  assert.equal(reference.evidence.observations[0].referenceReviewHash, digest(text(decision)));
  assert.equal(reference.evidence.observations[1].reason, 'no-exact-owner-reference-acceptance');
  assert.equal(reference.evidence.observations[1].referenceReviewHash, undefined);
  assert.equal(pilot.produce(true).evidence.observations[0].reason, 'no-exact-owner-reference-acceptance');
  const candidate = nativeStage(repo, repo.head, { link: true, drift: true, sightings: 2, capturedLink: await capturedRadius('17px') });
  const current = candidate.produce();
  const policy = { ...reviewedPolicy(reference), inventory: 'partial',
    references: [{ id: 'list-style', familyId: NAVIGATION, purpose: decision.purpose, role: 'link',
      state: decision.state, style: decision.style, proofObservationId: decision.observationId }],
    controls: [{ controlId: decision.controlId, state: decision.state, referenceId: 'list-style' }],
  };
  const input = { ...normalizedInput(reference, current), policy, policyHash: patternConsistencyDigest(policy) };
  const result = adoptedRatchet(repo, candidate, reference, current, input);
  assert.equal(result.categories.codeRegression.length, 1);
  assert.equal(result.categories.codeRegression[0].type, 'pattern-style-regression');
  const [comparison] = result.patternConsistency;
  assert.equal(comparison.status, 'not-evaluated');
  assert.equal(comparison.candidate.rows[0].familyId, NAVIGATION);
  assert.equal(comparison.candidate.rows[0].sightings.length, 2);
  assert.deepEqual(comparison.candidate.coverage, { status: 'incomplete', expected: null, rated: 1 });
  const targets = driftTargets(input);
  const score = evaluatePatternConsistencyScore(input, { report: current.browserReport, targets, targetsHash: targets.canonicalHash });
  assert.equal(score.status, 'not-scored');
  assert.equal(score.assessment.metric.value, null);
});

test('scoped style references reject draft authority, altered capture identity and mixed packs', async () => {
  const { produce, pilot, broad, pin, decision, scopedStyleReference: input, repo } = await scopedFixture();
  const unpinned = { ...input, decision: { ...input.decision, commit: repo.base } };
  assert.throws(() => produce(unpinned), /independently trusted decision commit/);
  assert.throws(() => produce(input, { ...pilot.args, trusted: { ...pilot.args.trusted, referenceReview: pilot.referenceReview } }), /cannot be combined/);
  assert.throws(() => produce({ ...input, discoveryPath: CANDIDATE }), /producer discovery does not match trusted bytes/);
  assert.throws(() => produce({ ...input, catalog: { ...input.catalog, envelopes: pilot.args.trusted.envelopes } }), /pinned bytes/);
  for (const [change, error] of [
    [{ kind: 'ux-guard-ui-pattern-evidence-draft', effect: 'draft-not-authority' }, /scope and profile/],
    [{ scope: { ...SCOPE, variantId: 'other' } }, /scope and profile/],
    [{ styleProfileDigest: digest('another state profile') }, /scope and profile/],
    [{ observationId: 'absent-observation' }, /qualified mapped observation/],
    [{ capture: { ...decision.capture, checkpoint: 'broad-1' } }, /capture and evidence digests/],
    [{ capture: { ...decision.capture, domHash: digest('not this DOM') } }, /capture and evidence digests/],
    [{ capture: { ...decision.capture, envelope: broad.args.trusted.envelopes[0] } }, /capture and evidence digests/],
    [{ state: 'regular-enabled' }, /purpose, role, state and style/],
    [{ purpose: 'another-action' }, /purpose, role, state and style/],
    [{ style: { 'border-radius': '17px' } }, /purpose, role, state and style/],
  ]) {
    const pinned = pin({ ...decision, ...change });
    assert.throws(() => produce({ ...input, decision: pinned }), error);
  }
  const moved = nativeStage(repo, repo.base, { link: true, capturedLink: await capturedRadius('4px', '17px') });
  const pinned = pin(styleChoice(moved), moved.args.root);
  assert.throws(() => produce({ ...input, decision: pinned }, moved.args), /purpose, role, state and style/);
});

test('scoped style references never waive broad evidence blockers or missing retirement proof', async () => {
  const { produce, catalog, scopedStyleReference: input, putBroad, broad, saved } = await scopedFixture();
  const { history, ...noArchive } = catalog;
  assert.throws(() => produce({ ...input, catalog: noArchive }), /retirement receipts.*verified archive/);
  assert.throws(() => produce({ ...input, catalog: { ...catalog, history: { ...history, reviewHash: digest('other archive') } } }),
    /retirement archive review does not match trusted bytes/);
  const report = 'evidence/journeys.json';
  const reportBytes = file(history.root, report);
  writeFileSync(join(history.root, report), file(broad.args.root, report));
  assert.throws(() => produce(), /journey report does not match its manifest/);
  writeFileSync(join(history.root, report), reportBytes);
  const witness = 'evidence/broad-3.html';
  const bytes = file(history.root, witness);
  writeFileSync(join(history.root, witness), '<main><h3>Changed historical evidence</h3></main>');
  assert.throws(() => produce(), /retirement archive proof did not reverify/);
  writeFileSync(join(history.root, witness), bytes);
  const unresolved = structuredClone(saved);
  delete unresolved.evidenceReviews[NAVIGATION].snapshot['observation-1'];
  const review = putBroad(serializeUiPatternArtifact(prepareUiPatternReviewDraft(unresolved, broad.candidate)));
  assert.throws(() => produce({ ...input, catalog: { ...catalog, review } }),
    /application-navigation approval has 1 unresolved/);
});

test('native destination-link style keeps retained purpose and state and reports one drift with partial coverage', () => {
  const repo = repository();
  const baseline = nativeStage(repo, repo.base, { link: true });
  const reference = baseline.produce(true);
  assert.deepEqual(reference.evidence.observations[0].style, { 'border-radius': '4px' });
  assert.equal(reference.evidence.observations[0].referenceFamilyId, NAVIGATION);
  const candidate = nativeStage(repo, repo.head, { link: true, drift: true, sightings: 2 });
  const current = candidate.produce();
  const policy = { ...reviewedPolicy(reference), inventory: 'partial',
    references: [{ id: 'list-style', familyId: NAVIGATION, purpose: 'navigate-to-record-list', role: 'link',
      state: 'current-enabled', style: { 'border-radius': '4px' }, proofObservationId: 'observation-1' }],
    controls: [{ controlId: 'record-list', state: 'current-enabled', referenceId: 'list-style' }],
  };
  const input = { ...normalizedInput(reference, current), policy, policyHash: patternConsistencyDigest(policy) };
  const result = adoptedRatchet(repo, candidate, reference, current, input);
  assert.equal(result.categories.codeRegression[0].type, 'pattern-style-regression');
  const [comparison] = result.patternConsistency;
  assert.equal(comparison.status, 'not-evaluated');
  assert.deepEqual(comparison.candidate.coverage, { status: 'incomplete', expected: null, rated: 1 });
  assert.deepEqual(comparison.candidate.rows.map(({ familyId, state, status, sightings }) =>
    [familyId, state, status, sightings.length]), [[NAVIGATION, 'current-enabled', 'style-drift', 2]]);
  assert.equal(comparison.candidate.metric.value, null);
  assert.throws(() => assessPatternConsistency({
    ...input, policy: { ...policy, referenceEvidenceHash: baseline.produce().evidenceHash },
    policyHash: patternConsistencyDigest({ ...policy, referenceEvidenceHash: baseline.produce().evidenceHash }),
    referenceEvidence: baseline.produce().evidence,
  }), /no matching accepted proof/);
});

test('destination-link capture does not infer unavailable facts, reconcile altered nesting, or relabel hover as rest', () => {
  const repo = repository();
  for (const [options, reason] of [
    [{ missingStyle: true }, 'native-link-style-facts-unavailable'],
    [{ contextOnly: true }, 'no-qualified-element-paint'],
    [{ duplicate: true }, 'ambiguous-stable-selector'],
    [{ badNavigation: true }, 'native-link-role-destination-or-state-not-reconciled'],
    [{ unmatched: true }, 'no-reviewed-control-binding'],
  ]) {
    const stage = nativeStage(repo, repo.base, { link: true, ...options });
    const [row] = stage.produce().evidence.observations;
    assert.equal(row.reason, reason);
    assert.equal(row.style, null);
    assert.equal(row.controlId, null);
  }
  const hover = nativeStage(repo, repo.base, { link: true, hover: true });
  assert.equal(hover.produce().evidence.observations[0].state, 'current-enabled-hover');
  const defaultReview = nativeStage(repo, repo.base, { link: true, familyDefaultOnly: true });
  assert.equal(defaultReview.produce(true).evidence.observations[0].reason, 'no-exact-owner-reference-acceptance');
});

test('native saved proof and repeated changed captures reach the adopted ratchet and reviewed metric', () => {
  const repo = repository();
  const reference = nativeStage(repo, repo.base).produce(true);
  assert.ok(reference.evidence.observations[0].referenceReviewHash);
  const candidate = nativeStage(repo, repo.head, { drift: true, sightings: 2 });
  const current = candidate.produce();
  const input = normalizedInput(reference, current);
  const assessment = assessPatternConsistency(input);
  assert.equal(assessment.counts['style-drift'], 1);
  assert.equal(assessment.rows[0].familyId, PRIMARY);
  assert.equal(assessment.rows[0].sightings.length, 2);
  assert.equal(assessment.rows[0].sightings[0].style.variant, 'light');

  const result = adoptedRatchet(repo, candidate, reference, current, input);
  assert.equal(result.recommendedExit, 1);
  assert.equal(result.categories.codeRegression[0].type, 'pattern-style-regression');

  const originalTargets = ownerTargets(policy, { metrics: [
    { metric: 'editedFields', journeyRef: 'journey.create-record.standard', operator: 'at-most', value: 3 },
  ] });
  const historical = interfaceEvidenceEvaluations(current.browserReport, { targets: originalTargets });
  assert.equal(historical[0].score.value, 75);
  const targets = driftTargets(input);
  const evaluated = evaluatePatternConsistencyScore(input, { report: current.browserReport, targets, targetsHash: targets.canonicalHash });
  assert.equal(evaluated.score.value, 0);
  assert.equal(evaluated.assessment.metric.value, 1);
  assert.deepEqual(interfaceEvidenceEvaluations(current.browserReport, { targets: originalTargets }), historical);
});

test('exact unmapped sightings prevent complete coverage without hiding known adopted style drift', () => {
  const repo = repository();
  const reference = nativeStage(repo, repo.base).produce(true);
  const candidate = nativeStage(repo, repo.head, { drift: true, sightings: 2, unmappedLast: true });
  const current = candidate.produce();
  const input = normalizedInput(reference, current);
  const result = adoptedRatchet(repo, candidate, reference, current, input);
  const [comparison] = result.patternConsistency;
  assert.equal(result.recommendedExit, 2);
  assert.equal(result.categories.executionOrEvidence[0].type, 'pattern-consistency-coverage-unavailable');
  assert.equal(result.categories.codeRegression[0].type, 'pattern-style-regression');
  assert.deepEqual(comparison.candidate.coverage, { status: 'incomplete', expected: 1, rated: 1 });
  const [unmapped] = comparison.candidate.unboundSightings;
  assert.deepEqual([unmapped.id, unmapped.reason, unmapped.nextAction],
    ['observation-2', 'no-catalog-association', 'review-alignment-or-new-purpose']);
  const targets = driftTargets(input);
  const evaluated = evaluatePatternConsistencyScore(input, { report: current.browserReport, targets, targetsHash: targets.canonicalHash });
  assert.equal(evaluated.status, 'not-scored');
  assert.equal(evaluated.assessment.metric.value, null);

  // This diagnostic is the same painted, selector-bound button as the mapped
  // observation. It must not be eligible for a review disposition or reference.
  const mixedReference = nativeStage(repo, repo.base, { sightings: 2, unmappedLast: true }).produce(true);
  assert.equal(mixedReference.evidence.observations[0].referenceFamilyId, PRIMARY);
  assert.equal(mixedReference.evidence.observations[1].controlId, null);
  assert.equal(mixedReference.evidence.observations[1].referenceReviewHash, undefined);
  const bad = normalizedInput(mixedReference, current);
  bad.policy.references[0].proofObservationId = 'observation-2';
  bad.policyHash = patternConsistencyDigest(bad.policy);
  assert.throws(() => assessPatternConsistency(bad), /no matching accepted proof/);
});

test('native adapter rejects unbound commit scope profile authority and edited source', () => {
  const repo = repository();
  const stage = nativeStage(repo, repo.base);
  const args = stage.args;
  assert.throws(() => produceNativeControlConsistencyEvidence({
    ...args, trusted: { ...args.trusted, commit: repo.head },
  }), /reviewed checkout/);
  assert.throws(() => produceNativeControlConsistencyEvidence({
    ...args, trusted: { ...args.trusted, envelopes: [{ path: ENVELOPE, sha256: digest('fake receipt') }] },
  }), /independently pinned/);
  assert.throws(() => produceNativeControlConsistencyEvidence({
    ...args, trusted: { ...args.trusted, candidateHash: digest('wrong candidate') },
  }), /attached pattern candidate does not match trusted bytes/);
  const badScope = { ...args.bindings, scope: { ...SCOPE, variantId: 'another' } };
  assert.throws(() => produceNativeControlConsistencyEvidence({
    ...args, bindings: badScope, bindingsHash: patternConsistencyDigest(badScope),
  }), /reviewed checkout/);
  const badViewport = { ...args.bindings, viewport: { ...VIEWPORT, width: 8 } };
  assert.throws(() => produceNativeControlConsistencyEvidence({
    ...args, bindings: badViewport, bindingsHash: patternConsistencyDigest(badViewport),
  }), /reviewed viewport/);
  assert.throws(() => nativeStage(repo, repo.base, { interfaceCommit: repo.head }).produce(), /clean successful scoped checkout/);
  const changed = repo.commitFile(AUTOMATION, `${SOURCE}// Changed producer.\n`);
  assert.throws(() => nativeStage(repo, changed).produce(), /automation source is missing or changed/);
  writeFileSync(join(args.root, 'evidence/capture-1.html'), '<button>Unrelated control</button>');
  assert.throws(() => stage.produce(), /unverified checkpoint/);
});

test('native adapter preserves unmatched and ambiguous sightings without fabricating a bound control', () => {
  const repo = repository();
  const reference = nativeStage(repo, repo.base).produce(true);
  const checks = [
    [{ unmatched: true, sightings: 2 }, 'unmatched', 'no-reviewed-control-binding', 2],
    [{ duplicate: true }, 'insufficient', 'ambiguous-stable-selector', 1],
  ];
  for (const [options, disposition, reason, total] of checks) {
    const current = nativeStage(repo, repo.head, options).produce();
    const assessed = assessPatternConsistency(normalizedInput(reference, current));
    assert.equal(assessed.metric.value, null);
    assert.equal(assessed.counts.unobserved, 1);
    assert.equal(assessed.coverage.rated, 0);
    assert.equal(assessed.unboundSightings.length, total);
    for (const row of assessed.unboundSightings) {
      assert.deepEqual([row.disposition, row.reason], [disposition, reason]);
      assert.equal(row.nextAction, disposition === 'unmatched' ? 'review-alignment-or-new-purpose' : undefined);
    }
  }
  const missing = nativeStage(repo, repo.head, { missing: true }).produce();
  const absent = assessPatternConsistency(normalizedInput(reference, missing));
  assert.equal(absent.counts.unobserved, 1);
  assert.equal(absent.metric.value, null);
  const noColor = nativeStage(repo, repo.head, { absentColor: true }).produce();
  const style = assessPatternConsistency(normalizedInput(reference, noColor));
  assert.equal(style.counts.insufficient, 1);
  assert.equal(style.metric.value, null);
  const alignmentReference = nativeStage(repo, repo.base, { coverageOnly: true }).produce(true);
  const alignmentCurrent = nativeStage(repo, repo.head, { coverageOnly: true }).produce();
  const alignment = normalizedInput(alignmentReference, alignmentCurrent);
  alignment.policy.references = [];
  alignment.policy.controls[0].referenceId = null;
  alignment.policyHash = patternConsistencyDigest(alignment.policy);
  const assessed = assessPatternConsistency(alignment);
  assert.equal(assessed.counts.unmatched, 1);
  assert.equal(assessed.rows[0].nextAction, 'review-alignment-or-new-purpose');
  assert.equal(assessed.metric.value, null);
});

test('observed style and advisory or excluded native review cannot establish a reference', () => {
  const repo = repository();
  const current = nativeStage(repo, repo.head, { drift: true }).produce();
  const stage = nativeStage(repo, repo.base);
  const observedOnly = stage.produce();
  assert.throws(() => assessPatternConsistency(normalizedInput(observedOnly, current)), /no matching accepted proof/);
  const { args, referenceReview } = stage;
  assert.throws(() => produceNativeControlConsistencyEvidence({
    ...args, trusted: { ...args.trusted, referenceReview: { ...referenceReview, commit: repo.base } },
  }), /independently trusted review commit/);
  const wrongFamily = normalizedInput(stage.produce(true), current);
  wrongFamily.policy.references[0].familyId = QUIET;
  wrongFamily.policyHash = patternConsistencyDigest(wrongFamily.policy);
  assert.throws(() => assessPatternConsistency(wrongFamily), /no matching accepted proof/);
  const model = nativeStage(repo, repo.base, { detachedDraft: true });
  assert.throws(() => model.produce(true), /unsupported contract/);
  const defaultOnly = nativeStage(repo, repo.base, { familyDefaultOnly: true }).produce(true);
  assert.equal(defaultOnly.evidence.observations[0].reason, 'no-exact-owner-reference-acceptance');
  assert.throws(() => assessPatternConsistency(normalizedInput(defaultOnly, current)), /no matching accepted proof/);
  const excluded = nativeStage(repo, repo.base, { disposition: 'misclassified', absentColor: true }).produce(true);
  assert.equal(excluded.evidence.observations[0].disposition, 'excluded');
  assert.throws(() => assessPatternConsistency(normalizedInput(excluded, current)), /no matching accepted proof/);
});
