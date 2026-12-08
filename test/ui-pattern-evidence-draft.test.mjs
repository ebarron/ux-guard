import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
