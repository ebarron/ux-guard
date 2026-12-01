import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { main } from '../lib/cli.mjs';
import { createJourneyPolicy } from '../lib/journey-policy.mjs';
import { createJourneyReport } from '../lib/journeys.mjs';
import { REVIEW_AGENT_PROMPTS } from '../lib/review-command.mjs';
import { DEFAULT_REVIEW_PATHS, saveReview } from '../lib/review-store.mjs';
import { runFor } from './contract-helpers.mjs';
import { capture, config, tempRepo } from './helpers.mjs';
import { context, draft, freshReview, listFiles, prepared, reviewRepo } from './review-helpers.mjs';

async function run(args) {
  const output = capture();
  const code = await main(args, output.io);
  return { code, out: output.out, err: output.err };
}

test('review without a candidate explains what is missing, offers the agent prompt, and writes nothing', async () => {
  const root = tempRepo({ 'src/nav.tsx': 'export const nav = [];\n' });
  const before = listFiles(root);
  const text = await run(['--root', root, 'review']);
  assert.equal(text.code, 0, text.err);
  assert.match(text.out, /No use-case candidate was found at ux-guard\/use-case-candidate\.json/);
  assert.match(text.out, /ux-guard does not guess these/);
  assert.ok(text.out.includes(REVIEW_AGENT_PROMPTS[0]));
  assert.match(text.out, /npx ux-guard review prepare/);
  assert.match(text.out, /Nothing was written\./);

  const json = await run(['--root', root, 'review', '--format', 'json']);
  assert.equal(json.code, 0, json.err);
  const document = JSON.parse(json.out);
  assert.equal(document.status, 'no-candidate');
  assert.equal(document.agentPrompt, REVIEW_AGENT_PROMPTS[0]);
  assert.equal(document.draft.present, false);
  assert.deepEqual(document.safety, { approved: false, policyChanged: false, filesWritten: [] });
  assert.deepEqual(listFiles(root), before);

  const drafted = reviewRepo();
  const pending = await run(['--root', drafted, 'review']);
  assert.match(pending.out, /A draft exists at ux-guard\/use-case-draft\.json/);
  assert.doesNotMatch(pending.out, /copy this prompt/);
});

test('an explicit candidate path that does not exist is an input error with guidance', async () => {
  const root = reviewRepo();
  const result = await run(['--root', root, 'review', '--candidate', 'ux-guard/missing.json']);
  assert.equal(result.code, 2);
  assert.match(result.err, /candidate .*does not exist/);
  assert.match(result.err, /run ux-guard review without --candidate/);
});

test('review --format json reports status without starting the app or writing files', async () => {
  const root = prepared(reviewRepo()).root;
  const before = listFiles(root);
  const result = await run(['--root', root, 'review', '--format', 'json']);
  assert.equal(result.code, 0, result.err);
  const document = JSON.parse(result.out);
  assert.equal(document.status, 'review-in-progress');
  assert.equal(document.review.saved, false);
  assert.ok(document.summary.unresolvedDecisions > 0);
  assert.equal(document.safety.policyChanged, false);
  assert.match(document.adoptCommand, /review adopt/);
  assert.deepEqual(listFiles(root), before);
});

