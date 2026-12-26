import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { main } from '../lib/cli.mjs';
import { createJourneyPolicy } from '../lib/journey-policy.mjs';
import {
  createJourneyRecorder,
  createJourneyReport,
} from '../lib/journeys.mjs';
import {
  createInterfaceEvidenceReport,
  interfaceEvidenceHash,
  serializeInterfaceEvidenceReport,
} from '../lib/interface-evidence.mjs';
import { renderReviewAuditMarkdown, reviewAuditHash } from '../lib/review-audit.mjs';
import { REVIEW_AGENT_PROMPTS } from '../lib/review-command.mjs';
import { reviewRerunMarkerPath } from '../lib/review-rerun.mjs';
import { DEFAULT_REVIEW_PATHS, evaluateReview, saveReview, stageAuthoredDefinition } from '../lib/review-store.mjs';
import { policyDigest, sha256 } from '../lib/run-contract.mjs';
import { loadUiPatternReviewContext, saveUiPatternReview } from '../lib/ui-pattern-store.mjs';
import {
  createUiPatternCandidate, createUiPatternCatalog, createUiPatternVisualManifest, emptyUiPatternReview,
  parseUiPatternCandidate, parseUiPatternReview,
  prepareUiPatternReviewDraft, serializeUiPatternArtifact,
} from '../lib/ui-patterns.mjs';
import { measurement, ownerTargets, policy as observationPolicy, REQUIREMENT, runFor } from './contract-helpers.mjs';
import { parseYamlSubset } from '../lib/yaml.mjs';
import { CATALOG, capture, config, tempRepo } from './helpers.mjs';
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
  assert.equal(document.summary.definitions.active, 1);
  assert.equal(document.summary.definitions.adequatelyCovered, 1);
  assert.deepEqual(document.semantic, {
    overlaps: [],
    reconciliations: [],
  });
  assert.equal(document.safety.policyChanged, false);
  assert.match(document.activateCommand, /review activate/);
  assert.deepEqual(listFiles(root), before);
});

test('review app selects the exact staged pattern candidate and owner file', async () => {
  const { root } = prepared(reviewRepo());
  const selection = 'ux-guard/owner-bundle';
  const candidatePath = `${selection}/ui-pattern-candidate.json`;
  const reviewPath = `${selection}/ui-pattern-review.json`;
  const candidate = createUiPatternCandidate({
    scan: { files: [], occurrences: [], componentUsages: [] },
    config: { patterns: { components: { module: 'example-ui' } } },
    baseline: { debt: {} }, source: {},
  });
  const args = ['--root', root, 'review', '--format', 'json', '--ui-pattern-bundle', selection];
  const readStatus = () => run(args);
  const missing = await readStatus();
  assert.equal(missing.code, 2, missing.err);
  assert.match(missing.err, /owner-bundle\/ui-pattern-candidate.json is unavailable/);
  mkdirSync(join(root, selection));
  writeFileSync(join(root, candidatePath), serializeUiPatternArtifact(candidate));
  const missingReview = await readStatus();
  assert.equal(missingReview.code, 2, missingReview.err);
  assert.match(missingReview.err, /owner-bundle\/ui-pattern-review.json is unavailable/);
  const review = (path) => serializeUiPatternArtifact(emptyUiPatternReview(path, candidate.canonicalHash));
  writeFileSync(join(root, reviewPath), review('ux-guard/ui-pattern-candidate.json'));
  const mismatch = await readStatus();
  assert.equal(mismatch.code, 2, mismatch.err);
  assert.match(mismatch.err, /binds ux-guard\/ui-pattern-candidate.json, not ux-guard\/owner-bundle/);
  writeFileSync(join(root, reviewPath), review(candidatePath));
  const before = listFiles(root);
  const status = await readStatus();
  assert.equal(status.code, 0, status.err);
  assert.deepEqual(listFiles(root), before);
  assert.equal(readFileSync(join(root, reviewPath), 'utf8'), review(candidatePath));
  const conflicting = await run([...args, '--ui-pattern-review', 'ux-guard/other.json']);
  assert.equal(conflicting.code, 2, conflicting.err);
  assert.match(conflicting.err, /Select either --ui-pattern-bundle or --ui-pattern-review/);
});

const AUTHORED_PATH = 'ux-guard/authored.json';
const AUTHORED_CASE = {
  id: 'share-activity',
  title: 'Share activity',
  persona: "An operator handing off a team's work.",
  goal: 'Share the summary for the next shift.',
  success: 'The next shift can see the activity and outstanding work.',
  tier: 'secondary',
  effect: 'read',
  narrativeJourneys: [{
    title: 'Hand off to the next shift',
    steps: ['The operator opens the activity summary.', `They share the team's "open" & <flagged> items.`],
    success: 'The next shift sees the outstanding work.',
  }],
  requirements: ['  Keep the original order.  ', `Include "open" & 'flagged' items: #next-shift.`, '  Keep the original order.  '],
};

test('review stage-definition saves only pending additions and stable-ID revisions', async () => {
  const ctx = prepared(reviewRepo({ extra: { [AUTHORED_PATH]: AUTHORED_CASE } }));
  const { root } = ctx;
  const read = (path) => readFileSync(join(root, path), 'utf8');
  const write = (value) => writeFileSync(join(root, AUTHORED_PATH), JSON.stringify(value));
  const stage = () => run(['--root', root, 'review', 'stage-definition', '--draft', AUTHORED_PATH, '--format', 'json']);
  const beforeCatalog = read(ctx.activeCatalog.path);
  const beforeCandidate = read(ctx.candidatePath);
  saveReview(ctx, { ...freshReview(ctx), proposals: { 'review-dashboard': { action: 'approve' } } });
  const previewFile = join(root, ctx.previewPath);
  const beforePreview = read(ctx.previewPath);
  writeFileSync(previewFile, '# Not a generated preview\n');
  assert.match((await stage()).err, /nothing was staged/);
  assert.equal(context(root).review.revision, 1);
  writeFileSync(previewFile, beforePreview);

  const staged = await stage();
  assert.equal(staged.code, 0, staged.err);
  assert.deepEqual(JSON.parse(staged.out), {
    id: 'share-activity', changed: true, revision: 2, missingFields: [], status: 'pending', review: ctx.reviewPath,
  });
  let saved = context(root).review;
  assert.deepEqual(saved.added, [{ ...AUTHORED_CASE, decision: 'pending', origin: 'added' }]);
  assert.deepEqual(saved.proposals, { 'review-dashboard': { action: 'approve' } });
  assert.equal(read(ctx.previewPath), beforePreview);
  assert.equal(JSON.parse((await stage()).out).changed, false);
  writeFileSync(previewFile, `${beforePreview.split('\n')[0]}\n`);
  assert.equal(JSON.parse((await stage()).out).revision, 2);
  assert.equal(read(ctx.previewPath), beforePreview);

  write({ ...AUTHORED_CASE, decision: 'approved' });
  assert.match((await stage()).err, /decision is not a recognized field/);
  write({ ...AUTHORED_CASE, title: 'Different draft title' });
  assert.match((await stage()).err, /different pending title/);
  write({ id: 'review-dashboard', success: 'Replace an approved outcome.' });
  assert.match((await stage()).err, /has a saved decision/);
  write({ id: 'create-record', success: 'A new pending outcome.', narrativeJourneys: AUTHORED_CASE.narrativeJourneys });
  assert.equal((await stage()).code, 0);
  const revisionContext = context(root);
  saved = revisionContext.review;
  assert.equal(saved.existing['create-record'].action, 'pending');
  assert.equal(evaluateReview(revisionContext).existingUseCases[0].success, 'The record appears.');
  assert.doesNotMatch(read(ctx.previewPath), /new pending outcome|narrativeJourneys/);
  assert.match(read(ctx.previewPath), /The record appears/);
  const next = structuredClone(saved);
  next.existing['create-record'].action = 'revise';
  saveReview(revisionContext, next);
  assert.equal(evaluateReview(revisionContext).existingUseCases[0].success, 'A new pending outcome.');
  assert.match(read(ctx.previewPath), /new pending outcome/);
  assert.match(read(ctx.previewPath), /narrativeJourneys/);
  assert.equal(read(ctx.activeCatalog.path), beforeCatalog);
  assert.equal(read(ctx.candidatePath), beforeCandidate);
});

