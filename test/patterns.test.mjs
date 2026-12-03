import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEBT_RULES,
  baselineFromScan,
  compare,
  compareOperationalScan,
  scanSource,
  validateBaseline,
} from '../lib/patterns.mjs';
import { ConfigError } from '../lib/yaml.mjs';
import { config, ts } from './helpers.mjs';

const cfg = config();

function scanOf(files) {
  const inventory = {};
  const debt = Object.fromEntries(DEBT_RULES.map((rule) => [rule, {}]));
  for (const [file, text] of Object.entries(files)) {
    const result = scanSource(ts, file, text, cfg);
    for (const { key, value } of result.controls) {
      inventory[key] ??= {};
      inventory[key][value] = (inventory[key][value] ?? 0) + 1;
    }
    for (const rule of DEBT_RULES) if (result.debt[rule]) debt[rule][file] = result.debt[rule];
  }
  return { files: Object.keys(files), inventory, debt };
}

test('records control values only for configured components from the configured module', () => {
  const { controls } = scanSource(
    ts,
    'a.tsx',
    `import { Button as PrimaryButton, IconButton } from '@example/ui';
     import { Button } from './local';
     export const A = () => (<>
       <PrimaryButton size="xs" variant={active ? 'filled' : 'light'} />
       <IconButton size={16} variant={pick()} />
       <Button size="huge" />
     </>);`,
    cfg,
  );
  assert.deepEqual(controls, [
    { key: 'Button.size', value: 'xs' },
    { key: 'Button.variant', value: 'filled' },
    { key: 'Button.variant', value: 'light' },
    { key: 'IconButton.size', value: '16' },
    { key: 'IconButton.variant', value: 'dynamic' },
  ]);
});

test('records configured review props, semantic text, and conditional provenance honestly', () => {
  const semanticConfig = structuredClone(cfg);
  semanticConfig.patterns.components.reviewProps = ['color'];
  semanticConfig.patterns.components.evidenceProps = [
    'aria-label',
    'color',
    'component',
  ];
  const { componentUsages } = scanSource(
    ts,
    'semantic.tsx',
    `import { Button } from '@example/ui';
     const Link = () => null;
     export const A = () => (
       <Button
         variant={active ? 'filled' : 'light'}
         color="red"
         component={Link}
         aria-label="Open risks"
       />
     );`,
    semanticConfig,
  );
  assert.equal(componentUsages.length, 2);
  assert.deepEqual(
    componentUsages.map(({ props }) => props),
    [
      { color: 'red', variant: 'filled' },
      { color: 'red', variant: 'light' },
    ],
  );
  assert.ok(
    componentUsages.every(
      ({ occurrence }) => occurrence.conditionalMemberships === 2,
    ),
  );
  assert.ok(
    componentUsages.every(
      ({ evidence }) =>
        evidence.props.color[0] === 'red' &&
        evidence.props.component[0] === 'identifier:Link' &&
        evidence.props['aria-label'][0] === 'Open risks' &&
        evidence.text.length === 0,
    ),
  );
});

test('discovers configured reexports, native semantics, and notification call adapters', () => {
  const expanded = structuredClone(cfg);
  expanded.patterns.components.adapters = [
    {
      module: './InventoryTable',
      names: { InventoryTable: 'InventoryTable' },
    },
  ];
  expanded.patterns.components.native = {
    a: 'NativeLink',
    input: 'NativeInput',
    table: 'NativeTable',
  };
  expanded.patterns.components.callAdapters = [
    {
      module: '@example/notifications',
      imported: 'notifications',
      member: 'show',
      component: 'Notification',
    },
  ];
  expanded.patterns.components.themeTokens = { fontFamily: true };
  const { componentUsages } = scanSource(
    ts,
    'expanded.tsx',
    `import { InventoryTable as Results } from './InventoryTable';
     import { notifications as notices } from '@example/notifications';
     export const A = () => {
       notices.show({ title: 'Export failed' });
       return <><Results /><a href="/reports">Reports</a><input aria-label="Name" /><table /></>;
     };
     export const theme = { fontFamily: 'Inter, sans-serif' };`,
    expanded,
  );
  assert.deepEqual(
    componentUsages.map(({ component }) => component).sort(),
    [
      'InventoryTable',
      'NativeInput',
      'NativeLink',
      'NativeTable',
      'Notification',
      'ThemeFontToken',
    ],
  );
  assert.equal(
    new Set(componentUsages.map(({ occurrence }) => occurrence.id)).size,
    6,
  );
});

