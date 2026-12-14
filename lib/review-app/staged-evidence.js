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
const choices = ['', 'correct', 'misclassified', 'not-enough-evidence'];
const findingLabel = kind => kind === 'style-alignment' ? 'Style alignment lead' : 'Possible catalog gap';
const label = (value, paired, name) => ({
  '': 'Decide later',
  correct: paired ? 'Confirm replacement' : `Add to ${name}`,
  misclassified: 'Doesn’t fit this pattern',
  'not-enough-evidence': 'Can’t tell from this capture',
})[value];

function unfinished({ select, rationale }) {
  if (!select.value) return 'decision';
  return select.value !== 'correct' && !rationale.value.trim() ? 'reason' : null;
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
    const section = element('section', '', 'evidence-band');
    const heading = element('h2', title);
    section.append(heading);
    const tiles = element('div', '', 'tiles');
    if (shared) {
      section.append(button(`View ${members.length} captures in context`, () => showContext(title, members)));
      const eligible = () => members.filter(control => !control.skipped && !control.select.value &&
        !control.rationale.value.trim() && !['no', 'uncertain'].includes(control.model?.verdict));
      const apply = button('Yes to remaining in this group', () => {
        if (!canApply()) return;
        for (const control of eligible()) control.choose('correct');
        keep();
      });
      section.append(apply);
      section.refresh = () => { apply.hidden = !canApply() || !eligible().length; };
    }
    tiles.append(...members.map(({ field }) => field));
    section.append(tiles);
    rows.append(section);
    bands.push({ section, members });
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

function showReplacementProposal(proposal, review, canRecord) {
  if (!proposal) return;
  const panel = root.querySelector('#replacement-proposals');
  panel.hidden = false;
  panel.append(element('h2', 'Proposed evidence replacements'),
    element('p', 'Historical continuity is not proven. The original decisions and archive stay intact.'),
    element('p', review ? 'A Yes records prospective replacement for only the named obligations. The staged approval check requires the recorded receipt’s exact pin. Leaving a group pending records nothing.' :
      'Inspection only. No replacement decision can be recorded without enabling a policy for this exact proposal.'));
  for (const [index, group] of proposal.groups.entries()) {
    const box = element('details', '', 'row');
    box.append(element('summary', `${group.criterion.name} · ${group.current.length} current examples · ${group.primary ?
      'one pending current observation' : `${group.archived.length} historical obligations`}`),
      element('p', group.criterion.purpose));
    if (group.proof) box.append(element('p', group.proof === 'visible-tab-controls' ?
      'The strip is horizontally clipped, but every tab including the selected tab is fully painted.' :
      'This capture proves the grouped headers and expanded detail structure. It does not show every horizontally scrollable column.'));
    const columns = element('div', '', 'captures');
    for (const side of [group.primary ? 'primary' : 'archived', 'current']) {
      const entries = side === 'primary' ? [group.primary] : group[side];
      const url = item => `${api}/image?` + new URLSearchParams({
        id: item.id, side, proposal: proposal.proposalHash, token,
      });
      const heading = side === 'primary' ? 'Original current observation to retain' :
        side === 'archived' ? 'Historical evidence to retain in the archive' : 'Current examples proposed for use';
      const column = element('section');
      const representative = entries[0];
      const displaySide = side === 'current' ? 'current' : 'previous';
      column.append(element('h3', heading), capture({ [displaySide]: { message: representative.purpose } },
        displaySide, { bounds: { ...representative.viewport, crop: representative.screenshot.crop } }, false, url(representative)));
      const list = element('ul');
      for (const item of entries) {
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
    box.append(columns);
    const choice = review?.groups[index];
    if (choice) {
      const status = element('p', choice.record ? choice.pinned ? 'Affirmative receipt pinned.' :
        `Affirmative receipt recorded, not pinned: ${choice.record.path} · SHA-256 ${choice.record.sha256}` :
        choice.actionable ? 'Pending.' : 'Conflicts with a saved disposition.');
      status.setAttribute('role', 'status');
      if (choice.actionable && !choice.record) {
        const accept = button(group.primary ? 'Yes — use this capture for the pending current proof' :
          'Yes — use these examples for the listed historical proof', async () => {
          if (!canRecord()) {
            status.textContent = 'Save or discard this tab’s other edits and reopen before recording a replacement.';
            return;
          }
          accept.disabled = true;
          try {
            const response = await fetch(`${api}/draft/replacement`, {
              method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
              body: JSON.stringify({ decision: 'affirmative', proposalHash: review.proposalHash,
                basisHash: review.basisHash, groupHash: choice.groupHash }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error ?? 'Could not record this replacement.');
            status.textContent = `Affirmative receipt recorded, not pinned: ${result.record.path} · SHA-256 ${result.record.sha256}`;
          } catch (error) {
            status.textContent = error.message;
            accept.disabled = false;
          }
        });
        box.append(accept, button('Leave pending', () => { box.open = false; }));
      }
      box.append(status);
    }
    panel.append(box);
  }
  if (proposal.unaddressedHistory.length) {
    const details = element('details');
    details.append(element('summary', `${proposal.unaddressedHistory.length} historical obligations in these patterns are outside this proposal`));
    const list = element('ul');
    for (const item of proposal.unaddressedHistory) list.append(element('li', item.observationId));
    details.append(list);
    panel.append(details);
  }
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
    `${draft.rows.length} captures · ${grouped.length} groups of the same control · ${autoCount} carried forward · ${draft.unresolved.length} patterns with evidence gaps.`;
  const families = draft.presentation?.families ?? {};
  showReplacementProposal(draft.replacementProposal, draft.replacementReview, () => !busy && !dirty());
  carriedForward(draft, families);
  evidenceGaps(draft);
  const selectionKey = hash => `staged-uxguard-evidence:${hash}${integrated ? `:${draft.workingScope}` : ''}`;
  const key = selectionKey(draft.bindingHash);
  const skipKey = `${key}:skipped-recommendations`;
  const tabKey = `${key}:working`;
  let checkpoint = draft.checkpoint ?? null;
  let baseVersion = checkpoint?.version ?? null;
  let local = indexDecisions(checkpoint), skipped = new Set(checkpoint?.skipped);
  let hasTabEdits = false, previousTab = false, canKeepLocal = true, busy = '', recorded = draft.saved, conflict = false;
  try {
    const stored = sessionStorage.getItem(tabKey);
    if (stored !== null) {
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
  } else if (!recorded) overview.textContent = 'Choose Yes or No from the capture, use View in context when needed, or decide later. Save draft keeps your choices.';

  const controls = [...draft.rows].sort((a, b) => Number(Boolean(b.previous)) - Number(Boolean(a.previous))).map((row, index) => {
    const field = element('article', '', 'row tile');
    const { snapshot, message } = row.current;
    const pattern = families[row.patternId];
    const info = draft.presentation?.captures?.[row.id];
    const recommendation = draft.presentation?.recommendations?.[row.id];
    const prediction = model[row.id];
    const advisory = byFinding.get(row.id);
    const name = pattern?.name ?? 'this pattern';
    const target = recommendation?.kind === 'recommend' ? recommendation.target :
      message || info?.current?.ariaLabel || snapshot.component || 'Captured target';
    const title = element('h3', target.length > 86 ? `${target.slice(0, 83)}…` : target);
    title.id = `evidence-title-${index}`;
    field.setAttribute('aria-labelledby', title.id);
    const question = element('p', row.previous
      ? `Does this do the same job as the archived ${name} evidence it would replace?`
      : `Does this do the job of ${name}?`, 'question');
    question.id = `evidence-question-${index}`;
    const location = `${snapshot.route} · ${snapshot.checkpoint}`;
    field.append(title, element('p', location, 'hint'), question,
      ...(row.previous ? [capture(row, 'previous', info?.previous, true)] : []),
      capture(row, 'current', info?.current, true));
    if (blockers[row.id]) field.append(element('p', blockers[row.id], 'hint'));
    const editor = element('fieldset');
    editor.setAttribute('aria-labelledby', question.id);
    const select = { value: '' }; // Draft disposition; no hidden or required form input.
    const status = element('p', '', 'choice-status');
    const why = prediction && element('p', `${prediction.verdict === 'uncertain' ? 'Model uncertain' :
      `Model suggests ${prediction.verdict === 'yes' ? 'Yes' : 'No'}`}: ${prediction.reason}`, 'hint');
    const reasonLabel = element('label', 'Why? Needed only to complete review.');
    const rationale = element('textarea');
    rationale.maxLength = 2000;
    reasonLabel.append(rationale);
    const affirmative = button('Yes', () => setChoice('correct'));
    const negative = button('No', () => setChoice('misclassified'));
    const defer = button('Decide later', () => setChoice(''));
    const unsure = button('Can’t tell', () => setChoice('not-enough-evidence'));
    const context = button('View in context', () => showContext(`Evidence in context · ${name}`, [control]));
    for (const action of [affirmative, negative, defer, unsure, context]) {
      action.setAttribute('aria-label', `${action.textContent}: ${target} · ${location}`);
    }
    editor.append(affirmative, negative, defer, unsure, reasonLabel);
    field.append(editor, context, status);
    if (why && !recorded) field.append(why);
    if (advisory) field.append(element('p', findingLabel(advisory.kind), 'hint'));
    editor.hidden = recorded;
    const localChoice = local[row.id];
    let suggestion = localChoice?.suggestion;
    if (localChoice) {
      if (choices.includes(localChoice.disposition)) select.value = localChoice.disposition;
      if (typeof localChoice.rationale === 'string') rationale.value = localChoice.rationale.slice(0, 2000);
    } else if (fresh && !skipped.has(row.id) && ['yes', 'no'].includes(prediction?.verdict)) {
      select.value = prediction.verdict === 'yes' ? 'correct' : 'misclassified';
      rationale.value = prediction.verdict === 'no' ? prediction.reason : '';
      suggestion = prediction.digest;
    }
    function showChoice() {
      reasonLabel.hidden = !select.value || select.value === 'correct';
      for (const [action, value] of [[affirmative, 'correct'], [negative, 'misclassified'], [defer, ''], [unsure, 'not-enough-evidence']]) {
        action.setAttribute('aria-pressed', String(select.value === value));
      }
      const selected = select.value === 'correct' ? 'Yes' : select.value === 'misclassified' ? 'No' :
        select.value ? 'Can’t tell' : 'Pending';
      status.textContent = recorded ? '' : `${selected}${suggestion ? ' · model-selected' : ''}` +
        (select.value && select.value !== 'correct' && !rationale.value.trim() ? ' · reason needed to complete' : '');
    }
    const control = { row, select, rationale, editor, field, recommendation, model: prediction, why, advisory,
      info, pattern, target, affirmative, showChoice, skipped: skipped.has(row.id),
      get suggestion() { return suggestion; }, set suggestion(value) { suggestion = value; },
      choose(value) {
        if (suggestion && value !== select.value) rationale.value = '';
        suggestion = undefined;
        select.value = value;
        if (!value) control.skipped = true;
        showChoice();
      },
      search: [row.id, row.previous?.snapshot.observationId, message, pattern?.name, snapshot.route, snapshot.checkpoint,
        snapshot.useCaseId, snapshot.journeyId].join(' ').toLowerCase() };
    function setChoice(value) {
      if (!canApply()) return;
      control.choose(value);
      keep(control);
    }
    rationale.addEventListener('input', () => { suggestion = undefined; showChoice(); keep(control); });
    showChoice();
    return control;
  });

  const hasRecommendations = controls.some(control => control.recommendation?.kind === 'recommend');
  function canApply() { return !busy && !recorded && !(checkpoint?.completing && !conflict); }
  const bands = evidenceBands(controls, grouped, keep, canApply);
  addOptions(lane, [
    ['all', 'All captures'], ['replacement', 'Possible replacements'],
    ['new', 'New evidence'], ['pending', 'Pending or needs a reason'],
    ...(findings.length ? [['advisory', 'Advisory findings']] : []),
    ...(assessed.length ? [['model', 'Model suggestions']] : []),
    ...(hasRecommendations ? [['recommended', 'Rule-backed suggestions']] : []),
  ]);
  addOptions(family, [['', 'All families'], ...[...new Set(draft.rows.map(row => row.patternId))]
    .sort((a, b) => (families[a]?.name ?? a).localeCompare(families[b]?.name ?? b))
    .map(id => [id, families[id]?.name ?? id])]);
  function filter(keepVisible) {
    const query = find.value.toLowerCase().trim();
    let visible = 0;
    for (const control of controls) {
      const { row, field, search, recommendation, skipped } = control;
      // Keep focus on the row being edited even if it leaves the active filter.
      const show = control === keepVisible || (({
        all: true, replacement: row.previous, new: !row.previous,
        pending: unfinished(control),
        advisory: control.advisory,
        recommended: recommendation?.kind === 'recommend' && !skipped,
        model: control.model,
      })[lane.value] &&
        (!family.value || family.value === row.patternId) && (!query || search.includes(query)));
      field.hidden = !show;
      if (show) visible++;
    }
    for (const { section, members } of bands) section.hidden = members.every(({ field }) => field.hidden);
    count.textContent = visible === controls.length ? '' : `${visible} of ${controls.length} shown.`;
  }
  find.addEventListener('input', () => filter());
  lane.addEventListener('change', () => filter());
  family.addEventListener('change', () => filter());
  root.querySelector('#filters').hidden = controls.length === 0;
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
      filter();
      lane.focus();
    }));
    const download = element('a', 'Download findings JSON');
    download.href = `${api}/advisory-findings?${new URLSearchParams({ token })}`;
    download.download = 'ux-guard-evidence-advisory-findings.json';
    section.append(download);
    section.hidden = false;
  }
  filter();

  function decisions() {
    return controls.map(({ row, select, rationale, suggestion }) => ({ id: row.id, disposition: select.value, rationale: rationale.value,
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

  function showProgress() {
    let decisionsMissing = 0, reasonsMissing = 0;
    for (const control of controls) {
      const work = recorded ? null : unfinished(control);
      if (work === 'decision') decisionsMissing++;
      if (work === 'reason') reasonsMissing++;
      control.editor.disabled = !canApply();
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
    let text;
    if (recorded) text = 'Evidence draft recorded. This does not change approvals or complete the audit.';
    else if (busy === 'complete') text = 'Recording the complete evidence draft…';
    else if (checkpoint?.completing && !conflict) text = 'Recording was interrupted. Select Record complete evidence draft to finish recording the same decisions.';
    else if (remaining) {
      text = `${controls.length - decisionsMissing} of ${controls.length} choices entered · ${decisionsMissing} pending.`;
      if (reasonsMissing) text += ` ${reasonsMissing} ${reasonsMissing === 1 ? 'reason needed' : 'reasons needed'} only to complete review.`;
    } else if (controls.length || autoCount) {
      text = `${controls.length ? 'All decisions are ready.' : 'No individual decisions are needed.'} Recording a complete draft is separate.`;
    } else text = 'No decisions or carried evidence to record.';
    if (progress.textContent !== text) progress.textContent = text;
    let status = '';
    if (!saveProgress.hidden) {
      status = busy === 'save' ? 'Saving draft progress…' :
        changed ? 'Unsaved changes. Save draft to keep them and return later.' :
        checkpoint ? 'Draft saved. You can close this tab and resume later.' :
        'No edits to save yet. Pending items don’t need a choice.';
      if (!canKeepLocal && changed) status += ' Unsaved edits in this browser may be lost on reload.';
    }
    if (checkpointState.textContent !== status) checkpointState.textContent = status;
    for (const { section } of bands) section.refresh?.();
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
    lane.value = 'pending';
    family.value = '';
    find.value = '';
    filter();
    const input = unfinished(first) === 'reason' ? first.rationale : first.affirmative;
    input.focus({ preventScroll: true });
    input.scrollIntoView({ block: 'center' });
  });
  form.noValidate = true;
  if (fresh && controls.some(control => control.suggestion)) remember();
  showProgress();
  reviewBar.hidden = false;
  function markRecorded(message) {
    recorded = true;
    overview.textContent = '';
    for (const { editor, why, showChoice } of controls) { editor.hidden = true; why?.remove(); showChoice(); }
    if (canKeepLocal) try {
      for (const name of [key, skipKey, tabKey]) sessionStorage.removeItem(name);
    } catch { /* the server already recorded the draft */ }
    state.textContent = message;
  }
  function focusStatus(target) {
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }
  async function submit(complete) {
    const action = complete ? save : saveProgress;
    if (action.hidden || action.disabled) return;
    const submitted = complete ? { ...working(), decisions: decisions() } : working();
    recordResult.textContent = '';
    busy = complete ? 'complete' : 'save';
    showProgress();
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
        if (!result.saved) throw new Error('Unconfirmed record');
        markRecorded(`Recorded ${controls.length} evidence decisions in a separate draft. The saved reviews are unchanged.`);
      } else {
        if (!Object.hasOwn(result, 'checkpoint') || fingerprint(result.checkpoint) !== fingerprint(submitted)) {
          throw new Error('Unconfirmed save');
        }
        checkpoint = result.checkpoint;
        baseVersion = checkpoint?.version ?? null;
        remember();
      }
    } catch {
      recordResult.textContent = complete ?
        'Could not confirm recording. Your choices are still in this tab. Reload this tab to check whether the complete draft was recorded.' :
        'Could not confirm the save. Your choices are still in this tab. Try Save draft again.';
    } finally {
      busy = '';
      showProgress();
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
      if (current.saved) markRecorded('This evidence draft has been recorded.');
      else {
        checkpoint = current.checkpoint ?? null;
        baseVersion = checkpoint?.version ?? null;
        const savedChoices = indexDecisions(checkpoint);
        const savedSkips = new Set(checkpoint?.skipped);
        for (const control of controls) {
          const value = savedChoices[control.row.id];
          control.select.value = value?.disposition ?? '';
          control.rationale.value = value?.rationale ?? '';
          control.suggestion = value?.suggestion;
          control.skipped = savedSkips.has(control.row.id);
          control.showChoice();
        }
      }
      conflict = false;
      if (!recorded) remember();
      recordResult.textContent = '';
      filter();
    } catch {
      recordResult.textContent = 'Could not load the saved draft. Your edits are still in this tab. Try again.';
    } finally {
      busy = '';
      showProgress();
      if (conflict) loadSaved.focus({ preventScroll: true });
      else focusStatus(checkpointState.textContent ? checkpointState : progress);
    }
  });
}

export const evidenceReady = load().then(
  () => true,
  (error) => { state.textContent = error.message; return false; },
);
