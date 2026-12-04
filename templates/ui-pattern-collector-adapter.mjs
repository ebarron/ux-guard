// Copy into a repository-owned browser harness and replace only the selectors,
// journey metadata, and output wiring. Do not copy the paint algorithm.
import {
  UI_PATTERN_CONTEXT_ENVELOPE_VERSION,
  capturePlaywrightPaintAttestations,
} from '@edjbarron/ux-guard/ui-pattern-collector';

export async function capturePatternCheckpoint(page, {
  adapters,
  captureScreenshot,
}) {
  const targets = adapters.map(({ id, selector }) => ({
    id,
    locator: page.locator(selector),
  }));
  const { captured, attestations } =
    await capturePlaywrightPaintAttestations({
      targets,
      capture: captureScreenshot,
    });

  // Collect repository-specific component props and semantic context after the
  // screenshot, then pair each node by adapter id and stable locator order.
  // Emit element-observation only when paintAttestation.outcome is "painted".
  // Rejected records may be retained as checkpoint-context with diagnostics.
  return {
    envelopeVersion: UI_PATTERN_CONTEXT_ENVELOPE_VERSION,
    screenshot: captured,
    attestations,
  };
}
