import { spawn } from 'node:child_process';
import { resolveTrustedRevision } from './config.mjs';
import { writeReviewAssessmentStage } from './review-assessment-stage.mjs';
import { ConfigError } from './yaml.mjs';
import {
  DEFAULT_REVIEW_PATHS,
  activateReview,
  activationCommand,
  evaluateReview,
  loadReviewContext,
  prepareCandidate,
  refreshCandidate,
  stageAuthoredDefinition,
} from './review-store.mjs';
import {
  loadOrCreateReviewSession,
  persistReviewSessionPort,
} from './review-session.mjs';
import { exportSavedUseCases } from './review-docx.mjs';
import { LOOPBACK_HOST, startReviewServer } from './review-server.mjs';
import { reviewTiming } from './review-timing.mjs';
import { readReviewRerunAuthority, reviewRerunMarkerPath } from './review-rerun.mjs';
import { watchReviewSources } from './review-watch.mjs';
import {
  DEFAULT_UI_PATTERN_PATHS,
  loadUiPatternReviewContext,
  uiPatternBundlePaths,
} from './ui-pattern-store.mjs';
import { createUiPatternCatalog, serializeUiPatternArtifact } from './ui-patterns.mjs';
import { sha256 } from './run-contract.mjs';

export const REVIEW_AGENT_PROMPTS = Object.freeze([
  'Help me discover and review the important use cases in this repository. Populate every required definition field that repository evidence supports. Write rationale only as durable product-intent justification: why the use case exists distinctly, its scope boundary, persona value, tier, or effect. Do not restate the Goal or Customer Outcomes, and do not put route visibility, implementation defects, transient diagnostics, or editorial criticism in rationale; preserve those facts in assessmentNotes instead. If a field cannot be supported, mark the item as an incomplete draft, add a focused unresolved question, and never invent a goal. Open ux-guard’s local review experience, explain the proposals and drafts in plain language, and do not activate policy without my explicit approval.',
  'Continue my ux-guard use-case review.',
  'Open the ux-guard review app for this repository.',
  'Help me resolve the remaining unmapped workflows and exclusions. Do not approve or activate anything.',
]);

