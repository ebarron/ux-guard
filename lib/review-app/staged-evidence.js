const token = new URLSearchParams(location.hash.slice(1)).get('token');
const headers = { 'X-UX-Guard-Token': token ?? '' };
const state = document.querySelector('#state');
const rows = document.querySelector('#rows');
const save = document.querySelector('#save');
const saveProgress = document.querySelector('#save-progress');
const checkpointState = document.querySelector('#checkpoint-state');
const loadSaved = document.querySelector('#load-saved');
const form = document.querySelector('#review');
const lane = document.querySelector('#lane');
const family = document.querySelector('#family');
const find = document.querySelector('#find');
const progress = document.querySelector('#progress');
const nextUnfinished = document.querySelector('#next-unfinished');
const recordResult = document.querySelector('#record-result');
const count = document.querySelector('#count');
const choices = ['', 'correct', 'misclassified', 'not-enough-evidence'];
const label = (value, paired, name) => ({
  '': 'Leave pending',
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

function capture(row, side, details) {
  const asset = row[side];
  const figure = element('figure');
  const heading = side === 'previous' ? 'Archived proof' : 'Current capture';
  const url = '/api/image?' + new URLSearchParams({ id: row.id, side, token });
  const link = element('a', 'Open original full screenshot');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  figure.append(element('strong', heading));
  if (details?.bounds) {
    const status = element('p', 'Loading verified element crop…', 'hint');
    figure.append(status);
    const { width, height, crop } = details.bounds;
    const image = new Image();
    image.src = url;
    image.decode().then(() => {
      if (image.naturalWidth !== width || image.naturalHeight !== height) throw new Error('Image size changed');
      const zoom = Math.min(3, Math.max(1, 460 / crop.width));
      const canvas = element('canvas');
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `${heading}, element crop: ${asset.message || 'unlabelled element'}`);
      canvas.width = Math.ceil(crop.width * zoom);
      canvas.height = Math.ceil(crop.height * zoom);
      const context = canvas.getContext('2d');
      context.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
      status.replaceWith(canvas);
    }).catch(() => { status.textContent = 'Verified crop could not be displayed; inspect the original screenshot.'; });
  } else {
    figure.append(element('p', 'No verified screenshot-relative crop is available.', 'hint'));
  }
  figure.append(link);
  return figure;
}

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
  document.querySelector('#carried').append(group);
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
  document.querySelector('#gaps').append(box);
}

function button(text, action) {
  const control = element('button', text);
  control.type = 'button';
  control.addEventListener('click', action);
  return control;
}

