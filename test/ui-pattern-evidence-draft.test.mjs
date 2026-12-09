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
    assert.equal((await client.complete(complete)).status, 201);
    const full = join(root, path);
    const original = readFileSync(full, 'utf8');
    assert.deepEqual(JSON.parse(original), makeUiPatternEvidenceReceipt(plan, payload));
    assert.equal((await client.get()).checkpoint, null);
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
