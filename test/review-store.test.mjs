import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PREVIEW_MARKER } from '../lib/review.mjs';
import {
  DEFAULT_REVIEW_PATHS,
  activateReview,
  evaluateReview,
  prepareCandidate,
  readRepositoryFile,
  refreshCandidate,
  refreshContext,
  saveReview,
} from '../lib/review-store.mjs';
import { sha256 } from '../lib/run-contract.mjs';
import { tempRepo } from './helpers.mjs';
import { commitAll, context, draft, freshReview, listFiles, prepared, reviewRepo } from './review-helpers.mjs';

function decided(ctx) {
  return {
    ...freshReview(ctx),
    revision: ctx.review.revision,
    proposals: {
      'review-dashboard': { action: 'approve' },
      'archive-record': { action: 'reject', note: 'Archive is being removed.' },
      'export-records': { action: 'approve' },
    },
    mappings: {
      'workflow:archive': { disposition: 'excluded', useCaseIds: [], rationale: 'Archive is being removed.' },
      'workflow:bulk-import': { disposition: 'excluded', useCaseIds: [], rationale: 'Not offered in this product.' },
    },
  };
}

test('large runtime-backed UI-pattern artifacts retain a bounded dedicated read limit', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ux-guard-large-pattern-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = 'pattern.json';
  writeFileSync(join(root, path), Buffer.alloc(17 * 1024 * 1024, 0x20));

  assert.throws(
    () => readRepositoryFile(root, path, 'generic candidate'),
    /larger than 16 MiB/,
  );
  assert.equal(
    readRepositoryFile(root, path, 'UI-pattern candidate').text.length,
    17 * 1024 * 1024,
  );
});

test('prepare stamps repository identity and input hashes without overwriting', () => {
  const root = reviewRepo({ git: true });
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const result = prepareCandidate(root, {
    draftPath: DEFAULT_REVIEW_PATHS.draft,
    candidatePath: DEFAULT_REVIEW_PATHS.candidate,
  });
  const candidate = JSON.parse(readFileSync(join(root, DEFAULT_REVIEW_PATHS.candidate), 'utf8'));
  assert.equal(candidate.kind, 'ux-guard-use-case-candidate');
  assert.equal(candidate.source.commit, head);
  assert.deepEqual(candidate.source.repository.rootCommits, [head]);
  assert.deepEqual(
    candidate.source.inputs.map(({ path }) => path),
    ['src/Debug.tsx', 'src/Records.tsx', 'src/nav.tsx'],
  );
  assert.equal(
    candidate.source.inputs.find(({ path }) => path === 'src/nav.tsx').sha256,
    sha256(readFileSync(join(root, 'src/nav.tsx'), 'utf8')),
  );
  assert.equal(result.inputs, 3);
  assert.deepEqual(result.notAssessed, []);
  assert.deepEqual(result.completeProposals, ['review-dashboard', 'export-records']);
  assert.deepEqual(result.incompleteDrafts, [
    {
      id: 'archive-record',
      missing: ['goal', 'success'],
      missingLabels: ['Goal', 'Customer Outcomes'],
    },
  ]);
  assert.equal(result.allDefinitionsIncomplete, false);
  assert.deepEqual(
    candidate.proposals.map(({ id, definitionStatus }) => ({ id, definitionStatus })),
    [
      { id: 'review-dashboard', definitionStatus: 'proposal' },
      { id: 'archive-record', definitionStatus: 'draft' },
      { id: 'export-records', definitionStatus: 'proposal' },
    ],
  );
  assert.deepEqual(
    candidate.questions.find(({ useCaseId }) => useCaseId === 'archive-record'),
    {
      id: 'archive-record-definition',
      question: 'What evidence-supported Goal and Customer Outcomes should complete “Archive a record”?',
      impact: 'Until answered, archive-record remains an incomplete draft and cannot be approved as proposed.',
      useCaseId: 'archive-record',
      missingFields: ['goal', 'success'],
    },
  );

  const original = readFileSync(join(root, DEFAULT_REVIEW_PATHS.candidate), 'utf8');
  assert.throws(
    () => prepareCandidate(root, { draftPath: DEFAULT_REVIEW_PATHS.draft, candidatePath: DEFAULT_REVIEW_PATHS.candidate }),
    /already exists; refusing to overwrite/,
  );
  assert.equal(readFileSync(join(root, DEFAULT_REVIEW_PATHS.candidate), 'utf8'), original);
  assert.deepEqual(readdirSync(join(root, 'ux-guard')).filter((name) => name.endsWith('.tmp')), []);
});

