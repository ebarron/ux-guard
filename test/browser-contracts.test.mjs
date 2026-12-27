import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  collectHtmlContractEvidence,
  collectPlaywrightContractEvidence,
  evaluateBrowserContracts,
} from '../lib/browser-contracts.mjs';
import {
  COMPONENT_CONTRACTS_KIND,
  COMPONENT_CONTRACTS_VERSION,
  validateComponentContracts,
} from '../lib/component-contracts.mjs';

function makeContracts() {
  return validateComponentContracts({
    kind: COMPONENT_CONTRACTS_KIND,
    version: COMPONENT_CONTRACTS_VERSION,
    policies: { longListMinItems: 4 },
    components: [
      {
        id: 'ui.button.dialog-launch',
        name: 'Dialog launch button',
        component: 'Button',
        approvedVariants: ['secondary'],
        intents: ['dialog-launch'],
        expectedSemantics: { elements: ['button'], roles: ['button'] },
        visualTreatment: { disallowNavigationChevron: true },
        behavioral: {
          safeToTrigger: true,
          trigger: 'click',
          expectDialogOpen: true,
          disallowNavigation: true,
        },
        status: 'approved',
        enforcement: 'enforced',
      },
      {
        id: 'ui.button.destructive',
        name: 'Destructive delete button',
        component: 'Button',
        intents: ['destructive-operation'],
        behavioral: { safeToTrigger: true, trigger: 'click', expectDialogOpen: true },
        status: 'approved',
        enforcement: 'enforced',
      },
      {
        id: 'ui.link.quiet-nav',
        name: 'Quiet link',
        component: 'Link',
        intents: ['forward-navigation'],
        expectedSemantics: { elements: ['a'], roles: ['link'] },
        visualTreatment: { disallowFilledBackground: true, disallowButtonBorder: true },
        status: 'approved',
        enforcement: 'enforced',
      },
      {
        id: 'ui.button.record-action',
        name: 'Record action',
        component: 'Button',
        intents: ['record-action'],
        placement: { within: 'record' },
        status: 'approved',
        enforcement: 'enforced',
      },
    ],
    rules: [
      { id: 'r.nav-links', name: 'Nav uses links', kind: 'nav-uses-links', status: 'approved', enforcement: 'enforced' },
      { id: 'r.return-sep', name: 'Return nav separated', kind: 'return-nav-separation', status: 'approved', enforcement: 'enforced' },
      { id: 'r.before-list', name: 'Actions before list', kind: 'actions-before-long-list', params: { minItems: 4 }, status: 'approved', enforcement: 'enforced' },
      { id: 'r.overflow', name: 'Responsive overflow', kind: 'responsive-no-overflow', status: 'approved', enforcement: 'enforced' },
      { id: 'r.selection', name: 'Selection control', kind: 'selection-control-over-toggle-buttons', status: 'approved', enforcement: 'enforced' },
      { id: 'r.badge', name: 'Status noninteractive', kind: 'status-badge-noninteractive', status: 'approved', enforcement: 'enforced' },
    ],
  });
}

