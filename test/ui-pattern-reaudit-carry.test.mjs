import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { parse } from 'parse5';
import { definition, runFor } from './contract-helpers.mjs';
import { tempRepo } from './helpers.mjs';
import { createJourneyPolicy } from '../lib/journey-policy.mjs';
import { createJourneyRecorder, createJourneyReport } from '../lib/journeys.mjs';
import { createRunEnvelope, policyDigest, resolveRunIdentity, sha256 } from '../lib/run-contract.mjs';
import { attr, capturedPaintIdentity, documentElements } from '../lib/ui-pattern-captured-dom.mjs';
import { semanticPatternId } from '../lib/semantic-ui-patterns.mjs';
import {
  DEFAULT_UI_PATTERN_PATHS as paths, loadUiPatternReviewContext, uiPatternRefreshApprovalReconciliations,
  verifyUiPatternRefreshApprovalDetails, verifyUiPatternRefreshApprovals,
} from '../lib/ui-pattern-store.mjs';
import {
  assessUiPatternEvidenceDraft, loadUiPatternEvidenceDispositions, planUiPatternEvidenceDraft, writeUiPatternEvidenceReceipt,
} from '../lib/ui-pattern-evidence-draft.mjs';
import { handoffEvidenceProgress, readEvidenceProgress, storeEvidenceProgress } from '../lib/ui-pattern-evidence-progress.mjs';
import { evidenceDraftHandler } from '../lib/ui-pattern-evidence-draft-server.mjs';
import {
  prepareProspectiveReplacementReview, prospectiveReplacementContext, recordProspectiveReplacement,
} from '../lib/ui-pattern-evidence-supersession.mjs';
import {
  applyUiPatternVisualManifest, createUiPatternCandidate, createUiPatternVisualManifest,
  emptyUiPatternReview, migrateUiPatternReview, prepareUiPatternReviewDraft, serializeUiPatternArtifact,
  uiPatternEvidenceReconciliation, uiPatternObservationSnapshot,
} from '../lib/ui-patterns.mjs';

