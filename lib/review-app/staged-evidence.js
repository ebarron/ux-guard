const integrated = new URL(import.meta.url).pathname === '/review-evidence.js';
const root = integrated ? document.getElementById('evidence-content').shadowRoot : document;
const token = integrated ? sessionStorage.getItem('ux-guard-review-token') : new URLSearchParams(location.hash.slice(1)).get('token');
const api = integrated ? '/api/review-evidence' : '/api';
const headers = { 'X-UX-Guard-Token': token ?? '' };
const state = root.querySelector('#state');
const reviewBar = root.querySelector('#review-bar');
const rows = root.querySelector('#rows');
const save = root.querySelector('#save');
const saveProgress = root.querySelector('#save-progress');
const checkpointState = root.querySelector('#checkpoint-state');
const loadSaved = root.querySelector('#load-saved');
const form = root.querySelector('#review');
const lane = root.querySelector('#lane');
const family = root.querySelector('#family');
const find = root.querySelector('#find');
const progress = root.querySelector('#progress');
const nextUnfinished = root.querySelector('#next-unfinished');
const recordResult = root.querySelector('#record-result');
const count = root.querySelector('#count');
const dialog = root.querySelector('#context-view');
const contextBody = root.querySelector('#context-body');
const closeContext = root.querySelector('#close-context');
const browse = root.querySelector('#browse-captures');
const showMore = root.querySelector('#show-more');
const pageSize = 24;
const choices = ['', 'correct', 'misclassified', 'not-enough-evidence'];
const findingLabel = kind => kind === 'style-alignment' ? 'Style alignment lead' : 'Possible catalog gap';
const label = value => ({
  '': 'Not assessed',
  correct: 'Fits this use',
  misclassified: 'Different use',
  'not-enough-evidence': 'Not enough proof',
})[value];

function unfinished({ disposition, rationale }) {
  if (!disposition) return 'decision';
  return disposition !== 'correct' && !rationale.trim() ? 'reason' : null;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function addOptions(select, pairs) {
  for (const [value, text] of pairs) {
    const option = element('option', text);
    option.value = value;
    select.append(option);
  }
}

const imageUrl = (row, side) => `${api}/image?` + new URLSearchParams({ id: row.id, side, token });
const inView = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) if (isIntersecting) {
    inView.unobserve(target);
    target.renderCapture();
  }
}, { rootMargin: '180px' });

function capture(row, side, details, compact = false, boundUrl) {
  const asset = row[side];
  const figure = element('figure', '', compact ? 'evidence-preview' : '');
  const heading = side === 'previous' ? 'Archived proof' : 'Current capture';
  const url = boundUrl ?? imageUrl(row, side);
  const link = element('a', 'Open original full screenshot');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  if (!compact || row.previous) figure.append(element('strong', heading));
  if (details?.bounds) {
    const status = element('p', 'Loading verified element crop…', 'hint');
    figure.append(status);
    const { width, height, crop } = details.bounds;
    figure.renderCapture = () => {
      const image = new Image();
      image.src = url;
      image.decode().then(() => {
        if (image.naturalWidth !== width || image.naturalHeight !== height) throw new Error('Image size changed');
        const zoom = Math.min(3, (compact ? 240 : 460) / crop.width);
        const canvas = element('canvas');
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', `${heading}, element crop: ${asset.message || 'unlabelled element'}`);
        canvas.width = Math.ceil(crop.width * zoom);
        canvas.height = Math.ceil(crop.height * zoom);
        canvas.getContext('2d').drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
        status.replaceWith(canvas);
      }).catch(() => { status.textContent = 'Crop could not be displayed. View the original in context.'; });
    };
    if (compact) inView.observe(figure);
    else figure.renderCapture();
  } else {
    figure.append(element('p', 'No verified screenshot-relative crop is available.', 'hint'));
  }
  if (!compact) figure.append(link);
  return figure;
}

function showContext(title, controls) {
  root.querySelector('#context-heading').textContent = title;
  contextBody.replaceChildren();
  for (const { row, info, pattern, advisory } of controls) {
    const section = element('section', '', 'row');
    const { route, checkpoint } = row.current.snapshot;
    section.append(element('h3', row.current.message || pattern?.name || 'Captured target'),
      element('p', `${route} · ${checkpoint}`), rule(pattern), technical(row, info));
    if (advisory) {
      section.append(element('p', `${findingLabel(advisory.kind)}: ${advisory.reason}`, 'criterion'));
      if (advisory.comparison) {
        const reference = element('a', 'Open comparison screenshot');
        reference.href = imageUrl({ id: advisory.comparison.id }, advisory.comparison.side);
        reference.target = '_blank';
        reference.rel = 'noopener noreferrer';
        section.append(reference);
      }
    }
    for (const side of row.previous ? ['previous', 'current'] : ['current']) {
      const figure = element('figure');
      const heading = side === 'current' ? 'Current' : 'Archived';
      const image = element('img');
      image.alt = `${heading} full screenshot: ${row[side].snapshot.route}`;
      image.loading = 'lazy';
      image.src = imageUrl(row, side);
      const original = element('a', `Open original full screenshot (${heading.toLowerCase()})`);
      original.href = image.src;
      original.target = '_blank';
      original.rel = 'noopener noreferrer';
      figure.append(element('figcaption', `${heading} capture · ${row[side].snapshot.checkpoint}`), image, original);
      section.append(figure);
    }
    contextBody.append(section);
  }
  dialog.showModal();
  dialog.scrollTop = 0;
  closeContext.focus();
}

closeContext.addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => contextBody.replaceChildren());

