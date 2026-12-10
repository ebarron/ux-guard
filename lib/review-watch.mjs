import { spawn } from 'node:child_process';
import { watch } from 'node:fs';
import { request } from 'node:http';
import { connect } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  REVIEW_SOURCE_ROOT,
  reviewSourceSnapshot,
} from './review-build.mjs';
import { loadOrCreateReviewSession } from './review-session.mjs';
import { ConfigError } from './yaml.mjs';

const BIN = fileURLToPath(new URL('../bin/ux-guard.mjs', import.meta.url));

export async function closeExistingReviewServer(
  session,
  {
    closeRequest = requestClose,
    waitForRelease = waitForPortRelease,
  } = {},
) {
  if (session.port === null) return false;
  let status;
  try {
    status = await closeRequest(session);
  } catch (error) {
    if (['ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH'].includes(error?.code)) {
      return false;
    }
    throw new ConfigError(
      `cannot inspect existing review server on port ${session.port}: ${error.message}`,
    );
  }
  if (status === 200) {
    await waitForRelease(session.port);
    return true;
  }
  if (status === 401 || status === 403) {
    throw new ConfigError(
      `port ${session.port} is occupied by a process that does not accept the persistent review session token; refusing to terminate it`,
    );
  }
  if (status === 404 || status === 405) {
    throw new ConfigError(
      `port ${session.port} is occupied by a different local service; refusing to terminate it`,
    );
  }
  throw new ConfigError(
    `existing review server on port ${session.port} returned HTTP ${status}`,
  );
}