const family = semanticPatternId('contextual-guidance-alert');
const toastFamily = semanticPatternId('toast-notification');
const sectionFamily = semanticPatternId('section-tabs');
const tableFamily = semanticPatternId('grouped-column-header-expandable-detail-table');
const useCaseId = 'inspect-form';
const journeyId = 'standard';
const route = '/form';
const checkpoint = 'open-form';
const bounds = { x: 1, y: 1, width: 2, height: 2 };
const policyPath = 'evidence/policy.json';
const envelopePath = 'evidence/envelope.json';
const discoveryPath = 'evidence/discovery.json';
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
  const toast = Boolean(options.toast);
  const tabs = Boolean(options.tabs);
  const table = Boolean(options.table);
  const committed = toast || tabs || table;
  const seed = createUiPatternCandidate({
    scan: {
      files: ['src/Form.tsx'],
      componentUsages: [{ component: 'Alert', props: { variant: 'light' }, file: 'src/Form.tsx', line: 1, column: 1 },
        ...(tabs ? [{ component: 'Tabs', props: { variant: 'default' }, file: 'src/Form.tsx', line: 3, column: 1 }] : []),
        ...(table ? [{ component: 'Table', props: {}, file: 'src/Form.tsx', line: 4, column: 1 }] : []),
        ...(toast ? [{ component: 'Notification', props: {}, file: 'src/Form.tsx', line: 2, column: 1 }] : [])],
      occurrences: [],
    },
    config: { patterns: { components: { module: '@product/base', props: ['variant'] }, semantic: { profile: 'design-system-v1' } } },
    baseline: { debt: {} }, source: {},
  });
  const variant = seed.implementationVariants.find(({ matcher }) => matcher.component === 'Alert').id;
  const toastVariant = seed.implementationVariants.find(({ matcher }) => matcher.component === 'Notification')?.id;
  const tabVariant = seed.implementationVariants.find(({ matcher }) => matcher.component === 'Tabs')?.id;
  const tableVariant = seed.implementationVariants.find(({ matcher }) => matcher.component === 'Table')?.id;
  const selected = { ...definition(journeyId), useCaseId };
  const automationPath = selected.automation.source;
  const automationSource = 'export const action = "publish";\n';
  const repo = committed ? tempRepo({ [automationPath]: automationSource }) : null;
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = () => git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '--no-verify', '--message', 'Fixture provenance');
  let archivedCommit, currentCommit;
  if (committed) {
    git('init', '-q');
    git('add', '--', automationPath);
    commit();
    archivedCommit = git('rev-parse', 'HEAD');
    if (options.actionCode) {
      writeFileSync(join(repo, automationPath), 'export const action = "retry";\n');
      git('add', '--', automationPath);
    }
    commit();
    currentCommit = git('rev-parse', 'HEAD');
  }
  const other = definition('another');
  const oldPolicy = createJourneyPolicy([selected, other]);
  const newPolicy = createJourneyPolicy([
    options.scope ? { ...selected, intent: { ...selected.intent, success: 'A different criterion.' } } : selected,
    { ...other, intent: { ...other.intent, success: 'Unrelated policy changed.' } },
  ]);
  const buildPack = (policy, producer, rawId, prior = false, primary = false) => {
    const make = ({ id, step, name, token, message = 'Read before submitting.', tag = 'span', incomplete = false, notification = false }) => {
      const description = `${token}-description`;
      const toastHtml = instance => `<div id="${instance}" role="alert" class="notification"><${tag}>${message}</${tag}><button type="button" aria-label="Dismiss"></button></div>`;
      const html = notification
        ? `<main ${!prior && options.noPortal ? '' : 'data-portal="true"'}><div data-position="${!prior && options.container ? 'bottom' : 'top'}">${toastHtml(token)}${!prior && options.duplicateToast ? toastHtml('toast-333333333') : ''}</div>${!prior && options.externalId ? `<a href="#${token}">Link</a>` : ''}</main>`
        : `<main><div role="dialog"><div id="${token}" role="alert" aria-describedby="${description}"><${tag} id="${description}">${message}</${tag}></div></div></main>`;
      const target = documentElements(parse(html)).find(node => node.attrs?.some(attr => attr.name === 'id' && attr.value === token));
      const identity = capturedPaintIdentity(target);
      const hits = incomplete ? 16 : 25;
      return {
        dom: html,
        asset: {
          id, kind: 'context', evidenceMode: incomplete ? 'checkpoint-context' : 'element-observation',
          path: step === '1' ? media : step === '2' ? 'evidence/extra.png' : `evidence/extra-${step}.png`, mediaType: 'image/png',
          width: 4, height: 4, alt: message, state: 'journey-visible', variantLabel: 'Guide',
          ...(!incomplete ? { crop: bounds } : {}),
          paintAttestation: {
            kind: 'ux-guard-element-paint-attestation', version: 2,
            outcome: incomplete ? 'rejected' : 'painted', identityStable: true, geometryStable: true,
            identityHash: identity.identityHash,
            reasonCodes: incomplete ? ['element-mostly-occluded'] : ['capture-stable', 'painted'],
            hitTest: { algorithm: 'area-grid-v1', rows: 5, columns: 5, samples: 25, targetHits: hits,
              visibleFraction: hits / 25, minimumVisibleFraction: 2 / 3 },
            geometry: { before: notification && prior ? { ...bounds, x: bounds.x + 0.5 } : bounds,
              after: bounds, visible: bounds, viewport: { width: 4, height: 4 }, intersectionRatio: 1 },
            visibility: { checkVisibilitySupported: true, checkVisibilityResult: true, effectiveOpacity: 1,
              display: 'block', visibility: 'visible', contentVisibility: 'visible' },
            semanticFacts: { nodeIdentityHash: identity.nodeIdentityHash, interactionStable: true,
              button: false, hasPopup: null, interaction: '[false,false,false,null,null,null,null,null,null]' },
          },
          source: {
            type: 'executed-browser-journey-context', interfaceId: 'browser-ui', executionStatus: 'successful',
            useCaseId, journeyId, variantId: journeyId, route: !prior && options.route ? '/other' : route, checkpoint: name, step,
            associationMode: options.supplement && !primary && !prior && options.changedAssociation
              ? 'runtime-semantic-direct' : 'runtime-static-variant',
            semanticPatternId: notification ? semanticPatternId('alert-feedback') : family, semanticClassification: 'classified',
            semanticSubtype: notification ? 'notification-toast' : 'dialog-guidance',
            semanticReason: notification ? 'Transient completion feedback.' : 'Guidance inside a dialog.',
            patternVariantId: notification ? toastVariant : variant, elementFingerprint: sha256(token).slice(0, 24),
            domRef: { path: step === '1' ? 'evidence/checkpoint.html' : step === '2' ? 'evidence/extra.html' : `evidence/extra-${step}.html`, sha256: sha256(html) },
            runtime: {
              adapter: notification && !(!prior && options.unsupported) ? 'test-adapter-v1' : 'local-v1',
              component: notification ? 'Notification' : 'Alert', role: 'alert',
              nativeSemantics: { tag: 'div', type: null }, props: notification ? {} : { variant: 'light' },
              ancestry: notification ? { notification: true } : { dialog: true },
              state: { busy: false, disabled: false, expanded: false, pressed: false,
                selected: step === '3' && !!options.handoffState || notification && !primary && !prior && !!options.changedState },
              accessibility: { text: message, describedBy: notification ? null : description, labelledBy: null },
            },
          },
        },
      };
    };
    let first = make({ id: primary ? 'fresh-context' : rawId, step: '1', name: !prior && options.checkpoint ? 'another-checkpoint' : checkpoint,
      token: prior ? 'local-archive' : primary ? 'local-primary' : 'local-current',
      message: (!prior && options.text || primary && options.primaryText) ? 'Different instruction.' : undefined,
      tag: !prior && options.target ? 'em' : 'span', incomplete: !prior && (primary || options.incomplete) });
    if (tabs) {
      const current = !prior && !primary;
      const token = `fixture-${(prior ? 1 : primary ? 2 : 3).toString().repeat(9)}`;
      const keys = ['settings', current && options.tabs === 'duplicate-key' ? 'settings' : 'monitoring'];
      const names = [current && options.tabs === 'purpose' ? 'Preferences' : 'Settings',
        current && options.tabs === 'duplicate-purpose' ? 'Settings' : 'Monitoring'];
      const selected = current && options.tabs === 'selection' ? 1 : 0;
      const pane = i => `${token}-panel-${keys[i]}`;
      const tab = i => `${token}-tab-${keys[i]}`;
      const strip = keys.map((_, i) => `<button role="tab" id="${tab(i)}" aria-selected="${i === selected}"` +
        ` aria-controls="${pane(current && options.tabs === 'switched-edge' ? 1 - i : i)}"${current && options.tabs === 'disabled' && i === 1 ? ' disabled' : ''}>${names[i]}</button>`).join('');
      const panels = keys.map((_, i) => current && options.tabs === 'missing-panel' && i === 1 ? ''
        : `<section role="tabpanel" id="${pane(i)}" aria-labelledby="${tab(i)}"${selected !== i ? ' hidden' : ''}>` +
          (current && options.tabs === 'empty-panel' && i === 1 ? '<!-- not mounted -->' :
            `<label for="${token}-field-${i}">${(current && options.tabs === 'switched-content' ? [...names].reverse() : names)[i]} form</label>` +
            `<input id="${token}-field-${i}">`) + '</section>').join('');
      const context = current && options.tabs === 'unresolved-context'
        ? `aria-labelledby="${token}-missing"` : 'aria-label="Account"';
      const owner = `<div id="${token}"><div role="tablist" aria-label="Account sections">${strip}</div>${panels}</div>`;
      const nested = ['nested-context', 'changed-context-label', 'ambiguous-context-label'].includes(options.tabs);
      const outer = `fixture-${(prior ? 4 : primary ? 5 : 6).toString().repeat(9)}`;
      const outerLabel = current && options.tabs === 'changed-context-label' ? 'Other navigation' : 'Account navigation';
      const label = `<button role="tab" id="${outer}-tab-nav" aria-controls="${outer}-panel-nav" aria-selected="true">${outerLabel}</button>`;
      const duplicate = current && options.tabs === 'ambiguous-context-label';
      const html = `<main ${context}>${nested ?
        `<div id="${outer}"><div role="tablist">${label}${duplicate ? label : ''}</div>` +
        `<section role="tabpanel" id="${outer}-panel-nav" aria-labelledby="${outer}-tab-nav">${owner}</section></div>` :
        owner}</main>`;
      const nodes = documentElements(parse(html));
      const inner = nodes.find(n => attr(n, 'id') === token);
      const node = role => documentElements(inner).find(n => attr(n, 'role') === role);
      const paint = n => {
        const { identityHash, nodeIdentityHash } = capturedPaintIdentity(n);
        const p = structuredClone(first.asset.paintAttestation);
        return { ...p, identityHash, semanticFacts: { ...p.semanticFacts, nodeIdentityHash } };
      };
      const { asset } = first;
      asset.id = primary ? 'tab-context' : current && options.tabs === 'new-membership' ? 'new-tab' : 'reviewed-tab';
      const paintAttestation = paint(primary ? inner : node('tablist'));
      if (!primary) paintAttestation.identifyingRegions = { 'tab-strip': {
        status: 'recorded', selectedLabel: names[selected], strip: paint(node('tablist')),
        selected: paint(documentElements(inner).find(n => attr(n, 'aria-selected') === 'true')),
      } };
      if (current && options.scrollTabs) {
        paintAttestation.geometry.after = { ...bounds, width: 3 };
        paintAttestation.geometry.before = { ...paintAttestation.geometry.after };
        paintAttestation.geometry.intersectionRatio = 2 / 3;
        paintAttestation.identifyingRegions['tab-strip'].strip.geometry = { ...paintAttestation.geometry };
      }
      Object.assign(asset.source, {
        semanticPatternId: semanticPatternId('tabs-navigation'), semanticSubtype: null, semanticReason: 'Tab control.',
        patternVariantId: tabVariant, elementFingerprint: sha256('fixed-tab-identity').slice(0, 24),
        domRef: { ...asset.source.domRef, sha256: sha256(html) },
        runtime: { ...asset.source.runtime, role: primary ? null : 'tablist', adapter: 'fixture-v1', component: 'Tabs',
          props: { variant: 'default' }, accessibility: { text: 'Account sections', describedBy: null, labelledBy: null } },
      });
      first = { dom: html, asset: { ...asset, paintAttestation } };
    }
    if (table) {
      const { asset } = make({ id: prior ? 'old-table' : primary ? 'pending-table' : 'proof-table',
        step: '1', name: prior ? 'earlier-table' : checkpoint, token: 'table' });
      const html = '<main><table aria-label="Items">' +
        '<thead><tr><th colspan="2">Group</th></tr><tr><th>Name</th><th>Status</th></tr></thead>' +
        `<tbody><tr tabindex="0" aria-label="Detail for One" aria-expanded="${primary || prior || !options.collapsedTable}"><td>One</td><td>Ready</td></tr>` +
        `<tr><td colspan="2">${prior ? 'Archived' : primary ? 'Original' : 'Filtered'} detail</td></tr></tbody></table></main>`;
      const identity = capturedPaintIdentity(documentElements(parse(html)).find(node => node.tagName === 'table'));
      Object.assign(asset.source, {
        semanticPatternId: semanticPatternId('data-table'), semanticSubtype: null, semanticReason: 'Structured table.',
        patternVariantId: tableVariant, elementFingerprint: sha256(asset.id).slice(0, 24),
        domRef: { ...asset.source.domRef, sha256: sha256(html) },
        runtime: { ...asset.source.runtime, role: null, component: 'Table', props: {},
          ancestry: { table: true }, nativeSemantics: { tag: 'table', type: null },
          accessibility: { ariaLabel: 'Items', text: 'Items', describedBy: null, labelledBy: null } },
      });
      Object.assign(asset.paintAttestation, { identityHash: identity.identityHash,
        semanticFacts: { ...asset.paintAttestation.semanticFacts, nodeIdentityHash: identity.nodeIdentityHash } });
      Object.assign(asset.paintAttestation.geometry, {
        after: { ...bounds, width: 3 }, before: { ...bounds, width: 3 }, intersectionRatio: 2 / 3,
      });
      first = { dom: html, asset };
    }
    const pack = options.supplement && toast
      ? [make({ id: 'existing-toast', step: '1', name: checkpoint, token: 'toast-999999999',
        message: 'A distinct notification.', notification: true })]
      : options.toast === 'only' ? [] : [first];
    if (!prior && options.extra) pack.push(make({ id: 'human-choice', step: '2', name: 'another-form', token: 'local-extra' }));
    if (!prior && options.handoffPeer) pack.push(make({ id: 'peer-choice', step: '3', name: 'peer-form', token: 'local-peer' }));
    if (toast) {
      const notification = make({ id: prior ? 'toast-archive' : primary ? 'toast-context' : 'toast-current', step: '2',
        name: !prior && options.toastCheckpoint ? 'before-submit' : 'journey-complete',
        token: prior ? 'toast-111111111' : primary ? 'toast-444444444' : options.notRandomId ? 'stable-toast' : 'toast-222222222',
        message: !prior && options.toastText ? 'Draft cancelled.' : 'Task finished.', notification: true,
        incomplete: !prior && (primary || options.toastOccluded),
      });
      pack.push(notification);
    }
    const reportPath = 'evidence/journeys.json';
    const rec = createJourneyRecorder({ useCaseId, journeyId });
    rec.beginStep('open'); rec.endStep();
    if (toast) {
      rec.beginStep(!prior && options.actionTrace ? 'retry' : 'publish'); rec.endStep();
    }
    const status = ['successful'];
    const report = createJourneyReport([rec.finish({ status: status[0] })], {
      catalog: [useCaseId, other.useCaseId], policy,
      run: committed
        ? createRunEnvelope(resolveRunIdentity(repo, { policy, candidateCommit: prior ? archivedCommit : currentCommit,
            ...(options.render && !prior && !primary ? { browser: { name: 'chromium', profile: 'Other desktop' } } : {}) }), { statuses: status })
        : runFor(policy, status, !prior && options.render ? { browser: { name: 'chromium', profile: 'Other desktop' } } : {}),
    });
    const files = { [policyPath]: format(policy), [reportPath]: format(report), [discoveryPath]: serializeUiPatternArtifact(producer) };
    const declarations = pack.map(({ asset, dom }) => {
      const image = png(table && !prior ? raw => { raw[17] = primary ? 30 : 100; } :
        prior && options.handoffPrevious ? raw => { raw[1] = 55; } :
        !prior && options.visual ? raw => { raw[options.visual === 'crop' ? 17 : 1] = 123; } : undefined);
      if (!prior && options.visual === 'invalid-crc') image[image.length - 1] ^= 1;
      files[asset.path] = image;
      files[asset.source.domRef.path] = dom;
      return { ...asset, sha256: `sha256:${createHash('sha256').update(image).digest('hex')}` };
    });
    if (!prior && options.ambiguous) declarations.push({ ...declarations[0], id: 'ambiguous-peer' });
    const inventory = { version: 1, controls: options.scrollTabs && !prior && !primary ?
      documentElements(parse(first.dom)).filter(node => attr(node, 'role') === 'tab').slice(0, options.missingAtomic ? 1 : 2)
        .map((node, i) => ({ nodeIdentityHash: capturedPaintIdentity(node).nodeIdentityHash,
          kind: 'tab', label: i ? 'Monitoring' : 'Settings', status: i && options.clippedAtomic ? 'offscreen' : 'painted' })) : [] };
    if (options.supplement) {
      const checkpoints = declarations.map(asset => ({
        step: Number(asset.source.step), name: asset.source.checkpoint, route: asset.source.route,
        screenshot: { path: asset.path, sha256: asset.sha256.slice(7), width: 4, height: 4 },
        dom: asset.source.domRef, observationIds: [asset.id], atomicControls: inventory,
      }));
      const envelope = {
        kind: 'ux-guard-ui-pattern-context-envelope', version: 2, canonicalHash: '',
        useCaseId, journeyId, variantId: journeyId, collectionStatus: 'observed-classified',
        attempted: true, interfaceId: 'browser-ui', executionStatus: 'successful', errors: [],
        provenance: { candidateCanonicalHash: producer.canonicalHash, candidateSha256: sha256(files[discoveryPath]),
          journeyPolicySha256: sha256(files[policyPath]), collector: 'fixture-v2' },
        checkpoints,
        observations: declarations.map(({ id, crop, evidenceMode, paintAttestation, source }, i) => ({
          id, useCaseId, journeyId, journeyVariantId: journeyId, executionStatus: 'successful',
          checkpoint: source.checkpoint, step: Number(source.step), route: source.route,
          fingerprint: source.elementFingerprint, screenshot: checkpoints[i].screenshot, dom: checkpoints[i].dom,
          visualEvidenceMode: evidenceMode, crop, paintAttestation, resolvedComponent: source.runtime.component,
          adapter: source.runtime.adapter, role: source.runtime.role, accessibility: source.runtime.accessibility,
          ancestry: source.runtime.ancestry, props: source.runtime.props, state: source.runtime.state,
          nativeSemantics: source.runtime.nativeSemantics, patternVariantId: source.patternVariantId,
          semanticPatternId: source.semanticPatternId, semanticClassification: source.semanticClassification,
          semanticSubtype: source.semanticSubtype, semanticReason: source.semanticReason,
        })),
      };
      envelope.canonicalHash = sha256(envelope);
      files[envelopePath] = format(envelope);
    }
    const manifest = createUiPatternVisualManifest({
      source: { contextCollector: 'fixture-v2', producer: 'fixture', theme: 'fixture-light',
        candidateCanonicalHash: producer.canonicalHash, candidateSha256: digest(serializeUiPatternArtifact(producer)),
        journeyPolicySha256: digest(files[policyPath]),
        journeyReport: { path: reportPath, sha256: digest(files[reportPath]), policyDigest: policyDigest(policy) },
      },
      journeyCoverage: {
        version: 1, ...(options.supplement ? { unmappedObservations: [] } : {}),
        journeys: [{ useCaseId, journeyId, variantId: journeyId, status: 'observed-classified',
          checkpointCount: pack.length, observationCount: declarations.length }],
        atomicCheckpoints: declarations.slice(0, pack.length).map(asset => ({
          useCaseId, journeyId, variantId: journeyId, step: asset.source.step, checkpoint: asset.source.checkpoint,
          imageSha256: asset.sha256, inventory,
        })),
      },
      patterns: (tabs ? [tabVariant] : table ? [tableVariant] : toast ? [variant, toastVariant] : [variant]).flatMap(patternId => {
        const assets = declarations.filter(asset => asset.source.patternVariantId === patternId);
        return assets.length ? [{ patternId, status: 'available', reason: null, contextReason: null, assets }] : [];
      }),
    });
    const path = 'evidence/patterns.json';
    files[path] = serializeUiPatternArtifact(manifest);
    return { files, manifest, ref: { path, sha256: digest(files[path]) } };
  };
  const attach = pack => applyUiPatternVisualManifest(seed, pack.manifest, { ...pack.ref,
    ...(tabs ? { tabPatternModelVersion: 1 } : {}),
    ...(tabs || table ? { resolveDomSnapshot: ref => pack.files[ref.path] } : {}) });
  const archived = buildPack(oldPolicy, seed, 'old-observation', true);
  const earlier = attach(archived);
  if (options.changedCriterion) {
    earlier.patterns.find(({ id }) => id === sectionFamily).purpose = 'An older purpose for this pattern.';
    const { visualManifest, contextCoverage, ...authority } = earlier;
    const withoutMedia = ({ visualEvidence, ...pattern }) => pattern;
    earlier.canonicalHash = digest({ ...authority, canonicalHash: '', patterns: earlier.patterns.map(withoutMedia),
      implementationVariants: earlier.implementationVariants.map(withoutMedia) });
  }
  const original = emptyUiPatternReview(paths.candidate, earlier.canonicalHash);
  const choices = [
    ...(tabs ? [[sectionFamily, 'reviewed-tab']] : table ? [[tableFamily, 'old-table']] :
      options.toast === 'only' ? [] : [[family, 'old-observation']]),
    ...(toast ? [[toastFamily, 'toast-archive']] : []),
    ...(options.supplement && toast ? [[toastFamily, 'existing-toast']] : []),
  ];
  for (const [patternId, assetId] of choices) {
    const pattern = earlier.patterns.find(({ id }) => id === patternId);
    original.decisions[patternId] = { status: 'approved', allowedContexts: pattern.allowedContexts };
    const oldAsset = pattern.visualEvidence.assets.find(({ id }) => id === assetId);
    const snapshot = uiPatternObservationSnapshot(oldAsset);
    const evidence = original.evidenceReviews[patternId] ??= {
      snapshot: {}, familyDefault: null, variantDefaults: {}, observationOverrides: {},
    };
    evidence.snapshot[assetId] = snapshot;
    const decision = { disposition: options.originalChoice ? 'not-enough-evidence' : 'correct', rationale: 'Original owner note.' };
    if (tabs && !options.individualChoice) evidence.familyDefault = decision;
    else evidence.observationOverrides[assetId] = { expected: snapshot, ...decision };
  }
  const saved = prepareUiPatternReviewDraft(original, earlier);
  archived.files[paths.candidate] = serializeUiPatternArtifact(earlier);
  archived.files[paths.review] = serializeUiPatternArtifact(saved);
  const current = buildPack(newPolicy, options.supplement ? seed : earlier, 'fresh-observation', false, options.supplement);
  const candidate = attach(current);
  const review = migrateUiPatternReview(saved, earlier, candidate);
  const archive = tempRepo(archived.files);
  const root = tempRepo({ ...current.files, [paths.review]: archived.files[paths.review] });
  if (repo && options.boundProposal) cpSync(join(repo, '.git'), join(root, '.git'), { recursive: true });
  const extra = options.supplement && buildPack(newPolicy, seed, 'fresh-observation');
  const extraRoot = extra && tempRepo(extra.files);
  const roots = [[archive, archived.files], [root, current.files], ...(extra ? [[extraRoot, extra.files]] : [])];
  for (const [directory, files] of roots) {
    for (const [path, content] of Object.entries(files)) {
      if (Buffer.isBuffer(content)) writeFileSync(join(directory, path), content);
    }
  }
  const previous = { root: repo ?? root, paths, candidate: earlier, review: saved,
    candidateSha256: sha256(archived.files[paths.candidate]), reviewSha256: sha256(archived.files[paths.review]) };
  const next = { root, candidate, review, retirementPolicyPath: policyPath };
  if (extra) {
    const envelopes = pack => [{ path: envelopePath, sha256: sha256(pack.files[envelopePath]) }];
    return { ...next, root: repo ?? root, evidenceRoot: root, supplementalProof: {
      version: 1, discoveryPath, journeyPolicyPath: policyPath,
      primary: { candidateHash: candidate.canonicalHash, reviewHash: review.canonicalHash,
        report: current.manifest.source.journeyReport, envelopes: envelopes(current) },
      archive: { root: archive, candidateSha256: previous.candidateSha256, reviewSha256: previous.reviewSha256 },
      supplements: [{ root: extraRoot, manifest: { ...extra.ref, canonicalHash: extra.manifest.canonicalHash },
        report: extra.manifest.source.journeyReport, envelopes: envelopes(extra),
        ...(tabs ? { tabLineage: [{ patternId: sectionFamily, fromObservationId: 'reviewed-tab', primaryObservationId: 'tab-context',
          toObservationId: 'reviewed-tab' }] } : { links: toast ? [{ patternId: toastFamily, fromObservationId: 'toast-archive', primaryObservationId: 'toast-context',
          toObservationId: 'toast-current' }]
          : [{ patternId: family, fromObservationId: 'old-observation', primaryObservationId: 'fresh-context',
            toObservationId: 'fresh-observation' }] }) }],
    } };
  }
  return { archive, root, previous, next, plan: () => planUiPatternEvidenceDraft(previous, next, archive) };
}