function rule(family) {
  const box = element('details');
  box.append(element('summary', 'What counts'));
  if (family?.definition) box.append(element('p', family.definition));
  if (family?.purpose) box.append(element('p', `Purpose: ${family.purpose}`));
  if (family?.allowedContexts?.length) box.append(element('p', `Approved contexts: ${family.allowedContexts.join(' · ')}`));
  for (const [heading, text] of [['Counts when', family?.whenToUse], ['Does not count when', family?.whenNotToUse]]) {
    if (!text?.length) continue;
    const list = element('ul');
    for (const item of text) list.append(element('li', item));
    box.append(element('strong', heading), list);
  }
  return box;
}

function technical(row, info, match) {
  const detail = element('details', '', 'hint');
  const { snapshot, message } = row.current;
  detail.append(element('summary', 'Technical evidence'),
    element('p', `${snapshot.route} · ${snapshot.useCaseId} / ${snapshot.journeyId} / ${snapshot.checkpoint}`),
    element('p', `Captured text: ${message || 'None'}`),
    element('p', `Captured role: ${info?.current?.role || 'none explicitly recorded'} · ${info?.current?.tag || snapshot.component || 'unknown element'}` +
      (info?.current?.ariaLabel ? ` · label: ${info.current.ariaLabel}` : '') +
      (info?.current?.ancestry?.length ? ` · in ${info.current.ancestry.join(', ')}` : '')),
    element('p', info?.current?.reason),
    element('p', `Current: ${row.id}`));
  if (row.previous) detail.append(element('p', `Archived: ${row.previous.snapshot.observationId}`));
  if (info?.current?.paint) detail.append(element('p', `Captured paint: ${info.current.paint.hits}/${info.current.paint.samples} samples.`));
  if (match) {
    const json = element('pre', JSON.stringify(match, null, 2));
    detail.append(json);
  }
  return detail;
}

function showCaptures(field, row, info) {
  const captures = element('div', '', 'captures');
  const show = () => {
    if (field.open && !captures.childElementCount) {
      if (row.previous) captures.append(capture(row, 'previous', info?.previous));
      captures.append(capture(row, 'current', info?.current));
    }
  };
  field.addEventListener('toggle', show);
  return captures;
}

function carriedForward(draft, families) {
  if (!draft.carried?.length) return;
  const group = element('details', '', 'row');
  group.append(element('summary', `Carried forward automatically (${draft.carried.length})`),
    element('p', 'These captures match previously reviewed evidence. No choice is needed.'));
  for (const { row, match } of draft.carried) {
    const info = draft.presentation?.captures?.[row.id];
    const detail = element('details', '', 'row');
    const target = row.current.message || row.current.snapshot.component || 'Capture';
    const name = families[row.patternId]?.name ?? 'Existing pattern';
    detail.append(element('summary', `${name} · ${target.length > 84 ? `${target.slice(0, 81)}…` : target}`),
      element('p', match.relationship === 'notification-instance-id'
        ? 'Same notification after the same recorded action. Only its local instance ID changed.'
        : match.method === 'identical-screenshot'
        ? 'Same captured element, same screenshot. The new capture keeps the earlier evidence decision.'
        : 'Same captured element and identical target pixels. The rest of the screenshot can differ.'),
      showCaptures(detail, row, info), technical(row, info, match));
    group.append(detail);
  }
  root.querySelector('#carried').append(group);
}

function evidenceGaps(draft) {
  if (!draft.unresolved.length) return;
  const box = element('details');
  box.append(element('summary', `Evidence still missing or unverified (${draft.unresolved.length} patterns)`),
    element('p', 'These captures need better proof or separate investigation. Recording this draft does not resolve them.'));
  for (const group of draft.unresolved) {
    const pattern = draft.presentation?.families?.[group.patternId];
    const list = element('ul');
    for (const { observationId } of group.missing) {
      list.append(element('li', observationId));
    }
    if (group.other) list.append(element('li', `${group.other} additional evidence gaps`));
    box.append(element('h3', pattern?.name ?? group.patternId), list);
  }
  root.querySelector('#gaps').append(box);
}

function button(text, action) {
  const control = element('button', text);
  control.type = 'button';
  control.addEventListener('click', action);
  return control;
}

function evidenceBands(controls, boundGroups, keep, canApply) {
  const byId = new Map(controls.map(control => [control.row.id, control]));
  const used = new Set();
  const bands = [];
  function band(title, members, shared = false) {
    let section, tiles, context, apply, inContext;
    const eligible = () => members.filter(control => !control.skipped && !control.disposition &&
      !control.rationale.trim() && !['no', 'uncertain'].includes(control.model?.verdict));
    bands.push({ members, render(visible, full) {
      const displayed = members.filter(control => visible.has(control));
      if (!displayed.length) {
        if (section) section.hidden = true;
        if (tiles?.childElementCount) tiles.replaceChildren();
        return;
      }
      if (!section) {
        section = element('section', '', 'evidence-band');
        section.append(element('h4', title));
        if (shared) {
          context = button('View captures in context', () => showContext(title, inContext));
          apply = button('', () => {
            if (!canApply()) return;
            for (const control of eligible()) control.choose('correct');
            keep();
            context.focus();
          });
          section.append(context, apply);
        }
        tiles = element('div', '', 'tiles');
        section.append(tiles);
        const next = bands.slice(bands.indexOf(this) + 1).find(item => item.section)?.section;
        rows.insertBefore(section, next ?? null);
      }
      section.hidden = false;
      if (shared) {
        inContext = full ? members : displayed;
        context.textContent = `View ${inContext.length} ${inContext.length === 1 ? 'capture' : 'captures'} in context`;
        const n = full && canApply() ? eligible().length : 0;
        apply.hidden = !n;
        if (n) apply.textContent = `Mark ${n} ${n === 1 ? 'capture' : 'captures'} in this group as “Fits this use”`;
      }
      const cards = displayed.map(control => control.card());
      const keepCards = new Set(cards);
      for (const child of [...tiles.children]) if (!keepCards.has(child)) tiles.removeChild(child);
      for (const [index, card] of cards.entries()) {
        if (tiles.children[index] !== card) tiles.insertBefore(card, tiles.children[index] ?? null);
      }
    }, get section() { return section; } });
  }
  for (const group of boundGroups ?? []) {
    const members = group.ids.map(id => byId.get(id));
    if (members.length < 2 || members.some(control => !control || used.has(control.row.id))) continue;
    for (const { row } of members) used.add(row.id);
    band(`${members[0].target} · ${members.length} captures of the same control`, members, true);
  }
  const singles = new Map();
  for (const control of controls) if (!used.has(control.row.id)) {
    const key = control.row.patternId;
    if (!singles.has(key)) singles.set(key, []);
    singles.get(key).push(control);
  }
  for (const members of singles.values()) band(members[0].pattern?.name ?? 'Individual evidence', members);
  return bands;
}

