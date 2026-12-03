import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadOrCreateReviewSession } from '../lib/review-session.mjs';
import { verifyReviewSourceHandoff } from '../lib/review-verification.mjs';

function session() {
  const root = mkdtempSync(join(tmpdir(), 'ux-guard-verify-test-'));
  const path = join(root, 'session.json');
  const value = loadOrCreateReviewSession(root, path, {
    requestedPort: 62510,
  });
  return { root, path, value };
}

function browserResult(fingerprint) {
  return {
    buildFingerprint: fingerprint,
    bodyText: 'Primary button Audit overview',
    horizontalOverflow: false,
    useCase: {
      rationale: 'Durable product intent.',
      rationaleLabel: 'Rationale (product intent)',
      assessmentNotes: ['Observed route diagnostic.'],
    },
    useCaseMaster: {
      groupVisible: true,
      groupTitle: 'Existing catalog (1 shown)',
      countText:
        '1 of 1 proposal decisions complete · 1 existing catalog definitions · showing 2 of 2 (1 existing, 1 proposals/additions)',
      existingTitles: ['Define Sites'],
      proposalTitles: ['Review dashboard'],
      allTitles: ['Define Sites', 'Review dashboard'],
      searches: [
        {
          query: 'Sites',
          id: 'define-sites',
          matched: true,
          selectedId: 'define-sites',
          origin: 'existing',
          status: true,
          fullDefinition: true,
          starts: true,
          mappingContext: true,
          reviseAction: true,
          auditAction: true,
        },
      ],
    },
    pattern: {
      decisionBeforeVisual: true,
      choiceCount: 4,
      choiceRows: 1,
      nativeRadios: true,
      accessibleHelp: true,
      hoverHelpVisible: true,
      focusHelpVisible: true,
      clickHelpToggled: true,
      blurClosed: true,
      escapeClosed: true,
      keyboardSelectedNext: true,
      mediumChoiceRows: 2,
      narrowChoiceRows: 4,
      responsiveNoOverflow: true,
      horizontalOverflow: false,
      usesTechnicalPrimaryName: false,
      semanticVisualsDistinct: true,
      primaryVisualLabel: true,
      destructiveVisualLabel: true,
      destructiveRolesVisible: true,
    },
    audit: {
      tabCount: 5,
      overviewCardCount: 4,
      overviewRows: 1,
      horizontalOverflow: false,
      scoreText: 'Score 60',
      positiveOutcome: true,
      negativeOutcome: true,
    },
    rerunHandoff: {
      bannerVisible: true,
      bannerBeforeNavigation: true,
      bannerTitle: 'Audit refresh required',
      primaryCopyInBanner: true,
      visibleCopyCount: 1,
      disclosureOpen: false,
      fallbackPromptVisible: false,
      summaryVisible: true,
      summaryCopyVisible: false,
    },
  };
}

test('handoff verification binds fingerprint and rendered DOM to the exact persistent process', async (t) => {
  const { root, path, value } = session();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const expected = { fingerprint: `sha256:${'a'.repeat(64)}` };
  const origin = ['http:/', '/127.0.0.1:62510'].join('');
  let inspected = null;
  const result = await verifyReviewSourceHandoff({
    sessionFile: path,
    expected,
    route: 'tab=use-cases&use-case=review-dashboard',
    requiredText: ['Primary button', 'Audit overview'],
    expectedRationale: 'Durable product intent.',
    expectedAssessmentNotes: ['Observed route diagnostic.'],
    expectedExistingCount: 1,
    expectedProposalCount: 1,
    expectedUseCaseTotal: 2,
    expectedExistingUseCases: [{ id: 'define-sites', title: 'Define Sites' }],
    expectedUseCaseSearches: [{ query: 'Sites', id: 'define-sites' }],
    requirePatterns: true,
    requireAudit: true,
    requireRerunHandoff: true,
    fetchImpl: async (url, init) => {
      assert.equal(url, `${origin}/api/build`);
      assert.equal(init.headers['X-UX-Guard-Token'], value.token);
      return {
        ok: true,
        json: async () => ({
          build: {
            fingerprint: expected.fingerprint,
            processId: 4242,
            mode: 'watch',
          },
        }),
      };
    },
    inspectBrowser: async (url, options) => {
      inspected = { url, options };
      return browserResult(expected.fingerprint);
    },
  });
  assert.equal(
    inspected.url,
    `${origin}/#token=${value.token}&tab=use-cases&use-case=review-dashboard`,
  );
  assert.equal(inspected.options.expectedFingerprint, expected.fingerprint);
  assert.equal(inspected.options.requirePatterns, true);
  assert.equal(inspected.options.requireAudit, true);
  assert.equal(inspected.options.requireRerunHandoff, true);
  assert.equal(inspected.options.inspectUseCaseMaster, true);
  assert.deepEqual(inspected.options.useCaseSearches, [
    { query: 'Sites', id: 'define-sites' },
  ]);
  assert.equal(result.expectedFingerprint, result.servedFingerprint);
  assert.equal(result.processId, 4242);
});