function stageHandoff(before, after, dispositions = {}) {
  const path = 'draft.json';
  const original = before.plan(), successor = after.plan();
  const decisions = original.rows.map(({ id }) =>
    ({ id, disposition: dispositions[id] ?? 'correct', rationale: `The owner considered ${id}.` }));
  const stored = storeEvidenceProgress(before.root, path, original, { bindingHash: original.bindingHash, decisions,
    skipped: original.rows.map(({ id }) => id), baseVersion: null });
  return { path, decisions, original, successor, stored,
    args: { predecessor: { root: before.root, path, plan: original, checkpoint: stored.version },
      successor: { root: after.root, path, plan: successor } } };
}

test('pinned supplemental notification proof discharges only its exact historical approval obligation', () => {
  const context = fixture({ toast: 'only', supplement: true });
  const { supplementalProof, ...legacy } = context;
  assert.throws(() => verifyUiPatternRefreshApprovals(legacy), /toast-notification approval has 1 unresolved/);
  const [before] = uiPatternRefreshApprovalReconciliations(legacy);
  assert.deepEqual(before.missing.map(o => o.observationId), ['toast-archive']);
  const [after] = uiPatternRefreshApprovalReconciliations(context);
  assert.deepEqual(after.observations, before.observations);
  assert.deepEqual(after.evidenceGaps, before.evidenceGaps);
  assert.deepEqual(after.missing, []);
  assert.equal(after.supplementalProof[0].toObservationId, 'toast-current');
  assert.deepEqual(verifyUiPatternRefreshApprovals(context), []);
  assert.throws(() => verifyUiPatternRefreshApprovals({ ...context, supplementalProof: undefined,
    continuities: after.supplementalProof }), /toast-notification approval has 1 unresolved/);

  const local = fixture({ supplement: 'relationship' });
  const [guidance] = uiPatternRefreshApprovalReconciliations(local);
  assert.deepEqual(guidance.missing, []);
  assert.equal(guidance.supplementalProof[0].relationship, 'describedBy');
  assert.equal(guidance.evidenceGaps.noAcceptedElementProof, true);
  assert.throws(() => verifyUiPatternRefreshApprovals(local), /contextual-guidance-alert approval has 1 unresolved/);
});