test('stage-definition preserves omitted requirements and stages exact replacement or clear for the stable ID', async () => {
  const activeRequirements = ['Leave the original text intact.', 'Keep the fallback visible.'];
  const catalog = `${CATALOG}    requirements:\n${activeRequirements.map((line) => `      - "${line}"\n`).join('')}    gaps:\n      - Existing gap\n`;
  const legacyAddition = {
    id: 'legacy-handoff', title: 'Review past handoffs', origin: 'added', owner: 'handoff-owner',
    persona: 'Shift lead', goal: 'Find the prior handoff.', success: 'The handoff can be located.',
    tier: 'tertiary', effect: 'read', requirements: ['Preserve this earlier approval.'],
  };
  const ctx = prepared(reviewRepo({ catalog, extra: { [AUTHORED_PATH]: { id: 'create-record' } } }));
  const { root } = ctx;
  const read = (path) => readFileSync(join(root, path), 'utf8');
  const mappings = { 'surface:records': { disposition: 'use-case', useCaseIds: ['create-record'], rationale: 'Keep the mapping.' } };
  saveReview(ctx, { ...freshReview(ctx), added: [legacyAddition], mappings });
  const beforePreview = read(ctx.previewPath);
  const files = listFiles(root);
  const writeDraft = (fields) => {
    writeFileSync(join(root, AUTHORED_PATH), JSON.stringify({ id: 'create-record', ...fields }));
  };
  const stage = (fields) => {
    writeDraft(fields);
    return run(['--root', root, 'review', 'stage-definition', '--draft', AUTHORED_PATH, '--format', 'json']);
  };
  const item = (snapshot) => evaluateReview(snapshot).useCases.find(({ id }) => id === 'create-record');

  const omitted = await stage({ narrativeJourneys: AUTHORED_CASE.narrativeJourneys });
  assert.equal(omitted.code, 0, omitted.err);
  let pending = context(root);
  assert.equal(Object.hasOwn(pending.review.existing['create-record'].fields, 'requirements'), false);
  assert.deepEqual(item(pending).effective.requirements, activeRequirements);

  const replacement = await stage({ requirements: AUTHORED_CASE.requirements });
  assert.equal(replacement.code, 0, replacement.err);
  pending = context(root);
  assert.equal(pending.review.existing['create-record'].action, 'pending');
  assert.deepEqual(item(pending).effective.requirements, AUTHORED_CASE.requirements, 'the draft detail sees the exact edit');
  assert.deepEqual(item(pending).catalogEntry.requirements, activeRequirements, 'effective approved intent is unchanged');
  assert.equal(read(ctx.previewPath), beforePreview);
  assert.equal(JSON.parse((await stage({})).out).changed, false, 'omission also preserves pending requirements');
  assert.equal(JSON.parse((await stage({ requirements: AUTHORED_CASE.requirements })).out).changed, false);
  const [first, second, third] = AUTHORED_CASE.requirements;
  assert.match((await stage({ requirements: [second, first, third] })).err, /different pending requirements/);

  const stale = context(root);
  const approved = structuredClone(pending.review);
  approved.existing['create-record'].action = 'revise'; // Simulate the app's explicit owner decision.
  saveReview(pending, approved);
  writeDraft({ requirements: AUTHORED_CASE.requirements });
  assert.throws(() => stageAuthoredDefinition(stale, AUTHORED_PATH), /changed after it was loaded/);
  assert.match((await stage({ requirements: [] })).err, /has a saved decision/);
  const after = context(root);
  assert.deepEqual(after.review.added, [legacyAddition]);
  assert.deepEqual(after.review.mappings, mappings);
  const approvedEntry = parseYamlSubset(read(ctx.previewPath)).use_cases.find(({ id }) => id === 'create-record');
  assert.deepEqual(approvedEntry.requirements, AUTHORED_CASE.requirements);
  assert.equal(approvedEntry.owner, 'product-owner');
  assert.deepEqual(approvedEntry.starts, [{ nav_id: 'records', route: '/records' }]);
  assert.deepEqual(approvedEntry.gaps, ['Existing gap']);
  assert.equal(read(ctx.activeCatalog.path), catalog);
  assert.deepEqual(listFiles(root), files);

  // An intentional clear is distinct from omission and remains pending too.
  const clearContext = prepared(reviewRepo({ catalog, extra: {
    [AUTHORED_PATH]: { id: 'create-record', requirements: [], narrativeJourneys: AUTHORED_CASE.narrativeJourneys },
  } }));
  stageAuthoredDefinition(clearContext, AUTHORED_PATH);
  assert.deepEqual(item(clearContext).effective.requirements, []);
  assert.deepEqual(item(clearContext).catalogEntry.requirements, activeRequirements);
  assert.equal(stageAuthoredDefinition(clearContext, AUTHORED_PATH).changed, false);
  const approveClear = structuredClone(clearContext.review);
  approveClear.existing['create-record'].action = 'revise';
  saveReview(clearContext, approveClear);
  assert.deepEqual(item(context(clearContext.root)).effective.requirements, []);
  assert.equal(Object.hasOwn(item(clearContext).catalogEntry, 'requirements'), false);
  assert.equal(readFileSync(join(clearContext.root, clearContext.activeCatalog.path), 'utf8'), catalog);
});

test('stage-definition can replace fields only in an exact saved pending revision', async () => {
  const first = { id: 'create-record', rationale: 'Previously staged notes',
    requirements: ['Keep this requirement.'], narrativeJourneys: AUTHORED_CASE.narrativeJourneys };
  const ctx = prepared(reviewRepo({ extra: { [AUTHORED_PATH]: first } }));
  const { root } = ctx;
  const read = (path) => readFileSync(join(root, path), 'utf8');
  const put = (value) => writeFileSync(join(root, AUTHORED_PATH), JSON.stringify(value));
  const stage = (...args) => run(['--root', root, 'review', 'stage-definition', '--draft', AUTHORED_PATH, '--format', 'json', ...args]);
  const flag = '--replace-pending-review-sha256';
  const before = { catalog: read(ctx.activeCatalog.path), candidate: read(ctx.candidatePath) };
  assert.match((await stage(flag, 'malformed')).err, /requires the exact saved review SHA-256/);
  assert.equal((await stage()).code, 0);
  const revision = read(ctx.reviewPath);
  const preview = read(ctx.previewPath);
  const snapshot = context(root);
  const requirement = 'A newly authorized obligation.';
  put({ id: first.id, rationale: '', requirements: [...first.requirements, requirement] });
  assert.match((await stage()).err, /different pending rationale/);
  assert.match((await stage(flag, '0'.repeat(64))).err, /saved review no longer matches/);
  assert.equal(read(ctx.reviewPath), revision);
  const updated = await stage(flag, sha256(revision));
  assert.equal(updated.code, 0, updated.err);
  const pending = context(root);
  assert.equal(pending.review.revision, snapshot.review.revision + 1);
  assert.deepEqual(pending.review.existing[first.id], {
    action: 'pending', fields: {
      rationale: '', requirements: [...first.requirements, requirement], narrativeJourneys: first.narrativeJourneys,
    },
  });
  assert.equal(evaluateReview(pending).useCases.find(({ id }) => id === first.id).effective.rationale, '');
  assert.equal(read(ctx.previewPath), preview);
  assert.equal(read(ctx.activeCatalog.path), before.catalog);
  assert.equal(read(ctx.candidatePath), before.candidate);
  const latest = read(ctx.reviewPath);
  put({ id: 'new-use-case', title: 'No existing pending revision' });
  assert.match((await stage(flag, sha256(latest))).err, /no saved pending existing-definition revision/);
  assert.equal(read(ctx.reviewPath), latest);
  const approved = structuredClone(pending.review);
  approved.existing[first.id].action = 'revise';
  saveReview(pending, approved);
  put({ id: first.id, rationale: 'Must not override this approval.' });
  assert.match((await stage(flag, sha256(read(ctx.reviewPath)))).err, /has a saved decision/);
  assert.match((await run(['--root', root, 'review', 'audit', flag, sha256(latest)])).err, /only valid with review stage-definition/);
});

test('stage-definition rejects invalid requirements and out-of-scope authoring input without writes', async () => {
  const { root } = prepared(reviewRepo({ extra: { [AUTHORED_PATH]: AUTHORED_CASE } }));
  const defaults = ['--root', root, 'review', 'stage-definition'];
  const before = listFiles(root);
  for (const [requirements, error] of [
    [null, /requirements must be a list/],
    ['one', /requirements must be a list/],
    [{ text: 'one' }, /requirements must be a list/],
    [[{ text: 'one' }], /requirements\[0\] must be text/],
    [[true], /requirements\[0\] must be text/],
    [[' \t '], /requirements\[0\] must not be empty/],
    [['a\u0000b'], /requirements\[0\] contains control characters/],
    [['first\nsecond'], /requirements: catalog text cannot contain line breaks or tabs/],
    [['a\tb'], /requirements: catalog text cannot contain line breaks or tabs/],
    [['a\ud800b'], /requirements: catalog text must be valid Unicode/],
    [['x'.repeat(4001)], /requirements\[0\] is longer than 4000 characters/],
  ]) {
    writeFileSync(join(root, AUTHORED_PATH), JSON.stringify({ ...AUTHORED_CASE, requirements }));
    const result = await run([...defaults, '--draft', AUTHORED_PATH]);
    assert.equal(result.code, 2, result.out || result.err);
    assert.match(result.err, error);
  }
  for (const field of ['owner', 'approval', 'decision', 'starts', 'targets', 'assessmentNotes', 'interfaceEvidence', '__proto__']) {
    writeFileSync(join(root, AUTHORED_PATH), JSON.stringify({ ...AUTHORED_CASE, [field]: 'not authorable here' }));
    assert.match((await run([...defaults, '--draft', AUTHORED_PATH])).err, new RegExp(`${field} is not a recognized field`));
  }
  assert.match((await run([...defaults, '--draft', AUTHORED_PATH, '--reviewer', 'Test owner'])).err, /approval options are not valid/);
  assert.match((await run([...defaults, '--draft', '../outside.json'])).err, /authored definition.*stay within the repository/);
  assert.deepEqual(listFiles(root), before);
});

function storedDocxParts(bytes) {
  const parts = new Map();
  let offset = 0;
  while (bytes.readUInt32LE(offset) === 0x04034b50) {
    assert.equal(bytes.readUInt16LE(offset + 8), 0);
    const size = bytes.readUInt32LE(offset + 18);
    const nameSize = bytes.readUInt16LE(offset + 26);
    const extraSize = bytes.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const bodyStart = nameStart + nameSize + extraSize;
    parts.set(bytes.toString('utf8', nameStart, nameStart + nameSize), bytes.toString('utf8', bodyStart, bodyStart + size));
    offset = bodyStart + size;
  }
  assert.equal(bytes.readUInt32LE(offset), 0x02014b50);
  assert.equal(bytes.readUInt32LE(bytes.length - 22), 0x06054b50);
  assert.equal(bytes.readUInt32LE(bytes.length - 6), offset);
  return parts;
}

