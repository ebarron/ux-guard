import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { Worker } from 'node:worker_threads';
import {
  AuthoritativeUpgradeError,
  createAuthoritativeAdvisory,
} from './authoritative.mjs';
import { parseBadgeSourceVariant } from './badge-evidence.mjs';
import { parsePopupPurposeBinding } from './ui-pattern-utility-review.mjs';
import {
  JourneyBaselineError,
  compareJourneyBaseline,
  compareJourneyBaselineEnvelopes,
  createJourneyBaselineCandidate,
  parseJourneyBaseline,
  promoteJourneyBaseline,
  renderJourneyBaselineMarkdown,
  renderJourneyComparisonMarkdown,
  serializeJourneyBaseline,
  serializeJourneyComparison,
  unavailableJourneyComparison,
  runJourneyComparisonCanaries,
} from './baselines.mjs';
import { catalogPolicy, loadCatalog, loadSurfaces, navSurfaces, renderCatalog, validateCatalog } from './catalog.mjs';
import {
  CONFIG_FILE,
  ensureLocalDirectory,
  loadConfig,
  loadTypeScript,
  readTrusted,
  resolveExistingRepositoryPath,
  resolveRepositoryPath,
  resolveTrustedRevision,
  trustedFileExists,
  validateConfig,
} from './config.mjs';
import {
  candidateFromDiscovery,
  discoverProject,
  renderDiscovery,
  setupProposalFromDiscovery,
} from './discovery.mjs';
import { designRulesCommand } from './design-rules-command.mjs';
import { contractsCommand, doctorCommand } from './contracts-command.mjs';
import { ComponentContractError } from './component-contracts.mjs';
import { BrowserContractError } from './browser-contracts.mjs';
import { assessContractAudit, loadContractPolicy, runContractEvaluations, selectSourceRoots } from './contract-audit.mjs';
import {
  createInterfaceIntentCandidate,
  parseInterfaceIntent,
  serializeInterfaceIntent,
} from './interfaces.mjs';
import {
  interfaceEvidenceEvaluations,
  parseInterfaceEvidenceReport,
} from './interface-evidence.mjs';
import {
  createJourneyArtifact,
  parseJourneyPolicy,
} from './journey-policy.mjs';
import {
  createJourneyReport,
  parseJourneyReport,
} from './journeys.mjs';
import {
  DEBT_RULES,
  baselineFromScan,
  compare,
  listSourceFiles,
  renderComparison,
  scanFiles,
  scanSource,
  validateBaseline,
} from './patterns.mjs';
import {
  applyUiPatternVisualManifest,
  createUiPatternCandidate,
  createUiPatternCatalog,
  emptyUiPatternReview,
  isUiPatternPrimitiveReference,
  migrateUiPatternReview,
  parseUiPatternVisualManifest,
  prepareUiPatternReviewDraft,
  serializeUiPatternArtifact,
  withUiPatternPrimitiveReferences,
  uiPatternPrimitiveReferenceSelection,
  uiPatternCompliance,
} from './ui-patterns.mjs';
import { inspectUiPatternCollectorConformance } from './ui-pattern-collector.mjs';
import { assessUiPatternEvidenceDraft, loadUiPatternEvidenceDispositions, planUiPatternEvidenceDraft, readUiPatternEvidenceReceipt } from './ui-pattern-evidence-draft.mjs';
import { serveUiPatternEvidenceDraft } from './ui-pattern-evidence-draft-server.mjs';
import { handoffEvidenceProgress, readEvidenceProgress } from './ui-pattern-evidence-progress.mjs';
import { prepareProspectiveReplacementReview, prospectiveReplacementContext } from './ui-pattern-evidence-supersession.mjs';
import { readEvidenceAssessments } from './ui-pattern-evidence-assessment.mjs';
import { readReviewSession } from './review-session.mjs';
import { createAdvisoryPatternArtifacts, verifyAdvisoryPatternEnvelopes } from './ui-pattern-advisory.mjs';
import {
  DEFAULT_UI_PATTERN_PATHS,
  loadUiPatternReviewContext,
  readBoundUiPatternJourneyPolicy,
  readUiPatternEvidencePack,
  uiPatternSupportingCaptureVerifier,
  refreshUiPatternContext,
  uiPatternBundlePaths,
  uiPatternRefreshApprovalReconciliations,
  verifyUiPatternLocalIdContinuities,
  verifyUiPatternManifestAssets,
  verifyUiPatternRefreshApprovalDetails,
  verifyUiPatternRefreshApprovals,
} from './ui-pattern-store.mjs';
import {
  createVerdictReport,
  renderVerdictMarkdown,
  serializeVerdictReport,
} from './verdicts.mjs';
import {
  createReviewAudit,
  renderReviewAuditMarkdown,
} from './review-audit.mjs';
import { loadReviewAssessmentStage } from './review-assessment-stage.mjs';
import {
  DEFAULT_REVIEW_PATHS,
  loadReviewContext,
  readRepositoryFile,
  replaceFile,
  writeNewFile,
} from './review-store.mjs';
import {
  completeReviewRerun,
  readReviewRerunAuthority,
  reviewRerunMarkerPath,
  startReviewRerun,
} from './review-rerun.mjs';
import {
  UX_GUARD_TOOL_VERSION,
  createRunEnvelope,
  policyDigest,
  resolveRunIdentity,
  sha256,
} from './run-contract.mjs';
import {
  OwnerTargetsError,
  evaluateTargetAttainment,
  parseOwnerTargets,
  unavailableTargetAttainment,
} from './targets.mjs';
import {
  compareVisualManifests,
  parseVisualCheckpointPolicy,
  parseVisualManifest,
  parseVisualProfileSet,
  promoteVisualBundle,
  renderVisualComparisonMarkdown,
  renderVisualManifestMarkdown,
  runVisualComparisonCanaries,
  unavailableVisualComparison,
  VisualContractError,
} from './visuals.mjs';
import { ConfigError, parseYamlSubset } from './yaml.mjs';
import { REVIEW_HELP, reviewCommand, reviewErrorGuidance } from './review-command.mjs';

const DEFAULT_SETUP_PROPOSAL = 'ux-guard/setup-proposal.json';
const SETUP_SIGNAL_LABELS = {
  'inline-style': 'inline styles',
  'hard-coded-color': 'hard-coded colors',
  'px-literal': 'pixel literals',
  'raw-button': 'raw button elements',
  'icon-library': 'icon-library uses',
};
const REVIEW_OPTIONS = {
  review: '--review',
  preview: '--preview',
  draft: '--draft',
  catalog: '--catalog',
  replaceCatalogSha256: '--replace-catalog-sha256',
  replacePendingReviewSha256: '--replace-pending-review-sha256',
  port: '--port',
  sessionFile: '--session-file',
  watch: '--watch',
  noOpen: '--no-open',
  journeyReport: '--journey-report',
  interfaceEvidence: '--interface-evidence',
  visualCandidate: '--visual-candidate',
  rerunMarker: '--rerun-marker',
  rerunStage: '--rerun-stage',
};

const USAGE = `usage: ux-guard <command> [options]

commands:
  setup                 inspect this repo and suggest reviewed next steps
  review                review proposed use cases in a local app
  review                review proposed use cases in a local app
  check                 compare current UI code with reviewed UX policy
  report                explain UX evidence, gaps, and recommendations
  design-rules          retrieve approved design guidance and verify evidence
  contracts             validate, evaluate, discover, and compare component contracts
  doctor                audit loaded registries, coverage, and enforcement state

help:
  ux-guard setup --help
  ux-guard review --help
  ux-guard check --help
  ux-guard report --help
  ux-guard design-rules --help
  ux-guard contracts --help
  ux-guard doctor --help
  ux-guard help advanced

common options:
  --root <dir>          repository root (default: current directory)
  --base <ref>          use reviewed policy from a trusted Git revision
  --format text|json    human-readable or machine-readable output
`;

const SETUP_HELP = `usage: ux-guard setup [options]

Inspect UI source without approving it, report good observations, potential
problems, and unknowns, then suggest tailored next steps. A supporting review
file records the observed source roots, components, pattern counts, and
unresolved choices. Setup never creates active policy, a reviewed baseline, a
waiver, or enforcement.

options:
  --root <dir>          repository root (default: current directory)
  --proposal <path>     repository-local supporting review file
  --format text|json    human-readable or machine-readable output
  --typescript <path>   advanced: explicit TypeScript package path
`;

const CHECK_HELP = `usage: ux-guard check [options]

Compare current UI code with reviewed policy. Findings use exit code 1;
missing, malformed, or unsafe inputs use exit code 2.

options:
  --root <dir>          repository root (default: current directory)
  --base <ref>          use reviewed policy from a trusted Git revision
  --strict              require every navigation surface to be catalogued
  --format text|json    human-readable or machine-readable output
`;

const REPORT_HELP = `usage: ux-guard report [options]

Explain configured journey evidence, UX quality, target attainment, regression,
and recommendations. Missing evidence stays unknown; it is never reported as
success. A successfully rendered report exits 0 even when advisory findings,
target breaches, or backslide need attention; report does not enforce merges.

options:
  --root <dir>          repository root (default: current directory)
  --base <ref>          compare with reviewed evidence from a trusted Git revision
  --format json|markdown
                        machine-readable output or a human review document
`;

const ADVANCED_USAGE = `usage: ux-guard <advanced-command> [options]

advanced policy and evidence lifecycle:
  authoritative         aggregate shards and regenerate trusted advisory artifacts
  interfaces propose --candidate <path>
                        write an unapproved three-interface intent review candidate
  interfaces inspect --candidate <path>
                        validate an interface intent candidate without adopting it
  discover              audit observed UI conventions and emit review candidates
  discover write-candidate --candidate <path>
                        write a new, explicitly unapproved review artifact
  discover promote --candidate <path>
                        install a human-approved candidate without overwriting
  baseline propose --candidate <path>
                        write an unapproved snapshot from the completed report
  baseline inspect --candidate <path>
                        validate and render a candidate for human review
  baseline diff --candidate <path> [--baseline <path>]
                        compare a candidate with a reviewed snapshot
  baseline promote --candidate <path> --reviewer <id> --reviewed-at <UTC> --rationale <text>
                        create the configured reviewed baseline without overwriting
  baseline canary       prove regression, improvement, compatibility, and known-bad behavior
  visual inspect --candidate <path>
                        validate and render an unapproved visual bundle
  visual diff --candidate <path> [--baseline <path>]
                        compare visual manifests checkpoint by checkpoint
  visual promote --candidate <path> --reviewer <id> --reviewed-at <UTC> --rationale <text>
                        create a reviewed visual baseline without overwriting
  visual canary         prove visual change and fail-closed behavior
  catalog [--strict]    validate the use-case catalog and list unmapped surfaces
  patterns prepare-review
                        generate a finite candidate, separate review, and inactive preview
  patterns migrate-semantic-review
                        migrate or refresh semantic review artifacts by stable ID and matcher aliases
  patterns attach-visuals
                        attach validated consumer visuals without changing review intent
                        --ui-pattern-tabs-model stages separate Tabs decisions with --ui-pattern-output-dir
                        --ui-pattern-inline-model stages separate Inline decisions with --ui-pattern-output-dir
                        --ui-pattern-command <observation-id>@<manifest-sha256> qualifies an explicit command or a typed utility annotation
                        --ui-pattern-text-entry-model stages separate Text entry decisions
                        --ui-pattern-search-observation <id>@<manifest-sha256> records source-confirmed Search purpose (repeatable)
                        --ui-pattern-badge-match verifies missing Badge source links from archived captures
                        --ui-pattern-badge-source-variant <id>@<manifest-sha256>=<variant-id>#<occurrence-id>
                        --ui-pattern-popup-purpose (field-help|utility):<id>@<manifest-sha256> binds independently verified purpose (repeatable)
                        --ui-pattern-select-picker-reference <json> binds an exact Select picker witness (repeatable)
                        --ui-pattern-inline-layout-proof qualifies inline arrangements in a staged copy of the selected archive
                        --ui-pattern-layout-references stages the selected archive's Inline, Stack, and Surface as non-scoring references
                        --ui-pattern-text-reference stages the selected archive's Text component as a non-scoring reference
  patterns evidence-review
                        review qualified new proof in a local draft
                        --format json exports a local, bound model assessment request
                        --ui-pattern-handoff-from <path> stages unchanged owner choices from a prior working draft (JSON mode)
                        --ui-pattern-replacement-proposal <path> inspects separate evidence without recording a decision
                        --ui-pattern-replacement-policy <path> opts into explicit prospective replacement review
                        --ui-pattern-supplemental-proof <path> supplies existing independent proof pins (prospective JSON check)
                        --ui-pattern-assessments <path> imports model suggestions, never approvals
                        --review-workspace-session <file> connects the existing Review workspace
  patterns evidence-discovery
                        stage the exact unapproved discovery input for a new pack
  patterns scan         compare UI patterns with the baseline
  patterns update       rewrite the baseline; refuses growth without --accept-growth
  patterns init         create the baseline when none exists
  patterns canary       prove a known-bad file is rejected
  collector doctor --candidate <path> --context-envelope <path>
                        validate static, checkpoint-context, and element-proof capability

options:
  --root <dir>          repository root (default: current directory)
  --base <ref>          load policy and baseline from a trusted git revision
  --typescript <path>   TypeScript package path for discovery only
  --shards <path>       candidate shard directory for authoritative regeneration
  --visuals <path>      candidate visual bundle for authoritative validation
  --floor-shards <path> trusted-base shard directory for operational ratcheting
  --floor-visuals <path>
                        trusted-base visual bundle for operational ratcheting
  --producer-manifest <path>
                        trusted evidence-producer attestation JSON
  --policy-changes <path>
                        trusted list of candidate judge/policy changes
  --candidate-sha <sha> candidate commit expected in authoritative shards
  --project <id>        expected journey project (default: chromium)
  --browser <name>      expected browser name (default: chromium)
  --profile <name>      expected browser profile (default: Desktop Chrome)
  --repetitions <count> expected stable repetitions (default: 3)
  --candidate <path>    discovery lifecycle artifact (repository-relative)
  --context-envelope <path>
                        runtime pattern context envelope (repeatable)
  --advisory-pattern-receipt-sha256 <hash>
                        rebuild a non-promotable pattern bundle from a pinned
                        staged evidence draft and explicit Browser envelopes
  --ui-pattern-review <path>
                        exact saved pattern review for staged pattern refresh
  --ui-pattern-output-dir <dir>
                        new repository-local directory for candidate, rebound
                        review, and inactive preview; no authority writes
  --ui-pattern-manifest <path>
                        explicit hash-bound visual manifest for staged refresh
  --ui-pattern-prior-pack-root <dir>
                        read the exact prior pack at its original logical paths
                        inside a separate repository-local archive; audit and
                        completion also require the bundle and prior saved review
  --ui-pattern-bundle <dir>
                        consume a staged bundle in pattern refresh or review audit/rerun
  --ui-pattern-evidence-draft <path>
                        read recorded choices during strict staged attachment/audit
  --ui-pattern-history-root <dir>
                        exact historical evidence pack for retirement verification
  --baseline <path>     reviewed baseline used by baseline diff
  --reviewer <id>       explicit baseline approval identity
  --reviewed-at <UTC>   explicit deterministic approval timestamp
  --rationale <text>    explicit baseline approval rationale
  --format json|markdown
                        machine-readable output, or Markdown for report
`;

export async function main(argv, io = { out: process.stdout, err: process.stderr }) {
  if (argv[0] === 'design-rules') return designRulesCommand(argv.slice(1), io);
  if (argv[0] === 'contracts') return contractsCommand(argv.slice(1), io);
  if (argv[0] === 'doctor') return doctorCommand(argv.slice(1), io);
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    writeCliError(error, argv, io);
    return 2;
  }
  try {
    return await run(options, io);
  } catch (error) {
    if (error instanceof AuthoritativeUpgradeError) {
      io.err.write(`ux-guard: upgrade required: ${error.message}\n`);
      return 3;
    }
    if (
      error instanceof ConfigError ||
      error instanceof ComponentContractError ||
      error instanceof BrowserContractError ||
      error instanceof JourneyBaselineError ||
      error instanceof OwnerTargetsError ||
      error instanceof VisualContractError
    ) {
      writeCliError(error, argv, io);
      return 2;
    }
    throw error;
  }
}

function writeCliError(error, argv, io) {
  const command = ['setup', 'review', 'check', 'report'].find((name) => argv.includes(name));
  const guidance = errorGuidance(command, error.message);
  if (
    command === 'setup' &&
    argv.some((value, index) => value === '--format' && argv[index + 1] === 'json')
  ) {
    io.err.write(
      `${JSON.stringify(
        {
          kind: 'ux-guard-setup-error',
          version: 1,
          command: 'setup',
          status: 'error',
          exitCode: 2,
          error: error.message,
          nextAction: guidance,
        },
        null,
        2,
      )}\n`,
    );
    return;
  }
  io.err.write(`ux-guard: ${error.message}\n${guidance}\n`);
}

function errorGuidance(command, message) {
  if (command === 'setup') {
    if (message.includes(`${CONFIG_FILE} already exists`)) {
      return 'Next: run ux-guard check. Setup will not replace the repository’s active policy.';
    }
    if (message.includes('already exists; refusing to overwrite')) {
      return 'Next: review the existing supporting setup file, which records observations and unresolved choices, or deliberately choose a different repository-local path.';
    }
    return 'Next: fix the reported input or choose a new supporting review file path, then run ux-guard setup again. Setup never overwrites files.';
  }
  if (command === 'review') return reviewErrorGuidance(message);
  if (command === 'check') {
    if (message.includes(CONFIG_FILE)) {
      return 'Next: run ux-guard setup, review its findings and supporting file, and activate policy only after explicit human approval.';
    }
    return 'Next: run ux-guard check --help, correct the reported input, and retry.';
  }
  if (command === 'report') {
    if (message.includes(CONFIG_FILE)) {
      return 'Next: run ux-guard setup, complete human review of policy and baseline decisions, then configure reviewed journey evidence. Reporting remains unavailable until those reviews are complete.';
    }
    if (message.includes('journey reporting is not configured')) {
      return 'Next: keep using ux-guard check, and configure reviewed journey evidence before asking for a report.';
    }
    return 'Next: run ux-guard report --help, correct the reported evidence or policy input, and retry.';
  }
  return 'Next: run ux-guard --help for the primary workflow or ux-guard help advanced for reference commands.';
}

