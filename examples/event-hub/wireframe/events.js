const dialog = document.getElementById('event-dialog');

function openDialog(title) {
  document.getElementById('dialog-title').textContent = title;
  dialog.showModal();
}

document.querySelector('[data-ux-id="create-event"]').addEventListener('click', () => openDialog('Create event'));
document.querySelector('[data-ux-id="export-schedule"]').addEventListener('click', () => openDialog('Export schedule'));

for (const row of document.querySelectorAll('tr[data-ux-record]')) {
  const { uxRecord } = row.dataset;
  const status = row.querySelector('[role="status"]');
  status.classList.add('status-badge');
  Object.assign(status.dataset, {
    uxId: `status-${uxRecord}`,
    uxContract: 'ui.badge.status',
    uxIntent: 'status-indicator',
    uxVariant: 'info',
  });

  const edit = row.querySelector('button') ?? document.createElement('button');
  edit.type = 'button';
  edit.textContent = 'Edit event';
  edit.setAttribute('aria-haspopup', 'dialog');
  Object.assign(edit.dataset, {
    uxId: `edit-${uxRecord}`,
    uxContract: 'ui.button.record-action',
    uxIntent: 'record-action',
    uxVariant: 'subtle',
  });
  edit.addEventListener('click', () => openDialog(`Edit ${row.cells[0].textContent}`));
  if (!edit.parentNode) row.cells[2].append(edit);
}

document.querySelector('[role="radiogroup"]').addEventListener('change', (event) => {
  document.querySelector('caption').textContent = event.target.value === 'calendar' ? 'Calendar schedule' : 'Event list';
});
