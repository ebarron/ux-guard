import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  makeUiPatternEvidenceReceipt,
  writeUiPatternEvidenceReceipt,
} from '../lib/ui-pattern-evidence-draft.mjs';
import { serveUiPatternEvidenceDraft } from '../lib/ui-pattern-evidence-draft-server.mjs';
import { evidenceAssessmentRequest, readEvidenceAssessments } from '../lib/ui-pattern-evidence-assessment.mjs';
import { sha256 } from '../lib/run-contract.mjs';

const plan = {
  bindingHash: 'exact-pack',
  binding: { savedReview: { revision: 9 } },
  rows: [{ id: 'one' }, { id: 'two' }],
  unresolved: [],
};
const payload = {
  bindingHash: plan.bindingHash,
  decisions: [
    { id: 'one', disposition: 'correct', rationale: '' },
    { id: 'two', disposition: 'not-enough-evidence', rationale: 'Needs a stable capture.' },
  ],
};

test('staged evidence receipt accepts only the exact verified rows and writes exclusively', () => {
  const root = mkdtempSync(join(tmpdir(), 'ux-guard-evidence-draft-'));
  try {
    for (const bad of [
      { ...payload, bindingHash: 'stale' },
      { ...payload, decisions: [payload.decisions[0], payload.decisions[0]] },
      { ...payload, decisions: [payload.decisions[0], { ...payload.decisions[1], rationale: '' }] },
      { ...payload, decisions: [payload.decisions[0], { ...payload.decisions[1], id: '../other' }] },
    ]) assert.throws(() => makeUiPatternEvidenceReceipt(plan, bad));
    assert.throws(() => writeUiPatternEvidenceReceipt(root, '../elsewhere.json', plan, payload));
    const receipt = writeUiPatternEvidenceReceipt(root, 'draft.json', plan, payload);
    assert.equal(receipt.status, 'draft-not-authority');
    assert.deepEqual(receipt.decisions, payload.decisions);
    const bytes = readFileSync(join(root, 'draft.json'), 'utf8');
    assert.throws(() => writeUiPatternEvidenceReceipt(root, 'draft.json', plan, payload), /already exists/);
    assert.equal(readFileSync(join(root, 'draft.json'), 'utf8'), bytes);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('staged evidence server requires owner session and fresh evidence at submit', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ux-guard-evidence-http-'));
  let stale = false;
  const session = await serveUiPatternEvidenceDraft({
    root, path: 'draft.json', plan, reload: () => stale ? { ...plan, bindingHash: 'stale' } : plan,
  });
  try {
    const url = new URL(session.url);
    const token = new URLSearchParams(url.hash.slice(1)).get('token');
    const endpoint = `${url.origin}/api/draft`;
    const headers = { origin: url.origin, 'Content-Type': 'application/json', 'X-UX-Guard-Token': token };
    const submit = (override = {}) => fetch(endpoint, { method: 'POST',
      headers: { ...headers, ...override }, body: JSON.stringify(payload) });
    assert.equal((await fetch(endpoint)).status, 403);
    assert.equal((await submit({ origin: 'null' })).status, 403);
    stale = true;
    assert.equal((await submit()).status, 409);
    stale = false;
    assert.equal((await submit()).status, 201);
    assert.equal((await submit()).status, 409);
  } finally {
    session.close();
    await session.closed;
    rmSync(root, { force: true, recursive: true });
  }
});

test('work-in-progress saves bind exact human rows and reopen without a complete receipt', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ux-guard-evidence-progress-'));
  const path = 'new-stage/draft.json';
  const exact = { ...plan, carried: [{ row: { id: 'carried' } }], unresolved: [{ missing: [{ observationId: 'gap' }] }] };
  let stale = false;
  const first = await serveUiPatternEvidenceDraft({
    root, path, plan: exact, reload: () => stale ? { ...exact, bindingHash: 'stale' } : exact,
  });
  const second = await serveUiPatternEvidenceDraft({ root, path, plan: exact, reload: () => exact });
  const a = evidenceClient(first);
  const b = evidenceClient(second);
  try {
    assert.equal((await a.get()).checkpoint, null);
    const choice = { id: 'two', disposition: 'misclassified', rationale: '' };
    const partial = { bindingHash: exact.bindingHash, baseVersion: null, decisions: [choice], skipped: ['one'] };
    assert.equal((await a.save(partial, { origin: 'null' })).status, 403);
    assert.equal((await a.save(partial, { 'X-UX-Guard-Token': '' })).status, 403);
    for (const bad of [
      { bindingHash: 'wrong' },
      { decisions: [choice, choice] },
      { decisions: [{ ...choice, id: 'carried' }] },
      { decisions: [{ ...choice, id: 'gap' }] },
      { decisions: [{ ...choice, disposition: 'confirmed' }] },
      { decisions: [{ ...choice, rationale: 'x'.repeat(2001) }] },
      { skipped: ['gap'] }, { skipped: ['one', 'one'] },
    ]) assert.equal((await a.save({ ...partial, ...bad })).status, 409);
    stale = true;
    assert.equal((await a.save(partial)).status, 409);
    stale = false;
    assert.equal(existsSync(join(root, 'new-stage')), false);
    const response = await a.save(partial);
    assert.equal(response.status, 200);
    const { checkpoint } = await response.json();
    assert.deepEqual(checkpoint.decisions, [choice]);
    assert.deepEqual(checkpoint.skipped, ['one']);
    assert.equal(checkpoint.completing, false);
    assert.equal((await b.get()).saved, false);
    assert.deepEqual((await b.get()).checkpoint, checkpoint);
    assert.deepEqual(await a.save(partial).then(res => res.json()), { checkpoint }); // lost response
    assert.equal(existsSync(join(root, path)), false);
    assert.equal((await b.complete(payload)).status, 409); // legacy client cannot replace a saved draft

    const note = { ...choice, disposition: '', rationale: 'Pending note – still editing.' };
    const change = { ...partial, baseVersion: checkpoint.version, decisions: [note], skipped: [] };
    const competing = { ...change, decisions: [], skipped: ['two'] };
    const results = await Promise.all([a.save(change), b.save(competing)]);
    assert.deepEqual(results.map(res => res.status).sort(), [200, 409]);
    const winner = await results.find(res => res.ok).json();
    assert.deepEqual(await results.find(res => !res.ok).json(),
      { code: 'draft-conflict', error: 'Another tab changed the saved draft.' });
    assert.deepEqual((await b.get()).checkpoint, winner.checkpoint);
    const withNote = await a.save({ ...change, baseVersion: winner.checkpoint.version });
    assert.equal(withNote.status, 200);
    const savedNote = (await withNote.json()).checkpoint;
    assert.deepEqual(savedNote.decisions, [note]);
    // Explicitly clear any saved row and opt-out back to pending.
    const cleared = await a.save({ ...change, baseVersion: savedNote.version, decisions: [] });
    assert.equal(cleared.status, 200);
    assert.deepEqual((await b.get()).checkpoint.decisions, []);
    assert.deepEqual((await b.get()).checkpoint.skipped, []);
    assert.equal(existsSync(join(root, path)), false);
  } finally {
    for (const session of [first, second]) session.close();
    await Promise.all([first.closed, second.closed]);
    rmSync(root, { force: true, recursive: true });
  }
});

test('interrupted completion retries only identical decisions and preserves the existing receipt contract', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ux-guard-evidence-complete-progress-'));
  const path = 'draft.json';
  const session = await serveUiPatternEvidenceDraft({ root, path, plan, reload: () => plan });
  const client = evidenceClient(session);
  try {
    const partial = { bindingHash: plan.bindingHash, baseVersion: null, decisions: [], skipped: ['one'] };
    const { checkpoint } = await client.save(partial).then(res => res.json());
    const complete = { ...payload, baseVersion: checkpoint.version };
    assert.equal((await client.complete({ ...complete, decisions: [payload.decisions[0]] })).status, 409);
    assert.deepEqual((await client.get()).checkpoint, checkpoint);
    const recorded = await client.complete(complete);
    assert.equal(recorded.status, 201);
    assert.deepEqual((await recorded.json()).recordedDecisions, payload.decisions);
    const full = join(root, path);
    const original = readFileSync(full, 'utf8');
    assert.deepEqual(JSON.parse(original), makeUiPatternEvidenceReceipt(plan, payload));
    const reopened = await client.get();
    assert.equal(reopened.checkpoint, null);
    assert.deepEqual(reopened.recordedDecisions, payload.decisions);
    assert.equal((await client.save({ ...partial, baseVersion: checkpoint.version })).status, 409);
    assert.equal(readFileSync(full, 'utf8'), original);

    // Reproduce the on-disk state after an interruption between reserving
    // completion and publishing the receipt, using the genuine reservation.
    unlinkSync(full);
    const retry = (await client.get()).checkpoint;
    assert.equal(retry.completing, true);
    assert.deepEqual(retry.decisions, payload.decisions);
    assert.equal((await client.save({ ...partial, baseVersion: retry.version })).status, 409);
    const changed = { ...complete, decisions: [{ ...payload.decisions[0], rationale: 'Changed.' }, payload.decisions[1]] };
    assert.equal((await client.complete(changed)).status, 409);
    assert.equal(existsSync(full), false);
    assert.equal((await client.complete({ ...complete, baseVersion: retry.version })).status, 201);
    assert.equal(readFileSync(full, 'utf8'), original);
    assert.equal((await client.complete(complete)).status, 409);
  } finally {
    session.close();
    await session.closed;
    rmSync(root, { force: true, recursive: true });
  }
});