function parseArgs(argv) {
  const options = {
    positional: [],
    root: process.cwd(),
    base: null,
    typescript: null,
    format: 'text',
    strict: false,
    acceptGrowth: false,
    candidate: null,
    contextEnvelopes: [],
    baseline: null,
    reviewer: null,
    reviewedAt: null,
    rationale: null,
    proposal: DEFAULT_SETUP_PROPOSAL,
    proposalExplicit: false,
    shards: null,
    visuals: null,
    floorShards: null,
    floorVisuals: null,
    producerManifest: null,
    policyChanges: null,
    candidateSha: null,
    project: 'chromium',
    browser: 'chromium',
    profile: 'Desktop Chrome',
    repetitions: 3,
    review: null,
    preview: null,
    draft: null,
    docx: null,
    exportUseCase: null,
    catalog: null,
    replaceCatalogSha256: null,
    replacePendingReviewSha256: null,
    port: null,
    sessionFile: null,
    watch: false,
    noOpen: false,
    journeyReport: null,
    interfaceEvidence: [],
    visualCandidate: null,
    rerunMarker: null,
    rerunStage: null,
    uiPatternReview: null,
    uiPatternHistoryRoot: null,
    uiPatternReviewOutput: null,
    uiPatternOutputDir: null,
    uiPatternBundle: null,
    uiPatternCommandObservations: [],
    uiPatternSearchObservations: [],
    uiPatternBadgeSourceVariants: [],
    uiPatternPopupPurposes: [],
    uiPatternSelectPickerReferences: [],
    uiPatternManifest: null,
    uiPatternPriorPackRoot: null,
    uiPatternEvidenceDraft: null,
    uiPatternHandoffFrom: null,
    uiPatternReplacementProposal: null,
    uiPatternReplacementPolicy: null,
    uiPatternSupplementalProof: null,
    advisoryPatternReceiptSha256: null,
    uiPatternDraftPackRoot: null,
    uiPatternAssessments: null,
    reviewWorkspaceSession: null,
    stagedEvidence: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith('--')) throw new Error(`${arg} needs a value`);
      index += 1;
      return next;
    };
    if (arg === '--root') options.root = resolve(value());
    else if (arg === '--base') options.base = value();
    else if (arg === '--typescript') options.typescript = value();
    else if (arg === '--candidate') options.candidate = value();
    else if (arg === '--context-envelope') {
      options.contextEnvelopes.push(value());
    }
    else if (arg === '--baseline') options.baseline = value();
    else if (arg === '--reviewer') options.reviewer = value();
    else if (arg === '--reviewed-at') options.reviewedAt = value();
    else if (arg === '--rationale') options.rationale = value();
    else if (arg === '--proposal') {
      options.proposal = value();
      options.proposalExplicit = true;
    }
    else if (arg === '--shards') options.shards = value();
    else if (arg === '--visuals') options.visuals = value();
    else if (arg === '--floor-shards') options.floorShards = value();
    else if (arg === '--floor-visuals') options.floorVisuals = value();
    else if (arg === '--producer-manifest') options.producerManifest = value();
    else if (arg === '--policy-changes') options.policyChanges = value();
    else if (arg === '--candidate-sha') options.candidateSha = value();
    else if (arg === '--project') options.project = value();
    else if (arg === '--browser') options.browser = value();
    else if (arg === '--profile') options.profile = value();
    else if (arg === '--repetitions') {
      const parsed = Number(value());
      if (!Number.isSafeInteger(parsed) || parsed < 1) {
        throw new Error('--repetitions must be a positive integer');
      }
      options.repetitions = parsed;
    }
    else if (arg === '--review') options.review = value();
    else if (arg === '--preview') options.preview = value();
    else if (arg === '--draft') options.draft = value();
    else if (arg === '--docx') options.docx = value();
    else if (arg === '--use-case') options.exportUseCase = value();
    else if (arg === '--catalog') options.catalog = value();
    else if (arg === '--replace-catalog-sha256') options.replaceCatalogSha256 = value();
    else if (arg === '--replace-pending-review-sha256') options.replacePendingReviewSha256 = value();
    else if (arg === '--port') {
      const text = value();
      const parsed = Number(text);
      if (!/^\d+$/.test(text) || parsed > 65535) throw new Error('--port must be an integer from 0 to 65535');
      options.port = parsed;
    }
    else if (arg === '--session-file') options.sessionFile = value();
    else if (arg === '--watch') options.watch = true;
    else if (arg === '--no-open') options.noOpen = true;
    else if (arg === '--journey-report') options.journeyReport = value();
    else if (arg === '--interface-evidence') options.interfaceEvidence.push(value());
    else if (arg === '--visual-candidate') options.visualCandidate = value();
    else if (arg === '--rerun-marker') options.rerunMarker = value();
    else if (arg === '--rerun-stage') options.rerunStage = value();
    else if (arg === '--ui-pattern-review') options.uiPatternReview = value();
    else if (arg === '--ui-pattern-history-root') options.uiPatternHistoryRoot = value();
    else if (arg === '--ui-pattern-output-dir') options.uiPatternOutputDir = value();
    else if (arg === '--ui-pattern-bundle') options.uiPatternBundle = value();
    else if (arg === '--ui-pattern-tabs-model') options.uiPatternTabsModel = true;
    else if (arg === '--ui-pattern-inline-model') options.uiPatternInlineModel = true;
    else if (arg === '--ui-pattern-inline-layout-proof') options.uiPatternInlineLayoutProof = true;
    else if (arg === '--ui-pattern-layout-references') options.uiPatternLayoutReferences = true;
    else if (arg === '--ui-pattern-text-reference') options.uiPatternTextReference = true;
    else if (arg === '--ui-pattern-select-picker-reference') options.uiPatternSelectPickerReferences.push(value());
    else if (arg === '--ui-pattern-text-entry-model') options.uiPatternTextEntryModel = true;
    else if (arg === '--ui-pattern-badge-match') options.uiPatternBadgeMatch = true;
    else if (arg === '--ui-pattern-popup-purpose') {
      const binding = value();
      if (!parsePopupPurposeBinding(binding)) {
        throw new ConfigError('--ui-pattern-popup-purpose requires (field-help|utility):<observation-id>@<manifest-sha256>');
      }
      options.uiPatternPopupPurposes.push(binding);
    }
    else if (arg === '--ui-pattern-badge-source-variant') {
      const binding = value();
      if (!parseBadgeSourceVariant(binding)) {
        throw new ConfigError('--ui-pattern-badge-source-variant needs <id>@<manifest-sha256>=<variant-id>#<occurrence-id>');
      }
      options.uiPatternBadgeSourceVariants.push(binding);
    }
    else if (arg === '--ui-pattern-search-observation') {
      const observation = value();
      if (!/^[a-z0-9]+(?:[._-][a-z0-9]+)*@[a-f0-9]{64}$/.test(observation)) {
        throw new ConfigError('--ui-pattern-search-observation requires <observation-id>@<manifest-sha256>');
      }
      options.uiPatternSearchObservations.push(observation);
    }
    else if (arg === '--ui-pattern-command') {
      const observation = value();
      if (!/^(?:(?:chat-reset|picker-trigger):)?[a-z0-9]+(?:[._-][a-z0-9]+)*@[a-f0-9]{64}$/.test(observation)) {
        throw new ConfigError('--ui-pattern-command requires <observation-id>@<manifest-sha256>, optionally prefixed by chat-reset: or picker-trigger:');
      }
      options.uiPatternCommandObservations.push(observation);
    }
    else if (arg === '--ui-pattern-manifest') options.uiPatternManifest = value();
    else if (arg === '--ui-pattern-prior-pack-root') options.uiPatternPriorPackRoot = value();
    else if (arg === '--ui-pattern-evidence-draft') options.uiPatternEvidenceDraft = value();
    else if (arg === '--ui-pattern-handoff-from') options.uiPatternHandoffFrom = value();
    else if (arg === '--ui-pattern-replacement-proposal') options.uiPatternReplacementProposal = value();
    else if (arg === '--ui-pattern-replacement-policy') options.uiPatternReplacementPolicy = value();
    else if (arg === '--ui-pattern-supplemental-proof') options.uiPatternSupplementalProof = value();
    else if (arg === '--advisory-pattern-receipt-sha256') options.advisoryPatternReceiptSha256 = value();
    else if (arg === '--ui-pattern-draft-pack-root') options.uiPatternDraftPackRoot = value();
    else if (arg === '--ui-pattern-assessments') options.uiPatternAssessments = value();
    else if (arg === '--review-workspace-session') options.reviewWorkspaceSession = value();
    else if (arg === '--staged-evidence') options.stagedEvidence = true;
    else if (arg === '--ui-pattern-review-output') {
      options.uiPatternReviewOutput = value();
    }
    else if (arg === '--format') options.format = value();
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--strict') options.strict = true;
    else if (arg === '--accept-growth') options.acceptGrowth = true;
    else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`);
    else options.positional.push(arg);
  }
  if (!['text', 'json', 'markdown'].includes(options.format)) {
    throw new Error('--format must be text, json, or markdown');
  }
  return options;
}

function run(options, io) {
  const [command, sub, ...extra] = options.positional;
  if (extra.length) throw new ConfigError(`unexpected argument ${extra[0]}`);
  if ((options.docx !== null || options.exportUseCase !== null) && !(command === 'review' && sub === 'export')) {
    throw new ConfigError('--docx and --use-case are only valid with review export');
  }
  const standaloneEvidence = command === 'patterns' && sub === 'evidence-review';
  const reviewApp = command === 'review' && sub === undefined;
  if (options.stagedEvidence && !(reviewApp && options.format === 'text')) {
    throw new ConfigError('--staged-evidence requires the interactive review app');
  }
  const evidenceDraft = standaloneEvidence || options.stagedEvidence;
  const evidenceDiscovery = command === 'patterns' && sub === 'evidence-discovery';
  const patternRefresh = evidenceDraft || (command === 'patterns' &&
    ['attach-visuals', 'migrate-semantic-review', 'evidence-discovery'].includes(sub));
  const reviewAudit = command === 'review' && ['audit', 'rerun-start', 'rerun-complete'].includes(sub);
  const stagedMigration = command === 'patterns' && sub === 'migrate-semantic-review' && options.uiPatternOutputDir;
  const scopedAuditApp = reviewApp && options.stagedEvidence && Boolean(options.uiPatternBundle && options.uiPatternReplacementPolicy);
  const auditContinuity = (scopedAuditApp || (command === 'review' && ['audit', 'rerun-complete'].includes(sub))) &&
    options.uiPatternBundle && options.uiPatternReview && options.uiPatternPriorPackRoot;
  const scopedPatternAudit = Boolean(options.uiPatternReplacementPolicy && (stagedMigration || auditContinuity));
  const stageAttachment = command === 'patterns' && sub === 'attach-visuals' && options.uiPatternOutputDir;
  const stageObservedEvidence = stageAttachment || evidenceDraft || scopedPatternAudit;
  const stageArchiveRefresh = stageAttachment || (stagedMigration && !scopedPatternAudit);
  if (options.uiPatternInlineLayoutProof && !stageArchiveRefresh) {
    throw new ConfigError('--ui-pattern-inline-layout-proof requires a staged pattern refresh of the selected archive');
  }
  if ((options.uiPatternLayoutReferences || options.uiPatternTextReference) && (!stageAttachment || options.uiPatternManifest ||
      options.uiPatternDraftPackRoot || options.uiPatternEvidenceDraft ||
      options.uiPatternTabsModel || options.uiPatternInlineModel || options.uiPatternInlineLayoutProof ||
      options.uiPatternTextEntryModel || options.uiPatternBadgeMatch || options.uiPatternPopupPurposes.length ||
      options.uiPatternSelectPickerReferences.length || options.uiPatternSearchObservations.length ||
      options.uiPatternBadgeSourceVariants.length)) {
    const flag = options.uiPatternTextReference ? '--ui-pattern-text-reference' : '--ui-pattern-layout-references';
    throw new ConfigError(`${flag} requires a standalone staged attach-visuals of the exact selected archive`);
  }
  if (options.uiPatternSelectPickerReferences.length && !stageArchiveRefresh) {
    throw new ConfigError('--ui-pattern-select-picker-reference requires a staged pattern refresh of the selected archive');
  }
  if (options.uiPatternPopupPurposes.length && !stageObservedEvidence) {
    throw new ConfigError('--ui-pattern-popup-purpose is only valid for a staged patterns attach-visuals or staged evidence review');
  }
  if (options.uiPatternCommandObservations.length &&
      !(reviewApp && options.format === 'text') && !(stageObservedEvidence && options.uiPatternInlineModel)) {
    throw new ConfigError('--ui-pattern-command is only valid with the interactive review app or staged --ui-pattern-inline-model');
  }
  if (!reviewApp && options.uiPatternCommandObservations.some((annotation) => annotation.includes(':'))) {
    throw new ConfigError('Typed utility annotations belong to the interactive review app, not the staged Inline command binding');
  }
  if (options.uiPatternTabsModel && !stageObservedEvidence) {
    throw new ConfigError('--ui-pattern-tabs-model requires patterns attach-visuals with --ui-pattern-output-dir');
  }
  if (options.uiPatternInlineModel && !stageObservedEvidence) {
    throw new ConfigError('--ui-pattern-inline-model requires patterns attach-visuals with --ui-pattern-output-dir');
  }
  if ((options.uiPatternTextEntryModel || options.uiPatternSearchObservations.length) &&
      !stageObservedEvidence) {
    throw new ConfigError('Text entry model and Search observations require patterns attach-visuals with --ui-pattern-output-dir');
  }
  if ((options.uiPatternBadgeMatch || options.uiPatternBadgeSourceVariants.length) &&
      !stageObservedEvidence) {
    throw new ConfigError('Badge matching and source members require patterns attach-visuals with --ui-pattern-output-dir');
  }
  const advisoryPatterns = options.advisoryPatternReceiptSha256 !== null;
  if (advisoryPatterns && (!/^[a-f0-9]{64}$/.test(options.advisoryPatternReceiptSha256) ||
      !options.uiPatternEvidenceDraft || !options.uiPatternHistoryRoot || !options.contextEnvelopes.length ||
      !(auditContinuity ? options.rerunStage && options.journeyReport && options.interfaceEvidence.length === 3
        : command === 'patterns' && sub === 'migrate-semantic-review' && !options.uiPatternBundle &&
          options.uiPatternOutputDir && options.uiPatternManifest && options.uiPatternReview && options.uiPatternPriorPackRoot))) {
    throw new ConfigError('--advisory-pattern-receipt-sha256 requires the exact staged draft, prior authority, history and Browser envelopes; audit/completion also require the stage, journey report and all three interface reports');
  }
  if (scopedPatternAudit && (advisoryPatterns || !options.uiPatternEvidenceDraft ||
      !options.uiPatternReview || !options.uiPatternPriorPackRoot || !options.contextEnvelopes.length ||
      !(auditContinuity ? options.rerunStage && options.journeyReport && options.interfaceEvidence.length === 3
        : options.uiPatternManifest && !options.uiPatternBundle))) {
    throw new ConfigError('Scoped pattern audit requires the exact submitted draft, prior authority and Browser envelopes; Audit/completion also require the stage, journey report and all three interface reports');
  }
  if (scopedAuditApp && options.uiPatternEvidenceDraft !== `${options.uiPatternOutputDir}/evidence-dispositions.draft.json`) {
    throw new ConfigError('Scoped Review Audit must select the submitted draft from its open Evidence stage');
  }
  if (reviewAudit && options.contextEnvelopes.length && !advisoryPatterns && !scopedPatternAudit) {
    throw new ConfigError('review context envelopes require advisory or scoped pattern evidence');
  }
  if (options.uiPatternEvidenceDraft && !auditContinuity &&
      !(patternRefresh && !evidenceDraft && !evidenceDiscovery && options.uiPatternOutputDir &&
        options.uiPatternManifest && options.uiPatternPriorPackRoot && options.uiPatternReview)) {
    throw new ConfigError('--ui-pattern-evidence-draft requires a strict staged attachment or audit with explicit prior authority');
  }
  if ((evidenceDraft || evidenceDiscovery) && (!options.uiPatternOutputDir ||
      Boolean(options.uiPatternManifest) !== evidenceDraft || !options.uiPatternPriorPackRoot ||
      !options.uiPatternReview || (options.uiPatternBundle && !scopedAuditApp))) {
    throw new ConfigError(`${options.stagedEvidence ? 'review --staged-evidence' : `patterns ${sub}`} requires output directory, prior pack and saved review; evidence review also requires a current manifest`);
  }
  if (options.uiPatternDraftPackRoot && !(standaloneEvidence && options.format === 'json')) {
    throw new ConfigError('--ui-pattern-draft-pack-root is only valid for a read-only evidence-review projection');
  }
  if (options.uiPatternHandoffFrom && !(standaloneEvidence && options.format === 'json' && !options.uiPatternDraftPackRoot)) {
    throw new ConfigError('--ui-pattern-handoff-from requires patterns evidence-review --format json in a separate successor stage');
  }
  if (options.uiPatternReplacementProposal && ((!evidenceDraft && !scopedPatternAudit) || options.uiPatternHandoffFrom)) {
    throw new ConfigError('--ui-pattern-replacement-proposal requires staged evidence inspection or scoped pattern audit, without handoff');
  }
  if (options.uiPatternReplacementPolicy && !options.uiPatternReplacementProposal) {
    throw new ConfigError('--ui-pattern-replacement-policy requires an exact staged replacement proposal');
  }
  if (options.uiPatternSupplementalProof &&
      !scopedPatternAudit && !(standaloneEvidence && options.format === 'json' && options.uiPatternReplacementPolicy)) {
    throw new ConfigError('--ui-pattern-supplemental-proof requires the prospective JSON check or scoped pattern audit');
  }
  if (options.uiPatternAssessments && !evidenceDraft) {
    throw new ConfigError('Model suggestions require patterns evidence-review or review --staged-evidence');
  }
  if (options.reviewWorkspaceSession && !(standaloneEvidence && options.format === 'text')) {
    throw new ConfigError('The Review workspace link requires an interactive patterns evidence-review');
  }
  if (
    options.uiPatternReviewOutput &&
    !(command === 'patterns' && sub === 'migrate-semantic-review')
  ) {
    throw new ConfigError(
      '--ui-pattern-review-output is only valid with patterns migrate-semantic-review',
    );
  }
  if (options.uiPatternOutputDir && !patternRefresh) {
    throw new ConfigError('--ui-pattern-output-dir is only valid with patterns attach-visuals or migrate-semantic-review');
  }
  if (options.uiPatternManifest && !patternRefresh) {
    throw new ConfigError('--ui-pattern-manifest is only valid with patterns attach-visuals or migrate-semantic-review');
  }
  if (options.uiPatternPriorPackRoot && !auditContinuity &&
      !(patternRefresh && options.uiPatternOutputDir && (options.uiPatternManifest || evidenceDiscovery))) {
    throw new ConfigError('--ui-pattern-prior-pack-root requires staged pattern refresh with --ui-pattern-output-dir and an explicit new --ui-pattern-manifest, or audit/completion with both --ui-pattern-bundle and the original --ui-pattern-review');
  }
  if (options.uiPatternBundle && !(patternRefresh || reviewAudit || reviewApp)) {
    throw new ConfigError('--ui-pattern-bundle is only valid with pattern refresh, the review app, or review audit/rerun commands');
  }
  if (options.uiPatternReview && !(command === 'review' || patternRefresh)) {
    throw new ConfigError('--ui-pattern-review is only valid with review or pattern refresh');
  }
  if (options.uiPatternHistoryRoot && !(command === 'review' || patternRefresh)) {
    throw new ConfigError('--ui-pattern-history-root is only valid with review or pattern refresh');
  }
  if (options.uiPatternBundle && options.uiPatternReview && !auditContinuity) {
    throw new ConfigError('Select either --ui-pattern-bundle or --ui-pattern-review, not both');
  }
  if (patternRefresh && !options.uiPatternOutputDir &&
      (options.uiPatternReview || options.uiPatternBundle || options.uiPatternManifest || options.uiPatternHistoryRoot)) {
    throw new ConfigError('Explicit pattern refresh requires --ui-pattern-output-dir to keep saved authority unchanged');
  }
  if (options.uiPatternOutputDir && options.uiPatternReviewOutput) {
    throw new ConfigError('--ui-pattern-output-dir cannot be combined with legacy --ui-pattern-review-output');
  }
  if (command === 'help') {
    if (sub === 'advanced') io.out.write(ADVANCED_USAGE);
    else if (sub === 'setup') io.out.write(SETUP_HELP);
    else if (sub === 'check') io.out.write(CHECK_HELP);
    else if (sub === 'report') io.out.write(REPORT_HELP);
    else if (sub === 'review') io.out.write(REVIEW_HELP);
    else if (sub) throw new ConfigError(`unknown help topic ${sub}`);
    else io.out.write(USAGE);
    return 0;
  }
  if (options.help) {
    if (!command) io.out.write(USAGE);
    else if (command === 'setup') io.out.write(SETUP_HELP);
    else if (command === 'review') io.out.write(REVIEW_HELP);
    else if (command === 'check') io.out.write(CHECK_HELP);
    else if (command === 'report') io.out.write(REPORT_HELP);
    else io.out.write(ADVANCED_USAGE);
    return 0;
  }
  if (command !== 'review') {
    const option = Object.keys(REVIEW_OPTIONS).find((name) => {
      if (evidenceDraft && name === 'port') return false;
      const value = options[name];
      return Array.isArray(value)
        ? value.length > 0
        : value !== null && value !== false;
    });
    if (option) throw new ConfigError(`${REVIEW_OPTIONS[option]} is only valid with review`);
  }
  if (command === 'review' && sub !== 'stage-definition' && options.replacePendingReviewSha256 !== null) {
    throw new ConfigError('--replace-pending-review-sha256 is only valid with review stage-definition');
  }
  if (command === 'setup') return setupCommand(options, io);
  if (options.proposalExplicit) {
    throw new ConfigError('--proposal is only valid with setup');
  }
  if (command === 'review' && sub === 'audit') return reviewAuditCommand(options, io);
  if (
    command === 'review' &&
    ['rerun-start', 'rerun-complete'].includes(sub)
  ) {
    return reviewRerunCommand(options, io);
  }
  if (command === 'review') {
    return reviewCommand(options, io, {
      audit: options.base ? (stage, signal, timing) => verifyReviewAuditInWorker(
        scopedAuditApp ? { ...options, archivedPatternReview: true } : options,
        scopedAuditApp ? null : stage, signal, timing,
      ) : null,
      prepareStagedEvidence: options.stagedEvidence ? () => prepareWorkspaceEvidence(
        scopedAuditApp ? { ...options, uiPatternBundle: null } : options,
      ) : null,
    });
  }
  if (command === 'discover') return discoverCommand(options, io);
  if (command === 'interfaces') return interfacesCommand(options, io);
  if (command === 'baseline') return baselineCommand(options, io);
  if (command === 'visual') return visualCommand(options, io);
  if (command === 'authoritative') return authoritativeCommand(options, io);
  if (command === 'collector') return collectorCommand(options, io);
  if (!['catalog', 'patterns', 'check', 'report'].includes(command)) {
    throw new ConfigError(`unknown command ${command ?? '(none)'}\n${USAGE}`);
  }
  if ((command === 'catalog' || command === 'check' || command === 'report') && sub) {
    throw new ConfigError(`unexpected argument ${sub}`);
  }
  if (options.typescript) {
    throw new ConfigError('--typescript is only valid with discover');
  }
  if (options.format === 'markdown' && command !== 'report') {
    throw new ConfigError('--format markdown is only valid with report or baseline inspect/diff');
  }
  if (options.journeyReport) {
    throw new ConfigError('--journey-report is only valid with review audit');
  }
  if (options.visualCandidate) {
    throw new ConfigError('--visual-candidate is only valid with review audit');
  }
  if (options.candidate) throw new ConfigError('--candidate is only valid with discover or collector doctor');
  if (options.contextEnvelopes.length > 0 && !advisoryPatterns && !scopedPatternAudit) {
    throw new ConfigError('--context-envelope is only valid with collector doctor');
  }
  if (options.baseline) throw new ConfigError('--baseline is only valid with baseline diff');
  if (options.reviewer || options.reviewedAt || options.rationale) {
    throw new ConfigError('approval options are only valid with baseline promote');
  }
  if (options.strict && command !== 'catalog' && command !== 'check') {
    throw new ConfigError('--strict is only valid with catalog or check');
  }
  if (options.acceptGrowth && !(command === 'patterns' && sub === 'update')) {
    throw new ConfigError('--accept-growth is only valid with patterns update');
  }
  if (
    options.shards ||
    options.visuals ||
    options.floorShards ||
    options.floorVisuals ||
    options.producerManifest ||
    options.policyChanges ||
    options.candidateSha ||
    options.project !== 'chromium' ||
    options.browser !== 'chromium' ||
    options.profile !== 'Desktop Chrome' ||
    options.repetitions !== 3
  ) {
    throw new ConfigError('authoritative run options are only valid with authoritative');
  }
  const trust = resolveTrustedRevision(options.root, options.base);
  const config = loadConfig(options.root, trust);
  const ts = loadTypeScript();
  switch (command) {
    case 'catalog':
      return catalogCommand(ts, config, trust, options, io);
    case 'patterns':
      return patternsCommand(sub, ts, config, trust, options, io);
    case 'check':
      return checkCommand(ts, config, trust, options, io);
    case 'report':
      return reportCommand(ts, config, trust, options, io);
  }
  throw new ConfigError(`unknown command ${command}`);
}

function authoritativeCommand(options, io) {
  const [, sub] = options.positional;
  if (sub) throw new ConfigError(`unexpected argument ${sub}`);
  if (options.format !== 'json') {
    throw new ConfigError('authoritative requires --format json');
  }
  if (
    options.typescript ||
    options.strict ||
    options.acceptGrowth ||
    options.candidate ||
    options.baseline ||
    options.reviewer ||
    options.reviewedAt ||
    options.rationale
  ) {
    throw new ConfigError('authoritative accepts only trusted run options');
  }
  try {
    const producer = options.producerManifest
      ? JSON.parse(readFileSync(resolve(options.producerManifest), 'utf8'))
      : null;
    const policyChanges = options.policyChanges
      ? JSON.parse(readFileSync(resolve(options.policyChanges), 'utf8'))
      : [];
    if (!Array.isArray(policyChanges)) {
      throw new ConfigError('--policy-changes must contain a JSON array');
    }
    const bundle = createAuthoritativeAdvisory({
      root: options.root,
      base: options.base,
      candidate: options.candidateSha,
      shards: options.shards,
      visuals: options.visuals,
      floorShards: options.floorShards,
      floorVisuals: options.floorVisuals,
      producer,
      policyChanges,
      project: options.project,
      browser: options.browser,
      profile: options.profile,
      repetitions: options.repetitions,
    });
    io.out.write(`${JSON.stringify(bundle, null, 2)}\n`);
    return 0;
  } catch (error) {
    if (error instanceof AuthoritativeUpgradeError) throw error;
    if (error instanceof ConfigError) throw error;
    throw new ConfigError(`authoritative advisory: ${error.message}`);
  }
}

function collectorCommand(options, io) {
  const [, sub] = options.positional;
  if (sub !== 'doctor') {
    throw new ConfigError(`unknown collector command ${sub ?? '(none)'}`);
  }
  if (!options.candidate) {
    throw new ConfigError('collector doctor requires --candidate');
  }
  if (options.format === 'markdown') {
    throw new ConfigError('collector doctor supports text or json output');
  }
  const readJson = (path, label) => {
    const full = resolveExistingRepositoryPath(
      options.root,
      path,
      label,
    );
    try {
      return JSON.parse(readFileSync(full, 'utf8'));
    } catch (error) {
      throw new ConfigError(`${label} is not valid JSON: ${error.message}`);
    }
  };
  const result = inspectUiPatternCollectorConformance({
    candidate: readJson(options.candidate, 'collector candidate'),
    envelopes: options.contextEnvelopes.map((path, index) =>
      readJson(path, `context envelope ${index + 1}`),
    ),
  });
  if (options.format === 'json') {
    io.out.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    io.out.write(
      [
        `ux-guard collector doctor: ${result.status}`,
        `Capability: ${result.level}`,
        `Static discovery: ${result.capabilities.staticDiscovery ? 'supported' : 'absent'}`,
        `Checkpoint context: ${result.capabilities.checkpointContext ? 'supported' : 'absent'}`,
        `Element proof: ${result.capabilities.elementProof ? 'supported' : 'fail-closed'}`,
        `Observations: ${result.counts.observations}; attested proof: ${result.counts.attestedElementProof}; rejected proof: ${result.counts.rejectedElementProof}`,
      ].join('\n') + '\n',
    );
  }
  return result.status === 'failed-closed' ? 1 : 0;
}

function reviewAuditCommand(options, io) {
  const [, sub, extra] = options.positional;
  if (sub !== 'audit' || extra) {
    throw new ConfigError(`unexpected argument ${extra ?? sub ?? '(none)'}`);
  }
  if (!options.base) {
    throw new ConfigError('review audit requires --base with an explicit trusted revision');
  }
  if (!['json', 'markdown'].includes(options.format)) {
    throw new ConfigError('review audit requires --format json or markdown');
  }
  if (
    options.strict ||
    options.acceptGrowth ||
    options.typescript ||
    options.draft ||
    options.catalog ||
    options.replaceCatalogSha256 ||
    options.port !== null ||
    options.sessionFile !== null ||
    options.watch ||
    options.noOpen ||
    (options.rerunMarker !== null && !options.rerunStage) ||
    options.baseline ||
    options.reviewer ||
    options.reviewedAt ||
    options.rationale ||
    options.shards ||
    options.visuals ||
    options.floorShards ||
    options.floorVisuals ||
    options.producerManifest ||
    options.policyChanges ||
    options.candidateSha ||
    options.project !== 'chromium' ||
    options.browser !== 'chromium' ||
    options.profile !== 'Desktop Chrome' ||
    options.repetitions !== 3
  ) {
    throw new ConfigError('review audit accepts only review paths, --base, evidence paths, and output format');
  }

  const audit = evaluateSavedReviewAudit(options);
  if (options.format === 'json') {
    io.out.write(`${JSON.stringify(audit, null, 2)}\n`);
  } else {
    io.out.write(renderReviewAuditMarkdown(audit));
  }
  return 0;
}

function reviewRerunCommand(options, io) {
  const [, sub, extra] = options.positional;
  if (!['rerun-start', 'rerun-complete'].includes(sub) || extra) {
    throw new ConfigError(`unexpected argument ${extra ?? sub ?? '(none)'}`);
  }
  if (!options.base) {
    throw new ConfigError(
      `review ${sub} requires --base with an explicit trusted revision`,
    );
  }
  if (options.format !== 'json') {
    throw new ConfigError(`review ${sub} requires --format json`);
  }
  if (
    options.strict ||
    options.acceptGrowth ||
    options.typescript ||
    options.draft ||
    options.catalog ||
    options.replaceCatalogSha256 ||
    options.port !== null ||
    options.sessionFile !== null ||
    options.watch ||
    options.noOpen ||
    options.baseline ||
    options.reviewer ||
    options.reviewedAt ||
    options.rationale ||
    options.shards ||
    options.visuals ||
    options.floorShards ||
    options.floorVisuals ||
    options.producerManifest ||
    options.policyChanges ||
    options.candidateSha ||
    options.project !== 'chromium' ||
    options.browser !== 'chromium' ||
    options.profile !== 'Desktop Chrome' ||
    options.repetitions !== 3
  ) {
    throw new ConfigError(
      `review ${sub} accepts only review paths, --rerun-marker, --base, evidence paths, and JSON output`,
    );
  }
  if (options.rerunStage) requireExplicitRerunStagePaths(options);
  const { context, frozenState, authority } = loadSavedReviewAuthority(options);
  const markerPath = options.rerunMarker ?? reviewRerunMarkerPath(context.reviewPath);
  if (sub === 'rerun-start') {
    const marker = startReviewRerun({
      root: options.root, markerPath, authority, activeCatalogPath: frozenState.catalog.path,
      assessmentStage: options.rerunStage,
    });
    io.out.write(`${JSON.stringify({ command: 'review rerun-start', markerPath, marker }, null, 2)}\n`);
    return 0;
  }
  let recheckProofInputs;
  const audit = evaluateSavedReviewAudit(options, null, (recheck) => { recheckProofInputs = recheck; });
  const latest = loadSavedReviewAuthority(options).authority;
  if (latest.savedReview.sha256 !== audit.provenance.review.sha256 ||
      latest.candidate.sha256 !== audit.provenance.candidate.sha256 ||
      latest.inactivePreview.sha256 !== audit.provenance.preview.sha256 ||
      latest.trustedBase.commit !== audit.provenance.trustedBase.commit ||
      authority.savedReview.sha256 !== latest.savedReview.sha256) {
    throw new ConfigError('saved review inputs changed while evaluating the rerun');
  }
  if (options.rerunStage) {
    const staged = loadReviewAssessmentStage({
      context,
      trust: resolveTrustedRevision(options.root, options.base),
      markerPath, stage: options.rerunStage,
    });
    if (sha256(staged.receipt) !== sha256(audit.provenance.assessmentRefresh)) {
      throw new ConfigError('staged assessment changed while evaluating the rerun');
    }
  }
  recheckProofInputs?.();
  const marker = completeReviewRerun({ root: options.root, markerPath, audit, review: context.review });
  io.out.write(
    `${JSON.stringify(
      {
        command: `review ${sub}`,
        markerPath,
        marker,
      },
      null,
      2,
    )}\n`,
  );
  return 0;
}

function requireExplicitRerunStagePaths(options) {
  if (!options.base || !options.candidate || !options.review || !options.preview) {
    throw new ConfigError('--rerun-stage requires explicit --base, --candidate, --review and --preview');
  }
}

function loadSavedReviewAuthority(options) {
  const paths = {
    candidatePath: options.candidate ?? DEFAULT_REVIEW_PATHS.candidate,
    reviewPath: options.review ?? DEFAULT_REVIEW_PATHS.review,
    previewPath: options.preview ?? DEFAULT_REVIEW_PATHS.preview,
    explicitCandidate: options.candidate !== null,
  };
  const context = loadReviewContext(options.root, paths);
  return { context, ...readReviewRerunAuthority(context, options.base) };
}

function verifyReviewAuditInWorker(options, stage, signal, timing) {
  // The verifier only needs the opened stage's immutable evidence coordinates;
  // don't send a mutable Review context, reload functions or session state.
  const evidenceStage = stage && {
    plan: { binding: stage.plan.binding },
    archivedReview: stage.archivedReview,
    retirementPolicyPath: stage.retirementPolicyPath,
  };
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./review-audit-worker.mjs', import.meta.url), {
      workerData: { options, evidenceStage },
    });
    const abort = () => {
      void worker.terminate();
      reject(signal.reason);
    };
    worker.once('exit', () => {
      signal.removeEventListener('abort', abort);
      reject(new Error('Audit verifier exited without a result'));
    });
    worker.once('error', reject);
    worker.once('message', ({ audit, error, phases }) => {
      if (error) reject(error.expected ? new ConfigError(error.message) : new Error(error.message));
      else {
        timing.include(phases);
        resolve(audit);
      }
    });
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

export function evaluateSavedReviewAudit(options, evidenceStage = null, registerRecheck, timing) {
  const { context, frozenState, previewFile, trust, config, trustedCatalogText } = loadSavedReviewAuthority(options);
  let staged;
  if (options.rerunStage) {
    requireExplicitRerunStagePaths(options);
    staged = loadReviewAssessmentStage({
      context, trust, stage: options.rerunStage,
      markerPath: options.rerunMarker ?? reviewRerunMarkerPath(context.reviewPath),
    });
  }
  timing?.checkpoint('audit-assessment');
  const state = staged?.plan.state ?? frozenState;
  const ts = loadTypeScript();
  const surfaces = loadSurfaces(ts, options.root, config);
  const trustedCatalogDocument = parseYamlSubset(trustedCatalogText);
  const trustedPolicy = catalogPolicy(trustedCatalogDocument);
  const activeCatalog = evaluateCatalogReport(
    validateCatalog(trustedCatalogDocument, surfaces),
    trustedPolicy.inventory,
    false,
  );
  const previewReport = validateCatalog(parseYamlSubset(state.catalog.text), surfaces);
  const previewCatalog = evaluateCatalogReport(
    previewReport,
    trustedPolicy.inventory,
    false,
  );
  const patterns = evaluatePatternScan(ts, config, trust, options);
  timing?.checkpoint('audit-scan');
  const archivedStageRoot = evidenceStage?.archivedReview && evidenceStage.plan.binding.prior.root;
  const uiPatternContext = selectedUiPatternContext(archivedStageRoot
    ? archivedUiPatternOptions(options, archivedStageRoot) : options);
  let advisoryPatterns;
  let scopedPatterns;
  if (uiPatternContext.status === 'ready') {
    if (options.uiPatternBundle && !options.uiPatternReplacementPolicy &&
        readRepositoryFile(options.root, scopedPatternProofPath(options.uiPatternBundle), 'Scoped pattern audit proof')) {
      throw new ConfigError('A scoped pattern bundle requires its original exact proof inputs');
    }
    const stagedPatterns = options.uiPatternBundle || uiPatternContext.review.evidenceRetirementHistory?.length;
    if (evidenceStage) {
      // Integrated Evidence selects the saved catalog and its archived proof.
      // It is not a request to audit a refreshed catalog or to use that
      // archive's report/policy as the current audit inputs.
      const { candidate, savedReview, current, prior } = evidenceStage.plan.binding;
      if (uiPatternContext.paths.candidate !== candidate.path ||
          uiPatternContext.candidateSha256 !== candidate.sha256) {
        throw new ConfigError('Saved UI-pattern candidate changed since opening Review; restart before auditing');
      }
      if (uiPatternContext.paths.review !== savedReview.path || uiPatternContext.reviewSha256 !== savedReview.sha256) {
        throw new ConfigError('Archived UI-pattern review changed since opening Evidence; restart before auditing');
      }
      const policyPath = evidenceStage.retirementPolicyPath;
      verifyStagedUiPatternEvidence(uiPatternContext, {
        packRoot: prior.root, archived: true, policyPath, verifyAllDom: true,
      });
      uiPatternContext.evidenceRoot = prior.root;
      uiPatternContext.retirementPolicyPath = policyPath;
      const { manifest } = readUiPatternEvidencePack(current.root, { visualManifest: current.manifest });
      readBoundUiPatternJourneyPolicy(current.root, policyPath, manifest, 'Current staged evidence');
    } else if (stagedPatterns || uiPatternContext.candidate.visualManifest?.selectPickerReferences?.length) {
      verifyStagedUiPatternEvidence(uiPatternContext, {
        reportPath: options.journeyReport ?? config.journeys?.report, policyPath: config.journeys?.policy,
        trust,
        verifyAllDom: Boolean(options.uiPatternPriorPackRoot),
      });
    }
    if (options.uiPatternReplacementPolicy && !evidenceStage) {
      if (options.uiPatternManifest && options.uiPatternManifest !== uiPatternContext.candidate.visualManifest?.path) {
        throw new ConfigError('Open Evidence and scoped Audit must select the same Browser manifest');
      }
      scopedPatterns = scopedPatternRefresh(patterns.scan, config, options, {
        manifest: uiPatternContext.candidate.visualManifest?.path,
        outputCandidate: uiPatternContext.paths.candidate,
      });
      if (serializeUiPatternArtifact(scopedPatterns.candidate) !== serializeUiPatternArtifact(uiPatternContext.candidate) ||
          serializeUiPatternArtifact(scopedPatterns.review) !== serializeUiPatternArtifact(uiPatternContext.review) ||
          readRepositoryFile(options.root, scopedPatternProofPath(options.uiPatternBundle), 'Scoped pattern audit proof')?.text !==
            serializeUiPatternArtifact(scopedPatterns.provenance)) {
        throw new ConfigError('Scoped pattern bundle does not match the rederived candidate, review and bound proof');
      }
      if (scopedPatterns.commit !== staged?.plan.candidate.source.commit || scopedPatterns.base !== trust.commit) {
        throw new ConfigError('Scoped pattern audit Browser report does not bind the exact assessment checkout and trusted base');
      }
      uiPatternContext.evidenceDraftSha256 = scopedPatterns.receiptSha256;
      uiPatternContext.continuities = scopedPatterns.continuities;
    } else if (options.uiPatternPriorPackRoot && !evidenceStage) {
      const previous = selectedUiPatternContext({ ...options, uiPatternBundle: null });
      const priorRoot = priorUiPatternPackRoot(options);
      verifyStagedUiPatternEvidence(previous, {
        policyPath: config.journeys?.policy, packRoot: priorRoot, archived: true, verifyAllDom: true,
      });
      uiPatternContext.retirementPolicyPath = config.journeys?.policy;
      let expectedReview = prepareStagedUiPatternReview(previous, uiPatternContext.candidate,
        uiPatternContext.paths.candidate);
      let replacements = [];
      if (options.uiPatternEvidenceDraft) {
        const { next: proposed } = planStagedUiPatternRefresh('migrate-semantic-review', patterns.scan, config, {
          ...options, uiPatternBundle: null, uiPatternOutputDir: options.uiPatternBundle,
          uiPatternManifest: uiPatternContext.candidate.visualManifest?.path,
        });
        if (serializeUiPatternArtifact(proposed.candidate) !== serializeUiPatternArtifact(uiPatternContext.candidate)) {
          throw new ConfigError('Staged pattern candidate does not match the rederived discovery and current pack');
        }
        const draft = resolveUiPatternEvidenceDraft(options, previous, proposed, priorRoot);
        ({ review: expectedReview, replacements } = draft);
        uiPatternContext.discovery = proposed.discovery;
        uiPatternContext.evidenceDraftSha256 = draft.receiptSha256;
        if (options.advisoryPatternReceiptSha256) {
          advisoryPatterns = buildAdvisoryPatternBundle(options, config, previous,
            { ...proposed, review: draft.review }, priorRoot, draft);
          for (const [path, text] of advisoryPatterns.outputs) {
            if (readRepositoryFile(options.root, path, 'UI-pattern advisory artifact')?.text !== text) {
              throw new ConfigError(`Advisory pattern artifact ${path} is missing or differs from its verified rebuild`);
            }
          }
        }
      }
      if (serializeUiPatternArtifact(expectedReview) !== serializeUiPatternArtifact(uiPatternContext.review)) {
        throw new ConfigError('Staged pattern review does not preserve the explicitly selected saved authority');
      }
      uiPatternContext.continuities = advisoryPatterns?.continuities ?? [
        ...verifyUiPatternLocalIdContinuities(uiPatternContext, previous, priorRoot), ...replacements,
      ];
      refreshUiPatternContext(previous);
    }
    const retired = scopedPatterns?.retirements ?? advisoryPatterns?.retirements ??
      (stagedPatterns ? verifyUiPatternRefreshApprovals(uiPatternContext) : []);
    const currentCandidate = createUiPatternCandidate({
      scan: patterns.scan,
      config,
      baseline: patterns.baseline,
      source: {
        type: 'current-audit-scan',
        configuration: CONFIG_FILE,
        baseline: config.patterns.baseline,
      },
    });
    const reviewedCatalog = advisoryPatterns?.catalog ?? createUiPatternCatalog(
      uiPatternContext.candidate,
      uiPatternContext.review,
    );
    patterns.uiPatterns = {
      provenance: {
        candidate: {
          path: uiPatternContext.paths.candidate,
          canonicalHash: uiPatternContext.candidate.canonicalHash,
          visualManifest:
            structuredClone(
              uiPatternContext.candidate.visualManifest ?? null,
            ),
          contextCoverage:
            structuredClone(
              uiPatternContext.candidate.contextCoverage ?? null,
            ),
        },
        review: {
          path: uiPatternContext.paths.review,
          canonicalHash: uiPatternContext.review.canonicalHash,
          revision: uiPatternContext.review.revision,
          ...(uiPatternContext.evidenceDraftSha256 ? { stagedEvidenceDraftSha256: uiPatternContext.evidenceDraftSha256 } : {}),
          ...(retired.length ? { verifiedProofRetirements: retired } : {}),
          ...(uiPatternContext.continuities?.length
            ? { verifiedLocalIdContinuities: uiPatternContext.continuities } : {}),
          ...(scopedPatterns ? { scopedEvidence: scopedPatterns.provenance } : {}),
        },
        catalog: {
          path: advisoryPatterns?.paths.catalog ?? uiPatternContext.paths.preview,
          canonicalHash: reviewedCatalog.canonicalHash,
          active: false,
        },
        ...(advisoryPatterns ? {
          evidence: reviewedCatalog.evidence,
          compliance: {
            path: advisoryPatterns.paths.compliance,
            sha256: sha256(serializeUiPatternArtifact(advisoryPatterns.compliance)),
          },
        } : {}),
      },
      catalog: reviewedCatalog,
      compliance: advisoryPatterns?.compliance ?? uiPatternCompliance(reviewedCatalog, currentCandidate, {
        resolvePickerSource: pickerSourceDigests(options.root),
      }),
    };
  } else {
    patterns.uiPatterns = {
      provenance: null,
      catalog: null,
      compliance: null,
    };
  }
  timing?.checkpoint('audit-pattern-proof');
  const journeys = evaluateJourneys(
    config,
    trust,
    {
      ...options,
      auditEvidence: true,
    },
    previewReport,
  );
  const reviewedInterfaceTargets = loadReviewedInterfaceTargets(
    config,
    options.root,
    journeys.policy,
  );
  const interfaceEvidence = loadInterfaceEvidence(
    options.root,
    options.interfaceEvidence,
    reviewedInterfaceTargets,
  );
  const boundPatterns = scopedPatterns ?? advisoryPatterns;
  if (boundPatterns &&
      (journeys.summary.evidence.status !== 'compatible' ||
       interfaceEvidence.length !== 3 ||
       !['browser-ui', 'agentic', 'api'].every((id) => interfaceEvidence.some(({ provenance, evaluations }) =>
         provenance.interfaceId === id && evaluations.length > 0 &&
         provenance.trust.repository.commit === boundPatterns.commit &&
         evaluations.every((evaluation) => evaluation.binding.variants.every(({ status }) =>
           status !== 'infrastructure-error')))))) {
    throw new ConfigError('Pattern audit requires compatible Browser journeys and all three independent interface reports from the same checkout');
  }
  timing?.checkpoint('audit-interface-evidence');

  let visuals = {
    rollout: 'advisory',
    status: 'not-evaluated',
    reason: 'No explicit current visual candidate was supplied to review audit.',
  };
  if (options.visualCandidate) {
    try {
      visuals = evaluateVisuals(config, trust, options);
    } catch (error) {
      if (!(error instanceof VisualContractError)) throw error;
      visuals = {
        rollout: 'advisory',
        status: 'not-evaluated',
        reason: error.message,
      };
    }
  }
  const verdict =
    journeys.summary.evidence.status === 'compatible'
      ? evaluateVerdicts(
          previewReport,
          journeys,
          patterns.summary,
          visuals.status === 'not-evaluated' ? undefined : visuals,
        )
      : null;
  const interfaceIntent = config.interfaces?.intent
    ? parseInterfaceIntent(
        readTrusted(options.root, config.interfaces.intent, trust),
      )
    : null;
  const audit = createReviewAudit({
    context,
    state,
    trust,
    previewFile,
    assessmentRefresh: staged?.receipt,
    activeCatalog,
    previewCatalog,
    patterns,
    journeys,
    visuals,
    verdict,
    interfaceIntent,
    interfaceEvidence,
  });
  timing?.checkpoint('audit-model');
  if (scopedPatterns) {
    const previewSha256 = uiPatternContext.previewSha256;
    const verify = () => {
      scopedPatterns.verifyInputs();
      refreshUiPatternContext(uiPatternContext);
      if (uiPatternContext.previewSha256 !== previewSha256 ||
          readRepositoryFile(options.root, scopedPatternProofPath(options.uiPatternBundle), 'Scoped pattern audit proof')?.text !==
            serializeUiPatternArtifact(scopedPatterns.provenance) ||
          interfaceEvidence.some(({ provenance }) => readRepositoryFile(options.root, provenance.path,
            'Scoped pattern audit interface report')?.sha256 !== provenance.sha256)) {
        throw new ConfigError('Scoped pattern bundle or interface evidence changed during Audit verification');
      }
    };
    verify();
    registerRecheck?.(verify);
  }
  timing?.checkpoint('audit-proof-recheck');
  return audit;
}

function loadInterfaceEvidence(root, paths = [], targetSource = null) {
  const results = [];
  const identities = new Set();
  for (const path of paths) {
    let text;
    let report;
    try {
      text = readTrusted(root, path, null);
      report = parseInterfaceEvidenceReport(text);
    } catch (error) {
      if (error instanceof ConfigError) throw error;
      throw new ConfigError(`${path}: ${error.message}`);
    }
    const evaluations = interfaceEvidenceEvaluations(report, {
      path,
      sha256: sha256(text),
      targets: targetSource?.targets ?? null,
      targetProvenance: targetSource?.provenance ?? null,
    });
    for (const evaluation of evaluations) {
      const identity = `${evaluation.useCaseId}\0${evaluation.interfaceId}`;
      if (identities.has(identity)) {
        throw new ConfigError(
          `interface evidence repeats ${evaluation.useCaseId}/${evaluation.interfaceId}`,
        );
      }
      identities.add(identity);
    }
    results.push({
      provenance: {
        path,
        sha256: sha256(text),
        canonicalHash: report.canonicalHash,
        interfaceId: report.interfaceId,
        producer: structuredClone(report.producer),
        trust: {
          status: report.approval.status,
          provenance: 'local-candidate',
          repository: structuredClone(report.repository),
          reason:
            'Produced locally from uncommitted assessment or harness code rather than by a pinned CI producer bound to a reviewed commit or artifact.',
        },
      },
      evaluations,
    });
  }
  return results;
}

function setupCommand(options, io) {
  const [, sub] = options.positional;
  if (sub) throw new ConfigError(`unexpected argument ${sub}`);
  if (options.base) throw new ConfigError('setup inspects the working tree; do not pass --base');
  if (options.format === 'markdown') {
    throw new ConfigError('--format markdown is not valid with setup; use text or json');
  }
  if (
    options.strict ||
    options.acceptGrowth ||
    options.candidate ||
    options.baseline ||
    options.reviewer ||
    options.reviewedAt ||
    options.rationale ||
    options.shards ||
    options.visuals ||
    options.floorShards ||
    options.floorVisuals ||
    options.producerManifest ||
    options.policyChanges ||
    options.candidateSha ||
    options.project !== 'chromium' ||
    options.browser !== 'chromium' ||
    options.profile !== 'Desktop Chrome' ||
    options.repetitions !== 3
  ) {
    throw new ConfigError('setup accepts only --root, --proposal, --format, and --typescript');
  }
  if (existsSync(join(options.root, CONFIG_FILE))) {
    throw new ConfigError(
      `${CONFIG_FILE} already exists; setup never replaces active policy. Run ux-guard check instead`,
    );
  }

  let report;
  try {
    report = discoverProject(options.root, options.typescript);
  } catch (error) {
    if (
      error instanceof ConfigError &&
      [
        'discover found no tsconfig files',
        'discover found no non-test JSX or TSX source files',
      ].includes(error.message)
    ) {
      const result = setupEvidenceGap(options.proposal, error.message);
      writeSetupResult(result, options.format, io);
      return 0;
    }
    throw error;
  }

  const proposal = setupProposalFromDiscovery(report);
  writeCandidate(options.root, options.proposal, proposal, 'setup review file');
  const result = setupResult(report, options.proposal);
  writeSetupResult(result, options.format, io);
  return 0;
}

function setupResult(report, proposalPath) {
  const assessment = assessSetup(report);
  return {
    kind: 'ux-guard-setup-result',
    version: 1,
    command: 'setup',
    status: 'review-required',
    exitCode: 0,
    inspected: {
      status: 'complete',
      uiSourceFiles: report.observed.files,
      sourceRoots: report.observed.sourceRoots.map(
        ({ path, productionFiles }) => ({ path, uiSourceFiles: productionFiles }),
      ),
      tsconfigs: report.inputs.tsconfigs,
      componentLibraries: report.observed.componentLibraries.map(({ module }) => module),
      iconLibraries: report.observed.iconLibraries.map(({ module }) => module),
      signals: ['component use', 'control props', 'icons', 'styling', 'pattern debt'],
    },
    results: assessment,
    proposal: {
      status: 'unapproved',
      path: proposalPath,
      written: true,
    },
    safety: {
      observedUsageApproved: false,
      policyCreated: false,
      baselineCreated: false,
      waiversCreated: false,
      enforcementEnabled: false,
      filesWritten: [proposalPath],
    },
    nextAction: setupNextAction(assessment, proposalPath),
  };
}

function setupEvidenceGap(proposalPath, reason) {
  return {
    kind: 'ux-guard-setup-result',
    version: 1,
    command: 'setup',
    status: 'insufficient-evidence',
    exitCode: 0,
    inspected: {
      status: 'incomplete',
      uiSourceFiles: 0,
      sourceRoots: [],
      tsconfigs: [],
      componentLibraries: [],
      iconLibraries: [],
      signals: [],
    },
    results: {
      good: [],
      needsAttention: [],
      unknown: [
        reason,
        'UX conventions, workflow coverage, and regression from main could not be evaluated.',
      ],
    },
    proposal: {
      status: 'not-created',
      path: proposalPath,
      written: false,
    },
    safety: {
      observedUsageApproved: false,
      policyCreated: false,
      baselineCreated: false,
      waiversCreated: false,
      enforcementEnabled: false,
      filesWritten: [],
    },
    nextAction: [
      '1. Add or point ux-guard to a TypeScript UI project with non-test JSX or TSX source, then run ux-guard setup again.',
      'No policy, baseline, waiver, or enforcement was activated.',
    ].join('\n'),
  };
}

function assessSetup(report) {
  const good = [`Inspected ${report.observed.files} non-test UI source files.`];
  const needsAttention = [];
  for (const rule of DEBT_RULES) {
    const locations = Object.entries(report.observed.debt[rule])
      .map(([path, count]) => ({ path, count }))
      .sort((left, right) => left.path.localeCompare(right.path));
    const count = locations.reduce((sum, item) => sum + item.count, 0);
    if (count === 0) {
      good.push(`No ${SETUP_SIGNAL_LABELS[rule]} were observed in the inspected files.`);
    } else {
      needsAttention.push({
        signal: rule,
        summary: `${count} ${SETUP_SIGNAL_LABELS[rule]} observed; review before deciding policy.`,
        count,
        locations,
      });
    }
  }
  const unknown = [
    'Observed conventions have not been approved as policy.',
    'No use-case catalog was inspected, so workflow coverage is unknown.',
    'No trusted baseline was used, so regression from main is unknown.',
    'Enforcement is not enabled.',
  ];
  for (const diagnostic of report.inputs.diagnostics) {
    unknown.push(`${diagnostic.tsconfig}: ${diagnostic.message}`);
  }
  return { good, needsAttention, unknown };
}

function setupNextAction(assessment, reviewPath) {
  const steps = [];
  const missingCatalog = assessment.unknown.some((item) =>
    item.startsWith('No use-case catalog was inspected'),
  );
  const missingBaseline = assessment.unknown.some((item) =>
    item.startsWith('No trusted baseline was used'),
  );
  if (missingCatalog) {
    steps.push(
      'Define the important user workflows and use cases. ' +
        'Agent Skill prompt: "Help me define ux-guard use cases for this repo"',
    );
  }
  if (assessment.needsAttention.length > 0) {
    const findings = plainList(
      assessment.needsAttention.map(({ signal }) => SETUP_SIGNAL_LABELS[signal]),
    );
    steps.push(
      `Review the observed styling and pattern issues (${findings}) and decide which are intentional conventions versus UX debt. ` +
        `Agent Skill prompt: "Review ux-guard's observed ${findings} in this repo and help me decide which are intentional conventions versus UX debt; do not change policy or baselines"`,
    );
  }
  const decision = missingBaseline
    ? 'Decide what should become reviewed policy and prepare the initial baseline.'
    : 'Decide what should become reviewed policy.';
  const approval = missingBaseline
    ? 'Do not activate policy or baseline until a human explicitly approves them.'
    : 'Do not activate policy until a human explicitly approves it.';
  const reviewPrompt = missingBaseline
    ? `Help me review ${reviewPath}, decide what should become reviewed ux-guard policy, and prepare the initial baseline; do not activate anything until I explicitly approve it`
    : `Help me review ${reviewPath} and decide what should become reviewed ux-guard policy; do not activate anything until I explicitly approve it`;
  steps.push(
    `${decision} Use ${reviewPath} as a supporting review file; it contains observed source roots, component and icon usage, pattern counts, and unresolved policy choices. ${approval} ` +
      `Agent Skill prompt: "${reviewPrompt}"`,
  );
  steps.push(
    'After human approval and activation, run ux-guard check. Run ux-guard report after reviewed journey policy and a journey report path are configured.',
  );
  return [
    ...steps.map((step, index) => `${index + 1}. ${step}`),
    'No policy, baseline, waiver, or enforcement was activated.',
  ].join('\n');
}

function plainList(items) {
  if (items.length < 2) return items[0] ?? '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`;
}