test('review export renders approved persona outcome and journeys to Word without activating', async () => {
  const ctx = prepared(reviewRepo());
  const { root } = ctx;
  const exportWord = (...args) => run(['--root', root, 'review', 'export', ...args]);
  const one = ['--docx', 'one.docx', '--use-case', AUTHORED_CASE.id];
  assert.match((await exportWord(...one)).err, /save the use-case review/);
  const save = (decision) => saveReview(ctx, {
    ...ctx.review,
    added: [{ ...AUTHORED_CASE, origin: 'added', decision }],
  });
  save('pending');
  assert.match((await exportWord(...one)).err, /not approved or active/);
  save('approved');
  const result = await exportWord(...one, '--format', 'json');
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(JSON.parse(result.out), { path: 'one.docx', revision: 2, useCaseIds: ['share-activity'] });
  const bytes = readFileSync(join(root, 'one.docx'));
  const parts = storedDocxParts(bytes);
  assert.match(parts.get('[Content_Types].xml'), /wordprocessingml\.document\.main\+xml/);
  const text = parts.get('word/document.xml');
  assert.match(text, /Saved review revision 2/);
  assert.match(text, /Customer Outcomes.*Personas.*Critical User Journeys/);
  assert.ok(text.includes(AUTHORED_CASE.persona));
  assert.ok(text.includes(`Customer Outcomes: ${AUTHORED_CASE.success}`));
  assert.match(text, /the team's "open" &amp; &lt;flagged&gt; items/);
  assert.doesNotMatch(text, /Create a record/);
  assert.match((await exportWord(...one)).err, /refusing to overwrite/);
  assert.match((await exportWord('--docx', '../outside.docx')).err, /stay within the repository/);
  const all = await exportWord('--docx', 'all.docx');
  assert.equal(all.code, 0, all.err);
  assert.match(storedDocxParts(readFileSync(join(root, 'all.docx'))).get('word/document.xml'), /No narrative journey recorded/);
  assert.doesNotMatch(readFileSync(join(root, ctx.activeCatalog.path), 'utf8'), /share-activity/);
  writeFileSync(join(root, ctx.previewPath), '# Changed preview\n');
  assert.match((await exportWord('--docx', 'mismatch.docx')).err, /preview does not match/);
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
  assert.equal(audit.version, 4);
  assert.equal(audit.canonicalHash, reviewAuditHash(audit));
  assert.equal(audit.provenance.tool.version, '0.10.0');
  assert.equal(audit.approval.state, 'reviewed-intent');
  assert.equal(audit.provenance.preview.matchesSavedReview, true);
  assert.equal(audit.review.proposals.decided, 1);
  assert.equal(audit.review.proposals.pending, 2);
  assert.equal(
    audit.review.subjects.length,
    audit.review.mappings.discovered,
  );
  assert.ok(
    audit.review.subjects.every(
      (subject) =>
        /^(surface|workflow):/.test(subject.key) &&
        Array.isArray(subject.sources) &&
        Array.isArray(subject.issues),
    ),
  );
  assert.equal(audit.catalogs.active.approval, 'reviewed-active-policy');
  assert.equal(audit.catalogs.preview.approval, 'approved-reviewed-intent');
  assert.equal(audit.assessment.evidence.status, 'unconfigured');
  assert.equal(audit.assessment.visuals.status, 'not-evaluated');
  assert.equal(audit.guard.recommendedExit, 2);
  assert.equal(audit.guard.advisoryOutcome, 'would-fail-closed');
  assert.deepEqual(audit.assessment.interfaces.interfaces, [
    'browser-ui',
    'agentic',
    'api',
  ]);
  assert.equal(audit.assessment.interfaces.presentation.aggregateScore, null);
  assert.equal(audit.assessment.useCaseAudit.activeReviewed.length, 1);
  assert.equal(audit.assessment.useCaseAudit.approvedReview.length, 1);
  assert.equal(audit.assessment.useCaseAudit.pendingDefinitions.length, 2);
  assert.equal(audit.summary.guard.label, 'Would fail closed');
  assert.equal(audit.summary.guard.enforcement, 'off');
  assert.equal(audit.controls.audit.newGrowth.length, 0);
  assert.ok(
    audit.assessment.interfaces.useCases.every(({ interfaces }) =>
      interfaces.every(
        (result) =>
          result.intent.reviewStatus === 'reviewed' &&
          result.score.value === null,
      ),
    ),
  );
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
  assert.match(markdown.out, /Advisory and read-only/);
  assert.match(
    markdown.out,
    /## Audit areas[\s\S]*\[Overview\]\(#overview\)[\s\S]*\[Catalog & evidence\]\(#catalog--evidence\)/,
  );
  assert.match(
    markdown.out,
    /## Overview[\s\S]*## Use cases[\s\S]*## Surfaces & workflows[\s\S]*## UI patterns[\s\S]*## Catalog & evidence/,
  );
  assert.match(markdown.out, /Advisory outcome: Would fail closed/);
  assert.match(markdown.out, /Fix candidate product or source code/);
  assert.match(markdown.out, /Canonical audit JSON SHA-256/);
  assert.match(markdown.out, /Markdown body SHA-256/);
  assert.equal(readFileSync(join(root, DEFAULT_REVIEW_PATHS.review), 'utf8'), beforeReview);
  assert.equal(readFileSync(join(root, DEFAULT_REVIEW_PATHS.preview), 'utf8'), beforePreview);
});

test('review rerun commands own the validated in-progress and completion marker lifecycle', async () => {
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
    proposals: { 'review-dashboard': { action: 'approve' } },
  });
  const reviewBefore = readFileSync(
    join(root, DEFAULT_REVIEW_PATHS.review),
    'utf8',
  );
  const previewBefore = readFileSync(
    join(root, DEFAULT_REVIEW_PATHS.preview),
    'utf8',
  );
  const markerPath = reviewRerunMarkerPath(DEFAULT_REVIEW_PATHS.review);

  const started = await run([
    '--root',
    root,
    '--base',
    'HEAD',
    '--format',
    'json',
    'review',
    'rerun-start',
  ]);
  assert.equal(started.code, 0, started.err);
  assert.equal(JSON.parse(started.out).marker.status, 'in-progress');
  assert.equal(JSON.parse(started.out).markerPath, markerPath);

  const completed = await run([
    '--root',
    root,
    '--base',
    'HEAD',
    '--format',
    'json',
    'review',
    'rerun-complete',
  ]);
  assert.equal(completed.code, 0, completed.err);
  const result = JSON.parse(completed.out);
  assert.equal(result.marker.status, 'completed-with-gaps');
  assert.ok(result.marker.completion.gaps.unscoredInterfaces.length > 0);
  assert.equal(
    JSON.parse(readFileSync(join(root, markerPath), 'utf8')).canonicalHash,
    result.marker.canonicalHash,
  );
  assert.equal(
    readFileSync(join(root, DEFAULT_REVIEW_PATHS.review), 'utf8'),
    reviewBefore,
  );
  assert.equal(
    readFileSync(join(root, DEFAULT_REVIEW_PATHS.preview), 'utf8'),
    previewBefore,
  );
});

function stagedRerunFixture() {
  const root = reviewRepo({
    git: true,
    extra: {
      'ux/patterns-baseline.json': { version: 1, controlValues: {},
        debt: Object.fromEntries(['inline-style', 'hard-coded-color', 'px-literal',
          'raw-button', 'icon-library'].map((key) => [key, {}])) },
    },
  });
  const ctx = prepared(root);
  saveReview(ctx, {
    ...freshReview(ctx),
    proposals: { 'review-dashboard': { action: 'approve' } },
  });
  const { candidate, review, preview, draft: draftPath } = DEFAULT_REVIEW_PATHS;
  const marker = reviewRerunMarkerPath(review);
  const stage = 'ux-guard/exact-rerun';
  const cli = (sub, options = ['--rerun-stage', stage]) => run([
    '--root', root, 'review', sub, '--base', 'HEAD', '--candidate', candidate,
    '--review', review, '--preview', preview, '--format', 'json', ...options,
  ]);
  const read = (path) => readFileSync(join(root, path), 'utf8');
  const write = (path, text) => writeFileSync(join(root, path), text);
  const select = () => [candidate, review, preview].map(read);
  const draftUpdate = () => {
    const updated = JSON.parse(read(draftPath));
    updated.proposals[0].assessmentNotes.push('Current repository assessment note.');
    write(draftPath, `${JSON.stringify(updated, null, 2)}\n`);
  };
  return { root, cli, read, write, select, draftUpdate, stage, marker, review };
}

test('rerun stages a changed assessment and completes over the byte-exact owner review', async () => {
  const { cli, select, read, draftUpdate, stage } = stagedRerunFixture();
  const frozen = select();
  const premature = await cli('refresh');
  assert.equal(premature.code, 2);
  assert.match(premature.err, /matching rerun-start marker/);
  const started = await cli('rerun-start');
  assert.equal(started.code, 0, started.err);
  const initial = JSON.parse(started.out).marker;
  assert.equal(initial.assessmentStage, stage);
  assert.deepEqual(JSON.parse((await cli('rerun-start')).out), JSON.parse(started.out));
  draftUpdate();
  const stageResult = await cli('refresh');
  assert.equal(stageResult.code, 0, stageResult.err);
  const stageInfo = JSON.parse(stageResult.out);
  assert.equal(stageInfo.runId, initial.run.id);
  assert.equal(stageInfo.authority.savedReview.sha256, initial.started.savedReview.sha256);
  assert.notEqual(stageInfo.candidate.sha256, initial.started.candidate.sha256);
  assert.match(read(stageInfo.candidate.path), /Current repository assessment note/);
  assert.deepEqual(select(), frozen);
  assert.equal((await cli('refresh')).out, stageResult.out);

  const audited = await cli('audit');
  assert.equal(audited.code, 0, audited.err);
  const audit = JSON.parse(audited.out);
  assert.equal(audit.provenance.assessmentRefresh.candidate.path, stageInfo.candidate.path);
  assert.equal(audit.provenance.review.sha256, initial.started.savedReview.sha256);
  assert.equal(audit.catalogs.preview.path, stageInfo.inactivePreview.path);
  const completed = await cli('rerun-complete');
  assert.equal(completed.code, 0, completed.err);
  const done = JSON.parse(completed.out).marker;
  assert.equal(done.run.id, initial.run.id);
  assert.equal(done.status, 'completed-with-gaps');
  assert.equal(done.completion.savedReview.sha256, initial.started.savedReview.sha256);
  assert.equal(done.completion.inputs.assessmentRefresh.candidate.sha256, stageInfo.candidate.sha256);
  assert.deepEqual(JSON.parse((await cli('rerun-complete')).out), JSON.parse(completed.out));
  assert.deepEqual(select(), frozen);
});

