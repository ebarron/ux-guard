import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { chromium } from 'playwright';
import { collectPlaywrightContractEvidence } from '../../../lib/browser-contracts.mjs';
import { assertCleanParity, capture, compare, startEventHub, VIEWPORTS } from './capture.mjs';
import { ARCHIVE_ROUTE, serveFiles } from './sites.mjs';

let hub;
let clean;
before(async (t) => {
  hub = await startEventHub((close) => t.after(close));
  clean = {
    prototype: await capture(hub.browser, hub.prototype),
    production: await capture(hub.browser, hub.production),
  };
});

test('built React and independent wireframe pass real Chromium parity', async () => {
  assert.notEqual(hub.production.origin, hub.prototype.origin);
  assertCleanParity(clean.prototype, clean.production);

  for (const site of [hub.prototype, hub.production]) {
    const page = await hub.browser.newPage({ viewport: VIEWPORTS[1] });
    try {
      await page.goto(`${site.origin}${site.path}`);
      await page.getByRole('radio', { name: 'Calendar' }).check();
      assert.equal(await page.locator('caption').textContent(), 'Calendar schedule');
      await page.locator('[data-ux-id="edit-evt-8"]').click();
      await page.getByRole('dialog', { name: 'Edit Season Finale' }).waitFor();
      await page.getByRole('button', { name: 'Done' }).click();
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      await page.getByRole('link', { name: 'Past events' }).click();
      await page.getByRole('heading', { name: 'Past events' }).waitFor();
      assert.equal(new URL(page.url()).pathname, ARCHIVE_ROUTE);
    } finally {
      await page.close();
    }
  }
});

for (const side of ['production', 'prototype']) {
  test(`parity detects changed click behavior in rendered ${side} control`, async () => {
    const changed = await capture(hub.browser, hub[side], {
      viewports: [VIEWPORTS[1]],
      mutate: (page) => page.evaluate(({ side, archive }) => {
        // Change just this disposable page. Capture phase replaces the actual
        // click behavior before the app/wireframe handler and the browser action.
        const button = document.querySelector('[data-ux-id="create-event"]');
        button.addEventListener('click', (event) => {
          event.stopPropagation();
          event.preventDefault();
          if (side === 'production') location.assign(archive);
        }, { capture: true });
      }, { side, archive: ARCHIVE_ROUTE }),
    });
    const probe = changed.screens[0].controls.find((c) => c.id === 'create-event').behavioral;
    assert.equal(probe.error, undefined);
    assert.equal(probe.dialogOpened, false);
    assert.equal(probe.navigated, side === 'production');
    const mobile = (evidence) => ({ ...evidence, screens: evidence.screens.filter((s) => s.viewport.width === 375) });
    const result = compare(
      side === 'prototype' ? changed : mobile(clean.prototype),
      side === 'production' ? changed : mobile(clean.production),
    );
    assert.equal(result.status, 'regression');
    const finding = result.discrepancies.find((d) => d.code === 'behavioral-regression');
    assert.equal(finding?.controlKey, 'ui.button.dialog-launch::create event');
    assert.equal(finding[side].dialogOpened, false);
  });
}

const probePolicy = {
  kind: 'ux-guard-component-contracts',
  version: 1,
  components: [
    { id: 'probe.safe', status: 'approved', behavioral: { safeToTrigger: true } },
    { id: 'probe.proposed', status: 'proposed', behavioral: { safeToTrigger: true } },
    { id: 'probe.unsafe', status: 'approved', behavioral: { safeToTrigger: false } },
    { id: 'probe.destructive', status: 'approved', intents: ['destructive-operation'], behavioral: { safeToTrigger: true } },
  ].map((entry) => ({ component: 'Button', name: entry.id, enforcement: 'enforced', ...entry })),
};
const gates = { contracts: probePolicy, authorizeBehavioralChecks: true, safeFixture: true, settleMs: 0 };
const blocked = `
  <button type="button" id="destructive-label" data-ux-contract="probe.safe">Delete demo</button>
  <div data-ux-destructive="true"><button type="button" id="marked" data-ux-contract="probe.safe">Do it</button></div>
  <button type="button" id="intent" data-ux-intent="destructive-operation" data-ux-contract="probe.safe">Do it</button>
  <button type="button" id="contract-intent" data-ux-contract="probe.destructive">Do it</button>
  <button id="submit" form="fixture-form" data-ux-contract="probe.safe">Implicit submit</button>
  <form id="fixture-form">
    <button type="reset" id="reset" data-ux-contract="probe.safe">Restore</button>
    <input type="image" alt="Apply" id="image-submit" data-ux-contract="probe.safe">
  </form>
  <button type="button" id="disabled" data-ux-contract="probe.safe" disabled>Disabled</button>
  <fieldset disabled><button type="button" id="disabled-fieldset" data-ux-contract="probe.safe">Disabled</button></fieldset>
  <div aria-disabled="true"><button type="button" id="disabled-aria" data-ux-contract="probe.safe">Disabled</button></div>
  <button type="button" id="hidden" hidden data-ux-contract="probe.safe">Hidden</button>
  <button type="button" id="proposed" data-ux-contract="probe.proposed">Proposed</button>
  <button type="button" id="unsafe" data-ux-contract="probe.unsafe">Not authorized by contract</button>
  <button type="button" id="unbound">Unbound</button>
  <button type="button" data-ux-id="ambiguous" data-ux-contract="probe.safe">Duplicate</button>
  <button type="button" data-ux-id="ambiguous" data-ux-contract="probe.safe">Duplicate</button>`;

