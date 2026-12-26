// The review app is a view over server-computed state. Decisions are edited
// locally, evaluated by the local ux-guard process, and saved only on request.

import { evidenceReviewVariantGroups, groupEquivalentEvidence } from './evidence-groups.js';
import { coveredProofRetirements } from './proof-retirement.js';

const TOKEN_KEY = 'ux-guard-review-token';
const TABS = [
  'summary',
  'use-cases',
  'coverage',
  'preview',
  'ui-patterns',
  'evidence',
  'audit',
];
const AUDIT_AREAS = [
  'overview',
  'use-cases',
  'surfaces',
  'ui-patterns',
  'catalog-evidence',
];
const AUDIT_AREA_LABELS = {
  overview: 'Overview',
  'use-cases': 'Use cases',
  surfaces: 'Surfaces & workflows',
  'ui-patterns': 'UI patterns',
  'catalog-evidence': 'Catalog & evidence',
};
const ACTION_LABELS = {
  pending: 'Undecided',
  approve: 'Approved',
  revise: 'Approved',
  reject: 'Rejected',
  merge: 'Merged',
  split: 'Split',
  add: 'Added during review',
  adequate: 'Coverage adequate',
  'revise-existing': 'Revision approved',
};
const STATUS_LABELS = {
  mapped: 'Mapped to definition',
  proposed: 'Awaiting a use-case decision',
  supporting: 'Supporting workflow',
  excluded: 'Excluded',
  unresolved: 'Unresolved',
};
const DISPOSITION_LABELS = {
  'existing-use-case': 'existing use case',
  'proposed-use-case': 'proposed use case',
  'supporting-workflow': 'supporting workflow',
  excluded: 'excluded',
  unresolved: 'unresolved',
};
const OVERLAP_RESOLUTION_LABELS = {
  'revise-existing': 'Revised the active definition',
  distinct: 'Kept as a distinct use case',
  'owner-approved-distinct': 'Approved as a distinct use case',
  'supporting-workflow': 'Merged into this active definition',
};
const USE_CASE_VIEWS = {
  'needs-review': { label: 'Needs review', tone: 'warn' },
  approved: { label: 'Approved', tone: 'ok' },
  closed: { label: 'Closed', tone: 'muted' },
  all: { label: 'All' },
};
const CLOSED_USE_CASE_REASONS = {
  reject: 'Rejected',
  merge: 'Superseded by merge',
  split: 'Superseded by split',
};
const TIERS = ['primary', 'secondary', 'tertiary'];
const EFFECTS = ['read', 'create', 'change'];
const TEXT_FIELDS = [
  ['title', 'Title', 'input'],
  ['persona', 'Persona', 'input'],
  ['goal', 'Goal', 'textarea'],
  ['success', 'Customer Outcomes', 'textarea'],
  ['rationale', 'Rationale', 'textarea'],
];
const FIELD_LABELS = Object.fromEntries(TEXT_FIELDS.map(([field, label]) => [field, label]));
Object.assign(FIELD_LABELS, {
  tier: 'Tier', effect: 'Effect', narrativeJourneys: 'Critical User Journeys', requirements: 'Requirements',
});
const DEFINITION_HELP = {
  persona: 'Whose problem are we solving? Name the primary user and the context that matters to this task.',
  goal: 'What is this person trying to accomplish?',
  success: 'What gets better for the customer, and how will we know? Describe an observable result, not a feature or a step.',
  rationale: 'Explain why this use case exists as distinct product intent or where its scope ends. Do not restate the Goal or Customer Outcomes. Route observations, implementation defects, and discovery criticism belong in Assessment evidence.',
};
const AUTHOR_USE_CASE_PROMPT = 'Help me author a ux-guard use case for this repository. Interview me about the Persona, Customer Outcomes and how we will recognize them, and Critical User Journeys. Stage the definition for review without approving or activating it.';
const USE_CASE_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const NAV_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;

const PATTERN_QUEUE_DEFAULTS = {
  text: '',
  type: 'catalog',
  family: 'all',
  category: 'all',
  status: 'all',
  relevance: 'all',
};
const PATTERN_QUEUE_PARAMS = {
  text: 'pattern-search',
  type: 'pattern-view',
  family: 'pattern-family',
  category: 'pattern-category',
  status: 'pattern-status',
  relevance: 'pattern-relevance',
};
const PATTERN_REVIEW_VIEWS = {
  catalog: ['Pattern catalog', 'catalog patterns'],
  references: ['Implementation references', 'implementation references'],
  debt: ['Reviewed debt', 'reviewed debt categories'],
  'unmatched-evidence': ['Unmatched/raw evidence', 'unmatched evidence records'],
};

const session = {
  token: null,
  data: null,
  loadingInitialReview: false,
  review: null,
  dirty: false,
  tab: 'summary',
  useCase: null,
  subject: null,
  raw: new Map(),
  fieldErrors: new Map(),
  open: new Set(),
  filters: {
    useCases: { text: '', status: 'needs-review', outcome: 'all' },
    subjects: { text: '', status: 'all', type: 'all' },
    audit: {
      text: '',
      status: 'all',
      lifecycle: 'all',
      interfaceId: 'all',
    },
  },
  evalTimer: null,
  evalSequence: 0,
  evalController: null,
  buildMonitorTimer: null,
  buildReloading: false,
  closed: false,
  saveButtonTimer: null,
  useCaseSaving: false,
  patternSaving: false,
  useCaseSaveMessage: null,
  lastSave: null,
  mergeFor: null,
  mergeTargetSearch: '',
  audit: null,
  auditLoading: false,
  auditRequest: null,
  auditError: null,
  auditUseCase: null,
  auditUseCaseExplicit: false,
  auditArea: 'overview',
  auditSubject: null,
  auditSubjectExplicit: false,
  patternReview: null,
  patternDirty: false,
  patternId: null,
  auditPattern: null,
  auditPatternExplicit: false,
  auditPatternFilters: {
    text: '',
    status: 'all',
    category: 'all',
  },
  auditSurfaceFilters: {
    text: '',
    status: 'all',
    type: 'all',
  },
  patternSaveMessage: null,
  patternSaveError: null,
  patternSaveIssuesVisible: false,
  patternVisualStates: new Map(),
  patternVisualFailures: new Set(),
  patternVisualFailureUpdate: false,
  patternLightbox: null,
  patternEvidenceFilters: {
    component: 'all',
    variant: 'all',
    journey: 'all',
    checkpoint: 'all',
    status: 'all',
  },
  patternExpandedCheckpoints: new Set(),
  patternExpandedObservationGroups: new Set(),
  patternExpandedEvidenceEditors: new Set(),
  patternEvidenceRevealId: null,
  patternContextDiagnosticsOpen: new Set(),
  patternAtomicCoverageOpen: false,
  patternContextDiagnosticVisibleLimit: 20,
  patternEvidenceVisibleLimit: 20,
  patternEvidencePatternId: null,
  patternFilters: { ...PATTERN_QUEUE_DEFAULTS },
  patternDisclosures: new Set(),
  patternContextDrafts: new Map(),
};

function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') element.className = value;
    else if (key === 'text') element.textContent = value;
    else if (key === 'value' || key === 'checked') continue;
    else if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else element.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    element.append(child instanceof Node ? child : String(child));
  }
  if (props.value !== undefined) element.value = props.value;
  if (props.checked !== undefined) element.checked = Boolean(props.checked);
  return element;
}

// rerender replaces a region and restores focus and caret by data-focus-key,
// so keyboard and screen-reader users keep their place after each evaluation.
function rerender(container, build) {
  const active = document.activeElement;
  const key = active && container.contains(active) ? active.dataset.focusKey : null;
  const selection =
    key && typeof active.selectionStart === 'number' ? [active.selectionStart, active.selectionEnd] : null;
  const scrolls = [...container.querySelectorAll('[data-scroll-key]')].map((node) => [node.dataset.scrollKey, node.scrollTop]);
  container.replaceChildren(...build().flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false));
  for (const [scrollKey, top] of scrolls) {
    const node = container.querySelector(`[data-scroll-key="${CSS.escape(scrollKey)}"]`);
    if (node) node.scrollTop = top;
  }
  if (!key) return;
  const next = container.querySelector(`[data-focus-key="${CSS.escape(key)}"]`);
  if (!next) return;
  next.focus({ preventScroll: true });
  if (selection && typeof next.setSelectionRange === 'function') {
    try {
      next.setSelectionRange(...selection);
    } catch {
      // Some input types do not support selection ranges.
    }
  }
}

async function api(path, body, { signal } = {}) {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'X-UX-Guard-Token': session.token,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    credentials: 'omit',
    signal,
  });
  const data = await response.json().catch(() => ({ error: 'the local review returned an unreadable response' }));
  if (!response.ok) {
    const error = new Error(data.error ?? response.statusText);
    error.status = response.status;
    throw error;
  }
  return data;
}

function announce(message, { automatic = false } = {}) {
  const status = document.getElementById('status');
  status.textContent = '';
  window.setTimeout(() => {
    if (automatic) status.setAttribute('data-automatic', '');
    else status.removeAttribute('data-automatic');
    status.textContent = message;
  }, 30);
}

async function copyText(text, label) {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
    await navigator.clipboard.writeText(text);
    announce(`${label} copied.`);
    return true;
  } catch {
    announce(
      `Copying is unavailable here; select the ${label.toLowerCase()} text instead.`,
    );
    return false;
  }
}

function showError(message) {
  const error = document.getElementById('error');
  error.textContent = message;
  error.hidden = false;
}

function hideError() {
  document.getElementById('error').hidden = true;
}

function state() {
  return session.data.state;
}

function decisionFor(id) {
  return session.review.proposals[id] ?? { action: 'pending' };
}

function existingDecisionFor(id) {
  return session.review.existing?.[id] ?? null;
}

function addedEntry(id) {
  return session.review.added.find((entry) => entry.id === id);
}

function itemById(id) {
  return state().useCases.find((item) => item.id === id) ?? null;
}

function actionOf(item) {
  if (item.origin === 'candidate') return item.action;
  if (item.origin === 'existing') return item.action;
  const entry = addedEntry(item.id);
  if (entry?.origin === 'added' && entry.decision === 'pending') {
    return 'pending';
  }
  return 'add';
}

function actionLabel(item, action = actionOf(item)) {
  if (
    ['approve', 'revise', 'add', 'adequate', 'revise-existing'].includes(
      action,
    )
  ) {
    const savedDecision =
      item.origin === 'candidate'
        ? session.data?.review?.proposals?.[item.id]
        : item.origin === 'existing'
          ? session.data?.review?.existing?.[item.id]
          : session.data?.review?.added?.find(({ id }) => id === item.id);
    const currentDecision =
      item.origin === 'candidate'
        ? action === actionOf(item)
          ? decisionFor(item.id)
          : { action }
        : item.origin === 'existing'
          ? existingDecisionFor(item.id)
          : addedEntry(item.id);
    const saved =
      session.data?.saved &&
      JSON.stringify(savedDecision ?? null) ===
        JSON.stringify(currentDecision ?? null);
    if (action === 'adequate') {
      return item.origin === 'existing'
        ? 'Active catalog'
        : 'Coverage adequate';
    }
    if (action === 'revise-existing') {
      return saved ? 'Revision saved' : 'Revision approved (unsaved)';
    }
    return saved ? 'Approved in saved review' : 'Approved (unsaved)';
  }
  if (item.origin === 'existing' && action === 'pending') {
    return 'Revision draft';
  }
  return ACTION_LABELS[action];
}

function setAddedDecision(id, decision) {
  const entry = addedEntry(id);
  if (!entry || entry.origin !== 'added') return;
  entry.decision = decision === 'pending' ? 'pending' : 'approved';
  changed(
    decision === 'approved'
      ? 'Owner-added definition approved.'
      : 'Owner-added definition remains undecided.',
  );
}

function stopEvaluation() {
  window.clearTimeout(session.evalTimer);
  session.evalTimer = null;
  session.evalSequence += 1;
  session.evalController?.abort();
  session.evalController = null;
}

function endSession() {
  if (session.closed) return;
  session.closed = true;
  stopEvaluation();
  window.clearTimeout(session.saveButtonTimer);
  session.saveButtonTimer = null;
  window.clearInterval(session.buildMonitorTimer);
  session.buildMonitorTimer = null;
}

// Two frames give the browser a paint opportunity after rendering. These
// fixed-name measurements stay in the local browser's Performance Timeline.
function measureReviewPaint(milestone, start, visible, onMeasured) {
  if (!window.performance?.measure || !visible()) return;
  window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
    if (visible()) {
      window.performance.measure(`ux-guard:${milestone}`, { start });
      onMeasured?.();
    }
  }));
}

async function checkServedBuild() {
  if (session.closed || session.buildReloading || !session.data?.build) return;
  try {
    const payload = await api('/api/build');
    const served = payload?.build?.fingerprint;
    if (!served || served === session.data.build.fingerprint) return;
    if (session.dirty || session.patternDirty) {
      showError(
        'The review app was updated while this tab has unsaved changes. Save or discard them, then reload this tab before continuing.',
      );
      announce('A newer review app is available. Reload after resolving unsaved changes.');
      return;
    }
    session.buildReloading = true;
    announce('The review app was updated. Reloading the current saved review.');
    window.location.reload();
  } catch {
    // A watch-mode restart briefly closes the loopback server. The next
    // interval retries; transient downtime is not a review error.
  }
}

function startBuildMonitor() {
  window.clearInterval(session.buildMonitorTimer);
  session.buildMonitorTimer = window.setInterval(checkServedBuild, 5000);
}

function changed(message) {
  if (session.closed) return;
  session.dirty = true;
  session.lastSave = null;
  session.useCaseSaveMessage = null;
  window.clearTimeout(session.saveButtonTimer);
  renderHeader();
  renderAudit();
  window.clearTimeout(session.evalTimer);
  session.evalTimer = window.setTimeout(evaluate, 250);
  if (message) announce(message);
}

async function evaluate() {
  session.evalTimer = null;
  if (session.closed) return;
  const sequence = ++session.evalSequence;
  session.evalController?.abort();
  const controller = new AbortController();
  session.evalController = controller;
  try {
    const data = await api('/api/evaluate', { review: session.review }, { signal: controller.signal });
    if (session.closed || controller.signal.aborted || sequence !== session.evalSequence) return;
    session.data = data;
    hideError();
    if (session.tab === 'use-cases' && session.useCase) revealUseCase(session.useCase);
    renderAll();
    if (session.tab === 'use-cases') writeRoute();
  } catch (error) {
    if (!session.closed && !controller.signal.aborted && sequence === session.evalSequence) {
      showError(`These decisions could not be checked: ${error.message}`);
    }
  } finally {
    if (session.evalController === controller) session.evalController = null;
  }
}

async function save() {
  if (!session.dirty) return;
  if (session.fieldErrors.size) {
    const first = session.fieldErrors.keys().next().value;
    const field = first.slice(first.lastIndexOf(':') + 1);
    const control = document.getElementById(`field-${field}`);
    control?.focus();
    announce('Fix the invalid definition field before saving.');
    return;
  }
  stopEvaluation();
  const revisionId = session.tab === 'use-cases' && document.getElementById('revision-save-slot')
    ? session.useCase : null;
  session.useCaseSaving = true;
  resetAudit();
  renderAuditRefreshBanner();
  renderHeader();
  try {
    const data = await api('/api/save', { review: session.review });
    session.data = data;
    session.review = structuredClone(data.review);
    session.dirty = false;
    session.lastSave = data.saved;
    session.useCaseSaving = false;
    hideError();
    const confirmationMessage =
      revisionId
      ? `Saved revision ${data.saved.revision}. The active catalog and enforcement were not changed.`
      : `Saved revision ${data.saved.revision} at ${data.saved.savedAt} to ${data.saved.path}. ` +
      `${data.state.summary.proposals.decided} definition decision${data.state.summary.proposals.decided === 1 ? ' is' : 's are'} now authoritative in the saved review. ` +
      'The active catalog and enforcement were not changed.';
    session.useCaseSaveMessage = confirmationMessage;
    if (revisionId && session.tab === 'use-cases' && session.useCase === revisionId) revealUseCase(revisionId);
    renderAll();
    if (session.tab === 'use-cases') writeRoute();
    if (session.tab === 'audit') loadAudit();
    const confirmation = document.getElementById('save-confirmation');
    confirmation.focus();
    announce(
      `Saved revision ${data.saved.revision}. The active catalog and enforcement were not changed.`,
    );
  } catch (error) {
    session.useCaseSaving = false;
    renderHeader();
    if (error.status === 409) {
      showError(`${error.message} Your unsaved decisions remain in this tab; reload only after copying anything you need.`);
    } else {
      showError(`The review was not saved: ${error.message}`);
    }
  }
}

async function closeReview() {
  if (
    (session.dirty || session.patternDirty) &&
    !window.confirm('You have unsaved changes. Close this review and discard those unsaved changes?')
  ) {
    announce('Close cancelled. Your unsaved changes are still here.');
    document.getElementById('save')?.focus();
    return;
  }
  endSession();
  try {
    await api('/api/close', {});
  } catch {
    // The process may already be stopping.
  }
  session.dirty = false;
  document.body.replaceChildren(
    h(
      'main',
      { id: 'main', class: 'closed', tabindex: '-1' },
      h('h1', { text: 'The review is closed' }),
      h('p', { text: 'The local ux-guard review process has stopped. You can close this tab.' }),
    ),
  );
  document.getElementById('main').focus();
}

function selectTab(
  name,
  { focus = false, route = true, push = false } = {},
) {
  if (name === 'evidence' && !session.data?.evidenceDraft) name = 'summary';
  const previous = session.tab;
  session.tab = name;
  for (const tab of TABS) {
    const button = document.getElementById(`tab-${tab}`);
    const panel = document.getElementById(`panel-${tab}`);
    const selected = tab === name;
    if (tab === 'evidence') button.hidden = !session.data?.evidenceDraft;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
    panel.hidden = !selected;
  }
  if (focus) document.getElementById(`tab-${name}`).focus();
  if (route) writeRoute({ push });
  if (name === 'audit') loadAudit({ force: previous !== 'audit' });
  if (name === 'evidence') {
    evidenceVisit ??= {
      start: initialReviewUsable ? window.performance?.now() ?? 0 : 0,
    };
    showStagedEvidence();
    measureVisibleEvidence();
  } else evidenceVisit = null;
  if (session.data) {
    placeReviewControls();
    renderHeader();
    renderIdentity();
  }
}

let loadingEvidence = false;
let initialReviewUsable = false;
let evidenceVisit = null;
let evidenceRendered = false;
let evidenceMeasured = false;
function measureVisibleEvidence() {
  if (evidenceMeasured || !evidenceRendered || !evidenceVisit || evidenceVisit.measuring) return;
  const visit = evidenceVisit;
  visit.measuring = true;
  measureReviewPaint('evidence-ready', visit.start, () => !session.closed && evidenceVisit === visit,
    () => { evidenceMeasured = true; });
}

async function showStagedEvidence() {
  const host = document.getElementById('evidence-content');
  if (host.shadowRoot || loadingEvidence) return;
  loadingEvidence = true;
  const startup = document.getElementById('evidence-startup');
  startup.textContent = 'Loading staged evidence…';
  try {
    const template = document.getElementById('evidence-panel-template');
    const styling = document.createElement('link');
    styling.rel = 'stylesheet';
    styling.href = '/review-evidence.css';
    const styled = new Promise((resolve) => {
      styling.addEventListener('load', resolve, { once: true });
      styling.addEventListener('error', resolve, { once: true });
    });
    host.attachShadow({ mode: 'open' }).append(styling, template.content.cloneNode(true));
    const { evidenceReady } = await import('/review-evidence.js');
    if (await evidenceReady) {
      await styled;
      evidenceRendered = true;
      measureVisibleEvidence();
    }
  } catch {
    const retry = h('button', { type: 'button', text: 'Retry loading Evidence', onclick: showStagedEvidence });
    (host.shadowRoot ?? host).replaceChildren(h('p', { role: 'alert', text: 'Could not load staged evidence.' }),
      host.shadowRoot ? h('button', { type: 'button', text: 'Reload this tab', onclick: () => window.location.reload() }) : retry);
    if (!host.shadowRoot) host.prepend(startup);
  } finally {
    loadingEvidence = false;
  }
}

function routeHash() {
  const route = new URLSearchParams();
  if (session.tab !== 'summary') route.set('tab', session.tab);
  if (session.tab === 'use-cases') {
    if (session.useCase) route.set('use-case', session.useCase);
    if (session.filters.useCases.status !== 'needs-review') {
      route.set('use-case-view', session.filters.useCases.status);
    }
  }
  if (session.tab === 'coverage' && session.subject) {
    route.set('subject', session.subject);
  }
  if (session.tab === 'audit') {
    route.set('audit-area', session.auditArea);
    if (session.auditArea === 'use-cases' && session.auditUseCase) {
      route.set('use-case', session.auditUseCase);
    }
    if (session.auditArea === 'surfaces' && session.auditSubject) {
      route.set('subject', session.auditSubject);
    }
    if (session.auditArea === 'ui-patterns' && session.auditPattern) {
      route.set('pattern', session.auditPattern);
    }
  }
  if (session.tab === 'ui-patterns') {
    if (session.patternId) route.set('pattern', session.patternId);
    for (const [field, param] of Object.entries(PATTERN_QUEUE_PARAMS)) {
      if (session.patternFilters[field] !== PATTERN_QUEUE_DEFAULTS[field]) {
        route.set(param, session.patternFilters[field]);
      }
    }
  }
  const value = route.toString();
  return value ? `#${value}` : '';
}

function writeRoute({ push = false } = {}) {
  window.history[push ? 'pushState' : 'replaceState'](
    null,
    '',
    `${window.location.pathname}${routeHash()}`,
  );
}

function replaceRoute() {
  writeRoute();
}

function wireTabs() {
  const list = document.querySelector('[role="tablist"]');
  for (const tab of TABS) {
    document
      .getElementById(`tab-${tab}`)
      .addEventListener('click', () => selectTab(tab, { push: true }));
  }
  list.addEventListener('keydown', (event) => {
    const tabs = TABS.filter(tab => tab !== 'evidence' || session.data?.evidenceDraft);
    const index = tabs.indexOf(session.tab);
    const moves = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 };
    if (!(event.key in moves)) return;
    event.preventDefault();
    selectTab(tabs[(moves[event.key] + tabs.length) % tabs.length], {
      focus: true,
      push: true,
    });
  });
}

// List navigation: arrow keys move between the item buttons of one inbox,
// across outcome groups.
function listKeys(event) {
  const buttons = [...event.currentTarget.querySelectorAll('button[data-list-item]')];
  const index = buttons.indexOf(document.activeElement);
  if (index === -1) return;
  const moves = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: buttons.length - 1 };
  if (!(event.key in moves)) return;
  event.preventDefault();
  buttons[Math.max(0, Math.min(buttons.length - 1, moves[event.key]))].focus();
}

function badge(text, tone) {
  return h('span', { class: `badge ${tone ?? ''}`, text });
}

function actionTone(action) {
  return { pending: 'warn', reject: 'muted', merge: 'info', split: 'info' }[action] ?? 'ok';
}

function statusTone(status) {
  return {
    mapped: 'ok',
    supporting: 'info',
    excluded: 'muted',
    proposed: 'info',
    unresolved: 'warn',
  }[status];
}

function goToScope(scope) {
  if (scope.startsWith('use-case:')) {
    openUseCase(scope.slice('use-case:'.length));
  } else if (scope.startsWith('surface:') || scope.startsWith('workflow:')) {
    session.subject = scope;
    selectTab('coverage', { push: true });
    renderCoverage();
    document.querySelector(`[data-focus-key="subject:${CSS.escape(scope)}"]`)?.focus();
  } else {
    selectTab('preview', { push: true });
  }
}

function renderAll() {
  renderHeader();
  renderAuditRefreshBanner();
  if (session.tab !== 'use-cases') renderIdentity();
  renderSummary();
  renderUseCases();
  renderCoverage();
  renderPreview();
  renderUiPatterns();
  renderAudit();
}

function currentRerunHandoff() {
  return session.data?.rerunHandoff ?? null;
}

function revealAuditRerunFallback() {
  const disclosure = document.getElementById(
    'audit-rerun-prompt-disclosure',
  );
  const prompt = document.getElementById('audit-rerun-prompt');
  if (!disclosure || !prompt) {
    announce(
      'Clipboard access was denied. Open the audit refresh banner to select the rerun prompt.',
    );
    return;
  }
  disclosure.setAttribute('open', '');
  disclosure.open = true;
  prompt.focus();
  announce(
    'Clipboard access was denied. The selectable audit rerun prompt is now expanded and focused.',
  );
}

async function copyAuditRerunPrompt() {
  const handoff = currentRerunHandoff();
  if (!handoff) {
    announce('The audit rerun prompt is unavailable.');
    return;
  }
  const copied = await copyText(handoff.prompt, 'Audit rerun prompt');
  if (copied) {
    announce(
      'Audit rerun prompt copied. Paste it into Cursor or Claude to refresh the audit.',
    );
    return;
  }
  revealAuditRerunFallback();
}

function auditRerunCopyButton({
  focusKey,
  className = 'primary',
} = {}) {
  return h('button', {
    type: 'button',
    class: className,
    'data-focus-key': focusKey ?? 'copy-audit-rerun-prompt',
    text: 'Copy audit rerun prompt',
    onclick: copyAuditRerunPrompt,
  });
}

function renderAuditRefreshBanner() {
  const banner = document.getElementById('audit-refresh-banner');
  if (!banner || !session.data?.saved) {
    if (banner) banner.hidden = true;
    return;
  }
  const handoff = currentRerunHandoff();
  const refresh = session.data.auditRefresh;
  const error = session.data.rerunHandoffError;
  banner.className = 'banner audit-refresh-banner';
  banner.setAttribute('aria-labelledby', 'audit-refresh-banner-title');
  banner.hidden = false;
  if (refresh?.status !== 'required' &&
      (session.auditLoading || session.auditError || refresh?.status === 'unchecked')) {
    banner.classList.add(session.auditError ? 'warn' : 'info');
    banner.replaceChildren(
      h('strong', {
        id: 'audit-refresh-banner-title',
        text: session.auditLoading ? 'Checking saved Audit. ' :
          session.auditError ? 'Saved Audit not verified. ' : 'Audit verification pending. ',
      }),
      session.auditLoading ? 'Verifying the report against its exact inputs.' :
        session.auditError ? 'Open Audit to retry verification.' :
          refresh?.reason ?? 'Open Audit to verify the current evidence.',
    );
    return;
  }
  if (refresh?.status === 'current') {
    const hasGaps = refresh.completion === 'completed-with-gaps';
    banner.classList.add(hasGaps ? 'info' : 'ok');
    banner.replaceChildren(
      h('strong', {
        id: 'audit-refresh-banner-title',
        text: hasGaps
          ? 'Audit refreshed; gaps remain. '
          : 'Audit current. ',
      }),
      hasGaps
        ? `The completed advisory rerun is exactly bound to saved intent revision ${refresh.latestSavedReview.revision}; ${refresh.gapCount} unbound, unobserved, unresolved, or unscored gap${refresh.gapCount === 1 ? '' : 's'} remain visible in Audit. Policy, catalog activation, and enforcement remain inactive.`
        : `Refreshed discovery and evidence are exactly bound to saved intent revision ${refresh.latestSavedReview.revision}. Policy, catalog activation, and enforcement remain inactive.`,
    );
    return;
  }
  banner.classList.add('warn');
  const revision =
    refresh?.latestSavedReview?.revision ?? session.review.revision;
  const patternRevision = session.data.patterns?.review?.revision;
  const savedReviewRevisions =
    `Intent revision ${revision}` +
    (
      Number.isSafeInteger(patternRevision) && patternRevision >= 0
        ? ` · Pattern review revision ${patternRevision}`
        : ''
    );
  banner.replaceChildren(
    h('div', { class: 'audit-refresh-copy' },
      h('h2', {
        id: 'audit-refresh-banner-title',
        text: 'Audit refresh required',
      }),
      h('p', {
        text:
          `${savedReviewRevisions}. The saved intent has not yet been evaluated with ` +
          'provably refreshed discovery and evidence. Run the handoff in Cursor or Claude before treating the audit as current.',
      }),
      refresh?.reason
        ? h('p', { class: 'hint', text: refresh.reason })
        : error
          ? h('p', { class: 'hint', text: error })
          : null,
      h('p', {
        class: 'hint',
        text:
          'This refresh is advisory. Policy, catalog activation, baselines, waivers, targets, releases, and enforcement remain separate and inactive.',
      }),
    ),
    ...(handoff
      ? [h(
          'div',
          { class: 'audit-refresh-actions' },
          auditRerunCopyButton({
            focusKey: 'copy-audit-rerun-prompt-banner',
          }),
          h(
            'details',
            {
              id: 'audit-rerun-prompt-disclosure',
              class: 'audit-rerun-disclosure',
            },
            h('summary', { text: 'Show rerun prompt' }),
            h('p', {
              class: 'hint',
              text:
                'Use this selectable fallback only if clipboard access is unavailable.',
            }),
            h('pre', {
              id: 'audit-rerun-prompt',
              class: 'code audit-rerun-prompt',
              tabindex: '0',
              'aria-label': 'Audit rerun prompt',
              text: handoff.prompt,
            }),
          ),
        )]
      : []),
  );
}

function renderHeader() {
  if (!session.data) return;
  const { paths } = session.data;
  document.getElementById('repo-line').textContent =
    `Candidate ${paths.candidate} · Review decisions ${paths.review} · Catalog ${paths.catalog}`;
  const patternSurface = session.tab === 'ui-patterns';
  const evidenceSurface = session.tab === 'evidence';
  const revisionSurface = session.tab === 'use-cases' && document.getElementById('revision-save-slot');
  document.body.setAttribute('data-review-tab', session.tab);
  document.getElementById('review-title').textContent =
    patternSurface || session.data.evidenceDraft ? 'UX Guard review' : 'Use-case review';
  document.getElementById('review-save-controls').hidden = evidenceSurface;
  const patternIssues =
    patternSurface && session.patternReview
      ? patternReviewValidationIssues()
      : [];
  const saveState = document.getElementById('save-state');
  saveState.className = 'save-state';
  if (patternSurface) {
    if (session.patternSaving) {
      saveState.textContent = 'Saving pattern review…';
    } else if (session.patternDirty) {
      saveState.textContent =
        '● Pattern review has unsaved changes' +
        (patternIssues.length
          ? ` · ${patternIssues.length} issue${patternIssues.length === 1 ? '' : 's'} to resolve`
          : '');
      saveState.classList.add('unsaved');
    } else if (session.data.patterns?.saved) {
      saveState.textContent =
        `Pattern review revision ${session.patternReview?.revision ?? 0} saved`;
      saveState.classList.add('saved');
    } else {
      saveState.textContent = 'Pattern review not saved yet';
    }
  } else {
    if (revisionSurface && session.useCaseSaving) {
      saveState.textContent = 'Saving…';
    } else if (session.dirty) {
      saveState.textContent = '● Use-case review has unsaved changes';
      saveState.classList.add('unsaved');
    } else if (session.data.saved) {
      saveState.textContent =
        revisionSurface
        ? `Review revision ${session.review.revision} saved`
        : `Use-case review revision ${session.review.revision} saved · ` +
        `${state().summary.proposals.decided} decided · catalog inactive`;
      saveState.classList.add('saved');
    } else {
      saveState.textContent = 'Use-case review not saved yet';
    }
  }
  const save = document.getElementById('save');
  save.textContent = patternSurface
    ? session.patternSaving
      ? 'Saving pattern review…'
      : 'Save pattern review'
    : session.useCaseSaving
      ? 'Saving use-case review…'
      : 'Save use-case review';
  save.disabled = patternSurface
    ? !session.patternDirty || session.patternSaving
    : !session.dirty ||
      session.fieldErrors.size > 0 ||
      session.useCaseSaving;
  const descriptions = ['save-state'];
  if (revisionSurface && session.fieldErrors.size) descriptions.push('revision-field-issues');
  if (patternSurface && session.patternSaveIssuesVisible && patternIssues.length) descriptions.push('save-issues');
  if (patternSurface && session.patternSaveError) descriptions.push('pattern-save-error');
  save.setAttribute('aria-describedby', descriptions.join(' '));
  renderActiveSaveFeedback({ patternSurface, patternIssues });
  const build = session.data.build;
  const buildDetails = document.getElementById('build-details');
  const buildContent = document.getElementById('build-details-content');
  if (build && buildDetails && buildContent) {
    buildDetails.setAttribute('data-build-fingerprint', build.fingerprint);
    buildContent.replaceChildren(
      h('p', {
        text:
          `${build.mode === 'watch' ? 'Source watch' : 'Immutable'} mode · ` +
          `process ${build.processId} · ${build.files.length} source files`,
      }),
      h('p', {}, h('strong', { text: 'Served fingerprint ' })),
      h('code', { text: build.fingerprint }),
      h('p', { class: 'muted', text: `Started ${build.startedAt}` }),
    );
  }
}

function renderActiveSaveFeedback({ patternSurface, patternIssues }) {
  const saveError = document.getElementById('pattern-save-error');
  saveError.textContent = patternSurface ? session.patternSaveError ?? '' : '';
  saveError.hidden = !saveError.textContent;
  const confirmation = document.getElementById('save-confirmation');
  const message = patternSurface
    ? session.patternSaveMessage
    : session.useCaseSaveMessage;
  confirmation.replaceChildren(
    ...(message ? [h('p', { text: message })] : []),
  );
  confirmation.hidden = !message;

  const issueBanner = document.getElementById('save-issues');
  if (
    !patternSurface ||
    !session.patternSaveIssuesVisible ||
    patternIssues.length === 0
  ) {
    issueBanner.hidden = true;
    issueBanner.replaceChildren();
    return;
  }
  const affectedPatterns = new Set(
    patternIssues.map(({ patternId }) => patternId),
  );
  issueBanner.hidden = false;
  issueBanner.replaceChildren(
    h('strong', {
      text:
        `Pattern review not saved: ${patternIssues.length} issue` +
        `${patternIssues.length === 1 ? '' : 's'} across ` +
        `${affectedPatterns.size} pattern` +
        `${affectedPatterns.size === 1 ? '' : 's'}.`,
    }),
    h('p', {
      text:
        'Resolve the evidence issues below, then use Save pattern review again.',
    }),
    h(
      'ul',
      {},
      patternIssues.slice(0, 8).map((issue) =>
        h(
          'li',
          {},
          h('strong', { text: `${issue.patternName}: ` }),
          `${issue.count} ${issue.summary}. ${issue.remediation} `,
          h('button', {
            type: 'button',
            class: 'link',
            text: issue.showMissing
              ? `Review historical coverage for ${issue.patternName}`
              : `Review ${issue.patternName}`,
            onclick: () => focusPatternReviewIssue(issue),
          }),
        ),
      ),
    ),
  );
}

// The same Save and feedback nodes serve all tabs and review workbenches.
function reviewControlNodes() {
  return ['review-save-controls', 'review-save-feedback', 'build-details', 'audit-refresh-banner']
    .map((id) => document.getElementById(id));
}

function placeReviewControls(nodes = reviewControlNodes()) {
  const patternSurface = session.tab === 'ui-patterns';
  const revisionSlot = session.tab === 'use-cases' && document.getElementById('revision-save-slot');
  if (revisionSlot) document.body.setAttribute('data-use-case-revision', '');
  else document.body.removeAttribute('data-use-case-revision');
  const slots = [
    (patternSurface && document.getElementById('pattern-save-slot')) ||
      revisionSlot ||
      document.getElementById('header-save-slot'),
    (patternSurface && document.getElementById('pattern-feedback-slot')) ||
      (revisionSlot && document.getElementById('revision-feedback-slot')) ||
      document.getElementById('header-feedback-slot'),
    document.getElementById(patternSurface || revisionSlot ? 'header-build-slot' : 'build-slot'),
    (revisionSlot && document.getElementById('revision-audit-slot')) ||
      document.getElementById('header-audit-slot'),
  ];
  nodes.forEach((node, index) => {
    if (node && slots[index] && node.parentNode !== slots[index]) slots[index].append(node);
  });
}

function renderIdentity() {
  const banner = document.getElementById('identity-banner');
  const identity = state().identity;
  banner.className = 'banner';
  if (identity.status === 'current') {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  if (identity.status === 'stale') {
    banner.classList.add('danger');
    const patternSurface = session.tab === 'ui-patterns';
    const revisionSurface = session.tab === 'use-cases' && document.getElementById('revision-save-slot');
    const reasons = h('ul', {}, identity.reasons.map((reason) => h('li', { text: reason })));
    banner.replaceChildren(
      h('strong', { text: 'This candidate is stale. ' }),
      patternSurface || revisionSurface
        ? 'Review and Save remain available; catalog activation is blocked.'
        : 'You can keep reviewing and saving, but catalog activation is blocked until a fresh candidate is prepared. ',
      ...(patternSurface
        ? [patternDisclosure('candidate-identity', 'Why is the candidate stale?',
            reasons)]
        : revisionSurface
          ? [h('details', {
            id: 'revision-stale-reasons',
            open: document.getElementById('revision-stale-reasons')?.open,
          }, h('summary', { text: 'Why is the candidate stale?' }), reasons)]
          : [reasons]),
    );
  } else if (identity.status === 'moved') {
    banner.classList.add('info', 'identity-moved');
    banner.textContent =
      'The repository has new commits since the assessment, but every assessed file is unchanged.';
  } else {
    banner.classList.add('warn');
    banner.textContent =
      'Repository identity could not be verified because Git history is unavailable. Assessed file contents still match.';
  }
}

function auditAreaStatus(area) {
  if (!session.audit?.audit) return null;
  const audit = session.audit.audit;
  if (area === 'use-cases') {
    const rows = audit.assessment.useCaseAudit.rows;
    const passed = rows.filter(({ status }) => status === 'passed').length;
    const attention = rows.length - passed;
    return {
      label: attention ? 'Needs attention' : 'Good',
      tone: attention ? 'warn' : 'ok',
      summary:
        `${passed} use case${passed === 1 ? '' : 's'} passed · ` +
        `${attention} need attention · ${audit.assessment.useCaseAudit.pendingDefinitions.length} pending definitions`,
    };
  }
  if (area === 'surfaces') {
    const mappings = audit.review.mappings;
    const attention =
      mappings.unresolved +
      mappings.awaitingPendingProposals +
      mappings.excluded;
    return {
      label: attention ? 'Needs attention' : 'Good',
      tone: attention ? 'warn' : 'ok',
      summary:
        `${mappings.mapped} mapped · ${mappings.unresolved} unresolved · ` +
        `${mappings.excluded} excluded`,
    };
  }
  if (area === 'ui-patterns') {
    const counts = audit.controls.audit.compliance?.counts;
    const pending = counts?.pending ?? 0;
    const violations = counts?.violations ?? 0;
    return {
      label: violations ? 'Needs attention' : pending ? 'Review pending' : 'Good',
      tone: violations ? 'danger' : pending ? 'warn' : 'ok',
      summary:
        `${counts?.compliant ?? 0} compliant · ${violations} violations · ` +
        `${counts?.toleratedDebt ?? 0} tolerated debt · ${pending} pending`,
    };
  }
  const attention =
    audit.guard.recommendedExit !== 0 ||
    audit.assessment.evidence.status !== 'compatible' ||
    audit.review.unresolvedDecisions > 0;
  return {
    label: attention ? 'Needs attention' : 'Good',
    tone: attention ? 'warn' : 'ok',
    summary:
      `Saved revision ${audit.provenance.review.revision} · catalog activation off · ` +
      `evidence ${audit.assessment.evidence.status} · enforcement off`,
  };
}

function mainAuditStatusCard(
  area,
  { useCaseId = null, subjectKey = null, patternId = null } = {},
) {
  const status = auditAreaStatus(area);
  if (!status) return null;
  return h(
    'aside',
    {
      class: `main-audit-status ${status.tone}`,
      'aria-label': `${AUDIT_AREA_LABELS[area]} audit status`,
    },
    h(
      'div',
      { class: 'main-audit-status-copy' },
      badge(status.label, status.tone),
      h('span', { text: status.summary }),
    ),
    h('button', {
      type: 'button',
      class: 'secondary main-audit-action',
      text:
        area === 'use-cases'
          ? 'View use-case audit'
          : area === 'surfaces'
            ? 'View surfaces/workflows audit'
            : area === 'ui-patterns'
              ? 'View UI-pattern audit'
              : 'View catalog/evidence audit',
      onclick: () =>
        openAuditArea(area, { useCaseId, subjectKey, patternId }),
    }),
  );
}

function renderSummary() {
  const panel = document.getElementById('panel-summary');
  rerender(panel, () => {
    const { summary, unresolved, issues, questions } = state();
    const useCases = useCaseCounts();
    const cards = [
      ['discovered', 'Discovered', summary.discovered, 'Surfaces and workflows found by the assessment and navigation source.', 'all'],
      ['mapped', 'Definition-mapped', summary.mapped, 'Mapped to an approved or existing use-case definition; this is not implementation measurement.', 'mapped'],
      ['proposed', 'Awaiting decision', summary.proposed, 'Mapped only to proposals that are still undecided.', 'proposed'],
      ['supporting', 'Supporting workflows', summary.supporting, 'Supports a named use case without becoming a separate user goal.', 'supporting'],
      ['excluded', 'Excluded', summary.excluded, 'Explicitly out of scope, with a rationale.', 'excluded'],
      ['unresolved', 'Unresolved', summary.unresolved, 'Needs a mapping, an exclusion rationale, or a fix.', 'unresolved'],
    ];
    const ready = summary.readyForOwnerApproval;
    return [
      h('h2', { text: 'Summary' }),
      h(
        'p',
        { class: ready ? 'callout ok' : 'callout warn' },
        ready
          ? 'No unresolved decisions or blocking issues remain. Saved approvals are authoritative; catalog activation and enforcement remain separate.'
          : `${summary.unresolvedDecisions} unresolved decision${summary.unresolvedDecisions === 1 ? '' : 's'} and ${summary.blockingIssues} blocking issue${summary.blockingIssues === 1 ? '' : 's'} remain. Unknowns stay visible until someone decides them.`,
      ),
      h(
        'ul',
        { class: 'cards', 'aria-label': 'Coverage totals' },
        cards.map(([key, label, count, help, filter]) =>
          h(
            'li',
            { class: `card ${key}` },
            h('span', { class: 'card-count', text: String(count) }),
            h('span', { class: 'card-label', text: label }),
            h('span', { class: 'card-help', text: help }),
            h('button', {
              type: 'button',
              class: 'link',
              'data-focus-key': `summary-card:${key}`,
              text: `Show ${label.toLowerCase()}`,
              onclick: () => {
                session.filters.subjects.status = filter;
                selectTab('coverage');
                renderCoverage();
                document.querySelector('[data-focus-key="subjects-status"]')?.focus();
              },
            }),
          ),
        ),
      ),
      h('h3', { text: 'Use-case review' }),
      h(
        'ul',
        { class: 'inline-list' },
        Object.entries(useCases).map(([view, count]) =>
          h('li', {}, h('button', {
            type: 'button',
            class: 'link',
            'data-focus-key': `summary-use-cases:${view}`,
            text: `${USE_CASE_VIEWS[view].label} (${count})`,
            onclick: () => openUseCaseView(view),
          })),
        ),
      ),
      h('h3', { text: `Unresolved decisions (${unresolved.length})` }),
      unresolved.length
        ? h(
            'ul',
            { class: 'task-list' },
            unresolved.slice(0, 200).map((item, index) =>
              h(
                'li',
                {},
                h('span', { text: item.message }),
                h('button', {
                  type: 'button',
                  class: 'link',
                  'data-focus-key': `unresolved:${index}`,
                  text: 'Go to item',
                  'aria-label': `Go to: ${item.message}`,
                  onclick: () => goToScope(item.scope),
                }),
              ),
            ),
          )
        : h('p', { text: 'Every definition and discovered item has a decision.' }),
      h('h3', { text: `Validation and conflicts (${issues.length})` }),
      issues.length
        ? h(
            'ul',
            { class: 'issue-list' },
            [...issues]
              .sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1))
              .map((issue) =>
                h(
                  'li',
                  { class: issue.severity },
                  badge(issue.severity === 'error' ? 'Blocking' : 'Warning', issue.severity === 'error' ? 'danger' : 'warn'),
                  ' ',
                  issue.message,
                ),
              ),
          )
        : h('p', { text: 'No validation problems were found.' }),
      questions.length ? h('h3', { text: 'Open questions from the assessment' }) : null,
      questions.length
        ? h(
            'ul',
            { class: 'question-list' },
            questions.map((question) =>
              h('li', {}, h('strong', { text: question.question }), question.impact ? h('p', { class: 'muted', text: question.impact }) : null),
            ),
          )
        : null,
    ];
  });
}

function openUseCaseOverlap(overlap) {
  // The overlap detector also keeps evidence for rejected/superseded sources.
  // Only proposals still proceeding get an owner reconciliation task.
  return overlap.resolution === 'unresolved' &&
    !Object.hasOwn(CLOSED_USE_CASE_REASONS, itemById(overlap.sourceId)?.action);
}

function sameUseCaseDecision(saved, current) {
  if (!saved || !current) return false;
  // Notes are saved separately from the approval of the definition itself.
  const keys = new Set([...Object.keys(saved), ...Object.keys(current)]);
  keys.delete('note');
  return [...keys].every((key) => sameValue(saved[key], current[key]));
}

function useCaseView(item) {
  const { action, origin, id } = item;
  const saved = session.data.saved ? session.data.review : null;
  const savedProposal = saved?.proposals[id];
  const closeReason = CLOSED_USE_CASE_REASONS[action];
  const savedClosure = closeReason && savedProposal?.action === action &&
    (action !== 'merge' || savedProposal.into === item.into) &&
    (action !== 'split' || sameValue(savedProposal.parts, item.parts));
  const active = origin === 'existing' && action !== 'revise-existing';
  const savedApproval = active ||
    (origin === 'candidate' && ['approve', 'revise'].includes(action) &&
      sameUseCaseDecision(savedProposal, decisionFor(id))) ||
    (origin === 'existing' && action === 'revise-existing' &&
      sameUseCaseDecision(saved?.existing?.[id], existingDecisionFor(id))) ||
    (action === 'add' &&
      sameUseCaseDecision(saved?.added.find((entry) => entry.id === id), addedEntry(id)) &&
      (origin !== 'split' || saved.proposals[item.from]?.parts?.includes(id)));
  const needsReview = (reason) => ({
    view: 'needs-review',
    reason: savedApproval && action !== 'pending' && origin !== 'split' ? `Approved · ${reason}` : reason,
  });

  if (item.omitted.length || item.issues.some(
    ({ severity, kind }) => severity === 'error' && kind !== 'semantic-overlap',
  )) {
    return needsReview(closeReason ? 'Fix the decision'
      : origin === 'split' && !item.draftCompleteness.complete ? 'Complete split part' : 'Fix the definition');
  }
  if (origin === 'existing' && action === 'pending') return needsReview('Review revision draft');
  if (item.reconciliations?.some(
    ({ targetId, status }) => id === targetId && status === 'unresolved',
  ) || item.semanticOverlaps?.some(
    (overlap) => id === overlap.sourceId && openUseCaseOverlap(overlap),
  )) {
    return needsReview('Reconcile overlap');
  }
  if (closeReason) {
    return savedClosure
      ? { view: 'closed', reason: closeReason }
      : needsReview(`Save ${action === 'reject' ? 'rejection' : action}`);
  }
  if (action === 'pending') {
    return needsReview(item.draftCompleteness.complete ? 'Decide on candidate' : 'Complete draft');
  }
  if (active && saved?.existing?.[id]) return needsReview('Save revision reset');
  if (!savedApproval) {
    return needsReview(origin === 'split' ? 'Save split part'
      : origin === 'existing' ? 'Save revision' : 'Save approval');
  }
  return {
    view: 'approved',
    reason: origin === 'split' ? 'Part of a saved split'
      : action === 'revise-existing' ? 'Saved revision'
        : origin === 'existing' ? 'Active catalog' : '',
  };
}

function useCaseCounts(useCases = state().useCases.map((item) => useCaseView(item))) {
  const counts = { 'needs-review': 0, approved: 0, closed: 0 };
  for (const { view } of useCases) counts[view] += 1;
  return counts;
}

function useCaseMatches(item, disposition) {
  const filter = session.filters.useCases;
  if (filter.status !== 'all' && disposition.view !== filter.status) return false;
  if (filter.outcome !== 'all' && (item.effective.outcome ?? '') !== filter.outcome) return false;
  const text = filter.text.trim().toLowerCase();
  const searchable = [
    item.id,
    item.effective.title,
    item.effective.persona,
    item.effective.goal,
    item.effective.success,
    ...journeysFor(item.effective.narrativeJourneys).map(({ title }) => title),
    disposition.reason,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (
    text &&
    !text
      .split(/\s+/)
      .every(
        (term) =>
          searchable.includes(term) ||
          (term.endsWith('s') &&
            term.length > 3 &&
            searchable.includes(term.slice(0, -1))),
      )
  ) {
    return false;
  }
  return true;
}

function revealUseCase(id) {
  const item = itemById(id);
  if (!item) return;
  const disposition = useCaseView(item);
  if (!useCaseMatches(item, disposition)) {
    const filter = session.filters.useCases;
    if (filter.status !== 'all') filter.status = disposition.view;
    filter.text = '';
    filter.outcome = 'all';
  }
}

function openUseCase(id) {
  session.useCase = id;
  revealUseCase(id);
  selectTab('use-cases', { route: false });
  renderUseCases();
  writeRoute({ push: true });
  (document.querySelector(`[data-focus-key="use-case:${CSS.escape(id)}"]`) ??
    document.getElementById('use-case-status'))?.focus();
}

function openUseCaseView(view) {
  Object.assign(session.filters.useCases, { status: view, text: '', outcome: 'all' });
  session.useCase = null;
  selectTab('use-cases', { route: false });
  renderUseCases();
  writeRoute({ push: true });
  document.getElementById('use-case-status')?.focus();
}

function useCaseEmptyMessage({ status, text, outcome }, counts) {
  if (status === 'needs-review' && !counts[status]) {
    return 'You’re caught up. No use-case decisions or follow-ups need review.';
  }
  if (text.trim() || outcome !== 'all') return 'No use cases match this search or outcome.';
  return {
    approved: 'No approved use cases without open review work.',
    closed: 'No rejected or superseded proposals.',
    all: 'No use cases are available in this review.',
  }[status];
}

function renderUseCases() {
  const panel = document.getElementById('panel-use-cases');
  const controls = reviewControlNodes();
  const active = document.activeElement;
  const focusedControl = active && controls.some(node => node?.contains(active)) ? active : null;
  const disclosures = new Set([...panel.querySelectorAll('details[data-revision-disclosure]')]
    .filter((node) => node.open).map((node) => node.getAttribute('data-revision-disclosure')));
  rerender(panel, () => {
    const { useCases, outcomes } = state();
    const filter = session.filters.useCases;
    const dispositions = new Map(useCases.map((item) => [item.id, useCaseView(item)]));
    const counts = useCaseCounts(dispositions.values());
    const visible = useCases.filter((item) => useCaseMatches(item, dispositions.get(item.id)));
    if (!visible.some(({ id }) => id === session.useCase) &&
        !(session.dirty && itemById(session.useCase))) {
      session.useCase = visible[0]?.id ?? null;
    }
    const changeFilter = (key, value) => {
      filter[key] = value;
      const selected = itemById(session.useCase);
      if (selected && !useCaseMatches(selected, useCaseView(selected))) session.useCase = null;
      renderUseCases();
      if (session.tab === 'use-cases') writeRoute();
    };
    const visibleExisting = visible.filter(
      ({ origin }) => origin === 'existing',
    );
    const visibleProposals = visible.filter(
      ({ origin }) => origin !== 'existing',
    );
    const groups = [
      {
        id: 'existing-catalog',
        title: 'Existing catalog',
        items: visibleExisting,
      },
      {
        id: 'proposals-and-additions',
        title: 'Proposals and owner additions',
        items: visibleProposals,
      },
    ].filter((group) => group.items.length);
    const filters = h(
      'div',
      { class: 'filters', role: 'group', 'aria-label': 'Filter use cases' },
      h('label', { for: 'use-case-status', text: 'Show' }),
      h(
        'select',
        {
          id: 'use-case-status',
          'data-focus-key': 'use-case-status',
          value: filter.status,
          onchange: (event) => changeFilter('status', event.target.value),
        },
        Object.entries(USE_CASE_VIEWS).map(([value, { label }]) =>
          h('option', { value, text: `${label} (${counts[value] ?? useCases.length})` }),
        ),
      ),
      h('label', { for: 'use-case-search', text: 'Search' }),
      h('input', {
        id: 'use-case-search',
        type: 'search',
        'data-focus-key': 'use-case-search',
        value: filter.text,
        oninput: (event) => changeFilter('text', event.target.value),
      }),
      outcomes.length > 1
        ? [
            h('label', { for: 'use-case-outcome', text: 'Outcome group' }),
            h(
              'select',
              {
                id: 'use-case-outcome',
                'data-focus-key': 'use-case-outcome',
                value: filter.outcome,
                onchange: (event) => changeFilter('outcome', event.target.value),
              },
              h('option', { value: 'all', text: 'All outcomes' }),
              outcomes.map((group) => h('option', { value: group.id, text: group.title })),
            ),
          ]
        : null,
    );
    const { candidate, review, preview } = session.data.paths;
    const authoringPrompt = `${AUTHOR_USE_CASE_PROMPT} Use these repository-relative review paths: ${JSON.stringify({ candidate, review, preview })}.`;
    const selected = useCases.find(({ id }) => id === session.useCase);
    const revision = selected && isExistingRevision(selected);
    const inbox = h(
      'div',
      { class: 'inbox', 'data-scroll-key': 'use-case-inbox', onkeydown: listKeys },
      h(
        'p',
        { id: 'use-case-list-count', class: 'muted' },
        `${visible.length} of ${counts[filter.status] ?? useCases.length} shown`,
      ),
      h('button', { type: 'button', class: 'secondary', 'data-focus-key': 'add-use-case', text: 'Add a use case', onclick: addUseCase }),
      h(
        'details',
        {},
        h('summary', { text: 'Author with Claude or Cursor' }),
        h('p', { class: 'hint', text: 'Start a conversation with the ux-guard skill in your repository. It can stage a draft for you to review here. Save any current edits before staging, then reopen review.' }),
        h('button', { type: 'button', class: 'secondary', text: 'Copy authoring prompt', onclick: () => copyText(authoringPrompt, 'Authoring prompt') }),
        h('p', { class: 'hint', text: authoringPrompt }),
      ),
      revision ? h('div', { class: 'revision-case-picker' },
        h('label', { for: 'revision-selected-case', text: 'Selected use case' }),
        h('select', {
          id: 'revision-selected-case', value: selected.id, 'data-focus-key': 'revision-selected-case',
          onchange: (event) => {
            session.useCase = event.target.value;
            writeRoute({ push: true });
            renderUseCases();
            if (!document.getElementById('revision-selected-case')) {
              document.querySelector(`[data-focus-key="use-case:${CSS.escape(session.useCase)}"]`)?.focus();
            }
          },
        },
        !visible.includes(selected) ? h('option', { value: selected.id, text: selected.effective.title ?? selected.id }) : null,
        visible.map(({ id, effective }) => h('option', { value: id, text: effective.title ?? id }))),
      ) : null,
      groups.length === 0 ? h('p', { text: useCaseEmptyMessage(filter, counts) }) : null,
      groups.map((group) =>
        h(
          'section',
          { class: 'group', 'aria-labelledby': `use-case-group-${group.id}` },
          h('h3', {
            id: `use-case-group-${group.id}`,
            text: `${group.title} (${group.items.length})`,
          }),
          h(
            'ul',
            { class: 'item-list', 'aria-label': `${group.title} use cases` },
            group.items.map((item) => {
              const { view, reason } = dispositions.get(item.id);
              const { label, tone } = USE_CASE_VIEWS[view];
              return h(
                'li',
                {},
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'item',
                    'data-list-item': true,
                    'data-focus-key': `use-case:${item.id}`,
                    'aria-current': item.id === session.useCase ? 'true' : null,
                    onclick: () => {
                      session.useCase = item.id;
                      writeRoute({ push: true });
                      renderUseCases();
                    },
                  },
                  h('span', { class: 'item-title', text: item.effective.title ?? item.id }),
                  h(
                    'span',
                    { class: 'item-meta' },
                    badge(label, tone),
                    reason ? h('span', { class: 'muted', text: reason }) : null,
                  ),
                ),
              );
            }),
          ),
        ),
      ),
    );
    return [
      h('h2', { text: 'Use cases' }),
      h('p', {
        class: 'muted use-case-view-help',
        text: {
          'needs-review': 'Decide on candidates and complete follow-up on definitions that still need work.',
          approved: 'Approved definitions with no open review work, including active catalog definitions.',
          closed: 'Rejected proposals and originals superseded by a merge or split. Out-of-scope surfaces and workflows are recorded separately in Coverage.',
          all: 'All definitions and proposals in this review, including closed originals.',
        }[filter.status],
      }),
      filters,
      h('div', { class: `master-detail${revision ? ' revision-workbench' : ''}` }, inbox, selected ? useCaseDetail(selected, disclosures) : null),
      mainAuditStatusCard('use-cases', {
        useCaseId: auditRowForUseCase(session.useCase)
          ? session.useCase
          : null,
      }),
    ];
  });
  placeReviewControls(controls);
  if (session.tab === 'use-cases') {
    renderHeader();
    renderIdentity();
  }
  if (focusedControl && document.activeElement !== focusedControl) focusedControl.focus({ preventScroll: true });
}

function rawKey(id, field) {
  return `${id}:${field}`;
}

function fieldValue(item, field) {
  if (item.origin === 'candidate') {
    const fields = decisionFor(item.id).fields ?? {};
    return Object.hasOwn(fields, field) ? fields[field] : item.proposed[field];
  }
  if (item.origin === 'existing') {
    const fields = existingDecisionFor(item.id)?.fields ?? {};
    return Object.hasOwn(fields, field)
      ? fields[field]
      : item.proposed[field];
  }
  return addedEntry(item.id)?.[field];
}

function editableItem(item) {
  if (item.origin === 'existing') {
    return Boolean(existingDecisionFor(item.id));
  }
  return item.origin !== 'candidate' || ['pending', 'approve', 'revise'].includes(decisionFor(item.id).action);
}

function isExistingRevision(item) {
  return item.origin === 'existing' && Boolean(existingDecisionFor(item.id));
}

function sameValue(left, right) {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

function setField(item, field, value) {
  if (item.origin === 'candidate') {
    const previous = decisionFor(item.id);
    if (!['pending', 'approve', 'revise'].includes(previous.action)) return;
    const decision = session.review.proposals[item.id] ?? { action: 'pending' };
    const preserveApproval =
      item.definitionStatus === 'proposal' && ['approve', 'revise'].includes(decision.action);
    const returnedCompletedDraft = item.definitionStatus === 'draft' && decision.action === 'revise';
    if (returnedCompletedDraft) decision.action = 'pending';
    decision.fields ??= {};
    if (value === undefined || sameValue(value, item.proposed[field])) delete decision.fields[field];
    else decision.fields[field] = value;
    if (Object.keys(decision.fields).length === 0) delete decision.fields;
    const journeyIncomplete = field === 'narrativeJourneys' && value !== undefined && !journeysComplete(value);
    if (preserveApproval) decision.action = journeyIncomplete ? 'pending' : decision.fields ? 'revise' : 'approve';
    if (decision.action === 'pending' && !decision.fields && !decision.note) delete session.review.proposals[item.id];
    else session.review.proposals[item.id] = decision;
    changed(
      preserveApproval && !journeyIncomplete
        ? decision.action === 'revise'
          ? 'Approval now applies to the edited definition shown.'
          : 'Approval now applies to the assessment proposal.'
        : returnedCompletedDraft || (preserveApproval && journeyIncomplete)
          ? 'The definition changed and is Undecided again until you explicitly approve it.'
          : undefined,
    );
    return;
  } else if (item.origin === 'existing') {
    session.review.existing ??= {};
    const decision =
      session.review.existing[item.id] ??
      { action: 'pending', fields: {} };
    decision.fields ??= {};
    if (value === undefined || sameValue(value, item.proposed[field])) {
      delete decision.fields[field];
    } else {
      decision.fields[field] = value;
    }
    if (Object.keys(decision.fields).length === 0) delete decision.fields;
    if (
      decision.action === 'revise' &&
      (!decision.fields || (field === 'narrativeJourneys' && value !== undefined && !journeysComplete(value)))
    ) {
      decision.action = 'pending';
    }
    session.review.existing[item.id] = decision;
    changed();
    return;
  } else {
    const entry = addedEntry(item.id);
    if (!entry) return;
    if (value === undefined) delete entry[field];
    else entry[field] = value;
    if (entry.origin === 'added' && actionOf(item) === 'add' &&
        field === 'narrativeJourneys' && value !== undefined && !journeysComplete(value)) {
      entry.decision = 'pending';
      changed('The journey is incomplete. Approve the definition again once it is ready.');
      return;
    }
    changed(
      entry.origin === 'added' && actionOf(item) === 'add'
        ? 'Approval now applies to the edited owner-added definition shown.'
        : undefined,
    );
    return;
  }
  changed();
}

function parseStarts(text) {
  const starts = [];
  const errors = [];
  text.split('\n').forEach((raw, index) => {
    const line = raw.trim();
    if (!line) return;
    const direct = /^route:\s*(.+)$/i.exec(line);
    if (direct) {
      const route = direct[1].trim();
      if (isCanonicalDirectRoute(route)) starts.push({ entry: 'route', route });
      else errors.push(`Line ${index + 1}: a direct route must be canonical, for example “route: /login”.`);
      return;
    }
    const assistant = /^assistant:\s*(.+)$/i.exec(line);
    if (assistant) {
      starts.push({ entry: 'assistant', prompt: assistant[1].trim() });
      return;
    }
    const parts = line.split(/\s+/);
    if (parts.length === 2 && NAV_ID.test(parts[0]) && parts[1].startsWith('/')) {
      starts.push({ nav_id: parts[0], route: parts[1] });
    } else {
      errors.push(
        `Line ${index + 1}: write “route: /direct-path”, “navigation-id /route”, or “assistant: prompt”.`,
      );
    }
  });
  return { starts, errors };
}

function isCanonicalDirectRoute(value) {
  if (
    value !== value.trim() ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('//') ||
    /[\s\\?#]/.test(value) ||
    /%(?:2e|2f|5c)/i.test(value)
  ) {
    return false;
  }
  if (value !== '/' && value.endsWith('/')) return false;
  return value.split('/').every((segment) => segment !== '.' && segment !== '..');
}

function formatStarts(starts = []) {
  return starts
    .map((start) => {
      if (start.entry === 'assistant') return `assistant: ${start.prompt}`;
      if (start.entry === 'route') return `route: ${start.route}`;
      return `${start.nav_id} ${start.route}`;
    })
    .join('\n');
}

function fieldControl(item, field, label, kind) {
  const id = `field-${field}`;
  const key = rawKey(item.id, field);
  const editable = editableItem(item);
  const error = session.fieldErrors.get(key);
  const proposed =
    item.origin === 'candidate' || item.origin === 'existing'
      ? item.proposed[field]
      : undefined;
  const current = fieldValue(item, field);
  const value = session.raw.has(key) ? session.raw.get(key) : current ?? '';
  const help = DEFINITION_HELP[field];
  const helpId = help ? `${id}-help` : null;
  const revision = isExistingRevision(item);
  const comparable = !revision && ['candidate', 'existing'].includes(item.origin) && !sameValue(current, proposed);
  const effectiveKind = revision && field !== 'title' ? 'textarea' : kind;
  const describedBy = [
    helpId,
    error ? `${id}-error` : null,
    comparable ? `${id}-proposed` : null,
  ]
    .filter(Boolean)
    .join(' ');
  const onInput = (event) => {
    const text = event.target.value;
    session.raw.set(key, text);
    if (!text.trim()) {
      if (field === 'title' && item.origin !== 'candidate') {
        session.fieldErrors.set(key, 'A use case needs a title.');
        renderUseCases();
        return;
      }
      session.fieldErrors.delete(key);
      setField(item, field, field === 'rationale' && item.origin !== 'candidate' ? '' : undefined);
      return;
    }
    session.fieldErrors.delete(key);
    setField(item, field, field === 'rationale' ? text : text.replace(/[\r\n\t]+/g, ' '));
  };
  return h(
    'div',
    { class: 'field' },
    h('label', { for: id, text: label }),
    help && !revision
      ? h('p', {
          id: helpId,
          class: 'hint',
          text: help,
        })
      : null,
    h(effectiveKind, {
      id,
      'data-focus-key': id,
      value,
      readonly: !editable,
      'aria-invalid': error ? 'true' : null,
      'aria-describedby': describedBy || null,
      rows: effectiveKind === 'textarea'
        ? revision && ['goal', 'success'].includes(field) ? '3' : '2'
        : null,
      oninput: onInput,
    }),
    comparable
      ? h('p', {
          id: `${id}-proposed`,
          class: 'hint',
          text: `${item.origin === 'existing' ? 'Active' : 'Proposed'}: ${proposed ?? '(not provided)'}`,
        })
      : null,
    error ? h('p', { id: `${id}-error`, class: 'field-error', text: error }) : null,
  );
}

function journeysComplete(journeys) {
  return journeys.length > 0 && journeys.every(({ title, steps, success }) =>
    title.trim() && steps.length && steps.every((step) => step.trim()) && success.trim(),
  );
}

function journeysFor(value) {
  if (!Array.isArray(value)) return [];
  return value.map((journey) => ({
    title: typeof journey?.title === 'string' ? journey.title : '',
    steps: Array.isArray(journey?.steps) ? journey.steps.filter((step) => typeof step === 'string') : [],
    success: typeof journey?.success === 'string' ? journey.success : '',
  }));
}

function narrativeJourneyEditor(item) {
  const field = 'narrativeJourneys';
  const id = `field-${field}`;
  const journeys = journeysFor(fieldValue(item, field));
  const editable = editableItem(item);
  const revision = isExistingRevision(item);
  const update = (operation) => {
    const next = journeysFor(fieldValue(item, field));
    operation(next);
    setField(item, field, next);
  };
  const input = (index, key, label) => {
    const controlId = `${id}-${index}-${key}`;
    const raw = session.raw.get(rawKey(item.id, controlId));
    const value = journeys[index][key];
    return h(
      'div',
      { class: 'field' },
      h('label', { for: controlId, text: label }),
      h(key === 'steps' || (revision && key === 'success') ? 'textarea' : 'input', {
        id: controlId,
        'data-focus-key': controlId,
        readonly: !editable,
        rows: key === 'steps' ? revision ? '6' : '3' : revision && key === 'success' ? '2' : null,
        maxlength: key === 'steps' ? null : '4000',
        value: raw ?? (key === 'steps' ? value.join('\n') : value),
        oninput: (event) => {
          const text = event.target.value;
          session.raw.set(rawKey(item.id, controlId), text);
          update((next) => {
            next[index][key] = key === 'steps'
              ? text.split(/\r?\n/).map((step) => step.replaceAll('\t', ' ').trim()).filter(Boolean)
              : text.trim();
          });
        },
      }),
    );
  };
  return h(
    'fieldset',
    { id, tabindex: '-1', 'aria-describedby': `${id}-help` },
    h('legend', { text: FIELD_LABELS[field] }),
    h('p', { id: `${id}-help`, class: 'hint', text: 'How does the person reach the outcome? Start with what prompts the task, describe what the user and product do, and end with what the user can observe. Include important variants. These scenarios are not executable tests or implementation bindings.' }),
    journeys.length === 0 ? h('p', { class: 'muted', text: 'No narrative journey recorded.' }) : null,
    journeys.map((_, index) =>
      h(
        'fieldset',
        { class: 'fields' },
        h('legend', { text: `Journey ${index + 1}` }),
        input(index, 'title', `Journey ${index + 1} title`),
        input(index, 'steps', 'Scenario steps (one per line)'),
        input(index, 'success', 'Observable end state'),
        editable ? h('button', {
          type: 'button',
          class: 'secondary',
          'data-focus-key': `remove-journey-${index}`,
          text: `Remove journey ${index + 1}`,
          onclick: () => {
            for (const key of session.raw.keys()) {
              if (key.startsWith(rawKey(item.id, `${id}-`))) session.raw.delete(key);
            }
            update((next) => next.splice(index, 1));
            renderUseCases();
          },
        }) : null,
      ),
    ),
    editable ? h('button', {
      type: 'button',
      class: 'secondary',
      'data-focus-key': 'add-narrative-journey',
      text: 'Add user journey',
      onclick: () => {
        update((next) => next.push({ title: '', steps: [], success: '' }));
        renderUseCases();
        document.getElementById(`${id}-${journeys.length}-title`)?.focus();
      },
    }) : null,
  );
}

function choiceControl(item, field, label, values) {
  const id = `field-${field}`;
  const current = fieldValue(item, field) ?? '';
  return h(
    'div',
    { class: 'field' },
    h('label', { for: id, text: label }),
    h(
      'select',
      {
        id,
        'data-focus-key': id,
        value: current,
        disabled: !editableItem(item),
        onchange: (event) => setField(item, field, event.target.value || undefined),
      },
      h('option', { value: '', text: 'Not set' }),
      values.map(([value, text]) => h('option', { value, text })),
    ),
  );
}

function listControl(item, field, label, help) {
  const id = `field-${field}`;
  const key = rawKey(item.id, field);
  const error = session.fieldErrors.get(key);
  const current = fieldValue(item, field);
  const formatted = field === 'starts' ? formatStarts(current) : (current ?? []).join('\n');
  return h(
    'div',
    { class: 'field' },
    h('label', { for: id, text: label }),
    h('p', { id: `${id}-help`, class: 'hint', text: help }),
    h('textarea', {
      id,
      rows: isExistingRevision(item) && field === 'requirements' ? '6' : '3',
      'data-focus-key': id,
      value: session.raw.has(key) ? session.raw.get(key) : formatted,
      readonly: !editableItem(item),
      'aria-invalid': error ? 'true' : null,
      'aria-describedby': [`${id}-help`, error ? `${id}-error` : null].filter(Boolean).join(' '),
      oninput: (event) => {
        session.raw.set(key, event.target.value);
        if (field === 'starts') {
          const parsed = parseStarts(event.target.value);
          if (parsed.errors.length) {
            session.fieldErrors.set(key, parsed.errors.join(' '));
            renderUseCases();
            return;
          }
          session.fieldErrors.delete(key);
          setField(item, field, parsed.starts);
          return;
        }
        const values = event.target.value.split('\n').map((line) => line.trim()).filter(Boolean);
        setField(item, field, values.length ? values : undefined);
      },
    }),
    error ? h('p', { id: `${id}-error`, class: 'field-error', text: error }) : null,
  );
}

function outcomeTitle(id) {
  return state().outcomes.find((outcome) => outcome.id === id)?.title ?? '';
}

function mergeTargets(source) {
  const targets = state().existingUseCases.map((entry) => ({
    ...entry,
    status: 'Active catalog',
    selectable: true,
    outcome: '',
  }));
  for (const item of state().useCases) {
    if (item.origin === 'existing') continue;
    if (item.id === source.id) continue;
    const action = actionOf(item);
    if (['reject', 'split', 'merge'].includes(action) || item.invalidDecision || !item.draftCompleteness.complete) continue;
    const subjects = state().subjects.filter((subject) => item.subjects.includes(subject.key));
    targets.push({
      id: item.id,
      title: fieldValue(item, 'title') ?? item.id,
      goal: fieldValue(item, 'goal') ?? '',
      success: fieldValue(item, 'success') ?? '',
      outcome: outcomeTitle(fieldValue(item, 'outcome')),
      starts: fieldValue(item, 'starts') ?? [],
      entryPoints: (fieldValue(item, 'starts') ?? []).length,
      surfaces: subjects.filter(({ type }) => type === 'surface').length,
      workflows: subjects.filter(({ type }) => type === 'workflow').length,
      status: ['approve', 'revise', 'add'].includes(action)
        ? actionLabel(item, action)
        : 'Must first be approved',
      selectable: ['approve', 'revise', 'add'].includes(action),
    });
  }
  return targets.sort((left, right) => left.title.localeCompare(right.title) || left.id.localeCompare(right.id));
}

function mergePreview(item, target) {
  const mapped = state().subjects.filter((subject) => item.subjects.includes(subject.key));
  const surfaceBindings = mapped.filter(({ type, route }) => type === 'surface' && route);
  const manualBindings = fieldValue(item, 'starts') ?? [];
  const movingBindings = [
    ...manualBindings,
    ...surfaceBindings.map((subject) => ({ nav_id: subject.id, route: subject.route })),
  ];
  const targetBindings = target.starts ?? [];
  const requirements = fieldValue(item, 'requirements') ?? [];
  const gaps = fieldValue(item, 'gaps') ?? [];
  const targetItem = itemById(target.id);
  const targetRequirements = targetItem ? fieldValue(targetItem, 'requirements') ?? [] : [];
  const targetGaps = targetItem ? fieldValue(targetItem, 'gaps') ?? [] : [];
  const duplicateRequirements = requirements.filter((value) => targetRequirements.includes(value)).length;
  const duplicateGaps = gaps.filter((value) => targetGaps.includes(value)).length;
  const duplicateBindings = movingBindings.filter((binding) =>
    targetBindings.some((targetBinding) => JSON.stringify(targetBinding) === JSON.stringify(binding)),
  ).length;
  const conflictingBindings = movingBindings.filter(
    (binding) =>
      binding.nav_id &&
      targetBindings.some(
        (targetBinding) => targetBinding.nav_id === binding.nav_id && targetBinding.route !== binding.route,
      ),
  ).length;
  return h(
    'section',
    { class: 'merge-preview', 'aria-labelledby': 'merge-preview-title' },
    h('h4', { id: 'merge-preview-title', text: `Merge preview: ${item.id} → ${target.id}` }),
    h(
      'ul',
      {},
      h('li', {
        text: `${mapped.filter(({ type }) => type === 'surface').length} surface mapping(s) and ${
          mapped.filter(({ type }) => type === 'workflow').length
        } workflow mapping(s) will resolve to the target.`,
      }),
      h('li', {
        text: `${manualBindings.length} manual entry point(s) and ${surfaceBindings.length} mapped navigation binding(s) will move.`,
      }),
      h('li', {
        text: `${requirements.length} requirement(s) and ${gaps.length} gap(s) will be combined; exact duplicates are removed.`,
      }),
      duplicateBindings || duplicateRequirements || duplicateGaps
        ? h('li', {
            text: `${duplicateBindings} duplicate binding(s), ${duplicateRequirements} duplicate requirement(s), and ${duplicateGaps} duplicate gap(s) already exist on the target.`,
          })
        : h('li', { text: 'No binding, requirement, or gap duplicates were found.' }),
      conflictingBindings
        ? h('li', {
            class: 'field-error',
            text: `${conflictingBindings} navigation binding conflict(s) use the same navigation id with a different route.`,
          })
        : h('li', { text: 'No navigation binding conflicts were found.' }),
      h('li', { text: 'The source Title, Persona, Goal, Customer Outcomes, Tier, and Effect do not replace the target definition.' }),
    ),
  );
}

function openMerge(item) {
  session.mergeFor = item.id;
  session.mergeTargetSearch = '';
  renderUseCases();
  document.getElementById('merge-target-search')?.focus();
  announce(`Choose the use case that ${fieldValue(item, 'title') ?? item.id} should merge into.`);
}

function chooseMergeTarget(item, target) {
  if (!target.selectable) return;
  const note = decisionFor(item.id).note;
  session.review.proposals[item.id] = { action: 'merge', into: target.id, ...(note ? { note } : {}) };
  session.mergeFor = item.id;
  changed(`${fieldValue(item, 'title') ?? item.id}: merge into ${target.title}.`);
}

function uniqueId(base) {
  const taken = new Set([...state().useCases.map(({ id }) => id), ...state().existingUseCases.map(({ id }) => id), ...session.review.added.map(({ id }) => id)]);
  let index = 1;
  while (taken.has(`${base}-${index}`)) index += 1;
  return `${base}-${index}`;
}

function removeParts(parentId) {
  const parts = session.review.added.filter((entry) => entry.origin === 'split' && entry.from === parentId).map(({ id }) => id);
  session.review.added = session.review.added.filter((entry) => !parts.includes(entry.id));
  for (const mapping of Object.values(session.review.mappings)) {
    mapping.useCaseIds = mapping.useCaseIds.filter((id) => !parts.includes(id));
  }
  return parts.length;
}

function setAction(item, action) {
  const previous = decisionFor(item.id);
  const note = previous.note;
  if (action === 'approve' && !item.proposedCompleteness.complete) return;
  if (action === 'revise' && (!item.changedFields.length || !item.draftCompleteness.complete)) return;
  session.mergeFor = null;
  let message = `${fieldValue(item, 'title') ?? item.id}: ${actionLabel(item, action)}.`;
  if (previous.action === 'split' && action !== 'split') {
    const removed = removeParts(item.id);
    message += ` Removed ${removed} split part${removed === 1 ? '' : 's'}.`;
  }
  let decision = { action };
  if (action === 'revise') decision.fields = structuredClone(previous.fields ?? {});
  if (action === 'pending' && previous.fields) decision.fields = structuredClone(previous.fields);
  if (action === 'split') {
    const parts = [uniqueId(`${item.id}-part`)];
    session.review.added.push(splitPart(item, parts[0], 1));
    parts.push(uniqueId(`${item.id}-part`));
    session.review.added.push(splitPart(item, parts[1], 2));
    decision.parts = parts;
    message += ' Created two parts to edit below.';
  }
  if (note) decision.note = note;
  if (action === 'pending' && !note && !decision.fields) delete session.review.proposals[item.id];
  else session.review.proposals[item.id] = decision;
  for (const key of [...session.raw.keys()]) if (key.startsWith(`${item.id}:`)) session.raw.delete(key);
  changed(message);
}

function approveCurrentDefinition(item) {
  setAction(item, item.changedFields.length ? 'revise' : 'approve');
}

function splitPart(item, id, index) {
  const part = { id, origin: 'split', from: item.id, title: `${fieldValue(item, 'title') ?? item.id} (part ${index})` };
  for (const field of ['persona', 'tier', 'effect', 'goal', 'success', 'outcome']) {
    const value = fieldValue(item, field);
    if (value !== undefined) part[field] = value;
  }
  const starts = fieldValue(item, 'starts');
  if (starts?.length) part.starts = structuredClone(starts);
  if (fieldValue(item, 'narrativeJourneys') !== undefined) part.narrativeJourneys = [];
  return part;
}

function addUseCase() {
  const id = uniqueId('new-use-case');
  const { outcome } = session.filters.useCases;
  session.filters.useCases = { text: '', status: 'all', outcome };
  session.review.added.push({
    id,
    origin: 'added',
    decision: 'pending',
    title: 'New use case',
    narrativeJourneys: [],
    ...(outcome && outcome !== 'all' ? { outcome } : {}),
  });
  Object.assign(session.filters.useCases, { status: 'needs-review', text: '' });
  session.useCase = id;
  changed(
    'Added an undecided use-case draft. Complete it and explicitly approve it before it becomes authoritative.',
  );
  window.setTimeout(() => document.getElementById('field-title')?.focus(), 300);
}

function renameAdded(item, next) {
  const entry = addedEntry(item.id);
  entry.id = next;
  for (const mapping of Object.values(session.review.mappings)) {
    mapping.useCaseIds = mapping.useCaseIds.map((id) => (id === item.id ? next : id));
  }
  for (const decision of Object.values(session.review.proposals)) {
    if (decision.into === item.id) decision.into = next;
    if (decision.parts) decision.parts = decision.parts.map((id) => (id === item.id ? next : id));
  }
  session.useCase = next;
  changed(`Renamed to ${next}.`);
}

function removeAdded(item) {
  session.review.added = session.review.added.filter((entry) => entry.id !== item.id);
  for (const mapping of Object.values(session.review.mappings)) {
    mapping.useCaseIds = mapping.useCaseIds.filter((id) => id !== item.id);
  }
  if (item.from) {
    const parent = session.review.proposals[item.from];
    if (parent?.parts) parent.parts = parent.parts.filter((id) => id !== item.id);
  }
  session.useCase = null;
  changed(`Removed ${item.id}.`);
}

function revisionFieldsFrom(item) {
  const fields = {};
  for (const field of [
    'title',
    'persona',
    'tier',
    'effect',
    'owner',
    'goal',
    'success',
    'narrativeJourneys',
    'rationale',
    'outcome',
    'starts',
    'requirements',
    'gaps',
  ]) {
    if (item.effective[field] !== undefined) {
      fields[field] = structuredClone(item.effective[field]);
    }
  }
  return fields;
}

function beginExistingRevision(item) {
  session.review.existing ??= {};
  session.review.existing[item.id] ??= {
    action: 'pending',
    fields: {},
  };
  if (session.filters.useCases.status === 'approved') {
    Object.assign(session.filters.useCases, { status: 'needs-review', text: '', outcome: 'all' });
  }
  changed(`${item.effective.title}: existing-definition revision started.`);
  renderUseCases();
  window.setTimeout(
    () => document.getElementById('field-title')?.focus(),
    0,
  );
}

function approveExistingRevision(item) {
  const decision = existingDecisionFor(item.id);
  if (
    !decision?.fields ||
    !item.changedFields.length ||
    !item.draftCompleteness.complete
  ) {
    return;
  }
  decision.action = 'revise';
  changed(
    `${item.effective.title}: revised stable definition approved for the saved review.`,
  );
}

function resetExistingRevision(item) {
  if (session.review.existing) {
    delete session.review.existing[item.id];
    if (Object.keys(session.review.existing).length === 0) {
      delete session.review.existing;
    }
  }
  for (const key of [...session.raw.keys()]) {
    if (key.startsWith(`${item.id}:`)) session.raw.delete(key);
  }
  for (const key of session.fieldErrors.keys()) {
    if (key.startsWith(`${item.id}:`)) session.fieldErrors.delete(key);
  }
  changed(`${item.proposed.title}: revision reset to the active catalog definition.`);
  renderUseCases();
  document.querySelector('[data-focus-key="revise-existing-definition"]')?.focus();
}

function upsertReconciliation(record) {
  session.review.reconciliations ??= [];
  const index = session.review.reconciliations.findIndex(
    ({ sourceId, targetId }) =>
      sourceId === record.sourceId && targetId === record.targetId,
  );
  if (index === -1) session.review.reconciliations.push(record);
  else session.review.reconciliations[index] = record;
}

function reviseExistingFromOverlap(item, targetId) {
  const target = itemById(targetId);
  if (!target || target.origin !== 'existing') return;
  const fields = revisionFieldsFrom(item);
  session.review.existing ??= {};
  session.review.existing[targetId] = {
    action: 'pending',
    fields,
    note: `Reconcile ${item.id} into the stable active definition ${targetId}.`,
  };
  const record = {
    sourceId: item.id,
    sourceOrigin: item.origin === 'candidate' ? 'candidate' : 'added',
    targetId,
    disposition: 'revise-existing',
    rationale:
      `The reviewed source materially overlaps ${targetId}; retain the stable ID and review its broader definition instead of activating a duplicate.`,
  };
  if (item.origin === 'candidate') {
    const note = decisionFor(item.id).note;
    session.review.proposals[item.id] = {
      action: 'merge',
      into: targetId,
      ...(note ? { note } : {}),
    };
  } else {
    record.source = {
      id: item.id,
      ...fields,
    };
    const savedSource = session.data.savedReview;
    if (
      savedSource &&
      session.data.review.added?.some(({ id }) => id === item.id)
    ) {
      record.sourceReview = structuredClone(savedSource);
    }
    session.review.added = session.review.added.filter(
      ({ id }) => id !== item.id,
    );
    for (const mapping of Object.values(session.review.mappings)) {
      mapping.useCaseIds = mapping.useCaseIds.map((id) =>
        id === item.id ? targetId : id,
      );
    }
  }
  upsertReconciliation(record);
  if (session.filters.useCases.status !== 'all') {
    Object.assign(session.filters.useCases, { status: 'needs-review', text: '', outcome: 'all' });
  }
  session.useCase = targetId;
  changed(
    `${item.effective.title}: archived as reconciliation evidence and transferred to stable definition ${targetId}. Review and approve the revision before saving.`,
  );
  renderUseCases();
}

function keepOverlapDistinct(item, targetId) {
  const rationale = item.effective.rationale?.trim();
  if (!rationale) return;
  upsertReconciliation({
    sourceId: item.id,
    sourceOrigin: item.origin === 'candidate' ? 'candidate' : 'added',
    targetId,
    disposition: 'distinct',
    rationale,
  });
  changed(
    `${item.effective.title}: explicitly retained as distinct from ${targetId}.`,
  );
}

function addSplitPart(parent) {
  const decision = session.review.proposals[parent.id];
  const id = uniqueId(`${parent.id}-part`);
  session.review.added.push(splitPart(parent, id, decision.parts.length + 1));
  decision.parts.push(id);
  changed(`Added split part ${id}.`);
}

function resetDraft(item) {
  const previous = decisionFor(item.id);
  const preserveApproval =
    item.definitionStatus === 'proposal' && ['approve', 'revise'].includes(previous.action);
  const decision = {
    action: preserveApproval ? 'approve' : 'pending',
    ...(previous.note ? { note: previous.note } : {}),
  };
  if (preserveApproval || previous.note) session.review.proposals[item.id] = decision;
  else delete session.review.proposals[item.id];
  for (const key of [...session.raw.keys()]) if (key.startsWith(`${item.id}:`)) session.raw.delete(key);
  for (const key of [...session.fieldErrors.keys()]) if (key.startsWith(`${item.id}:`)) session.fieldErrors.delete(key);
  changed(
    `${fieldValue(item, 'title') ?? item.id}: draft changes reset to the assessment ${
      item.definitionStatus === 'draft' ? 'draft' : 'proposal'
    }.${preserveApproval ? ' Approval now applies to the assessment proposal.' : ''}`,
  );
}

function focusDefinitionField(field) {
  document.getElementById(`field-${field}`)?.focus();
}

function missingFieldGuidance(completeness, prefix) {
  if (completeness.complete) return null;
  return h(
    'span',
    { class: 'decision-guidance' },
    `${prefix} `,
    completeness.missing.map((field, index) => [
      index ? ', ' : '',
      h('button', {
        type: 'button',
        class: 'link inline',
        'data-focus-key': `missing:${field}`,
        text: completeness.missingLabels[index],
        onclick: () => focusDefinitionField(field),
      }),
    ]),
    completeness.missing.length === 1 ? ' is provided.' : ' are provided.',
  );
}

function definitionDecisionOption({
  value,
  label,
  help,
  guidance = null,
  disabled = false,
  checked = false,
  onchange,
}) {
  return h(
    'div',
    { class: 'radio' },
    h('input', {
      type: 'radio',
      name: 'decision',
      id: `decision-${value}`,
      value,
      'data-focus-key': `decision-${value}`,
      checked,
      disabled,
      'aria-describedby': help || guidance ? `decision-${value}-help` : null,
      onchange,
    }),
    h('label', { for: `decision-${value}`, text: label }),
    help || guidance ? h(
      'p',
      {
        id: `decision-${value}-help`,
        class: disabled ? 'hint unavailable' : 'hint',
      },
      help,
      guidance,
    ) : null,
  );
}

function mergeTargetPicker(item) {
  const all = mergeTargets(item);
  const text = session.mergeTargetSearch.trim().toLowerCase();
  const visible = all.filter((target) =>
    `${target.title} ${target.id} ${target.status} ${target.goal} ${target.success} ${target.outcome}`
      .toLowerCase()
      .includes(text),
  );
  const selectedId = actionOf(item) === 'merge' ? decisionFor(item.id).into : null;
  const selected = all.find(({ id }) => id === selectedId) ?? null;
  return h(
    'section',
    { class: 'merge-picker', 'aria-labelledby': 'merge-picker-title' },
    h('h4', { id: 'merge-picker-title', text: 'Merge this proposal into …' }),
    h('p', {
      class: 'hint',
      text: 'Choose an approved target. Complete but undecided proposals are shown for context and must first be approved.',
    }),
    h('label', { for: 'merge-target-search', text: 'Search merge targets' }),
    h('input', {
      id: 'merge-target-search',
      type: 'search',
      'data-focus-key': 'merge-target-search',
      value: session.mergeTargetSearch,
      oninput: (event) => {
        session.mergeTargetSearch = event.target.value;
        renderUseCases();
      },
    }),
    h(
      'ul',
      { class: 'merge-targets', 'aria-label': 'Eligible merge targets' },
      visible.length
        ? visible.map((target) =>
            h(
              'li',
              { class: target.selectable ? '' : 'unavailable' },
              h(
                'button',
                {
                  type: 'button',
                  class: 'merge-target',
                  'data-focus-key': `merge-target:${target.id}`,
                  disabled: !target.selectable,
                  'aria-pressed': selectedId === target.id ? 'true' : 'false',
                  onclick: () => chooseMergeTarget(item, target),
                },
                h('strong', { text: target.title }),
                h('span', { class: 'muted', text: `${target.id} · ${target.status}` }),
                h('span', {
                  text: target.goal || target.outcome || target.success || 'No concise goal or outcome is recorded.',
                }),
                h('span', {
                  class: 'muted',
                  text: `${target.surfaces} surface(s) · ${target.workflows} workflow(s) · ${target.entryPoints} entry point(s)`,
                }),
              ),
            ),
          )
        : h('li', { text: 'No merge targets match this search.' }),
    ),
    selected ? mergePreview(item, selected) : h('p', { class: 'callout warn', text: 'No merge target selected. No merge decision has been completed.' }),
    actionOf(item) !== 'merge'
      ? h('button', {
          type: 'button',
          class: 'secondary',
          'data-focus-key': 'cancel-merge',
          text: 'Cancel merge',
          onclick: () => {
            session.mergeFor = null;
            renderUseCases();
            document
              .getElementById(
                item.definitionStatus === 'proposal' && ['approve', 'revise'].includes(actionOf(item))
                  ? 'decision-approve'
                  : `decision-${actionOf(item)}`,
              )
              ?.focus();
          },
        })
      : null,
  );
}

function auditRowForUseCase(useCaseId) {
  return (
    session.audit?.audit.assessment.useCaseAudit.rows.find(
      (row) => row.useCaseId === useCaseId,
    ) ?? null
  );
}

function openAuditArea(
  area,
  {
    useCaseId = null,
    subjectKey = null,
    patternId = null,
    focus = true,
    push = true,
  } = {},
) {
  if (!AUDIT_AREAS.includes(area)) return;
  session.auditArea = area;
  if (useCaseId) {
    session.auditUseCase = useCaseId;
    session.auditUseCaseExplicit = true;
  }
  if (subjectKey) {
    session.auditSubject = subjectKey;
    session.auditSubjectExplicit = true;
  }
  if (patternId) {
    session.auditPattern = patternId;
    session.auditPatternExplicit = true;
  }
  selectTab('audit', { route: false });
  writeRoute({ push });
  renderAudit();
  if (focus) {
    window.requestAnimationFrame(() => {
      const selected =
        area === 'use-cases' && session.auditUseCase
          ? document.querySelector(
              `[data-focus-key="audit-use-case:${CSS.escape(session.auditUseCase)}"]`,
            )
          : area === 'surfaces' && session.auditSubject
            ? document.querySelector(
                `[data-focus-key="audit-subject:${CSS.escape(session.auditSubject)}"]`,
              )
            : area === 'ui-patterns' && session.auditPattern
              ? document.querySelector(
                  `[data-focus-key="audit-pattern:${CSS.escape(session.auditPattern)}"]`,
                )
              : document.getElementById(`audit-area-tab-${area}`);
      selected?.focus();
    });
  }
  announce(`Opened ${AUDIT_AREA_LABELS[area]} audit.`);
}

function openUseCaseAudit(useCaseId) {
  const row = auditRowForUseCase(useCaseId);
  if (!row) return;
  session.filters.audit = {
    text: '',
    status: 'all',
    lifecycle: 'all',
    interfaceId: 'all',
  };
  openAuditArea('use-cases', { useCaseId });
  announce(`Opened the saved audit for ${row.title}.`);
}

function useCaseAuditAction(item) {
  const row = auditRowForUseCase(item.id);
  if (row) {
    return h('button', {
      type: 'button',
      class: 'secondary',
      'data-focus-key': `view-audit:${item.id}`,
      text: 'View audit',
      onclick: () => openUseCaseAudit(item.id),
    });
  }
  if (session.auditLoading) {
    return h('p', {
      class: 'hint',
      text: 'Audit availability is loading…',
    });
  }
  const unavailable =
    session.audit?.audit.assessment.useCaseAudit.pendingDefinitions.find(
      ({ useCaseId }) => useCaseId === item.id,
    );
  return h('p', {
    class: 'hint',
    text:
      unavailable?.reason ??
      'No saved audit row is available for this definition.',
  });
}

function overlapSignalText(signal) {
  if (signal.kind === 'shared-surface-or-workflow') {
    return `shared surfaces/workflows: ${signal.values.join(', ')}`;
  }
  if (signal.kind === 'shared-entry-point') {
    return `shared entry point${signal.values.length === 1 ? '' : 's'}`;
  }
  if (signal.kind === 'field-overlap') {
    return `${signal.field} evidence: ${signal.terms.join(', ')}`;
  }
  if (signal.kind === 'shared-authoring-intent') {
    return 'both definitions describe authoring or managing the same kind of capability';
  }
  if (signal.kind === 'combined-definition-overlap') {
    return `combined definition evidence: ${signal.terms.join(', ')}`;
  }
  return signal.kind;
}

function semanticOverlapCallout(item) {
  if (!item.semanticOverlaps?.length && !item.reconciliations?.length) {
    return null;
  }
  const requiresReconciliation = item.semanticOverlaps?.some(openUseCaseOverlap) ||
    item.reconciliations?.some(({ status }) => status === 'unresolved');
  return h(
    'section',
    {
      class: `callout ${requiresReconciliation ? 'danger' : 'info'}`,
      'aria-labelledby': 'semantic-overlap-title',
    },
    h('h4', {
      id: 'semantic-overlap-title',
      text:
        requiresReconciliation
          ? 'Semantic reconciliation required'
          : 'Semantic reconciliation',
    }),
    item.semanticOverlaps.map((overlap) => {
      const otherId =
        item.origin === 'existing' ? overlap.sourceId : overlap.targetId;
      const unresolved = openUseCaseOverlap(overlap);
      return h(
        'div',
        { class: 'semantic-overlap' },
        h('p', {},
          h('strong', {
            text: `${overlap.confidence === 'high' ? 'High-confidence' : 'Possible'} overlap with ${otherId}. `,
          }),
          unresolved
            ? 'Choose whether this revises the stable definition or remains distinct.'
            : overlap.resolution === 'unresolved'
              ? 'Retained for reference; the original proposal is not proceeding.'
              : `Resolution: ${OVERLAP_RESOLUTION_LABELS[overlap.resolution] ?? overlap.resolution}.`,
        ),
        h(
          'ul',
          {},
          overlap.signals.map((signal) =>
            h('li', { text: overlapSignalText(signal) }),
          ),
        ),
        unresolved && item.origin !== 'existing'
          ? h(
              'div',
              { class: 'actions' },
              h('button', {
                type: 'button',
                class: 'primary',
                'data-focus-key': `revise-existing:${otherId}`,
                text: 'Revise existing',
                onclick: () => reviseExistingFromOverlap(item, otherId),
              }),
              h('button', {
                type: 'button',
                class: 'secondary',
                'data-focus-key': `keep-distinct:${otherId}`,
                text: 'Keep as distinct proposal',
                disabled: !item.effective.rationale?.trim(),
                'aria-describedby': `keep-distinct-help:${otherId}`,
                onclick: () => keepOverlapDistinct(item, otherId),
              }),
              h('p', {
                id: `keep-distinct-help:${otherId}`,
                class: 'hint',
                text: item.effective.rationale?.trim()
                  ? 'This explicit owner action records the current product-intent rationale as the boundary.'
                  : 'Add a product-intent rationale before marking this definition distinct.',
              }),
            )
          : unresolved
            ? h('button', {
                type: 'button',
                class: 'link',
                text: `Review ${otherId}`,
                onclick: () => openUseCase(otherId),
              })
            : null,
      );
    }),
    item.reconciliations?.map((record) =>
      h(
        'div',
        {},
        h('p', { class: 'hint' }, `Trace: ${record.sourceId} → ${record.targetId} · ${record.disposition} · ${record.status}.`),
        record.issues.length ? h('ul', {}, record.issues.map((message) => h('li', { text: message }))) : null,
      ),
    ),
  );
}

function existingDefinitionDecision(item) {
  const relatedOverlap = item.semanticOverlaps?.some(openUseCaseOverlap);
  return h(
    'div',
    { class: 'decision' },
    h('p', {
      class: `callout ${relatedOverlap ? 'warn' : 'ok'}`,
      text: relatedOverlap
        ? 'This definition is already active. Review the overlapping proposal to reconcile it with this definition.'
        : 'This definition is already approved in the active catalog. Coverage is tracked separately. The active definition stays unchanged until a revision is approved and activated.',
    }),
    h('button', {
      type: 'button',
      class: 'secondary',
      'data-focus-key': 'revise-existing-definition',
      text: 'Revise this use case',
      onclick: () => beginExistingRevision(item),
    }),
  );
}

function revisionDisclosure(item, key, label, disclosures, ...children) {
  const identity = `${item.id}:${key}`;
  return h('details', {
    class: 'revision-disclosure',
    'data-revision-disclosure': identity,
    open: disclosures.has(identity),
  }, h('summary', { 'data-focus-key': `revision:${key}`, text: label }), ...children);
}

function revisionValue(field, value) {
  if (value === undefined || value === null) return '(Not provided)';
  if (value === '' || (Array.isArray(value) && !value.length)) return '(None)';
  if (field === 'starts') return formatStarts(value);
  if (field === 'outcome') return outcomeTitle(value) || value;
  if (field === 'narrativeJourneys') return journeysFor(value).map(({ title, steps, success }) =>
    [title, ...steps.map((step, index) => `${index + 1}. ${step}`), `Observable end state: ${success}`].join('\n')).join('\n\n');
  if (Array.isArray(value)) return value.join('\n');
  return value;
}

function revisionFieldIssues(item) {
  if (!session.fieldErrors.size) return null;
  const [key, message] = session.fieldErrors.entries().next().value;
  const [id, field] = key.split(':');
  return h(
    'p',
    { id: 'revision-field-issues', class: 'field-error', role: 'alert' },
    'Cannot save. ',
    h('button', {
      type: 'button', class: 'link inline', 'data-focus-key': 'revision-fix-field',
      text: `Fix ${FIELD_LABELS[field] ?? ({ starts: 'Entry points', id: 'Use-case id' }[field] ?? field)}${id === item.id ? '' : ` in ${itemById(id)?.effective.title ?? id}`}`,
      onclick: () => {
        if (id !== item.id) openUseCase(id);
        focusDefinitionField(field);
      },
    }),
    `: ${message}`,
  );
}

function existingRevisionDetail(item, disclosures) {
  const decision = existingDecisionFor(item.id);
  const approved = decision.action === 'revise' && !item.invalidDecision;
  const approvedSaved = approved && session.data.saved &&
    sameUseCaseDecision(session.data.review.existing?.[item.id], decision);
  const ownErrors = [...session.fieldErrors.keys()].some((key) => key.startsWith(`${item.id}:`));
  const canApprove = !ownErrors && item.changedFields.length > 0 && item.draftCompleteness.complete;
  const title = fieldValue(item, 'title') ?? item.id;
  const changedCount = item.changedFields.length;
  return h('article', { class: 'detail revision-editor', 'aria-labelledby': 'detail-title' },
    h('header', { class: 'revision-heading' },
      h('div', {}, h('h3', { id: 'detail-title', text: title }), h('code', { class: 'muted', text: item.id })),
      badge(approvedSaved ? 'Approved stable-ID revision' : approved ? 'Approval selected' : 'Revision draft',
        approvedSaved ? 'ok' : 'muted'),
    ),
    h('div', { class: 'revision-actions' },
      h('fieldset', { class: 'revision-decisions', 'aria-describedby': 'revision-decision-scope' },
        h('legend', { text: 'Revision decision' }),
        h('div', { class: 'revision-options' },
          definitionDecisionOption({
            value: 'pending', label: 'Keep revision as draft', checked: !approved,
            onchange: () => {
              decision.action = 'pending';
              changed(`${title}: revision remains a draft.`);
              renderUseCases();
            },
          }),
          definitionDecisionOption({
            value: 'revise-existing', label: 'Approve revised use case',
            disabled: !canApprove, checked: approved,
            onchange: () => { approveExistingRevision(item); renderUseCases(); },
          }),
        ),
      ),
      h('p', { id: 'revision-decision-scope', class: 'muted compact',
        text: approved
          ? 'Saving records revised intent for the same ID and mappings. It does not activate the catalog or enforcement.'
          : 'Saving a draft preserves your work without approving it or changing the active catalog.',
      }),
      ownErrors ? null : missingFieldGuidance(item.draftCompleteness, 'Approval is available when'),
      !ownErrors && !changedCount && item.draftCompleteness.complete
        ? h('p', { class: 'muted compact', text: 'Change a definition field before approving.' }) : null,
      revisionFieldIssues(item),
      h('div', { id: 'revision-save-slot' }),
      h('div', { id: 'revision-feedback-slot' }),
    ),
    semanticOverlapCallout(item),
    useCaseIssues(item),
    revisionDisclosure(item, 'compare',
      `Compare with active definition · ${changedCount} changed field${changedCount === 1 ? '' : 's'}`, disclosures,
      changedCount ? h('dl', { class: 'revision-comparison' }, item.changedFields.map((field) => [
        h('dt', { text: FIELD_LABELS[field] ?? field }),
        h('dd', {}, [['Active', item.proposed[field]], ['Revision', fieldValue(item, field)]].map(([label, value]) =>
          h('div', {}, h('strong', { text: label }), h('p', { text: revisionValue(field, value) })))),
      ])) : h('p', { text: 'No definition fields differ from the active catalog.' }),
      h('button', {
        type: 'button', class: 'secondary', 'data-focus-key': 'reset-existing-revision',
        text: 'Reset to active definition', onclick: () => resetExistingRevision(item),
      }),
      h('p', { class: 'muted compact', text: 'Reset discards the revision here. Save to record that choice.' }),
    ),
    h('fieldset', { class: 'revision-fields' },
      h('legend', { text: approved ? 'Revised definition' : 'Edit definition draft' }),
      TEXT_FIELDS.slice(0, 4).map(([field, label, kind]) => fieldControl(item, field, label, kind)),
      listControl(item, 'requirements', FIELD_LABELS.requirements, 'One requirement per line.'),
      narrativeJourneyEditor(item),
      fieldControl(item, 'rationale', FIELD_LABELS.rationale, 'textarea'),
      h('div', { class: 'field-row' },
        choiceControl(item, 'tier', 'Tier', TIERS.map((tier) => [tier, tier])),
        choiceControl(item, 'effect', 'Effect', EFFECTS.map((effect) => [effect, effect])),
        state().outcomes.some(({ id }) => id)
          ? choiceControl(item, 'outcome', 'Outcome group (optional)', state().outcomes.filter(({ id }) => id).map(({ id, title: text }) => [id, text]))
          : null,
      ),
      listControl(item, 'starts', 'Entry points (optional)',
        'One per line. Use “route: /login”, “navigation-id /route”, or “assistant: prompt”. Mapped navigation surfaces are added automatically.'),
      listControl(item, 'gaps', 'Known gaps', 'One gap per line.'),
      revisionDisclosure(item, 'guidance', 'Definition writing guidance', disclosures,
        h('dl', {}, TEXT_FIELDS.filter(([field]) => DEFINITION_HELP[field]).map(([field, label]) => [
          h('dt', { text: label }), h('dd', { id: `field-${field}-help`, text: DEFINITION_HELP[field] }),
        ]))),
    ),
    revisionDisclosure(item, 'coverage', 'Coverage and catalog definitions', disclosures,
      h('div', { class: 'revision-coverage' },
        item.implementationCoverage.status === 'bound'
          ? badge(`${item.implementationCoverage.entryPoints} entry point${item.implementationCoverage.entryPoints === 1 ? '' : 's'} bound`, 'ok')
          : badge('Entry points unbound · Browser delivery not auditable', 'warn'),
        h('p', { class: 'muted compact', text: `Product capability: ${item.capability}` }),
        useCaseAuditAction(item),
      ),
      h('h4', { text: 'Active catalog definition' }),
      h('pre', { class: 'code', tabindex: '0', 'aria-label': 'Active catalog definition', text: entryText(item.proposed) }),
      useCaseSourcesAndEntry(item),
      h('div', { id: 'revision-audit-slot' }),
    ),
  );
}

function useCaseIssues(item) {
  const issues = item.issues.filter(({ kind }) => kind !== 'semantic-overlap');
  return issues.length || item.omitted.length
    ? h('ul', { class: 'issue-list' },
        issues.map((issue) => h('li', { class: issue.severity }, badge(issue.severity === 'error' ? 'Blocking' : 'Warning', issue.severity === 'error' ? 'danger' : 'warn'), ' ', issue.message)),
        item.omitted.map((reason) => h('li', { class: 'error' }, badge('Not in catalog', 'danger'), ` ${reason}`)),
      )
    : null;
}

function useCaseDetail(item, disclosures) {
  if (isExistingRevision(item)) return existingRevisionDetail(item, disclosures);
  const action = actionOf(item);
  const disposition = useCaseView(item);
  const { label, tone } = USE_CASE_VIEWS[disposition.view];
  const title = fieldValue(item, 'title') ?? item.id;
  const targets = item.origin === 'candidate' ? mergeTargets(item) : [];
  const decisionNote = item.origin === 'candidate' ? decisionFor(item.id).note ?? '' : '';
  const idKey = rawKey(item.id, 'id');
  const idError = session.fieldErrors.get(idKey);
  const hasFieldErrors = [...session.fieldErrors.keys()].some((key) => key.startsWith(`${item.id}:`));
  const mergeOpen = session.mergeFor === item.id || action === 'merge';
  const incompleteSource = item.definitionStatus === 'draft';
  const actions = [
    {
      value: 'pending',
      label: incompleteSource ? 'Keep as draft' : 'Keep as candidate',
      help: incompleteSource
        ? 'Continue completing this discovery draft without accepting or rejecting it.'
        : 'Continue editing a draft revision without accepting or rejecting the proposal.',
    },
    ...(incompleteSource
      ? [
          {
            value: 'revise',
            label: 'Approve completed use case',
            help:
              item.changedFields.length && item.draftCompleteness.complete
                ? `Approve the completed definition with ${item.changedFields.map((field) => FIELD_LABELS[field] ?? field).join(', ')} added or changed. Once saved, this is authoritative use-case intent shared by Browser UI, Agentic, and API; it does not activate the catalog or enforcement.`
                : item.changedFields.length
                  ? null
                  : 'Complete the missing definition fields below before approving this use case.',
            guidance: missingFieldGuidance(item.draftCompleteness, 'Available when'),
            disabled: hasFieldErrors || !item.changedFields.length || !item.draftCompleteness.complete,
          },
        ]
      : [
          {
            value: 'approve',
            label: 'Approve this use case',
            help: item.changedFields.length
              ? `Approve the complete definition currently shown, including changes to ${item.changedFields.map((field) => FIELD_LABELS[field] ?? field).join(', ')}. Once saved, this is authoritative use-case intent shared by Browser UI, Agentic, and API; it does not activate the catalog or enforcement.`
              : 'Approve the complete definition currently shown. Once saved, this is authoritative use-case intent shared by Browser UI, Agentic, and API; it does not activate the catalog or enforcement.',
            disabled: hasFieldErrors || !item.draftCompleteness.complete,
          },
        ]),
    {
      value: 'reject',
      label: incompleteSource ? 'Reject this draft' : 'Reject this proposal',
      help: 'Do not add this use case. Its mapped surfaces and workflows become unresolved.',
    },
    {
      value: 'merge',
      label: incompleteSource ? 'Merge this draft into …' : 'Merge this proposal into …',
      help: targets.length
        ? 'Choose the approved use case that should receive this proposal’s mappings and implementation details.'
        : 'No complete, non-rejected merge targets are available.',
      disabled: targets.length === 0,
    },
    {
      value: 'split',
      label: incompleteSource ? 'Split this draft into separate use cases' : 'Split into separate use cases',
      help: 'Create two draft parts. Mapped items stay unresolved until you assign them to approved parts.',
    },
  ];
  return h(
    'article',
    { class: 'detail', 'aria-labelledby': 'detail-title' },
    h(
      'header',
      { class: 'detail-header' },
      h('h3', { id: 'detail-title', text: title }),
      h(
        'p',
        { class: 'muted' },
        `${item.id} · `,
        item.origin === 'existing'
          ? 'Existing active catalog definition'
          : item.origin === 'candidate'
          ? incompleteSource
            ? 'Incomplete draft from the assessment'
            : 'Complete proposal from the assessment'
          : item.origin === 'split'
            ? `Split from ${item.from}`
            : 'Added during review',
        ' · ',
        badge(label, tone),
        disposition.reason ? ` ${disposition.reason}` : null,
      ),
      action === 'merge' && itemById(item.into) ? h('button', {
        type: 'button',
        class: 'link',
        text: `Open merge destination: ${itemById(item.into).effective.title}`,
        onclick: () => openUseCase(item.into),
      }) : null,
      item.catalogEntry
        ? h(
            'p',
            { class: 'muted' },
            item.implementationCoverage.status === 'bound'
              ? badge(`${item.implementationCoverage.entryPoints} entry point${item.implementationCoverage.entryPoints === 1 ? '' : 's'} bound`, 'ok')
              : badge('Entry points unbound · Browser delivery not auditable', 'warn'),
          )
        : null,
      useCaseAuditAction(item),
      ['candidate', 'existing'].includes(item.origin) &&
      item.proposed.rationale
        ? h(
            'p',
            { class: 'rationale' },
            h('strong', { text: 'Product-intent rationale: ' }),
            item.proposed.rationale,
          )
        : null,
      item.assessmentNotes?.length
        ? h(
            'details',
            { class: 'assessment-evidence' },
            h('summary', { text: 'Assessment evidence and diagnostics' }),
            h('p', {
              class: 'hint',
              text:
                'Non-authoritative discovery observations. These notes explain implementation evidence or defects and do not become use-case rationale or catalog policy.',
            }),
            h(
              'ul',
              {},
              item.assessmentNotes.map((note) => h('li', { text: note })),
            ),
          )
        : null,
      item.capability !== 'unknown' ? h('p', { class: 'muted', text: `Product capability: ${item.capability}` }) : null,
    ),
    semanticOverlapCallout(item),
    item.origin === 'candidate' && incompleteSource && action === 'pending'
      ? h(
          'section',
          {
            class: `callout ${item.draftCompleteness.complete ? 'ok' : 'warn'}`,
            'aria-labelledby': 'complete-draft-title',
          },
          h('h4', { id: 'complete-draft-title', text: 'Complete this draft' }),
          item.draftCompleteness.complete
            ? h('p', {
                text: 'The definition is now complete. It remains Undecided until you choose “Approve completed use case.”',
              })
            : h(
                'p',
                {},
                'This draft is missing part of the definition. ',
                missingFieldGuidance(item.draftCompleteness, 'This draft can be approved when'),
              ),
        )
      : null,
    item.origin === 'candidate' && item.changedFields.length
      ? h(
          'section',
          { class: `draft-revision ${action === 'pending' ? 'pending' : 'accepted'}`, 'aria-labelledby': 'draft-revision-title' },
          h('h4', {
            id: 'draft-revision-title',
            text:
              action === 'pending'
                ? incompleteSource
                  ? 'Draft completion · still Undecided'
                  : 'Draft revision · still Undecided'
                : incompleteSource
                  ? 'Approved completed definition'
                  : 'Approved definition',
          }),
          h('p', {
            text: `Changed fields: ${item.changedFields.map((field) => FIELD_LABELS[field] ?? field).join(', ')}.`,
          }),
          action === 'pending'
            ? h('p', { class: 'hint', text: 'Saving preserves this undecided draft but does not approve it.' })
            : null,
          h('button', {
                type: 'button',
                class: 'secondary',
                'data-focus-key': 'reset-draft',
                text: incompleteSource ? 'Reset to discovery draft' : 'Reset to assessment proposal',
                onclick: () => resetDraft(item),
              }),
        )
      : null,
    useCaseIssues(item),
    item.origin === 'candidate'
      ? h(
          'fieldset',
          { class: 'decision' },
          h('legend', { text: 'Decision' }),
          actions.map(({ value, label, help, guidance, disabled }) =>
            definitionDecisionOption({
              value,
              label,
              help,
              guidance,
              disabled,
              checked:
                value === 'merge'
                  ? mergeOpen
                  : !mergeOpen &&
                    (value === 'approve' && !incompleteSource
                      ? ['approve', 'revise'].includes(action)
                      : action === value),
              onchange: () =>
                value === 'merge'
                  ? openMerge(item)
                  : value === 'approve' && !incompleteSource
                    ? approveCurrentDefinition(item)
                    : setAction(item, value),
            }),
          ),
          mergeOpen ? mergeTargetPicker(item) : null,
          action === 'split'
            ? h(
                'div',
                { class: 'split-parts' },
                h('p', { text: `Parts: ${decisionFor(item.id).parts.join(', ')}` }),
                h(
                  'ul',
                  { class: 'inline-list' },
                  decisionFor(item.id).parts.map((part) =>
                    h('li', {}, h('button', { type: 'button', class: 'link', 'data-focus-key': `open-part:${part}`, text: `Edit ${part}`, onclick: () => openUseCase(part) })),
                  ),
                ),
                h('button', { type: 'button', class: 'secondary', 'data-focus-key': 'add-part', text: 'Add another part', onclick: () => addSplitPart(item) }),
              )
            : null,
          h(
            'div',
            { class: 'field' },
            h('label', { for: 'decision-note', text: 'Decision note (optional)' }),
            h('textarea', {
              id: 'decision-note',
              rows: '2',
              'data-focus-key': 'decision-note',
              value: decisionNote,
              oninput: (event) => {
                const decision = session.review.proposals[item.id] ?? { action: 'pending' };
                if (event.target.value) decision.note = event.target.value;
                else delete decision.note;
                if (decision.action === 'pending' && !decision.note && !decision.fields) delete session.review.proposals[item.id];
                else session.review.proposals[item.id] = decision;
                changed();
              },
            }),
          ),
        )
      : item.origin === 'existing'
        ? existingDefinitionDecision(item)
        : h(
          'div',
          { class: 'decision' },
          item.origin === 'added'
            ? h(
                'fieldset',
                { class: 'decision' },
                h('legend', { text: 'Decision' }),
                definitionDecisionOption({
                  value: 'pending',
                  label: item.draftCompleteness.complete ? 'Keep as candidate' : 'Keep as draft',
                  help:
                    'Save this draft without making it authoritative use-case intent or including it in the inactive catalog preview.',
                  checked: action === 'pending',
                  onchange: () => setAddedDecision(item.id, 'pending'),
                }),
                definitionDecisionOption({
                  value: 'approve',
                  label: 'Approve this added use case',
                  help:
                    'Once saved, this complete definition is authoritative use-case intent shared by Browser UI, Agentic, and API. Catalog activation and enforcement remain separate and inactive.',
                  guidance: missingFieldGuidance(
                    item.draftCompleteness,
                    'Available when',
                  ),
                  disabled:
                    hasFieldErrors || !item.draftCompleteness.complete,
                  checked: action === 'add',
                  onchange: () => setAddedDecision(item.id, 'approved'),
                }),
                h('p', {
                  class: `callout ${action === 'add' ? 'ok' : 'warn'}`,
                  text:
                    action === 'add'
                      ? item.legacyApproval
                        ? 'Approved in the saved review under the original add-and-save semantics. This owner decision is preserved; changing it is optional.'
                        : 'Approved owner-added definition. Saving preserves this explicit approval.'
                      : 'Still Undecided. Saving preserves this draft but does not approve it.',
                }),
              )
            : null,
          h('div', { class: 'field' },
            h('label', { for: 'field-id', text: 'Use-case id' }),
            h('input', {
              id: 'field-id',
              'data-focus-key': 'field-id',
              value: session.raw.has(idKey) ? session.raw.get(idKey) : item.id,
              'aria-invalid': idError ? 'true' : null,
              'aria-describedby': idError ? 'field-id-error' : 'field-id-help',
              onchange: (event) => {
                const next = event.target.value.trim();
                session.raw.set(idKey, next);
                const taken = new Set([...state().useCases.map(({ id }) => id), ...state().existingUseCases.map(({ id }) => id)]);
                if (!USE_CASE_ID.test(next)) session.fieldErrors.set(idKey, 'Use lowercase words separated by hyphens.');
                else if (next !== item.id && taken.has(next)) session.fieldErrors.set(idKey, `${next} is already used.`);
                else {
                  session.fieldErrors.delete(idKey);
                  session.raw.delete(idKey);
                  if (next !== item.id) renameAdded(item, next);
                  return;
                }
                renderUseCases();
              },
            }),
            h('p', { id: 'field-id-help', class: 'hint', text: 'Lowercase words separated by hyphens. Changes apply when you leave the field.' }),
            idError ? h('p', { id: 'field-id-error', class: 'field-error', text: idError }) : null,
          ),
          h('button', { type: 'button', class: 'danger', 'data-focus-key': 'remove-added', text: item.origin === 'split' ? 'Remove this split part' : 'Remove this added use case', onclick: () => removeAdded(item) }),
        ),
    h(
      'fieldset',
      { class: 'fields', disabled: ['reject', 'merge', 'split'].includes(action) },
      h('legend', {
        text:
          item.origin !== 'split' && editableItem(item)
            ? action === 'pending'
              ? 'Definition draft'
              : 'Definition'
            : 'Catalog details',
      }),
      item.origin !== 'split' && editableItem(item)
        ? h('p', {
            class: 'hint',
            text: item.origin === 'added'
              ? action === 'pending'
                ? 'Complete this definition while it remains Undecided, then choose “Approve this added use case.” Saving preserves the draft without approving it.'
                : 'The owner-added definition shown is approved. Once saved, it is authoritative shared use-case intent; catalog activation and enforcement remain inactive.'
              : incompleteSource
              ? action === 'pending'
                ? 'Complete this definition while it remains Undecided. Saving preserves your work; approval requires “Approve completed use case.” Blank fields keep the assessment value.'
                : 'The completed definition is approved. Further edits return it to Undecided until you approve it again.'
              : action === 'pending'
                ? 'Edit the definition while it remains Undecided, then choose “Approve this use case.” Blank fields keep the assessment value.'
                : 'The complete definition shown is approved. Once saved, it is authoritative shared use-case intent. Further edits keep this approval choice and update the definition it applies to.',
          })
        : null,
      TEXT_FIELDS.slice(0, 3).map(([field, label, kind]) => fieldControl(item, field, label, kind)),
      h('div', { class: 'field-row' },
        choiceControl(item, 'tier', 'Tier', TIERS.map((tier) => [tier, tier])),
        choiceControl(item, 'effect', 'Effect', EFFECTS.map((effect) => [effect, effect])),
        state().outcomes.some(({ id }) => id)
          ? choiceControl(item, 'outcome', 'Outcome group (optional)', state().outcomes.filter(({ id }) => id).map(({ id, title: text }) => [id, text]))
          : null,
      ),
      TEXT_FIELDS.slice(3).map(([field, label, kind]) => fieldControl(item, field, label, kind)),
      narrativeJourneyEditor(item),
      listControl(
        item,
        'starts',
        'Entry points (optional)',
        'Leave blank when the implementation binding is not known yet. One per line. Direct route: “route: /login”. Navigation: “navigation-id /route”. Assistant: “assistant: prompt”. Mapped navigation surfaces are added automatically.',
      ),
      listControl(item, 'requirements', FIELD_LABELS.requirements, 'One requirement per line.'),
      listControl(item, 'gaps', 'Known gaps', 'One gap per line.'),
    ),
    useCaseSourcesAndEntry(item),
  );
}

function useCaseSourcesAndEntry(item) {
  const subjects = state().subjects.filter((subject) => item.subjects.includes(subject.key));
  return h(
      'div',
      { class: 'side-by-side' },
      h(
        'section',
        { 'aria-labelledby': 'sources-title' },
        h('h4', { id: 'sources-title', text: `Source surfaces and workflows (${subjects.length})` }),
        subjects.length
          ? h('ul', { class: 'subject-list' }, subjects.map((subject) =>
              h('li', {},
                h('button', { type: 'button', class: 'link', 'data-focus-key': `source:${subject.key}`, text: subject.label, onclick: () => goToScope(subject.key) }),
                ' ', badge(subject.type === 'surface' ? 'Surface' : 'Workflow', 'muted'), ' ', badge(STATUS_LABELS[subject.status], statusTone(subject.status)),
                h('p', { class: 'muted', text: [subject.route ?? subject.entry, subject.sources.join(', ')].filter(Boolean).join(' · ') }),
              ),
            ))
          : h('p', { class: 'muted', text: 'Nothing is mapped to this use case yet.' }),
      ),
      h(
        'section',
        { 'aria-labelledby': 'entry-title' },
        h('h4', { id: 'entry-title', text: 'Resulting catalog entry' }),
        item.catalogEntry
          ? h('pre', { class: 'code', tabindex: '0', 'aria-label': 'Resulting catalog entry', text: entryText(item.catalogEntry) })
          : h('p', { class: 'muted', text: item.omitted.length ? `Not included: ${item.omitted.join('; ')}` : actionOf(item) === 'pending' ? 'Not included until a decision is made.' : 'Not included in the catalog.' }),
      ),
  );
}

function entryText(entry) {
  const lines = [];
  for (const [key, value] of Object.entries(entry)) {
    if (Array.isArray(value)) {
      lines.push(`${key}:`);
      for (const item of value) {
        if (typeof item === 'string') lines.push(`  - ${item}`);
        else lines.push(`  - ${Object.entries(item).map(([k, v]) => `${k}: ${v}`).join(', ')}`);
      }
    } else {
      lines.push(`${key}: ${value}`);
    }
  }
  return lines.join('\n');
}

function subjectMatches(subject) {
  const filter = session.filters.subjects;
  if (filter.status !== 'all' && subject.status !== filter.status) return false;
  if (filter.type !== 'all' && subject.type !== filter.type) return false;
  const text = filter.text.trim().toLowerCase();
  if (text && !`${subject.id} ${subject.label} ${subject.route ?? ''} ${subject.entry ?? ''}`.toLowerCase().includes(text)) return false;
  return true;
}

function renderCoverage() {
  const panel = document.getElementById('panel-coverage');
  rerender(panel, () => {
    const { subjects, summary } = state();
    const filter = session.filters.subjects;
    const visible = subjects.filter(subjectMatches);
    if (!session.subject || !subjects.some(({ key }) => key === session.subject)) {
      session.subject = subjects.find(({ status }) => status === 'unresolved')?.key ?? subjects[0]?.key ?? null;
    }
    const selected = subjects.find(({ key }) => key === session.subject);
    return [
      h('h2', { text: 'Surfaces and workflows' }),
      h('p', { class: 'muted', text: `Give every discovered item a semantic disposition. ${summary.mapped} mapped, ${summary.proposed} awaiting a decision, ${summary.supporting} supporting workflows, ${summary.excluded} excluded, ${summary.unresolved} unresolved.` }),
      mainAuditStatusCard('surfaces', { subjectKey: session.subject }),
      h(
        'div',
        { class: 'filters', role: 'group', 'aria-label': 'Filter surfaces and workflows' },
        h('label', { for: 'subjects-search', text: 'Search' }),
        h('input', { id: 'subjects-search', type: 'search', 'data-focus-key': 'subjects-search', value: filter.text, oninput: (event) => { filter.text = event.target.value; renderCoverage(); } }),
        h('label', { for: 'subjects-status', text: 'Status' }),
        h('select', { id: 'subjects-status', 'data-focus-key': 'subjects-status', value: filter.status, onchange: (event) => { filter.status = event.target.value; renderCoverage(); } },
          h('option', { value: 'all', text: 'All statuses' }),
          Object.entries(STATUS_LABELS).map(([value, label]) => h('option', { value, text: label })),
        ),
        h('label', { for: 'subjects-type', text: 'Type' }),
        h('select', { id: 'subjects-type', 'data-focus-key': 'subjects-type', value: filter.type, onchange: (event) => { filter.type = event.target.value; renderCoverage(); } },
          h('option', { value: 'all', text: 'Surfaces and workflows' }),
          h('option', { value: 'surface', text: 'Navigation surfaces' }),
          h('option', { value: 'workflow', text: 'Workflows' }),
        ),
      ),
      h(
        'div',
        { class: 'master-detail' },
        h(
          'div',
          { class: 'inbox', 'data-scroll-key': 'subject-inbox' },
          h('p', { class: 'muted', text: `Showing ${visible.length} of ${subjects.length}` }),
          visible.length
            ? h('ul', { class: 'item-list', onkeydown: listKeys, 'aria-label': 'Surfaces and workflows' }, visible.map((subject) =>
                h('li', {}, h('button', {
                  type: 'button',
                  class: 'item',
                  'data-list-item': true,
                  'data-focus-key': `subject:${subject.key}`,
                  'aria-current': subject.key === session.subject ? 'true' : null,
                  onclick: () => {
                    session.subject = subject.key;
                    writeRoute({ push: true });
                    renderCoverage();
                  },
                },
                h('span', { class: 'item-title', text: subject.label }),
                h('span', { class: 'item-meta' }, badge(subject.type === 'surface' ? 'Surface' : 'Workflow', 'muted'), badge(STATUS_LABELS[subject.status], statusTone(subject.status))),
                )),
              ))
            : h('p', { text: 'Nothing matches these filters.' }),
        ),
        selected ? subjectDetail(selected) : h('p', { text: 'There is nothing to map.' }),
      ),
    ];
  });
}

function mappingFor(subject) {
  return session.review.mappings[subject.key] ?? structuredClone(subject.effective);
}

// An exclusion needs its own reason; the assessment's rationale for mapping
// the item must not silently satisfy it.
function inheritedRationale(subject, mapping, disposition) {
  const proposed = subject.proposed;
  if (disposition !== 'excluded' || proposed.disposition === 'excluded') return {};
  return mapping.rationale === proposed.rationale ? { rationale: '' } : {};
}

function setMapping(subject, patch, message) {
  session.review.mappings[subject.key] = { ...mappingFor(subject), ...patch };
  changed(message);
}

function subjectDetail(subject) {
  const mapping = mappingFor(subject);
  const choices = [
    ...state().existingUseCases.map(({ id, title }) => ({ id, title, note: 'active catalog' })),
    ...state().useCases.filter(({ origin }) => origin !== 'existing').map((item) => ({
      id: item.id,
      title: fieldValue(item, 'title') ?? item.id,
      note: actionLabel(item).toLowerCase(),
    })),
  ];
  const rationaleRequired = ['excluded', 'supporting-workflow'].includes(
    mapping.disposition,
  );
  const rationaleMissing = rationaleRequired && !mapping.rationale.trim();
  const proposed = subject.proposed;
  return h(
    'article',
    { class: 'detail', 'aria-labelledby': 'subject-title' },
    h('header', { class: 'detail-header' },
      h('h3', { id: 'subject-title', text: subject.label }),
      h('p', { class: 'muted' }, `${subject.type === 'surface' ? 'Navigation surface' : 'Workflow'} ${subject.id} · `, badge(STATUS_LABELS[subject.status], statusTone(subject.status))),
      h('dl', { class: 'facts' },
        subject.route ? [h('dt', { text: 'Route' }), h('dd', { text: subject.route })] : null,
        subject.entry ? [h('dt', { text: 'Entry' }), h('dd', { text: subject.entry })] : null,
        subject.kind ? [h('dt', { text: 'Kind' }), h('dd', { text: subject.kind })] : null,
        subject.capability ? [h('dt', { text: 'Product capability' }), h('dd', { text: subject.capability })] : null,
        [h('dt', { text: 'Sources' }), h('dd', { text: subject.sources.join(', ') || 'none recorded' })],
        [h('dt', { text: 'Assessment proposed' }), h('dd', { text: `${DISPOSITION_LABELS[proposed.disposition]}${proposed.useCaseIds.length ? `: ${proposed.useCaseIds.join(', ')}` : ''}${proposed.rationale ? ` — ${proposed.rationale}` : ''}` })],
      ),
    ),
    subject.issues.length ? h('ul', { class: 'issue-list' }, subject.issues.map((message) => h('li', { class: subject.status === 'unresolved' ? 'error' : 'warning' }, badge(subject.status === 'unresolved' ? 'Unresolved' : 'Warning', subject.status === 'unresolved' ? 'danger' : 'warn'), ` ${message}`))) : null,
    h('fieldset', { class: 'decision' },
      h('legend', { text: 'Decision' }),
      [
        ['use-case', 'Covered by use cases'],
        ['supporting-workflow', 'Supporting workflow'],
        ['excluded', 'Excluded from the catalog'],
        ['unresolved', 'Leave unresolved'],
      ].map(([value, label]) =>
        h('div', { class: 'radio' },
          h('input', { type: 'radio', name: 'disposition', id: `disposition-${value}`, value, 'data-focus-key': `disposition-${value}`, checked: mapping.disposition === value, onchange: () => setMapping(subject, { disposition: value, ...inheritedRationale(subject, mapping, value) }, `${subject.label}: ${label.toLowerCase()}.`) }),
          h('label', { for: `disposition-${value}`, text: label }),
        ),
      ),
    ),
    ['use-case', 'supporting-workflow'].includes(mapping.disposition)
      ? h('fieldset', { class: 'choices', 'data-scroll-key': 'subject-choices' },
          h('legend', { text: `Use cases (${mapping.useCaseIds.length} selected)` }),
          choices.map((choice) =>
            h('div', { class: 'checkbox' },
              h('input', {
                type: 'checkbox',
                id: `map-${choice.id}`,
                'data-focus-key': `map-${choice.id}`,
                checked: mapping.useCaseIds.includes(choice.id),
                onchange: (event) => {
                  const ids = mapping.useCaseIds.filter((id) => id !== choice.id);
                  if (event.target.checked) ids.push(choice.id);
                  setMapping(subject, { useCaseIds: ids }, `${event.target.checked ? 'Mapped to' : 'Removed'} ${choice.title}.`);
                },
              }),
              h('label', { for: `map-${choice.id}` }, choice.title, h('span', { class: 'muted', text: ` (${choice.id}, ${choice.note})` })),
            ),
          ),
        )
      : null,
    h('div', { class: 'field' },
      h('label', {
        for: 'mapping-rationale',
        text:
          mapping.disposition === 'excluded'
            ? 'Exclusion rationale (required)'
            : mapping.disposition === 'supporting-workflow'
              ? 'Supporting-workflow rationale (required)'
              : 'Rationale (optional)',
      }),
      h('textarea', {
        id: 'mapping-rationale',
        rows: '3',
        'data-focus-key': 'mapping-rationale',
        value: mapping.rationale,
        required: rationaleRequired,
        'aria-invalid': rationaleMissing ? 'true' : null,
        'aria-describedby': rationaleMissing ? 'mapping-rationale-error' : null,
        oninput: (event) => setMapping(subject, { rationale: event.target.value }),
      }),
      rationaleMissing ? h('p', { id: 'mapping-rationale-error', class: 'field-error', text: 'Explain why this is out of scope so the exclusion can be reviewed later.' }) : null,
    ),
    subject.decided
      ? h('button', { type: 'button', class: 'secondary', 'data-focus-key': 'reset-mapping', text: 'Reset to the assessment’s proposal', onclick: () => { delete session.review.mappings[subject.key]; changed(`${subject.label}: reset to the assessment’s proposal.`); } })
      : null,
  );
}

function renderPreview() {
  const panel = document.getElementById('panel-preview');
  rerender(panel, () => {
    const { catalog, summary } = state();
    const copy = (text, label) => () => copyText(text, label);
    return [
      h('h2', { text: 'Catalog preview' }),
      mainAuditStatusCard('catalog-evidence'),
      h('dl', { class: 'facts' },
        h('dt', { text: 'Catalog path' }), h('dd', { text: catalog.path }),
        h('dt', { text: 'Status' }), h('dd', { text: catalog.exists ? 'An active catalog exists; the diff is against it.' : 'No catalog exists yet; the diff creates it.' }),
        h('dt', { text: 'Inventory' }), h('dd', { text: `${catalog.inventory} (unchanged; enforcement is a separate decision)` }),
        h('dt', { text: 'Generated use cases' }), h('dd', { text: String(catalog.entries) }),
        h('dt', { text: 'Unbound use cases' }),
        h('dd', {
          text: catalog.unbound.length
            ? `${catalog.unbound.join(', ')} — Browser delivery is unbound and not auditable`
            : 'None; every generated use case has an entry-point binding.',
        }),
      ),
      catalog.omitted.length
        ? [h('h3', { text: `Not included (${catalog.omitted.length})` }), h('ul', { class: 'issue-list' }, catalog.omitted.map((entry) => h('li', { class: 'error' }, h('button', { type: 'button', class: 'link', 'data-focus-key': `omitted:${entry.id}`, text: entry.id, onclick: () => goToScope(`use-case:${entry.id}`) }), `: ${entry.reasons.join('; ')}`)))]
        : null,
      h('h3', { text: 'Exact catalog diff' }),
      catalog.text === null
        ? h('p', { text: 'No catalog can be generated yet. Approve or add at least one complete use case.' })
        : catalog.diff
          ? [
              h('button', { type: 'button', class: 'secondary', 'data-focus-key': 'copy-diff', text: 'Copy diff', onclick: copy(catalog.diff, 'Diff') }),
              h('pre', { class: 'diff', tabindex: '0', 'aria-label': 'Catalog diff', 'data-scroll-key': 'diff' },
                catalog.diff.trimEnd().split('\n').map((line) =>
                  h('span', { class: line.startsWith('@@') ? 'hunk' : line.startsWith('+') && !line.startsWith('+++') ? 'add' : line.startsWith('-') && !line.startsWith('---') ? 'remove' : 'context', text: `${line}\n` }),
                ),
              ),
            ]
          : h('p', { text: 'The generated catalog is identical to the active catalog.' }),
      catalog.text !== null
        ? h('details', { 'data-detail-key': 'full-catalog', open: session.open.has('full-catalog'), ontoggle: (event) => (event.target.open ? session.open.add('full-catalog') : session.open.delete('full-catalog')) },
            h('summary', { text: 'Full generated catalog' }),
            h('pre', { class: 'code', tabindex: '0', 'aria-label': 'Full generated catalog', text: catalog.text }),
          )
        : null,
      h('section', { class: 'adoption', 'aria-labelledby': 'activation-title' },
        h('h3', { id: 'activation-title', text: 'Activate the approved catalog separately' }),
        h('ol', {},
          h('li', { text: session.dirty ? 'Save this review. The command below uses the saved review and its saved preview, not unsaved edits.' : session.data.saved ? `The review is saved (revision ${session.review.revision}).` : 'Save this review first.' }),
          h('li', { text: summary.blockingIssues ? `Resolve the ${summary.blockingIssues} blocking issue${summary.blockingIssues === 1 ? '' : 's'}; activation refuses while any remain.` : 'No blocking issues remain.' }),
          h('li', {}, 'Run the activation command in a terminal only when the approved definitions should become active policy. No second intent approval is requested.',
            h('pre', { class: 'code', tabindex: '0', 'aria-label': 'Activation command', text: session.data.activateCommand }),
            h('button', { type: 'button', class: 'secondary', 'data-focus-key': 'copy-command', text: 'Copy command', onclick: copy(session.data.activateCommand, 'Command') }),
          ),
          h('li', { text: 'Checking in the catalog and changing enforcement remain separate decisions after activation.' }),
        ),
      ),
    ];
  });
}

function resetAudit() {
  session.auditRequest?.abort();
  session.auditRequest = null;
  session.audit = null;
  session.auditError = null;
  session.auditLoading = false;
  if (session.data?.auditRefresh?.status === 'current') session.data.auditRefresh = { status: 'unchecked' };
}

async function loadAudit({ force = false } = {}) {
  if (!session.data || !session.data.saved || session.auditLoading ||
      session.useCaseSaving || session.patternSaving) {
    renderAudit();
    return;
  }
  if (session.audit && !force) {
    renderAudit();
    return;
  }
  const start = window.performance?.now() ?? 0;
  resetAudit();
  const request = new AbortController();
  session.auditRequest = request;
  let loaded = false;
  session.auditLoading = true;
  renderAudit();
  renderAuditRefreshBanner();
  measureReviewPaint('audit-checking', start, () =>
    !session.closed && session.auditRequest === request && session.tab === 'audit');
  try {
    const result = await api('/api/audit', undefined, { signal: request.signal });
    if (session.closed || session.auditRequest !== request) return;
    const saved = session.data.savedReview;
    if (saved?.sha256 && saved.sha256 !== result.audit.provenance.review.sha256) {
      throw new Error('The saved review changed. Reopen Review before inspecting its Audit.');
    }
    session.audit = result;
    session.data.rerunHandoff = session.audit.rerunHandoff;
    session.data.auditRefresh = session.audit.auditRefresh;
    session.data.rerunHandoffError = null;
    renderAuditRefreshBanner();
    announce(
      `Advisory audit loaded for saved revision ${session.audit.audit.provenance.review.revision}. Nothing was enforced.`,
    );
    loaded = true;
  } catch (error) {
    if (session.closed || session.auditRequest !== request) return;
    session.auditError = error.message;
  } finally {
    if (!session.closed && session.auditRequest === request) {
      session.auditRequest = null;
      session.auditLoading = false;
      renderAudit();
      renderAuditRefreshBanner();
      renderUseCases();
      renderCoverage();
      renderPreview();
      renderUiPatterns();
      if (loaded) {
        const visible = () => !session.closed && session.tab === 'audit' && !!session.audit;
        measureReviewPaint('audit-ready', start, visible);
        if (session.audit.auditRefresh?.status === 'current') measureReviewPaint('audit-verified', start, visible);
      }
    }
  }
}

function auditStatusTone(status) {
  return {
    passed: 'ok',
    failed: 'danger',
    'needs-attention': 'warn',
    incomplete: 'warn',
    incompatible: 'danger',
    'evidence-unavailable': 'warn',
    'not-auditable': 'muted',
    'not-delivered': 'danger',
    unbound: 'warn',
    'not-applicable': 'muted',
  }[status];
}

const PATTERN_CATEGORY_LABELS = {
  'controls-components': 'Controls and components',
  interaction: 'Interaction',
  styling: 'Styling',
  'spacing-layout': 'Spacing and layout',
  iconography: 'Iconography',
  typography: 'Typography',
  'data-display': 'Data display',
  navigation: 'Navigation',
};

const PATTERN_STATUS_LABELS = {
  candidate: 'Candidate',
  approved: 'Approved',
  prohibited: 'Prohibited',
  'tolerated-debt': 'Tolerated debt',
};
const PATTERN_ACTION_FILTER = 'needs-review';

const PATTERN_STATUS_HELP = {
  candidate: 'Pending classification; never reported as compliant.',
  approved:
    'Records pattern intent in the inactive catalog preview. It does not accept sightings. Where evidence is required, review it separately before saving.',
  prohibited: 'Matching usages become violations.',
  'tolerated-debt':
    'Existing reviewed limits remain visible debt; growth is a violation.',
};

const EVIDENCE_DISPOSITION_LABELS = {
  misclassified: 'Misclassified',
  'not-enough-evidence': 'Not enough element evidence',
};

const EVIDENCE_STATUS_LABELS = {
  inherited: 'Legacy association · no sighting decision',
  unreviewed: 'Unreviewed',
  correct: 'Explicitly correct',
  misclassified: 'Misclassified',
  'not-enough-evidence': 'Insufficient',
  new: 'New after review',
  conflict: 'Changed / conflict',
  missing: 'Missing after review',
  flagged: 'Flagged diagnostic',
  'context-only': 'Context only — no owner action',
};

function patternUseCaseRelevance(id) {
  const relevance = session.data?.patterns?.useCaseRelevance;
  if (relevance?.status !== 'available') {
    return {
      status: 'unavailable',
      observations: [],
      reason:
        relevance?.reason ??
        'Approved-use-case Browser context evidence is unavailable.',
    };
  }
  return relevance.byPattern[id] ?? {
    status: 'not-seen',
    observations: [],
  };
}

function effectivePatterns() {
  const candidate = session.data?.patterns?.candidate;
  if (!candidate || !session.patternReview) return [];
  const supportingByVariant = new Map();
  for (const pattern of candidate.patterns) {
    if (pattern.matcher.kind !== 'semantic-pattern') continue;
    for (const relationship of pattern.implementationVariants ?? []) {
      const relationships = supportingByVariant.get(relationship.patternId) ?? [];
      relationships.push({
        semanticPatternId: pattern.id,
        semanticPatternName: patternPrimaryName(pattern),
        relationship: relationship.relationship,
        reference: Boolean(pattern.primitiveReference),
      });
      supportingByVariant.set(relationship.patternId, relationships);
    }
  }
  const reviewPatterns = candidate.patterns.map((pattern) => {
    const decision = session.patternReview.decisions[pattern.id];
    return {
      ...pattern,
      patternType:
        pattern.patternType ??
        (pattern.matcher.kind === 'debt-rule'
          ? 'reviewed-debt'
          : candidate.implementationVariants
            ? 'implementation-variant'
            : 'legacy-review-pattern'),
      status: decision?.status ?? pattern.status,
      rationale: decision?.rationale ?? pattern.rationale,
      allowedContexts:
        decision?.allowedContexts ?? pattern.allowedContexts ?? [],
      useCaseRelevance: patternUseCaseRelevance(pattern.id),
    };
  });
  const implementationVariants = (
    candidate.implementationVariants ?? []
  ).map((pattern, index) => {
    const legacyDecision =
      session.patternReview.legacyImplementationDecisions?.[pattern.id] ??
      null;
    return {
      ...pattern,
      patternType: 'implementation-variant',
      displayOrder: index + 1,
      supportingPatterns: supportingByVariant.get(pattern.id) ?? [],
      unmatchedEvidence: !supportingByVariant.has(pattern.id),
      readOnlyEvidence: true,
      legacyDecision,
      status: legacyDecision?.status ?? pattern.status,
      rationale: legacyDecision?.rationale ?? pattern.rationale,
      allowedContexts:
        legacyDecision?.allowedContexts ?? pattern.allowedContexts ?? [],
      useCaseRelevance: patternUseCaseRelevance(pattern.id),
    };
  });
  return [...reviewPatterns, ...implementationVariants];
}

function patternMatches(pattern, { text, type, family, category, status, relevance } = session.patternFilters, presentation) {
  if (!patternInReviewView(pattern, type)) return false;
  if (family !== 'all' && (pattern.patternFamily !== family || isSupersededPattern(pattern))) return false;
  if (category !== 'all' && pattern.category !== category) return false;
  if (status === PATTERN_ACTION_FILTER) {
    if (!(presentation ?? patternReviewPresentation(pattern)).task) return false;
  } else if (status !== 'all' && (pattern.status !== status ||
    (status === 'candidate' && isSupersededPattern(pattern)))) return false;
  if (
    relevance !== 'all' &&
    pattern.useCaseRelevance.status !== relevance
  ) {
    return false;
  }
  const query = text.trim().toLowerCase();
  return (
    !query ||
    [
      pattern.id,
      patternPrimaryName(pattern),
      pattern.name,
      session.data.patterns.candidate.semanticCoverage?.families
        .find(({ id, reviewFilter }) => reviewFilter && id === pattern.patternFamily)?.label,
      patternReviewDescription(pattern),
      pattern.reviewPresentation?.whenToUse ?? pattern.purpose,
      ...(pattern.reviewPresentation?.implementation
        ? [pattern.reviewPresentation.implementation]
        : [pattern.canonicalImplementation?.component, pattern.canonicalImplementation?.visualStyle]),
      JSON.stringify(pattern.matcher),
    ]
      .join(' ')
      .toLowerCase()
      .includes(query)
  );
}

function isSemanticPattern(pattern) {
  return ['semantic-pattern', 'semantic-control'].includes(
    pattern.patternType,
  );
}

function isSupersededPattern(pattern) {
  return (
    isSemanticPattern(pattern) &&
    Array.isArray(pattern.supersededBy) &&
    pattern.supersededBy.length > 0
  );
}

const concreteFamilyLabels = { tabs: 'Tabs', 'inline-controls': 'Inline controls', 'text-entry': 'Text entry' };

function patternDecisionNoun(pattern) {
  return pattern.id === 'ui-pattern.semantic.field-help-trigger' ||
    Object.hasOwn(concreteFamilyLabels, pattern.patternFamily) ? 'pattern' : 'family';
}

function patternInReviewView(pattern, type) {
  if (pattern.primitiveReference) return type === 'references';
  if (type === 'catalog') {
    return (
      isSemanticPattern(pattern) ||
      pattern.patternType === 'legacy-review-pattern'
    );
  }
  if (type === 'debt') return pattern.patternType === 'reviewed-debt';
  if (type === 'unmatched-evidence') {
    return (
      pattern.patternType === 'implementation-variant' &&
      pattern.unmatchedEvidence
    );
  }
  return false;
}

function patternPrimaryName(pattern) {
  if (pattern.primitiveReference === 'surface-shell') return 'Surface and shell';
  if (pattern.primitiveReference === 'text-component') return 'Text component';
  if (pattern.patternType === 'implementation-variant') {
    return `Implementation evidence ${pattern.displayOrder ?? ''}`.trim();
  }
  return pattern.reviewPresentation?.name ?? pattern.name;
}

function patternReviewDescription(pattern) {
  return pattern.reviewPresentation?.description ?? pattern.description;
}

function patternImplementationSummary(pattern) {
  const canonical = pattern.canonicalImplementation;
  return pattern.reviewPresentation?.implementation ??
    (canonical ? `${canonical.component} · ${canonical.visualStyle}` : '');
}

function patternTypeLabel(pattern) {
  if (pattern.primitiveReference) return 'Read-only implementation reference';
  if (isSupersededPattern(pattern)) {
    return 'Superseded semantic compatibility record';
  }
  return {
    'semantic-pattern': 'Approvable semantic pattern',
    'semantic-control': 'Approvable semantic pattern',
    'reviewed-debt': 'Reviewed debt category',
    'implementation-variant': 'Unmatched implementation evidence',
    'legacy-review-pattern': 'Implementation pattern',
  }[pattern.patternType] ?? 'UI pattern';
}

function selectPattern(id, { focus = false, push = true } = {}) {
  if (session.patternId !== id) {
    session.patternEvidenceFilters = {
      component: 'all',
      variant: 'all',
      journey: 'all',
      checkpoint: 'all',
      status: 'all',
    };
    session.patternExpandedCheckpoints.clear();
    session.patternExpandedObservationGroups.clear();
    session.patternEvidenceRevealId = null;
    session.patternEvidenceVisibleLimit = 20;
    session.patternContextDiagnosticVisibleLimit = 20;
    session.patternEvidencePatternId = id;
  }
  session.patternId = id;
  selectPatternRouteView(id);
  writeRoute({ push });
  renderUiPatterns();
  if (focus) {
    document.getElementById('pattern-detail-title')?.focus();
  }
}

function updatePatternQueue(changes) {
  Object.assign(session.patternFilters, changes);
  const matches = effectivePatterns().filter((pattern) => patternMatches(pattern));
  const selected = matches.some(({ id }) => id === session.patternId)
    ? session.patternId
    : matches[0]?.id ?? null;
  selectPattern(selected, { push: false });
}

function resetPatternQueue() {
  updatePatternQueue(PATTERN_QUEUE_DEFAULTS);
  document.getElementById('pattern-search')?.focus();
}

function selectPatternRouteView(id, { referencesOnly = false } = {}) {
  const pattern = effectivePatterns().find((entry) => entry.id === id);
  if (!pattern) return;
  if (pattern.primitiveReference) {
    Object.assign(session.patternFilters, { type: 'references', family: 'all', status: 'all', relevance: 'all' });
    return;
  }
  if (referencesOnly) return;
  if (pattern.patternType === 'reviewed-debt') session.patternFilters.type = 'debt';
  else if (pattern.patternType === 'implementation-variant') {
    if (pattern.unmatchedEvidence) session.patternFilters.type = 'unmatched-evidence';
  } else session.patternFilters.type = 'catalog';
}

function editPattern(id, field, value) {
  const pattern = effectivePatterns().find((entry) => entry.id === id);
  if (!pattern || pattern.primitiveReference) return;
  if (
    field === 'status' &&
    value === 'approved' &&
    pattern.status !== 'approved' &&
    isSemanticPattern(pattern) &&
    session.data.patterns.review.decisions[id]?.status !== 'approved'
  ) {
    ensurePatternEvidenceReview(pattern);
  }
  const current = session.patternReview.decisions[id] ?? {
    status: pattern.status,
    rationale: pattern.rationale,
    allowedContexts: pattern.allowedContexts,
  };
  session.patternReview.decisions[id] = {
    ...current,
    [field]: value,
  };
  markPatternDirty();
  renderUiPatterns();
}

function contextAssets(pattern) {
  return (pattern.visualEvidence?.assets ?? []).filter(
    ({ kind }) => kind === 'context',
  );
}

const quietButtonPatternId = 'ui-pattern.semantic.quiet-action';
const secondaryButtonPatternId = 'ui-pattern.semantic.secondary-action';

function secondaryIntentOnly(pattern, entry = session.patternReview.evidenceReviews?.[pattern.id]) {
  return pattern.id === secondaryButtonPatternId && Boolean(entry) &&
    !entry.familyDefault && !Object.keys(entry.variantDefaults).length;
}

function secondaryTreatmentNeedsContext(pattern) {
  return pattern.id === secondaryButtonPatternId && (
    pattern.sourceEvidence?.unresolvedRelatedMemberships > 0 ||
    elementEvidenceAssets(pattern).some(({ reviewVariant }) =>
      reviewVariant?.key?.startsWith('secondary-') && reviewVariant.key !== 'secondary-surface-action'));
}

function isQualifiedPatternEvidence(pattern, asset) {
  return !pattern.primitiveReference && contextEvidenceMode(asset) === 'element-observation' &&
    (pattern.id !== quietButtonPatternId || asset.reviewQuietButton?.status === 'qualified');
}

function elementEvidenceAssets(pattern) {
  return contextAssets(pattern).filter(
    (asset) => isQualifiedPatternEvidence(pattern, asset),
  );
}

function contextDiagnosticAssets(pattern) {
  return contextAssets(pattern).filter(
    (asset) => contextEvidenceMode(asset) !== 'element-observation',
  );
}

function missingBadgeVariantLink(pattern, asset) {
  return pattern.id === 'ui-pattern.semantic.status-badge' &&
    asset?.source?.associationMode === 'runtime-semantic-direct' &&
    asset.source.associationDiagnostic === 'Runtime semantic classification has no matching static implementation variant.';
}

function observationSnapshot(asset) {
  const source = asset.source ?? {};
  const runtime = source.runtime ?? {};
  return {
    observationId: asset.id,
    semanticPatternId: source.semanticPatternId ?? null,
    implementationVariantId: source.patternVariantId ?? null,
    elementFingerprint: source.elementFingerprint ?? null,
    useCaseId: source.useCaseId ?? null,
    journeyId: source.journeyId ?? null,
    journeyVariantId: source.variantId ?? null,
    checkpoint: source.checkpoint ?? null,
    route: source.route ?? null,
    component: runtime.component ?? null,
    adapter: runtime.adapter ?? null,
    evidenceMode: contextEvidenceMode(asset),
  };
}

function sameObservationSnapshot(left, right) {
  return [
    'observationId',
    'semanticPatternId',
    'implementationVariantId',
    'elementFingerprint',
    'useCaseId',
    'journeyId',
    'journeyVariantId',
    'checkpoint',
    'route',
    'component',
    'adapter',
    'evidenceMode',
  ].every((field) => left?.[field] === right?.[field]);
}

function ensurePatternEvidenceReview(pattern) {
  if (session.patternReview.version < 3) {
    session.patternReview.version = 3;
    session.patternReview.evidenceReviews = {};
  }
  session.patternReview.evidenceReviews ??= {};
  const existing = session.patternReview.evidenceReviews[pattern.id];
  if (existing) return existing;
  const snapshot = {};
  for (const asset of elementEvidenceAssets(pattern)) {
    snapshot[asset.id] = observationSnapshot(asset);
  }
  const created = {
    snapshot,
    familyDefault: null,
    variantDefaults: {},
    observationOverrides: {},
  };
  session.patternReview.evidenceReviews[pattern.id] = created;
  return created;
}

function evidenceDecisionState(pattern, asset) {
  if (contextEvidenceMode(asset) !== 'element-observation') {
    return {
      status: 'context-only',
      source: null,
      decision: null,
      flagged: false,
      current: observationSnapshot(asset),
    };
  }
  const evidenceReview =
    session.patternReview.evidenceReviews?.[pattern.id] ?? null;
  const current = observationSnapshot(asset);
  const previous = evidenceReview?.snapshot?.[asset.id] ?? null;
  const override =
    evidenceReview?.observationOverrides?.[asset.id] ?? null;
  const variantDefault =
    evidenceReview?.variantDefaults?.[
      current.implementationVariantId
    ] ?? null;
  const familyDefault = evidenceReview?.familyDefault ?? null;
  let status;
  let decision = null;
  let source = null;
  if (previous && !sameObservationSnapshot(previous, current)) {
    status = 'conflict';
  } else if (
    override &&
    !sameObservationSnapshot(override.expected, current)
  ) {
    status = 'conflict';
  } else if (evidenceReview && !previous) {
    status = 'new';
  } else if (override) {
    status = override.disposition;
    decision = override;
    source = 'observation';
  } else if (variantDefault) {
    status = variantDefault.disposition;
    decision = variantDefault;
    source = 'implementation-variant';
  } else if (familyDefault) {
    status = familyDefault.disposition;
    decision = familyDefault;
    source = 'semantic-family';
  } else if (evidenceReview || patternDecisionNoun(pattern) === 'pattern') {
    status = 'unreviewed';
  } else {
    status = 'inherited';
  }
  return {
    status,
    source,
    decision,
    flagged: Boolean(asset.source?.associationDiagnostic),
    current,
  };
}

function markPatternDirty() {
  session.patternDirty = true;
  session.patternSaveMessage = null;
  session.patternSaveError = null;
  renderHeader();
}

function editVariantEvidenceDecision(
  pattern,
  variantId,
  field,
  value,
) {
  const evidenceReview = ensurePatternEvidenceReview(pattern);
  if (field === 'disposition' && value === 'inherited') {
    delete evidenceReview.variantDefaults[variantId];
  } else {
    const current = evidenceReview.variantDefaults[variantId] ?? {
      disposition: 'correct',
      rationale: null,
    };
    evidenceReview.variantDefaults[variantId] = {
      ...current,
      [field]: value || null,
    };
    if (
      evidenceReview.variantDefaults[variantId].disposition !==
      'misclassified'
    ) {
      delete evidenceReview.variantDefaults[variantId]
        .correctedSemanticPatternId;
    }
  }
  markPatternDirty();
  renderUiPatterns();
}

function editFamilyEvidenceDecision(pattern, field, value) {
  const evidenceReview = ensurePatternEvidenceReview(pattern);
  if (field === 'disposition' && value === 'inherited') {
    evidenceReview.familyDefault = null;
  } else {
    const current = evidenceReview.familyDefault ?? {
      disposition: 'correct',
      rationale: null,
    };
    evidenceReview.familyDefault = {
      ...current,
      [field]: value || null,
    };
    if (evidenceReview.familyDefault.disposition !== 'misclassified') {
      delete evidenceReview.familyDefault.correctedSemanticPatternId;
    }
  }
  markPatternDirty();
  renderUiPatterns();
}

function editObservationEvidenceDecision(
  pattern,
  asset,
  field,
  value,
  { expandEditor = true } = {},
) {
  session.patternEvidenceRevealId = asset.id;
  if (expandEditor) {
    session.patternExpandedEvidenceEditors.add(`${pattern.id}:${asset.id}`);
  }
  const evidenceReview = ensurePatternEvidenceReview(pattern);
  if (field === 'disposition' && value === 'inherited') {
    delete evidenceReview.observationOverrides[asset.id];
  } else {
    const currentSnapshot = observationSnapshot(asset);
    evidenceReview.snapshot[asset.id] = currentSnapshot;
    const current =
      evidenceReview.observationOverrides[asset.id] ?? {
        disposition: 'correct',
        rationale: null,
        expected: currentSnapshot,
      };
    evidenceReview.observationOverrides[asset.id] = {
      ...current,
      expected: currentSnapshot,
      [field]: value || null,
    };
    if (
      evidenceReview.observationOverrides[asset.id].disposition !==
      'misclassified'
    ) {
      delete evidenceReview.observationOverrides[asset.id]
        .correctedSemanticPatternId;
    }
  }
  markPatternDirty();
  renderUiPatterns();
}

function acceptCurrentObservationIdentity(pattern, asset) {
  session.patternEvidenceRevealId = asset.id;
  session.patternExpandedEvidenceEditors.add(`${pattern.id}:${asset.id}`);
  const evidenceReview = ensurePatternEvidenceReview(pattern);
  evidenceReview.snapshot[asset.id] = observationSnapshot(asset);
  delete evidenceReview.observationOverrides[asset.id];
  markPatternDirty();
  renderUiPatterns();
}

function acknowledgeMissingObservation(pattern, observationId) {
  const evidenceReview = ensurePatternEvidenceReview(pattern);
  delete evidenceReview.snapshot[observationId];
  delete evidenceReview.observationOverrides[observationId];
  markPatternDirty();
  renderUiPatterns();
}

function acknowledgeMissingVariant(pattern, variantId) {
  const evidenceReview = ensurePatternEvidenceReview(pattern);
  delete evidenceReview.variantDefaults[variantId];
  markPatternDirty();
  renderUiPatterns();
}

function evidenceDecisionValidation(pattern) {
  const entry = session.patternReview.evidenceReviews?.[pattern.id];
  if (!entry) return [];
  const issues = [];
  for (const [scope, decisions] of [
    ['variant', entry.variantDefaults],
    ['observation', entry.observationOverrides],
  ]) {
    for (const [id, decision] of Object.entries(decisions)) {
      if (
        decision.disposition !== 'correct' &&
        !decision.rationale?.trim()
      ) {
        issues.push({
          patternId: pattern.id,
          patternName: patternPrimaryName(pattern),
          count: 1,
          summary: `${scope} decision needs an owner rationale`,
          remediation:
            'Add a concise rationale or return the decision to its inherited default.',
          focusKey:
            scope === 'variant'
              ? `variant-rationale:${id}`
              : `evidence-rationale:${id}`,
        });
      }
    }
  }
  if (
    entry.familyDefault &&
    entry.familyDefault.disposition !== 'correct' &&
    !entry.familyDefault.rationale?.trim()
  ) {
    issues.push({
      patternId: pattern.id,
      patternName: patternPrimaryName(pattern),
      count: 1,
      summary: 'family evidence decision needs an owner rationale',
      remediation:
        'Add a concise rationale or choose a different family evidence decision.',
      focusKey: `family-evidence-rationale:${pattern.id}`,
    });
  }
  const proofs = elementEvidenceAssets(pattern);
  const diagnostics = contextDiagnosticAssets(pattern);
  const intentOnly = secondaryIntentOnly(pattern, entry);
  const states = proofs.map((asset) =>
    evidenceDecisionState(pattern, asset),
  );
  const blocking = states.filter(
    ({ status, flagged, source }) =>
      (flagged && !(status === 'correct' && source === 'observation')) ||
      ['not-enough-evidence', 'conflict'].includes(status) ||
      (!intentOnly && ['unreviewed', 'new'].includes(status)),
  );
  const currentIds = new Set(
    states.map(({ current }) => current.observationId),
  );
  const missing = missingPreviousProof(pattern, currentIds);
  const currentVariantIds = new Set(
    pattern.implementationVariants.map(({ patternId }) => patternId),
  );
  const missingVariants = Object.keys(entry.variantDefaults).filter(
    (id) => !currentVariantIds.has(id),
  );
  if (pattern.status === 'approved') {
    const proofVariantIds = new Set(
      proofs
        .map((asset) => asset.source?.patternVariantId)
        .filter(Boolean),
    );
    const contextOnlyVariantIds = new Set(
      diagnostics
        .map((asset) => asset.source?.patternVariantId)
        .filter(Boolean),
    );
    const variantEvidenceGaps = [...contextOnlyVariantIds].filter(
      (id) => pattern.id !== quietButtonPatternId && currentVariantIds.has(id) && !proofVariantIds.has(id),
    );
    if (proofs.length === 0) {
      issues.push({
        patternId: pattern.id,
        patternName: patternPrimaryName(pattern),
        count: 1,
        summary: 'Not enough element evidence',
        remediation:
          pattern.id === quietButtonPatternId
            ? 'A capture must establish both Quiet treatment and supporting purpose. Diagnostics cannot support approval.'
            : 'Collect at least one visible, paint-attested element observation. Checkpoint context cannot support approval.',
        focusId: `pattern-element-evidence-gap-${pattern.id}`,
      });
    } else if (variantEvidenceGaps.length) {
      issues.push({
        patternId: pattern.id,
        patternName: patternPrimaryName(pattern),
        count: variantEvidenceGaps.length,
        summary:
          `implementation variant${variantEvidenceGaps.length === 1 ? '' : 's'} lack accepted element proof`,
        remediation:
          'Collect visible, paint-attested element evidence for each listed variant; a family default cannot convert context into proof.',
        focusId: `pattern-element-evidence-gap-${pattern.id}`,
      });
    }
    if (missing.length) {
      issues.push({
        patternId: pattern.id,
        patternName: patternPrimaryName(pattern),
        count: missing.length,
        summary: 'previously reviewed observations lack verified current coverage',
        remediation: 'Inspect the historical gaps and reconcile them explicitly or leave this family Candidate.',
        focusId: `pattern-historical-gaps-${pattern.id}`,
        showMissing: true,
      });
    }
    if (blocking.length || missingVariants.length) {
      const byId = new Map(proofs.map((asset) => [asset.id, asset]));
      const badgeVariantIssue = !missingVariants.length && blocking.length &&
        blocking.every(({ current }) => missingBadgeVariantLink(pattern, byId.get(current.observationId)));
      issues.push({
        patternId: pattern.id,
        patternName: patternPrimaryName(pattern),
        count: blocking.length + missingVariants.length,
        summary: badgeVariantIssue
          ? `Badge capture${blocking.length === 1 ? ' has' : 's have'} an unverified source-variant link`
          : 'element evidence records block aggregate approval',
        remediation: badgeVariantIssue
          ? 'These are sightings with the same matching issue, not separate pattern decisions. Leave Badge Candidate until the links are verified; family or variant bulk acceptance cannot clear this flag.'
          : 'Review the flagged, changed, new, insufficient, or missing element evidence and record only the necessary exceptions.',
        ...(badgeVariantIssue ? { showFlaggedBadgeLinks: true } : {}),
        focusKey: badgeVariantIssue ? 'evidence-filter:status' : `family-evidence-disposition:${pattern.id}`,
      });
    }
  }
  return issues;
}

function patternReviewValidationIssues() {
  return effectivePatterns()
    .filter(
      (pattern) =>
        isSemanticPattern(pattern) && !isSupersededPattern(pattern) && !pattern.primitiveReference,
    )
    .flatMap((pattern) => evidenceDecisionValidation(pattern));
}

function focusPatternReviewIssue(issue) {
  if (session.patternId !== issue.patternId) selectPattern(issue.patternId);
  if (issue.showMissing) {
    for (const key of Object.keys(session.patternEvidenceFilters)) {
      session.patternEvidenceFilters[key] = 'all';
    }
    renderUiPatterns();
  }
  if (issue.showFlaggedBadgeLinks) {
    for (const key of Object.keys(session.patternEvidenceFilters)) {
      session.patternEvidenceFilters[key] = 'all';
    }
    session.patternEvidenceFilters.status = 'flagged';
    session.patternEvidenceRevealId = null;
    session.patternEvidenceVisibleLimit = 20;
    renderUiPatterns();
  }
  const observationId = issue.revealObservationId ??
    /^evidence-rationale:(.+)$/.exec(issue.focusKey ?? '')?.[1];
  if (observationId) {
    for (const key of Object.keys(session.patternEvidenceFilters)) {
      session.patternEvidenceFilters[key] = 'all';
    }
    session.patternEvidenceRevealId = observationId;
    session.patternExpandedEvidenceEditors.add(`${issue.patternId}:${observationId}`);
    renderUiPatterns();
  }
  const control = (issue.focusKey
    ? document.querySelector(
        `[data-focus-key="${CSS.escape(issue.focusKey)}"]`,
      )
    : document.getElementById(issue.focusId)) ?? document.getElementById('pattern-evidence-title');
  for (let ancestor = control?.parentNode; ancestor; ancestor = ancestor.parentNode) {
    if (ancestor.tagName === 'DETAILS') ancestor.setAttribute('open', '');
  }
  control?.scrollIntoView?.({ block: 'center' });
  control?.focus();
}

async function savePatternReview() {
  if (!session.patternDirty || !session.patternReview || session.patternSaving) return;
  session.patternSaveError = null;
  const issues = patternReviewValidationIssues();
  if (issues.length) {
    session.patternSaveIssuesVisible = true;
    renderHeader();
    focusPatternReviewIssue(issues[0]);
    announce(
      `Pattern review not saved. ${issues.length} evidence review issue${issues.length === 1 ? '' : 's'} must be resolved.`,
    );
    return;
  }
  session.patternSaving = true;
  session.patternSaveIssuesVisible = false;
  resetAudit();
  renderAuditRefreshBanner();
  renderHeader();
  try {
    const data = await api('/api/patterns/save', {
      review: session.patternReview,
    });
    session.data.patterns = data.patterns;
    session.patternReview = structuredClone(data.review);
    session.patternDirty = false;
    session.patternContextDrafts.clear();
    session.patternSaving = false;
    session.patternSaveMessage =
      `Saved pattern review revision ${data.saved.revision} to ${data.saved.path}. ` +
      'The catalog preview was synchronized; policy and enforcement remain inactive.';
    hideError();
    renderAll();
    announce(session.patternSaveMessage);
    if (session.tab === 'audit') loadAudit();
    if (session.tab === 'ui-patterns') document.getElementById('save-confirmation')?.focus();
  } catch (error) {
    session.patternSaving = false;
    session.patternSaveError = error.status === 409
      ? `${error.message} Your unsaved decisions remain in this tab; reload only after copying anything you need.`
      : `The UI-pattern review was not saved: ${error.message}`;
    renderHeader();
    if (session.tab === 'ui-patterns') document.getElementById('pattern-save-error')?.focus();
  }
}

function saveActiveReview() {
  if (session.tab === 'evidence') {
    // This shortcut can checkpoint Evidence, never save approvals or complete it.
    document.getElementById('evidence-content').shadowRoot?.querySelector('#save-progress:not([hidden]):not(:disabled)')?.click();
    return;
  }
  if (session.tab === 'ui-patterns') return savePatternReview();
  return save();
}

function rememberPatternDisclosure(details) {
  const key = details.dataset.patternDisclosure;
  if (details.hasAttribute('open')) session.patternDisclosures.add(key);
  else session.patternDisclosures.delete(key);
}

function patternDisclosure(key, label, ...children) {
  return h('details', {
    class: 'pattern-disclosure',
    'data-pattern-disclosure': key,
    open: session.patternDisclosures.has(key),
    ontoggle: (event) => {
      if (document.body.contains(event.currentTarget)) rememberPatternDisclosure(event.currentTarget);
    },
  }, h('summary', { 'data-focus-key': `pattern-disclosure:${key}`, text: label }), ...children);
}

function patternJump(id, text) {
  // Use a button so focus and scroll change without replacing the deep-link route.
  return h('button', {
    type: 'button', class: 'link', text,
    onclick: () => {
      const target = document.getElementById(id);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView?.({ block: 'start' });
    },
  });
}

function patternDecisionFieldset(pattern) {
  return h(
    'fieldset',
    { class: 'pattern-decisions' },
    h('legend', { text: 'Review decision' }),
    h(
      'div',
      { class: 'pattern-decision-choices' },
      Object.entries(PATTERN_STATUS_LABELS).map(([status, label]) => {
        const helpId = `pattern-decision-help-${status}`;
        const closeHelp = (option, button, { dismissed = false } = {}) => {
          option.removeAttribute('data-open');
          if (dismissed) option.setAttribute('data-dismissed', '');
          else option.removeAttribute('data-dismissed');
          button?.setAttribute('aria-expanded', 'false');
        };
        return h(
          'div',
          {
            class:
              'pattern-decision-option' +
              (pattern.status === status ? ' selected' : ''),
            onkeydown: (event) => {
              if (event.key !== 'Escape') return;
              const button = event.currentTarget.querySelector(
                'button[data-decision-help]',
              );
              closeHelp(event.currentTarget, button, { dismissed: true });
              event.preventDefault();
            },
            onmouseleave: (event) => {
              if (!event.currentTarget.hasAttribute('data-open')) {
                event.currentTarget.removeAttribute('data-dismissed');
              }
            },
          },
          h(
            'div',
            { class: 'pattern-decision-option-heading' },
            h(
              'label',
              { class: 'pattern-decision-label' },
              h('input', {
                type: 'radio',
                name: `pattern-status-${pattern.id}`,
                value: status,
                checked: pattern.status === status,
                'aria-label': `${label} pattern decision`,
                'aria-describedby': helpId,
                'data-focus-key': `pattern-status:${pattern.id}:${status}`,
                onfocus: (event) =>
                  event.currentTarget.parentNode.parentNode.parentNode.removeAttribute(
                    'data-dismissed',
                  ),
                onchange: () => editPattern(pattern.id, 'status', status),
              }),
              h('span', { text: label }),
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'pattern-decision-help',
                'data-decision-help': true,
                'data-focus-key': `pattern-help:${pattern.id}:${status}`,
                'aria-label': `About the ${label} decision`,
                'aria-controls': helpId,
                'aria-expanded': 'false',
                onfocus: (event) =>
                  event.currentTarget.parentNode.parentNode.removeAttribute(
                    'data-dismissed',
                  ),
                onclick: (event) => {
                  const button = event.currentTarget;
                  const option = button.parentNode.parentNode;
                  if (option.hasAttribute('data-open')) {
                    closeHelp(option, button, { dismissed: true });
                    return;
                  }
                  option.removeAttribute('data-dismissed');
                  option.setAttribute('data-open', '');
                  button.setAttribute('aria-expanded', 'true');
                },
                onblur: (event) => {
                  const button = event.currentTarget;
                  closeHelp(button.parentNode.parentNode, button);
                },
              },
              h('span', { 'aria-hidden': 'true', text: 'i' }),
            ),
          ),
          h('span', {
            id: helpId,
            class: 'pattern-decision-description',
            role: 'tooltip',
            text: patternDecisionNoun(pattern) === 'pattern'
              ? ({
                approved: 'Records intent for this concrete pattern. It does not accept sightings or approve another pattern.',
                prohibited: 'Records owner intent for this concrete pattern without activating enforcement.',
                'tolerated-debt': 'Records tolerated debt for this concrete pattern without activating enforcement.',
              }[status] ?? PATTERN_STATUS_HELP[status])
              : PATTERN_STATUS_HELP[status],
          }),
        );
      }),
    ),
    patternDisclosure(
      `notes:${pattern.id}`,
      'Edit rationale and allowed contexts',
      h('div', { class: 'pattern-decision-fields' },
      h(
        'label',
        { for: 'pattern-rationale', text: 'Rationale' },
      ),
      h('textarea', {
        id: 'pattern-rationale',
        rows: '3',
        value: pattern.rationale ?? '',
        'data-focus-key': `pattern-rationale:${pattern.id}`,
        oninput: (event) =>
          editPattern(
            pattern.id,
            'rationale',
            event.currentTarget.value || null,
          ),
      }),
      h('label', {
        for: 'pattern-contexts',
        text: 'Allowed contexts (one per line)',
      }),
      h('textarea', {
        id: 'pattern-contexts',
        rows: '3',
        value: session.patternContextDrafts.get(pattern.id) ?? pattern.allowedContexts.join('\n'),
        'data-focus-key': `pattern-contexts:${pattern.id}`,
        oninput: (event) => {
          const value = event.currentTarget.value;
          session.patternContextDrafts.set(pattern.id, value);
          editPattern(
            pattern.id,
            'allowedContexts',
            value.split('\n').map((line) => line.trim()).filter(Boolean),
          );
        },
      }),
      ),
    ),
  );
}

function patternVisualUrl(asset) {
  const contentHash = /^sha256:([a-f0-9]{64})$/.exec(asset.sha256)?.[1];
  if (contentHash) {
    return (
      `/api/pattern-visual-content/${contentHash}` +
      `?token=${encodeURIComponent(session.token)}`
    );
  }
  return (
    `/api/pattern-visual/${encodeURIComponent(asset.id)}` +
    `?token=${encodeURIComponent(session.token)}`
  );
}

function contextEvidenceMode(asset) {
  const crop = asset.reviewProof?.crop ?? asset.crop;
  if (
    asset.evidenceMode === 'element-observation' &&
    asset.reviewProof?.mode === 'element-observation' &&
    crop &&
    Number.isInteger(crop.x) &&
    Number.isInteger(crop.y) &&
    Number.isInteger(crop.width) &&
    Number.isInteger(crop.height) &&
    crop.width > 0 &&
    crop.height > 0 &&
    crop.x >= 0 &&
    crop.y >= 0 &&
    crop.x + crop.width <= asset.width &&
    crop.y + crop.height <= asset.height
  ) {
    return 'element-observation';
  }
  return 'checkpoint-context';
}

function contextEvidenceDiagnostic(asset) {
  if (
    asset.reviewProof?.mode === 'checkpoint-context' &&
    asset.reviewProof.diagnostics?.length
  ) {
    return asset.reviewProof.diagnostics.join(' ');
  }
  if (asset.evidenceMode !== 'element-observation') {
    return (
      asset.source?.evidenceQuality?.diagnostic ??
      asset.source?.associationDiagnostic ??
      'This observation provides checkpoint context, not element proof.'
    );
  }
  if (!asset.paintAttestation) {
    return 'Legacy element attestation is missing; the crop is context only until recollected.';
  }
  if (asset.paintAttestation.outcome !== 'painted') {
    return (
      'Element proof rejected: ' +
      (asset.paintAttestation.reasonCodes ?? ['invalid attestation']).join(', ')
    );
  }
  return 'Element attestation is invalid; the checkpoint is context only.';
}

function contextDiagnosticReasonCodes(asset) {
  if (
    asset.reviewProof?.mode === 'checkpoint-context' &&
    typeof asset.reviewProof.code === 'string'
  ) {
    return [asset.reviewProof.code];
  }
  if (asset.evidenceMode !== 'element-observation') {
    const qualityReasons =
      asset.source?.evidenceQuality?.reasonCodes ?? [];
    if (qualityReasons.length > 0) return qualityReasons;
    const rejectedReasons =
      asset.paintAttestation?.outcome === 'rejected'
        ? asset.paintAttestation.reasonCodes ?? []
        : [];
    if (rejectedReasons.length > 0) return rejectedReasons;
    return ['checkpoint-context'];
  }
  if (!asset.paintAttestation) return ['missing-attestation'];
  const reasonCodes = asset.paintAttestation.reasonCodes ?? [];
  return reasonCodes.length ? reasonCodes : ['invalid-attestation'];
}

function contextDiagnosticReasonLabel(code) {
  if (
    [
      'display-none',
      'visibility-hidden',
      'content-visibility-hidden',
      'opacity-zero',
      'check-visibility-failed',
    ].includes(code)
  ) {
    return 'hidden';
  }
  return {
    'fully-occluded': 'occluded',
    'element-mostly-occluded': 'mostly occluded',
    'attestation-coverage-insufficient': 'insufficient occlusion coverage',
    'attestation-missing': 'missing attestation',
    offscreen: 'offscreen',
    'missing-attestation': 'missing attestation',
    'invalid-attestation': 'invalid attestation',
    'checkpoint-context': 'checkpoint context only',
    'composite-content-clipped': 'composite content clipped',
    'insufficient-visible-structure': 'insufficient visible structure',
    'geometry-changed-during-capture': 'geometry changed during capture',
    'identity-changed-during-capture': 'identity changed during capture',
    'zero-area': 'zero-size geometry',
    'invalid-geometry': 'invalid geometry',
  }[code] ?? code.replaceAll('-', ' ');
}

function contextDiagnosticReasonCounts(assets) {
  const counts = new Map();
  for (const asset of assets) {
    for (const label of new Set(
      contextDiagnosticReasonCodes(asset).map(contextDiagnosticReasonLabel),
    )) {
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }
  return [...counts.entries()].sort(
    ([left], [right]) => left.localeCompare(right),
  );
}

function tableStructureSummary(asset) {
  const structure =
    asset.source?.evidenceQuality?.evidence?.structure ??
    asset.source?.semanticTaxonomyMigration?.evidence?.structure;
  if (!structure?.id) return null;
  const labels = [
    structure.id.replaceAll('-', ' '),
    `${structure.headerRows} header row${
      structure.headerRows === 1 ? '' : 's'
    }`,
    `${structure.bodyRows} body row${
      structure.bodyRows === 1 ? '' : 's'
    }`,
  ];
  if (structure.disclosureControls > 0) {
    labels.push(
      `${structure.disclosureControls} row disclosure${
        structure.disclosureControls === 1 ? '' : 's'
      }`,
    );
  }
  if (structure.nestedTables > 0) {
    labels.push(
      `${structure.nestedTables} nested table${
        structure.nestedTables === 1 ? '' : 's'
      } classified separately`,
    );
  }
  return `Structure: ${labels.join(' · ')}`;
}

function checkpointGroupKey(asset) {
  const source = asset.source ?? {};
  const checkpointIdentity = [
    source.useCaseId,
    source.journeyId,
    source.checkpoint,
    source.route,
  ].map((value) => value ?? 'unknown');
  return JSON.stringify([
    ...checkpointIdentity, asset.sha256 ?? asset.path ?? asset.id,
    ...(asset.reviewVariant ? [asset.reviewVariant.key] : []),
  ]);
}

function groupContextEvidence(sightings) {
  const groups = new Map();
  for (const sighting of sightings) {
    const asset = sighting.representative;
    const key = checkpointGroupKey(asset);
    const group = groups.get(key) ?? {
      key,
      checkpoint: asset,
      sightings: [],
    };
    group.sightings.push(sighting);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function evidenceSightings(pattern, assets) {
  const review = session.patternReview.evidenceReviews?.[pattern.id];
  return groupEquivalentEvidence(assets, (asset) => ({
    ...evidenceDecisionState(pattern, asset),
    individual: Boolean(
      review?.observationOverrides?.[asset.id] ||
      (contextEvidenceMode(asset) !== 'element-observation' && review?.snapshot?.[asset.id]),
    ),
  }), { revealId: session.patternEvidenceRevealId });
}

function renderEvidenceSightings(pattern, { representative, occurrences }) {
  if (occurrences.length === 1) return visualFigure(representative, pattern);
  const rows = new Set(occurrences.map(({ reviewDisclosure }) => reviewDisclosure?.targetId)).size;
  const isOpen = () => occurrences.some(({ id }) =>
    session.patternExpandedObservationGroups.has(id),
  );
  return h('div', { class: 'pattern-repeat-evidence' },
    visualFigure(representative, pattern),
    h('details', {
      open: isOpen(),
      ontoggle: (event) => {
        const open = event.currentTarget.hasAttribute('open');
        if (open === isOpen()) return;
        for (const { id } of occurrences) {
          if (open) session.patternExpandedObservationGroups.add(id);
          else session.patternExpandedObservationGroups.delete(id);
        }
        renderUiPatterns();
      },
    },
    h('summary', {
      'data-focus-key': `repeated-sightings:${representative.id}`,
      text: representative.reviewDisclosure?.repeatKey && rows > 1
        ? `${rows} rows · ${occurrences.length} sightings · inspect each target`
        : `${occurrences.length} equivalent sightings · inspect other occurrences`,
    }),
    ...(isOpen() ? occurrences.slice(1).map((asset) =>
      h('div', { class: 'pattern-repeat-occurrence' }, visualFigure(asset, pattern)),
    ) : [])),
  );
}

function runtimeAccessibleText(asset) {
  const accessibility = asset.source?.runtime?.accessibility ?? {};
  return [
    accessibility.ariaLabel,
    accessibility.title,
    accessibility.text,
    asset.source?.runtime?.text,
  ].find((value) => typeof value === 'string' && value.trim()) ?? null;
}

function reviewFocusRect(asset) {
  if (asset.reviewProof?.crop) return null;
  if (!asset.focusRect) return null;
  if (asset.source?.focusDetail?.status === 'suppressed') return null;
  const runtime = asset.source?.runtime ?? {};
  const component = runtime.component?.toLowerCase();
  const tag = runtime.nativeSemantics?.tag?.toLowerCase();
  const role = runtime.role?.toLowerCase();
  if (
    [
      'table',
      'nativetable',
      'inventorytable',
      'nativenavigation',
      'modal',
      'drawer',
      'menu',
      'tabs',
      'appshell',
      'grid',
      'card',
      'stack',
      'group',
      'flex',
    ].includes(component) ||
    [
      'table',
      'nav',
      'main',
      'section',
      'article',
      'aside',
      'form',
      'dialog',
      'ul',
      'ol',
    ].includes(tag) ||
    [
      'table',
      'grid',
      'treegrid',
      'navigation',
      'dialog',
      'alertdialog',
      'region',
      'main',
      'form',
      'list',
      'listbox',
      'menu',
      'toolbar',
    ].includes(role)
  ) {
    return null;
  }
  return asset.focusRect;
}

const MIN_REVIEWABLE_ELEMENT_DIMENSION = 24;
const MIN_CONTEXT_CROP_WIDTH = 96;
const MIN_CONTEXT_CROP_HEIGHT = 72;
const CONTEXT_CROP_PADDING = 24;

function reviewElementCrop(asset) {
  const element = asset.reviewProof?.crop ?? asset.crop;
  const contextual =
    element.width < MIN_REVIEWABLE_ELEMENT_DIMENSION ||
    element.height < MIN_REVIEWABLE_ELEMENT_DIMENSION;
  if (!contextual) {
    return {
      contextual: false,
      element,
      render: element,
      highlight: null,
    };
  }
  const width = Math.min(
    asset.width,
    Math.max(
      MIN_CONTEXT_CROP_WIDTH,
      element.width + CONTEXT_CROP_PADDING * 2,
    ),
  );
  const height = Math.min(
    asset.height,
    Math.max(
      MIN_CONTEXT_CROP_HEIGHT,
      element.height + CONTEXT_CROP_PADDING * 2,
    ),
  );
  const x = Math.max(
    0,
    Math.min(
      asset.width - width,
      Math.round(element.x + element.width / 2 - width / 2),
    ),
  );
  const y = Math.max(
    0,
    Math.min(
      asset.height - height,
      Math.round(element.y + element.height / 2 - height / 2),
    ),
  );
  return {
    contextual: true,
    element,
    render: { x, y, width, height },
    highlight: {
      x: element.x - x,
      y: element.y - y,
      width: element.width,
      height: element.height,
    },
  };
}

function elementCropContent(asset, onerror, className) {
  const crop = reviewElementCrop(asset);
  const render = crop.render;
  const exact = crop.contextual ? h('canvas', {
    class: 'pattern-element-crop-canvas',
    width: crop.element.width * 2,
    height: crop.element.height * 2,
    role: 'img',
    'aria-label': `Magnified verified element: ${asset.alt}`,
    'data-exact-target-crop':
      `${crop.element.x},${crop.element.y},${crop.element.width},${crop.element.height}`,
  }) : null;
  const canvas = h('canvas', {
    class: 'pattern-element-crop-canvas',
    width: render.width,
    height: render.height,
    role: 'img',
    'aria-label': crop.contextual
      ? `Surrounding checkpoint context with the attested element highlighted: ${asset.alt}`
      : asset.alt,
    'data-element-fingerprint':
      asset.source?.elementFingerprint ?? 'unknown',
    'data-crop':
      `${crop.element.x},${crop.element.y},${crop.element.width},${crop.element.height}`,
    'data-render-crop':
      `${render.x},${render.y},${render.width},${render.height}`,
    'data-render-mode':
      crop.contextual ? 'context-highlight' : 'exact-element',
    ...(crop.highlight
      ? {
          'data-highlight-rect':
            `${crop.highlight.x},${crop.highlight.y},${crop.highlight.width},${crop.highlight.height}`,
        }
      : {}),
  });
  const source = h('img', {
    class: 'pattern-element-crop-source',
    src: patternVisualUrl(asset),
    alt: '',
    width: asset.width,
    height: asset.height,
    onload: (event) => {
      const context = canvas.getContext?.('2d');
      if (!context) return;
      context.clearRect(0, 0, render.width, render.height);
      context.drawImage(
        event.currentTarget,
        render.x,
        render.y,
        render.width,
        render.height,
        0,
        0,
        render.width,
        render.height,
      );
      if (crop.highlight) {
        const { x, y, width, height } = crop.highlight;
        // Draw outside the target so the locator never colors its own pixels.
        context.strokeStyle = '#ffc107';
        context.lineWidth = 2;
        context.strokeRect(x - 1, y - 1, width + 2, height + 2);
      }
      const exactContext = exact?.getContext?.('2d');
      if (exactContext) {
        const { x, y, width, height } = crop.element;
        exactContext.imageSmoothingEnabled = false;
        exactContext.drawImage(event.currentTarget, x, y, width, height, 0, 0, exact.width, exact.height);
      }
      const focus =
        crop.contextual ? null : reviewFocusRect(asset);
      const focusCanvas = canvas.parentNode.querySelector(
        '.pattern-element-focus-canvas',
      );
      if (focus && focusCanvas) {
        const focusContext = focusCanvas.getContext?.('2d');
        if (focusContext) {
          focusContext.clearRect(
            0,
            0,
            focusCanvas.width,
            focusCanvas.height,
          );
          focusContext.drawImage(
            event.currentTarget,
            focus.x,
            focus.y,
            focus.width,
            focus.height,
            0,
            0,
            focusCanvas.width,
            focusCanvas.height,
          );
        }
      }
    },
    onerror,
  });
  const focus =
    crop.contextual ? null : reviewFocusRect(asset);
  const beneficialFocus =
    focus &&
    focus.width * focus.height <
      crop.element.width * crop.element.height * 0.6 &&
    (focus.width < 48 || focus.height < 48);
  return h(
    'div',
    {
      class: `pattern-element-crop ${className ?? ''}`.trim(),
      'data-evidence-mode': 'element-observation',
    },
    crop.contextual
      ? [
          h('span', { class: 'pattern-element-crop-view' },
            exact,
            h('span', { class: 'muted compact', text: 'Verified element · magnified' }),
          ),
          h('span', { class: 'pattern-element-crop-view' },
            canvas,
            h('span', { class: 'muted compact', text: 'Surrounding context · outline locates the target' }),
          ),
        ]
      : canvas,
    beneficialFocus
      ? h(
          'span',
          { class: 'pattern-element-focus' },
          h('span', {
            class: 'muted compact',
            text: 'Control detail',
          }),
          h('canvas', {
            class: 'pattern-element-focus-canvas',
            width: Math.max(48, focus.width * 3),
            height: Math.max(48, focus.height * 3),
            role: 'img',
            'aria-label': `Magnified control detail: ${asset.alt}`,
            'data-focus-rect':
              `${focus.x},${focus.y},${focus.width},${focus.height}`,
          }),
        )
      : null,
    source,
  );
}

function visualMetadataCard(asset) {
  const kindLabel = {
    specimen: 'Canonical specimen',
    context: 'Runtime context',
    aid: 'Source-derived aid',
  }[asset.kind] ?? 'Visual evidence';
  const provenance =
    asset.kind === 'context'
      ? [
          asset.source?.useCaseId ?? 'unknown use case',
          asset.source?.journeyId ?? 'unknown journey',
          asset.source?.route ?? 'unknown route',
          asset.source?.checkpoint ?? 'unknown checkpoint',
        ].join(' · ')
      : asset.source?.type ?? 'declared visual evidence';
  return h(
    'article',
    {
      class: 'pattern-visual-metadata',
      'data-visual-fallback': asset.id,
      'aria-label': `${kindLabel} metadata for ${asset.variantLabel}`,
    },
    h('strong', { text: `${kindLabel} image unavailable` }),
    h('p', { text: asset.alt }),
    h('p', {
      class: 'muted',
      text:
        `${asset.variantLabel} · ${asset.state} · ` +
        `${asset.width}×${asset.height} declared · ${provenance}`,
    }),
    h('p', {
      class: 'muted compact',
      text:
        'The visual file did not load. Evidence metadata and provenance remain available.',
    }),
  );
}

function recordPatternVisualFailure(asset) {
  const firstFailure = !session.patternVisualFailures.has(asset.id);
  session.patternVisualFailures.add(asset.id);
  if (!firstFailure || session.patternVisualFailureUpdate ||
    asset.kind !== 'context' || contextEvidenceMode(asset) !== 'element-observation') return;
  session.patternVisualFailureUpdate = true;
  window.setTimeout(() => {
    session.patternVisualFailureUpdate = false;
    if (!session.closed) renderUiPatterns();
  }, 0);
}

function visualMedia(asset, pattern, { primary = false } = {}) {
  if (session.patternVisualFailures.has(asset.id)) {
    return visualMetadataCard(asset);
  }
  const media = h('div', { class: 'pattern-visual-media' });
  const mode =
    asset.kind === 'context'
      ? contextEvidenceMode(asset)
      : null;
  const preview = h(
    'button',
    {
      id: `visual-open-${asset.id}`,
      type: 'button',
      class: 'pattern-visual-button',
      'aria-label': `Enlarge: ${asset.alt}`,
      onclick: () => {
        session.patternLightbox = {
          patternId: pattern.id,
          assetId: asset.id,
        };
        renderUiPatterns();
        window.setTimeout(
          () => document.getElementById('pattern-lightbox-close')?.focus(),
          0,
        );
      },
    },
    mode === 'element-observation'
      ? elementCropContent(
          asset,
          () => {
            recordPatternVisualFailure(asset);
            media.replaceChildren(visualMetadataCard(asset));
          },
          primary ? 'primary' : 'thumbnail',
        )
      : h('img', {
          src: patternVisualUrl(asset),
          alt: asset.alt,
          width: asset.width,
          height: asset.height,
          loading: primary ? 'eager' : 'lazy',
          onerror: () => {
            recordPatternVisualFailure(asset);
            media.replaceChildren(visualMetadataCard(asset));
          },
        }),
  );
  media.append(preview);
  if (mode === 'checkpoint-context') {
    media.append(
      h('strong', {
        class: 'pattern-context-only-label',
        text:
          'Context only — not element proof; no owner action required. ' +
          contextEvidenceDiagnostic(asset),
      }),
    );
  }
  if (
    mode === 'element-observation' &&
    asset.source?.focusDetail?.status === 'suppressed'
  ) {
    media.append(
      h('span', {
        class: 'muted compact pattern-focus-diagnostic',
        text:
          asset.source.focusDetail.diagnostic ??
          'Nested detail inset suppressed because it does not prove the observed pattern.',
      }),
    );
  }
  return media;
}

function evidenceDispositionOptions(scope = 'observation', noun = 'family') {
  const inherited = {
    family:
      `No ${noun}-wide decision — review variants individually`,
    variant:
      `No variant-wide decision — use the ${noun} decision`,
    observation:
      `No observation exception — use variant or ${noun} decision`,
  }[scope];
  const correct = {
    family: `Accept current ${noun} evidence`,
    variant: 'Accept current variant evidence',
    observation: 'Accept this evidence',
  }[scope];
  return [
    h('option', { value: 'inherited', text: inherited }),
    h('option', { value: 'correct', text: correct }),
    ...Object.entries(EVIDENCE_DISPOSITION_LABELS).map(
      ([value, text]) => h('option', { value, text }),
    ),
  ];
}

function correctedSemanticTargetOptions(pattern, value) {
  return [
    h('option', { value: '', text: 'No corrected target selected' }),
    ...effectivePatterns()
      .filter(
        (candidate) =>
          isSemanticPattern(candidate) &&
          !isSupersededPattern(candidate) &&
          (!candidate.primitiveReference || candidate.id === value) &&
          candidate.id !== pattern.id,
      )
      .sort((left, right) =>
        patternPrimaryName(left).localeCompare(patternPrimaryName(right)),
      )
      .map((candidate) =>
        h('option', {
          value: candidate.id,
          text: patternPrimaryName(candidate),
          selected: candidate.id === value,
        }),
      ),
  ];
}

function evidenceDispositionEditor(pattern, asset) {
  const evidenceReview =
    session.patternReview.evidenceReviews?.[pattern.id] ?? null;
  const override =
    evidenceReview?.observationOverrides?.[asset.id] ?? null;
  const state = evidenceDecisionState(pattern, asset);
  const value = override?.disposition ?? 'inherited';
  const editorKey = `${pattern.id}:${asset.id}`;
  const savedOverride = session.data.patterns.review.evidenceReviews?.[pattern.id]?.observationOverrides?.[asset.id];
  const savedChoice = Boolean(override && savedOverride &&
    override.disposition === savedOverride.disposition &&
    override.rationale === savedOverride.rationale &&
    override.correctedSemanticPatternId === savedOverride.correctedSemanticPatternId &&
    sameObservationSnapshot(override.expected, savedOverride.expected));
  const quickAccept = !override && !state.flagged && !session.patternVisualFailures.has(asset.id) &&
    ['unreviewed', 'inherited', 'new'].includes(state.status);
  const pending = override ? !savedChoice : Boolean(savedOverride);
  const statusText = state.status === 'correct' ? 'Evidence accepted' :
    EVIDENCE_STATUS_LABELS[state.status] ?? state.status.replaceAll('-', ' ');
  const stateHint = override
    ? savedChoice ? ' · saved' : ' · unsaved'
    : savedOverride ? ' · reset not saved' : '';
  const sourceHint = state.source === 'implementation-variant'
    ? ' · inherited from implementation variant'
    : state.source === 'semantic-family'
      ? ` · inherited from ${patternDecisionNoun(pattern)}`
      : state.flagged ? ' · diagnostic flagged' : '';
  const focusKey = `evidence-accept:${asset.id}`;
  return h(
    'div',
    {
      class: `pattern-evidence-disposition status-${state.status}`,
      'data-evidence-status': state.status,
    },
    h(
      'div',
      { class: 'pattern-evidence-actions' },
      h('span', {
        tabindex: quickAccept ? null : '-1',
        'data-focus-key': quickAccept ? null : focusKey,
      },
        h('strong', { text: statusText }),
        h('span', { class: 'muted', text: `${sourceHint}${stateHint}` }),
      ),
      quickAccept ? h('button', {
        type: 'button',
        class: 'secondary',
        'data-focus-key': focusKey,
        text: 'Accept this evidence',
        onclick: () => {
          if (session.patternVisualFailures.has(asset.id)) {
            announce('The evidence image did not load. Inspect its metadata or choose another decision.');
            return;
          }
          if (session.patternSaving) {
            announce('Wait for the current save to finish before accepting evidence.');
            return;
          }
          editObservationEvidenceDecision(pattern, asset, 'disposition', 'correct', { expandEditor: false });
          announce('Evidence accepted in this draft. Save pattern review to keep it. This does not approve the pattern.');
        },
      }) : null,
    ),
    h('p', { class: 'muted compact pattern-evidence-save-hint' },
      pending
        ? 'Save pattern review to keep this change. This does not approve the pattern. '
        : 'Applies only to this observation, not to the pattern.',
      pending ? patternJump('pattern-decision-title', 'Back to decision and Save') : null),
    h(
      'details',
      {
        open: session.patternExpandedEvidenceEditors.has(editorKey),
        ontoggle: (event) => {
          if (event.currentTarget.hasAttribute('open')) session.patternExpandedEvidenceEditors.add(editorKey);
          else session.patternExpandedEvidenceEditors.delete(editorKey);
        },
      },
      h('summary', {
        'data-focus-key': `evidence-review:${asset.id}`,
        text: 'Notes and classification problems',
      }),
    h('p', {
      class: 'muted compact',
      text: `Resetting to no exception removes this observation’s decision and note, and uses the variant or ${patternDecisionNoun(pattern)} decision.`,
    }),
    state.status === 'conflict'
      ? h('button', {
          type: 'button',
          class: 'secondary',
          text: 'Accept changed identity for review',
          onclick: () =>
            acceptCurrentObservationIdentity(pattern, asset),
        })
      : null,
    h('label', {
      for: `evidence-disposition-${asset.id}`,
      text: 'Observation disposition',
    }),
    h(
      'select',
      {
        id: `evidence-disposition-${asset.id}`,
        value,
        'data-focus-key': `evidence-disposition:${asset.id}`,
        onchange: (event) =>
          editObservationEvidenceDecision(
            pattern,
            asset,
            'disposition',
            event.currentTarget.value,
          ),
      },
      evidenceDispositionOptions('observation', patternDecisionNoun(pattern)),
    ),
    value !== 'inherited'
      ? [
          h('label', {
            for: `evidence-rationale-${asset.id}`,
            text:
              value === 'correct'
                ? 'Owner note (optional)'
                : 'Owner rationale (required)',
          }),
          h('textarea', {
            id: `evidence-rationale-${asset.id}`,
            rows: '2',
            value: override?.rationale ?? '',
            'data-focus-key': `evidence-rationale:${asset.id}`,
            onchange: (event) =>
              editObservationEvidenceDecision(
                pattern,
                asset,
                'rationale',
                event.currentTarget.value,
              ),
          }),
          value === 'misclassified'
            ? [
                h('label', {
                  for: `evidence-target-${asset.id}`,
                  text: 'Corrected semantic target (optional)',
                }),
                h(
                  'select',
                  {
                    id: `evidence-target-${asset.id}`,
                    value:
                      override?.correctedSemanticPatternId ?? '',
                    'data-focus-key': `evidence-target:${asset.id}`,
                    onchange: (event) =>
                      editObservationEvidenceDecision(
                        pattern,
                        asset,
                        'correctedSemanticPatternId',
                        event.currentTarget.value,
                      ),
                  },
                  correctedSemanticTargetOptions(
                    pattern,
                    override?.correctedSemanticPatternId,
                  ),
                ),
              ]
            : null,
        ]
      : null,
    ),
  );
}

function visualFigure(asset, pattern, { primary = false, supporting = false } = {}) {
  const mode =
    asset.kind === 'context'
      ? contextEvidenceMode(asset)
      : null;
  const component =
    asset.reviewComponentName ?? asset.source?.runtime?.component ?? 'Unknown element';
  const accessibleText = runtimeAccessibleText(asset);
  const runtime = asset.source?.runtime;
  const capturedStyle = runtime?.component?.toLowerCase() === 'button'
    ? [runtime.props?.variant, runtime.props?.size, runtime.props?.color].filter(Boolean).join(' · ')
    : '';
  const crop = asset.reviewProof?.crop ?? asset.crop;
  const structureSummary = tableStructureSummary(asset);
  const layoutPlacement = asset.source?.evidenceQuality?.reasonCodes?.includes('inline-layout-composition')
    ? {
      'control-group': 'Control arrangement — not evidence for any individual control',
      'field-and-content': 'Field or state control arranged with content — control behavior is separate',
      'content-group': 'Related content in an inline arrangement',
    }[asset.source.evidenceQuality.evidence?.placement]
    : null;
  const quiet = asset.reviewQuietButton;
  const quietDiagnostic = pattern.id === quietButtonPatternId && quiet?.status !== 'qualified';
  const quietState = {
    'native-disabled': 'Disabled (native)',
    'aria-disabled': 'Disabled (ARIA)',
    'not-disabled': 'Not disabled at capture',
  }[quiet?.state];
  return h(
    'figure',
    { class: `pattern-visual ${primary ? 'primary' : 'thumbnail'}` },
    visualMedia(asset, pattern, { primary }),
    h(
      'figcaption',
      {},
      h('strong', {
        text: quiet?.kind === 'destination-link'
          ? ['Destination link', asset.source.checkpoint].filter(Boolean).join(' · ')
          : asset.variantLabel,
      }),
      h('span', {
        class: 'muted',
        text:
          ` · ${asset.state} · ` +
          (
            mode === 'element-observation'
              ? `element crop ${crop.width}×${crop.height}`
              : `${asset.width}×${asset.height}`
          ),
      }),
      mode
        ? h('span', {
            class: `pattern-evidence-mode ${quietDiagnostic && mode === 'element-observation' ? 'muted' : mode}`,
            text:
              mode === 'element-observation'
                ? ` · ${quietDiagnostic ? 'Painted sighting' : 'Element observation'} · ${quiet?.kind === 'destination-link' ? 'Destination link' : component}` +
                  `${accessibleText ? ` · Recorded label: ${accessibleText}` : ''}`
                : ' · Context only',
          })
        : null,
      !supporting && mode === 'element-observation' && capturedStyle
        ? h('span', {
            class: 'muted compact pattern-observation-reason',
            text: `${quiet ? 'Captured library props' : 'Captured button style'}: ${capturedStyle}`,
          })
        : null,
      quietState ? h('span', {
        class: 'muted compact pattern-observation-reason',
        text: quietState,
      }) : null,
      layoutPlacement ? h('span', {
        class: 'muted compact pattern-observation-reason',
        text: layoutPlacement,
      }) : null,
      quiet ? h('span', {
        class: 'muted compact pattern-observation-reason',
        text: quiet.reason,
      }) : null,
      asset.reviewDisclosure
        ? h('span', {
            class: 'muted compact pattern-disclosure-target',
            text: ` · ${asset.reviewDisclosure.state} · Controls: ${asset.reviewDisclosure.target ?? asset.reviewDisclosure.targetId}`,
          })
        : null,
      !supporting && mode === 'element-observation'
        ? h('span', {
            class: 'muted compact pattern-observation-reason',
            text:
              (quiet ? '' : ` · ${asset.reviewVariant?.key?.startsWith('secondary-')
                ? 'Original association: neutral bordered button implementation, not verified usage.'
                : asset.source.semanticReason}`) +
              ` · bbox ${crop.x},${crop.y},${crop.width},${crop.height}` +
              ` · fingerprint ${asset.source.elementFingerprint}`,
          })
        : null,
      mode === 'checkpoint-context' && asset.kind === 'context'
        ? h('span', {
            class: 'muted compact pattern-observation-reason',
            text: ` · ${contextEvidenceDiagnostic(asset)}`,
          })
        : null,
      structureSummary
        ? h('span', {
            class: 'muted compact pattern-observation-reason',
            text: ` · ${structureSummary}`,
          })
        : null,
      asset.reviewProof?.identifyingRegion
        ? h('span', { class: 'muted compact', text: ` · ${asset.reviewProof.identifyingRegion}` })
        : null,
      ...(asset.semanticAdvisories ?? []).map(({ diagnostic, relatedPattern }) =>
        h('span', { class: 'callout info compact' }, `Advisory: ${diagnostic}`,
          relatedPattern ? h('a', {
            href: `#tab=ui-patterns&pattern=${encodeURIComponent(relatedPattern.id)}`,
            text: ` Open ${relatedPattern.name} evidence`,
            onclick: (event) => {
              event.preventDefault();
              session.patternContextDiagnosticsOpen.add(relatedPattern.id);
              focusPatternReviewIssue({
                patternId: relatedPattern.id,
                revealObservationId: relatedPattern.observationId,
                focusId: `visual-open-${relatedPattern.observationId}`,
              });
            },
          }) : null),
      ),
      mode ? h('small', {
        class: 'muted pattern-occurrence-provenance',
        text: [
          asset.source?.useCaseId, asset.source?.journeyId, asset.source?.variantId,
          asset.source?.step, asset.source?.checkpoint, asset.source?.route, asset.id,
        ].filter(Boolean).join(' · '),
      }) : null,
      asset.source?.nestedControlDiagnostic
        ? h('span', {
            class: 'muted compact pattern-observation-reason',
            text:
              ' · ' +
              asset.source.nestedControlDiagnostic.diagnostic,
          })
        : null,
      asset.source?.associationDiagnostic
        ? h('span', {
            class: 'callout warning compact',
            text: asset.source.associationDiagnostic,
          })
        : null,
      asset.source?.associationReconciliation
        ? h('span', {
            class: 'muted compact pattern-runtime-diagnostic',
            text: asset.source.associationReconciliation.basis === 'capture-bound-dynamic-badge-source'
              ? 'Badge variant linked to the capture-bound source declaration.'
              : 'Badge variant linked from matching color tokens in the attested DOM.',
          })
        : null,
      pattern.id === 'ui-pattern.semantic.destructive-action' ||
      (asset.source?.semanticRoles?.includes('trigger') &&
        asset.source.semanticRoles.includes('final-confirmation'))
        ? h('span', {
            class: 'muted',
            text:
              ' · Destructive trigger and final confirmation' +
              ' · Final destructive confirmation',
          })
        : null,
    ),
    asset.kind === 'context' &&
    isQualifiedPatternEvidence(pattern, asset) &&
    !supporting &&
    isSemanticPattern(pattern)
      ? evidenceDispositionEditor(pattern, asset)
      : null,
  );
}

function fullVisualPreview(asset, hasElementProof) {
  const media = h('div', { class: 'pattern-lightbox-media' });
  const frame = h('div', { class: 'pattern-checkpoint-frame' });
  const crop = hasElementProof ? asset.reviewProof?.crop ?? asset.crop : null;
  const guide = crop ? h('p', { class: 'muted compact', hidden: true }) : null;
  let outline;
  if (crop) {
    // Keep the original screenshot untouched. The SVG uses the image's
    // coordinate space and centered aspect ratio, even when height-limited.
    outline = document.getElementById('pattern-checkpoint-outline-template')
      .content.querySelector('svg').cloneNode(true);
    outline.setAttribute('viewBox', `0 0 ${asset.width} ${asset.height}`);
    for (const rect of outline.querySelectorAll('rect')) {
      for (const key of ['x', 'y', 'width', 'height']) rect.setAttribute(key, crop[key]);
    }
  }
  frame.append(h('img', {
    src: patternVisualUrl(asset),
    alt: asset.alt,
    width: asset.width,
    height: asset.height,
    onload: (event) => {
      if (!outline) return;
      const { naturalWidth, naturalHeight } = event.currentTarget;
      const fits = naturalWidth === asset.width && naturalHeight === asset.height;
      if (fits) outline.removeAttribute('hidden');
      else outline.setAttribute('hidden', '');
      guide.textContent = fits
        ? 'Outline marks the verified area.'
        : 'No outline: this image does not match the recorded dimensions.';
      guide.hidden = false;
    },
    onerror: () => {
      recordPatternVisualFailure(asset);
      media.replaceChildren(visualMetadataCard(asset));
    },
  }));
  if (outline) frame.append(outline);
  if (guide) media.append(guide);
  media.append(frame);
  if (asset.kind === 'context' && !hasElementProof) {
    media.append(h('strong', {
      class: 'pattern-context-only-label',
      text: 'Context only — not element proof; no owner action required. ' + contextEvidenceDiagnostic(asset),
    }));
  }
  return media;
}

function visualLightbox(pattern) {
  const state = session.patternLightbox;
  if (!state || state.patternId !== pattern.id) return null;
  const found = pattern.visualEvidence?.assets.find(
    ({ id }) => id === state.assetId,
  ) ?? pattern.selectPickerReferences?.find(({ asset }) => asset.id === state.assetId)?.asset;
  const asset = found?.utilityCaptureProof
    ? { ...found, reviewProof: found.utilityCaptureProof } : found;
  if (!asset) return null;
  const hasElementProof = asset.kind === 'context' && contextEvidenceMode(asset) === 'element-observation';
  const unavailable = session.patternVisualFailures.has(asset.id);
  const recordedText = asset.kind === 'context' ? runtimeAccessibleText(asset) : null;
  const label = recordedText?.trim().replace(/\s+/g, ' ');
  const labelChars = label ? Array.from(label) : [];
  const shortLabel = labelChars.length > 84 ? `${labelChars.slice(0, 83).join('')}…` : label;
  const close = () => {
    session.patternLightbox = null;
    renderUiPatterns();
    window.setTimeout(() => {
      document.getElementById(`visual-open-${asset.id}`)?.focus();
    }, 0);
  };
  return h(
    'div',
    {
      class: 'pattern-lightbox',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'pattern-lightbox-title',
      onkeydown: (event) => {
        if (event.key === 'Escape') close();
      },
    },
    h(
      'div',
      { class: 'pattern-lightbox-content' },
      h(
        'div',
        { class: 'pattern-lightbox-heading' },
        h('h4', {
          id: 'pattern-lightbox-title',
          text: asset.variantLabel,
        }),
        h('button', {
          id: 'pattern-lightbox-close',
          type: 'button',
          class: 'secondary',
          text: 'Close preview',
          onclick: close,
        }),
      ),
      shortLabel ? h('p', {
        class: 'pattern-lightbox-target',
        title: shortLabel !== label ? label : null,
        text: `${hasElementProof ? 'Target under review' : 'Recorded target'}: ${shortLabel}`,
      }) : null,
      hasElementProof && !unavailable ? h('button', {
        id: 'pattern-lightbox-view',
        'data-focus-key': 'pattern-lightbox-view',
        type: 'button',
        class: 'secondary',
        text: state.fullScreenshot ? 'Show element crop' : 'Show full screenshot',
        onclick: () => {
          state.fullScreenshot = !state.fullScreenshot;
          renderUiPatterns();
        },
      }) : null,
      unavailable
        ? visualMetadataCard(asset)
        : hasElementProof && !state.fullScreenshot
          ? elementCropContent(
              asset,
              (event) => {
                recordPatternVisualFailure(asset);
                event.currentTarget.parentNode.replaceChildren(
                  visualMetadataCard(asset),
                );
              },
              'lightbox',
            )
          : fullVisualPreview(asset, hasElementProof),
      h('p', { text: asset.alt }),
    ),
  );
}

function evidenceFilterValue(asset, filter) {
  const source = asset.source ?? {};
  const runtime = source.runtime ?? {};
  if (filter === 'component') {
    return `${runtime.component ?? 'Unknown'} · ${runtime.adapter ?? 'unknown adapter'}`;
  }
  if (filter === 'variant') {
    return source.associationReconciliation?.variantId ?? source.patternVariantId ?? 'unmatched implementation';
  }
  if (filter === 'journey') {
    return `${source.useCaseId ?? 'unknown use case'} · ${source.journeyId ?? 'unknown journey'}`;
  }
  if (filter === 'checkpoint') {
    return source.checkpoint ?? 'unknown checkpoint';
  }
  return null;
}

function snapshotFilterValue(snapshot, filter) {
  if (filter === 'component') {
    return `${snapshot.component ?? 'Unknown'} · ${snapshot.adapter ?? 'unknown adapter'}`;
  }
  if (filter === 'variant') {
    return (
      snapshot.implementationVariantId ?? 'unmatched implementation'
    );
  }
  if (filter === 'journey') {
    return `${snapshot.useCaseId ?? 'unknown use case'} · ${snapshot.journeyId ?? 'unknown journey'}`;
  }
  if (filter === 'checkpoint') {
    return snapshot.checkpoint ?? 'unknown checkpoint';
  }
  if (filter === 'status') return 'missing';
  return null;
}

function evidenceStatusValue(pattern, asset) {
  const state = evidenceDecisionState(pattern, asset);
  return state.flagged && (state.status !== 'correct' ||
    (missingBadgeVariantLink(pattern, asset) && state.source !== 'observation'))
    ? 'flagged'
    : state.status;
}

function updateEvidenceFilter(field, value) {
  session.patternEvidenceFilters[field] = value;
  session.patternEvidenceRevealId = null;
  session.patternEvidenceVisibleLimit = 20;
  renderUiPatterns();
}

function evidenceFilterSelect({
  id,
  label,
  field,
  values,
  format = (value) => value,
}) {
  return h(
    'label',
    { class: 'pattern-evidence-filter', for: id },
    label,
    h(
      'select',
      {
        id,
        value: session.patternEvidenceFilters[field],
        'data-focus-key': `evidence-filter:${field}`,
        onchange: (event) =>
          updateEvidenceFilter(field, event.currentTarget.value),
      },
      h('option', { value: 'all', text: 'All' }),
      values.map((value) =>
        h('option', { value, text: format(value) }),
      ),
    ),
  );
}

function initializeEvidenceExpansion(pattern, groups) {
  if (session.patternEvidencePatternId === pattern.id) return;
  session.patternEvidencePatternId = pattern.id;
  session.patternExpandedCheckpoints.clear();
  session.patternExpandedObservationGroups.clear();
  session.patternEvidenceVisibleLimit = 20;
  if (groups.length <= 8) {
    for (const { key } of groups) {
      session.patternExpandedCheckpoints.add(key);
    }
  }
}

function activeProofRetirements(pattern) {
  const witnesses = (session.data.patterns?.retirementWitnesses ?? [])
    .filter(({ patternId }) => patternId === pattern.id);
  if (!witnesses.length) return [];
  const current = new Map(elementEvidenceAssets(pattern).map((asset) => [asset.id, asset]));
  return coveredProofRetirements(
    session.patternReview.evidenceReviews?.[pattern.id],
    session.patternReview.decisions?.[pattern.id],
    witnesses,
    (id) => {
      if (!current.has(id)) return false;
      const { status, flagged } = evidenceDecisionState(pattern, current.get(id));
      return status === 'correct' && !flagged;
    },
  );
}

function missingPreviousProof(pattern, currentIds) {
  const retiredIds = new Set(activeProofRetirements(pattern)
    .map(({ previous }) => previous.snapshot.observationId));
  const entry = session.patternReview.evidenceReviews?.[pattern.id];
  const quietDiagnostics = pattern.id === quietButtonPatternId
    ? new Set(contextAssets(pattern)
        .filter((asset) => contextEvidenceMode(asset) === 'element-observation')
        .map(({ id }) => id))
    : new Set();
  return Object.entries(entry?.snapshot ?? {})
    .filter(([id, snapshot]) =>
      snapshot.evidenceMode === 'element-observation' &&
      !currentIds.has(id) && !quietDiagnostics.has(id) && !retiredIds.has(id))
    .map(([observationId, snapshot]) => ({ observationId, ...snapshot }));
}

function retiredProofDetails(pattern, retirements) {
  if (!retirements.length) return null;
  return h(
    'details',
    { class: 'callout info pattern-retired-proof' },
    h('summary', {
      text: `${retirements.length} historical capture${retirements.length === 1 ? '' : 's'} retired from proof · no action needed`,
    }),
    h('p', {
      text: 'These captures are context only. Already-reviewed current proof covers the same element, state and journey scope. The previous proof remains in review history.',
    }),
    h('ul', {}, retirements.map(({ previous, replacement }) => h(
      'li', {},
      h('span', {
        text: `${previous.snapshot.useCaseId} · ${previous.snapshot.checkpoint}: now occluded; covered at ${replacement.snapshot.checkpoint}. `,
      }),
      h('button', {
        type: 'button',
        class: 'secondary',
        text: `Show remaining proof at ${replacement.snapshot.checkpoint}`,
        onclick: () => focusPatternReviewIssue({
          patternId: pattern.id,
          revealObservationId: replacement.snapshot.observationId,
          focusId: `visual-open-${replacement.snapshot.observationId}`,
        }),
      }),
    ))),
  );
}

function evidenceNavigation(pattern, contexts) {
  const filters = session.patternEvidenceFilters;
  const currentIds = new Set(contexts.map(({ id }) => id));
  const missing = missingPreviousProof(pattern, currentIds);
  const valuesFor = (field) =>
    [
      ...new Set(
        [
          ...contexts.map((asset) =>
            field === 'status'
              ? evidenceStatusValue(pattern, asset)
              : evidenceFilterValue(asset, field),
          ),
          ...missing.map((snapshot) =>
            snapshotFilterValue(snapshot, field),
          ),
        ],
      ),
    ].sort();
  const filteredContexts = contexts.filter((asset) =>
    ['component', 'variant', 'journey', 'checkpoint', 'status'].every(
      (field) =>
        filters[field] === 'all' ||
        (
          field === 'status'
            ? evidenceStatusValue(pattern, asset)
            : evidenceFilterValue(asset, field)
        ) === filters[field],
    ),
  );
  const filteredMissing = missing.filter((snapshot) =>
    ['component', 'variant', 'journey', 'checkpoint', 'status'].every(
      (field) =>
        filters[field] === 'all' ||
        snapshotFilterValue(snapshot, field) === filters[field],
    ),
  );
  const sightings = evidenceSightings(pattern, filteredContexts);
  const filteredGroups = evidenceReviewVariantGroups(groupContextEvidence(sightings))
    .flatMap(({ checkpoints }) => checkpoints);
  initializeEvidenceExpansion(pattern, filteredGroups);
  const revealIndex = filteredGroups.findIndex(({ sightings }) =>
    sightings.some(({ representative }) =>
      representative.id === session.patternEvidenceRevealId,
    ),
  );
  if (revealIndex >= 0) {
    session.patternExpandedCheckpoints.add(filteredGroups[revealIndex].key);
    session.patternEvidenceVisibleLimit = Math.max(
      session.patternEvidenceVisibleLimit, revealIndex + 1,
    );
  }
  const visibleGroups = filteredGroups.slice(
    0,
    session.patternEvidenceVisibleLimit,
  );
  const statusCounts = contexts.reduce((counts, asset) => {
    const status = evidenceStatusValue(pattern, asset);
    counts[status] = (counts[status] ?? 0) + 1;
    return counts;
  }, {});
  if (missing.length) statusCounts.missing = missing.length;
  return {
    filteredContexts,
    filteredGroups,
    visibleGroups,
    missing: filteredMissing,
    totalMissing: missing.length,
    statusCounts,
    controls: h(
      'section',
      {
        class: 'pattern-evidence-navigation',
        'aria-label': 'Runtime evidence navigation and filters',
      },
      h(
        'div',
        { class: 'pattern-evidence-filters' },
        evidenceFilterSelect({
          id: 'pattern-evidence-component',
          label: 'Component / adapter',
          field: 'component',
          values: valuesFor('component'),
        }),
        evidenceFilterSelect({
          id: 'pattern-evidence-variant',
          label: 'Implementation variant',
          field: 'variant',
          values: valuesFor('variant'),
          format: (value) =>
            pattern.implementationVariants?.find(
              ({ patternId }) => patternId === value,
            )?.rawName ?? value,
        }),
        evidenceFilterSelect({
          id: 'pattern-evidence-journey',
          label: 'Use case / journey',
          field: 'journey',
          values: valuesFor('journey'),
        }),
        evidenceFilterSelect({
          id: 'pattern-evidence-checkpoint',
          label: 'Checkpoint',
          field: 'checkpoint',
          values: valuesFor('checkpoint'),
        }),
        evidenceFilterSelect({
          id: 'pattern-evidence-status',
          label: 'Evidence status',
          field: 'status',
          values: valuesFor('status'),
          format: (value) =>
            EVIDENCE_STATUS_LABELS[value] ?? value,
        }),
      ),
      h('p', {
        class: 'muted compact pattern-evidence-filter-summary',
        role: 'status',
        'aria-live': 'polite',
        text:
          `${filteredContexts.length + filteredMissing.length} of ${contexts.length + missing.length} evidence records · ` +
          `${filteredGroups.length} checkpoint groups matched · ` +
          `${sightings.length} representative${sightings.length === 1 ? '' : 's'} · ` +
          Object.entries(statusCounts)
            .map(
              ([status, count]) =>
                `${EVIDENCE_STATUS_LABELS[status] ?? status} ${count}`,
            )
            .join(' · '),
      }),
      h(
        'div',
        { class: 'pattern-evidence-expansion-controls' },
        h('button', {
          type: 'button',
          class: 'secondary',
          'aria-controls': 'pattern-context-groups',
          text: `Expand all visible (${visibleGroups.length})`,
          onclick: () => {
            for (const { key } of visibleGroups) {
              session.patternExpandedCheckpoints.add(key);
            }
            renderUiPatterns();
          },
        }),
        h('button', {
          type: 'button',
          class: 'secondary',
          'aria-controls': 'pattern-context-groups',
          text: 'Collapse all',
          onclick: () => {
            session.patternExpandedCheckpoints.clear();
            renderUiPatterns();
          },
        }),
        h('span', {
          class: 'muted compact',
          text:
            `Only expanded groups render crops. Showing ${visibleGroups.length} of ${filteredGroups.length} matched groups.`,
        }),
      ),
    ),
  };
}

function contextOnlyDiagnosticsSection(pattern, diagnostics) {
  if (!diagnostics.length) return null;
  const open = session.patternContextDiagnosticsOpen.has(pattern.id);
  const sightings = open ? evidenceSightings(pattern, diagnostics) : null;
  const visible = sightings?.slice(
    0,
    session.patternContextDiagnosticVisibleLimit,
  );
  const reasonCounts = contextDiagnosticReasonCounts(diagnostics);
  return h(
    'details',
    {
      class: 'pattern-context-only-diagnostics',
      open,
      ontoggle: (event) => {
        const nextOpen = event.currentTarget.hasAttribute('open');
        if (nextOpen === open) return;
        if (nextOpen) session.patternContextDiagnosticsOpen.add(pattern.id);
        else session.patternContextDiagnosticsOpen.delete(pattern.id);
        renderUiPatterns();
      },
    },
    h('summary', {
      'data-focus-key': `context-only-diagnostics:${pattern.id}`,
      text:
        'Context only — not element proof; no owner action required' +
        ` · ${diagnostics.length} record` +
        `${diagnostics.length === 1 ? '' : 's'}`,
    }),
    open
      ? [
          h('p', {
            text:
              'Checkpoint context is a journey screenshot and DOM snapshot where no visible element proof was established. These diagnostics are never included evidence, never inherit an accepted decision, and never require an owner disposition.',
          }),
          h('p', {
            class: 'muted compact',
            text: `${sightings.length} representative${sightings.length === 1 ? '' : 's'} across ${diagnostics.length} records.`,
          }),
          h('p', {
            class: 'muted compact',
            text:
              'Diagnostic reason counts: ' +
              reasonCounts
                .map(([reason, count]) => `${reason} ${count}`)
                .join(' · ') +
              '. A record may report more than one capture-time reason.',
          }),
          h(
            'div',
            { class: 'pattern-visual-thumbnails' },
            visible.map((sighting) => renderEvidenceSightings(pattern, sighting)),
          ),
          visible.length < sightings.length
            ? h('button', {
                type: 'button',
                class: 'secondary',
                text:
                  `Inspect next ${Math.min(20, sightings.length - visible.length)} context records`,
                onclick: (event) => {
                  event.preventDefault();
                  session.patternContextDiagnosticVisibleLimit += 20;
                  renderUiPatterns();
                },
              })
            : null,
        ]
      : null,
  );
}

function patternVisualGallery(pattern) {
  const evidence = pattern.visualEvidence;
  if (!evidence) {
    return h(
      'section',
      {
        class: 'pattern-visual-gallery unavailable',
        id: `pattern-element-evidence-gap-${pattern.id}`,
        tabindex: '-1',
        'aria-labelledby': 'pattern-visual-title',
      },
      h('h4', { id: 'pattern-visual-title', text: 'Specimen and runtime evidence' }),
      h('p', {
        class: 'callout info',
        text:
          'Visual evidence has not been generated for this candidate. Pattern review remains available from matcher and source evidence.',
      }),
    );
  }
  const specimens = evidence.assets.filter(({ kind }) => kind === 'specimen');
  const contexts = evidence.assets.filter(({ kind }) => kind === 'context');
  const separatesUsage = contexts.some(({ reviewVariant }) => reviewVariant?.key?.startsWith('secondary-'));
  const paintedContexts = contexts.filter(
    (asset) => contextEvidenceMode(asset) === 'element-observation',
  );
  const isQuiet = pattern.id === quietButtonPatternId;
  const quietDiagnostics = isQuiet
    ? paintedContexts.filter((asset) => !isQualifiedPatternEvidence(pattern, asset))
    : [];
  const elementContexts = isQuiet
    ? paintedContexts.filter((asset) => isQualifiedPatternEvidence(pattern, asset))
    : paintedContexts;
  const diagnosticContexts = contexts.filter(
    (asset) => contextEvidenceMode(asset) !== 'element-observation',
  );
  const proofVariantIds = new Set(
    elementContexts
      .map((asset) => asset.source?.patternVariantId)
      .filter(Boolean),
  );
  const diagnosticVariantIds = new Set(
    diagnosticContexts
      .map((asset) => asset.source?.patternVariantId)
      .filter(Boolean),
  );
  const contextOnlyVariants = (pattern.implementationVariants ?? []).filter(
    ({ patternId }) =>
      !isQuiet &&
      diagnosticVariantIds.has(patternId) &&
      !proofVariantIds.has(patternId),
  );
  const navigation = evidenceNavigation(pattern, elementContexts);
  const checkpointCount = new Set(elementContexts.map(checkpointGroupKey)).size;
  const aids = evidence.assets.filter(({ kind }) => kind === 'aid');
  const selectedId =
    session.patternVisualStates.get(pattern.id) ??
    specimens.find(({ state }) => state === 'normal')?.id ??
    specimens[0]?.id;
  const selected =
    specimens.find(({ id }) => id === selectedId) ?? specimens[0];
  const renderedVariants = new Set();
  const inlineLayout = pattern.id === 'ui-pattern.semantic.inline-layout';
  return h(
    'section',
    {
      class: 'pattern-visual-gallery',
      'aria-labelledby': 'pattern-visual-title',
    },
    h('h4', { id: 'pattern-visual-title', text: inlineLayout
      ? 'Evidence for Inline and flexible layout' : 'Specimen and runtime evidence' }),
    inlineLayout ? h('div', { class: 'callout info compact' },
      h('p', { text: 'Review how the wrapper arranges content. A link, status switch, or row action inside the crop is not evidence that the wrapper is an Inline utility button, or that its children belong to the same pattern.' }),
      effectivePatterns().some(({ id }) => id === 'ui-pattern.semantic.inline-utility-icon-action')
        ? patternReviewLink('ui-pattern.semantic.inline-utility-icon-action', 'Open Inline utility button evidence') : null,
      effectivePatterns().some(({ id }) => id === 'ui-pattern.semantic.application-navigation')
        ? patternReviewLink('ui-pattern.semantic.application-navigation', 'Open Application navigation evidence') : null,
    ) : null,
    separatesUsage ? h('p', {
      class: 'callout info compact',
      text: 'Neutral bordered button sightings are grouped by task-surface context, declared popup behavior, or unverified usage. These are review groups, not new patterns. A crop can show the treatment without establishing its usage. Original classifications and owner decisions are unchanged.',
    }) : null,
    evidence.reason
      ? h('p', { class: 'muted', text: evidence.reason })
      : null,
    specimens.length
      ? h(
          'section',
          {
            class: 'pattern-visual-group',
            'aria-labelledby': 'pattern-specimen-title',
          },
          h('h5', {
            id: 'pattern-specimen-title', tabindex: '-1',
            text: separatesUsage ? 'Canonical specimen evidence · Style reference only' : 'Canonical specimen evidence',
          }),
          isQuiet ? h('p', {
            class: 'muted compact',
            text: 'Illustrative implementation and states. This specimen does not establish a product-wide treatment mapping or a real usage.',
          }) : null,
          specimens.length > 1
            ? h(
                'label',
                { class: 'pattern-state-label', for: 'pattern-state' },
                'State',
                h(
                  'select',
                  {
                    id: 'pattern-state',
                    value: selected?.id,
                    'data-focus-key': 'pattern-specimen-state',
                    onchange: (event) => {
                      session.patternVisualStates.set(
                        pattern.id,
                        event.currentTarget.value,
                      );
                      renderUiPatterns();
                    },
                  },
                  specimens.map((asset) =>
                    h('option', {
                      value: asset.id,
                      text: `${asset.state} — ${asset.variantLabel}`,
                    }),
                  ),
                ),
              )
            : null,
          selected ? visualFigure(selected, pattern, { primary: true }) : null,
        )
      : null,
    elementContexts.length || navigation.totalMissing
      ? h(
          'section',
          {
            class: 'pattern-visual-group',
            'aria-labelledby': 'pattern-context-title',
            id: `pattern-element-evidence-gap-${pattern.id}`,
            tabindex: '-1',
          },
          h('h5', {
            id: 'pattern-context-title',
            text: 'Runtime element evidence',
          }),
          h('p', {
            class: 'muted compact',
            text:
              `${elementContexts.length} ${separatesUsage ? 'cropped treatment' : 'valid element'} observation` +
              `${elementContexts.length === 1 ? '' : 's'} across ` +
              `${checkpointCount} hash-bound checkpoint image${checkpointCount === 1 ? '' : 's'}` +
              (navigation.totalMissing
                ? `, with ${navigation.totalMissing} previously reviewed observation${navigation.totalMissing === 1 ? '' : 's'} missing. `
                : '. ') +
              'Included observations are cropped from validated bounding boxes and have capture-time paint attestation.',
          }),
          contextOnlyVariants.length
            ? h(
                'div',
                { class: 'callout warning compact' },
                h('strong', {
                  text:
                    'Not enough element evidence for ' +
                    `${contextOnlyVariants.length} implementation variant` +
                    `${contextOnlyVariants.length === 1 ? '' : 's'}.`,
                }),
                h('p', {
                  text:
                    contextOnlyVariants
                      .map(({ rawName }) => rawName)
                      .join(' · ') +
                    '. These variants have checkpoint context but no visible element proof.',
                }),
              )
            : null,
          navigation.controls,
          navigation.missing.length
            ? h(
                'div',
                { class: 'callout warning', id: `pattern-historical-gaps-${pattern.id}`, tabindex: '-1' },
                h('strong', {
                  text:
                    `${navigation.missing.length} previously reviewed observation` +
                    `${navigation.missing.length === 1 ? ' is' : 's are'} missing from current evidence.`,
                }),
                h('p', {
                  class: 'muted compact',
                  text:
                    `These gaps must be reconciled to approve this ${patternDecisionNoun(pattern)}. They do not prevent saving it as Candidate.`,
                }),
                h(
                  'ul',
                  { class: 'pattern-missing-evidence-list' },
                  navigation.missing.map((snapshot) =>
                    h(
                      'li',
                      {},
                      h('span', {
                        text:
                          `${snapshot.component ?? 'Unknown component'} · ` +
                          `${snapshot.useCaseId ?? 'unknown use case'} · ` +
                          `${snapshot.checkpoint ?? 'unknown checkpoint'}`,
                      }),
                      h('button', {
                        type: 'button',
                        class: 'secondary',
                        text: 'Acknowledge missing observation',
                        onclick: () =>
                          acknowledgeMissingObservation(
                            pattern,
                            snapshot.observationId,
                          ),
                      }),
                    ),
                  ),
                ),
              )
            : null,
          h(
            'div',
            {
              id: 'pattern-context-groups',
              class: 'pattern-context-groups',
            },
            navigation.visibleGroups.map((group) => {
              const checkpoint = group.checkpoint.source ?? {};
              const variant = group.checkpoint.reviewVariant;
              const firstInVariant = variant && !renderedVariants.has(variant.key);
              if (firstInVariant) renderedVariants.add(variant.key);
              const open =
                session.patternExpandedCheckpoints.has(group.key);
              const details = h(
                'details',
                {
                  class: 'pattern-context-checkpoint',
                  open,
                  'data-checkpoint-hash':
                    group.checkpoint.sha256 ?? group.checkpoint.id,
                  ontoggle: (event) => {
                    const nextOpen =
                      event.currentTarget.hasAttribute('open');
                    if (
                      nextOpen ===
                      session.patternExpandedCheckpoints.has(group.key)
                    ) {
                      return;
                    }
                    if (nextOpen) {
                      session.patternExpandedCheckpoints.add(group.key);
                    } else {
                      session.patternExpandedCheckpoints.delete(group.key);
                    }
                    renderUiPatterns();
                  },
                },
                h(
                  'summary',
                  {
                    'data-focus-key':
                      `checkpoint:${encodeURIComponent(group.key)}`,
                  },
                  h('strong', {
                    text:
                      `${checkpoint.useCaseId ?? 'unknown use case'} · ` +
                      `${checkpoint.journeyId ?? 'unknown journey'} · ` +
                      `${checkpoint.checkpoint ?? 'unknown checkpoint'}`,
                  }),
                  h('span', {
                    class: 'muted',
                    text:
                      ` · ${checkpoint.route ?? 'unknown route'} · ` +
                      `${group.sightings.reduce((n, sighting) => n + sighting.occurrences.length, 0)} evidence records` +
                      ` · ${group.sightings.length} representative${group.sightings.length === 1 ? '' : 's'}`,
                  }),
                ),
                open
                  ? h(
                      'div',
                      { class: 'pattern-visual-thumbnails' },
                      group.sightings.map((sighting) => renderEvidenceSightings(pattern, sighting)),
                    )
                  : null,
              );
              if (!firstInVariant) return details;
              const headingId = `pattern-evidence-variant-${variant.key}`;
              const guidance = pattern.reviewPresentation?.usageVariants?.[variant.key];
              return [
                h('h6', { id: headingId, class: 'pattern-evidence-variant-heading', text: variant.label }),
                guidance ? patternVariantUsageGuidance(headingId, guidance) : null,
                details,
              ];
            }),
          ),
          navigation.visibleGroups.length <
          navigation.filteredGroups.length
            ? h('button', {
                type: 'button',
                class: 'secondary pattern-evidence-show-more',
                text:
                  `Show next ${Math.min(20, navigation.filteredGroups.length - navigation.visibleGroups.length)} checkpoint groups`,
                onclick: () => {
                  session.patternEvidenceVisibleLimit += 20;
                  renderUiPatterns();
                },
              })
            : null,
        )
      : h(
          'section',
          {
            class: 'pattern-visual-group unavailable',
            'aria-labelledby': 'pattern-context-title',
            id: `pattern-element-evidence-gap-${pattern.id}`,
            tabindex: '-1',
          },
          h('h5', {
            id: 'pattern-context-title',
            text: 'Runtime element evidence',
          }),
          h('p', {
            class: 'callout warning',
            text:
              isQuiet
                ? '0 qualified Quiet button observations. A visible control counts only when the capture establishes both Quiet treatment and supporting purpose.'
                : `Not enough element evidence. No visible, paint-attested runtime element proof is available for this ${patternDecisionNoun(pattern)}. Checkpoint context below cannot be accepted by an owner decision.`,
          }),
          evidence.contextReason
            ? h('p', { class: 'muted', text: evidence.contextReason })
            : null,
        ),
    quietDiagnostics.length
      ? patternDisclosure(`quiet-associations:${pattern.id}`, `Quiet button association diagnostics (${quietDiagnostics.length})`,
          h('p', {
            class: 'muted compact',
            text: `${quietDiagnostics.length} painted sightings do not count as Quiet evidence. The captured controls and any saved decisions are unchanged.`,
          }),
          h('div', { class: 'pattern-visual-thumbnails' },
            quietDiagnostics.map((asset) => {
              const { status, source } = evidenceDecisionState(pattern, asset);
              return h('div', {}, visualFigure(asset, pattern),
                source ? h('p', { class: 'muted compact', text: `Stored disposition: ${status} · ${source} (does not qualify this sighting)` }) : null);
            })),
        )
      : null,
    contextOnlyDiagnosticsSection(pattern, diagnosticContexts),
    aids.length
      ? patternDisclosure(`source-aids:${pattern.id}`, `Source-derived aids (not runtime) · ${aids.length}`,
          h(
            'div',
            { class: 'pattern-visual-thumbnails' },
            aids.map((asset) => visualFigure(asset, pattern)),
          ),
        )
      : null,
    visualLightbox(pattern),
  );
}

function textList(title, values, className = '') {
  return h(
    'section',
    { class: className },
    h('h4', { text: title }),
    values.length
      ? h(
          'ul',
          {},
          values.map((value) => h('li', { text: value })),
        )
      : h('p', { class: 'muted', text: 'None recorded.' }),
  );
}

function patternVariantUsageGuidance(headingId, guidance) {
  return h(
    'section',
    { class: 'pattern-variant-guidance', 'aria-labelledby': headingId },
    h('p', { class: 'muted compact', text: 'Proposed usage guidance' }),
    h('p', {}, h('strong', { text: 'When to use: ' }), guidance.whenToUse),
    h('p', {}, h('strong', { text: 'When not to use: ' }), guidance.whenNotToUse),
  );
}

function patternUsageGuidance(pattern, readOnly) {
  const presentation = pattern.reviewPresentation;
  const reference = primitiveReferenceGuidance[pattern.primitiveReference];
  const when = presentation?.whenToUse ?? pattern.whenToUse ?? [];
  const avoid = presentation?.whenNotToUse ?? pattern.whenNotToUse ?? [];
  const saved = session.data.patterns.review.decisions[pattern.id];
  const draft = session.patternReview.decisions[pattern.id];
  const savedNote = saved && draft?.rationale === saved.rationale;
  const savedContexts = saved &&
    JSON.stringify(draft?.allowedContexts) === JSON.stringify(saved.allowedContexts);
  const description = reference?.description ?? patternReviewDescription(pattern) ?? pattern.purpose;
  const guidanceLabel = readOnly ? 'Reference guidance' : presentation?.usageVariants
    ? 'Shared suggested guidance · not policy' : 'Suggested guidance · not policy';
  return h('section', { class: 'pattern-intent', 'aria-labelledby': 'pattern-intent-title' },
    h('div', { class: 'pattern-intent-top' },
      h('h4', { id: 'pattern-intent-title', text: readOnly ? 'Purpose' : 'When to use' }),
      h('span', { class: 'muted', text: guidanceLabel }),
    ),
    (readOnly || !when.length)
      ? h('p', { text: description || 'No usage guidance is available for this record.' })
      : when.length === 1 ? h('p', { text: when[0] })
        : h('ul', {}, when.map((text) => h('li', { text }))),
    !readOnly && when.length && description && !when.includes(description)
      ? h('p', { class: 'muted compact', text: description }) : null,
    !readOnly && avoid.length
      ? patternDisclosure(`guidance:${pattern.id}`, 'When not to use',
          h('ul', {}, avoid.map((text) => h('li', { text }))))
      : null,
    !readOnly && pattern.rationale
      ? h('p', { class: 'pattern-owner-note' },
          h('strong', { text: savedNote ? 'Saved rationale: ' : draft ? 'Unsaved rationale: ' : 'Candidate rationale: ' }),
          pattern.rationale)
      : !readOnly && saved?.rationale && draft
        ? h('p', { class: 'pattern-owner-note', text: 'Rationale removed in this unsaved draft.' })
        : null,
    !readOnly && pattern.allowedContexts.length
      ? patternDisclosure(`contexts:${pattern.id}`,
          `${savedContexts ? 'Saved' : draft ? 'Unsaved' : 'Candidate'} allowed contexts (${pattern.allowedContexts.length})`,
          h('ul', {}, pattern.allowedContexts.map((text) => h('li', { text }))))
      : !readOnly && saved?.allowedContexts?.length && draft
        ? h('p', { class: 'pattern-owner-note', text: 'Allowed contexts cleared in this unsaved draft.' })
        : null,
  );
}

function markAllImplementationVariantsCorrect(pattern) {
  const evidenceReview = ensurePatternEvidenceReview(pattern);
  for (const { patternId } of pattern.implementationVariants) {
    evidenceReview.variantDefaults[patternId] = {
      disposition: 'correct',
      rationale: null,
    };
  }
  markPatternDirty();
  renderUiPatterns();
}

function familyEvidenceDefaultEditor(pattern) {
  const decision =
    session.patternReview.evidenceReviews?.[pattern.id]?.familyDefault ??
    null;
  const value = decision?.disposition ?? 'inherited';
  return h(
    'fieldset',
    { class: 'pattern-family-evidence-default' },
    h('legend', { text: `${patternDecisionNoun(pattern) === 'pattern' ? 'Pattern' : 'Family'}-wide evidence decision` }),
    h('p', {
      class: 'muted compact',
      text:
        `This is a separate bulk decision for up to ${elementEvidenceAssets(pattern).length.toLocaleString()} current element sightings. Choosing Approved does not set it. Variant defaults and individual decisions take precedence. Context-only records and future new or changed sightings are not accepted by this control.`,
    }),
    h('label', {
      for: `family-evidence-disposition-${pattern.id}`,
      text: 'Current valid element evidence',
    }),
    h(
      'select',
      {
        id: `family-evidence-disposition-${pattern.id}`,
        value,
        'data-focus-key': `family-evidence-disposition:${pattern.id}`,
        onchange: (event) =>
          editFamilyEvidenceDecision(
            pattern,
            'disposition',
            event.currentTarget.value,
          ),
      },
      evidenceDispositionOptions('family', patternDecisionNoun(pattern)),
    ),
    value !== 'inherited'
      ? [
          h('label', {
            for: `family-evidence-rationale-${pattern.id}`,
            text:
              value === 'correct'
                ? 'Owner note (optional)'
                : 'Owner rationale (required)',
          }),
          h('textarea', {
            id: `family-evidence-rationale-${pattern.id}`,
            rows: '2',
            value: decision?.rationale ?? '',
            onchange: (event) =>
              editFamilyEvidenceDecision(
                pattern,
                'rationale',
                event.currentTarget.value,
              ),
          }),
          value === 'misclassified'
            ? [
                h('label', {
                  for: `family-evidence-target-${pattern.id}`,
                  text: 'Corrected semantic target (optional)',
                }),
                h(
                  'select',
                  {
                    id: `family-evidence-target-${pattern.id}`,
                    value:
                      decision?.correctedSemanticPatternId ?? '',
                    onchange: (event) =>
                      editFamilyEvidenceDecision(
                        pattern,
                        'correctedSemanticPatternId',
                        event.currentTarget.value,
                      ),
                  },
                  correctedSemanticTargetOptions(
                    pattern,
                    decision?.correctedSemanticPatternId,
                  ),
                ),
              ]
            : null,
        ]
      : null,
  );
}

function missingVariantEvidenceDecisions(pattern) {
  const entry =
    session.patternReview.evidenceReviews?.[pattern.id] ?? null;
  if (!entry) return null;
  const currentIds = new Set(
    pattern.implementationVariants.map(({ patternId }) => patternId),
  );
  const missing = Object.entries(entry.variantDefaults).filter(
    ([variantId]) => !currentIds.has(variantId),
  );
  if (!missing.length) return null;
  return h(
    'section',
    { class: 'callout warning', id: `pattern-missing-variants-${pattern.id}`, tabindex: '-1' },
    h('h5', {
      text:
        `${missing.length} reviewed implementation variant` +
        `${missing.length === 1 ? ' is' : 's are'} missing`,
    }),
    h('p', {
      class: 'muted compact',
      text:
        'The saved default is not transferred to another variant. Acknowledge removal before a new aggregate approval.',
    }),
    h(
      'ul',
      { class: 'pattern-missing-variant-list' },
      missing.map(([variantId, decision]) =>
        h(
          'li',
          {},
          h('span', {
            text:
              `${variantId} · ` +
              `${EVIDENCE_STATUS_LABELS[decision.disposition] ?? decision.disposition}`,
          }),
          h('button', {
            type: 'button',
            class: 'secondary',
            text: 'Acknowledge missing variant',
            onclick: () =>
              acknowledgeMissingVariant(pattern, variantId),
          }),
        ),
      ),
    ),
  );
}

function variantEvidenceDecisionEditor(pattern, relationship) {
  const evidenceReview =
    session.patternReview.evidenceReviews?.[pattern.id] ?? null;
  const decision =
    evidenceReview?.variantDefaults?.[relationship.patternId] ?? null;
  const value = decision?.disposition ?? 'inherited';
  const observations = contextAssets(pattern).filter(
    (asset) =>
      asset.source?.patternVariantId === relationship.patternId,
  );
  const stateCounts = observations.reduce((counts, asset) => {
    const status = evidenceDecisionState(pattern, asset).status;
    counts[status] = (counts[status] ?? 0) + 1;
    return counts;
  }, {});
  return h(
    'fieldset',
    { class: 'pattern-variant-decision' },
    h('legend', {
      text:
        `${relationship.rawName} · ${observations.length} runtime observation` +
        `${observations.length === 1 ? '' : 's'}`,
    }),
    h('p', {
      class: 'muted compact',
      text:
        Object.entries(stateCounts)
          .map(
            ([status, count]) =>
              `${EVIDENCE_STATUS_LABELS[status] ?? status}: ${count}`,
          )
          .join(' · ') || 'No current runtime observation.',
    }),
    h('label', {
      for: `variant-disposition-${relationship.patternId}`,
      text: 'Default for this implementation variant',
    }),
    h(
      'select',
      {
        id: `variant-disposition-${relationship.patternId}`,
        value,
        'data-focus-key':
          `variant-disposition:${relationship.patternId}`,
        onchange: (event) =>
          editVariantEvidenceDecision(
            pattern,
            relationship.patternId,
            'disposition',
            event.currentTarget.value,
          ),
      },
      evidenceDispositionOptions('variant', patternDecisionNoun(pattern)),
    ),
    value !== 'inherited'
      ? [
          h('label', {
            for: `variant-rationale-${relationship.patternId}`,
            text:
              value === 'correct'
                ? 'Owner note (optional)'
                : 'Owner rationale (required)',
          }),
          h('textarea', {
            id: `variant-rationale-${relationship.patternId}`,
            rows: '2',
            value: decision?.rationale ?? '',
            'data-focus-key':
              `variant-rationale:${relationship.patternId}`,
            onchange: (event) =>
              editVariantEvidenceDecision(
                pattern,
                relationship.patternId,
                'rationale',
                event.currentTarget.value,
              ),
          }),
          value === 'misclassified'
            ? [
                h('label', {
                  for:
                    `variant-target-${relationship.patternId}`,
                  text: 'Corrected semantic target (optional)',
                }),
                h(
                  'select',
                  {
                    id:
                      `variant-target-${relationship.patternId}`,
                    value:
                      decision?.correctedSemanticPatternId ?? '',
                    'data-focus-key':
                      `variant-target:${relationship.patternId}`,
                    onchange: (event) =>
                      editVariantEvidenceDecision(
                        pattern,
                        relationship.patternId,
                        'correctedSemanticPatternId',
                        event.currentTarget.value,
                      ),
                  },
                  correctedSemanticTargetOptions(
                    pattern,
                    decision?.correctedSemanticPatternId,
                  ),
                ),
              ]
            : null,
        ]
      : null,
  );
}

function semanticImplementationVariants(pattern) {
  const all = effectivePatterns();
  const implementationTypes = [
    ...new Set(
      [
        ...pattern.implementationVariants.map(({ rawName }) =>
          rawName.split(':')[0],
        ),
        ...contextAssets(pattern).map(
          (asset) => asset.source?.runtime?.component,
        ),
      ].filter(Boolean),
    ),
  ];
  return h(
    'details',
    { class: 'pattern-implementation-variants' },
    h('summary', {
      text:
        `Implementation variants/matchers · ` +
        `${pattern.implementationVariants.length}`,
    }),
    h('p', {
      class: 'muted',
      text:
        'These stable source-discovered implementation variants are linked beneath this semantic family. Their evidence defaults and observation exceptions review classification evidence; they do not prohibit product usage or activate policy.',
    }),
    h('p', {
      class: 'pattern-implementation-types',
      text:
        `Implementation types in this family: ${implementationTypes.join(', ')}.`,
    }),
    h(
      'div',
      { class: 'pattern-evidence-bulk-actions' },
      h('button', {
        type: 'button',
        class: 'secondary',
        text: 'Mark all current variants correct',
        'data-focus-key': `variants-correct:${pattern.id}`,
        onclick: () => markAllImplementationVariantsCorrect(pattern),
      }),
      h('span', {
        class: 'muted compact',
        text:
          'Use observation overrides only for exceptions. Future new or changed observations still reopen review.',
      }),
    ),
    ...pattern.implementationVariants.map((relationship) => {
      const variant = all.find(
        ({ id }) => id === relationship.patternId,
      );
      return h(
        'details',
        { class: 'pattern-variant-evidence' },
        h('summary', {
          text:
            `${relationship.rawName} · ${relationship.proposedDisposition} · ` +
            `${relationship.membershipCount} matcher membership` +
            `${relationship.membershipCount === 1 ? '' : 's'}`,
        }),
        variantEvidenceDecisionEditor(pattern, relationship),
        h('p', { text: relationship.visualDifference }),
        h('p', { text: relationship.recommendation }),
        h('p', {
          class: 'muted',
          text:
            `${relationship.classifiedMemberships} classified · ` +
            `${relationship.unresolvedMemberships} unresolved`,
        }),
        h('pre', {
          tabindex: '0',
          'aria-label': 'Implementation matcher and provenance',
          text: JSON.stringify(
            {
              stableId: relationship.patternId,
              rawName: relationship.rawName,
              matcher: variant?.matcher ?? null,
              occurrenceCount: variant?.usages.count ?? 0,
              sourceExamples: variant?.usages.examples ?? [],
              semanticEvidence: variant?.semanticEvidence ?? null,
              provenance: variant?.provenance ?? null,
            },
            null,
            2,
          ),
        }),
      );
    }),
  );
}

function canonicalRoleGuidance(canonical) {
  if (!Array.isArray(canonical.roles) || canonical.roles.length === 0) {
    return null;
  }
  return h(
    'div',
    { class: 'pattern-role-grid' },
    ...canonical.roles.map((role) =>
      h(
        'section',
        { class: 'pattern-role-card' },
        h('h5', { text: role.label }),
        h('p', { text: role.exampleLabel }),
        h('p', { class: 'muted', text: role.guidance }),
        h('p', {
          class: 'muted compact',
          text: JSON.stringify(role.props),
        }),
      ),
    ),
  );
}

function literalRedEvidence(pattern) {
  const evidence = pattern.sourceEvidence?.literalRedOccurrences;
  if (!evidence) return null;
  return h(
    'section',
    { class: 'callout warn pattern-red-evidence' },
    h('h4', { text: 'Literal red source evidence' }),
    h('p', {
      text:
        `${evidence.uniqueUnresolvedRedOccurrences} unresolved red occurrence` +
        `${evidence.uniqueUnresolvedRedOccurrences === 1 ? '' : 's'} of ` +
        `${evidence.uniqueLiteralRedOccurrences} unique literal-red source occurrences. ` +
        `${evidence.classifiedDestructiveMemberships} membership` +
        `${evidence.classifiedDestructiveMemberships === 1 ? '' : 's'} ` +
        'have both red treatment and explicit destructive action wording.',
    }),
    h('p', {
      class: 'muted',
      text: Object.entries(evidence.byComponent ?? {})
        .map(
          ([component, counts]) =>
            `${component}: ${counts.uniqueLiteralRedOccurrences} literal red, ` +
            `${counts.uniqueUnresolvedRedOccurrences} unresolved`,
        )
        .join(' · '),
    }),
    h('p', { class: 'muted', text: evidence.warning }),
    evidence.examples.length
      ? h(
          'ul',
          {},
          evidence.examples.map((example) =>
            h(
              'li',
              {},
              h('strong', {
                text: `${example.file}:${example.line}:${example.column}`,
              }),
              example.sourceText.length
                ? ` — ${example.sourceText.join(' · ')}`
                : ' — no literal action wording discovered',
              h('span', {
                class: 'muted',
                text: ` — ${example.reason}`,
              }),
            ),
          ),
        )
      : h('p', { class: 'muted', text: 'No unresolved red examples.' }),
  );
}

function patternApprovalEvidenceSummary(pattern) {
  if (
    pattern.status !== 'approved' ||
    !session.patternReview.evidenceReviews?.[pattern.id]
  ) {
    return null;
  }
  const states = elementEvidenceAssets(pattern).map((asset) =>
    evidenceDecisionState(pattern, asset),
  );
  const defaulted = states.filter(({ status, source, flagged }) =>
    status === 'correct' && source === 'semantic-family' && !flagged).length;
  return h('p', {
    class: 'muted compact',
    text: defaulted
      ? `An explicit evidence default accepts ${defaulted} current sighting${defaulted === 1 ? '' : 's'}. Individual decisions and variant defaults take precedence.`
      : 'The pattern decision does not accept sightings. Only separately reviewed evidence is accepted.',
  });
}

function patternEvidenceIssueSummary(pattern) {
  const issues = evidenceDecisionValidation(pattern);
  if (!issues.length) return null;
  return h(
    'section',
    {
      class: 'callout warn pattern-evidence-issues',
      role: 'alert',
      'aria-label': `Evidence review issues for ${patternPrimaryName(pattern)}`,
    },
    h('strong', {
      text:
        `${issues.length} evidence review issue` +
        `${issues.length === 1 ? '' : 's'} must be resolved before saving` +
        `${pattern.status === 'approved' ? ' this approval' : ' this review'}.`,
    }),
    h(
      'ul',
      {},
      issues.map((issue) =>
        h('li', {},
          h('span', { text: `${issue.count} ${issue.summary}. ${issue.remediation} ` }),
          h('button', {
            type: 'button',
            class: 'link',
            text: 'Jump to evidence issue',
            onclick: () => focusPatternReviewIssue(issue),
          }),
        ),
      ),
    ),
  );
}

function semanticDecisionScope(pattern) {
  const familyLabel = concreteFamilyLabels[pattern.patternFamily];
  const implementationTypes = [
    ...new Set(
      pattern.implementationVariants.map(({ rawName }) =>
        rawName.split(':')[0],
      ),
    ),
  ];
  return pattern.id === 'ui-pattern.semantic.secondary-action'
    ? 'This decision concerns when to use a supporting action. A neutral bordered implementation can also be used for other behaviors.'
    : pattern.id === 'ui-pattern.semantic.inline-layout'
    ? 'This decision covers only the arrangement, not the purpose, behavior, or approval of controls inside the wrapper.'
    : pattern.reviewPresentation?.scope ??
      (patternDecisionNoun(pattern) === 'pattern'
        ? `This decision applies only to this concrete ${familyLabel ? `${familyLabel} ` : ''}pattern and its qualified observations.`
        : `This semantic-family decision covers ${implementationTypes.join(', ') || 'direct runtime observations without a mapped static variant'}.`);
}

function semanticCandidateDetail(pattern) {
  const canonical = pattern.canonicalImplementation;
  const secondaryTreatment = pattern.id === 'ui-pattern.semantic.secondary-action';
  const proofs = elementEvidenceAssets(pattern);
  const diagnostics = contextDiagnosticAssets(pattern);
  const quietDiagnosticCount = pattern.id === quietButtonPatternId
    ? contextAssets(pattern).length - proofs.length - diagnostics.length
    : 0;
  const retired = activeProofRetirements(pattern);
  const gaps = missingPreviousProof(pattern, new Set(proofs.map(({ id }) => id)));
  const evidenceStates = proofs.map((asset) =>
    evidenceDecisionState(pattern, asset),
  );
  const excluded = evidenceStates.filter(
    ({ status }) => status === 'misclassified',
  ).length;
  const unresolved = evidenceStates.filter(
    ({ status, flagged, source }) =>
      (flagged && !(status === 'correct' && source === 'observation')) ||
      [
        'unreviewed',
        'not-enough-evidence',
        'new',
        'conflict',
      ].includes(status),
  ).length;
  return [
    patternVisualGallery(pattern),
    h(
      'div',
      { class: 'pattern-evidence-tools' },
      h('p', {
        class: 'muted compact',
        text:
          `${proofs.length - excluded - unresolved} ${secondaryTreatment
            ? 'included paint-attested records (not usage proof)' : 'included valid element proof'} · ` +
          `${excluded} owner-excluded element evidence · ` +
          `${diagnostics.length} context-only diagnostic${diagnostics.length === 1 ? '' : 's'} · ` +
          (quietDiagnosticCount ? `${quietDiagnosticCount} painted Quiet association diagnostics · ` : '') +
          `${unresolved} unresolved or flagged current element evidence · ` +
          `${retired.length} retired historical captures · ${gaps.length} historical coverage gaps.`,
      }),
      patternApprovalEvidenceSummary(pattern),
      retiredProofDetails(pattern, retired),
      patternDisclosure(
        `advanced-evidence:${pattern.id}`,
        `Advanced ${patternDecisionNoun(pattern)} evidence defaults and exceptions`,
        h('p', {
          class: 'muted compact',
          text:
            `Use these controls for a whole ${patternDecisionNoun(pattern)}. An implementation default classifies one stable component variant; an observation override classifies only one runtime element.`,
        }),
        familyEvidenceDefaultEditor(pattern),
      ),
      missingVariantEvidenceDecisions(pattern),
    ),
    patternDisclosure(`implementation:${pattern.id}`, 'Proposed implementation and requirements',
    h(
      'section',
      { class: 'pattern-canonical callout info' },
      h('h4', { text: 'Proposed canonical implementation' }),
      h('p', { text: patternImplementationSummary(pattern) }),
      h('p', {
        class: 'muted',
        text: JSON.stringify(canonical.props),
      }),
      canonicalRoleGuidance(canonical),
      h('p', {
        text:
          (pattern.id === quietButtonPatternId
            ? `${pattern.sourceEvidence.classifiedMemberships} recorded source associations (not qualified usage) of `
            : `${pattern.sourceEvidence.classifiedMemberships} classified of `) +
          `${pattern.sourceEvidence.rawMatcherMemberships} related raw matcher memberships`,
      }),
    ),
    h(
      'div',
      { class: 'pattern-guidance-grid' },
      textList('Density modifiers', pattern.densityModifiers),
      textList('Supported states', pattern.supportedStates),
    ),
    textList(
      'Accessibility requirements',
      pattern.accessibilityRequirements,
    ),
    h(
      'section',
      { class: 'pattern-migration' },
      h('h4', { text: 'Migration proposal' }),
      h('p', {
        text:
          `Order ${pattern.migrationRecommendation.order} · ` +
          pattern.migrationRecommendation.proposal,
      }),
      h('p', {
        class: 'muted',
        text:
          `Confidence ${pattern.confidence.level}: ` +
          pattern.confidence.rationale,
      }),
    ),
    ),
    pattern.sourceEvidence?.literalRedOccurrences
      ? patternDisclosure(`literal-red:${pattern.id}`, 'Literal red source evidence', literalRedEvidence(pattern))
      : null,
    semanticImplementationVariants(pattern),
  ];
}

function supersededSemanticDetail(pattern) {
  const all = effectivePatterns();
  const replacements = pattern.supersededBy
    .map((id) => all.find((candidate) => candidate.id === id))
    .filter(Boolean);
  const { decisions, evidenceReviews } = session.data.patterns.review;
  const savedDecision = decisions[pattern.id];
  const earlierFamilyReview = Array.isArray(pattern.unclassifiedFamilyEvidence);
  const savedEvidence = evidenceReviews?.[pattern.id];
  return [
    h(
      'section',
      {
        class: 'pattern-superseded',
        'aria-labelledby': 'pattern-superseded-title',
      },
      h('h4', {
        id: 'pattern-superseded-title',
        text: earlierFamilyReview ? 'Earlier combined review · read-only history' : 'Superseded pattern · read-only history',
      }),
      h('p', { text: pattern.supersessionReason }),
      savedDecision
        ? h('p', {
            text:
              `The saved ${PATTERN_STATUS_LABELS[savedDecision.status]} decision remains preserved on this stable legacy ID. ` +
              'It is not inherited by any replacement.',
          })
        : h('p', {
            text:
              'No decision was saved for this pattern. Each successor has its own review.',
          }),
      h(
        'ul',
        {},
        replacements.map((replacement) =>
          h(
            'li',
            {},
            patternReviewLink(replacement.id, patternPrimaryName(replacement)),
            h('span', { class: 'muted', text: decisions[replacement.id]
              ? ` · Saved decision: ${PATTERN_STATUS_LABELS[decisions[replacement.id].status]}`
              : ' · No saved decision' }),
          ),
        ),
      ),
      h('p', {
        class: 'muted compact',
        text: 'No action is needed on this historical record.',
      }),
      savedDecision || savedEvidence
        ? h('details', {},
          h('summary', { text: 'Saved decisions, notes, and evidence provenance' }),
          h('pre', {
            tabindex: '0',
            text: JSON.stringify({ decision: savedDecision, evidenceReview: savedEvidence }, null, 2),
          }),
        )
        : null,
    ),
    earlierFamilyReview ? null : patternVisualGallery(pattern),
  ];
}

function implementationEvidenceDetail(pattern) {
  return [
    h('p', {
      class: 'callout info',
      text:
        'Read-only unmatched implementation evidence. It is separate because no semantic approvable pattern currently links this raw matcher. Review and Save decisions apply to semantic catalog patterns, not this evidence record.',
    }),
    pattern.legacyDecision
      ? h('p', {
          class: 'callout warn',
          text:
            `Preserved legacy decision: ${PATTERN_STATUS_LABELS[pattern.legacyDecision.status]}. ` +
            'It remains available for raw-ID compatibility but does not decide any semantic pattern.',
        })
      : null,
    patternVisualGallery(pattern),
    h(
      'details',
      { class: 'pattern-provenance' },
      h('summary', {
        text: `Raw matcher, stable ID, and provenance · ${pattern.usages.count}`,
      }),
      h('pre', {
        tabindex: '0',
        'aria-label': 'Raw implementation matcher and provenance',
        text: JSON.stringify(
          {
            stableId: pattern.id,
            rawName: pattern.name,
            matcher: pattern.matcher,
            semanticEvidence: pattern.semanticEvidence,
            provenance: pattern.provenance,
          },
          null,
          2,
        ),
      }),
    ),
  ];
}

function patternUseCaseRelevanceDetail(pattern) {
  const relevance = pattern.useCaseRelevance;
  const supportingSeen =
    isSemanticPattern(pattern) ? relevance.supportingSeen ?? 0 : 0;
  const supportingNote = supportingSeen
    ? h('p', {
        class: 'muted',
        text:
          `${supportingSeen} linked implementation variant` +
          `${supportingSeen === 1 ? ' was' : 's were'} also observed at runtime. ` +
          'Those raw records remain supporting evidence and do not increase the semantic pattern count.',
      })
    : null;
  if (relevance.status === 'unavailable') {
    return h(
      'section',
      {
        class: 'callout info',
        'aria-labelledby': 'pattern-use-case-relevance-title',
      },
      h('h4', {
        id: 'pattern-use-case-relevance-title',
        text: 'Approved-use-case runtime relevance',
      }),
      h('p', { text: relevance.reason }),
      h('p', {
        class: 'muted',
        text:
          'Static source matcher membership is still shown separately and does not establish runtime use-case relevance.',
      }),
    );
  }
  if (relevance.status === 'not-seen') {
    return h(
      'section',
      {
        class: 'callout info',
        'aria-labelledby': 'pattern-use-case-relevance-title',
      },
      h('h4', {
        id: 'pattern-use-case-relevance-title',
        text: 'Not seen in approved-use-case journeys',
      }),
      h('p', {
        text:
          relevance.reason ??
          'No supplied successful Browser journey for an approved use case classified this pattern in runtime context. This does not mean the pattern is absent from the product.',
      }),
      supportingNote,
    );
  }
  return h(
    'section',
    {
      class: 'callout ok',
      'aria-labelledby': 'pattern-use-case-relevance-title',
    },
    h('h4', {
      id: 'pattern-use-case-relevance-title',
      text: 'Seen in approved use cases',
    }),
    h(
      'ul',
      {},
      relevance.observations.slice(0, 20).map((observation) =>
        h(
          'li',
          {},
          h('strong', { text: observation.useCaseTitle }),
          ` · Browser journey ${observation.journeyId}`,
          observation.variantId ? ` · ${observation.variantId}` : '',
          observation.route ? ` · ${observation.route}` : '',
          observation.checkpoint
            ? ` · checkpoint ${observation.checkpoint}`
            : '',
        ),
      ),
    ),
    relevance.observations.length > 20
      ? h('p', {
          class: 'muted compact',
          text:
            `Showing 20 of ${relevance.observations.length} runtime relevance records. ` +
            'Use the evidence filters below to inspect the full set without rendering every crop.',
        })
      : null,
    supportingNote,
  );
}

function utilityEvidenceReview(pattern) {
  if (pattern.id !== 'ui-pattern.semantic.inline-utility-icon-action') return null;
  const assets = contextAssets(pattern);
  return assets.length || pattern.excludedPickerReferenceCount ? assets : null;
}

function patternReviewLink(id, text) {
  return h('button', {
    type: 'button', class: 'link', text,
    onclick: () => {
      selectPattern(id, { focus: true });
    },
  });
}

function referenceDisclosure(pattern, kind, label, content) {
  const key = `utility:${kind}:${pattern.id}`;
  const open = session.patternContextDiagnosticsOpen.has(key);
  return h('details', {
    class: 'pattern-visual-group',
    open,
    ontoggle: (event) => {
      const nextOpen = event.currentTarget.hasAttribute('open');
      if (nextOpen === open) return;
      if (nextOpen) session.patternContextDiagnosticsOpen.add(key);
      else session.patternContextDiagnosticsOpen.delete(key);
      renderUiPatterns();
    },
  }, h('summary', { 'data-focus-key': key, text: label }), open ? content() : null);
}

function referenceFigure(asset, pattern) {
  const display = asset.utilityCaptureProof ? { ...asset, reviewProof: asset.utilityCaptureProof } : asset;
  return [
    contextEvidenceMode(display) === 'element-observation' && reviewElementCrop(display).contextual
      ? h('p', { class: 'muted compact', text: 'One control, two views: magnified target and surrounding context.' }) : null,
    visualFigure(display, pattern, { supporting: true }),
  ];
}

function selectPickerSupportingEvidence(pattern) {
  const references = pattern.selectPickerReferences;
  if (!references?.length) return null;
  return referenceDisclosure(pattern, 'picker', `Related reference · Select picker (${references.length}) · No action needed`, () => [
    h('p', { text: 'The trigger belongs to this Select field. It was captured closed; the archive does not show the list opening or a selection. This reference does not count as proof or extend this pattern’s approval.' }),
    h('div', { class: 'pattern-visual-thumbnails' }, references.map(({ asset, historicalDisposition }) =>
      h('div', { 'data-utility-evidence-id': asset.id },
        referenceFigure(asset, pattern),
        historicalDisposition ? h('p', { class: 'muted compact',
          text: `Original evidence disposition: ${EVIDENCE_STATUS_LABELS[historicalDisposition.disposition]}.${historicalDisposition.rationale ? ` ${historicalDisposition.rationale}` : ''}` }) : null))),
  ]);
}

function utilityEvidenceDetail(pattern, assets) {
  const history = session.patternReview?.evidenceReviews?.[pattern.id];
  const decision = session.patternReview?.decisions?.[pattern.id];
  const utilities = [], resets = [], unresolved = [];
  for (const asset of assets) {
    const state = evidenceDecisionState(pattern, asset.utilityCaptureProof
      ? { ...asset, reviewProof: asset.utilityCaptureProof } : asset);
    const role = asset.reviewUtilityRole?.kind;
    const blocked = state.flagged ||
      ['conflict', 'misclassified', 'not-enough-evidence'].includes(state.status);
    const group = blocked ? unresolved :
      role === 'utility-dialog-trigger' ? utilities :
      role === 'chat-reset' ? resets : unresolved;
    group.push({ asset, state, blocked });
  }
  const patterns = effectivePatterns();
  const fieldHelp = patterns.find(({ id, visualEvidence }) =>
    id === 'ui-pattern.semantic.field-help-trigger' && visualEvidence?.assets.length);
  const count = (rows) => `${rows.length} ${rows.length === 1 ? 'sighting' : 'sightings'}`;
  const names = (rows) => {
    const tally = new Map();
    for (const { asset } of rows) {
      const name = runtimeAccessibleText(asset) ?? 'Unlabelled control';
      tally.set(name, (tally.get(name) ?? 0) + 1);
    }
    return [...tally].map(([name, total]) => `${name} (${total})`).join(', ');
  };
  const figures = (rows) => h('div', { class: 'pattern-visual-thumbnails' }, rows.map(({ asset, state, blocked }) => {
    const saved = state.decision && history?.snapshot?.[asset.id];
    return h('div', { 'data-utility-evidence-id': asset.id },
      referenceFigure(asset, pattern),
      blocked && !saved ? h('p', { class: 'muted compact',
        text: `Evidence status: ${EVIDENCE_STATUS_LABELS[state.flagged ? 'flagged' : state.status]}.` }) : null,
      saved ? h('p', { class: 'muted compact',
        text: `Saved evidence disposition: ${EVIDENCE_STATUS_LABELS[state.status]}.${state.decision.rationale ? ` ${state.decision.rationale}` : ''}` }) : null);
  }));
  return [
    h('section', { class: 'pattern-utility-review' },
      h('p', { text: 'This evidence view does not change the pattern decision.' }),
      fieldHelp ? patternReviewLink(fieldHelp.id, 'View separate Field help button pattern') : null),
    history || decision ? h('details', {},
      h('summary', { text: 'Saved decisions, notes, and evidence provenance · read-only' }),
      h('pre', { tabindex: '0', text: JSON.stringify({ decision, evidenceReview: history }, null, 2) })) : null,
    unresolved.length ? h('section', { class: 'pattern-visual-group', 'aria-labelledby': 'utility-evidence-unresolved' },
      h('h4', { id: 'utility-evidence-unresolved', text: `Unresolved evidence · ${count(unresolved)}` }),
      h('p', { class: 'muted', text: 'These captures have unverified purpose or a recorded evidence issue. They are not reference examples.' }),
      figures(unresolved)) : null,
    utilities.length ? referenceDisclosure(pattern, 'reference', `Reference evidence · ${count(utilities)} · No action needed`, () => [
      h('p', { text: 'Optional comparison only. The captures show the controls closed, not what happens when they open.' }),
      h('section', { class: 'pattern-visual-group' },
        h('h4', { text: `Closed utility triggers · ${count(utilities)}` }),
        h('p', { class: 'muted', text: names(utilities) }),
        figures(utilities)),
    ]) : null,
    resets.length ? h('section', { class: 'pattern-visual-group' },
      h('h4', { text: 'Design note · Clear chat' }),
      h('p', { class: 'muted',
        text: 'The captures identify the reset control but do not show a reset or confirmation. Whether an icon alone is appropriate is not decided here; no action is needed on this card.' }),
      referenceDisclosure(pattern, 'reset', `View Clear chat captures · ${count(resets)}`, () => figures(resets))) : null,
    visualLightbox(pattern),
  ];
}

const primitiveReferenceGuidance = {
  'inline-arrangement': {
    description: 'Flex and Group arrange content inline or in rows. Captures can show spacing and visible grouping, but do not establish navigation, utility, row-action or state-control behavior.',
    related: [
      ['switch-toggle', 'Switch or toggle'],
      ['dense-row-icon-action', 'Row action button'],
      ['inline-utility-icon-action', 'Inline utility button'],
    ],
  },
  'vertical-arrangement': {
    description: 'Stack arranges content vertically, from radio options to an entire editor. Its geometry does not establish a single-choice control or the behavior of an editor.',
    related: [['radio-choice-group', 'Radio single-choice group']],
  },
  'surface-shell': {
    description: 'Paper, Box, and Card are surfaces or shells. A device summary and a modal can share that implementation without sharing a purpose. The shell alone does not establish modality or a device summary pattern.',
    related: [['dialog-overlay', 'Dialog and drawer overlay']],
  },
  'text-component': {
    description: 'Formerly “Text treatment.” These sightings share the same Text component, but prose, metadata, numbers, links, and IDs do different jobs. A shared component or size does not establish a typography rule.',
    related: [],
  },
};

function primitiveReferenceDetail(pattern) {
  const guidance = primitiveReferenceGuidance[pattern.primitiveReference];
  const assets = contextAssets(pattern);
  const bounded = assets.filter((asset) => contextEvidenceMode(asset) === 'element-observation');
  const context = assets.filter((asset) => contextEvidenceMode(asset) !== 'element-observation');
  const { decisions, evidenceReviews } = session.data.patterns.review;
  const history = {
    decision: decisions[pattern.id],
    evidenceReview: evidenceReviews?.[pattern.id],
  };
  const referenceGroup = (items, kind, label, limitKey) => items.length
    ? referenceDisclosure(pattern, kind, `${label} (${items.length.toLocaleString()})`, () => [
        h('div', { class: 'pattern-visual-thumbnails' }, items.slice(0, session[limitKey]).map((asset) =>
          h('div', { 'data-primitive-evidence-id': asset.id }, referenceFigure(asset, pattern)))),
        items.length > session[limitKey] ? h('button', {
          type: 'button', text: `Show 20 more ${label.toLowerCase()}`,
          'data-focus-key': `more:${kind}:${pattern.id}`,
          onclick: () => { session[limitKey] += 20; renderUiPatterns(); },
        }) : null,
      ])
    : null;
  const declared = new Set(session.data.patterns.candidate.patterns.map(({ id }) => id));
  const related = guidance.related.map(([key, title]) => [`ui-pattern.semantic.${key}`, title])
    .filter(([id]) => declared.has(id));
  return [
    h('section', { class: 'pattern-evidence-scope', 'aria-label': 'Implementation reference scope' },
      h('p', { class: 'muted compact', text: `${bounded.length.toLocaleString()} bounded implementation sightings · ${context.length.toLocaleString()} context-only records` })),
    related.length ? h('section', { 'aria-label': 'Separate pattern reviews' },
      h('p', { text: 'Review these purposes separately. The implementation reference does not add evidence to them.' }),
      h('ul', {}, related.map(([id, title]) => h('li', {}, patternReviewLink(id, title))))) : null,
    referenceGroup(bounded, 'primitive-bounded', 'Bounded implementation sightings', 'patternEvidenceVisibleLimit'),
    referenceGroup(context, 'primitive-context', 'Context and unresolved captures', 'patternContextDiagnosticVisibleLimit'),
    pattern.implementationVariants.length ? h('details', {},
      h('summary', { text: `Raw implementation matchers (${pattern.implementationVariants.length})` }),
      h('ul', {}, pattern.implementationVariants.map(({ patternId, rawName }) =>
        h('li', {}, patternReviewLink(patternId, rawName))))) : null,
    (history.decision || history.evidenceReview) ? h('details', {},
      h('summary', { text: 'Original saved decision and evidence notes (read-only history)' }),
      h('p', { text: 'The original decision is preserved. It does not apply to a separate pattern or count toward current approval or scoring.' }),
      h('pre', { text: JSON.stringify(history, null, 2) })) : null,
    visualLightbox(pattern),
  ];
}

function patternApprovalReadiness(pattern) {
  const issues = patternEvidenceIssueSummary(pattern);
  if (issues) return issues;
  if (secondaryIntentOnly(pattern) || secondaryTreatmentNeedsContext(pattern)) return null;
  const proofs = elementEvidenceAssets(pattern);
  const missing = missingPreviousProof(pattern, new Set(proofs.map(({ id }) => id))).length;
  if (!proofs.length) return h('p', { class: 'callout warn compact' },
    'Approval needs visible, paint-attested element evidence. You can still save a Candidate decision. ',
    patternJump(`pattern-element-evidence-gap-${pattern.id}`, 'See what is missing'));
  if (missing) return h('p', { class: 'callout warn compact' },
    `${missing} historical evidence gap${missing === 1 ? ' needs' : 's need'} reconciliation before approval. `,
    h('button', { type: 'button', class: 'link', text: 'Review historical coverage',
      onclick: () => focusPatternReviewIssue({
        patternId: pattern.id, showMissing: true, focusId: `pattern-historical-gaps-${pattern.id}`,
      }),
    }));
  return null;
}

function patternSaveArea({ editable = false } = {}) {
  return h('div', {
    class: 'pattern-save-area',
    'data-read-only': editable ? null : 'true',
  }, h('div', { id: 'pattern-save-slot' }), h('div', { id: 'pattern-feedback-slot' }));
}

function secondaryButtonReviewLanding(pattern) {
  const examples = elementEvidenceAssets(pattern).filter(({ reviewVariant }) =>
    reviewVariant?.key === 'secondary-surface-action');
  const otherCount = elementEvidenceAssets(pattern).length - examples.length;
  const unresolved = pattern.sourceEvidence?.unresolvedRelatedMemberships ?? 0;
  return h('section', { class: 'pattern-evidence-scope', 'aria-labelledby': 'secondary-review-question' },
    h('h4', { id: 'secondary-review-question',
      text: examples.length ? 'Is this Console sighting a supporting action?' : 'No supporting-action examples identified' }),
    examples.length ? h('p', { text: 'Optional: review an example in its task. Accepting it adds one observation decision to your draft, without approving the pattern or other examples.' }) : null,
    examples.length ? h('ul', {}, examples.map((asset) =>
      h('li', {}, h('button', { type: 'button', class: 'link',
        text: `${runtimeAccessibleText(asset) || 'Button'} · ${asset.source.useCaseId.replaceAll('-', ' ')}`,
        onclick: () => focusPatternReviewIssue({
          patternId: pattern.id, revealObservationId: asset.id, focusId: `visual-open-${asset.id}`,
        }),
      })))) : null,
    examples.length ? h('p', { class: 'muted compact', text: 'These captures place the button beside another task action. Open the full screenshot for context; a crop does not show what clicking the button does.' }) : null,
    pattern.visualEvidence?.assets.some(({ kind }) => kind === 'specimen')
      ? patternJump('pattern-specimen-title', 'See the neutral bordered style reference') : null,
    otherCount || unresolved ? h('p', { class: 'muted compact',
      text: [
        otherCount ? `${otherCount.toLocaleString()} other sightings show a shared style; browse them by captured context if useful.` : '',
        unresolved ? `${unresolved.toLocaleString()} source matches still need classification. That is separate from the examples and is not a checklist for you.` : '',
      ].filter(Boolean).join(' '),
    }) : null,
    otherCount ? patternJump('pattern-evidence-title', 'Browse grouped evidence') : null,
  );
}

// This describes work the current UI can actually support. It does not change
// the saved decision, approval validation, or any Audit result.
function patternReviewPresentation(pattern) {
  if (isSupersededPattern(pattern)) return { label: 'Superseded · history', readOnly: true };
  if (pattern.primitiveReference) return { label: 'Implementation reference', readOnly: true };
  const utilityEvidence = utilityEvidenceReview(pattern);
  if (utilityEvidence || pattern.patternType === 'implementation-variant') {
    return { label: 'Read-only evidence', readOnly: true, utilityEvidence };
  }

  const { id, status } = pattern;
  const savedReview = session.data.patterns.review;
  const saved = savedReview.decisions[id];
  const entry = session.patternReview.evidenceReviews?.[id];
  const optionalSecondary = secondaryTreatmentNeedsContext(pattern);
  const intentOnly = secondaryIntentOnly(pattern, entry);
  const draft = session.patternDirty && (
    JSON.stringify(session.patternReview.decisions[id]) !== JSON.stringify(saved) ||
    JSON.stringify(entry) !== JSON.stringify(savedReview.evidenceReviews?.[id])
  );
  const result = {
    label: status === 'approved' && !saved ? 'Approval not saved' : PATTERN_STATUS_LABELS[status],
    note: draft ? (saved ? `Saved decision: ${PATTERN_STATUS_LABELS[saved.status]} · Unsaved changes`
      : 'Unsaved changes') : null,
  };
  const evidence = isSemanticPattern(pattern) && ['candidate', 'approved'].includes(status)
    ? elementEvidenceAssets(pattern).map((asset) => ({ asset, ...evidenceDecisionState(pattern, asset) }))
    : null;
  const usable = evidence?.filter(({ asset, status, flagged, source }) =>
    !session.patternVisualFailures.has(asset.id) &&
    (!flagged || (status === 'correct' && source === 'observation')) &&
    !['not-enough-evidence', 'misclassified'].includes(status));
  const approvalIssues = status === 'approved' && evidence ? evidenceDecisionValidation(pattern) : [];
  const draftIssues = draft && isSemanticPattern(pattern)
    ? status === 'approved' ? approvalIssues : evidenceDecisionValidation(pattern) : [];
  const rationaleIssue = draftIssues.find(({ focusKey }) =>
    focusKey?.startsWith('family-evidence-rationale:') ||
    pattern.implementationVariants?.some(({ patternId }) => focusKey === `variant-rationale:${patternId}`) ||
    evidence?.some(({ asset }) => focusKey === `evidence-rationale:${asset.id}`));
  const technical = evidence && (!usable.length || evidence.some(({ asset, status, flagged, source }) =>
    session.patternVisualFailures.has(asset.id) || status === 'not-enough-evidence' ||
    (flagged && !(status === 'correct' && source === 'observation'))));
  const changedEvidence = status === 'approved' && usable?.find(({ status }) =>
    status === 'conflict' || (!intentOnly && ['new', 'unreviewed'].includes(status)));
  const needsCoverageCheck = status === 'approved' && usable?.length &&
    missingPreviousProof(pattern, new Set(evidence.map(({ asset }) => asset.id))).length;
  const missingVariant = status === 'approved' && usable?.length &&
    Object.keys(entry?.variantDefaults ?? {}).some((id) =>
      !pattern.implementationVariants.some(({ patternId }) => patternId === id));
  const focus = { patternId: id };
  if (rationaleIssue) {
    result.task = {
      label: 'Add rationale',
      text: rationaleIssue.remediation,
      button: 'Open rationale',
      focus: rationaleIssue,
    };
  } else if (changedEvidence) {
    result.task = {
      label: 'Review evidence',
      text: 'Inspect the new or changed observation and record its disposition.',
      button: 'Open observation',
      focus: { ...focus, revealObservationId: changedEvidence.asset.id,
        focusKey: `evidence-review:${changedEvidence.asset.id}` },
    };
  } else if (needsCoverageCheck || missingVariant) {
    result.task = {
      label: 'Check prior coverage',
      text: 'Inspect the missing evidence and acknowledge it only if it was intentionally removed.',
      button: 'Open historical coverage',
      focus: { ...focus, showMissing: Boolean(needsCoverageCheck),
        focusId: needsCoverageCheck ? `pattern-historical-gaps-${id}` : `pattern-missing-variants-${id}` },
    };
  } else if (status === 'candidate' && !optionalSecondary && (!evidence || usable.length)) {
    result.task = {
      label: 'Choose decision',
      text: 'Review the evidence, then choose and save a pattern decision.',
      button: 'Open decision',
      focus: { ...focus, focusId: 'pattern-decision-title' },
    };
  } else if (draft && !technical && !draftIssues.length) {
    result.task = {
      label: 'Save review',
      text: 'Save the draft changes to this pattern.',
      button: 'Go to Save',
      focus: { ...focus, focusId: 'save' },
    };
  }
  if (technical || approvalIssues.some(({ focusId }) => focusId === `pattern-element-evidence-gap-${id}`) ||
    (approvalIssues.length && !result.task)) {
    result.detail = 'Evidence needs capture or verification. A pattern decision does not repair it.';
    if (!result.task) result.label = 'Evidence incomplete';
  }
  const undecided = evidence?.some(({ status }) => ['new', 'unreviewed'].includes(status));
  if (status === 'approved' && intentOnly && undecided && !draft && !result.task && !result.detail) {
    result.label = 'Approved pattern intent · sightings separate';
  } else if (status === 'approved' && saved?.status === 'approved' && !draft && !result.task && !result.detail) {
    result.approved = true;
  } else if (saved?.status === 'approved' && !result.note) {
    result.note = 'Saved decision: Approved';
  }
  return result;
}

function patternReviewStatus(presentation) {
  if (presentation.task) return badge(presentation.task.label, 'warn');
  if (presentation.approved) return badge('Approved', 'ok');
  return h('span', { class: 'muted', text: presentation.label });
}

function patternDetail(pattern, presentation, { outsideQueue = false } = {}) {
  const { readOnly, utilityEvidence, task, note, detail } = presentation;
  const superseded = isSupersededPattern(pattern);
  const editableSemantic = !readOnly && isSemanticPattern(pattern);
  const secondary = editableSemantic && pattern.id === secondaryButtonPatternId;
  const literalRedCount = pattern.sourceEvidence?.literalRedOccurrences?.uniqueUnresolvedRedOccurrences ?? 0;
  const supersededContent = superseded ? supersededSemanticDetail(pattern) : [];
  const implementationContent = pattern.patternType === 'implementation-variant'
    ? implementationEvidenceDetail(pattern) : [];
  const reconciliation = superseded ? supersededContent[0] : implementationContent.slice(0, 2).filter((node) =>
    node?.tagName === 'P');
  const evidence = pattern.primitiveReference ? primitiveReferenceDetail(pattern)
    : utilityEvidence ? utilityEvidenceDetail(pattern, utilityEvidence)
    : superseded ? supersededContent.slice(1)
    : pattern.patternType === 'implementation-variant' ? implementationContent.slice(reconciliation.length)
    : editableSemantic ? semanticCandidateDetail(pattern) : [patternVisualGallery(pattern)];
  return h(
    'section',
    {
      class: 'detail pattern-detail',
      'aria-labelledby': 'pattern-detail-title',
    },
    h(
      'div',
      { class: 'detail-header' },
      h('h3', {
        id: 'pattern-detail-title',
        tabindex: '-1',
        text: patternPrimaryName(pattern),
      }),
      h('div', { class: 'pattern-detail-status' },
        patternReviewStatus(presentation),
        note ? h('span', { class: 'muted', text: note }) : null,
      ),
    ),
    task ? h('p', { class: 'compact pattern-next-action' }, `${task.text} `,
      h('button', { type: 'button', class: 'link', text: task.button,
        onclick: () => focusPatternReviewIssue(task.focus) })) : null,
    detail ? h('p', { class: 'muted compact pattern-technical-status', text: detail }) : null,
    h('p', { class: 'muted pattern-detail-meta',
      text:
        `${utilityEvidence ? 'Read-only evidence view' : editableSemantic ? 'Catalog pattern' : patternTypeLabel(pattern)} · ` +
        `${pattern.usages.count} discovered usage${pattern.usages.count === 1 ? '' : 's'}`,
    }),
    outsideQueue ? h('p', { class: 'pattern-outside-queue muted compact',
      text: 'This selection is outside the current filters. Choose a result to continue through the queue.' }) : null,
    secondary ? secondaryButtonReviewLanding(pattern) : null,
    patternUsageGuidance(pattern, readOnly),
    reconciliation,
    pattern.primitiveReference ? h('p', { class: 'muted compact',
      text: 'No action needed here. These records are not approval or compliance evidence, and ambiguous sightings do not resolve concrete pattern evidence issues.' }) : null,
    utilityEvidence ? h('p', { class: 'muted compact',
      text: 'Inspect the captures below; this evidence view does not change the pattern decision.' }) : null,
    selectPickerSupportingEvidence(pattern),
    !readOnly ? h('section', {
      class: `pattern-decision${secondary ? ' pattern-secondary-intent' : ''}`,
      'aria-labelledby': 'pattern-decision-title',
    },
      h('div', { class: 'pattern-section-heading' },
        h('h4', { id: 'pattern-decision-title', tabindex: '-1', text: secondary ? 'Should this be the Console standard for supporting actions?' : 'Decision' }),
        patternJump('pattern-evidence-title', 'Review evidence ↓')),
      editableSemantic ? h('p', { class: 'muted compact pattern-evidence-scope', text: semanticDecisionScope(pattern) }) : null,
      secondary ? patternDisclosure(`pattern-intent:${pattern.id}`, 'Optional: record a pattern-wide decision',
        h('p', { class: 'compact', text: 'Approved records the standard in the inactive catalog preview. It does not accept sightings, resolve source matches, or activate policy.' }),
        patternDecisionFieldset(pattern)) : patternDecisionFieldset(pattern),
      patternSaveArea({ editable: true }),
      h('p', { class: 'muted compact pattern-save-scope',
        text: 'Save records the pattern and evidence edits you made. It keeps the catalog preview inactive and does not change use-case decisions or enforcement.' }),
      editableSemantic ? patternApprovalReadiness(pattern) : null,
      editableSemantic && pattern.unresolvedDecisions.length
        ? secondary ? patternDisclosure(`source-diagnostics:${pattern.id}`, 'Source classification details',
            textList('Discovery diagnostics', pattern.unresolvedDecisions, 'muted compact'))
          : textList('Unresolved decisions', pattern.unresolvedDecisions, 'callout warn compact')
        : null,
      literalRedCount ? h('p', { class: 'callout warn compact' },
        `${literalRedCount} unresolved literal-red source occurrence${literalRedCount === 1 ? '' : 's'}. `,
        patternJump('pattern-evidence-title', 'See evidence details')) : null,
    ) : patternSaveArea(),
    evidence.some(Boolean) ? h('section', { class: 'pattern-evidence', 'aria-labelledby': 'pattern-evidence-title' },
      h('div', { class: 'pattern-section-heading' },
        h('h4', { id: 'pattern-evidence-title', tabindex: '-1', text: 'Evidence' }),
        !readOnly ? patternJump('pattern-decision-title', '↑ Back to decision') : null),
      editableSemantic ? h('p', { class: 'muted compact',
        text: 'Open a runtime sighting to accept it or report a classification problem. Prohibited applies to the pattern, not a sighting.' }) : null,
      evidence,
      !readOnly ? patternJump('pattern-decision-title', '↑ Back to decision and Save') : null,
    ) : null,
    !utilityEvidence && !pattern.primitiveReference ? patternDisclosure(`relevance:${pattern.id}`,
      pattern.useCaseRelevance.status === 'seen' ? 'Seen in approved use cases · runtime details'
        : pattern.useCaseRelevance.status === 'not-seen' ? 'Not seen in approved-use-case journeys · runtime details'
        : 'Approved-use-case runtime relevance', patternUseCaseRelevanceDetail(pattern)) : null,
    h(
      'details',
      { class: 'pattern-source-usages' },
      h('summary', {
        id: 'pattern-usages-title',
        text: `Source inventory — occurrences · ${pattern.usages.count}`,
      }),
      pattern.usages.locations.length
        ? h(
            'ul',
            {
              class: 'pattern-locations',
              'data-scroll-key': `pattern-locations:${pattern.id}`,
            },
            pattern.usages.locations.map((location) =>
              h('li', {
                text: `${location.file}:${location.line}:${location.column}`,
              }),
            ),
          )
        : h('p', { class: 'muted', text: 'No current usages.' }),
    ),
    pattern.patternType !== 'implementation-variant'
      ? h(
          'details',
          { class: 'pattern-provenance' },
          h('summary', { text: 'Stable ID and technical provenance' }),
          h('p', {
            text:
              'Implementation facts are discovered separately from human policy. Display names may evolve without changing stable IDs.',
          }),
          h('pre', {
            tabindex: '0',
            'aria-label': 'Pattern matcher and provenance',
            text: JSON.stringify(
              {
                stableId: pattern.id,
                matcher: pattern.matcher,
                ...(pattern.tolerance
                  ? { tolerance: pattern.tolerance }
                  : {}),
                provenance: pattern.provenance,
              },
              null,
              2,
            ),
          }),
        )
      : null,
    pattern.patternType !== 'implementation-variant' &&
    !isSupersededPattern(pattern) && !pattern.primitiveReference
      ? h('a', {
          href:
            `#tab=audit&audit-area=ui-patterns&pattern=` +
            encodeURIComponent(pattern.id),
          text: 'View this pattern in compliance audit',
          onclick: (event) => {
            event.preventDefault();
            openAuditArea('ui-patterns', { patternId: pattern.id });
          },
        })
      : null,
  );
}

function patternFamilyCoverage(candidate) {
  const coverage = candidate.semanticCoverage;
  if (!coverage?.families?.length) return null;
  return h(
    'details',
    { class: 'pattern-family-coverage' },
    h('summary', {
      text: 'Pattern family coverage and evidence gaps',
    }),
    h('p', { class: 'muted', text: coverage.semantics }),
    h(
      'div',
      { class: 'pattern-family-grid' },
      coverage.families.map((family) =>
        h(
          'section',
          {
            class:
              'pattern-family-card ' +
              (family.status === 'discovered' ? 'covered' : 'gap'),
          },
          h('h4', { text: family.label }),
          h('p', {
            text:
              family.status === 'discovered'
                ? `${family.candidateCount} semantic candidate` +
                  `${family.candidateCount === 1 ? '' : 's'} · ` +
                  (family.referenceCount ? `${family.referenceCount} implementation references · ` : '') +
                  `${family.implementationVariantCount} supporting implementation variant` +
                  `${family.implementationVariantCount === 1 ? '' : 's'} · ` +
                  `${family.sourceMemberships} source memberships`
                : 'Evidence gap · no approvable semantic candidate',
          }),
          family.gap
            ? h('p', { class: 'callout warn', text: family.gap })
            : null,
          h('p', { class: 'muted', text: family.limitation }),
        ),
      ),
    ),
  );
}

function patternFamilyDiagnostics(family, patterns) {
  const history = patterns.find((pattern) =>
    pattern.patternFamily === family && Array.isArray(pattern.unclassifiedFamilyEvidence));
  if (!history) return null;
  const assets = history.unclassifiedFamilyEvidence;
  const legacyName = family === 'text-entry' ? 'Text entry' : history.name;
  const qualifiedVariants = new Set(patterns.filter((pattern) =>
    pattern.patternFamily === family && !isSupersededPattern(pattern))
    .flatMap((pattern) => pattern.implementationVariants.map(({ patternId }) => patternId)));
  const sourceOnly = family === 'text-entry'
    ? history.implementationVariants.filter(({ patternId }) => !qualifiedVariants.has(patternId))
    : [];
  const unclassifiedVariants = new Set(assets.map(({ source }) => source.patternVariantId));
  const diagnosticPattern = { ...history, visualEvidence: { assets } };
  const diagnosticKey = `family:${family}`;
  const label = concreteFamilyLabels[family];
  return h('section', { class: 'callout info', 'aria-labelledby': 'pattern-family-diagnostics-title' },
    h('h3', {
      id: 'pattern-family-diagnostics-title',
      text: `${label} family evidence and history`,
    }),
    h('p', { text: 'This family groups patterns for browsing. Each pattern is reviewed and saved separately.' }),
    patternReviewLink(history.id, `View earlier combined ${legacyName} review`),
    assets.length ? h('details', {
      open: session.patternContextDiagnosticsOpen.has(diagnosticKey),
      ontoggle: (event) => {
        if (event.currentTarget.open) session.patternContextDiagnosticsOpen.add(diagnosticKey);
        else session.patternContextDiagnosticsOpen.delete(diagnosticKey);
      },
    },
    h('summary', { text: `Unclassified ${label} evidence · ${assets.length} capture${assets.length === 1 ? '' : 's'}` }),
    h('div', { class: 'pattern-visual-thumbnails' }, assets.map((asset) => visualFigure(asset, diagnosticPattern))),
    ) : null,
    sourceOnly.length ? h('details', {},
      h('summary', { text: `Source variants without qualified Text entry captures · ${sourceOnly.length}` }),
      h('ul', {}, sourceOnly.map(({ rawName, patternId }) => h('li', {
        text: `${rawName} — ${unclassifiedVariants.has(patternId) ? 'Unclassified capture only' : 'Not observed in this pack'}`,
      }))),
    ) : null,
    visualLightbox(diagnosticPattern),
  );
}

function atomicControlCoverageOverview(coverage) {
  if (!coverage) return null;
  const { recordedCheckpoints, unavailableCheckpoints, unlinkedCheckpoints, unkeyedObservations, byKind } = coverage;
  return h('details', {
    class: 'pattern-atomic-coverage callout info',
    open: session.patternAtomicCoverageOpen,
    ontoggle: (event) => {
      session.patternAtomicCoverageOpen = event.currentTarget.hasAttribute('open');
    },
  },
  h('summary', {
    'data-focus-key': 'atomic-control-coverage',
    text: 'Atomic-control coverage (advisory only)',
  }),
  h('p', {
    text: `${recordedCheckpoints} checkpoint inventories recorded · ${unavailableCheckpoints} unavailable.`,
  }),
  unkeyedObservations ? h('p', {
    text: `${unkeyedObservations} observations lack complete checkpoint identity and could not be counted by checkpoint.`,
  }) : null,
  unlinkedCheckpoints ? h('p', {
    text: `${unlinkedCheckpoints} recorded inventories have incomplete observation linkage; no potential gap is inferred for those checkpoints.`,
  }) : null,
  !recordedCheckpoints ? h('p', {
    text: 'These inputs do not establish which individual controls were visible and unobserved. A DOM snapshot alone cannot establish capture-time visibility or link legacy fingerprints. The optional collector inventory records capture-time control paint and observation identity.',
  }) : [
    h('p', {
      text: 'Linked sightings are recorded facts, not proof. A potential gap is a capture-time painted control without its own linked observation in that checkpoint. Clipped, hidden, and unstable controls are listed separately in the aggregate. Uncaptured interaction states are unknown; this diagnostic does not affect approval.',
    }),
    h('ul', {}, Object.entries(byKind).map(([kind, counts]) =>
      h('li', {},
        h('strong', { text: `${{ sort: 'Sort buttons', tab: 'Individual tabs', pagination: 'Pagination controls', close: 'Close buttons' }[kind]}: ` }),
        `${counts.observed} linked · ${counts.potential} potential gaps · ${counts.notReviewable} clipped, not painted or unstable`,
        counts.examples.length ? h('ul', {}, counts.examples.map((example) =>
          h('li', {
            text: `${example.label} — ${example.useCaseId} · ${example.journeyId} · ${example.variantId} · ${example.step} · ${example.checkpoint}`,
          }),
        )) : null,
      ),
    )),
  ]);
}

function patternFilterField(id, label, props, control) {
  return h('div', { class: 'pattern-filter-field' },
    h('label', { for: `pattern-${id}`, text: label }),
    control(`pattern-${id}`, props),
  );
}

function patternFilterSelect(field, id, label, options, { props, changes = (value) => ({ [field]: value }) } = {}) {
  return patternFilterField(id, label, props, (id, props) => h('select', {
    id, value: session.patternFilters[field], 'data-focus-key': id,
    onchange: (event) => updatePatternQueue(changes(event.currentTarget.value)),
    ...props,
  }, options.map(([value, text]) => h('option', { value, text }))));
}

function patternQueueFilters(patterns, presentations, filterFamilies, useCaseRelevance, typeCounts) {
  const { type, status } = session.patternFilters;
  const references = type === 'references';
  const relevanceAvailable = useCaseRelevance?.status === 'available';
  const actionView = type === 'catalog' || type === 'debt';
  const taskCount = actionView ? patterns.filter((pattern) =>
    patternMatches(pattern, { ...session.patternFilters, status: PATTERN_ACTION_FILTER },
      presentations.get(pattern.id))).length : null;
  const canReset = Object.entries(PATTERN_QUEUE_DEFAULTS)
    .some(([field, value]) => session.patternFilters[field] !== value);
  return h('section', { class: 'pattern-queue-controls', 'aria-labelledby': 'pattern-queue-title' },
    h('div', { class: 'pattern-section-heading' },
      h('h2', { id: 'pattern-queue-title', text: 'UI patterns' }),
      h('div', { class: 'pattern-queue-shortcuts' },
        taskCount !== null ? h('button', {
          type: 'button', class: 'pattern-needs-review',
          'aria-pressed': String(status === PATTERN_ACTION_FILTER),
          'data-focus-key': 'pattern-needs-review',
          text: `Needs review (${taskCount})`,
          onclick: () => updatePatternQueue({ status: status === PATTERN_ACTION_FILTER ? 'all' : PATTERN_ACTION_FILTER }),
        }) : null,
        canReset ? h('button', { type: 'button', class: 'link', text: 'Reset filters', onclick: resetPatternQueue }) : null)),
    h('div', { class: 'pattern-filters' },
      patternFilterField('search', 'Search patterns', {}, (id) => h('input', {
        id, type: 'search', 'data-focus-key': id, value: session.patternFilters.text,
        placeholder: 'Name or keyword',
        oninput: (event) => updatePatternQueue({ text: event.currentTarget.value }),
      })),
      patternFilterSelect('type', 'type', 'Review view',
        Object.entries(PATTERN_REVIEW_VIEWS)
          .filter(([value]) => value !== 'references' || typeCounts.references)
          .map(([value, [label]]) => [value, label]), {
        changes: (type) => ({ type, family: 'all', ...(type === 'references' && { status: 'all', relevance: 'all' }) }),
      }),
      patternFilterSelect('status', 'status', 'Review status',
        [['all', 'All statuses'],
          ...(actionView ? [[PATTERN_ACTION_FILTER, 'Needs review']] : []),
          ...Object.entries(PATTERN_STATUS_LABELS)],
        { props: { disabled: references } }),
      filterFamilies.length ? patternFilterSelect('family', 'family', 'Pattern family',
        [['all', 'All families'], ...filterFamilies.map(({ id, label }) => [id, label])], {
        changes: (family) => family === 'all' ? { family } : { family, type: 'catalog' },
      }) : null,
      patternFilterSelect('category', 'category', 'Category',
        [['all', 'All categories'], ...Object.entries(PATTERN_CATEGORY_LABELS)]),
      patternFilterSelect('relevance', 'relevance', 'Use-case relevance', [
        ['all', relevanceAvailable ? 'All use-case relevance' : 'Use-case relevance unavailable'],
        ['seen', 'Seen in approved use cases'],
        ['not-seen', 'Not seen in approved use cases'],
      ], { props: { 'aria-describedby': 'pattern-relevance-help', disabled: !relevanceAvailable || references } }),
    ),
    h('p', { id: 'pattern-relevance-help', class: 'muted compact pattern-filter-help' },
      references
        ? 'Implementation sightings remain inspectable here but do not count as use-case relevance.'
        : relevanceAvailable
          ? '“Seen” needs classified element proof from a successful Browser journey for an approved use case. “Not seen” does not mean absent.'
          : `${useCaseRelevance?.reason ?? 'No qualified approved-use-case Browser context evidence is available.'} Static source inventory does not establish runtime relevance.`,
      relevanceAvailable && !references ? h('span', { class: 'pattern-filter-help-extra',
        text: ' Static source inventory, checkpoint context, unresolved matches, and approval without an observation do not qualify.' }) : null,
    ),
  );
}

function renderUiPatterns() {
  const panel = document.getElementById('panel-ui-patterns');
  if (!panel || !session.data) return;
  // A user can edit in the same frame as the native disclosure opens, before
  // its asynchronous toggle event. Preserve its actual state before replacing it.
  panel.querySelectorAll('details[data-pattern-disclosure]').forEach(rememberPatternDisclosure);
  const reviewControls = reviewControlNodes();
  const save = document.getElementById('save');
  const saveWasFocused = document.activeElement === save;
  rerender(panel, () => {
    if (!session.data.patterns?.available) {
      return [
        h('h2', { text: 'UI patterns' }),
        h('p', {
          class: 'callout info',
          text: session.data.patterns?.reason ?? 'No pattern candidate is available.',
        }),
        patternSaveArea(),
      ];
    }
    const patterns = effectivePatterns();
    const candidate = session.data.patterns.candidate;
    const filterFamilies = (candidate.semanticCoverage?.families ?? []).filter(({ reviewFilter }) => reviewFilter);
    const useCaseRelevance = session.data.patterns.useCaseRelevance;
    if (
      useCaseRelevance?.status !== 'available' &&
      session.patternFilters.relevance !== 'all'
    ) {
      session.patternFilters.relevance = 'all';
    }
    if (
      session.patternFilters.type === 'catalog' &&
      !patterns.some(
        (pattern) =>
          isSemanticPattern(pattern) ||
          pattern.patternType === 'legacy-review-pattern',
      )
    ) {
      session.patternFilters.type = patterns.some(
        ({ patternType }) => patternType === 'reviewed-debt',
      )
        ? 'debt'
        : 'unmatched-evidence';
    }
    if (!filterFamilies.some(({ id }) => id === session.patternFilters.family)) {
      session.patternFilters.family = 'all';
    }
    if (session.patternFilters.type === 'references') {
      Object.assign(session.patternFilters, { status: 'all', relevance: 'all' });
    }
    if (session.patternFilters.type === 'unmatched-evidence' &&
      session.patternFilters.status === PATTERN_ACTION_FILTER) {
      session.patternFilters.status = 'all';
    }
    const presentations = new Map(patterns.map((pattern) => [pattern.id, patternReviewPresentation(pattern)]));
    const filtered = patterns.filter((pattern) =>
      patternMatches(pattern, session.patternFilters, presentations.get(pattern.id)));
    const routed = patterns.find(({ id }) => id === session.patternId);
    const linkedMatcher = routed?.patternType === 'implementation-variant' && !routed.unmatchedEvidence;
    const viewPatterns = patterns.filter((pattern) =>
      patternInReviewView(pattern, session.patternFilters.type),
    );
    if (!routed) session.patternId = filtered[0]?.id ?? null;
    const selected = routed ?? filtered[0];
    const outsideQueue = selected && !filtered.includes(selected);
    const typeCounts = {
      semantic: patterns.filter(
        (pattern) =>
          (isSemanticPattern(pattern) && !pattern.primitiveReference &&
            !isSupersededPattern(pattern)) ||
          pattern.patternType === 'legacy-review-pattern',
      ).length,
      superseded: patterns.filter(isSupersededPattern).length,
      references: patterns.filter(({ primitiveReference }) => primitiveReference).length,
      debt: patterns.filter(
        ({ patternType }) => patternType === 'reviewed-debt',
      ).length,
      supporting: patterns.filter(
        ({ patternType, supportingPatterns }) =>
          patternType === 'implementation-variant' && supportingPatterns.some(({ reference }) => !reference),
      ).length,
      unmatched: patterns.filter(
        ({ patternType, unmatchedEvidence }) =>
          patternType === 'implementation-variant' && unmatchedEvidence,
      ).length,
    };
    const [, shownUnit] = PATTERN_REVIEW_VIEWS[session.patternFilters.type];
    const relevanceHierarchy = useCaseRelevance?.hierarchy;
    const journeyCoverage =
      useCaseRelevance?.journeyCoverage?.journeys ?? [];
    const journeyCoverageCounts = Object.fromEntries(
      journeyCoverage.map(({ status }) => status).reduce((counts, status) => {
        counts.set(status, (counts.get(status) ?? 0) + 1);
        return counts;
      }, new Map()),
    );
    const diagnostics = patternDisclosure('pack-diagnostics', 'Pack diagnostics and audit status',
      mainAuditStatusCard('ui-patterns', { patternId: session.patternId }),
      h(
        'div',
        { class: 'pattern-summary', 'aria-label': 'UI-pattern summary' },
        ...[
          [typeCounts.semantic, 'approvable patterns'],
          ...(typeCounts.references ? [[typeCounts.references, 'implementation references']] : []),
          [typeCounts.superseded, 'superseded history records'],
          [typeCounts.supporting, 'nested supporting variants'],
          [typeCounts.unmatched, 'unmatched evidence records'],
          [typeCounts.debt, 'reviewed debt categories'],
          ...(useCaseRelevance?.status === 'available'
            ? [
                [
                  relevanceHierarchy?.semanticPatterns.seen ?? 0,
                  (relevanceHierarchy?.semanticPatterns.seen ?? 0) === 1
                    ? 'pattern seen in approved use cases'
                    : 'patterns seen in approved use cases',
                ],
                [
                  relevanceHierarchy?.supportingVariants.seen ?? 0,
                  (relevanceHierarchy?.supportingVariants.seen ?? 0) === 1
                    ? 'supporting variant observed'
                    : 'supporting variants observed',
                ],
                ...((relevanceHierarchy?.unmatchedVariants.seen ?? 0) > 0
                  ? [
                      [
                        relevanceHierarchy.unmatchedVariants.seen,
                        relevanceHierarchy.unmatchedVariants.seen === 1
                          ? 'unmatched evidence record observed'
                          : 'unmatched evidence records observed',
                      ],
                    ]
                  : []),
              ]
            : []),
        ].map(([count, label]) =>
          h(
            'span',
            { class: 'pattern-summary-item' },
            h('strong', { text: String(count) }),
            ` ${label}`,
          ),
        ),
      ),
      patternFamilyCoverage(candidate),
      patternFamilyDiagnostics(session.patternFilters.family !== 'all'
        ? session.patternFilters.family : selected?.patternFamily, patterns),
      atomicControlCoverageOverview(candidate.atomicControlCoverage),
      journeyCoverage.length
        ? h(
            'section',
            { class: 'callout info pattern-journey-coverage' },
            h('h3', { text: 'Approved Browser journey context coverage' }),
            h('p', {
              text: Object.entries(journeyCoverageCounts)
                .map(([status, count]) => `${status}: ${count}`)
                .join(' · '),
            }),
            h('p', {
              class: 'muted',
              text:
                'Observed empty is a valid attempted envelope. Absent, not executed, collector unsupported, and unresolved remain visible and never become classified runtime context.',
            }),
          )
        : null,
    );
    return [
      session.data.evidenceDraft ? h('p', { class: 'callout info',
        text: 'This catalog shows the saved pattern definitions and their archived proof. Use Evidence to review fresh captures without changing the catalog.' }) : null,
      patternQueueFilters(patterns, presentations, filterFamilies, useCaseRelevance, typeCounts),
      h(
        'div',
        { class: 'master-detail pattern-master-detail' },
        h(
          'aside',
          {
            class: 'inbox pattern-inbox',
            'aria-label': 'Pattern results',
            'data-scroll-key': 'pattern-inbox',
            onkeydown: listKeys,
          },
          h('p', {
            class: 'muted compact',
            'aria-live': 'polite',
            text:
              `${filtered.length} shown · ${viewPatterns.length} total ` +
              shownUnit,
          }),
          filtered.length ? h('div', { class: 'pattern-queue-picker' },
            h('label', { for: 'pattern-result', text: 'Selected pattern' }),
            h('select', {
              id: 'pattern-result',
              'data-focus-key': 'pattern-result',
              value: outsideQueue ? '' : selected?.id ?? '',
              onchange: (event) => selectPattern(event.currentTarget.value),
            },
            outsideQueue ? h('option', { value: '', disabled: true, text: 'Choose a matching pattern' }) : null,
            filtered.map((pattern) => h('option', {
              value: pattern.id,
              text: `${patternPrimaryName(pattern)} · ${presentations.get(pattern.id).task?.label ?? presentations.get(pattern.id).label}`,
            })),
            ),
          ) : null,
          h(
            'ul',
            { class: 'item-list pattern-queue-list' },
            filtered.map((pattern) =>
              h(
                'li',
                {},
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'item pattern-item',
                    'data-list-item': true,
                    'data-focus-key': `pattern:${pattern.id}`,
                    'aria-current': pattern.id === session.patternId,
                    onclick: () => selectPattern(pattern.id),
                  },
                  h('span', {
                    class: 'item-title',
                    text: patternPrimaryName(pattern),
                  }),
                  h(
                    'span',
                    { class: 'item-meta' },
                    patternReviewStatus(presentations.get(pattern.id)),
                    presentations.get(pattern.id).note
                      ? h('span', { class: 'muted', text: presentations.get(pattern.id).note })
                      : null,
                    pattern.useCaseRelevance.status === 'seen'
                      ? h('span', { class: 'muted', text: 'Seen in approved use case' })
                      : null,
                  ),
                ),
              ),
            ),
          ),
        ),
        linkedMatcher ? h('section', { class: 'detail', 'aria-label': 'Linked implementation evidence' },
          h('h3', { id: 'pattern-detail-title', tabindex: '-1', text: routed.name }),
          h('p', { text: 'This is a raw implementation matcher, not a pattern decision. Choose which linked pattern to review.' }),
          routed.supportingPatterns.map(({ semanticPatternId, semanticPatternName }) =>
            patternReviewLink(semanticPatternId, `Open ${semanticPatternName} evidence`)),
          patternSaveArea())
          : selected ? patternDetail(selected, presentations.get(selected.id), { outsideQueue })
          : h('section', { class: 'detail', 'aria-label': 'No matching patterns' },
              h('h3', { text: 'No matching patterns' }),
              h('p', { text: 'Change the search or reset the filters to find a pattern.' }),
              patternSaveArea()),
      ),
      diagnostics,
    ];
  });
  placeReviewControls(reviewControls);
  if (saveWasFocused && !save.disabled) save.focus({ preventScroll: true });
}

function auditInterfaceTitle(interfaceId) {
  return {
    'browser-ui': 'Browser UI',
    agentic: 'Agentic',
    api: 'API',
  }[interfaceId] ?? interfaceId;
}

function auditEvidenceLabel(status) {
  return {
    'not-collected-not-delivered': 'Not collected — interface not delivered',
    'not-auditable-unbound': 'No executable evidence binding',
    'evidence-unavailable': 'Evidence unavailable',
    'not-auditable': 'No current executable evidence',
    successful: 'Successful current execution',
    unexecutable: 'Available but unexecutable',
    failed: 'Failed current execution',
    skipped: 'Current execution was skipped',
    'infrastructure-error': 'Current execution hit an infrastructure error',
  }[status] ?? status.replaceAll('-', ' ');
}

function auditSummaryGroup(title, items, tone) {
  return h(
    'section',
    { class: `audit-summary-group ${tone}` },
    h('h3', { text: title }),
    items.length
      ? h(
          'ul',
          {},
          items.map(({ label, count }) =>
            h('li', { text: `${label}${count === null ? '' : ` · ${count}`}` }),
          ),
        )
      : h('p', { class: 'muted', text: 'None.' }),
  );
}

function auditInterfaceSummary(result, selectedInterfaceId) {
  const score =
    result.score === null
      ? result.scoreLabel
      : `${result.scoreLabel}/100 · calculation in expanded row`;
  return h(
    'span',
    {
      class:
        `audit-channel ${selectedInterfaceId === result.interfaceId ? 'selected' : ''}`,
    },
    h(
      'span',
      { class: 'audit-channel-title' },
      h('strong', { text: auditInterfaceTitle(result.interfaceId) }),
      badge(result.statusLabel, auditStatusTone(result.status)),
    ),
    h('span', {
      class: 'audit-channel-score',
      text: score,
    }),
    renderOutcomeTokens(result.outcomes, { compact: true }),
    h('span', {
      class: 'audit-channel-line',
      text:
        `Delivery ${result.details.delivery.status} · ` +
        `binding ${result.details.binding.status} · ` +
        `${result.trustLabel} · evidence ${result.evidence}`,
    }),
  );
}

function outcomePresentation(status) {
  return {
    passed: { tone: 'positive', icon: '✓', label: 'passed' },
    pass: { tone: 'positive', icon: '✓', label: 'passed' },
    failed: { tone: 'negative', icon: '✕', label: 'failed' },
    finding: { tone: 'negative', icon: '✕', label: 'failed' },
    warning: { tone: 'warning', icon: '⚠', label: 'warning' },
    incomplete: { tone: 'warning', icon: '⚠', label: 'incomplete' },
    skipped: { tone: 'neutral', icon: '–', label: 'skipped' },
    unknown: { tone: 'neutral', icon: '?', label: 'unknown' },
  }[status] ?? { tone: 'neutral', icon: '?', label: status || 'unknown' };
}

function compactOutcomeGroups(outcomes) {
  const grouped = new Map();
  for (const outcome of outcomes) {
    const key = `${outcome.assertionId ?? outcome.label}\u0000${outcome.label}\u0000${outcome.status}`;
    const group = grouped.get(key) ?? {
      ...outcome,
      variants: new Set(),
      occurrences: 0,
    };
    group.variants.add(
      outcome.variantId ?? outcome.journeyId ?? `outcome-${group.occurrences}`,
    );
    group.occurrences += 1;
    grouped.set(key, group);
  }
  const groups = [...grouped.values()].map((group) => ({
    ...group,
    variantCount: group.variants.size,
  }));
  const negative = groups.filter(
    ({ status }) => outcomePresentation(status).tone === 'negative',
  );
  const nonPositive = groups.filter(
    ({ status }) =>
      !['positive', 'negative'].includes(outcomePresentation(status).tone),
  );
  if (!negative.length && !nonPositive.length) return groups;
  const positive = groups.filter(
    ({ status }) => outcomePresentation(status).tone === 'positive',
  );
  return [...positive.slice(0, 1), ...negative, ...nonPositive];
}

function renderOutcomeTokens(outcomes, { compact = false } = {}) {
  if (!Array.isArray(outcomes) || !outcomes.length) return null;
  const shown = compact ? compactOutcomeGroups(outcomes) : outcomes;
  if (compact && shown.length < 2) return null;
  return h(
    'ul',
    {
      class: `outcome-list ${compact ? 'compact' : 'expanded'}`,
      'aria-label': compact
        ? 'Named check summary'
        : 'Named check results',
    },
    shown.map((outcome) => {
      const presentation = outcomePresentation(outcome.status);
      const variantText =
        compact && outcome.variantCount > 1
          ? ` · ${outcome.variantCount} variants`
          : '';
      return h(
        'li',
        {
          class:
            `outcome-token outcome-${presentation.tone}`,
          'data-outcome-status': presentation.label,
        },
        h('span', {
          class: 'outcome-icon',
          'aria-hidden': 'true',
          text: presentation.icon,
        }),
        h('span', {
          text:
            `${outcome.label} ${presentation.label}${variantText}`,
        }),
      );
    }),
  );
}

function renderOutcomeDetails(outcomes, headingId) {
  if (!Array.isArray(outcomes) || !outcomes.length) return null;
  const grouped = new Map();
  for (const outcome of outcomes) {
    const key = outcome.variantId ?? outcome.journeyId ?? 'current';
    const group = grouped.get(key) ?? {
      label:
        outcome.variantLabel ??
        outcome.journeyLabel ??
        outcome.variantId ??
        outcome.journeyId ??
        'Current journey',
      outcomes: [],
    };
    group.outcomes.push(outcome);
    grouped.set(key, group);
  }
  return h(
    'section',
    {
      class: 'outcome-details',
      'aria-labelledby': headingId,
    },
    h('h5', {
      id: headingId,
      text: 'Named check results',
    }),
    ...[...grouped.values()].map((group) =>
      h(
        'div',
        { class: 'outcome-variant' },
        grouped.size > 1
          ? h('h6', { text: group.label })
          : null,
        renderOutcomeTokens(group.outcomes),
      ),
    ),
  );
}

function auditUseCaseMatches(row) {
  const filter = session.filters.audit;
  if (filter.lifecycle !== 'all' && row.lifecycle !== filter.lifecycle) {
    return false;
  }
  const status =
    filter.interfaceId === 'all'
      ? row.status
      : row.interfaces.find(
          ({ interfaceId }) => interfaceId === filter.interfaceId,
        )?.status;
  if (filter.status !== 'all' && status !== filter.status) return false;
  const text = filter.text.trim().toLowerCase();
  return (
    !text ||
    `${row.useCaseId} ${row.title}`.toLowerCase().includes(text)
  );
}

function auditUseCaseListGroup(title, rows) {
  if (!rows.length) return null;
  return h(
    'section',
    { class: 'audit-use-case-group' },
    h('h4', { text: `${title} · ${rows.length}` }),
    h(
      'ul',
      { class: 'audit-use-case-list' },
      rows.map((row) =>
        h(
          'li',
          {},
          h(
            'button',
            {
              type: 'button',
              class: 'audit-row',
              'data-list-item': true,
              'data-focus-key': `audit-use-case:${row.useCaseId}`,
              'aria-current':
                row.useCaseId === session.auditUseCase ? 'true' : null,
              onclick: () => {
                session.auditUseCase = row.useCaseId;
                session.auditUseCaseExplicit = true;
                writeRoute({ push: true });
                renderAudit();
              },
            },
            h(
              'span',
              { class: 'audit-row-heading' },
              h('span', {
                class: 'item-title',
                text: `${row.title} (${row.useCaseId})`,
              }),
              badge(row.statusLabel, auditStatusTone(row.status)),
            ),
            h(
              'span',
              { class: 'audit-row-channels' },
              row.interfaces.map((result) =>
                auditInterfaceSummary(
                  result,
                  session.filters.audit.interfaceId,
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

function auditScoreDisclosure(interfaceRow) {
  if (interfaceRow.score === null || !interfaceRow.scoreBreakdown) {
    return h(
      'div',
      {},
      h(
        'p',
        { class: 'audit-score' },
        h('strong', { text: interfaceRow.scoreLabel }),
        ` — ${interfaceRow.scoreReason}`,
      ),
      auditTargetProposal(interfaceRow),
    );
  }
  const breakdown = interfaceRow.scoreBreakdown;
  const disclosure = h(
    'details',
    {
      class: 'score-breakdown',
      onmouseenter: () => {
        if (
          disclosure.hasAttribute('open') ||
          disclosure.hasAttribute('data-hover-dismissed')
        ) {
          return;
        }
        disclosure.setAttribute('data-hover-opened', 'true');
        disclosure.setAttribute('open', '');
      },
      onkeydown: (event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        disclosure.setAttribute('data-hover-dismissed', 'true');
        disclosure.removeAttribute('data-hover-opened');
        disclosure.removeAttribute('open');
        disclosure.querySelector('summary')?.focus();
      },
      onmouseleave: () => {
        disclosure.removeAttribute('data-hover-dismissed');
        if (!disclosure.hasAttribute('data-hover-opened')) return;
        disclosure.removeAttribute('data-hover-opened');
        disclosure.removeAttribute('open');
      },
    },
    h(
      'summary',
      {
        tabindex: '0',
        'aria-label':
          `${interfaceRow.scoreLabel} out of 100. Show how this score was calculated.`,
        onclick: (event) => {
          disclosure.removeAttribute('data-hover-dismissed');
          if (!disclosure.hasAttribute('data-hover-opened')) return;
          event.preventDefault();
          disclosure.removeAttribute('data-hover-opened');
          disclosure.setAttribute('open', '');
        },
      },
      h('strong', { text: `${interfaceRow.scoreLabel}/100` }),
      ' ',
      h('span', { class: 'score-info', 'aria-hidden': 'true', text: 'ⓘ' }),
    ),
    h(
      'div',
      { class: 'score-breakdown-body' },
      h(
        'div',
        { class: 'score-breakdown-heading' },
        h('h5', { text: 'How this score was calculated' }),
        h('button', {
          type: 'button',
          class: 'score-close',
          text: 'Close',
          'aria-label': 'Close score explanation',
          onclick: () => {
            disclosure.setAttribute('data-hover-dismissed', 'true');
            disclosure.removeAttribute('data-hover-opened');
            disclosure.removeAttribute('open');
            disclosure.querySelector('summary')?.focus();
          },
        }),
      ),
      h(
        'div',
        { class: 'score-explanation' },
        h('p', {
          class: 'score-why',
          text: scoreExplanation(interfaceRow, breakdown),
        }),
        h('p', {
          text:
            'The overall score is the lowest contributing metric or journey score. ' +
            'Strong results cannot hide a weak one.',
        }),
        breakdown.journeys.map((journey) =>
          scoreJourneySummary(journey),
        ),
      ),
      h(
        'details',
        { class: 'score-technical' },
        h('summary', {
          text: 'Technical evidence and provenance',
          'aria-label':
            'Show technical score formula, identifiers, hashes, paths, and provenance.',
        }),
        h(
          'div',
          { class: 'score-technical-body' },
          h('p', {
            text:
              `${breakdown.kind} v${breakdown.version} · ` +
              `${breakdown.aggregation} non-compensating aggregation`,
          }),
          h('p', {
            text:
              `Formula: ${breakdown.formula.attained}; when breached, ` +
              `${breakdown.formula.breached}; breached zero target = ` +
              `${breakdown.formula.zeroTargetBreach}.`,
          }),
          h('p', {
            text: `Failed outcome: ${breakdown.formula.failedExecution}.`,
          }),
          h('p', {
            text:
              `Target basis: ${breakdown.basis.type}` +
              `${breakdown.basis.targetHash ? ` · ${breakdown.basis.targetHash}` : ''}`,
          }),
          breakdown.basis.provenance
            ? h('p', {
                text:
                  `Target provenance: ${breakdown.basis.provenance.type} · ` +
                  `${breakdown.basis.provenance.path} · ` +
                  `${breakdown.basis.provenance.sha256}`,
              })
            : null,
          breakdown.evidence
            ? h('p', {
                text:
                  `Evidence provenance: ${breakdown.evidence.label} · ` +
                  `${breakdown.evidence.path ?? 'inline evidence'} · ` +
                  `${breakdown.evidence.sha256 ?? breakdown.evidence.canonicalHash} · ` +
                  `producer ${breakdown.evidence.producer.name}@` +
                  `${breakdown.evidence.producer.version} · ` +
                  `repository ${breakdown.evidence.repository.commit ?? 'uncommitted'} ` +
                  `(${breakdown.evidence.repository.dirty ? 'working tree has local changes' : 'clean working tree'})`,
              })
            : null,
          h(
            'ul',
            { class: 'audit-list' },
            breakdown.journeys.map((journey) =>
              h('li', {
                text:
                  `${journey.journeyRef}: ${journey.reason}`,
              }),
            ),
          ),
        ),
      ),
    ),
  );
  return disclosure;
}

function scoreExplanation(interfaceRow, breakdown) {
  const failed = breakdown.journeys.filter(
    ({ executionStatus }) => executionStatus === 'failed',
  ).length;
  if (failed) {
    return (
      `Why this score is 0: compatible execution evidence proved ` +
      `${failed} required journey outcome${failed === 1 ? '' : 's'} failed.`
    );
  }
  const metrics = breakdown.journeys.flatMap((journey) => journey.metrics);
  const met = metrics.filter(
    ({ actual, target, score }) =>
      score !== null && actual !== null && actual <= target,
  ).length;
  const missed = metrics.filter(
    ({ actual, target, score }) =>
      score !== null && actual !== null && actual > target,
  ).length;
  if (interfaceRow.score === 100 && metrics.length) {
    return `Why this score is 100: all ${met} measured values met their reviewed targets.`;
  }
  if (metrics.length) {
    return (
      `Why this score is ${interfaceRow.score}: ${met} measured value` +
      `${met === 1 ? '' : 's'} met target and ${missed} missed.`
    );
  }
  return `Why this score is ${interfaceRow.score}: every contributing journey produced that score or better.`;
}

function scoreJourneySummary(journey) {
  return h(
    'section',
    { class: 'score-journey' },
    h(
      'div',
      { class: 'score-journey-heading' },
      h('h6', {
        text: friendlyJourneyLabel(journey.journeyRef, journey.label),
      }),
      badge(
        journey.score === null
          ? 'Not scored'
          : journey.executionStatus === 'failed'
            ? `Outcome failed · Score ${journey.score}`
            : `Score ${journey.score}`,
        journey.executionStatus === 'failed'
          ? 'danger'
          : journey.score === 100
            ? 'ok'
            : 'warn',
      ),
    ),
    journey.executionStatus === 'failed'
      ? h('p', { class: 'audit-outcome', text: journey.reason })
      : null,
    journey.metrics.length
      ? h(
          'table',
          {
            class: 'score-metrics',
            'aria-label':
              `${friendlyJourneyLabel(journey.journeyRef, journey.label)} actual versus target measurements`,
          },
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              h('th', { scope: 'col', text: 'Measurement' }),
              h('th', { scope: 'col', text: 'Actual / target' }),
              h('th', { scope: 'col', text: 'Result' }),
            ),
          ),
          h(
            'tbody',
            {},
            journey.metrics.map((metric) =>
              h(
                'tr',
                {},
                h('th', {
                  scope: 'row',
                  text: friendlyMetricLabel(metric.metric),
                }),
                h('td', {
                  text:
                    `${metric.actual ?? 'Unavailable'} / ${metric.target}`,
                }),
                h(
                  'td',
                  {},
                  badge(
                    metric.score === null
                      ? 'Not scored'
                      : metric.actual <= metric.target
                        ? 'Met'
                        : 'Missed',
                    metric.score !== null && metric.actual <= metric.target
                      ? 'ok'
                      : 'warn',
                  ),
                ),
              ),
            ),
          ),
        )
      : journey.executionStatus === 'failed'
        ? null
        : h('p', { class: 'muted', text: journey.reason }),
  );
}

function friendlyJourneyLabel(journeyRef, label = null) {
  if (label) return label;
  const variant = journeyRef.split('.').at(-1);
  return friendlyIdentifier(variant);
}

function friendlyMetricLabel(metric) {
  return {
    steps: 'Steps',
    clicks: 'Clicks',
    decisions: 'Decisions',
    modalDepth: 'Modal depth',
    routeChanges: 'Route changes',
    editedFields: 'Edited fields',
    toolCalls: 'Tool calls',
    requests: 'Requests',
    approvals: 'Approvals',
    authChallenges: 'Authentication challenges',
    successfulOperations: 'Successful operations',
  }[metric] ?? friendlyIdentifier(metric);
}

function friendlyIdentifier(value) {
  return String(value)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replaceAll('-', ' ')
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function auditTargetProposal(interfaceRow) {
  const readiness = interfaceRow.scoreReadiness;
  const proposal = readiness?.targetProposal;
  if (
    !proposal ||
    !['target-values-required', 'partially-ready-local'].includes(
      readiness.status,
    )
  ) {
    return null;
  }
  const journeys = [];
  for (const candidate of proposal.candidates) {
    let journey = journeys.find(
      ({ journeyRef }) => journeyRef === candidate.journeyRef,
    );
    if (!journey) {
      journey = {
        journeyRef: candidate.journeyRef,
        label: candidate.label,
        candidates: [],
      };
      journeys.push(journey);
    }
    journey.candidates.push(candidate);
  }
  return h(
    'details',
    { class: 'score-breakdown target-proposal' },
    h('summary', {
      tabindex: '0',
      text: 'Target values needed for a provisional score',
      'aria-label':
        'Show the exact target fields and observed values that need a user choice.',
    }),
    h(
      'div',
      { class: 'score-breakdown-body' },
      h('h5', { text: 'Choose reviewed targets to calculate a score' }),
      h('p', {
        text:
          'Execution evidence is available, but a numerical score needs at least one reviewed at-most target for every journey. Observed values are context, not automatically adopted targets.',
      }),
      journeys.map((journey) =>
        h(
          'section',
          { class: 'score-journey' },
          h('h6', {
            text: friendlyJourneyLabel(journey.journeyRef, journey.label),
          }),
          h(
            'ul',
            { class: 'audit-list' },
            journey.candidates.map((candidate) =>
              h('li', {
                text:
                  `${friendlyMetricLabel(candidate.metric)}: observed ${candidate.observedValue}; choose an at-most target.`,
              }),
            ),
          ),
        ),
      ),
      h(
        'details',
        { class: 'score-technical' },
        h('summary', { text: 'Technical target fields and provenance' }),
        h(
          'div',
          { class: 'score-technical-body' },
          h('p', { text: proposal.requirement }),
          readiness.reviewedTargetBasis
            ? h('p', {
                text:
                  `Reviewed target check: ${readiness.reviewedTargetBasis.status}` +
                  `${readiness.reviewedTargetBasis.canonicalHash ? ` · ${readiness.reviewedTargetBasis.canonicalHash}` : ''}. ` +
                  readiness.reviewedTargetBasis.reason,
              })
            : null,
          h(
            'ul',
            { class: 'audit-list' },
            proposal.candidates.map((candidate) =>
              h('li', {
                text:
                  `journeyRef=${candidate.journeyRef}; ` +
                  `metric=${candidate.metric}; operator=${candidate.operator}; ` +
                  `value=<required>; observedValue=${candidate.observedValue}`,
              }),
            ),
          ),
        ),
      ),
    ),
  );
}

function auditInterfaceCard(useCaseId, interfaceRow) {
  const result = interfaceRow.details;
  const headingId = `audit-interface-${useCaseId}-${result.interfaceId}`;
  return h(
    'section',
    { class: 'audit-interface', 'aria-labelledby': headingId },
    h(
      'h4',
      { id: headingId },
      auditInterfaceTitle(result.interfaceId),
      ' ',
      badge(interfaceRow.statusLabel, auditStatusTone(interfaceRow.status)),
    ),
    auditScoreDisclosure(interfaceRow),
    renderOutcomeDetails(interfaceRow.outcomes, `${headingId}-outcomes-title`),
    h('p', { class: 'audit-outcome', text: interfaceRow.statusReason }),
    h(
      'dl',
      { class: 'facts audit-facts' },
      h('dt', { text: 'Audit result' }),
      h('dd', { text: interfaceRow.statusLabel }),
      h('dt', { text: 'Evidence provenance' }),
      h(
        'dd',
        {},
        interfaceRow.trustLabel,
        interfaceRow.trustStatus === 'candidate-untrusted'
          ? h(
              'details',
              { class: 'audit-inline-details' },
              h('summary', { text: 'What “Local audit run” means' }),
              h('p', {
                text:
                  `${interfaceRow.trustReason} ${interfaceRow.enforceabilityReason}`,
              }),
              h('p', {
                class: 'muted',
                text: `Machine provenance: ${interfaceRow.trustStatus}.`,
              }),
            )
          : null,
      ),
      h('dt', { text: 'Enforceability' }),
      h('dd', {
        text:
          `${interfaceRow.enforceabilityLabel} — ` +
          interfaceRow.enforceabilityReason,
      }),
      h('dt', { text: 'Score status' }),
      h('dd', {
        text:
          `${interfaceRow.scoreLabel} — ` +
          interfaceRow.scoreReadiness.reason,
      }),
      h('dt', { text: 'Use-case intent' }),
      h('dd', {
        text: 'Approved and inherited from the saved use-case definition.',
      }),
      h('dt', { text: 'Interface metadata' }),
      h('dd', {
        text:
          `applicability ${result.intent.applicability}; ` +
          `priority ${result.intent.priority} (optional planning metadata)`,
      }),
      h('dt', { text: 'Delivery' }),
      h('dd', {
        text:
          `${result.delivery.status}` +
          `${result.delivery.rationale ? ` — ${result.delivery.rationale}` : ''}`,
      }),
      h('dt', { text: 'Binding' }),
      h('dd', {
        text:
          `${result.binding.status}` +
          `${result.binding.source ? ` — ${result.binding.source}` : ''}`,
      }),
      h('dt', { text: 'Evidence' }),
      h('dd', {
        text: auditEvidenceLabel(interfaceRow.evidence),
      }),
      h('dt', { text: 'Quality / targets' }),
      h('dd', {
        text: `${result.quality.status} / ${result.targets.status}`,
      }),
      h('dt', { text: 'Compliance' }),
      h('dd', {
        text: result.requirements.status,
      }),
    ),
    h(
      'p',
      { class: 'audit-next-action' },
      h('strong', { text: 'Next action: ' }),
      interfaceRow.scoreNextAction,
    ),
    result.requirements.results.length
      ? h(
          'div',
          {},
          h('h5', { text: 'Optional supporting requirements' }),
          h(
            'ul',
            { class: 'audit-list' },
            result.requirements.results.map((requirement) =>
              h(
                'li',
                {},
                h('code', { text: requirement.requirementId }),
                `: ${requirement.status} — ${requirement.reason}`,
              ),
            ),
          ),
        )
      : null,
    result.targets.findings.length
      ? h(
          'div',
          {},
          h('h5', { text: 'Target findings' }),
          h(
            'ul',
            { class: 'audit-list' },
            result.targets.findings.map((finding) =>
              h('li', { text: String(finding) }),
            ),
          ),
        )
      : null,
    result.evidenceGaps.length > 1
      ? h(
          'details',
          {},
          h('summary', { text: 'Evidence details' }),
          h(
            'ul',
            { class: 'audit-list' },
            result.evidenceGaps.map((gap) => h('li', { text: gap })),
          ),
        )
      : null,
    result.recommendations.length
      ? h(
          'div',
          {},
          h('h5', { text: 'Recommendations' }),
          h(
            'ul',
            { class: 'audit-list' },
            result.recommendations.map((item) => h('li', { text: item })),
          ),
        )
      : null,
    result.execution.evidence.length
      ? h(
          'details',
          {},
          h('summary', { text: 'Evidence references' }),
          h(
            'ul',
            { class: 'audit-list' },
            result.execution.evidence.map((reference) =>
              h('li', { text: reference }),
            ),
          ),
        )
      : null,
  );
}

function auditUseCaseDetail(row) {
  return h(
    'article',
    {
      class: 'audit-use-case-detail',
      'aria-labelledby': `audit-detail-${row.useCaseId}`,
    },
    h('h3', {
      id: `audit-detail-${row.useCaseId}`,
      text: row.title,
    }),
    h('p', {
      class: row.lifecycle === 'approved-review' ? 'callout info' : 'muted',
      text:
        row.lifecycle === 'approved-review'
          ? 'Definition status: Approved in saved review. The intent is authoritative; catalog activation and enforcement remain off.'
          : `Definition status: Approved and active · ${row.useCaseId}`,
    }),
    h('p', {
      class: 'hint',
      text:
        'Browser UI, Agentic, and API inherit this approved intent and are audited independently for delivery, binding, evidence, and score.',
    }),
    h(
      'div',
      { class: 'audit-interfaces' },
      row.interfaces.map((result) =>
        auditInterfaceCard(row.useCaseId, result),
      ),
    ),
    itemById(row.useCaseId)
      ? h('a', {
          href:
            `#tab=use-cases&use-case=` +
            encodeURIComponent(row.useCaseId),
          text: 'Open use-case declaration',
          onclick: (event) => {
            event.preventDefault();
            openUseCase(row.useCaseId);
          },
        })
      : null,
  );
}

function goToPendingUseCases() {
  openUseCaseView('needs-review');
  announce('Showing use cases with decisions or follow-ups to review.');
}

function findingText(finding) {
  if (typeof finding === 'string') return finding;
  return JSON.stringify(finding);
}

function renderControlAudit(audit) {
  const controls = audit.controls.audit;
  const compliance = controls.compliance;
  const historyIds = auditPatternHistoryIds();
  return h(
    'section',
    { class: 'audit-section', 'aria-labelledby': 'ui-pattern-audit-title' },
    h('h2', { id: 'ui-pattern-audit-title', text: 'UI-pattern compliance' }),
    h('p', {
      text:
        'These are saved compliance results, not owner tasks. Pending results are not counted as compliant.',
    }),
    h(
      'div',
      { class: 'audit-control-summary' },
      h(
        'div',
        { class: 'audit-metric' },
        h('strong', {
          text: String(compliance?.counts.compliant ?? 0),
        }),
        h('span', { text: 'Compliant patterns' }),
      ),
      h(
        'div',
        { class: 'audit-metric danger' },
        h('strong', {
          text: String(compliance?.counts.violations ?? 0),
        }),
        h('span', { text: 'Violation patterns' }),
      ),
      h(
        'div',
        { class: 'audit-metric known-debt' },
        h('strong', {
          text: String(compliance?.counts.toleratedDebt ?? 0),
        }),
        h('span', { text: 'Tolerated-debt patterns' }),
      ),
      h(
        'div',
        { class: 'audit-metric' },
        h('strong', {
          text: String(compliance?.counts.pending ?? 0),
        }),
        h('span', { text: 'Pending classification (reported)' }),
      ),
    ),
    compliance
      ? h('p', {
          class: compliance.counts.violations
            ? 'callout warn'
            : compliance.counts.pending
              ? 'callout info'
              : 'callout ok',
          text: compliance.counts.violations
            ? `${compliance.counts.violations} reviewed UI pattern(s) have violations.`
            : compliance.counts.pending
              ? `${compliance.counts.pending} pattern(s) were reported pending, including any historical records.`
              : 'Every discovered pattern is classified with no current violations.',
        })
      : h('p', {
          class: 'callout info',
          text:
            'No reviewed UI-pattern catalog is available. Legacy baseline-growth results remain visible below for migration compatibility.',
        }),
    compliance?.results.length
      ? h(
          'ul',
          { class: 'pattern-compliance-list' },
          compliance.results.map((result) =>
            h(
              'li',
              {
                id: `audit-pattern-${result.patternId}`,
                class: `pattern-compliance ${result.compliance}`,
              },
              h(
                'div',
                { class: 'pattern-compliance-heading' },
                h('a', {
                  href: `#tab=ui-patterns&pattern=${encodeURIComponent(result.patternId)}`,
                  text: result.name,
                  onclick: (event) => {
                    event.preventDefault();
                    session.patternId = result.patternId;
                    selectTab('ui-patterns');
                  },
                }),
                auditPatternResultText(result, historyIds),
              ),
              h('p', {
                class: 'muted compact',
                text:
                  `${PATTERN_CATEGORY_LABELS[result.category] ?? result.category} · ${result.patternId} · ` +
                  `${result.count} matching usage${result.count === 1 ? '' : 's'}` +
                  `${result.excess ? ` · ${result.excess} violation${result.excess === 1 ? '' : 's'}` : ''}`,
              }),
              result.locations.length
                ? h(
                    'ul',
                    { class: 'pattern-compliance-locations' },
                    result.locations.map((location) =>
                      h('li', {
                        text: `${location.file}:${location.line}:${location.column}`,
                      }),
                    ),
                  )
                : null,
            ),
          ),
        )
      : null,
    h('h3', { text: 'Legacy growth-baseline compatibility' }),
    h('p', {
      class: controls.newGrowth.length ? 'callout warn' : 'callout ok',
      text: controls.newGrowth.length
        ? `${controls.newGrowth.length} legacy pattern-growth finding(s) detected.`
        : `No legacy growth detected. ${controls.knownDebt.total} known occurrence(s) still exist; the historical baseline is not an approved catalog.`,
    }),
    controls.knownDebt.controls.length
      ? h(
          'ul',
          { class: 'audit-debt-groups' },
          controls.knownDebt.controls.map(({ label, count, files }) =>
            h(
              'li',
              {},
              h('strong', { text: `${label}: ${count}` }),
              h('span', {
                class: 'muted',
                text: `${files} affected file${files === 1 ? '' : 's'}`,
              }),
            ),
          ),
        )
      : h('p', { text: 'No known pattern debt was measured.' }),
    controls.enforceableFindings.length ||
    controls.newGrowth.length ||
    controls.previewCandidates.length
      ? h(
          'details',
          {},
          h('summary', { text: 'Legacy finding and candidate details' }),
          controls.enforceableFindings.length
            ? [
                h('h3', { text: 'Enforceable policy findings' }),
                h(
                  'ul',
                  { class: 'audit-list' },
                  controls.enforceableFindings.map((finding) =>
                    h('li', { text: findingText(finding) }),
                  ),
                ),
              ]
            : null,
          controls.newGrowth.length
            ? [
                h('h3', { text: 'New pattern/control growth' }),
                h(
                  'ul',
                  { class: 'audit-list' },
                  controls.newGrowth.map((finding) =>
                    h('li', { text: findingText(finding) }),
                  ),
                ),
              ]
            : null,
          controls.previewCandidates.length
            ? [
                h('h3', { text: 'Unapproved preview policy candidates' }),
                h(
                  'ul',
                  { class: 'audit-list' },
                  controls.previewCandidates.map((finding) =>
                    h('li', { text: findingText(finding) }),
                  ),
                ),
              ]
            : null,
        )
      : null,
  );
}

function auditPatternComplianceLabel(value) {
  return {
    compliant: 'Compliant',
    violation: 'Violation',
    'tolerated-debt': 'Known tolerated debt',
    pending: 'Pending classification (reported)',
  }[value] ?? value;
}

function auditPatternHistoryIds() {
  return new Set(session.data?.patterns?.candidate?.patterns
    .filter(isSupersededPattern).map(({ id }) => id));
}

function auditPatternResultText(result, historyIds) {
  const state = auditPatternComplianceLabel(result.compliance);
  return h('span', { class: 'muted', text: historyIds.has(result.patternId)
    ? `Historical record · ${state}` : state });
}

function renderUiPatternAuditArea(audit) {
  const controls = audit.controls.audit;
  const compliance = controls.compliance;
  const allResults = compliance?.results ?? [];
  const historyIds = auditPatternHistoryIds();
  const filter = session.auditPatternFilters;
  const results = allResults.filter((result) => {
    if (filter.status !== 'all' && result.compliance !== filter.status) {
      return false;
    }
    if (filter.category !== 'all' && result.category !== filter.category) {
      return false;
    }
    const query = filter.text.trim().toLowerCase();
    return (
      !query ||
      `${result.name} ${result.patternId} ${result.category} ${result.compliance}`
        .toLowerCase()
        .includes(query)
    );
  });
  const requested = allResults.find(
    ({ patternId }) => patternId === session.auditPattern,
  );
  if (
    !session.auditPatternExplicit &&
    (!requested || !results.includes(requested))
  ) {
    session.auditPattern = results[0]?.patternId ?? null;
  }
  const selected = session.auditPatternExplicit
    ? requested
    : results.find(({ patternId }) => patternId === session.auditPattern);
  return h(
    'section',
    {
      class: 'audit-area-content',
      'aria-labelledby': 'ui-pattern-audit-title',
    },
    h('h2', { id: 'ui-pattern-audit-title', text: 'UI-pattern audit' }),
    h('p', {
      class: 'muted',
      text:
        'This is the saved compliance report, not an owner-action queue. Reported pending includes historical records where present. Use Needs review in UI patterns for current reviewer tasks.',
    }),
    session.data.evidenceDraft && controls.reviewedCatalog
      ? h('p', {
          class: 'muted',
          text: 'This audit uses the saved pattern catalog and its archived proof. The current Evidence draft is separate and does not change this audit.',
        })
      : null,
    h(
      'div',
      { class: 'audit-control-summary' },
      [
        ['compliant', 'Compliant patterns'],
        ['violations', 'Violation patterns'],
        ['toleratedDebt', 'Tolerated-debt patterns'],
        ['pending', 'Pending classification (reported)'],
      ].map(([field, label]) =>
        h(
          'div',
          {
            class:
              `audit-metric ${field === 'violations' ? 'danger' : ''} ` +
              `${field === 'toleratedDebt' ? 'known-debt' : ''}`,
          },
          h('strong', { text: String(compliance?.counts[field] ?? 0) }),
          h('span', { text: label }),
        ),
      ),
    ),
    compliance
      ? h(
          'div',
          {},
          h(
            'div',
            {
              class: 'filters audit-filters',
              role: 'group',
              'aria-label': 'Filter UI-pattern audit',
            },
            h('label', { for: 'audit-pattern-search', text: 'Search' }),
            h('input', {
              id: 'audit-pattern-search',
              type: 'search',
              'data-focus-key': 'audit-pattern-search',
              value: filter.text,
              oninput: (event) => {
                filter.text = event.target.value;
                session.auditPatternExplicit = false;
                renderAudit();
              },
            }),
            h('label', { for: 'audit-pattern-status', text: 'Compliance' }),
            h(
              'select',
              {
                id: 'audit-pattern-status',
                'data-focus-key': 'audit-pattern-status',
                value: filter.status,
                onchange: (event) => {
                  filter.status = event.target.value;
                  session.auditPatternExplicit = false;
                  renderAudit();
                },
              },
              h('option', { value: 'all', text: 'All compliance states' }),
              ['violation', 'pending', 'tolerated-debt', 'compliant'].map(
                (value) =>
                  h('option', {
                    value,
                    text: auditPatternComplianceLabel(value),
                  }),
              ),
            ),
            h('label', { for: 'audit-pattern-category', text: 'Category' }),
            h(
              'select',
              {
                id: 'audit-pattern-category',
                'data-focus-key': 'audit-pattern-category',
                value: filter.category,
                onchange: (event) => {
                  filter.category = event.target.value;
                  session.auditPatternExplicit = false;
                  renderAudit();
                },
              },
              h('option', { value: 'all', text: 'All categories' }),
              Object.entries(PATTERN_CATEGORY_LABELS).map(([value, label]) =>
                h('option', { value, text: label }),
              ),
            ),
          ),
          h('p', {
            class: 'hint',
            text: `Showing ${results.length} of ${allResults.length} patterns.`,
          }),
          h(
            'div',
            { class: 'audit-master-detail' },
            h(
              'div',
              {
                class: 'audit-pattern-inbox',
                'data-scroll-key': 'audit-pattern-inbox',
                onkeydown: listKeys,
              },
              results.length
                ? ['violation', 'pending', 'tolerated-debt', 'compliant'].map(
                    (status) => {
                      const group = results.filter(
                        ({ compliance: value }) => value === status,
                      );
                      return group.length
                        ? h(
                            'section',
                            {
                              class: 'audit-use-case-group',
                              'aria-labelledby': `audit-pattern-group-${status}`,
                            },
                            h('h3', {
                              id: `audit-pattern-group-${status}`,
                              text:
                                `${auditPatternComplianceLabel(status)} · ` +
                                group.length,
                            }),
                            h(
                              'ul',
                              { class: 'audit-use-case-list' },
                              group.map((result) =>
                                h(
                                  'li',
                                  {},
                                  h(
                                    'button',
                                    {
                                      type: 'button',
                                      class: 'audit-row audit-pattern-row',
                                      'data-list-item': true,
                                      'data-focus-key': `audit-pattern:${result.patternId}`,
                                      'aria-current':
                                        result.patternId ===
                                        session.auditPattern
                                          ? 'true'
                                          : null,
                                      onclick: () => {
                                        session.auditPattern =
                                          result.patternId;
                                        session.auditPatternExplicit = true;
                                        writeRoute({ push: true });
                                        renderAudit();
                                      },
                                    },
                                    h('span', {
                                      class: 'item-title',
                                      text: result.name,
                                    }),
                                    h(
                                      'span',
                                      { class: 'item-meta' },
                                      auditPatternResultText(result, historyIds),
                                      h('span', {
                                        class: 'muted',
                                        text:
                                          `${PATTERN_CATEGORY_LABELS[result.category] ?? result.category} · ` +
                                          `${result.count} usage${result.count === 1 ? '' : 's'}`,
                                      }),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          )
                        : null;
                    },
                  )
                : h('p', { text: 'No patterns match these filters.' }),
            ),
            selected
              ? h(
                  'article',
                  {
                    id: `audit-pattern-${selected.patternId}`,
                    class:
                      `audit-pattern-detail pattern-compliance ` +
                      selected.compliance,
                    'aria-labelledby': 'audit-pattern-detail-title',
                  },
                  h(
                    'div',
                    { class: 'pattern-compliance-heading' },
                    h('h3', {
                      id: 'audit-pattern-detail-title',
                      text: selected.name,
                    }),
                    auditPatternResultText(selected, historyIds),
                  ),
                  h('p', {
                    class: 'muted',
                    text:
                      `${PATTERN_CATEGORY_LABELS[selected.category] ?? selected.category} · ` +
                      selected.patternId,
                  }),
                  h('p', {
                    text:
                      `${selected.count} matching usage${selected.count === 1 ? '' : 's'}` +
                      `${selected.excess ? ` · ${selected.excess} violation${selected.excess === 1 ? '' : 's'}` : ''}`,
                  }),
                  selected.locations.length
                    ? h(
                        'ul',
                        { class: 'pattern-compliance-locations' },
                        selected.locations.map((location) =>
                          h('li', {
                            text: `${location.file}:${location.line}:${location.column}`,
                          }),
                        ),
                      )
                    : h('p', {
                        class: 'muted',
                        text: 'No current violation locations.',
                      }),
                  h('a', {
                    href:
                      `#tab=ui-patterns&pattern=` +
                      encodeURIComponent(selected.patternId),
                    text: 'Open pattern declaration',
                    onclick: (event) => {
                      event.preventDefault();
                      session.patternId = selected.patternId;
                      selectTab('ui-patterns', { route: false });
                      writeRoute({ push: true });
                      renderUiPatterns();
                    },
                  }),
                )
              : h('p', { text: 'Select a UI pattern.' }),
          ),
        )
      : h('p', {
          class: 'callout info',
          text: 'No reviewed UI-pattern catalog is available.',
        }),
    h(
      'details',
      { class: 'audit-provenance' },
      h('summary', {
        text:
          `Legacy compatibility and debt details · ${controls.knownDebt.total} occurrences`,
      }),
      h('p', {
        class: controls.newGrowth.length ? 'callout warn' : 'callout ok',
        text: controls.newGrowth.length
          ? `${controls.newGrowth.length} legacy pattern-growth finding(s) detected.`
          : `No legacy growth detected. The historical baseline is not an approved catalog.`,
      }),
      controls.knownDebt.controls.length
        ? h(
            'ul',
            { class: 'audit-debt-groups' },
            controls.knownDebt.controls.map(({ label, count, files }) =>
              h(
                'li',
                {},
                h('strong', { text: `${label}: ${count}` }),
                h('span', {
                  class: 'muted',
                  text: `${files} affected file${files === 1 ? '' : 's'}`,
                }),
              ),
            ),
          )
        : h('p', { text: 'No known pattern debt was measured.' }),
    ),
  );
}

function auditOverviewCard({
  area,
  title,
  good,
  attention,
  attentionLabel = 'Needs attention',
  finding,
}) {
  return h(
    'article',
    { class: 'audit-overview-card' },
    h('h3', { text: title }),
    h(
      'div',
      { class: 'audit-overview-counts' },
      h('span', { class: 'audit-count-good', text: `Good ${good}` }),
      h('span', {
        class: attentionLabel !== 'Needs attention' ? 'muted'
          : attention ? 'audit-count-attention' : 'audit-count-good',
        text: `${attentionLabel} ${attention}`,
      }),
    ),
    h('p', { text: finding }),
    h('button', {
      type: 'button',
      class: 'secondary',
      text: `Open ${title.toLowerCase()} audit`,
      onclick: () => openAuditArea(area),
    }),
  );
}

function renderAuditOverview(audit) {
  const rows = audit.assessment.useCaseAudit.rows;
  const passedRows = rows.filter(({ status }) => status === 'passed').length;
  const mapping = audit.review.mappings;
  const mappingAttention =
    mapping.unresolved + mapping.awaitingPendingProposals + mapping.excluded;
  const patterns = audit.controls.audit.compliance?.counts ?? {
    compliant: 0,
    violations: 0,
    toleratedDebt: 0,
    pending: 0,
  };
  const catalogAttention =
    audit.review.unresolvedDecisions +
    (audit.assessment.evidence.status === 'compatible' ? 0 : 1) +
    (audit.guard.recommendedExit === 0 ? 0 : 1);
  return h(
    'section',
    {
      class: 'audit-area-content audit-overview',
      'aria-labelledby': 'audit-overview-title',
    },
    h('h2', { id: 'audit-overview-title', text: 'Audit overview' }),
    h('p', {
      class: 'muted',
      text:
        'Each card summarizes one declaration area. Open an area for searchable details and exact evidence.',
    }),
    h(
      'div',
      { class: 'audit-overview-grid' },
      auditOverviewCard({
        area: 'use-cases',
        title: 'Use cases',
        good: passedRows,
        attention: rows.length - passedRows,
        finding:
          rows.length === passedRows
            ? 'Every audited use case passed across its required lanes.'
            : `${rows.length - passedRows} use case${rows.length - passedRows === 1 ? '' : 's'} have a failed, incomplete, or unavailable lane.`,
      }),
      auditOverviewCard({
        area: 'surfaces',
        title: 'Surfaces & workflows',
        good: mapping.mapped,
        attention: mappingAttention,
        finding: mapping.unresolved
          ? `${mapping.unresolved} mapping${mapping.unresolved === 1 ? '' : 's'} remain unresolved.`
          : mapping.excluded
            ? `${mapping.excluded} explicit exclusion${mapping.excluded === 1 ? '' : 's'} remain visible.`
            : 'No unresolved surface or workflow mappings.',
      }),
      auditOverviewCard({
        area: 'ui-patterns',
        title: 'UI patterns',
        good: patterns.compliant,
        attention:
          patterns.violations + patterns.pending + patterns.toleratedDebt,
        attentionLabel: 'Other report results',
        finding: `${patterns.violations} violations · ${patterns.pending} reported pending · ` +
          `${patterns.toleratedDebt} tolerated debt. These totals do not count owner tasks.`,
      }),
      auditOverviewCard({
        area: 'catalog-evidence',
        title: 'Catalog & evidence',
        good: catalogAttention ? 0 : 1,
        attention: catalogAttention,
        finding:
          `Catalog activation and enforcement are off. Evidence is ` +
          `${audit.assessment.evidence.status}.`,
      }),
    ),
  );
}

function renderUseCaseAuditArea(audit) {
  const useCaseAudit = audit.assessment.useCaseAudit;
  const visibleRows = useCaseAudit.rows.filter(auditUseCaseMatches);
  const requestedRow = useCaseAudit.rows.find(
    ({ useCaseId }) => useCaseId === session.auditUseCase,
  );
  if (!session.auditUseCaseExplicit && !visibleRows.includes(requestedRow)) {
    session.auditUseCase = visibleRows[0]?.useCaseId ?? null;
  }
  const selected = session.auditUseCaseExplicit
    ? requestedRow
    : visibleRows.find(
        ({ useCaseId }) => useCaseId === session.auditUseCase,
      );
  const filter = session.filters.audit;
  return h(
    'section',
    {
      class: 'audit-area-content',
      'aria-labelledby': 'use-case-audit-title',
    },
    h('h2', { id: 'use-case-audit-title', text: 'Use-case audit' }),
    h('p', {
      class: 'muted',
      text:
        'Browser UI, Agentic, and API are independent delivery and scoring dimensions; no lane can offset another.',
    }),
    h(
      'div',
      {
        class: 'filters audit-filters',
        role: 'group',
        'aria-label': 'Filter use-case audit',
      },
      h('label', { for: 'audit-search', text: 'Search' }),
      h('input', {
        id: 'audit-search',
        type: 'search',
        'data-focus-key': 'audit-search',
        value: filter.text,
        oninput: (event) => {
          filter.text = event.target.value;
          session.auditUseCaseExplicit = false;
          renderAudit();
        },
      }),
      h('label', { for: 'audit-status', text: 'Status' }),
      h(
        'select',
        {
          id: 'audit-status',
          'data-focus-key': 'audit-status',
          value: filter.status,
          onchange: (event) => {
            filter.status = event.target.value;
            session.auditUseCaseExplicit = false;
            renderAudit();
          },
        },
        h('option', { value: 'all', text: 'All statuses' }),
        [
          'passed',
          'failed',
          'needs-attention',
          'incomplete',
          'evidence-unavailable',
          'not-auditable',
          'not-delivered',
          'unbound',
          'not-applicable',
          'incompatible',
        ].map((status) =>
          h('option', {
            value: status,
            text: status.replaceAll('-', ' '),
          }),
        ),
      ),
      h('label', { for: 'audit-lifecycle', text: 'Lifecycle' }),
      h(
        'select',
        {
          id: 'audit-lifecycle',
          'data-focus-key': 'audit-lifecycle',
          value: filter.lifecycle,
          onchange: (event) => {
            filter.lifecycle = event.target.value;
            session.auditUseCaseExplicit = false;
            renderAudit();
          },
        },
        h('option', { value: 'all', text: 'Active and approved review' }),
        h('option', {
          value: 'active-reviewed',
          text: 'Active reviewed policy',
        }),
        h('option', {
          value: 'approved-review',
          text: 'Approved in saved review, not active',
        }),
      ),
      h('label', { for: 'audit-interface', text: 'Interface' }),
      h(
        'select',
        {
          id: 'audit-interface',
          'data-focus-key': 'audit-interface',
          value: filter.interfaceId,
          onchange: (event) => {
            filter.interfaceId = event.target.value;
            session.auditUseCaseExplicit = false;
            renderAudit();
          },
        },
        h('option', { value: 'all', text: 'All interfaces' }),
        h('option', { value: 'browser-ui', text: 'Browser UI' }),
        h('option', { value: 'agentic', text: 'Agentic' }),
        h('option', { value: 'api', text: 'API' }),
      ),
    ),
    h('p', {
      class: 'hint',
      text: `Showing ${visibleRows.length} of ${useCaseAudit.rows.length} audit rows.`,
    }),
    h(
      'div',
      { class: 'audit-master-detail' },
      h(
        'div',
        {
          class: 'audit-use-case-inbox',
          'data-scroll-key': 'audit-inbox',
          onkeydown: listKeys,
        },
        visibleRows.length
          ? [
              auditUseCaseListGroup(
                'Active approved use cases',
                visibleRows.filter(
                  ({ lifecycle }) => lifecycle === 'active-reviewed',
                ),
              ),
              auditUseCaseListGroup(
                'Approved in saved review, not active',
                visibleRows.filter(
                  ({ lifecycle }) => lifecycle === 'approved-review',
                ),
              ),
            ]
          : h('p', { text: 'No audit rows match these filters.' }),
      ),
      selected
        ? auditUseCaseDetail(selected)
        : h('p', { text: 'Select a use-case audit row.' }),
    ),
    useCaseAudit.pendingDefinitions.length
      ? h(
          'section',
          { class: 'audit-pending' },
          h('h3', {
            text:
              `${useCaseAudit.pendingDefinitions.length} pending ` +
              `definition${useCaseAudit.pendingDefinitions.length === 1 ? '' : 's'}`,
          }),
          h('p', {
            text:
              'These definitions need a saved definition decision before an audit row can exist.',
          }),
          h('button', {
            type: 'button',
            class: 'secondary',
            text: 'Review pending definitions',
            onclick: goToPendingUseCases,
          }),
        )
      : null,
  );
}

function auditSubjectMatches(subject) {
  const filter = session.auditSurfaceFilters;
  if (filter.status !== 'all' && subject.status !== filter.status) return false;
  if (filter.type !== 'all' && subject.type !== filter.type) return false;
  const query = filter.text.trim().toLowerCase();
  return (
    !query ||
    `${subject.key} ${subject.id} ${subject.label} ${subject.route ?? ''} ${subject.entry ?? ''}`
      .toLowerCase()
      .includes(query)
  );
}

function renderSurfaceAuditArea(audit) {
  const subjects = audit.review.subjects ?? [];
  const visible = subjects.filter(auditSubjectMatches);
  const requested = subjects.find(({ key }) => key === session.auditSubject);
  if (
    !session.auditSubjectExplicit &&
    (!requested || !visible.includes(requested))
  ) {
    session.auditSubject =
      visible.find(({ status }) => status === 'unresolved')?.key ??
      visible[0]?.key ??
      null;
  }
  const selected = session.auditSubjectExplicit
    ? requested
    : visible.find(({ key }) => key === session.auditSubject);
  const filter = session.auditSurfaceFilters;
  const mapping = audit.review.mappings;
  return h(
    'section',
    {
      class: 'audit-area-content',
      'aria-labelledby': 'surface-audit-title',
    },
    h('h2', {
      id: 'surface-audit-title',
      text: 'Surfaces & workflows audit',
    }),
    h('p', {
      class: 'muted',
      text:
        `${mapping.mapped} mapped · ${mapping.awaitingPendingProposals} awaiting decisions · ` +
        `${mapping.excluded} excluded · ${mapping.unresolved} unresolved`,
    }),
    h(
      'div',
      {
        class: 'filters audit-filters',
        role: 'group',
        'aria-label': 'Filter surfaces and workflows audit',
      },
      h('label', { for: 'audit-subject-search', text: 'Search' }),
      h('input', {
        id: 'audit-subject-search',
        type: 'search',
        'data-focus-key': 'audit-subject-search',
        value: filter.text,
        oninput: (event) => {
          filter.text = event.target.value;
          session.auditSubjectExplicit = false;
          renderAudit();
        },
      }),
      h('label', { for: 'audit-subject-status', text: 'Status' }),
      h(
        'select',
        {
          id: 'audit-subject-status',
          'data-focus-key': 'audit-subject-status',
          value: filter.status,
          onchange: (event) => {
            filter.status = event.target.value;
            session.auditSubjectExplicit = false;
            renderAudit();
          },
        },
        h('option', { value: 'all', text: 'All statuses' }),
        Object.entries(STATUS_LABELS).map(([value, label]) =>
          h('option', { value, text: label }),
        ),
      ),
      h('label', { for: 'audit-subject-type', text: 'Type' }),
      h(
        'select',
        {
          id: 'audit-subject-type',
          'data-focus-key': 'audit-subject-type',
          value: filter.type,
          onchange: (event) => {
            filter.type = event.target.value;
            session.auditSubjectExplicit = false;
            renderAudit();
          },
        },
        h('option', { value: 'all', text: 'Surfaces and workflows' }),
        h('option', { value: 'surface', text: 'Navigation surfaces' }),
        h('option', { value: 'workflow', text: 'Workflows' }),
      ),
    ),
    h('p', {
      class: 'hint',
      text: `Showing ${visible.length} of ${subjects.length} discovered items.`,
    }),
    h(
      'div',
      { class: 'audit-master-detail' },
      h(
        'div',
        {
          class: 'audit-subject-inbox',
          'data-scroll-key': 'audit-subject-inbox',
          onkeydown: listKeys,
        },
        visible.length
          ? ['unresolved', 'proposed', 'excluded', 'mapped'].map((status) => {
              const group = visible.filter(
                ({ status: value }) => value === status,
              );
              return group.length
                ? h(
                    'section',
                    {
                      class: 'audit-use-case-group',
                      'aria-labelledby': `audit-subject-group-${status}`,
                    },
                    h('h3', {
                      id: `audit-subject-group-${status}`,
                      text: `${STATUS_LABELS[status]} · ${group.length}`,
                    }),
                    h(
                      'ul',
                      { class: 'audit-use-case-list' },
                      group.map((subject) =>
                        h(
                          'li',
                          {},
                          h(
                            'button',
                            {
                              type: 'button',
                              class: 'audit-row',
                              'data-list-item': true,
                              'data-focus-key': `audit-subject:${subject.key}`,
                              'aria-current':
                                subject.key === session.auditSubject
                                  ? 'true'
                                  : null,
                              onclick: () => {
                                session.auditSubject = subject.key;
                                session.auditSubjectExplicit = true;
                                writeRoute({ push: true });
                                renderAudit();
                              },
                            },
                            h('span', {
                              class: 'item-title',
                              text: subject.label,
                            }),
                            h(
                              'span',
                              { class: 'item-meta' },
                              badge(
                                subject.type === 'surface'
                                  ? 'Surface'
                                  : 'Workflow',
                                'muted',
                              ),
                              badge(
                                STATUS_LABELS[subject.status],
                                statusTone(subject.status),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  )
                : null;
            })
          : h('p', { text: 'No discovered items match these filters.' }),
      ),
      selected
        ? h(
            'article',
            {
              class: 'audit-subject-detail',
              'aria-labelledby': 'audit-subject-detail-title',
            },
            h('h3', {
              id: 'audit-subject-detail-title',
              text: selected.label,
            }),
            h(
              'p',
              { class: 'muted' },
              `${selected.type === 'surface' ? 'Navigation surface' : 'Workflow'} ${selected.id} · `,
              badge(
                STATUS_LABELS[selected.status],
                statusTone(selected.status),
              ),
            ),
            h(
              'dl',
              { class: 'facts' },
              selected.route
                ? [
                    h('dt', { text: 'Route' }),
                    h('dd', { text: selected.route }),
                  ]
                : null,
              selected.entry
                ? [
                    h('dt', { text: 'Entry' }),
                    h('dd', { text: selected.entry }),
                  ]
                : null,
              h('dt', { text: 'Mapped use cases' }),
              h('dd', {
                text:
                  selected.resolvedUseCaseIds?.join(', ') || 'None resolved',
              }),
              h('dt', { text: 'Sources' }),
              h('dd', { text: selected.sources?.join(', ') || 'None recorded' }),
            ),
            selected.issues?.length
              ? h(
                  'ul',
                  { class: 'issue-list' },
                  selected.issues.map((message) =>
                    h('li', {
                      class:
                        selected.status === 'unresolved'
                          ? 'error'
                          : 'warning',
                      text: message,
                    }),
                  ),
                )
              : h('p', {
                  class: 'callout ok',
                  text: 'No mapping findings for this item.',
                }),
            h('a', {
              href:
                `#tab=coverage&subject=` +
                encodeURIComponent(selected.key),
              text: 'Open declaration mapping',
              onclick: (event) => {
                event.preventDefault();
                session.subject = selected.key;
                selectTab('coverage', { route: false });
                writeRoute({ push: true });
                renderCoverage();
              },
            }),
          )
        : h('p', { text: 'Select a surface or workflow.' }),
    ),
  );
}

function downloadAuditFile(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function renderCatalogEvidenceAuditArea(audit, markdown, report) {
  return h(
    'section',
    {
      class: 'audit-area-content',
      'aria-labelledby': 'catalog-evidence-audit-title',
    },
    h('h2', {
      id: 'catalog-evidence-audit-title',
      text: 'Catalog & evidence audit',
    }),
    h(
      'div',
      { class: 'audit-catalog-grid' },
      h(
        'article',
        { class: 'audit-overview-card' },
        h('h3', { text: 'Saved review and catalog' }),
        h('p', {
          text:
            `Saved revision ${audit.provenance.review.revision} is authoritative intent. ` +
            'The catalog preview is not active.',
        }),
        h('dl', { class: 'facts' },
          h('dt', { text: 'Active catalog' }),
          h('dd', { text: audit.catalogs.active.path }),
          h('dt', { text: 'Preview entries' }),
          h('dd', { text: String(audit.catalogs.preview.entries) }),
          h('dt', { text: 'Catalog activation' }),
          h('dd', { text: 'Off' }),
        ),
      ),
      h(
        'article',
        { class: 'audit-overview-card' },
        h('h3', { text: 'Evidence compatibility' }),
        h('p', {
          class:
            audit.assessment.evidence.status === 'compatible'
              ? 'callout ok'
              : 'callout warn',
          text:
            `${audit.assessment.evidence.status} · ` +
            audit.assessment.evidence.reason,
        }),
        h('p', {
          text:
            `${audit.summary.evidence.provenanceLabel} · ` +
            audit.assessment.evidence.executionTrust,
        }),
      ),
    ),
    h('h3', { text: 'Advisory guard recommendation' }),
    h(
      'div',
      {
        class: `callout ${audit.guard.recommendedExit === 0 ? 'ok' : 'warn'}`,
      },
      h('strong', {
        text:
          `${audit.summary.guard.label} · recommended exit ` +
          `${audit.guard.recommendedExit}`,
      }),
      h('p', { text: audit.guard.reason }),
      h('p', {
        text: 'Enforcement is off. This cannot block check-in.',
      }),
    ),
    h(
      'div',
      { class: 'audit-actions' },
      h('button', {
        type: 'button',
        class: 'secondary',
        text: 'Download canonical JSON',
        onclick: () =>
          downloadAuditFile(
            'ux-guard-review-audit.json',
            `${JSON.stringify(audit, null, 2)}\n`,
            'application/json',
          ),
      }),
      h('button', {
        type: 'button',
        class: 'secondary',
        text: 'Download Markdown report',
        onclick: () =>
          downloadAuditFile(
            'ux-guard-review-audit.md',
            markdown,
            'text/markdown',
          ),
      }),
      h('button', {
        type: 'button',
        class: 'secondary',
        'data-focus-key': 'refresh-audit',
        text: 'Refresh saved audit',
        onclick: () => loadAudit({ force: true }),
      }),
    ),
    h(
      'details',
      { class: 'audit-provenance' },
      h('summary', { text: 'Technical evidence and provenance' }),
      h(
        'dl',
        { class: 'facts' },
        h('dt', { text: 'Saved review' }),
        h('dd', {
          text:
            `revision ${audit.provenance.review.revision} · ` +
            audit.provenance.review.sha256,
        }),
        h('dt', { text: 'Unapproved preview' }),
        h('dd', { text: audit.provenance.preview.sha256 }),
        h('dt', { text: 'Trusted base' }),
        h('dd', {
          text:
            `${audit.provenance.trustedBase.ref} · ` +
            audit.provenance.trustedBase.commit,
        }),
        h('dt', { text: 'Tool' }),
        h('dd', {
          text:
            `${audit.provenance.tool.name}@${audit.provenance.tool.version}`,
        }),
        h('dt', { text: 'Canonical audit JSON SHA-256' }),
        h('dd', { text: audit.canonicalHash }),
        h('dt', { text: 'Markdown body SHA-256' }),
        h('dd', { text: report.markdownBodySha256 }),
        h('dt', { text: 'Markdown file SHA-256' }),
        h('dd', { text: report.fileSha256 }),
        ...(audit.provenance.interfaceEvidence ?? []).flatMap((evidence) => [
          h('dt', {
            text: `${auditInterfaceTitle(evidence.interfaceId)} evidence`,
          }),
          h('dd', {
            text:
              `${evidence.path} · ${evidence.sha256} · ` +
              `${evidence.trust.provenance} (${evidence.trust.status})`,
          }),
        ]),
      ),
      h(
        'details',
        { class: 'audit-markdown' },
        h('summary', { text: 'View Markdown audit report' }),
        h('p', {}, 'Deterministic local report: ', h('code', {
          text: report.path,
        })),
        h('pre', {
          tabindex: '0',
          'aria-label': 'Markdown audit report',
          text: markdown,
        }),
      ),
    ),
  );
}

function renderAuditLegacy() {
  const panel = document.getElementById('panel-audit');
  if (!panel) return;
  rerender(panel, () => {
    const heading = [
      h('h2', { text: 'Audit' }),
      h('p', {
        class: 'audit-mode',
        text:
          'Read-only advisory view · saved approvals are authoritative intent · catalog activation and enforcement are off.',
      }),
    ];
    if (!session.data) {
      return [...heading, h('p', { text: 'Loading review state…' })];
    }
    if (!session.data.saved) {
      return [
        ...heading,
        h('p', {
          class: 'callout warn',
          text:
            'No saved review exists. Save explicitly in the Review app before auditing; Audit never auto-saves.',
        }),
      ];
    }
    const stale = h('p', {
      class: session.dirty ? 'callout warn' : 'audit-state-line',
      text: session.dirty
        ? `Unsaved edits are not included. This audit remains bound to saved revision ${session.review.revision}.`
        : `Saved revision ${session.review.revision} · approved definitions are audited · catalog activation is unchanged.`,
    });
    if (session.auditLoading) {
      return [
        ...heading,
        stale,
        h('p', { text: 'Evaluating the exact saved revision…' }),
      ];
    }
    if (session.auditError) {
      return [
        ...heading,
        stale,
        h('p', {
          class: 'callout warn',
          text: `The saved audit is unavailable: ${session.auditError}`,
        }),
        h('button', {
          type: 'button',
          class: 'secondary',
          'data-focus-key': 'refresh-audit',
          text: 'Retry saved audit',
          onclick: () => loadAudit({ force: true }),
        }),
      ];
    }
    if (!session.audit) {
      return [
        ...heading,
        stale,
        h('button', {
          type: 'button',
          class: 'secondary',
          'data-focus-key': 'load-audit',
          text: 'Load saved audit',
          onclick: () => loadAudit({ force: true }),
        }),
      ];
    }
    const { audit, markdown, report } = session.audit;
    const useCaseAudit = audit.assessment.useCaseAudit;
    const visibleRows = useCaseAudit.rows.filter(auditUseCaseMatches);
    const requestedRow = useCaseAudit.rows.find(
      ({ useCaseId }) => useCaseId === session.auditUseCase,
    );
    if (!session.auditUseCaseExplicit && !visibleRows.includes(requestedRow)) {
      session.auditUseCase = visibleRows[0]?.useCaseId ?? null;
      replaceRoute('audit', session.auditUseCase);
    }
    const selected = session.auditUseCaseExplicit
      ? requestedRow
      : visibleRows.find(
          ({ useCaseId }) => useCaseId === session.auditUseCase,
        );
    const filter = session.filters.audit;
    return [
      ...heading,
      stale,
      h(
        'section',
        { class: 'audit-summary', 'aria-labelledby': 'audit-summary-title' },
        h('h2', { id: 'audit-summary-title', text: 'Summary' }),
        h(
          'div',
          { class: 'audit-summary-groups' },
          auditSummaryGroup(
            'Good',
            audit.summary.groups.good,
            'good',
          ),
          auditSummaryGroup(
            'Needs attention',
            audit.summary.groups.needsAttention,
            'attention',
          ),
          auditSummaryGroup(
            'Evidence gaps / unavailable',
            audit.summary.groups.unknownUnavailable,
            'unknown',
          ),
        ),
        h(
          'div',
          { class: 'audit-summary-strip' },
          h('span', {
            text:
              `Use cases: ${audit.summary.useCases.activeReviewed} active, ` +
              `${audit.summary.useCases.approvedReview} approved and not active, ` +
              `${audit.summary.useCases.pendingDefinitions} pending`,
          }),
          h('span', {
            text:
              `UI patterns: ${audit.summary.controls.compliance?.violations ?? 0} violation patterns, ` +
              `${audit.summary.controls.compliance?.pending ?? 0} reported pending, ` +
              `${audit.summary.controls.knownDebt} legacy debt occurrences`,
          }),
          h(
            'strong',
            {
              class:
                audit.guard.recommendedExit === 0
                  ? 'audit-guard-pass'
                  : 'audit-guard-attention',
              text:
                `${audit.summary.guard.label} · exit ${audit.guard.recommendedExit} · enforcement off`,
            },
          ),
          h('span', {
            text:
              `Journey evidence: ${audit.summary.evidence.status} · ` +
              `${audit.summary.evidence.provenanceLabel}`,
          }),
        ),
        audit.assessment.evidence.status !== 'compatible'
          ? h('p', {
              class: 'callout warn',
              text:
                `Scoreable Browser evidence is ${audit.assessment.evidence.status}: ` +
                `${audit.assessment.evidence.reason} Interface scores remain “Not scored” until compatible successful evidence and reviewed at-most targets exist.`,
            })
          : null,
      ),
      renderControlAudit(audit),
      h(
        'section',
        { class: 'audit-section', 'aria-labelledby': 'use-case-audit-title' },
        h('h2', { id: 'use-case-audit-title', text: 'Use-case audit' }),
        h('p', {
          class: 'muted',
          text:
            'The approved use-case definition supplies shared intent. Browser UI, Agentic, and API are independent delivery and scoring dimensions; no interface can offset another.',
        }),
        h(
          'div',
          {
            class: 'filters audit-filters',
            role: 'group',
            'aria-label': 'Filter use-case audit',
          },
          h('label', { for: 'audit-search', text: 'Search' }),
          h('input', {
            id: 'audit-search',
            type: 'search',
            'data-focus-key': 'audit-search',
            value: filter.text,
            oninput: (event) => {
              filter.text = event.target.value;
              session.auditUseCaseExplicit = false;
              renderAudit();
            },
          }),
          h('label', { for: 'audit-status', text: 'Status' }),
          h(
            'select',
            {
              id: 'audit-status',
              'data-focus-key': 'audit-status',
              value: filter.status,
              onchange: (event) => {
                filter.status = event.target.value;
                session.auditUseCaseExplicit = false;
                renderAudit();
              },
            },
            h('option', { value: 'all', text: 'All statuses' }),
            [
              'passed',
              'failed',
              'needs-attention',
              'incomplete',
              'evidence-unavailable',
              'not-auditable',
              'not-delivered',
              'unbound',
              'not-applicable',
              'incompatible',
            ].map((status) =>
              h('option', {
                value: status,
                text: status.replaceAll('-', ' '),
              }),
            ),
          ),
          h('label', { for: 'audit-lifecycle', text: 'Lifecycle' }),
          h(
            'select',
            {
              id: 'audit-lifecycle',
              'data-focus-key': 'audit-lifecycle',
              value: filter.lifecycle,
              onchange: (event) => {
                filter.lifecycle = event.target.value;
                session.auditUseCaseExplicit = false;
                renderAudit();
              },
            },
            h('option', { value: 'all', text: 'Active and approved review' }),
            h('option', {
              value: 'active-reviewed',
              text: 'Active reviewed policy',
            }),
            h('option', {
              value: 'approved-review',
              text: 'Approved in saved review, not active',
            }),
          ),
          h('label', { for: 'audit-interface', text: 'Interface' }),
          h(
            'select',
            {
              id: 'audit-interface',
              'data-focus-key': 'audit-interface',
              value: filter.interfaceId,
              onchange: (event) => {
                filter.interfaceId = event.target.value;
                session.auditUseCaseExplicit = false;
                renderAudit();
              },
            },
            h('option', { value: 'all', text: 'All interfaces' }),
            h('option', { value: 'browser-ui', text: 'Browser UI' }),
            h('option', { value: 'agentic', text: 'Agentic' }),
            h('option', { value: 'api', text: 'API' }),
          ),
        ),
        h('p', {
          class: 'hint',
          text: `Showing ${visibleRows.length} of ${useCaseAudit.rows.length} audit rows.`,
        }),
        h(
          'div',
          { class: 'audit-master-detail' },
          h(
            'div',
            {
              class: 'audit-use-case-inbox',
              'data-scroll-key': 'audit-inbox',
              onkeydown: listKeys,
            },
            visibleRows.length
              ? [
                  auditUseCaseListGroup(
                    'Active approved use cases',
                    visibleRows.filter(
                      ({ lifecycle }) => lifecycle === 'active-reviewed',
                    ),
                  ),
                  auditUseCaseListGroup(
                    'Approved in saved review, not active',
                    visibleRows.filter(
                      ({ lifecycle }) => lifecycle === 'approved-review',
                    ),
                  ),
                ]
              : h('p', { text: 'No audit rows match these filters.' }),
          ),
          selected
            ? auditUseCaseDetail(selected)
            : h('p', { text: 'Select a use-case audit row.' }),
        ),
        useCaseAudit.pendingDefinitions.length
          ? h(
              'section',
              { class: 'audit-pending' },
              h('h3', {
                text:
                  `${useCaseAudit.pendingDefinitions.length} pending ` +
                  `definition${useCaseAudit.pendingDefinitions.length === 1 ? '' : 's'}`,
              }),
              h('p', {
                text:
                  'These definitions are summarized here instead of being expanded into audit cards. They need a saved definition decision before an audit row can exist.',
              }),
              h('button', {
                type: 'button',
                class: 'secondary',
                text: 'Review pending definitions',
                onclick: goToPendingUseCases,
              }),
            )
          : null,
      ),
      h(
        'section',
        { class: 'audit-section', 'aria-labelledby': 'guard-title' },
        h('h2', { id: 'guard-title', text: 'Advisory guard recommendation' }),
        h(
          'div',
          {
            class: `callout ${audit.guard.recommendedExit === 0 ? 'ok' : 'warn'}`,
          },
          h('strong', {
            text:
              `${audit.summary.guard.label} · recommended exit ` +
              `${audit.guard.recommendedExit}`,
          }),
          h('p', { text: audit.guard.reason }),
          h('p', {
            text:
              'Enforcement is off. This recommendation cannot fail or block check-in.',
          }),
        ),
      ),
      h(
        'details',
        { class: 'audit-provenance' },
        h('summary', { text: 'Evidence and provenance' }),
        h(
          'dl',
          { class: 'facts' },
          h('dt', { text: 'Saved review' }),
          h('dd', {
            text:
              `revision ${audit.provenance.review.revision} · ` +
              audit.provenance.review.sha256,
          }),
          h('dt', { text: 'Unapproved preview' }),
          h('dd', { text: audit.provenance.preview.sha256 }),
          h('dt', { text: 'Trusted base' }),
          h('dd', {
            text:
              `${audit.provenance.trustedBase.ref} · ` +
              audit.provenance.trustedBase.commit,
          }),
          h('dt', { text: 'Tool' }),
          h('dd', {
            text:
              `${audit.provenance.tool.name}@${audit.provenance.tool.version}`,
          }),
          h('dt', { text: 'Evidence compatibility' }),
          h('dd', {
            text:
              `${audit.assessment.evidence.status} · ${audit.summary.evidence.provenanceLabel} ` +
              `(${audit.assessment.evidence.executionTrust}) · ` +
              audit.assessment.evidence.reason,
          }),
          (audit.provenance.interfaceEvidence ?? []).flatMap((evidence) => [
            h('dt', {
              text: `${auditInterfaceTitle(evidence.interfaceId)} evidence provenance`,
            }),
            h('dd', {
              text:
                `${evidence.path} · ${evidence.sha256} · ` +
                `${evidence.trust.provenance} (${evidence.trust.status}) · ` +
                evidence.trust.reason,
            }),
          ]),
          h('dt', { text: 'Canonical audit JSON SHA-256' }),
          h('dd', { text: audit.canonicalHash }),
          h('dt', { text: 'Markdown body SHA-256' }),
          h('dd', { text: report.markdownBodySha256 }),
          h('dt', { text: 'Markdown file SHA-256' }),
          h('dd', { text: report.fileSha256 }),
        ),
        h(
          'details',
          { class: 'audit-markdown' },
          h('summary', { text: 'View Markdown audit report' }),
          h(
            'p',
            {},
            'Deterministic local report: ',
            h('code', { text: report.path }),
          ),
          h('pre', {
            tabindex: '0',
            'aria-label': 'Markdown audit report',
            text: markdown,
          }),
        ),
      ),
      h(
        'div',
        { class: 'audit-actions' },
        h('button', {
          type: 'button',
          class: 'secondary',
          'data-focus-key': 'refresh-audit',
          text: 'Refresh saved audit',
          onclick: () => loadAudit({ force: true }),
        }),
        h('span', {
          class: 'muted',
          text: 'GET/read-only; unsaved edits are never included.',
        }),
      ),
    ];
  });
  if (session.auditPattern) {
    window.requestAnimationFrame(() => {
      document
        .getElementById(`audit-pattern-${session.auditPattern}`)
        ?.scrollIntoView({ block: 'center' });
    });
  }
}

function selectAuditArea(area, { focus = false, push = true } = {}) {
  if (!AUDIT_AREAS.includes(area)) return;
  session.auditArea = area;
  writeRoute({ push });
  renderAudit();
  if (focus) {
    document.getElementById(`audit-area-tab-${area}`)?.focus();
  }
  announce(`${AUDIT_AREA_LABELS[area]} audit opened.`);
}

function auditAreaNavigation() {
  return h(
    'nav',
    {
      class: 'audit-area-navigation',
      'aria-label': 'Audit areas',
    },
    h(
      'div',
      {
        class: 'audit-area-tabs',
        role: 'tablist',
        'aria-label': 'Audit areas',
        onkeydown: (event) => {
          const index = AUDIT_AREAS.indexOf(session.auditArea);
          const moves = {
            ArrowRight: index + 1,
            ArrowLeft: index - 1,
            Home: 0,
            End: AUDIT_AREAS.length - 1,
          };
          if (!(event.key in moves)) return;
          event.preventDefault();
          selectAuditArea(
            AUDIT_AREAS[
              (moves[event.key] + AUDIT_AREAS.length) % AUDIT_AREAS.length
            ],
            { focus: true },
          );
        },
      },
      AUDIT_AREAS.map((area) =>
        h('button', {
          id: `audit-area-tab-${area}`,
          type: 'button',
          role: 'tab',
          'aria-controls': `audit-area-panel-${area}`,
          'aria-selected': area === session.auditArea ? 'true' : 'false',
          tabindex: area === session.auditArea ? '0' : '-1',
          text: AUDIT_AREA_LABELS[area],
          onclick: () => selectAuditArea(area),
        }),
      ),
    ),
  );
}

function renderAudit() {
  const panel = document.getElementById('panel-audit');
  if (!panel) return;
  rerender(panel, () => {
    const heading = [
      h('h2', { text: 'Audit' }),
      h('p', {
        class: 'audit-mode',
        text:
          'Read-only advisory view · saved approvals are authoritative intent · catalog activation and enforcement are off.',
      }),
    ];
    if (!session.data) {
      return [...heading, h('p', { text: 'Loading review state…' })];
    }
    if (!session.data.saved) {
      return [
        ...heading,
        h('p', {
          class: 'callout warn',
          text:
            'No saved review exists. Save explicitly in the Review app before auditing; Audit never auto-saves.',
        }),
      ];
    }
    const stale = h('p', {
      class: session.dirty ? 'callout warn' : 'audit-state-line',
      text: session.dirty
        ? `Unsaved edits are not included. This audit remains bound to saved revision ${session.review.revision}.`
        : `Saved revision ${session.review.revision} · approved definitions are audited · catalog activation is unchanged.`,
    });
    if (session.auditLoading) {
      return [
        ...heading,
        stale,
        h('p', { text: 'Evaluating the exact saved revision…' }),
      ];
    }
    if (session.auditError) {
      return [
        ...heading,
        stale,
        h('p', {
          class: 'callout warn',
          text: `The saved audit is unavailable: ${session.auditError}`,
        }),
        h('button', {
          type: 'button',
          class: 'secondary',
          'data-focus-key': 'refresh-audit',
          text: 'Retry saved audit',
          onclick: () => loadAudit({ force: true }),
        }),
      ];
    }
    if (!session.audit) {
      return [
        ...heading,
        stale,
        h('button', {
          type: 'button',
          class: 'secondary',
          'data-focus-key': 'load-audit',
          text: 'Load saved audit',
          onclick: () => loadAudit({ force: true }),
        }),
      ];
    }
    const { audit, markdown, report } = session.audit;
    const content = {
      overview: () => renderAuditOverview(audit),
      'use-cases': () => renderUseCaseAuditArea(audit),
      surfaces: () => renderSurfaceAuditArea(audit),
      'ui-patterns': () => renderUiPatternAuditArea(audit),
      'catalog-evidence': () =>
        renderCatalogEvidenceAuditArea(audit, markdown, report),
    };
    return [
      ...heading,
      stale,
      auditAreaNavigation(),
      ...AUDIT_AREAS.map((area) =>
        h(
          'section',
          {
            id: `audit-area-panel-${area}`,
            class: 'audit-area-panel',
            role: 'tabpanel',
            'aria-labelledby': `audit-area-tab-${area}`,
            tabindex: '0',
            hidden: area !== session.auditArea,
          },
          area === session.auditArea ? content[area]() : null,
        ),
      ),
    ];
  });
}

function patternQueueFromRoute(link) {
  const filters = { ...PATTERN_QUEUE_DEFAULTS };
  const choices = {
    type: Object.keys(PATTERN_REVIEW_VIEWS),
    category: Object.keys(PATTERN_CATEGORY_LABELS),
    status: [...Object.keys(PATTERN_STATUS_LABELS), PATTERN_ACTION_FILTER],
    relevance: ['seen', 'not-seen'],
  };
  for (const [field, param] of Object.entries(PATTERN_QUEUE_PARAMS)) {
    const value = link.get(param);
    if (value === null) continue;
    if (field === 'text' || (field === 'family' && /^[a-z0-9-]+$/.test(value)) || choices[field]?.includes(value)) {
      filters[field] = value;
    }
  }
  return filters;
}

function parsedRoute() {
  const link = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const tab = TABS.includes(link.get('tab')) ? link.get('tab') : 'summary';
  const useCaseId = USE_CASE_ID.test(link.get('use-case') ?? '')
    ? link.get('use-case')
    : null;
  const requestedUseCaseView = link.get('use-case-view');
  const useCaseView = Object.hasOwn(USE_CASE_VIEWS, requestedUseCaseView)
    ? requestedUseCaseView
    : 'needs-review';
  const patternId =
    /^ui-pattern\.(?:semantic\.[a-z0-9]+(?:-[a-z0-9]+)*|[a-z-]+\.[a-f0-9]{12})$/.test(
    link.get('pattern') ?? '',
  )
    ? link.get('pattern')
    : null;
  const subjectKey = /^(surface|workflow):.{1,240}$/.test(
    link.get('subject') ?? '',
  )
    ? link.get('subject')
    : null;
  const requestedArea = link.get('audit-area');
  const auditArea = AUDIT_AREAS.includes(requestedArea)
    ? requestedArea
    : patternId
      ? 'ui-patterns'
      : subjectKey
        ? 'surfaces'
        : useCaseId
          ? 'use-cases'
          : 'overview';
  return {
    link,
    tab,
    auditArea,
    useCaseId,
    useCaseView,
    patternId,
    patternFilters: patternQueueFromRoute(link),
    subjectKey,
  };
}

function applyRouteFromLocation({ focus = false } = {}) {
  const route = parsedRoute();
  session.auditArea = route.auditArea;
  session.useCase =
    route.tab === 'use-cases' ? route.useCaseId : session.useCase;
  if (route.tab === 'use-cases') {
    Object.assign(session.filters.useCases, { status: route.useCaseView, text: '', outcome: 'all' });
    if (session.data && session.useCase) revealUseCase(session.useCase);
  }
  session.subject =
    route.tab === 'coverage' ? route.subjectKey : session.subject;
  session.patternId =
    route.tab === 'ui-patterns' ? route.patternId : session.patternId;
  if (route.tab === 'ui-patterns') {
    session.patternFilters = route.patternFilters;
    if (route.patternId && session.data) {
      selectPatternRouteView(route.patternId, { referencesOnly: route.link.has('pattern-view') });
    }
  }
  session.auditUseCase =
    route.tab === 'audit' && route.auditArea === 'use-cases'
      ? route.useCaseId
      : null;
  session.auditUseCaseExplicit = Boolean(session.auditUseCase);
  session.auditSubject =
    route.tab === 'audit' && route.auditArea === 'surfaces'
      ? route.subjectKey
      : null;
  session.auditSubjectExplicit = Boolean(session.auditSubject);
  session.auditPattern =
    route.tab === 'audit' && route.auditArea === 'ui-patterns'
      ? route.patternId
      : null;
  session.auditPatternExplicit = Boolean(session.auditPattern);
  selectTab(route.tab, { route: false });
  if (session.data) {
    renderAll();
    if (route.tab === 'ui-patterns' || route.tab !== session.tab) replaceRoute();
  }
  if (focus) {
    window.requestAnimationFrame(() => {
      if (route.tab === 'audit') {
        document
          .getElementById(`audit-area-tab-${route.auditArea}`)
          ?.focus();
      } else {
        document.getElementById(`tab-${route.tab}`)?.focus();
      }
    });
  }
}

function showInitialLoadFailure(message, { canRetry } = {}) {
  document.getElementById('review-startup').className = 'banner danger';
  document.getElementById('review-loading').hidden = true;
  document.getElementById('review-load-error').textContent = message;
  document.getElementById('review-load-retry').hidden = !canRetry;
  document.getElementById('review-load-failure').hidden = false;
  document.getElementById('main').removeAttribute('aria-busy');
  document.getElementById('save-state').textContent = 'Review not loaded';
}

async function loadInitialReview() {
  if (session.loadingInitialReview || session.data || session.closed) return;
  const privateLinkHelp = 'Open the private address from “ux-guard review” in your terminal; this page needs its session link. The address copied after Review opens omits the session token.';
  if (!session.token) {
    showInitialLoadFailure(privateLinkHelp);
    return;
  }
  session.loadingInitialReview = true;
  const startup = document.getElementById('review-startup');
  const main = document.getElementById('main');
  startup.className = 'banner info';
  document.getElementById('review-loading').hidden = false;
  document.getElementById('review-load-failure').hidden = true;
  document.getElementById('save-state').textContent = 'Waiting for review data';
  main.setAttribute('aria-busy', 'true');
  try {
    const data = await api('/api/state');
    if (session.closed) return;
    session.data = data;
    session.review = structuredClone(data.review);
    session.patternReview = data.patterns.available
      ? structuredClone(data.patterns.review)
      : null;
    applyRouteFromLocation();
  } catch (error) {
    if (session.closed) return;
    session.data = null;
    const canRetry = error.status !== 401;
    if (!canRetry) {
      session.token = null;
      window.sessionStorage.removeItem(TOKEN_KEY);
    }
    showInitialLoadFailure(
      canRetry ? `The review could not be loaded: ${error.message}` : privateLinkHelp,
      { canRetry },
    );
    return;
  } finally {
    session.loadingInitialReview = false;
  }
  startup.hidden = true;
  main.removeAttribute('aria-busy');
  main.hidden = false;
  document.getElementById('review-navigation').hidden = false;
  initialReviewUsable = true;
  measureReviewPaint('review-usable', 0, () => !session.closed);
  announce(`Review loaded: ${session.data.state.summary.unresolvedDecisions} unresolved decisions.`, { automatic: true });
  startBuildMonitor();
  // Evidence and catalog navigation do not materialize an audit report.
  if (!session.data.evidenceDraft && session.data.rerunHandoff) loadAudit();
}

function init() {
  window.addEventListener('ux-guard:evidence-write', () => {
    resetAudit();
    renderAuditRefreshBanner();
    renderAudit();
  });
  const initialRoute = parsedRoute();
  const link = initialRoute.link;
  const suppliedToken = link.get('token');
  if (suppliedToken === null) {
    session.token = window.sessionStorage.getItem(TOKEN_KEY);
  } else if (/^[0-9a-f]{64}$/.test(suppliedToken)) {
    session.token = suppliedToken;
    window.sessionStorage.setItem(TOKEN_KEY, session.token);
  } else {
    window.sessionStorage.removeItem(TOKEN_KEY);
  }
  session.tab = initialRoute.tab;
  session.auditArea = initialRoute.auditArea;
  session.useCase =
    initialRoute.tab === 'use-cases' ? initialRoute.useCaseId : null;
  session.filters.useCases.status = initialRoute.useCaseView;
  session.subject =
    initialRoute.tab === 'coverage' ? initialRoute.subjectKey : null;
  session.patternId =
    initialRoute.tab === 'ui-patterns' ? initialRoute.patternId : null;
  session.patternFilters = initialRoute.patternFilters;
  session.auditUseCase =
    initialRoute.tab === 'audit' &&
    initialRoute.auditArea === 'use-cases'
      ? initialRoute.useCaseId
      : null;
  session.auditUseCaseExplicit = Boolean(session.auditUseCase);
  session.auditSubject =
    initialRoute.tab === 'audit' && initialRoute.auditArea === 'surfaces'
      ? initialRoute.subjectKey
      : null;
  session.auditSubjectExplicit = Boolean(session.auditSubject);
  session.auditPattern =
    initialRoute.tab === 'audit' &&
    initialRoute.auditArea === 'ui-patterns'
      ? initialRoute.patternId
      : null;
  session.auditPatternExplicit = Boolean(session.auditPattern);
  replaceRoute();
  wireTabs();
  document
    .getElementById('save')
    .addEventListener('click', saveActiveReview);
  document.getElementById('close').addEventListener('click', closeReview);
  document.getElementById('review-load-retry').addEventListener('click', loadInitialReview);
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      saveActiveReview();
    }
  });
  window.addEventListener('beforeunload', (event) => {
    if (session.dirty || session.patternDirty) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
  window.addEventListener('pagehide', endSession);
  window.addEventListener('popstate', () =>
    applyRouteFromLocation({ focus: true }),
  );
  window.addEventListener('hashchange', () => {
    if (!parsedRoute().link.has('token')) return;
    // Pasting a private link on this origin can be a same-document navigation.
    // Retry bootstrap only on an unloaded page; never reload a working draft.
    if (!session.data && !session.closed) window.location.reload();
    else replaceRoute();
  });
  loadInitialReview();
}

init();