function draftRecommendationGroups({ controls, families, inspect, keep, saved, canApply }) {
  const section = document.querySelector('#recommendations');
  const eligible = controls.filter(control => control.recommendation?.kind === 'recommend');
  if (!eligible.length) return () => {};
  const pending = ({ skipped, select, rationale }) => !skipped && !select.value && !rationale.value.trim();
  section.append(element('h2', 'Strong new recommendations'),
    element('p', `${eligible.length} of ${controls.length} evidence decisions have a strong recommendation. The other ${controls.length - eligible.length} need individual review. Recommendations are new observations, not automatic carry-forward.`),
    element('p', 'Scan the included captures, then apply the unanswered ones to your draft in one action per pattern. You can skip or change any choice. Nothing is recorded by applying recommendations.'));
  const refresh = [];
  for (const id of new Set(eligible.map(({ row }) => row.patternId))) {
    const name = families[id]?.name ?? 'Existing pattern';
    const included = eligible.filter(({ row }) => row.patternId === id);
    const exceptions = controls.filter(({ row, recommendation }) => row.patternId === id && recommendation?.kind !== 'recommend');
    const group = element('section', '', 'recommendation-group');
    group.append(element('h3', `${name} · ${included.length} recommended`));
    const why = element('ul');
    for (const reason of new Set(included.map(control => control.recommendation.reason))) why.append(element('li', reason));
    group.append(why);
    const targets = new Map();
    for (const { recommendation } of included) targets.set(recommendation.target, (targets.get(recommendation.target) ?? 0) + 1);
    group.append(element('p', `Included: ${[...targets].map(([target, count]) => count > 1 ? `${target} (${count} captures)` : target).join(' · ')}`));
    if (exceptions.length) {
      const omitted = new Map();
      for (const { recommendation } of exceptions) {
        const reason = recommendation?.reason ?? 'No strong recommendation is available for this capture.';
        omitted.set(reason, (omitted.get(reason) ?? 0) + 1);
      }
      const reasons = element('ul');
      for (const [reason, count] of omitted) reasons.append(element('li', `${count} · ${reason}`));
      const inspectExceptions = element('details');
      inspectExceptions.append(element('summary', 'Inspect excluded captures'));
      const list = element('ul', '', 'recommendation-checks');
      for (const control of exceptions) {
        const target = control.recommendation?.code === 'whole-landmark' ? 'Navigation landmark' :
          control.row.current.message || control.row.current.snapshot.component || 'Capture';
        const item = element('li');
        item.append(button(`${target} · ${control.row.current.snapshot.route}`, () => inspect(control)),
          element('span', ` ${control.recommendation?.reason ?? 'Review individually.'}`));
        list.append(item);
      }
      inspectExceptions.append(list);
      group.append(element('p', `${exceptions.length} not included in this group:`), reasons, inspectExceptions);
    }
    const details = element('details');
    details.append(element('summary', 'Inspect or skip individual captures'));
    const checks = element('ul', '', 'recommendation-checks');
    const inspectors = included.map(control => {
      const { target } = control.recommendation;
      const { route, checkpoint } = control.row.current.snapshot;
      const item = element('li');
      const skip = element('input');
      skip.type = 'checkbox';
      const skipLabel = element('label', `Skip ${target} · ${route} · ${checkpoint} in this group`);
      skipLabel.prepend(skip);
      skip.addEventListener('change', () => { control.skipped = skip.checked; keep(); });
      const current = element('span', '', 'hint');
      item.append(button(`Inspect ${target} · ${route}`, () => inspect(control)), skipLabel, current);
      checks.append(item);
      return () => {
        skip.checked = control.skipped;
        skip.disabled = !canApply() || Boolean(control.select.value || control.rationale.value.trim());
        current.textContent = control.select.value ? ` · ${label(control.select.value, false, name)}` : '';
      };
    });
    details.append(checks);
    const status = element('p', '', 'hint');
    status.setAttribute('role', 'status');
    const apply = button('', () => {
      if (!canApply()) return;
      const unanswered = included.filter(pending);
      for (const control of unanswered) {
        control.select.value = 'correct';
        control.showReason();
        control.field.open = false;
      }
      keep();
      status.textContent = `${unanswered.length} choices added to this draft. Individual choices were preserved.`;
    });
    refresh.push(() => {
      const remaining = included.filter(pending).length;
      apply.hidden = saved;
      apply.disabled = !remaining || !canApply();
      apply.textContent = `Use ${remaining} ${name} ${remaining === 1 ? 'recommendation' : 'recommendations'} in draft`;
      inspectors.forEach(update => update());
    });
    group.append(details, apply, status);
    section.append(group);
  }
  return () => refresh.forEach(update => update());
}