export const REVIEW_HELP = `usage: ux-guard review [prepare|refresh|stage-definition|export|audit|rerun-start|rerun-complete|activate] [options]

Review proposed use cases in a local app bound to ${LOOPBACK_HOST}. Saving
records authoritative definition approvals; it never activates catalog policy,
baselines, targets, waivers, or enforcement.

commands:
  review                open the local review app (default)
  review --format json  report review status without starting the app
  review prepare        validate an assessment draft and stamp it with
                        repository identity as an unapproved candidate
  review refresh        refresh an existing candidate from its draft while
                        preserving saved owner decisions and approved intent
  review stage-definition --draft <path>
                        stage a single authored use case as pending, without
                        replacing saved decisions or conflicting draft edits
                        requirements: omit to keep, list of text to replace,
                        [] to clear; approval remains in Review
                        --replace-pending-review-sha256 <hash> permits editing
                        an existing pending revision against the exact saved
                        review SHA-256; it cannot replace an approval
  review export --docx <path> [--use-case <id>]
                        export the saved review's approved and active
                        definitions to a new Word document
  review audit          assess approved saved definitions and the exact
                        inactive catalog preview against an explicit trusted base
  review rerun-start    write an advisory in-progress marker before running
                        prompt-driven discovery and evidence collectors
  review rerun-complete validate preservation and audit inputs, then finalize
                        the marker as completed or completed-with-gaps
  review activate       activate definitions approved in the saved review;
                        requires a current, conflict-free exact preview

options:
  --root <dir>          repository root (default: current directory)
  --candidate <path>    candidate (default: ${DEFAULT_REVIEW_PATHS.candidate})
  --review <path>       review decisions (default: ${DEFAULT_REVIEW_PATHS.review})
  --preview <path>      generated preview (default: ${DEFAULT_REVIEW_PATHS.preview})
  --draft <path>        assessment for prepare/refresh (default: ${DEFAULT_REVIEW_PATHS.draft})
                        or a single definition for stage-definition (required)
  --port <number>       loopback port (default: any free port)
  --session-file <path> securely persist the private token and assigned port
                        so controlled restarts reuse the exact same URL
  --watch               source-development mode: restart the exact persistent
                        server when review UI or model source changes; requires
                        --session-file
  --no-open             print the address instead of opening a browser
  --base <ref>          enable the read-only Audit tab against this trusted revision
  --journey-report <path>
                        optional current evidence for the Audit tab
  --interface-evidence <path>
                        repeatable Browser UI, Agentic, or API candidate evidence
  --visual-candidate <path>
                        optional current visual evidence for the Audit tab
  --rerun-marker <path> advisory rerun lifecycle marker (default: derived
                        from the exact review path)
  --rerun-stage <dir>   repository-local assessment stage reserved at rerun-start;
                        use the same path for refresh, audit and rerun-complete
  --ui-pattern-review <path>
                        alternate generated UI-pattern review binding for a
                        read-only candidate session; never changes the saved
                        owner review unless Save is explicitly used
  --ui-pattern-bundle <dir>
                        review an attached candidate and its saved review from
                        a staged bundle; Save writes to the bundle, not defaults
  --ui-pattern-command <observation-id>@<manifest-sha256>
                        repeatable presentation annotation for the exact pack;
                        prefix the ID with chat-reset: or picker-trigger:
                        for verified utility evidence, not recorded activation
  --ui-pattern-history-root <dir>
                        read-only archive of the exact prior UI-pattern pack
                        and review, used to verify stale proof coverage
  --staged-evidence     add an Evidence tab to this configured workspace
                        requires --ui-pattern-review, --ui-pattern-manifest,
                        --ui-pattern-prior-pack-root and --ui-pattern-output-dir;
                        optional --ui-pattern-assessments imports suggestions.
                        With --base, Audit uses the saved pattern catalog and
                        its archived proof, independently of the current draft.
  --format text|json    human-readable or machine-readable output

audit options:
  --base <ref>          required trusted policy/baseline revision
  --journey-report <path>
                        optional repository-local current evidence path
  --interface-evidence <path>
                        repeatable repository-local interface evidence path
  --visual-candidate <path>
                        optional repository-local current visual manifest
  --advisory-pattern-receipt-sha256 <hash>
                        exact staged receipt for non-promotable pattern reporting;
                        requires --context-envelope for each successful journey
  --ui-pattern-review <path> exact saved pattern review (no default fallback)
  --ui-pattern-bundle <dir>
                        staged candidate, rebound review, and inactive preview
                        instead of --ui-pattern-review; also valid for rerun commands
  --ui-pattern-history-root <dir>
                        exact prior pattern evidence pack for retirement verification
  --format json|markdown
                        machine-readable audit or human review document

rerun marker options:
  --base <ref>          required trusted revision
  --rerun-marker <path> optional generated marker path
  --journey-report, --interface-evidence, --visual-candidate
                        exact evidence inputs evaluated by the completed audit
  --ui-pattern-review, --ui-pattern-bundle, --ui-pattern-history-root
                        same pattern selection and verification as review audit
  --format json         required machine-readable command result

activate options:
  --catalog <path>      catalog path when no active policy names one
  --replace-catalog-sha256 <hash>
                        confirm replacing exactly the current catalog
`;

