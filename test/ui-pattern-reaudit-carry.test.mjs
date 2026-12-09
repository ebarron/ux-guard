import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { parse } from 'parse5';
import { definition, runFor } from './contract-helpers.mjs';
import { tempRepo } from './helpers.mjs';
import { createJourneyPolicy } from '../lib/journey-policy.mjs';
import { createJourneyRecorder, createJourneyReport } from '../lib/journeys.mjs';
import { policyDigest, sha256 } from '../lib/run-contract.mjs';
import { capturedPaintIdentity, documentElements } from '../lib/ui-pattern-captured-dom.mjs';
import { semanticPatternId } from '../lib/semantic-ui-patterns.mjs';
import { DEFAULT_UI_PATTERN_PATHS as paths, verifyUiPatternRefreshApprovals } from '../lib/ui-pattern-store.mjs';
import {
  assessUiPatternEvidenceDraft, loadUiPatternEvidenceDispositions, planUiPatternEvidenceDraft, writeUiPatternEvidenceReceipt,
} from '../lib/ui-pattern-evidence-draft.mjs';
import {
  applyUiPatternVisualManifest, createUiPatternCandidate, createUiPatternVisualManifest,
  emptyUiPatternReview, migrateUiPatternReview, prepareUiPatternReviewDraft, serializeUiPatternArtifact,
  uiPatternEvidenceReconciliation, uiPatternObservationSnapshot,
} from '../lib/ui-patterns.mjs';

const family = semanticPatternId('contextual-guidance-alert');
const useCaseId = 'inspect-form';
const journeyId = 'standard';
const route = '/form';
const checkpoint = 'open-form';
const bounds = { x: 1, y: 1, width: 2, height: 2 };
const policyPath = 'evidence/policy.json';
const media = 'evidence/checkpoint.png';
const format = value => `${JSON.stringify(value)}\n`;
const digest = value => `sha256:${sha256(value)}`;