test('rerun audit and completion revalidate the explicit pattern archive and original saved review', async () => {
  const { root, cli, read, write, marker, stage } = stagedRerunFixture();
  const patterns = (...args) => run(['--root', root, 'patterns', ...args]);
  const put = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    write(path, text);
  };
  const preparedPatterns = await patterns('prepare-review');
  assert.equal(preparedPatterns.code, 0, preparedPatterns.err);
  const candidatePath = 'ux-guard/ui-pattern-candidate.json';
  const selected = 'ux-guard/ui-pattern-review.json';
  const manifestPath = 'ux-guard/evidence/ui-patterns/manifest.json';
  const archive = 'ux-guard/prior-pack';
  const bundle = 'ux-guard/finished-patterns';
  const manifest = (source) => serializeUiPatternArtifact(createUiPatternVisualManifest({ source, patterns: [] }));
  put(manifestPath, manifest({ producer: 'fixture' }));
  const originalAttachment = await patterns('attach-visuals');
  assert.equal(originalAttachment.code, 0, originalAttachment.err);
  const saved = read(selected);
  const oldBytes = read(candidatePath);
  const old = parseUiPatternCandidate(oldBytes);
  for (const path of [candidatePath, manifestPath]) put(`${archive}/${path}`, read(path));
  assert.equal((await cli('rerun-start')).code, 0);
  assert.equal((await cli('refresh')).code, 0);
  const initial = read(marker);
  write(manifestPath, manifest({
    producer: 'fixture', candidateSha256: `sha256:${sha256(oldBytes)}`,
    candidateCanonicalHash: old.canonicalHash,
  }));
  const staged = await patterns('attach-visuals', '--ui-pattern-review', selected,
    '--ui-pattern-prior-pack-root', archive, '--ui-pattern-output-dir', bundle, '--ui-pattern-manifest', manifestPath);
  assert.equal(staged.code, 0, staged.err);
  const flags = ['--rerun-stage', stage, '--ui-pattern-bundle', bundle,
    '--ui-pattern-review', selected, '--ui-pattern-prior-pack-root', archive];
  const audit = await cli('audit', flags);
  assert.equal(audit.code, 0, audit.err);
  assert.equal(read(marker), initial);
  write(`${archive}/${candidatePath}`, `${oldBytes}\n`);
  const wrongBytes = await cli('rerun-complete', flags);
  assert.equal(wrongBytes.code, 2);
  assert.match(wrongBytes.err, /exact selected candidate bytes/);
  write(`${archive}/${candidatePath}`, oldBytes);
  const other = 'ux-guard/other-saved-pattern.json';
  const reviewed = parseUiPatternReview(saved, old);
  write(other, serializeUiPatternArtifact(prepareUiPatternReviewDraft({ ...reviewed, revision: reviewed.revision + 1 }, old)));
  const wrongOwner = await cli('rerun-complete', flags.map((value) => value === selected ? other : value));
  assert.equal(wrongOwner.code, 2);
  assert.match(wrongOwner.err, /does not preserve the explicitly selected saved authority/);
  assert.equal(read(marker), initial);
  const done = await cli('rerun-complete', flags);
  assert.equal(done.code, 2);
  assert.match(done.err, /dependent artifacts were not rebuilt with journey context coverage/);
  assert.equal(read(marker), initial);
  assert.equal(read(selected), saved);
});

test('staged rerun verifies distinct historical and current pattern policies without replacing the saved review', async () => {
  const priorPolicy = observationPolicy();
  const currentPolicy = observationPolicy(['standard'], { rules: [] });
  const policyPath = 'ux/journey-policy.json';
  const reportPath = 'test-results/journeys.json';
  const manifestPath = 'ux-guard/evidence/ui-patterns/manifest.json';
  const defaults = 'ux-guard/ui-pattern-candidate.json';
  const selectedCandidate = 'ux-guard/owner-bundle/ui-pattern-candidate.json';
  const selectedReview = 'ux-guard/owner-bundle/ui-pattern-review.json';
  const archive = 'ux-guard/prior-pack';
  const bundle = 'ux-guard/current-pack';
  const oldReport = createJourneyReport([measurement()], {
    catalog: ['create-record'], policy: priorPolicy, run: runFor(priorPolicy, ['successful']),
  });
  const currentReport = createJourneyReport([measurement()], {
    catalog: ['create-record'], policy: currentPolicy, run: runFor(currentPolicy, ['successful']),
  });
  const root = reviewRepo({
    withConfig: false,
    catalog: `${CATALOG}    requirements:\n      - "${REQUIREMENT}"\n`,
    git: true,
    extra: {
      '.uxguard.json': config({ journeys: { policy: policyPath, report: reportPath } }),
      [policyPath]: currentPolicy,
      'src/Action.tsx': 'export const Action = () => <button>Continue</button>;\n',
      'ux/patterns-baseline.json': { version: 1, controlValues: {},
        debt: Object.fromEntries(['inline-style', 'hard-coded-color', 'px-literal',
          'raw-button', 'icon-library'].map((key) => [key, {}])) },
    },
  });
  const ctx = prepared(root);
  saveReview(ctx, freshReview(ctx));
  const read = path => readFileSync(join(root, path), 'utf8');
  const put = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const patterns = (...args) => run(['--root', root, 'patterns', ...args]);
  const review = (sub, ...args) => run(['--root', root, 'review', sub, '--base', 'HEAD', '--format', 'json', ...args]);
  const text = object => `${JSON.stringify(object, null, 2)}\n`;
  const manifest = (policyText, reportText, reportPolicy, bindings = {}) =>
    serializeUiPatternArtifact(createUiPatternVisualManifest({
      source: {
        producer: 'fixture', journeyPolicySha256: `sha256:${sha256(policyText)}`,
        journeyReport: { path: reportPath, sha256: `sha256:${sha256(reportText)}`, policyDigest: policyDigest(reportPolicy) },
        ...bindings,
      },
      patterns: [],
      journeyCoverage: { version: 1, journeys: [{
        useCaseId: 'create-record', journeyId: 'standard', variantId: 'standard',
        status: 'observed-empty', checkpointCount: 0, observationCount: 0,
      }], atomicCheckpoints: [] },
    }));

  assert.notEqual(policyDigest(priorPolicy), policyDigest(currentPolicy));
  assert.equal((await patterns('prepare-review')).code, 0);
  const newPolicyBytes = read(policyPath);
  const oldPolicyBytes = text(priorPolicy);
  const oldReportBytes = text(oldReport);
  put(policyPath, oldPolicyBytes);
  put(reportPath, oldReportBytes);
  put(manifestPath, manifest(oldPolicyBytes, oldReportBytes, priorPolicy));
  const attached = await patterns('attach-visuals');
  assert.equal(attached.code, 0, attached.err);
  const old = parseUiPatternCandidate(read(defaults));
  const id = old.patterns.find(({ matcher }) => matcher.kind === 'debt-rule').id;
  const decision = { status: 'tolerated-debt', rationale: 'Previously accepted debt.', allowedContexts: [] };
  const selected = prepareUiPatternReviewDraft({
    ...emptyUiPatternReview(selectedCandidate, old.canonicalHash), revision: 4, decisions: { [id]: decision },
  }, old);
  put(selectedCandidate, read(defaults));
  put(selectedReview, serializeUiPatternArtifact(selected));
  for (const path of [selectedCandidate, selectedReview, manifestPath, policyPath, reportPath]) {
    put(`${archive}/${path}`, read(path));
  }
  const protectedPaths = [selectedCandidate, selectedReview, ...[selectedCandidate, selectedReview, manifestPath, policyPath, reportPath]
    .map(path => `${archive}/${path}`)];
  const frozen = protectedPaths.map(read);
  put(policyPath, newPolicyBytes);
  const newReportBytes = text(currentReport);
  put(reportPath, newReportBytes);
  const binding = { candidateCanonicalHash: old.canonicalHash, candidateSha256: `sha256:${sha256(read(selectedCandidate))}` };
  const newManifest = manifest(newPolicyBytes, newReportBytes, currentPolicy, binding);
  put(manifestPath, newManifest);
  const refresh = (path = bundle) => patterns('attach-visuals', '--ui-pattern-review', selectedReview,
    '--ui-pattern-prior-pack-root', archive, '--ui-pattern-output-dir', path, '--ui-pattern-manifest', manifestPath);
  const first = await refresh();
  assert.equal(first.code, 0, first.err);
  assert.deepEqual(await refresh(), first);
  const paths = JSON.parse(first.out).paths;
  assert.deepEqual(parseUiPatternReview(read(paths.review), parseUiPatternCandidate(read(paths.candidate))).decisions, { [id]: decision });
  const outputs = Object.values(paths).map(read);
  const marker = reviewRerunMarkerPath(DEFAULT_REVIEW_PATHS.review);
  assert.equal((await review('rerun-start')).code, 0);
  const started = read(marker);
  const flags = ['--ui-pattern-bundle', bundle, '--ui-pattern-review', selectedReview,
    '--ui-pattern-prior-pack-root', archive];
  const audit = await review('audit', ...flags);
  assert.equal(audit.code, 0, audit.err);
  const withScope = JSON.parse(audit.out);
  withScope.controls.audit.reviewedCatalog.review.scopedEvidence = {
    prospectiveReplacements: [{ effect: 'prospective-supersession' }],
    verifiedTabContinuities: [],
    supplementalClaims: [{ effect: 'current-family-coverage' }],
  };
  const rendered = renderReviewAuditMarkdown(withScope);
  assert.match(rendered, /prospective replacements: 1 group\(s\).*not historical continuity/);
  assert.match(rendered, /Verified tab continuity: 0 group/);
  assert.match(rendered, /Verified supplemental claims: 1/);
  const scopedProof = `${bundle}/ui-pattern-scoped-proof.json`;
  put(scopedProof, text({ bindingHash: 'unverified' }));
  const withoutProofInputs = await review('rerun-complete', ...flags);
  assert.equal(withoutProofInputs.code, 2, withoutProofInputs.err);
  assert.match(withoutProofInputs.err, /requires its original exact proof inputs/);
  assert.equal(read(marker), started, 'the scoped bundle cannot silently fall back to ordinary marker completion');
  unlinkSync(join(root, scopedProof));
  for (const [path, invalid, error] of [
    [`${archive}/${policyPath}`, newPolicyBytes, /Archived UI-pattern manifest.*exact journey policy bytes/],
    [`${archive}/${manifestPath}`, `${read(`${archive}/${manifestPath}`)}\n`, /does not match the candidate binding/],
    [policyPath, oldPolicyBytes, /Staged UI-pattern manifest.*exact journey policy bytes/],
    [manifestPath, `${newManifest}\n`, /does not match the candidate binding/],
  ]) {
    const saved = read(path);
    put(path, invalid);
    const rejected = await review('rerun-complete', ...flags);
    assert.equal(rejected.code, 2, rejected.err);
    assert.match(rejected.err, error);
    assert.equal(read(marker), started);
    put(path, saved);
  }
  put(reportPath, oldReportBytes);
  put(manifestPath, manifest(newPolicyBytes, oldReportBytes, priorPolicy, binding));
  const falseBinding = await refresh('ux-guard/invalid');
  assert.equal(falseBinding.code, 2, falseBinding.err);
  assert.match(falseBinding.err, /journey report does not match the bound journey policy/);
  assert.ok(!listFiles(root).some(path => path.startsWith('ux-guard/invalid/')));
  put(reportPath, newReportBytes);
  put(manifestPath, newManifest);
  assert.deepEqual(protectedPaths.map(read), frozen);
  assert.deepEqual(Object.values(paths).map(read), outputs);
  const completed = await review('rerun-complete', ...flags);
  assert.equal(completed.code, 0, completed.err);
  assert.equal(JSON.parse(completed.out).marker.status, 'completed-with-gaps');
});