test('supplemental approval proof rejects changed meaning, mixed pins, tampering and repeat claims', () => {
  for (const options of [{ toastOccluded: true }, { changedState: true }, { changedAssociation: true },
    { scope: true }, { actionTrace: true }, { route: true }, { toastText: true }, { originalChoice: true }]) {
    const context = fixture({ toast: 'only', supplement: true, ...options });
    assert.throws(() => verifyUiPatternRefreshApprovals(context), /supplemental proof|Advisory Browser context/, JSON.stringify(options));
  }
  assert.throws(() => verifyUiPatternRefreshApprovals(fixture({ supplement: 'relationship', primaryText: true })),
    /does not match the supplemental purpose/);
  const context = fixture({ toast: 'only', supplement: true });
  const verify = edit => {
    const pin = structuredClone(context.supplementalProof);
    edit(pin);
    return verifyUiPatternRefreshApprovals({ ...context, supplementalProof: pin });
  };
  assert.throws(() => verify(p => p.supplements[0].links.push({ ...p.supplements[0].links[0], fromObservationId: 'distinct-history' })), /linked only once/);
  assert.throws(() => verify(p => p.supplements[0].links[0].primaryObservationId = 'existing-toast'), /no matching approved historical obligation/);
  assert.throws(() => verify(p => p.primary.reviewHash = digest('other review')), /exact primary candidate and review/);
  assert.throws(() => verify(p => p.supplements[0].envelopes = []), /missing successful journey envelopes/);
  assert.throws(() => verify(p => p.supplements[0].envelopes[0].sha256 = '0'.repeat(64)), /envelope SHA-256 pin/);
  assert.throws(() => verify(p => p.archive.root = p.supplements[0].root), /candidate .* unavailable/);
  assert.throws(() => verify(p => p.supplements[0].root = context.evidenceRoot), /manifest .* does not match/);
  writeFileSync(join(context.supplementalProof.supplements[0].root, 'evidence/extra.html'), 'tampered context');
  assert.throws(() => verifyUiPatternRefreshApprovals(context), /unverified checkpoint/);
});

test('supplemental current coverage and verified tab lineage affect different obligations', () => {
  const context = fixture({ tabs: true, supplement: true });
  const [before] = uiPatternRefreshApprovalReconciliations({ ...context, supplementalProof: undefined });
  const [lineage] = uiPatternRefreshApprovalReconciliations(context);
  assert.equal(before.blocking, 2);
  assert.equal(lineage.blocking, 1);
  assert.equal(lineage.evidenceGaps.noAcceptedElementProof, true);
  assert.deepEqual(lineage.missing, []);
  assert.equal(lineage.supplementalProof[0].relationship, 'generated-tab-graph');
  assert.match(lineage.supplementalProof[0].graphSha256, /^sha256:[a-f0-9]{64}$/);

  const { tabLineage, ...pack } = context.supplementalProof.supplements[0];
  const coverage = [{ patternId: sectionFamily, observationId: 'reviewed-tab' }];
  const run = claims => ({ ...context, supplementalProof: { ...context.supplementalProof, supplements: [{ ...pack, ...claims }] } });
  const [current] = uiPatternRefreshApprovalReconciliations(run({ coverage }));
  assert.equal(current.blocking, 1);
  assert.equal(current.evidenceGaps.noAcceptedElementProof, false);
  assert.equal(current.supplementalCoverage.effect, 'current-family-coverage');
  assert.deepEqual(current.missing, before.missing);
  assert.deepEqual(current.observations, before.observations);
  assert.deepEqual(verifyUiPatternRefreshApprovals(run({ coverage, tabLineage })), []);
  assert.throws(() => verifyUiPatternRefreshApprovals(run({ coverage: [...coverage, ...coverage] })), /no unique compatible current family proof gap/);
  assert.throws(() => verifyUiPatternRefreshApprovals(run({ tabLineage: [...tabLineage, ...tabLineage] })), /linked only once/);
  assert.throws(() => verifyUiPatternRefreshApprovals({ ...context, supplementalProof: undefined }), /approval has 2 unresolved/);
});