async function probePage(t, controls) {
  const fixture = `<!doctype html><meta charset="utf-8">
    ${controls}
    <dialog aria-label="Probe result"><p>Fixture effect only</p></dialog>
    <script>
      function record(event) {
        const log = JSON.parse(sessionStorage.getItem('probes') || '[]');
        sessionStorage.setItem('probes', JSON.stringify([...log, event]));
      }
      document.addEventListener('submit', (e) => { e.preventDefault(); record('submit-event'); });
      document.addEventListener('reset', (e) => { e.preventDefault(); record('reset-event'); });
      document.addEventListener('click', (e) => {
        const { id, dataset } = e.target;
        record(id || dataset.uxId);
        if (id === 'first') document.body.dataset.dirty = 'yes';
        if (id === 'second') record(document.body.dataset.dirty ? 'dirty' : 'pristine');
        if (id === 'open' || id === 'second') document.querySelector('dialog').showModal();
      });
    </script>`;
  const site = await serveFiles(new Map([['/', { type: 'text/html', source: fixture }]]));
  t.after(site.close);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(site.origin);
  return { page, log: () => page.evaluate(() => JSON.parse(sessionStorage.getItem('probes') || '[]')) };
}

test('caller/fixture/contract/control gates prevent real clicks', async (t) => {
  const { page, log } = await probePage(t, `${blocked}
    <button type="button" id="open" class="safe-probe">Open dialog</button>`);
  const options = { ...gates, bindings: [{ contractId: 'probe.safe', selector: '.safe-probe' }] };
  for (const overrides of [
    { authorizeBehavioralChecks: false }, { safeFixture: false }, { contracts: null },
  ]) {
    const evidence = await collectPlaywrightContractEvidence(page, { ...options, ...overrides });
    assert.ok(evidence.screens[0].controls.every((c) => !c.behavioral));
    assert.deepEqual(await log(), []);
  }
  const { screens: [screen] } = await collectPlaywrightContractEvidence(page, options);
  for (const id of ['disabled', 'disabled-fieldset', 'disabled-aria']) {
    assert.equal(screen.controls.find((control) => control.id === id)?.disabled, true, id);
  }
  const probed = screen.controls.filter((c) => c.behavioral);
  assert.deepEqual(probed.map((c) => c.id), ['open']);
  assert.equal(probed[0].binding.bindingMethod, 'adapter-selector');
  assert.equal(probed[0].behavioral.dialogTitle, 'Probe result');
  assert.equal(probed[0].behavioral.navigated, false);
  assert.deepEqual(await log(), ['open']);
});

test('reload clears same-URL DOM mutations before the next probe', async (t) => {
  const { page, log } = await probePage(t, `
    <button type="button" id="first" data-ux-contract="probe.safe">Change DOM only</button>
    <button type="button" id="second" data-ux-contract="probe.safe">Check fresh document</button>`);
  const { screens: [screen] } = await collectPlaywrightContractEvidence(page, gates);
  assert.deepEqual(await log(), ['first', 'second', 'pristine']);
  assert.deepEqual(screen.controls.map((c) => c.behavioral?.dialogOpened), [false, true]);
  assert.equal(await page.locator('dialog').isVisible(), false);
});

test('probe sequence stops when custom reset throws or leaves the dialog open', async (t) => {
  const { page, log } = await probePage(t, `
    <button type="button" id="open" data-ux-contract="probe.safe">Open dialog</button>
    <button type="button" id="second" data-ux-contract="probe.safe">Must not click</button>`);
  for (const resetPage of [async () => { throw new Error('test reset failure'); }, async () => {}]) {
    await page.reload();
    await page.evaluate(() => sessionStorage.clear());
    const { screens: [screen] } = await collectPlaywrightContractEvidence(page, { ...gates, resetPage });
    assert.deepEqual(await log(), ['open']);
    assert.equal(screen.controls[0].behavioral.dialogOpened, true);
    assert.equal(screen.controls[1].behavioral, undefined);
  }
});