test('combined Review verifies the archived pattern catalog apart from the staged draft and the current Audit report', async (t) => {
  const project = config({ journeys: { policy: 'ux/policy.json', report: 'out/audit.json' } });
  project.patterns.semantic = { profile: 'design-system-v1' };
  project.patterns.components.names.push('ActionIcon', 'Text');
  const old = observationPolicy();
  const current = observationPolicy(['standard'], { rules: [] });
  const policyPath = project.journeys.policy;
  const reportPath = 'out/staged-evidence.json';
  const manifestPath = 'ux-guard/evidence/ui-patterns/manifest.json';
  const archive = 'ux-guard/archive';
  const { root } = prepared(reviewRepo({
    withConfig: false, git: true, extra: {
      '.uxguard.json': project, [policyPath]: current,
      'ux/patterns-baseline.json': { version: 1, controlValues: {},
        debt: Object.fromEntries(['inline-style', 'hard-coded-color', 'px-literal',
          'raw-button', 'icon-library'].map(key => [key, {}])) },
    },
  }));
  const ctx = context(root);
  saveReview(ctx, freshReview(ctx));
  const read = path => readFileSync(join(root, path), 'utf8');
  const put = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const text = value => `${JSON.stringify(value, null, 2)}\n`;
  const ref = content => `sha256:${sha256(content)}`;
  const makeReport = (policy, profile) => text(createJourneyReport([measurement()], {
    catalog: ['create-record'], policy,
    run: runFor(policy, ['successful'], { browser: { name: 'chromium', profile } }),
  }));
  const oldPolicy = text(old);
  const currentPolicy = read(policyPath);
  const oldReport = makeReport(old, 'Historical');
  const currentReport = makeReport(current, 'Evidence');
  const auditReport = makeReport(current, 'Audit');
  const makeManifest = (policyBytes, policy, report, binding = {}) =>
    serializeUiPatternArtifact(createUiPatternVisualManifest({
      source: { contextCollector: 'fixture', producer: 'fixture',
        journeyPolicySha256: ref(policyBytes),
        journeyReport: { path: reportPath, sha256: ref(report), policyDigest: policyDigest(policy) }, ...binding },
      patterns: [], journeyCoverage: { version: 1, journeys: [{
        useCaseId: 'create-record', journeyId: 'standard', variantId: 'standard',
        status: 'observed-empty', checkpointCount: 0, observationCount: 0,
      }], atomicCheckpoints: [] },
    }));
  const invoke = (...args) => run(['--root', root, ...args]);
  const candidatePath = 'ux-guard/ui-pattern-candidate.json';
  const reviewPath = 'ux-guard/ui-pattern-review.json';
  const archiveManifest = makeManifest(oldPolicy, old, oldReport);
  assert.equal((await invoke('patterns', 'prepare-review')).code, 0);
  put(policyPath, oldPolicy);
  put(reportPath, oldReport);
  put(manifestPath, archiveManifest);
  const attach = await invoke('patterns', 'attach-visuals');
  assert.equal(attach.code, 0, attach.err);
  const savedCandidate = parseUiPatternCandidate(read(candidatePath));
  const savedReview = parseUiPatternReview(read(reviewPath), savedCandidate);
  const previewPath = 'ux-guard/ui-pattern-catalog.preview.json';
  put(previewPath, serializeUiPatternArtifact(createUiPatternCatalog(savedCandidate, savedReview)));
  for (const path of [candidatePath, reviewPath, manifestPath, policyPath, reportPath]) {
    put(`${archive}/${path}`, read(path));
  }
  const currentManifest = makeManifest(currentPolicy, current, currentReport, {
    candidateCanonicalHash: savedCandidate.canonicalHash, candidateSha256: ref(read(candidatePath)),
  });
  put(policyPath, currentPolicy);
  put(reportPath, currentReport);
  put(project.journeys.report, auditReport);
  put(manifestPath, currentManifest);
  const evidence = ['--ui-pattern-review', reviewPath, '--ui-pattern-manifest', manifestPath,
    '--ui-pattern-prior-pack-root', archive, '--ui-pattern-output-dir', 'out/draft'];
  const standalone = await invoke('patterns', 'evidence-review', ...evidence, '--format', 'json');
  assert.equal(standalone.code, 0, standalone.err);
  const archivedReviewPath = `${archive}/${reviewPath}`;
  const archivedBytes = read(archivedReviewPath);
  const launch = ['review', '--no-open', '--base', 'HEAD', '--staged-evidence',
    '--journey-report', project.journeys.report, ...evidence];
  const firstWritable = saveUiPatternReview(loadUiPatternReviewContext(root, {
    candidate: candidatePath, review: reviewPath, preview: previewPath,
  }), savedReview).review;
  assert.equal(firstWritable.revision, savedReview.revision + 1);
  async function open() {
    const output = capture();
    let serve;
    const [, origin, token] = await new Promise((resolve, reject) => {
      const write = output.io.out.write;
      output.io.out.write = chunk => {
        write(chunk);
        const link = /Open (http:\/\/127\.0\.0\.1:\d+)\/#token=([a-f0-9]{64})/.exec(output.out);
        if (link) resolve(link);
      };
      serve = main(['--root', root, ...launch], output.io);
      serve.then(code => reject(new Error(`Review exited ${code}: ${output.err}`)), reject);
    });
    const headers = { 'x-ux-guard-token': token, origin };
    const get = path => fetch(`${origin}${path}`, { headers });
    const post = (path, value) => fetch(`${origin}${path}`, { method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(value) });
    const close = async () => {
      await post('/api/close', {});
      assert.equal(await serve, 0);
    };
    return { get, post, close };
  }
  let session = await open();
  t.after(async () => { await session?.close(); });
  const get = path => session.get(path);
  const standaloneAudit = await invoke('review', 'audit', '--base', 'HEAD', '--format', 'json');
  assert.equal(standaloneAudit.code, 0, standaloneAudit.err);
  const before = listFiles(root);
  const state = await (await get('/api/state')).json();
  assert.equal(state.evidenceDraft, true);
  assert.equal(state.patterns.review.revision, firstWritable.revision);
  assert.equal(state.rerunHandoff.context.savedReview.sha256, sha256(read(ctx.reviewPath)));
  const auditPath = '/api/audit';
  const evidencePayload = await (await get('/api/review-evidence/draft')).json();
  assert.equal(evidencePayload.bindingHash, JSON.parse(standalone.out).bindingHash);
  assert.equal(evidencePayload.revision, savedReview.revision);
  assert.equal(evidencePayload.checkpoint, null);
  async function audit() {
    const response = await get(auditPath);
    const payload = await response.json();
    assert.equal(response.status, 200, payload.error);
    const timing = response.headers.get('server-timing');
    for (const phase of ['audit-scan', 'audit-pattern-proof', 'audit-interface-evidence', 'audit-proof-recheck']) {
      assert.match(timing, new RegExp(`\\b${phase};dur=\\d+\\.\\d+`));
    }
    return payload;
  }
  const first = await audit();
  const { provenance, controls } = first.audit;
  assert.equal(controls.audit.reviewedCatalog.review.revision, savedReview.revision);
  assert.equal(provenance.journeyEvidence.path, project.journeys.report);
  assert.equal(provenance.journeyEvidence.sha256, sha256(auditReport));
  assert.deepEqual(provenance.journeyEvidence, JSON.parse(standaloneAudit.out).provenance.journeyEvidence);
  assert.equal(controls.audit.reviewedCatalog.candidate.visualManifest.sha256, ref(archiveManifest));
  assert.equal(first.rerunHandoff.context.savedReview.sha256, provenance.review.sha256);
  assert.ok(first.report.path);
  for (const [path, invalid] of [
    [`${archive}/${manifestPath}`, currentManifest],
    [`${archive}/${manifestPath}`, `${archiveManifest}\n`],
    [manifestPath, archiveManifest],
    [manifestPath, `${currentManifest}\n`],
    [reportPath, oldReport],
  ]) {
    const valid = read(path);
    put(path, invalid);
    try {
      const response = await get(auditPath);
      assert.equal(response.status, 400);
      assert.match((await response.json()).error, /does not match (the candidate binding|its manifest)/);
    } finally {
      put(path, valid);
    }
  }
  const presentReport = read(reportPath);
  unlinkSync(join(root, reportPath));
  try {
    const missing = await get(auditPath);
    assert.equal(missing.status, 400, 'a previous successful check cannot cover missing evidence');
    assert.equal((await missing.json()).auditRefresh, undefined);
  } finally {
    put(reportPath, presentReport);
  }
  assert.equal((await audit()).audit.canonicalHash, first.audit.canonicalHash);
  assert.deepEqual(listFiles(root), before);
  assert.ok(!listFiles(root).includes(reviewRerunMarkerPath(ctx.reviewPath)), 'loading or refreshing Audit does not start a rerun');

  put(archivedReviewPath, `${archivedBytes}\n`);
  try {
    for (const [path, message] of [
      ['/api/review-evidence/draft', /Archived UI-pattern review does not match/],
      [auditPath, /Archived UI-pattern review changed since opening Evidence/],
    ]) {
      const response = await get(path);
      assert.equal(response.status, 400);
      assert.match((await response.json()).error, message);
    }
  } finally { put(archivedReviewPath, archivedBytes); }
  const edit = state.patterns.review;
  const patternId = savedCandidate.patterns[0].id;
  edit.decisions[patternId] = { status: 'candidate', rationale: 'Separate writable intent.', allowedContexts: [] };
  const saved = await session.post('/api/patterns/save', { review: edit });
  const savedPayload = await saved.json();
  assert.equal(saved.status, 200, savedPayload.error);
  assert.equal(savedPayload.saved.revision, firstWritable.revision + 1);
  assert.equal(read(archivedReviewPath), archivedBytes);
  const stale = await session.post('/api/patterns/save', { review: edit });
  assert.equal(stale.status, 400);
  assert.match((await stale.json()).error, /revision changed/);
  await session.close();
  session = null;
  const liveBytes = read(reviewPath);
  const livePreview = read(previewPath);
  const candidateBytes = read(candidatePath);
  async function refuses(error) {
    const result = await invoke(...launch);
    assert.equal(result.code, 2, result.err);
    assert.match(result.err, error);
    assert.doesNotMatch(result.out, /Open http:/);
  }
  unlinkSync(join(root, archivedReviewPath));
  await refuses(/Selected UI-pattern review .* unavailable/);
  put(archivedReviewPath, archivedBytes);
  put(candidatePath, `${candidateBytes}\n`);
  await refuses(/exact project, saved pattern catalog, and archived pack/);
  put(candidatePath, candidateBytes);
  put(reviewPath, `${archivedBytes}\n`);
  put(previewPath, serializeUiPatternArtifact(createUiPatternCatalog(savedCandidate, savedReview)));
  await refuses(/exact project, saved pattern catalog, and archived pack/);
  put(reviewPath, liveBytes);
  put(previewPath, livePreview);
  session = await open();
  assert.deepEqual((await (await get('/api/state')).json()).patterns.review, savedPayload.patterns.review);
  assert.equal((await (await get('/api/review-evidence/draft')).json()).bindingHash, evidencePayload.bindingHash);
  assert.equal((await audit()).audit.canonicalHash, first.audit.canonicalHash);
  const standaloneAfter = await invoke('patterns', 'evidence-review', ...evidence, '--format', 'json');
  assert.equal(standaloneAfter.code, 2, 'standalone commands still require the selected review to match the archive');
  assert.match(standaloneAfter.err, /does not bind the exact saved review bytes/);
});