test('prepare rejects forged identity, missing or escaping inputs, and policy destinations', () => {
  const forged = reviewRepo({ draftValue: { ...draft(), source: { ...draft().source, inputs: [] } } });
  assert.throws(
    () => prepareCandidate(forged, { draftPath: DEFAULT_REVIEW_PATHS.draft, candidatePath: DEFAULT_REVIEW_PATHS.candidate }),
    /computed by ux-guard review prepare/,
  );

  const missing = reviewRepo();
  writeFileSync(
    join(missing, DEFAULT_REVIEW_PATHS.draft),
    JSON.stringify({ ...draft(), workflows: [{ ...draft().workflows[0], sources: ['src/Gone.tsx'] }] }),
  );
  assert.throws(
    () => prepareCandidate(missing, { draftPath: DEFAULT_REVIEW_PATHS.draft, candidatePath: DEFAULT_REVIEW_PATHS.candidate }),
    /src\/Gone\.tsx does not exist/,
  );

  const escaping = reviewRepo();
  const outside = tempRepo({ 'secret.tsx': 'export const secret = 1;\n' });
  symlinkSync(outside, join(escaping, 'linked'));
  writeFileSync(
    join(escaping, DEFAULT_REVIEW_PATHS.draft),
    JSON.stringify({ ...draft(), workflows: [{ ...draft().workflows[0], sources: ['linked/secret.tsx'] }] }),
  );
  assert.throws(
    () => prepareCandidate(escaping, { draftPath: DEFAULT_REVIEW_PATHS.draft, candidatePath: DEFAULT_REVIEW_PATHS.candidate }),
    /symbolic link/,
  );

  const root = reviewRepo();
  for (const candidatePath of ['ux/use-cases.yml', '.uxguard.json', 'ux/patterns-baseline.json']) {
    assert.throws(
      () => prepareCandidate(root, { draftPath: DEFAULT_REVIEW_PATHS.draft, candidatePath }),
      /active policy path|cannot be \.uxguard\.json/,
    );
  }
  assert.deepEqual(listFiles(root).filter((path) => path.startsWith('ux-guard/')), [DEFAULT_REVIEW_PATHS.draft]);
});

test('stale candidates are detected from changed inputs and from a different repository', () => {
  const root = reviewRepo({ git: true });
  const ctx = prepared(root);
  assert.equal(ctx.identity.status, 'current');

  writeFileSync(join(root, 'README.md'), 'unrelated change\n');
  commitAll(root, 'unrelated');
  assert.equal(refreshContext(ctx).identity.status, 'moved');

  writeFileSync(join(root, 'src/Records.tsx'), 'export const Records = () => null;\n');
  const stale = refreshContext(ctx).identity;
  assert.equal(stale.status, 'stale');
  assert.deepEqual(stale.reasons, ['src/Records.tsx changed after the assessment.']);
  assert.ok(evaluateReview(ctx).issues.some(({ message }) => /Candidate is stale/.test(message)));

  rmSync(join(root, 'src/Debug.tsx'));
  assert.ok(refreshContext(ctx).identity.reasons.includes('src/Debug.tsx no longer exists.'));

  const other = mkdtempSync(join(tmpdir(), 'ux-guard-other-'));
  const copy = join(other, 'repo');
  cpSync(prepared(reviewRepo({ git: true })).root, copy, { recursive: true, filter: (path) => !path.includes('.git') });
  commitAll(copy, 'a different history');
  const foreign = context(copy).identity;
  assert.equal(foreign.status, 'stale');
  assert.ok(foreign.reasons.includes('it was assessed in a different repository.'));
});

