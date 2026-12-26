import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  applyUiPatternVisualManifest,
  createUiPatternCandidate,
  createUiPatternVisualManifest,
  deriveUiPatternProofRetirements,
  emptyUiPatternReview,
  finalizeUiPatternReview,
  migrateUiPatternReview,
  parseUiPatternCatalog,
  parseUiPatternReview,
  prepareUiPatternReviewDraft,
  serializeUiPatternArtifact,
  uiPatternEvidenceReconciliation,
  uiPatternObservationSnapshot,
} from '../lib/ui-patterns.mjs';
import {
  DEFAULT_UI_PATTERN_PATHS,
  loadUiPatternReviewContext,
  refreshUiPatternContext,
  verifyUiPatternRefreshApprovals,
} from '../lib/ui-pattern-store.mjs';
import { assessUiPatternEvidenceDraft, loadUiPatternEvidenceDispositions, writeUiPatternEvidenceReceipt } from '../lib/ui-pattern-evidence-draft.mjs';
import { createAdvisoryPatternArtifacts } from '../lib/ui-pattern-advisory.mjs';
import { createJourneyPolicy } from '../lib/journey-policy.mjs';
import { createJourneyRecorder, createJourneyReport, parseJourneyReport } from '../lib/journeys.mjs';
import { policyDigest, sha256 } from '../lib/run-contract.mjs';
import { semanticPatternId } from '../lib/semantic-ui-patterns.mjs';
import { definition, runFor } from './contract-helpers.mjs';
import { tempRepo } from './helpers.mjs';

const heading = semanticPatternId('heading-hierarchy');
const accepted = { disposition: 'correct', rationale: null };
const rect = { x: 4, y: 5, width: 40, height: 24 };

