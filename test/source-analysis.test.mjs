import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  COMPONENT_CONTRACTS_KIND,
  COMPONENT_CONTRACTS_VERSION,
  validateComponentContracts,
} from '../lib/component-contracts.mjs';
import { analyzeProjectSources, analyzeSourceFile, evaluateSourceContracts } from '../lib/source-analysis.mjs';
import { ts } from './helpers.mjs';

function makeContracts() {
  return validateComponentContracts({
    kind: COMPONENT_CONTRACTS_KIND,
    version: COMPONENT_CONTRACTS_VERSION,
    components: [
      {
        id: 'ui.button.dialog-launch',
        name: 'Dialog button',
        component: 'Button',
        aliases: ['DialogButton'],
        approvedVariants: ['secondary'],
        prohibitedVariants: ['danger'],
        intents: ['dialog-launch'],
        prohibitedIntents: ['navigation'],
        expectedSemantics: { elements: ['button'], roles: ['button'] },
        allowedContexts: ['page-header', 'record'],
        props: {
          prohibitedStyleOverrides: ['backgroundColor'],
          prohibitedClasses: ['nav-button'],
        },
        visualTreatment: { disallowNavigationChevron: true },
        severity: 'high',
        status: 'approved',
        enforcement: 'enforced',
      },
      {
        id: 'ui.link.quiet-nav',
        name: 'Quiet link',
        component: 'Link',
        approvedVariants: ['quiet'],
        prohibitedVariants: ['filled'],
        intents: ['navigation'],
        expectedSemantics: { elements: ['a'], roles: ['link'] },
        props: {
          prohibitedClasses: ['btn', 'btn-primary'],
          prohibitedStyleOverrides: ['backgroundColor', 'border'],
        },
        visualTreatment: { disallowFilledBackground: true, disallowButtonBorder: true },
        equivalents: [{ framework: 'html-wireframe', elements: ['a'], roles: ['link'] }],
        severity: 'high',
        status: 'approved',
        enforcement: 'enforced',
      },
      {
        id: 'ui.button.legacy',
        name: 'Deprecated button',
        component: 'OldButton',
        status: 'deprecated',
        enforcement: 'enforced',
        deprecationPolicy: {
          disallowNewUsages: true,
          allowedLegacyFiles: ['src/LegacyOnly.tsx'],
          replacementContractId: 'ui.button.dialog-launch',
        },
      },
    ],
    rules: [
      {
        id: 'policy.nav-uses-links',
        name: 'Nav uses links',
        kind: 'nav-uses-links',
        status: 'approved',
        enforcement: 'enforced',
      },
      {
        id: 'policy.no-native-bypass',
        name: 'No native bypass',
        kind: 'no-native-bypass',
        params: { elements: ['button', 'a'], disallowAllNative: false },
        status: 'approved',
        enforcement: 'enforced',
      },
    ],
  });
}

test('source analysis distinguishes dialog-launch Button from navigating Button and tracks local wrappers', () => {
  const contracts = makeContracts();
  const source = `
    import { Button as Btn } from './ui/Button';
    function DialogButton(props) {
      return <Btn variant="secondary" data-ux-contract="ui.button.dialog-launch" {...props} />;
    }
    export function Page({ navigate, setCreateDialogOpen }) {
      const openCreate = () => setCreateDialogOpen(true);
      const goArchive = () => navigate('/archive');
      return (
        <header>
          <h1>Events</h1>
          <DialogButton onClick={openCreate}>Create event</DialogButton>
          <Btn variant="secondary" data-ux-contract="ui.button.dialog-launch" onClick={goArchive}>
            Go archive ›
          </Btn>
        </header>
      );
    }
  `;
  const analysis = analyzeSourceFile(ts, 'src/Page.tsx', source);
  const result = evaluateSourceContracts(contracts, { files: ['src/Page.tsx'], controls: analysis.controls });

  assert.equal(result.compliant.length, 1);
  assert.equal(result.compliant[0].component, 'Button');
  assert.equal(result.compliant[0].line, 12, 'the wrapper usage is compliant, not its definition');
  const codes = result.findings.map((f) => f.code).sort();
  assert.ok(codes.includes('prohibited-intent'));
  assert.ok(codes.includes('prohibited-nav-chevron'));
  assert.ok(codes.includes('nav-must-use-link'));
});