test('review audit assesses the exact saved preview against an explicit trusted base without writing', async () => {
  const root = reviewRepo({
    git: true,
    extra: {
      'ux/patterns-baseline.json': {
        version: 1,
        controlValues: {},
        debt: {
          'inline-style': {},
          'hard-coded-color': {},
          'px-literal': {},
          'raw-button': {},
          'icon-library': {},
        },
      },
    },
  });
  const ctx = prepared(root);
  saveReview(ctx, {
    ...freshReview(ctx),
    proposals: {
      'review-dashboard': { action: 'approve' },
    },
  });
  const beforeReview = readFileSync(join(root, DEFAULT_REVIEW_PATHS.review), 'utf8');
  const beforePreview = readFileSync(join(root, DEFAULT_REVIEW_PATHS.preview), 'utf8');

  const result = await run([
    '--root',
    root,
    '--base',
    'HEAD',
    '--format',
    'json',
    'review',
    'audit',
  ]);
  assert.equal(result.code, 0, result.err);
  const audit = JSON.parse(result.out);
  assert.equal(audit.kind, 'ux-guard-review-audit');
  assert.equal(audit.approval.state, 'unapproved');
  assert.equal(audit.provenance.preview.matchesSavedReview, true);
  assert.equal(audit.review.proposals.decided, 1);
  assert.equal(audit.review.proposals.pending, 2);
  assert.equal(audit.catalogs.active.approval, 'reviewed-active-policy');
  assert.equal(audit.catalogs.preview.approval, 'unapproved-review-preview');
  assert.equal(audit.assessment.evidence.status, 'unconfigured');
  assert.equal(audit.assessment.visuals.status, 'not-evaluated');
  assert.equal(audit.guard.recommendedExit, 2);
  assert.deepEqual(audit.safety.filesWritten, []);

  const markdown = await run([
    '--root',
    root,
    '--base',
    'HEAD',
    '--format',
    'markdown',
    'review',
    'audit',
  ]);
  assert.equal(markdown.code, 0, markdown.err);
  assert.match(markdown.out, /Unapproved, read-only assessment/);
  assert.match(markdown.out, /Two explicit remediation paths/);
  assert.equal(readFileSync(join(root, DEFAULT_REVIEW_PATHS.review), 'utf8'), beforeReview);
  assert.equal(readFileSync(join(root, DEFAULT_REVIEW_PATHS.preview), 'utf8'), beforePreview);
});

