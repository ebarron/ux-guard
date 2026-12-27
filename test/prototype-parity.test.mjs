import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectHtmlContractEvidence } from '../lib/browser-contracts.mjs';
import {
  COMPONENT_CONTRACTS_KIND,
  COMPONENT_CONTRACTS_VERSION,
  validateComponentContracts,
} from '../lib/component-contracts.mjs';
import { comparePrototypeAndProduction } from '../lib/prototype-parity.mjs';

function sharedContracts() {
  return validateComponentContracts({
    kind: COMPONENT_CONTRACTS_KIND,
    version: COMPONENT_CONTRACTS_VERSION,
    components: [
      {
        id: 'ui.button.dialog-launch',
        name: 'Dialog launch button',
        component: 'Button',
        intents: ['dialog-launch'],
        expectedSemantics: { elements: ['button'], roles: ['button'] },
        visualTreatment: { disallowNavigationChevron: true },
        behavioral: { safeToTrigger: true, expectDialogOpen: true, disallowNavigation: true },
        status: 'approved',
        enforcement: 'enforced',
      },
      {
        id: 'ui.link.quiet-nav',
        name: 'Quiet nav link',
        component: 'Link',
        intents: ['forward-navigation'],
        expectedSemantics: { elements: ['a'], roles: ['link'] },
        visualTreatment: { disallowFilledBackground: true, disallowButtonBorder: true },
        status: 'approved',
        enforcement: 'enforced',
      },
    ],
    rules: [],
  });
}

test('prototype and production achieve parity despite layout/pixel differences when contracts match', () => {
  const contracts = sharedContracts();
  const protoHtml = `
    <header data-ux-context="page-header" data-ux-rect="16,16,1000,60">
      <button data-ux-id="create" data-ux-contract="ui.button.dialog-launch" data-ux-rect="20,20,120,36">Create event</button>
      <a href="/archive" data-ux-id="archive" data-ux-contract="ui.link.quiet-nav" data-ux-rect="160,20,110,36">Past events ›</a>
    </header>
  `;
  const prodHtml = `
    <header data-ux-context="page-header" data-ux-rect="32,24,1200,80">
      <div class="react-shell">
        <button data-ux-id="btn-create" data-ux-contract="ui.button.dialog-launch" data-ux-rect="800,32,148,40">Create event</button>
        <a href="/archive" data-ux-id="lnk-archive" data-ux-contract="ui.link.quiet-nav" data-ux-rect="970,36,130,32">Past events ›</a>
      </div>
    </header>
  `;
  const okBehavior = {
    authorized: true,
    safeFixture: true,
    action: 'click',
    dialogOpened: true,
    navigated: false,
    urlBefore: '/events',
    urlAfter: '/events',
  };
  const proto = collectHtmlContractEvidence(protoHtml, {
    adapter: { id: 'wireframe', framework: 'html-wireframe', target: 'prototype' },
    route: '/events',
    behavioral: { create: okBehavior },
  });
  const prod = collectHtmlContractEvidence(prodHtml, {
    adapter: { id: 'react', framework: 'react', target: 'production' },
    route: '/events',
    behavioral: { 'btn-create': okBehavior },
  });

  const parity = comparePrototypeAndProduction({ contracts, prototypeEvidence: proto, productionEvidence: prod });
  assert.equal(parity.status, 'parity');
  assert.equal(parity.discrepancies.length, 0);
  assert.equal(parity.unresolved.length, 0);
});

test('prototype-to-production parity catches behavioral, semantic, and quiet-link regressions', () => {
  const contracts = sharedContracts();
  const protoHtml = `
    <header data-ux-context="page-header">
      <button data-ux-id="create" data-ux-contract="ui.button.dialog-launch">Create event</button>
      <a href="/archive" data-ux-id="archive" data-ux-contract="ui.link.quiet-nav">Past events ›</a>
    </header>
  `;
  const regressedProdHtml = `
    <style>.filled-link { background-color: #2563eb; border: 1px solid #2563eb; }</style>
    <header data-ux-context="page-header">
      <button data-ux-id="create" data-ux-contract="ui.button.dialog-launch">Create event ›</button>
      <a href="/archive" class="filled-link" data-ux-id="archive" data-ux-contract="ui.link.quiet-nav">Past events ›</a>
    </header>
  `;
  const proto = collectHtmlContractEvidence(protoHtml, {
    adapter: { id: 'wireframe', framework: 'html-wireframe', target: 'prototype' },
    route: '/events',
    behavioral: {
      create: { authorized: true, safeFixture: true, action: 'click', dialogOpened: true, navigated: false, urlBefore: '/events', urlAfter: '/events' },
    },
  });
  const prod = collectHtmlContractEvidence(regressedProdHtml, {
    adapter: { id: 'react', framework: 'react', target: 'production' },
    route: '/events',
    behavioral: {
      create: { authorized: true, safeFixture: true, action: 'click', dialogOpened: false, navigated: true, urlBefore: '/events', urlAfter: '/events/new' },
    },
  });

  const parity = comparePrototypeAndProduction({ contracts, prototypeEvidence: proto, productionEvidence: prod });
  assert.equal(parity.status, 'regression');
  const codes = new Set(parity.discrepancies.map((d) => d.code));
  assert.ok(codes.has('behavioral-regression'));
  assert.ok(codes.has('visual-treatment-regression'));
  assert.ok(codes.has('new-contract-violation-in-production'));
});