test('handoff verification distinguishes rationale from assessment evidence', async (t) => {
  const { root, path } = session();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const fingerprint = `sha256:${'a'.repeat(64)}`;
  const fetchImpl = async () => ({
    ok: true,
    json: async () => ({
      build: { fingerprint, processId: 10, mode: 'watch' },
    }),
  });
  await assert.rejects(
    verifyReviewSourceHandoff({
      sessionFile: path,
      expected: { fingerprint },
      route: 'tab=use-cases&use-case=review-dashboard',
      expectedRationale: 'Observed route diagnostic.',
      expectedAssessmentNotes: ['Observed route diagnostic.'],
      fetchImpl,
      inspectBrowser: async () => browserResult(fingerprint),
    }),
    /rendered use-case rationale/,
  );
  await assert.rejects(
    verifyReviewSourceHandoff({
      sessionFile: path,
      expected: { fingerprint },
      route: 'token=not-allowed',
      fetchImpl,
      inspectBrowser: async () => browserResult(fingerprint),
    }),
    /route must not contain a session token/,
  );
  const hiddenOnly = browserResult(fingerprint);
  hiddenOnly.bodyText += ' Define Sites';
  hiddenOnly.useCaseMaster.existingTitles = [];
  await assert.rejects(
    verifyReviewSourceHandoff({
      sessionFile: path,
      expected: { fingerprint },
      expectedExistingCount: 1,
      expectedExistingUseCases: [
        { id: 'define-sites', title: 'Define Sites' },
      ],
      fetchImpl,
      inspectBrowser: async () => hiddenOnly,
    }),
    /expected 1 visible existing definitions/,
    'body text outside the visible master list cannot satisfy the assertion',
  );
});

test('handoff verification fails stale source before opening Chrome', async (t) => {
  const { root, path } = session();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let browserOpened = false;
  await assert.rejects(
    verifyReviewSourceHandoff({
      sessionFile: path,
      expected: { fingerprint: `sha256:${'a'.repeat(64)}` },
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          build: {
            fingerprint: `sha256:${'b'.repeat(64)}`,
            processId: 99,
            mode: 'immutable',
          },
        }),
      }),
      inspectBrowser: async () => {
        browserOpened = true;
        return browserResult(`sha256:${'a'.repeat(64)}`);
      },
    }),
    /stale review source.*exact process 99/,
  );
  assert.equal(browserOpened, false);
});

test('handoff verification rejects a different browser-rendered snapshot', async (t) => {
  const { root, path } = session();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const expected = { fingerprint: `sha256:${'a'.repeat(64)}` };
  await assert.rejects(
    verifyReviewSourceHandoff({
      sessionFile: path,
      expected,
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          build: {
            fingerprint: expected.fingerprint,
            processId: 10,
            mode: 'watch',
          },
        }),
      }),
      inspectBrowser: async () =>
        browserResult(`sha256:${'c'.repeat(64)}`),
    }),
    /cold Chrome rendered/,
  );
});

test('handoff verification rejects a duplicate visible rerun action', async (t) => {
  const { root, path } = session();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const fingerprint = `sha256:${'a'.repeat(64)}`;
  const browser = browserResult(fingerprint);
  browser.rerunHandoff.visibleCopyCount = 2;
  browser.rerunHandoff.summaryCopyVisible = true;
  await assert.rejects(
    verifyReviewSourceHandoff({
      sessionFile: path,
      expected: { fingerprint },
      requireRerunHandoff: true,
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          build: { fingerprint, processId: 10, mode: 'watch' },
        }),
      }),
      inspectBrowser: async () => browser,
    }),
    /exactly one visible Copy audit rerun prompt action/,
  );
});