// reviewCommand returns a promise because the default command keeps the local
// server running until the owner closes the review.
export async function reviewCommand(
  options,
  io,
  { openBrowser = openInBrowser, signals = process, audit = null, prepareStagedEvidence = null } = {},
) {
  const [, sub, extra] = options.positional;
  if (extra) throw new ConfigError(`unexpected argument ${extra}`);
  if (options.format === 'markdown') throw new ConfigError('--format markdown is not valid with review; use text or json');
  if (
    options.strict ||
    options.acceptGrowth ||
    options.baseline ||
    options.typescript ||
    options.shards ||
    options.visuals ||
    options.candidateSha
  ) {
    throw new ConfigError('review accepts only review options; run ux-guard review --help');
  }
  const paths = {
    candidatePath: options.candidate ?? DEFAULT_REVIEW_PATHS.candidate,
    reviewPath: options.review ?? DEFAULT_REVIEW_PATHS.review,
    previewPath: options.preview ?? DEFAULT_REVIEW_PATHS.preview,
    explicitCandidate: options.candidate !== null,
  };
  const approvals = [options.reviewer, options.reviewedAt, options.rationale];
  if (sub !== undefined && (options.uiPatternReview || options.uiPatternHistoryRoot)) {
    throw new ConfigError(
      `${options.uiPatternHistoryRoot ? '--ui-pattern-history-root' : '--ui-pattern-review'} is only valid with the default review app`,
    );
  }
  if (
    options.rerunStage &&
    (![undefined, 'refresh'].includes(sub) || !options.base || !options.candidate || !options.review || !options.preview)
  ) {
    throw new ConfigError('--rerun-stage requires explicit --base, --candidate, --review and --preview');
  }
  if (
    sub !== undefined &&
    (
      (options.base && !options.rerunStage) ||
      options.journeyReport ||
      options.interfaceEvidence.length ||
      options.visualCandidate ||
      (options.rerunMarker && !options.rerunStage)
    )
  ) {
    throw new ConfigError('--base and audit evidence options are only valid with review audit or the review app');
  }
  if (sub === 'prepare') {
    rejectOptions(options, ['review', 'preview', 'catalog', 'replaceCatalogSha256', 'port', 'sessionFile', 'watch', 'noOpen', 'rerunMarker'], 'review prepare');
    if (approvals.some(Boolean)) throw new ConfigError('approval options are not valid with review prepare');
    return prepare(options, paths, io);
  }
  if (sub === 'refresh') {
    rejectOptions(
      options,
      [
        'catalog',
        'replaceCatalogSha256',
        'port',
        'sessionFile',
        'watch',
        'noOpen',
      ],
      'review refresh',
    );
    if (approvals.some(Boolean)) {
      throw new ConfigError(
        'approval options are not valid with review refresh',
      );
    }
    return refresh(options, paths, io);
  }
  if (sub === 'stage-definition') {
    rejectOptions(options, ['catalog', 'replaceCatalogSha256', 'port', 'sessionFile', 'watch', 'noOpen'], 'review stage-definition');
    if (approvals.some(Boolean)) throw new ConfigError('approval options are not valid with review stage-definition');
    if (!options.draft) throw new ConfigError('review stage-definition requires --draft <path>');
    const context = loadReviewContext(options.root, paths);
    if (context.status !== 'ready') {
      throw new ConfigError('prepare a review candidate before staging a definition; see ux-guard review prepare --help');
    }
    const result = stageAuthoredDefinition(context, options.draft, {
      replacePendingReviewSha256: options.replacePendingReviewSha256 ?? undefined,
    });
    if (options.format === 'json') {
      io.out.write(`${JSON.stringify({ ...result, status: 'pending', review: context.reviewPath }, null, 2)}\n`);
    } else {
      io.out.write(`${result.id}: ${result.changed ? 'staged' : 'already staged'} as pending in ${context.reviewPath} (revision ${result.revision}).\n`);
      if (result.missingFields.length) io.out.write(`Missing definition fields: ${result.missingFields.join(', ')}.\n`);
      io.out.write('Open or reopen ux-guard review to review the definition. Nothing was approved or activated.\n');
    }
    return 0;
  }
  if (sub === 'export') {
    rejectOptions(options, ['draft', 'catalog', 'replaceCatalogSha256', 'port', 'sessionFile', 'watch', 'noOpen'], 'review export');
    if (approvals.some(Boolean)) throw new ConfigError('approval options are not valid with review export');
    if (!options.docx) throw new ConfigError('review export requires --docx <path>');
    const context = loadReviewContext(options.root, paths);
    if (context.status !== 'ready') throw new ConfigError('there is no use-case review to export');
    const result = exportSavedUseCases(context, options.docx, options.exportUseCase);
    if (options.format === 'json') io.out.write(`${JSON.stringify(result, null, 2)}\n`);
    else io.out.write(`Exported ${result.useCaseIds.length} use case(s) from saved review revision ${result.revision} to ${result.path}.\n`);
    return 0;
  }
  if (sub === 'activate' || sub === 'adopt') {
    rejectOptions(options, ['draft', 'port', 'sessionFile', 'watch', 'noOpen', 'rerunMarker'], `review ${sub}`);
    if (approvals.some(Boolean)) {
      throw new ConfigError(
        'definition approval is already recorded in the saved review; review activate does not accept a second approval',
      );
    }
    return activate(options, paths, io);
  }
  if (sub !== undefined) throw new ConfigError(`unknown review command ${sub}`);
  rejectOptions(options, ['draft', 'catalog', 'replaceCatalogSha256'], 'review');
  if (approvals.some(Boolean)) throw new ConfigError('approval options are not valid with the review app');
  if (options.format === 'json') rejectOptions(options, ['port', 'sessionFile', 'watch', 'noOpen'], 'review --format json');
  if (
    (
      options.journeyReport ||
      options.interfaceEvidence.length ||
      options.visualCandidate
    ) &&
    !options.base
  ) {
    throw new ConfigError('Audit-tab evidence and rerun-marker options require --base with an explicit trusted revision');
  }
  if (
    options.watch &&
    process.env.UX_GUARD_REVIEW_WATCH_CHILD !== '1'
  ) {
    return watchReviewSources(options, io, {
      signals,
      openBrowser,
    });
  }

  const timing = reviewTiming();
  const context = timing.span('review-context', () => loadReviewContext(options.root, paths));
  if (prepareStagedEvidence && (!context.configured || context.status !== 'ready')) {
    throw new ConfigError('Evidence needs a configured workspace and a prepared use-case review candidate');
  }
  const stage = prepareStagedEvidence && timing.span('evidence-stage', prepareStagedEvidence);
  const patternPaths = stage?.patternPaths ?? (options.uiPatternBundle ? uiPatternBundlePaths(options.uiPatternBundle) : {
    ...DEFAULT_UI_PATTERN_PATHS,
    ...(options.uiPatternReview
      ? { review: options.uiPatternReview }
      : {}),
  });
  context.uiPatterns = timing.span('pattern-context', () => loadUiPatternReviewContext(options.root, patternPaths, {
    historyRoot: options.uiPatternHistoryRoot,
    requireSaved: Boolean(options.uiPatternBundle || stage),
    ...(stage ? { evidenceRoot: stage.plan.binding.prior.root, retirementPolicyPath: stage.retirementPolicyPath } : {}),
  }));
  if (stage?.archivedReview) {
    const { candidate, review, previewSha256 } = context.uiPatterns;
    if (previewSha256 !== sha256(serializeUiPatternArtifact(createUiPatternCatalog(candidate, review)))) {
      throw new ConfigError('Saved UI-pattern catalog preview does not match the writable pattern review');
    }
  }
  if (context.status === 'no-candidate') {
    writeNoCandidate(context, options.format, io);
    return 0;
  }
  const state = timing.span('review-evaluation', () => evaluateReview(context));
  if (options.format === 'json') {
    io.out.write(`${JSON.stringify(statusDocument(context, state), null, 2)}\n`);
    return 0;
  }

  const persistentSession = options.sessionFile
    ? loadOrCreateReviewSession(options.root, options.sessionFile, {
        requestedPort: options.port,
      })
    : null;
  let server;
  try {
    server = await startReviewServer(context, {
      port: persistentSession?.port ?? options.port ?? 0,
      token: persistentSession?.token,
      log: (message) => io.err.write(`${message}\n`),
      audit: audit && ((signal, timing) => audit(stage, signal, timing)),
      rerunAuthority: options.base
        ? (selected) => readReviewRerunAuthority(selected, options.base).authority
        : null,
      commandObservations: options.uiPatternCommandObservations,
      rerunMarkerPath:
        options.rerunMarker ?? reviewRerunMarkerPath(context.reviewPath),
      sourceMode: options.watch ? 'watch' : 'immutable',
      stagedEvidence: stage,
    });
    if (persistentSession) {
      persistReviewSessionPort(persistentSession, server.port);
    }
  } catch (error) {
    await server?.close();
    throw error;
  }
  const appUrl = stage ? `${server.url}&tab=evidence` : options.base ? `${server.url}&tab=audit` : server.url;
  const stop = () => server.close();
  signals.once?.('SIGINT', stop);
  signals.once?.('SIGTERM', stop);
  io.out.write(
    [
      'ux-guard review',
      '',
      `  Candidate         ${context.candidatePath} (${identityLabel(context.identity)})`,
      `  Review decisions  ${context.reviewPath} (${context.reviewSha256 ? `saved revision ${context.review.revision}` : 'not saved yet'})`,
      `  Catalog           ${state.catalog.path}${state.catalog.exists ? '' : ' (not created yet)'}`,
      `  Definitions       ${state.summary.definitions.active} active (${state.summary.definitions.activeRevisions} revised, ${state.summary.definitions.activeNeedsReconciliation} need reconciliation), ${state.summary.definitions.completeProposals} complete proposals, ${state.summary.definitions.incompleteDrafts} incomplete drafts`,
      `  Still to decide   ${state.summary.unresolvedDecisions} decisions, ${state.summary.blockingIssues} blocking issues`,
      ...(persistentSession
        ? [`  Session file      ${persistentSession.path} (private, persistent URL)`]
        : []),
      `  Served build      ${server.build.fingerprint} (${server.build.mode}, process ${server.build.processId})`,
      `  Startup timing    ${timing.summary()}`,
      ...(stage ? [`  Evidence draft    ${stage.path} (independent of use-case and pattern saves)`] : []),
      '',
      `  Open ${appUrl}`,
      '',
      `  Bound to ${server.address} only, with no external assets or telemetry. The link holds a private`,
      '  session token; do not share it.',
      ...(persistentSession
        ? [
            '  This private link survives controlled restarts with the same session file. Delete the',
            '  session file to rotate the token. Close review stops the server but does not delete it.',
          ]
        : []),
      '  Saved Approve decisions are authoritative use-case intent. The app does not activate the',
      '  catalog, check in files, or enable enforcement.',
      options.base
        ? `  Audit is read-only and advisory against ${options.base}; recommended exits are not enforced.`
        : '  Restart with --base <ref> to enable the read-only advisory Audit tab.',
      '',
      '  Press Ctrl+C or choose Close review in the app to stop.',
      '',
    ].join('\n'),
  );
  if (!options.noOpen && !process.env.CI) openBrowser(appUrl);
  await server.closed;
  signals.off?.('SIGINT', stop);
  signals.off?.('SIGTERM', stop);
  io.out.write('ux-guard review: closed. Saved approvals remain authoritative; catalog activation is unchanged.\n');
  return 0;
}