async function load() {
  async function getDraft() {
    const response = await fetch('/api/draft', { headers });
    if (response.status === 403) throw new Error('Open the private staged evidence review link.');
    const draft = await response.json();
    if (!response.ok) throw new Error(draft.error ?? 'Could not load this evidence review.');
    return draft;
  }
  const draft = await getDraft();
  const autoCount = draft.carried?.length ?? 0;
  state.textContent = draft.saved ? 'This evidence draft has been recorded.' :
    `${draft.rows.length} ${draft.rows.length === 1 ? 'capture needs' : 'captures need'} your review.`;
  const families = draft.presentation?.families ?? {};
  carriedForward(draft, families);
  evidenceGaps(draft);
  const key = `staged-uxguard-evidence:${draft.bindingHash}`;
  const skipKey = `${key}:skipped-recommendations`;
  const tabKey = `${key}:working`;
  let checkpoint = draft.checkpoint ?? null;
  let baseVersion = checkpoint?.version ?? null;
  let local = indexDecisions(checkpoint), skipped = new Set(checkpoint?.skipped);
  let hasTabEdits = false, canKeepLocal = true, busy = '', recorded = draft.saved, conflict = false;
  try {
    const stored = sessionStorage.getItem(tabKey);
    if (stored !== null) {
      const tab = JSON.parse(stored);
      if (tab.working) {
        local = indexDecisions(tab.working);
        skipped = new Set(tab.working.skipped);
        baseVersion = tab.baseVersion;
        hasTabEdits = true;
      }
    } else {
      const earlier = [draft.previousCarryBindingHash, draft.previousBindingHash].filter(Boolean)
        .map(hash => sessionStorage.getItem(`staged-uxguard-evidence:${hash}`)).find(value => value !== null);
      const tabDecisions = sessionStorage.getItem(key) ?? earlier;
      const tabSkips = sessionStorage.getItem(skipKey);
      if (tabDecisions != null || tabSkips != null) {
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

  const controls = [...draft.rows].sort((a, b) => Number(Boolean(b.previous)) - Number(Boolean(a.previous))).map(row => {
    const field = element('details', '', 'row');
    const { snapshot, message } = row.current;
    const pattern = families[row.patternId];
    const info = draft.presentation?.captures?.[row.id];
    const recommendation = draft.presentation?.recommendations?.[row.id];
    const name = pattern?.name ?? 'this pattern';
    const target = message || info?.current?.ariaLabel;
    const short = target?.length > 78 ? `${target.slice(0, 75)}…` : target;
    const title = row.previous ? `Possible replacement for ${name}` : `New evidence for ${name}`;
    const summary = element('summary', short ? `${title} · ${short}` : title);
    const missing = element('span', '', 'hint');
    summary.append(missing);
    field.append(summary,
      element('h3', row.previous
        ? 'Does this capture show the same use as the evidence it would replace?'
        : `We found this during the re-audit. Does it belong to ${name}?`),
      element('p', pattern?.whenToUse?.[0] ?? pattern?.definition, 'criterion'),
      ...(recommendation ? [element('p', recommendation.reason, 'hint')] : []),
      showCaptures(field, row, info));
    const editor = element('fieldset');
    editor.append(element('legend', 'Your draft choice'));
    const select = element('select');
    addOptions(select, choices.map(value => [value, label(value, row.previous, name)]));
    const decisionLabel = element('label', 'Decision ');
    decisionLabel.append(select);
    const reasonLabel = element('label', 'What doesn’t fit, or what is missing? (required to complete)');
    const rationale = element('textarea');
    rationale.maxLength = 2000;
    reasonLabel.append(rationale);
    editor.append(decisionLabel, reasonLabel);
    field.append(editor, rule(pattern), technical(row, info));
    editor.hidden = draft.saved;
    if (!draft.saved && local[row.id]) {
      if (choices.includes(local[row.id].disposition)) select.value = local[row.id].disposition;
      if (typeof local[row.id].rationale === 'string') rationale.value = local[row.id].rationale.slice(0, 2000);
    }
    function showReason() {
      rationale.required = Boolean(select.value && select.value !== 'correct');
      reasonLabel.hidden = !rationale.required;
    }
    showReason();
    const control = { row, select, rationale, editor, field, missing, recommendation, showReason, skipped: skipped.has(row.id),
      search: [row.id, row.previous?.snapshot.observationId, message, pattern?.name, snapshot.route, snapshot.checkpoint,
        snapshot.useCaseId, snapshot.journeyId].join(' ').toLowerCase() };
    select.addEventListener('change', () => {
      if (!select.value && recommendation?.kind === 'recommend') control.skipped = true;
      showReason();
      keep(control);
    });
    rationale.addEventListener('input', () => keep(control));
    rows.append(field);
    return control;
  });

  const hasRecommendations = controls.some(control => control.recommendation?.kind === 'recommend');
  addOptions(lane, [
    ['all', 'All decisions'], ['replacement', 'Possible replacements'],
    ['new', 'New evidence'], ['pending', 'Unfinished decisions'],
    ...(hasRecommendations ? [['recommended', 'Strong recommendations'], ['individual', 'Individual review']] : []),
  ]);
  addOptions(family, [['', 'All families'], ...[...new Set(draft.rows.map(row => row.patternId))]
    .sort((a, b) => (families[a]?.name ?? a).localeCompare(families[b]?.name ?? b))
    .map(id => [id, families[id]?.name ?? id])]);
  function filter(keepVisible) {
    const query = find.value.toLowerCase().trim();
    let visible = 0;
    for (const control of controls) {
      const { row, field, search, recommendation, skipped } = control;
      const show = ({
        all: true, replacement: row.previous, new: !row.previous,
        // Keep a row visible while its decision or reason is being edited.
        pending: unfinished(control) || control === keepVisible,
        recommended: recommendation?.kind === 'recommend' && !skipped,
        individual: recommendation?.kind !== 'recommend' || skipped,
      })[lane.value] &&
        (!family.value || family.value === row.patternId) && (!query || search.includes(query));
      field.hidden = !show;
      if (show) visible++;
    }
    count.textContent = visible === controls.length ? '' : `${visible} of ${controls.length} shown.`;
  }
  find.addEventListener('input', () => filter());
  lane.addEventListener('change', () => filter());
  family.addEventListener('change', () => filter());
  document.querySelector('#filters').hidden = controls.length === 0;
  if (hasRecommendations) lane.value = 'individual';
  filter();
  if (!hasRecommendations && controls[0]) controls[0].field.open = true;
  const refreshGroups = draftRecommendationGroups({ controls, families, keep, saved: draft.saved,
    canApply: () => !busy && !recorded && !(checkpoint?.completing && !conflict),
    inspect({ field, row }) {
      lane.value = 'all';
      family.value = row.patternId;
      find.value = '';
      filter();
      field.open = true;
      field.scrollIntoView({ block: 'center' });
      field.querySelector('summary').focus();
    },
  });

  function decisions() {
    return controls.map(({ row, select, rationale }) => ({ id: row.id, disposition: select.value, rationale: rationale.value }));
  }
  function working() {
    return { decisions: decisions().filter(row => row.disposition || row.rationale),
      skipped: controls.filter(control => control.skipped).map(({ row }) => row.id) };
  }
  function fingerprint(value) {
    return JSON.stringify([
      (value?.decisions ?? []).map(({ id, disposition, rationale }) => [id, disposition, rationale]).sort(),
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
      const hint = work === 'decision' ? ' · Pending' : work === 'reason' ? ' · Needs a reason to complete' : '';
      if (control.missing.textContent !== hint) control.missing.textContent = hint;
      control.editor.disabled = Boolean(busy || recorded || (checkpoint?.completing && !conflict));
    }
    const remaining = decisionsMissing + reasonsMissing;
    const changed = !recorded && dirty();
    nextUnfinished.hidden = recorded || remaining === 0;
    nextUnfinished.disabled = Boolean(busy);
    save.hidden = recorded || (!controls.length && !autoCount);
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
      const needs = [
        decisionsMissing && `${decisionsMissing} ${decisionsMissing === 1 ? 'needs a decision' : 'need a decision'}`,
        reasonsMissing && `${reasonsMissing} ${reasonsMissing === 1 ? 'needs a reason' : 'need a reason'}`,
      ].filter(Boolean).join('; ');
      text = `${controls.length - remaining} of ${controls.length} decisions ready in this tab. ${remaining} unfinished: ${needs}. To record a complete draft, decide each capture and explain any “Doesn’t fit” or “Can’t tell” choice.`;
    } else if (controls.length || autoCount) {
      text = `${controls.length ? 'All decisions are ready in this tab.' : 'No individual decisions are needed.'} Select Record complete evidence draft to record separately. This does not change approvals or complete the audit.`;
    } else text = 'No decisions or carried evidence to record.';
    if (progress.textContent !== text) progress.textContent = text;
    let status = '';
    if (!saveProgress.hidden) {
      const pending = 'Save draft keeps your progress for later. Pending rows can stay unanswered.';
      status = busy === 'save' ? 'Saving draft progress…' :
        `${changed ? 'Unsaved edits in this tab. ' : checkpoint ? 'Draft saved. ' : 'No draft saved yet. '}${pending}`;
      if (checkpoint && changed && busy !== 'save') status = `A draft is saved. ${status}`;
      if (!canKeepLocal && changed) status += ' Unsaved edits in this browser may be lost on reload.';
    }
    if (checkpointState.textContent !== status) checkpointState.textContent = status;
    refreshGroups();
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
    first.field.open = true;
    const input = unfinished(first) === 'reason' ? first.rationale : first.select;
    input.focus({ preventScroll: true });
    input.scrollIntoView({ block: 'center' });
  });
  form.noValidate = true;
  showProgress();
  function markRecorded(message) {
    recorded = true;
    for (const { editor } of controls) editor.hidden = true;
    if (canKeepLocal) try {
      for (const name of [key, skipKey, tabKey]) sessionStorage.removeItem(name);
    } catch { /* the server already recorded the draft */ }
    state.textContent = message;
  }
  function focusStatus(target) {
    target.tabIndex = -1;
    target.focus();
  }
  async function submit(complete) {
    const action = complete ? save : saveProgress;
    if (action.hidden || action.disabled) return;
    const submitted = complete ? { decisions: decisions() } : working();
    recordResult.textContent = '';
    busy = complete ? 'complete' : 'save';
    showProgress();
    try {
      const response = await fetch(complete ? '/api/draft' : '/api/draft/progress', {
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
      else if (conflict) loadSaved.focus();
      else if (action.disabled) focusStatus(checkpointState);
      else action.focus();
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
          control.skipped = savedSkips.has(control.row.id);
          control.showReason();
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
      if (conflict) loadSaved.focus();
      else focusStatus(checkpointState.textContent ? checkpointState : progress);
    }
  });
}

load().catch((error) => { state.textContent = error.message; });
