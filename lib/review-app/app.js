// The review app is a view over server-computed state. Decisions are edited
// locally, evaluated by the local ux-guard process, and saved only on request.

const TOKEN_KEY = 'ux-guard-review-token';
const TABS = [
  'summary',
  'use-cases',
  'coverage',
  'preview',
  'ui-patterns',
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
const SEMANTIC_STATUS_LABELS = {
  'adequately-covered': 'Coverage adequate',
  'revision-proposed': 'Revision proposed',
  'revision-saved': 'Revision saved',
  'needs-reconciliation': 'Needs reconciliation',
  'distinct-proposal': 'Distinct proposal',
  'supporting-workflow': 'Supporting workflow',
  excluded: 'Excluded',
};
const TIERS = ['primary', 'secondary', 'tertiary'];
const EFFECTS = ['read', 'create', 'change'];
const TEXT_FIELDS = [
  ['title', 'Title', 'input'],
  ['persona', 'Persona', 'input'],
  ['goal', 'Goal', 'textarea'],
  ['success', 'Success outcome', 'textarea'],
  ['rationale', 'Rationale', 'textarea'],
];
const FIELD_LABELS = Object.fromEntries(TEXT_FIELDS.map(([field, label]) => [field, label]));
Object.assign(FIELD_LABELS, { tier: 'Tier', effect: 'Effect', narrativeJourneys: 'User journeys' });
const DEFINITION_HELP = {
  persona: 'Whose problem are we solving? Name the primary user and the context that matters to this task.',
  goal: 'What is this person trying to accomplish?',
  success: 'What gets better for the customer, and how will we know? Describe an observable result, not a feature or a step.',
  rationale: 'Explain why this use case exists as distinct product intent or where its scope ends. Do not restate the goal or success outcome. Route observations, implementation defects, and discovery criticism belong in Assessment evidence.',
};
const AUTHOR_USE_CASE_PROMPT = 'Help me author a ux-guard use case for this repository. Interview me about the persona, the customer outcome and how we will know it happened, and the user journey. Stage the definition for review without approving or activating it.';
const USE_CASE_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const NAV_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;

const session = {
  token: null,
  data: null,
  review: null,
  dirty: false,
  tab: 'summary',
  useCase: null,
  subject: null,
  raw: new Map(),
  fieldErrors: new Map(),
  open: new Set(),
  filters: {
    useCases: { text: '', status: 'all', outcome: 'all' },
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
  patternSaveIssuesVisible: false,
  patternVisualStates: new Map(),
  patternVisualFailures: new Set(),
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
  patternContextDiagnosticsOpen: new Set(),
  patternContextDiagnosticVisibleLimit: 20,
  patternEvidenceVisibleLimit: 20,
  patternEvidencePatternId: null,
  patternFilters: {
    text: '',
    type: 'catalog',
    category: 'all',
    status: 'all',
    relevance: 'all',
  },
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

function announce(message) {
  const status = document.getElementById('status');
  status.textContent = '';
  window.setTimeout(() => {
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
    renderAll();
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
  window.clearTimeout(session.evalTimer);
  session.useCaseSaving = true;
  renderHeader();
  try {
    const data = await api('/api/save', { review: session.review });
    session.data = data;
    session.review = structuredClone(data.review);
    session.dirty = false;
    session.audit = null;
    session.auditError = null;
    session.lastSave = data.saved;
    session.useCaseSaving = false;
    hideError();
    const confirmationMessage =
      `Saved revision ${data.saved.revision} at ${data.saved.savedAt} to ${data.saved.path}. ` +
      `${data.state.summary.proposals.decided} definition decision${data.state.summary.proposals.decided === 1 ? ' is' : 's are'} now authoritative in the saved review. ` +
      'The active catalog and enforcement were not changed.';
    session.useCaseSaveMessage = confirmationMessage;
    renderAll();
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
  session.tab = name;
  for (const tab of TABS) {
    const button = document.getElementById(`tab-${tab}`);
    const panel = document.getElementById(`panel-${tab}`);
    const selected = tab === name;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
    panel.hidden = !selected;
  }
  if (focus) document.getElementById(`tab-${name}`).focus();
  if (route) writeRoute({ push });
  if (name === 'audit') loadAudit();
  if (session.data) renderHeader();
}

function routeHash() {
  const route = new URLSearchParams();
  if (session.tab !== 'summary') route.set('tab', session.tab);
  if (session.tab === 'use-cases' && session.useCase) {
    route.set('use-case', session.useCase);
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
  if (session.tab === 'ui-patterns' && session.patternId) {
    route.set('pattern', session.patternId);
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
    const index = TABS.indexOf(session.tab);
    const moves = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: TABS.length - 1 };
    if (!(event.key in moves)) return;
    event.preventDefault();
    selectTab(TABS[(moves[event.key] + TABS.length) % TABS.length], {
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
    session.useCase = scope.slice('use-case:'.length);
    selectTab('use-cases', { push: true });
    renderUseCases();
    document.querySelector(`[data-focus-key="use-case:${CSS.escape(session.useCase)}"]`)?.focus();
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
  renderIdentity();
  renderSummary();
  renderUseCases();
  renderCoverage();
  renderPreview();
  renderUiPatterns();
  renderAudit();
}

function currentRerunHandoff() {
  return session.data?.rerunHandoff ?? session.audit?.rerunHandoff ?? null;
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
  const refresh = session.data.auditRefresh ?? session.audit?.auditRefresh;
  const error = session.data.rerunHandoffError;
  banner.className = 'banner audit-refresh-banner';
  banner.setAttribute('aria-labelledby', 'audit-refresh-banner-title');
  banner.hidden = false;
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
    handoff
      ? h(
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
        )
      : null,
  );
}

function renderHeader() {
  if (!session.data) return;
  const { paths } = session.data;
  document.getElementById('repo-line').textContent =
    `Candidate ${paths.candidate} · Review decisions ${paths.review} · Catalog ${paths.catalog}`;
  const patternSurface = session.tab === 'ui-patterns';
  const patternIssues =
    patternSurface && session.patternReview
      ? patternReviewValidationIssues()
      : [];
  const saveState = document.getElementById('save-state');
  saveState.className = 'save-state';
  if (patternSurface) {
    if (session.patternDirty) {
      saveState.textContent =
        '● Pattern review has unsaved changes' +
        (patternIssues.length
          ? ` · ${patternIssues.length} issue${patternIssues.length === 1 ? '' : 's'} to resolve`
          : '');
      saveState.classList.add('unsaved');
    } else if (session.data.patterns?.saved) {
      saveState.textContent =
        `Pattern review revision ${session.patternReview?.revision ?? 0} saved · ` +
        'catalog preview inactive';
      saveState.classList.add('saved');
    } else {
      saveState.textContent = 'Pattern review not saved yet';
    }
  } else {
    if (session.dirty) {
      saveState.textContent = '● Use-case review has unsaved changes';
      saveState.classList.add('unsaved');
    } else if (session.data.saved) {
      saveState.textContent =
        `Use-case review revision ${session.review.revision} saved · ` +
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
  save.setAttribute(
    'aria-describedby',
    patternSurface &&
      session.patternSaveIssuesVisible &&
      patternIssues.length
      ? 'save-state save-issues'
      : 'save-state',
  );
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
            text: `Review ${issue.patternName}`,
            onclick: () => focusPatternReviewIssue(issue),
          }),
        ),
      ),
    ),
  );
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
    banner.replaceChildren(
      h('strong', { text: 'This candidate is stale. ' }),
      'You can keep reviewing and saving, but catalog activation is blocked until a fresh candidate is prepared. ',
      h('ul', {}, identity.reasons.map((reason) => h('li', { text: reason }))),
    );
  } else if (identity.status === 'moved') {
    banner.classList.add('info');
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
      h('h3', { text: 'Discovered use-case definitions' }),
      h(
        'p',
        { class: 'muted' },
        `${summary.definitions.completeProposals} complete proposal${summary.definitions.completeProposals === 1 ? '' : 's'} · `,
        `${summary.definitions.incompleteDrafts} incomplete draft${summary.definitions.incompleteDrafts === 1 ? '' : 's'} · `,
        `${summary.definitions.decisionsNeeded} decision${summary.definitions.decisionsNeeded === 1 ? '' : 's'} still needed`,
      ),
      h(
        'div',
        { class: 'progress-row' },
        h('label', { for: 'proposal-progress', text: `${summary.proposals.decided} of ${summary.proposals.total} definitions decided` }),
        h('progress', { id: 'proposal-progress', max: String(Math.max(1, summary.proposals.total)), value: String(summary.proposals.decided) }),
      ),
      h(
        'ul',
        { class: 'inline-list' },
        h(
          'li',
          {},
          badge(
            `Approved definitions: ${
              summary.proposals.approve +
              summary.definitions.approvedRevisedProposals +
              summary.definitions.acceptedCompletedDrafts
            }`,
            actionTone('approve'),
          ),
        ),
        ['reject', 'merge', 'split', 'pending'].map((action) =>
          h('li', {}, badge(`${ACTION_LABELS[action]}: ${summary.proposals[action]}`, actionTone(action))),
        ),
        h(
          'li',
          {},
          badge(`Approved completed drafts: ${summary.definitions.acceptedCompletedDrafts}`, actionTone('revise')),
        ),
        h(
          'li',
          {},
          badge(
            `Approved owner-added: ${summary.proposals.approvedAdded}`,
            'ok',
          ),
        ),
        summary.proposals.pendingAdded
          ? h(
              'li',
              {},
              badge(
                `Undecided owner-added: ${summary.proposals.pendingAdded}`,
                'warn',
              ),
            )
          : null,
        h('li', {}, badge(`Split parts: ${summary.proposals.splitParts}`, 'info')),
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

function useCaseMatches(item) {
  const filter = session.filters.useCases;
  const action = actionOf(item);
  if (filter.status === 'issues' && !item.issues.length && !item.omitted.length) return false;
  if (filter.status === 'approved') {
    if (!['approve', 'revise', 'add', 'revise-existing'].includes(action)) {
      return false;
    }
  } else if (filter.status.startsWith('semantic:')) {
    if (item.semanticStatus !== filter.status.slice('semantic:'.length)) {
      return false;
    }
  } else if (!['all', 'issues'].includes(filter.status) && action !== filter.status) {
    return false;
  }
  if (filter.outcome !== 'all' && (item.effective.outcome ?? '') !== filter.outcome) return false;
  const text = filter.text.trim().toLowerCase();
  const searchable = [
    item.id,
    item.effective.title,
    item.effective.persona,
    item.effective.goal,
    item.effective.success,
    ...journeysFor(item.effective.narrativeJourneys).map(({ title }) => title),
    SEMANTIC_STATUS_LABELS[item.semanticStatus],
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

function renderUseCases() {
  const panel = document.getElementById('panel-use-cases');
  rerender(panel, () => {
    const { useCases, outcomes, summary } = state();
    const filter = session.filters.useCases;
    const visible = useCases.filter(useCaseMatches);
    const filterActive =
      filter.text.trim() ||
      filter.status !== 'all' ||
      filter.outcome !== 'all';
    if (!session.useCase || !useCases.some(({ id }) => id === session.useCase)) {
      session.useCase =
        useCases.find((item) => actionOf(item) === 'pending')?.id ??
        useCases[0]?.id ??
        null;
    } else if (
      filterActive &&
      !visible.some(({ id }) => id === session.useCase)
    ) {
      session.useCase = visible[0]?.id ?? null;
    }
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
        summary:
          'Active authoritative definitions. Active catalog intent and coverage reconciliation are shown separately.',
        items: visibleExisting,
      },
      {
        id: 'proposals-and-additions',
        title: 'Proposals and owner additions',
        summary:
          'Assessment proposals and use cases added during this review.',
        items: visibleProposals,
      },
    ].filter((group) => group.items.length);
    const filters = h(
      'div',
      { class: 'filters', role: 'group', 'aria-label': 'Filter use cases' },
      h('label', { for: 'use-case-search', text: 'Search' }),
      h('input', {
        id: 'use-case-search',
        type: 'search',
        'data-focus-key': 'use-case-search',
        value: filter.text,
        oninput: (event) => {
          filter.text = event.target.value;
          renderUseCases();
        },
      }),
      h('label', { for: 'use-case-status', text: 'Status' }),
      h(
        'select',
        {
          id: 'use-case-status',
          'data-focus-key': 'use-case-status',
          value: filter.status,
          onchange: (event) => {
            filter.status = event.target.value;
            renderUseCases();
          },
        },
        h('option', { value: 'all', text: 'All statuses' }),
        h('option', { value: 'issues', text: 'Has warnings or blockers' }),
        h('option', { value: 'pending', text: ACTION_LABELS.pending }),
        h('option', { value: 'approved', text: 'Approved definitions' }),
        Object.entries(SEMANTIC_STATUS_LABELS).map(([value, text]) =>
          h('option', { value: `semantic:${value}`, text }),
        ),
        ['reject', 'merge', 'split'].map((value) => h('option', { value, text: ACTION_LABELS[value] })),
      ),
      outcomes.length > 1
        ? [
            h('label', { for: 'use-case-outcome', text: 'Outcome group' }),
            h(
              'select',
              {
                id: 'use-case-outcome',
                'data-focus-key': 'use-case-outcome',
                value: filter.outcome,
                onchange: (event) => {
                  filter.outcome = event.target.value;
                  renderUseCases();
                },
              },
              h('option', { value: 'all', text: 'All outcomes' }),
              outcomes.map((group) => h('option', { value: group.id, text: group.title })),
            ),
          ]
        : null,
    );
    const { candidate, review, preview } = session.data.paths;
    const authoringPrompt = `${AUTHOR_USE_CASE_PROMPT} Use these repository-relative review paths: ${JSON.stringify({ candidate, review, preview })}.`;
    const inbox = h(
      'div',
      { class: 'inbox', 'data-scroll-key': 'use-case-inbox', onkeydown: listKeys },
      h(
        'div',
        { class: 'progress-row' },
        h('label', {
          for: 'inbox-progress',
          text:
            `${summary.proposals.decided} of ${summary.proposals.total} proposal decisions complete · ` +
            `${summary.definitions.active} existing catalog definitions · ` +
            `showing ${visible.length} of ${useCases.length} ` +
            `(${visibleExisting.length} existing, ${visibleProposals.length} proposals/additions)`,
        }),
        h('progress', { id: 'inbox-progress', max: String(Math.max(1, summary.proposals.total)), value: String(summary.proposals.decided) }),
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
      groups.length === 0 ? h('p', { text: 'No use cases match these filters.' }) : null,
      groups.map((group) =>
        h(
          'section',
          { class: 'group', 'aria-labelledby': `use-case-group-${group.id}` },
          h('h3', {
            id: `use-case-group-${group.id}`,
            text: `${group.title} (${group.items.length} shown)`,
          }),
          group.summary ? h('p', { class: 'muted', text: group.summary }) : null,
          h(
            'ul',
            { class: 'item-list', 'aria-label': `${group.title} use cases` },
            group.items.map((item) =>
              h(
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
                    item.definitionStatus === 'draft' && actionOf(item) === 'pending'
                      ? badge('Incomplete draft', 'warn')
                      : null,
                    item.semanticStatus
                      ? badge(
                          SEMANTIC_STATUS_LABELS[item.semanticStatus] ??
                            item.semanticStatus,
                          item.semanticStatus === 'needs-reconciliation'
                            ? 'danger'
                            : item.semanticStatus === 'revision-proposed'
                              ? 'warn'
                              : 'info',
                        )
                      : null,
                    badge(actionLabel(item), actionTone(actionOf(item))),
                    item.issues.some(({ severity }) => severity === 'error') || item.omitted.length ? badge('Needs attention', 'danger') : null),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    const selected = useCases.find(({ id }) => id === session.useCase);
    return [
      h('h2', { text: 'Use cases' }),
      h('p', {
        class: 'muted',
        text: 'Existing active definitions, assessment proposals, and owner additions are searchable together. Choose one to inspect coverage, reconcile overlap, or revise it safely.',
      }),
      mainAuditStatusCard('use-cases', {
        useCaseId: auditRowForUseCase(session.useCase)
          ? session.useCase
          : null,
      }),
      filters,
      h('div', { class: 'master-detail' }, inbox, selected ? useCaseDetail(selected) : h('p', { text: 'There are no use cases to review.' })),
    ];
  });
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
    changed(
      decision.action === 'revise'
        ? 'The approved revision now applies to the edited active definition.'
        : 'Existing-definition revision draft updated.',
    );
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
  const describedBy = [
    helpId,
    error ? `${id}-error` : null,
    ['candidate', 'existing'].includes(item.origin) &&
    !sameValue(current, proposed)
      ? `${id}-proposed`
      : null,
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
    h('label', {
      for: id,
      text: field === 'rationale' ? 'Rationale (product intent)' : field === 'success' ? 'Customer outcome (success)' : label,
    }),
    help
      ? h('p', {
          id: helpId,
          class: 'hint',
          text: help,
        })
      : null,
    h(kind, {
      id,
      'data-focus-key': id,
      value,
      readonly: !editable,
      'aria-invalid': error ? 'true' : null,
      'aria-describedby': describedBy || null,
      rows: kind === 'textarea' ? '2' : null,
      oninput: onInput,
    }),
    ['candidate', 'existing'].includes(item.origin) &&
    !sameValue(current, proposed)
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
      h(key === 'steps' ? 'textarea' : 'input', {
        id: controlId,
        'data-focus-key': controlId,
        readonly: !editable,
        rows: key === 'steps' ? '3' : null,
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
    h('legend', { text: 'User journeys' }),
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
      rows: '3',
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
      h('li', { text: 'The source title, persona, goal, success outcome, tier, and effect do not replace the target definition.' }),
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
  changed(`${item.proposed.title}: revision reset to the active catalog definition.`);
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
      'aria-describedby': `decision-${value}-help`,
      onchange,
    }),
    h('label', { for: `decision-${value}`, text: label }),
    h(
      'p',
      {
        id: `decision-${value}-help`,
        class: disabled ? 'hint unavailable' : 'hint',
      },
      help,
      guidance,
    ),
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
  return h(
    'section',
    {
      class: `callout ${item.semanticStatus === 'needs-reconciliation' ? 'danger' : 'info'}`,
      'aria-labelledby': 'semantic-overlap-title',
    },
    h('h4', {
      id: 'semantic-overlap-title',
      text:
        item.semanticStatus === 'needs-reconciliation'
          ? 'Semantic reconciliation required'
          : 'Semantic reconciliation',
    }),
    item.semanticOverlaps.map((overlap) => {
      const otherId =
        item.origin === 'existing' ? overlap.sourceId : overlap.targetId;
      const unresolved = overlap.resolution === 'unresolved';
      return h(
        'div',
        { class: 'semantic-overlap' },
        h('p', {},
          h('strong', {
            text: `${overlap.confidence === 'high' ? 'High-confidence' : 'Possible'} overlap with ${otherId}. `,
          }),
          unresolved
            ? 'Choose whether this revises the stable definition or remains distinct.'
            : `Resolution: ${SEMANTIC_STATUS_LABELS[overlap.resolution] ?? overlap.resolution}.`,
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
          : null,
      );
    }),
    item.reconciliations?.map((record) =>
      h(
        'p',
        { class: 'hint' },
        `Trace: ${record.sourceId} → ${record.targetId} · ${record.disposition} · ${record.status}.`,
      ),
    ),
  );
}

function existingDefinitionDecision(item, hasFieldErrors) {
  const decision = existingDecisionFor(item.id);
  if (!decision) {
    return h(
      'div',
      { class: 'decision' },
      h('p', {
        class: `callout ${item.semanticStatus === 'needs-reconciliation' ? 'warn' : 'ok'}`,
        text:
          item.semanticStatus === 'needs-reconciliation'
            ? 'This active definition needs semantic reconciliation before another overlapping definition can be accepted.'
            : 'This approved intent is already in the Active catalog, so there is no Approve button. Coverage adequate records reconciliation separately. Revise this use case creates review intent; the active definition remains unchanged until that revision is approved.',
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
  const canApprove =
    !hasFieldErrors &&
    item.changedFields.length > 0 &&
    item.draftCompleteness.complete;
  return h(
    'fieldset',
    { class: 'decision' },
    h('legend', { text: 'Existing-definition revision' }),
    definitionDecisionOption({
      value: 'pending',
      label: 'Keep revision as draft',
      help:
        'Save the edited revision without making it authoritative saved intent yet.',
      checked: actionOf(item) === 'pending',
      onchange: () => {
        decision.action = 'pending';
        changed(`${item.effective.title}: revision remains a draft.`);
      },
    }),
    definitionDecisionOption({
      value: 'revise-existing',
      label: 'Approve revised use case',
      help:
        'Keep the stable ID and mappings while making the edited definition authoritative saved review intent. Catalog activation and enforcement remain separate.',
      guidance: missingFieldGuidance(
        item.draftCompleteness,
        'Available when',
      ),
      disabled: !canApprove,
      checked: actionOf(item) === 'revise-existing',
      onchange: () => approveExistingRevision(item),
    }),
    h('p', {
      class: `callout ${actionOf(item) === 'revise-existing' ? 'ok' : 'warn'}`,
      text:
        actionOf(item) === 'revise-existing'
          ? 'Approved stable-ID revision. Saving records authoritative revised intent without activating it.'
          : 'Revision draft only. Saving preserves the draft but does not replace active intent.',
    }),
    h('button', {
      type: 'button',
      class: 'secondary',
      'data-focus-key': 'reset-existing-revision',
      text: 'Reset to active definition',
      onclick: () => resetExistingRevision(item),
    }),
  );
}

function useCaseDetail(item) {
  const action = actionOf(item);
  const title = fieldValue(item, 'title') ?? item.id;
  const targets = item.origin === 'candidate' ? mergeTargets(item) : [];
  const decisionNote = item.origin === 'candidate' ? decisionFor(item.id).note ?? '' : '';
  const subjects = state().subjects.filter((subject) => item.subjects.includes(subject.key));
  const idKey = rawKey(item.id, 'id');
  const idError = session.fieldErrors.get(idKey);
  const hasFieldErrors = [...session.fieldErrors.keys()].some((key) => key.startsWith(`${item.id}:`));
  const mergeOpen = session.mergeFor === item.id || action === 'merge';
  const incompleteSource = item.definitionStatus === 'draft';
  const actions = [
    {
      value: 'pending',
      label: 'Keep undecided',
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
        badge(actionLabel(item, action), actionTone(action)),
      ),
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
    ['candidate', 'existing'].includes(item.origin) &&
    item.changedFields.length
      ? h(
          'section',
          { class: `draft-revision ${action === 'pending' ? 'pending' : 'accepted'}`, 'aria-labelledby': 'draft-revision-title' },
          h('h4', {
            id: 'draft-revision-title',
            text:
              action === 'pending'
                ? item.origin === 'existing'
                  ? 'Existing-definition revision · still a draft'
                  : incompleteSource
                  ? 'Draft completion · still Undecided'
                  : 'Draft revision · still Undecided'
                : item.origin === 'existing'
                  ? 'Approved stable-ID revision'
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
          item.origin === 'candidate'
            ? h('button', {
                type: 'button',
                class: 'secondary',
                'data-focus-key': 'reset-draft',
                text: incompleteSource ? 'Reset to discovery draft' : 'Reset to assessment proposal',
                onclick: () => resetDraft(item),
              })
            : null,
        )
      : null,
    item.issues.length || item.omitted.length
      ? h(
          'ul',
          { class: 'issue-list' },
          item.issues.map((issue) => h('li', { class: issue.severity }, badge(issue.severity === 'error' ? 'Blocking' : 'Warning', issue.severity === 'error' ? 'danger' : 'warn'), ' ', issue.message)),
          item.omitted.map((reason) => h('li', { class: 'error' }, badge('Not in catalog', 'danger'), ` ${reason}`)),
        )
      : null,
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
                    h('li', {}, h('button', { type: 'button', class: 'link', 'data-focus-key': `open-part:${part}`, text: `Edit ${part}`, onclick: () => { session.useCase = part; renderUseCases(); document.getElementById('detail-title')?.focus(); } })),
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
        ? existingDefinitionDecision(item, hasFieldErrors)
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
                  label: 'Keep undecided',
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
            text: item.origin === 'existing'
              ? action === 'pending'
                ? 'Edit the existing definition while this remains a revision draft, then choose “Approve revised use case.” Unchanged fields retain the active catalog value.'
                : 'The stable-ID revision shown is approved saved-review intent. Existing starts and mappings remain unless this revision explicitly changes them.'
              : item.origin === 'added'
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
      listControl(item, 'requirements', 'Requirements', 'One requirement per line.'),
      listControl(item, 'gaps', 'Known gaps', 'One gap per line.'),
    ),
    h(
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
          : h('p', { class: 'muted', text: item.omitted.length ? `Not included: ${item.omitted.join('; ')}` : action === 'pending' ? 'Not included until a decision is made.' : 'Not included in the catalog.' }),
      ),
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

async function loadAudit({ force = false } = {}) {
  if (!session.data || !session.data.saved || session.auditLoading) {
    renderAudit();
    return;
  }
  if (session.audit && !force) {
    renderAudit();
    return;
  }
  session.auditLoading = true;
  session.auditError = null;
  renderAudit();
  try {
    session.audit = await api('/api/audit');
    session.data.rerunHandoff = session.audit.rerunHandoff;
    session.data.auditRefresh = session.audit.auditRefresh;
    session.data.rerunHandoffError = null;
    renderAuditRefreshBanner();
    announce(
      `Advisory audit loaded for saved revision ${session.audit.audit.provenance.review.revision}. Nothing was enforced.`,
    );
  } catch (error) {
    session.auditError = error.message;
  } finally {
    session.auditLoading = false;
    renderAudit();
    renderUseCases();
    renderCoverage();
    renderPreview();
    renderUiPatterns();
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

const PATTERN_STATUS_HELP = {
  candidate: 'Pending classification; never reported as compliant.',
  approved:
    'Approves this semantic family and accepts current valid element evidence except recorded variant or observation exceptions. Future new or changed element evidence reopens review.',
  prohibited: 'Matching usages become violations.',
  'tolerated-debt':
    'Existing reviewed limits remain visible debt; growth is a violation.',
};

const EVIDENCE_DISPOSITION_LABELS = {
  misclassified: 'Misclassified',
  'not-enough-evidence': 'Not enough element evidence',
};

const EVIDENCE_STATUS_LABELS = {
  inherited: 'Inherited',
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
        semanticPatternName: pattern.name,
        relationship: relationship.relationship,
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
      decisionSaved:
        Boolean(session.data.patterns.saved) &&
        JSON.stringify(session.data.patterns.review.decisions[pattern.id] ?? null) ===
          JSON.stringify(decision ?? null),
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
      decisionSaved: true,
      useCaseRelevance: patternUseCaseRelevance(pattern.id),
    };
  });
  return [...reviewPatterns, ...implementationVariants];
}

function patternTone(status) {
  return {
    approved: 'ok',
    prohibited: 'danger',
    'tolerated-debt': 'warn',
    candidate: 'info',
  }[status];
}

function patternMatches(pattern) {
  const { text, type, category, status, relevance } =
    session.patternFilters;
  if (!patternInReviewView(pattern, type)) return false;
  if (category !== 'all' && pattern.category !== category) return false;
  if (status !== 'all' && pattern.status !== status) return false;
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
      pattern.name,
      pattern.description,
      pattern.purpose,
      pattern.canonicalImplementation?.component,
      pattern.canonicalImplementation?.visualStyle,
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

function patternInReviewView(pattern, type) {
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
  if (pattern.patternType === 'implementation-variant') {
    return `Implementation evidence ${pattern.displayOrder ?? ''}`.trim();
  }
  return pattern.name;
}

function patternTypeLabel(pattern) {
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
    session.patternEvidenceVisibleLimit = 20;
    session.patternContextDiagnosticVisibleLimit = 20;
    session.patternEvidencePatternId = id;
  }
  session.patternId = id;
  writeRoute({ push });
  renderUiPatterns();
  if (focus) {
    document
      .querySelector(`[data-focus-key="pattern:${CSS.escape(id)}"]`)
      ?.focus();
  }
}

function editPattern(id, field, value) {
  const pattern = effectivePatterns().find((entry) => entry.id === id);
  if (!pattern) return;
  if (
    field === 'status' &&
    value === 'approved' &&
    pattern.status !== 'approved' &&
    isSemanticPattern(pattern)
  ) {
    acceptCurrentFamilyEvidenceForApproval(pattern);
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

function elementEvidenceAssets(pattern) {
  return contextAssets(pattern).filter(
    (asset) => contextEvidenceMode(asset) === 'element-observation',
  );
}

function contextDiagnosticAssets(pattern) {
  return contextAssets(pattern).filter(
    (asset) => contextEvidenceMode(asset) !== 'element-observation',
  );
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

function acceptCurrentFamilyEvidenceForApproval(pattern) {
  const evidenceReview = ensurePatternEvidenceReview(pattern);
  if (!evidenceReview.familyDefault) {
    evidenceReview.familyDefault = {
      disposition: 'correct',
      rationale: null,
    };
  }
  return evidenceReview;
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
  } else if (evidenceReview) {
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
) {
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
  const states = proofs.map((asset) =>
    evidenceDecisionState(pattern, asset),
  );
  const blocking = states.filter(
    ({ status, flagged, source }) =>
      (flagged && !(status === 'correct' && source === 'observation')) ||
      [
        'unreviewed',
        'not-enough-evidence',
        'new',
        'conflict',
      ].includes(status),
  );
  const currentIds = new Set(
    states.map(({ current }) => current.observationId),
  );
  const missing = Object.entries(entry.snapshot)
    .filter(
      ([id, snapshot]) =>
        snapshot.evidenceMode === 'element-observation' &&
        !currentIds.has(id),
    )
    .map(([id]) => id);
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
      (id) => currentVariantIds.has(id) && !proofVariantIds.has(id),
    );
    if (proofs.length === 0) {
      issues.push({
        patternId: pattern.id,
        patternName: patternPrimaryName(pattern),
        count: 1,
        summary: 'Not enough element evidence',
        remediation:
          'Collect at least one visible, paint-attested element observation. Checkpoint context cannot support approval.',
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
    if (blocking.length || missing.length || missingVariants.length) {
      issues.push({
        patternId: pattern.id,
        patternName: patternPrimaryName(pattern),
        count: blocking.length + missing.length + missingVariants.length,
        summary: 'element evidence records block aggregate approval',
        remediation:
          'Review the flagged, changed, new, insufficient, or missing element evidence and record only the necessary exceptions.',
        focusKey: `family-evidence-disposition:${pattern.id}`,
      });
    }
  }
  return issues;
}

function patternReviewValidationIssues() {
  return effectivePatterns()
    .filter(
      (pattern) =>
        isSemanticPattern(pattern) && !isSupersededPattern(pattern),
    )
    .flatMap((pattern) => evidenceDecisionValidation(pattern));
}

function focusPatternReviewIssue(issue) {
  session.patternFilters.text = '';
  session.patternFilters.type = 'catalog';
  session.patternFilters.category = 'all';
  session.patternFilters.status = 'all';
  session.patternFilters.relevance = 'all';
  session.patternId = issue.patternId;
  writeRoute({ push: true });
  renderUiPatterns();
  const control = issue.focusKey
    ? document.querySelector(
        `[data-focus-key="${CSS.escape(issue.focusKey)}"]`,
      )
    : document.getElementById(issue.focusId);
  for (let ancestor = control?.parentNode; ancestor; ancestor = ancestor.parentNode) {
    if (ancestor.tagName === 'DETAILS') ancestor.setAttribute('open', '');
  }
  control?.scrollIntoView?.({ block: 'center' });
  control?.focus();
}

async function savePatternReview() {
  if (!session.patternDirty || !session.patternReview) return;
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
  renderHeader();
  try {
    const data = await api('/api/patterns/save', {
      review: session.patternReview,
    });
    session.data.patterns = data.patterns;
    session.patternReview = structuredClone(data.review);
    session.patternDirty = false;
    session.patternSaving = false;
    session.patternSaveMessage =
      `Saved pattern review revision ${data.saved.revision} to ${data.saved.path}. ` +
      'The catalog preview was synchronized; policy and enforcement remain inactive.';
    hideError();
    renderAll();
    announce(session.patternSaveMessage);
    document.getElementById('save-confirmation')?.focus();
  } catch (error) {
    session.patternSaving = false;
    showError(`The UI-pattern review was not saved: ${error.message}`);
    renderHeader();
  }
}

function saveActiveReview() {
  if (session.tab === 'ui-patterns') return savePatternReview();
  return save();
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
            text: PATTERN_STATUS_HELP[status],
          }),
        );
      }),
    ),
    h(
      'div',
      { class: 'pattern-decision-fields' },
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
        value: pattern.allowedContexts.join('\n'),
        'data-focus-key': `pattern-contexts:${pattern.id}`,
        oninput: (event) =>
          editPattern(
            pattern.id,
            'allowedContexts',
            event.currentTarget.value
              .split('\n')
              .map((value) => value.trim())
              .filter(Boolean),
          ),
      }),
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
  const crop = asset.crop;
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

function groupContextEvidence(assets) {
  const groups = new Map();
  for (const asset of assets) {
    const source = asset.source ?? {};
    const checkpointIdentity = [
      source.useCaseId,
      source.journeyId,
      source.checkpoint,
      source.route,
    ].map((value) => value ?? 'unknown');
    const key = JSON.stringify([
      ...checkpointIdentity,
      asset.sha256 ?? asset.path ?? asset.id,
    ]);
    const group = groups.get(key) ?? {
      key,
      checkpoint: asset,
      observations: [],
    };
    group.observations.push(asset);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function visibleCheckpointObservations(group) {
  if (
    group.observations.length <= 4 ||
    session.patternExpandedObservationGroups.has(group.key)
  ) {
    return group.observations;
  }
  const representatives = [];
  const signatures = new Set();
  for (const asset of group.observations) {
    const signature = JSON.stringify([
      asset.source?.patternVariantId ?? 'unmatched',
      asset.source?.runtime?.component ?? 'unknown',
      contextEvidenceMode(asset),
    ]);
    if (signatures.has(signature)) continue;
    signatures.add(signature);
    representatives.push(asset);
  }
  for (const asset of group.observations) {
    if (representatives.length >= 4) break;
    if (!representatives.includes(asset)) representatives.push(asset);
  }
  return representatives;
}

function runtimeAccessibleText(asset) {
  const accessibility = asset.source?.runtime?.accessibility ?? {};
  return (
    accessibility.ariaLabel ??
    accessibility.title ??
    accessibility.text ??
    asset.source?.runtime?.text ??
    null
  );
}

function reviewFocusRect(asset) {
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
  const element = asset.crop;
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
        context.save();
        context.fillStyle = 'rgba(255, 193, 7, 0.18)';
        context.strokeStyle = '#ffc107';
        context.lineWidth = 3;
        context.fillRect(
          crop.highlight.x,
          crop.highlight.y,
          Math.max(1, crop.highlight.width),
          Math.max(1, crop.highlight.height),
        );
        context.strokeRect(
          crop.highlight.x,
          crop.highlight.y,
          Math.max(1, crop.highlight.width),
          Math.max(1, crop.highlight.height),
        );
        context.restore();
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
    canvas,
    crop.contextual
      ? h('span', {
          class: 'muted compact pattern-element-context-label',
          text:
            'Context crop — highlighted rectangle is the attested element.',
        })
      : null,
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
            session.patternVisualFailures.add(asset.id);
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
            session.patternVisualFailures.add(asset.id);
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

function evidenceDispositionOptions(scope = 'observation') {
  const inherited = {
    family:
      'No family-wide decision — review variants individually',
    variant:
      'No variant-wide decision — use the family decision',
    observation:
      'No observation exception — use variant or family decision',
  }[scope];
  const correct = {
    family: 'Accept current family evidence',
    variant: 'Accept current variant evidence',
    observation: 'Accept this observation',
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
          candidate.id !== pattern.id,
      )
      .sort((left, right) => left.name.localeCompare(right.name))
      .map((candidate) =>
        h('option', {
          value: candidate.id,
          text: candidate.name,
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
  return h(
    'details',
    {
      class: `pattern-evidence-disposition status-${state.status}`,
      'data-evidence-status': state.status,
    },
    h(
      'summary',
      {
        'data-focus-key': `evidence-review:${asset.id}`,
      },
      h('strong', {
        text:
          EVIDENCE_STATUS_LABELS[state.status] ??
          state.status.replaceAll('-', ' '),
      }),
      h('span', {
        class: 'muted',
        text:
          state.source === 'implementation-variant'
            ? ' · inherited from implementation variant'
            : state.source === 'semantic-family'
              ? ' · inherited from semantic family'
            : state.source === 'observation'
              ? ' · observation override'
              : state.flagged
                ? ' · diagnostic flagged'
                : '',
      }),
    ),
    h('p', {
      class: 'muted compact',
      text:
        'This decision applies only to this runtime observation. Inherit uses the stable implementation-variant or semantic-family default.',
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
      evidenceDispositionOptions('observation'),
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
  );
}

function visualFigure(asset, pattern, { primary = false } = {}) {
  const mode =
    asset.kind === 'context'
      ? contextEvidenceMode(asset)
      : null;
  const component = asset.source?.runtime?.component ?? 'Unknown element';
  const accessibleText = runtimeAccessibleText(asset);
  const crop = asset.crop;
  const structureSummary = tableStructureSummary(asset);
  return h(
    'figure',
    { class: `pattern-visual ${primary ? 'primary' : 'thumbnail'}` },
    visualMedia(asset, pattern, { primary }),
    h(
      'figcaption',
      {},
      h('strong', { text: asset.variantLabel }),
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
            class: `pattern-evidence-mode ${mode}`,
            text:
              mode === 'element-observation'
                ? ` · Element observation · ${component}` +
                  `${accessibleText ? ` · ${accessibleText}` : ''}`
                : ' · Context only',
          })
        : null,
      mode === 'element-observation'
        ? h('span', {
            class: 'muted compact pattern-observation-reason',
            text:
              ` · ${asset.source.semanticReason}` +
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
    mode === 'element-observation' &&
    isSemanticPattern(pattern)
      ? evidenceDispositionEditor(pattern, asset)
      : null,
  );
}

function visualLightbox(pattern) {
  const state = session.patternLightbox;
  if (!state || state.patternId !== pattern.id) return null;
  const asset = pattern.visualEvidence?.assets.find(
    ({ id }) => id === state.assetId,
  );
  if (!asset) return null;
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
      session.patternVisualFailures.has(asset.id)
        ? visualMetadataCard(asset)
        : contextEvidenceMode(asset) === 'element-observation'
          ? elementCropContent(
              asset,
              (event) => {
                session.patternVisualFailures.add(asset.id);
                event.currentTarget.parentNode.replaceChildren(
                  visualMetadataCard(asset),
                );
              },
              'lightbox',
            )
          : h(
              'div',
              { class: 'pattern-lightbox-media' },
              h('img', {
                src: patternVisualUrl(asset),
                alt: asset.alt,
                width: asset.width,
                height: asset.height,
                onerror: (event) => {
                  session.patternVisualFailures.add(asset.id);
                  event.currentTarget.parentNode.replaceChildren(
                    visualMetadataCard(asset),
                  );
                },
              }),
              asset.kind === 'context'
                ? h('strong', {
                    class: 'pattern-context-only-label',
                    text:
                      'Context only — not element proof; no owner action required. ' +
                      contextEvidenceDiagnostic(asset),
                  })
                : null,
            ),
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
    return source.patternVariantId ?? 'unmatched implementation';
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
  return state.flagged && state.status !== 'correct'
    ? 'flagged'
    : state.status;
}

function updateEvidenceFilter(field, value) {
  session.patternEvidenceFilters[field] = value;
  session.patternExpandedCheckpoints.clear();
  session.patternExpandedObservationGroups.clear();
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

function evidenceNavigation(pattern, contexts, groups) {
  const filters = session.patternEvidenceFilters;
  const entry = session.patternReview.evidenceReviews?.[pattern.id];
  const currentIds = new Set(contexts.map(({ id }) => id));
  const missing = Object.entries(entry?.snapshot ?? {})
    .filter(
      ([id, snapshot]) =>
        snapshot.evidenceMode === 'element-observation' &&
        !currentIds.has(id),
    )
    .map(([observationId, snapshot]) => ({
      observationId,
      ...snapshot,
    }));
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
  const filteredIds = new Set(filteredContexts.map(({ id }) => id));
  const filteredGroups = groups
    .map((group) => ({
      ...group,
      observations: group.observations.filter(({ id }) =>
        filteredIds.has(id),
      ),
    }))
    .filter(({ observations }) => observations.length);
  initializeEvidenceExpansion(pattern, filteredGroups);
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
  const visible = diagnostics.slice(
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
            visible.map((asset) => visualFigure(asset, pattern)),
          ),
          visible.length < diagnostics.length
            ? h('button', {
                type: 'button',
                class: 'secondary',
                text:
                  `Inspect next ${Math.min(20, diagnostics.length - visible.length)} context records`,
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
  const elementContexts = contexts.filter(
    (asset) => contextEvidenceMode(asset) === 'element-observation',
  );
  const diagnosticContexts = contexts.filter(
    (asset) => contextEvidenceMode(asset) !== 'element-observation',
  );
  const contextGroups = groupContextEvidence(elementContexts);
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
      diagnosticVariantIds.has(patternId) &&
      !proofVariantIds.has(patternId),
  );
  const navigation = evidenceNavigation(
    pattern,
    elementContexts,
    contextGroups,
  );
  const aids = evidence.assets.filter(({ kind }) => kind === 'aid');
  const selectedId =
    session.patternVisualStates.get(pattern.id) ??
    specimens.find(({ state }) => state === 'normal')?.id ??
    specimens[0]?.id;
  const selected =
    specimens.find(({ id }) => id === selectedId) ?? specimens[0];
  return h(
    'section',
    {
      class: 'pattern-visual-gallery',
      'aria-labelledby': 'pattern-visual-title',
    },
    h('h4', { id: 'pattern-visual-title', text: 'Specimen and runtime evidence' }),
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
            id: 'pattern-specimen-title',
            text: 'Canonical specimen evidence',
          }),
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
              `${elementContexts.length} valid element observation` +
              `${elementContexts.length === 1 ? '' : 's'} across ` +
              `${contextGroups.length} hash-bound checkpoint image` +
              `${contextGroups.length === 1 ? '' : 's'}` +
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
                { class: 'callout warning' },
                h('strong', {
                  text:
                    `${navigation.missing.length} previously reviewed observation` +
                    `${navigation.missing.length === 1 ? ' is' : 's are'} missing from current evidence.`,
                }),
                h('p', {
                  class: 'muted compact',
                  text:
                    'Missing evidence remains a reconciliation blocker and is never silently transferred.',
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
              const open =
                session.patternExpandedCheckpoints.has(group.key);
              return h(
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
                      `${group.observations.length} evidence ` +
                      `record${group.observations.length === 1 ? '' : 's'}`,
                  }),
                ),
                open
                  ? [
                      h(
                        'div',
                        { class: 'pattern-visual-thumbnails' },
                        visibleCheckpointObservations(group).map((asset) =>
                          visualFigure(asset, pattern),
                        ),
                      ),
                      group.observations.length > 4
                        ? h('button', {
                            type: 'button',
                            class:
                              'secondary pattern-observation-expansion',
                            'aria-expanded':
                              session.patternExpandedObservationGroups.has(
                                group.key,
                              )
                                ? 'true'
                                : 'false',
                            text:
                              session.patternExpandedObservationGroups.has(
                                group.key,
                              )
                                ? 'Show representative observations'
                                : `Show all ${group.observations.length} observations`,
                            onclick: () => {
                              if (
                                session.patternExpandedObservationGroups.has(
                                  group.key,
                                )
                              ) {
                                session.patternExpandedObservationGroups.delete(
                                  group.key,
                                );
                              } else {
                                session.patternExpandedObservationGroups.add(
                                  group.key,
                                );
                              }
                              renderUiPatterns();
                            },
                          })
                        : null,
                    ]
                  : null,
              );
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
              'Not enough element evidence. No visible, paint-attested runtime element proof is available for this family. Checkpoint context below cannot be accepted by an owner decision.',
          }),
          evidence.contextReason
            ? h('p', { class: 'muted', text: evidence.contextReason })
            : null,
        ),
    contextOnlyDiagnosticsSection(pattern, diagnosticContexts),
    aids.length
      ? h(
          'section',
          {
            class: 'pattern-visual-group',
            'aria-labelledby': 'pattern-aid-title',
          },
          h('h5', {
            id: 'pattern-aid-title',
            text: 'Source-derived aid (not runtime)',
          }),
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
    h('legend', { text: 'Family-wide evidence decision' }),
    h('p', {
      class: 'muted compact',
      text:
        'Use this only when one decision applies to all current valid element proof. Variant defaults and observation exceptions take precedence. Context-only diagnostics are never accepted by this control, and future new or changed element evidence reopens review.',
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
      evidenceDispositionOptions('family'),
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
    { class: 'callout warning' },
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
      evidenceDispositionOptions('variant'),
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
  const exceptions = states.filter(
    ({ status, source }) =>
      source === 'observation' ||
      source === 'implementation-variant' ||
      ['misclassified', 'not-enough-evidence', 'conflict', 'new'].includes(
        status,
      ),
  ).length;
  const blockers = evidenceDecisionValidation(pattern);
  return h(
    'p',
    {
      class:
        `callout compact ` + (blockers.length ? 'warn' : 'ok'),
      text: blockers.length
        ? `Family approval accepted current valid element proof without overwriting ${exceptions} existing exception${exceptions === 1 ? '' : 's'}. ${blockers.reduce((count, issue) => count + issue.count, 0)} evidence issue${blockers.length === 1 ? '' : 's'} remain and must be resolved before saving.`
        : `Family approval accepts ${states.length} current valid element observation${states.length === 1 ? '' : 's'} except ${exceptions} recorded exception${exceptions === 1 ? '' : 's'}. Future new or changed element evidence reopens review.`,
    },
  );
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
        `${issues.length === 1 ? '' : 's'} must be resolved before saving this approval.`,
    }),
    h(
      'ul',
      {},
      issues.map((issue) =>
        h('li', {
          text: `${issue.count} ${issue.summary}. ${issue.remediation}`,
        }),
      ),
    ),
  );
}

function semanticCandidateDetail(pattern) {
  const canonical = pattern.canonicalImplementation;
  const implementationTypes = [
    ...new Set(
      pattern.implementationVariants.map(({ rawName }) =>
        rawName.split(':')[0],
      ),
    ),
  ];
  const proofs = elementEvidenceAssets(pattern);
  const diagnostics = contextDiagnosticAssets(pattern);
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
    h(
      'section',
      { class: 'callout info pattern-evidence-scope' },
      h('h4', { text: 'Decision and evidence scope' }),
      h('p', {
        text:
          `This semantic-family decision covers ${implementationTypes.join(', ') || 'direct runtime observations without a mapped static variant'}. ` +
          'Implementation defaults classify one stable component variant; observation overrides classify only one runtime element.',
      }),
      h('p', {
        class: 'muted compact',
        text:
          `${proofs.length - excluded - unresolved} included valid element proof · ` +
          `${excluded} owner-excluded element evidence · ` +
          `${diagnostics.length} context-only diagnostic${diagnostics.length === 1 ? '' : 's'} · ` +
          `${unresolved} unresolved or flagged element evidence. ` +
          'Prohibited is a family policy decision, never an evidence-error report.',
      }),
      patternApprovalEvidenceSummary(pattern),
      patternEvidenceIssueSummary(pattern),
      h(
        'details',
        { class: 'pattern-advanced-evidence-controls' },
        h('summary', {
          text: 'Advanced family evidence defaults and exceptions',
        }),
        h('p', {
          class: 'muted compact',
          text:
            'Most clean approvals need no additional action. Use these controls only to review a whole family or record variant and observation exceptions.',
        }),
        familyEvidenceDefaultEditor(pattern),
      ),
      missingVariantEvidenceDecisions(pattern),
    ),
    patternVisualGallery(pattern),
    h(
      'section',
      { class: 'pattern-canonical callout info' },
      h('h4', { text: 'Proposed canonical implementation' }),
      h('p', {
        text:
          `${canonical.component} · ${canonical.visualStyle}`,
      }),
      h('p', {
        class: 'muted',
        text: JSON.stringify(canonical.props),
      }),
      canonicalRoleGuidance(canonical),
      h('p', {
        text:
          `${pattern.sourceEvidence.classifiedMemberships} classified of ` +
          `${pattern.sourceEvidence.rawMatcherMemberships} related raw matcher memberships`,
      }),
    ),
    literalRedEvidence(pattern),
    h(
      'div',
      { class: 'pattern-guidance-grid' },
      textList('When to use', pattern.whenToUse),
      textList('When not to use', pattern.whenNotToUse),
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
    textList(
      'Unresolved decisions',
      pattern.unresolvedDecisions,
      pattern.unresolvedDecisions.length ? 'callout warn' : '',
    ),
    semanticImplementationVariants(pattern),
  ];
}

function supersededSemanticDetail(pattern) {
  const all = effectivePatterns();
  const replacements = pattern.supersededBy
    .map((id) => all.find((candidate) => candidate.id === id))
    .filter(Boolean);
  const savedDecision =
    session.patternReview?.decisions?.[pattern.id] ?? null;
  return [
    h(
      'section',
      {
        class: 'callout warning pattern-superseded',
        'aria-labelledby': 'pattern-superseded-title',
      },
      h('h4', {
        id: 'pattern-superseded-title',
        text: 'Superseded · reconciliation required',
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
              'No explicit saved family decision is fabricated. Each replacement begins as independent unresolved owner-review work.',
          }),
      h(
        'ul',
        {},
        replacements.map((replacement) =>
          h(
            'li',
            {},
            h('button', {
              type: 'button',
              class: 'link',
              text: replacement.name,
              onclick: () => selectPattern(replacement.id, { focus: true }),
            }),
          ),
        ),
      ),
      h('p', {
        class: 'muted compact',
        text:
          'This compatibility record is read-only. Severity icons communicate severity; × communicates dismissal. Lifecycle, placement, interaction, and accessibility determine the replacement family.',
      }),
    ),
    patternVisualGallery(pattern),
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

function patternDetail(pattern) {
  if (!pattern) {
    return h(
      'section',
      { class: 'detail', 'aria-label': 'UI-pattern detail' },
      h('p', {
        class: 'muted',
        text: 'Choose a pattern to inspect its matcher, usages, and review decision.',
      }),
    );
  }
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
        text: patternPrimaryName(pattern),
      }),
      isSupersededPattern(pattern)
        ? badge('Superseded', 'warn')
        : badge(
            PATTERN_STATUS_LABELS[pattern.status],
            patternTone(pattern.status),
          ),
    ),
    h('p', {
      class: 'muted',
      text:
        `${patternTypeLabel(pattern)} · ` +
        `${pattern.usages.count} discovered usage${pattern.usages.count === 1 ? '' : 's'}`,
    }),
    patternUseCaseRelevanceDetail(pattern),
    pattern.patternType !== 'implementation-variant'
      ? h('p', { class: 'pattern-purpose', text: pattern.description })
      : null,
    pattern.patternType !== 'implementation-variant' &&
    !isSupersededPattern(pattern)
      ? patternDecisionFieldset(pattern)
      : null,
    ...(isSemanticPattern(pattern)
      ? isSupersededPattern(pattern)
        ? supersededSemanticDetail(pattern)
        : semanticCandidateDetail(pattern)
      : pattern.patternType === 'implementation-variant'
        ? implementationEvidenceDetail(pattern)
        : [patternVisualGallery(pattern)]),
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
    !isSupersededPattern(pattern)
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

function renderUiPatterns() {
  const panel = document.getElementById('panel-ui-patterns');
  if (!panel || !session.data) return;
  rerender(panel, () => {
    if (!session.data.patterns?.available) {
      return [
        h('h2', { text: 'UI patterns' }),
        h('p', {
          class: 'callout info',
          text: session.data.patterns?.reason ?? 'No pattern candidate is available.',
        }),
      ];
    }
    const patterns = effectivePatterns();
    const candidate = session.data.patterns.candidate;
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
    let routed = patterns.find(({ id }) => id === session.patternId);
    if (
      routed?.patternType === 'implementation-variant' &&
      !routed.unmatchedEvidence &&
      routed.supportingPatterns.length
    ) {
      session.patternId = routed.supportingPatterns[0].semanticPatternId;
      routed = patterns.find(({ id }) => id === session.patternId);
    }
    if (
      routed &&
      !patternMatches(routed) &&
      session.patternFilters.text === '' &&
      session.patternFilters.category === 'all' &&
      session.patternFilters.status === 'all' &&
      session.patternFilters.relevance === 'all'
    ) {
      session.patternFilters.type = {
        'semantic-pattern': 'catalog',
        'semantic-control': 'catalog',
        'legacy-review-pattern': 'catalog',
        'reviewed-debt': 'debt',
        'implementation-variant': 'unmatched-evidence',
      }[routed.patternType] ?? 'catalog';
    }
    const filtered = patterns.filter(patternMatches);
    const viewPatterns = patterns.filter((pattern) =>
      patternInReviewView(pattern, session.patternFilters.type),
    );
    if (
      !session.patternId ||
      !filtered.some(({ id }) => id === session.patternId)
    ) {
      session.patternId = filtered[0]?.id ?? patterns[0]?.id ?? null;
    }
    const selected = patterns.find(({ id }) => id === session.patternId);
    const typeCounts = {
      semantic: patterns.filter(
        (pattern) =>
          (isSemanticPattern(pattern) &&
            !isSupersededPattern(pattern)) ||
          pattern.patternType === 'legacy-review-pattern',
      ).length,
      superseded: patterns.filter(isSupersededPattern).length,
      debt: patterns.filter(
        ({ patternType }) => patternType === 'reviewed-debt',
      ).length,
      supporting: patterns.filter(
        ({ patternType, unmatchedEvidence }) =>
          patternType === 'implementation-variant' && !unmatchedEvidence,
      ).length,
      unmatched: patterns.filter(
        ({ patternType, unmatchedEvidence }) =>
          patternType === 'implementation-variant' && unmatchedEvidence,
      ).length,
    };
    const shownUnit = {
      catalog: 'catalog patterns',
      debt: 'reviewed debt categories',
      'unmatched-evidence': 'unmatched evidence records',
    }[session.patternFilters.type];
    const relevanceHierarchy = useCaseRelevance?.hierarchy;
    const journeyCoverage =
      useCaseRelevance?.journeyCoverage?.journeys ?? [];
    const journeyCoverageCounts = Object.fromEntries(
      journeyCoverage.map(({ status }) => status).reduce((counts, status) => {
        counts.set(status, (counts.get(status) ?? 0) + 1);
        return counts;
      }, new Map()),
    );
    const activeRelevanceLabel = {
      all: 'All',
      seen: 'Seen in approved use cases',
      'not-seen': 'Not seen in approved use cases',
    }[session.patternFilters.relevance];
    return [
      h('h2', { text: 'UI patterns' }),
      h('p', {
        text:
          'Review semantic approvable patterns as the catalog. Supporting implementation variants are nested beneath their pattern; unmatched raw evidence and historical debt remain separate. Every candidate remains pending until you choose Approve and Save.',
      }),
      mainAuditStatusCard('ui-patterns', { patternId: session.patternId }),
      h(
        'div',
        { class: 'pattern-summary', 'aria-label': 'UI-pattern summary' },
        ...[
          [typeCounts.semantic, 'approvable patterns'],
          [typeCounts.superseded, 'superseded reconciliation records'],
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
      h(
        'div',
        { class: 'filters pattern-filters' },
        h('label', { for: 'pattern-search', text: 'Search' }),
        h('input', {
          id: 'pattern-search',
          type: 'search',
          value: session.patternFilters.text,
          'data-focus-key': 'pattern-search',
          oninput: (event) => {
            session.patternFilters.text = event.currentTarget.value;
            session.patternId = null;
            renderUiPatterns();
          },
        }),
        h('label', { for: 'pattern-type', text: 'Review view' }),
        h(
          'select',
          {
            id: 'pattern-type',
            value: session.patternFilters.type,
            'data-focus-key': 'pattern-type',
            onchange: (event) => {
              session.patternFilters.type = event.currentTarget.value;
              session.patternId = null;
              renderUiPatterns();
            },
          },
          h('option', {
            value: 'catalog',
            text: 'Pattern catalog',
          }),
          h('option', { value: 'debt', text: 'Reviewed debt' }),
          h('option', {
            value: 'unmatched-evidence',
            text: 'Unmatched/raw evidence',
          }),
        ),
        h('label', { for: 'pattern-category', text: 'Category' }),
        h(
          'select',
          {
            id: 'pattern-category',
            value: session.patternFilters.category,
            'data-focus-key': 'pattern-category',
            onchange: (event) => {
              session.patternFilters.category = event.currentTarget.value;
              session.patternId = null;
              renderUiPatterns();
            },
          },
          h('option', { value: 'all', text: 'All categories' }),
          ...Object.entries(PATTERN_CATEGORY_LABELS).map(([value, label]) =>
            h('option', { value, text: label }),
          ),
        ),
        h('label', { for: 'pattern-status', text: 'Status' }),
        h(
          'select',
          {
            id: 'pattern-status',
            value: session.patternFilters.status,
            'data-focus-key': 'pattern-status',
            onchange: (event) => {
              session.patternFilters.status = event.currentTarget.value;
              session.patternId = null;
              renderUiPatterns();
            },
          },
          h('option', { value: 'all', text: 'All statuses' }),
          ...Object.entries(PATTERN_STATUS_LABELS).map(([value, label]) =>
            h('option', { value, text: label }),
          ),
        ),
        h('label', {
          for: 'pattern-relevance',
          text: 'Use-case relevance',
        }),
        h(
          'select',
          {
            id: 'pattern-relevance',
            value: session.patternFilters.relevance,
            'data-focus-key': 'pattern-relevance',
            'aria-describedby': 'pattern-relevance-help',
            disabled: useCaseRelevance?.status !== 'available',
            onchange: (event) => {
              session.patternFilters.relevance =
                event.currentTarget.value;
              session.patternId = null;
              renderUiPatterns();
            },
          },
          h('option', {
            value: 'all',
            text:
              useCaseRelevance?.status === 'available'
                ? 'All use-case relevance'
                : 'Use-case relevance unavailable',
          }),
          h('option', {
            value: 'seen',
            text: 'Seen in approved use cases',
          }),
          h('option', {
            value: 'not-seen',
            text: 'Not seen in approved use cases',
          }),
        ),
      ),
      h('p', {
        id: 'pattern-relevance-help',
        class: 'muted compact pattern-filter-help',
        text:
          useCaseRelevance?.status === 'available'
            ? '“Seen” requires classified runtime context captured by a successful Browser journey associated with an authoritatively approved use case. Static source inventory, specimens, unresolved observations, and approval without an observation do not qualify. “Not seen” means only that supplied journey evidence did not classify it; the pattern may still exist elsewhere.'
            : `${useCaseRelevance?.reason ?? 'No qualified approved-use-case Browser context evidence is available.'} Static source inventory remains visible but does not qualify as runtime use-case relevance.`,
      }),
      h('p', {
        class: 'callout info pattern-active-filter',
        'aria-live': 'polite',
        text:
          `Active relevance filter: ${activeRelevanceLabel}. ` +
          `${filtered.length} of ${viewPatterns.length} ${shownUnit} shown.`,
      }),
      h(
        'div',
        { class: 'master-detail pattern-master-detail' },
        h(
          'div',
          {
            class: 'inbox pattern-inbox',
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
          h(
            'ul',
            { class: 'item-list' },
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
                    pattern.patternType === 'implementation-variant'
                      ? badge('Evidence', 'muted')
                      : isSupersededPattern(pattern)
                        ? badge('Superseded', 'warn')
                      : badge(
                          PATTERN_STATUS_LABELS[pattern.status],
                          patternTone(pattern.status),
                        ),
                    pattern.useCaseRelevance.status === 'seen'
                      ? badge('Seen in approved use case', 'ok')
                      : null,
                    h('span', {
                      class: 'muted',
                      text:
                        isSemanticPattern(pattern)
                          ? isSupersededPattern(pattern)
                            ? `${pattern.supersededBy.length} independent replacements · read-only reconciliation record`
                            : `${pattern.canonicalImplementation.component} · ` +
                            `${pattern.canonicalImplementation.visualStyle} · ` +
                            `${pattern.sourceEvidence.classifiedMemberships}/${pattern.sourceEvidence.rawMatcherMemberships} related memberships · ` +
                            `${pattern.implementationVariants.length} supporting variants`
                          : pattern.patternType === 'implementation-variant'
                            ? `Read-only matcher evidence · ${pattern.usages.count} memberships`
                            : `${PATTERN_CATEGORY_LABELS[pattern.category]} · ${pattern.usages.count}`,
                    }),
                  ),
                ),
              ),
            ),
          ),
        ),
        patternDetail(selected),
      ),
      h('p', {
        class: 'muted compact pattern-save-explanation',
        text:
          'Use the persistent Save pattern review button in the header. Saving updates authoritative pattern intent and an inactive preview only; use-case review decisions are not rewritten.',
      }),
    ];
  });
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
            session.useCase = row.useCaseId;
            selectTab('use-cases', { route: false });
            writeRoute({ push: true });
            renderUseCases();
          },
        })
      : null,
  );
}

function goToPendingUseCases() {
  session.filters.useCases.status = 'pending';
  selectTab('use-cases');
  renderUseCases();
  document.getElementById('use-case-status')?.focus();
  announce('Showing definitions that are still undecided.');
}

function findingText(finding) {
  if (typeof finding === 'string') return finding;
  return JSON.stringify(finding);
}

function renderControlAudit(audit) {
  const controls = audit.controls.audit;
  const compliance = controls.compliance;
  return h(
    'section',
    { class: 'audit-section', 'aria-labelledby': 'ui-pattern-audit-title' },
    h('h2', { id: 'ui-pattern-audit-title', text: 'UI-pattern compliance' }),
    h('p', {
      text:
        'Compliance is evaluated from saved pattern intent. Candidate patterns remain pending classification and are not counted as compliant.',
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
        h('span', { text: 'Pending classification' }),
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
              ? `${compliance.counts.pending} pattern(s) await classification; they are not compliant yet.`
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
                badge(
                  result.compliance === 'tolerated-debt'
                    ? 'Known debt'
                    : result.compliance[0].toUpperCase() +
                        result.compliance.slice(1),
                  result.compliance === 'violation'
                    ? 'danger'
                    : result.compliance === 'compliant'
                      ? 'ok'
                      : 'warn',
                ),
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
    pending: 'Pending classification',
  }[value] ?? value;
}

function auditPatternComplianceTone(value) {
  return {
    compliant: 'ok',
    violation: 'danger',
    'tolerated-debt': 'warn',
    pending: 'info',
  }[value] ?? 'muted';
}

function renderUiPatternAuditArea(audit) {
  const controls = audit.controls.audit;
  const compliance = controls.compliance;
  const allResults = compliance?.results ?? [];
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
        'Reviewed pattern intent drives compliance. Candidate patterns remain pending and are never called compliant.',
    }),
    h(
      'div',
      { class: 'audit-control-summary' },
      [
        ['compliant', 'Compliant patterns'],
        ['violations', 'Violation patterns'],
        ['toleratedDebt', 'Tolerated-debt patterns'],
        ['pending', 'Pending classification'],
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
                                      badge(
                                        auditPatternComplianceLabel(
                                          result.compliance,
                                        ),
                                        auditPatternComplianceTone(
                                          result.compliance,
                                        ),
                                      ),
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
                    badge(
                      auditPatternComplianceLabel(selected.compliance),
                      auditPatternComplianceTone(selected.compliance),
                    ),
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
        class: attention ? 'audit-count-attention' : 'audit-count-good',
        text: `Needs attention ${attention}`,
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
        finding: patterns.violations
          ? `${patterns.violations} reviewed pattern violation${patterns.violations === 1 ? '' : 's'} require attention.`
          : patterns.pending
            ? `${patterns.pending} discovered pattern${patterns.pending === 1 ? '' : 's'} await classification.`
            : `${patterns.toleratedDebt} tolerated-debt pattern${patterns.toleratedDebt === 1 ? '' : 's'} remain visible.`,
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
              `${audit.summary.controls.compliance?.pending ?? 0} pending, ` +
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

function parsedRoute() {
  const link = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const tab = TABS.includes(link.get('tab')) ? link.get('tab') : 'summary';
  const useCaseId = USE_CASE_ID.test(link.get('use-case') ?? '')
    ? link.get('use-case')
    : null;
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
    patternId,
    subjectKey,
  };
}

function applyRouteFromLocation({ focus = false } = {}) {
  const route = parsedRoute();
  session.auditArea = route.auditArea;
  session.useCase =
    route.tab === 'use-cases' ? route.useCaseId : session.useCase;
  session.subject =
    route.tab === 'coverage' ? route.subjectKey : session.subject;
  session.patternId =
    route.tab === 'ui-patterns' ? route.patternId : session.patternId;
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
  if (session.data) renderAll();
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

async function init() {
  const initialRoute = parsedRoute();
  const link = initialRoute.link;
  const suppliedToken = link.get('token');
  if (suppliedToken && /^[0-9a-f]+$/.test(suppliedToken)) {
    window.sessionStorage.setItem(TOKEN_KEY, suppliedToken);
  }
  session.token = window.sessionStorage.getItem(TOKEN_KEY);
  session.tab = initialRoute.tab;
  session.auditArea = initialRoute.auditArea;
  session.useCase =
    initialRoute.tab === 'use-cases' ? initialRoute.useCaseId : null;
  session.subject =
    initialRoute.tab === 'coverage' ? initialRoute.subjectKey : null;
  session.patternId =
    initialRoute.tab === 'ui-patterns' ? initialRoute.patternId : null;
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
  if (!session.token) {
    showError('Open the address printed by “ux-guard review” in your terminal; this page needs its session link.');
    return;
  }
  try {
    const data = await api('/api/state');
    session.data = data;
    session.review = structuredClone(data.review);
    session.patternReview = data.patterns.available
      ? structuredClone(data.patterns.review)
      : null;
    renderAll();
    applyRouteFromLocation();
    announce(`Review loaded: ${data.state.summary.unresolvedDecisions} unresolved decisions.`);
    startBuildMonitor();
    loadAudit();
  } catch (error) {
    showError(`The review could not be loaded: ${error.message}`);
  }
}

init();
