import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { parseBrowserContractEvidence, serializeBrowserContractEvidence } from '../../../lib/browser-contracts.mjs';
import { assertCleanParity, capture, startEventHub } from './capture.mjs';

const mode = process.argv[2];
assert.ok(['--write', '--check'].includes(mode), 'use --write or --check');

// Keep measured geometry in the files. Compare the portable DOM/behavior facts
// exactly and audit each capture's own layout: Chromium's host fonts can differ.
function portable({ screens }) {
  return screens.map(({ landmarks, controls, documentScrollWidth, ...screen }) => ({
    ...screen,
    landmarks: Object.fromEntries(Object.entries(landmarks)
      .map(([key, entries]) => [key, entries.map(({ rect, ...entry }) => entry)])),
    controls: controls.map(({ rect, computedStyle, ...control }) => control),
  }));
}

const cleanups = [];
try {
  const { browser, prototype, production } = await startEventHub((close) => cleanups.push(close));
  const evidence = {
    prototype: await capture(browser, prototype),
    production: await capture(browser, production),
  };
  assertCleanParity(evidence.prototype, evidence.production);
  const saved = {};
  for (const [target, live] of Object.entries(evidence)) {
    const path = new URL(`../ux-guard/evidence/${target}-browser.json`, import.meta.url);
    if (mode === '--write') {
      await writeFile(path, serializeBrowserContractEvidence(live));
    } else {
      saved[target] = parseBrowserContractEvidence(await readFile(path, 'utf8'));
      assert.deepEqual(portable(saved[target]), portable(live), `${target} evidence changed; review and regenerate`);
    }
  }
  if (mode === '--check') assertCleanParity(saved.prototype, saved.production);
  console.log(`${mode === '--write' ? 'Regenerated' : 'Verified'} prototype and production Chromium evidence at 1280px and 375px.`);
} finally {
  await Promise.all(cleanups.reverse().map((close) => close()));
}