function parityOf(prototype, production, { debt, protoTarget = 'prototype', ...options } = {}) {
  const collect = (html, target) =>
    collectHtmlContractEvidence(html, { adapter: { id: target, framework: 'x', target }, route: '/events', ...options });
  return comparePrototypeAndProduction({
    contracts: sharedContracts(),
    prototypeEvidence: collect(prototype, protoTarget),
    productionEvidence: collect(production, 'production'),
    debt,
  });
}
const codesOf = (report) => report.discrepancies.map((d) => d.code);

test('parity treats record ids and counts as data but reports removed duplicates and hidden controls', () => {
  const row = (id) => `<tr data-ux-record="${id}"><td><button data-ux-intent="record-action">Edit</button></td></tr>`;
  const table = (...ids) => `<table><tbody>${ids.map(row).join('')}</tbody></table>`;
  assert.deepEqual(codesOf(parityOf(table('a', 'b', 'c'), table('x'))), []);
  assert.deepEqual(codesOf(parityOf(table('a'), '<table></table>')), ['missing-in-production']);

  const link = '<a href="/n">Next</a>';
  assert.deepEqual(codesOf(parityOf(link + link, link)), ['missing-in-production']);
  assert.deepEqual(codesOf(parityOf(link, '<a href="/n" style="display:none">Next</a>')), ['missing-in-production']);

  const extra = parityOf(link, `${link}<a href="/o">Other</a>`);
  assert.equal(extra.status, 'parity');
  assert.deepEqual(extra.productionOnly.controls.map((c) => c.accessibleName), ['Other']);
});

test('parity pairs a control whose binding or label changed instead of calling it missing', () => {
  const bound = '<a href="/n" data-ux-contract="ui.link.quiet-nav">Next</a>';
  assert.deepEqual(codesOf(parityOf(bound, '<a href="/n">Next</a>')), ['contract-binding-regression']);
  assert.deepEqual(codesOf(parityOf(bound, bound.replace('Next', 'Continue'))), ['accessible-name-regression']);
});

test('parity reports failed probes, mislabelled adapters, and unmatched viewports as incomplete', () => {
  const link = '<a href="/n">Next</a>';
  const mislabelled = parityOf(link, link, { protoTarget: 'production' });
  assert.equal(mislabelled.status, 'incomplete');
  assert.deepEqual(mislabelled.unresolved.map((u) => u.code), ['adapter-target-mismatch']);

  const collect = (width, behavioral) =>
    collectHtmlContractEvidence('<button id="b" data-ux-intent="dialog-launch">Open</button>', {
      route: '/e', viewport: { width, height: 800 }, behavioral: { b: behavioral },
    });
  const compare = (prototypeEvidence, productionEvidence) =>
    comparePrototypeAndProduction({ contracts: sharedContracts(), prototypeEvidence, productionEvidence });
  const ok = { authorized: true, safeFixture: true, dialogOpened: true, navigated: false };
  const failed = compare(collect(800, ok), { ...collect(800, { authorized: true, safeFixture: true, error: 'timeout' }), adapter: { id: 'p', framework: 'x' } });
  assert.deepEqual(failed.discrepancies, []);
  assert.deepEqual(failed.unresolved.map((u) => u.code), ['behavioral-evidence-asymmetry']);

  const viewports = compare(collect(800, ok), { ...collect(375, ok), adapter: { id: 'p', framework: 'x' } });
  assert.equal(viewports.status, 'incomplete');
  assert.deepEqual(viewports.unresolved.map((u) => u.code), ['screen-missing-in-production']);
  assert.equal(viewports.productionOnly.screens.length, 1);
});