test('Playwright collector only clicks explicitly authorized safe non-destructive controls', async () => {
  const contracts = makeContracts();
  const clicked = [];
  let currentUrl = 'https://app.invalid/events';
  let dialogOpen = false;

  const fakePage = {
    url: () => currentUrl,
    viewportSize: () => ({ width: 1280, height: 800 }),
    locator: (selector) => ({
      first: () => ({
        click: async () => {
          clicked.push(selector);
          if (selector === '[data-ux-id="open-create"]') dialogOpen = true;
          if (selector === '[data-ux-id="bad-nav"]') currentUrl = 'https://app.invalid/other';
        },
      }),
    }),
    evaluate: async (fn) => {
      if (fn.name === 'collectDomSnapshotInBrowser') {
        return {
          documentScrollWidth: 1280,
          hasHorizontalOverflow: false,
          landmarks: { headings: [], pageHeaders: [], sectionHeaders: [], records: [], longLists: [], navGroups: [], actionGroups: [], dialogs: [] },
          controls: [
            {
              id: 'open-create',
              probeSelector: '[data-ux-id="open-create"]',
              destructive: false,
              binding: { contractId: 'ui.button.dialog-launch', intent: 'dialog-launch', context: 'page-header', recordId: null, bindingMethod: 'explicit-annotation' },
              tagName: 'button',
              role: 'button',
              accessibleName: 'Create event',
              text: 'Create event',
              classes: [],
              adornments: { hasNavChevron: false },
              computedStyle: {},
              rect: { x: 20, y: 20, width: 120, height: 36 },
              ancestry: { inPageHeader: true },
            },
            {
              id: 'delete-all',
              probeSelector: '[data-ux-id="delete-all"]',
              destructive: true,
              binding: { contractId: 'ui.button.destructive', intent: 'destructive-operation', context: 'page-header', recordId: null, bindingMethod: 'explicit-annotation' },
              tagName: 'button',
              role: 'button',
              accessibleName: 'Delete all',
              text: 'Delete all',
              classes: [],
              adornments: { hasNavChevron: false },
              computedStyle: {},
              rect: { x: 160, y: 20, width: 100, height: 36 },
              ancestry: { inPageHeader: true },
            },
          ],
        };
      }
      return { opened: dialogOpen, title: dialogOpen ? 'Create event' : null };
    },
  };

  // Unauthorized by default: zero clicks, behavioral contract stays unresolved!
  const unauthorized = await collectPlaywrightContractEvidence(fakePage, { contracts });
  assert.deepEqual(clicked, []);
  const unauthEval = evaluateBrowserContracts(contracts, unauthorized);
  assert.ok(unauthEval.unresolved.some((u) => u.code === 'behavioral-check-not-authorized'));

  // Authorized in safe fixture: clicks safe dialog button, NEVER clicks destructive button!
  const authorized = await collectPlaywrightContractEvidence(fakePage, {
    contracts,
    authorizeBehavioralChecks: true,
    safeFixture: true,
  });
  assert.deepEqual(clicked, ['[data-ux-id="open-create"]']);
  const authEval = evaluateBrowserContracts(contracts, authorized);
  assert.equal(authEval.findings.filter((f) => f.controlId === 'open-create').length, 0);
  assert.ok(authEval.compliant.some((c) => c.controlId === 'open-create'));
  assert.ok(authEval.unresolved.some((u) => u.controlId === 'delete-all' && u.code === 'behavioral-check-not-authorized'));
});