test('source analysis distinguishes unresolved dynamic variants and unknown handlers from proven violations', () => {
  const contracts = makeContracts();
  const source = `
    import { Button } from './ui/Button';
    export function DynamicPage({ variantProp, mysteryCallback }) {
      return (
        <header>
          <Button variant={variantProp} data-ux-contract="ui.button.dialog-launch" onClick={mysteryCallback}>
            Mystery action
          </Button>
        </header>
      );
    }
  `;
  const analysis = analyzeSourceFile(ts, 'src/DynamicPage.tsx', source);
  const result = evaluateSourceContracts(contracts, { files: ['src/DynamicPage.tsx'], controls: analysis.controls });

  assert.equal(result.findings.length, 0);
  const unresolvedCodes = result.unresolved.map((u) => u.code).sort();
  assert.deepEqual(unresolvedCodes, ['unresolved-dynamic-variant', 'unresolved-handler-intent']);
});

test('source analysis covers JS-generated HTML wireframes and catches button-styled anchors and deprecated adoption', () => {
  const contracts = makeContracts();
  const jsWireframe = `
    export function renderHeader(container) {
      container.innerHTML = \`
        <header data-ux-context="page-header">
          <a href="/archive" class="btn btn-primary" data-ux-contract="ui.link.quiet-nav">Archive</a>
          <button type="button" data-ux-contract="ui.button.dialog-launch" onclick="window.location='/other'">Wrong</button>
        </header>
      \`;
    }
  `;
  const wireframeAnalysis = analyzeSourceFile(ts, 'wireframe/header.js', jsWireframe);
  const wireframeResult = evaluateSourceContracts(contracts, {
    files: ['wireframe/header.js'],
    controls: wireframeAnalysis.controls,
  });
  const wireframeCodes = wireframeResult.findings.map((f) => f.code);
  assert.ok(wireframeCodes.includes('prohibited-class'));
  assert.ok(wireframeCodes.includes('button-styled-quiet-link'));
  assert.ok(wireframeCodes.includes('prohibited-intent'));

  // Deprecated control tolerated in allowedLegacyFiles, blocked in new files
  const legacyAllowed = analyzeSourceFile(
    ts,
    'src/LegacyOnly.tsx',
    `import { OldButton } from './Old'; export const A = () => <OldButton>Old</OldButton>;`,
  );
  const newDisallowed = analyzeSourceFile(
    ts,
    'src/NewScreen.tsx',
    `import { OldButton } from './Old'; export const B = () => <OldButton>New</OldButton>;`,
  );
  const depResult = evaluateSourceContracts(contracts, {
    files: ['src/LegacyOnly.tsx', 'src/NewScreen.tsx'],
    controls: [...legacyAllowed.controls, ...newDisallowed.controls],
  });
  assert.equal(depResult.findings.length, 1);
  assert.equal(depResult.findings[0].file, 'src/NewScreen.tsx');
  assert.equal(depResult.findings[0].code, 'deprecated-component-new-usage');
});

const BUTTON = {
  component: 'Button',
  status: 'approved',
  enforcement: 'enforced',
};

function registry(components, rules = []) {
  return validateComponentContracts({
    kind: COMPONENT_CONTRACTS_KIND,
    version: COMPONENT_CONTRACTS_VERSION,
    components: components.map((c) => ({ name: c.id, ...BUTTON, ...c })),
    rules: rules.map((kind) => ({ id: `r.${kind}`, name: kind, kind, status: 'approved', enforcement: 'enforced' })),
  });
}

function evaluateCode(code, contracts, file = 'src/View.tsx') {
  const analysis = analyzeSourceFile(ts, file, code);
  const result = evaluateSourceContracts(contracts, { files: [file], ...analysis });
  return {
    controls: analysis.controls,
    result,
    codes: result.findings.map((f) => f.code),
    unresolved: result.unresolved.map((u) => u.code),
  };
}

const SHARED_BUTTONS = [
  { id: 'ui.launch', intents: ['dialog-launch'], prohibitedIntents: ['navigation'], allowedContexts: ['page-header'], approvedVariants: ['secondary'] },
  { id: 'ui.page', intents: ['page-management'], prohibitedIntents: ['navigation'], allowedContexts: ['page-header'], approvedVariants: ['primary'] },
  { id: 'ui.record', intents: ['record-action', 'dialog-launch'], prohibitedIntents: ['navigation'], allowedContexts: ['record'], approvedVariants: ['subtle'] },
];