function fixture(editCurrent = (assets) => assets, editOldReview = () => {}, refreshSource = {}, packs) {
  const build = (from) => createUiPatternCandidate({
    scan: {
      files: ['src/Example.tsx'],
      componentUsages: ['Title', 'Button'].map((component, index) => ({
        component, props: {}, file: 'src/Example.tsx', line: index + 1, column: 1,
      })),
      occurrences: [],
    },
    config: { patterns: {
      components: { module: '@generic/ui' },
      semantic: { profile: 'design-system-v1' },
    } },
    baseline: { debt: {} },
    source: from ? { ...refreshSource, semanticMigration: { fromCanonicalHash: from } } : {},
  });
  const seed = build();
  const variant = seed.implementationVariants.find(({ matcher }) => matcher.component === 'Title');
  const createAsset = (id, step, refreshed) => {
    const occluded = refreshed && id === 'after';
    const hits = occluded ? 15 : 25;
    return {
      id, kind: 'context', evidenceMode: occluded ? 'checkpoint-context' : 'element-observation',
      path: `evidence/${id}.png`, sha256: `sha256:${(refreshed ? 'b' : 'c').repeat(64)}`,
      mediaType: 'image/png', width: 120, height: 80, alt: 'Results heading',
      state: 'journey-visible', variantLabel: id, ...(!occluded ? { crop: rect } : {}),
      paintAttestation: {
        kind: 'ux-guard-element-paint-attestation', version: refreshed ? 2 : 1,
        outcome: occluded ? 'rejected' : 'painted',
        reasonCodes: occluded ? ['element-mostly-occluded'] : ['capture-stable', 'painted'],
        identityHash: 'a'.repeat(24), identityStable: true, geometryStable: true,
        geometry: {
          before: rect, after: rect, visible: rect,
          viewport: { width: 120, height: 80 }, intersectionRatio: 1,
        },
        visibility: {
          checkVisibilitySupported: true, checkVisibilityResult: true, effectiveOpacity: 1,
          display: 'block', visibility: 'visible', contentVisibility: 'visible',
        },
        ...(refreshed ? {
          hitTest: {
            algorithm: 'area-grid-v1', rows: 5, columns: 5, samples: 25,
            targetHits: hits, visibleFraction: hits / 25, minimumVisibleFraction: 2 / 3,
          },
          semanticFacts: {
            button: false, hasPopup: null, interactionStable: true,
            nodeIdentityHash: 'd'.repeat(64),
            interaction: '[false,false,false,null,null,null,null,null,null]',
          },
        } : { hitTest: { samples: 9, targetHits: 9 } }),
      },
      source: {
        type: 'executed-browser-journey-context', interfaceId: 'browser-ui',
        useCaseId: 'inspect-results', journeyId: 'default', variantId: 'default',
        executionStatus: 'successful', route: '/results', checkpoint: id, step,
        semanticPatternId: heading, semanticClassification: 'classified', semanticSubtype: null,
        semanticReason: 'Runtime Title adapter is observed.', associationMode: 'runtime-static-variant',
        patternVariantId: variant.id, elementFingerprint: 'e'.repeat(24),
        domRef: { path: `evidence/${id}.html`, sha256: (refreshed ? 'a' : 'b').repeat(64) },
        runtime: {
          component: 'Title', adapter: 'generic-v1', role: null,
          nativeSemantics: { tag: 'h3', type: null },
          state: { busy: false, disabled: false, expanded: false, pressed: false, selected: false },
          accessibility: { text: 'Results' }, ancestry: {}, props: {},
        },
      },
    };
  };
  const attach = (candidate, assets, digest) => {
    const pack = packs?.[digest === '1' ? 'prior' : 'current'];
    const dom = '<main><h3>Results</h3></main>';
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l3sAAAAASUVORK5CYII=', 'base64');
    const path = 'evidence/patterns.json';
    const manifest = createUiPatternVisualManifest({ source: pack?.source ?? {}, patterns: [{
      patternId: variant.id, status: 'available', reason: null, contextReason: null,
      assets: pack ? assets.map((asset) => {
        pack.files[asset.path] = png;
        pack.files[asset.source.domRef.path] = dom;
        return { ...asset, sha256: `sha256:${createHash('sha256').update(png).digest('hex')}`,
          source: { ...asset.source, domRef: { ...asset.source.domRef, sha256: sha256(dom) } } };
      }) : assets,
    }] });
    const text = serializeUiPatternArtifact(manifest);
    if (pack) pack.files[path] = text;
    return applyUiPatternVisualManifest(candidate, manifest, { path, sha256: `sha256:${pack ? sha256(text) : digest.repeat(64)}` });
  };
  const previous = attach(seed, [createAsset('before', '1', false), createAsset('after', '2', false)], '1');
  const current = attach(build(previous.canonicalHash),
    editCurrent([createAsset('before', '1', true), createAsset('after', '2', true)]), '2');
  const priorDraft = emptyUiPatternReview(DEFAULT_UI_PATTERN_PATHS.candidate, previous.canonicalHash);
  const pattern = previous.patterns.find(({ id }) => id === heading);
  priorDraft.decisions[heading] = { status: 'approved', allowedContexts: pattern.allowedContexts };
  priorDraft.evidenceReviews[heading] = {
    snapshot: Object.fromEntries(pattern.visualEvidence.assets.filter(({ kind }) => kind === 'context')
      .map((asset) => [asset.id, uiPatternObservationSnapshot(asset)])),
    familyDefault: accepted, variantDefaults: {}, observationOverrides: {},
  };
  editOldReview(priorDraft);
  const prior = finalizeUiPatternReview(priorDraft, previous);
  const review = migrateUiPatternReview(prior, previous, current);
  const derive = (verifier = () => true, draft = review) =>
    deriveUiPatternProofRetirements(current, draft, previous, prior, verifier);
  return { previous, current, prior, review, derive };
}

