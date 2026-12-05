import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import {
  emptyUiPatternReview,
  evaluateUiPatternReview,
  finalizeUiPatternReview,
  prepareUiPatternReviewDraft,
  createUiPatternCatalog,
  parseUiPatternCandidate,
  parseUiPatternReview,
  serializeUiPatternArtifact,
} from './ui-patterns.mjs';
import {
  readRepositoryFile,
  replaceFile,
  writeNewFile,
} from './review-store.mjs';
import { ReviewError } from './review.mjs';
import { sha256 } from './run-contract.mjs';
import { resolveExistingRepositoryPath } from './config.mjs';

export const DEFAULT_UI_PATTERN_PATHS = Object.freeze({
  candidate: 'ux-guard/ui-pattern-candidate.json',
  review: 'ux-guard/ui-pattern-review.json',
  preview: 'ux-guard/ui-pattern-catalog.preview.json',
});

export function loadUiPatternReviewContext(
  root,
  paths = DEFAULT_UI_PATTERN_PATHS,
) {
  const candidateFile = readRepositoryFile(
    root,
    paths.candidate,
    `UI-pattern candidate ${paths.candidate}`,
  );
  if (!candidateFile) {
    return {
      status: 'no-candidate',
      root,
      paths: structuredClone(paths),
    };
  }
  const candidate = parseUiPatternCandidate(candidateFile.text);
  const reviewFile = readRepositoryFile(
    root,
    paths.review,
    `UI-pattern review ${paths.review}`,
  );
  const review = reviewFile
    ? parseUiPatternReview(reviewFile.text, candidate)
    : emptyUiPatternReview(paths.candidate, candidate.canonicalHash);
  const context = {
    status: 'ready',
    root,
    paths: structuredClone(paths),
    candidate,
    candidateSha256: candidateFile.sha256,
    review,
    reviewSha256: reviewFile?.sha256 ?? null,
    previewSha256: null,
  };
  refreshUiPatternContext(context);
  return context;
}

export function refreshUiPatternContext(context) {
  if (context.status !== 'ready') return context;
  const candidateFile = readRepositoryFile(
    context.root,
    context.paths.candidate,
    `UI-pattern candidate ${context.paths.candidate}`,
  );
  if (!candidateFile || candidateFile.sha256 !== context.candidateSha256) {
    throw new ReviewError(
      `${context.paths.candidate} changed after the UI-pattern review opened; restart before saving`,
    );
  }
  const reviewFile = readRepositoryFile(
    context.root,
    context.paths.review,
    `UI-pattern review ${context.paths.review}`,
  );
  if (
    (context.reviewSha256 === null && reviewFile) ||
    (context.reviewSha256 !== null &&
      reviewFile?.sha256 !== context.reviewSha256)
  ) {
    throw new ReviewError(
      `${context.paths.review} changed after the UI-pattern review opened; reload before saving`,
    );
  }
  context.previewSha256 =
    readRepositoryFile(
      context.root,
      context.paths.preview,
      `UI-pattern preview ${context.paths.preview}`,
    )?.sha256 ?? null;
  return context;
}

export function evaluateUiPatternContext(context, draft = context.review) {
  if (context.status !== 'ready') {
    return {
      available: false,
      reason:
        `Generate ${context.paths.candidate} from the configured pattern scan to review UI patterns.`,
    };
  }
  const review = normalizeDraft(context, draft);
  const evaluation = evaluateUiPatternReview(context.candidate, review);
  const catalog = createUiPatternCatalog(context.candidate, review);
  return {
    available: true,
    paths: structuredClone(context.paths),
    candidate: context.candidate,
    review,
    saved: context.reviewSha256 !== null,
    summary: evaluation,
    preview: catalog,
  };
}

export function saveUiPatternReview(context, draft) {
  refreshUiPatternContext(context);
  const parsed = normalizeDraft(context, draft);
  const next = {
    ...parsed,
    candidate: {
      path: context.paths.candidate,
      canonicalHash: context.candidate.canonicalHash,
    },
    revision: context.review.revision + 1,
  };
  const finalized = finalizeUiPatternReview(next, context.candidate);
  const reviewText = serializeUiPatternArtifact(finalized);
  if (context.reviewSha256 === null) {
    writeNewFile(
      context.root,
      context.paths.review,
      reviewText,
      'UI-pattern review',
    );
  } else {
    replaceFile(
      context.root,
      context.paths.review,
      reviewText,
      context.reviewSha256,
      'UI-pattern review',
    );
  }
  const catalog = createUiPatternCatalog(context.candidate, finalized);
  const previewText = serializeUiPatternArtifact(catalog);
  if (context.previewSha256 === null) {
    writeNewFile(
      context.root,
      context.paths.preview,
      previewText,
      'UI-pattern preview',
    );
  } else {
    replaceFile(
      context.root,
      context.paths.preview,
      previewText,
      context.previewSha256,
      'UI-pattern preview',
    );
  }
  context.review = finalized;
  context.reviewSha256 = sha256(reviewText);
  context.previewSha256 = sha256(previewText);
  return evaluateUiPatternContext(context);
}