test('contracts sharing one component are disambiguated without explicit bindings', () => {
  const contracts = registry(SHARED_BUTTONS);
  const only = (code) => evaluateCode(`import { Button } from './ui'; export const V = ({ save, navigate }) => ${code};`, contracts);

  const launch = only(`<header><Button variant="secondary" onClick={() => openDialog()}>New</Button></header>`);
  assert.deepEqual([launch.codes, launch.unresolved], [[], []]);
  assert.deepEqual(launch.result.matchedContracts, ['ui.launch']);

  const record = only(`<table><tbody><tr><td><Button variant="subtle" onClick={() => openEditDialog()}>Edit</Button></td></tr></tbody></table>`);
  assert.deepEqual(record.result.matchedContracts, ['ui.record']);
  assert.deepEqual([record.codes, record.unresolved], [[], []]);

  // No contract can be selected, so nothing contract-specific is claimed.
  const ambiguous = only(`<Button onClick={save}>Save</Button>`);
  assert.deepEqual(ambiguous.codes, []);
  assert.deepEqual(ambiguous.unresolved, ['ambiguous-contract-binding']);
  assert.deepEqual(ambiguous.result.matchedContracts, []);

  // Every candidate forbids navigation, so this is proven regardless.
  const navigates = only(`<Button onClick={() => navigate('/x')}>Go</Button>`);
  assert.deepEqual(navigates.codes, ['prohibited-intent', 'intent-mismatch']);
  assert.equal(navigates.result.findings[0].candidateContracts.length, 3);
});

test('matchProps rules out contradicted contracts and alias modules must match', () => {
  const contracts = registry([
    { id: 'ui.icon', binding: { matchProps: { kind: 'icon' } }, props: { required: { label: true } } },
    { id: 'ui.link', component: 'Link', aliases: [{ name: 'NavItem', module: '@app/nav', defaultProps: { variant: 'quiet' } }], approvedVariants: ['quiet'] },
  ]);
  const plain = evaluateCode(`import { Button } from './ui'; export const V = () => <Button kind="text">x</Button>;`, contracts);
  assert.deepEqual([plain.codes, plain.unresolved], [[], []]);
  const icon = evaluateCode(`import { Button } from './ui'; export const V = () => <Button kind="icon">x</Button>;`, contracts);
  assert.deepEqual(icon.codes, ['missing-required-prop']);
  const alias = (module) => evaluateCode(`import { NavItem } from '${module}'; export const V = () => <NavItem href="/a">x</NavItem>;`, contracts);
  assert.deepEqual(alias('@app/nav').result.matchedContracts, ['ui.link']);
  assert.deepEqual(alias('./other').result.matchedContracts, []);
});

test('default, namespace, and shadowed component names resolve correctly', () => {
  const contracts = registry([{ id: 'ui.button', prohibitedVariants: ['danger'] }]);
  const code = (imports, tag) => `${imports} export const V = () => <${tag} variant="danger">x</${tag}>;`;
  assert.deepEqual(evaluateCode(code(`import Button from './Button';`, 'Button'), contracts).codes, ['prohibited-variant']);
  assert.deepEqual(evaluateCode(code(`import * as UI from './ui';`, 'UI.Button'), contracts).codes, ['prohibited-variant']);
  assert.deepEqual(evaluateCode(code(`import { Button as B } from './ui';`, 'B'), contracts).codes, ['prohibited-variant']);
  assert.deepEqual(evaluateCode(code(`import { Card as Button } from './ui';`, 'Button'), contracts).codes, []);
});