function writeSetupResult(result, format, io) {
  if (format === 'json') {
    io.out.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  const lines = ['ux-guard setup', '', 'Inspected'];
  if (result.inspected.status === 'complete') {
    lines.push(
      `  ${result.inspected.uiSourceFiles} non-test UI source files across ${result.inspected.sourceRoots.length} source roots.`,
      `  TypeScript projects: ${result.inspected.tsconfigs.join(', ') || '(none)'}.`,
      `  Component libraries: ${result.inspected.componentLibraries.join(', ') || '(none observed)'}.`,
      `  Icon libraries: ${result.inspected.iconLibraries.join(', ') || '(none observed)'}.`,
      `  Signals: ${result.inspected.signals.join(', ')}.`,
    );
  } else {
    lines.push('  No executable UI source evidence was available.');
  }
  lines.push('', 'Good');
  if (result.results.good.length === 0) {
    lines.push('  Nothing can be confirmed from the available evidence.');
  } else {
    for (const item of result.results.good) lines.push(`  - ${item}`);
  }
  lines.push('', 'Needs attention');
  if (result.results.needsAttention.length === 0) {
    lines.push('  No potential pattern problems were observed in the inspected files.');
  } else {
    for (const item of result.results.needsAttention) {
      lines.push(`  - ${item.summary}`);
      for (const location of item.locations) {
        lines.push(`    ${location.path}: ${location.count}`);
      }
    }
  }
  lines.push('', 'Unknown');
  for (const item of result.results.unknown) lines.push(`  - ${item}`);
  lines.push(
    '',
    'Next steps',
    ...result.nextAction.split('\n').map((line) => `  ${line}`),
  );
  io.out.write(`${lines.join('\n')}\n`);
}

function discoverCommand(options, io) {
  if (options.base) throw new ConfigError('discover audits the working tree; do not pass --base');
  if (options.strict || options.acceptGrowth) throw new ConfigError('--strict and --accept-growth are not valid with discover');
  if (options.baseline || options.reviewer || options.reviewedAt || options.rationale) {
    throw new ConfigError('baseline approval options are not valid with discover');
  }
  if (options.format === 'markdown') {
    throw new ConfigError('--format markdown is only valid with report');
  }
  const [, sub] = options.positional;
  if (!sub) {
    if (options.candidate) throw new ConfigError('--candidate requires discover write-candidate or discover promote');
    const report = discoverProject(options.root, options.typescript);
    if (options.format === 'json') io.out.write(`${JSON.stringify({ discovery: report }, null, 2)}\n`);
    else io.out.write(renderDiscovery(report));
    return 0;
  }
  if (sub === 'write-candidate') {
    if (!options.candidate) throw new ConfigError('discover write-candidate requires --candidate <path>');
    const report = discoverProject(options.root, options.typescript);
    const artifact = candidateFromDiscovery(report);
    writeCandidate(options.root, options.candidate, artifact);
    const emitted = structuredClone(report);
    emitted.approval.filesWritten = true;
    emitted.approval.writtenArtifacts = [options.candidate];
    if (options.format === 'json') {
      io.out.write(
        `${JSON.stringify(
          {
            discovery: emitted,
            lifecycle: {
              action: 'write-candidate',
              status: 'unapproved',
              candidate: options.candidate,
            },
          },
          null,
          2,
        )}\n`,
      );
    } else {
      io.out.write(renderDiscovery(emitted));
      io.out.write(`ux-guard: wrote unapproved candidate ${options.candidate}; human review is required before promotion\n`);
    }
    return 0;
  }
  if (sub === 'promote') {
    if (!options.candidate) throw new ConfigError('discover promote requires --candidate <path>');
    if (options.typescript) throw new ConfigError('discover promote uses the TypeScript path in the reviewed candidate');
    return promoteCandidate(options, io);
  }
  throw new ConfigError(`unknown discover command ${sub}`);
}

function interfacesCommand(options, io) {
  const [, sub, extra] = options.positional;
  if (!['propose', 'inspect'].includes(sub) || extra) {
    throw new ConfigError(`unknown interfaces command ${extra ?? sub ?? '(none)'}`);
  }
  if (!options.candidate) {
    throw new ConfigError(`interfaces ${sub} requires --candidate`);
  }
  if (
    options.base ||
    options.typescript ||
    options.strict ||
    options.acceptGrowth ||
    options.baseline ||
    options.reviewer ||
    options.reviewedAt ||
    options.rationale ||
    options.shards ||
    options.visuals ||
    options.floorShards ||
    options.floorVisuals ||
    options.producerManifest ||
    options.policyChanges ||
    options.candidateSha
  ) {
    throw new ConfigError(
      'interfaces accepts only --root, --candidate, and --format json',
    );
  }
  if (!['text', 'json'].includes(options.format)) {
    throw new ConfigError('interfaces requires --format json when a format is supplied');
  }
  if (sub === 'propose') {
    const config = loadConfig(options.root, null);
    const ts = loadTypeScript();
    const catalog = validateCatalog(
      loadCatalog(options.root, config),
      loadSurfaces(ts, options.root, config),
    );
    const candidate = createInterfaceIntentCandidate(
      catalog.useCases,
    );
    writeLifecycleArtifact(
      options.root,
      options.candidate,
      serializeInterfaceIntent(candidate),
      'interface intent candidate',
    );
    io.out.write(
      `${JSON.stringify(
        {
          status: 'candidate-written',
          path: options.candidate,
          approval: 'candidate',
          useCases: candidate.useCases.length,
          interfaces: 3,
          nextAction:
            'Review applicability and priority, then optionally review stable requirement IDs, explicit interface scope, and evidence/rule bindings; implementation details may remain unknown.',
        },
        null,
        2,
      )}\n`,
    );
    return 0;
  }
  const full = resolveExistingRepositoryPath(
    options.root,
    options.candidate,
    'interface intent candidate',
  );
  const candidate = parseInterfaceIntent(readFileSync(full, 'utf8'));
  io.out.write(serializeInterfaceIntent(candidate));
  return 0;
}

function baselineCommand(options, io) {
  const [, sub] = options.positional;
  if (!['propose', 'inspect', 'diff', 'promote', 'canary'].includes(sub)) {
    throw new ConfigError(`unknown baseline command ${sub ?? '(none)'}`);
  }
  if (options.base) {
    throw new ConfigError('baseline lifecycle commands use explicit artifacts; do not pass --base');
  }
  if (options.typescript || options.strict || options.acceptGrowth) {
    throw new ConfigError('baseline commands do not accept TypeScript, strict, or growth options');
  }
  if (sub === 'canary') {
    if (
      options.candidate ||
      options.baseline ||
      options.reviewer ||
      options.reviewedAt ||
      options.rationale ||
      options.format === 'markdown'
    ) {
      throw new ConfigError('baseline canary does not accept artifact or approval options');
    }
    const canaries = runJourneyComparisonCanaries();
    if (options.format === 'json') {
      io.out.write(
        `${JSON.stringify(
          {
            version: 1,
            command: 'baseline canary',
            status: 'passed',
            exitCode: 0,
            canaries,
          },
          null,
          2,
        )}\n`,
      );
    } else {
      io.out.write(
        'ux-guard: regression, improvement, compatibility, and known-bad comparison canaries passed\n',
      );
    }
    return 0;
  }
  if (!options.candidate) {
    throw new ConfigError(`baseline ${sub} requires --candidate <path>`);
  }
  if (options.format === 'markdown' && !['inspect', 'diff'].includes(sub)) {
    throw new ConfigError('--format markdown is only valid with baseline inspect or diff');
  }
  if (options.baseline && sub !== 'diff') {
    throw new ConfigError('--baseline is only valid with baseline diff');
  }
  const approvalOptions = [options.reviewer, options.reviewedAt, options.rationale];
  if (sub === 'promote') {
    if (approvalOptions.some((value) => !value)) {
      throw new ConfigError(
        'baseline promote requires --reviewer, --reviewed-at, and --rationale',
      );
    }
  } else if (approvalOptions.some(Boolean)) {
    throw new ConfigError('approval options are only valid with baseline promote');
  }

  const config = loadConfig(options.root, null);
  if (!config.journeys?.baseline || !config.journeys?.report) {
    throw new ConfigError('journey baseline and report paths are not configured');
  }
  if (options.candidate === config.journeys.baseline) {
    throw new ConfigError('candidate path must differ from the reviewed baseline path');
  }

  if (sub === 'propose') {
    const policy = parseJourneyPolicy(
      readTrusted(options.root, config.journeys.policy, null),
    );
    const reportText = readTrusted(options.root, config.journeys.report, null);
    const report = parseJourneyReport(reportText);
    const candidate = createJourneyBaselineCandidate({
      report,
      policy,
      reportPath: config.journeys.report,
      reportSha256: sha256(reportText),
      canaries: runJourneyComparisonCanaries(),
    });
    writeLifecycleArtifact(
      options.root,
      options.candidate,
      serializeJourneyBaseline(candidate),
      'baseline candidate',
    );
    if (options.format === 'json') {
      io.out.write(
        `${JSON.stringify(
          {
            version: 1,
            command: 'baseline propose',
            status: 'unapproved',
            exitCode: 0,
            candidate: options.candidate,
            canonicalHash: candidate.canonicalHash,
          },
          null,
          2,
        )}\n`,
      );
    } else {
      io.out.write(
        `ux-guard: wrote unapproved journey baseline candidate ${options.candidate}; owner review is required before promotion\n`,
      );
    }
    return 0;
  }

  const candidate = readLifecycleBaseline(
    options.root,
    options.candidate,
    'baseline candidate',
  );
  if (sub === 'inspect') {
    if (options.format === 'json') io.out.write(serializeJourneyBaseline(candidate));
    else io.out.write(renderJourneyBaselineMarkdown(candidate));
    return 0;
  }
  if (sub === 'diff') {
    const baselinePath = options.baseline ?? config.journeys.baseline;
    let comparison;
    if (!trustedFileExists(options.root, baselinePath, null)) {
      comparison = unavailableJourneyComparison(
        `reviewed baseline ${baselinePath} is not available`,
      );
    } else {
      const reviewed = readLifecycleBaseline(
        options.root,
        baselinePath,
        'reviewed baseline',
      );
      if (reviewed.approval.status !== 'reviewed') {
        throw new ConfigError(`${baselinePath} is not a reviewed baseline`);
      }
      comparison = compareJourneyBaselineEnvelopes(reviewed, candidate);
    }
    if (options.format === 'json') io.out.write(serializeJourneyComparison(comparison));
    else io.out.write(renderJourneyComparisonMarkdown(comparison));
    return 0;
  }

  const reviewed = promoteJourneyBaseline(candidate, {
    reviewer: options.reviewer,
    reviewedAt: options.reviewedAt,
    rationale: options.rationale,
  });
  if (existsSync(join(options.root, config.journeys.baseline))) {
    throw new ConfigError(
      `${config.journeys.baseline} already exists; promotion never overwrites a reviewed baseline`,
    );
  }
  writeLifecycleArtifact(
    options.root,
    config.journeys.baseline,
    serializeJourneyBaseline(reviewed),
    'reviewed baseline',
  );
  if (options.format === 'json') {
    io.out.write(
      `${JSON.stringify(
        {
          version: 1,
          command: 'baseline promote',
          status: 'reviewed',
          exitCode: 0,
          source: options.candidate,
          baseline: config.journeys.baseline,
          canonicalHash: reviewed.canonicalHash,
          reviewer: reviewed.approval.reviewer,
        },
        null,
        2,
      )}\n`,
    );
  } else {
    io.out.write(
      `ux-guard: promoted ${options.candidate}; created reviewed baseline ${config.journeys.baseline}\n`,
    );
  }
  return 0;
}

function visualCommand(options, io) {
  const [, sub] = options.positional;
  if (!['inspect', 'diff', 'promote', 'canary'].includes(sub)) {
    throw new ConfigError(`unknown visual command ${sub ?? '(none)'}`);
  }
  if (options.base || options.typescript || options.strict || options.acceptGrowth) {
    throw new ConfigError('visual lifecycle commands use explicit local artifacts');
  }
  if (sub === 'canary') {
    if (
      options.candidate ||
      options.baseline ||
      options.reviewer ||
      options.reviewedAt ||
      options.rationale ||
      options.format === 'markdown'
    ) {
      throw new ConfigError('visual canary does not accept artifact or approval options');
    }
    const canaries = runVisualComparisonCanaries();
    if (options.format === 'json') {
      io.out.write(
        `${JSON.stringify(
          {
            version: 1,
            command: 'visual canary',
            status: 'passed',
            exitCode: 0,
            canaries,
          },
          null,
          2,
        )}\n`,
      );
    } else {
      io.out.write(
        'ux-guard: one-pixel, missing-checkpoint, profile-mismatch, and fail-closed visual canaries passed\n',
      );
    }
    return 0;
  }
  if (!options.candidate) {
    throw new ConfigError(`visual ${sub} requires --candidate <manifest>`);
  }
  if (options.format === 'markdown' && !['inspect', 'diff'].includes(sub)) {
    throw new ConfigError('--format markdown is only valid with visual inspect or diff');
  }
  if (options.baseline && sub !== 'diff') {
    throw new ConfigError('--baseline is only valid with visual diff');
  }
  const approvals = [options.reviewer, options.reviewedAt, options.rationale];
  if (sub === 'promote') {
    if (approvals.some((value) => !value)) {
      throw new ConfigError(
        'visual promote requires --reviewer, --reviewed-at, and --rationale',
      );
    }
  } else if (approvals.some(Boolean)) {
    throw new ConfigError('approval options are only valid with visual promote');
  }
  const config = loadConfig(options.root, null);
  if (!config.visuals) throw new ConfigError('visual policy is not configured');
  const profileSet = parseVisualProfileSet(
    readTrusted(options.root, config.visuals.profiles, null),
  );
  const checkpointPolicy = parseVisualCheckpointPolicy(
    readTrusted(options.root, config.visuals.checkpoints, null),
  );
  const candidate = readLocalVisualManifest(
    options.root,
    options.candidate,
    profileSet,
    checkpointPolicy,
  );
  if (sub === 'inspect') {
    if (options.format === 'json') {
      io.out.write(`${JSON.stringify(candidate, null, 2)}\n`);
    } else {
      io.out.write(renderVisualManifestMarkdown(candidate));
    }
    return 0;
  }
  if (sub === 'diff') {
    const baselinePath = options.baseline ?? config.visuals.baseline;
    let comparison;
    if (!existsSync(join(options.root, baselinePath))) {
      comparison = unavailableVisualComparison(
        `reviewed visual baseline ${baselinePath} is not available`,
        candidate,
      );
    } else {
      const baseline = readLocalVisualManifest(
        options.root,
        baselinePath,
        profileSet,
        checkpointPolicy,
      );
      comparison = compareVisualManifests(baseline, candidate);
    }
    if (options.format === 'json') {
      io.out.write(`${JSON.stringify(comparison, null, 2)}\n`);
    } else {
      io.out.write(renderVisualComparisonMarkdown(comparison));
    }
    return 0;
  }
  const promoted = promoteVisualBundle({
    root: options.root,
    candidatePath: options.candidate,
    baselinePath: config.visuals.baseline,
    reviewer: options.reviewer,
    reviewedAt: options.reviewedAt,
    rationale: options.rationale,
    profileSet,
    checkpointPolicy,
  });
  if (options.format === 'json') {
    io.out.write(
      `${JSON.stringify(
        {
          version: 1,
          command: 'visual promote',
          status: 'reviewed',
          exitCode: 0,
          source: options.candidate,
          baseline: config.visuals.baseline,
          canonicalHash: promoted.canonicalHash,
          reviewer: promoted.approval.reviewer,
        },
        null,
        2,
      )}\n`,
    );
  } else {
    io.out.write(
      `ux-guard: promoted ${options.candidate}; created reviewed visual baseline ${config.visuals.baseline}\n`,
    );
  }
  return 0;
}

function readLocalVisualManifest(root, path, profileSet, checkpointPolicy) {
  const full = resolveRepositoryPath(root, path, 'visual manifest path');
  ensureLocalDirectory(root, dirname(full), 'visual manifest path', false);
  let stats;
  try {
    stats = lstatSync(full);
  } catch {
    throw new ConfigError(`visual manifest ${path} does not exist`);
  }
  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new ConfigError('visual manifest must be a regular file, not a symbolic link');
  }
  return parseVisualManifest(readFileSync(full, 'utf8'), {
    profileSet,
    checkpointPolicy,
    bundleRoot: dirname(full),
    requireFiles: true,
  });
}