test('model evidence groups preserve control identity and bind each assessment to proven input', () => {
  const rows = ['one', 'repeat', 'other', 'missing', 'pair'].map(id => ({
    id, patternId: 'nav', classification: id === 'pair' ? 'replacement' : 'new',
    current: { snapshot: { implementationVariantId: 'variant', route: '/home' } },
    previous: id === 'pair' ? { snapshot: { observationId: 'archive' } } : null,
  }));
  const presentation = {
    families: { nav: { name: 'Navigation' } },
    captures: Object.fromEntries(rows.map(row => [row.id, { current: { bounds: 'crop' }, previous: { bounds: 'crop' } }])),
    recommendations: Object.fromEntries(rows.map(row => [row.id,
      { kind: 'recommend', code: 'registered-destination', target: row.id === 'other' ? 'Other' : 'Same' }])),
  };
  const { request, groups } = evidenceAssessmentRequest({
    plan: { ...plan, rows }, presentation, oldAssets: new Map([['archive', {}]]), newAssets: new Map(rows.map(row => [row.id, row.id])),
    currentFacts: id => id === 'missing' ? null : { tag: 'a', text: 'Looks the same',
      attributes: { href: id === 'other' ? '/other' : '/same' }, position: [['a', 0]], ancestors: [{ tag: 'nav' }] },
    priorFacts: () => null,
  });
  assert.deepEqual(groups.map(group => group.ids), [['one', 'repeat']]);
  const [yes, , , missing, pair] = request.observations;
  assert.match(missing.assessmentBlocked, /Current/);
  assert.match(pair.assessmentBlocked, /Archived/);
  const response = {
    kind: 'ux-guard-evidence-assessments', version: 2, reviewer: { provider: 'Test', model: 'Fixture' },
    bindingHash: plan.bindingHash, requestSha256: request.requestSha256,
    assessments: [{ id: 'one', observationSha256: yes.observationSha256, verdict: 'yes', reason: 'Unique registered link.' }],
  };
  assert.equal(readEvidenceAssessments(request, response).suggestions.one.verdict, 'yes');
  for (const bad of [
    { bindingHash: 'wrong' },
    { requestSha256: sha256('wrong') },
    { assessments: [response.assessments[0], response.assessments[0]] },
    { assessments: [{ ...response.assessments[0], observationSha256: sha256('wrong') }] },
    ...[missing, pair].map(row => ({ assessments: [{ ...response.assessments[0], id: row.id, observationSha256: row.observationSha256 }] })),
  ]) assert.throws(() => readEvidenceAssessments(request, { ...response, ...bad }));
});

