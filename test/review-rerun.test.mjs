import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  completeReviewRerun,
  evaluateReviewRerunMarker,
  parseReviewRerunMarker,
  reviewRerunMarkerPath,
  startReviewRerun,
} from '../lib/review-rerun.mjs';
import {
  DEFAULT_REVIEW_PATHS,
  saveReview,
} from '../lib/review-store.mjs';
import { reviewAuditFixture } from './review-audit-helpers.mjs';
import {
  freshReview,
  prepared,
  reviewRepo,
} from './review-helpers.mjs';

function setup(t) {
  const ctx = prepared(reviewRepo());
  t.after(() => rmSync(ctx.root, { recursive: true, force: true }));
  saveReview(ctx, {
    ...freshReview(ctx),
    proposals: { 'review-dashboard': { action: 'approve' } },
  });
  return {
    ctx,
    markerPath: reviewRerunMarkerPath(ctx.reviewPath),
    audit: reviewAuditFixture(ctx),
  };
}

test('rerun marker finalizes an exact completed-with-gaps audit and validates every bound input', (t) => {
  const { ctx, markerPath, audit } = setup(t);
  const started = startReviewRerun({
    root: ctx.root,
    markerPath,
    audit,
    review: ctx.review,
    now: () => '2026-12-03T12:00:00.000Z',
  });
  assert.equal(started.status, 'in-progress');
  assert.deepEqual(started.safety, {
    advisoryOnly: true,
    activatesCatalog: false,
    changesPolicy: false,
    changesEnforcement: false,
  });

  const completed = completeReviewRerun({
    root: ctx.root,
    markerPath,
    audit,
    review: ctx.review,
    now: () => '2026-12-03T12:01:00.000Z',
  });
  assert.equal(completed.status, 'completed-with-gaps');
  assert.ok(completed.completion.gaps.missingMappings.length > 0);
  assert.ok(completed.completion.gaps.unscoredInterfaces.length > 0);
  assert.equal(
    completed.completion.savedReview.sha256,
    ctx.reviewSha256,
  );
  assert.equal(
    completed.completion.audit.canonicalHash,
    audit.canonicalHash,
  );
  assert.deepEqual(
    completed.completion.inputs.journeyEvidence,
    audit.provenance.journeyEvidence,
  );
  assert.deepEqual(
    parseReviewRerunMarker(
      readFileSync(join(ctx.root, markerPath), 'utf8'),
    ),
    completed,
  );

  const status = evaluateReviewRerunMarker({
    root: ctx.root,
    markerPath,
    audit,
  });
  assert.equal(status.status, 'current');
  assert.equal(status.completion, 'completed-with-gaps');
  assert.ok(status.gapCount > 0);
});

test('rerun marker rejects stale revision, same-revision hash drift, and evidence drift', (t) => {
  const { ctx, markerPath, audit } = setup(t);
  startReviewRerun({
    root: ctx.root,
    markerPath,
    audit,
    review: ctx.review,
  });
  completeReviewRerun({
    root: ctx.root,
    markerPath,
    audit,
    review: ctx.review,
  });

  const staleRevision = structuredClone(audit);
  staleRevision.provenance.review.revision += 1;
  assert.match(
    evaluateReviewRerunMarker({
      root: ctx.root,
      markerPath,
      audit: staleRevision,
    }).reason,
    /records saved revision 1, not current revision 2/,
  );

  const changedHash = structuredClone(audit);
  changedHash.provenance.review.sha256 = 'e'.repeat(64);
  assert.match(
    evaluateReviewRerunMarker({
      root: ctx.root,
      markerPath,
      audit: changedHash,
    }).reason,
    /review hash does not match/,
  );

  const changedEvidence = structuredClone(audit);
  changedEvidence.provenance.journeyEvidence.sha256 = 'f'.repeat(64);
  assert.match(
    evaluateReviewRerunMarker({
      root: ctx.root,
      markerPath,
      audit: changedEvidence,
    }).reason,
    /inputs binding does not match/,
  );
});

test('infrastructure failure cannot finalize and leaves the marker in progress', (t) => {
  const { ctx, markerPath, audit } = setup(t);
  startReviewRerun({
    root: ctx.root,
    markerPath,
    audit,
    review: ctx.review,
  });
  const changedSavedReview = structuredClone(audit);
  changedSavedReview.provenance.review.sha256 = 'd'.repeat(64);
  assert.throws(
    () =>
      completeReviewRerun({
        root: ctx.root,
        markerPath,
        audit: changedSavedReview,
        review: ctx.review,
      }),
    /saved review content changed after rerun-start/,
  );
  const failed = structuredClone(audit);
  failed.assessment.useCaseAudit.rows[0].interfaces[0].details.execution.status =
    'infrastructure-error';
  assert.throws(
    () =>
      completeReviewRerun({
        root: ctx.root,
        markerPath,
        audit: failed,
        review: ctx.review,
      }),
    /rerun is incomplete.*infrastructure-error/,
  );
  const marker = parseReviewRerunMarker(
    readFileSync(join(ctx.root, markerPath), 'utf8'),
  );
  assert.equal(marker.status, 'in-progress');
  assert.equal(
    evaluateReviewRerunMarker({
      root: ctx.root,
      markerPath,
      audit,
    }).status,
    'required',
  );
});