function measureAcceptancePaint(starts, visible) {
  const clock = globalThis.performance;
  if (!clock?.measure || !globalThis.requestAnimationFrame) return;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!visible()) return;
    for (const [milestone, start] of starts) clock.measure(`ux-guard:${milestone}`, { start });
  }));
}

const tabProofIssues = {
  'missing-context-label': 'A surrounding panel refers to a label missing from the captured document. Restore that label relationship and recapture.',
  'ambiguous-context-label': 'A surrounding panel refers to more than one matching label. Make that reference unique and recapture.',
  'scope-or-actions-changed': 'The approved journey scope, recorded action, or render profile does not match.',
  'automation-unavailable': 'The capture could not be tied to the committed journey automation. Supply the bound source and recapture if needed.',
  'tab-strip-clipped': 'The visible tab pixels match, but the strip is clipped. Recapture the whole strip to verify continuity.',
  'tab-pixels-changed': 'The archived and current tab pixels differ.',
  'context-changed': 'The surrounding tab and panel relationships differ.',
  'ambiguous-primary-context': 'More than one primary capture matches the surrounding tab context. Recapture an unambiguous checkpoint.',
  'primary-context-unavailable': 'The matching primary checkpoint does not contain a bound tab context. Recapture that checkpoint.',
  'context-unverified': 'The surrounding context is not fully proven. A matching image alone cannot carry the earlier decision.',
};