function rejectOptions(options, names, command) {
  const flags = {
    review: '--review',
    preview: '--preview',
    draft: '--draft',
    catalog: '--catalog',
    replaceCatalogSha256: '--replace-catalog-sha256',
    port: '--port',
    sessionFile: '--session-file',
    watch: '--watch',
    noOpen: '--no-open',
    rerunMarker: '--rerun-marker',
  };
  for (const name of names) {
    if (options[name] !== null && options[name] !== false) {
      throw new ConfigError(`${flags[name]} is not valid with ${command}`);
    }
  }
}

function identityLabel(identity) {
  return {
    current: 'current',
    moved: 'assessed files unchanged since the assessment commit',
    stale: 'stale: assessed files changed',
    unverified: 'repository identity unverified',
  }[identity.status];
}

function statusDocument(context, state) {
  return {
    kind: 'ux-guard-review-result',
    version: 1,
    command: 'review',
    status: state.summary.readyForActivation ? 'ready-for-activation' : 'review-in-progress',
    exitCode: 0,
    paths: {
      candidate: context.candidatePath,
      review: context.reviewPath,
      preview: context.previewPath,
      catalog: state.catalog.path,
    },
    review: { saved: context.reviewSha256 !== null, revision: context.review.revision },
    identity: state.identity,
    summary: state.summary,
    semantic: state.semantic,
    unresolved: state.unresolved,
    issues: state.issues,
    catalog: {
      path: state.catalog.path,
      exists: state.catalog.exists,
      activeSha256: state.catalog.activeSha256,
      inventory: state.catalog.inventory,
      entries: state.catalog.entries,
      unbound: state.catalog.unbound,
      omitted: state.catalog.omitted,
      diff: state.catalog.diff,
    },
    activateCommand: activationCommand(context, state),
    safety: {
      approvedDefinitions: state.approval.approvedDefinitions,
      catalogActivated: false,
      policyChanged: false,
      filesWritten: [],
    },
  };
}

