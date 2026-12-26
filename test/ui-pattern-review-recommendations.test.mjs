import assert from 'node:assert/strict';
import test from 'node:test';
import { parse } from 'parse5';
import { attr, capturedDomResolver, capturedPaintIdentity, documentElements, label } from '../lib/ui-pattern-captured-dom.mjs';
import { sha256 } from '../lib/run-contract.mjs';
import { evidenceRecommendations } from '../lib/ui-pattern-review-recommendations.mjs';
import { makeUiPatternEvidenceReceipt } from '../lib/ui-pattern-evidence-draft.mjs';

const badges = 'ui-pattern.semantic.status-badge';
const navigation = 'ui-pattern.semantic.application-navigation';
const registry = [
  { route: '/reports', label: 'Reports', destination: true },
  { route: '/settings', label: 'Settings', destination: false },
  { route: '/settings/profile', label: 'Profile', destination: true },
];

function rec(patternId, html, options = {}) {
  const component = patternId === badges ? 'Badge' : 'NativeLink';
  const node = documentElements(parse(html)).find(el => attr(el, 'id') === 'target');
  const identity = capturedPaintIdentity(node);
  const asset = {
    id: 'one', evidenceMode: 'element-observation',
    source: {
      semanticPatternId: patternId, semanticClassification: 'classified', patternVariantId: 'variant',
      domRef: { path: 'example.html', sha256: sha256(html) },
      runtime: { component, role: attr(node, 'role'), nativeSemantics: { tag: node.tagName },
        accessibility: { text: label(node), ariaLabel: attr(node, 'aria-label') } },
    },
    paintAttestation: {
      version: 2, ...identity, outcome: 'painted', identityStable: true, geometryStable: true,
      geometry: { intersectionRatio: 1 }, hitTest: { samples: 25, targetHits: options.hits ?? 25 },
      semanticFacts: { nodeIdentityHash: identity.nodeIdentityHash, interactionStable: true },
    },
  };
  const candidate = {
    patterns: [{ id: patternId, implementationVariants: [{ patternId: 'variant' }], allowedContexts: ['Reviewed context'] }],
    implementationVariants: [{ id: 'variant', matcher: { component: options.implementation ?? component } }],
  };
  return evidenceRecommendations({ rows: [{ id: 'one', patternId, ...(options.paired ? { previous: {} } : {}) }],
    decisions: { [patternId]: { status: options.decision ?? 'approved', allowedContexts: options.scope ?? ['Reviewed context'] } },
    candidate, assets: new Map([['one', asset]]), surfaces: options.surfaces ?? registry,
    capture: capturedDomResolver(() => options.changedDom ? `${html} changed` : html),
    verifyImage: () => !options.changedImage,
  }).one;
}

test('recommend status badges only with affirmative status semantics, not branding or static categories', () => {
  assert.equal(rec(badges, '<div role="status" id="target">Healthy</div>').kind, 'recommend');
  const table = (header, contents) => `<table><thead><tr><th>${header}</th></tr></thead><tbody><tr><td>${contents}</td></tr></tbody></table>`;
  const badge = '<span id="target">Active</span>';
  assert.equal(rec(badges, table('State', badge)).code, 'state-column');
  assert.equal(rec(badges, table('Type', badge)).code, 'badge-purpose');
  assert.equal(rec(badges, table('Status', `${badge} (personal account)`)).code, 'badge-purpose');
  assert.equal(rec(badges, `<button aria-label="About">${badge}</button>`).code, 'inside-action');
  for (const options of [{ hits: 24 }, { changedDom: true }, { changedImage: true }]) {
    assert.equal(rec(badges, table('Status', badge), options).code, 'unverified-paint');
  }
  assert.equal(rec(badges, table('Status', badge), { implementation: 'Tag' }).code, 'source-association');
  assert.equal(rec(badges, table('Status', badge), { scope: ['Only billing'] }).code, 'approved-scope');
  assert.equal(rec(badges, table('Status', badge), { decision: 'candidate' }).kind, 'individual');
  assert.equal(rec(badges, table('Status', badge), { paired: true }), undefined);
});

