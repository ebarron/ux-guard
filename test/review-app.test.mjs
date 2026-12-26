import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEFAULT_REVIEW_PATHS, saveReview, stageAuthoredDefinition } from '../lib/review-store.mjs';
import { startReviewServer } from '../lib/review-server.mjs';
import {
  completeReviewRerun,
  reviewRerunMarkerPath,
  startReviewRerun,
} from '../lib/review-rerun.mjs';
import { sha256 } from '../lib/run-contract.mjs';
import { parseYamlSubset } from '../lib/yaml.mjs';
import {
  applyUiPatternVisualManifest,
  createUiPatternCandidate,
  createUiPatternReviewPayloadCandidate,
  createUiPatternVisualManifest,
  emptyUiPatternReview,
  finalizeUiPatternReview,
  serializeUiPatternArtifact,
  uiPatternObservationSnapshot,
} from '../lib/ui-patterns.mjs';
import {
  DEFAULT_UI_PATTERN_PATHS,
  loadUiPatternReviewContext,
} from '../lib/ui-pattern-store.mjs';
import { semanticPatternId } from '../lib/semantic-ui-patterns.mjs';
import { evidenceReviewVariantGroups, groupEquivalentEvidence } from '../lib/review-app/evidence-groups.js';
import { EVIDENCE_PANEL, EVIDENCE_STYLES } from '../lib/ui-pattern-evidence-draft-server.mjs';
import { reviewAuditFixture, reviewRerunAuthorityFixture } from './review-audit-helpers.mjs';
import { CATALOG } from './helpers.mjs';
import { context, draft, freshReview, listFiles, prepared, reviewRepo } from './review-helpers.mjs';

const APP = fileURLToPath(new URL('../lib/review-app/', import.meta.url));
const VOID = new Set(['meta', 'link', 'input', 'br', 'img']);
const nodeFetch = globalThis.fetch;

function patternBadges(node) {
  return node.querySelectorAll('span').filter((span) => span.classList.contains('badge'));
}

function validPaintAttestation(rect) {
  return {
    kind: 'ux-guard-element-paint-attestation',
    version: 1,
    outcome: 'painted',
    reasonCodes: ['capture-stable', 'painted'],
    identityHash: 'a'.repeat(24),
    identityStable: true,
    geometryStable: true,
    geometry: {
      before: { ...rect },
      after: { ...rect },
      visible: { ...rect },
      viewport: { width: 1440, height: 900 },
      intersectionRatio: 1,
    },
    visibility: {
      checkVisibilitySupported: true,
      checkVisibilityResult: true,
      effectiveOpacity: 1,
      display: 'block',
      visibility: 'visible',
      contentVisibility: 'visible',
    },
    hitTest: { samples: 9, targetHits: 9 },
  };
}

test('review app bounds repeated checkpoint rendering while preserving expansion', () => {
  const asset = {
    id: 'one',
    sha256: `sha256:${'a'.repeat(64)}`,
    crop: { x: 1, y: 1, width: 10, height: 10 },
    paintAttestation: { identityHash: 'a'.repeat(24) },
    source: {
      elementFingerprint: 'same-node',
      checkpoint: 'initial',
      semanticPatternId: 'secondary-action',
      runtime: { state: { expanded: false, disabled: false } },
    },
  };
  const second = { ...asset, id: 'two', source: { ...asset.source, checkpoint: 'later' } };
  const expanded = { ...asset, id: 'expanded', source: {
    ...asset.source,
    runtime: { state: { disabled: false, expanded: true } },
  } };
  const otherFamily = { ...asset, id: 'other-family', source: { ...asset.source, semanticPatternId: 'primary-action' } };
  const otherImage = { ...asset, id: 'other-image', sha256: `sha256:${'b'.repeat(64)}` };
  const missingState = { ...asset, id: 'unknown-state', source: { ...asset.source, runtime: {} } };
  const inputs = [
    asset, second, expanded, otherFamily, otherImage, missingState,
    { ...asset, id: 'flagged' }, { ...asset, id: 'note' }, { ...asset, id: 'excluded' },
  ];
  const decision = ({ id }) => ({
    status: id === 'excluded' ? 'not-enough-evidence' : 'inherited',
    individual: id === 'note',
    flagged: id === 'flagged',
  });
  const groups = groupEquivalentEvidence(inputs, decision);
  assert.equal(groups.length, 8);
  assert.strictEqual(groups[0].representative, asset);
  assert.deepEqual(groups[0].occurrences, [asset, second]);
  assert.deepEqual(groups.flatMap(({ occurrences }) => occurrences), inputs);
  assert.equal(groupEquivalentEvidence(inputs, decision, { revealId: second.id }).length, 9);
});

test('Tabs review sections group by observed variant without merging proof or inventing a family', () => {
  const observation = {
    sha256: `sha256:${'a'.repeat(64)}`,
    crop: { x: 1, y: 1, width: 10, height: 10 },
    paintAttestation: { identityHash: 'a'.repeat(24) },
    source: {
      elementFingerprint: 'same-node',
      semanticPatternId: 'ui-pattern.semantic.tabs-navigation',
      runtime: { state: { selected: true } },
    },
  };
  const workspace = { key: 'workspace-tabs', label: 'Closable workspace tabs' };
  const section = { key: 'section-tabs', label: 'Fixed in-page section tabs' };
  const items = [
    { ...observation, id: 'one', reviewVariant: workspace },
    { ...observation, id: 'two', reviewVariant: section },
    { ...observation, id: 'later', reviewVariant: workspace, source: { ...observation.source, checkpoint: 'later' } },
  ];
  assert.deepEqual(groupEquivalentEvidence(items, () => ({ status: 'new' }))
    .map(({ occurrences }) => occurrences.map(({ id }) => id)), [['one', 'later'], ['two']]);
  const sections = evidenceReviewVariantGroups(items.map((checkpoint) => ({ checkpoint })));
  assert.deepEqual(sections.map(({ variant, checkpoints }) => [
    variant.label, checkpoints.map(({ checkpoint }) => checkpoint.id),
  ]), [['Closable workspace tabs', ['one', 'later']], ['Fixed in-page section tabs', ['two']]]);
});

test('Repeated row disclosures retain each target and do not collapse different states, styles or decisions', () => {
  const observation = (id, y, overrides = {}) => ({
    id, sha256: `sha256:${'a'.repeat(64)}`,
    crop: { x: 1, y, width: 10, height: 10 },
    paintAttestation: { identityHash: id, semanticFacts: { interactionStable: true } },
    source: {
      elementFingerprint: id,
      checkpoint: 'initial',
      semanticPatternId: 'ui-pattern.semantic.inline-action',
      runtime: { state: { expanded: false } },
    },
    reviewVariant: { key: 'inline-disclosure', label: 'Expand/collapse' },
    reviewDisclosure: { state: 'Collapsed', targetId: id, repeatKey: 'same captured row template' },
    ...overrides,
  });
  const rows = [
    observation('case-one', 1),
    observation('case-two', 11),
    observation('case-three', 21),
    observation('expanded', 31, { reviewDisclosure: { state: 'Expanded', targetId: 'case-one' } }),
    observation('other-style', 41, {
      reviewDisclosure: { state: 'Collapsed', targetId: 'case-four', repeatKey: 'different markup' },
    }),
    observation('other-image', 51, { sha256: `sha256:${'b'.repeat(64)}` }),
    observation('flagged', 61),
    observation('conflict', 71),
  ];
  const decision = ({ id }) => ({
    status: id === 'conflict' ? 'conflict' : 'inherited',
    individual: id === 'case-three', flagged: id === 'flagged',
  });
  const before = structuredClone(rows);
  const groups = groupEquivalentEvidence(rows, decision);
  assert.deepEqual(groups.map(({ occurrences }) => occurrences.map(({ id }) => id)), [
    ['case-one', 'case-two'], ['case-three'], ['expanded'], ['other-style'], ['other-image'], ['flagged'], ['conflict'],
  ]);
  assert.deepEqual(groups.flatMap(({ occurrences }) => occurrences), before);
  assert.deepEqual(rows, before);
  assert.equal(groupEquivalentEvidence(rows, decision, { revealId: 'case-two' }).length, rows.length);
});