function writeNoCandidate(context, format, io) {
  const prepareStep = 'npx ux-guard review prepare';
  const nextAction = context.draftPresent
    ? `A draft exists at ${DEFAULT_REVIEW_PATHS.draft}. Validate and stamp it with: ${prepareStep}`
    : 'Ask your agent to draft the assessment with the prompt below, or write a draft by hand using docs/use-case-review.md in the installed package, then run: ' +
      prepareStep;
  if (format === 'json') {
    io.out.write(
      `${JSON.stringify(
        {
          kind: 'ux-guard-review-result',
          version: 1,
          command: 'review',
          status: 'no-candidate',
          exitCode: 0,
          candidate: { path: context.candidatePath, present: false },
          draft: { path: DEFAULT_REVIEW_PATHS.draft, present: context.draftPresent },
          missing: [
            'navigation surfaces and workflows discovered in this repository',
            'proposed use cases grouped by user outcome',
            'proposed mappings and exclusions with rationale',
          ],
          agentPrompt: REVIEW_AGENT_PROMPTS[0],
          nextAction,
          safety: { approved: false, policyChanged: false, filesWritten: [] },
        },
        null,
        2,
      )}\n`,
    );
    return;
  }
  const lines = [
    'ux-guard review',
    '',
    `No use-case candidate was found at ${context.candidatePath}.`,
    '',
    'The review app needs an assessment of this repository: its navigation surfaces and',
    'workflows, proposed use cases grouped by user outcome, and proposed mappings or',
    'exclusions. ux-guard does not guess these; an agent or a person drafts them, and',
    'ux-guard validates the draft and stamps it with repository identity.',
    '',
  ];
  if (context.draftPresent) {
    lines.push('Next safe action', `  A draft exists at ${DEFAULT_REVIEW_PATHS.draft}. Validate and stamp it with:`, `    ${prepareStep}`);
  } else {
    lines.push(
      'Next safe action',
      '  Ask your agent (copy this prompt):',
      '',
      `    ${REVIEW_AGENT_PROMPTS[0]}`,
      '',
      `  Or write ${DEFAULT_REVIEW_PATHS.draft} by hand using docs/use-case-review.md in the`,
      '  installed package, then run:',
      `    ${prepareStep}`,
    );
  }
  lines.push('', 'Nothing was written.');
  io.out.write(`${lines.join('\n')}\n`);
}