test('tab lineage rejects equal-pixel screenshots with changed or ambiguous relationships', () => {
  for (const tabs of ['switched-edge', 'missing-panel', 'switched-content', 'empty-panel', 'unresolved-context', 'purpose', 'selection', 'disabled',
    'duplicate-key', 'duplicate-purpose']) {
    const context = fixture({ tabs, supplement: true });
    assert.throws(() => verifyUiPatternRefreshApprovals(context), /no (qualified supplemental element|exact tab graph)/, tabs);
  }
  for (const [options, expected] of [
    [{ scope: true }, /journey actions, scope or render profile/],
    [{ actionCode: true }, /journey actions, scope or render profile/],
    [{ route: true }, /tab history, criterion and primary scope/],
    [{ render: true }, /same discovery, policy, commit and render profile/],
  ]) {
    assert.throws(() => verifyUiPatternRefreshApprovals(fixture({ tabs: true, supplement: true, ...options })), expected);
  }
});

test('current family evidence cannot cast or borrow an individual membership choice', () => {
  for (const options of [{ tabs: 'new-membership' }, { originalChoice: true }, { individualChoice: true }]) {
    const context = fixture({ tabs: true, supplement: true, ...options });
    const pack = context.supplementalProof.supplements[0];
    delete pack.tabLineage;
    pack.coverage = [{ patternId: sectionFamily, observationId: options.tabs === 'new-membership' ? 'new-tab' : 'reviewed-tab' }];
    assert.throws(() => verifyUiPatternRefreshApprovals(context), /no applicable saved membership default and matching snapshot/);
  }
  const context = fixture({ tabs: true, supplement: true });
  context.supplementalProof.supplements[0].manifest.sha256 = digest('incorrect manifest');
  assert.throws(() => verifyUiPatternRefreshApprovals(context), /manifest .* does not match/);
});

function replacementFixture(options = {}) {
  const { supplementalProof: pin, ...context } = fixture({ tabs: !options.table, supplement: true, ...options });
  const previous = loadUiPatternReviewContext(pin.archive.root, paths, { requireSaved: true });
  const discovery = JSON.parse(readFileSync(join(context.evidenceRoot, pin.discoveryPath), 'utf8'));
  const next = { ...context, root: context.evidenceRoot, evidenceRoot: undefined,
    discovery: { canonicalHash: discovery.canonicalHash, sha256: sha256(readFileSync(join(context.evidenceRoot, pin.discoveryPath), 'utf8')) } };
  const plan = planUiPatternEvidenceDraft(previous, next, pin.archive.root);
  const { tabLineage, links, ...pack } = pin.supplements[0];
  const group = options.table ? { patternId: tableFamily, pendingObservationId: 'pending-table',
    currentObservationIds: ['proof-table'], proof: 'visible-table-composite' } :
    tabLineage ? { patternId: sectionFamily, archivedObservationIds: ['reviewed-tab'], currentObservationIds: ['reviewed-tab'],
      ...(options.scrollTabs ? { proof: 'visible-tab-controls' } : {}) } :
      { patternId: family, archivedObservationIds: ['old-observation'], currentObservationIds: ['fresh-observation'] };
  const input = { ...pin, kind: 'ux-guard-evidence-replacement-proposal', bindingHash: plan.bindingHash,
    supplements: [{ ...pack, groups: [group] }] };
  return { next, plan, input };
}

test('replacement proposals verify separate captures without taking approval or lineage credit', async () => {
  // Changed action scope and automation preclude continuity but not inspection.
  const { next, plan, input } = replacementFixture({ scope: true, actionCode: true });
  const before = [...uiPatternRefreshApprovalReconciliations(next)];
  const archived = readFileSync(join(input.archive.root, paths.review));
  const proposal = plan.inspectReplacements(input);
  assert.deepEqual(plan.inspectReplacements(input).metadata, proposal.metadata);
  const { groups: [group], proposalHash } = proposal.metadata;
  assert.equal(group.continuity, 'not-proven');
  assert.notEqual(group.archived[0].scopeSha256, group.current[0].scopeSha256);
  assert.equal(proposal.metadata.ownerResponse, 'unavailable-until-native-replacement-authority');
  assert.equal(proposal.metadata.gateEffect, 'none');
  assert.deepEqual([...uiPatternRefreshApprovalReconciliations(next)], before);
  assert.throws(() => verifyUiPatternRefreshApprovals({ ...next, supplementalProof: input }), /inspection proposals are not approval inputs/);
  assert.deepEqual(readFileSync(join(input.archive.root, paths.review)), archived);
  assert.equal(readEvidenceProgress(next.root, 'draft.json', plan), null);
  const opened = { ...plan, replacementProposal: proposal };
  let latest = opened;
  const handle = evidenceDraftHandler({ root: next.root, path: 'draft.json', plan: opened, reload: () => latest });
  async function get(route, params) {
    let status, payload;
    await handle({ method: 'GET' }, { writeHead: s => { status = s; }, end: result => { payload = result; } },
      new URL(`http://127.0.0.1/?${new URLSearchParams(params)}`), route);
    return { status, payload };
  }
  const draft = await get('draft');
  assert.equal(draft.status, 200);
  assert.equal(JSON.parse(draft.payload).replacementProposal.proposalHash, proposalHash);
  for (const side of ['archived', 'current']) {
    const image = await get('image', { id: 'reviewed-tab', side, proposal: proposalHash });
    assert.equal(image.status, 200);
    assert.equal(`sha256:${createHash('sha256').update(image.payload).digest('hex')}`, group[side][0].screenshot.sha256);
  }
  assert.equal((await get('image', { id: 'reviewed-tab', side: 'current', proposal: 'other' })).status, 409);
  latest = plan;
  assert.equal((await get('draft')).status, 409);
  assert.equal(readEvidenceProgress(next.root, 'draft.json', plan), null);
});

test('replacement proposals reject stale pins and altered, ambiguous, or out-of-scope evidence', () => {
  const { plan, input } = replacementFixture();
  function verify(edit, expected) {
    const pin = structuredClone(input);
    edit(pin, pin.supplements[0].groups[0]);
    assert.throws(() => plan.inspectReplacements(pin), expected);
  }
  verify(pin => { pin.bindingHash = 'other stage'; }, /exact native evidence stage/);
  verify(pin => { pin.archive.candidateSha256 = '0'.repeat(64); }, /exact native evidence stage/);
  verify(pin => { pin.primary.reviewHash = digest('new review'); }, /exact primary candidate and review/);
  verify((_, group) => { group.archivedObservationIds.push('reviewed-tab'); }, /proposed more than once/);
  verify((_, group) => { group.currentObservationIds = ['missing']; }, /no qualified supplemental element/);
  verify(pin => { pin.supplements[0].envelopes = []; }, /missing successful journey envelopes/);
  const staleFile = join(input.archive.root, paths.review);
  writeFileSync(staleFile, Buffer.concat([readFileSync(staleFile), Buffer.from('\n')]));
  assert.throws(() => plan.inspectReplacements(input), /archive candidate or saved review pin/);
  for (const [options, expected] of [
    [{ render: true }, /same discovery, policy, commit and render profile/],
    [{ route: true }, /groups differ in observation scope/],
    [{ changedCriterion: true }, /incompatible reviewed criterion/],
  ]) {
    const scenario = replacementFixture(options);
    assert.throws(() => scenario.plan.inspectReplacements(scenario.input), expected);
  }
  const intact = replacementFixture();
  const detached = intact.plan.inspectReplacements(intact.input);
  const [sample] = detached.metadata.groups[0].current;
  writeFileSync(join(intact.input.supplements[0].root, sample.screenshot.path), png(bytes => { bytes[3] = 9; }));
  assert.throws(() => intact.plan.inspectReplacements(intact.input), /unverified checkpoint/);
  assert.throws(() => detached.image(sample.id, 'current'), /candidate SHA-256/);
});

function enrolledReplacement(options) {
  const { next, plan, input: pin } = replacementFixture(options);
  const path = 'draft.json';
  if (options?.table) {
    const row = uiPatternEvidenceReconciliation(next.candidate, next.review, tableFamily);
    assert.deepEqual(row.observations.map(o => [o.evidenceMode, o.evidenceStatus, o.flagged]), [['element-observation', 'new', false]]);
  }
  const replacementProposal = plan.inspectReplacements(pin);
  const policy = { kind: 'ux-guard-prospective-replacement-policy', version: 1,
    proposalHash: replacementProposal.metadata.proposalHash, receipts: [] };
  const authority = { root: next.root, path, plan, pin, policy };
  const { basisHash, groups: [group] } = prepareProspectiveReplacementReview(authority);
  const choice = { decision: 'affirmative', basisHash, groupHash: group.groupHash, proposalHash: policy.proposalHash };
  return { next, plan, path, pin, replacementProposal, policy, authority, choice };
}

