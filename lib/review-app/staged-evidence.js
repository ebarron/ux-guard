const token = new URLSearchParams(location.hash.slice(1)).get('token');
const headers = { 'X-UX-Guard-Token': token ?? '' };
const state = document.querySelector('#state');
const rows = document.querySelector('#rows');
const save = document.querySelector('#save');
const form = document.querySelector('#review');

function element(tag, text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

function capture(row, side) {
  const asset = row[side];
  const figure = element('figure');
  const image = element('img');
  image.alt = `${side === 'previous' ? 'Saved' : 'Current'} checkpoint: ${asset.snapshot.checkpoint}`;
  image.src = '/api/image?' + new URLSearchParams({ id: row.id, side, token });
  const heading = `${side === 'previous' ? 'Archived approval' : 'Current capture'} · ${asset.snapshot.observationId}`;
  figure.append(image, element('figcaption', heading));
  return figure;
}

async function load() {
  const response = await fetch('/api/draft', { headers });
  if (!response.ok) throw new Error('Open the private staged evidence review link.');
  const draft = await response.json();
  state.textContent = `${draft.rows.length} decisions · saved pattern revision ${draft.revision}.` +
    (draft.saved ? ' Choices already recorded; this draft is read-only.' : '');
  if (draft.unresolved.length) {
    const gap = element('p', 'Not reviewable: some proof is missing or unqualified. Recording these choices does not clear those gaps.');
    const list = element('ul');
    for (const { patternId, missing, other } of draft.unresolved) {
      list.append(element('li', `${patternId}: ${missing.map((x) => x.observationId).join(', ')} (${other} other gaps)`));
    }
    state.after(gap, list);
  }
  const controls = draft.rows.map((row) => {
    const field = element('fieldset');
    const { snapshot, message } = row.current;
    field.append(element('legend', `${row.classification === 'replacement' ? 'Replacement' : 'New proof'} · ${row.patternId}`),
      element('p', `${snapshot.route} · ${snapshot.useCaseId} / ${snapshot.journeyId} / ${snapshot.checkpoint}`),
      element('p', message));
    if (row.previous) field.append(capture(row, 'previous'));
    field.append(capture(row, 'current'));
    if (draft.saved) {
      rows.append(field);
      return null;
    }
    const select = element('select');
    select.required = true;
    for (const [value, label] of [['', 'Choose…'], ['correct', row.previous ? 'Correct replacement for the archived proof' : 'Correct proof'], ['misclassified', 'Misclassified'], ['not-enough-evidence', 'Needs recapture']]) {
      const option = element('option', label);
      option.value = value;
      select.append(option);
    }
    const label = element('label', 'Disposition ');
    label.append(select);
    const note = element('label', 'Reason (required for misclassification or recapture)');
    const rationale = element('textarea');
    rationale.maxLength = 2000;
    select.addEventListener('change', () => { rationale.required = select.value !== 'correct'; });
    note.append(rationale);
    field.append(label, note);
    rows.append(field);
    return { id: row.id, select, rationale, field };
  });
  save.hidden = draft.saved || !controls.length;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (save.hidden || save.disabled) return;
    save.disabled = true;
    try {
      const response = await fetch('/api/draft', {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bindingHash: draft.bindingHash,
          decisions: controls.map(({ id, select, rationale }) => ({ id, disposition: select.value, rationale: rationale.value })),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      controls.forEach(({ field }) => { field.disabled = true; });
      save.hidden = true;
      state.textContent = `Recorded ${controls.length} evidence decisions in a separate draft. The saved reviews are unchanged.`;
    } catch (error) {
      state.textContent = `Nothing recorded. ${error.message}`;
      save.disabled = false;
    }
  });
}

load().catch((error) => { state.textContent = error.message; });