test('browser contract evaluator detects quiet-link styling, misplaced record actions, list ordering, nav mixing, and overflow', () => {
  const contracts = makeContracts();
  const brokenHtml = `
    <!doctype html>
    <html>
    <head>
      <style>
        .loud-link { background-color: #1d4ed8; border: 1px solid #1d4ed8; color: #fff; }
      </style>
    </head>
    <body>
      <nav data-ux-group="mixed-nav" data-ux-context="return-nav" data-ux-rect="10,10,300,36">
        <a href="/home" data-ux-id="ret" data-ux-intent="return-navigation" data-ux-rect="10,10,80,36">Back</a>
        <a href="/next" class="loud-link" data-ux-id="fwd" data-ux-contract="ui.link.quiet-nav" data-ux-intent="forward-navigation" data-ux-rect="100,10,120,36">Next ›</a>
      </nav>
      <button type="button" data-ux-id="toggle-view" data-ux-intent="selection" data-ux-rect="10,60,120,36">Switch to Grid</button>
      <button type="button" role="status" data-ux-id="click-badge" data-ux-intent="status-indicator" data-ux-rect="10,110,80,28">Open</button>
      <table data-ux-id="tbl" data-ux-rect="10,150,400,200">
        <tr data-ux-record="r1" data-ux-rect="10,160,300,40"><td>A</td></tr>
        <tr data-ux-record="r2" data-ux-rect="10,200,300,40"><td>B</td></tr>
        <tr data-ux-record="r3" data-ux-rect="10,240,300,40"><td>C</td></tr>
        <tr data-ux-record="r4" data-ux-rect="10,280,300,40"><td>D</td></tr>
      </table>
      <div data-ux-group="late-actions" data-ux-rect="10,400,420,40">
        <button type="button" data-ux-id="stray-row-act" data-ux-contract="ui.button.record-action" data-ux-rect="350,400,120,36">Edit row</button>
      </div>
    </body>
    </html>
  `;
  const evidence = collectHtmlContractEvidence(brokenHtml, {
    route: '/events',
    viewport: { width: 375, height: 667 },
    documentScrollWidth: 470,
  });
  const evaluation = evaluateBrowserContracts(contracts, evidence);
  const codes = new Set(evaluation.findings.map((f) => f.code));

  assert.ok(codes.has('unexpected-filled-background'));
  assert.ok(codes.has('unexpected-button-border'));
  assert.ok(codes.has('return-nav-mixed-with-forward-nav'));
  assert.ok(codes.has('alternating-button-for-selection'));
  assert.ok(codes.has('interactive-status-badge'));
  assert.ok(codes.has('action-group-after-long-list'));
  assert.ok(codes.has('record-action-outside-record'));
  assert.ok(codes.has('responsive-horizontal-overflow'));
  assert.ok(codes.has('control-clipped-outside-viewport'));
});

function contractsWith(components, rules = [], policies = {}) {
  return validateComponentContracts({
    kind: COMPONENT_CONTRACTS_KIND,
    version: COMPONENT_CONTRACTS_VERSION,
    policies: { longListMinItems: 3, ...policies },
    components: components.map((c) => ({ name: c.id, component: 'Button', status: 'approved', enforcement: 'enforced', ...c })),
    rules: rules.map((kind) => (typeof kind === 'string' ? { kind } : kind)).map((r) => ({
      id: `r.${r.kind}`, name: r.kind, status: 'approved', enforcement: 'enforced', ...r,
    })),
  });
}

function evaluateHtml(html, contracts, options = {}) {
  const evidence = collectHtmlContractEvidence(html, { route: '/x', ...options });
  const result = evaluateBrowserContracts(contracts, evidence);
  return {
    controls: Object.fromEntries(evidence.screens[0].controls.map((c) => [c.id, c])),
    codes: result.findings.map((f) => f.code),
    unresolved: result.unresolved.map((u) => u.code),
    result,
  };
}

test('HTML intent inference reads the real node and does not treat nav menu buttons as destinations', () => {
  const { controls } = evaluateHtml(
    `<button id="dialog" aria-haspopup="dialog">Create</button>
     <button id="submit" type="submit">Save</button>
     <span id="badge" role="status">Open</span>
     <a id="link" href="/next">Next</a>
     <a id="placeholder" href="#">Nothing</a>
     <nav class="forward-nav"><a id="fwd" href="/f">Forward</a><button id="menu" aria-expanded="false">More</button></nav>`,
    contractsWith([]),
  );
  const intents = Object.fromEntries(Object.entries(controls).map(([id, c]) => [id, c.binding.intent]));
  assert.deepEqual(intents, {
    dialog: 'dialog-launch',
    submit: 'submission',
    badge: 'status-indicator',
    link: 'navigation',
    placeholder: null,
    fwd: 'forward-navigation',
    menu: 'disclosure',
  });
});