export function readUiPatternVisualAsset(context, assetId) {
  if (context.status !== 'ready') {
    throw new ReviewError('UI-pattern review is not configured');
  }
  if (
    typeof assetId !== 'string' ||
    !/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/.test(assetId)
  ) {
    throw new ReviewError('UI-pattern visual asset ID is invalid');
  }
  refreshUiPatternContext(context);
  const matches = visualAssets(context)
    .filter(({ asset }) => asset.id === assetId);
  if (matches.length === 0) {
    throw new ReviewError(
      `UI-pattern visual asset ${assetId} is not candidate-declared`,
    );
  }
  const identities = new Set(
    matches.map(({ asset }) =>
      [asset.path, asset.sha256, asset.mediaType].join('\0'),
    ),
  );
  if (identities.size !== 1) {
    throw new ReviewError(
      `UI-pattern visual asset ${assetId} has conflicting candidate declarations`,
    );
  }
  return readVisualAsset(context, matches[0]);
}

export function readUiPatternVisualContent(context, sha256) {
  if (context.status !== 'ready') {
    throw new ReviewError('UI-pattern review is not configured');
  }
  if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new ReviewError('UI-pattern visual content SHA-256 is invalid');
  }
  refreshUiPatternContext(context);
  const matches = visualAssets(context)
    .filter(({ asset }) => asset.sha256 === `sha256:${sha256}`)
    .sort((left, right) => left.asset.id.localeCompare(right.asset.id));
  if (matches.length === 0) {
    throw new ReviewError(
      `UI-pattern visual content sha256:${sha256} is not candidate-declared`,
    );
  }
  const mediaTypes = new Set(matches.map(({ asset }) => asset.mediaType));
  if (mediaTypes.size !== 1) {
    throw new ReviewError(
      `UI-pattern visual content sha256:${sha256} has conflicting media types`,
    );
  }
  return readVisualAsset(context, matches[0]);
}

function visualAssets(context) {
  return [
    ...context.candidate.patterns,
    ...(context.candidate.implementationVariants ?? []),
  ].flatMap((pattern) =>
    (pattern.visualEvidence?.assets ?? [])
      .map((asset) => ({ patternId: pattern.id, asset })),
  );
}

function readVisualAsset(context, { patternId, asset }) {
  const full = resolveExistingRepositoryPath(
    context.root,
    asset.path,
    `UI-pattern visual asset ${asset.id}`,
  );
  const stats = lstatSync(full);
  if (!stats.isFile() || stats.isSymbolicLink()) {
    throw new ReviewError(
      `UI-pattern visual asset ${asset.id} must be a regular file`,
    );
  }
  const bytes = readFileSync(full);
  const digest =
    `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
  if (digest !== asset.sha256) {
    throw new ReviewError(
      `UI-pattern visual asset ${asset.id} does not match its candidate SHA-256`,
    );
  }
  if (!hasImageSignature(bytes, asset.mediaType)) {
    throw new ReviewError(
      `UI-pattern visual asset ${asset.id} is not valid ${asset.mediaType} content`,
    );
  }
  return {
    patternId,
    asset: structuredClone(asset),
    bytes,
  };
}

function hasImageSignature(bytes, mediaType) {
  if (mediaType === 'image/png') {
    return bytes.length >= 24 &&
      bytes.subarray(0, 8).equals(
        Buffer.from('89504e470d0a1a0a', 'hex'),
      );
  }
  if (mediaType === 'image/jpeg') {
    return bytes.length >= 4 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff;
  }
  if (mediaType === 'image/webp') {
    return bytes.length >= 12 &&
      bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
      bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}

function normalizeDraft(context, draft) {
  const review = {
    ...structuredClone(context.review),
    ...structuredClone(draft),
    decisions: structuredClone(draft?.decisions ?? {}),
  };
  if (
    !Object.prototype.hasOwnProperty.call(
      draft ?? {},
      'evidenceReviews',
    )
  ) {
    delete review.evidenceReviews;
  }
  return prepareUiPatternReviewDraft(review, context.candidate);
}