test('advisory evidence reports explicit exclusions without verifying or changing saved approval', () => {
  const { previous, current, prior, review } = fixture(([proof]) => [
    { ...proof, id: 'excluded-before' },
    { ...proof, id: 'excluded-after', source: { ...proof.source, checkpoint: 'after', step: '2' } },
  ]);
  const root = tempRepo({});
  const earlier = { candidate: previous, review: prior };
  const next = { candidate: current, review };
  const currentAssets = current.patterns.find(({ id }) => id === heading).visualEvidence.assets;
  const plan = {
    binding: { savedReview: { revision: prior.revision, path: 'old.json' } },
    bindingHash: 'checked-in-fixture', unresolved: [],
    rows: currentAssets.map((asset) => ({
      id: asset.id, patternId: heading,
      previous: { snapshot: prior.evidenceReviews[heading].snapshot[asset.source.checkpoint] },
      current: { snapshot: uiPatternObservationSnapshot(asset) },
    })),
  };
  const decisions = plan.rows.map(({ id }) => ({
    id, disposition: 'misclassified', rationale: 'Incidental content, not the reviewed pattern.',
  }));
  const load = (name, choices = decisions) => {
    writeUiPatternEvidenceReceipt(root, name, plan, { bindingHash: plan.bindingHash, decisions: choices });
    return loadUiPatternEvidenceDispositions(root, name, plan, next);
  };
  assert.throws(() => loadUiPatternEvidenceDispositions(root, 'absent.json', plan, next), /has not been submitted/);
  const applied = load('receipt.json');
  const context = { ...next, review: applied.review };
  const evidence = assessUiPatternEvidenceDraft(earlier, context, plan, applied, []);
  const { catalog, compliance } = createAdvisoryPatternArtifacts(context, evidence, current);
  assert.deepEqual(evidence.gaps[0].missingObservationIds, ['after', 'before']);
  assert.deepEqual(evidence.exclusions.map(({ rationale }) => rationale), decisions.map(({ rationale }) => rationale));
  assert.equal(catalog.patterns.find(({ id }) => id === heading).status, 'not-rated');
  assert.equal(compliance.results.find(({ patternId }) => patternId === heading).compliance, 'pending');
  assert.throws(() => parseUiPatternCatalog(serializeUiPatternArtifact(catalog)), /unsupported contract/);
  assert.throws(() => verifyUiPatternRefreshApprovals(context), /missing evidence/);
  assert.deepEqual(applied.review.decisions, prior.decisions);
  assert.equal(applied.review.evidenceRetirementHistory, prior.evidenceRetirementHistory);
  for (const [id, snapshot] of Object.entries(prior.evidenceReviews[heading].snapshot)) {
    assert.deepEqual(applied.review.evidenceReviews[heading].snapshot[id], snapshot);
  }
  const changedScope = structuredClone(applied.review);
  changedScope.decisions[heading].allowedContexts = ['Changed scope'];
  assert.throws(() => assessUiPatternEvidenceDraft(earlier, {
    ...next, review: prepareUiPatternReviewDraft(changedScope, current),
  }, plan, applied, []), /cannot account/);
  assert.throws(() => assessUiPatternEvidenceDraft(earlier, context,
    { ...plan, unresolved: [{ patternId: heading }] }, applied, []), /fully verified/);
  const insufficient = load('insufficient.json', [
    decisions[0], { ...decisions[1], disposition: 'not-enough-evidence' },
  ]);
  assert.throws(() => assessUiPatternEvidenceDraft(earlier, { ...next, review: insufficient.review },
    plan, insufficient, []), /cannot account/);
  assert.throws(() => loadUiPatternEvidenceDispositions(root, 'receipt.json',
    { ...plan, bindingHash: 'changed-pack' }, next), /exact current evidence pack/);
});

test('verified stale passive proof is retired without changing current proof or saved decisions', () => {
  const { current, review, derive } = fixture();
  const witnesses = derive();
  assert.equal(witnesses.length, 1);
  const result = uiPatternEvidenceReconciliation(current, review, heading, witnesses);
  assert.equal(result.blocking, 0);
  assert.equal(result.counts.retired, 1);
  assert.equal(result.counts.missing, 0);
  assert.equal(result.observations.find(({ assetId }) => assetId === 'after').evidenceStatus, 'context-only');
  assert.throws(() => finalizeUiPatternReview(review, current), /missing evidence/);

  const draft = structuredClone(review);
  draft.decisions[heading].status = 'candidate';
  const savedCandidate = finalizeUiPatternReview(draft, current, witnesses);
  assert.equal(savedCandidate.decisions[heading].status, 'candidate');
  assert.equal(savedCandidate.evidenceRetirementHistory, undefined);
  const saved = finalizeUiPatternReview(review, current, witnesses);
  assert.deepEqual(saved.decisions, review.decisions);
  assert.deepEqual(saved.evidenceReviews, review.evidenceReviews);
  assert.deepEqual(saved.evidenceRetirementHistory, witnesses);
  assert.equal(saved.evidenceRetirementHistory[0].replacement.snapshot.observationId, 'before');
  assert.deepEqual(parseUiPatternReview(serializeUiPatternArtifact(saved), current), saved);
});

test('unrelated, missing, changed, or ambiguous proof never covers a historical gap', () => {
  const transformations = [
    ([, stale]) => [stale],
    ([proof, stale]) => [{ ...proof, id: 'not-previously-reviewed' }, stale],
    ([proof, stale]) => [proof, stale, { ...proof, id: 'ambiguous-peer' }],
    ([proof, stale]) => [{ ...proof, source: { ...proof.source, route: '/another-route' } }, stale],
    ([proof, stale]) => [{ ...proof, source: {
      ...proof.source, runtime: { ...proof.source.runtime, accessibility: { text: 'Draft results' } },
    } }, stale],
    ([proof, stale]) => [proof, { ...stale, source: { ...stale.source, step: '3' } }],
    ([proof, stale]) => [proof, { ...stale, source: {
      ...stale.source, runtime: { ...stale.source.runtime, state: { ...stale.source.runtime.state, busy: true } },
    } }],
  ];
  for (const transform of transformations) {
    const { current, review, derive } = fixture(transform);
    assert.deepEqual(derive(), []);
    assert.ok(uiPatternEvidenceReconciliation(current, review, heading).counts.missing >= 1);
    assert.throws(() => finalizeUiPatternReview(review, current), /missing evidence/);
  }
});