function readLifecycleBaseline(root, path, label) {
  const full = resolveRepositoryPath(root, path, `${label} path`);
  ensureLocalDirectory(root, dirname(full), `${label} path`, false);
  try {
    const stats = lstatSync(full);
    if (stats.isSymbolicLink() || !stats.isFile()) {
      throw new ConfigError(`${label} must be a regular repository file, not a symbolic link`);
    }
    return parseJourneyBaseline(readFileSync(full, 'utf8'));
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    if (error?.code === 'ENOENT') throw new ConfigError(`${label} ${path} does not exist`);
    throw new ConfigError(`${label} ${path}: ${error.message}`);
  }
}

function writeLifecycleArtifact(root, path, text, label) {
  const full = resolveRepositoryPath(root, path, `${label} path`);
  ensureLocalDirectory(root, dirname(full), `${label} path`, true);
  try {
    writeFileSync(full, text, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error?.code === 'EEXIST') {
      throw new ConfigError(`${path} already exists; refusing to overwrite it`);
    }
    throw new ConfigError(`${label} ${path} could not be written`);
  }
}

function writeCandidate(root, path, artifact, label = 'candidate') {
  if (path === CONFIG_FILE) throw new ConfigError(`${label} path cannot be ${CONFIG_FILE}`);
  const full = resolveRepositoryPath(root, path, `${label} path`);
  ensureLocalDirectory(root, dirname(full), `${label} path`, true);
  try {
    writeFileSync(full, `${JSON.stringify(artifact, null, 2)}\n`, { flag: 'wx' });
  } catch (error) {
    if (error?.code === 'EEXIST') throw new ConfigError(`${label} ${path} already exists; refusing to overwrite it`);
    throw new ConfigError(`${label} ${path} could not be written`);
  }
}