test('saves are atomic, revisioned, and refuse concurrent or foreign overwrites', () => {
  const root = reviewRepo();
  const ctx = prepared(root);
  const before = listFiles(root);
  const first = saveReview(ctx, decided(ctx));
  assert.equal(first.revision, 1);
  assert.deepEqual(
    listFiles(root).filter((path) => !before.includes(path)),
    [DEFAULT_REVIEW_PATHS.preview, DEFAULT_REVIEW_PATHS.review],
  );
  const saved = JSON.parse(readFileSync(join(root, DEFAULT_REVIEW_PATHS.review), 'utf8'));
  assert.deepEqual(saved.approval, { status: 'unapproved', activatesCatalog: false });
  assert.equal(saved.revision, 1);
  assert.ok(readFileSync(join(root, DEFAULT_REVIEW_PATHS.preview), 'utf8').startsWith(`${PREVIEW_MARKER}\n`));

  assert.throws(() => saveReview(ctx, { ...decided(ctx), revision: 0 }), /not the loaded revision 1/);
  const resumed = context(root);
  assert.equal(resumed.review.revision, 1);
  assert.deepEqual(resumed.review.proposals, saved.proposals);

  writeFileSync(join(root, DEFAULT_REVIEW_PATHS.review), `${JSON.stringify({ ...saved, revision: 7 }, null, 2)}\n`);
  assert.throws(() => saveReview(ctx, { ...decided(ctx), revision: 1 }), /changed after it was loaded/);
  assert.equal(JSON.parse(readFileSync(join(root, DEFAULT_REVIEW_PATHS.review), 'utf8')).revision, 7);

  const foreign = reviewRepo();
  const foreignContext = prepared(foreign);
  writeFileSync(join(foreign, DEFAULT_REVIEW_PATHS.preview), 'hand-written notes\n');
  assert.throws(() => saveReview(foreignContext, decided(foreignContext)), /not a generated ux-guard preview/);
  assert.equal(readFileSync(join(foreign, DEFAULT_REVIEW_PATHS.preview), 'utf8'), 'hand-written notes\n');
  for (const directory of [root, foreign]) {
    assert.deepEqual(readdirSync(join(directory, 'ux-guard')).filter((name) => name.endsWith('.tmp')), []);
  }
});

test('review artifact paths cannot target active policy, escape the repository, or follow symbolic links', () => {
  const root = reviewRepo();
  prepared(root);
  for (const [paths, pattern] of [
    [{ reviewPath: 'ux/use-cases.yml' }, /active policy path/],
    [{ previewPath: '.uxguard.json' }, /active policy path/],
    [{ previewPath: 'src/nav.tsx' }, /active policy path/],
    [{ reviewPath: '../review.json' }, /stay within the repository/],
    [{ reviewPath: DEFAULT_REVIEW_PATHS.candidate }, /must all be different/],
  ]) {
    assert.throws(() => context(root, paths), pattern);
  }
  const outside = tempRepo({});
  symlinkSync(outside, join(root, 'linked'));
  const ctx = context(root, { reviewPath: 'linked/review.json' });
  assert.throws(() => saveReview(ctx, decided(ctx)), /not a symbolic link/);
  assert.deepEqual(readdirSync(outside), []);
});

test('a review recorded against another candidate is refused instead of silently reapplied', () => {
  const root = reviewRepo();
  const ctx = prepared(root);
  saveReview(ctx, decided(ctx));
  rmSync(join(root, DEFAULT_REVIEW_PATHS.candidate));
  writeFileSync(join(root, DEFAULT_REVIEW_PATHS.draft), JSON.stringify({ ...draft(), questions: [] }));
  prepareCandidate(root, { draftPath: DEFAULT_REVIEW_PATHS.draft, candidatePath: DEFAULT_REVIEW_PATHS.candidate });
  assert.throws(() => context(root), /recorded against a different candidate/);
  assert.equal(context(root, { reviewPath: 'ux-guard/second-review.json' }).review.revision, 0);
});