test('pattern context coverage and manifest provenance bind completion and unsupported collection blocks it', (t) => {
  const { ctx, markerPath, audit } = setup(t);
  const withPatterns = structuredClone(audit);
  withPatterns.controls.audit.reviewedCatalog = {
    candidate: {
      canonicalHash: `sha256:${'a'.repeat(64)}`,
      visualManifest: {
        path: 'evidence/patterns.json',
        sha256: `sha256:${'b'.repeat(64)}`,
      },
      contextCoverage: {
        version: 1,
        journeys: [
          {
            useCaseId: 'review-dashboard',
            journeyId: 'default',
            variantId: 'default',
            status: 'observed-empty',
          },
        ],
      },
    },
  };
  startReviewRerun({
    root: ctx.root,
    markerPath,
    audit: withPatterns,
    review: ctx.review,
  });
  completeReviewRerun({
    root: ctx.root,
    markerPath,
    audit: withPatterns,
    review: ctx.review,
  });

  const staleManifest = structuredClone(withPatterns);
  staleManifest.controls.audit.reviewedCatalog.candidate.visualManifest.sha256 =
    `sha256:${'c'.repeat(64)}`;
  assert.match(
    evaluateReviewRerunMarker({
      root: ctx.root,
      markerPath,
      audit: staleManifest,
    }).reason,
    /inputs binding does not match/,
  );

  const unsupported = structuredClone(withPatterns);
  unsupported.controls.audit.reviewedCatalog.candidate.contextCoverage
    .journeys[0].status = 'collector-unsupported';
  const secondPath = 'ux/review/unsupported.audit-rerun.json';
  startReviewRerun({
    root: ctx.root,
    markerPath: secondPath,
    audit: unsupported,
    review: ctx.review,
  });
  assert.throws(
    () =>
      completeReviewRerun({
        root: ctx.root,
        markerPath: secondPath,
        audit: unsupported,
        review: ctx.review,
      }),
    /pattern collector was unsupported/,
  );
});

test('clean completion becomes current and any new save invalidates it immediately', (t) => {
  const { ctx, markerPath, audit } = setup(t);
  const clean = structuredClone(audit);
  clean.review.subjects = clean.review.subjects.map((subject) => ({
    ...subject,
    status: subject.status === 'excluded' ? 'excluded' : 'mapped',
  }));
  clean.assessment.useCaseAudit.pendingDefinitions = [];
  clean.catalogs.preview.unboundUseCases = [];
  clean.catalogs.preview.omitted = [];
  for (const row of clean.assessment.useCaseAudit.rows) {
    for (const lane of row.interfaces) {
      lane.status = 'passed';
      lane.evidence = 'successful';
      lane.score = 100;
      lane.scoreStatus = 'scored';
      lane.details.execution.status = 'successful';
    }
  }
  for (const result of clean.controls.audit.compliance.results) {
    result.compliance = 'compliant';
  }
  startReviewRerun({
    root: ctx.root,
    markerPath,
    audit: clean,
    review: ctx.review,
  });
  const completed = completeReviewRerun({
    root: ctx.root,
    markerPath,
    audit: clean,
    review: ctx.review,
  });
  assert.equal(completed.status, 'completed');
  assert.equal(
    evaluateReviewRerunMarker({
      root: ctx.root,
      markerPath,
      audit: clean,
    }).completion,
    'completed',
  );

  saveReview(ctx, {
    ...ctx.review,
    proposals: {
      ...ctx.review.proposals,
      'export-records': { action: 'approve' },
    },
  });
  const afterSave = reviewAuditFixture(ctx);
  const status = evaluateReviewRerunMarker({
    root: ctx.root,
    markerPath,
    audit: afterSave,
  });
  assert.equal(status.status, 'required');
  assert.match(status.reason, /records saved revision 1, not current revision 2/);
  assert.equal(
    JSON.parse(
      readFileSync(
        join(ctx.root, DEFAULT_REVIEW_PATHS.review),
        'utf8',
      ),
    ).revision,
    2,
  );
});