test('historical exceptions, scoped approvals, and unavailable archive proof fail closed', () => {
  const exception = (draft) => {
    const entry = draft.evidenceReviews[heading];
    entry.observationOverrides.after = {
      ...accepted, expected: entry.snapshot.after, rationale: 'Check the heading here after submitting.',
    };
  };
  assert.deepEqual(fixture(undefined, exception).derive(), []);
  assert.deepEqual(fixture(undefined, (draft) => {
    draft.decisions[heading].allowedContexts = ['Pages'];
  }).derive(), []);
  const { derive, current, review } = fixture();
  assert.deepEqual(derive((side, asset) => side !== 'prior' || asset.id !== 'after'), []);
  assert.deepEqual(derive((side, asset) => side !== 'current' || asset.id !== 'before'), []);
  const witnesses = derive();
  const edited = structuredClone(review);
  exception(edited);
  assert.throws(() => finalizeUiPatternReview(edited, current, witnesses), /missing evidence/);
  delete edited.evidenceReviews[heading].observationOverrides.after;
  edited.evidenceReviews[heading].observationOverrides.before = {
    disposition: 'misclassified', rationale: 'This is not the Results heading.',
    expected: edited.evidenceReviews[heading].snapshot.before,
  };
  assert.throws(() => finalizeUiPatternReview(edited, current, witnesses), /missing evidence/);
});

test('retirement receipts survive another refresh but do not grant approval or count as proof', () => {
  const { previous, current, prior, review, derive } = fixture();
  const saved = finalizeUiPatternReview(review, current, derive());
  assert.deepEqual(finalizeUiPatternReview(saved, current, derive()).evidenceRetirementHistory,
    saved.evidenceRetirementHistory);
  const refreshed = migrateUiPatternReview(saved, current, current);
  const verified = deriveUiPatternProofRetirements(current, refreshed, previous, prior, () => true);
  assert.equal(verified.length, 1);
  assert.deepEqual(verified, saved.evidenceRetirementHistory);
  assert.throws(() => finalizeUiPatternReview(refreshed, current), /missing evidence/);
  const legacy = structuredClone(prior);
  legacy.version = 2;
  delete legacy.evidenceReviews;
  const old = prepareUiPatternReviewDraft(legacy, previous);
  assert.deepEqual(deriveUiPatternProofRetirements(current, review, previous, old, () => true), []);
});

test('changed candidate revalidates replacement without rewriting receipt or granting approval', () => {
  const { previous, current, prior, review, derive } = fixture();
  const saved = finalizeUiPatternReview(review, current, derive());
  const next = fixture(undefined, undefined, { refresh: 'source-changed' }).current;
  assert.notEqual(next.canonicalHash, current.canonicalHash);
  const migrated = migrateUiPatternReview(saved, current, next);
  const verify = (draft) => deriveUiPatternProofRetirements(next, draft, previous, prior, () => true);
  assert.deepEqual(migrated.evidenceRetirementHistory, saved.evidenceRetirementHistory);
  assert.deepEqual(migrated.evidenceReviews, saved.evidenceReviews);
  assert.deepEqual(migrated.decisions, saved.decisions);
  const witnesses = verify(migrated);
  assert.equal(witnesses[0].current.candidateCanonicalHash, next.canonicalHash);
  assert.deepEqual(finalizeUiPatternReview(migrated, next, witnesses).evidenceRetirementHistory,
    saved.evidenceRetirementHistory, 'saving the same verified capture under a new candidate hash retains the original receipt');
  const tampered = structuredClone(migrated);
  tampered.evidenceRetirementHistory[0].previous.imageSha256 = `sha256:${'0'.repeat(64)}`;
  assert.deepEqual(verify(prepareUiPatternReviewDraft(tampered, next)), []);
});