function replacementQueue(proposal, record) {
  const count = root.querySelector('#replacement-count');
  if (!proposal) {
    count.textContent = '0 replacement groups to decide';
    return { render() {}, openFor() {} };
  }
  const panel = root.querySelector('#replacement-proposals');
  const status = root.querySelector('#replacement-status');
  const actionable = root.querySelector('#actionable-proposals');
  const others = root.querySelector('#other-proposals');
  const otherSummary = root.querySelector('#other-proposals-summary');
  const byPrimary = new Map();
  let review;
  panel.hidden = false;
  const entries = proposal.groups.map((group, index) => {
    const box = element('details', '', 'row');
    const scope = group.current[0].scope;
    const name = `${group.criterion.name} · ${scope.route} · ${scope.journeyId}`;
    const title = `${name} · ${group.current.length} ${group.current.length === 1 ? 'new capture' : 'new captures'}`;
    const summary = element('summary', title);
    const description = element('p', group.primary ? 'This proposal would supply proof for one unresolved current capture.' :
      `This proposal covers ${group.archived.length} archived ${group.archived.length === 1 ? 'obligation' : 'obligations'}.`);
    const comparison = element('p', group.primary ? '' : 'Historical continuity is not proven.');
    comparison.hidden = Boolean(group.primary);
    const decisionState = element('p', '', 'choice-status');
    decisionState.setAttribute('role', 'status');
    const columns = element('div', '', 'captures');
    box.append(summary, description, comparison, decisionState, element('p', group.criterion.purpose));
    if (group.proof) box.append(element('p', group.proof === 'visible-tab-controls' ?
      'The strip is horizontally clipped, but every tab including the selected tab is fully painted.' :
      'The proposed capture proves the grouped headers and expanded detail structure. It does not show every horizontally scrollable column.'));
    function showImages() {
      if (!box.open || columns.childElementCount) return;
      for (const side of [group.primary ? 'primary' : 'archived', 'current']) {
        const captures = side === 'primary' ? [group.primary] : group[side];
        const url = item => `${api}/image?` + new URLSearchParams({
          id: item.id, side, proposal: proposal.proposalHash, token,
        });
        const heading = side === 'primary' ? 'Original capture (retained)' :
          side === 'archived' ? 'Historical evidence (retained)' : 'Qualified new captures proposed for use';
        const column = element('section');
        const representative = captures[0];
        const displaySide = side === 'archived' ? 'previous' : 'current';
        column.append(element('h4', heading), capture({ [displaySide]: { message: representative.purpose } },
          displaySide, { bounds: { ...representative.viewport, crop: representative.screenshot.crop } }, false, url(representative)));
        const list = element('ul');
        for (const item of captures) {
          const { useCaseId, journeyId, variantId, checkpoint, route } = item.scope;
          const li = element('li');
          const link = element('a', `${useCaseId} · ${journeyId}/${variantId} · ${checkpoint} (${route})`);
          link.href = url(item);
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          li.append(link, element('small', ` · ${item.viewport.width}×${item.viewport.height} · ${item.state}` +
            `${item.selectedTab ? ` · selected: ${item.selectedTab}` : ''} · ${item.id}`));
          list.append(li);
        }
        column.append(list);
        columns.append(column);
      }
    }
    box.addEventListener('toggle', showImages);
    const accept = button(group.primary ? 'Accept new capture for this current proof' :
      'Accept new captures for the listed historical proof', async () => {
      const basis = review;
      const choice = basis?.groups[index];
      if (!choice?.actionable || choice.record || accept.disabled) return;
      const start = globalThis.performance?.now();
      // Disabling a focused button drops focus; keep it in the same card
      // while verification runs. Don't steal it back if the user moves on.
      if (root.activeElement === accept) summary.focus({ preventScroll: true });
      accept.disabled = true;
      const acceptText = accept.textContent;
      accept.textContent = 'Verifying and recording…';
      const pendingText = 'Verifying evidence and recording your replacement decision…';
      decisionState.textContent = pendingText;
      measureAcceptancePaint([['replacement-feedback', start]], () =>
        decisionState.textContent === pendingText && accept.getClientRects().length > 0);
      try {
        const receipt = await record({ decision: 'affirmative', proposalHash: basis.proposalHash,
          basisHash: basis.basisHash, groupHash: choice.groupHash });
        const confirmed = globalThis.performance?.now();
        const keepInQueue = root.activeElement === summary;
        render({ ...basis, groups: basis.groups.map((group, i) => i === index ? { ...group, record: receipt } : group) });
        status.textContent = 'Replacement decision recorded, not pinned. It must still be pinned separately before use.';
        if (keepInQueue) (actionable.querySelector('summary') ?? otherSummary).focus();
        measureAcceptancePaint([['replacement-queue-ready', start], ['replacement-confirmed-to-queue', confirmed]],
          () => count.getClientRects().length > 0);
      } catch (error) {
        decisionState.textContent = error.message;
      } finally {
        accept.textContent = acceptText;
        accept.disabled = false;
        if (!accept.hidden && root.activeElement === summary) accept.focus({ preventScroll: true });
      }
    });
    accept.setAttribute('aria-label', `${accept.textContent}: ${name}`);
    const defer = button('Leave this proposal pending', () => { box.open = false; summary.focus(); });
    box.append(columns, accept, defer);
    if (group.primary) byPrimary.set(group.primary.id, { box, summary, showImages });
    return { box, summary, title, decisionState, comparison, accept, defer };
  });
  const history = proposal.unaddressedHistory.length && element('details');
  if (history) {
    history.append(element('summary', `${proposal.unaddressedHistory.length} historical obligations outside this proposal`));
    const list = element('ul');
    for (const item of proposal.unaddressedHistory) list.append(element('li', item.observationId));
    history.append(list);
    others.append(history);
  }
  function render(next, error) {
    review = next?.proposalHash === proposal.proposalHash ? next : null;
    status.textContent = error ? `Replacement decisions unavailable: ${error}` : review ?
      'Owner replacement decisions apply to the exact saved draft and must be pinned separately before use.' :
      'Inspection only. There is no active replacement decision policy for this proposal.';
    let active = 0;
    const inactive = { verified: 0, recorded: 0, blocked: 0, 'inspection only': 0 };
    for (const [index, { box, summary, title, decisionState, comparison, accept, defer }] of entries.entries()) {
      const choice = review?.groups[index];
      const pending = Boolean(choice?.actionable && !choice.record);
      const tab = choice?.tabComparison;
      const stateLabel = !choice ? 'inspection only' : choice.record ? 'recorded' : tab?.automatic ? 'verified' : 'blocked';
      if (tab) {
        comparison.hidden = false;
        const explanation = tab.issues.map(issue => tabProofIssues[issue]).filter(Boolean).join(' ');
        comparison.textContent = tab.automatic ? 'Matching tab pixels and surrounding context verified.' :
          `${tab.pixelsMatch ? 'Visual match verified; historical continuity not verified. ' : ''}${explanation ||
            'The existing decision or current review state does not permit automatic carry-forward.'}`;
      }
      if (pending) active++; else inactive[stateLabel]++;
      summary.textContent = pending ? title : `${title} · ${stateLabel}`;
      decisionState.textContent = !choice ? 'Available to inspect only.' : choice.record ?
        choice.pinned ? 'Replacement decision recorded and pinned.' :
          `Replacement decision recorded, not pinned: ${choice.record.path} · SHA-256 ${choice.record.sha256}` :
        tab?.automatic ? 'Earlier decision carried forward. No new approval is needed.' : pending ? 'Awaiting your replacement decision.' :
          'Conflicts with a saved disposition. The original judgment remains unchanged; no replacement was accepted here.';
      accept.hidden = defer.hidden = !pending;
      const parent = pending ? actionable : others;
      if (box.parentNode !== parent) parent.insertBefore(box, pending ? null : history || null);
    }
    const other = Object.entries(inactive).flatMap(([kind, total]) => total ? [`${total} ${kind}`] : []).join(' · ');
    others.hidden = !other && !history;
    otherSummary.textContent = other ? `Other proposals (${other})` :
      'Historical obligations outside this proposal';
    count.textContent = `${active} replacement ${active === 1 ? 'group' : 'groups'} to decide`;
  }
  return { render, openFor(id) {
    const match = byPrimary.get(id);
    if (!match) return;
    if (match.box.parentNode === others) others.open = true;
    match.box.open = true;
    match.showImages();
    match.summary.focus();
    match.box.scrollIntoView({ block: 'center' });
  } };
}