test('model rubric separates same use from style, different intent, and proof gaps', () => {
  const rows = ['changed-style', 'exemplar', 'lookalike', 'legitimate-state', 'one-off', 'occluded'].map(id => ({
    id, patternId: 'nav', classification: 'new',
    current: { screenshot: { sha256: sha256(id === 'lookalike' ? 'exemplar' : id) },
      snapshot: { implementationVariantId: 'variant', route: '/home' } }, previous: null,
  }));
  const { request } = evidenceAssessmentRequest({
    plan: { ...plan, rows },
    presentation: { families: { nav: { name: 'Navigation' } },
      captures: Object.fromEntries(rows.map(row => [row.id, { current: { bounds: 'crop' } }])) },
    coreCatalog: [{ id: 'nav', name: 'Navigation', supportedStates: ['current'] }],
    oldAssets: new Map(), newAssets: new Map(rows.map(row => [row.id, row.id])),
    currentFacts: id => id === 'occluded' ? null : id === 'lookalike'
      ? { tag: 'button', text: 'Disconnect' } : { tag: 'a', attributes: { href: '/destination' } },
  });
  assert.match(request.rubric.instructions.join(' '), /same use, even if it is styled differently/);
  assert.match(request.rubric.instructions.join(' '), /looks?|controls look identical/);
  assert.match(request.rubric.instructions.join(' '), /not a style violation or a catalog gap/);
  assert.deepEqual(request.coreCatalog[0].supportedStates, ['current']);
  const assessments = request.observations.map(({ id, observationSha256 }, i) => ({
    id, observationSha256, verdict: ['yes', 'yes', 'no', 'yes', 'no', 'uncertain'][i],
    reason: ['Same destination, visually emphasized', 'Opens one destination', 'Disconnects; does not navigate',
      'Current location; state justifies emphasis', 'Distinct temporary workspace preset', 'Target obscured'][i],
  }));
  const finding = (index, kind, extra = {}) => ({ id: assessments[index].id,
    observationSha256: assessments[index].observationSha256, kind, reason: 'Potential issue; check the stated purpose.', ...extra });
  const mismatch = finding(0, 'style-alignment', { reference: { id: 'exemplar', side: 'current' } });
  const uncovered = finding(4, 'catalog-coverage');
  const report = { kind: 'ux-guard-evidence-assessments', version: 2,
    bindingHash: request.bindingHash, requestSha256: request.requestSha256,
    reviewer: { provider: 'Test', model: 'Fixture' }, assessments, findings: [uncovered, mismatch] };
  const { suggestions, advisory } = readEvidenceAssessments(request, report);
  assert.equal(suggestions['changed-style'].verdict, 'yes');
  assert.equal(suggestions.lookalike.verdict, 'no'); // Identical image hash is not a family match.
  assert.equal(suggestions['legitimate-state'].verdict, 'yes');
  assert.deepEqual(advisory.findings.map(({ id }) => id), ['changed-style', 'one-off']);
  assert.equal(advisory.findings[0].comparison.screenshot.sha256, rows[1].current.screenshot.sha256);
  assert.equal(advisory.status, 'advisory-only');
  for (const invalid of [
    finding(5, 'catalog-coverage'), finding(5, 'style-alignment'), finding(2, 'style-alignment'),
    finding(3, 'catalog-coverage'), { ...mismatch, observationSha256: sha256('wrong') },
    { ...mismatch, reference: { id: 'lookalike', side: 'current' } },
    { ...mismatch, reference: { id: 'occluded', side: 'current' } },
  ]) assert.throws(() => readEvidenceAssessments(request, { ...report, findings: [invalid] }));
  assert.throws(() => readEvidenceAssessments(request, { ...report, findings: [mismatch, mismatch] }));
  const legacyDigest = sha256({ kind: request.kind, version: 1, bindingHash: request.bindingHash, observations: request.observations });
  const { findings: ignored, ...legacy } = report;
  assert.throws(() => readEvidenceAssessments(request, { ...legacy, version: 1 }));
  const compatible = readEvidenceAssessments(request, { ...legacy, version: 1, requestSha256: legacyDigest });
  assert.equal(compatible.advisory, null);
  assert.equal(compatible.suggestions['changed-style'].digest,
    sha256([legacyDigest, assessments[0].observationSha256, 'Test · Fixture', 'yes', assessments[0].reason]));
});