test('staged rerun rejects bypasses, partial outputs, substitutes and owner changes', async () => {
  const { root, cli, read, write, draftUpdate, stage, marker, review } = stagedRerunFixture();
  assert.equal((await cli('rerun-start')).code, 0);
  const initial = read(marker);
  const refused = async (command, error, args) => {
    const result = await cli(command, args);
    assert.equal(result.code, 2, result.err);
    assert.match(result.err, error);
    assert.equal(read(marker), initial);
  };
  await refused('rerun-complete', /verified assessment stage/, []);
  const scopedFlags = ['--rerun-stage', stage, '--ui-pattern-bundle', 'fixture-bundle',
    '--ui-pattern-review', 'prior-review.json', '--ui-pattern-prior-pack-root', 'prior-pack',
    '--ui-pattern-evidence-draft', 'submitted.json', '--ui-pattern-replacement-proposal', 'proposal.json',
    '--ui-pattern-replacement-policy', 'policy.json', '--context-envelope', 'context.json',
    '--journey-report', 'journeys.json'];
  await refused('rerun-complete', /all three interface reports/, scopedFlags);
  await refused('audit', /all three interface reports/, [...scopedFlags, '--interface-evidence', 'browser.json']);
  await refused('rerun-complete', /requires the prospective JSON check or scoped pattern audit/,
    ['--rerun-stage', stage, '--ui-pattern-supplemental-proof', 'unbound-proof.json']);
  await refused('rerun-complete', /verified assessment stage|receipt.*missing/,
    [...scopedFlags, '--interface-evidence', 'browser.json', '--interface-evidence', 'agentic.json', '--interface-evidence', 'api.json']);
  await refused('rerun-complete', /receipt.*missing/);
  await refused('rerun-start', /different assessment staging/, ['--rerun-stage', 'ux-guard/different']);
  await refused('rerun-start', /separate from frozen authority/, ['--rerun-stage', 'ux-guard']);
  draftUpdate();
  const generated = await cli('refresh');
  assert.equal(generated.code, 0, generated.err);
  const stageInfo = JSON.parse(generated.out);
  for (const artifact of [stageInfo.candidate.path, stageInfo.inactivePreview.path, stageInfo.receiptPath]) {
    const original = read(artifact);
    write(artifact, `${original}\n`);
    await refused('rerun-complete', /differs from the exact CLI-generated output/);
    write(artifact, original);
  }
  unlinkSync(join(root, stageInfo.receiptPath));
  await refused('audit', /receipt.*missing/);
  assert.equal((await cli('refresh')).out, generated.out);
  const markerEdit = JSON.parse(initial);
  const alternativePreview = 'ux-guard/alternative.preview.yml';
  write(alternativePreview, read(markerEdit.started.inactivePreview.path));
  markerEdit.started.inactivePreview.path = alternativePreview;
  markerEdit.canonicalHash = '';
  markerEdit.canonicalHash = `sha256:${sha256(markerEdit)}`;
  write(marker, `${JSON.stringify(markerEdit, null, 2)}\n`);
  const handEdited = await cli('audit', ['--rerun-stage', stage, '--preview', alternativePreview]);
  assert.equal(handEdited.code, 2);
  assert.match(handEdited.err, /marker run identity does not match/);
  write(marker, initial);
  const before = read(review);
  write(review, `${before}\n`);
  await refused('rerun-complete', /byte-exact starting authority/);
  await refused('rerun-start', /already binds this saved review/);
  write(review, before);
  const authority = context(root);
  saveReview(authority, authority.review);
  await refused('rerun-complete', /byte-exact starting authority/);
  assert.equal(JSON.parse(read(review)).revision, 2);
  const latest = read(review);
  const newMarkerPath = 'ux-guard/next-rerun.json';
  await refused('rerun-start', /already contains.*select a fresh stage/,
    ['--rerun-stage', stage, '--rerun-marker', newMarkerPath]);
  const newStage = ['--rerun-stage', 'ux-guard/next-rerun', '--rerun-marker', newMarkerPath];
  const newStart = await cli('rerun-start', newStage);
  assert.equal(newStart.code, 0, newStart.err);
  assert.equal(JSON.parse(newStart.out).marker.started.savedReview.revision, 2);
  const newMarker = read(newMarkerPath);
  write(review, before);
  const rollback = await cli('rerun-start', ['--rerun-stage', 'ux-guard/rollback', '--rerun-marker', newMarkerPath]);
  assert.equal(rollback.code, 2);
  assert.match(rollback.err, /rolled-back saved review revision/);
  assert.equal(read(marker), initial);
  assert.equal(read(newMarkerPath), newMarker);
  write(review, latest);
});