function fakeProbePage(controls, onClick = () => {}) {
  const state = { url: 'https://app.invalid/events', dialog: false, clicked: [], matches: 1, reloads: 0 };
  const page = {
    url: () => state.url,
    viewportSize: () => ({ width: 1280, height: 800 }),
    evaluate: async (fn) =>
      fn.name === 'collectDomSnapshotInBrowser'
        ? { documentScrollWidth: 1280, landmarks: {}, controls: structuredClone(controls) }
        : { opened: state.dialog, title: null },
    locator: (selector) => ({
      count: async () => state.matches,
      first: () => ({
        click: async () => {
          state.clicked.push(selector);
          onClick(state, selector);
        },
      }),
    }),
    reload: async () => {
      state.reloads += 1;
      state.dialog = false;
    },
    goto: async (url) => {
      state.url = url;
      state.dialog = false;
    },
  };
  return { page, state };
}

const PROBE_CONTRACT = {
  id: 'ui.launch',
  behavioral: { safeToTrigger: true, expectDialogOpen: true, disallowNavigation: true },
};

function probeControl(id, extra = {}) {
  return {
    id,
    tagName: 'button',
    role: 'button',
    accessibleName: 'Open',
    text: 'Open',
    href: null,
    probeSelector: `#${id}`,
    binding: { contractId: 'ui.launch', intent: 'dialog-launch' },
    ...extra,
  };
}

const AUTHORIZED = { authorizeBehavioralChecks: true, safeFixture: true };

test('behavioral probes never click unsafe, ambiguous, or unapproved controls', async () => {
  const unsafe = [
    probeControl('labelled', { accessibleName: 'Delete event' }),
    probeControl('marked', { destructive: true }),
    probeControl('intent', { binding: { contractId: 'ui.launch', intent: 'destructive-operation' } }),
    probeControl('submit', { submitsForm: true }),
    probeControl('disabled', { disabled: true }),
    probeControl('hidden', { visible: false }),
    probeControl('no-unique-selector', { probeSelector: null }),
    probeControl('unbound', { binding: { contractId: null, intent: 'dialog-launch' } }),
  ];
  const { page, state } = fakeProbePage(unsafe);
  await collectPlaywrightContractEvidence(page, { contracts: contractsWith([PROBE_CONTRACT]), ...AUTHORIZED });
  assert.deepEqual(state.clicked, []);

  const safe = fakeProbePage([probeControl('ok')]);
  for (const options of [{ authorizeBehavioralChecks: true }, { safeFixture: true }]) {
    await collectPlaywrightContractEvidence(safe.page, { contracts: contractsWith([PROBE_CONTRACT]), ...options });
  }
  for (const contract of [
    { ...PROBE_CONTRACT, status: 'proposed' },
    { ...PROBE_CONTRACT, status: 'deprecated' },
    { ...PROBE_CONTRACT, behavioral: { ...PROBE_CONTRACT.behavioral, safeToTrigger: false } },
    { ...PROBE_CONTRACT, intents: ['destructive-operation'] },
  ]) {
    await collectPlaywrightContractEvidence(safe.page, { contracts: contractsWith([contract]), ...AUTHORIZED });
  }
  safe.state.matches = 2;
  await collectPlaywrightContractEvidence(safe.page, { contracts: contractsWith([PROBE_CONTRACT]), ...AUTHORIZED });
  assert.deepEqual(safe.state.clicked, []);
});

