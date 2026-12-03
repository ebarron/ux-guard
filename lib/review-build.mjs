import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REVIEW_BUILD_KIND = 'ux-guard-review-build';
export const REVIEW_BUILD_VERSION = 1;
export const REVIEW_SOURCE_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
);

function digest(value) {
  return `sha256:${createHash('sha256').update(value).digest('hex')}`;
}

export function reviewSourceFiles(root = REVIEW_SOURCE_ROOT) {
  const sourceRoot = resolve(root);
  const libraryRoot = join(sourceRoot, 'lib');
  const appRoot = join(libraryRoot, 'review-app');
  return [
    ...readdirSync(libraryRoot)
      .filter((name) => name.endsWith('.mjs'))
      .map((name) => join(libraryRoot, name)),
    ...readdirSync(appRoot)
      .filter((name) => ['.css', '.html', '.js'].some((suffix) => name.endsWith(suffix)))
      .map((name) => join(appRoot, name)),
  ].sort();
}

export function reviewSourceSnapshot({
  root = REVIEW_SOURCE_ROOT,
  files = reviewSourceFiles(root),
  read = readFileSync,
} = {}) {
  return captureReviewSource({ root, files, read }).snapshot;
}

export function captureReviewSource({
  root = REVIEW_SOURCE_ROOT,
  files = reviewSourceFiles(root),
  read = readFileSync,
} = {}) {
  const sourceRoot = resolve(root);
  const bodies = new Map();
  const entries = files.map((path) => {
    const full = resolve(path);
    const fromRoot = relative(sourceRoot, full);
    if (
      fromRoot === '..' ||
      fromRoot.startsWith(`..${sep}`) ||
      fromRoot === '' ||
      fromRoot.includes('\0')
    ) {
      throw new Error(`review source file ${full} is outside ${sourceRoot}`);
    }
    const body = read(full);
    bodies.set(full, body);
    return {
      path: fromRoot.split(sep).join('/'),
      sha256: digest(body),
      bytes: body.length,
    };
  });
  const manifest = JSON.stringify({
    kind: REVIEW_BUILD_KIND,
    version: REVIEW_BUILD_VERSION,
    files: entries,
  });
  return {
    bodies,
    snapshot: {
      kind: REVIEW_BUILD_KIND,
      version: REVIEW_BUILD_VERSION,
      fingerprint: digest(manifest),
      files: entries,
    },
  };
}

export function servedReviewBuild({
  mode = 'immutable',
  snapshot = reviewSourceSnapshot(),
  processId = process.pid,
  startedAt = new Date().toISOString(),
} = {}) {
  if (!['immutable', 'watch'].includes(mode)) {
    throw new Error(`unsupported review build mode ${mode}`);
  }
  return {
    ...snapshot,
    mode,
    processId,
    startedAt,
  };
}