function prepare(options, paths, io) {
  const draftPath = options.draft ?? DEFAULT_REVIEW_PATHS.draft;
  const result = prepareCandidate(options.root, { draftPath, candidatePath: paths.candidatePath });
  const { candidate } = result;
  if (options.format === 'json') {
    io.out.write(
      `${JSON.stringify(
        {
          kind: 'ux-guard-review-prepare-result',
          version: 1,
          command: 'review prepare',
          status: 'unapproved',
          exitCode: 0,
          draft: draftPath,
          candidate: paths.candidatePath,
          counts: {
            outcomes: candidate.outcomes.length,
            proposals: candidate.proposals.length,
            completeProposals: result.completeProposals.length,
            incompleteDrafts: result.incompleteDrafts.length,
            surfaces: candidate.surfaces.length,
            workflows: candidate.workflows.length,
            inputs: result.inputs,
          },
          identity: { commit: candidate.source.commit, rootCommits: candidate.source.repository.rootCommits },
          completeProposals: result.completeProposals,
          incompleteDrafts: result.incompleteDrafts,
          warning: result.allDefinitionsIncomplete
            ? 'Every discovered use-case definition is an incomplete draft; none can be approved as proposed.'
            : null,
          notAssessed: result.notAssessed,
          safety: { approved: false, policyChanged: false, filesWritten: [paths.candidatePath] },
        },
        null,
        2,
      )}\n`,
    );
    return 0;
  }
  const lines = [
    'ux-guard review prepare',
    '',
    `  Stamped ${paths.candidatePath} from ${draftPath}.`,
    `  ${result.completeProposals.length} complete proposal${result.completeProposals.length === 1 ? '' : 's'}, ${result.incompleteDrafts.length} incomplete draft${result.incompleteDrafts.length === 1 ? '' : 's'}, ${candidate.surfaces.length} surfaces, ${candidate.workflows.length} workflows, ${result.inputs} assessed input files.`,
    `  Repository identity: ${candidate.source.commit ? `commit ${candidate.source.commit.slice(0, 12)}` : 'unavailable (no Git history)'}.`,
  ];
  if (result.allDefinitionsIncomplete) {
    lines.push(
      '  WARNING: Every discovered use-case definition is an incomplete draft; none can be approved as proposed.',
    );
  }
  if (result.notAssessed.length) {
    lines.push(
      `  ${result.notAssessed.length} navigation surfaces were found in source but not in the draft; they will appear as unresolved:`,
      ...result.notAssessed.map(({ id, route }) => `    - ${id} ${route}`),
    );
  }
  if (result.incompleteDrafts.length) {
    lines.push(
      `  ${result.incompleteDrafts.length} incomplete draft${result.incompleteDrafts.length === 1 ? '' : 's'} ${
        result.incompleteDrafts.length === 1 ? 'needs' : 'need'
      } definition fields before approval:`,
      ...result.incompleteDrafts.map(
        ({ id, missingLabels }) => `    - ${id}: ${missingLabels.join(', ')}`,
      ),
      '  Focused unresolved questions were added. Use only repository evidence; never invent missing goals.',
    );
  }
  lines.push('', '  Status: unapproved. Nothing else was written.', '', 'Next safe action', '  npx ux-guard review');
  io.out.write(`${lines.join('\n')}\n`);
  return 0;
}

