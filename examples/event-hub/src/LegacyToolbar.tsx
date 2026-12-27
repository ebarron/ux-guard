import { LegacyToolbarButton } from './ui/Primitives';

export function LegacyToolbar({ onExport }) {
  return (
    <header data-ux-context="page-header">
      <LegacyToolbarButton data-ux-contract="ui.button.legacy-toolbar" onClick={onExport}>
        Legacy export
      </LegacyToolbarButton>
    </header>
  );
}