test('constant resolution respects reassignment, scope, and every conditional branch', () => {
  const contracts = registry([{ id: 'ui.button', approvedVariants: ['a', 'b'], props: { required: { size: ['s', 'm'] } } }]);
  const run = (setup, variant, size = '"s"') =>
    evaluateCode(`import { Button } from './ui';
      export function V({ on }) { ${setup} return <Button variant={${variant}} size={${size}}>x</Button>; }`, contracts);
  assert.deepEqual(run(`const v = 'zzz';`, 'v').codes, ['unapproved-variant']);
  assert.deepEqual(run(`let v = 'zzz'; v = 'a';`, 'v').unresolved, ['unresolved-dynamic-variant']);
  assert.deepEqual(run(`const f = () => { const v = 'zzz'; };`, 'v').unresolved, ['unresolved-dynamic-variant']);
  assert.deepEqual(run(`const o = { v: 'zzz' } as const;`, 'o.v').codes, ['unapproved-variant']);
  assert.deepEqual(run('', `on ? 'a' : 'b'`).codes, []);
  assert.deepEqual(run('', `on ? 'a' : 'zzz'`).codes, ['unapproved-variant']);
  assert.deepEqual(run('', `'a'`, `on ? 's' : 'xl'`).codes, ['invalid-required-prop-value']);
  assert.deepEqual(run('', `'a'`, 'on').unresolved, ['unresolved-required-prop']);
});

test('spread props make absence unresolved instead of a proven violation', () => {
  const contracts = registry([{ id: 'ui.button', props: { required: { type: true } }, expectedSemantics: { requireAccessibleName: true } }]);
  const run = (attrs) => evaluateCode(`import { Button } from './ui'; export function V() { return <section><Button ${attrs} /></section>; }`, contracts);
  assert.deepEqual(run('').codes, ['missing-accessible-name', 'missing-required-prop']);
  const spread = run('{...load()}');
  assert.deepEqual(spread.codes, []);
  assert.deepEqual(spread.unresolved, ['unresolved-accessible-name', 'unresolved-required-prop']);
  assert.deepEqual(run(`{...{ type: 'button', 'aria-label': 'Go' }}`).codes, []);
});

test('handler intent comes from calls, not from strings, comments, or closing a dialog', () => {
  const contracts = registry([{ id: 'ui.button', intents: ['dialog-launch'], prohibitedIntents: ['navigation', 'destructive-operation'] }]);
  const run = (handler, setup = '') =>
    evaluateCode(`import { Button } from './ui';
      export function V({ navigate, log, setCreateDialogOpen }) { ${setup} return <Button onClick={${handler}}>x</Button>; }`, contracts);
  assert.deepEqual(run(`() => { /* navigate('/x') */ log("navigate('/x')"); }`).unresolved, ['unresolved-handler-intent']);
  assert.deepEqual(run(`() => setCreateDialogOpen(false)`).unresolved, ['unresolved-handler-intent']);
  assert.deepEqual(run(`() => window.removeEventListener('x', log)`).unresolved, ['unresolved-handler-intent']);
  assert.deepEqual(run(`() => setCreateDialogOpen(true)`).codes, []);
  assert.deepEqual(run('go', `const go = useCallback(() => leave(), []); function leave() { navigate('/x'); }`).codes, ['prohibited-intent', 'intent-mismatch']);
  assert.deepEqual(run('openThing', `const openThing = () => { window.location.href = '/x'; };`).codes, ['prohibited-intent', 'intent-mismatch']);
  const none = evaluateCode(`import { Button } from './ui'; export const V = () => <Button>x</Button>;`, contracts);
  assert.deepEqual([none.codes, none.unresolved], [[], ['unresolved-intent']]);
});

test('controls in slots and render props are analyzed and layout classes are not records', () => {
  const contracts = registry([{ id: 'ui.record', allowedContexts: ['record'] }]);
  const slot = evaluateCode(`import { Button } from './ui';
    export const V = () => <Panel actions={<header><Button>x</Button></header>} />;`, contracts);
  assert.deepEqual(slot.codes, ['disallowed-context']);
  const contextsOf = (jsx) =>
    evaluateCode(`import { Button } from './ui'; export const V = ({ id, items }) => ${jsx};`, contracts)
      .controls.find((c) => c.component === 'Button').contexts;
  assert.deepEqual(contextsOf('<div className="flex-row row"><Button>x</Button></div>'), []);
  assert.deepEqual(contextsOf('<div data-ux-record={id}><Button>x</Button></div>'), ['record']);
  assert.deepEqual(contextsOf('<main><h1>T</h1><Button>x</Button><table /></main>'), ['main']);
  assert.deepEqual(contextsOf('<nav>{items.map((i) => <Button>x</Button>)}</nav>'), ['nav-group']);
  assert.deepEqual(contextsOf('<header><dialog><Button>x</Button></dialog></header>'), ['dialog']);
});

