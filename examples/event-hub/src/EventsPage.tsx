import React from 'react';
import { Button, Link, SegmentedControl, StatusBadge } from './ui/Primitives';

export function EventsPage({ events = [], setCreateDialogOpen, openEditDialog, exportSchedule, viewMode, setViewMode }) {
  return (
    <main>
      <nav aria-label="Return navigation" data-ux-context="return-nav" data-ux-group="return-nav">
        <Link
          variant="quiet"
          href="/clubs/demo"
          data-ux-id="return-to-club"
          data-ux-contract="ui.link.return-nav"
          data-ux-intent="return-navigation"
        >
          Back to club
        </Link>
      </nav>

      <header data-ux-context="page-header">
        <h1>Upcoming Events</h1>
        <div data-ux-group="page-actions">
          <Button
            variant="secondary"
            aria-haspopup="dialog"
            data-ux-id="create-event"
            data-ux-contract="ui.button.dialog-launch"
            data-ux-intent="dialog-launch"
            onClick={() => setCreateDialogOpen(true)}
          >
            Create event
          </Button>
          <Button
            variant="primary"
            data-ux-id="export-schedule"
            data-ux-contract="ui.button.page-management"
            data-ux-intent="page-management"
            onClick={() => exportSchedule()}
          >
            Export schedule
          </Button>
        </div>
        <nav aria-label="Schedule destinations" data-ux-context="forward-nav" data-ux-group="forward-nav">
          <Link
            variant="quiet"
            href="/clubs/demo/events/archive"
            data-ux-id="past-events-link"
            data-ux-contract="ui.link.quiet-nav"
            data-ux-intent="forward-navigation"
          >
            Past events ›
          </Link>
        </nav>
      </header>

      <SegmentedControl
        variant="standard"
        aria-label="View mode"
        data-ux-id="view-mode"
        data-ux-contract="ui.selection.view-mode"
        data-ux-intent="selection"
        options={['List', 'Calendar']}
        value={viewMode}
        onChange={setViewMode}
      />

      <table data-ux-id="events-table">
        <caption>{viewMode === 'Calendar' ? 'Calendar schedule' : 'Event list'}</caption>
        <tbody>
          {events.map((event) => (
            <tr key={event.id} data-ux-record={event.id} data-ux-context="record">
              <td>{event.name}</td>
              <td>
                <StatusBadge
                  variant="info"
                  data-ux-id={`status-${event.id}`}
                  data-ux-contract="ui.badge.status"
                  data-ux-intent="status-indicator"
                >
                  {event.status}
                </StatusBadge>
              </td>
              <td>
                <Button
                  variant="subtle"
                  aria-haspopup="dialog"
                  data-ux-id={`edit-${event.id}`}
                  data-ux-contract="ui.button.record-action"
                  data-ux-intent="record-action"
                  onClick={() => openEditDialog(event.id)}
                >
                  Edit event
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