test('review audit distinguishes compatible candidate diagnostics from incompatible evidence without treating either as a trusted pass', async () => {
  const policy = createJourneyPolicy([
    {
      useCaseId: 'create-record',
      journeyId: 'standard',
      variant: 'canonical',
      intent: {
        summary: 'Create a record.',
        steps: ['Open the form.', 'Create the record.'],
        success: 'The record appears.',
      },
      approval: { status: 'owner-approved', approvedBy: 'product-owner' },
      automation: { status: 'bound', source: 'e2e/create-record.spec.ts' },
      measurements: { explicit: [], elapsed: null },
    },
  ]);
  const report = createJourneyReport([], {
    catalog: ['create-record'],
    policy,
    run: runFor(policy, []),
  });
  const root = reviewRepo({
    withConfig: false,
    git: true,
    extra: {
      '.uxguard.json': config({
        journeys: {
          policy: 'ux/journey-policy.json',
          report: 'test-results/ux-guard/journeys.json',
        },
      }),
      'ux/journey-policy.json': policy,
      'ux/patterns-baseline.json': {
        version: 1,
        controlValues: {},
        debt: {
          'inline-style': {},
          'hard-coded-color': {},
          'px-literal': {},
          'raw-button': {},
          'icon-library': {},
        },
      },
      'test-results/ux-guard/journeys.json': report,
    },
  });
  const ctx = prepared(root);
  saveReview(ctx, {
    ...freshReview(ctx),
    proposals: {
      'review-dashboard': { action: 'approve' },
    },
  });
  const command = [
    '--root',
    root,
    '--base',
    'HEAD',
    '--journey-report',
    'test-results/ux-guard/journeys.json',
    '--format',
    'json',
    'review',
    'audit',
  ];
  const compatible = await run(command);
  assert.equal(compatible.code, 0, compatible.err);
  const compatibleAudit = JSON.parse(compatible.out);
  assert.equal(compatibleAudit.assessment.evidence.status, 'compatible');
  assert.equal(
    compatibleAudit.assessment.evidence.executionTrust,
    'candidate-untrusted',
  );
  assert.equal(compatibleAudit.guard.status, 'block-untrusted-execution');
  assert.equal(compatibleAudit.guard.recommendedExit, 2);

  report.run.tool.version = '0.5.0';
  writeFileSync(
    join(root, 'test-results/ux-guard/journeys.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  const result = await run(command);
  assert.equal(result.code, 0, result.err);
  const audit = JSON.parse(result.out);
  assert.equal(audit.assessment.status, 'unknown');
  assert.equal(audit.assessment.evidence.status, 'incompatible');
  assert.equal(audit.assessment.scoring.status, 'not-scored');
  assert.equal(audit.guard.status, 'block-unknown-evidence');
  assert.equal(audit.guard.recommendedExit, 2);
  assert.ok(
    audit.assessment.useCases.every(({ scoring }) => scoring.score === null),
  );
});

test('review audit rejects stale previews and a working active catalog that differs from its trusted judge', async () => {
  const root = reviewRepo({
    git: true,
    extra: {
      'ux/patterns-baseline.json': {
        version: 1,
        controlValues: {},
        debt: {
          'inline-style': {},
          'hard-coded-color': {},
          'px-literal': {},
          'raw-button': {},
          'icon-library': {},
        },
      },
    },
  });
  const ctx = prepared(root);
  saveReview(ctx, freshReview(ctx));
  const savedPreview = readFileSync(
    join(root, DEFAULT_REVIEW_PATHS.preview),
    'utf8',
  );
  writeFileSync(
    join(root, DEFAULT_REVIEW_PATHS.preview),
    '# ux-guard generated preview; not approved or adopted\nversion: 1\ninventory: partial\nuse_cases: []\n',
  );
  const result = await run([
    '--root',
    root,
    '--base',
    'HEAD',
    '--format',
    'json',
    'review',
    'audit',
  ]);
  assert.equal(result.code, 2);
  assert.match(result.err, /does not exactly match the saved review/);

  writeFileSync(join(root, DEFAULT_REVIEW_PATHS.preview), savedPreview);
  writeFileSync(
    join(root, 'ux/use-cases.yml'),
    `${readFileSync(join(root, 'ux/use-cases.yml'), 'utf8')}# candidate policy edit\n`,
  );
  const changedJudge = await run([
    '--root',
    root,
    '--base',
    'HEAD',
    '--format',
    'json',
    'review',
    'audit',
  ]);
  assert.equal(changedJudge.code, 2);
  assert.match(changedJudge.err, /differs from trusted base/);
});

test('prepare and adopt run end to end and leave configuration and baselines unchanged', async () => {
  const root = reviewRepo({ extra: { 'ux/patterns-baseline.json': { version: 1, findings: [] } } });
  const protectedFiles = ['.uxguard.json', 'ux/patterns-baseline.json'];
  const snapshot = () => protectedFiles.map((path) => readFileSync(join(root, path), 'utf8'));
  const before = snapshot();

  const prepare = await run(['--root', root, 'review', 'prepare']);
  assert.equal(prepare.code, 0, prepare.err);
  assert.match(prepare.out, /Stamped ux-guard\/use-case-candidate\.json/);
  assert.match(prepare.out, /2 complete proposals, 1 incomplete draft/);
  assert.match(prepare.out, /archive-record: Goal, Success outcome/);
  assert.match(prepare.out, /Focused unresolved questions were added/);
  assert.match(prepare.out, /never invent missing goals/);
  assert.match(prepare.out, /Status: unapproved\. Nothing else was written\./);
  const again = await run(['--root', root, 'review', 'prepare']);
  assert.equal(again.code, 2);
  assert.match(again.err, /already exists/);

  const ctx = context(root);
  saveReview(ctx, {
    ...freshReview(ctx),
    proposals: {
      'review-dashboard': { action: 'approve' },
      'archive-record': { action: 'reject' },
      'export-records': { action: 'approve' },
    },
    mappings: {
      'workflow:archive': { disposition: 'excluded', useCaseIds: [], rationale: 'Archive is being removed.' },
      'workflow:bulk-import': { disposition: 'excluded', useCaseIds: [], rationale: 'Not offered.' },
    },
  });
  const catalogBefore = readFileSync(join(root, 'ux/use-cases.yml'), 'utf8');
  const status = JSON.parse((await run(['--root', root, 'review', '--format', 'json'])).out);
  assert.equal(status.status, 'ready-for-owner-approval');

  const unapproved = await run(['--root', root, 'review', 'adopt']);
  assert.equal(unapproved.code, 2);
  assert.match(unapproved.err, /--reviewer/);
  assert.equal(readFileSync(join(root, 'ux/use-cases.yml'), 'utf8'), catalogBefore);

  const approval = ['--reviewer', 'product-owner', '--reviewed-at', '2026-01-31T12:00:00Z', '--rationale', 'Reviewed.'];
  const noHash = await run(['--root', root, 'review', 'adopt', ...approval]);
  assert.equal(noHash.code, 2);
  assert.match(noHash.err, /--replace-catalog-sha256/);

  const adopted = await run([
    '--root',
    root,
    '--format',
    'json',
    'review',
    'adopt',
    ...approval,
    '--replace-catalog-sha256',
    status.catalog.activeSha256,
  ]);
  assert.equal(adopted.code, 0, adopted.err);
  const record = JSON.parse(adopted.out);
  assert.equal(record.kind, 'ux-guard-use-case-adoption');
  assert.deepEqual(record.unchanged, { configuration: true, baselines: true, targets: true, waivers: true, enforcement: true });
  assert.notEqual(readFileSync(join(root, 'ux/use-cases.yml'), 'utf8'), catalogBefore);
  assert.match(readFileSync(join(root, 'ux/use-cases.yml'), 'utf8'), /id: review-dashboard/);
  assert.deepEqual(snapshot(), before);
});

test('prepare clearly warns when every discovered definition is an incomplete draft', async () => {
  const value = draft();
  value.proposals = value.proposals.map(({ goal: _goal, ...proposal }) => proposal);
  const root = reviewRepo({ draftValue: value });
  const result = await run(['--root', root, '--format', 'json', 'review', 'prepare']);
  assert.equal(result.code, 0, result.err);
  const document = JSON.parse(result.out);
  assert.deepEqual(document.counts, {
    outcomes: 2,
    proposals: 3,
    completeProposals: 0,
    incompleteDrafts: 3,
    surfaces: 2,
    workflows: 3,
    inputs: 3,
  });
  assert.match(document.warning, /Every discovered use-case definition is an incomplete draft/);
  assert.equal(document.incompleteDrafts.length, 3);
  assert.deepEqual(document.completeProposals, []);
  const candidate = JSON.parse(readFileSync(join(root, DEFAULT_REVIEW_PATHS.candidate), 'utf8'));
  assert.ok(candidate.proposals.every(({ definitionStatus }) => definitionStatus === 'draft'));
  assert.equal(candidate.questions.filter(({ useCaseId }) => useCaseId).length, 3);
});

test('review options are rejected outside review and incompatible options are rejected inside it', async () => {
  const root = reviewRepo();
  for (const [args, pattern] of [
    [['check', '--port', '0'], /--port is only valid with review/],
    [['check', '--no-open'], /--no-open is only valid with review/],
    [['report', '--review', 'x.json'], /--review is only valid with review/],
    [['review', '--base', 'HEAD'], /do not pass --base/],
    [['review', '--format', 'markdown'], /not valid with review/],
    [['review', 'adopt', '--port', '0'], /--port is not valid with review adopt/],
    [['review', 'prepare', '--catalog', 'x.yml'], /--catalog is not valid with review prepare/],
    [['review', '--catalog', 'x.yml'], /--catalog is not valid with review/],
    [['review', 'prepare', '--reviewer', 'someone'], /approval options are only valid with review adopt/],
    [['review', '--format', 'json', '--no-open'], /--no-open is not valid with review --format json/],
    [['review', 'publish'], /unknown review command publish/],
    [['review', '--port', '70000'], /--port/],
  ]) {
    const result = await run(['--root', root, ...args]);
    assert.equal(result.code, 2, `${args.join(' ')}: ${result.out}`);
    assert.match(result.err, pattern, args.join(' '));
  }
  assert.deepEqual(
    listFiles(root).filter((path) => path.startsWith('ux-guard/') && path !== DEFAULT_REVIEW_PATHS.draft),
    [],
  );
});

test('review help and documentation describe the unapproved workflow with the exact agent prompts', async () => {
  const prose = (path) =>
    readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
      .replace(/^> ?/gm, '')
      .replace(/\s+/g, ' ');
  for (const path of ['README.md', 'docs/use-case-review.md']) {
    const text = prose(path);
    for (const prompt of REVIEW_AGENT_PROMPTS) assert.ok(text.includes(prompt), `${path} is missing: ${prompt}`);
  }
  const result = await run(['review', '--help']);
  assert.equal(result.code, 0);
  assert.match(result.out, /usage: ux-guard review \[prepare\|audit\|adopt\]/);
  assert.match(result.out, /bound to 127\.0\.0\.1/);
  assert.match(result.out, /never changes active policy, baselines,\s+targets, waivers, or enforcement/);
  const general = await run(['--help']);
  assert.match(general.out, /review\s+review proposed use cases in a local app/);
});
