import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { scanProductStrings } from '../scripts/check-product-hygiene.mjs';

test('public-source hygiene rejects consumer and framework assumptions', () => {
  assert.deepEqual(scanProductStrings(), []);

  const root = mkdtempSync(join(tmpdir(), 'ux-guard-hygiene-'));
  mkdirSync(join(root, 'lib'));
  writeFileSync(
    join(root, 'NOTICE'),
    `ux-guard\r\nCopyright 2026 ${['Net', 'App'].join('')}, Inc.\r\n`,
  );
  mkdirSync(join(root, '.github/workflows'), { recursive: true });
  const sourceCommit = 'a'.repeat(40);
  writeFileSync(
    join(root, 'PROVENANCE.md'),
    [
      `- Source repository: https://github.com/${['Net', 'App'].join('')}/${['har', 'vest'].join('')}-ui`,
      `- Source commit: \`${sourceCommit}\``,
      '',
    ].join('\r\n'),
  );
  writeFileSync(
    join(root, '.github/workflows/ci.yml'),
    `    uses: actions/checkout@${'b'.repeat(40)} # v1.2.3\r\n`,
  );
  const example = join(root, 'examples/event-hub');
  const nonPublic = ['https:', '', 'private.example.com'].join('/');
  const loopback = ['http:', '', '127.0.0.1:4174'].join('/');
  for (const dir of ['dist', 'node_modules', 'ux-guard']) mkdirSync(join(example, dir), { recursive: true });
  for (const dir of ['dist', 'node_modules']) {
    writeFileSync(join(example, dir, 'generated.js'), nonPublic);
  }
  writeFileSync(join(example, 'README.md'), `Open ${loopback}/wireframe/events.html\n`);
  writeFileSync(
    join(example, 'ux-guard/component-contracts.json'),
    `{\n  "contentDigest": "sha256:${'a'.repeat(64)}"\n}\n`,
  );
  assert.deepEqual(scanProductStrings(root), []);
  writeFileSync(join(example, 'source.js'), nonPublic);
  writeFileSync(
    join(root, 'README.md'),
    `Built for ${['Net', 'App'].join('')} systems.\n`,
  );
  writeFileSync(
    join(root, 'lib/example.mjs'),
    `export const framework = '${['man', 'tine'].join('')}';\n`,
  );
  assert.deepEqual(scanProductStrings(root), [
    {
      path: 'examples/event-hub/source.js',
      line: 1,
      rule: 'non-public-link',
    },
    {
      path: 'lib/example.mjs',
      line: 1,
      rule: 'ui-framework',
    },
    {
      path: 'README.md',
      line: 1,
      rule: 'brand-company',
    },
  ]);
});
