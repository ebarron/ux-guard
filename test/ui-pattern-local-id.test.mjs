import assert from 'node:assert/strict';
import test from 'node:test';
import { sha256 } from '../lib/run-contract.mjs';
import { capturedLocalRelationship, equivalentLocalRelationships } from '../lib/ui-pattern-local-id.mjs';

function capture(id, {
  reference = `${id}-description`, copy = 'Read before proceeding.', suffix = '',
  content = `<span id="${id}-description">${copy}</span>`, root = '',
  enabled = true, role = 'alert',
} = {}) {
  const html = `<!doctype html><html><head></head><body>` +
    `<div id="${id}" role="${role}" ${reference === null ? '' : `aria-describedby="${reference}"`} ${root}>` +
    `${content}</div>${suffix}</body></html>`;
  const identity = JSON.stringify({
    path: ['html:nth-child(1)', 'body:nth-child(2)', 'div:nth-child(1)'],
    tag: 'div', id, role, type: null, name: null, testId: null, ariaLabel: null, text: copy,
  });
  const asset = {
    evidenceMode: enabled ? 'element-observation' : 'checkpoint-context',
    source: {
      domRef: { sha256: sha256(html) },
      runtime: {
        role, nativeSemantics: { tag: 'div', type: null },
        accessibility: { text: copy, describedBy: reference, labelledBy: null },
        state: { busy: false, disabled: false, expanded: false, pressed: false, selected: false },
      },
    },
    paintAttestation: {
      version: 2, outcome: enabled ? 'painted' : 'rejected', identityStable: true,
      geometryStable: enabled, identityHash: sha256(identity).slice(0, 24),
      semanticFacts: {
        interactionStable: true, button: false, hasPopup: null,
        nodeIdentityHash: sha256(`html:0/body:1/div:0\n${identity}`),
      },
    },
  };
  return { asset, html, proof: capturedLocalRelationship(asset, html) };
}

test('local ID proof verifies a renamed, uniquely resolved captured description without rewriting either graph', () => {
  const old = capture('alert-a');
  const next = capture('alert-b');
  const original = JSON.stringify([old.asset, next.asset]);
  assert.ok(equivalentLocalRelationships(old.proof, next.proof));
  assert.equal(JSON.stringify([old.asset, next.asset]), original);
  assert.equal(capturedLocalRelationship(next.asset, old.html), null, 'the DOM byte binding must match');
});

test('local ID proof rejects duplicate, dangling, multiple and changed accessibility targets', () => {
  const old = capture('alert-a').proof;
  for (const next of [
    capture('alert-b', { suffix: '<p id="alert-b-description">Duplicate</p>' }),
    capture('alert-b', { reference: 'missing' }),
    capture('alert-b', { reference: 'alert-b-description another-description' }),
    capture('alert-b', { reference: 'external-description', suffix: '<p id="external-description">Read before proceeding.</p>' }),
    capture('alert-b', { copy: 'Different obligation.' }),
    capture('alert-b', { reference: 'alternate-description',
      content: '<span id="alert-b-description"></span><span id="alternate-description">Read before proceeding.</span>' }),
    capture('alert-b', { suffix: '<a href="#alert%2Db">Link</a>' }),
    capture('alert-b', { suffix: '<div aria-controls="alert-b"></div>' }),
  ]) assert.equal(equivalentLocalRelationships(old, next.proof), false);
});

test('local ID proof does not match bare IDs, changed structure or attributes, and unqualified paint', () => {
  const old = capture('alert-a').proof;
  for (const next of [
    capture('alert-b', { reference: null }),
    capture('alert-b', { content: '<em id="alert-b-description">Read before proceeding.</em>' }),
    capture('alert-b', { root: 'data-test="another-control"' }),
    capture('alert-b', { role: 'status' }),
    capture('alert-b', { enabled: false }),
  ]) assert.equal(equivalentLocalRelationships(old, next.proof), false);
});