test('behavioral probes reset between clicks and stop when the page cannot be restored', async () => {
  const contracts = contractsWith([PROBE_CONTRACT]);
  const controls = [probeControl('a'), probeControl('b')];

  const resettable = fakeProbePage(controls, (state) => { state.dialog = true; });
  const evidence = await collectPlaywrightContractEvidence(resettable.page, { contracts, ...AUTHORIZED });
  assert.deepEqual(resettable.state.clicked, ['#a', '#b']);
  assert.equal(resettable.state.reloads, 2);
  assert.equal(evidence.screens[0].controls[0].probeSelector, undefined);
  assert.equal(evaluateBrowserContracts(contracts, evidence).compliant.length, 2);

  const stuck = fakeProbePage(controls, (state) => { state.dialog = true; });
  stuck.page.reload = async () => {};
  const partial = await collectPlaywrightContractEvidence(stuck.page, { contracts, ...AUTHORIZED });
  assert.deepEqual(stuck.state.clicked, ['#a']);
  const evaluation = evaluateBrowserContracts(contracts, partial);
  assert.deepEqual(evaluation.unresolved.map((u) => u.controlId), ['b']);

  const sameUrl = fakeProbePage(controls, (state, selector) => {
    if (selector === '#b') assert.equal(state.reloads, 1);
  });
  const reset = await collectPlaywrightContractEvidence(sameUrl.page, { contracts, ...AUTHORIZED });
  assert.equal(reset.screens[0].controls[1].behavioral?.error, undefined);
  assert.deepEqual(sameUrl.state.clicked, ['#a', '#b']);

  const unreadable = fakeProbePage(controls);
  const evaluate = unreadable.page.evaluate;
  unreadable.page.evaluate = async (fn) => {
    if (unreadable.state.reloads) throw new Error('test execution context lost after reset');
    return evaluate(fn);
  };
  await collectPlaywrightContractEvidence(unreadable.page, { contracts, ...AUTHORIZED });
  assert.deepEqual(unreadable.state.clicked, ['#a']);
});

test('behavioral probes separate navigation from in-page URL changes and record click failures as unresolved', async () => {
  const contracts = contractsWith([PROBE_CONTRACT]);
  const run = async (onClick) => {
    const { page } = fakeProbePage([probeControl('a')], onClick);
    const evidence = await collectPlaywrightContractEvidence(page, { contracts, ...AUTHORIZED });
    const result = evaluateBrowserContracts(contracts, evidence);
    return [...result.findings, ...result.unresolved].map((f) => f.code);
  };
  assert.deepEqual(await run((s) => { s.dialog = true; s.url += '?dialog=create#form'; }), []);
  assert.deepEqual(await run((s) => { s.url = 'https://app.invalid/events/new'; }), ['dialog-button-navigated', 'dialog-did-not-open']);
  assert.deepEqual(await run((s) => { s.url = 'https://app.invalid/events#/new'; }), ['dialog-button-navigated', 'dialog-did-not-open']);
  assert.deepEqual(await run(() => { throw new Error('element is obscured'); }), ['behavioral-check-failed']);
});

test('browser evidence validation rejects malformed geometry and structure instead of passing or crashing', () => {
  const evidence = (control, screen = {}) => ({
    kind: 'ux-guard-browser-contract-evidence',
    version: 1,
    adapter: { id: 'a', framework: 'f' },
    screens: [{ route: '/x', viewport: { width: 100, height: 100 }, controls: [{ id: 'c', tagName: 'a', ...control }], ...screen }],
  });
  const contracts = contractsWith([]);
  for (const bad of [
    evidence({ rect: { x: 0, y: 0, width: Number.NaN, height: 1 } }),
    evidence({ rect: { x: 0, y: 0, width: -5, height: 1 } }),
    evidence({ rect: { x: '0', y: 0, width: 5, height: 1 } }),
    evidence({ binding: 'ui.launch' }),
    evidence({ classes: [1] }),
    evidence({}, { landmarks: { records: {} } }),
    evidence({}, { landmarks: { records: [null] } }),
  ]) {
    assert.throws(() => evaluateBrowserContracts(contracts, bad), { name: 'BrowserContractError' });
  }
  for (const rect of ['1,,3,4', '1,2,3', '1,2,-3,4', 'a,b,c,d']) {
    assert.throws(() => collectHtmlContractEvidence(`<a href="/" data-ux-rect="${rect}">x</a>`), /data-ux-rect/);
  }
  const inherited = collectHtmlContractEvidence('<button id="constructor">x</button>', { geometry: {}, behavioral: {} });
  assert.equal(inherited.screens[0].controls[0].behavioral, undefined);
});