function promoteCandidate(options, io) {
  const artifact = readCandidate(options.root, options.candidate);
  validateCandidateApproval(artifact);
  const config = validateConfig(artifact.config);
  const baselinePath = config.patterns.baseline;
  if (existsSync(join(options.root, CONFIG_FILE))) {
    throw new ConfigError(`${CONFIG_FILE} already exists; promotion never overwrites policy`);
  }
  if (existsSync(join(options.root, baselinePath))) {
    throw new ConfigError(`${baselinePath} already exists; promotion never overwrites a baseline`);
  }

  const ts = loadTypeScript(options.root, config);
  const catalog = validateCatalog(loadCatalog(options.root, config), loadSurfaces(ts, options.root, config));
  if (catalog.inventory === 'complete' && catalog.unmapped.length > 0) {
    throw new ConfigError('candidate policy has a complete catalog with unmapped navigation surfaces');
  }
  const scan = scanFiles(ts, options.root, config, listSourceFiles(options.root, config));
  const baseline = baselineFromScan(scan);
  writePromotedPolicy(options.root, config, baseline);

  const result = {
    candidate: options.candidate,
    reviewer: artifact.approval.reviewer,
    files: [CONFIG_FILE, baselinePath],
  };
  if (options.format === 'json') {
    io.out.write(
      `${JSON.stringify(
        {
          version: 1,
          command: 'discover promote',
          status: 'promoted',
          exitCode: 0,
          promotion: result,
        },
        null,
        2,
      )}\n`,
    );
  } else {
    io.out.write(`ux-guard: promoted ${options.candidate}; created ${CONFIG_FILE} and ${baselinePath}\n`);
  }
  return 0;
}

