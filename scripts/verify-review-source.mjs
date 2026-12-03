#!/usr/bin/env node
import { verifyReviewSourceHandoff } from '../lib/review-verification.mjs';

const options = {
  sessionFile: null,
  route: '',
  requiredText: [],
  expectedRationale: null,
  expectedAssessmentNotes: [],
  expectedExistingCount: null,
  expectedProposalCount: null,
  expectedUseCaseTotal: null,
  expectedExistingUseCases: [],
  expectedUseCaseSearches: [],
  requirePatterns: false,
  requireAudit: false,
  requireRerunHandoff: false,
  chromePath: null,
};

for (let index = 2; index < process.argv.length; index += 1) {
  const arg = process.argv[index];
  const value = () => {
    const next = process.argv[index + 1];
    if (next === undefined || next.startsWith('--')) {
      throw new Error(`${arg} needs a value`);
    }
    index += 1;
    return next;
  };
  const count = () => {
    const parsed = Number(value());
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      throw new Error(`${arg} needs a non-negative integer`);
    }
    return parsed;
  };
  const pair = (label) => {
    const raw = value();
    const separator = raw.indexOf('=');
    if (separator <= 0 || separator === raw.length - 1) {
      throw new Error(`${arg} needs ${label} in key=value form`);
    }
    return [raw.slice(0, separator), raw.slice(separator + 1)];
  };
  if (arg === '--session-file') options.sessionFile = value();
  else if (arg === '--route') options.route = value();
  else if (arg === '--expect-text') options.requiredText.push(value());
  else if (arg === '--expect-rationale') options.expectedRationale = value();
  else if (arg === '--expect-assessment-note') {
    options.expectedAssessmentNotes.push(value());
  }
  else if (arg === '--expect-existing-count') {
    options.expectedExistingCount = count();
  }
  else if (arg === '--expect-proposal-count') {
    options.expectedProposalCount = count();
  }
  else if (arg === '--expect-use-case-total') {
    options.expectedUseCaseTotal = count();
  }
  else if (arg === '--expect-existing-use-case') {
    const [id, title] = pair('an id and title');
    options.expectedExistingUseCases.push({ id, title });
  }
  else if (arg === '--expect-use-case-search') {
    const [query, id] = pair('a query and use-case id');
    options.expectedUseCaseSearches.push({ query, id });
  }
  else if (arg === '--require-patterns') options.requirePatterns = true;
  else if (arg === '--require-audit') options.requireAudit = true;
  else if (arg === '--require-rerun-handoff') {
    options.requireRerunHandoff = true;
  }
  else if (arg === '--chrome') options.chromePath = value();
  else {
    throw new Error(`unknown option ${arg}`);
  }
}

try {
  const result = await verifyReviewSourceHandoff(options);
  process.stdout.write(
    [
      'ux-guard review source verified',
      `  Expected ${result.expectedFingerprint}`,
      `  Served   ${result.servedFingerprint}`,
      `  Process  ${result.processId} (${result.mode})`,
      `  Chrome   cold profile, ${result.browser.horizontalOverflow ? 'overflow detected' : 'no horizontal overflow'}`,
      ...(result.browser.useCaseMaster
        ? [
            `  Use cases ${result.browser.useCaseMaster.existingTitles.length} existing + ${result.browser.useCaseMaster.proposalTitles.length} proposals/additions visibly rendered`,
          ]
        : []),
      `  Open     ${result.url}`,
      '',
    ].join('\n'),
  );
} catch (error) {
  process.stderr.write(`ux-guard review source verification failed: ${error.message}\n`);
  process.exitCode = 1;
}
