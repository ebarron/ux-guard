import { randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  writeSync,
  writeFileSync,
} from 'node:fs';
import {
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { ConfigError } from './yaml.mjs';

export const REVIEW_SESSION_KIND = 'ux-guard-review-session';
export const REVIEW_SESSION_VERSION = 1;
const MAX_SESSION_BYTES = 4096;
const TOKEN = /^[0-9a-f]{64}$/;
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;

export function loadOrCreateReviewSession(
  root,
  sessionFile,
  { requestedPort = null } = {},
) {
  const path = resolveReviewSessionPath(root, sessionFile);
  validateRequestedPort(requestedPort);
  prepareSessionDirectory(root, sessionFile, path);

  let session;
  try {
    session = readReviewSession(path);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    session = createReviewSession(path, requestedPort);
  }
  if (
    requestedPort !== null &&
    requestedPort !== 0 &&
    session.port !== null &&
    requestedPort !== session.port
  ) {
    throw new ConfigError(
      `--port ${requestedPort} conflicts with persistent review session port ${session.port}; ` +
        'reuse that port or delete the session file to rotate the session',
    );
  }
  return {
    ...session,
    path,
    port:
      session.port ??
      (requestedPort !== null && requestedPort !== 0 ? requestedPort : null),
  };
}

export function persistReviewSessionPort(session, port) {
  validateRequestedPort(port);
  if (port === 0) {
    throw new ConfigError('persistent review session port must be assigned');
  }
  if (session.port !== null && session.port !== port) {
    throw new ConfigError(
      `persistent review session expected port ${session.port}, but the server bound port ${port}`,
    );
  }
  const current = readReviewSession(session.path);
  if (current.token !== session.token) {
    throw new ConfigError(
      'persistent review session changed while the server was starting',
    );
  }
  if (current.port !== null && current.port !== port) {
    throw new ConfigError(
      `persistent review session changed to port ${current.port} while the server was starting`,
    );
  }
  if (current.port === port) return { ...current, path: session.path };
  const updated = { ...current, port };
  rewriteReviewSession(session.path, current.token, updated);
  return { ...updated, path: session.path };
}

export function readReviewSession(path) {
  let metadata;
  try {
    metadata = lstatSync(path);
  } catch (error) {
    if (error?.code === 'ENOENT') throw error;
    throw new ConfigError(
      `cannot inspect persistent review session ${path}: ${error.message}`,
    );
  }
  if (metadata.isSymbolicLink()) {
    throw new ConfigError(
      `persistent review session ${path} must not be a symbolic link`,
    );
  }
  let descriptor;
  try {
    descriptor = openSync(path, constants.O_RDONLY | NO_FOLLOW);
    const stat = fstatSync(descriptor);
    validateSessionFile(path, stat);
    if (stat.size > MAX_SESSION_BYTES) {
      throw new ConfigError(
        `persistent review session ${path} is too large`,
      );
    }
    return parseReviewSession(readFileSync(descriptor, 'utf8'), path);
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    if (error?.code === 'ELOOP') {
      throw new ConfigError(
        `persistent review session ${path} must not be a symbolic link`,
      );
    }
    throw new ConfigError(
      `cannot read persistent review session ${path}: ${error.message}`,
    );
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function resolveReviewSessionPath(root, sessionFile) {
  if (
    typeof sessionFile !== 'string' ||
    sessionFile.length === 0 ||
    sessionFile.includes('\0')
  ) {
    throw new ConfigError('--session-file must name a file');
  }
  const path = isAbsolute(sessionFile)
    ? resolve(sessionFile)
    : resolve(root, sessionFile);
  if (!isAbsolute(sessionFile)) {
    const fromRoot = relative(resolve(root), path);
    if (
      fromRoot === '..' ||
      fromRoot.startsWith(`..${sep}`) ||
      isAbsolute(fromRoot)
    ) {
      throw new ConfigError(
        '--session-file relative paths must stay inside the repository root',
      );
    }
  }
  return path;
}

function prepareSessionDirectory(root, sessionFile, path) {
  const parent = dirname(path);
  if (isAbsolute(sessionFile)) {
    mkdirSync(parent, { recursive: true, mode: 0o700 });
    return;
  }
  const rootPath = resolve(root);
  const relativeParent = relative(rootPath, parent);
  let current = rootPath;
  for (const component of relativeParent.split(sep).filter(Boolean)) {
    const next = join(current, component);
    try {
      const stat = lstatSync(next);
      if (stat.isSymbolicLink()) {
        throw new ConfigError(
          `persistent review session directory ${next} must not be a symbolic link`,
        );
      }
      if (!stat.isDirectory()) {
        throw new ConfigError(
          `persistent review session directory ${next} is not a directory`,
        );
      }
    } catch (error) {
      if (error instanceof ConfigError) throw error;
      if (error?.code !== 'ENOENT') {
        throw new ConfigError(
          `cannot inspect persistent review session directory ${next}: ${error.message}`,
        );
      }
      try {
        mkdirSync(next, { mode: 0o700 });
      } catch (createError) {
        if (createError?.code !== 'EEXIST') {
          throw new ConfigError(
            `cannot create persistent review session directory ${next}: ${createError.message}`,
          );
        }
      }
      const created = lstatSync(next);
      if (created.isSymbolicLink() || !created.isDirectory()) {
        throw new ConfigError(
          `persistent review session directory ${next} is not a safe directory`,
        );
      }
    }
    current = next;
  }
  const actualRoot = realpathSync(rootPath);
  const actualParent = realpathSync(parent);
  const fromRoot = relative(actualRoot, actualParent);
  if (
    fromRoot === '..' ||
    fromRoot.startsWith(`..${sep}`) ||
    isAbsolute(fromRoot)
  ) {
    throw new ConfigError(
      '--session-file directory resolves outside the repository root',
    );
  }
}

function createReviewSession(path, requestedPort) {
  const value = {
    kind: REVIEW_SESSION_KIND,
    version: REVIEW_SESSION_VERSION,
    token: randomBytes(32).toString('hex'),
    port:
      requestedPort !== null && requestedPort !== 0 ? requestedPort : null,
    createdAt: new Date().toISOString(),
  };
  let descriptor;
  try {
    descriptor = openSync(
      path,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        NO_FOLLOW,
      0o600,
    );
    writeFileSync(descriptor, serializeReviewSession(value), 'utf8');
    fsyncSync(descriptor);
  } catch (error) {
    if (error?.code === 'EEXIST') return readReviewSession(path);
    if (error?.code === 'ELOOP') {
      throw new ConfigError(
        `persistent review session ${path} must not be a symbolic link`,
      );
    }
    throw new ConfigError(
      `cannot create persistent review session ${path}: ${error.message}`,
    );
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
  return readReviewSession(path);
}

function rewriteReviewSession(path, expectedToken, value) {
  let descriptor;
  try {
    descriptor = openSync(path, constants.O_RDWR | NO_FOLLOW);
    const stat = fstatSync(descriptor);
    validateSessionFile(path, stat);
    const current = parseReviewSession(readFileSync(descriptor, 'utf8'), path);
    if (current.token !== expectedToken) {
      throw new ConfigError(
        'persistent review session changed while it was being updated',
      );
    }
    const text = serializeReviewSession(value);
    const bytes = Buffer.from(text);
    ftruncateSync(descriptor, 0);
    let offset = 0;
    while (offset < bytes.length) {
      offset += writeSync(
        descriptor,
        bytes,
        offset,
        bytes.length - offset,
        offset,
      );
    }
    fsyncSync(descriptor);
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError(
      `cannot update persistent review session ${path}: ${error.message}`,
    );
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function validateSessionFile(path, stat) {
  if (!stat.isFile()) {
    throw new ConfigError(
      `persistent review session ${path} must be a regular file`,
    );
  }
  if (process.platform !== 'win32') {
    const permissions = stat.mode & 0o777;
    if (permissions !== 0o600) {
      throw new ConfigError(
        `persistent review session ${path} must have permissions 0600; found ${permissions.toString(8).padStart(3, '0')}`,
      );
    }
  }
  if (
    typeof process.getuid === 'function' &&
    stat.uid !== process.getuid()
  ) {
    throw new ConfigError(
      `persistent review session ${path} must be owned by the current user`,
    );
  }
}

function parseReviewSession(text, path) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ConfigError(
      `persistent review session ${path} must be valid JSON`,
    );
  }
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    value.kind !== REVIEW_SESSION_KIND ||
    value.version !== REVIEW_SESSION_VERSION
  ) {
    throw new ConfigError(
      `persistent review session ${path} has an unsupported schema`,
    );
  }
  const keys = Object.keys(value).sort();
  const expected = ['createdAt', 'kind', 'port', 'token', 'version'];
  if (
    keys.length !== expected.length ||
    keys.some((key, index) => key !== expected[index])
  ) {
    throw new ConfigError(
      `persistent review session ${path} has unexpected fields`,
    );
  }
  if (!TOKEN.test(value.token)) {
    throw new ConfigError(
      `persistent review session ${path} token must be 32 random bytes encoded as 64 lowercase hexadecimal characters`,
    );
  }
  if (
    value.port !== null &&
    (!Number.isSafeInteger(value.port) ||
      value.port < 1 ||
      value.port > 65535)
  ) {
    throw new ConfigError(
      `persistent review session ${path} port must be null or an integer from 1 to 65535`,
    );
  }
  let normalizedCreatedAt = null;
  try {
    normalizedCreatedAt =
      typeof value.createdAt === 'string'
        ? new Date(value.createdAt).toISOString()
        : null;
  } catch {
    // Report the schema error below.
  }
  if (normalizedCreatedAt !== value.createdAt) {
    throw new ConfigError(
      `persistent review session ${path} createdAt must be an ISO timestamp`,
    );
  }
  return value;
}

function serializeReviewSession(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function validateRequestedPort(port) {
  if (
    port !== null &&
    (!Number.isSafeInteger(port) || port < 0 || port > 65535)
  ) {
    throw new ConfigError('--port must be an integer from 0 to 65535');
  }
}
