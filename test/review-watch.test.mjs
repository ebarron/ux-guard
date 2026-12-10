import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { readReviewSession } from '../lib/review-session.mjs';
import {
  closeExistingReviewServer,
  reviewWatchChildArgs,
  watchReviewSources,
} from '../lib/review-watch.mjs';

function options(root) {
  return {
    root,
    base: 'origin/main',
    candidate: 'candidate.json',
    review: 'review.json',
    preview: 'preview.yml',
    port: 62510,
    sessionFile: join(root, 'session.json'),
    journeyReport: null,
    interfaceEvidence: [],
    visualCandidate: null,
    noOpen: true,
  };
}

function childProcess() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kills = [];
  child.kill = (signal) => {
    child.kills.push(signal);
    queueMicrotask(() => child.emit('close', 0, null));
    return true;
  };
  return child;
}

async function until(condition) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail('timed out waiting for watch supervisor');
}

test('source watch restarts one child with the same persistent session and exits after intentional Close', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ux-guard-watch-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const created = [];
  const watchCallbacks = [];
  const watchers = [];
  const output = { out: '', err: '' };
  const io = {
    out: { write: (text) => (output.out += text) },
    err: { write: (text) => (output.err += text) },
  };
  let fingerprint = 'sha256:first';
  let closedExisting = 0;
  const signals = new EventEmitter();
  const running = watchReviewSources(options(root), io, {
    sourceRoot: root,
    sourceSnapshot: () => ({ fingerprint }),
    spawnProcess: (_executable, args, spawnOptions) => {
      const child = childProcess();
      created.push({ child, args, spawnOptions });
      return child;
    },
    watchSource: (directory, _options, callback) => {
      watchCallbacks.push({ directory, callback });
      const watcher = { closed: false, close: () => (watcher.closed = true) };
      watchers.push(watcher);
      return watcher;
    },
    closeExisting: async () => {
      closedExisting += 1;
      return false;
    },
    signals,
    debounceMs: 1,
  });
  await until(() => created.length === 1);
  assert.equal(closedExisting, 1);
  assert.equal(created[0].spawnOptions.env.UX_GUARD_REVIEW_WATCH_CHILD, '1');
  assert.ok(created[0].args.includes('--watch'));
  assert.ok(created[0].args.includes('--session-file'));
  const token = readReviewSession(options(root).sessionFile).token;

  fingerprint = 'sha256:second';
  watchCallbacks[0].callback();
  await until(() => created.length === 2);
  assert.deepEqual(created[0].child.kills, ['SIGTERM']);
  assert.deepEqual(created[1].args, created[0].args);
  assert.equal(readReviewSession(options(root).sessionFile).token, token);
  assert.match(output.err, /source changed; restarting sha256:second/);

  created[1].child.emit('close', 0, null);
  assert.equal(await running, 0);
  assert.ok(watchers.every(({ closed }) => closed));
  assert.equal(created.length, 2, 'intentional Close does not enter a restart loop');
});

test('watch child arguments retain review evidence and force one non-opening child', () => {
  const args = reviewWatchChildArgs({
    ...options('/tmp/review-root'),
    journeyReport: 'journeys.json',
    interfaceEvidence: ['browser.json', 'api.json'],
    visualCandidate: 'visuals.json',
    stagedEvidence: true,
    uiPatternManifest: 'fresh/manifest.json',
    uiPatternPriorPackRoot: 'archive',
    uiPatternOutputDir: 'draft',
    uiPatternAssessments: 'fresh/model.json',
  });
  assert.deepEqual(
    args.filter((arg) => arg === '--interface-evidence'),
    ['--interface-evidence', '--interface-evidence'],
  );
  assert.ok(args.includes('--base'));
  for (const [flag, expected] of [['--ui-pattern-manifest', 'fresh/manifest.json'],
    ['--ui-pattern-prior-pack-root', 'archive'], ['--ui-pattern-output-dir', 'draft'], ['--ui-pattern-assessments', 'fresh/model.json']]) {
    assert.equal(args[args.indexOf(flag) + 1], expected);
  }
  assert.ok(args.includes('--staged-evidence'));
  assert.ok(args.includes('--watch'));
  assert.ok(args.includes('--no-open'));
  assert.equal(args.at(-1), 'review');
});

test('competing server cleanup accepts only the persistent token owner', async () => {
  let released = 0;
  assert.equal(
    await closeExistingReviewServer(
      { port: 62510, token: 'a'.repeat(64) },
      {
        closeRequest: async () => 200,
        waitForRelease: async (port) => {
          assert.equal(port, 62510);
          released += 1;
        },
      },
    ),
    true,
  );
  assert.equal(released, 1);
  await assert.rejects(
    closeExistingReviewServer(
      { port: 62510, token: 'a'.repeat(64) },
      {
        closeRequest: async () => 401,
      },
    ),
    /does not accept the persistent review session token/,
  );
});