export async function watchReviewSources(
  options,
  io,
  {
    sourceRoot = REVIEW_SOURCE_ROOT,
    sourceSnapshot = () => reviewSourceSnapshot({ root: sourceRoot }),
    spawnProcess = spawn,
    watchSource = watch,
    closeExisting = closeExistingReviewServer,
    signals = process,
    openBrowser = () => {},
    debounceMs = 150,
  } = {},
) {
  if (!options.sessionFile) {
    throw new ConfigError(
      '--watch requires --session-file so every source restart retains the exact private URL',
    );
  }
  const session = loadOrCreateReviewSession(
    options.root,
    options.sessionFile,
    { requestedPort: options.port },
  );
  const closedExisting = await closeExisting(session);
  if (closedExisting) {
    io.err.write(
      `ux-guard review --watch: closed the stale server on port ${session.port} before restart\n`,
    );
  }

  const watchedDirectories = [
    join(sourceRoot, 'lib'),
    join(sourceRoot, 'lib', 'review-app'),
  ];
  let expected = sourceSnapshot().fingerprint;
  let child = null;
  let restartRequested = false;
  let ending = false;
  let debounce = null;
  let opened = false;
  let stdoutBuffer = '';
  let settle;
  const finished = new Promise((resolve) => {
    settle = resolve;
  });

  const watchers = watchedDirectories.map((directory) =>
    watchSource(directory, { persistent: true }, () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        const next = sourceSnapshot().fingerprint;
        if (next === expected || ending) return;
        expected = next;
        restartRequested = true;
        io.err.write(
          `ux-guard review --watch: source changed; restarting ${expected}\n`,
        );
        if (child) child.kill('SIGTERM');
        else launch();
      }, debounceMs);
    }),
  );

  const cleanup = () => {
    clearTimeout(debounce);
    for (const watcher of watchers) watcher.close();
    signals.off?.('SIGINT', stop);
    signals.off?.('SIGTERM', stop);
  };
  const stop = () => {
    if (ending) return;
    ending = true;
    if (child) child.kill('SIGTERM');
    else {
      cleanup();
      settle(0);
    }
  };
  const childArgs = reviewWatchChildArgs(options);

  function launch() {
    if (ending || child) return;
    restartRequested = false;
    expected = sourceSnapshot().fingerprint;
    stdoutBuffer = '';
    child = spawnProcess(process.execPath, childArgs, {
      env: {
        ...process.env,
        UX_GUARD_REVIEW_WATCH_CHILD: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (chunk) => {
      const text = chunk.toString();
      io.out.write(text);
      if (opened || options.noOpen) return;
      stdoutBuffer = `${stdoutBuffer}${text}`.slice(-8192);
      const url = /Open (http:\/\/127\.0\.0\.1:\d+\/#token=[0-9a-f]{64})/.exec(
        stdoutBuffer,
      )?.[1];
      if (url) {
        opened = true;
        openBrowser(url);
      }
    });
    child.stderr.on('data', (chunk) => io.err.write(chunk.toString()));
    child.once('error', (error) => {
      ending = true;
      cleanup();
      io.err.write(`ux-guard review --watch: ${error.message}\n`);
      settle(2);
    });
    child.once('close', (code, signal) => {
      child = null;
      if (restartRequested && !ending) {
        launch();
        return;
      }
      ending = true;
      cleanup();
      if (signal && signal !== 'SIGTERM') {
        io.err.write(
          `ux-guard review --watch: review process stopped by ${signal}\n`,
        );
      }
      settle(Number.isInteger(code) ? code : signal === 'SIGTERM' ? 0 : 2);
    });
  }

  signals.once?.('SIGINT', stop);
  signals.once?.('SIGTERM', stop);
  launch();
  return finished;
}

export function reviewWatchChildArgs(options) {
  const args = [BIN, '--root', options.root];
  const add = (flag, value) => {
    if (value !== null && value !== undefined) args.push(flag, String(value));
  };
  add('--base', options.base);
  add('--candidate', options.candidate);
  add('--review', options.review);
  add('--preview', options.preview);
  add('--port', options.port);
  add('--session-file', options.sessionFile);
  add('--journey-report', options.journeyReport);
  for (const path of options.interfaceEvidence) {
    add('--interface-evidence', path);
  }
  add('--visual-candidate', options.visualCandidate);
  add('--ui-pattern-review', options.uiPatternReview);
  add('--ui-pattern-bundle', options.uiPatternBundle);
  for (const observation of options.uiPatternCommandObservations ?? []) {
    add('--ui-pattern-command', observation);
  }
  add('--ui-pattern-history-root', options.uiPatternHistoryRoot);
  if (options.stagedEvidence) {
    args.push('--staged-evidence');
    add('--ui-pattern-manifest', options.uiPatternManifest);
    add('--ui-pattern-prior-pack-root', options.uiPatternPriorPackRoot);
    add('--ui-pattern-output-dir', options.uiPatternOutputDir);
    add('--ui-pattern-assessments', options.uiPatternAssessments);
  }
  add('--rerun-marker', options.rerunMarker);
  add('--rerun-stage', options.rerunStage);
  args.push('--watch', '--no-open', 'review');
  return args;
}

function requestClose(session) {
  return new Promise((resolve, reject) => {
    const outgoing = request(
      {
        host: '127.0.0.1',
        port: session.port,
        method: 'POST',
        path: '/api/close',
        headers: {
          host: `127.0.0.1:${session.port}`,
          'x-ux-guard-token': session.token,
          'content-type': 'application/json',
          'content-length': '2',
        },
        timeout: 750,
      },
      (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode));
      },
    );
    outgoing.on('timeout', () => {
      const error = new Error('request timed out');
      error.code = 'ETIMEDOUT';
      outgoing.destroy(error);
    });
    outgoing.on('error', reject);
    outgoing.end('{}');
  });
}

async function waitForPortRelease(port) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (!(await portAcceptsConnections(port))) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new ConfigError(
    `existing review server on port ${port} did not stop cleanly`,
  );
}

function portAcceptsConnections(port) {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.setTimeout(100);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    const unavailable = () => {
      socket.destroy();
      resolve(false);
    };
    socket.once('timeout', unavailable);
    socket.once('error', unavailable);
  });
}