test('refresh updates undecided assessment content while preserving saved owner decisions and revision', () => {
  const root = reviewRepo();
  const ctx = prepared(root);
  saveReview(ctx, {
    ...freshReview(ctx),
    proposals: {
      'review-dashboard': { action: 'approve' },
      'export-records': {
        action: 'revise',
        fields: {
          rationale:
            'Portable export is a distinct completion task for analysts.',
          requirements: ['The exported record reflects the selected scope.'],
          gaps: ['The fixture has no download implementation evidence.'],
        },
      },
    },
    added: [
      {
        id: 'legacy-owner-addition',
        origin: 'added',
        title: 'Legacy owner addition',
        persona: 'Operator',
        tier: 'primary',
        effect: 'change',
        goal: 'Preserve an owner-authored use case.',
        success: 'The exact saved definition remains authoritative.',
      },
    ],
    existing: {
      'create-record': {
        action: 'revise',
        fields: {
          goal: 'Create a complete record from reviewed owner intent.',
        },
        note: 'Preserve this stable-ID revision through refresh.',
      },
    },
    reconciliations: [
      {
        sourceId: 'old-create-record',
        sourceOrigin: 'added',
        targetId: 'create-record',
        disposition: 'revise-existing',
        rationale:
          'The owner-added definition overlaps the active record-creation definition.',
        source: {
          id: 'old-create-record',
          title: 'Create a record',
          persona: 'Operator',
          tier: 'primary',
          effect: 'create',
          goal: 'Create a complete record from reviewed owner intent.',
          success: 'The record appears.',
          starts: [{ nav_id: 'records', route: '/records' }],
        },
      },
    ],
  });
  const saved = JSON.parse(
    readFileSync(join(root, DEFAULT_REVIEW_PATHS.review), 'utf8'),
  );
  const decisionText = JSON.stringify(saved.proposals['export-records']);
  const addedText = JSON.stringify(saved.added[0]);
  const existingText = JSON.stringify(saved.existing);
  const reconciliationsText = JSON.stringify(saved.reconciliations);
  const updated = draft();
  updated.proposals = updated.proposals.map((proposal) => {
    if (proposal.id === 'review-dashboard') {
      return {
        ...proposal,
        goal: 'A generated replacement that must not overwrite approved intent.',
      };
    }
    if (proposal.id === 'archive-record') {
      return {
        ...proposal,
        rationale:
          'Archiving is a distinct record-lifecycle task for operators.',
        starts: [{ nav_id: 'records', route: '/records' }],
        assessmentNotes: [
          'The current archive control is reached from the record list.',
        ],
      };
    }
    if (proposal.id === 'export-records') {
      return {
        ...proposal,
        rationale:
          'Export supports reporting outside the interactive record list.',
      };
    }
    return proposal;
  });
  writeFileSync(
    join(root, DEFAULT_REVIEW_PATHS.draft),
    `${JSON.stringify(updated, null, 2)}\n`,
  );

  const result = refreshCandidate(root, {
    draftPath: DEFAULT_REVIEW_PATHS.draft,
    candidatePath: DEFAULT_REVIEW_PATHS.candidate,
    reviewPath: DEFAULT_REVIEW_PATHS.review,
    previewPath: DEFAULT_REVIEW_PATHS.preview,
  });
  const refreshedReview = JSON.parse(
    readFileSync(join(root, DEFAULT_REVIEW_PATHS.review), 'utf8'),
  );
  const refreshedCandidate = JSON.parse(
    readFileSync(join(root, DEFAULT_REVIEW_PATHS.candidate), 'utf8'),
  );

  assert.equal(refreshedReview.revision, saved.revision);
  assert.equal(
    JSON.stringify(refreshedReview.proposals['export-records']),
    decisionText,
    'the serialized owner decision object is unchanged',
  );
  assert.equal(
    JSON.stringify(refreshedReview.added[0]),
    addedText,
    'legacy owner-added approval remains byte-for-byte identical and gains no implicit decision field',
  );
  assert.equal(
    JSON.stringify(refreshedReview.existing),
    existingText,
    'the stable-ID active-definition revision is unchanged',
  );
  assert.equal(
    JSON.stringify(refreshedReview.reconciliations),
    reconciliationsText,
    'the traceable semantic reconciliation is unchanged',
  );
  assert.equal(
    refreshedCandidate.proposals.find(
      ({ id }) => id === 'review-dashboard',
    ).goal,
    'See current activity at a glance.',
    'approved base intent is not regenerated',
  );
  assert.equal(
    refreshedCandidate.proposals.find(({ id }) => id === 'archive-record')
      .rationale,
    'Archiving is a distinct record-lifecycle task for operators.',
  );
  assert.deepEqual(
    refreshedCandidate.proposals.find(({ id }) => id === 'archive-record')
      .assessmentNotes,
    ['The current archive control is reached from the record list.'],
  );
  assert.equal(
    result.state.useCases.find(({ id }) => id === 'export-records').effective
      .rationale,
    'Portable export is a distinct completion task for analysts.',
    'owner-authored revised intent remains effective',
  );
  assert.equal(
    result.state.useCases.find(({ id }) => id === 'create-record')
      .action,
    'revise-existing',
  );
  assert.equal(
    result.state.useCases.find(({ id }) => id === 'create-record')
      .semanticStatus,
    'needs-reconciliation',
    'a newly detected mismatch is visible without discarding the saved revision',
  );
  assert.equal(
    result.state.semantic.reconciliations[0].status,
    'resolved',
  );
  assert.equal(
    result.state.useCases.find(({ id }) => id === 'archive-record')
      .semanticStatus,
    'needs-reconciliation',
    'refresh surfaces newly detected overlap without changing saved decisions',
  );
  assert.ok(
    result.state.semantic.overlaps.some(
      ({ sourceId, targetId, resolution }) =>
        sourceId === 'archive-record' &&
        targetId === 'create-record' &&
        resolution === 'unresolved',
    ),
  );
  assert.deepEqual(result.preservedDecisionIds, [
    'export-records',
    'review-dashboard',
  ]);
  assert.equal(
    refreshedReview.candidate.sha256,
    result.candidateSha256,
    'the review points at the exact refreshed candidate bytes',
  );

  const guarded = reviewRepo();
  const guardedContext = prepared(guarded);
  saveReview(guardedContext, {
    ...freshReview(guardedContext),
    proposals: { 'review-dashboard': { action: 'approve' } },
  });
  const removal = draft();
  removal.proposals = removal.proposals.filter(
    ({ id }) => id !== 'review-dashboard',
  );
  removal.surfaces = removal.surfaces.map((surface) =>
    surface.id === 'dashboard'
      ? {
          ...surface,
          classification: {
            disposition: 'excluded',
            useCaseIds: [],
            rationale: 'Removed only to exercise the refresh guard.',
          },
        }
      : surface,
  );
  writeFileSync(
    join(guarded, DEFAULT_REVIEW_PATHS.draft),
    `${JSON.stringify(removal, null, 2)}\n`,
  );
  const candidateBefore = readFileSync(
    join(guarded, DEFAULT_REVIEW_PATHS.candidate),
    'utf8',
  );
  const reviewBefore = readFileSync(
    join(guarded, DEFAULT_REVIEW_PATHS.review),
    'utf8',
  );
  assert.throws(
    () =>
      refreshCandidate(guarded, {
        draftPath: DEFAULT_REVIEW_PATHS.draft,
        candidatePath: DEFAULT_REVIEW_PATHS.candidate,
        reviewPath: DEFAULT_REVIEW_PATHS.review,
        previewPath: DEFAULT_REVIEW_PATHS.preview,
      }),
    /removed reviewed proposal review-dashboard/,
  );
  assert.equal(
    readFileSync(join(guarded, DEFAULT_REVIEW_PATHS.candidate), 'utf8'),
    candidateBefore,
  );
  assert.equal(
    readFileSync(join(guarded, DEFAULT_REVIEW_PATHS.review), 'utf8'),
    reviewBefore,
  );
});

