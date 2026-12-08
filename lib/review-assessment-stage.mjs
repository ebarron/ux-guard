import { resolveRepositoryPath } from './config.mjs';
import { previewText, ReviewError } from './review.mjs';
import {
  readReviewRerunStageAnchor,
  reviewAssessmentStagePaths,
  reviewOwnerIntentHash,
} from './review-rerun.mjs';
import {
  evaluateReview,
  planReviewRefresh,
  readRepositoryFile,
  writeNewFile,
} from './review-store.mjs';
import { canonicalJson, canonicalize, sha256 } from './run-contract.mjs';

function required(root, path, label) {
  const file = readRepositoryFile(root, path, label);
  if (!file) throw new ReviewError(`${label} ${path} is missing`);
  return file;
}

function freezeAuthority(context, trust) {
  const { root, candidatePath, reviewPath, previewPath, review } = context;
  const candidate = required(root, candidatePath, 'starting candidate');
  const owner = required(root, reviewPath, 'starting saved review');
  const preview = required(root, previewPath, 'starting inactive preview');
  if (candidate.sha256 !== context.candidateSha256 || owner.sha256 !== context.reviewSha256 ||
      preview.text !== previewText(evaluateReview(context))) {
    throw new ReviewError('frozen assessment requires the exact saved review, candidate and inactive preview');
  }
  return {
    rawReview: JSON.parse(owner.text),
    authority: {
      savedReview: { path: reviewPath, sha256: owner.sha256, revision: review.revision,
        ownerIntentHash: reviewOwnerIntentHash(review) },
      candidate: { path: candidatePath, sha256: candidate.sha256 },
      inactivePreview: { path: previewPath, sha256: preview.sha256 },
      trustedBase: { ref: trust.ref, commit: trust.commit },
    },
  };
}

function planAssessmentStage({ context, trust, markerPath, stage, draftPath, inProgress }) {
  const { root } = context;
  const paths = reviewAssessmentStagePaths(stage);
  const { authority, rawReview } = freezeAuthority(context, trust);
  const anchor = readReviewRerunStageAnchor({ root, authority, markerPath, stage, inProgress });
  const draft = required(root, draftPath, 'assessment draft');
  if (resolveRepositoryPath(root, draftPath, 'assessment draft')
    .startsWith(`${resolveRepositoryPath(root, stage, 'assessment stage')}/`)) {
    throw new ReviewError('assessment draft must be outside the generated stage');
  }
  const plan = planReviewRefresh(context, draftPath, paths.candidate);
  const ownerFields = ({ candidate, ...owner }) => canonicalJson(owner);
  if (ownerFields(rawReview) !== ownerFields(JSON.parse(plan.reviewText))) {
    throw new ReviewError('assessment refresh would change serialized owner fields');
  }
  if (plan.state.summary.blockingIssues || previewText(plan.state) !== plan.preview) {
    throw new ReviewError('assessment refresh did not produce an exact inactive preview for the saved owner intent');
  }
  const receipt = {
    kind: 'ux-guard-rerun-assessment-refresh',
    version: 1,
    stage,
    runId: anchor.marker.run.id,
    authority,
    draft: { path: draftPath, sha256: draft.sha256 },
    candidate: { path: paths.candidate, sha256: plan.candidateSha256 },
    inactivePreview: { path: paths.preview, sha256: sha256(plan.preview) },
    derivedReviewSha256: plan.reviewSha256,
  };
  const files = [
    [paths.candidate, plan.candidateText],
    [paths.preview, plan.preview],
    [paths.receipt, `${JSON.stringify(canonicalize(receipt), null, 2)}\n`],
  ];
  // The disk authority and marker must still agree after the plan was built.
  const rechecked = freezeAuthority(context, trust);
  if (canonicalJson(rechecked.authority) !== canonicalJson(authority) ||
      required(root, draftPath, 'assessment draft').sha256 !== draft.sha256 ||
      readReviewRerunStageAnchor({ root, authority, markerPath, stage, inProgress }).sha256 !== anchor.sha256) {
    throw new ReviewError('assessment source or rerun marker changed during refresh');
  }
  return { receipt, receiptPath: paths.receipt, files, plan };
}

function checkExact(root, files) {
  return files.map(([path, text]) => {
    const actual = readRepositoryFile(root, path, 'staged assessment file');
    if (actual && actual.text !== text) {
      throw new ReviewError(`staged assessment ${path} differs from the exact CLI-generated output`);
    }
    return { path, text, present: Boolean(actual) };
  });
}

export function writeReviewAssessmentStage(options) {
  const { root } = options.context;
  const result = planAssessmentStage({ ...options, inProgress: true });
  const checked = checkExact(root, result.files);
  if (checked.at(-1).present && checked.some(({ present }) => !present)) {
    throw new ReviewError('staged assessment has a receipt but is incomplete');
  }
  // The receipt is written last. Partial output is not consumable; an exact
  // retry may finish it with exclusive writes, never replacing any file.
  for (const { path, text, present } of checked) {
    if (!present) {
      if (path === result.receiptPath) {
        const latest = planAssessmentStage({ ...options, inProgress: true });
        if (canonicalJson(latest.receipt) !== canonicalJson(result.receipt)) {
          throw new ReviewError('assessment inputs changed before the receipt could be recorded');
        }
      }
      writeNewFile(root, path, text, 'staged assessment file');
    }
  }
  return result;
}

export function loadReviewAssessmentStage(options) {
  const { root } = options.context;
  const path = reviewAssessmentStagePaths(options.stage).receipt;
  let declared;
  try {
    declared = JSON.parse(required(root, path, 'staged assessment receipt').text);
  } catch (error) {
    throw new ReviewError(`cannot read staged assessment receipt: ${error.message}`);
  }
  if (typeof declared?.draft?.path !== 'string') {
    throw new ReviewError('staged assessment receipt does not identify a draft');
  }
  const result = planAssessmentStage({ ...options, draftPath: declared.draft.path });
  for (const { path, present } of checkExact(root, result.files)) {
    if (!present) throw new ReviewError(`staged assessment is incomplete: ${path} is missing`);
  }
  return result;
}