function png(edit = () => {}) {
  function chunk(name, data) {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(data.length);
    header.write(name, 4);
    let crc = -1;
    for (const byte of Buffer.concat([header.subarray(4), data])) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    const trailer = Buffer.alloc(4);
    trailer.writeUInt32BE((crc ^ -1) >>> 0);
    return Buffer.concat([header, data, trailer]);
  }
  const raw = Buffer.alloc(4 * (4 * 3 + 1));
  edit(raw);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', Buffer.from([0, 0, 0, 4, 0, 0, 0, 4, 8, 2, 0, 0, 0])),
    chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function fixture(options = {}) {
  const seed = createUiPatternCandidate({
    scan: {
      files: ['src/Form.tsx'],
      componentUsages: [{ component: 'Alert', props: { variant: 'light' }, file: 'src/Form.tsx', line: 1, column: 1 }],
      occurrences: [],
    },
    config: { patterns: { components: { module: '@product/base', props: ['variant'] }, semantic: { profile: 'design-system-v1' } } },
    baseline: { debt: {} }, source: {},
  });
  const variant = seed.implementationVariants.find(({ matcher }) => matcher.component === 'Alert').id;
  const selected = { ...definition(journeyId), useCaseId };
  const other = definition('another');
  const oldPolicy = createJourneyPolicy([selected, other]);
  const newPolicy = createJourneyPolicy([
    options.scope ? { ...selected, intent: { ...selected.intent, success: 'A different criterion.' } } : selected,
    { ...other, intent: { ...other.intent, success: 'Unrelated policy changed.' } },
  ]);
  const buildPack = (policy, producer, rawId, prior = false) => {
    const make = ({ id, step, name, token, message = 'Read before submitting.', tag = 'span', incomplete = false }) => {
      const description = `${token}-description`;
      const html = `<main><div role="dialog"><div id="${token}" role="alert" aria-describedby="${description}"><${tag} id="${description}">${message}</${tag}></div></div></main>`;
      const target = documentElements(parse(html)).find(node => node.attrs?.some(attr => attr.name === 'id' && attr.value === token));
      const identity = capturedPaintIdentity(target);
      const hits = incomplete ? 16 : 25;
      return {
        dom: html,
        asset: {
          id, kind: 'context', evidenceMode: incomplete ? 'checkpoint-context' : 'element-observation',
          path: step === '1' ? media : 'evidence/extra.png', mediaType: 'image/png',
          width: 4, height: 4, alt: message, state: 'journey-visible', variantLabel: 'Guide',
          ...(!incomplete ? { crop: bounds } : {}),
          paintAttestation: {
            kind: 'ux-guard-element-paint-attestation', version: 2,
            outcome: incomplete ? 'rejected' : 'painted', identityStable: true, geometryStable: true,
            identityHash: identity.identityHash,
            reasonCodes: incomplete ? ['element-mostly-occluded'] : ['capture-stable', 'painted'],
            hitTest: { algorithm: 'area-grid-v1', rows: 5, columns: 5, samples: 25, targetHits: hits,
              visibleFraction: hits / 25, minimumVisibleFraction: 2 / 3 },
            geometry: { before: bounds, after: bounds, visible: bounds, viewport: { width: 4, height: 4 }, intersectionRatio: 1 },
            visibility: { checkVisibilitySupported: true, checkVisibilityResult: true, effectiveOpacity: 1,
              display: 'block', visibility: 'visible', contentVisibility: 'visible' },
            semanticFacts: { nodeIdentityHash: identity.nodeIdentityHash, interactionStable: true,
              button: false, hasPopup: null, interaction: '[false,false,false,null,null,null,null,null,null]' },
          },
          source: {
            type: 'executed-browser-journey-context', interfaceId: 'browser-ui', executionStatus: 'successful',
            useCaseId, journeyId, variantId: journeyId, route: !prior && options.route ? '/other' : route, checkpoint: name, step,
            associationMode: 'runtime-static-variant', semanticPatternId: family, semanticClassification: 'classified',
            semanticSubtype: 'dialog-guidance', semanticReason: 'Guidance inside a dialog.',
            patternVariantId: variant, elementFingerprint: sha256(token).slice(0, 24),
            domRef: { path: step === '1' ? 'evidence/checkpoint.html' : 'evidence/extra.html', sha256: sha256(html) },
            runtime: {
              adapter: 'local-v1', component: 'Alert', role: 'alert',
              nativeSemantics: { tag: 'div', type: null }, props: { variant: 'light' },
              ancestry: { dialog: true },
              state: { busy: false, disabled: false, expanded: false, pressed: false, selected: false },
              accessibility: { text: message, describedBy: description, labelledBy: null },
            },
          },
        },
      };
    };
    const first = make({ id: rawId, step: '1', name: !prior && options.checkpoint ? 'another-checkpoint' : checkpoint,
      token: prior ? 'local-archive' : 'local-current', message: !prior && options.text ? 'Different instruction.' : undefined,
      tag: !prior && options.target ? 'em' : 'span', incomplete: !prior && options.incomplete });
    const pack = [first];
    if (!prior && options.extra) pack.push(make({ id: 'human-choice', step: '2', name: 'another-form', token: 'local-extra' }));
    const reportPath = 'evidence/journeys.json';
    const rec = createJourneyRecorder({ useCaseId, journeyId });
    rec.beginStep('open'); rec.endStep();
    const status = ['successful'];
    const report = createJourneyReport([rec.finish({ status: status[0] })], {
      catalog: [useCaseId, other.useCaseId], policy,
      run: runFor(policy, status, !prior && options.render ? { browser: { name: 'chromium', profile: 'Other desktop' } } : {}),
    });
    const files = { [policyPath]: format(policy), [reportPath]: format(report) };
    const declarations = pack.map(({ asset, dom }) => {
      const image = png(!prior && options.visual ? raw => { raw[options.visual === 'crop' ? 17 : 1] = 123; } : undefined);
      if (!prior && options.visual === 'invalid-crc') image[image.length - 1] ^= 1;
      files[asset.path] = image;
      files[asset.source.domRef.path] = dom;
      return { ...asset, sha256: `sha256:${createHash('sha256').update(image).digest('hex')}` };
    });
    if (!prior && options.ambiguous) declarations.push({ ...declarations[0], id: 'ambiguous-peer' });
    const manifest = createUiPatternVisualManifest({
      source: { contextCollector: 'fixture-v2', producer: 'fixture', theme: 'fixture-light',
        candidateCanonicalHash: producer.canonicalHash, candidateSha256: digest(serializeUiPatternArtifact(producer)),
        journeyPolicySha256: digest(files[policyPath]),
        journeyReport: { path: reportPath, sha256: digest(files[reportPath]), policyDigest: policyDigest(policy) },
      },
      journeyCoverage: {
        version: 1,
        journeys: [{ useCaseId, journeyId, variantId: journeyId, status: 'observed-classified',
          checkpointCount: pack.length, observationCount: declarations.length }],
        atomicCheckpoints: declarations.slice(0, pack.length).map(asset => ({
          useCaseId, journeyId, variantId: journeyId, step: asset.source.step, checkpoint: asset.source.checkpoint,
          imageSha256: asset.sha256, inventory: { version: 1, controls: [] },
        })),
      },
      patterns: [{ patternId: variant, status: 'available', reason: null, contextReason: null, assets: declarations }],
    });
    const path = 'evidence/patterns.json';
    files[path] = serializeUiPatternArtifact(manifest);
    return { files, manifest, ref: { path, sha256: digest(files[path]) } };
  };
  const archived = buildPack(oldPolicy, seed, 'old-observation', true);
  const earlier = applyUiPatternVisualManifest(seed, archived.manifest, archived.ref);
  const original = emptyUiPatternReview(paths.candidate, earlier.canonicalHash);
  const pattern = earlier.patterns.find(({ id }) => id === family);
  original.decisions[family] = { status: 'approved', allowedContexts: pattern.allowedContexts };
  const oldAsset = pattern.visualEvidence.assets.find(({ id }) => id === 'old-observation');
  const snapshot = uiPatternObservationSnapshot(oldAsset);
  original.evidenceReviews[family] = {
    snapshot: { [oldAsset.id]: snapshot }, familyDefault: null, variantDefaults: {},
    observationOverrides: { [oldAsset.id]: { expected: snapshot,
      disposition: options.originalChoice ? 'not-enough-evidence' : 'correct', rationale: 'Original owner note.' } },
  };
  const saved = prepareUiPatternReviewDraft(original, earlier);
  archived.files[paths.candidate] = serializeUiPatternArtifact(earlier);
  archived.files[paths.review] = serializeUiPatternArtifact(saved);
  const current = buildPack(newPolicy, earlier, 'fresh-observation');
  const candidate = applyUiPatternVisualManifest(seed, current.manifest, current.ref);
  const review = migrateUiPatternReview(saved, earlier, candidate);
  const archive = tempRepo(archived.files);
  const root = tempRepo({ ...current.files, [paths.review]: archived.files[paths.review] });
  for (const [directory, files] of [[archive, archived.files], [root, current.files]]) {
    for (const [path, content] of Object.entries(files)) {
      if (Buffer.isBuffer(content)) writeFileSync(join(directory, path), content);
    }
  }
  const previous = { root, paths, candidate: earlier, review: saved,
    candidateSha256: sha256(archived.files[paths.candidate]), reviewSha256: sha256(archived.files[paths.review]) };
  const next = { root, candidate, review, retirementPolicyPath: policyPath };
  return { archive, root, previous, next, plan: () => planUiPatternEvidenceDraft(previous, next, archive) };
}

test('a fresh independently bound re-audit carries exact reviewed screenshots or only identical target pixels', () => {
  for (const visual of [undefined, 'surroundings']) {
    const { plan, root, archive, next, previous } = fixture({ visual, extra: true });
    const checked = plan();
    assert.deepEqual(plan().carried, checked.carried, 'recomputation is deterministic');
    assert.deepEqual(checked.rows.map(row => row.id), ['human-choice']);
    assert.equal(checked.carried.length, 1);
    const { match } = checked.carried[0];
    assert.equal(match.method, visual ? 'identical-target-pixels' : 'identical-screenshot');
    assert.notEqual(match.archived.policySha256, match.current.policySha256);
    assert.notEqual(match.archived.report.policyDigest, match.current.report.policyDigest);
    assert.equal(match.fromObservationId, 'old-observation');
    assert.equal(match.toObservationId, 'fresh-observation');
    const path = 'owner/evidence-draft.json';
    const decisions = [{ id: 'human-choice', disposition: 'correct', rationale: 'Separate human decision.' }];
    assert.throws(() => writeUiPatternEvidenceReceipt(root, path, checked, {
      bindingHash: checked.bindingHash, decisions: [...decisions, { ...decisions[0], id: match.toObservationId }],
    }), /all human decisions/);
    const receipt = writeUiPatternEvidenceReceipt(root, path, checked, { bindingHash: checked.bindingHash, decisions });
    assert.equal(receipt.version, 2);
    assert.deepEqual(receipt.carried, [match]);
    assert.deepEqual(receipt.decisions, decisions);
    const applied = loadUiPatternEvidenceDispositions(root, path, plan(), next);
    assert.deepEqual(applied.review.decisions, previous.review.decisions);
    assert.equal(applied.review.evidenceReviews[family].observationOverrides[match.toObservationId], undefined);
    assert.deepEqual(verifyUiPatternRefreshApprovals({ ...next, review: applied.review, continuities: applied.replacements }), []);
    const outcome = uiPatternEvidenceReconciliation(next.candidate, applied.review, family, [], applied.replacements);
    const observation = outcome.observations.find(row => row.assetId === match.toObservationId);
    assert.equal(observation.dispositionSource, 'verified-reaudit-carry');
    assert.equal(observation.rationale, 'Original owner note.');
    assert.throws(() => verifyUiPatternRefreshApprovals({ ...next, review: applied.review,
      continuities: structuredClone(applied.replacements) }), /unresolved/);
    assert.equal(readFileSync(join(archive, paths.review), 'utf8'), serializeUiPatternArtifact(previous.review));
    assert.throws(() => writeUiPatternEvidenceReceipt(root, path, checked, { bindingHash: checked.bindingHash, decisions }), /already exists/);
    writeFileSync(join(root, path), serializeUiPatternArtifact({ ...receipt, carried: [{ ...match, scopeSha256: 'changed' }] }));
    assert.throws(() => loadUiPatternEvidenceDispositions(root, path, plan(), next), /exact reverified pack/);
  }
});

test('changed or ambiguous context stays human-reviewable and corrupt artifacts fail closed', () => {
  for (const options of [{ route: true }, { checkpoint: true }, { text: true }, { target: true }, { scope: true },
    { incomplete: true }, { visual: 'crop' }, { visual: 'invalid-crc' }, { ambiguous: true }, { render: true }, { originalChoice: true }]) {
    const result = fixture(options).plan();
    assert.equal(result.carried.length, 0, JSON.stringify(options));
    assert.ok(result.rows.length || result.unresolved.length, JSON.stringify(options));
  }
  for (const [file, error] of [[media, /asset.*SHA-256/], [policyPath, /exact journey policy bytes/],
    ['evidence/journeys.json', /not match its manifest/], ['evidence/checkpoint.html', /DOM SHA-256 mismatch/]]) {
    for (const side of ['root', 'archive']) {
      const x = fixture();
      writeFileSync(join(x[side], file), 'changed');
      assert.throws(x.plan, error, `${side}:${file}`);
    }
  }
});

test('a carry-only v2 draft needs no owner choices and v1 exact receipts remain readable', () => {
  const { root, previous, next, plan } = fixture();
  const checked = plan();
  assert.equal(checked.rows.length, 0);
  const path = 'automatic.json';
  writeUiPatternEvidenceReceipt(root, path, checked, { bindingHash: checked.bindingHash, decisions: [] });
  assert.equal(loadUiPatternEvidenceDispositions(root, path, checked, next).replacements.length, 1);
  const original = checked.legacy;
  writeUiPatternEvidenceReceipt(root, 'earlier.json', original, { bindingHash: original.bindingHash,
    decisions: [{ id: 'fresh-observation', disposition: 'correct', rationale: 'Original manual receipt.' }] });
  assert.equal(loadUiPatternEvidenceDispositions(root, 'earlier.json', checked, next).replacements[0].ownerReviewed, true);
  writeUiPatternEvidenceReceipt(root, 'earlier-exclusion.json', original, { bindingHash: original.bindingHash,
    decisions: [{ id: 'fresh-observation', disposition: 'misclassified', rationale: 'Original manual exclusion.' }] });
  const excluded = loadUiPatternEvidenceDispositions(root, 'earlier-exclusion.json', checked, next);
  const advisory = assessUiPatternEvidenceDraft(previous, { ...next, review: excluded.review }, checked, excluded, []);
  assert.equal(advisory.exclusions[0].observationId, 'fresh-observation');
  assert.equal(advisory.exclusions[0].rationale, 'Original manual exclusion.');
  assert.equal(advisory.gaps.length, 1);
});