test('activation requires a saved, current, conflict-free review with an exact preview', () => {
  const root = reviewRepo({ git: true });
  const unsaved = prepared(root);
  assert.throws(() => activateReview(unsaved), /has not been saved/);

  const pending = prepared(reviewRepo({ git: true }));
  assert.throws(
    () => saveReview(pending, { ...freshReview(pending), proposals: { 'archive-record': { action: 'approve' } } }),
    /incomplete draft and cannot be approved as proposed; complete Goal, Customer Outcomes/,
  );
  assert.equal(pending.reviewSha256, null);

  saveReview(unsaved, decided(unsaved));
  writeFileSync(join(root, DEFAULT_REVIEW_PATHS.preview), `${PREVIEW_MARKER}\nedited by hand\n`);
  assert.throws(() => activateReview(context(root)), /does not match the saved review/);

  const ctx = context(root);
  saveReview(ctx, { ...ctx.review });
  writeFileSync(join(root, 'src/Records.tsx'), 'export const Records = () => null;\n');
  assert.throws(() => activateReview(context(root)), /candidate is stale/);
  assert.equal(readFileSync(join(root, 'ux/use-cases.yml'), 'utf8').includes('review-dashboard'), false);
});

test('activation replaces an existing catalog only with its exact current hash and changes nothing else', () => {
  const root = reviewRepo({ git: true });
  const ctx = prepared(root);
  saveReview(ctx, decided(ctx));
  const protectedFiles = ['.uxguard.json', 'src/nav.tsx', DEFAULT_REVIEW_PATHS.candidate, DEFAULT_REVIEW_PATHS.review];
  const snapshot = Object.fromEntries(protectedFiles.map((path) => [path, readFileSync(join(root, path), 'utf8')]));
  const current = sha256(readFileSync(join(root, 'ux/use-cases.yml'), 'utf8'));

  assert.throws(() => activateReview(context(root)), new RegExp(`--replace-catalog-sha256 ${current}`));
  assert.throws(() => activateReview(context(root), { replaceSha256: 'f'.repeat(64) }), /changed after it was loaded/);
  assert.throws(() => activateReview(context(root), { catalogPath: 'ux/other.yml', replaceSha256: current }), /differs from active policy/);

  const expected = evaluateReview(context(root)).catalog.text;
  const record = activateReview(context(root), { replaceSha256: current });
  assert.equal(readFileSync(join(root, 'ux/use-cases.yml'), 'utf8'), expected);
  assert.equal(record.status, 'activated');
  assert.equal(record.catalog.previousSha256, current);
  assert.equal(record.catalog.inventory, 'partial');
  assert.deepEqual(record.authority, {
    kind: 'saved-use-case-review',
    approvedDefinitions: 2,
  });
  assert.deepEqual(record.unchanged, { configuration: true, baselines: true, targets: true, waivers: true, enforcement: true });
  for (const path of protectedFiles) assert.equal(readFileSync(join(root, path), 'utf8'), snapshot[path]);

  const fresh = reviewRepo({ withConfig: false, catalog: null });
  const freshContext = prepared(fresh);
  saveReview(freshContext, decided(freshContext));
  assert.throws(() => activateReview(context(fresh)), /Maps to unknown use case create-record/);
  const remapped = context(fresh);
  saveReview(remapped, {
    ...remapped.review,
    mappings: {
      ...remapped.review.mappings,
      'surface:records': { disposition: 'use-case', useCaseIds: ['export-records'], rationale: '' },
    },
  });
  assert.throws(() => activateReview(context(fresh)), /pass --catalog <path>/);
  const created = activateReview(context(fresh), { catalogPath: 'ux/use-cases.yml' });
  assert.equal(created.catalog.previousSha256, null);
  assert.equal(created.status, 'activated');
  assert.equal(listFiles(fresh).includes('.uxguard.json'), false);
});