test('dynamic generated HTML reports the sink without proving a partial control', () => {
  const contracts = registry([
    { id: 'ui.button', approvedVariants: ['a'], props: { prohibitedClasses: ['bad'], prohibitedStyleOverrides: ['color'] } },
  ]);
  const code = [
    'const template = `<button data-ux-contract="ui.button" class="bad">Unproven</button>`;',
    'export function render(el, v, rows) {',
    '  el.innerHTML = template + rows();',
    '  el.outerHTML = `${rows()}<button data-ux-contract="ui.button" class="bad">${v}</button>`;',
    '  el.insertAdjacentHTML("beforeend", rows());',
    '  return `<button data-ux-contract="ui.button" class="bad">${v}</button>`;',
    `  el.innerHTML += '<button id="str" data-ux-contract="ui.button" data-ux-variant="zzz">C</button>';`,
    '}',
  ].join('\n');
  const { controls, codes, result } = evaluateCode(code, contracts, 'wireframe/view.js');
  assert.deepEqual(controls.map(({ id, line }) => [id, line]), [['str', 7]]);
  assert.deepEqual(codes, ['unapproved-variant']);
  assert.deepEqual(result.unresolved.map(({ code, file, line, controlId }) => [code, file, line, controlId]), [3, 4, 5, 6]
    .map((line) => ['unresolved-generated-html', 'wireframe/view.js', line, null]));
});

test('static HTML concatenation assembles controls and keeps their authored locations', () => {
  const contracts = registry([{ id: 'ui.button', approvedVariants: ['quiet'], allowedContexts: ['page-header'] }]);
  const lines = [
    'const open = `<header>`;',
    'const good = (`<button id="good" ` +',
    `  'data-ux-contract="ui.button" data-ux-variant="quiet">Good</button>');`,
    `const bad = '\\n\\u003cbut' + 'ton id="bad" data-ux-contract="ui.button" data-ux-variant="loud">Bad</button>';`,
    'const body = good + bad;',
    `function render(el) { el.innerHTML = (open + (body + '</header>')); }`,
  ];
  const { controls, codes, unresolved, result } = evaluateCode(lines.join('\n'), contracts, 'wireframe/view.js');
  assert.deepEqual(controls.map(({ id, line, column, contexts }) => [id, line, column, contexts]), [
    ['good', 2, lines[1].indexOf('<button') + 1, ['page-header']],
    ['bad', 4, lines[3].indexOf('\\u003c') + 1, ['page-header']],
  ]);
  assert.deepEqual(result.compliant.map((c) => c.controlId), ['good']);
  assert.deepEqual(codes, ['unapproved-variant']);
  assert.deepEqual(unresolved, []);
});

test('generated markup handles insertAdjacentHTML and JSX __html without re-scanning fragments', () => {
  const contracts = registry([{ id: 'ui.button', expectedSemantics: { elements: ['button'] } }]);
  const code = [
    'const opts = `data-ux-contract="ui.button">`;',
    'const label = "Save";',
    'const fragment = `<button id="from-call" ` + opts + label + "</button>";',
    'el.insertAdjacentHTML("beforeend", fragment);',
    'el["outerHTML"] = "<a id=\\"from-property\\" " + opts + "Not a button</a>";',
    'export const V = () => <div dangerouslySetInnerHTML={{ "__html": "<button id=\\"from-jsx\\" " + opts + `${label}</button>` }} />;',
    'export const standalone = () => `<button id="from-return" ` + opts + label + "</button>";',
    'const __html = `<button id="from-shorthand" ` + opts + "</button>";',
    'export const Shorthand = () => <div dangerouslySetInnerHTML={{ __html }} />;',
  ].join('\n');
  const { controls, codes, unresolved } = evaluateCode(code, contracts);
  assert.deepEqual(controls.map((c) => [c.id, c.line]), [
    ['from-call', 3], ['from-property', 5], ['from-jsx', 6], ['from-return', 7], ['from-shorthand', 8],
  ]);
  assert.deepEqual(codes, ['wrong-semantic-element']);
  assert.deepEqual(unresolved, []);
});