function refresh(options, paths, io) {
  const draftPath = options.draft ?? DEFAULT_REVIEW_PATHS.draft;
  if (options.rerunStage) {
    const context = loadReviewContext(options.root, paths);
    const trust = resolveTrustedRevision(options.root, options.base);
    const { receipt, receiptPath } = writeReviewAssessmentStage({
      context, trust, draftPath, stage: options.rerunStage,
      markerPath: options.rerunMarker ?? reviewRerunMarkerPath(paths.reviewPath),
    });
    io.out.write(`${JSON.stringify({ command: 'review refresh', receiptPath, ...receipt }, null, 2)}\n`);
    return 0;
  }
  const result = refreshCandidate(options.root, {
    draftPath,
    candidatePath: paths.candidatePath,
    reviewPath: paths.reviewPath,
    previewPath: paths.previewPath,
  });
  if (options.format === 'json') {
    io.out.write(
      `${JSON.stringify(
        {
          kind: 'ux-guard-review-refresh-result',
          version: 1,
          command: 'review refresh',
          status: 'unapproved',
          exitCode: 0,
          draft: draftPath,
          candidate: paths.candidatePath,
          review: {
            path: paths.reviewPath,
            revision: result.review.revision,
            preservedDecisionIds: result.preservedDecisionIds,
          },
          preview: paths.previewPath,
          counts: {
            proposals: result.candidate.proposals.length,
            completeProposals: result.completeProposals.length,
            incompleteDrafts: result.incompleteDrafts.length,
            inputs: result.inputs,
          },
          safety: {
            ownerDecisionsPreserved: true,
            reviewRevisionIncremented: false,
            catalogActivated: false,
            enforcementChanged: false,
            filesWritten: [
              paths.candidatePath,
              paths.reviewPath,
              paths.previewPath,
            ],
          },
        },
        null,
        2,
      )}\n`,
    );
    return 0;
  }
  io.out.write(
    [
      'ux-guard review refresh',
      '',
      `  Refreshed ${paths.candidatePath} from ${draftPath}.`,
      `  Preserved ${result.preservedDecisionIds.length} saved owner decision${result.preservedDecisionIds.length === 1 ? '' : 's'} at review revision ${result.review.revision}.`,
      `  Synchronized inactive preview ${paths.previewPath}.`,
      '',
      '  Status: unapproved. Catalog activation and enforcement are unchanged.',
      '',
    ].join('\n'),
  );
  return 0;
}