test('unmeasured fixture geometry is unresolved and never proves a placement violation', () => {
  const contracts = contractsWith(
    [{ id: 'ui.page', placement: { near: 'page-heading', before: 'long-list' }, visualTreatment: { minTapTargetPx: 44 } }],
    ['actions-before-long-list'],
  );
  const html = (rect) => `<h1 ${rect('0,0,200,40')}>T</h1>
    <ul ${rect('0,100,200,400')}><li>1</li><li>2</li><li>3</li></ul>
    <div data-ux-group="g" ${rect('0,600,200,40')}><button data-ux-contract="ui.page" ${rect('0,600,80,30')}>Go</button></div>`;
  const unmeasured = evaluateHtml(html(() => ''), contracts);
  assert.deepEqual(unmeasured.codes, []);
  assert.equal(unmeasured.unresolved.length, 4);
  assert.ok(unmeasured.unresolved.every((code) => code === 'unresolved-geometry'));

  const measured = evaluateHtml(html((r) => `data-ux-rect="${r}"`), contracts);
  assert.deepEqual(measured.unresolved, []);
  assert.deepEqual(measured.codes.sort(), [
    'action-after-long-list', 'action-group-after-long-list', 'page-action-away-from-heading', 'tap-target-too-small',
  ]);
});

test('every schema-valid placement and rule kind is enforced by the browser evaluator', () => {
  const html = `<h1 data-ux-rect="0,0,200,40">T</h1>
    <button id="page" data-ux-intent="page-management" data-ux-rect="0,900,80,40">Export</button>
    <button id="record" data-ux-intent="record-action" data-ux-rect="0,950,80,40">Edit</button>
    <button id="form" data-ux-contract="ui.form" data-ux-rect="0,300,80,40">Apply</button>
    <div data-ux-group="g"><button id="sep" data-ux-contract="ui.sep">A</button><a href="/n" data-ux-intent="forward-navigation">N</a></div>
    <div id="inert" data-ux-contract="ui.live">Label</div>`;
  const { codes } = evaluateHtml(
    html,
    contractsWith(
      [
        { id: 'ui.form', placement: { within: 'form', near: 'section-heading' } },
        { id: 'ui.sep', placement: { separateGroupFrom: ['forward-nav'] } },
        { id: 'ui.live', expectedSemantics: { interactive: true } },
      ],
      ['page-actions-near-heading', 'record-actions-within-record'],
    ),
  );
  assert.deepEqual(codes.sort(), [
    'group-not-separated', 'interactive-control-not-operable', 'page-action-away-from-heading',
    'placement-away-from-target', 'placement-outside-required-context', 'record-action-outside-record',
  ]);
});

test('return navigation must be visually distinct from adjacent forward navigation', () => {
  const contracts = contractsWith([], ['return-nav-separation']);
  const html = (forwardX, style = '') => `
    <nav aria-label="Back"><a id="ret" href="/up" data-ux-rect="0,0,80,30">Up</a></nav>
    <nav class="forward-nav"><a href="/next" style="${style}" data-ux-rect="${forwardX},0,80,30">Next</a></nav>`;
  assert.deepEqual(evaluateHtml(html(84), contracts).codes, ['return-nav-not-visually-distinct']);
  assert.deepEqual(evaluateHtml(html(300), contracts).codes, []);
  assert.deepEqual(evaluateHtml(html(84, 'font-weight:700'), contracts).codes, []);
  assert.deepEqual(evaluateHtml(html(40), contracts).codes, ['return-nav-overlaps-forward-nav']);
});