test('a stale finding permits a fresh handoff and marker but cannot be audited or completed', async (t) => {
  const policy = observationPolicy();
  const reportPath = 'test-results/journeys.json';
  const report = createJourneyReport([measurement('standard', { finding: true })], {
    catalog: ['create-record'], policy, run: runFor(policy, ['successful']),
  });
  assert.deepEqual(report.findings.map(({ ruleId }) => ruleId), ['create-record.required-inputs']);
  const root = reviewRepo({
    withConfig: false,
    catalog: `${CATALOG}    requirements:\n      - "${REQUIREMENT}"\n`,
    git: true,
    extra: {
      '.uxguard.json': config({ journeys: { policy: 'ux/journey-policy.json', report: reportPath } }),
      'ux/journey-policy.json': policy,
      'ux/patterns-baseline.json': { version: 1, controlValues: {},
        debt: Object.fromEntries(['inline-style', 'hard-coded-color', 'px-literal',
          'raw-button', 'icon-library'].map((key) => [key, {}])) },
      [reportPath]: report,
    },
  });
  const ctx = prepared(root);
  saveReview(ctx, freshReview(ctx));
  const { candidate, review, preview, draft: draftPath } = DEFAULT_REVIEW_PATHS;
  const oldMarker = reviewRerunMarkerPath(review);
  const freshMarker = 'ux-guard/revision-2.audit-rerun.json';
  const oldStage = 'ux-guard/older';
  const newStage = 'ux-guard/newer';
  const selection = ['--base', 'HEAD', '--candidate', candidate, '--review', review, '--preview', preview];
  const cli = (sub, ...options) => run(['--root', root, 'review', sub, ...selection, '--format', 'json', ...options]);
  const read = path => readFileSync(join(root, path), 'utf8');
  const started = await cli('rerun-start', '--rerun-stage', oldStage);
  assert.equal(started.code, 0, started.err);
  const oldBytes = read(oldMarker);
  saveReview(ctx, { ...ctx.review,
    existing: { 'create-record': { action: 'revise', fields: { requirements: ['Explain which workspace details apply.'] } } },
  });
  const savedBytes = read(review);
  const previewBytes = read(preview);

  const output = capture();
  let serve;
  const address = new Promise((resolve, reject) => {
    const write = output.io.out.write;
    output.io.out.write = (text) => {
      write(text);
      const link = /Open (http:\/\/127\.0\.0\.1:\d+)\/#token=([a-f0-9]{64})/.exec(output.out);
      if (link) resolve(link);
    };
    serve = main(['--root', root, 'review', ...selection, '--no-open'], output.io);
    serve.then(code => reject(new Error(`Review exited ${code}: ${output.err}`)), reject);
  });
  const [, origin, token] = await address;
  const get = path => fetch(`${origin}${path}`, { headers: { 'x-ux-guard-token': token } });
  t.after(async () => {
    await fetch(`${origin}/api/close`, { method: 'POST',
      headers: { 'x-ux-guard-token': token, 'content-type': 'application/json' }, body: '{}' });
    await serve;
  });
  const state = await (await get('/api/state')).json();
  assert.equal(state.rerunHandoff.context.savedReview.revision, 2);
  assert.equal(state.rerunHandoff.context.savedReview.sha256, sha256(savedBytes));
  assert.match(state.auditRefresh.reason, /selected in-progress rerun belongs to saved revision 1/);
  assert.equal(state.rerunHandoffError, null);
  const refusedAudit = await get('/api/audit');
  const auditReply = await refusedAudit.json();
  assert.equal(refusedAudit.status, 400, JSON.stringify(auditReply.audit?.assessment?.evidence ?? auditReply.error));
  assert.match(auditReply.error, /required-inputs does not match an owner requirement/);
  const refusedStart = await cli('rerun-start', '--rerun-stage', newStage);
  assert.equal(refusedStart.code, 2);
  assert.match(refusedStart.err, /fresh --rerun-marker and --rerun-stage/);

  const fresh = ['--rerun-marker', freshMarker, '--rerun-stage', newStage];
  const start = await cli('rerun-start', ...fresh);
  assert.equal(start.code, 0, start.err);
  const markerBytes = read(freshMarker);
  const refresh = await cli('refresh', ...fresh, '--draft', draftPath);
  assert.equal(refresh.code, 0, refresh.err);
  const complete = await cli('rerun-complete', ...fresh);
  assert.equal(complete.code, 2);
  assert.match(complete.err, /required-inputs does not match an owner requirement/);
  assert.deepEqual([read(oldMarker), read(freshMarker), read(review), read(preview)],
    [oldBytes, markerBytes, savedBytes, previewBytes]);

  writeFileSync(join(root, preview), `${previewBytes}# inconsistent preview\n`);
  const invalid = await (await get('/api/state')).json();
  assert.equal(invalid.rerunHandoff, null);
  assert.match(invalid.rerunHandoffError, /does not exactly match the saved review/);
  const invalidStart = await cli('rerun-start', '--rerun-marker', 'ux-guard/no-write.json', '--rerun-stage', 'ux-guard/invalid');
  assert.equal(invalidStart.code, 2);
  assert.match(invalidStart.err, /does not exactly match the saved review/);
  assert.ok(!listFiles(root).includes('ux-guard/no-write.json'));
});