async function load() {
  async function getDraft() {
    const response = await fetch(`${api}/draft`, { headers });
    if (response.status === 403) throw new Error('Open the private staged evidence review link.');
    const draft = await response.json();
    if (!response.ok) throw new Error(draft.error ?? 'Could not load this evidence review.');
    return draft;
  }
  const draft = await getDraft();
  const autoCount = draft.carried?.length ?? 0;
  const grouped = draft.presentation?.controlGroups ?? [];
  const model = draft.presentation?.model ?? {};
  const blockers = draft.presentation?.assessmentBlockers ?? {};
  const findings = draft.presentation?.advisory?.findings ?? [];
  const byFinding = new Map(findings.map(finding => [finding.id, finding]));
  if (/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/#token=[a-f0-9]{64}(?:&tab=ui-patterns)?$/.test(draft.workspaceUrl ?? '')) {
    const workspace = root.querySelector('#workspace');
    const main = element('a', 'Pattern catalog in Review (opens in a new tab)');
    main.href = draft.workspaceUrl;
    main.target = '_blank';
    main.rel = 'noopener noreferrer';
    const current = element('span', 'New evidence (staged draft)');
    current.setAttribute('aria-current', 'page');
    workspace.append(main, current);
    workspace.hidden = false;
  }
  state.textContent = draft.saved ? 'This evidence draft has been recorded.' :
    'Staged evidence is ready to review.';
  const families = draft.presentation?.families ?? {};
  const proposals = replacementQueue(draft.replacementProposal, recordReplacement);
  proposals.render(draft.replacementReview);
  const proposedPrimaries = new Set(draft.replacementProposal?.groups.flatMap(group => group.primary ? [group.primary.id] : []));
  const selectionKey = hash => `staged-uxguard-evidence:${hash}${integrated ? `:${draft.workingScope}` : ''}`;
  const key = selectionKey(draft.bindingHash);
  const skipKey = `${key}:skipped-recommendations`;
  const tabKey = `${key}:working`;
  let checkpoint = draft.checkpoint ?? null;
  let baseVersion = checkpoint?.version ?? null;
  let local = indexDecisions(draft.saved ? { decisions: draft.recordedDecisions } : checkpoint);
  let skipped = new Set(checkpoint?.skipped);
  let hasTabEdits = false, previousTab = false, canKeepLocal = true, busy = '', recorded = draft.saved, conflict = false;
  try {
    const stored = recorded ? null : sessionStorage.getItem(tabKey);
    if (recorded) {
      for (const name of [key, skipKey, tabKey]) sessionStorage.removeItem(name);
    } else if (stored !== null) {
      previousTab = true;
      const tab = JSON.parse(stored);
      if (tab.working) {
        local = indexDecisions(tab.working);
        skipped = new Set(tab.working.skipped);
        baseVersion = tab.baseVersion;
        hasTabEdits = true;
      }
    } else {
      const earlier = [draft.previousCarryBindingHash, draft.previousBindingHash].filter(Boolean)
        .map(hash => sessionStorage.getItem(selectionKey(hash))).find(value => value !== null);
      const tabDecisions = sessionStorage.getItem(key) ?? earlier;
      const tabSkips = sessionStorage.getItem(skipKey);
      if (tabDecisions != null || tabSkips != null) {
        previousTab = true;
        const savedSkips = JSON.parse(tabSkips ?? '[]');
        local = JSON.parse(tabDecisions ?? '{}') || {};
        skipped = new Set(Array.isArray(savedSkips) ? savedSkips : []);
        baseVersion = null;
        hasTabEdits = true;
      }
    }
  } catch { canKeepLocal = false; }

  function indexDecisions(value) {
    return Object.fromEntries((value?.decisions ?? []).map(row => [row.id, row]));
  }

  const fresh = !recorded && !checkpoint && !previousTab && canKeepLocal;
  const assessed = Object.values(model);
  const overview = root.querySelector('#assessment-overview');
  if (assessed.length && !recorded) {
    const likely = assessed.filter(({ verdict }) => verdict !== 'uncertain').length;
    overview.textContent = `Model first pass: ${assessed.length} assessed, ${likely} suggested Yes or No, ${assessed.length - likely} uncertain. ` +
      (fresh ? 'Suggested choices start selected. Change or defer any of them, then save once.' :
        'Existing choices and pending items take priority; suggestions do not change this draft.');
    overview.append(element('small', ` ${assessed[0].source}.`));
  }

  const controls = [...draft.rows].sort((a, b) => Number(Boolean(b.previous)) - Number(Boolean(a.previous))).map((row, index) => {
    const { snapshot, message } = row.current;
    const pattern = families[row.patternId];
    const info = draft.presentation?.captures?.[row.id];
    const recommendation = draft.presentation?.recommendations?.[row.id];
    const prediction = model[row.id];
    const advisory = byFinding.get(row.id);
    const name = pattern?.name ?? 'this pattern';
    const target = recommendation?.kind === 'recommend' ? recommendation.target :
      (proposedPrimaries.has(row.id) ? pattern?.name : null) ||
      info?.current?.ariaLabel || message || snapshot.component || 'Captured target';
    const location = `${snapshot.route} · ${snapshot.checkpoint}`;
    const localChoice = local[row.id];
    const suggested = !localChoice && fresh && !skipped.has(row.id) && ['yes', 'no'].includes(prediction?.verdict);
    let field, editor, reasonLabel, input, actions, status, savedReason, why;
    const control = { row, recommendation, model: prediction, advisory, info, pattern, target,
      disposition: suggested ? prediction.verdict === 'yes' ? 'correct' : 'misclassified' :
        choices.includes(localChoice?.disposition) ? localChoice.disposition : '',
      rationale: suggested && prediction.verdict === 'no' ? prediction.reason :
        typeof localChoice?.rationale === 'string' ? localChoice.rationale.slice(0, 2000) : '',
      suggestion: suggested ? prediction.digest : localChoice?.suggestion,
      skipped: skipped.has(row.id),
      choose(value) {
        if (control.suggestion && value !== control.disposition) control.rationale = '';
        control.suggestion = undefined;
        control.disposition = value;
        if (!value) control.skipped = true;
      },
      sync() {
        if (!field) return;
        editor.hidden = recorded;
        editor.disabled = !canApply();
        if (why) why.hidden = recorded;
        reasonLabel.hidden = !control.disposition || control.disposition === 'correct';
        if (input.value !== control.rationale) input.value = control.rationale;
        for (const [action, value] of actions) action.setAttribute('aria-pressed', String(control.disposition === value));
        status.textContent = recorded ? control.disposition ? `Recorded: ${label(control.disposition)}` : 'No recorded assessment' :
          `${label(control.disposition)}${control.suggestion ? ' · model-selected' : ''}` +
          (unfinished(control) === 'reason' ? ' · reason needed to complete' : '');
        savedReason.hidden = !recorded || !control.rationale;
        savedReason.textContent = !savedReason.hidden ? control.rationale : '';
      },
      card() {
        if (field) return field;
        field = element('article', '', 'row tile');
        const title = element('h3', target.length > 86 ? `${target.slice(0, 83)}…` : target);
        title.id = `evidence-title-${index}`;
        field.setAttribute('aria-labelledby', title.id);
        const question = element('p', row.previous
          ? `Does the existing capture show the same use as the archived ${name} capture?`
          : `Does the existing capture show the use of ${name}?`, 'question');
        question.id = `evidence-question-${index}`;
        field.append(title, element('p', location, 'hint'), question,
          ...(row.previous ? [capture(row, 'previous', info?.previous, true)] : []),
          capture(row, 'current', info?.current, true));
        if (blockers[row.id]) field.append(element('p', blockers[row.id], 'hint'));
        if (proposedPrimaries.has(row.id)) {
          field.append(element('p', 'The qualified new capture is a separate proposal. Saving an assessment on this original can make the proposal unavailable; use the proposal if you intend to accept new proof.', 'hint'),
            button('Open the replacement proposal', () => proposals.openFor(row.id)));
        }
        editor = element('fieldset');
        editor.setAttribute('aria-labelledby', question.id);
        status = element('p', '', 'choice-status');
        savedReason = element('p', '', 'hint');
        reasonLabel = element('label', 'Explain what differs or what proof is missing.');
        input = element('textarea');
        input.maxLength = 2000;
        input.addEventListener('input', () => {
          control.rationale = input.value;
          control.suggestion = undefined;
          keep(control);
        });
        reasonLabel.append(input);
        actions = ['correct', 'misclassified', 'not-enough-evidence', ''].map(value => [
          button(value ? label(value) : 'Decide later', () => {
            if (!canApply()) return;
            control.choose(value);
            keep(control);
          }), value,
        ]);
        const context = button('View in context', () => showContext(`Evidence in context · ${name}`, [control]));
        for (const action of [...actions.map(([action]) => action), context]) {
          action.setAttribute('aria-label', `${action.textContent}: ${target} · ${location}`);
        }
        editor.append(...actions.map(([action]) => action), reasonLabel);
        field.append(editor, context, status, savedReason);
        if (prediction) {
          why = element('p', `${prediction.verdict === 'uncertain' ? 'Model uncertain' :
            `Model suggests “${label(prediction.verdict === 'yes' ? 'correct' : 'misclassified')}”`}: ${prediction.reason}`, 'hint');
          field.append(why);
        }
        if (advisory) field.append(element('p', findingLabel(advisory.kind), 'hint'));
        control.sync();
        return field;
      },
      focusChoice() {
        const action = unfinished(control) === 'reason' ? input : actions[0][0];
        action.focus({ preventScroll: true });
        action.scrollIntoView({ block: 'center' });
      },
      search: [row.id, row.previous?.snapshot.observationId, target, message, pattern?.name, snapshot.route, snapshot.checkpoint,
        snapshot.useCaseId, snapshot.journeyId].join(' ').toLowerCase() };
    return control;
  });

  const hasRecommendations = controls.some(control => control.recommendation?.kind === 'recommend');
  function canApply() { return !busy && !recorded && !(checkpoint?.completing && !conflict); }
  const bands = evidenceBands(controls, grouped, keep, canApply);
  const filters = root.querySelector('#filters');
  let full = false, limit = pageSize, visibleCards = [];
  addOptions(lane, [
    ['all', 'All captures'], ['replacement', 'Comparisons with archived captures'],
    ['new', 'Current-only captures'], ['pending', 'Needs assessment or a reason'], ['assessed', 'Assessed captures'],
    ...(Object.keys(blockers).length ? [['proof-gap', 'Captures without verified target proof']] : []),
    ...(findings.length ? [['advisory', 'Advisory findings']] : []),
    ...(assessed.length ? [['model', 'Model suggestions']] : []),
    ...(hasRecommendations ? [['recommended', 'Rule-backed suggestions']] : []),
  ]);
  addOptions(family, [['', 'All families'], ...[...new Set(draft.rows.map(row => row.patternId))]
    .sort((a, b) => (families[a]?.name ?? a).localeCompare(families[b]?.name ?? b))
    .map(id => [id, families[id]?.name ?? id])]);
  lane.value = 'all';
  browse.hidden = !controls.length;
  function filter(keepVisible) {
    const query = find.value.toLowerCase().trim();
    const matches = controls.filter(control => {
      if (!full) return !recorded && unfinished(control);
      const { row, search, recommendation, skipped } = control;
      return ({
        all: true, replacement: row.previous, new: !row.previous,
        pending: !recorded && unfinished(control), assessed: Boolean(control.disposition) && !unfinished(control),
        'proof-gap': blockers[row.id],
        advisory: control.advisory,
        recommended: recommendation?.kind === 'recommend' && !skipped,
        model: control.model,
      })[lane.value] &&
        (!family.value || family.value === row.patternId) && (!query || search.includes(query));
    });
    const visible = new Set(matches.slice(0, limit));
    // Keep focus on the row being edited even if it leaves the active filter.
    if (keepVisible) visible.add(keepVisible);
    visibleCards = [...visible];
    for (const band of bands) band.render(visible, full);
    const remaining = Math.max(0, matches.length - limit);
    showMore.hidden = !remaining;
    if (remaining) showMore.textContent = `Show ${Math.min(pageSize, remaining)} more captures`;
    count.textContent = full ? matches.length ? `Showing ${Math.min(limit, matches.length)} of ${matches.length} matching captures.` :
      'No captures match these filters.' : remaining ? `Showing ${limit} of ${matches.length} captures needing assessment.` : '';
  }
  function resetResults() { limit = pageSize; filter(); }
  function setFull(value) {
    full = value;
    filters.hidden = !full;
    browse.textContent = full ? 'Back to captures needing attention' : 'Browse all captures and saved choices';
    browse.setAttribute('aria-expanded', String(full));
    resetResults();
  }
  browse.addEventListener('click', () => setFull(!full));
  showMore.addEventListener('click', () => {
    const earlier = new Set(visibleCards);
    limit += pageSize;
    filter();
    const first = visibleCards.find(control => !earlier.has(control));
    if (first) focusStatus(first.card());
  });
  find.addEventListener('input', resetResults);
  lane.addEventListener('change', resetResults);
  family.addEventListener('change', resetResults);
  const details = root.querySelector('#review-details');
  const gapCount = draft.unresolved.length;
  details.hidden = !gapCount && !autoCount && !assessed.length && !draft.presentation?.advisory;
  root.querySelector('#review-details-summary').textContent =
    `More evidence details (${gapCount} ${gapCount === 1 ? 'pattern' : 'patterns'} with proof gaps · ${autoCount} carried forward)`;
  details.addEventListener('toggle', () => {
    if (!details.open || details.dataset.loaded) return;
    details.dataset.loaded = 'true';
    carriedForward(draft, families);
    evidenceGaps(draft);
  });
  if (draft.presentation?.advisory) {
    const section = root.querySelector('#advisory');
    const style = findings.filter(({ kind }) => kind === 'style-alignment').length;
    const coverage = findings.length - style;
    section.append(element('strong', 'Advisory findings'),
      element('p', `${style} ${style === 1 ? 'style alignment lead' : 'style alignment leads'} · ${coverage} ${coverage === 1 ? 'possible catalog gap' : 'possible catalog gaps'}. These are leads, not review choices or scoring results.`));
    if (findings.length) section.append(button('Show captures with findings', () => {
      lane.value = 'advisory';
      family.value = '';
      find.value = '';
      setFull(true);
      lane.focus();
    }));
    const download = element('a', 'Download findings JSON');
    download.href = `${api}/advisory-findings?${new URLSearchParams({ token })}`;
    download.download = 'ux-guard-evidence-advisory-findings.json';
    section.append(download);
    section.hidden = false;
  }
  function decisions() {
    return controls.map(({ row, disposition, rationale, suggestion }) => ({ id: row.id, disposition, rationale,
      ...(suggestion ? { suggestion } : {}) }));
  }
  function working() {
    return { decisions: decisions().filter(row => row.disposition || row.rationale),
      skipped: controls.filter(control => control.skipped).map(({ row }) => row.id) };
  }
  function fingerprint(value) {
    return JSON.stringify([
      (value?.decisions ?? []).map(({ id, disposition, rationale, suggestion }) => [id, disposition, rationale, suggestion ?? null]).sort(),
      [...(value?.skipped ?? [])].sort(),
    ]);
  }
  const dirty = () => fingerprint(working()) !== fingerprint(checkpoint);
  const conflictText = 'This tab is out of date. Your edits are still here. Open the same review link in a new tab to see the saved draft, or discard only this tab’s edits below.';
  if (!hasTabEdits || !dirty()) baseVersion = checkpoint?.version ?? null;
  else conflict = baseVersion !== (checkpoint?.version ?? null) || Boolean(checkpoint?.completing);
  if (conflict && !recorded) recordResult.textContent = conflictText;

  const captureCount = root.querySelector('#capture-count');
  function showProgress() {
    let decisionsMissing = 0, reasonsMissing = 0;
    for (const control of controls) {
      const work = recorded ? null : unfinished(control);
      if (work === 'decision') decisionsMissing++;
      if (work === 'reason') reasonsMissing++;
      control.sync();
    }
    const remaining = decisionsMissing + reasonsMissing;
    const changed = !recorded && dirty();
    nextUnfinished.hidden = recorded || remaining === 0;
    nextUnfinished.disabled = Boolean(busy);
    save.hidden = recorded || remaining !== 0 || (!controls.length && !autoCount);
    save.disabled = Boolean(busy || conflict || remaining !== 0);
    saveProgress.hidden = recorded || !controls.length || Boolean(checkpoint?.completing);
    saveProgress.disabled = Boolean(busy || conflict || !changed);
    loadSaved.hidden = recorded || !conflict;
    loadSaved.disabled = Boolean(busy);
    const pending = `${remaining} ${remaining === 1 ? 'capture' : 'captures'} needing assessment`;
    if (captureCount.textContent !== pending) captureCount.textContent = pending;
    let text;
    if (recorded) text = 'Capture assessments recorded. No screenshots were taken, and no replacement decisions or audit results changed.';
    else if (busy === 'complete') text = 'Recording the completed capture assessments…';
    else if (checkpoint?.completing && !conflict) text = 'Recording was interrupted. Record completed capture assessments to finish saving the same choices.';
    else if (remaining) {
      text = `${controls.length - decisionsMissing} of ${controls.length} choices entered · ${decisionsMissing} pending.`;
      if (reasonsMissing) text += ` ${reasonsMissing} ${reasonsMissing === 1 ? 'reason needed' : 'reasons needed'} only to complete review.`;
    } else if (controls.length || autoCount) {
      text = `${controls.length ? 'All capture assessments are ready to record.' : 'No individual capture assessments are needed.'} ` +
        'Recording saves those assessments only. It does not take screenshots or accept replacements.';
    } else text = 'No decisions or carried evidence to record.';
    if (progress.textContent !== text) progress.textContent = text;
    let status = '';
    if (!saveProgress.hidden) {
      status = busy === 'save' ? 'Saving draft progress…' :
        changed ? 'Unsaved capture assessments. Save capture choices in progress to return later.' :
        checkpoint ? 'Draft saved. You can close this tab and resume later.' :
        'No edits to save yet. Pending items don’t need a choice.';
      if (!canKeepLocal && changed) status += ' Unsaved edits in this browser may be lost on reload.';
    }
    if (checkpointState.textContent !== status) checkpointState.textContent = status;
  }
  function remember() {
    if (canKeepLocal) try {
      sessionStorage.setItem(tabKey, JSON.stringify({
        baseVersion, working: dirty() || conflict ? working() : null,
      }));
    } catch { canKeepLocal = false; }
  }
  function keep(keepVisible) {
    remember();
    showProgress();
    filter(keepVisible);
  }
  nextUnfinished.addEventListener('click', () => {
    const first = controls.find(unfinished);
    if (!first || recorded || busy) return;
    setFull(false);
    first.focusChoice();
  });
  form.noValidate = true;
  if (fresh && controls.some(control => control.suggestion)) remember();
  showProgress();
  filter();
  reviewBar.hidden = false;
  root.querySelector('#attention').hidden = false;
  root.querySelector('#capture-review').hidden = false;
  function applySaved(decisions, skipped = []) {
    const savedChoices = indexDecisions({ decisions });
    const savedSkips = new Set(skipped);
    for (const control of controls) {
      const value = savedChoices[control.row.id];
      control.disposition = value?.disposition ?? '';
      control.rationale = value?.rationale ?? '';
      control.suggestion = value?.suggestion;
      control.skipped = savedSkips.has(control.row.id);
    }
  }
  function markRecorded(decisions) {
    recorded = true;
    overview.textContent = '';
    applySaved(decisions);
    if (canKeepLocal) try {
      for (const name of [key, skipKey, tabKey]) sessionStorage.removeItem(name);
    } catch { /* the server already recorded the draft */ }
    state.textContent = `Recorded ${decisions.length} capture ${decisions.length === 1 ? 'assessment' : 'assessments'} in the evidence draft.`;
  }
  function focusStatus(target) {
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }
  async function recordReplacement(body) {
    if (busy) throw new Error('Wait for the current Evidence request to finish.');
    if (conflict || (!recorded && dirty())) {
      throw new Error('Save or discard this tab’s capture assessments before accepting a replacement.');
    }
    busy = 'replacement';
    showProgress();
    if (integrated) window.dispatchEvent(new Event('ux-guard:evidence-write'));
    try {
      let response, result;
      try {
        response = await fetch(`${api}/draft/replacement`, {
          method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        result = await response.json();
      } catch {
        throw new Error('Could not confirm recording. Reopen Evidence to check whether the decision was recorded.');
      }
      if (!response.ok && result?.error) throw new Error(result.error);
      if (!response.ok || typeof result?.record?.path !== 'string' || !result.record.path ||
          typeof result.record.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(result.record.sha256)) {
        throw new Error('Could not confirm recording. Reopen Evidence to check whether the decision was recorded.');
      }
      return result.record;
    } finally {
      if (integrated) window.dispatchEvent(new Event('ux-guard:evidence-write'));
      busy = '';
      showProgress();
    }
  }

  async function submit(complete) {
    const action = complete ? save : saveProgress;
    if (action.hidden || action.disabled) return;
    const submitted = complete ? { ...working(), decisions: decisions() } : working();
    recordResult.textContent = '';
    busy = complete ? 'complete' : 'save';
    showProgress();
    if (integrated) window.dispatchEvent(new Event('ux-guard:evidence-write'));
    try {
      const response = await fetch(`${api}/draft${complete ? '' : '/progress'}`, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ bindingHash: draft.bindingHash, baseVersion, ...submitted }),
      });
      const result = await response.json();
      if (!response.ok) {
        conflict = ['draft-conflict', 'already-recorded'].includes(result.code);
        recordResult.textContent = conflict ? conflictText :
          `Could not ${complete ? 'record this draft' : 'save draft progress'}. ${result.error ?? 'Try again.'} Your choices are still in this tab.`;
        return;
      }
      if (complete) {
        if (!result.saved || !Array.isArray(result.recordedDecisions)) throw new Error('Unconfirmed record');
        markRecorded(result.recordedDecisions);
      } else {
        if (!Object.hasOwn(result, 'checkpoint') || fingerprint(result.checkpoint) !== fingerprint(submitted)) {
          throw new Error('Unconfirmed save');
        }
        checkpoint = result.checkpoint;
        baseVersion = checkpoint?.version ?? null;
        remember();
      }
      proposals.render(result.replacementReview, result.replacementReviewError);
    } catch {
      recordResult.textContent = complete ?
        'Could not confirm recording. Your choices are still in this tab. Reload this tab to check whether the complete draft was recorded.' :
        'Could not confirm the save. Your choices are still in this tab. Try Save draft again.';
    } finally {
      if (integrated) window.dispatchEvent(new Event('ux-guard:evidence-write'));
      busy = '';
      showProgress();
      filter();
      if (recorded) focusStatus(progress);
      else if (conflict) loadSaved.focus({ preventScroll: true });
      else if (action.disabled) focusStatus(checkpointState);
      else action.focus({ preventScroll: true });
    }
  }
  form.addEventListener('submit', event => { event.preventDefault(); void submit(true); });
  saveProgress.addEventListener('click', () => void submit(false));
  loadSaved.addEventListener('click', async () => {
    if (busy || !conflict) return;
    busy = 'load';
    showProgress();
    try {
      const current = await getDraft();
      if (current.bindingHash !== draft.bindingHash) throw new Error('Review binding changed');
      if (current.saved) markRecorded(current.recordedDecisions);
      else {
        checkpoint = current.checkpoint ?? null;
        baseVersion = checkpoint?.version ?? null;
        applySaved(checkpoint?.decisions, checkpoint?.skipped);
      }
      proposals.render(current.replacementReview);
      conflict = false;
      if (!recorded) remember();
      recordResult.textContent = '';
      filter();
    } catch {
      recordResult.textContent = 'Could not load the saved draft. Your edits are still in this tab. Try again.';
    } finally {
      busy = '';
      showProgress();
      filter();
      if (conflict) loadSaved.focus({ preventScroll: true });
      else focusStatus(checkpointState.textContent ? checkpointState : progress);
    }
  });
}

export const evidenceReady = load().then(
  () => true,
  (error) => { state.textContent = error.message; return false; },
);