test('exact qualified tab proposals reuse the old decision, without writing or requiring a receipt', () => {
  const { plan, next, path, pin, policy, authority, choice, replacementProposal } =
    enrolledReplacement({ tabs: 'nested-context', boundProposal: true });
  const archived = readFileSync(join(pin.archive.root, paths.review));
  const [group] = prepareProspectiveReplacementReview(authority).groups;
  assert.equal(group.actionable, false);
  assert.equal(group.record, null);
  assert.deepEqual(group.tabComparison, { pixelsMatch: true, issues: [], automatic: true });
  const [row] = uiPatternRefreshApprovalReconciliations(prospectiveReplacementContext(authority));
  assert.deepEqual(row.missing, []);
  assert.equal(row.blocking, 1, 'continuity is not independent current family coverage');
  assert.equal(row.prospectiveReplacements[0].effect, 'verified-historical-continuity');
  assert.equal(row.prospectiveReplacements[0].proofs[0].relationship, 'generated-tab-graph');
  assert.equal(readEvidenceProgress(next.root, path, plan), null);
  assert.deepEqual(readFileSync(join(pin.archive.root, paths.review)), archived);

  // An existing exact affirmative receipt is still valid. Neither the new
  // comparison nor reopening changes the persisted proposal/group identity.
  const record = recordProspectiveReplacement(authority, choice);
  const original = readFileSync(join(next.root, record.path));
  const previous = { ...authority, policy: { ...policy, receipts: [record] } };
  const [saved] = prepareProspectiveReplacementReview(previous).groups;
  assert.equal(saved.pinned, true);
  assert.deepEqual(saved.record, record);
  assert.equal(saved.actionable, false);
  assert.equal(prepareProspectiveReplacementReview(previous).proposalHash, replacementProposal.metadata.proposalHash);
  assert.equal([...uiPatternRefreshApprovalReconciliations(prospectiveReplacementContext(previous))][0].blocking, 1);
  assert.deepEqual(readFileSync(join(next.root, record.path)), original);
  assert.equal(readEvidenceProgress(next.root, path, plan), null);
});

test('matching tab pixels explain unverified or changed context without granting continuity', () => {
  for (const [options, issue] of [
    [{ tabs: 'unresolved-context' }, 'missing-context-label'],
    [{ tabs: 'ambiguous-context-label' }, 'ambiguous-context-label'],
    [{ tabs: 'changed-context-label' }, 'context-changed'],
    [{ actionCode: true }, 'scope-or-actions-changed'],
    [{ scope: true }, 'scope-or-actions-changed'],
    [{ scrollTabs: true }, 'tab-strip-clipped'],
    [{ boundProposal: false }, 'automation-unavailable'],
  ]) {
    const { authority } = enrolledReplacement({ boundProposal: true, ...options });
    const [group] = prepareProspectiveReplacementReview(authority).groups;
    assert.equal(group.actionable, true, issue);
    assert.deepEqual(group.tabComparison, { pixelsMatch: true, issues: [issue], automatic: false });
    const [row] = uiPatternRefreshApprovalReconciliations(prospectiveReplacementContext(authority));
    assert.equal(row.blocking, 2, issue);
    assert.equal(row.prospectiveReplacements, undefined, issue);
  }
});

test('only an explicitly recorded and independently pinned replacement clears its historical obligation', async () => {
  const { next, plan, path, pin, replacementProposal, policy, authority, choice } = enrolledReplacement({ actionCode: true });
  const gate = (pins, coverage = false) => {
    const result = prospectiveReplacementContext({ ...authority, policy: { ...policy, receipts: pins } });
    if (coverage) {
      const { kind, bindingHash, ...base } = pin;
      const { groups, ...pack } = base.supplements[0];
      result.supplementalProof = { ...base, primary: { ...base.primary, reviewHash: result.review.canonicalHash },
        supplements: [{ ...pack, coverage: [{ patternId: sectionFamily, observationId: 'reviewed-tab' }] }] };
    }
    return result;
  };
  const archive = readFileSync(join(pin.archive.root, paths.review));
  assert.throws(() => verifyUiPatternRefreshApprovals(gate([])), /approval has 2 unresolved/);
  const client = { ...plan, replacementProposal, replacementAuthority: authority };
  const handle = evidenceDraftHandler({ root: next.root, path, plan: client, reload: () => client });
  const url = new URL('http://review.invalid/api/review-evidence/draft/replacement');
  async function submit(value, origin = url.origin) {
    let status, payload;
    await handle({ method: 'POST', headers: { origin, 'content-type': 'application/json' },
      setEncoding() {}, async *[Symbol.asyncIterator]() { yield JSON.stringify(value); } },
    { writeHead: s => { status = s; }, end: result => { payload = result; } }, url, 'draft/replacement', url.origin);
    return { status, body: status === 403 ? payload : JSON.parse(payload) };
  }
  assert.equal((await submit({ ...choice, decision: 'no' })).status, 409);
  assert.equal((await submit(choice, 'http://other.invalid')).status, 403);
  const { status, body: { record } } = await submit(choice);
  assert.equal(status, 201);
  assert.deepEqual((await submit(choice)).body.record, record);
  assert.throws(() => verifyUiPatternRefreshApprovals(gate([])), /approval has 2 unresolved/);
  const covered = [...uiPatternRefreshApprovalReconciliations(gate([record]))][0];
  assert.equal(covered.blocking, 1);
  assert.deepEqual(covered.missing, []);
  assert.equal(covered.evidenceGaps.noAcceptedElementProof, true);
  assert.equal(covered.prospectiveReplacements[0].continuity, 'not-proven');
  assert.equal(covered.prospectiveReplacements[0].effect, 'prospective-supersession');
  assert.equal(covered.supplementalProof, undefined);
  assert.throws(() => verifyUiPatternRefreshApprovals(gate([record, record])), /unique pins/);
  assert.throws(() => verifyUiPatternRefreshApprovals(gate([{ ...record, sha256: '0'.repeat(64) }])), /missing or changed/);
  assert.throws(() => verifyUiPatternRefreshApprovals(gate([], true)), /approval has 1 unresolved/);
  assert.deepEqual(verifyUiPatternRefreshApprovals(gate([record], true)), []);
  const exact = gate([record], true);
  const verified = verifyUiPatternRefreshApprovalDetails(exact);
  const [approval] = verified.reconciliations;
  assert.equal(approval.blocking, 0);
  assert.equal(approval.prospectiveReplacements[0].effect, 'prospective-supersession');
  assert.equal(approval.prospectiveReplacements[0].continuity, 'not-proven');
  assert.equal(approval.supplementalCoverage.effect, 'current-family-coverage');
  assert.deepEqual(verified.retirements, []);
  assert.throws(() => verifyUiPatternRefreshApprovalDetails({ ...exact, supplementalProof: undefined }), /approval has 1 unresolved/);
  const stale = structuredClone(exact.supplementalProof);
  stale.primary.reviewHash = 'sha256:' + '0'.repeat(64);
  assert.throws(() => verifyUiPatternRefreshApprovalDetails({ ...exact, supplementalProof: stale }), /exact primary candidate and review/);
  assert.deepEqual(readFileSync(join(pin.archive.root, paths.review)), archive);
  assert.equal(readEvidenceProgress(next.root, path, plan), null);
});

test('prospective replacement authority fails closed on newer drafts, edits and cross-scope pins', () => {
  const { next, plan, path, pin, policy, authority, choice } = enrolledReplacement({ tabs: false, extra: true });
  const prior = recordProspectiveReplacement(authority, choice);
  assert.throws(() => recordProspectiveReplacement({ ...authority, plan: { ...plan } }, choice), /natively rebuilt/);
  assert.throws(() => recordProspectiveReplacement({ ...authority, pin: { ...pin, bindingHash: 'another-stage' } }, choice), /exact native evidence stage/);
  assert.throws(() => recordProspectiveReplacement(authority, { ...choice, groupHash: 'other-family' }), /group is unknown/);
  const saved = storeEvidenceProgress(next.root, path, plan, { bindingHash: plan.bindingHash, baseVersion: null, skipped: [],
    decisions: [{ id: 'human-choice', disposition: 'correct', rationale: 'Separate native owner choice.' }] });
  assert.throws(() => recordProspectiveReplacement(authority, choice), /latest draft/);
  assert.throws(() => verifyUiPatternRefreshApprovals(prospectiveReplacementContext({
    ...authority, policy: { ...policy, receipts: [prior] },
  })), /stale, duplicate or wrong-scope/);
  const fresh = prepareProspectiveReplacementReview(authority);
  const reopened = recordProspectiveReplacement(authority, { ...choice, basisHash: fresh.basisHash });
  const scoped = { ...authority, policy: { ...policy, receipts: [reopened] } };
  const context = prospectiveReplacementContext(scoped);
  assert.equal([...uiPatternRefreshApprovalReconciliations(context)][0].blocking, 0);
  assert.throws(() => verifyUiPatternRefreshApprovals({ ...context, review: next.review }), /latest verified native stage/);
  assert.equal(readEvidenceProgress(next.root, path, plan).version, saved.version);
  storeEvidenceProgress(next.root, path, plan, { ...saved, baseVersion: saved.version, bindingHash: plan.bindingHash }, { complete: true });
  assert.throws(() => verifyUiPatternRefreshApprovals(prospectiveReplacementContext(scoped)), /stale/);
  const afterCompletion = prepareProspectiveReplacementReview(authority);
  const terminalRecord = recordProspectiveReplacement(authority, { ...choice, basisHash: afterCompletion.basisHash });
  assert.deepEqual(verifyUiPatternRefreshApprovals(prospectiveReplacementContext({
    ...authority, policy: { ...policy, receipts: [terminalRecord] },
  })), []);
});

