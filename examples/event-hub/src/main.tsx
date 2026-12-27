import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { EventsPage } from './EventsPage';
import './styles.css';

const events = [
  { id: 'evt-1', name: 'Spring Regatta', status: 'Open' },
  { id: 'evt-2', name: 'Harbor Cup', status: 'Open' },
  { id: 'evt-3', name: 'Summer Sprint', status: 'Draft' },
  { id: 'evt-4', name: 'Twilight Series', status: 'Open' },
  { id: 'evt-5', name: 'Junior Qualifier', status: 'Open' },
  { id: 'evt-6', name: 'Autumn Classic', status: 'Draft' },
  { id: 'evt-7', name: 'Invitational', status: 'Open' },
  { id: 'evt-8', name: 'Season Finale', status: 'Planned' },
];

function EventHub() {
  const [dialogTitle, setDialogTitle] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const [viewMode, setViewMode] = useState('List');

  useEffect(() => {
    if (dialogTitle && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [dialogTitle]);

  return (
    <>
      <EventsPage
        events={events}
        setCreateDialogOpen={() => setDialogTitle('Create event')}
        openEditDialog={(id) => setDialogTitle(`Edit ${events.find((event) => event.id === id)?.name}`)}
        exportSchedule={() => setDialogTitle('Export schedule')}
        viewMode={viewMode}
        setViewMode={setViewMode}
      />
      <dialog id="event-dialog" ref={dialog} aria-labelledby="dialog-title" onClose={() => setDialogTitle('')}>
        <h2 id="dialog-title">{dialogTitle}</h2>
        <form method="dialog">
          <button type="submit">Done</button>
        </form>
      </dialog>
    </>
  );
}

const destination = {
  '/clubs/demo': 'Demo club',
  '/clubs/demo/events/archive': 'Past events',
}[window.location.pathname];

createRoot(document.getElementById('root')!).render(
  destination ? <main><h1>{destination}</h1></main> : <EventHub />,
);