test('review props preserve literal branches and honest dynamic color states', () => {
  const semanticConfig = structuredClone(cfg);
  semanticConfig.patterns.components.reviewProps = ['color'];
  semanticConfig.patterns.components.evidenceProps = ['color'];
  const { controls, componentUsages } = scanSource(
    ts,
    'colors.tsx',
    `import { Button } from '@example/ui';
     export const A = () => (
       <Button color={danger ? 'red' : themeColor}>Delete storage class</Button>
     );`,
    semanticConfig,
  );
  assert.deepEqual(controls, []);
  assert.deepEqual(
    componentUsages.map(({ props }) => props),
    [{ color: 'dynamic' }, { color: 'red' }],
  );
  assert.ok(
    componentUsages.every(({ evidence }) =>
      evidence.props.color.includes('red') &&
      evidence.props.color.includes('identifier:themeColor') &&
      evidence.text.includes('Delete storage class'),
    ),
  );
});

test('counts each debt rule', () => {
  const { debt } = scanSource(
    ts,
    'b.tsx',
    `import { CommunityIcon } from 'community-icons';
     import { AddIcon } from '@example/icons';
     import './x.css';
     export const B = () => (
       <div style={{ width: '12px', margin: \`4px \${gap}px\`, color: 'rgba(0,0,0,.5)', border: '1px solid #abc' }}>
         <button type="button" /><a href="#add">add</a>
       </div>
     );`,
    cfg,
  );
  assert.deepEqual(debt, {
    'inline-style': 1,
    'px-literal': 3,
    'raw-button': 1,
    'icon-library': 1,
    'hard-coded-color': 2,
  });
});

test('compare blocks new control values and per-file debt growth, and reports stale entries', () => {
  const before = scanOf({
    'a.tsx': `import { Button } from '@example/ui'; export const A = () => <div style={{}}><Button size="xs" /></div>;`,
    'b.tsx': `export const B = () => <div style={{}} />;`,
  });
  const baseline = baselineFromScan(before);
  assert.deepEqual(compare(before, baseline), { findings: [], stale: [] });

  const after = scanOf({
    'a.tsx': `import { Button } from '@example/ui'; export const A = () => <div style={{}}><span style={{}} /><Button size="xl" /></div>;`,
    'c.tsx': `export const C = () => <div style={{}} />;`,
  });
  const { findings, stale } = compare(after, baseline);
  assert.deepEqual(
    findings.map(({ rule, key, value, file, count, limit }) => ({ rule, key, value, file, count, limit })),
    [
      { rule: 'new-control-value', key: 'Button.size', value: 'xl', file: undefined, count: 1, limit: undefined },
      { rule: 'inline-style', key: undefined, value: undefined, file: 'a.tsx', count: 2, limit: 1 },
      { rule: 'inline-style', key: undefined, value: undefined, file: 'c.tsx', count: 1, limit: 0 },
    ],
  );
  assert.deepEqual(stale, [
    { rule: 'unused-control-value', key: 'Button.size', value: 'xs' },
    { rule: 'inline-style', file: 'b.tsx', count: 0, limit: 1 },
  ]);
});

test('operational pattern floor advances after improvements without baseline rewrites', () => {
  const knownDebt = scanOf({
    'a.tsx':
      `import { Button } from '@example/ui'; export const A = () => ` +
      `<div style={{}}><Button size="xs" /></div>;`,
  });
  const improved = scanOf({
    'a.tsx':
      `import { Button } from '@example/ui'; export const A = () => ` +
      `<div><Button size="xs" /></div>;`,
  });
  const firstGeneration = compareOperationalScan(knownDebt, improved);
  assert.equal(firstGeneration.findings.length, 0);
  assert.equal(firstGeneration.improvements.length, 1);
  assert.equal(firstGeneration.knownDebt.length, 0);

  const returnedTowardDebt = compareOperationalScan(improved, knownDebt);
  assert.equal(returnedTowardDebt.findings.length, 1);
  assert.equal(returnedTowardDebt.findings[0].rule, 'inline-style');
  assert.equal(returnedTowardDebt.knownDebt[0].count, 1);
});

test('baselines are deterministic and malformed baselines fail closed', () => {
  const scan = scanOf({ 'z.tsx': '<div style={{}} />', 'a.tsx': '<div style={{}} />' });
  assert.deepEqual(Object.keys(baselineFromScan(scan).debt['inline-style']), ['a.tsx', 'z.tsx']);
  const good = baselineFromScan(scan);
  assert.doesNotThrow(() => validateBaseline(structuredClone(good)));
  for (const mutate of [
    (b) => (b.version = 2),
    (b) => delete b.debt['raw-button'],
    (b) => (b.debt['raw-button'] = []),
    (b) => (b.debt['inline-style']['a.tsx'] = 0),
    (b) => (b.controlValues['Button.size'] = [1]),
    (b) => (b.controlValues['Button.size'] = ['xs', 'xs']),
    (b) => (b.controlValues = []),
  ]) {
    const bad = structuredClone(good);
    mutate(bad);
    assert.throws(() => validateBaseline(bad), ConfigError);
  }
});