test('saved model selections retain attribution but never alter completed receipt replay', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ux-guard-evidence-model-progress-'));
  const path = 'draft.json';
  const digest = sha256('model observation');
  const model = { two: { digest, verdict: 'no', reason: 'This is not a destination.' } };
  const advisory = { kind: 'ux-guard-evidence-advisory-findings', version: 1, findings: [{ id: 'two', kind: 'catalog-coverage' }] };
  const bound = { ...plan, presentation: { model, advisory } };
  const session = await serveUiPatternEvidenceDraft({ root, path, plan: bound, reload: () => bound });
  const client = evidenceClient(session);
  const selected = { id: 'two', disposition: 'misclassified', rationale: model.two.reason, suggestion: digest };
  try {
    const url = new URL(session.url);
    const findings = new URL('/api/advisory-findings', url);
    assert.equal((await fetch(findings)).status, 403);
    assert.deepEqual(await fetch(findings, { headers: {
      'X-UX-Guard-Token': new URLSearchParams(url.hash.slice(1)).get('token'),
    } }).then(response => response.json()), advisory);
    const partial = { bindingHash: bound.bindingHash, baseVersion: null, decisions: [selected], skipped: [] };
    assert.equal((await client.save({ ...partial, decisions: [{ ...selected, rationale: 'Other.' }] })).status, 409);
    assert.equal((await client.save({ ...partial, decisions: [{ ...selected, suggestion: sha256('wrong') }] })).status, 409);
    const { checkpoint } = await client.save(partial).then(res => res.json());
    assert.deepEqual((await client.get()).checkpoint.decisions, [selected]);
    assert.equal(existsSync(join(root, path)), false);
    const complete = { ...partial, baseVersion: checkpoint.version, decisions: [payload.decisions[0], selected] };
    assert.equal((await client.complete(complete)).status, 201);
    assert.deepEqual(JSON.parse(readFileSync(join(root, path), 'utf8')), makeUiPatternEvidenceReceipt(plan, complete));
    assert.deepEqual(JSON.parse(readFileSync(join(root, path + '.work-in-progress', '2.json'), 'utf8')).decisions[1], selected);
  } finally {
    session.close();
    await session.closed;
    rmSync(root, { force: true, recursive: true });
  }
});

function evidenceClient(session) {
  const url = new URL(session.url);
  const headers = { origin: url.origin, 'Content-Type': 'application/json',
    'X-UX-Guard-Token': new URLSearchParams(url.hash.slice(1)).get('token') };
  const fetchAt = (suffix, options = {}) => fetch(`${url.origin}/api/draft${suffix}`, options);
  return {
    get: () => fetchAt('', { headers }).then(response => response.json()),
    save: (value, extra) => fetchAt('/progress', { method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(value) }),
    complete: value => fetchAt('', { method: 'POST', headers, body: JSON.stringify(value) }),
  };
}
