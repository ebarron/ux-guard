import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  REVIEW_BUILD_KIND,
  reviewSourceFiles,
  reviewSourceSnapshot,
  servedReviewBuild,
} from '../lib/review-build.mjs';

function sourceTree() {
  const root = mkdtempSync(join(tmpdir(), 'ux-guard-build-test-'));
  mkdirSync(join(root, 'lib/review-app'), { recursive: true });
  writeFileSync(join(root, 'lib/model.mjs'), 'export const model = 1;\n');
  writeFileSync(join(root, 'lib/review-app/app.js'), 'document.body.dataset.ready = "yes";\n');
  writeFileSync(join(root, 'lib/review-app/app.css'), 'body { color: black; }\n');
  writeFileSync(join(root, 'lib/review-app/index.html'), '<!doctype html><body></body>\n');
  return root;
}

test('review source fingerprint is deterministic and changes with UI or model source', (t) => {
  const root = sourceTree();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const first = reviewSourceSnapshot({ root });
  const repeated = reviewSourceSnapshot({ root });
  assert.deepEqual(repeated, first);
  assert.equal(first.kind, REVIEW_BUILD_KIND);
  assert.deepEqual(
    first.files.map(({ path }) => path),
    [
      'lib/model.mjs',
      'lib/review-app/app.css',
      'lib/review-app/app.js',
      'lib/review-app/index.html',
    ],
  );

  writeFileSync(join(root, 'lib/review-app/app.css'), 'body { color: blue; }\n');
  const uiChanged = reviewSourceSnapshot({ root });
  assert.notEqual(uiChanged.fingerprint, first.fingerprint);

  writeFileSync(join(root, 'lib/model.mjs'), 'export const model = 2;\n');
  const modelChanged = reviewSourceSnapshot({ root });
  assert.notEqual(modelChanged.fingerprint, uiChanged.fingerprint);
});

test('served review build separates deterministic source identity from process identity', (t) => {
  const root = sourceTree();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const snapshot = reviewSourceSnapshot({
    root,
    files: reviewSourceFiles(root),
  });
  const first = servedReviewBuild({
    mode: 'watch',
    snapshot,
    processId: 101,
    startedAt: '2026-12-02T00:00:00.000Z',
  });
  const second = servedReviewBuild({
    mode: 'watch',
    snapshot,
    processId: 202,
    startedAt: '2026-12-02T00:01:00.000Z',
  });
  assert.equal(first.fingerprint, second.fingerprint);
  assert.notEqual(first.processId, second.processId);
  assert.equal(first.mode, 'watch');
});