function readCandidate(root, path) {
  const full = resolveRepositoryPath(root, path, 'candidate path');
  ensureLocalDirectory(root, dirname(full), 'candidate path', false);
  try {
    if (lstatSync(full).isSymbolicLink()) throw new ConfigError('candidate path cannot be a symbolic link');
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError(`candidate ${path} could not be read`);
  }
  let artifact;
  try {
    artifact = JSON.parse(readFileSync(full, 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) throw new ConfigError(`candidate ${path} is not valid JSON`);
    throw new ConfigError(`candidate ${path} could not be read`);
  }
  if (
    artifact?.version !== 1 ||
    !['ux-guard-policy-candidate', 'ux-guard-setup-proposal'].includes(artifact.kind)
  ) {
    throw new ConfigError(`candidate ${path} is not a ux-guard policy candidate`);
  }
  return artifact;
}

function validateCandidateApproval(artifact) {
  const approval = artifact.approval;
  if (
    approval?.status !== 'approved' ||
    typeof approval.reviewer !== 'string' ||
    !approval.reviewer.trim() ||
    typeof approval.reviewedAt !== 'string' ||
    !approval.reviewedAt.trim() ||
    approval.patternPolicyReviewed !== true
  ) {
    throw new ConfigError(
      'candidate is unapproved; a human must set status, reviewer, reviewedAt, and patternPolicyReviewed before promotion',
    );
  }
}

function writePromotedPolicy(root, config, baseline) {
  const baselinePath = config.patterns.baseline;
  const baselineFull = join(root, baselinePath);
  const configFull = join(root, CONFIG_FILE);
  ensureLocalDirectory(root, dirname(baselineFull), 'patterns.baseline', true);
  let baselineWritten = false;
  try {
    writeFileSync(baselineFull, `${JSON.stringify(baseline, null, 2)}\n`, { flag: 'wx' });
    baselineWritten = true;
    writeFileSync(configFull, `${JSON.stringify(config, null, 2)}\n`, { flag: 'wx' });
  } catch (error) {
    if (baselineWritten) {
      try {
        unlinkSync(baselineFull);
      } catch {
        // The original write error remains the actionable failure.
      }
    }
    if (error?.code === 'EEXIST') throw new ConfigError('promotion target appeared during promotion; nothing was overwritten');
    throw new ConfigError('promoted policy could not be written');
  }
}

function catalogCommand(ts, config, trust, options, io) {
  const evaluation = evaluateCatalog(ts, config, trust, options);
  if (options.format === 'json') {
    io.out.write(`${JSON.stringify(resultDocument('catalog', evaluation.code, { catalog: evaluation.summary }), null, 2)}\n`);
  } else {
    io.out.write(renderCatalog(evaluation.report));
  }
  emitCatalogDiagnostics(evaluation.findings, io);
  return evaluation.code;
}

function evaluateCatalog(ts, config, trust, options) {
  const report = validateCatalog(loadCatalog(options.root, config), loadSurfaces(ts, options.root, config));
  let policyInventory = report.inventory;
  if (trust) {
    policyInventory = catalogPolicy(parseYamlSubset(readTrusted(options.root, config.catalog.path, trust))).inventory;
  }
  return evaluateCatalogReport(report, policyInventory, options.strict);
}

function evaluateCatalogReport(report, policyInventory, strict) {
  const findings = [];
  if (policyInventory === 'complete' && report.inventory !== 'complete') {
    findings.push({
      rule: 'catalog-policy-downgrade',
      message: 'trusted catalog inventory is complete and the candidate cannot downgrade it to partial',
    });
  }
  const effectiveComplete = policyInventory === 'complete' || report.inventory === 'complete';
  if (effectiveComplete && report.unmapped.length > 0) {
    findings.push({
      rule: 'unmapped-complete-inventory',
      count: report.unmapped.length,
      message: 'a complete inventory cannot leave a navigation surface unmapped',
    });
  }
  if (strict && report.unmapped.length > 0) {
    findings.push({
      rule: 'unmapped-strict',
      count: report.unmapped.length,
      message: 'strict mode rejects unmapped navigation surfaces',
    });
  }
  const code = findings.length ? 1 : 0;
  return {
    code,
    findings,
    report,
    summary: summarizeCatalog(report, policyInventory, findings),
  };
}

function emitCatalogDiagnostics(findings, io) {
  for (const finding of findings) io.err.write(`ux-guard: ${finding.message}\n`);
}

function checkCommand(ts, config, trust, options, io) {
  const catalog = evaluateCatalog(ts, config, trust, options);
  const patterns = evaluatePatternScan(ts, config, trust, options);
  const contracts = evaluateConfiguredContracts(ts, config, trust, options);
  const journeyEvaluation = evaluateJourneys(config, trust, options, catalog.report);
  const visuals = evaluateVisuals(config, trust, options);
  const journeys = journeyEvaluation.summary;
  if (journeyEvaluation.policy) {
    journeys.verdicts = evaluateVerdicts(
      catalog.report,
      journeyEvaluation,
      patterns.summary,
      visuals,
    );
  }
  // An unresolved contract result (3) must not mask a proven violation (1).
  const code = Math.max(catalog.code, patterns.code) || (contracts?.code ?? 0);
  if (options.format === 'json') {
    io.out.write(
      `${JSON.stringify(
        resultDocument('check', code, {
          catalog: catalog.summary,
          patterns: patterns.summary,
          ...(contracts ? { contracts: contracts.summary } : {}),
          journeys,
          visuals,
        }),
        null,
        2,
      )}\n`,
    );
  } else {
    io.out.write(renderCatalog(catalog.report));
    io.out.write(renderComparison(patterns.scan, patterns.result));
    if (contracts) io.out.write(renderContractsCheckSummary(contracts.summary));
    io.out.write(renderJourneySummary(journeys));
  }
  emitCatalogDiagnostics(catalog.findings, io);
  return code;
}

// Contracts and debt come from the trusted revision; source and browser
// evidence come from the working tree under review.
function evaluateConfiguredContracts(ts, config, trust, options) {
  if (!config.contracts) return null;
  const { contracts, debt } = loadContractPolicy(options.root, {
    contractsPath: config.contracts.path,
    debtPath: config.contracts.debt,
    trust,
  });
  const evaluations = runContractEvaluations(options.root, {
    contracts,
    debt,
    config,
    roots: selectSourceRoots(config),
    browserPaths: config.contracts.browserEvidence ?? [],
    ts,
  });
  const audit = assessContractAudit(contracts, evaluations, { strict: options.strict });
  const mode = config.contracts.enforcement ?? 'enforced';
  return {
    code: mode === 'enforced' ? audit.exitCode : 0,
    summary: {
      path: config.contracts.path,
      enforcement: mode,
      emptyAudit: audit.emptyAudit,
      exitReasons: audit.exitReasons,
      enforcedViolations: audit.enforcedViolations.length,
      newRegressions: audit.newRegressions.length,
      inheritedDebt: audit.inheritedDebt.length,
      unresolved: audit.unresolved.length,
      matchedChecks: audit.matchedChecks,
      zeroMatchChecks: audit.zeroMatchChecks,
      findings: audit.findings,
      unresolvedFindings: audit.unresolved,
    },
  };
}

function renderContractsCheckSummary(summary) {
  const lines = [
    `Component contracts (${summary.path}; ${summary.enforcement}): ${summary.enforcedViolations} enforced violation(s), ${summary.inheritedDebt} inherited debt, ${summary.unresolved} unresolved`,
  ];
  if (summary.emptyAudit) {
    lines.push('  WARNING: No enforced component contract matched any control.');
  }
  for (const reason of summary.exitReasons) lines.push(`  ${reason}`);
  for (const f of summary.findings) {
    lines.push(`  - [${f.status}/${f.enforcement}] ${f.code}: ${f.message}`);
  }
  for (const u of summary.unresolvedFindings) {
    lines.push(`  - [unresolved] ${u.code}: ${u.message}`);
  }
  return `${lines.join('\n')}\n`;
}

function reportCommand(ts, config, trust, options, io) {
  if (options.strict || options.acceptGrowth || options.candidate) {
    throw new ConfigError('report does not accept strict, growth, or candidate options');
  }
  const catalog = evaluateCatalog(ts, config, trust, { ...options, strict: false });
  const patterns = evaluatePatternScan(ts, config, trust, options);
  const journeys = evaluateJourneys(config, trust, options, catalog.report);
  const visuals = evaluateVisuals(config, trust, options);
  if (!journeys.policy) {
    throw new ConfigError('journey reporting is not configured');
  }
  const report = evaluateVerdicts(
    catalog.report,
    journeys,
    patterns.summary,
    visuals,
  );
  if (options.format === 'json') io.out.write(serializeVerdictReport(report));
  else io.out.write(renderVerdictMarkdown(report));
  return 0;
}

function evaluateVerdicts(catalog, journeys, patterns, visuals) {
  try {
    return createVerdictReport({
      catalog,
      policy: journeys.policy,
      measurements: journeys.measurements,
      patterns,
      comparison: journeys.comparison,
      targets: journeys.targets,
      readinessEvidence: journeys.readinessEvidence,
      visuals,
    });
  } catch (error) {
    throw new ConfigError(`journey verdict report: ${error.message}`);
  }
}

function evaluateJourneys(config, trust, options, catalog) {
  if (!config.journeys) {
    if (options.journeyReport) {
      throw new ConfigError('--journey-report cannot be used because journey reporting is not configured');
    }
    return {
      summary: {
        status: 'unconfigured',
        rollout: 'measurement-only',
        evidence: {
          path: null,
          sha256: null,
          present: false,
          status: 'unconfigured',
          reason: 'Journey reporting is not configured.',
        },
      },
      policy: null,
      measurements: null,
      comparison: unavailableJourneyComparison('journey reporting is not configured'),
      targets: unavailableTargetAttainment(
        'not-configured',
        'owner targets are not configured',
      ),
      readinessEvidence: null,
    };
  }

  const policyPath = config.journeys.policy;
  const reportPath = options.journeyReport ?? config.journeys.report;
  let policy;
  try {
    policy = parseJourneyPolicy(readTrusted(options.root, policyPath, trust));
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError(`${policyPath}: ${error.message}`);
  }

  const reportPresent = trustedFileExists(options.root, reportPath, null);
  let report = null;
  let reportText = null;
  let reportSha256 = null;
  let evidenceError = null;
  if (reportPresent) {
    reportText = readTrusted(options.root, reportPath, null);
    reportSha256 = sha256(reportText);
    try {
      report = parseJourneyReport(reportText);
    } catch (error) {
      if (error instanceof ConfigError) throw error;
      if (!options.auditEvidence) {
        throw new ConfigError(`${reportPath}: ${error.message}`);
      }
      evidenceError = error;
    }
  }
  if (!report) {
    const identity = resolveRunIdentity(options.root, {
      policy,
      baseCommit: trust?.commit,
      browser: { name: 'none', profile: 'not-run' },
      adapters: { journey: '1' },
    });
    report = createJourneyReport([], {
      catalog,
      policy,
      run: createRunEnvelope(identity, { statuses: [] }),
    });
  }

  let artifact;
  try {
    artifact = createJourneyArtifact({ catalog, policy, report });
  } catch (error) {
    throw new ConfigError(`journey measurement: ${error.message}`);
  }
  const evidenceStatus = evidenceError
    ? evidenceCompatibilityStatus(evidenceError)
    : reportPresent
      ? 'compatible'
      : 'missing';
  const evidenceReason = evidenceError
    ? evidenceCompatibilityReason(evidenceError, reportText)
    : reportPresent
      ? 'The journey report is compatible with this ux-guard version and trusted policy.'
      : `Journey evidence ${reportPath} is not available.`;
  const comparisonEvaluation = evidenceError
    ? {
        comparison: unavailableJourneyComparison(
          `current journey evidence is ${evidenceStatus}: ${evidenceReason}`,
        ),
        readinessEvidence: null,
      }
    : evaluateJourneyComparison({
        config,
        trust,
        root: options.root,
        report,
        reportPresent,
        policy,
      });
  const targets = evaluateOwnerTargets(
    config,
    trust,
    options.root,
    policy,
    report,
  );
  return {
    summary: {
      status: 'measurement-only',
      policyPath,
      reportPath,
      reportPresent,
      evidence: {
        path: reportPath,
        sha256: reportSha256,
        present: reportPresent,
        status: evidenceStatus,
        reason: evidenceReason,
      },
      ...artifact,
      comparison: comparisonEvaluation.comparison,
      targets,
    },
    policy,
    measurements: report,
    comparison: comparisonEvaluation.comparison,
    targets,
    readinessEvidence: comparisonEvaluation.readinessEvidence,
  };
}

function evidenceCompatibilityStatus(error) {
  const message = error.message.toLowerCase();
  return [
    'version',
    'not this ux-guard version',
    'policy digest',
    'profile differs',
    'adapter',
  ].some((signal) => message.includes(signal))
    ? 'incompatible'
    : 'invalid';
}

function evidenceCompatibilityReason(error, reportText) {
  if (
    reportText &&
    /not this ux-guard version/i.test(error.message)
  ) {
    try {
      const version = JSON.parse(reportText)?.run?.tool?.version;
      if (typeof version === 'string' && version.length) {
        return (
          `journey evidence uses ux-guard@${version}; ` +
          `this evaluator requires ux-guard@${UX_GUARD_TOOL_VERSION}`
        );
      }
    } catch {
      // The original parser error remains the authoritative reason.
    }
  }
  return error.message;
}

function evaluateJourneyComparison({
  config,
  trust,
  root,
  report,
  reportPresent,
  policy,
}) {
  const baselinePath = config.journeys.baseline;
  if (!baselinePath) {
    return {
      comparison: unavailableJourneyComparison('reviewed journey baseline is not configured'),
      readinessEvidence: null,
    };
  }
  if (!trust) {
    return {
      comparison: unavailableJourneyComparison(
        'reviewed journey baseline was not evaluated; pass --base with an explicit trusted revision',
      ),
      readinessEvidence: null,
    };
  }
  if (!trustedFileExists(root, baselinePath, trust)) {
    return {
      comparison: unavailableJourneyComparison(
        `reviewed journey baseline is not present at trusted revision ${trust.ref}`,
      ),
      readinessEvidence: null,
    };
  }
  if (!reportPresent) {
    return {
      comparison: unavailableJourneyComparison(
        'current deterministic journey report is not available',
      ),
      readinessEvidence: null,
    };
  }
  let baseline;
  try {
    baseline = parseJourneyBaseline(readTrusted(root, baselinePath, trust));
  } catch (error) {
    throw new ConfigError(`${baselinePath}: ${error.message}`);
  }
  return {
    comparison: compareJourneyBaseline({
      baseline,
      report,
      policy,
      trusted: true,
    }),
    readinessEvidence: structuredClone(baseline.readinessEvidence),
  };
}

function evaluateOwnerTargets(config, trust, root, policy, report) {
  const targetsPath = config.journeys.targets;
  if (!targetsPath) {
    return unavailableTargetAttainment(
      'not-configured',
      'owner targets are not configured',
    );
  }
  if (!trust) {
    return unavailableTargetAttainment(
      'not-evaluated',
      'owner targets require an explicit trusted --base revision',
    );
  }
  if (!trustedFileExists(root, targetsPath, trust)) {
    return unavailableTargetAttainment(
      'not-configured',
      `owner targets are not present at trusted revision ${trust.ref}`,
    );
  }
  let targets;
  try {
    targets = parseOwnerTargets(readTrusted(root, targetsPath, trust));
  } catch (error) {
    throw new ConfigError(`${targetsPath}: ${error.message}`);
  }
  if (targets.approval.status !== 'reviewed') {
    return unavailableTargetAttainment(
      'not-evaluated',
      'owner targets at the trusted revision are not reviewed',
      targets.canonicalHash,
    );
  }
  if (targets.policy.digest !== policyDigest(policy)) {
    return unavailableTargetAttainment(
      'incompatible',
      'owner target policy digest differs from the trusted journey policy',
      targets.canonicalHash,
    );
  }
  return evaluateTargetAttainment({ targets, report });
}

function loadReviewedInterfaceTargets(config, root, policy) {
  const targetsPath = config.journeys?.targets;
  if (
    !targetsPath ||
    !policy ||
    !trustedFileExists(root, targetsPath, null)
  ) {
    return null;
  }
  let text;
  let targets;
  try {
    text = readTrusted(root, targetsPath, null);
    targets = parseOwnerTargets(text);
  } catch (error) {
    throw new ConfigError(`${targetsPath}: ${error.message}`);
  }
  if (
    targets.approval.status !== 'reviewed' ||
    targets.policy.digest !== policyDigest(policy)
  ) {
    return null;
  }
  return {
    targets,
    provenance: {
      type: 'working-tree-reviewed-targets',
      path: targetsPath,
      sha256: sha256(text),
      canonicalHash: targets.canonicalHash,
    },
  };
}

function evaluateVisuals(config, trust, options) {
  if (!config.visuals) {
    return visualSummary({
      candidatePath: null,
      baselinePath: null,
      candidate: null,
      baseline: null,
      comparison: unavailableVisualComparison('visual policy is not configured'),
    });
  }
  const { profiles, checkpoints, baseline: baselinePath } =
    config.visuals;
  const candidatePath = options.visualCandidate ?? config.visuals.candidate;
  const profileSet = parseVisualProfileSet(
    readTrusted(options.root, profiles, trust),
  );
  const checkpointPolicy = parseVisualCheckpointPolicy(
    readTrusted(options.root, checkpoints, trust),
  );
  let candidate = null;
  const candidateFull = join(options.root, candidatePath);
  if (existsSync(candidateFull)) {
    candidate = readLocalVisualManifest(
      options.root,
      candidatePath,
      profileSet,
      checkpointPolicy,
    );
    if (candidate.approval.status !== 'unapproved') {
      throw new VisualContractError('working visual candidate must remain unapproved');
    }
  }
  if (!candidate) {
    return visualSummary({
      candidatePath,
      baselinePath,
      candidate: null,
      baseline: null,
      comparison: unavailableVisualComparison(
        `visual candidate ${candidatePath} is not available`,
      ),
    });
  }
  if (!trust) {
    return visualSummary({
      candidatePath,
      baselinePath,
      candidate,
      baseline: null,
      comparison: unavailableVisualComparison(
        'visual comparison requires an explicit trusted --base revision',
        candidate,
      ),
    });
  }
  if (!trustedFileExists(options.root, baselinePath, trust)) {
    return visualSummary({
      candidatePath,
      baselinePath,
      candidate,
      baseline: null,
      comparison: unavailableVisualComparison(
        `reviewed visual baseline is not present at trusted revision ${trust.ref}`,
        candidate,
      ),
    });
  }
  const baseline = parseVisualManifest(
    readTrusted(options.root, baselinePath, trust),
    {
      profileSet,
      checkpointPolicy,
      readImage: trustedVisualImageReader(
        options.root,
        trust,
        dirname(baselinePath),
      ),
      requireFiles: true,
    },
  );
  return visualSummary({
    candidatePath,
    baselinePath,
    candidate,
    baseline,
    comparison: compareVisualManifests(baseline, candidate),
  });
}

function trustedVisualImageReader(root, trust, manifestDirectory) {
  return (imagePath) => {
    const repositoryPath = `${manifestDirectory}/${imagePath}`.replace(/^\.\//, '');
    resolveRepositoryPath(root, repositoryPath, 'trusted visual image path');
    const record = execFileSync(
      'git',
      ['ls-tree', trust.commit, '--', repositoryPath],
      { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
    if (!record.startsWith('100644 blob ') || !record.endsWith(`\t${repositoryPath}`)) {
      throw new VisualContractError(
        `trusted visual image ${repositoryPath} is missing or not a regular file`,
      );
    }
    return execFileSync(
      'git',
      ['show', `${trust.commit}:${repositoryPath}`],
      {
        cwd: root,
        encoding: 'buffer',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 64 * 1024 * 1024,
      },
    );
  };
}

function visualSummary({
  candidatePath,
  baselinePath,
  candidate,
  baseline,
  comparison,
}) {
  return {
    rollout: 'advisory',
    status: comparison.status,
    candidate: {
      status: candidate ? 'available-unapproved' : 'unavailable',
      manifestPath: candidatePath,
      canonicalHash: candidate?.canonicalHash ?? null,
      images: candidate?.images.length ?? 0,
      repetitions: candidate?.capture.repetitions ?? 0,
    },
    baseline: {
      status: baseline ? 'reviewed' : 'not-reviewed',
      manifestPath: baselinePath,
      canonicalHash: baseline?.canonicalHash ?? null,
    },
    comparison: {
      ...comparison,
      checkpoints: comparison.checkpoints.filter(
        (checkpoint) => checkpoint.status !== 'unchanged',
      ),
    },
  };
}

function renderJourneySummary(journeys) {
  if (journeys.status === 'unconfigured') {
    return 'Journey measurement: unconfigured (advisory)\n';
  }
  const { coverage } = journeys;
  const lines = [
    `Journey measurement: ${coverage.measuredVariants}/${coverage.requiredVariants} required variants measured; ${coverage.successfulVariants} successful across ${coverage.cataloguedUseCases} catalogued use cases (advisory)`,
    `  Policy: ${journeys.policyPath}`,
    `  Report: ${journeys.reportPath}${journeys.reportPresent ? '' : ' (not generated)'}`,
  ];
  if (coverage.findings.length === 0) {
    lines.push('  Lifecycle and measurement coverage: complete');
  } else {
    lines.push('  Lifecycle and measurement coverage:');
    for (const finding of coverage.findings) {
      lines.push(
        `    - ${finding.useCaseId}${finding.journeyId ? `/${finding.journeyId}` : ''}: ${finding.rule}`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

function summarizeCatalog(report, policyInventory, findings) {
  return {
    status: findings.length ? 'findings' : 'clean',
    inventory: report.inventory,
    policyInventory,
    useCases: report.useCases.map(({ id, title, tier, effect }) => ({ id, title, tier, effect })),
    surfaces: report.surfaces.length,
    unmapped: report.unmapped.map(({ id, label, route }) => ({ id, label, route })),
    findings,
  };
}

function patternsCommand(sub, ts, config, trust, options, io) {
  if (
    ![
      'init',
      'scan',
      'update',
      'canary',
      'prepare-review',
      'migrate-semantic-review',
      'attach-visuals',
      'evidence-review',
      'evidence-discovery',
    ].includes(sub)
  ) {
    throw new ConfigError(`unknown patterns command ${sub ?? '(none)'}`);
  }
  if (
    trust &&
    [
      'init',
      'update',
      'prepare-review',
      'migrate-semantic-review',
      'attach-visuals',
      'evidence-review',
      'evidence-discovery',
    ].includes(sub)
  ) {
    throw new ConfigError(`patterns ${sub} writes the working tree; do not pass --base`);
  }
  const scan = scanFiles(ts, options.root, config, listSourceFiles(options.root, config));
  const baselinePath = config.patterns.baseline;
  if (options.uiPatternOutputDir) return stageUiPatternRefresh(sub, scan, config, options, io, ts);
  if (sub === 'migrate-semantic-review') {
    const shadowInput =
      options.uiPatternReviewOutput &&
      readRepositoryFile(
        options.root,
        options.uiPatternReviewOutput,
        `shadow UI-pattern review ${options.uiPatternReviewOutput}`,
      )
        ? options.uiPatternReviewOutput
        : DEFAULT_UI_PATTERN_PATHS.review;
    const context = loadUiPatternReviewContext(options.root, {
      ...DEFAULT_UI_PATTERN_PATHS,
      review: shadowInput,
    });
    if (context.status !== 'ready') {
      throw new ConfigError(
        'patterns migrate-semantic-review requires existing UI-pattern review artifacts',
      );
    }
    requireStagingForRetirements(context);
    if (!config.patterns.semantic) {
      throw new ConfigError(
        'patterns migrate-semantic-review requires patterns.semantic in .uxguard.json',
      );
    }
    const baseline = loadBaseline(options.root, baselinePath, null);
    const configFile = readRepositoryFile(
      options.root,
      CONFIG_FILE,
      `configuration ${CONFIG_FILE}`,
    );
    const baselineFile = readRepositoryFile(
      options.root,
      baselinePath,
      `pattern baseline ${baselinePath}`,
    );
    let candidate = createUiPatternCandidate({
      scan,
      config,
      baseline,
      source: {
        ...structuredClone(context.candidate.source),
        configuration: {
          path: CONFIG_FILE,
          sha256: configFile.sha256,
        },
        baseline: {
          path: baselinePath,
          sha256: baselineFile.sha256,
          semantics: 'historical-tolerated-growth-baseline',
        },
        semanticMigration: {
          fromCanonicalHash: context.candidate.canonicalHash,
          profile: config.patterns.semantic.profile,
          mode: context.candidate.implementationVariants
            ? 'semantic-refresh'
            : 'raw-to-semantic',
          activatesPolicy: false,
          activatesEnforcement: false,
        },
      },
    });
    if (!candidate.implementationVariants) {
      throw new ConfigError(
        'semantic profile did not produce implementation variants',
      );
    }
    assertPreservedUiPatternMatchers(context.candidate, candidate);
    if (context.candidate.visualManifest) {
      const manifestFile = readRepositoryFile(
        options.root,
        context.candidate.visualManifest.path,
        `UI-pattern visual manifest ${context.candidate.visualManifest.path}`,
      );
      if (!manifestFile) {
        throw new ConfigError(
          `${context.candidate.visualManifest.path} is missing`,
        );
      }
      const manifest = parseUiPatternVisualManifest(manifestFile.text);
      const currentPatternIds = new Set([
        ...candidate.patterns.map(({ id }) => id),
        ...candidate.implementationVariants.map(({ id }) => id),
      ]);
      if (
        manifest.patterns.every(({ patternId }) =>
          currentPatternIds.has(patternId),
        )
      ) {
        candidate = applyUiPatternVisualManifest(
          candidate,
          manifest,
          {
            path: context.candidate.visualManifest.path,
            sha256: `sha256:${manifestFile.sha256}`,
            resolveDomSnapshot:
              repositoryDomSnapshotResolver(options.root),
          },
        );
      }
    }
    const review = migrateUiPatternReview(
      context.review,
      context.candidate,
      candidate,
    );
    const preview = createUiPatternCatalog(candidate, review);
    const reviewOutputPath =
      options.uiPatternReviewOutput ?? context.paths.review;
    replaceFile(
      options.root,
      context.paths.candidate,
      serializeUiPatternArtifact(candidate),
      context.candidateSha256,
      'UI-pattern candidate',
    );
    const reviewText = serializeUiPatternArtifact(review);
    if (reviewOutputPath === context.paths.review) {
      replaceFile(
        options.root,
        context.paths.review,
        reviewText,
        context.reviewSha256,
        'UI-pattern review',
      );
    } else {
      const existingShadow = readRepositoryFile(
        options.root,
        reviewOutputPath,
        `shadow UI-pattern review ${reviewOutputPath}`,
      );
      if (existingShadow) {
        replaceFile(
          options.root,
          reviewOutputPath,
          reviewText,
          existingShadow.sha256,
          'shadow UI-pattern review',
        );
      } else {
        writeNewFile(
          options.root,
          reviewOutputPath,
          reviewText,
          'shadow UI-pattern review',
        );
      }
    }
    const previewText = serializeUiPatternArtifact(preview);
    if (context.previewSha256 === null) {
      writeNewFile(
        options.root,
        context.paths.preview,
        previewText,
        'UI-pattern preview',
      );
    } else {
      replaceFile(
        options.root,
        context.paths.preview,
        previewText,
        context.previewSha256,
        'UI-pattern preview',
      );
    }
    io.out.write(
      `ux-guard: migrated or refreshed ${candidate.implementationVariants.length} raw implementation variants into ` +
        `${candidate.patterns.filter(({ matcher }) => matcher.kind === 'semantic-pattern').length} semantic candidates; ` +
        `${Object.keys(review.legacyImplementationDecisions).length} raw decision(s) remain recorded; ` +
        `${reviewOutputPath} contains the migrated review binding; ` +
        'policy and enforcement remain inactive\n',
    );
    return 0;
  }
  if (sub === 'attach-visuals') {
    const manifestPath =
      'ux-guard/evidence/ui-patterns/manifest.json';
    const context = loadUiPatternReviewContext(options.root);
    if (context.status !== 'ready') {
      throw new ConfigError(
        'patterns attach-visuals requires an existing UI-pattern candidate and review',
      );
    }
    requireStagingForRetirements(context);
    const manifestFile = readRepositoryFile(
      options.root,
      manifestPath,
      `UI-pattern visual manifest ${manifestPath}`,
    );
    if (!manifestFile) {
      throw new ConfigError(
        `${manifestPath} is missing; run the consumer visual producer first`,
      );
    }
    const baseline = loadBaseline(options.root, baselinePath, null);
    const discovered = createUiPatternCandidate({
      scan,
      config,
      baseline,
      source: context.candidate.source,
    });
    if (discovered.canonicalHash !== context.candidate.canonicalHash) {
      throw new ConfigError(
        'current UI-pattern discovery differs from the reviewed candidate; regenerate and reconcile policy before attaching visuals',
      );
    }
    const manifest = parseUiPatternVisualManifest(manifestFile.text);
    for (const entry of manifest.patterns) {
      for (const asset of entry.assets) {
        const full = resolveExistingRepositoryPath(
          options.root,
          asset.path,
          `UI-pattern visual asset ${asset.id}`,
        );
        const stats = lstatSync(full);
        if (!stats.isFile() || stats.isSymbolicLink()) {
          throw new ConfigError(
            `UI-pattern visual asset ${asset.id} must be a regular file`,
          );
        }
        const digest =
          `sha256:${createHash('sha256').update(readFileSync(full)).digest('hex')}`;
        if (digest !== asset.sha256) {
          throw new ConfigError(
            `UI-pattern visual asset ${asset.id} does not match its manifest SHA-256`,
          );
        }
      }
    }
    const candidate = applyUiPatternVisualManifest(
      discovered,
      manifest,
      {
        path: manifestPath,
        sha256: `sha256:${manifestFile.sha256}`,
        resolveDomSnapshot:
          repositoryDomSnapshotResolver(options.root),
      },
    );
    const preview = createUiPatternCatalog(candidate, context.review);
    replaceFile(
      options.root,
      context.paths.candidate,
      serializeUiPatternArtifact(candidate),
      context.candidateSha256,
      'UI-pattern candidate',
    );
    const previewText = serializeUiPatternArtifact(preview);
    if (context.previewSha256 === null) {
      writeNewFile(
        options.root,
        context.paths.preview,
        previewText,
        'UI-pattern preview',
      );
    } else {
      replaceFile(
        options.root,
        context.paths.preview,
        previewText,
        context.previewSha256,
        'UI-pattern preview',
      );
    }
    io.out.write(
      `ux-guard: attached hash-bound visuals for ${candidate.patterns.length} UI patterns; ` +
        `${context.paths.review} and its ${Object.keys(context.review.decisions).length} decisions were unchanged\n`,
    );
    return 0;
  }
  if (sub === 'prepare-review') {
    const baseline = loadBaseline(options.root, baselinePath, null);
    for (const path of Object.values(DEFAULT_UI_PATTERN_PATHS)) {
      if (existsSync(join(options.root, path))) {
        throw new ConfigError(
          `${path} already exists; refusing to replace pattern review artifacts`,
        );
      }
    }
    const configFile = readRepositoryFile(
      options.root,
      CONFIG_FILE,
      `configuration ${CONFIG_FILE}`,
    );
    const baselineFile = readRepositoryFile(
      options.root,
      baselinePath,
      `pattern baseline ${baselinePath}`,
    );
    const candidate = createUiPatternCandidate({
      scan,
      config,
      baseline,
      source: {
        scanner: `ux-guard@${UX_GUARD_TOOL_VERSION}`,
        configuration: {
          path: CONFIG_FILE,
          sha256: configFile.sha256,
        },
        baseline: {
          path: baselinePath,
          sha256: baselineFile.sha256,
          semantics: 'historical-tolerated-growth-baseline',
        },
      },
    });
    const review = emptyUiPatternReview(
      DEFAULT_UI_PATTERN_PATHS.candidate,
      candidate.canonicalHash,
    );
    const preview = createUiPatternCatalog(candidate, review);
    writeUiPatternArtifacts(options.root, { candidate, review, preview });
    const debtOccurrences = scan.occurrences.length;
    const componentUsages = scan.componentUsages.length;
    const summary = {
      files: scan.files.length,
      patterns: candidate.patterns.length,
      componentPatterns: candidate.patterns.filter(
        ({ category }) => category === 'controls-components',
      ).length,
      componentUsages,
      debtPatterns: candidate.patterns.filter(
        ({ matcher }) => matcher.kind === 'debt-rule',
      ).length,
      debtOccurrences,
      status: {
        candidate: candidate.patterns.filter(
          ({ status }) => status === 'candidate',
        ).length,
        toleratedDebt: candidate.patterns.filter(
          ({ status }) => status === 'tolerated-debt',
        ).length,
      },
      paths: structuredClone(DEFAULT_UI_PATTERN_PATHS),
    };
    if (options.format === 'json') {
      io.out.write(
        `${JSON.stringify(resultDocument('patterns prepare-review', 0, { uiPatterns: summary }), null, 2)}\n`,
      );
    } else {
      io.out.write(
        `ux-guard: prepared ${summary.patterns} UI patterns from ${summary.files} files ` +
          `(${componentUsages} component usages, ${debtOccurrences} debt occurrences)\n` +
          `  candidate ${DEFAULT_UI_PATTERN_PATHS.candidate}\n` +
          `  review    ${DEFAULT_UI_PATTERN_PATHS.review}\n` +
          `  preview   ${DEFAULT_UI_PATTERN_PATHS.preview} (inactive)\n`,
      );
    }
    return 0;
  }
  if (sub === 'init') {
    if (existsSync(join(options.root, baselinePath))) {
      throw new ConfigError(`${baselinePath} already exists; use patterns update`);
    }
    writeBaseline(options.root, baselinePath, baselineFromScan(scan), true);
    io.out.write(`ux-guard: created ${baselinePath}\n`);
    return 0;
  }
  const baseline = loadBaseline(options.root, baselinePath, trust);
  if (sub === 'scan') {
    const evaluation = patternEvaluation(scan, baseline);
    if (options.format === 'json') {
      io.out.write(`${JSON.stringify(resultDocument('patterns scan', evaluation.code, { patterns: evaluation.summary }), null, 2)}\n`);
    } else {
      io.out.write(renderComparison(scan, evaluation.result));
    }
    return evaluation.code;
  }
  if (sub === 'update') {
    const result = compare(scan, baseline);
    if (result.findings.length && !options.acceptGrowth) {
      io.out.write(renderComparison(scan, result));
      io.err.write('ux-guard: baseline growth requires an explicit --accept-growth\n');
      return 1;
    }
    writeBaseline(options.root, baselinePath, baselineFromScan(scan));
    io.out.write(`ux-guard: updated ${baselinePath} (${result.stale.length} stale entries removed, ${result.findings.length} accepted)\n`);
    return 0;
  }
  if (sub === 'canary') return canary(ts, config, scan, baseline, io);
  throw new ConfigError(`unknown patterns command ${sub}`);
}

function assertPreservedUiPatternMatchers(previous, candidate) {
  const prior = (previous.implementationVariants ?? previous.patterns)
    .filter(({ matcher }) => matcher.kind === 'component-props');
  const next = new Set(candidate.implementationVariants.flatMap(({ id, aliases }) =>
    [id, ...(aliases ?? []).map((alias) => alias.id)]));
  if (prior.some(({ id }) => !next.has(id))) {
    throw new ConfigError('semantic migration would lose a raw implementation matcher without a provenance-linked alias');
  }
}

function requireStagingForRetirements(context) {
  if (context.review.evidenceRetirementHistory?.length) {
    throw new ConfigError('Pattern review has retirement receipts; use an explicit staged pattern refresh with --ui-pattern-output-dir');
  }
}

function selectedUiPatternContext(options, requireSaved = Boolean(options.uiPatternBundle || options.uiPatternReview)) {
  let priorCandidate;
  if (!options.uiPatternBundle && options.uiPatternReview && options.uiPatternPriorPackRoot) {
    // Archive refresh may start from a saved staged bundle, not just the
    // default candidate. The selected review supplies the exact bound path.
    const file = readRepositoryFile(options.root, options.uiPatternReview, 'Selected UI-pattern review');
    if (!file) throw new ConfigError(`Selected UI-pattern review ${options.uiPatternReview} is unavailable`);
    try { priorCandidate = JSON.parse(file.text).candidate?.path; } catch {}
    if (typeof priorCandidate !== 'string' || !priorCandidate) {
      throw new ConfigError('Selected UI-pattern review has no candidate path');
    }
  }
  const paths = options.uiPatternBundle
    ? uiPatternBundlePaths(options.uiPatternBundle)
    : {
        ...DEFAULT_UI_PATTERN_PATHS,
        ...(options.uiPatternReview ? { review: options.uiPatternReview } : {}),
        ...(priorCandidate ? { candidate: priorCandidate } : {}),
      };
  const context = loadUiPatternReviewContext(options.root, paths, {
    requireSaved, historyRoot: options.uiPatternHistoryRoot, verifyHistory: false,
  });
  if (options.uiPatternBundle && !options.advisoryPatternReceiptSha256) {
    const preview = readRepositoryFile(options.root, paths.preview, 'UI-pattern staged preview');
    if (preview?.text !== serializeUiPatternArtifact(createUiPatternCatalog(context.candidate, context.review))) {
      throw new ConfigError(`Staged UI-pattern preview ${paths.preview} is missing or does not bind the selected candidate and review`);
    }
  }
  return context;
}

function pickerSourceDigests(root) {
  return (path) => {
    const file = readRepositoryFile(root, path, 'UI-pattern picker source');
    return file ? `sha256:${file.sha256}` : null;
  };
}

function verifyStagedUiPatternEvidence(context, {
  reportPath, policyPath, packRoot = context.root, archived = false, trust, verifyAllDom = false,
} = {}) {
  const { root, candidate } = context;
  const ref = candidate.visualManifest;
  if (!ref) return;
  const { manifest } = readUiPatternEvidencePack(packRoot, candidate, { requireReport: false, archived });
  const report = manifest.source.journeyReport;
  const runtime = manifest.journeyCoverage || manifest.patterns.some(({ assets }) =>
    assets.some(({ source }) => source.type === 'executed-browser-journey-context'));
  if (runtime && !report) {
    throw new ConfigError('Staged runtime UI-pattern evidence has no executed journey report binding');
  }
  if (report && reportPath && reportPath !== report.path) {
    throw new ConfigError('Selected audit journey report does not match the staged UI-pattern manifest binding');
  }
  const expectedPolicy = manifest.source.journeyPolicySha256;
  if (archived && report && !expectedPolicy) {
    throw new ConfigError('Archived UI-pattern journey report has no exact journey policy binding');
  }
  if (expectedPolicy) {
    // The bound historical manifest authenticates the archived policy bytes.
    // Current evidence (including a projected draft pack) uses the current
    // checkout and, during audit, the explicitly selected trusted policy.
    const label = archived ? 'Archived UI-pattern' : 'Staged UI-pattern';
    readBoundUiPatternJourneyPolicy(archived ? packRoot : root, policyPath, manifest, label);
    if (trust && expectedPolicy !== `sha256:${sha256(readTrusted(root, policyPath, trust))}`) {
      throw new ConfigError(`${label} manifest does not match the exact journey policy bytes`);
    }
  }
  const resolveDomSnapshot = repositoryDomSnapshotResolver(packRoot);
  verifyUiPatternManifestAssets(packRoot, manifest, { resolveDomSnapshot: verifyAllDom ? resolveDomSnapshot : null });
  const rebuilt = applyUiPatternVisualManifest(candidate, manifest, {
    ...ref, resolveDomSnapshot,
    verifySupportingCapture: ref.popupPurposeObservations?.length || ref.selectPickerReferences?.length ||
      ref.inlineLayoutProofVersion === 1
      ? uiPatternSupportingCaptureVerifier(packRoot, candidate, { archived }) : null,
    resolvePickerSource: pickerSourceDigests(packRoot),
  });
  if (serializeUiPatternArtifact(rebuilt) !== serializeUiPatternArtifact(candidate)) {
    throw new ConfigError('UI-pattern candidate visuals do not match the bound manifest and DOM evidence');
  }
  return manifest;
}

function priorUiPatternPackRoot(options) {
  const { root, uiPatternPriorPackRoot: directory } = options;
  if (!directory) return root;
  if (directory.split('/').includes('.git')) {
    throw new ConfigError('Prior UI-pattern evidence pack must be outside Git metadata');
  }
  const packRoot = resolveRepositoryPath(root, directory, 'Prior UI-pattern evidence pack');
  ensureLocalDirectory(root, packRoot, 'Prior UI-pattern evidence pack', false);
  return packRoot;
}

function archivedUiPatternOptions(options, root) {
  return {
    ...options,
    root,
    uiPatternBundle: null,
    uiPatternHistoryRoot: options.uiPatternHistoryRoot && resolve(options.root, options.uiPatternHistoryRoot),
  };
}

function prepareStagedUiPatternReview(context, candidate, candidatePath) {
  const previous = context.candidate;
  const sameManifest = candidate.visualManifest?.sha256 === previous.visualManifest?.sha256;
  const referenceProjection = sameManifest && candidate.canonicalHash !== previous.canonicalHash &&
    candidate.patterns.some(isUiPatternPrimitiveReference) &&
    withUiPatternPrimitiveReferences(previous, uiPatternPrimitiveReferenceSelection(candidate)).canonicalHash === candidate.canonicalHash;
  const base = sameManifest && (candidate.canonicalHash === previous.canonicalHash || referenceProjection)
    ? context.review
    : migrateUiPatternReview(context.review, previous, candidate);
  for (const id of Object.keys(context.review.evidenceReviews ?? {})) {
    if (!Object.hasOwn(base.evidenceReviews ?? {}, id)) {
      throw new ConfigError(`Staged refresh would drop saved evidence decisions for ${id}; reconcile that family explicitly`);
    }
  }
  return prepareUiPatternReviewDraft({
    ...base, candidate: { path: candidatePath, canonicalHash: candidate.canonicalHash },
  }, candidate);
}

function planStagedUiPatternRefresh(sub, scan, config, options, { archivedReview = false } = {}) {
  const { root } = options;
  const priorPackRoot = priorUiPatternPackRoot(options);
  if (archivedReview && priorPackRoot === root) {
    throw new ConfigError('Staged Review requires a separate prior UI-pattern evidence pack');
  }
  const packRoot = options.uiPatternDraftPackRoot ? priorUiPatternPackRoot({
    root, uiPatternPriorPackRoot: options.uiPatternDraftPackRoot,
  }) : root;
  const context = selectedUiPatternContext(archivedReview ? archivedUiPatternOptions(options, priorPackRoot) : options, true);
  // Archived artifacts are read from the pack; immutable source commits
  // referenced by their captures are still resolved in the project checkout.
  if (archivedReview) context.sourceRoot = root;
  const referenceSelection = {
    layout: Boolean(options.uiPatternLayoutReferences),
    text: Boolean(options.uiPatternTextReference),
  };
  const stageReferences = referenceSelection.layout || referenceSelection.text;
  const policyPath = config.journeys?.policy;
  const directory = options.uiPatternOutputDir;
  const destination = resolveRepositoryPath(root, directory, 'Staged UI-pattern output directory');
  if (options.uiPatternPriorPackRoot) {
    if (relative(priorPackRoot, destination).split(sep)[0] !== '..') {
      throw new ConfigError('Staged output may not be written into the prior UI-pattern evidence pack');
    }
    if (!context.candidate.visualManifest ||
        readRepositoryFile(priorPackRoot, context.paths.candidate, 'UI-pattern prior candidate')?.sha256 !== context.candidateSha256) {
      throw new ConfigError('Prior UI-pattern evidence pack does not contain the exact selected candidate bytes and bound manifest');
    }
  }
  const priorManifest = verifyStagedUiPatternEvidence(context, {
    policyPath, packRoot: priorPackRoot, archived: Boolean(options.uiPatternPriorPackRoot),
    verifyAllDom: Boolean(options.uiPatternPriorPackRoot || stageReferences),
  });
  const previous = context.candidate;
  if (stageReferences) {
    if (!priorManifest || !previous.implementationVariants) {
      throw new ConfigError('Implementation references require the exact selected semantic archive');
    }
    if (directory.split('/').some((part) => part === '.' || part === '.git')) {
      throw new ConfigError('Staged UI-pattern output directory must use a clean repository-relative path');
    }
    const candidate = withUiPatternPrimitiveReferences(previous, referenceSelection);
    const selected = uiPatternPrimitiveReferenceSelection(candidate);
    if ((referenceSelection.layout && !selected.layout) || (referenceSelection.text && !selected.text)) {
      throw new ConfigError('The selected archive does not contain the requested implementation references');
    }
    const paths = uiPatternBundlePaths(directory);
    const review = prepareStagedUiPatternReview(context, candidate, paths.candidate);
    const discovery = { canonicalHash: candidate.canonicalHash, sha256: sha256(serializeUiPatternArtifact(candidate)) };
    const verifyManifest = () => {
      const { path, sha256: expected } = previous.visualManifest;
      if (`sha256:${readRepositoryFile(root, path, 'UI-pattern visual manifest')?.sha256}` !== expected) {
        throw new ConfigError('UI-pattern manifest changed during staged refresh; no outputs written');
      }
    };
    return { context, next: { ...context, root, candidate, review, discovery, discoveryCandidate: candidate },
      priorPackRoot, destination, paths, directory, verifyManifest };
  }
  const baseline = loadBaseline(root, config.patterns.baseline, null);
  const selectedReferences = uiPatternPrimitiveReferenceSelection(previous);
  const discover = (source) => createUiPatternCandidate({
    scan, config, baseline, source,
    primitiveReferences: selectedReferences.layout || selectedReferences.text ? selectedReferences : false,
  });
  // A purpose correction describes exact selections in the verified archive.
  // Keep the selected source inventory even if a new discovery would differ.
  const archiveCorrection = sub !== 'evidence-review' && (options.uiPatternPopupPurposes.length > 0 ||
    options.uiPatternInlineLayoutProof || options.uiPatternSelectPickerReferences.length > 0);
  let candidate = archiveCorrection && sub === 'attach-visuals' ? previous : discover(previous.source);
  const declaredIds = new Set([...candidate.patterns, ...(candidate.implementationVariants ?? [])].map(({ id }) => id));
  // Visual attachment can enrich nested implementation-variant descriptors,
  // which affect canonical identity. Compare discovery with like evidence.
  const comparable = !archiveCorrection && priorManifest?.patterns.every(({ patternId }) => declaredIds.has(patternId))
    ? applyUiPatternVisualManifest(candidate, priorManifest, {
        ...previous.visualManifest,
        stackCompositionVersion: previous.visualManifest.stackCompositionVersion ?? 0,
        textEntryProofVersion: previous.visualManifest.textEntryProofVersion ?? 0,
        resolveDomSnapshot: repositoryDomSnapshotResolver(priorPackRoot),
        verifySupportingCapture: previous.visualManifest.popupPurposeObservations?.length ||
          previous.visualManifest.selectPickerReferences?.length ||
          previous.visualManifest.inlineLayoutProofVersion === 1
          ? uiPatternSupportingCaptureVerifier(priorPackRoot, previous, { archived: Boolean(options.uiPatternPriorPackRoot) }) : null,
        resolvePickerSource: pickerSourceDigests(priorPackRoot),
      })
    : candidate;
  const unchangedDiscovery = comparable.canonicalHash === previous.canonicalHash;
  if (sub === 'attach-visuals' && !unchangedDiscovery) {
    throw new ConfigError('current UI-pattern discovery differs from the reviewed candidate; stage a semantic refresh before attaching visuals');
  }
  if (['migrate-semantic-review', 'evidence-review', 'evidence-discovery'].includes(sub)) {
    if (!config.patterns.semantic || !candidate.implementationVariants) {
      throw new ConfigError('patterns migrate-semantic-review requires a configured semantic profile');
    }
    const configSha = readRepositoryFile(root, CONFIG_FILE, 'UI-pattern configuration').sha256;
    const baselineSha = readRepositoryFile(root, config.patterns.baseline, 'UI-pattern baseline').sha256;
    if (!unchangedDiscovery ||
        previous.source.configuration?.sha256 !== configSha ||
        previous.source.baseline?.sha256 !== baselineSha) {
      candidate = discover({
        ...previous.source,
        configuration: { path: CONFIG_FILE, sha256: configSha },
        baseline: {
          path: config.patterns.baseline, sha256: baselineSha,
          semantics: 'historical-tolerated-growth-baseline',
        },
        semanticMigration: {
          fromCanonicalHash: previous.canonicalHash,
          profile: config.patterns.semantic.profile,
          mode: previous.implementationVariants ? 'semantic-refresh' : 'raw-to-semantic',
          activatesPolicy: false, activatesEnforcement: false,
        },
      });
    }
    assertPreservedUiPatternMatchers(previous, candidate);
  }
  const discovery = {
    canonicalHash: candidate.canonicalHash,
    sha256: sha256(serializeUiPatternArtifact(candidate)),
  };
  const discoveryCandidate = candidate;
  if (sub === 'evidence-discovery') return { directory, context, discovery, candidate };
  const manifestPath = options.uiPatternManifest ?? previous.visualManifest?.path ??
    (sub === 'attach-visuals' ? 'ux-guard/evidence/ui-patterns/manifest.json' : null);
  if (archiveCorrection && (!priorManifest || manifestPath !== previous.visualManifest.path)) {
    throw new ConfigError('Archive evidence qualification requires the reviewed candidate’s existing visual manifest');
  }
  const tabPatternModelVersion = options.uiPatternTabsModel ? 1 : previous.visualManifest?.tabPatternModelVersion;
  const inlinePatternModelVersion = options.uiPatternInlineModel ? 1 : previous.visualManifest?.inlinePatternModelVersion;
  const textEntryModelVersion = options.uiPatternTextEntryModel ? 1 : previous.visualManifest?.textEntryModelVersion;
  const badgeVariantLinkVersion = options.uiPatternBadgeMatch ? 1 : previous.visualManifest?.badgeVariantLinkVersion;
  let manifestSha;
  if (manifestPath) {
    const file = readRepositoryFile(packRoot, manifestPath, 'UI-pattern visual manifest');
    if (!file) throw new ConfigError(`UI-pattern visual manifest ${manifestPath} is unavailable`);
    manifestSha = `sha256:${file.sha256}`;
    if (archiveCorrection && manifestSha !== previous.visualManifest.sha256) {
      throw new ConfigError('Archive evidence qualification requires the exact selected visual manifest bytes');
    }
    const manifest = parseUiPatternVisualManifest(file.text);
    if (manifestSha !== previous.visualManifest?.sha256 &&
        (manifest.source.journeyReport || options.uiPatternManifest)) {
      const source = manifest.source;
      const bindsDiscovery = source.candidateCanonicalHash === candidate.canonicalHash &&
        source.candidateSha256 === `sha256:${sha256(serializeUiPatternArtifact(candidate))}`;
      const bindsSaved = unchangedDiscovery &&
        source.candidateCanonicalHash === previous.canonicalHash &&
        source.candidateSha256 === `sha256:${context.candidateSha256}`;
      if (!bindsDiscovery && !bindsSaved) {
        throw new ConfigError('New UI-pattern manifest does not bind the exact discovery candidate bytes and canonical identity');
      }
    }
    const inlineCommandObservations = [
      ...(manifestSha === previous.visualManifest?.sha256 ? previous.visualManifest.inlineCommandObservations ?? [] : []),
      ...options.uiPatternCommandObservations,
    ];
    const popupPurposeObservations = [...new Set([
      ...(manifestSha === previous.visualManifest?.sha256 ? previous.visualManifest.popupPurposeObservations ?? [] : []),
      ...options.uiPatternPopupPurposes,
    ])];
    const selectPickerReferences = [
      ...(manifestSha === previous.visualManifest?.sha256 ? previous.visualManifest?.selectPickerReferences ?? [] : []),
    ];
    for (const referencePath of options.uiPatternSelectPickerReferences) {
      const file = readRepositoryFile(root, referencePath, 'Select picker witness');
      if (!file) throw new ConfigError(`Select picker witness ${referencePath} is unavailable`);
      let reference;
      try { reference = JSON.parse(file.text); } catch {
        throw new ConfigError(`Select picker witness ${referencePath} is not valid JSON`);
      }
      if (!selectPickerReferences.some((existing) => sha256(existing) === sha256(reference))) {
        selectPickerReferences.push(reference);
      }
    }
    candidate = applyUiPatternVisualManifest(candidate, manifest, {
      path: manifestPath, sha256: manifestSha, tabPatternModelVersion, textEntryModelVersion,
      inlinePatternModelVersion, inlineCommandObservations,
      textEntrySearchObservations: [
        ...(manifestSha === previous.visualManifest?.sha256 ? previous.visualManifest?.textEntrySearchObservations ?? [] : []),
        ...options.uiPatternSearchObservations,
      ],
      badgeVariantLinkVersion,
      badgeSourceVariants: [
        ...(manifestSha === previous.visualManifest?.sha256 ? previous.visualManifest?.badgeSourceVariants ?? [] : []),
        ...options.uiPatternBadgeSourceVariants,
      ],
      fieldHelpModelVersion: previous.visualManifest?.fieldHelpModelVersion,
      inlineLayoutProofVersion: options.uiPatternInlineLayoutProof ? 1 : previous.visualManifest?.inlineLayoutProofVersion,
      popupPurposeObservations,
      selectPickerReferences: selectPickerReferences.length ? selectPickerReferences : undefined,
      resolvePickerSource: pickerSourceDigests(packRoot),
      verifySupportingCapture: popupPurposeObservations.length || selectPickerReferences?.length || options.uiPatternInlineLayoutProof ||
        previous.visualManifest?.inlineLayoutProofVersion === 1
        ? uiPatternSupportingCaptureVerifier(packRoot, {
            visualManifest: { path: manifestPath, sha256: manifestSha, canonicalHash: manifest.canonicalHash },
          }) : null,
      resolveDomSnapshot: repositoryDomSnapshotResolver(packRoot),
    });
    if (options.uiPatternPriorPackRoot || manifestSha !== previous.visualManifest?.sha256 ||
        manifestPath !== previous.visualManifest?.path || options.uiPatternTabsModel || options.uiPatternInlineModel ||
        options.uiPatternTextEntryModel || options.uiPatternSearchObservations.length ||
        options.uiPatternBadgeMatch || options.uiPatternBadgeSourceVariants.length ||
        archiveCorrection) {
      verifyStagedUiPatternEvidence({ root, candidate }, {
        policyPath, packRoot, verifyAllDom: Boolean(options.uiPatternPriorPackRoot),
      });
    }
  }
  if (directory.split('/').some((part) => part === '.' || part === '.git')) {
    throw new ConfigError('Staged UI-pattern output directory must use a clean repository-relative path');
  }
  const paths = uiPatternBundlePaths(directory);
  const review = prepareStagedUiPatternReview(context, candidate, paths.candidate);
  const next = {
    ...context, root: packRoot, candidate, review, discovery, discoveryCandidate,
    retirementPolicyPath: options.uiPatternPriorPackRoot ? policyPath : undefined,
  };
  refreshUiPatternContext(context);
  const verifyManifest = () => {
    if (manifestPath && `sha256:${readRepositoryFile(packRoot, manifestPath, 'UI-pattern visual manifest')?.sha256}` !== manifestSha) {
      throw new ConfigError('UI-pattern manifest changed during staged refresh; no outputs written');
    }
  };
  verifyManifest();
  return { context, next, priorPackRoot, destination, paths, directory, verifyManifest };
}

function resolveUiPatternEvidenceDraft(options, context, next, priorPackRoot) {
  const plan = planUiPatternEvidenceDraft(context, next, priorPackRoot);
  return { ...loadUiPatternEvidenceDispositions(options.root, options.uiPatternEvidenceDraft, plan, next), plan };
}

const scopedPatternProofPath = directory => `${directory}/ui-pattern-scoped-proof.json`;

function scopedPatternRefresh(scan, config, options, { manifest, outputCandidate }) {
  const { root, uiPatternEvidenceDraft: path } = options;
  const initial = planStagedUiPatternRefresh('evidence-review', scan, config, {
    ...options, uiPatternBundle: null, uiPatternManifest: manifest, uiPatternOutputDir: posix.dirname(path),
  }, { archivedReview: options.archivedPatternReview });
  const { context: previous, next, priorPackRoot, verifyManifest } = initial;
  const draft = resolveUiPatternEvidenceDraft(options, previous, next, priorPackRoot);
  const files = [];
  function pinned(filename, label, expected) {
    const file = readRepositoryFile(root, filename, label);
    if (!file || (expected && file.sha256 !== expected)) {
      throw new ConfigError(`Scoped pattern audit ${label} is missing or changed`);
    }
    files.push({ path: filename, sha256: file.sha256 });
    return file.text;
  }
  const proposal = options.uiPatternReplacementProposal;
  const policyPath = options.uiPatternReplacementPolicy;
  const pin = JSON.parse(pinned(proposal, 'replacement proposal'));
  const policy = JSON.parse(pinned(policyPath, 'replacement policy'));
  const proofPath = options.uiPatternSupplementalProof;
  const gate = prospectiveReplacementContext({ root, path, plan: draft.plan, pin, policy });
  if (proofPath) gate.supplementalProof = JSON.parse(pinned(proofPath, 'supplemental proof'));
  if (gate.review.canonicalHash !== draft.review.canonicalHash) {
    throw new ConfigError('Scoped pattern audit requires the exact submitted evidence review');
  }
  const { retirements, reconciliations } = verifyUiPatternRefreshApprovalDetails(gate);
  // The verifier matched the original candidate, saved draft path and owner
  // receipts. Only the generated review's candidate address is relocated.
  const { candidate } = gate;
  const review = prepareUiPatternReviewDraft({
    ...gate.review, candidate: { ...gate.review.candidate, path: outputCandidate },
  }, candidate);
  for (const { path, sha256 } of policy.receipts) pinned(path, 'authority-pinned receipt', sha256);
  pinned(path, 'submitted evidence draft', draft.receiptSha256);
  const pack = readUiPatternEvidencePack(root, candidate);
  const { policy: journeyPolicy } = readBoundUiPatternJourneyPolicy(root, config.journeys?.policy,
    pack.manifest, 'Scoped pattern audit');
  const report = pack.manifest.source.journeyReport;
  pinned(report.path, 'Browser journey report', report.sha256.replace(/^sha256:/, ''));
  const envelopes = verifyAdvisoryPatternEnvelopes(root, options.contextEnvelopes, pack, journeyPolicy);
  const verifyInputs = () => {
    refreshUiPatternContext(previous);
    verifyManifest();
    for (const ref of [...files, ...envelopes]) {
      if (readRepositoryFile(root, ref.path, 'Scoped pattern audit input')?.sha256 !== ref.sha256) {
        throw new ConfigError('Scoped pattern audit input changed during verification');
      }
    }
  };
  verifyInputs();
  const effects = reconciliations.flatMap(row => row.prospectiveReplacements ?? []);
  return {
    candidate, review, retirements, verifyInputs, commit: pack.report.run.provenance.candidate?.commit,
    base: pack.report.run.provenance.base?.commit,
    discovery: next.discovery, continuities: gate.continuities, receiptSha256: draft.receiptSha256,
    provenance: {
      bindingHash: draft.plan.bindingHash,
      proofFiles: files, browserEnvelopes: envelopes,
      prospectiveReplacements: effects.filter(effect => effect.continuity !== 'verified')
        .map(({ basis: { root: _root, ...basis }, ...effect }) => ({ ...effect, basis })),
      verifiedTabContinuities: effects.filter(effect => effect.continuity === 'verified'),
      supplementalClaims: reconciliations.flatMap(row =>
        [...(row.supplementalProof ?? []), ...(row.supplementalCoverage ? [row.supplementalCoverage] : [])]),
    },
  };
}

function buildAdvisoryPatternBundle(options, config, previous, next, priorPackRoot, draft) {
  if (draft.receiptSha256 !== options.advisoryPatternReceiptSha256) {
    throw new ConfigError('Advisory pattern assessment requires the exact recorded owner receipt SHA-256');
  }
  if (!config.journeys?.policy) throw new ConfigError('Advisory pattern assessment requires a Browser journey policy');
  const policyFile = readRepositoryFile(options.root, config.journeys.policy, 'Browser journey policy');
  const pack = readUiPatternEvidencePack(next.root, next.candidate);
  const envelopes = verifyAdvisoryPatternEnvelopes(next.root, options.contextEnvelopes,
    pack, parseJourneyPolicy(policyFile?.text));
  const continuities = [...verifyUiPatternLocalIdContinuities(next, previous, priorPackRoot), ...draft.replacements];
  const { gaps, exclusions, retirements } = assessUiPatternEvidenceDraft(previous, next, draft.plan, draft, continuities);
  const evidence = {
    receipt: { path: options.uiPatternEvidenceDraft, sha256: draft.receiptSha256, bindingHash: draft.receipt.bindingHash },
    envelopes, gaps, exclusions,
  };
  const { catalog, compliance } = createAdvisoryPatternArtifacts(next, evidence, next.discoveryCandidate, {
    resolvePickerSource: pickerSourceDigests(options.root),
  });
  const dir = options.uiPatternBundle ?? options.uiPatternOutputDir;
  const paths = {
    catalog: `${dir}/ui-pattern-catalog.advisory.json`,
    compliance: `${dir}/ui-pattern-compliance.advisory.json`,
  };
  const outputs = [[paths.catalog, catalog], [paths.compliance, compliance]]
    .map(([path, artifact]) => [path, serializeUiPatternArtifact(artifact)]);
  return { catalog, compliance, paths, outputs, retirements, continuities,
    commit: pack.report.run.provenance.candidate.commit };
}

function stagedEvidencePlan(ts, options, initial, { archivedReview = false } = {}) {
  const { root } = options;
  const path = `${initial.directory}/evidence-dispositions.draft.json`;
  const recommendationSurfaces = (commit) => {
    if (!commit) return [];
    try {
      const trust = resolveTrustedRevision(root, commit);
      if (trust.commit !== commit) return [];
      return loadConfig(root, trust).catalog.navigation.flatMap(file =>
        navSurfaces(ts, file, readTrusted(root, file, trust)));
    } catch { return []; } // Suggestions must not make manual review unavailable.
  };
  function makePlan({ context, next, priorPackRoot }, includePresentation, inspectProposal = true) {
    const plan = planUiPatternEvidenceDraft(context, next, priorPackRoot, includePresentation ? { recommendationSurfaces } : {});
    if (options.uiPatternReplacementProposal) {
      const file = readRepositoryFile(root, options.uiPatternReplacementProposal, 'UI-pattern replacement proposal');
      if (!file) throw new ConfigError('UI-pattern replacement proposal file is missing');
      const pin = JSON.parse(file.text);
      if (inspectProposal || !options.uiPatternReplacementPolicy) {
        plan.replacementProposal = plan.inspectReplacements(pin);
      }
      if (options.uiPatternReplacementPolicy) {
        const authority = readRepositoryFile(root, options.uiPatternReplacementPolicy, 'UI-pattern prospective replacement policy');
        if (!authority) throw new ConfigError('UI-pattern prospective replacement policy is missing');
        plan.replacementAuthority = { root, path, plan, pin, policy: JSON.parse(authority.text) };
      }
    }
    if (options.uiPatternAssessments) {
      const file = readRepositoryFile(root, options.uiPatternAssessments, 'UI-pattern model assessments');
      if (!file) throw new ConfigError('UI-pattern model assessments file is missing');
      const { suggestions, advisory } = readEvidenceAssessments(plan.assessmentRequest, JSON.parse(file.text));
      plan.presentation.model = suggestions;
      if (advisory) plan.presentation.advisory = { ...advisory,
        provenance: { assessmentFileSha256: file.sha256, ...plan.binding } };
    }
    return plan;
  }
  const reload = ({ inspectProposal = true } = {}) => {
    const config = loadConfig(root, null);
    const scan = scanFiles(ts, root, config, listSourceFiles(root, config));
    return makePlan(planStagedUiPatternRefresh('evidence-review', scan, config, options, { archivedReview }),
      Boolean(options.uiPatternAssessments), inspectProposal);
  };
  const plan = makePlan(initial, true);
  return { root, path, plan, reload };
}

function prepareWorkspaceEvidence(options) {
  const { root } = options;
  if (options.uiPatternHistoryRoot) {
    const historyPath = relative(root, resolve(root, options.uiPatternHistoryRoot)).split(sep).join('/');
    const history = resolveRepositoryPath(root, historyPath, 'Evidence history root');
    if (historyPath.split('/').includes('.git')) throw new ConfigError('Evidence history must be outside Git metadata');
    ensureLocalDirectory(root, history, 'Evidence history root', false);
  }
  const config = loadConfig(root, null);
  const ts = loadTypeScript();
  const scan = scanFiles(ts, root, config, listSourceFiles(root, config));
  // The explicitly selected archive supplies Evidence's predecessor. Its
  // repository-relative paths also identify the separate writable catalog.
  const initial = planStagedUiPatternRefresh('evidence-review', scan, config, options, { archivedReview: true });
  const { candidate } = initial.context.paths;
  const preview = posix.join(posix.dirname(candidate), posix.basename(DEFAULT_UI_PATTERN_PATHS.preview));
  const stage = stagedEvidencePlan(ts, options, initial, { archivedReview: true });
  readUiPatternEvidenceReceipt(root, stage.path, stage.plan);
  return { ...stage, archivedReview: true, patternPaths: { ...initial.context.paths, preview },
    retirementPolicyPath: config.journeys?.policy };
}

async function openStagedUiPatternEvidence(ts, options, io, initial) {
  const { root, path, plan, reload } = stagedEvidencePlan(ts, options, initial);
  if (options.uiPatternHandoffFrom) {
    const file = readRepositoryFile(root, options.uiPatternHandoffFrom, 'Predecessor evidence stage coordinates');
    let coordinates;
    try { coordinates = JSON.parse(file?.text); } catch { throw new ConfigError('Invalid predecessor evidence stage coordinates'); }
    const required = ['root', 'manifest', 'review', 'priorPackRoot', 'outputDir', 'checkpoint'];
    const optional = ['historyRoot', 'progressRoot', 'progressPath'];
    const observationBindings = ['popupPurposes', 'searchObservations', 'inlineCommands', 'badgeSources'];
    const modelBindings = ['tabsModel', 'inlineModel', 'textEntryModel', 'badgeMatch'];
    if (!coordinates || required.some(key => typeof coordinates[key] !== 'string' || !coordinates[key]) ||
        Object.entries(coordinates).some(([key, value]) => {
          if (observationBindings.includes(key)) return !Array.isArray(value) || value.some(entry => typeof entry !== 'string' || !entry);
          if (modelBindings.includes(key)) return typeof value !== 'boolean';
          return ![...required, ...optional].includes(key) || typeof value !== 'string' || !value;
        }) ||
        !/^[1-9]\d*:[a-f0-9]{64}$/.test(coordinates.checkpoint)) {
      throw new ConfigError('Predecessor coordinates require root, manifest, review, priorPackRoot, outputDir and exact checkpoint');
    }
    // Rebuild the old stage independently. A caller cannot supply a plan JSON
    // or interpret the old choices under the current pack's configuration.
    const priorOptions = {
      ...options, root: resolve(root, coordinates.root), uiPatternManifest: coordinates.manifest,
      uiPatternReview: coordinates.review, uiPatternHistoryRoot: coordinates.historyRoot,
      uiPatternPriorPackRoot: coordinates.priorPackRoot, uiPatternOutputDir: coordinates.outputDir,
      uiPatternAssessments: null, uiPatternHandoffFrom: null, uiPatternTabsModel: coordinates.tabsModel ?? false,
      uiPatternInlineModel: coordinates.inlineModel ?? false, uiPatternTextEntryModel: coordinates.textEntryModel ?? false,
      uiPatternBadgeMatch: coordinates.badgeMatch ?? false, uiPatternPopupPurposes: coordinates.popupPurposes ?? [],
      uiPatternSearchObservations: coordinates.searchObservations ?? [], uiPatternCommandObservations: coordinates.inlineCommands ?? [],
      uiPatternBadgeSourceVariants: coordinates.badgeSources ?? [],
    };
    const cfg = loadConfig(priorOptions.root, null);
    const scan = scanFiles(ts, priorOptions.root, cfg, listSourceFiles(priorOptions.root, cfg));
    const rebuilt = planStagedUiPatternRefresh('evidence-review', scan, cfg, priorOptions);
    const prior = stagedEvidencePlan(ts, priorOptions, rebuilt);
    const successorPlan = reload();
    if (successorPlan.bindingHash !== plan.bindingHash || prior.reload().bindingHash !== prior.plan.bindingHash) {
      throw new ConfigError('Evidence or saved authority changed while staging the handoff; no decisions written');
    }
    const outcome = handoffEvidenceProgress({
      predecessor: { root: coordinates.progressRoot ? resolve(root, coordinates.progressRoot) : prior.root,
        path: coordinates.progressPath ?? prior.path, plan: prior.plan, checkpoint: coordinates.checkpoint },
      successor: { root, path, plan: successorPlan },
    });
    io.out.write(`${JSON.stringify({ path, bindingHash: plan.bindingHash, ...outcome }, null, 2)}\n`);
    return 0;
  }
  if (options.format === 'json') {
    const { binding, bindingHash, rows, unresolved, carried } = plan;
    let prospective;
    if (plan.replacementAuthority) {
      const context = prospectiveReplacementContext(plan.replacementAuthority);
      if (options.uiPatternSupplementalProof) {
        const proof = readRepositoryFile(root, options.uiPatternSupplementalProof, 'UI-pattern supplemental approval proof');
        if (!proof) throw new ConfigError('UI-pattern supplemental proof file is missing');
        context.supplementalProof = JSON.parse(proof.text);
      }
      const remaining = [...uiPatternRefreshApprovalReconciliations(context)];
      const blockers = remaining.reduce((count, row) => count + row.blocking, 0);
      if (!blockers) verifyUiPatternRefreshApprovals(context);
      const progress = readEvidenceProgress(root, path, plan);
      prospective = { ...prepareProspectiveReplacementReview(plan.replacementAuthority),
        checkpoint: progress?.version ?? null, savedChoices: progress?.decisions.length ?? 0,
        eligible: blockers === 0, blockers,
        remaining: remaining.filter(row => row.blocking).map(({ patternId, blocking, missing }) => ({
          patternId, blocking, missing: missing.map(({ observationId }) => observationId),
        })),
        effects: remaining.flatMap(row => row.prospectiveReplacements ?? []) };
    }
    io.out.write(`${JSON.stringify({ path, binding, bindingHash, rows, unresolved,
      ...(carried.length ? { carried } : {}),
      recommendations: plan.presentation.recommendations,
      controlGroups: plan.presentation.controlGroups,
      assessmentRequest: plan.assessmentRequest,
      ...(plan.presentation.advisory ? { assessmentAdvisory: plan.presentation.advisory } : {}),
      ...(plan.replacementProposal ? { replacementProposal: plan.replacementProposal.metadata } : {}),
      ...(prospective ? { prospective } : {}),
    }, null, 2)}\n`);
    return 0;
  }
  let workspaceUrl;
  if (options.reviewWorkspaceSession) {
    const workspace = readReviewSession(resolve(root, options.reviewWorkspaceSession));
    if (!workspace.port) throw new ConfigError('Start the linked Review workspace before opening staged evidence');
    workspaceUrl = `http://127.0.0.1:${workspace.port}/#token=${workspace.token}&tab=ui-patterns`;
  }
  const server = await serveUiPatternEvidenceDraft({ root, path, plan, reload, workspaceUrl, port: options.port ?? 0 });
  io.out.write(`Open private staged evidence review: ${server.url}\n`);
  const stop = () => server.close();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  await server.closed;
  process.off('SIGINT', stop);
  process.off('SIGTERM', stop);
  return 0;
}

function stageUiPatternRefresh(sub, scan, config, options, io, ts) {
  if (sub === 'migrate-semantic-review' && options.uiPatternReplacementPolicy) {
    const { root, uiPatternOutputDir: directory } = options;
    const destination = resolveRepositoryPath(root, directory, 'Staged UI-pattern output directory');
    const priorRoot = priorUiPatternPackRoot(options);
    if (directory.split('/').some(part => part === '.' || part === '.git') ||
        relative(priorRoot, destination).split(sep)[0] !== '..') {
      throw new ConfigError('Scoped pattern bundle must be outside the prior evidence pack and Git metadata');
    }
    const paths = { ...uiPatternBundlePaths(directory), scopedProof: scopedPatternProofPath(directory) };
    const scoped = scopedPatternRefresh(scan, config, options, {
      manifest: options.uiPatternManifest, outputCandidate: paths.candidate,
    });
    const { candidate, review, provenance, verifyInputs } = scoped;
    const outputs = [[paths.candidate, candidate], [paths.preview, createUiPatternCatalog(candidate, review)],
      [paths.scopedProof, provenance], [paths.review, review]]
      .map(([path, artifact]) => [path, serializeUiPatternArtifact(artifact)]);
    writeStagedPatternOutputs(root, directory, destination, outputs, paths.review, verifyInputs);
    io.out.write(`${JSON.stringify({ command: `patterns ${sub}`, paths, active: false, scopedEvidence: provenance }, null, 2)}\n`);
    return 0;
  }
  const initial = planStagedUiPatternRefresh(sub, scan, config, options);
  if (sub === 'evidence-discovery') {
    const path = `${initial.directory}/ui-pattern-discovery.json`;
    const text = serializeUiPatternArtifact(initial.candidate);
    const current = readRepositoryFile(options.root, path, 'Staged UI-pattern discovery');
    refreshUiPatternContext(initial.context);
    if (!current) writeNewFile(options.root, path, text, 'Staged UI-pattern discovery');
    else if (current.text !== text) throw new ConfigError('Staged UI-pattern discovery already exists with different bytes');
    io.out.write(`${JSON.stringify({ path, ...initial.discovery }, null, 2)}\n`);
    return 0;
  }
  if (sub === 'evidence-review') return openStagedUiPatternEvidence(ts, options, io, initial);
  const { root } = options;
  const { context, next, priorPackRoot, destination, paths, directory, verifyManifest } = initial;
  let draft;
  if (options.uiPatternEvidenceDraft) {
    draft = resolveUiPatternEvidenceDraft(options, context, next, priorPackRoot);
    next.review = draft.review;
  }
  const { candidate, review } = next;
  const advisory = options.advisoryPatternReceiptSha256
    ? buildAdvisoryPatternBundle(options, config, context, next, priorPackRoot, draft) : null;
  const continuities = advisory?.continuities ?? (options.uiPatternPriorPackRoot
    ? [...verifyUiPatternLocalIdContinuities(next, context, priorPackRoot), ...(draft?.replacements ?? [])] : []);
  const witnesses = advisory?.retirements ?? verifyUiPatternRefreshApprovals({ ...next, continuities });
  refreshUiPatternContext(context);
  verifyManifest();
  const outputs = Object.entries({ candidate })
    .map(([key, artifact]) => [paths[key], serializeUiPatternArtifact(artifact)]);
  outputs.push(...(advisory?.outputs ?? [[paths.preview, serializeUiPatternArtifact(createUiPatternCatalog(candidate, review))]]));
  outputs.push([paths.review, serializeUiPatternArtifact(review)]);
  writeStagedPatternOutputs(root, directory, destination, outputs, paths.review, () => {
    refreshUiPatternContext(context);
    verifyManifest();
  });
  io.out.write(`${JSON.stringify({
    command: `patterns ${sub}`,
    paths: advisory ? { candidate: paths.candidate, review: paths.review, ...advisory.paths } : paths,
    sourceReview: context.paths.review,
    candidateCanonicalHash: candidate.canonicalHash,
    reviewRevision: review.revision, verifiedProofRetirements: witnesses,
    ...(continuities.length ? { verifiedLocalIdContinuities: continuities } : {}),
  }, null, 2)}\n`);
  return 0;
}

function writeStagedPatternOutputs(root, directory, destination, outputs, reviewPath, verifyInputs) {
  ensureLocalDirectory(root, dirname(destination), 'Staged UI-pattern output directory', false);
  try {
    mkdirSync(destination);
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
    ensureLocalDirectory(root, destination, 'Staged UI-pattern output directory', false);
    if (outputs.some(([path, text]) => readRepositoryFile(root, path, 'UI-pattern staged artifact')?.text !== text)) {
      throw new ConfigError(`${directory} already exists with different or incomplete outputs; choose a fresh staging directory`);
    }
    return;
  }
  for (const [path, text] of outputs) {
    // The review is the last file. Never leave a usable bundle on a
    // concurrent input change or an earlier write failure.
    if (path === reviewPath) verifyInputs();
    writeNewFile(root, path, text, 'UI-pattern staged artifact');
  }
}

function repositoryDomSnapshotResolver(root) {
  return ({ path, sha256 }, asset) => {
    const file = readRepositoryFile(
      root,
      path,
      `UI-pattern DOM snapshot ${asset?.id ?? path}`,
    );
    if (!file) {
      throw new ConfigError(`UI-pattern DOM snapshot ${path} is missing`);
    }
    const expected = sha256.startsWith('sha256:')
      ? sha256.slice('sha256:'.length)
      : sha256;
    if (!/^[a-f0-9]{64}$/.test(expected) || file.sha256 !== expected) {
      throw new ConfigError(
        `UI-pattern DOM snapshot ${path} does not match its declared SHA-256`,
      );
    }
    return file.text;
  };
}

function writeUiPatternArtifacts(root, artifacts) {
  const entries = [
    [DEFAULT_UI_PATTERN_PATHS.candidate, artifacts.candidate],
    [DEFAULT_UI_PATTERN_PATHS.review, artifacts.review],
    [DEFAULT_UI_PATTERN_PATHS.preview, artifacts.preview],
  ];
  for (const [path, artifact] of entries) {
    const full = join(root, path);
    ensureLocalDirectory(root, dirname(full), `UI-pattern artifact ${path}`, true);
    try {
      writeFileSync(full, serializeUiPatternArtifact(artifact), { flag: 'wx' });
    } catch (error) {
      if (error?.code === 'EEXIST') {
        throw new ConfigError(`${path} already exists; refusing to overwrite it`);
      }
      throw new ConfigError(`${path} could not be written`);
    }
  }
}

function evaluatePatternScan(ts, config, trust, options) {
  const scan = scanFiles(ts, options.root, config, listSourceFiles(options.root, config));
  const baseline = loadBaseline(options.root, config.patterns.baseline, trust);
  return { ...patternEvaluation(scan, baseline), baseline };
}

function patternEvaluation(scan, baseline) {
  const result = compare(scan, baseline);
  const code = result.findings.length ? 1 : 0;
  return {
    code,
    result,
    scan,
    summary: {
      status: code ? 'findings' : 'clean',
      files: scan.files.length,
      inventory: sortedInventory(scan.inventory),
      findings: result.findings,
      stale: result.stale,
    },
  };
}

function sortedInventory(inventory) {
  return Object.fromEntries(
    Object.entries(inventory)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, counts]) => [
        key,
        Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b))),
      ]),
  );
}

function resultDocument(command, code, results) {
  return {
    kind: 'ux-guard-command-result',
    version: 2,
    command,
    status: code === 0 ? 'clean' : 'findings',
    exitCode: code,
    ...results,
  };
}

function loadBaseline(root, path, trust) {
  let parsed;
  try {
    parsed = JSON.parse(readTrusted(root, path, trust));
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError(`${path} is not valid JSON`);
  }
  return validateBaseline(parsed);
}

function writeBaseline(root, path, baseline, exclusive = false) {
  const full = join(root, path);
  ensureLocalDirectory(root, dirname(full), 'patterns.baseline', true);
  if (!exclusive && existsSync(full) && lstatSync(full).isSymbolicLink()) {
    throw new ConfigError(`${path} is a symbolic link; refusing to overwrite it`);
  }
  try {
    writeFileSync(full, `${JSON.stringify(baseline, null, 2)}\n`, exclusive ? { flag: 'wx' } : undefined);
  } catch (error) {
    if (exclusive && error?.code === 'EEXIST') throw new ConfigError(`${path} already exists; use patterns update`);
    throw new ConfigError(`${path} could not be written`);
  }
}

export const CANARY_FILE = '__ux-guard-canary__/KnownBad.tsx';
export const CANARY_VALUE = 'ux-guard-canary';

export function canarySource(config) {
  const { components, icons } = config.patterns;
  const component = components.names[0];
  const prop = components.props[0];
  const icon = icons.modules.find((module) => !icons.allowed.includes(module));
  if (!icon) throw new ConfigError('canary needs at least one icon module that is not allowed');
  return [
    `import { ${component} } from '${components.module}';`,
    `import { Canary } from '${icon}';`,
    'export function KnownBad() {',
    '  return (',
    `    <div style={{ width: '13px', color: '#abcdef' }}>`,
    `      <${component} ${prop}="${CANARY_VALUE}">x</${component}>`,
    '      <button type="button"><Canary /></button>',
    '    </div>',
    '  );',
    '}',
    '',
  ].join('\n');
}

function canary(ts, config, scan, baseline, io) {
  const injected = scanSource(ts, CANARY_FILE, canarySource(config), config);
  const combined = structuredClone(scan);
  for (const { key, value } of injected.controls) {
    combined.inventory[key] ??= {};
    combined.inventory[key][value] = (combined.inventory[key][value] ?? 0) + 1;
  }
  for (const rule of DEBT_RULES) {
    if (injected.debt[rule] > 0) combined.debt[rule][CANARY_FILE] = injected.debt[rule];
  }
  const { findings } = compare(combined, baseline);
  const expectedKey = `${config.patterns.components.names[0]}.${config.patterns.components.props[0]}`;
  const missing = [];
  if (!findings.some((f) => f.rule === 'new-control-value' && f.key === expectedKey && f.value === CANARY_VALUE)) {
    missing.push('new-control-value');
  }
  for (const rule of DEBT_RULES) {
    if (!findings.some((f) => f.rule === rule && f.file === CANARY_FILE)) missing.push(rule);
  }
  if (missing.length) {
    io.err.write(`ux-guard: known-bad canary was not rejected for ${missing.join(', ')}\n`);
    return 1;
  }
  io.out.write('ux-guard: known-bad pattern canary was rejected by every rule\n');
  return 0;
}
