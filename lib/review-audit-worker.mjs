import { parentPort, workerData } from 'node:worker_threads';
import { evaluateSavedReviewAudit } from './cli.mjs';
import { ReviewError } from './review.mjs';
import { reviewTiming } from './review-timing.mjs';
import { ConfigError } from './yaml.mjs';

const timing = reviewTiming();
try {
  const { options, evidenceStage } = workerData;
  const audit = evaluateSavedReviewAudit(options, evidenceStage, undefined, timing);
  parentPort.postMessage({ audit, phases: timing.entries() });
} catch (error) {
  parentPort.postMessage({
    error: {
      expected: error instanceof ConfigError || error instanceof ReviewError,
      message: error.message,
    },
  });
}