test('native draft reads reverify prospective proof without a separate inspection', async () => {
  const { next, plan, path, authority, replacementProposal } = enrolledReplacement({ table: true });
  const opened = { ...plan, replacementProposal, replacementAuthority: authority };
  let latest = authority;
  const handle = evidenceDraftHandler({ root: next.root, path, plan: opened, reload: options => {
    assert.deepEqual(options, { inspectProposal: false });
    return { ...plan, replacementAuthority: latest };
  } });
  async function getDraft() {
    let status, payload;
    await handle({ method: 'GET' }, { writeHead: value => { status = value; }, end: result => { payload = JSON.parse(result); } },
      new URL('http://review.invalid/api/draft'), 'draft');
    return { status, payload };
  }
  const read = await getDraft();
  assert.equal(read.status, 200);
  assert.deepEqual(read.payload.replacementReview, prepareProspectiveReplacementReview(authority));
  assert.equal(read.payload.replacementProposal.proposalHash, replacementProposal.metadata.proposalHash);
  latest = { ...authority, pin: { ...authority.pin, bindingHash: 'another-stage' } };
  const stale = await getDraft();
  assert.equal(stale.status, 409);
  assert.match(stale.payload.error, /exact native evidence stage/);
  assert.equal(readEvidenceProgress(next.root, path, plan), null);
});

test('native replacement writes verify the fresh opened proposal once and time only confirmed receipt writes', async () => {
  const { next, plan, path, pin, authority, choice, replacementProposal } = enrolledReplacement({ actionCode: true });
  const opened = { ...plan, replacementProposal, replacementAuthority: authority };
  let latest = authority;
  const rebuilds = [];
  const handle = evidenceDraftHandler({ root: next.root, path, plan: opened, reload: options => {
    rebuilds.push(options);
    // The full stage rebuild returns fresh authority inputs, not an already
    // inspected proposal, when acceptance asks to skip the redundant proof.
    return { ...plan, replacementAuthority: latest };
  } });
  const origin = 'http://review.invalid';
  async function submit(value, server = handle) {
    let status, headers, payload;
    await server({ method: 'POST', headers: { origin, 'content-type': 'application/json' },
      setEncoding() {}, async *[Symbol.asyncIterator]() { yield JSON.stringify(value); } },
    { writeHead: (s, h) => { status = s; headers = h; }, end: result => { payload = JSON.parse(result); } },
    new URL(`${origin}/api/review-evidence/draft/replacement`), 'draft/replacement', origin);
    return { status, timing: headers['Server-Timing'], payload };
  }
  const receiptDir = join(next.root, `${path}.prospective-replacements`);
  const wrongOpenedProposal = { ...opened, replacementProposal: { metadata: { proposalHash: 'another-opened-proposal' } } };
  const otherSession = evidenceDraftHandler({ root: next.root, path, plan: wrongOpenedProposal,
    reload: () => ({ ...plan, replacementAuthority: latest }) });
  const wrongOpened = await submit(choice, otherSession);
  assert.equal(wrongOpened.status, 409);
  assert.match(wrongOpened.payload.error, /exact opened proposal/);
  latest = { ...authority, pin: { ...pin, bindingHash: 'another-stage' } };
  assert.match((await submit(choice)).payload.error, /exact native evidence stage/);
  latest = undefined;
  assert.match((await submit(choice)).payload.error, /No matching prospective replacement policy/);
  latest = authority;

  const screenshot = join(pin.supplements[0].root, replacementProposal.metadata.groups[0].current[0].screenshot.path);
  const exactImage = readFileSync(screenshot);
  writeFileSync(screenshot, png(bytes => { bytes[3] = 9; }));
  const corrupt = await submit(choice);
  assert.equal(corrupt.status, 409);
  assert.match(corrupt.payload.error, /unverified checkpoint/);
  writeFileSync(screenshot, exactImage);
  const stale = await submit({ ...choice, basisHash: '0'.repeat(64) });
  assert.equal(stale.status, 409);
  assert.match(stale.payload.error, /latest draft/);
  assert.match(stale.timing, /^stage-rebuild;dur=[\d.]+, replacement-verify;dur=[\d.]+, json;dur=[\d.]+, total;dur=[\d.]+$/);
  assert.equal(existsSync(receiptDir), false);

  const first = await submit(choice);
  const retry = await submit(choice);
  assert.equal(first.status, 201);
  assert.equal(retry.status, 201);
  assert.deepEqual(retry.payload, first.payload);
  assert.match(first.timing, /^stage-rebuild;dur=[\d.]+, replacement-verify;dur=[\d.]+, receipt-write;dur=[\d.]+, json;dur=[\d.]+, total;dur=[\d.]+$/);
  assert.equal(readdirSync(receiptDir).length, 1);
  assert.equal(readEvidenceProgress(next.root, path, plan), null);
  assert.equal(existsSync(join(next.root, path)), false);
  assert.equal(rebuilds.length, 6);
  assert.ok(rebuilds.every(options => options?.inspectProposal === false));
});

test('scrolling tab replacements need a fully painted selected tab and every uniquely identified control', () => {
  const { plan, input } = replacementFixture({ scrollTabs: true });
  const [group] = plan.inspectReplacements(input).metadata.groups;
  assert.equal(group.proof, 'visible-tab-controls');
  assert.equal(group.continuity, 'not-proven');
  for (const options of [{ missingAtomic: true }, { clippedAtomic: true }, { tabs: 'missing-panel' }]) {
    const invalid = replacementFixture({ scrollTabs: true, ...options });
    assert.throws(() => invalid.plan.inspectReplacements(invalid.input), /qualified supplemental element|qualified replacement/);
  }
  const changedSelection = replacementFixture({ scrollTabs: true, tabs: 'selection' });
  assert.throws(() => changedSelection.plan.inspectReplacements(changedSelection.input), /groups differ in observation scope/);
});

test('a same-profile table replacement covers one undecided current row without voting or covering its history', async () => {
  const { next, plan, path, authority, policy, choice, replacementProposal } = enrolledReplacement({ table: true });
  const row = context => [...uiPatternRefreshApprovalReconciliations(context)].find(row => row.patternId === tableFamily);
  const before = row(prospectiveReplacementContext(authority));
  assert.equal(before.observations.find(o => o.assetId === 'pending-table').evidenceStatus, 'new');
  assert.equal(before.blocking, 2);
  const record = recordProspectiveReplacement(authority, choice);
  assert.deepEqual(row(prospectiveReplacementContext(authority)), before);
  const pinned = { ...authority, policy: { ...policy, receipts: [record] } };
  const accepted = row(prospectiveReplacementContext(pinned));
  assert.deepEqual(accepted.observations, before.observations);
  assert.deepEqual(accepted.missing, before.missing);
  assert.deepEqual(accepted.evidenceGaps, before.evidenceGaps);
  assert.equal(accepted.blocking, 1);
  assert.equal(accepted.prospectiveReplacements[0].supersededPrimaryObservationId, 'pending-table');
  assert.equal(accepted.prospectiveReplacements[0].effect, 'prospective-current-evidence-replacement');
  assert.equal(readEvidenceProgress(next.root, path, plan), null);
  const opened = { ...plan, replacementProposal, replacementAuthority: authority };
  let rebuilds = 0;
  const handle = evidenceDraftHandler({ root: next.root, path, plan: opened, reload: () => { rebuilds++; return opened; } });
  const origin = 'http://review.invalid';
  const decisions = [{ id: 'pending-table', disposition: 'correct', rationale: '' }];
  const submitted = { bindingHash: plan.bindingHash, baseVersion: null, skipped: [], decisions };
  async function send(route, method, data) {
    let status, response;
    await handle({ method, headers: { origin, 'content-type': 'application/json' },
      setEncoding() {}, async *[Symbol.asyncIterator]() { yield JSON.stringify(data); } },
    { writeHead: value => { status = value; }, end: value => { response = JSON.parse(value); } },
    new URL(`/api/${route}`, origin), route, origin);
    return { status, response };
  }
  const progress = await send('draft/progress', 'POST', submitted);
  assert.equal(progress.status, 200);
  assert.deepEqual(progress.response.checkpoint.decisions, decisions);
  assert.notEqual(progress.response.replacementReview.basisHash, choice.basisHash);
  assert.equal(progress.response.replacementReview.groups[0].actionable, false);
  assert.equal(rebuilds, 1);
  const complete = await send('draft', 'POST', { ...submitted, baseVersion: progress.response.checkpoint.version });
  assert.equal(complete.status, 201);
  assert.deepEqual(complete.response.recordedDecisions, decisions);
  assert.notEqual(complete.response.replacementReview.basisHash, progress.response.replacementReview.basisHash);
  assert.equal(complete.response.replacementReview.groups[0].actionable, false);
  assert.ok(!complete.response.replacementReview.groups[0].record);
  assert.equal(rebuilds, 2);
  const reopened = await send('draft', 'GET');
  assert.deepEqual(reopened.response.recordedDecisions, decisions);
  assert.deepEqual(reopened.response.replacementReview, complete.response.replacementReview);
  assert.throws(() => row(prospectiveReplacementContext(pinned)), /stale/);
  for (const options of [{ render: true }, { collapsedTable: true }]) {
    const invalid = replacementFixture({ table: true, ...options });
    assert.throws(() => invalid.plan.inspectReplacements(invalid.input), /same discovery, policy, commit and render profile|qualified supplemental element/);
  }
});