function activate(options, paths, io) {
  const context = loadReviewContext(options.root, { ...paths, explicitCandidate: true });
  const record = activateReview(context, {
    catalogPath: options.catalog,
    replaceSha256: options.replaceCatalogSha256,
  });
  if (options.format === 'json') {
    io.out.write(`${JSON.stringify(record, null, 2)}\n`);
    return 0;
  }
  io.out.write(
    [
      'ux-guard review activate',
      '',
      `  ${record.catalog.previousSha256 ? 'Replaced' : 'Created'} ${record.catalog.path} with ${record.catalog.useCases} use cases (inventory ${record.catalog.inventory}).`,
      `  Authority: saved review revision ${record.review.revision} with ${record.authority.approvedDefinitions} approved definitions.`,
      record.unresolved.length
        ? `  ${record.unresolved.length} items are still unresolved and remain unknown; they were not reported as covered.`
        : '  No unresolved review items remain.',
      '  Configuration, baselines, targets, waivers, and enforcement were not changed.',
      '',
      'Next safe action',
      `  ${record.nextAction}`,
      '',
    ].join('\n'),
  );
  return 0;
}

export function reviewErrorGuidance(message) {
  if (message.includes('does not exist') && message.includes('candidate')) {
    return 'Next: run ux-guard review without --candidate for guidance, or correct the candidate path.';
  }
  if (message.includes('stale')) {
    return 'Next: refresh the assessment draft, run ux-guard review prepare with a new candidate path, and review it.';
  }
  if (message.includes('different candidate')) {
    return 'Next: reopen the review with its original candidate, or pass a new --review path to start a fresh review.';
  }
  if (message.includes('draft')) {
    return 'Next: correct the draft (see docs/use-case-review.md in the installed package) and run ux-guard review prepare again.';
  }
  return 'Next: run ux-guard review --help, correct the reported input, and retry. The review never changes active policy on its own.';
}

function openInBrowser(url) {
  const [command, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
        : ['xdg-open', [url]];
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true, shell: false });
    child.on('error', () => {});
    child.unref();
  } catch {
    // The printed address remains the fallback.
  }
}