test('fixture CSS honours ancestors, specificity, media queries, and transparency', () => {
  const contracts = contractsWith([
    { id: 'ui.quiet', component: 'Link', visualTreatment: { disallowFilledBackground: true, disallowButtonBorder: true } },
  ]);
  const check = (css, attrs = '', viewport = { width: 1280, height: 800 }) =>
    evaluateHtml(
      `<style>${css}</style><main><a class="l" href="/a" data-ux-contract="ui.quiet" ${attrs}>A</a></main>`,
      contracts,
      { viewport },
    ).codes;
  assert.deepEqual(check('.toolbar a { background: #123456; }'), []);
  assert.deepEqual(check('main > .l { background: #123456; }'), ['unexpected-filled-background']);
  assert.deepEqual(
    check('.missing, main \t>\na.l[title="x, y > z"][data-labels~="selected"] { background: #123456; }',
      'title="x, y > z" data-labels="featured selected"'),
    ['unexpected-filled-background'],
  );
  assert.deepEqual(check('> .l, main >> .l, .l >, a[title= { background: #123456; }'), []);
  assert.deepEqual(check('main .l { background: transparent; } a { background: #123456; }'), []);
  assert.deepEqual(check('a { background: #12345600; border: 1px solid transparent; }'), []);
  assert.deepEqual(check('a { background: rgb(1 2 3 / 0%); border: none; }', 'class="btn"'), []);
  assert.deepEqual(check(':root { --b: red } a { background: var(--b); }'), ['unexpected-filled-background']);
  const mobile = '@media (max-width: 600px) { a { border: 1px solid red; } }';
  assert.deepEqual(check(mobile), []);
  assert.deepEqual(check(mobile, '', { width: 375, height: 700 }), ['unexpected-button-border']);
  assert.deepEqual(check('', 'style="background: var(--missing)"'), []);
});

test('browser evaluator avoids false positives for hidden, scrollable, off-canvas, and nested controls', () => {
  const contracts = contractsWith([], ['responsive-no-overflow', 'actions-before-long-list']);
  const control = (id, x, extra = {}) => ({ id, tagName: 'button', rect: { x, y: 0, width: 50, height: 20 }, ...extra });
  const evidence = {
    kind: 'ux-guard-browser-contract-evidence',
    version: 1,
    adapter: { id: 'a', framework: 'f' },
    screens: [{
      route: '/x',
      viewport: { width: 100, height: 100 },
      documentScrollWidth: 100,
      landmarks: {
        longLists: [{ id: 'l', itemCount: 9, rect: { x: 0, y: 10, width: 90, height: 400 } }],
        actionGroups: [
          { id: 'row', inRecord: true, rect: { x: 0, y: 50, width: 10, height: 10 } },
          { id: 'dlg', inDialog: true, rect: { x: 0, y: 50, width: 10, height: 10 } },
        ],
      },
      controls: [
        control('hidden', 200, { visible: false }),
        control('scrolls', 200, { inScrollContainer: true }),
        control('skip-link', -500),
        control('clipped', 80),
      ],
    }],
  };
  const result = evaluateBrowserContracts(contracts, evidence);
  assert.deepEqual(result.findings.map((f) => [f.code, f.controlId]), [['control-clipped-outside-viewport', 'clipped']]);
});

test('unknown, proposed, and retired bindings are distinguished and rule scope is honoured', () => {
  const contracts = contractsWith(
    [{ id: 'ui.new', status: 'proposed' }, { id: 'ui.gone', status: 'retired' }],
    [{ kind: 'nav-uses-links', scope: { routes: ['/elsewhere'] } }],
  );
  const { result } = evaluateHtml(
    `<button data-ux-contract="ui.typo">A</button><button data-ux-contract="ui.new">B</button>
     <button data-ux-contract="ui.gone">C</button><button data-ux-intent="navigation">D</button>`,
    contracts,
  );
  assert.deepEqual(result.findings.map((f) => f.code), ['unknown-contract-binding', 'retired-component-usage']);
  assert.deepEqual(result.unresolved.map((u) => u.code), ['contract-not-approved']);
  assert.deepEqual(result.unmatchedRules, ['r.nav-uses-links']);
});