test('native handoff persists only exact unchanged choices and preserves provenance on reopen and later Save', () => {
  const source = fixture({ extra: true, handoffPeer: true });
  const target = fixture({ extra: true, handoffPeer: true, handoffState: true });
  const { path, original, successor, args, decisions } = stageHandoff(source, target, { 'human-choice': 'misclassified' });
  assert.notEqual(original.bindingHash, successor.bindingHash);
  assert.throws(() => readEvidenceProgress(source.root, path, successor), /does not match the exact current evidence pack/);
  const handoff = handoffEvidenceProgress(args);
  assert.equal(handoff.status, 'staged');
  assert.deepEqual(handoff.results, [
    { id: 'human-choice', status: 'carried' },
    { id: 'peer-choice', status: 'changed-review-basis', changes: ['current'] },
  ]);
  assert.deepEqual(handoff.checkpoint.decisions, decisions.slice(0, 1));
  assert.deepEqual(handoff.checkpoint.skipped, []);
  assert.deepEqual(readEvidenceProgress(target.root, path, target.plan()), handoff.checkpoint);
  assert(!handoff.checkpoint.completing);
  const saved = storeEvidenceProgress(target.root, path, successor, {
    bindingHash: successor.bindingHash, baseVersion: handoff.checkpoint.version,
    decisions: [{ id: 'peer-choice', disposition: 'correct', rationale: 'Judged the new state.' }], skipped: [],
  });
  assert.deepEqual(saved.handoff, handoff.checkpoint.handoff);
  assert.equal(handoffEvidenceProgress(args).status, 'already-staged');
  assert.deepEqual(handoffEvidenceProgress(args).checkpoint, saved);
  assert.deepEqual(readEvidenceProgress(source.root, path, original).decisions, decisions);
});

test('native handoff separates changed previous proof and criteria from insufficiency and cannot use a caller plan or unbound proof', () => {
  const source = fixture({ scope: true, extra: true });
  const target = fixture({ scope: true, extra: true, handoffPrevious: true });
  const { path, args } = stageHandoff(source, target, { 'human-choice': 'not-enough-evidence' });
  assert.deepEqual(handoffEvidenceProgress(args).results, [
    { id: 'fresh-observation', status: 'changed-review-basis', changes: ['previous'] },
    { id: 'human-choice', status: 'insufficient-proof' },
  ]);
  assert.equal(readEvidenceProgress(target.root, path, args.successor.plan), null);
  assert.throws(() => handoffEvidenceProgress({ ...args, successor: { ...args.successor, plan: { ...args.successor.plan } } }),
    /natively rebuilt/);
  const changedScope = fixture({ extra: true });
  const scopeArgs = { ...args, successor: { root: changedScope.root, path, plan: changedScope.plan() } };
  assert.deepEqual(handoffEvidenceProgress(scopeArgs).results, [
    { id: 'fresh-observation', status: 'no-successor-review-row' },
    { id: 'human-choice', status: 'insufficient-proof' },
  ]);
  const purposeChanged = stageHandoff(fixture({ extra: true }), fixture({ extra: true, scope: true }));
  assert.deepEqual(handoffEvidenceProgress(purposeChanged.args).results,
    [{ id: 'human-choice', status: 'changed-review-basis', changes: ['current'] }]);
  // An unrelated existing successor draft is not silently merged or replaced.
  const conflict = stageHandoff(fixture({ extra: true }), fixture({ extra: true }));
  const { root, plan } = conflict.args.successor;
  storeEvidenceProgress(root, path, plan, { bindingHash: plan.bindingHash, decisions: [
    { id: 'human-choice', disposition: 'misclassified', rationale: 'Separate owner choice.' },
  ], skipped: [] });
  assert.throws(() => handoffEvidenceProgress(conflict.args), /will not overwrite an existing successor draft/);
  writeFileSync(join(target.root, 'evidence/checkpoint.html'), '<main>different bytes</main>');
  assert.deepEqual(handoffEvidenceProgress(args).results, [
    { id: 'fresh-observation', status: 'unverified-proof' },
    { id: 'human-choice', status: 'insufficient-proof' },
  ]);
  writeFileSync(join(target.root, 'evidence/journeys.json'), '{}');
  assert.throws(() => handoffEvidenceProgress(args), /journey report does not match/);
  assert.equal(readEvidenceProgress(target.root, path, args.successor.plan), null);
});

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

test('a generated notification instance carries only with equal committed automation and the same terminal action trace', () => {
  const { root, next, plan, previous } = fixture({ toast: 'both', visual: 'surroundings' });
  const checked = plan();
  assert.equal(checked.rows.length, 0);
  assert.equal(checked.carried.length, 2);
  const { match } = checked.carried.find(item => item.row.id === 'toast-current');
  assert.equal(match.relationship, 'notification-instance-id');
  assert.equal(match.method, 'identical-target-pixels');
  assert.match(match.recordedAction.steps.at(-1), /\.publish$/);
  assert.equal(match.recordedAction.sha256, digest('export const action = "publish";\n'));
  assert.notEqual(match.recordedAction.commits[0], match.recordedAction.commits[1]);
  writeUiPatternEvidenceReceipt(root, 'new-v2.json', checked, { bindingHash: checked.bindingHash, decisions: [] });
  const newDraft = loadUiPatternEvidenceDispositions(root, 'new-v2.json', plan(), next);
  assert.equal(newDraft.replacements.length, 2);
  assert.deepEqual(newDraft.review.evidenceReviews, next.review.evidenceReviews);
  assert.deepEqual(verifyUiPatternRefreshApprovals({ ...next, review: newDraft.review, continuities: newDraft.replacements }), []);

  const earlier = checked.preNotification;
  assert.deepEqual(earlier.rows.map(row => row.id), ['toast-current']);
  const decisions = [{ id: 'toast-current', disposition: 'correct', rationale: 'Previously recorded by the owner.' }];
  const oldReceipt = writeUiPatternEvidenceReceipt(root, 'old-v2.json', earlier, { bindingHash: earlier.bindingHash, decisions });
  const oldDraft = loadUiPatternEvidenceDispositions(root, 'old-v2.json', plan(), next);
  assert.equal(oldReceipt.version, 2);
  assert.deepEqual(oldDraft.receipt, oldReceipt);
  assert.equal(oldDraft.replacements.filter(proof => proof.ownerReviewed).length, 1);
  assert.equal(oldDraft.replacements.filter(proof => proof.reaudit && proof.relationship !== 'notification-instance-id').length, 1);
  assert.deepEqual(oldDraft.review.decisions, previous.review.decisions);
  assert.equal(oldDraft.review.evidenceReviews[toastFamily].observationOverrides['toast-current'].rationale, decisions[0].rationale);
});

test('lookalike toasts never carry across actions, scope, ambiguous targets, changed content, or invalid paint', () => {
  for (const change of ['actionTrace', 'actionCode', 'toastCheckpoint', 'container', 'duplicateToast',
    'externalId', 'notRandomId', 'unsupported', 'noPortal', 'toastText', 'toastOccluded', 'originalChoice']) {
    const checked = fixture({ toast: 'only', [change]: true }).plan();
    assert.equal(checked.carried.length, 0, change);
    assert.ok(checked.rows.length || checked.unresolved.length, change);
  }
});