test('generated HTML addition follows JavaScript primitive and grouping semantics', () => {
  const contracts = registry([]);
  const code = [
    'const open = "<button>";',
    'const close = "</button>";',
    'el.innerHTML = open + (0x1 + 2) + close;',
    'el.innerHTML = open + ((1 + "2") + 3) + close;',
    'el.innerHTML = open + (true + null) + close;',
    'el.innerHTML = open + (0x1n + 2n) + close;',
    'el.innerHTML = open + (1n + 2) + close;',
    'el.innerHTML = open + (1_000 + -1) + close;',
    'el.innerHTML = `<button>${(1 + 2) + " activities"}</button>`;',
  ].join('\n');
  const { controls, codes, result } = evaluateCode(code, contracts, 'wireframe/addition.js');
  assert.deepEqual(controls.map((c) => c.text), ['3', '123', '1', '3', '999', '3 activities']);
  assert.equal(new Set(controls.map((c) => c.id)).size, controls.length);
  assert.deepEqual(codes, []);
  assert.deepEqual(result.unresolved.map(({ code, line }) => [code, line]), [['unresolved-generated-html', 7]]);
});

test('generated HTML resolves only initialized lexical constants and never mutable references', () => {
  const contracts = registry([{ id: 'ui.button', approvedVariants: ['quiet'] }]);
  const lines = [
    `const part = '<button data-ux-contract="ui.button" data-ux-variant="loud">Outside';`,
    `const end = '</button>';`,
    `function good(el) { const part = '<button data-ux-contract="ui.button" data-ux-variant="quiet">Inside'; el.innerHTML = part + end; }`,
    `function param(el, part) { el.innerHTML = part + end; }`,
    `function mutable(el) { let part = 'x'; part = fetchHtml(); el.innerHTML = part + end; }`,
    `function hoisted(el) { el.innerHTML = part + end; if (flag) { var part = 'other'; } }`,
    `function early(el) { el.innerHTML = part + end; const part = 'later'; }`,
    `function obj(el) { const p = { html: part }; p.html = 'changed'; el.innerHTML = p.html + end; }`,
    `function switchCase(el) { switch (n) { case 0: el.innerHTML = part + end; break; case 1: const part = 'case'; break; } }`,
    `function outside(el) { el.innerHTML = part + end; }`,
    `const Widget = class part { fill(el) { el.innerHTML = part + end; } };`,
  ];
  const { controls, result, codes } = evaluateCode(lines.join('\n'), contracts, 'wireframe/scopes.js');
  assert.deepEqual(controls.map((c) => c.text), ['Outside', 'Inside']);
  assert.deepEqual(codes, ['unapproved-variant']);
  assert.deepEqual(result.unresolved.map(({ code, line }) => [code, line]), [4, 5, 6, 7, 8, 9, 11]
    .map((line) => ['unresolved-generated-html', line]));
});

test('project source audits retain unresolved generated HTML across files', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ux-guard-html-source-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  writeFileSync(join(root, 'known.js'), 'el.innerHTML = "<button>" + "Save</button>";');
  writeFileSync(join(root, 'unknown.js'), 'el.innerHTML = "<button>" + label + "</button>";');
  const analysis = analyzeProjectSources(ts, root);
  const result = evaluateSourceContracts(registry([]), analysis);
  assert.equal(result.controlsAnalyzed, 1);
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.unresolved.map(({ file, line, code }) => [file, line, code]), [
    ['unknown.js', 1, 'unresolved-generated-html'],
  ]);
});

test('static rules flag toggle buttons and hrefless anchors but not dynamic or linked duplicates', () => {
  const contracts = registry([], ['selection-control-over-toggle-buttons', 'nav-uses-links', 'no-redundant-page-row-action']);
  const { codes } = evaluateCode(`export const V = ({ navigate, name }) => <main>
      <button data-ux-intent="selection">Grid</button>
      <a onClick={() => navigate('/x')}>Go</a>
      <header><button>Edit {name}</button><button>Éditer</button><a href="/v">View</a></header>
      <table><tbody><tr><td><button>Edit {name}</button><button>éditer</button><a href="/v/1">View</a></td></tr></tbody></table>
    </main>;`, contracts);
  assert.deepEqual(codes, ['alternating-button-for-selection', 'nav-must-use-link', 'redundant-page-row-action']);
});
