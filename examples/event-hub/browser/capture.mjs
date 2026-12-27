import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import {
  collectPlaywrightContractEvidence, createBrowserContractEvidence, evaluateBrowserContracts,
} from '../../../lib/browser-contracts.mjs';
import { parseComponentContracts } from '../../../lib/component-contracts.mjs';
import { comparePrototypeAndProduction } from '../../../lib/prototype-parity.mjs';
import { EVENTS_ROUTE, WIREFRAME_PATH, serveReact, serveWireframe } from './sites.mjs';

export const contracts = parseComponentContracts(
  await readFile(new URL('../ux-guard/component-contracts.json', import.meta.url), 'utf8'),
);
export const VIEWPORTS = [{ width: 1280, height: 800 }, { width: 375, height: 667 }];

export async function startEventHub(onClose) {
  const production = await serveReact();
  onClose(production.close);
  const prototype = await serveWireframe();
  onClose(prototype.close);
  const browser = await chromium.launch();
  onClose(() => browser.close());
  return {
    browser,
    production: {
      origin: production.origin, path: EVENTS_ROUTE, adapterId: 'react-production', title: 'Event Hub — React reference',
    },
    prototype: {
      origin: prototype.origin, path: WIREFRAME_PATH, adapterId: 'html-wireframe', title: 'Event Hub — Interactive Wireframe',
    },
  };
}

export async function capture(browser, site, { viewports = VIEWPORTS, mutate } = {}) {
  const { framework, target, bindings } = contracts.adapters[site.adapterId];
  const adapter = { id: site.adapterId, framework, target };
  const screens = [];
  for (const viewport of viewports) {
    const page = await browser.newPage({ viewport, locale: 'en-US' });
    try {
      const failures = [];
      page.on('pageerror', (error) => failures.push(error.message));
      await page.goto(`${site.origin}${site.path}`);
      assert.equal(await page.title(), site.title);
      await page.locator('[data-ux-id="edit-evt-8"]').waitFor();
      await mutate?.(page);
      const evidence = await collectPlaywrightContractEvidence(page, {
        adapter, bindings, contracts, route: EVENTS_ROUTE, state: 'populated', role: 'event-manager',
        authorizeBehavioralChecks: true, safeFixture: true, settleMs: 200,
      });
      assert.deepEqual(failures, [], `${site.adapterId} threw in the browser`);
      for (const screen of evidence.screens) {
        for (const { behavioral } of screen.controls) {
          if (!behavioral) continue;
          // Keep the observed path/query/hash, without unstable ephemeral loopback ports.
          for (const key of ['urlBefore', 'urlAfter']) {
            if (behavioral[key]?.startsWith(`${site.origin}/`)) behavioral[key] = behavioral[key].slice(site.origin.length);
          }
        }
        screens.push(screen);
      }
    } finally {
      await page.close();
    }
  }
  return createBrowserContractEvidence({ adapter, screens });
}

export function assertCleanEvidence(evidence, target) {
  const { adapterId, path } = target === 'prototype'
    ? { adapterId: 'html-wireframe', path: WIREFRAME_PATH }
    : { adapterId: 'react-production', path: EVENTS_ROUTE };
  assert.deepEqual(evidence.adapter, { id: adapterId, framework: contracts.adapters[adapterId].framework, target });
  assert.deepEqual(evidence.screens.map((screen) => screen.viewport), VIEWPORTS);
  for (const screen of evidence.screens) {
    assert.equal(screen.route, EVENTS_ROUTE);
    assert.equal(screen.state, 'populated');
    assert.equal(screen.role, 'event-manager');
    assert.equal(screen.hasHorizontalOverflow, false);
    assert.ok(screen.landmarks.longLists.some((list) => list.kind === 'table' && list.itemCount === 8));
    const bound = screen.controls.filter((c) => c.binding?.contractId);
    assert.deepEqual(new Set(bound.map((c) => c.binding.contractId)), new Set(contracts.components
      .filter((c) => c.status === 'approved').map((c) => c.id)));
    assert.ok(bound.every((c) => c.visible && c.rect.width > 0 && c.rect.height > 0 && !c.rect.synthetic));
    assert.equal(bound.filter((c) => c.binding.intent === 'record-action').length, 8);
    const probed = screen.controls.filter((c) => c.behavioral);
    assert.deepEqual(probed.map((c) => c.id), ['create-event']);
    assert.deepEqual(probed[0].behavioral, {
      authorized: true, safeFixture: true, action: 'click', dialogOpened: true, dialogTitle: 'Create event',
      navigated: false, urlBefore: path, urlAfter: path,
    });
  }
  const evaluation = evaluateBrowserContracts(contracts, evidence);
  assert.deepEqual(evaluation.findings, []);
  assert.deepEqual(evaluation.unresolved, []);
}

export function compare(prototypeEvidence, productionEvidence) {
  return comparePrototypeAndProduction({ contracts, prototypeEvidence, productionEvidence });
}

export function assertCleanParity(prototype, production) {
  assertCleanEvidence(prototype, 'prototype');
  assertCleanEvidence(production, 'production');
  const result = compare(prototype, production);
  assert.deepEqual(result.unresolved, []);
  assert.deepEqual(result.discrepancies, []);
  assert.deepEqual(result.productionOnly, { screens: [], controls: [] });
  assert.equal(result.matchedScreens.length, VIEWPORTS.length);
  assert.equal(result.status, 'parity');
}