test('cross-policy retirement requires unchanged proof scope and both byte-bound reports', () => {
  const policyPath = 'evidence/policy.json';
  const reportPath = 'evidence/journeys.json';
  const inspected = { ...definition('default'), useCaseId: 'inspect-results' };
  const another = definition('another');
  const policy = (changed, scopeChanged = false) => createJourneyPolicy([
    scopeChanged ? { ...inspected, intent: { ...inspected.intent, summary: 'A new results flow.' } } : inspected,
    changed ? { ...another, intent: { ...another.intent, summary: 'An unrelated new flow.' } } : another,
  ]);
  const pack = (policy, archived = false) => {
    const recorder = createJourneyRecorder({ useCaseId: 'inspect-results', journeyId: 'default' });
    recorder.beginStep('inspect');
    recorder.endStep();
    const report = createJourneyReport([recorder.finish({ status: 'successful' })], {
      catalog: ['inspect-results', 'create-record'], policy, run: runFor(policy, ['successful']),
    });
    if (archived) {
      report.run.tool.version = '0.9.3';
      assert.throws(() => parseJourneyReport(JSON.stringify(report)), /tool is not this ux-guard version/);
      const wrongSchema = structuredClone(report);
      wrongSchema.run.tool.schemas.policy++;
      assert.throws(() => parseJourneyReport(JSON.stringify(wrongSchema), { archivedJourneyReport: true }),
        /incompatible schemas/);
    }
    const files = { [policyPath]: `${JSON.stringify(policy)}\n`, [reportPath]: `${JSON.stringify(report)}\n` };
    return { files, source: {
      contextCollector: 'fixture', producer: 'fixture',
      journeyPolicySha256: `sha256:${sha256(files[policyPath])}`,
      journeyReport: { path: reportPath, sha256: `sha256:${sha256(files[reportPath])}`, policyDigest: policyDigest(policy) },
    } };
  };
  const check = (scopeChanged) => {
    const packs = { prior: pack(policy(false), true), current: pack(policy(true, scopeChanged)) };
    const { previous, current, prior, review, derive } = fixture(undefined, undefined, {}, packs);
    const saved = finalizeUiPatternReview(review, current, derive());
    const paths = DEFAULT_UI_PATTERN_PATHS;
    const root = tempRepo({
      ...packs.current.files, [paths.candidate]: serializeUiPatternArtifact(current), [paths.review]: serializeUiPatternArtifact(saved),
    });
    const historyRoot = tempRepo({
      ...packs.prior.files, [paths.candidate]: serializeUiPatternArtifact(previous), [paths.review]: serializeUiPatternArtifact(prior),
    });
    for (const [dir, pack] of [[root, packs.current], [historyRoot, packs.prior]]) {
      for (const [path, bytes] of Object.entries(pack.files)) {
        if (Buffer.isBuffer(bytes)) writeFileSync(join(dir, path), bytes);
      }
    }
    const context = loadUiPatternReviewContext(root, paths, { historyRoot, requireSaved: true, verifyHistory: false });
    const verify = () => verifyUiPatternRefreshApprovals({ ...context, retirementPolicyPath: policyPath });
    if (scopeChanged) {
      assert.throws(verify, /capture journey or use-case policy changed/);
    } else {
      assert.equal(verify().length, 1);
      assert.deepEqual(context.review.evidenceRetirementHistory, saved.evidenceRetirementHistory);
      writeFileSync(join(historyRoot, policyPath), packs.current.files[policyPath]);
      assert.throws(verify, /Archived retirement manifest.*exact journey policy bytes/);
      writeFileSync(join(historyRoot, policyPath), packs.prior.files[policyPath]);
      writeFileSync(join(historyRoot, reportPath), packs.current.files[reportPath]);
      assert.throws(verify, /journey report does not match its manifest/);
    }
  };
  check(false);
  check(true);
});

test('staged refresh fails closed on missing archives and concurrent owner changes', () => {
  const { current, review, derive } = fixture();
  const saved = finalizeUiPatternReview(review, current, derive());
  const paths = { ...DEFAULT_UI_PATTERN_PATHS, review: 'owner-staged.json' };
  const root = tempRepo({
    [paths.candidate]: serializeUiPatternArtifact(current),
    [paths.review]: serializeUiPatternArtifact(saved),
  });
  const context = loadUiPatternReviewContext(root, paths, { requireSaved: true });
  assert.throws(() => verifyUiPatternRefreshApprovals(context), /verified archive.*--ui-pattern-history-root/);
  assert.throws(() => verifyUiPatternRefreshApprovals({ ...context, historyRoot: join(root, 'missing') }),
    /Cannot verify.*historical candidate.*unavailable/);
  const concurrent = prepareUiPatternReviewDraft({ ...saved, revision: saved.revision + 1 }, current);
  writeFileSync(join(root, paths.review), serializeUiPatternArtifact(concurrent));
  assert.throws(() => refreshUiPatternContext(context), /owner-staged.json changed.*reload before saving/);
});