// A deliberately small DOM: enough of the standard API for the review app to
// run unmodified, so labels, references, and keyboard behavior can be checked
// without a browser dependency.
class FakeNode {
  constructor(document) {
    this.ownerDocument = document;
    this.parentNode = null;
    this.childNodes = [];
  }
  // Failed assertions print nodes; the default inspection walks the whole
  // cyclic tree and effectively hangs.
  [Symbol.for('nodejs.util.inspect.custom')]() {
    if (!(this instanceof FakeElement)) return `#text ${JSON.stringify(this.textContent.slice(0, 40))}`;
    const key = this.getAttribute('data-focus-key');
    return `<${this.tagName.toLowerCase()}${this.id ? `#${this.id}` : ''}${key ? ` data-focus-key="${key}"` : ''}>`;
  }
  get textContent() {
    return this.childNodes.map((child) => child.textContent).join('');
  }
  set textContent(value) {
    this.replaceChildren(String(value));
  }
  append(...nodes) {
    for (const node of nodes) {
      const child = node instanceof FakeNode ? node : new FakeText(this.ownerDocument, String(node));
      child.parentNode?.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
    }
  }
  removeChild(child) {
    this.childNodes = this.childNodes.filter((node) => node !== child);
    child.parentNode = null;
  }
  insertBefore(child, reference) {
    if (child === reference) return;
    child.parentNode?.removeChild(child);
    const index = reference ? this.childNodes.indexOf(reference) : this.childNodes.length;
    assert.ok(index >= 0);
    child.parentNode = this;
    this.childNodes.splice(index, 0, child);
  }
  get children() {
    return this.childNodes.filter(child => child instanceof FakeElement);
  }
  get childElementCount() {
    return this.children.length;
  }
  replaceChildren(...nodes) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    this.append(...nodes);
  }
  contains(node) {
    for (let current = node; current; current = current.parentNode) if (current === this) return true;
    return false;
  }
  *elements() {
    for (const child of this.childNodes) {
      if (child instanceof FakeElement) {
        yield child;
        yield* child.elements();
      }
    }
  }
  querySelectorAll(selector) {
    const match = compile(selector);
    return [...this.elements()].filter(match);
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

class FakeText extends FakeNode {
  constructor(document, text) {
    super(document);
    this.text = text;
  }
  get textContent() {
    return this.text;
  }
}

class FakeElement extends FakeNode {
  constructor(document, tagName) {
    super(document);
    this.tagName = tagName.toUpperCase();
    this.attributes = new Map();
    this.listeners = new Map();
    this.value = '';
    this.checked = false;
    this.selectionStart = 0;
    this.selectionEnd = 0;
    this.scrollTop = 0;
    const element = this;
    this.dataset = new Proxy(
      {},
      {
        get: (_, key) => element.getAttribute(`data-${String(key).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`) ?? undefined,
      },
    );
    this.classList = {
      add: (...names) => (element.className = [...new Set([...element.className.split(' ').filter(Boolean), ...names])].join(' ')),
      contains: (name) => element.className.split(' ').includes(name),
    };
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'value') this.value = String(value);
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  hasAttribute(name) {
    return this.attributes.has(name);
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  get content() {
    return this.tagName === 'TEMPLATE' ? this : undefined;
  }
  cloneNode(deep) {
    const clone = new FakeElement(this.ownerDocument, this.tagName);
    for (const [name, value] of this.attributes) clone.setAttribute(name, value);
    if (deep) clone.append(...this.childNodes.map((child) =>
      child instanceof FakeElement ? child.cloneNode(true) : child.textContent,
    ));
    return clone;
  }
  get id() {
    return this.getAttribute('id') ?? '';
  }
  set id(value) {
    this.setAttribute('id', value);
  }
  get className() {
    return this.getAttribute('class') ?? '';
  }
  set className(value) {
    this.setAttribute('class', value);
  }
  get hidden() {
    return this.hasAttribute('hidden');
  }
  set hidden(value) {
    if (value) this.setAttribute('hidden', '');
    else this.removeAttribute('hidden');
  }
  get open() {
    return this.hasAttribute('open');
  }
  set open(value) {
    if (this.open === value) return;
    if (value) this.setAttribute('open', '');
    else this.removeAttribute('open');
    this.dispatchEvent(makeEvent('toggle'));
  }
  showModal() { this.open = true; }
  close() {
    this.open = false;
    this.dispatchEvent(makeEvent('close'));
  }
  get disabled() {
    return this.hasAttribute('disabled');
  }
  set disabled(value) {
    if (value) this.setAttribute('disabled', '');
    else this.removeAttribute('disabled');
  }
  get tabIndex() {
    return Number(this.getAttribute('tabindex') ?? (['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'A'].includes(this.tagName) ? 0 : -1));
  }
  set tabIndex(value) {
    this.setAttribute('tabindex', String(value));
  }
  get selectedOptions() {
    return this.querySelectorAll('option').filter((option) => option.value === this.value);
  }
  setSelectionRange(start, end) {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
  focus() {
    this.ownerDocument.activeElement = this;
  }
  scrollIntoView() {
    this.scrolledIntoView = true;
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  click() {
    this.dispatchEvent(makeEvent('click'));
  }
  dispatchEvent(event) {
    event.target ??= this;
    for (let current = this; current; current = current.parentNode ?? (current === this.ownerDocument.documentElement ? this.ownerDocument : null)) {
      for (const listener of current.listeners?.get(event.type) ?? []) {
        event.currentTarget = current;
        listener(event);
      }
      if (current === this.ownerDocument) break;
    }
    return !event.defaultPrevented;
  }
}

function makeEvent(type, init = {}) {
  return {
    type,
    target: null,
    currentTarget: null,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    ...init,
  };
}

function compile(selector) {
  if (/^#[\w-]+$/.test(selector)) return element => element.id === selector.slice(1);
  const parsed = /^([a-z]+)?((?:\[[^\]]+\])*)$/i.exec(selector.trim());
  if (!parsed) throw new Error(`unsupported selector ${selector}`);
  const tag = parsed[1]?.toUpperCase();
  const tests = [...parsed[2].matchAll(/\[([a-z-]+)(?:="((?:\\.|[^"\\])*)")?\]/gi)].map(([, name, value]) => [
    name,
    value === undefined ? undefined : value.replace(/\\(.)/g, '$1'),
  ]);
  return (element) =>
    (!tag || element.tagName === tag) &&
    tests.every(([name, value]) => (value === undefined ? element.hasAttribute(name) : element.getAttribute(name) === value));
}

function createDocument(html) {
  const document = {
    listeners: new Map(),
    activeElement: null,
    createElement: (tag) => new FakeElement(document, tag),
    addEventListener(type, listener) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(listener);
    },
    getElementById(id) {
      return [...this.documentElement.elements()].find((element) => element.id === id) ?? null;
    },
    querySelector(selector) {
      return this.documentElement.querySelector(selector);
    },
    querySelectorAll(selector) {
      return this.documentElement.querySelectorAll(selector);
    },
  };
  const root = new FakeElement(document, 'html');
  document.documentElement = root;
  const stack = [root];
  const source = html.replace(/<!doctype[^>]*>/i, '').replace(/<script[\s\S]*?<\/script>/gi, '');
  for (const [, closing, tag, attrs, text] of source.matchAll(/<(\/)?([a-z][a-z0-9]*)([^>]*)>|([^<]+)/gi)) {
    const parent = stack.at(-1);
    if (text !== undefined) {
      if (text.trim()) parent.append(text.replace(/\s+/g, ' '));
      continue;
    }
    if (closing) {
      stack.pop();
      continue;
    }
    if (tag === 'html') {
      for (const [, name, value] of attrs.matchAll(/([a-z-]+)(?:="([^"]*)")?/gi)) root.setAttribute(name, value ?? '');
      continue;
    }
    const element = new FakeElement(document, tag);
    for (const [, name, value] of attrs.matchAll(/([a-z-]+)(?:="([^"]*)")?/gi)) element.setAttribute(name, value ?? '');
    parent.append(element);
    if (!VOID.has(tag)) stack.push(element);
  }
  document.body = root.querySelector('body');
  document.activeElement = document.body;
  return document;
}

let runs = 0;

async function loadApp(
  t,
  {
    root = prepared(reviewRepo()).root,
    timers = { setTimeout, clearTimeout },
    wrapFetch = (request) => request,
    audit = null,
    rerunAuthority = audit && reviewRerunAuthorityFixture,
    initialRoute = '',
    initialFragment = null,
    existingServer = null,
    storage = new Map(),
    waitForInitialRender = true,
    performance = undefined,
  } = {},
) {
  const reviewContext = (await import('./review-helpers.mjs')).context(root);
  reviewContext.uiPatterns = loadUiPatternReviewContext(root);
  const server = existingServer ?? await startReviewServer(reviewContext, { audit, rerunAuthority });
  const document = createDocument(readFileSync(join(APP, 'index.html'), 'utf8'));
  const windowListeners = new Map();
  const confirmCalls = [];
  const clipboard = { denied: false, writes: [] };
  const intervals = [];
  let reloads = 0;
  const request = (path, init) => nodeFetch(`${server.origin}${path}`, init);
  const initialHash = initialFragment ?? `#token=${server.token}${initialRoute}`;
  const historyEntries = [initialHash];
  let historyIndex = 0;
  const applyHistoryPath = (path) => {
    window.location.hash = path.includes('#')
      ? path.slice(path.indexOf('#'))
      : '';
  };
  const window = {
    performance,
    location: {
      hash: initialHash,
      pathname: '/',
      reload: () => {
        reloads += 1;
      },
    },
    history: {
      replaceState: (_, __, path) => {
        applyHistoryPath(path);
        historyEntries[historyIndex] = window.location.hash;
      },
      pushState: (_, __, path) => {
        applyHistoryPath(path);
        historyEntries.splice(historyIndex + 1);
        historyEntries.push(window.location.hash);
        historyIndex = historyEntries.length - 1;
      },
      back: () => {
        if (historyIndex === 0) return;
        historyIndex -= 1;
        window.location.hash = historyEntries[historyIndex];
        window.dispatchEvent(makeEvent('popstate'));
      },
      forward: () => {
        if (historyIndex >= historyEntries.length - 1) return;
        historyIndex += 1;
        window.location.hash = historyEntries[historyIndex];
        window.dispatchEvent(makeEvent('popstate'));
      },
    },
    sessionStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
    },
    setTimeout: (...args) => timers.setTimeout(...args),
    clearTimeout: (handle) => timers.clearTimeout(handle),
    setInterval: (callback, delay) => {
      const handle = { callback, delay, cleared: false };
      intervals.push(handle);
      return handle;
    },
    clearInterval: (handle) => {
      if (handle) handle.cleared = true;
    },
    requestAnimationFrame: (callback) => callback(),
    confirm: (message) => {
      confirmCalls.push(message);
      return true;
    },
    addEventListener(type, listener) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(listener);
    },
    dispatchEvent(event) {
      for (const listener of windowListeners.get(event.type) ?? []) listener(event);
      return !event.defaultPrevented;
    },
  };
  const saved = {};
  const globals = {
    document,
    window,
    Node: FakeNode,
    CSS: { escape: (value) => String(value).replace(/["\\]/g, '\\$&') },
    fetch: wrapFetch(request),
    navigator: {
      clipboard: {
        writeText: async (text) => {
          if (clipboard.denied) throw new Error('clipboard denied');
          clipboard.writes.push(String(text));
        },
      },
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    saved[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  t.after(async () => {
    window.dispatchEvent(makeEvent('pagehide'));
    for (const [key, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
    if (!existingServer) await server.close();
  });
  runs += 1;
  await import(`${pathToFileURL(join(APP, 'app.js')).href}?run=${runs}`);
  if (waitForInitialRender) {
    await until(
      () => !document.getElementById('main').hidden || !document.getElementById('review-load-failure').hidden,
      'the first render',
    );
    assert.equal(document.getElementById('review-load-failure').hidden, true,
      document.getElementById('review-load-error').textContent);
    assert.equal(document.getElementById('error').hidden, true, document.getElementById('error').textContent);
  }
  return {
    document,
    window,
    server,
    root,
    storage,
    confirmCalls,
    clipboard,
    intervals,
    get reloads() {
      return reloads;
    },
  };
}

async function until(condition, message = 'condition') {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`timed out waiting for ${message}`);
}

function controlledTimers() {
  const handles = [];
  return {
    setTimeout(callback, delay) {
      const handle = { callback, delay, cleared: false };
      handles.push(handle);
      return handle;
    },
    clearTimeout(handle) {
      if (handle) handle.cleared = true;
    },
    pending(delay) {
      const handle = handles.findLast((candidate) => candidate.delay === delay && !candidate.cleared);
      assert.ok(handle, `expected a pending ${delay} ms timer`);
      return handle;
    },
    run(handle) {
      handle.cleared = true;
      return handle.callback();
    },
  };
}

function key(target, name, extra = {}) {
  const event = makeEvent('keydown', { key: name, ...extra });
  target.dispatchEvent(event);
  return event;
}

function showUseCases(document, view) {
  const filter = document.getElementById('use-case-status');
  filter.value = view;
  filter.dispatchEvent(makeEvent('change'));
}

function useCaseCard(document, id) {
  return document.querySelector(`button[data-focus-key="use-case:${id}"]`);
}

test('review startup shows static loading feedback and can retry a failed state request', async (t) => {
  const shell = createDocument(readFileSync(join(APP, 'index.html'), 'utf8'));
  assert.match(shell.getElementById('review-loading').textContent, /Loading review data/);
  assert.equal(shell.getElementById('review-loading').getAttribute('role'), 'status');
  assert.equal(shell.getElementById('main').getAttribute('aria-busy'), 'true');
  assert.equal(shell.getElementById('review-navigation').hidden, true);

  let releaseFirstAttempt;
  const firstAttempt = new Promise((resolve) => { releaseFirstAttempt = resolve; });
  let stateRequests = 0;
  const measurements = [];
  const { document } = await loadApp(t, {
    waitForInitialRender: false,
    performance: {
      now: () => 123,
      measure: (name, { start }) => measurements.push({ name, start }),
    },
    wrapFetch: (request) => async (path, init) => {
      if (path === '/api/state' && ++stateRequests === 1) {
        await firstAttempt;
        return new Response(JSON.stringify({ error: 'Transient failure' }), { status: 503 });
      }
      return request(path, init);
    },
  });
  const loading = document.getElementById('review-loading');
  const failure = document.getElementById('review-load-failure');
  const retry = document.getElementById('review-load-retry');
  const main = document.getElementById('main');
  assert.equal(stateRequests, 1);
  assert.equal(loading.hidden, false);
  assert.equal(failure.hidden, true);
  assert.equal(document.getElementById('save').disabled, true);
  releaseFirstAttempt();
  await until(() => !failure.hidden, 'the startup failure');
  assert.equal(loading.hidden, true);
  assert.equal(main.hidden, true);
  assert.match(document.getElementById('review-load-error').textContent, /Transient failure/);
  assert.equal(retry.hidden, false);
  assert.deepEqual(measurements, []);

  retry.click();
  retry.click();
  assert.equal(loading.hidden, false);
  assert.equal(failure.hidden, true);
  await until(() => !main.hidden, 'the retried review');
  assert.equal(stateRequests, 2);
  assert.equal(document.getElementById('review-startup').hidden, true);
  assert.equal(document.getElementById('review-navigation').hidden, false);
  assert.equal(main.getAttribute('aria-busy'), null);
  assert.deepEqual(measurements, [{ name: 'ux-guard:review-usable', start: 0 }]);
});

test('private Review links recover a blocked Audit route and keep credentials out of navigation', async (t) => {
  const root = prepared(reviewRepo()).root;
  const ctx = context(root);
  saveReview(ctx, freshReview(ctx));
  ctx.uiPatterns = loadUiPatternReviewContext(root);
  const server = await startReviewServer(ctx, {
    audit: () => reviewAuditFixture(ctx),
    rerunAuthority: reviewRerunAuthorityFixture,
  });
  t.after(() => server.close());
  const route = 'tab=audit&audit-area=overview';
  const privateFragment = `#token=${server.token}&tab=audit`;
  const tokenKey = 'ux-guard-review-token';
  const storage = new Map();
  const load = (subtest, initialFragment, options = {}) =>
    loadApp(subtest, { root, existingServer: server, initialFragment, storage, ...options });

  await t.test('a tokenless URL in a fresh tab is blocked; a private fragment in that tab requests a reload', async (st) => {
    const app = await load(st, `#${route}`, { waitForInitialRender: false });
    assert.match(app.document.getElementById('review-load-error').textContent, /needs its session link/);
    assert.equal(app.document.getElementById('main').hidden, true);
    app.window.location.hash = privateFragment;
    app.window.dispatchEvent(makeEvent('popstate'));
    app.window.dispatchEvent(makeEvent('hashchange'));
    assert.equal(app.reloads, 1);
    assert.ok(app.window.location.hash.startsWith('#token='), 'reload retains the credential for bootstrap');
  });

  await t.test('bootstrap scrubs the link; Audit area navigation and history do not lose the tab credential', async (st) => {
    const app = await load(st, privateFragment);
    const { document, window } = app;
    await until(() => document.getElementById('audit-area-tab-overview'), 'the saved Audit overview');
    assert.equal(window.location.hash, `#${route}`);
    assert.ok(storage.has(tokenKey));
    document.getElementById('audit-area-tab-use-cases').click();
    assert.equal(window.location.hash, '#tab=audit&audit-area=use-cases');
    window.history.back();
    assert.equal(window.location.hash, `#${route}`);
    window.location.hash = privateFragment;
    window.dispatchEvent(makeEvent('popstate'));
    window.dispatchEvent(makeEvent('hashchange'));
    assert.equal(window.location.hash, `#${route}`);
    assert.equal(app.reloads, 0);
  });

  await t.test('a same-tab reload of the scrubbed URL authenticates from that tab’s storage', async (st) => {
    const { document, window } = await load(st, `#${route}`);
    assert.equal(document.getElementById('tab-audit').getAttribute('aria-selected'), 'true');
    assert.equal(window.location.hash, `#${route}`);
  });

  const invalidSessions = [
    ['explicit malformed link', `#token=not-a-token&${route}`, storage],
    ['explicit stale link', `#token=${'0'.repeat(64)}&${route}`, storage],
    ['stale tab credential', `#${route}`, new Map([[tokenKey, '0'.repeat(64)]])],
  ];
  for (const [label, hash, prior] of invalidSessions) {
    await t.test(`a rejected ${label} cannot silently reuse a stored credential`, async (st) => {
      const priorStorage = new Map(prior);
      const app = await load(st, hash, {
        storage: priorStorage, waitForInitialRender: false,
      });
      await until(() => !app.document.getElementById('review-load-failure').hidden, 'the rejected session link');
      assert.match(app.document.getElementById('review-load-error').textContent, /needs its session link/);
      assert.equal(app.document.getElementById('review-load-retry').hidden, true);
      assert.equal(app.document.getElementById('main').hidden, true);
      assert.equal(app.window.location.hash, `#${route}`);
      assert.equal(priorStorage.has(tokenKey), false);
    });
  }
});

function auditLabels(document) {
  const problems = [];
  for (const panel of document.querySelectorAll('section[role="tabpanel"]')) {
    const stray = /\bnull\b|\bundefined\b|\[object /.exec(panel.textContent);
    if (stray) problems.push(`${panel.id} renders a placeholder as text: ${stray[0]}`);
  }
  const all = [...document.documentElement.elements()];
  const ids = new Map();
  for (const element of all) {
    if (!element.id) continue;
    if (ids.has(element.id)) problems.push(`duplicate id ${element.id}`);
    ids.set(element.id, element);
  }
  const labelled = new Set(all.filter((element) => element.tagName === 'LABEL').map((label) => label.getAttribute('for')));
  for (const element of all) {
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(element.tagName)) {
      const named = element.getAttribute('aria-label') || element.getAttribute('aria-labelledby') || labelled.has(element.id);
      if (!named) problems.push(`${element.tagName.toLowerCase()}#${element.id || '?'} has no label`);
    }
    if (element.tagName === 'BUTTON' && !(element.textContent.trim() || element.getAttribute('aria-label'))) {
      problems.push('button without an accessible name');
    }
    if (element.tagName === 'PRE' && element.getAttribute('tabindex') === '0' && !element.getAttribute('aria-label')) {
      problems.push('focusable pre without a label');
    }
    for (const attribute of ['aria-describedby', 'aria-labelledby', 'aria-controls']) {
      for (const reference of (element.getAttribute(attribute) ?? '').split(/\s+/).filter(Boolean)) {
        if (!ids.has(reference)) problems.push(`${attribute}="${reference}" does not resolve`);
      }
    }
    if (element.tagName === 'LABEL' && element.getAttribute('for') && !ids.has(element.getAttribute('for'))) {
      problems.push(`label for="${element.getAttribute('for')}" does not resolve`);
    }
  }
  return problems;
}

test('the review page has landmarks, a skip link, live regions, and a labelled tab pattern', () => {
  const document = createDocument(readFileSync(join(APP, 'index.html'), 'utf8'));
  assert.equal(document.documentElement.getAttribute('lang'), 'en');
  const skip = document.querySelector('a[href]');
  assert.equal(skip.getAttribute('href'), '#main');
  assert.equal(document.getElementById('main').tagName, 'MAIN');
  assert.ok(document.querySelector('header'));
  assert.ok(document.querySelector('nav[aria-label]'));
  assert.equal(document.getElementById('status').getAttribute('role'), 'status');
  assert.equal(document.getElementById('status').getAttribute('aria-live'), 'polite');
  assert.equal(document.getElementById('save-confirmation').getAttribute('role'), 'status');
  assert.equal(document.getElementById('save-confirmation').getAttribute('aria-live'), 'polite');
  assert.equal(document.getElementById('error').getAttribute('role'), 'alert');
  assert.match(document.getElementById('save').getAttribute('aria-keyshortcuts'), /Control\+S/);
  assert.equal(document.getElementById('save').textContent, 'Save use-case review');
  assert.equal(
    document.querySelectorAll('button[id="save"]').length,
    1,
    'the persistent header owns the only save button',
  );
  assert.equal(document.getElementById('save-issues').getAttribute('role'), 'alert');
  const tabs = document.querySelectorAll('button[role="tab"]');
  assert.equal(tabs.length, 7);
  assert.equal(document.getElementById('tab-evidence').hasAttribute('hidden'), true);
  for (const tab of tabs) {
    const panel = document.getElementById(tab.getAttribute('aria-controls'));
    assert.equal(panel.getAttribute('role'), 'tabpanel');
    assert.equal(panel.getAttribute('aria-labelledby'), tab.id);
  }
  assert.deepEqual(
    tabs.map((tab) => tab.tabIndex),
    [0, -1, -1, -1, -1, -1, -1],
  );
  assert.deepEqual(auditLabels(document), []);
});

test('every rendered control is labelled and every reference resolves across views', async (t) => {
  const { document } = await loadApp(t);
  assert.deepEqual(auditLabels(document), [], 'initial render');
  const buildDetails = document.getElementById('build-details');
  assert.equal(buildDetails.hasAttribute('open'), false);
  assert.match(
    buildDetails.getAttribute('data-build-fingerprint'),
    /^sha256:[a-f0-9]{64}$/,
  );
  assert.match(
    document.getElementById('build-details-content').textContent,
    /Immutable mode · process \d+ · \d+ source filesServed fingerprint sha256:/,
  );
  assert.match(
    document.getElementById('panel-summary').textContent,
    /Use-case reviewNeeds review \(3\)Approved \(1\)Closed \(0\)/,
  );
  assert.equal(document.getElementById('decision-approve').disabled, false, 'a complete proposal supports direct approval');
  assert.equal(document.querySelector('label[for="decision-pending"]').textContent, 'Keep as candidate');
  assert.match(useCaseCard(document, 'review-dashboard').textContent, /Decide on candidate/);
  assert.equal(document.querySelector('label[for="decision-approve"]').textContent, 'Approve this use case');
  assert.equal(document.getElementById('decision-revise'), null, 'complete proposals expose one approval choice');
  const items = document.getElementById('panel-use-cases').querySelectorAll('button[data-list-item]');
  assert.ok(items.length >= 3);
  for (const index of items.keys()) {
    document.getElementById('panel-use-cases').querySelectorAll('button[data-list-item]')[index].click();
    assert.deepEqual(auditLabels(document), [], `use case ${index}`);
  }
  document
    .getElementById('panel-use-cases')
    .querySelectorAll('button[data-list-item]')
    .find((button) => /Review the dashboard/.test(button.textContent))
    .click();
  assert.equal(document.getElementById('field-title').hasAttribute('readonly'), false, 'undecided proposals are editable');
  assert.equal(document.getElementById('decision-approve').disabled, false);
  assert.equal(document.querySelector('label[for="field-owner"]'), null);
  assert.equal(
    document.querySelector('label[for="field-rationale"]').textContent,
    'Rationale',
  );
  assert.match(
    document.getElementById('field-rationale-help').textContent,
    /Do not restate the Goal or Customer Outcomes/,
  );
  assert.ok(
    document
      .getElementById('field-rationale')
      .getAttribute('aria-describedby')
      .includes('field-rationale-help'),
  );
  assert.match(
    document.getElementById('panel-use-cases').textContent,
    /Assessment evidence and diagnostics.*non-authoritative discovery observations/i,
  );
  assert.doesNotMatch(
    document.getElementById('panel-use-cases').textContent,
    /Why it was proposed/,
  );
  assert.equal(document.querySelector('label[for="field-starts"]').textContent, 'Entry points (optional)');
  assert.match(
    document.getElementById('field-starts-help').textContent,
    /Leave blank when the implementation binding is not known yet/,
  );
  assert.deepEqual(auditLabels(document), [], 'revise form');
  const subjects = document.getElementById('panel-coverage').querySelectorAll('button[data-list-item]');
  assert.ok(subjects.length >= 5);
  for (const index of subjects.keys()) {
    document.getElementById('panel-coverage').querySelectorAll('button[data-list-item]')[index].click();
    assert.deepEqual(auditLabels(document), [], `subject ${index}`);
  }
  assert.match(document.getElementById('panel-summary').textContent, /unresolved decision/);
  assert.match(document.getElementById('panel-preview').textContent, /Run the activation command/);
});

test('UI patterns support deep-link detail, decision save feedback, and isolated persistence', async (t) => {
  const root = prepared(reviewRepo()).root;
  const useCaseContext = context(root);
  const approvedUseCaseReview = freshReview(useCaseContext);
  approvedUseCaseReview.proposals['review-dashboard'] = {
    action: 'approve',
  };
  saveReview(useCaseContext, approvedUseCaseReview);
  let candidate = createUiPatternCandidate({
    scan: {
      files: ['src/App.tsx'],
      componentUsages: [
        {
          component: 'Button',
          props: { size: 'sm', variant: 'filled' },
          file: 'src/App.tsx',
          line: 12,
          column: 5,
        },
      ],
      occurrences: [
        {
          rule: 'inline-style',
          file: 'src/App.tsx',
          line: 20,
          column: 7,
        },
      ],
    },
    config: { patterns: { components: { module: '@generic/ui' } } },
    baseline: {
      debt: {
        'inline-style': { 'src/App.tsx': 1 },
        'px-literal': {},
        'raw-button': {},
        'icon-library': {},
        'hard-coded-color': {},
      },
    },
    source: { test: true },
  });
  let buttonPattern = candidate.patterns.find(
    ({ category }) => category === 'controls-components',
  );
  const manifest = createUiPatternVisualManifest({
    source: { producer: 'review-app-test' },
    patterns: [
      {
        patternId: buttonPattern.id,
        status: 'partial',
        reason: null,
        contextReason: 'Context was not captured in this fixture.',
        assets: [
          {
            id: 'button-normal',
            kind: 'specimen',
            path: 'evidence/button-normal.png',
            sha256: `sha256:${'a'.repeat(64)}`,
            mediaType: 'image/png',
            width: 320,
            height: 180,
            alt: 'Small filled Button in its normal state.',
            state: 'normal',
            variantLabel: 'Button small filled',
            source: { theme: 'product' },
          },
          {
            id: 'button-focus',
            kind: 'specimen',
            path: 'evidence/button-focus.png',
            sha256: `sha256:${'b'.repeat(64)}`,
            mediaType: 'image/png',
            width: 320,
            height: 180,
            alt: 'Small filled Button with keyboard focus.',
            state: 'keyboard-focus',
            variantLabel: 'Button small filled',
            source: { theme: 'product' },
          },
          {
            id: 'button-dashboard-context',
            kind: 'context',
            evidenceMode: 'element-observation',
            path: 'evidence/button-dashboard-context.png',
            sha256: `sha256:${'d'.repeat(64)}`,
            mediaType: 'image/png',
            width: 120,
            height: 36,
            alt: 'Button observed in the approved dashboard journey.',
            state: 'journey-visible',
            variantLabel: 'Dashboard Button',
            source: {
              type: 'executed-browser-journey-context',
              interfaceId: 'browser-ui',
              useCaseId: 'review-dashboard',
              journeyId: 'review-dashboard-default',
              variantId: 'default',
              executionStatus: 'successful',
              route: '/dashboard',
              checkpoint: 'dashboard-ready',
              elementFingerprint: '1'.repeat(24),
              semanticReason: 'Filled Button is the primary journey action.',
              runtime: {
                component: 'Button',
                accessibility: { text: 'Review' },
              },
            },
            crop: { x: 4, y: 3, width: 48, height: 24 },
            focusRect: { x: 4, y: 5, width: 18, height: 18 },
            paintAttestation: {
              ...validPaintAttestation({
                x: 4,
                y: 3,
                width: 48,
                height: 24,
              }),
              focusRect: { x: 4, y: 5, width: 18, height: 18 },
            },
          },
          ...[
            [
              'vertical-divider-context',
              'Divider',
              { x: 60, y: 4, width: 2, height: 61 },
              '4',
            ],
            [
              'horizontal-divider-context',
              'Divider',
              { x: 10, y: 50, width: 100, height: 2 },
              '5',
            ],
            [
              'small-icon-context',
              'ActionIcon',
              { x: 50, y: 20, width: 16, height: 16 },
              '6',
            ],
          ].map(([id, component, crop, fingerprint]) => ({
            id,
            kind: 'context',
            evidenceMode: 'element-observation',
            path: 'evidence/tiny-dashboard-context.png',
            sha256: `sha256:${'e'.repeat(64)}`,
            mediaType: 'image/png',
            width: 120,
            height: 72,
            alt: `${component} tiny runtime evidence.`,
            state: 'journey-visible',
            variantLabel: `${component} tiny element`,
            crop,
            paintAttestation: validPaintAttestation(crop),
            source: {
              type: 'executed-browser-journey-context',
              interfaceId: 'browser-ui',
              useCaseId: 'review-dashboard',
              journeyId: 'review-dashboard-default',
              variantId: 'default',
              executionStatus: 'successful',
              route: '/dashboard',
              checkpoint: 'dashboard-ready',
              elementFingerprint: fingerprint.repeat(24),
              semanticReason:
                `${component} runtime semantics are visible.`,
              runtime: {
                component,
                accessibility: {
                  text:
                    component === 'ActionIcon' ? 'Open details' : null,
                },
              },
            },
          })),
          {
            id: 'mostly-occluded-alert-context',
            kind: 'context',
            evidenceMode: 'element-observation',
            path: 'evidence/mostly-occluded-alert-context.png',
            sha256: `sha256:${'7'.repeat(64)}`,
            mediaType: 'image/png',
            width: 120,
            height: 72,
            alt: 'Alert mostly covered by a sticky modal header.',
            state: 'journey-visible',
            variantLabel: 'Alert mostly occluded',
            crop: { x: 4, y: 3, width: 100, height: 60 },
            paintAttestation: {
              ...validPaintAttestation({
                x: 4,
                y: 3,
                width: 100,
                height: 60,
              }),
              hitTest: { samples: 9, targetHits: 3 },
            },
            source: {
              type: 'executed-browser-journey-context',
              interfaceId: 'browser-ui',
              useCaseId: 'review-dashboard',
              journeyId: 'review-dashboard-default',
              variantId: 'default',
              executionStatus: 'successful',
              route: '/dashboard',
              checkpoint: 'sticky-header',
              elementFingerprint: '7'.repeat(24),
              semanticReason: 'Alert runtime semantics are recorded.',
              runtime: {
                component: 'Alert',
                accessibility: { text: 'Only the tail is visible.' },
              },
            },
          },
          ...[
            ['table-dashboard-context', 'Table', 'd'],
            ['alert-dashboard-context', 'Alert', 'd'],
            ['card-dashboard-context', 'Card', '9'],
          ].map(([id, component, hash]) => ({
            id,
            kind: 'context',
            ...(component === 'Card'
              ? {}
              : { evidenceMode: 'element-observation' }),
            path: `evidence/${id}.png`,
            sha256: `sha256:${hash.repeat(64)}`,
            mediaType: 'image/png',
            width: 120,
            height: 36,
            alt: `${component} observed in the approved dashboard journey.`,
            state: 'journey-visible',
            variantLabel: `${component} dashboard context`,
            source: {
              type: 'executed-browser-journey-context',
              interfaceId: 'browser-ui',
              useCaseId: 'review-dashboard',
              journeyId: 'review-dashboard-default',
              variantId: 'default',
              executionStatus: 'successful',
              route: '/dashboard',
              checkpoint:
                component === 'Card' ? 'dashboard-complete' : 'dashboard-ready',
              ...(component === 'Card'
                ? {}
                : {
                    elementFingerprint:
                      (component === 'Table' ? '2' : '3').repeat(24),
                    semanticReason: `${component} runtime semantics are visible.`,
                  }),
              runtime: {
                component,
                accessibility: { text: `${component} evidence` },
              },
            },
            ...(component === 'Card'
              ? {}
              : {
                  crop: { x: 8, y: 4, width: 56, height: 26 },
                  ...(component === 'Table'
                    ? {
                        focusRect: {
                          x: 40,
                          y: 8,
                          width: 16,
                          height: 16,
                        },
                      }
                    : {}),
                  paintAttestation: {
                    ...validPaintAttestation({
                      x: 8,
                      y: 4,
                      width: 56,
                      height: 26,
                    }),
                    ...(component === 'Table'
                      ? {
                          focusRect: {
                            x: 40,
                            y: 8,
                            width: 16,
                            height: 16,
                          },
                        }
                      : {}),
                  },
                }),
          })),
        ],
      },
    ],
  });
  candidate = applyUiPatternVisualManifest(candidate, manifest, {
    path: 'evidence/manifest.json',
    sha256: `sha256:${'c'.repeat(64)}`,
  });
  buttonPattern = candidate.patterns.find(
    ({ category }) => category === 'controls-components',
  );
  const review = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    candidate.canonicalHash,
  );
  mkdirSync(join(root, 'ux-guard'), { recursive: true });
  writeFileSync(
    join(root, DEFAULT_UI_PATTERN_PATHS.candidate),
    serializeUiPatternArtifact(candidate),
  );
  writeFileSync(
    join(root, DEFAULT_UI_PATTERN_PATHS.review),
    serializeUiPatternArtifact(review),
  );
  const useCaseReviewPath = join(root, DEFAULT_REVIEW_PATHS.review);
  const useCaseReviewBefore = readFileSync(useCaseReviewPath, 'utf8');
  const { document, server, window } = await loadApp(t, {
    root,
    initialRoute:
      `&tab=ui-patterns&pattern=${encodeURIComponent(buttonPattern.id)}`,
  });
  const panel = document.getElementById('panel-ui-patterns');
  assert.equal(document.getElementById('save').textContent, 'Save pattern review');
  assert.equal(document.getElementById('save').disabled, true);
  assert.equal(document.getElementById('save-pattern-review'), null);
  assert.match(
    document.getElementById('save-state').textContent,
    /Pattern review.*saved|Pattern review not saved/i,
  );
  assert.match(panel.textContent, /UI patterns/);
  assert.match(panel.textContent, /Atomic-control coverage \(advisory only\)/);
  assert.match(panel.textContent, /These inputs do not establish which individual controls were visible and unobserved/);
  assert.match(panel.textContent, /Button: size=sm, variant=filled/);
  assert.match(panel.textContent, /Canonical specimen evidence/);
  assert.match(
    panel.textContent,
    /Runtime element evidence5 valid element observations across 2 hash-bound checkpoint images\./,
  );
  assert.equal(
    panel.querySelector('img').getAttribute('alt'),
    'Small filled Button in its normal state.',
  );
  assert.match(
    panel.querySelector('img').getAttribute('src'),
    /^\/api\/pattern-visual-content\/[a-f0-9]{64}\?token=/,
    'hash-bound content URLs allow observations to share image bytes',
  );
  const elementCrops = panel.querySelectorAll(
    'canvas[data-element-fingerprint]',
  );
  assert.equal(elementCrops.length, 5);
  assert.deepEqual(
    elementCrops.map((canvas) => canvas.getAttribute('data-crop')),
    [
      '4,3,48,24',
      '8,4,56,26',
      '60,4,2,61',
      '10,50,100,2',
      '50,20,16,16',
    ],
  );
  const contextualCrops = panel.querySelectorAll(
    'canvas[data-render-mode="context-highlight"]',
  );
  assert.equal(contextualCrops.length, 3);
  assert.deepEqual(
    contextualCrops.map((canvas) =>
      canvas.getAttribute('data-highlight-rect'),
    ),
    ['47,4,2,61', '10,50,100,2', '40,20,16,16'],
  );
  assert.match(
    panel.textContent,
    /Verified element · magnified.*Surrounding context · outline locates the target/s,
  );
  assert.deepEqual(
    panel.querySelectorAll('canvas[data-exact-target-crop]').map((canvas) => [
      canvas.getAttribute('data-exact-target-crop'),
      canvas.getAttribute('width'),
      canvas.getAttribute('height'),
    ]),
    [['60,4,2,61', '4', '122'], ['10,50,100,2', '200', '4'], ['50,20,16,16', '32', '32']],
  );
  assert.equal(
    panel.querySelectorAll('canvas[data-focus-rect="4,5,18,18"]').length,
    1,
  );
  assert.match(
    panel.textContent,
    /dashboard-ready.*5 evidence records.*Element observation.*Button.*Recorded label: Review/s,
  );
  assert.match(
    panel.textContent,
    /Context only — not element proof; no owner action required · 3 records/,
  );
  const contextOnly = panel
    .querySelectorAll('details')
    .find((details) =>
      details.classList.contains('pattern-context-only-diagnostics'),
    );
  contextOnly.setAttribute('open', '');
  contextOnly.dispatchEvent(makeEvent('toggle'));
  assert.match(
    panel.textContent,
    /Checkpoint context is a journey screenshot and DOM snapshot where no visible element proof was established/,
  );
  assert.match(
    panel.textContent,
    /not an element observation 2/,
  );
  assert.match(panel.textContent, /mostly occluded 1/);
  assert.match(panel.textContent, /Element proof is mostly occluded/);

  const previewDialog = () => panel.querySelector('[role="dialog"]');
  document.getElementById('visual-open-button-dashboard-context').click();
  await until(() => document.activeElement.id === 'pattern-lightbox-close', 'preview close focus');
  assert.match(previewDialog().textContent, /Target under review: Review/);
  assert.ok(previewDialog().querySelector('canvas[data-crop="4,3,48,24"]'));
  const full = document.getElementById('pattern-lightbox-view');
  assert.equal(full.textContent, 'Show full screenshot');
  full.focus();
  full.click();
  assert.equal(document.activeElement.id, 'pattern-lightbox-view');
  assert.equal(document.activeElement.textContent, 'Show element crop');
  const outline = previewDialog().querySelector('svg[aria-hidden="true"]');
  const checkpoint = previewDialog().querySelector('img');
  assert.equal(outline.getAttribute('viewBox'), '0 0 120 36');
  assert.deepEqual(['x', 'y', 'width', 'height'].map((name) =>
    outline.querySelector('rect').getAttribute(name)), ['4', '3', '48', '24'],
  'full screenshot highlights the whole verified crop, not the nested focus inset');
  assert.equal(checkpoint.getAttribute('src'),
    panel.querySelector('img[alt=""]').getAttribute('src'));
  assert.equal(outline.hasAttribute('hidden'), true);
  checkpoint.naturalWidth = 121;
  checkpoint.naturalHeight = 36;
  checkpoint.dispatchEvent(makeEvent('load'));
  assert.equal(outline.hasAttribute('hidden'), true, 'mismatched image dimensions never get an outline');
  checkpoint.naturalWidth = 120;
  checkpoint.dispatchEvent(makeEvent('load'));
  assert.equal(outline.hasAttribute('hidden'), false);
  assert.match(previewDialog().textContent, /Outline marks the verified area/);
  document.activeElement.click();
  assert.ok(previewDialog().querySelector('canvas[data-crop="4,3,48,24"]'));
  key(document.activeElement, 'Escape');
  await until(() => document.activeElement.id === 'visual-open-button-dashboard-context', 'preview trigger focus');
  assert.equal(previewDialog(), null);

  document.getElementById('visual-open-mostly-occluded-alert-context').click();
  assert.match(previewDialog().textContent, /Recorded target: Only the tail is visible/);
  assert.match(previewDialog().textContent, /Context only — not element proof/);
  assert.equal(previewDialog().querySelector('svg'), null, 'a rejected crop never gets an outline');
  assert.equal(document.getElementById('pattern-lightbox-view'), null);
  document.getElementById('pattern-lightbox-close').click();

  const runtimeImages = panel
    .querySelectorAll('img')
    .filter((image) =>
      image.classList.contains('pattern-element-crop-source'),
    );
  assert.equal(runtimeImages.length, 5);
  for (const image of [
    ...runtimeImages,
    ...panel
      .querySelectorAll('img')
      .filter((candidate) =>
        /(?:Card|Table) observed in the approved dashboard journey/.test(
          candidate.getAttribute('alt'),
        )),
  ]) {
    image.dispatchEvent(makeEvent('error'));
  }
  const runtimeFallback = panel.querySelector(
    '[data-visual-fallback="button-dashboard-context"]',
  );
  assert.ok(runtimeFallback);
  assert.match(
    runtimeFallback.textContent,
    /Runtime context image unavailable.*Evidence metadata and provenance remain available/,
  );
  assert.match(
    runtimeFallback.textContent,
    /review-dashboard.*review-dashboard-default.*\/dashboard/s,
  );
  assert.equal(
    panel
      .querySelectorAll('img')
      .some((image) => /approved dashboard journey/.test(
        image.getAttribute('alt'),
      )),
    false,
    'a failed runtime image becomes metadata-only rather than a broken image',
  );
  assert.equal(
    panel.querySelectorAll('[data-visual-fallback]').length,
    7,
    'Table, Alert, Button, Card, and tiny-context failures all render metadata-only cards',
  );
  assert.match(
    panel.textContent,
    /Canonical specimen evidence.*Runtime element evidence/s,
    'specimen and runtime evidence remain separate',
  );
  assert.match(panel.textContent, /1 pattern seen in approved use cases/);
  const observedRow = panel.querySelector(`button[data-focus-key="pattern:${buttonPattern.id}"]`);
  assert.match(observedRow.textContent, /Seen in approved use case/);
  assert.ok(patternBadges(observedRow).every((node) =>
    !node.textContent.includes('Seen in approved use case')));
  assert.match(
    panel.textContent,
    /Seen in approved use casesReview the dashboard · Browser journey review-dashboard-default/,
  );
  assert.match(
    document.getElementById('pattern-relevance-help').textContent,
    /Static source inventory.*approval without an observation do not qualify/,
  );
  const filterRow = document.getElementById('pattern-search').parentNode.parentNode;
  for (const id of ['type', 'category', 'status', 'relevance']) {
    assert.equal(document.getElementById(`pattern-${id}`).parentNode.parentNode, filterRow);
  }
  assert.doesNotMatch(panel.textContent, /More filters/);
  const shownCount = () =>
    panel
      .querySelector('[data-scroll-key="pattern-inbox"]')
      .querySelector('[aria-live="polite"]').textContent;
  const relevance = document.getElementById('pattern-relevance');
  relevance.value = 'seen';
  relevance.dispatchEvent(makeEvent('change'));
  assert.match(shownCount(), /^1 shown · 1 total catalog patterns$/);
  const category = document.getElementById('pattern-category');
  category.value = 'styling';
  category.dispatchEvent(makeEvent('change'));
  assert.match(shownCount(), /^0 shown · 1 total catalog patterns$/);
  category.value = 'all';
  category.dispatchEvent(makeEvent('change'));
  const status = document.getElementById('pattern-status');
  status.value = 'candidate';
  status.dispatchEvent(makeEvent('change'));
  assert.match(shownCount(), /^1 shown · 1 total catalog patterns$/);
  assert.match(window.location.hash, /pattern-status=candidate&pattern-relevance=seen/);
  relevance.value = 'not-seen';
  relevance.dispatchEvent(makeEvent('change'));
  assert.match(shownCount(), /^0 shown · 1 total catalog patterns$/);
  status.value = 'all';
  status.dispatchEvent(makeEvent('change'));
  assert.match(shownCount(), /^0 shown · 1 total catalog patterns$/);
  panel.querySelectorAll('button').find((button) => button.textContent === 'Reset filters').click();
  assert.equal(document.getElementById('pattern-status').value, 'all');
  assert.equal(document.getElementById('pattern-relevance').value, 'all');
  assert.doesNotMatch(window.location.hash, /pattern-(status|relevance)=/);
  panel
    .querySelectorAll('button[data-list-item]')
    .find((button) => /Button: size=sm, variant=filled/.test(button.textContent))
    .click();
  const detail = panel
    .querySelectorAll('section')
    .find((section) => section.classList.contains('pattern-detail'));
  const intent = document.getElementById('pattern-intent-title').parentNode.parentNode;
  const decision = document.getElementById('pattern-decision-title').parentNode.parentNode;
  const evidence = document.getElementById('pattern-evidence-title').parentNode.parentNode;
  assert.ok(detail.childNodes.indexOf(intent) < detail.childNodes.indexOf(decision));
  assert.ok(detail.childNodes.indexOf(decision) < detail.childNodes.indexOf(evidence));
  assert.ok(decision.contains(document.getElementById('save')));
  assert.equal(document.querySelectorAll('button[id="save"]').length, 1);
  assert.match(intent.textContent, /When to useSuggested guidance · not policy/);
  assert.equal(document.getElementById('pattern-rationale').parentNode.parentNode.hasAttribute('open'), false);
  assert.equal(panel.querySelector('summary[data-focus-key="pattern-disclosure:pack-diagnostics"]').parentNode.hasAttribute('open'), false);
  const reviewLink = decision.querySelectorAll('button').find((button) => /Review evidence/.test(button.textContent));
  const patternRoute = window.location.hash;
  reviewLink.click();
  assert.equal(document.activeElement, document.getElementById('pattern-evidence-title'));
  evidence.querySelectorAll('button').find((button) => button.textContent === '↑ Back to decision').click();
  assert.equal(document.activeElement, document.getElementById('pattern-decision-title'));
  assert.equal(window.location.hash, patternRoute);
  const choices = detail
    .querySelectorAll('div')
    .find((element) => element.classList.contains('pattern-decision-choices'));
  const radios = choices.querySelectorAll('input');
  assert.equal(radios.length, 4);
  assert.deepEqual(
    radios.map((radio) => radio.getAttribute('type')),
    ['radio', 'radio', 'radio', 'radio'],
  );
  assert.equal(new Set(radios.map((radio) => radio.getAttribute('name'))).size, 1);
  assert.deepEqual(
    choices
      .querySelectorAll('label')
      .filter((label) => label.classList.contains('pattern-decision-label'))
      .map((label) => label.textContent),
    ['Candidate', 'Approved', 'Prohibited', 'Tolerated debt'],
  );
  const descriptions = choices.querySelectorAll('span[role="tooltip"]');
  assert.equal(descriptions.length, 4);
  for (const radio of radios) {
    assert.ok(
      descriptions.some(
        (description) =>
          description.id === radio.getAttribute('aria-describedby'),
      ),
      'each native radio keeps its collapsed explanation in the accessibility tree',
    );
  }
  const candidateHelp = choices.querySelector('button[data-decision-help]');
  const candidateOption = candidateHelp.parentNode.parentNode;
  candidateHelp.click();
  assert.equal(candidateOption.hasAttribute('data-open'), true);
  assert.equal(candidateHelp.getAttribute('aria-expanded'), 'true');
  candidateHelp.click();
  assert.equal(candidateOption.hasAttribute('data-open'), false);
  assert.equal(candidateOption.hasAttribute('data-dismissed'), true);
  candidateHelp.dispatchEvent(makeEvent('focus'));
  candidateHelp.click();
  const escapeHelp = key(candidateHelp, 'Escape');
  assert.equal(escapeHelp.defaultPrevented, true);
  assert.equal(candidateOption.hasAttribute('data-open'), false);
  assert.equal(candidateOption.hasAttribute('data-dismissed'), true);
  candidateHelp.dispatchEvent(makeEvent('blur'));
  assert.equal(candidateOption.hasAttribute('data-dismissed'), false);
  const enlarge = panel
    .querySelectorAll('button[aria-label]')
    .find((button) => button.getAttribute('aria-label').startsWith('Enlarge:'));
  assert.match(enlarge.getAttribute('aria-label'), /Small filled Button/);
  enlarge.click();
  assert.equal(panel.querySelector('[role="dialog"]').getAttribute('aria-modal'), 'true');
  assert.match(panel.textContent, /Close preview/);
  assert.match(panel.textContent, /src\/App\.tsx:12:5/);
  assert.match(panel.textContent, /26|Candidate/);
  const rationale = document.getElementById('pattern-rationale');
  // The browser changes open synchronously and dispatches toggle later.
  rationale.parentNode.parentNode.setAttribute('open', '');
  rationale.focus();
  rationale.value = 'Owner usage rationale';
  rationale.dispatchEvent(makeEvent('input'));
  assert.equal(document.activeElement, document.getElementById('pattern-rationale'));
  assert.equal(document.getElementById('pattern-rationale').parentNode.parentNode.hasAttribute('open'), true);
  assert.match(panel.textContent, /Unsaved rationale: Owner usage rationale/);
  const contexts = document.getElementById('pattern-contexts');
  contexts.value = 'Dialog\n';
  contexts.dispatchEvent(makeEvent('input'));
  assert.equal(document.getElementById('pattern-contexts').value, 'Dialog\n');
  document.getElementById('pattern-contexts').value += 'Toolbar';
  document.getElementById('pattern-contexts').dispatchEvent(makeEvent('input'));
  assert.equal(document.getElementById('pattern-contexts').value, 'Dialog\nToolbar');
  const approve = document.querySelector(
    `input[data-focus-key="pattern-status:${buttonPattern.id}:approved"]`,
  );
  approve.focus();
  approve.checked = true;
  approve.dispatchEvent(makeEvent('change'));
  assert.equal(
    document.activeElement,
    document.querySelector(
      `input[data-focus-key="pattern-status:${buttonPattern.id}:approved"]`,
    ),
    'selecting a decision preserves radio focus across the detail render',
  );
  const saveButton = document.getElementById('save');
  assert.equal(saveButton.disabled, false);
  assert.equal(saveButton.textContent, 'Save pattern review');
  const patternShortcut = key(
    document.querySelector(
      `input[data-focus-key="pattern-status:${buttonPattern.id}:approved"]`,
    ),
    's',
    { metaKey: true },
  );
  assert.equal(patternShortcut.defaultPrevented, true);
  await until(
    () => !document.getElementById('save-confirmation').hidden,
    'pattern save confirmation',
  );
  assert.match(
    document.getElementById('save-confirmation').textContent,
    /policy and enforcement remain inactive/,
  );
  assert.equal(
    document.activeElement,
    document.getElementById('save-confirmation'),
    'save moves focus to authoritative confirmation',
  );
  assert.equal(readFileSync(useCaseReviewPath, 'utf8'), useCaseReviewBefore);
  const saved = loadUiPatternReviewContext(root);
  assert.equal(saved.review.decisions[buttonPattern.id].status, 'approved');
  assert.equal(saved.review.decisions[buttonPattern.id].rationale, 'Owner usage rationale');
  assert.deepEqual(saved.review.decisions[buttonPattern.id].allowedContexts, ['Dialog', 'Toolbar']);
  assert.match(panel.textContent, /Saved rationale: Owner usage rationale/);
  assert.equal(patternBadges(document.getElementById('pattern-detail-title').parentNode)[0]?.textContent, 'Approved');
  assert.equal(saved.review.candidate.canonicalHash, candidate.canonicalHash);
  const reloaded = await nodeFetch(`${server.origin}/api/state`, {
    headers: { 'X-UX-Guard-Token': server.token },
  });
  assert.equal(reloaded.status, 200);
  const reloadedState = await reloaded.json();
  assert.equal(
    reloadedState.patterns.review.decisions[buttonPattern.id].status,
    'approved',
  );
  assert.ok(readFileSync(join(root, DEFAULT_UI_PATTERN_PATHS.preview), 'utf8'));
  assert.deepEqual(auditLabels(document), []);
});

test('semantic pattern catalog reviews variants and observations with accessible lazy evidence controls', async (t) => {
  const root = prepared(reviewRepo()).root;
  let candidate = createUiPatternCandidate({
    scan: {
      files: ['src/Actions.tsx'],
      componentUsages: [
        {
          component: 'Button',
          props: { variant: 'filled' },
          file: 'src/Actions.tsx',
          line: 10,
          column: 3,
        },
        {
          component: 'Button',
          props: { variant: 'light' },
          file: 'src/Actions.tsx',
          line: 20,
          column: 3,
        },
        {
          component: 'ActionIcon',
          props: { variant: 'default' },
          file: 'src/Actions.tsx',
          line: 30,
          column: 3,
        },
        {
          component: 'ActionIcon',
          props: { size: 'xs', variant: 'transparent' },
          file: 'src/Actions.tsx',
          line: 40,
          column: 3,
        },
        {
          component: 'Badge',
          props: { variant: 'outline' },
          file: 'src/Actions.tsx',
          line: 50,
          column: 3,
        },
        {
          component: 'MysteryChip',
          props: { variant: 'outline' },
          file: 'src/Actions.tsx',
          line: 55,
          column: 3,
        },
        {
          component: 'Text',
          props: {},
          file: 'src/Actions.tsx',
          line: 60,
          column: 3,
        },
        {
          component: 'Title',
          props: { order: '2' },
          file: 'src/Actions.tsx',
          line: 70,
          column: 3,
        },
        {
          component: 'Table',
          props: { striped: 'true' },
          file: 'src/Actions.tsx',
          line: 80,
          column: 3,
        },
      ],
      occurrences: [],
    },
    config: {
      patterns: {
        components: { module: '@generic/ui' },
        semantic: { profile: 'design-system-v1' },
      },
    },
    baseline: { debt: {} },
    source: { test: true },
  });
  let primary = candidate.patterns.find(
    ({ id }) => id === 'ui-pattern.semantic.primary-action',
  );
  const primaryVariant = candidate.implementationVariants.find(
    ({ matcher }) =>
      matcher.component === 'Button' &&
      matcher.props.variant === 'filled',
  );
  const manifest = createUiPatternVisualManifest({
    source: { test: true },
    patterns: [
      {
        patternId: primaryVariant.id,
        status: 'available',
        reason: null,
        contextReason: null,
        assets: Array.from({ length: 9 }, (_, index) => ({
          id: `primary-runtime-${index + 1}`,
          kind: 'context',
          evidenceMode: 'element-observation',
          path: `evidence/primary-runtime-${index + 1}.png`,
          sha256: `sha256:${String((index % 9) + 1).repeat(64)}`,
          mediaType: 'image/png',
          width: 120,
          height: 40,
          alt: `Primary Button observation ${index + 1}.`,
          state: 'journey-visible',
          variantLabel: `Button · checkpoint-${index + 1}`,
          crop: { x: 4, y: 3, width: 48, height: 24 },
          paintAttestation: validPaintAttestation({
            x: 4,
            y: 3,
            width: 48,
            height: 24,
          }),
          source: {
            type: 'executed-browser-journey-context',
            interfaceId: 'browser-ui',
            useCaseId: 'review-dashboard',
            journeyId: 'default',
            variantId: 'default',
            executionStatus: 'successful',
            route: '/dashboard',
            checkpoint: `checkpoint-${index + 1}`,
            semanticPatternId: primary.id,
            semanticClassification: 'classified',
            patternVariantId: primaryVariant.id,
            elementFingerprint: String((index % 9) + 1).repeat(24),
            semanticReason: 'Runtime primary Button is observed.',
            runtime: {
              component: 'Button',
              adapter: 'generic-v1',
              ancestry: { form: true },
              accessibility: { text: `Save ${index + 1}` },
            },
          },
        })),
      },
    ],
  });
  candidate = applyUiPatternVisualManifest(candidate, manifest, {
    path: 'evidence/semantic-review.json',
    sha256: `sha256:${'a'.repeat(64)}`,
  });
  primary = candidate.patterns.find(
    ({ id }) => id === 'ui-pattern.semantic.primary-action',
  );
  const review = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    candidate.canonicalHash,
  );
  const primaryContextAssets = primary.visualEvidence.assets.filter(
    ({ kind }) => kind === 'context',
  );
  const missingSnapshot = {
    ...uiPatternObservationSnapshot(primaryContextAssets[0]),
    observationId: 'primary-runtime-missing',
    component: 'RemovedButton',
    adapter: 'removed-v1',
    checkpoint: 'removed-checkpoint',
  };
  review.evidenceReviews[primary.id] = {
    snapshot: {
      ...Object.fromEntries(
        primaryContextAssets.map((asset) => [
          asset.id,
          uiPatternObservationSnapshot(asset),
        ]),
      ),
      [missingSnapshot.observationId]: missingSnapshot,
    },
    familyDefault: null,
    variantDefaults: {
      'ui-pattern.controls-components.aaaaaaaaaaaa': {
        disposition: 'correct',
        rationale: null,
      },
    },
    observationOverrides: {},
  };
  delete review.evidenceReviews[primary.id].snapshot['primary-runtime-8'];
  review.evidenceReviews[primary.id].snapshot[
    'primary-runtime-7'
  ].component = 'PreviousButton';
  review.canonicalHash = finalizeUiPatternReview(
    review,
    candidate,
  ).canonicalHash;
  mkdirSync(join(root, 'ux-guard'), { recursive: true });
  writeFileSync(
    join(root, DEFAULT_UI_PATTERN_PATHS.candidate),
    serializeUiPatternArtifact(candidate),
  );
  writeFileSync(
    join(root, DEFAULT_UI_PATTERN_PATHS.review),
    serializeUiPatternArtifact(review),
  );

  const { document, window } = await loadApp(t, {
    root,
    initialRoute:
      `&tab=ui-patterns&pattern=${encodeURIComponent(primary.id)}`,
  });
  const panel = document.getElementById('panel-ui-patterns');
  assert.match(
    panel.textContent,
    /21 approvable patterns1 superseded history records7 nested supporting variants2 unmatched evidence records5 reviewed debt categories/,
  );
  assert.match(panel.textContent, /Typography2 semantic candidates/);
  assert.match(panel.textContent, /Data display8 semantic candidates/);
  const tableHistory = panel.querySelectorAll('button[data-list-item]').find((row) =>
    row.textContent.startsWith('Data table'));
  assert.match(tableHistory.textContent, /Data tableSuperseded · history/);
  assert.equal(patternBadges(tableHistory).length, 0);
  for (const name of ['Standard data table', 'Grouped column-header table',
    'Sectioned body table', 'Expandable detail table', 'Grouped-header, sectioned-body table']) {
    const row = panel.querySelectorAll('button[data-list-item]').find((row) => row.textContent.startsWith(name));
    assert.ok(row, name);
    assert.match(row.textContent, /Evidence incomplete/);
    assert.equal(patternBadges(row).length, 0);
  }
  assert.match(panel.textContent, /Feedback and overlays1 semantic candidate/);
  assert.match(
    panel.textContent,
    /NavigationEvidence gap · no approvable semantic candidate/,
  );
  assert.match(panel.textContent, /Primary button/);
  assert.match(
    panel.textContent,
    /Button · Filled product-primary blue text button/,
  );
  assert.match(panel.textContent, /Proposed canonical implementation/);
  assert.match(panel.textContent, /Implementation variants\/matchers/);
  assert.match(
    panel.textContent,
    /Implementation types in this family: Button/,
  );
  assert.match(panel.textContent, /Confidence/);
  assert.doesNotMatch(
    panel.querySelector('button[data-list-item]').textContent,
    /Button: variant=filled|ui-pattern\.semantic/,
  );
  assert.equal(document.getElementById('pattern-type').value, 'catalog');
  assert.equal(
    window.location.hash,
    `#tab=ui-patterns&pattern=${primary.id}`,
  );
  assert.equal(
    panel
      .querySelectorAll('details')
      .filter((details) =>
        details.classList.contains('pattern-context-checkpoint'),
      ).length,
    9,
  );
  assert.equal(
    panel.querySelectorAll('canvas[data-element-fingerprint]').length,
    0,
    'collapsed checkpoint groups do not render crop DOM',
  );
  const expand = panel
    .querySelectorAll('button')
    .find((button) => /Expand all visible \(9\)/.test(button.textContent));
  assert.equal(expand.getAttribute('aria-controls'), 'pattern-context-groups');
  expand.click();
  assert.equal(
    panel.querySelectorAll('canvas[data-element-fingerprint]').length,
    9,
  );
  panel
    .querySelectorAll('button')
    .find((button) => button.textContent === 'Collapse all')
    .click();
  assert.equal(
    panel.querySelectorAll('canvas[data-element-fingerprint]').length,
    0,
  );
  const approvalWithReconciliation = document.querySelector(
    `input[data-focus-key="pattern-status:${primary.id}:approved"]`,
  );
  approvalWithReconciliation.checked = true;
  approvalWithReconciliation.dispatchEvent(makeEvent('change'));
  document.getElementById('save').click();
  assert.equal(document.getElementById('save-issues').hidden, false);
  assert.match(
    document.getElementById('save-issues').textContent,
    /Primary button.*element evidence records block aggregate approval/s,
    'new, changed, and missing evidence remains blocking after automatic family acceptance',
  );
  assert.match(document.getElementById('save-issues').textContent, /lack verified current coverage/);
  const missingJump = document.getElementById('save-issues').querySelectorAll('button')
    .find((button) => /Review historical coverage/.test(button.textContent));
  assert.ok(missingJump);
  missingJump.click();
  assert.equal(document.activeElement.id, `pattern-historical-gaps-${primary.id}`);
  const statusFilter = document.getElementById(
    'pattern-evidence-status',
  );
  assert.ok(
    statusFilter
      .querySelectorAll('option')
      .some((option) => option.value === 'missing'),
  );
  statusFilter.value = 'missing';
  statusFilter.dispatchEvent(makeEvent('change'));
  assert.match(
    panel
      .querySelectorAll('p')
      .find((paragraph) =>
        paragraph.classList.contains(
          'pattern-evidence-filter-summary',
        ),
      ).textContent,
    /1 of 10 evidence records · 0 checkpoint groups matched/,
  );
  assert.match(
    panel.textContent,
    /1 previously reviewed observation is missing/,
  );
  panel
    .querySelectorAll('button')
    .find(
      (button) =>
        button.textContent === 'Acknowledge missing observation',
    )
    .click();
  const resetStatusFilter = document.getElementById(
    'pattern-evidence-status',
  );
  resetStatusFilter.value = 'all';
  resetStatusFilter.dispatchEvent(makeEvent('change'));
  assert.match(
    panel.textContent,
    /1 reviewed implementation variant is missing/,
  );
  panel
    .querySelectorAll('button')
    .find(
      (button) => button.textContent === 'Acknowledge missing variant',
    )
    .click();
  const componentFilter = document.getElementById(
    'pattern-evidence-component',
  );
  componentFilter.value = 'Button · generic-v1';
  componentFilter.dispatchEvent(makeEvent('change'));
  assert.match(
    panel
      .querySelectorAll('p')
      .find((paragraph) =>
        paragraph.classList.contains(
          'pattern-evidence-filter-summary',
        ),
      ).textContent,
    /9 of 9 evidence records · 9 checkpoint groups matched/,
  );
  panel
    .querySelectorAll('button')
    .find((button) => /Expand all visible \(9\)/.test(button.textContent))
    .click();
  const acceptKey = 'evidence-accept:primary-runtime-8';
  const acceptNewObservation = panel.querySelector(`button[data-focus-key="${acceptKey}"]`);
  assert.equal(acceptNewObservation.textContent, 'Accept this evidence');
  assert.equal(panel.querySelector('button[data-focus-key="evidence-accept:primary-runtime-7"]'), null,
    'changed identity requires a deliberate review');
  const editor = document.querySelector('[data-focus-key="evidence-review:primary-runtime-8"]').parentNode;
  assert.equal(editor.hasAttribute('open'), false);
  acceptNewObservation.focus();
  acceptNewObservation.click();
  assert.match(document.activeElement.textContent, /Evidence accepted · unsaved/);
  assert.equal(document.querySelector('[data-focus-key="evidence-review:primary-runtime-8"]').parentNode.hasAttribute('open'), false,
    'quick acceptance skips the disclosure and select');
  assert.match(panel.textContent, /Save pattern review to keep this change\. This does not approve the pattern/);
  assert.equal(loadUiPatternReviewContext(root).review.evidenceReviews[primary.id].observationOverrides['primary-runtime-8'], undefined,
    'quick acceptance is a local draft, not a save');
  panel
    .querySelectorAll('button')
    .find(
      (button) =>
        button.textContent === 'Accept changed identity for review',
    )
    .click();
  assert.equal(document.getElementById('evidence-disposition-primary-runtime-8').value, 'correct');
  const preservedException = document.getElementById(
    'evidence-disposition-primary-runtime-9',
  );
  preservedException.value = 'misclassified';
  preservedException.dispatchEvent(makeEvent('change'));
  const preservedRationale = document.getElementById(
    'evidence-rationale-primary-runtime-9',
  );
  preservedRationale.value = 'This runtime element belongs to another family.';
  preservedRationale.dispatchEvent(makeEvent('change'));
  const approve = document.querySelector(
    `input[data-focus-key="pattern-status:${primary.id}:approved"]`,
  );
  approve.checked = true;
  approve.dispatchEvent(makeEvent('change'));
  assert.equal(
    document.getElementById('save').disabled,
    false,
    'the status choice creates a draft that can be validated on Save',
  );
  const familyDefault = document.getElementById(
    `family-evidence-disposition-${primary.id}`,
  );
  assert.equal(
    familyDefault.value,
    'inherited',
    'choosing Approved does not create a family-wide evidence decision',
  );
  assert.match(
    panel.textContent,
    /The pattern decision does not accept sightings/,
  );
  assert.equal(
    document.getElementById(
      'evidence-disposition-primary-runtime-9',
    ).value,
    'misclassified',
    'choosing Approved preserves an existing observation exception',
  );
  document.getElementById(
    `family-evidence-disposition-${primary.id}`,
  ).value = 'inherited';
  document.getElementById(
    `family-evidence-disposition-${primary.id}`,
  ).dispatchEvent(makeEvent('change'));
  document.getElementById('save').click();
  assert.equal(document.getElementById('save-issues').hidden, false);
  assert.match(
    document.getElementById('save-issues').textContent,
    /Primary button.*element evidence records block aggregate approval.*Review the flagged, changed, new, insufficient, or missing element evidence/s,
  );
  assert.equal(
    document.activeElement.getAttribute('data-focus-key'),
    `family-evidence-disposition:${primary.id}`,
  );
  panel
    .querySelectorAll('button')
    .find(
      (button) =>
        button.textContent === 'Mark all current variants correct',
    )
    .click();
  assert.equal(
    document.getElementById('save').disabled,
    false,
  );
  panel
    .querySelectorAll('button')
    .find((button) => /Expand all visible \(9\)/.test(button.textContent))
    .click();
  let observationDisposition = document.getElementById(
    'evidence-disposition-primary-runtime-1',
  );
  observationDisposition.value = 'misclassified';
  observationDisposition.dispatchEvent(makeEvent('change'));
  document.getElementById('save').click();
  assert.equal(document.getElementById('save-issues').hidden, false);
  assert.match(
    document.getElementById('save-issues').textContent,
    /observation decision needs an owner rationale/,
  );
  const observationRationale = document.getElementById(
    'evidence-rationale-primary-runtime-1',
  );
  observationRationale.value =
    'This element belongs to a different semantic family.';
  observationRationale.dispatchEvent(makeEvent('change'));
  observationDisposition = document.getElementById(
    'evidence-disposition-primary-runtime-1',
  );
  assert.equal(observationDisposition.value, 'misclassified');
  assert.equal(
    document.getElementById('save').disabled,
    false,
    'a resolved misclassification is excluded rather than blocking approval',
  );
  document.getElementById('save').click();
  await until(
    () => !document.getElementById('save-confirmation').hidden,
    'semantic pattern save',
  );
  assert.equal(
    loadUiPatternReviewContext(root).review.decisions[primary.id].status,
    'approved',
  );
  assert.match(panel.querySelector(`[data-focus-key="${acceptKey}"]`).textContent, /Evidence accepted · saved/);

  panel
    .querySelectorAll('button[data-list-item]')
    .find((button) => /Destructive button/.test(button.textContent))
    .click();
  assert.match(panel.textContent, /Destructive triggerRemove monitor/);
  assert.match(
    panel.textContent,
    /Final destructive confirmationDelete storage class/,
  );
  assert.match(panel.textContent, /Literal red source evidence/);
  assert.match(panel.textContent, /0 unresolved red occurrences/);

  const type = document.getElementById('pattern-type');
  type.value = 'unmatched-evidence';
  type.dispatchEvent(makeEvent('change'));
  assert.match(document.getElementById('pattern-detail-title').textContent, /Implementation evidence/);
  const search = document.getElementById('pattern-search');
  search.value = 'no matching pattern';
  search.dispatchEvent(makeEvent('input'));
  assert.equal(panel.querySelectorAll('button[data-list-item]').length, 0);
  assert.equal(document.getElementById('pattern-detail-title'), null);
  assert.match(panel.textContent, /No matching patterns/);
  assert.equal(new URLSearchParams(window.location.hash.slice(1)).get('pattern-search'), 'no matching pattern');
  panel.querySelectorAll('button').find((button) => button.textContent === 'Reset filters').click();
  assert.ok(document.getElementById('pattern-detail-title'));
  assert.equal(document.activeElement, document.getElementById('pattern-search'));
  assert.equal(new URLSearchParams(window.location.hash.slice(1)).get('pattern-search'), null);
  document.getElementById('pattern-type').value = 'unmatched-evidence';
  document.getElementById('pattern-type').dispatchEvent(makeEvent('change'));
  const variants = panel.querySelectorAll('button[data-list-item]');
  assert.equal(variants.length, 2);
  const unmatched = variants.find((variant) =>
    /Implementation evidence/.test(variant.textContent),
  );
  assert.ok(unmatched);
  unmatched.click();
  assert.match(panel.textContent, /Read-only unmatched implementation evidence/);
  assert.match(panel.textContent, /Raw matcher, stable ID, and provenance/);
  assert.equal(panel.querySelector('fieldset'), null);
  assert.deepEqual(auditLabels(document), []);
});

test('utility reference disclosures keep original sightings, saved notes, and unresolved evidence separate', async (t) => {
  const root = prepared(reviewRepo()).root;
  const utility = semanticPatternId('inline-utility-icon-action');
  const select = semanticPatternId('select-field');
  const text = semanticPatternId('text-treatment');
  const candidate = createUiPatternCandidate({
    scan: {
      files: ['src/App.tsx'],
      occurrences: [],
      componentUsages: ['ActionIcon', 'Select', 'Text'].map((component, index) => ({
        component, props: { variant: 'subtle' }, file: 'src/App.tsx', line: index + 10, column: 3,
      })),
    },
    config: { patterns: {
      components: { module: '@generic/ui' },
      semantic: { profile: 'design-system-v1' },
    } },
    baseline: { debt: {} },
    source: { test: true },
    primitiveReferences: { layout: false, text: true },
  });
  const review = finalizeUiPatternReview(emptyUiPatternReview(DEFAULT_UI_PATTERN_PATHS.candidate, candidate.canonicalHash), candidate);
  const files = [DEFAULT_UI_PATTERN_PATHS.candidate, DEFAULT_UI_PATTERN_PATHS.review];
  mkdirSync(join(root, 'ux-guard'), { recursive: true });
  for (const [index, artifact] of [candidate, review].entries()) {
    writeFileSync(join(root, files[index]), serializeUiPatternArtifact(artifact));
  }
  const original = files.map((path) => readFileSync(join(root, path), 'utf8'));
  const crop = { x: 8, y: 8, width: 20, height: 20 };
  const sighting = (id, name, reviewUtilityRole) => ({
    id, kind: 'context', evidenceMode: 'element-observation',
    alt: name, variantLabel: name, state: 'closed', width: 120, height: 80,
    crop, paintAttestation: validPaintAttestation(crop),
    reviewProof: { mode: 'element-observation' },
    source: { type: 'executed-browser-journey-context', interfaceId: 'browser-ui', executionStatus: 'successful',
      semanticPatternId: utility, useCaseId: 'fixture', checkpoint: 'initial',
      runtime: { component: 'ActionIcon', accessibility: { ariaLabel: name } } },
    reviewUtilityRole,
  });
  const picker = sighting('picker', 'Open picker', { kind: 'picker-trigger', target: select });
  const popup = { kind: 'utility-dialog-trigger' };
  const assets = [sighting('repeated-1', 'Tools', popup), sighting('repeated-2', 'Tools', popup),
    sighting('reset', 'Clear', { kind: 'chat-reset' }), sighting('unknown', 'Unknown'),
    sighting('unknown-popup', 'Unverified popup', { kind: 'dialog-trigger' }),
    sighting('unbound-picker', 'Unbound picker', { kind: 'picker-trigger', target: select }),
    sighting('changed', 'Changed attachment', popup), sighting('excluded', 'Misclassified utility', popup)];
  const pickerSnapshot = uiPatternObservationSnapshot(picker);
  const excluded = uiPatternObservationSnapshot(assets.at(-1));
  const { document, window } = await loadApp(t, {
    root, initialRoute: `&tab=ui-patterns&pattern=${utility}`,
    // Classification and capture binding are tested separately. Inject only
    // the render payload and an already-saved review projection here.
    wrapFetch: (request) => async (path, init) => {
      const response = await request(path, init);
      if (path !== '/api/state') return response;
      const data = await response.json();
      data.patterns.candidate.patterns.find(({ id }) => id === utility).visualEvidence = { status: 'available', assets };
      data.patterns.candidate.patterns.find(({ id }) => id === select).selectPickerReferences = [{
        asset: picker, fieldId: 'original-field', historicalDisposition: { disposition: 'correct', rationale: 'Previously accepted' },
      }];
      data.patterns.review.evidenceReviews ??= {};
      data.patterns.review.evidenceReviews[utility] = {
        snapshot: { picker: pickerSnapshot, changed: {
          ...uiPatternObservationSnapshot(assets.at(-2)), checkpoint: 'before',
        }, excluded },
        familyDefault: null, variantDefaults: {},
        observationOverrides: {
          picker: { disposition: 'correct', rationale: 'Previously accepted', expected: pickerSnapshot },
          excluded: { disposition: 'misclassified', rationale: 'Keep this exception visible', expected: excluded },
        },
      };
      return Response.json(data);
    },
  });
  const panel = document.getElementById('panel-ui-patterns');
  const toggle = (kind, open, pattern = utility) => {
    const summary = panel.querySelector(`[data-focus-key="utility:${kind}:${pattern}"]`);
    const details = summary.parentNode;
    if (open) details.setAttribute('open', '');
    else details.removeAttribute('open');
    summary.focus();
    details.dispatchEvent(makeEvent('toggle'));
    return panel.querySelector(`[data-focus-key="utility:${kind}:${pattern}"]`);
  };
  const reference = panel.querySelector(`[data-focus-key="utility:reference:${utility}"]`);
  assert.equal(reference.parentNode.hasAttribute('open'), false);
  assert.equal(reference.textContent, 'Reference evidence · 2 sightings · No action needed');
  assert.equal(panel.querySelector('[data-utility-evidence-id="repeated-1"]'), null, 'closed references do not load images');
  assert.equal(panel.querySelector('[data-utility-evidence-id="reset"]'), null);
  assert.match(panel.textContent, /Design note · Clear chat/);
  assert.doesNotMatch(panel.textContent, /Open decision|pending owner decision/);
  assert.match(panel.textContent, /Unresolved evidence · 5 sightings/);
  for (const id of ['unknown', 'unknown-popup', 'unbound-picker', 'changed', 'excluded']) {
    assert.ok(panel.querySelector(`[data-utility-evidence-id="${id}"]`), id);
  }
  assert.match(panel.textContent, /Evidence status: Changed \/ conflict/);
  assert.match(panel.textContent, /Saved evidence disposition: Misclassified\. Keep this exception visible/);
  assert.match(panel.textContent, /Saved decisions, notes, and evidence provenance/);

  const expanded = toggle('reference', true);
  assert.strictEqual(document.activeElement, expanded);
  assert.match(expanded.parentNode.textContent, /Closed utility triggers · 2 sightings.*Tools \(2\)/);
  assert.equal(panel.querySelector('[data-utility-evidence-id="picker"]'), null);
  assert.equal(expanded.parentNode.querySelectorAll('[data-utility-evidence-id]').length, 2);
  assert.equal(panel.querySelector('fieldset'), null, 'reference review does not acquire approval controls');
  assert.doesNotMatch(expanded.parentNode.textContent, /Accept this evidence|No carried-forward disposition/);
  toggle('reference', false);
  assert.equal(panel.querySelector('[data-utility-evidence-id="repeated-1"]'), null);
  toggle('reset', true);
  assert.ok(panel.querySelector('[data-utility-evidence-id="reset"]'));
  panel.querySelector(`button[data-focus-key="pattern:${select}"]`).click();
  assert.equal(document.getElementById('pattern-detail-title').textContent, 'Select field');
  assert.ok(panel.querySelector('fieldset'), 'the separate pattern keeps its real decision controls');
  assert.equal(panel.querySelector('[data-utility-evidence-id="picker"]'), null);
  const pickerDetails = toggle('picker', true, select).parentNode;
  assert.match(pickerDetails.textContent, /does not show the list opening or a selection/);
  const pickerView = pickerDetails.querySelector('[data-utility-evidence-id="picker"]');
  assert.match(pickerView.textContent, /One control, two views.*Original evidence disposition: Explicitly correct\. Previously accepted/);
  assert.equal(pickerView.querySelectorAll('canvas').length, 2);
  assert.doesNotMatch(pickerView.textContent, /Accept this evidence/);
  assert.equal(document.getElementById('save').disabled, true, 'navigation and inspection are not decisions');
  window.location.hash = `#tab=ui-patterns&pattern=${text}&pattern-view=catalog&pattern-status=candidate&pattern-relevance=seen`;
  window.dispatchEvent(makeEvent('popstate'));
  assert.equal(document.getElementById('pattern-detail-title').textContent, 'Text component');
  assert.match(panel.textContent, /A shared component or size does not establish a typography rule/);
  assert.match(window.location.hash, /pattern-view=references/);
  assert.doesNotMatch(window.location.hash, /pattern-(status|relevance)=/);
  assert.ok(document.getElementById('pattern-relevance').disabled);
  assert.equal(panel.querySelector('fieldset'), null, 'the Text reference has no decision editor');
  assert.equal(document.getElementById('save').disabled, true);
  assert.deepEqual(files.map((path) => readFileSync(join(root, path), 'utf8')), original);
});

test('proposed usage guidance stays with the verified review group, not unknown evidence', async (t) => {
  const root = prepared(reviewRepo()).root;
  const candidate = createUiPatternCandidate({
    scan: {
      files: ['src/App.tsx'],
      occurrences: [],
      componentUsages: [
        ['Button', { variant: 'subtle' }],
        ['Tabs', {}],
        ['Button', { variant: 'filled' }],
      ].map(([component, props], index) => ({
        component, props, file: 'src/App.tsx', line: index + 10, column: 3,
      })),
    },
    config: { patterns: {
      components: { module: '@generic/ui' },
      semantic: { profile: 'design-system-v1' },
    } },
    baseline: { debt: {} },
    source: { test: true },
  });
  const review = finalizeUiPatternReview(
    emptyUiPatternReview(DEFAULT_UI_PATTERN_PATHS.candidate, candidate.canonicalHash),
    candidate,
  );
  const files = [
    [DEFAULT_UI_PATTERN_PATHS.candidate, serializeUiPatternArtifact(candidate)],
    [DEFAULT_UI_PATTERN_PATHS.review, serializeUiPatternArtifact(review)],
  ];
  mkdirSync(join(root, 'ux-guard'), { recursive: true });
  for (const [path, content] of files) writeFileSync(join(root, path), content);

  const variants = {
    'inline-action': [
      ['inline-command', 'Commands', /nearby item.*Edit or Discard draft/, /show or hide content.*navigate/],
      ['inline-disclosure', 'Expand/collapse', /nearby content.*expanded or collapsed state/, /commands, menus, or links.*chevron alone/],
      ['unverified-inline-action', 'Behavior not established'],
    ],
    'tabs-navigation': [
      ['section-tabs', 'Fixed in-page section tabs', /predefined sections of the same page.*not dismissible/, /work areas people open and dismiss individually/],
      ['workspace-tabs', 'Closable workspace tabs', /individually opened work areas.*dismisses that view/, /fixed page sections or to delete the underlying resource/],
      ['unverified-tabs', 'Tab variant not established'],
    ],
  };
  const { document } = await loadApp(t, {
    root,
    initialRoute: `&tab=ui-patterns&pattern=${semanticPatternId('inline-action')}`,
    // Stub only the proof projection at the API boundary. Diagnostics tests
    // verify which captured structures can receive these review variant keys.
    wrapFetch: (request) => async (path, init) => {
      const response = await request(path, init);
      if (path !== '/api/state') return response;
      const data = await response.json();
      for (const pattern of data.patterns.candidate.patterns) {
        const known = variants[pattern.matcher.key];
        if (!known) continue;
        pattern.visualEvidence = {
          status: 'available',
          assets: known.map(([key, label]) => ({
            kind: 'context', id: key,
            evidenceMode: 'element-observation',
            width: 120, height: 48, crop: { x: 4, y: 3, width: 60, height: 24 },
            reviewProof: { mode: 'element-observation' },
            reviewVariant: { key, label },
            source: {
              useCaseId: 'inspect', journeyId: 'default', checkpoint: key,
              route: '/inspect', semanticPatternId: pattern.id,
            },
          })),
        };
      }
      return Response.json(data);
    },
  });
  const panel = document.getElementById('panel-ui-patterns');
  const guidanceSections = () => panel.querySelectorAll('section')
    .filter((node) => node.classList.contains('pattern-variant-guidance'));
  for (const [family, entries] of Object.entries(variants)) {
    panel.querySelector(`button[data-focus-key="pattern:${semanticPatternId(family)}"]`).click();
    assert.match(panel.textContent, /When to useShared suggested guidance · not policy/);
    assert.doesNotMatch(panel.textContent, /edit, remove, retry, or reveal|across sessions/);
    assert.equal(guidanceSections().length, 2);
    for (const [key, label, use, avoid] of entries) {
      const headingId = `pattern-evidence-variant-${key}`;
      const heading = document.getElementById(headingId);
      assert.equal(heading.textContent, label);
      const guidance = panel.querySelector(`section[aria-labelledby="${headingId}"]`);
      if (!use) {
        assert.equal(guidance, null, 'unverified evidence has no behavior-specific advice');
        continue;
      }
      const [proposal, when, whenNot] = guidance.querySelectorAll('p');
      assert.equal(proposal.textContent, 'Proposed usage guidance');
      assert.match(when.textContent, /^When to use: /);
      assert.match(when.textContent, use);
      assert.match(whenNot.textContent, /^When not to use: /);
      assert.match(whenNot.textContent, avoid);
    }
  }
  panel.querySelector(`button[data-focus-key="pattern:${semanticPatternId('primary-action')}"]`).click();
  assert.match(panel.textContent, /For the main submit, create, continue, or confirm action in a view\./);
  assert.equal(guidanceSections().length, 0);
  assert.doesNotMatch(panel.textContent, /Shared proposed usage guidance/);
  for (const [path, content] of files) assert.equal(readFileSync(join(root, path), 'utf8'), content);
});

test('Secondary treatment usage groups expose related context without changing original decisions', async (t) => {
  const root = prepared(reviewRepo()).root;
  const secondary = semanticPatternId('secondary-action');
  const report = semanticPatternId('report-data-menu');
  const candidate = createUiPatternCandidate({
    scan: {
      files: ['src/App.tsx'], occurrences: [],
      componentUsages: [
        ['Button', { variant: 'default' }, {}],
        ['Menu', {}, { text: ['Download CSV'] }],
      ].map(([component, props, evidence], index) => ({
        component, props, evidence, file: 'src/App.tsx', line: index + 10, column: 3,
      })),
    },
    config: { patterns: { components: { module: '@generic/ui' }, semantic: { profile: 'design-system-v1' } } },
    baseline: { debt: {} }, source: { test: true },
  });
  const review = finalizeUiPatternReview(
    emptyUiPatternReview(DEFAULT_UI_PATTERN_PATHS.candidate, candidate.canonicalHash), candidate,
  );
  const reviewText = serializeUiPatternArtifact(review);
  mkdirSync(join(root, 'ux-guard'), { recursive: true });
  writeFileSync(join(root, DEFAULT_UI_PATTERN_PATHS.candidate), serializeUiPatternArtifact(candidate));
  writeFileSync(join(root, DEFAULT_UI_PATTERN_PATHS.review), reviewText);
  const sighting = (id, semanticPatternId) => ({
    kind: 'context', id, width: 120, height: 48, crop: { x: 4, y: 3, width: 60, height: 24 },
    evidenceMode: 'element-observation', reviewProof: { mode: 'element-observation' },
    source: {
      useCaseId: 'inspect', journeyId: 'default', checkpoint: 'one',
      route: '/inspect', semanticPatternId, semanticReason: 'Original raw association',
    },
  });
  const rows = [
    ['surface-action', 'Task-surface actions'],
    ['unverified-usage', 'Usage not established'],
    ['report-menu', 'Report menu triggers'],
  ];
  const { document } = await loadApp(t, {
    root, initialRoute: `&tab=ui-patterns&pattern=${secondary}`,
    wrapFetch: (request) => async (path, init) => {
      const response = await request(path, init);
      if (path !== '/api/state') return response;
      const data = await response.json();
      const patterns = data.patterns.candidate.patterns;
      patterns.find(({ id }) => id === secondary).visualEvidence = {
        status: 'available',
        assets: rows.map(([key, label]) => ({
          ...sighting(key, secondary), reviewVariant: { key: `secondary-${key}`, label },
          semanticAdvisories: [{
            diagnostic: label,
            ...(key === 'report-menu' ? { relatedPattern: { id: report, name: 'Report and data menu', observationId: 'popup' } } : {}),
          }],
        })),
      };
      patterns.find(({ id }) => id === report).visualEvidence = {
        status: 'available',
        assets: [{
          ...sighting('popup', report), evidenceMode: 'checkpoint-context', reviewProof: { mode: 'checkpoint-context' },
        }],
      };
      return Response.json(data);
    },
  });
  const panel = document.getElementById('panel-ui-patterns');
  for (const [key, label] of rows) {
    assert.equal(document.getElementById(`pattern-evidence-variant-secondary-${key}`).textContent, label);
  }
  assert.match(panel.textContent, /Is this Console sighting a supporting action\?/);
  assert.match(panel.textContent, /without approving the pattern or other examples/);
  assert.match(panel.textContent, /2 other sightings show a shared style/);
  assert.doesNotMatch(panel.querySelector(`button[data-focus-key="pattern:${secondary}"]`).textContent, /Choose decision/);
  assert.match(panel.textContent, /decision concerns when to use a supporting action/);
  assert.match(panel.textContent, /paint-attested records \(not usage proof\)/);
  assert.match(panel.textContent, /3 cropped treatment observations/);
  assert.match(panel.textContent, /Original association: neutral bordered button implementation, not verified usage/);
  assert.doesNotMatch(panel.textContent, /Original raw association/);
  const link = panel.querySelector(`a[href="#tab=ui-patterns&pattern=${report}"]`);
  assert.match(link.textContent, /Open Report and data menu evidence/);
  link.click();
  assert.match(panel.textContent, /Context only — not element proof/);
  assert.match(panel.textContent, /inspect · default · one · \/inspect · popup/);
  const queue = () => panel.querySelector('[data-focus-key="pattern-needs-review"]');
  queue().click();
  assert.equal(panel.querySelector(`button[data-focus-key="pattern:${secondary}"]`), null);
  queue().click();
  panel.querySelector(`button[data-focus-key="pattern:${secondary}"]`).click();
  assert.match(panel.textContent, /Is this Console sighting a supporting action\?/);
  assert.equal(readFileSync(join(root, DEFAULT_UI_PATTERN_PATHS.review), 'utf8'), reviewText);
});

test('context-only diagnostics stay outside approval while mixed element proof saves cleanly', async (t) => {
  const root = prepared(reviewRepo()).root;
  let candidate = createUiPatternCandidate({
    scan: {
      files: ['src/App.tsx'],
      componentUsages: [
        {
          component: 'Button',
          props: { variant: 'filled' },
          file: 'src/App.tsx',
          line: 10,
          column: 3,
        },
        {
          component: 'NavLink',
          props: { to: '/inventory' },
          file: 'src/App.tsx',
          line: 20,
          column: 3,
        },
        { component: 'Modal', props: {}, file: 'src/App.tsx', line: 30, column: 3 },
        { component: 'Drawer', props: {}, file: 'src/App.tsx', line: 40, column: 3 },
      ],
      occurrences: [],
    },
    config: {
      patterns: {
        components: { module: '@generic/ui' },
        semantic: { profile: 'design-system-v1' },
      },
    },
    baseline: { debt: {} },
    source: { test: true },
  });
  let primary = candidate.patterns.find(
    ({ id }) => id === semanticPatternId('primary-action'),
  );
  let navigation = candidate.patterns.find(
    ({ id }) => id === semanticPatternId('application-navigation'),
  );
  const dialogs = candidate.patterns.find(
    ({ id }) => id === semanticPatternId('dialog-overlay'),
  );
  const dialogVariants = Object.fromEntries(candidate.implementationVariants
    .map(({ id, matcher }) => [matcher.component, id]));
  const primaryVariant = primary.implementationVariants[0].patternId;
  const navigationVariant = navigation.implementationVariants[0].patternId;
  const runtimeAsset = ({
    id,
    pattern,
    variant,
    component,
    checkpoint,
    proof,
    hash,
    role,
    label,
  }) => ({
    id,
    kind: 'context',
    evidenceMode: 'element-observation',
    path: `evidence/${id}.png`,
    sha256: `sha256:${hash.repeat(64)}`,
    mediaType: 'image/png',
    width: 120,
    height: 48,
    alt: `${component} runtime record at ${checkpoint}.`,
    state: 'journey-visible',
    variantLabel: label ?? `${component} runtime`,
    source: {
      type: 'executed-browser-journey-context',
      interfaceId: 'browser-ui',
      useCaseId: 'navigate-inventory',
      journeyId: 'default',
      variantId: 'default',
      executionStatus: 'successful',
      route: '/inventory',
      checkpoint,
      semanticPatternId: pattern.id,
      semanticClassification: 'classified',
      patternVariantId: variant,
      elementFingerprint: hash.repeat(24),
      semanticReason: `${component} was observed by the runtime adapter.`,
      runtime: {
        component,
        adapter: 'generic-v1',
        ...(role ? { role } : {}),
        accessibility: { text: `${component} ${checkpoint}` },
      },
    },
    crop: { x: 8, y: 8, width: 48, height: 24 },
    ...(proof
      ? {
          paintAttestation: validPaintAttestation({
            x: 8,
            y: 8,
            width: 48,
            height: 24,
          }),
        }
      : {}),
  });
  const primaryAssets = [
    runtimeAsset({
      id: 'primary-proof',
      pattern: primary,
      variant: primaryVariant,
      component: 'Button',
      checkpoint: 'primary-visible',
      proof: true,
      hash: 'a',
    }),
    ...Array.from({ length: 10 }, (_, index) =>
      runtimeAsset({
        id: `primary-context-${index + 1}`,
        pattern: primary,
        variant: primaryVariant,
        component: 'Button',
        checkpoint: `primary-context-${index + 1}`,
        proof: false,
        hash: ((index % 5) + 1).toString(16),
      }),
    ),
  ];
  const navigationAssets = Array.from({ length: 25 }, (_, index) =>
    runtimeAsset({
      id: `navigation-context-${index + 1}`,
      pattern: navigation,
      variant: navigationVariant,
      component: 'NavLink',
      checkpoint: `navigation-context-${index + 1}`,
      proof: false,
      hash: ((index % 14) + 1).toString(16),
    }),
  );
  const modal = runtimeAsset({
    id: 'modal-proof', pattern: dialogs, variant: dialogVariants.Modal,
    component: 'Modal', role: 'dialog', checkpoint: 'create-item', proof: true,
    hash: 'd', label: 'Create item',
  });
  const drawer = runtimeAsset({
    id: 'drawer-example', pattern: dialogs, variant: dialogVariants.Drawer,
    component: 'Drawer', role: 'dialog', checkpoint: 'item-filters', proof: true,
    hash: 'e', label: 'Item filters',
  });
  const { paintAttestation: _attestation, ...drawerWithoutProof } = drawer;
  candidate = applyUiPatternVisualManifest(
    candidate,
    createUiPatternVisualManifest({
      source: { producer: 'context-only-review-test' },
      patterns: [
        {
          patternId: primary.id,
          status: 'available',
          reason: null,
          contextReason: null,
          assets: primaryAssets,
        },
        {
          patternId: navigation.id,
          status: 'available',
          reason: null,
          contextReason: null,
          assets: navigationAssets,
        },
        {
          patternId: dialogs.id,
          status: 'available',
          reason: null,
          contextReason: null,
          assets: [modal, drawerWithoutProof],
        },
      ],
    }),
    {
      path: 'evidence/context-only.json',
      sha256: `sha256:${'f'.repeat(64)}`,
    },
  );
  const candidateBytes = serializeUiPatternArtifact(candidate);
  const capturedDialogs = candidate.patterns.find(({ id }) => id === dialogs.id);
  const present = (assets, metadata = {}) =>
    createUiPatternReviewPayloadCandidate({ patterns: [{
      ...capturedDialogs,
      ...metadata,
      visualEvidence: { ...capturedDialogs.visualEvidence, assets },
    }] }).patterns[0];
  const genericDialog = { ...modal, source: {
    ...modal.source,
    runtime: { ...modal.source.runtime, component: 'Unknown' },
  } };
  const unresolvedDrawer = { ...drawer, source: {
    ...drawer.source, semanticClassification: 'unresolved',
  } };
  assert.equal(present([]).reviewPresentation.name, 'Dialogs');
  assert.equal(present([genericDialog, drawerWithoutProof]).reviewPresentation.name, 'Dialogs');
  assert.equal(present([modal, unresolvedDrawer]).reviewPresentation.name, 'Modal dialogs');
  assert.equal(present([drawer]).reviewPresentation.name, 'Drawers');
  const mixed = present([modal, drawer]);
  assert.equal(mixed.reviewPresentation.name, 'Dialogs and drawers');
  assert.deepEqual(mixed.visualEvidence.assets.map(({ reviewComponentName }) => reviewComponentName),
    ['Modal dialog', 'Drawer']);
  const authored = present([modal], { name: 'Task confirmation', description: 'Confirm the changes.' });
  assert.equal(authored.name, 'Task confirmation');
  assert.equal(authored.description, 'Confirm the changes.');
  assert.equal(authored.reviewPresentation.name, undefined);
  assert.equal(authored.reviewPresentation.description, undefined);
  assert.equal(authored.visualEvidence.assets[0].variantLabel, 'Create item');
  assert.equal(serializeUiPatternArtifact(candidate), candidateBytes);
  primary = candidate.patterns.find(({ id }) => id === primary.id);
  navigation = candidate.patterns.find(({ id }) => id === navigation.id);
  const review = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    candidate.canonicalHash,
  );
  mkdirSync(join(root, 'ux-guard'), { recursive: true });
  writeFileSync(
    join(root, DEFAULT_UI_PATTERN_PATHS.candidate),
    serializeUiPatternArtifact(candidate),
  );
  writeFileSync(
    join(root, DEFAULT_UI_PATTERN_PATHS.review),
    serializeUiPatternArtifact(review),
  );

  const { document } = await loadApp(t, {
    root,
    initialRoute:
      `&tab=ui-patterns&pattern=${encodeURIComponent(primary.id)}`,
  });
  const panel = document.getElementById('panel-ui-patterns');
  assert.match(
    panel.textContent,
    /1 included valid element proof · 0 owner-excluded element evidence · 10 context-only diagnostics · 0 unresolved or flagged current element evidence · 0 retired historical captures · 0 historical coverage gaps/,
  );
  const primaryContext = panel
    .querySelectorAll('details')
    .find((details) =>
      details.classList.contains('pattern-context-only-diagnostics'),
    );
  assert.equal(primaryContext.hasAttribute('open'), false);
  assert.equal(
    primaryContext.querySelectorAll('img').length,
    0,
    'collapsed high-volume context does not create image DOM',
  );
  assert.equal(
    panel.querySelector('[data-focus-key="evidence-review:primary-context-1"]'),
    null,
    'context-only diagnostics have no owner disposition control',
  );
  const primaryApprove = document.querySelector(
    `input[data-focus-key="pattern-status:${primary.id}:approved"]`,
  );
  primaryApprove.checked = true;
  primaryApprove.dispatchEvent(makeEvent('change'));
  const primaryEvidenceReview =
    loadUiPatternReviewContext(root).review.evidenceReviews?.[primary.id];
  assert.equal(
    primaryEvidenceReview,
    undefined,
    'browser-only edits do not mutate the saved review',
  );
  const defaultControl = document.getElementById(`family-evidence-disposition-${primary.id}`);
  assert.equal(defaultControl.value, 'inherited');
  defaultControl.value = 'correct';
  defaultControl.dispatchEvent(makeEvent('change'));
  document.getElementById('save').click();
  await until(
    () => !document.getElementById('save-confirmation').hidden,
    'mixed proof/context pattern save',
  );
  let saved = loadUiPatternReviewContext(root).review;
  assert.equal(
    Object.keys(saved.evidenceReviews[primary.id].snapshot).length,
    1,
    'only valid element proof enters the approval snapshot',
  );
  assert.equal(
    saved.evidenceReviews[primary.id].familyDefault.disposition,
    'correct',
  );

  panel
    .querySelectorAll('button[data-list-item]')
    .find((button) => /Application navigation/.test(button.textContent))
    .click();
  assert.match(
    panel.textContent,
    /0 included valid element proof · 0 owner-excluded element evidence · 25 context-only diagnostics · 0 unresolved or flagged current element evidence · 0 retired historical captures · 0 historical coverage gaps/,
  );
  let navigationContext = panel
    .querySelectorAll('details')
    .find((details) =>
      details.classList.contains('pattern-context-only-diagnostics'),
    );
  navigationContext.setAttribute('open', '');
  navigationContext.dispatchEvent(makeEvent('toggle'));
  navigationContext = panel
    .querySelectorAll('details')
    .find((details) =>
      details.classList.contains('pattern-context-only-diagnostics'),
    );
  assert.match(
    panel.textContent,
    /Diagnostic reason counts: missing attestation 25/,
  );
  assert.equal(
    navigationContext.querySelectorAll('figure').length,
    20,
    'context inspection remains bounded',
  );
  assert.equal(
    navigationContext
      .querySelectorAll('select')
      .filter((select) => /evidence-disposition/.test(select.id)).length,
    0,
  );
  const navigationApprove = document.querySelector(
    `input[data-focus-key="pattern-status:${navigation.id}:approved"]`,
  );
  navigationApprove.checked = true;
  navigationApprove.dispatchEvent(makeEvent('change'));
  assert.equal(
    document.getElementById(
      `family-evidence-disposition-${navigation.id}`,
    ).value,
    'inherited',
  );
  document.getElementById('save').click();
  assert.equal(document.getElementById('save-issues').hidden, false);
  assert.match(
    document.getElementById('save-issues').textContent,
    /Application navigation.*Not enough element evidence.*Checkpoint context cannot support approval/s,
  );
  assert.equal(
    document.activeElement.id,
    `pattern-element-evidence-gap-${navigation.id}`,
    'failed save focuses the element-evidence gap',
  );
  saved = loadUiPatternReviewContext(root).review;
  assert.equal(
    saved.decisions[navigation.id],
    undefined,
    'blocked context-only approval is not saved',
  );
  const dialogItem = panel.querySelector(`button[data-focus-key="pattern:${dialogs.id}"]`);
  assert.match(dialogItem.textContent, /^Modal dialogs/);
  assert.doesNotMatch(dialogItem.textContent, /drawer|overlay family/i);
  dialogItem.click();
  assert.equal(document.getElementById('pattern-detail-title').textContent, 'Modal dialogs');
  assert.match(panel.textContent, /A modal dialog blocks interaction with the page until it closes\./);
  assert.match(panel.textContent, /When people need to finish or dismiss a task before returning to the page\./);
  assert.match(panel.textContent, /A source link does not mean that variant was observed\./);
  assert.doesNotMatch(panel.textContent, /Dialog and drawer overlay|labelled modal or drawer/);
  panel.querySelectorAll('button')
    .find((button) => /Expand all visible/.test(button.textContent)).click();
  assert.match(panel.textContent, /Create item.*Element observation · Modal dialog/);
  assert.doesNotMatch(panel.textContent, /Dialog and drawer overlay|Element observation · Drawer/);
  const search = document.getElementById('pattern-search');
  search.value = 'modal dialogs';
  search.dispatchEvent(makeEvent('input'));
  assert.match(panel.querySelector('button[data-list-item]').textContent, /^Modal dialogs/);
  assert.equal(readFileSync(join(root, DEFAULT_UI_PATTERN_PATHS.candidate), 'utf8'), candidateBytes);
  assert.deepEqual(loadUiPatternReviewContext(root).review, saved);
  assert.deepEqual(auditLabels(document), []);
});

test('feedback taxonomy renders independent families and a read-only superseded reconciliation record', async (t) => {
  const root = prepared(reviewRepo()).root;
  const sourceUsage = (component, line) => ({
    component,
    props: {},
    file: 'src/Feedback.tsx',
    line,
    column: 1,
  });
  let candidate = createUiPatternCandidate({
    scan: {
      files: ['src/Feedback.tsx'],
      componentUsages: [
        sourceUsage('Alert', 1),
        sourceUsage('Notification', 2),
      ],
      occurrences: [],
    },
    config: {
      patterns: {
        components: { module: '@generic/ui' },
        semantic: { profile: 'design-system-v1' },
      },
    },
    baseline: { debt: {} },
    source: { test: true },
  });
  const ids = {
    legacy: semanticPatternId('alert-feedback'),
    guidance: semanticPatternId('contextual-guidance-alert'),
    validation: semanticPatternId('inline-validation-feedback'),
    toast: semanticPatternId('toast-notification'),
  };
  const variants = Object.fromEntries(
    candidate.implementationVariants.map((variant) => [
      variant.matcher.component,
      variant,
    ]),
  );
  const asset = ({
    id,
    component,
    subtype,
    checkpoint,
    semanticReason,
  }) => ({
    id,
    kind: 'context',
    evidenceMode: 'element-observation',
    path: `evidence/${id}.png`,
    sha256: `sha256:${id.at(-1).repeat(64)}`,
    mediaType: 'image/png',
    width: 120,
    height: 80,
    alt: `${component} runtime evidence.`,
    state: 'journey-visible',
    variantLabel: `${component} · ${subtype}`,
    crop: { x: 4, y: 5, width: 40, height: 24 },
    paintAttestation: validPaintAttestation({
      x: 4,
      y: 5,
      width: 40,
      height: 24,
    }),
    source: {
      type: 'executed-browser-journey-context',
      interfaceId: 'browser-ui',
      useCaseId: 'feedback-review',
      journeyId: 'default',
      variantId: 'default',
      executionStatus: 'successful',
      route: '/feedback',
      checkpoint,
      semanticPatternId: ids.legacy,
      semanticClassification: 'classified',
      semanticSubtype: subtype,
      semanticReason,
      patternVariantId: variants[component].id,
      elementFingerprint: id.at(-1).repeat(24),
      runtime: {
        component,
        adapter: 'generic-v1',
        accessibility: {
          text:
            subtype === 'notification-toast'
              ? 'Saved successfully'
              : '(i) Context message ×',
        },
      },
    },
  });
  const assets = [
    asset({
      id: 'feedback1',
      component: 'Alert',
      subtype: 'dialog-guidance',
      checkpoint: 'dialog-open',
      semanticReason: 'Persistent guidance is embedded in a dialog.',
    }),
    asset({
      id: 'feedback2',
      component: 'Alert',
      subtype: 'inline-alert',
      checkpoint: 'validation-failed',
      semanticReason: 'Persistent error feedback is tied to a form region.',
    }),
    asset({
      id: 'feedback3',
      component: 'Notification',
      subtype: 'notification-toast',
      checkpoint: 'save-complete',
      semanticReason: 'Transient status follows a completed event.',
    }),
    asset({
      id: 'feedback4',
      component: 'Alert',
      subtype: 'inline-alert',
      checkpoint: 'second-validation-failed',
      semanticReason: 'A new observation of persistent error feedback.',
    }),
  ];
  candidate = applyUiPatternVisualManifest(
    candidate,
    createUiPatternVisualManifest({
      source: { test: true },
      patterns: Object.values(variants).map((variant) => ({
        patternId: variant.id,
        status: 'available',
        reason: null,
        contextReason: null,
        assets: assets.filter(
          ({ source }) => source.patternVariantId === variant.id,
        ),
      })),
    }),
    {
      path: 'evidence/feedback-review.json',
      sha256: `sha256:${'d'.repeat(64)}`,
    },
  );
  const review = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    candidate.canonicalHash,
  );
  review.revision = 1;
  review.decisions[ids.legacy] = {
    status: 'approved',
    rationale: 'Preserved pre-split decision.',
    allowedContexts: ['Legacy broad feedback'],
  };
  review.version = 3;
  for (const [patternId, observationId] of [[ids.toast, 'feedback3'], [ids.validation, 'feedback2']]) {
    review.decisions[patternId] = { status: 'approved', rationale: 'Previously accepted scope.', allowedContexts: [] };
    const proof = candidate.patterns.find(({ id }) => id === patternId).visualEvidence.assets
      .find(({ id }) => id === observationId);
    review.evidenceReviews[patternId] = {
      snapshot: { [observationId]: uiPatternObservationSnapshot(proof) },
      familyDefault: { disposition: 'correct', rationale: null },
      variantDefaults: {}, observationOverrides: {},
    };
  }
  const terminal = candidate.patterns.find((pattern) =>
    !Object.values(ids).includes(pattern.id) && !pattern.primitiveReference && !pattern.supersededBy?.length &&
    pattern.matcher.kind === 'semantic-pattern');
  review.decisions[terminal.id] = { status: 'prohibited', rationale: 'Existing decision.', allowedContexts: [] };
  review.canonicalHash = '';
  review.canonicalHash = `sha256:${sha256(review)}`;
  mkdirSync(join(root, 'ux-guard'), { recursive: true });
  writeFileSync(
    join(root, DEFAULT_UI_PATTERN_PATHS.candidate),
    serializeUiPatternArtifact(candidate),
  );
  writeFileSync(
    join(root, DEFAULT_UI_PATTERN_PATHS.review),
    serializeUiPatternArtifact(review),
  );

  const { document, window } = await loadApp(t, {
    root,
    initialRoute:
      `&tab=ui-patterns&pattern=${encodeURIComponent(ids.guidance)}`,
  });
  const panel = document.getElementById('panel-ui-patterns');
  assert.match(
    panel.textContent,
    /13 approvable patterns1 superseded history record/,
  );
  for (const label of [
    'Contextual or dialog guidance alert',
    'Inline validation or error feedback',
    'Toast notification',
    'Alert and notification feedback',
  ]) {
    assert.match(panel.textContent, new RegExp(label));
  }
  assert.match(
    panel.textContent,
    /Contextual or dialog guidance alert.*1 runtime observation/s,
  );
  assert.ok(
    document.getElementById(`pattern-status-${ids.guidance}-candidate`) ??
      panel.querySelector(
        `input[name="pattern-status-${ids.guidance}"]`,
      ),
  );
  const row = (id) => panel.querySelector(`button[data-focus-key="pattern:${id}"]`);
  const detail = () => panel.querySelectorAll('section').find((node) => node.classList.contains('pattern-detail'));
  const taskFilter = () => panel.querySelector('[data-focus-key="pattern-needs-review"]');
  const next = () => detail().querySelectorAll('p').find((node) =>
    node.classList.contains('pattern-next-action')).querySelector('button');
  assert.equal(patternBadges(row(ids.toast))[0]?.textContent, 'Approved');
  assert.equal(patternBadges(row(ids.validation))[0]?.textContent, 'Review evidence');
  assert.match(row(ids.validation).textContent, /Saved decision: Approved/);
  assert.equal(patternBadges(row(ids.guidance))[0]?.textContent, 'Choose decision');
  assert.equal(patternBadges(row(ids.legacy)).length, 0);
  assert.match(row(terminal.id).textContent, /Prohibited/);
  assert.equal(patternBadges(row(terminal.id)).length, 0);
  assert.match(taskFilter().textContent, /Needs review \(2\)/);
  taskFilter().click();
  assert.match(window.location.hash, /pattern-status=needs-review/);
  assert.equal(panel.querySelectorAll('button[data-list-item]').length, 2);
  assert.equal(row(ids.toast), null);
  assert.equal(row(ids.legacy), null);
  assert.equal(row(terminal.id), null);
  row(ids.guidance).click();
  assert.match(next().parentNode.textContent, /choose and save a pattern decision/i);
  next().click();
  assert.equal(document.activeElement.id, 'pattern-decision-title');
  assert.ok(document.querySelector(`input[data-focus-key="pattern-status:${ids.guidance}:approved"]`));
  row(ids.validation).click();
  assert.match(next().parentNode.textContent, /new or changed observation/);
  next().click();
  assert.equal(document.activeElement.getAttribute('data-focus-key'), 'evidence-review:feedback4');
  const accept = detail().querySelector('[data-focus-key="evidence-accept:feedback4"]');
  assert.equal(accept.textContent, 'Accept this evidence');
  accept.click();
  assert.equal(patternBadges(row(ids.validation))[0]?.textContent, 'Save review');
  next().click();
  assert.equal(document.activeElement.id, 'save');
  document.getElementById('save').click();
  await until(() => !document.getElementById('save-confirmation').hidden, 'fresh observation saved');
  assert.match(taskFilter().textContent, /Needs review \(1\)/);
  assert.equal(row(ids.validation), null, 'the completed row leaves the action queue');
  assert.match(detail().textContent, /outside the current filters/, 'saving keeps the active review open');
  assert.equal(patternBadges(detail())[0]?.textContent, 'Approved');
  taskFilter().click();
  row(terminal.id).click();
  assert.equal(patternBadges(detail()).length, 0);
  assert.match(detail().textContent, /Prohibited/);
  assert.ok(!detail().querySelectorAll('p').some((node) => node.classList.contains('pattern-next-action')));
  row(ids.guidance).click();
  const familyDisposition = document.getElementById(
    `family-evidence-disposition-${ids.guidance}`,
  );
  familyDisposition.value = 'misclassified';
  familyDisposition.dispatchEvent(makeEvent('change'));
  const correctedTarget = document.getElementById(
    `family-evidence-target-${ids.guidance}`,
  );
  const correctedLabels = correctedTarget
    .querySelectorAll('option')
    .map(({ textContent }) => textContent);
  assert.ok(correctedLabels.includes('Inline validation or error feedback'));
  assert.ok(correctedLabels.includes('Toast notification'));
  assert.ok(!correctedLabels.includes('Alert and notification feedback'));

  panel
    .querySelectorAll('button[data-list-item]')
    .find((button) => /Alert and notification feedback/.test(button.textContent))
    .click();
  assert.match(panel.textContent, /Superseded pattern · read-only history/);
  assert.match(
    panel.textContent,
    /saved Approved decision remains preserved.*not inherited/s,
  );
  assert.match(
    panel.textContent,
    /No action is needed on this historical record/,
  );
  assert.match(detail().textContent, /Contextual or dialog guidance alert · No saved decision/);
  assert.match(detail().textContent, /Toast notification · Saved decision: Approved/);
  assert.equal(patternBadges(detail()).length, 0);
  detail().querySelectorAll('button').find((button) => button.textContent === 'Toast notification').click();
  assert.equal(document.getElementById('pattern-detail-title').textContent, 'Toast notification');
  assert.equal(document.activeElement.id, 'pattern-detail-title');
  row(ids.legacy).click();
  assert.equal(
    panel
      .querySelectorAll('fieldset')
      .some((fieldset) =>
        fieldset.classList.contains('pattern-decisions'),
      ),
    false,
  );
});

test('Boolean taxonomy renders independent behavior families and a read-only superseded reconciliation record', async (t) => {
  const root = prepared(reviewRepo()).root;
  const sourceUsage = (component, line) => ({
    component,
    props: {},
    file: 'src/Choices.tsx',
    line,
    column: 1,
  });
  let candidate = createUiPatternCandidate({
    scan: {
      files: ['src/Choices.tsx'],
      componentUsages: [
        sourceUsage('Checkbox', 1),
        sourceUsage('Switch', 2),
        sourceUsage('Radio', 3),
      ],
      occurrences: [],
    },
    config: {
      patterns: {
        components: { module: '@generic/ui' },
        semantic: { profile: 'design-system-v1' },
      },
    },
    baseline: { debt: {} },
    source: { test: true },
  });
  const ids = {
    legacy: semanticPatternId('boolean-choice-field'),
    checkbox: semanticPatternId('checkbox-selection'),
    switch: semanticPatternId('switch-toggle'),
    radio: semanticPatternId('radio-choice-group'),
  };
  const variants = Object.fromEntries(
    candidate.implementationVariants.map((variant) => [
      variant.matcher.component,
      variant,
    ]),
  );
  const asset = ({
    id,
    component,
    checkpoint,
    role,
  }) => ({
    id,
    kind: 'context',
    evidenceMode: 'element-observation',
    path: `evidence/${id}.png`,
    sha256: `sha256:${id.at(-1).repeat(64)}`,
    mediaType: 'image/png',
    width: 120,
    height: 80,
    alt: `${component} runtime evidence.`,
    state: 'journey-visible',
    variantLabel: `${component} · ${checkpoint}`,
    crop: { x: 4, y: 5, width: 40, height: 24 },
    paintAttestation: validPaintAttestation({
      x: 4,
      y: 5,
      width: 40,
      height: 24,
    }),
    source: {
      type: 'executed-browser-journey-context',
      interfaceId: 'browser-ui',
      useCaseId: 'choice-review',
      journeyId: 'default',
      variantId: 'default',
      executionStatus: 'successful',
      route: '/choices',
      checkpoint,
      semanticPatternId: ids.legacy,
      semanticClassification: 'classified',
      semanticSubtype: null,
      semanticReason:
        'Normalized runtime control identity establishes the interaction behavior.',
      patternVariantId: variants[component].id,
      elementFingerprint: id.at(-1).repeat(24),
      runtime: {
        component,
        adapter: 'generic-v1',
        role,
      },
    },
  });
  const assets = [
    asset({
      id: 'choice1',
      component: 'Checkbox',
      checkpoint: 'checkbox-visible',
      role: 'checkbox',
    }),
    asset({
      id: 'choice2',
      component: 'Switch',
      checkpoint: 'switch-visible',
      role: 'switch',
    }),
    asset({
      id: 'choice3',
      component: 'Radio',
      checkpoint: 'radio-visible',
      role: 'radio',
    }),
  ];
  candidate = applyUiPatternVisualManifest(
    candidate,
    createUiPatternVisualManifest({
      source: { test: true },
      patterns: Object.values(variants).map((variant) => ({
        patternId: variant.id,
        status: 'available',
        reason: null,
        contextReason: null,
        assets: assets.filter(
          ({ source }) => source.patternVariantId === variant.id,
        ),
      })),
    }),
    {
      path: 'evidence/choice-review.json',
      sha256: `sha256:${'7'.repeat(64)}`,
    },
  );
  const review = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    candidate.canonicalHash,
  );
  review.revision = 1;
  review.decisions[ids.legacy] = {
    status: 'approved',
    rationale: 'Preserved pre-split Boolean decision.',
    allowedContexts: ['Legacy broad controls'],
  };
  review.canonicalHash = '';
  review.canonicalHash = `sha256:${sha256(review)}`;
  mkdirSync(join(root, 'ux-guard'), { recursive: true });
  writeFileSync(
    join(root, DEFAULT_UI_PATTERN_PATHS.candidate),
    serializeUiPatternArtifact(candidate),
  );
  writeFileSync(
    join(root, DEFAULT_UI_PATTERN_PATHS.review),
    serializeUiPatternArtifact(review),
  );

  const { document } = await loadApp(t, {
    root,
    initialRoute:
      `&tab=ui-patterns&pattern=${encodeURIComponent(ids.checkbox)}`,
  });
  const panel = document.getElementById('panel-ui-patterns');
  assert.match(
    panel.textContent,
    /13 approvable patterns1 superseded history record/,
  );
  for (const label of [
    'Checkbox selection',
    'Switch or toggle',
    'Radio single-choice group',
    'Boolean and single-choice field',
  ]) {
    assert.match(panel.textContent, new RegExp(label));
  }
  assert.match(
    panel.textContent,
    /Checkbox selection.*1 runtime observation/s,
  );
  assert.match(
    panel.textContent,
    /Stages an independent checked selection/,
  );
  assert.ok(
    document.getElementById(
      `family-evidence-disposition-${ids.checkbox}`,
    ),
  );
  assert.ok(
    document.getElementById(
      `variant-disposition-${variants.Checkbox.id}`,
    ),
  );
  panel
    .querySelectorAll('button')
    .find((button) => /Expand all visible \(1\)/.test(button.textContent))
    .click();
  assert.ok(document.getElementById('evidence-disposition-choice1'));
  const familyDisposition = document.getElementById(
    `family-evidence-disposition-${ids.checkbox}`,
  );
  familyDisposition.value = 'misclassified';
  familyDisposition.dispatchEvent(makeEvent('change'));
  const correctedLabels = document
    .getElementById(`family-evidence-target-${ids.checkbox}`)
    .querySelectorAll('option')
    .map(({ textContent }) => textContent);
  assert.ok(correctedLabels.includes('Switch or toggle'));
  assert.ok(correctedLabels.includes('Radio single-choice group'));
  assert.ok(!correctedLabels.includes('Boolean and single-choice field'));

  panel
    .querySelectorAll('button[data-list-item]')
    .find((button) =>
      /Boolean and single-choice field/.test(button.textContent),
    )
    .click();
  assert.match(panel.textContent, /Superseded pattern · read-only history/);
  assert.match(
    panel.textContent,
    /saved Approved decision remains preserved.*not inherited/s,
  );
  assert.match(
    panel.textContent,
    /Checkboxes stage independent form selections, switches change an immediate binary state, and radio groups choose one mutually exclusive option/,
  );
  assert.equal(
    panel
      .querySelectorAll('fieldset')
      .some((fieldset) =>
        fieldset.classList.contains('pattern-decisions'),
      ),
    false,
  );
});

test('direct-route entry points edit, persist, and reject malformed paths accessibly', async (t) => {
  const { document, root } = await loadApp(t);
  let starts = document.getElementById('field-starts');
  starts.value = 'route: /login';
  starts.focus();
  starts.dispatchEvent(makeEvent('input'));
  await until(
    () =>
      document.getElementById('field-starts').value === 'route: /login' &&
      document.getElementById('decision-approve').disabled === false,
    'direct-route edit',
  );
  assert.equal(document.activeElement, document.getElementById('field-starts'));
  assert.equal(document.getElementById('field-starts').getAttribute('aria-invalid'), null);
  assert.equal(document.getElementById('decision-approve').disabled, false);

  document.getElementById('save').click();
  await until(() => /Saved revision 1/.test(document.getElementById('save-confirmation').textContent), 'direct-route save');
  const saved = JSON.parse(readFileSync(join(root, DEFAULT_REVIEW_PATHS.review), 'utf8'));
  assert.deepEqual(saved.proposals['review-dashboard'].fields.starts, [{ entry: 'route', route: '/login' }]);

  starts = document.getElementById('field-starts');
  starts.value = 'route: /login?next=/dashboard';
  starts.focus();
  starts.dispatchEvent(makeEvent('input'));
  assert.equal(document.activeElement, document.getElementById('field-starts'));
  assert.equal(document.getElementById('field-starts').getAttribute('aria-invalid'), 'true');
  assert.match(document.getElementById('field-starts-error').textContent, /canonical/);
  assert.ok(document.getElementById('field-starts').getAttribute('aria-describedby').includes('field-starts-error'));
  assert.equal(document.getElementById('decision-approve').disabled, true);
  assert.equal(document.getElementById('save').disabled, true);
});

test('tabs and lists follow the arrow, Home, and End keyboard pattern', async (t) => {
  const { document } = await loadApp(t);
  const tab = (name) => document.getElementById(`tab-${name}`);
  tab('summary').focus();
  assert.equal(key(tab('summary'), 'ArrowRight').defaultPrevented, true);
  assert.equal(document.activeElement, tab('use-cases'));
  assert.equal(tab('use-cases').getAttribute('aria-selected'), 'true');
  assert.equal(document.getElementById('panel-use-cases').hidden, false);
  assert.equal(document.getElementById('panel-summary').hidden, true);
  assert.equal(tab('summary').tabIndex, -1);
  key(document.activeElement, 'End');
  assert.equal(document.activeElement, tab('audit'));
  key(document.activeElement, 'ArrowRight');
  assert.equal(document.activeElement, tab('summary'));
  key(document.activeElement, 'ArrowLeft');
  assert.equal(document.activeElement, tab('audit'));
  key(document.activeElement, 'Home');
  assert.equal(document.activeElement, tab('summary'));
  assert.equal(key(document.activeElement, 'Enter').defaultPrevented, false);

  const items = () => document.getElementById('panel-use-cases').querySelectorAll('button[data-list-item]');
  const first = items()[0];
  first.focus();
  key(first, 'ArrowDown');
  assert.equal(document.activeElement, items()[1]);
  key(document.activeElement, 'End');
  assert.equal(document.activeElement, items().at(-1));
  key(document.activeElement, 'ArrowDown');
  assert.equal(document.activeElement, items().at(-1), 'arrow keys stop at the end of the list');
  key(document.activeElement, 'Home');
  assert.equal(document.activeElement, items()[0]);
});

test('the Audit tab shows the saved advisory result and excludes unsaved edits', async (t) => {
  const root = prepared(reviewRepo()).root;
  const ctx = context(root);
  const patternCandidate = createUiPatternCandidate({
    scan: {
      files: ['src/App.tsx'],
      componentUsages: [
        {
          component: 'Button',
          props: {},
          file: 'src/App.tsx',
          line: 1,
          column: 1,
        },
      ],
      occurrences: [],
    },
    config: { patterns: { components: { module: '@generic/ui' } } },
    baseline: {
      debt: {
        'inline-style': {},
        'px-literal': {},
        'raw-button': {},
        'icon-library': {},
        'hard-coded-color': {},
      },
    },
    source: { test: true },
  });
  const savedPatternReview = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    patternCandidate.canonicalHash,
  );
  savedPatternReview.revision = 6;
  savedPatternReview.canonicalHash = '';
  savedPatternReview.canonicalHash = `sha256:${sha256(savedPatternReview)}`;
  mkdirSync(join(root, 'ux-guard'), { recursive: true });
  writeFileSync(
    join(root, DEFAULT_UI_PATTERN_PATHS.candidate),
    serializeUiPatternArtifact(patternCandidate),
  );
  writeFileSync(
    join(root, DEFAULT_UI_PATTERN_PATHS.review),
    serializeUiPatternArtifact(savedPatternReview),
  );
  let releaseAudit;
  const auditGate = new Promise((resolve) => {
    releaseAudit = resolve;
  });
  let auditLoads = 0;
  saveReview(ctx, {
    ...freshReview(ctx),
    proposals: { 'review-dashboard': { action: 'approve' } },
  });
  const before = listFiles(root);
  const { document, window, server, clipboard } = await loadApp(t, {
    root,
    audit: () => {
      auditLoads++;
      const saved = reviewAuditFixture(ctx);
      saved.controls.audit.reviewedCatalog = { candidate: {} };
      return saved;
    },
    wrapFetch: (request) => async (path, init) => {
      const response = await request(path, init);
      if (path === '/api/audit') await auditGate;
      if (path === '/api/state') {
        return Response.json({ ...await response.json(), evidenceDraft: true });
      }
      return response;
    },
    initialRoute:
      '&tab=audit&audit-area=use-cases&use-case=review-dashboard',
  });

  assert.equal(
    document.getElementById('tab-audit').getAttribute('aria-selected'),
    'true',
    'the audit tab is selected before its asynchronous data arrives',
  );
  assert.equal(
    window.location.hash,
    '#tab=audit&audit-area=use-cases&use-case=review-dashboard',
    'the private token is removed without discarding the explicit audit route',
  );
  assert.equal(
    document.activeElement,
    document.body,
    'a cold deep link does not steal focus while audit data loads',
  );
  assert.equal(document.getElementById('review-navigation').hidden, false);
  assert.match(document.getElementById('panel-audit').textContent, /Evaluating the exact saved revision/);
  releaseAudit();
  await until(
    () =>
      /Browser UI, Agentic, and API are independent/i.test(
        document.getElementById('panel-audit').textContent,
      ),
    'saved audit render',
  );
  assert.equal(
    document.getElementById('tab-audit').getAttribute('aria-selected'),
    'true',
    'the audit route opens the redesigned view directly',
  );
  assert.equal(
    document
      .querySelector(
        'button[data-focus-key="audit-use-case:review-dashboard"]',
      )
      .getAttribute('aria-current'),
    'true',
    'the route opens the exact use-case audit row',
  );
  assert.equal(
    document.activeElement,
    document.body,
    'the async audit render keeps the user’s existing focus',
  );
  const audit = document.getElementById('panel-audit');
  assert.match(audit.textContent, /Read-only advisory view/);
  assert.match(audit.textContent, /enforcement (?:is|are) off/);
  assert.match(audit.textContent, /OverviewUse casesSurfaces & workflowsUI patternsCatalog & evidence/);
  assert.match(audit.textContent, /Browser UI, Agentic, and API are independent/);
  document.getElementById('audit-area-tab-ui-patterns').click();
  assert.match(audit.textContent, /uses the saved pattern catalog and its archived proof.*current Evidence draft is separate/);
  document.getElementById('audit-area-tab-catalog-evidence').click();
  const refresh = audit.querySelector('button[data-focus-key="refresh-audit"]');
  assert.equal(refresh.textContent, 'Refresh saved audit');
  refresh.click();
  await until(() => auditLoads === 2 &&
    audit.querySelector('button[data-focus-key="refresh-audit"]')?.textContent === 'Refresh saved audit',
  'saved Audit refresh');
  document.getElementById('audit-area-tab-overview').click();
  const refreshBanner = document.getElementById('audit-refresh-banner');
  assert.match(refreshBanner.textContent, /Audit refresh required/);
  assert.match(
    refreshBanner.textContent,
    /Intent revision 1 · Pattern review revision 6\. The saved intent has not yet been evaluated with provably refreshed discovery and evidence/,
  );
  assert.match(refreshBanner.textContent, /Policy, catalog activation.*enforcement remain separate and inactive/);
  const promptDisclosure = document.getElementById(
    'audit-rerun-prompt-disclosure',
  );
  assert.equal(
    promptDisclosure.hasAttribute('open'),
    false,
    'the giant prompt fallback is collapsed by default',
  );
  const rerunPrompt = document.querySelector(
    'pre[aria-label="Audit rerun prompt"]',
  );
  assert.ok(rerunPrompt, 'the banner retains a selectable fallback prompt');
  assert.match(rerunPrompt.textContent, /UX_GUARD_AUDIT_RERUN_CONTEXT_V1 /);
  const contextLine = rerunPrompt.textContent
    .split('\n')
    .find((line) => line.startsWith('UX_GUARD_AUDIT_RERUN_CONTEXT_V1 '));
  assert.ok(contextLine, 'the prompt includes machine-readable rerun context');
  const rerunContext = JSON.parse(
    contextLine.slice('UX_GUARD_AUDIT_RERUN_CONTEXT_V1 '.length),
  );
  assert.equal(rerunContext.repositoryRoot, root);
  assert.match(rerunPrompt.textContent, /"mode":"update"/);
  assert.match(rerunPrompt.textContent, /"revision":1/);
  assert.doesNotMatch(rerunPrompt.textContent, new RegExp(server.token));
  assert.doesNotMatch(rerunPrompt.textContent, /#token=|127\.0\.0\.1:/);
  const copyRerun = document.querySelector(
    'button[data-focus-key="copy-audit-rerun-prompt-banner"]',
  );
  assert.equal(copyRerun.textContent, 'Copy audit rerun prompt');
  copyRerun.click();
  await until(() => clipboard.writes.length === 1, 'rerun prompt copy');
  assert.equal(clipboard.writes[0], rerunPrompt.textContent);
  assert.equal(
    promptDisclosure.hasAttribute('open'),
    false,
    'copy works without expanding the fallback prompt',
  );
  await until(
    () => /Paste it into Cursor or Claude/.test(
      document.getElementById('status').textContent,
    ),
    'rerun prompt copy feedback',
  );
  clipboard.denied = true;
  copyRerun.click();
  await until(
    () => /selectable audit rerun prompt is now expanded and focused/i.test(
      document.getElementById('status').textContent,
    ),
    'rerun prompt clipboard fallback',
  );
  assert.equal(promptDisclosure.hasAttribute('open'), true);
  assert.equal(
    document.querySelector('pre[aria-label="Audit rerun prompt"]').textContent,
    rerunPrompt.textContent,
    'clipboard denial leaves selectable plain text visible',
  );
  assert.equal(document.activeElement, rerunPrompt);
  clipboard.denied = false;
  document.getElementById('audit-area-tab-use-cases').click();
  assert.match(audit.textContent, /AgenticEvidence needed/);
  assert.doesNotMatch(audit.textContent, /Not auditable/);
  assert.match(audit.textContent, /APIFailed \(local evidence\)/);
  assert.match(audit.textContent, /EvidenceFailed current execution/);
  assert.match(audit.textContent, /Evidence provenanceLocal audit run/);
  assert.match(audit.textContent, /EnforceabilityReview\/scoring only/);
  assert.match(
    audit.textContent,
    /Product behavior failure observed by an executed assertion/i,
  );
  assert.match(audit.textContent, /Why this score is 0/i);
  assert.match(audit.textContent, /Outcome failed · Score 0/i);
  assert.match(
    audit.textContent,
    /Failed outcome: 0 when compatible executed evidence proves a required journey outcome failed/i,
  );
  assert.match(audit.textContent, /Compliance\s*not-specified/i);
  assert.match(audit.textContent, /not scored/i);
  const mixedTokens = audit
    .querySelectorAll('li')
    .filter(({ className }) => className.includes('outcome-token'));
  const authenticationTokens = mixedTokens.filter(({ textContent }) =>
    /Authentication passed/.test(textContent),
  );
  const failedResponseTokens = mixedTokens.filter(({ textContent }) =>
    /Dashboard response failed/.test(textContent),
  );
  assert.ok(authenticationTokens.length > 0);
  assert.ok(
    authenticationTokens.every(({ className }) =>
      className.includes('outcome-positive'),
    ),
    'passed checks use positive token styling',
  );
  assert.ok(failedResponseTokens.length > 0);
  assert.ok(
    failedResponseTokens.every(({ className }) =>
      className.includes('outcome-negative'),
    ),
    'failed checks use negative token styling',
  );
  assert.ok(
    audit
      .querySelectorAll('ul[aria-label]')
      .some(
        (list) =>
          ['Named check summary', 'Named check results'].includes(
            list.getAttribute('aria-label'),
          ),
      ),
    'named check lists expose screen-reader labels',
  );
  assert.match(audit.textContent, /Approved in saved review, not active/);
  assert.match(audit.textContent, /1 pending definition/);
  audit
    .querySelector('button[data-focus-key="audit-use-case:create-record"]')
    .click();
  assert.match(
    audit.textContent,
    /AgenticPassed \(local evidence\)/,
  );
  const compactOutcomeLists = audit
    .querySelectorAll('ul[aria-label="Named check summary"]');
  const repeatedSummary = compactOutcomeLists.find((list) =>
    /Edit passed · 2 variants/.test(list.textContent),
  );
  assert.ok(repeatedSummary, 'repeated variant checks are compacted once');
  const passedTokens = repeatedSummary
    .querySelectorAll('li')
    .filter(({ className }) => className.includes('outcome-token'));
  assert.equal(
    passedTokens.filter(({ textContent }) => /Edit passed/.test(textContent))
      .length,
    1,
  );
  assert.ok(
    passedTokens.every(
      ({ className }) =>
        className.includes('outcome-positive') &&
        !className.includes('outcome-negative'),
    ),
    'all-passed summaries never receive error styling',
  );
  assert.match(audit.textContent, /EvidenceSuccessful current execution/);
  assert.match(audit.textContent, /Score pending target values/);
  assert.match(
    audit.textContent,
    /Explicit at-most target values are the sole missing score prerequisite/,
  );
  assert.match(
    audit.textContent,
    /no additional mapping approval is required/i,
  );
  const targetProposal = audit
    .querySelectorAll('details')
    .find((detail) => detail.classList.contains('target-proposal'));
  assert.ok(targetProposal);
  assert.match(
    targetProposal.textContent,
    /journeyRef=journey\.create-record\.agentic\.console-mcp-tools/,
  );
  assert.match(
    targetProposal.textContent,
    /metric=steps; operator=at-most; value=<required>; observedValue=5/,
  );
  const scoreBreakdown = audit
    .querySelectorAll('details')
    .find((detail) => detail.classList.contains('score-breakdown'));
  assert.ok(scoreBreakdown, 'a numerical interface score has a details disclosure');
  const scoreSummary = scoreBreakdown.querySelector('summary');
  assert.equal(scoreSummary.tabIndex, 0);
  assert.match(scoreSummary.getAttribute('aria-label'), /Score 60 out of 100/);
  const scoreExplanation = scoreBreakdown
    .querySelectorAll('div')
    .find((element) => element.classList.contains('score-explanation'));
  assert.ok(scoreExplanation);
  assert.match(scoreExplanation.textContent, /Why this score is 60/);
  assert.match(scoreExplanation.textContent, /Strong results cannot hide a weak one/);
  assert.match(scoreExplanation.textContent, /Standard creation path/);
  assert.match(scoreExplanation.textContent, /Edited fields5 \/ 3Missed/);
  assert.doesNotMatch(scoreExplanation.textContent, /journey\./);
  assert.doesNotMatch(scoreExplanation.textContent, /sha256|[a-f0-9]{40,64}/i);
  const technical = scoreBreakdown
    .querySelectorAll('details')
    .find((detail) => detail.classList.contains('score-technical'));
  assert.ok(technical);
  assert.equal(technical.hasAttribute('open'), false);
  assert.match(technical.textContent, /ux-guard-numerical-score v1/);
  assert.match(technical.textContent, /round\(100 \* target \/ actual\)/);
  assert.match(technical.textContent, /working-tree-reviewed-targets/);
  assert.match(technical.textContent, /Evidence provenance: Local audit run/);
  assert.match(technical.textContent, /test-results\/browser-ui\.json/);
  assert.match(technical.textContent, /journey\.create-record\.standard/);
  assert.doesNotMatch(scoreExplanation.textContent, /weight/i);
  scoreBreakdown.dispatchEvent(makeEvent('mouseenter'));
  assert.equal(scoreBreakdown.hasAttribute('open'), true);
  assert.equal(scoreBreakdown.hasAttribute('data-hover-opened'), true);
  scoreBreakdown.dispatchEvent(makeEvent('mouseleave'));
  assert.equal(scoreBreakdown.hasAttribute('open'), false);
  scoreBreakdown.dispatchEvent(makeEvent('mouseenter'));
  scoreSummary.click();
  assert.equal(scoreBreakdown.hasAttribute('open'), true);
  assert.equal(scoreBreakdown.hasAttribute('data-hover-opened'), false);
  scoreBreakdown.setAttribute('open', '');
  const escape = key(technical, 'Escape');
  assert.equal(escape.defaultPrevented, true);
  assert.equal(scoreBreakdown.hasAttribute('open'), false);
  assert.equal(document.activeElement, scoreSummary);
  assert.deepEqual(auditLabels(document), []);
  assert.deepEqual(listFiles(root), before, 'Audit GET writes no repository files');
  const interfaceFilter = document.getElementById('audit-interface');
  interfaceFilter.value = 'agentic';
  interfaceFilter.dispatchEvent(makeEvent('change'));
  const statusFilter = document.getElementById('audit-status');
  statusFilter.value = 'passed';
  statusFilter.dispatchEvent(makeEvent('change'));
  let filteredRows = document
    .getElementById('panel-audit')
    .querySelectorAll('button[data-list-item]');
  assert.equal(filteredRows.length, 1);
  assert.match(filteredRows[0].textContent, /Passed \(local evidence\)/);
  statusFilter.value = 'all';
  statusFilter.dispatchEvent(makeEvent('change'));
  filteredRows = document
    .getElementById('panel-audit')
    .querySelectorAll('button[data-list-item]');
  assert.equal(filteredRows.length, 2);
  filteredRows[0].focus();
  key(filteredRows[0], 'ArrowDown');
  assert.equal(
    document.activeElement.getAttribute('data-focus-key'),
    'audit-use-case:review-dashboard',
  );

  document.getElementById('tab-use-cases').click();
  showUseCases(document, 'approved');
  document
    .getElementById('panel-use-cases')
    .querySelectorAll('button[data-list-item]')
    .find((button) => /Review the dashboard/.test(button.textContent))
    .click();
  const viewAudit = document.querySelector(
    'button[data-focus-key="view-audit:review-dashboard"]',
  );
  assert.ok(viewAudit, 'approved use cases expose an audit deep link');
  viewAudit.click();
  assert.equal(
    document.getElementById('tab-audit').getAttribute('aria-selected'),
    'true',
  );
  assert.equal(
    document.activeElement.getAttribute('data-focus-key'),
    'audit-use-case:review-dashboard',
  );
  assert.equal(
    window.location.hash,
    '#tab=audit&audit-area=use-cases&use-case=review-dashboard',
    'View audit and direct audit entry use the same route state',
  );
  await until(
    () => /Definition status: Approved in saved review/.test(audit.textContent),
    'audit deep link rechecks the saved revision before rendering',
  );
  assert.match(
    document.getElementById('panel-audit').textContent,
    /Definition status: Approved in saved review/,
  );

  document.getElementById('tab-use-cases').click();
  showUseCases(document, 'needs-review');
  document
    .getElementById('panel-use-cases')
    .querySelectorAll('button[data-list-item]')
    .find((button) => /Archive a record/.test(button.textContent))
    .click();
  assert.match(
    document.getElementById('panel-use-cases').textContent,
    /definition is still pending and is not in the saved preview audit/i,
  );
  const goal = document.getElementById('field-goal');
  goal.value = 'An unsaved goal that must not enter the audit.';
  goal.dispatchEvent(makeEvent('input'));
  document.getElementById('tab-audit').click();
  assert.match(
    document.getElementById('panel-audit').textContent,
    /Unsaved edits are not included/,
  );
  assert.doesNotMatch(
    document.getElementById('panel-audit').textContent,
    /An unsaved goal that must not enter the audit/,
  );
  assert.deepEqual(listFiles(root), before);
});

test('Audit area routes, nested tabs, history, and main-tab status links stay aligned', async (t) => {
  const root = prepared(reviewRepo()).root;
  const ctx = context(root);
  saveReview(ctx, freshReview(ctx));
  const candidate = createUiPatternCandidate({
    scan: {
      files: ['src/App.tsx'],
      componentUsages: [
        {
          component: 'Button',
          props: { size: 'sm', variant: 'filled' },
          file: 'src/App.tsx',
          line: 12,
          column: 5,
        },
      ],
      occurrences: [],
    },
    config: { patterns: { components: { module: '@generic/ui' } } },
    baseline: { debt: {} },
    source: { test: true },
  });
  const patternId = candidate.patterns[0].id;
  const patternReview = emptyUiPatternReview(
    DEFAULT_UI_PATTERN_PATHS.candidate,
    candidate.canonicalHash,
  );
  mkdirSync(join(root, 'ux-guard'), { recursive: true });
  writeFileSync(
    join(root, DEFAULT_UI_PATTERN_PATHS.candidate),
    serializeUiPatternArtifact(candidate),
  );
  writeFileSync(
    join(root, DEFAULT_UI_PATTERN_PATHS.review),
    serializeUiPatternArtifact(patternReview),
  );
  const fixture = reviewAuditFixture(ctx);
  fixture.controls.audit.compliance.results[0].patternId = patternId;
  const markerPath = reviewRerunMarkerPath(ctx.reviewPath);
  startReviewRerun({
    root,
    markerPath,
    audit: fixture,
    review: ctx.review,
  });
  completeReviewRerun({
    root,
    markerPath,
    audit: fixture,
    review: ctx.review,
  });
  const { document, window } = await loadApp(t, {
    root,
    audit: () => fixture,
    initialRoute: '&tab=audit&audit-area=overview',
  });
  await until(
    () => /Each card summarizes one declaration area/.test(
      document.getElementById('panel-audit').textContent,
    ),
    'audit overview',
  );
  assert.match(
    document.getElementById('audit-refresh-banner').textContent,
    /Audit refreshed; gaps remain/,
  );
  assert.doesNotMatch(
    document.getElementById('audit-refresh-banner').textContent,
    /Audit refresh required/,
  );

  const audit = document.getElementById('panel-audit');
  const overviewCards = audit
    .querySelectorAll('article')
    .filter(({ className }) => className.includes('audit-overview-card'));
  assert.equal(overviewCards.length, 4);
  assert.match(audit.textContent, /Good \d+Needs attention \d+/);
  assert.match(overviewCards[2].textContent, /UI patternsGood \d+Other report results \d+.*not count owner tasks/);
  assert.doesNotMatch(overviewCards[2].textContent, /Needs attention/);
  assert.equal(document.getElementById('audit-search'), null);
  assert.doesNotMatch(audit.textContent, /Technical evidence and provenance/);

  const areaTabs = audit.querySelectorAll('button[role="tab"]');
  assert.equal(areaTabs.length, 5);
  assert.deepEqual(
    areaTabs.map((tab) => tab.getAttribute('aria-selected')),
    ['true', 'false', 'false', 'false', 'false'],
  );
  const nextArea = key(document.getElementById('audit-area-tab-overview'), 'ArrowRight');
  assert.equal(nextArea.defaultPrevented, true);
  assert.equal(document.activeElement.id, 'audit-area-tab-use-cases');
  assert.equal(
    window.location.hash,
    '#tab=audit&audit-area=use-cases',
  );
  assert.match(audit.textContent, /Browser UI, Agentic, and API are independent/);

  window.history.back();
  assert.equal(
    document.getElementById('audit-area-tab-overview').getAttribute('aria-selected'),
    'true',
  );
  assert.match(audit.textContent, /Each card summarizes one declaration area/);
  window.history.forward();
  assert.equal(
    document.getElementById('audit-area-tab-use-cases').getAttribute('aria-selected'),
    'true',
  );

  document.getElementById('audit-area-tab-surfaces').click();
  const bulkImport = audit.querySelector(
    'button[data-focus-key="audit-subject:workflow:bulk-import"]',
  );
  assert.ok(bulkImport);
  bulkImport.click();
  assert.equal(
    window.location.hash,
    '#tab=audit&audit-area=surfaces&subject=workflow%3Abulk-import',
  );
  await until(() => /Ownership is unclear/.test(audit.textContent), 'rechecked surface Audit');
  assert.match(audit.textContent, /Ownership is unclear/);

  document.getElementById('tab-coverage').click();
  document
    .getElementById('panel-coverage')
    .querySelectorAll('button[data-list-item]')
    .find((button) => /Bulk import/.test(button.textContent))
    .click();
  const surfaceStatusLink = document
    .getElementById('panel-coverage')
    .querySelectorAll('button')
    .find((button) => button.textContent === 'View surfaces/workflows audit');
  assert.ok(surfaceStatusLink);
  surfaceStatusLink.click();
  assert.equal(
    window.location.hash,
    '#tab=audit&audit-area=surfaces&subject=workflow%3Abulk-import',
  );
  await until(() => /Ownership is unclear/.test(audit.textContent), 'reopened surface Audit');
  assert.match(audit.textContent, /Ownership is unclear/);

  document.getElementById('audit-area-tab-ui-patterns').click();
  const patternRow = audit.querySelector(
    `button[data-focus-key="audit-pattern:${patternId}"]`,
  );
  assert.ok(patternRow);
  assert.equal(patternBadges(patternRow).length, 0);
  assert.match(audit.textContent, /not an owner-action queue/);
  patternRow.click();
  assert.equal(
    window.location.hash,
    `#tab=audit&audit-area=ui-patterns&pattern=${patternId}`,
  );
  assert.match(audit.textContent, /Pending classification/);
  assert.deepEqual(auditLabels(document), []);

  document.getElementById('tab-ui-patterns').click();
  const patternStatusLink = document
    .getElementById('panel-ui-patterns')
    .querySelectorAll('button')
    .find((button) => button.textContent === 'View UI-pattern audit');
  assert.ok(patternStatusLink);
  patternStatusLink.click();
  assert.equal(
    window.location.hash,
    `#tab=audit&audit-area=ui-patterns&pattern=${patternId}`,
  );

  await until(() => /Pending classification/.test(audit.textContent), 'rechecked pattern Audit');
  document.getElementById('audit-area-tab-catalog-evidence').click();
  assert.match(audit.textContent, /Catalog activationOff/);
  const provenance = audit
    .querySelectorAll('details')
    .find(({ textContent }) => /Technical evidence and provenance/.test(textContent));
  assert.ok(provenance);
  assert.equal(provenance.hasAttribute('open'), false);

  document.getElementById('tab-preview').click();
  const catalogStatusLink = document
    .getElementById('panel-preview')
    .querySelectorAll('button')
    .find((button) => button.textContent === 'View catalog/evidence audit');
  assert.ok(catalogStatusLink);
  catalogStatusLink.click();
  assert.equal(
    window.location.hash,
    '#tab=audit&audit-area=catalog-evidence',
  );
});

test('incomplete discovery drafts lead with completion and require explicit approval', async (t) => {
  const { document, root } = await loadApp(t);
  document
    .getElementById('panel-use-cases')
    .querySelectorAll('button[data-list-item]')
    .find((button) => /Archive a record/.test(button.textContent))
    .click();

  assert.equal(document.getElementById('decision-approve'), null);
  assert.match(document.getElementById('complete-draft-title').textContent, /Complete this draft/);
  assert.match(document.getElementById('panel-use-cases').textContent, /approved when Goal, Customer Outcomes/);
  const goalLink = document.querySelector('button[data-focus-key="missing:goal"]');
  goalLink.click();
  assert.equal(document.activeElement, document.getElementById('field-goal'));

  const goal = document.getElementById('field-goal');
  goal.value = 'Remove an old record from active work.';
  goal.dispatchEvent(makeEvent('input'));
  const success = document.getElementById('field-success');
  success.value = 'The record is archived.';
  success.dispatchEvent(makeEvent('input'));
  await until(() => /Draft completion · still Undecided/.test(document.getElementById('panel-use-cases').textContent), 'draft completion');
  assert.equal(document.getElementById('decision-pending').checked, true);
  assert.equal(document.getElementById('decision-revise').disabled, false);
  assert.equal(document.querySelector('label[for="decision-revise"]').textContent, 'Approve completed use case');
  assert.match(document.getElementById('decision-revise-help').textContent, /Approve the completed definition with Goal, Customer Outcomes/);

  document.getElementById('save').click();
  await until(() => /Saved revision 1/.test(document.getElementById('save-confirmation').textContent), 'draft save');
  let saved = JSON.parse(readFileSync(join(root, DEFAULT_REVIEW_PATHS.review), 'utf8'));
  assert.equal(saved.proposals['archive-record'].action, 'pending');
  assert.equal(saved.proposals['archive-record'].fields.goal, 'Remove an old record from active work.');

  const revise = document.getElementById('decision-revise');
  revise.checked = true;
  revise.dispatchEvent(makeEvent('change'));
  await until(
    () => /Approved completed definition/.test(document.getElementById('panel-use-cases').textContent),
    'explicit completed-use-case acceptance',
  );
  assert.match(document.getElementById('panel-use-cases').textContent, /Approved completed definition/);
  document.getElementById('save').click();
  await until(() => /Saved revision 2/.test(document.getElementById('save-confirmation').textContent), 'approved revision save');
  saved = JSON.parse(readFileSync(join(root, DEFAULT_REVIEW_PATHS.review), 'utf8'));
  assert.equal(saved.proposals['archive-record'].action, 'revise');
  assert.deepEqual(Object.keys(saved.proposals['archive-record'].fields), ['goal', 'success']);

  document
    .querySelector('button[data-focus-key="add-use-case"]')
    .click();
  await until(
    () => /Added during review/.test(document.getElementById('panel-use-cases').textContent),
    'owner-added draft',
  );
  assert.equal(document.getElementById('decision-pending').checked, true);
  assert.equal(document.getElementById('decision-approve').disabled, true);
  assert.match(
    document.getElementById('panel-use-cases').textContent,
    /Still Undecided. Saving preserves this draft but does not approve it/,
  );
  assert.ok(document.querySelector('button[data-focus-key="remove-added"]'));

  for (const [id, value] of [
    ['field-persona', 'Storage administrator'],
    ['field-goal', 'Manage storage service offerings.'],
    ['field-success', 'The intended offerings are available.'],
  ]) {
    const control = document.getElementById(id);
    control.value = value;
    control.dispatchEvent(makeEvent('input'));
  }
  for (const [id, value] of [
    ['field-tier', 'primary'],
    ['field-effect', 'change'],
  ]) {
    const control = document.getElementById(id);
    control.value = value;
    control.dispatchEvent(makeEvent('change'));
  }
  await until(
    () => document.querySelector('button[data-focus-key="missing:narrativeJourneys"]'),
    'journey is required for a newly authored definition',
  );
  assert.equal(document.getElementById('decision-approve').disabled, true);
  assert.match(document.getElementById('field-persona-help').textContent, /Whose problem/);
  assert.match(document.getElementById('field-success-help').textContent, /What gets better/);
  assert.match(document.getElementById('field-narrativeJourneys-help').textContent, /How does the person reach the outcome/);
  document.querySelector('button[data-focus-key="add-narrative-journey"]').click();
  for (const [key, value] of [
    ['title', 'Publish an offering'],
    ['steps', 'The administrator selects an offering.\nThe administrator publishes it.'],
    ['success', 'The offering is visible to application teams.'],
  ]) {
    const control = document.getElementById(`field-narrativeJourneys-0-${key}`);
    control.value = value;
    control.dispatchEvent(makeEvent('input'));
  }
  await until(
    () => document.getElementById('decision-approve')?.disabled === false,
    'complete owner-added draft',
  );

  document.getElementById('save').click();
  await until(
    () => /Saved revision 3/.test(document.getElementById('save-confirmation').textContent),
    'undecided owner-added save',
  );
  saved = JSON.parse(
    readFileSync(join(root, DEFAULT_REVIEW_PATHS.review), 'utf8'),
  );
  assert.equal(saved.added[0].decision, 'pending');
  assert.doesNotMatch(
    readFileSync(join(root, DEFAULT_REVIEW_PATHS.preview), 'utf8'),
    /new-use-case-1/,
    'saving an owner-added draft does not silently make it authoritative',
  );

  const approveAdded = document.getElementById('decision-approve');
  approveAdded.checked = true;
  approveAdded.dispatchEvent(makeEvent('change'));
  await until(
    () => /Approved owner-added definition/.test(document.getElementById('panel-use-cases').textContent),
    'owner-added approval',
  );
  document.getElementById('save').click();
  await until(
    () => /Saved revision 4/.test(document.getElementById('save-confirmation').textContent),
    'approved owner-added save',
  );
  saved = JSON.parse(
    readFileSync(join(root, DEFAULT_REVIEW_PATHS.review), 'utf8'),
  );
  assert.equal(saved.added[0].decision, 'approved');
  assert.deepEqual(saved.added[0].narrativeJourneys, [{
    title: 'Publish an offering',
    steps: ['The administrator selects an offering.', 'The administrator publishes it.'],
    success: 'The offering is visible to application teams.',
  }]);
  assert.match(
    readFileSync(join(root, DEFAULT_REVIEW_PATHS.preview), 'utf8'),
    /narrativeJourneys:\n\s+- title: Publish an offering/,
  );
});

test('Review shows staged requirements and Critical User Journeys through owner approval and reload', async (t) => {
  const active = `${CATALOG}    requirements:\n      - Existing requirement\n`;
  const id = 'create-record';
  const success = 'The requester receives an accessible copy of the record.';
  const requirements = ['  Keep exact wording and spacing.  ', `Include "ready" and 'pending' items: #status.`];
  const narrativeJourneys = [{
    title: 'Handle a new request',
    steps: ['The operator receives a request.', 'They confirm the requested data.'],
    success: 'The requester receives the finished record.',
  }];
  const path = 'ux-guard/authoring.json';
  const ctx = prepared(reviewRepo({ catalog: active, extra: {
    [path]: { id, success, requirements, narrativeJourneys },
  } }));
  const { root } = ctx;
  assert.equal(stageAuthoredDefinition(ctx, path).revision, 1);
  writeFileSync(join(root, 'src/Records.tsx'), 'export const Records = () => null;\n');
  const initialRoute = `&tab=use-cases&use-case=${id}`;
  const handoffBlocker = 'The selected audit inputs do not match the saved review.';
  const open = (phase) => loadApp(phase, {
    root,
    initialRoute,
    rerunAuthority: () => { throw new Error(handoffBlocker); },
    wrapFetch: (request) => (endpoint, init) => {
      assert.notEqual(endpoint, '/api/audit', 'the revision editor does not run Audit');
      return request(endpoint, init);
    },
  });
  const assertBlockedBanner = (document) => {
    const banner = document.getElementById('audit-refresh-banner');
    assert.equal(banner.hidden, false);
    assert.match(banner.textContent, /Audit refresh required.*Intent revision 2/s);
    assert.ok(banner.textContent.includes(handoffBlocker));
    assert.equal(banner.querySelector('button[data-focus-key="copy-audit-rerun-prompt-banner"]'), null);
    assert.equal(banner.querySelector('details[id="audit-rerun-prompt-disclosure"]'), null);
    const textNodes = banner.childNodes
      .filter((node) => node instanceof FakeText)
      .map((node) => node.textContent);
    assert.deepEqual(textNodes, [], 'an unavailable handoff must not render a placeholder text node');
    assert.match(document.getElementById('identity-banner').textContent, /catalog activation is blocked/);
  };
  const previewEntry = () => parseYamlSubset(readFileSync(join(root, ctx.previewPath), 'utf8'))
    .use_cases.find((entry) => entry.id === id);
  await t.test('render the editor labels and approve the unchanged staged draft', async (phase) => {
    const { document } = await open(phase);
    const label = (field) => document.querySelector(`label[for="field-${field}"]`).textContent;
    for (const [field, expected] of Object.entries({
      title: 'Title', persona: 'Persona', goal: 'Goal', tier: 'Tier', effect: 'Effect',
      success: 'Customer Outcomes', rationale: 'Rationale', requirements: 'Requirements',
      outcome: 'Outcome group (optional)', starts: 'Entry points (optional)', gaps: 'Known gaps',
      'narrativeJourneys-0-title': 'Journey 1 title',
      'narrativeJourneys-0-steps': 'Scenario steps (one per line)',
      'narrativeJourneys-0-success': 'Observable end state',
    })) assert.equal(label(field), expected);
    const journeys = document.getElementById('field-narrativeJourneys');
    assert.deepEqual(journeys.querySelectorAll('legend').map(({ textContent }) => textContent),
      ['Critical User Journeys', 'Journey 1']);
    assert.equal(journeys.querySelector('button[data-focus-key="add-narrative-journey"]').textContent, 'Add user journey');
    assert.equal(journeys.querySelector('button[data-focus-key="remove-journey-0"]').textContent, 'Remove journey 1');
    const compare = document.querySelector('details[data-revision-disclosure="create-record:compare"]');
    assert.match(compare.querySelector('summary').textContent, /Compare with active definition · 3 changed fields/);
    assert.deepEqual(compare.querySelectorAll('dt').map(({ textContent }) => textContent),
      ['Customer Outcomes', 'Critical User Journeys', 'Requirements']);
    assert.match(compare.textContent, /ActiveThe record appears\./);
    assert.match(compare.textContent, /RevisionThe requester receives an accessible copy/);
    assert.equal(document.getElementById('review-save-controls').parentNode.id, 'revision-save-slot');
    assert.equal(document.querySelectorAll('label[for="field-persona"]').length, 1);
    assert.equal(document.getElementById('field-success').value, success);
    assert.equal(previewEntry().success, 'The record appears.');
    assert.equal(document.getElementById('field-requirements').value, requirements.join('\n'));
    assert.deepEqual(previewEntry().requirements, ['Existing requirement']);
    const activeTitle = document.getElementById('field-title').value;
    const changeTitle = (text) => {
      const field = document.getElementById('field-title');
      field.value = text;
      field.dispatchEvent(makeEvent('input'));
    };
    changeTitle('');
    assert.equal(document.getElementById('field-title').getAttribute('aria-invalid'), 'true');
    assert.equal(document.getElementById('save').disabled, true, 'invalid input blocks saving');
    assert.equal(document.getElementById('decision-revise-existing').disabled, true);
    document.getElementById('revision-field-issues').querySelector('button').click();
    assert.equal(document.activeElement.id, 'field-title');
    changeTitle(activeTitle);
    await until(() => document.getElementById('decision-revise-existing')?.disabled === false);
    const approve = document.getElementById('decision-revise-existing');
    assert.equal(document.querySelector('label[for="decision-revise-existing"]').textContent, 'Approve revised use case');
    assert.equal(approve.disabled, false);
    approve.checked = true;
    approve.dispatchEvent(makeEvent('change'));
    await until(() => !document.getElementById('save').disabled);
    assert.deepEqual(previewEntry().requirements, ['Existing requirement'], 'clicking Approve is not yet a save');
    document.getElementById('save').click();
    await until(() => /Saved revision 2/.test(document.getElementById('save-confirmation').textContent));
    assertBlockedBanner(document);
  });
  await t.test('reopen without editing and retain exact approved intent', async (phase) => {
    const { document } = await open(phase);
    assertBlockedBanner(document);
    assert.equal(document.getElementById('decision-revise-existing').checked, true);
    assert.equal(document.getElementById('field-success').value, success);
    assert.equal(previewEntry().success, success);
    assert.equal(document.getElementById('field-requirements').value, requirements.join('\n'));
    assert.deepEqual(previewEntry().requirements, requirements);
    assert.deepEqual(previewEntry().narrativeJourneys, narrativeJourneys);
    assert.equal(previewEntry().owner, 'product-owner');
    assert.equal(readFileSync(join(root, ctx.activeCatalog.path), 'utf8'), active);
  });
});

test('existing catalog definitions are searchable and owner overlap reconciles through the stable-ID revision flow', async (t) => {
  const catalog = `${CATALOG}  - id: define-sites
    title: Define Sites
    persona: Storage administrator
    tier: secondary
    effect: change
    goal: "Define deployment sites."
    success: "Sites are available for placement decisions."
    starts:
      - entry: route
        route: /automation/sites
  - id: define-platform-blueprint
    title: Define a Platform Blueprint
    persona: Platform administrator
    tier: primary
    effect: change
    goal: "Define a reusable platform blueprint."
    success: "The blueprint is available for application deployment."
    starts:
      - entry: route
        route: /automation/blueprints
  - id: configure-storage-classes
    title: Configure storage classes
    persona: Storage administrator
    tier: secondary
    effect: change
    owner: storage-platform
    goal: "Publish service offerings for application storage provisioning."
    success: "Application teams can select approved service offerings."
    rationale: "Storage class configuration defines the service offerings available for application storage."
    starts:
      - entry: route
        route: /automation/policies
    gaps:
      - "Runtime evidence is not yet bound."
`;
  const root = prepared(reviewRepo({ catalog })).root;
  const ctx = context(root);
  saveReview(ctx, {
    ...freshReview(ctx),
    added: [
      {
        id: 'new-use-case-1',
        origin: 'added',
        decision: 'approved',
        title: 'Manage storage service offerings',
        persona: 'Storage administrator',
        tier: 'primary',
        effect: 'change',
        goal:
          'Publish service offerings for application storage provisioning.',
        success:
          'Application teams can select approved service offerings.',
        rationale:
          'Service offerings define the application storage choices available to platform teams.',
        requirements: [
          'Keep service offerings aligned with application needs.',
        ],
      },
    ],
  });

  const { document, clipboard } = await loadApp(t, {
    root,
    audit: () => reviewAuditFixture(context(root)),
  });
  const panel = document.getElementById('panel-use-cases');
  assert.equal(document.getElementById('use-case-status').value, 'needs-review');
  assert.match(useCaseCard(document, 'new-use-case-1').textContent, /Needs reviewApproved · Reconcile overlap/);
  assert.equal(useCaseCard(document, 'configure-storage-classes'), null, 'the proposal owns overlap work, so it is counted once');
  showUseCases(document, 'all');
  assert.match(panel.textContent, /Existing catalog \(4\)/);
  assert.equal(document.getElementById('use-case-list-count').textContent, '8 of 8 shown');
  assert.equal(
    panel.querySelectorAll('button[data-list-item]').length,
    8,
    'all active definitions and proposals/additions render as visible selectable cards',
  );
  for (const title of [
    'Define Sites',
    'Define a Platform Blueprint',
    'Configure storage classes',
  ]) {
    assert.ok(
      panel
        .querySelectorAll('button[data-list-item]')
        .some((button) => button.textContent.includes(title)),
      `${title} is visible in the existing catalog group`,
    );
  }

  const search = document.getElementById('use-case-search');
  search.value = 'sites';
  search.dispatchEvent(makeEvent('input'));
  const siteMatches = panel
    .querySelectorAll('button[data-list-item]')
    .filter((button) => /Sites/.test(button.textContent));
  assert.equal(siteMatches.length, 1);
  assert.deepEqual(
    siteMatches[0]
      .querySelectorAll('span')
      .filter(({ classList }) => classList.contains('badge'))
      .map(({ textContent }) => textContent),
    ['Approved'],
  );
  assert.equal(
    document.getElementById('detail-title').textContent,
    'Define Sites',
    'search selects the matching active definition',
  );
  assert.match(
    panel.textContent,
    /define-sites · Existing active catalog definition/,
  );
  assert.equal(
    document.getElementById('field-starts').value,
    'route: /automation/sites',
  );
  assert.equal(document.getElementById('field-starts').hasAttribute('readonly'), true);
  assert.match(
    panel.textContent,
    /Active catalog.*Coverage is tracked separately/s,
  );
  assert.equal(document.getElementById('decision-approve'), null);
  assert.ok(
    document.querySelector(
      'button[data-focus-key="revise-existing-definition"]',
    ),
  );
  assert.match(
    panel.textContent,
    /Source surfaces and workflows \(0\).*Nothing is mapped to this use case yet/s,
  );

  search.value = 'Blueprints';
  search.dispatchEvent(makeEvent('input'));
  const blueprintMatches = panel
    .querySelectorAll('button[data-list-item]')
    .filter((button) => /Platform Blueprint/.test(button.textContent));
  assert.equal(blueprintMatches.length, 1);
  assert.deepEqual(
    blueprintMatches[0]
      .querySelectorAll('span')
      .filter(({ classList }) => classList.contains('badge'))
      .map(({ textContent }) => textContent),
    ['Approved'],
  );
  assert.equal(
    document.getElementById('detail-title').textContent,
    'Define a Platform Blueprint',
    'plural search selects the matching active definition',
  );
  assert.equal(
    document.getElementById('field-starts').value,
    'route: /automation/blueprints',
  );
  assert.ok(
    document.querySelector(
      'button[data-focus-key="revise-existing-definition"]',
    ),
  );

  search.value = '';
  search.dispatchEvent(makeEvent('input'));

  panel
    .querySelectorAll('button[data-list-item]')
    .find((button) =>
      button.textContent.includes('Manage storage service offerings'),
    )
    .click();
  assert.match(panel.textContent, /Semantic reconciliation required/);
  assert.ok(
    document.querySelector(
      'button[data-focus-key="revise-existing:configure-storage-classes"]',
    ),
  );
  assert.ok(
    document.querySelector(
      'button[data-focus-key="keep-distinct:configure-storage-classes"]',
    ),
  );

  document
    .querySelector(
      'button[data-focus-key="revise-existing:configure-storage-classes"]',
    )
    .click();
  assert.match(
    panel.textContent,
    /configure-storage-classesRevision draft/,
  );
  assert.equal(
    document.getElementById('field-title').value,
    'Manage storage service offerings',
  );
  await until(
    () =>
      document.getElementById('decision-pending')?.checked === true &&
      document.getElementById('decision-revise-existing')?.disabled === false,
    'evaluated stable-ID revision draft',
  );
  assert.match(useCaseCard(document, 'configure-storage-classes').textContent, /Needs reviewReview revision draft/);
  assert.equal(document.getElementById('decision-pending').checked, true);
  assert.equal(
    document.getElementById('decision-revise-existing').disabled,
    false,
  );
  const approve = document.getElementById('decision-revise-existing');
  approve.checked = true;
  approve.dispatchEvent(makeEvent('change'));
  await until(
    () => /Approval selected/.test(panel.textContent),
    'stable-ID revision approval',
  );
  document.getElementById('save').click();
  await until(
    () =>
      /Saved revision 2/.test(
        document.getElementById('save-confirmation').textContent,
      ),
    'reconciled review save',
  );

  const savedReviewText = readFileSync(
    join(root, DEFAULT_REVIEW_PATHS.review),
    'utf8',
  );
  const saved = JSON.parse(savedReviewText);
  assert.deepEqual(saved.added, []);
  assert.equal(
    saved.existing['configure-storage-classes'].action,
    'revise',
  );
  assert.equal(
    saved.existing['configure-storage-classes'].fields.title,
    'Manage storage service offerings',
  );
  assert.equal(saved.reconciliations.length, 1);
  assert.equal(saved.reconciliations[0].sourceId, 'new-use-case-1');
  assert.equal(
    saved.reconciliations[0].targetId,
    'configure-storage-classes',
  );
  assert.equal(saved.reconciliations[0].sourceReview.revision, 1);
  assert.match(saved.reconciliations[0].sourceSha256, /^[a-f0-9]{64}$/);
  document.querySelector(
    'button[data-focus-key="copy-audit-rerun-prompt-banner"]',
  ).click();
  await until(() => clipboard.writes.length === 1, 'revision-safe rerun copy');
  assert.match(clipboard.writes[0], /"revision":2/);
  assert.match(
    clipboard.writes[0],
    new RegExp(`"sha256":"${sha256(savedReviewText)}"`),
  );

  const preview = readFileSync(
    join(root, DEFAULT_REVIEW_PATHS.preview),
    'utf8',
  );
  assert.equal(
    [...preview.matchAll(/id: configure-storage-classes/g)].length,
    1,
  );
  assert.doesNotMatch(preview, /id: new-use-case-1/);
  assert.match(preview, /route: \/automation\/policies/);
  assert.match(preview, /owner: storage-platform/);
  assert.match(preview, /Runtime evidence is not yet bound/);

  showUseCases(document, 'needs-review');
  assert.equal(useCaseCard(document, 'configure-storage-classes'), null);
  showUseCases(document, 'approved');
  assert.match(
    useCaseCard(document, 'configure-storage-classes').textContent,
    /Manage storage service offeringsApprovedSaved revision/,
  );
});

test('one approval follows the current definition and reset preserves approval intent', async (t) => {
  const { document, root, confirmCalls } = await loadApp(t);
  const proposedGoal = document.getElementById('field-goal').value;
  let goal = document.getElementById('field-goal');
  goal.value = 'Review activity before starting work.';
  goal.dispatchEvent(makeEvent('input'));
  await until(
    () => /Draft revision · still Undecided/.test(document.getElementById('panel-use-cases').textContent),
    'goal draft',
  );
  assert.equal(document.getElementById('decision-revise'), null);
  let approve = document.getElementById('decision-approve');
  approve.checked = true;
  approve.dispatchEvent(makeEvent('change'));
  await until(
    () => /Approved definition/.test(document.getElementById('panel-use-cases').textContent),
    'edited definition approval',
  );
  assert.equal(document.getElementById('decision-approve').checked, true);
  assert.equal(document.getElementById('field-goal').hasAttribute('readonly'), false);

  document.getElementById('save').click();
  await until(() => /Saved revision 1/.test(document.getElementById('save-confirmation').textContent), 'revised approval save');
  let saved = JSON.parse(readFileSync(join(root, DEFAULT_REVIEW_PATHS.review), 'utf8'));
  assert.equal(saved.proposals['review-dashboard'].action, 'revise');
  assert.equal(saved.proposals['review-dashboard'].fields.goal, 'Review activity before starting work.');

  assert.equal(useCaseCard(document, 'review-dashboard'), null);
  showUseCases(document, 'approved');
  useCaseCard(document, 'review-dashboard').click();
  goal = document.getElementById('field-goal');
  goal.value = 'Review activity and identify priorities.';
  goal.dispatchEvent(makeEvent('input'));
  await until(() => document.getElementById('field-goal').value === goal.value, 'approved definition edit');
  assert.equal(document.getElementById('decision-approve').checked, true, 'editing preserves approval intent');

  document.querySelector('button[data-focus-key="reset-draft"]').click();
  await until(() => document.querySelector('button[data-focus-key="reset-draft"]') === null, 'approved reset');
  assert.equal(document.getElementById('field-goal').value, proposedGoal);
  assert.equal(document.getElementById('decision-approve').checked, true);
  document.getElementById('save').click();
  await until(() => /Saved revision 2/.test(document.getElementById('save-confirmation').textContent), 'original approval save');
  saved = JSON.parse(readFileSync(join(root, DEFAULT_REVIEW_PATHS.review), 'utf8'));
  assert.deepEqual(saved.proposals['review-dashboard'], { action: 'approve' });
  assert.equal(confirmCalls.length, 0);
});

test('owner queue separates saved decisions from remaining review work across reloads', async (t) => {
  await t.test('preview an explicit merge and open the saved destination', async (phase) => {
    const { document, root } = await loadApp(phase);
    const panel = document.getElementById('panel-use-cases');
    useCaseCard(document, 'archive-record').click();
    const merge = document.getElementById('decision-merge');
    assert.equal(merge.disabled, false);
    merge.checked = true;
    merge.dispatchEvent(makeEvent('change'));
    assert.equal(document.activeElement, document.getElementById('merge-target-search'));
    assert.equal(document.getElementById('save').disabled, true, 'opening the picker is not a completed decision');
    assert.match(panel.textContent, /Merge this proposal into …/);

    const pendingTarget = document.querySelector('button[data-focus-key="merge-target:export-records"]');
    assert.equal(pendingTarget.disabled, true);
    assert.match(pendingTarget.textContent, /Must first be approved/);
    const existingTarget = document.querySelector('button[data-focus-key="merge-target:create-record"]');
    assert.equal(existingTarget.disabled, false);
    assert.match(existingTarget.textContent, /surface\(s\).*workflow\(s\).*entry point\(s\)/);

    const search = document.getElementById('merge-target-search');
    search.value = 'create';
    search.dispatchEvent(makeEvent('input'));
    assert.equal(document.activeElement, document.getElementById('merge-target-search'), 'search keeps keyboard focus');
    assert.equal(document.querySelector('button[data-focus-key="merge-target:export-records"]'), null);
    document.querySelector('button[data-focus-key="merge-target:create-record"]').click();
    await until(() => /Merge preview: archive-record → create-record/.test(panel.textContent), 'merge preview');
    assert.match(panel.textContent, /workflow mapping\(s\) will resolve to the target/);
    assert.match(panel.textContent, /source Title, Persona, Goal, Customer Outcomes/);
    assert.equal(document.getElementById('save').disabled, false);
    assert.match(useCaseCard(document, 'archive-record').textContent, /Needs reviewSave merge/);
    assert.deepEqual(auditLabels(document), []);

    document.getElementById('save').click();
    await until(() => /Saved revision 1/.test(document.getElementById('save-confirmation').textContent), 'merge save');
    const saved = JSON.parse(readFileSync(join(root, DEFAULT_REVIEW_PATHS.review), 'utf8'));
    assert.deepEqual(saved.proposals['archive-record'], { action: 'merge', into: 'create-record' });
    assert.equal(useCaseCard(document, 'archive-record'), null);
    showUseCases(document, 'closed');
    useCaseCard(document, 'archive-record').click();
    assert.match(useCaseCard(document, 'archive-record').textContent, /ClosedSuperseded by merge/);
    panel.querySelectorAll('button')
      .find(({ textContent }) => textContent.startsWith('Open merge destination:')).click();
    assert.equal(document.getElementById('use-case-status').value, 'approved');
    assert.ok(useCaseCard(document, 'create-record').hasAttribute('aria-current'));
  });

  const draftValue = draft();
  Object.assign(draftValue.proposals.find(({ id }) => id === 'export-records'), {
    title: 'Create a record', goal: 'Create a record.', success: 'The record appears.',
    persona: 'Operator', tier: 'primary', effect: 'create',
    starts: [{ nav_id: 'records', route: '/records' }],
  });
  const root = prepared(reviewRepo({ draftValue })).root;
  const review = context(root);
  const savedPath = join(root, DEFAULT_REVIEW_PATHS.review);
  saveReview(review, {
    ...freshReview(review),
    mappings: {
      'workflow:bulk-import': {
        disposition: 'supporting-workflow', useCaseIds: ['create-record'], rationale: 'Supports record creation.',
      },
    },
    added: [
      {
        id: 'legacy-addition', origin: 'added', title: 'Find the operator manual',
        persona: 'Operator', tier: 'tertiary', effect: 'read',
        goal: 'Locate reference documents.', success: 'A manual opens.',
      },
      { id: 'replacement-proposal', origin: 'added', decision: 'pending', title: 'Replacement proposal' },
    ],
  });
  let savedBytes;
  const changes = (document, id, type, value) => {
    const field = document.getElementById(id);
    if (value !== undefined) field.value = value;
    else field.checked = true;
    field.dispatchEvent(makeEvent(type));
  };
  await t.test('stage approval, rejection, split and exclusion', async (phase) => {
    const { document } = await loadApp(phase, { root, initialRoute: '&tab=use-cases' });
    const panel = document.getElementById('panel-use-cases');
    const filter = () => document.getElementById('use-case-status');
    const row = (id) => useCaseCard(document, id);
    const saveAt = async (revision) => {
      document.getElementById('save').click();
      await until(() => document.getElementById('save-confirmation').textContent.includes(`Saved revision ${revision}`));
    };
    assert.equal(filter().value, 'needs-review');
    assert.deepEqual(filter().querySelectorAll('option').map(({ textContent }) => textContent),
      ['Needs review (4)', 'Approved (2)', 'Closed (0)', 'All (6)']);
    assert.equal(row('legacy-addition'), null, 'legacy add-and-save approval and coverage warnings do not create work');
    assert.match(row('export-records').textContent, /Reconcile overlap/);
    assert.match(document.querySelector('button[data-focus-key="subject:workflow:bulk-import"]').textContent, /Supporting workflow/);
    assert.ok(row('replacement-proposal'));
    changes(document, 'use-case-search', 'input', 'nonexistent entry');
    assert.match(panel.textContent, /No use cases match this search or outcome/);
    assert.equal(document.getElementById('detail-title'), null);
    changes(document, 'use-case-search', 'input', '');
    showUseCases(document, 'closed');
    assert.match(panel.textContent, /No rejected or superseded proposals/);
    showUseCases(document, 'needs-review');

    row('review-dashboard').click();
    changes(document, 'decision-approve', 'change');
    await until(() => row('review-dashboard')?.textContent.includes('Save approval'));
    await saveAt(2);
    assert.equal(row('review-dashboard'), null);

    row('export-records').click();
    changes(document, 'decision-note', 'input', 'Already handled by the active create-record definition.');
    changes(document, 'decision-reject', 'change');
    await until(() => row('export-records')?.textContent.includes('Save rejection'));
    await saveAt(3);
    assert.equal(row('export-records'), null);

    row('archive-record').click();
    changes(document, 'decision-split', 'change');
    await until(() => row('archive-record')?.textContent.includes('Save split'));
    await saveAt(4);
    assert.equal(row('archive-record'), null);
    assert.ok(row('replacement-proposal'), 'a live undecided replacement is still in the queue');
    assert.match(row('archive-record-part-1').textContent, /Needs reviewComplete split part/);

    document.getElementById('tab-coverage').click();
    document.querySelector('button[data-focus-key="subject:surface:dashboard"]').click();
    changes(document, 'disposition-excluded', 'change');
    changes(document, 'mapping-rationale', 'input', 'This surface is outside the inventory assessment.');
    await saveAt(5);
    savedBytes = readFileSync(savedPath, 'utf8');
    const saved = JSON.parse(savedBytes);
    assert.deepEqual(saved.proposals['review-dashboard'], { action: 'approve' });
    assert.deepEqual(saved.proposals['export-records'], { action: 'reject', note: 'Already handled by the active create-record definition.' });
    assert.deepEqual(saved.proposals['archive-record'], {
      action: 'split', parts: ['archive-record-part-1', 'archive-record-part-2'],
    });
    assert.deepEqual(saved.mappings['surface:dashboard'], {
      disposition: 'excluded', useCaseIds: ['review-dashboard'], rationale: 'This surface is outside the inventory assessment.',
    });
    assert.equal(saved.added.find(({ id }) => id === 'legacy-addition').decision, undefined);
  });
  await t.test('reload the queue and reach closed details and parts', async (phase) => {
    const { document, window } = await loadApp(phase, {
      root, initialRoute: '&tab=use-cases&use-case=archive-record',
    });
    const panel = document.getElementById('panel-use-cases');
    const row = (id) => useCaseCard(document, id);
    assert.equal(readFileSync(savedPath, 'utf8'), savedBytes, 'loading and filtering do not rewrite the saved review');
    assert.equal(document.getElementById('use-case-status').value, 'closed',
      'an old deep link opens the original in its new view');
    assert.match(row('archive-record').textContent, /ClosedSuperseded by split/);
    assert.match(row('export-records').textContent, /ClosedRejected/);
    assert.match(panel.textContent, /Out-of-scope surfaces and workflows are recorded separately in Coverage/);
    document.querySelector('button[data-focus-key="open-part:archive-record-part-1"]').click();
    assert.match(window.location.hash, /use-case=archive-record-part-1/);
    assert.equal(document.getElementById('use-case-status').value, 'needs-review');
    assert.equal(document.getElementById('use-case-list-count').textContent, '3 of 3 shown');

    for (const id of ['archive-record-part-1', 'archive-record-part-2']) {
      row(id).click();
      changes(document, 'field-goal', 'input', `Find ${id}.`);
      changes(document, 'field-success', 'input', `Complete ${id}.`);
      await until(() => row(id)?.textContent.includes('Save split part'));
    }
    row('replacement-proposal').click();
    document.querySelector('button[data-focus-key="remove-added"]').click();
    document.getElementById('save').click();
    await until(() => document.getElementById('save-confirmation').textContent.includes('Saved revision 6'));
    assert.match(panel.textContent, /You’re caught up/);
    assert.equal(document.getElementById('detail-title'), null);
    showUseCases(document, 'approved');
    assert.match(row('archive-record-part-1').textContent, /ApprovedPart of a saved split/);
    assert.match(row('legacy-addition').textContent, /Approved/);
    assert.equal(JSON.parse(readFileSync(savedPath, 'utf8')).revision, JSON.parse(savedBytes).revision + 1);
    assert.deepEqual(auditLabels(document), []);
  });
  await t.test('reload a caught-up queue', async (phase) => {
    const { document } = await loadApp(phase, { root, initialRoute: '&tab=use-cases' });
    const panel = document.getElementById('panel-use-cases');
    assert.equal(document.getElementById('use-case-status').value, 'needs-review');
    assert.match(panel.textContent, /You’re caught up/);
    assert.equal(panel.querySelectorAll('button[data-list-item]').length, 0,
      'rejected overlap and coverage information do not put approved definitions back in the queue');
    assert.equal(readFileSync(join(root, 'ux/use-cases.yml'), 'utf8'), CATALOG);
  });
});

test('decisions keep focus and save leaves one lifecycle-aware rerun action', async (t) => {
  const root = prepared(reviewRepo()).root;
  const { document } = await loadApp(t, {
    root,
    audit: () => reviewAuditFixture(context(root)),
  });
  const save = document.getElementById('save');
  assert.equal(save.disabled, true);
  const approve = document.getElementById('decision-approve');
  approve.focus();
  approve.checked = true;
  approve.dispatchEvent(makeEvent('change'));
  assert.equal(save.disabled, false);
  assert.match(document.getElementById('save-state').textContent, /unsaved changes/i);
  await until(() => /Approved \(unsaved\)\./.test(document.getElementById('status').textContent), 'decision announcement');
  await until(() => document.getElementById('decision-approve')?.checked === true, 'server evaluation');
  assert.equal(document.activeElement.id, 'decision-approve', 'focus survives the re-render');

  const shortcut = key(document.getElementById('decision-approve'), 's', { ctrlKey: true });
  assert.equal(shortcut.defaultPrevented, true);
  await until(() => /Saved revision 1/.test(document.getElementById('status').textContent), 'save announcement');
  assert.match(document.getElementById('status').textContent, /active catalog and enforcement were not changed/);
  assert.doesNotMatch(document.getElementById('status').textContent, /refresh the audit|Cursor or Claude/i);
  assert.match(document.getElementById('save-state').textContent, /Use-case review revision 1 saved · 1 decided · catalog inactive/);
  const confirmation = document.getElementById('save-confirmation');
  assert.equal(confirmation.hidden, false);
  assert.match(confirmation.textContent, /Saved revision 1 at \d{4}-\d{2}-\d{2}T/);
  assert.match(confirmation.textContent, new RegExp(DEFAULT_REVIEW_PATHS.review.replaceAll('/', '\\/')));
  assert.match(confirmation.textContent, /definition decision is now authoritative/);
  assert.match(confirmation.textContent, /active catalog and enforcement were not changed/);
  assert.doesNotMatch(confirmation.textContent, /refresh the audit|Cursor or Claude/i);
  assert.equal(confirmation.querySelector('button'), null);
  const refreshBanner =
    document.getElementById('audit-refresh-banner').textContent;
  assert.match(
    refreshBanner,
    /Audit refresh required.*Intent revision 1\. The saved intent has not yet been evaluated/s,
  );
  assert.doesNotMatch(refreshBanner, /Pattern review revision/);
  const copyActions = document
    .querySelectorAll('button')
    .filter(({ textContent }) => textContent.trim() === 'Copy audit rerun prompt');
  assert.equal(copyActions.length, 1, 'the top status banner is the only rerun CTA');
  assert.equal(
    copyActions[0].getAttribute('data-focus-key'),
    'copy-audit-rerun-prompt-banner',
  );
  document.getElementById('tab-summary').click();
  const summary = document.getElementById('panel-summary');
  const rerunActionsIn = (panel) =>
    panel
      .querySelectorAll('button[data-focus-key]')
      .filter((button) =>
        button.getAttribute('data-focus-key').startsWith('copy-audit-rerun-prompt-')
      );
  assert.doesNotMatch(summary.textContent, /Next step: refresh the audit/);
  assert.equal(
    rerunActionsIn(summary).length,
    0,
    'Summary does not duplicate the global rerun action',
  );
  assert.equal(
    rerunActionsIn(document.getElementById('panel-audit')).length,
    0,
    'Audit does not duplicate the global rerun action',
  );
  assert.equal(
    document
      .querySelectorAll('button')
      .filter(({ textContent }) => textContent.trim() === 'Copy audit rerun prompt')
      .length,
    1,
  );
  assert.equal(document.activeElement, confirmation);
  assert.equal(save.textContent, 'Save use-case review');
  assert.equal(save.disabled, true);
  const saved = JSON.parse(readFileSync(join(root, DEFAULT_REVIEW_PATHS.review), 'utf8'));
  assert.equal(saved.approval.status, 'unapproved');
  assert.equal(Object.values(saved.proposals)[0].action, 'approve');
});

test('dirty reviews warn on browser unload and require confirmation before close', async (t) => {
  const { document, window, server, confirmCalls } = await loadApp(t);
  const approve = document.getElementById('decision-approve');
  approve.checked = true;
  approve.dispatchEvent(makeEvent('change'));
  assert.match(document.getElementById('save-state').textContent, /unsaved changes/i);
  assert.equal(document.getElementById('save-state').classList.contains('unsaved'), true);

  const unload = makeEvent('beforeunload');
  window.dispatchEvent(unload);
  assert.equal(unload.defaultPrevented, true);
  assert.equal(unload.returnValue, '');

  window.confirm = (message) => {
    confirmCalls.push(message);
    return false;
  };
  document.getElementById('close').click();
  await until(() => /Close cancelled/.test(document.getElementById('status').textContent), 'close cancellation');
  assert.match(confirmCalls[0], /discard those unsaved changes/);
  assert.equal(document.activeElement, document.getElementById('save'));
  assert.equal((await nodeFetch(`${server.origin}/`)).status, 200);

  window.confirm = (message) => {
    confirmCalls.push(message);
    return true;
  };
  document.getElementById('close').click();
  await until(() => /review is closed/i.test(document.body.textContent), 'confirmed close');
  assert.equal(confirmCalls.length, 2);
  assert.equal(document.activeElement.id, 'main');
});

test('a clean stale client reloads when the stable server fingerprint changes', async (t) => {
  const replacementFingerprint = `sha256:${'f'.repeat(64)}`;
  const app = await loadApp(t, {
    wrapFetch: (request) => async (path, init) => {
      if (path === '/api/build') {
        return {
          ok: true,
          json: async () => ({
            build: { fingerprint: replacementFingerprint },
          }),
        };
      }
      return request(path, init);
    },
  });
  const monitor = app.intervals.find(
    ({ delay, cleared }) => delay === 5000 && !cleared,
  );
  assert.ok(monitor, 'the loaded app monitors the exact served build');
  await monitor.callback();
  assert.equal(app.reloads, 1);
});

test('closing cancels queued and in-flight evaluation before a new review session', async (t) => {
  const timers = controlledTimers();
  let releaseEvaluation;
  let evaluationReadyResolve;
  const evaluationReady = new Promise((resolve) => {
    evaluationReadyResolve = resolve;
  });
  let evaluationSignal;
  const { document } = await loadApp(t, {
    timers,
    wrapFetch: (request) => async (path, init) => {
      if (path !== '/api/evaluate') return request(path, init);
      evaluationSignal = init.signal;
      const response = await request(path, init);
      const body = await response.json();
      return new Promise((resolve) => {
        releaseEvaluation = () =>
          resolve({
            ok: response.ok,
            status: response.status,
            statusText: response.statusText,
            json: async () => body,
          });
        evaluationReadyResolve();
      });
    },
  });

  const approve = document.getElementById('decision-approve');
  approve.checked = true;
  approve.dispatchEvent(makeEvent('change'));
  const activeEvaluation = timers.run(timers.pending(250));
  await evaluationReady;

  const pending = document.getElementById('decision-pending');
  pending.checked = true;
  pending.dispatchEvent(makeEvent('change'));
  const queuedEvaluation = timers.pending(250);
  document.getElementById('close').click();
  await until(() => /review is closed/i.test(document.body.textContent), 'confirmed close');
  assert.equal(evaluationSignal.aborted, true, 'closing aborts the active evaluation request');
  assert.equal(queuedEvaluation.cleared, true, 'closing clears the queued evaluation');

  const nextDocument = createDocument(readFileSync(join(APP, 'index.html'), 'utf8'));
  let nextSessionRequests = 0;
  Object.defineProperty(globalThis, 'document', {
    value: nextDocument,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'fetch', {
    value: async () => {
      nextSessionRequests += 1;
      throw new Error('a stale evaluation reached the new session');
    },
    configurable: true,
    writable: true,
  });

  await queuedEvaluation.callback();
  releaseEvaluation();
  await activeEvaluation;
  assert.equal(nextSessionRequests, 0);
  assert.equal(nextDocument.getElementById('panel-summary').childNodes.length, 0);
  assert.equal(nextDocument.getElementById('error').hidden, true);
});

test('an exclusion without a rationale is flagged in place and stays unresolved', async (t) => {
  const { document } = await loadApp(t);
  const subjects = () => document.getElementById('panel-coverage').querySelectorAll('button[data-list-item]');
  subjects().find((button) => /Dashboard/.test(button.textContent)).click();
  const exclude = document.getElementById('disposition-excluded');
  exclude.checked = true;
  exclude.dispatchEvent(makeEvent('change'));
  await until(() => document.getElementById('mapping-rationale-error') !== null, 'rationale error');
  const rationale = document.getElementById('mapping-rationale');
  assert.equal(rationale.getAttribute('aria-invalid'), 'true');
  assert.equal(rationale.getAttribute('aria-describedby'), 'mapping-rationale-error');
  assert.match(document.querySelector('label[for="mapping-rationale"]').textContent, /required/);
  await until(() => /Unresolved/.test(subjects().find((button) => /Dashboard/.test(button.textContent)).textContent), 'unresolved status');
  assert.deepEqual(auditLabels(document), []);
});

function stagedAttentionFixture() {
  const capture = (id, patternId, route, checkpoint) => ({
    id, patternId, current: { message: `Captured target ${id}`, snapshot: { route, checkpoint } },
  });
  const table = capture('table-observation', 'table', '/automation/policies', 'journey-complete');
  const other = Array.from({ length: 79 }, (_, i) => capture(`observation-${i}`, 'tabs', '/home', 'initial'));
  other.at(-1).previous = { snapshot: { observationId: 'earlier-79', route: '/home', checkpoint: 'initial' } };
  const proposalCapture = (id, route, journeyId) => ({
    id, scope: { route, journeyId, useCaseId: 'fixture', variantId: journeyId, checkpoint: 'initial' },
    purpose: 'A new verified capture', viewport: { width: 1440, height: 900 },
    screenshot: { crop: { x: 0, y: 0, width: 100, height: 100 } },
  });
  const groups = ['/automation/outcomes', '/home', '/automation/policies', '/automation/policies'].map((route, i) => ({
    criterion: { name: i === 3 ? 'Grouped header and details' : 'Tabs', purpose: 'Fixture evidence' },
    current: [proposalCapture(`new-${i}`, route, `scope-${i}`)],
    ...(i === 3 ? { primary: proposalCapture(table.id, route, 'blank') } :
      { archived: [proposalCapture(`old-${i}`, route, `scope-${i}`)] }),
  }));
  const replacementReview = (basisHash, blocked = false) => ({ proposalHash: 'proposal', basisHash,
    groups: groups.map((_, i) => ({ groupHash: `group-${i}`, actionable: !blocked || i !== 3 })) });
  const saved = other.map(({ id }) => ({ id, disposition: 'correct', rationale: '' }));
  saved[78] = { ...saved[78], disposition: 'not-enough-evidence', rationale: 'Previously saved reason.' };
  return { table, saved, replacementReview, draft: {
    rows: [table, ...other], bindingHash: 'exact-stage', saved: false,
    checkpoint: { version: 'prior-slot', decisions: saved, skipped: [] }, unresolved: [{ patternId: 'table', missing: [{ observationId: 'missing-original' }] }],
    replacementProposal: { groups, proposalHash: 'proposal', unaddressedHistory: [] },
    replacementReview: replacementReview('initial'),
    presentation: { families: { table: { name: 'Grouped header and details' }, tabs: { name: 'Tabs' } },
      assessmentBlockers: { [table.id]: 'Current target is not fully proven and visible.' } },
  } };
}

async function mountStagedEvidence(t, draft, respond = () => { throw new Error('Unexpected request'); }) {
  const document = createDocument(`<body>${EVIDENCE_PANEL}</body>`);
  const requests = [];
  const storage = new Map();
  for (const [name, value] of Object.entries({
    document, location: { hash: '#token=fixture' },
    sessionStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key) },
    IntersectionObserver: class { observe() {} },
    Image: class { decode() { return Promise.reject(new Error('Images not decoded in DOM tests')); } },
    fetch: async (route, init) => {
      assert.equal(init.headers['X-UX-Guard-Token'], 'fixture');
      const request = { route, method: init.method ?? 'GET', body: init.body && JSON.parse(init.body) };
      requests.push(request);
      if (request.method === 'GET') return Response.json(draft);
      const response = await respond(request);
      return response instanceof Response ? response : Response.json(response);
    },
  })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
    t.after(() => descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]);
  }
  const script = await import(`${pathToFileURL(join(APP, 'staged-evidence.js')).href}?attention=${++runs}`);
  const id = name => document.getElementById(name);
  assert.equal(await script.evidenceReady, true, id('state').textContent);
  return { document, requests, id, cards: () => id('rows').querySelectorAll('article') };
}

test('Evidence opens on one capture assessment and four separate replacement decisions, with full context and filters on demand', async (t) => {
  const { draft, table } = stagedAttentionFixture();
  const { document, id, cards, requests } = await mountStagedEvidence(t, draft);
  assert.equal(id('attention-heading').textContent.trim(), 'Needs your attention');
  assert.match(id('replacement-count').textContent, /^4 replacement groups/);
  assert.match(id('capture-count').textContent, /^1 capture needing assessment/);
  assert.equal(id('actionable-proposals').childElementCount, 4);
  assert.equal(id('actionable-proposals').querySelectorAll('canvas').length, 0);
  assert.equal(id('actionable-proposals').querySelectorAll('a').length, 0); // load proposal captures only on expansion
  assert.equal(id('filters').hidden, true);
  assert.equal(cards().length, 1);
  assert.match(cards()[0].textContent, /Current target is not fully proven and visible/);
  assert.match(cards()[0].textContent, /qualified new capture is a separate proposal/);
  cards()[0].querySelectorAll('button').find(button => button.textContent === 'Open the replacement proposal').click();
  assert.match(document.activeElement.textContent, /Grouped header and details/);
  assert.ok(id('actionable-proposals').querySelectorAll('a')
    .some(link => new URL(link.href, 'http://review.invalid').searchParams.get('id') === table.id));
  cards()[0].querySelectorAll('button').find(button => button.textContent === 'View in context').click();
  assert.equal(id('context-view').open, true);
  assert.match(id('context-body').querySelector('a').href, /id=table-observation&side=current/);
  id('close-context').click();
  assert.equal(id('context-body').children.length, 0);

  id('review-details').open = true;
  assert.match(id('gaps').textContent, /missing-original/);
  id('browse-captures').click();
  assert.equal(id('filters').hidden, false);
  assert.equal(cards().length, 24);
  id('show-more').click();
  assert.equal(cards().length, 48);
  id('find').value = 'earlier-79';
  id('find').dispatchEvent(makeEvent('input'));
  assert.equal(cards().length, 1);
  assert.match(cards()[0].textContent, /Not enough proof/);
  id('family').value = 'table';
  id('family').dispatchEvent(makeEvent('change'));
  assert.match(id('count').textContent, /No captures match/);
  id('browse-captures').click();
  assert.equal(cards().length, 1);
  assert.match(cards()[0].textContent, /Grouped header and details/);
  assert.equal(id('actionable-proposals').childElementCount, 4);
  assert.deepEqual(requests.map(({ method }) => method), ['GET']);
});

test('Evidence moves verified repeats out of the queue and explains an exact visual match with missing context', async (t) => {
  const { draft } = stagedAttentionFixture();
  Object.assign(draft.replacementReview.groups[0], {
    actionable: false, tabComparison: { pixelsMatch: true, issues: [], automatic: true },
  });
  draft.replacementReview.groups[1].tabComparison = {
    pixelsMatch: true, issues: ['missing-context-label'], automatic: false,
  };
  const { id, requests } = await mountStagedEvidence(t, draft);
  assert.match(id('replacement-count').textContent, /^3 replacement groups/);
  const verified = id('other-proposals').querySelector('details');
  assert.match(verified.textContent, /Earlier decision carried forward. No new approval is needed./);
  assert.ok(verified.querySelectorAll('button').every(button => button.hidden));
  const pending = id('actionable-proposals').querySelector('details');
  assert.match(pending.textContent, /Visual match verified; historical continuity not verified/);
  assert.match(pending.textContent, /Restore that label relationship and recapture/);
  assert.ok(pending.querySelectorAll('button').some(button => !button.hidden && /Accept new captures/.test(button.textContent)));
  assert.deepEqual(requests.map(({ method }) => method), ['GET']);
});

test('Evidence refreshes the proposal basis on either ordinary save and never changes previously saved choices', async (t) => {
  const { draft, table, saved, replacementReview } = stagedAttentionFixture();
  const expected = [...saved, { id: table.id, disposition: 'correct', rationale: '' }];
  const { id, cards, requests } = await mountStagedEvidence(t, draft, ({ route, body }) => {
    if (route === '/api/draft/replacement') {
      assert.deepEqual(body, { decision: 'affirmative', proposalHash: 'proposal', basisHash: 'complete', groupHash: 'group-0' });
      return { record: { path: 'synthetic-receipt.json', sha256: 'a'.repeat(64) } };
    }
    assert.deepEqual(body.decisions.toSorted((a, b) => a.id.localeCompare(b.id)), expected.toSorted((a, b) => a.id.localeCompare(b.id)));
    if (route === '/api/draft/progress') {
      assert.equal(body.baseVersion, 'prior-slot');
      return { checkpoint: { decisions: body.decisions, skipped: [], version: 'new-slot' },
        replacementReview: replacementReview('progress', true) };
    }
    assert.equal(route, '/api/draft');
    assert.equal(body.baseVersion, 'new-slot');
    return { saved: true, recordedDecisions: expected, replacementReview: replacementReview('complete', true) };
  });
  cards()[0].querySelectorAll('button').find(button => button.textContent === 'Fits this use').click();
  assert.match(id('capture-count').textContent, /^0 captures/);
  assert.match(id('progress').textContent, /does not take screenshots or accept replacements/);
  id('save-progress').click();
  await until(() => id('actionable-proposals').childElementCount === 3, 'proposal refresh from save progress');
  assert.match(id('other-proposals').textContent, /Conflicts with a saved disposition/);
  assert.ok(id('other-proposals').querySelectorAll('button').every(button => button.hidden));
  assert.equal(cards().length, 0);

  id('review').dispatchEvent(makeEvent('submit'));
  await until(() => /Recorded 80 capture assessments/.test(id('state').textContent), 'ordinary completion');
  assert.equal(id('actionable-proposals').childElementCount, 3);
  assert.equal(id('save').hidden, true);
  id('actionable-proposals').children[0].querySelectorAll('button')[0].click();
  await until(() => /synthetic-receipt/.test(id('other-proposals').textContent), 'replacement accepted on the new basis');
  assert.match(id('replacement-count').textContent, /^2 replacement groups/);
  id('browse-captures').click();
  id('find').value = 'earlier-79';
  id('find').dispatchEvent(makeEvent('input'));
  assert.equal(cards().length, 1);
  assert.match(cards()[0].textContent, /Recorded: Not enough proof.*Previously saved reason/);
  assert.equal(cards()[0].querySelector('fieldset').hidden, true);
  assert.deepEqual(requests.map(({ route, method }) => `${method} ${route}`),
    ['GET /api/draft', 'POST /api/draft/progress', 'POST /api/draft', 'POST /api/draft/replacement']);
});

test('Evidence shows replacement verification immediately and advances only on a confirmed receipt', async (t) => {
  const { draft, table, saved, replacementReview } = stagedAttentionFixture();
  const recorded = [...saved, { id: table.id, disposition: 'correct', rationale: '' }];
  let settle;
  const { document, id, requests } = await mountStagedEvidence(t, {
    ...draft, saved: true, checkpoint: null, recordedDecisions: recorded, replacementReview: replacementReview('complete', true),
  }, ({ route, body }) => {
    assert.equal(route, '/api/draft/replacement');
    assert.deepEqual(body, { decision: 'affirmative', proposalHash: 'proposal', basisHash: 'complete', groupHash: 'group-0' });
    return new Promise(resolve => { settle = resolve; });
  });
  const action = id('actionable-proposals').children[0];
  const accept = action.querySelector('button');
  const state = action.querySelector('p[role="status"]');
  accept.focus();
  accept.click();
  assert.equal(accept.disabled, true);
  assert.match(accept.textContent, /Verifying and recording/);
  assert.match(state.textContent, /Verifying evidence and recording/);
  assert.match(id('replacement-count').textContent, /^3 replacement groups/);
  accept.click();
  assert.equal(requests.length, 2, 'Only one request while verification is pending');
  settle(Response.json({ error: 'Requires the latest draft.' }, { status: 409 }));
  await until(() => /latest draft/.test(state.textContent), 'stale rejection');
  assert.equal(accept.disabled, false);
  assert.match(accept.textContent, /^Accept new captures/);
  assert.equal(document.activeElement, accept);
  assert.match(id('replacement-count').textContent, /^3 replacement groups/);
  assert.doesNotMatch(id('replacement-status').textContent, /recorded/);

  accept.click();
  settle({ record: { path: 'example.json' } });
  await until(() => /Could not confirm recording/.test(state.textContent), 'uncertain response');
  assert.match(id('replacement-count').textContent, /^3 replacement groups/);
  assert.doesNotMatch(id('replacement-status').textContent, /recorded/);

  accept.click();
  settle({ record: { path: 'example.json', sha256: 'a'.repeat(64) } });
  await until(() => /recorded, not pinned/.test(id('replacement-status').textContent), 'confirmed receipt');
  assert.match(id('replacement-count').textContent, /^2 replacement groups/);
  assert.equal(document.activeElement, id('actionable-proposals').children[0].querySelector('summary'));
  assert.match(id('other-proposals').textContent, /example\.json/);
  assert.deepEqual(requests.map(({ method }) => method), ['GET', 'POST', 'POST', 'POST']);
});

test('the stylesheet provides visible focus, reduced motion, and dark mode without external assets', () => {
  const css = readFileSync(join(APP, 'app.css'), 'utf8');
  assert.match(css, /:focus-visible\s*\{[^}]*outline/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /@media \(prefers-color-scheme: dark\)/);
  assert.match(css, /\.skip-link:focus/);
  assert.match(css, /\.score-breakdown:not\(\[data-hover-dismissed\]\):hover/);
  assert.match(css, /\.score-breakdown\[open\]/);
  assert.match(css, /max-height:\s*min\([^;]*45vh/);
  assert.match(css, /\.score-breakdown-body\s*\{[^}]*max-width:\s*100%/);
  assert.match(css, /\.score-breakdown-body\s*\{[^}]*overflow:\s*auto/);
  assert.doesNotMatch(css, /\.score-breakdown-body\s*\{[^}]*position:\s*absolute/);
  assert.match(
    css,
    /\.pattern-decision-choices\s*\{[^}]*grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/,
  );
  assert.match(
    css,
    /@container pattern-decisions \(max-width: 46rem\)[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/,
  );
  assert.match(
    css,
    /@container pattern-decisions \(max-width: 28rem\)[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)/,
  );
  assert.match(
    css,
    /\.pattern-decision-option\s*\{[^}]*min-width:\s*0/,
  );
  assert.match(
    css,
    /\.pattern-decision-description\s*\{[^}]*clip-path:\s*inset\(50%\)/,
  );
  assert.match(
    css,
    /\.pattern-decision-option:not\(\[data-dismissed\]\):hover/,
  );
  assert.match(
    css,
    /\.pattern-decision-option:not\(\[data-dismissed\]\):focus-within/,
  );
  assert.doesNotMatch(css, /url\(|@import|https?:/);

  // Evidence is in a shadow root: check its own rules against both actual
  // Review palettes, not just the shell's dark mode media query.
  const palettes = [...css.matchAll(/:root\s*\{([^}]+)\}/g)].map(([, block]) =>
    Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6});/gi)].map(([, name, value]) => [name, value])));
  assert.equal(palettes.length, 2);
  const rules = Object.fromEntries([...EVIDENCE_STYLES.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map(([, selector, block]) => [selector.trim(), block]));
  const token = (selector, property) => {
    const value = rules[selector]?.match(new RegExp(`(?:^|;)\\s*${property}:([^;]+)`))?.[1];
    const name = value?.match(/var\((--[\w-]+),\s*[A-Za-z]+\)/)?.[1];
    assert.ok(name, `Evidence ${selector} ${property} must use a theme color with a system fallback`);
    return name;
  };
  const luma = (hex) => {
    assert.match(hex, /^#[0-9a-f]{6}$/i);
    const channels = hex.slice(1).match(/../g).map((part) => {
      const channel = parseInt(part, 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const textPairs = ['body,:host', '.row,#context-view', 'nav,#advisory,#review-bar',
    'select,textarea,button,input', ':is(button,select,textarea,input):disabled',
    '#save-progress:not(:disabled),.tile [aria-pressed="true"]:not(:disabled)']
    .map((selector) => [token(selector, 'color'), token(selector, 'background')]);
  const surface = token('.row,#context-view', 'background');
  const page = token('body,:host', 'background');
  const info = token('nav,#advisory,#review-bar', 'background');
  textPairs.push(
    [token('.hint', 'color'), surface],
    [token('a', 'color'), surface],
    [token('a', 'color'), info],
    [token(':is(input,textarea)::placeholder', 'color'), token('select,textarea,button,input', 'background')],
  );
  const focus = token(':is(button,summary,a,select,textarea,input):focus-visible', 'outline');
  const border = token('select,textarea,button,input', 'border');
  const contrastPairs = [...textPairs.map((pair) => [...pair, 4.5]),
    ...[surface, page, info].flatMap((background) => [[focus, background, 3], [border, background, 3]])];
  for (const [index, colors] of palettes.entries()) {
    for (const [foreground, background, minimum] of contrastPairs) {
      const pair = [luma(colors[foreground]), luma(colors[background])];
      const ratio = (Math.max(...pair) + 0.05) / (Math.min(...pair) + 0.05);
      assert.ok(ratio >= minimum, `Evidence ${foreground} on ${background}: ${ratio.toFixed(2)} in ${index ? 'dark' : 'light'} mode`);
    }
  }
  assert.match(rules[':root'], /color-scheme:light dark/);
  assert.match(rules[':is(button,select,textarea,input):disabled'], /opacity:1(?:;|$)/);
  assert.doesNotMatch(EVIDENCE_STYLES, /url\(|@import|https?:/);

  const js = readFileSync(join(APP, 'app.js'), 'utf8');
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|eval\(|new Function|https?:\/\//);
});