test('review audit separates local outcomes, score readiness, trust, and incompatible journey evidence', async () => {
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
          targets: 'ux/journey-targets.json',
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
  const interfaceEvidence = createInterfaceEvidenceReport({
    interfaceId: 'agentic',
    producer: {
      name: 'test-agentic-producer',
      version: '1',
      command: 'node test-agentic-producer.mjs',
    },
    repository: { commit: null, dirty: true },
    useCases: [
      {
        useCaseId: 'review-dashboard',
        mapping: {
          status: 'candidate',
          source: 'ux/candidates/review-dashboard.json',
          rationale: 'Executable candidate mapping for this test.',
        },
        delivery: {
          status: 'delivered',
          rationale: 'The producer exercised the agentic capability.',
          evidence: ['test-agentic-producer.mjs'],
        },
        journeys: [
          {
            journeyId: 'review',
            variantId: 'mcp',
            status: 'successful',
            metrics: { steps: 1, toolCalls: 1 },
            assertions: [
              {
                assertionId: 'outcome',
                status: 'pass',
                dimension: 'clarity',
                summary: 'The dashboard result was returned.',
                evidence: ['tool:review_dashboard'],
              },
            ],
          },
        ],
      },
    ],
  });
  writeFileSync(
    join(root, 'test-results/agentic.json'),
    serializeInterfaceEvidenceReport(interfaceEvidence),
  );
  const command = [
    '--root',
    root,
    '--base',
    'HEAD',
    '--journey-report',
    'test-results/ux-guard/journeys.json',
    '--interface-evidence',
    'test-results/agentic.json',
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
  const agentic = compatibleAudit.assessment.useCaseAudit.approvedReview[0]
    .interfaces.find(({ interfaceId }) => interfaceId === 'agentic');
  assert.equal(agentic.status, 'passed');
  assert.equal(agentic.statusLabel, 'Passed (local evidence)');
  assert.equal(agentic.details.delivery.status, 'delivered');
  assert.equal(agentic.details.binding.status, 'observed');
  assert.equal(agentic.details.execution.status, 'successful');
  assert.equal(agentic.evidence, 'successful');
  assert.equal(agentic.trustStatus, 'candidate-untrusted');
  assert.equal(agentic.trustLabel, 'Local audit run');
  assert.equal(agentic.enforceabilityStatus, 'not-eligible-local-evidence');
  assert.equal(agentic.score, null);
  assert.equal(agentic.scoreStatus, 'pending-target-review');
  assert.equal(agentic.scoreReadiness.status, 'target-values-required');
  assert.ok(
    agentic.scoreReadiness.targetProposal.candidates.some(
      ({ metric, value, observedValue }) =>
        metric === 'steps' && value === null && observedValue === 1,
    ),
  );

  const targets = ownerTargets(policy, {
    metrics: [
      {
        journeyRef: 'journey.review-dashboard.agentic.mcp',
        metric: 'steps',
        operator: 'at-most',
        value: 1,
      },
    ],
  });
  writeFileSync(
    join(root, 'ux/journey-targets.json'),
    `${JSON.stringify(targets, null, 2)}\n`,
  );
  const scored = await run(command);
  assert.equal(scored.code, 0, scored.err);
  const scoredAudit = JSON.parse(scored.out);
  const scoredRow = scoredAudit.assessment.useCaseAudit.approvedReview[0];
  const scoredAgentic = scoredRow
    .interfaces.find(({ interfaceId }) => interfaceId === 'agentic');
  assert.equal(scoredAgentic.statusLabel, 'Passed (local evidence)');
  assert.equal(scoredAgentic.score, 100);
  assert.equal(scoredAgentic.scoreStatus, 'scored');
  assert.equal(scoredAgentic.scoreBreakdown.aggregation, 'minimum');
  assert.equal(
    scoredAgentic.scoreBreakdown.basis.provenance.type,
    'working-tree-reviewed-targets',
  );
  assert.equal(
    scoredAgentic.scoreBreakdown.basis.provenance.path,
    'ux/journey-targets.json',
  );
  assert.equal(
    scoredAgentic.scoreBreakdown.evidence.label,
    'Local audit run',
  );
  assert.equal(
    scoredAgentic.scoreBreakdown.evidence.path,
    'test-results/agentic.json',
  );

  interfaceEvidence.useCases[0].journeys[0].status = 'failed';
  interfaceEvidence.useCases[0].journeys[0].assertions[0].status = 'finding';
  interfaceEvidence.useCases[0].journeys[0].assertions[0].summary =
    'The executed dashboard request returned the wrong product result.';
  interfaceEvidence.canonicalHash = interfaceEvidenceHash(interfaceEvidence);
  writeFileSync(
    join(root, 'test-results/agentic.json'),
    serializeInterfaceEvidenceReport(interfaceEvidence),
  );
  const failed = await run(command);
  assert.equal(failed.code, 0, failed.err);
  const failedAudit = JSON.parse(failed.out);
  const failedAgentic = failedAudit.assessment.useCaseAudit.approvedReview[0]
    .interfaces.find(({ interfaceId }) => interfaceId === 'agentic');
  assert.equal(failedAgentic.status, 'failed');
  assert.equal(failedAgentic.statusLabel, 'Failed (local evidence)');
  assert.equal(failedAgentic.trustStatus, 'candidate-untrusted');
  assert.equal(failedAgentic.score, 0);
  assert.equal(failedAgentic.scoreLabel, 'Local score 0');
  assert.equal(
    failedAgentic.scoreReadiness.status,
    'failed-outcome-scored',
  );
  assert.match(
    failedAgentic.statusReason,
    /Product behavior failure observed by an executed assertion/,
  );
  assert.match(
    failedAgentic.scoreReason,
    /required outcome failed/,
  );

  interfaceEvidence.useCases[0].journeys[0].status = 'unexecutable';
  interfaceEvidence.useCases[0].journeys[0].assertions[0].summary =
    'The required execution evidence could not be collected.';
  interfaceEvidence.canonicalHash = interfaceEvidenceHash(interfaceEvidence);
  writeFileSync(
    join(root, 'test-results/agentic.json'),
    serializeInterfaceEvidenceReport(interfaceEvidence),
  );
  const incomplete = await run(command);
  assert.equal(incomplete.code, 0, incomplete.err);
  const incompleteAudit = JSON.parse(incomplete.out);
  const incompleteAgentic =
    incompleteAudit.assessment.useCaseAudit.approvedReview[0].interfaces.find(
      ({ interfaceId }) => interfaceId === 'agentic',
    );
  assert.equal(incompleteAgentic.status, 'not-auditable');
  assert.equal(incompleteAgentic.statusLabel, 'Evidence needed');
  assert.equal(incompleteAgentic.score, null);
  assert.match(incompleteAgentic.statusReason, /^Evidence incomplete:/);

  interfaceEvidence.useCases[0].journeys[0].status = 'successful';
  interfaceEvidence.useCases[0].journeys[0].assertions[0].status = 'pass';
  interfaceEvidence.useCases[0].journeys[0].assertions[0].summary =
    'The dashboard result was returned.';
  interfaceEvidence.canonicalHash = interfaceEvidenceHash(interfaceEvidence);
  writeFileSync(
    join(root, 'test-results/agentic.json'),
    serializeInterfaceEvidenceReport(interfaceEvidence),
  );

  report.run.tool.version = '0.5.0';
  writeFileSync(
    join(root, 'test-results/ux-guard/journeys.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  const result = await run(command);
  assert.equal(result.code, 0, result.err);
  const audit = JSON.parse(result.out);
  assert.equal(audit.assessment.status, 'evidence-unavailable');
  assert.equal(audit.assessment.evidence.status, 'incompatible');
  assert.equal(audit.assessment.scoring.status, 'not-scored');
  assert.equal(audit.guard.status, 'block-unknown-evidence');
  assert.equal(audit.guard.recommendedExit, 2);
  assert.ok(
    audit.assessment.useCases.every(({ scoring }) => scoring.score === null),
  );
  assert.ok(
    audit.assessment.useCaseAudit.activeReviewed.every(
      (row) =>
        row.interfaces.find(({ interfaceId }) => interfaceId === 'browser-ui')
          .status === 'evidence-unavailable',
    ),
  );
  assert.ok(
    audit.assessment.useCaseAudit.rows.every(
      (row) =>
        row.interfaces.find(({ interfaceId }) => interfaceId === 'api').status ===
        'unbound',
    ),
  );
  assert.equal(
    audit.assessment.useCaseAudit.activeReviewed[0].interfaces.find(
      ({ interfaceId }) => interfaceId === 'agentic',
    ).status,
    'unbound',
  );
  assert.equal(
    audit.assessment.useCaseAudit.approvedReview[0].interfaces.find(
      ({ interfaceId }) => interfaceId === 'agentic',
    ).status,
    'passed',
  );
  assert.match(
    audit.summary.evidence.reason,
    /uses ux-guard@0\.5\.0; this evaluator requires ux-guard@/,
  );
});

test('approved saved-review intent can use reviewed journey coverage before catalog activation', async () => {
  const policy = createJourneyPolicy([
    {
      useCaseId: 'review-dashboard',
      journeyId: 'standard',
      variant: 'canonical',
      intent: {
        summary: 'Review the dashboard.',
        steps: ['Open the dashboard.', 'Review its current state.'],
        success: 'The current state is visible.',
      },
      approval: { status: 'owner-approved', approvedBy: 'product-owner' },
      automation: {
        status: 'bound',
        source: 'e2e/review-dashboard.spec.ts',
      },
      measurements: { explicit: [], elapsed: null },
    },
  ]);
  const recorder = createJourneyRecorder({
    useCaseId: 'review-dashboard',
    journeyId: 'standard',
  });
  recorder.beginStep('open-dashboard');
  recorder.endStep();
  const journey = recorder.finish();
  const report = createJourneyReport([journey], {
    catalog: ['review-dashboard'],
    policy,
    run: runFor(policy, ['successful']),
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
  const result = await run([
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
  ]);
  assert.equal(result.code, 0, result.err);
  const audit = JSON.parse(result.out);
  const approved = audit.assessment.useCases.find(
    ({ id }) => id === 'review-dashboard',
  );
  assert.equal(approved.catalogState, 'approved-review-intent');
  assert.equal(approved.evidence.status, 'measured');
  assert.equal(approved.quality.status, 'acceptable');
  assert.doesNotMatch(approved.quality.reason, /No reviewed journey coverage/);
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

test('prepare and activate run end to end without a second approval or enforcement change', async () => {
  const root = reviewRepo({ extra: { 'ux/patterns-baseline.json': { version: 1, findings: [] } } });
  const protectedFiles = ['.uxguard.json', 'ux/patterns-baseline.json'];
  const snapshot = () => protectedFiles.map((path) => readFileSync(join(root, path), 'utf8'));
  const before = snapshot();

  const prepare = await run(['--root', root, 'review', 'prepare']);
  assert.equal(prepare.code, 0, prepare.err);
  assert.match(prepare.out, /Stamped ux-guard\/use-case-candidate\.json/);
  assert.match(prepare.out, /2 complete proposals, 1 incomplete draft/);
  assert.match(prepare.out, /archive-record: Goal, Customer Outcomes/);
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
  const refreshedDraft = draft();
  refreshedDraft.proposals = refreshedDraft.proposals.map((proposal) =>
    proposal.id === 'archive-record'
      ? {
          ...proposal,
          rationale:
            'Archive is a distinct lifecycle task for records no longer in active use.',
          assessmentNotes: [
            'The current archive control is reached from the record list.',
          ],
        }
      : proposal,
  );
  writeFileSync(
    join(root, DEFAULT_REVIEW_PATHS.draft),
    `${JSON.stringify(refreshedDraft, null, 2)}\n`,
  );
  const refresh = await run([
    '--root',
    root,
    '--format',
    'json',
    'review',
    'refresh',
  ]);
  assert.equal(refresh.code, 0, refresh.err);
  const refreshResult = JSON.parse(refresh.out);
  assert.equal(refreshResult.command, 'review refresh');
  assert.equal(refreshResult.review.revision, 1);
  assert.deepEqual(refreshResult.safety, {
    ownerDecisionsPreserved: true,
    reviewRevisionIncremented: false,
    catalogActivated: false,
    enforcementChanged: false,
    filesWritten: [
      DEFAULT_REVIEW_PATHS.candidate,
      DEFAULT_REVIEW_PATHS.review,
      DEFAULT_REVIEW_PATHS.preview,
    ],
  });
  const catalogBefore = readFileSync(join(root, 'ux/use-cases.yml'), 'utf8');
  const status = JSON.parse((await run(['--root', root, 'review', '--format', 'json'])).out);
  assert.equal(status.status, 'ready-for-activation');

  const noHash = await run(['--root', root, 'review', 'activate']);
  assert.equal(noHash.code, 2);
  assert.match(noHash.err, /--replace-catalog-sha256/);
  assert.equal(readFileSync(join(root, 'ux/use-cases.yml'), 'utf8'), catalogBefore);

  const activated = await run([
    '--root',
    root,
    '--format',
    'json',
    'review',
    'activate',
    '--replace-catalog-sha256',
    status.catalog.activeSha256,
  ]);
  assert.equal(activated.code, 0, activated.err);
  const record = JSON.parse(activated.out);
  assert.equal(record.kind, 'ux-guard-use-case-activation');
  assert.equal(record.authority.kind, 'saved-use-case-review');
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
    [['patterns', 'attach-visuals', '--ui-pattern-popup-purpose', 'field-help:unbound'], /requires \(field-help\|utility\)/],
    [['review', '--ui-pattern-popup-purpose', `field-help:one@${'a'.repeat(64)}`], /only valid for a staged patterns attach-visuals/],
    [['review', '--ui-pattern-command', 'bad-target'], /requires <observation-id>@<manifest-sha256>/],
    [['review', '--format', 'json', '--ui-pattern-command', `observation-one@${'a'.repeat(64)}`], /only valid with the interactive review app/],
    [['check', '--port', '0'], /--port is only valid with review/],
    [['check', '--session-file', 'session.json'], /--session-file is only valid with review/],
    [['check', '--watch'], /--watch is only valid with review/],
    [['check', '--no-open'], /--no-open is only valid with review/],
    [['report', '--review', 'x.json'], /--review is only valid with review/],
    [['review', 'prepare', '--base', 'HEAD'], /audit evidence options are only valid/],
    [['review', '--journey-report', 'report.json'], /require --base/],
    [['review', '--format', 'markdown'], /not valid with review/],
    [['review', 'activate', '--port', '0'], /--port is not valid with review activate/],
    [['review', 'activate', '--session-file', 'session.json'], /--session-file is not valid with review activate/],
    [['review', 'activate', '--watch'], /--watch is not valid with review activate/],
    [['review', 'prepare', '--catalog', 'x.yml'], /--catalog is not valid with review prepare/],
    [['review', '--catalog', 'x.yml'], /--catalog is not valid with review/],
    [['review', 'prepare', '--reviewer', 'someone'], /approval options are not valid with review prepare/],
    [['review', '--format', 'json', '--no-open'], /--no-open is not valid with review --format json/],
    [['review', '--format', 'json', '--session-file', 'session.json'], /--session-file is not valid with review --format json/],
    [['review', '--format', 'json', '--watch'], /--watch is not valid with review --format json/],
    [['review', '--watch', '--no-open'], /--watch requires --session-file/],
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

test('review help and documentation describe authoritative approval and activation with the exact agent prompts', async () => {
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
  assert.match(
    result.out,
    /usage: ux-guard review \[prepare\|refresh\|stage-definition\|export\|audit\|rerun-start\|rerun-complete\|activate\]/,
  );
  assert.match(result.out, /review rerun-start\s+write an advisory in-progress marker/);
  assert.match(result.out, /requirements: omit to keep, list of text to replace,\s+\[\] to clear; approval remains in Review/);
  assert.match(result.out, /review rerun-complete\s+validate preservation and audit inputs/);
  assert.match(result.out, /bound to 127\.0\.0\.1/);
  assert.match(result.out, /--watch\s+source-development mode/);
  assert.match(result.out, /never activates catalog policy,\s+baselines, targets, waivers, or enforcement/);
  const general = await run(['--help']);
  assert.match(general.out, /review\s+review proposed use cases in a local app/);
});