test('recommend registered application links and sections, but not breadcrumbs, tabs, commands or landmarks', () => {
  const reports = '<a id="target" href="/reports">Reports</a>';
  assert.equal(rec(navigation, `<nav>${reports}</nav>`).code, 'registered-destination');
  assert.equal(rec(navigation, '<nav><div><a id="target" href="/settings">Settings</a><div hidden><a href="/settings/profile">Profile</a></div></div></nav>').code, 'registered-section');
  assert.equal(rec(navigation, '<nav><div><a id="target" href="/settings">Settings</a></div><div><a href="/settings/profile">Profile</a></div></nav>').code, 'section-purpose');
  assert.equal(rec(navigation, `<nav aria-label="Breadcrumbs">${reports}</nav>`).code, 'local-or-unknown-navigation');
  assert.equal(rec(navigation, `<p id="path-label">Breadcrumbs</p><nav aria-labelledby="path-label">${reports}</nav>`).code, 'local-or-unknown-navigation');
  assert.equal(rec(navigation, `<nav><ol><li>${reports}</li></ol></nav>`).code, 'local-or-unknown-navigation');
  assert.equal(rec(navigation, `<nav><div role="tablist">${reports}</div></nav>`).code, 'local-or-unknown-navigation');
  assert.equal(rec(navigation, `<main><nav>${reports}</nav></main>`).code, 'local-or-unknown-navigation');
  assert.equal(rec(navigation, '<nav><a id="target">About</a></nav>').code, 'no-destination');
  assert.equal(rec(navigation, '<nav><a id="target" href="/logout">Sign out</a></nav>').code, 'unregistered-target');
  assert.equal(rec(navigation, '<nav id="target"><a href="/reports">Reports</a></nav>').code, 'whole-landmark');
  assert.equal(rec(navigation, `<nav>${reports}<a href="/reports">Reports</a></nav>`).code, 'ambiguous-target');
  assert.equal(rec(navigation, `<nav>${reports}</nav>`, { surfaces: [{ ...registry[0], hidden: true }] }).code, 'unregistered-target');
  assert.equal(rec(navigation, `<nav>${reports}</nav>`, { surfaces: [] }).code, 'unregistered-target');
});

test('recommendation presentation cannot supply a missing choice, alter saved choices, or replace proof gaps', () => {
  const plan = {
    binding: { savedReview: { revision: 1 } }, bindingHash: 'checked',
    rows: [{ id: 'one' }, { id: 'two' }, { id: 'three' }],
    carried: [{ match: { fromObservationId: 'earlier', toObservationId: 'carried' } }],
    unresolved: [{ patternId: 'missing', missing: [{ observationId: 'needs-recapture' }] }],
    presentation: { recommendations: { one: { kind: 'recommend' }, two: { kind: 'recommend' }, three: { kind: 'individual' } } },
  };
  const submitted = { bindingHash: plan.bindingHash, decisions: [
    { id: 'one', disposition: 'correct', rationale: '' },
    { id: 'two', disposition: 'misclassified', rationale: 'Existing manual override.' },
    { id: 'three', disposition: 'not-enough-evidence', rationale: 'Need proof.' },
  ] };
  const before = structuredClone(plan);
  assert.throws(() => makeUiPatternEvidenceReceipt(plan, { ...submitted, decisions: submitted.decisions.slice(0, 2) }));
  const receipt = makeUiPatternEvidenceReceipt(plan, submitted);
  assert.deepEqual(makeUiPatternEvidenceReceipt({ ...plan, presentation: {} }, submitted), receipt);
  assert.deepEqual(receipt.decisions, submitted.decisions);
  assert.deepEqual(receipt.carried, [plan.carried[0].match]);
  assert.deepEqual(plan, before);
});
