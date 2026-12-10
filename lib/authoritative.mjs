import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { resolve } from 'node:path';
import {
  compareJourneyBaseline,
  compareJourneyOperationalFloor,
  parseJourneyBaseline,
  unavailableJourneyComparison,
} from './baselines.mjs';
import {
  catalogPolicy,
  loadCatalog,
  loadSurfaces,
  validateCatalog,
} from './catalog.mjs';
import {
  loadConfig,
  loadTypeScript,
  readTrusted,
  resolveTrustedRevision,
  trustedFileExists,
} from './config.mjs';
import { parseJourneyPolicy } from './journey-policy.mjs';
import {
  createInterfaceAudit,
  parseInterfaceIntent,
} from './interfaces.mjs';
import {
  compare,
  compareOperationalScan,
  scanEntries,
  validateBaseline,
} from './patterns.mjs';
import { createAuthoritativeRatchetDecision } from './ratchet.mjs';
import { canonicalize, policyDigest, resolveRunIdentity } from './run-contract.mjs';
import {
  aggregateJourneyShards,
  JourneyShardUpgradeError,
} from './shards.mjs';
import {
  compareTargetAttainment,
  evaluateTargetAttainment,
  parseOwnerTargets,
  unavailableTargetAttainment,
} from './targets.mjs';
import {
  createVerdictReport,
  renderVerdictMarkdown,
} from './verdicts.mjs';
import {
  compareVisualManifests,
  compareVisualOperationalFloor,
  parseVisualCheckpointPolicy,
  parseVisualManifest,
  parseVisualProfileSet,
  unavailableVisualComparison,
  VisualContractError,
} from './visuals.mjs';
import { ConfigError, parseYamlSubset } from './yaml.mjs';

export const AUTHORITATIVE_BUNDLE_KIND = 'ux-guard-authoritative-advisory';
export const AUTHORITATIVE_BUNDLE_VERSION = 2;

export class AuthoritativeUpgradeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AuthoritativeUpgradeError';
  }
}

export function createAuthoritativeAdvisory({
  root,
  base,
  candidate,
  shards,
  visuals,
  floorShards = null,
  floorVisuals = null,
  producer = null,
  policyChanges = [],
  patternConsistency = [],
  project = 'chromium',
  browser = 'chromium',
  profile = 'Desktop Chrome',
  repetitions = 3,
} = {}) {
  if (!base) throw new ConfigError('authoritative advisory requires --base');
  if (!candidate) throw new ConfigError('authoritative advisory requires --candidate');
  if (!shards) throw new ConfigError('authoritative advisory requires --shards');
  if (!Number.isSafeInteger(repetitions) || repetitions < 1) {
    throw new ConfigError('authoritative advisory repetitions must be a positive integer');
  }

  const trust = resolveTrustedRevision(root, base);
  const config = loadConfig(root, trust);
  if (config.visuals && !visuals) {
    throw new ConfigError('authoritative advisory requires --visuals');
  }
  if (floorShards && config.visuals && !floorVisuals) {
    throw new ConfigError(
      'authoritative operational floor requires --floor-visuals',
    );
  }
  if (floorVisuals && !floorShards) {
    throw new ConfigError(
      'authoritative --floor-visuals requires --floor-shards',
    );
  }
  const ts = loadTypeScript();
  const candidateCatalog = validateCatalog(
    loadCatalog(root, config),
    loadSurfaces(ts, root, config),
  );
  const trustedCatalog = catalogPolicy(
    parseYamlSubset(readTrusted(root, config.catalog.path, trust)),
  );
  const catalogFindings = evaluateCatalogBoundary(
    candidateCatalog,
    trustedCatalog.inventory,
  );
  if (catalogFindings.length) {
    throw new ConfigError(
      `candidate catalog violates trusted policy: ${catalogFindings
        .map((finding) => finding.rule)
        .join(', ')}`,
    );
  }

  const floorScan = scanRevision(ts, root, config, trust.commit);
  const scan = scanRevision(ts, root, config, candidate);
  const patternBaseline = parsePatternBaseline(
    readTrusted(root, config.patterns.baseline, trust),
    config.patterns.baseline,
  );
  const reviewedPatternComparison = compare(scan, patternBaseline);
  const patternComparison = compareOperationalScan(floorScan, scan);
  const patternSummary = {
    status: patternComparison.findings.length ? 'findings' : 'clean',
    files: scan.files.length,
    findings: patternComparison.findings,
    stale: patternComparison.improvements,
  };

  if (!config.journeys) {
    throw new ConfigError('trusted policy does not configure journey reporting');
  }
  const policy = parseJourneyPolicy(
    readTrusted(root, config.journeys.policy, trust),
  );
  const runIdentity = resolveRunIdentity(root, {
    policy,
    candidateCommit: candidate,
    baseCommit: trust.commit,
    browser: { name: browser, profile },
    adapters: { playwright: '1', repetitions: String(repetitions) },
  });

  let measurements;
  let floorMeasurements = null;
  try {
    measurements = aggregateJourneyShards({
      directory: resolve(shards),
      policy,
      catalog: candidateCatalog,
      runIdentity,
      project,
      repetitions,
      artifactPath: 'candidate-evidence/journey-shards',
    });
    if (floorShards) {
      floorMeasurements = aggregateJourneyShards({
        directory: resolve(floorShards),
        policy,
        catalog: candidateCatalog,
        runIdentity: resolveRunIdentity(root, {
          policy,
          candidateCommit: trust.commit,
          baseCommit: trust.commit,
          browser: { name: browser, profile },
          adapters: { playwright: '1', repetitions: String(repetitions) },
        }),
        project,
        repetitions,
        artifactPath: 'trusted-base-evidence/journey-shards',
      });
    }
  } catch (error) {
    if (error instanceof JourneyShardUpgradeError) {
      throw new AuthoritativeUpgradeError(error.message);
    }
    throw error;
  }

  const comparisonEvaluation = evaluateComparison({
    root,
    trust,
    config,
    policy,
    report: measurements,
    floorReport: floorMeasurements,
  });
  const targets = evaluateTargets({
    root,
    trust,
    config,
    policy,
    report: measurements,
  });
  const floorTargets = floorMeasurements
    ? evaluateTargets({
        root,
        trust,
        config,
        policy,
        report: floorMeasurements,
      })
    : null;
  const targetRatchet = floorTargets
    ? compareTargetAttainment(floorTargets, targets)
    : {
        status: 'not-evaluated',
        reason: 'Trusted-base operational target evidence was not supplied.',
        summary: {
          regressions: 0,
          improvements: 0,
          unchanged: 0,
          notEvaluated: 0,
        },
        hardFloors: [],
        journeys: [],
      };
  const visualSummary = config.visuals
    ? evaluateVisuals({
        root,
        trust,
        config,
        candidateRoot: resolve(visuals),
        floorRoot: floorVisuals ? resolve(floorVisuals) : null,
      })
    : unconfiguredVisuals();
  const readinessEvidence = {
    ...(comparisonEvaluation.readinessEvidence ?? {}),
    trustedExecution: true,
    enforcementApproved:
      comparisonEvaluation.readinessEvidence?.enforcementApproved === true,
  };
  const verdict = createVerdictReport({
    catalog: candidateCatalog,
    policy,
    measurements,
    patterns: patternSummary,
    comparison: comparisonEvaluation.comparison,
    targets,
    readinessEvidence,
    visuals: visualSummary,
  });
  const interfaceIntent = loadInterfaceIntent(root, trust, config);
  const interfaces = createInterfaceAudit({
    useCases: candidateCatalog.useCases,
    intent: interfaceIntent,
    evaluations: verdict.useCases.map((useCase) =>
      authoritativeBrowserEvaluation(
        useCase,
        verdict,
        browserRequirementEvaluation({
          useCaseId: useCase.useCaseId,
          intent: interfaceIntent,
          policy,
          report: measurements,
        }),
      ),
    ),
    floorEvaluations: floorMeasurements
      ? candidateCatalog.useCases.map(({ id: useCaseId }) => ({
          useCaseId,
          interfaceId: 'browser-ui',
          requirements: browserRequirementEvaluation({
            useCaseId,
            intent: interfaceIntent,
            policy,
            report: floorMeasurements,
          }),
        }))
      : [],
  });

  const bundle = {
    kind: AUTHORITATIVE_BUNDLE_KIND,
    version: AUTHORITATIVE_BUNDLE_VERSION,
    authority: 'trusted-base-advisory',
    rollout: 'advisory',
    baseCommit: trust.commit,
    candidateCommit: measurements.run.provenance.candidate.commit,
    audit: {
      candidateCatalog: {
        inventory: candidateCatalog.inventory,
        trustedInventory: trustedCatalog.inventory,
        useCases: candidateCatalog.useCases.length,
        surfaces: candidateCatalog.surfaces.length,
        unmapped: candidateCatalog.unmapped.length,
        findings: catalogFindings,
      },
      candidateSource: {
        files: scan.files.length,
        patternFindings: patternComparison.findings,
        stalePatternEntries: patternComparison.improvements,
        knownDebt: patternComparison.knownDebt,
        improvements: patternComparison.improvements,
        reviewedBaselineFindings: reviewedPatternComparison.findings,
      },
      candidateVisuals: {
        manifest: visualSummary.candidate.manifestPath,
        canonicalHash: visualSummary.candidate.canonicalHash,
        images: visualSummary.candidate.images,
        comparison: visualSummary.status,
      },
    },
    operationalFloor: {
      status: floorMeasurements ? 'available' : 'not-evaluated',
      source: floorMeasurements
        ? 'immutable trusted-base execution and source'
        : 'reviewed checked-in baseline only',
      journeys: comparisonEvaluation.comparison,
      targets: targetRatchet,
      patterns: patternComparison,
      visuals: visualSummary.comparison,
    },
    producer: producer ?? {
      evidence: 'unattested',
      aggregation: 'trusted-base-owned',
      candidateProductCodeExecuted: true,
      candidateHarnessExecuted: null,
    },
    interfaces,
    journeys: measurements,
    verdict,
    markdown: renderAuthoritativeMarkdown(verdict),
  };
  bundle.decision = createAuthoritativeRatchetDecision({
    bundle,
    policyChanges,
    producer: bundle.producer,
    patternConsistency,
  });
  return canonicalize(bundle);
}

function evaluateCatalogBoundary(catalog, trustedInventory) {
  const findings = [];
  if (trustedInventory === 'complete' && catalog.inventory !== 'complete') {
    findings.push({ rule: 'catalog-policy-downgrade' });
  }
  if (
    (trustedInventory === 'complete' || catalog.inventory === 'complete') &&
    catalog.unmapped.length > 0
  ) {
    findings.push({
      rule: 'unmapped-complete-inventory',
      count: catalog.unmapped.length,
    });
  }
  return findings;
}

function loadInterfaceIntent(root, trust, config) {
  const path = config.interfaces?.intent;
  if (!path) return null;
  if (!trustedFileExists(root, path, trust)) {
    throw new ConfigError(
      `interface intent is not present at trusted revision ${trust.ref}`,
    );
  }
  try {
    return parseInterfaceIntent(readTrusted(root, path, trust));
  } catch (error) {
    throw new ConfigError(`${path}: ${error.message}`);
  }
}

function authoritativeBrowserEvaluation(
  useCase,
  verdict,
  requirements = { results: [] },
) {
  const score = verdict.scoring.useCases.find(
    ({ useCaseId }) => useCaseId === useCase.useCaseId,
  );
  const targetJourneys = verdict.targetAttainment.journeys.filter(
    ({ useCaseId }) => useCaseId === useCase.useCaseId,
  );
  const comparisons = verdict.regression.journeyComparison.journeys.filter(
    ({ journeyRef }) =>
      journeyRef.startsWith(`journey.${useCase.useCaseId}.`),
  );
  const comparisonStatuses = comparisons.map(({ status }) => status);
  const regressionStatus = comparisonStatuses.includes('regression')
    ? 'regression'
    : comparisonStatuses.includes('improvement')
      ? 'improvement'
      : comparisonStatuses.length &&
          comparisonStatuses.every((status) => status === 'unchanged')
        ? 'unchanged'
        : 'not-evaluated';
  const executionStatus =
    useCase.coverage.status === 'complete' ? 'successful' : 'unexecutable';
  const targetStatuses = targetJourneys.flatMap(({ metrics }) =>
    metrics.map(({ status }) => status),
  );
  const targetStatus = targetStatuses.includes('breached')
    ? 'breached'
    : targetStatuses.length &&
        targetStatuses.every((status) => status === 'met')
      ? 'met'
      : 'not-evaluated';
  return {
    useCaseId: useCase.useCaseId,
    interfaceId: 'browser-ui',
    delivery: {
      status: executionStatus === 'successful' ? 'delivered' : 'partial',
      rationale: useCase.reason,
    },
    binding: { status: 'bound', variants: [] },
    execution: { status: executionStatus, evidence: useCase.journeyRefs },
    requirements,
    quality: {
      status: useCase.verdict,
      verdict: useCase.verdict,
    },
    targets: { status: targetStatus, findings: [] },
    score: {
      status: score?.status ?? 'not-scored',
      value: score?.score ?? null,
      reason:
        score?.reason ??
        'Reviewed targets and compatible successful measurements are required.',
    },
    regression: {
      status: regressionStatus,
      reason: `${comparisons.length} browser journey comparison(s) evaluated independently.`,
    },
    operationalFloor: {
      status: comparisons.length ? 'available' : 'not-evaluated',
      reference: verdict.regression.journeyComparison.baselineHash,
    },
    recommendations: useCase.recommendationRefs,
    evidenceGaps:
      executionStatus === 'successful'
        ? []
        : ['One or more required browser journeys are unexecutable.'],
  };
}

function browserRequirementEvaluation({ useCaseId, intent, policy, report }) {
  const definition = intent?.useCases.find(
    (useCase) => useCase.useCaseId === useCaseId,
  );
  const requirements =
    definition?.requirements.filter(({ interfaces }) =>
      interfaces.includes('browser-ui'),
    ) ?? [];
  const policyRules = new Set(
    policy.rules
      .filter((rule) => rule.useCaseId === useCaseId)
      .map(({ ruleId }) => ruleId),
  );
  const findings = report.findings.filter((finding) =>
    finding.journeyRefs.some((journeyRef) =>
      journeyRef.startsWith(`journey.${useCaseId}.`),
    ),
  );
  const journeys = report.journeys.filter(
    (journey) => journey.useCaseId === useCaseId,
  );
  const successful =
    journeys.length > 0 &&
    journeys.every((journey) => journey.status === 'successful');
  const results = [];
  for (const requirement of requirements) {
    const bindings = requirement.bindings.filter(
      ({ interfaceId }) => interfaceId === 'browser-ui',
    );
    if (
      bindings.length === 0 ||
      !successful ||
      bindings.some(
        ({ kind, reference }) =>
          kind !== 'journey-rule' || !policyRules.has(reference),
      )
    ) {
      continue;
    }
    const bindingRules = new Set(bindings.map(({ reference }) => reference));
    const matched = findings.filter(({ ruleId }) => bindingRules.has(ruleId));
    results.push({
      requirementId: requirement.requirementId,
      status: matched.length ? 'noncompliant' : 'compliant',
      reason: matched.length
        ? `${matched.length} bound journey rule finding${matched.length === 1 ? '' : 's'} observed.`
        : 'Every bound journey rule executed without a matching finding.',
      evidence: matched.map(({ id }) => id).sort(),
    });
  }
  return { results };
}

function parsePatternBaseline(text, path) {
  try {
    return validateBaseline(JSON.parse(text));
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new ConfigError(`${path} is not valid JSON`);
    }
    throw error;
  }
}

function evaluateComparison({
  root,
  trust,
  config,
  policy,
  report,
  floorReport,
}) {
  const path = config.journeys.baseline;
  if (!path) {
    return {
      comparison: unavailableJourneyComparison(
        'reviewed journey baseline is not configured',
      ),
      readinessEvidence: null,
    };
  }
  if (!trustedFileExists(root, path, trust)) {
    return {
      comparison: unavailableJourneyComparison(
        `reviewed journey baseline is not present at trusted revision ${trust.ref}`,
      ),
      readinessEvidence: null,
    };
  }
  let baseline;
  try {
    baseline = parseJourneyBaseline(readTrusted(root, path, trust));
  } catch (error) {
    throw new ConfigError(`${path}: ${error.message}`);
  }
  return {
    comparison: floorReport
      ? compareJourneyOperationalFloor({
          floor: floorReport,
          candidate: report,
          policy,
          reviewedBaseline: baseline,
        })
      : compareJourneyBaseline({
          baseline,
          report,
          policy,
          trusted: true,
        }),
    readinessEvidence: structuredClone(baseline.readinessEvidence),
  };
}

function evaluateTargets({ root, trust, config, policy, report }) {
  const path = config.journeys.targets;
  if (!path) {
    return unavailableTargetAttainment(
      'not-configured',
      'owner targets are not configured',
    );
  }
  if (!trustedFileExists(root, path, trust)) {
    return unavailableTargetAttainment(
      'not-configured',
      `owner targets are not present at trusted revision ${trust.ref}`,
    );
  }
  let targets;
  try {
    targets = parseOwnerTargets(readTrusted(root, path, trust));
  } catch (error) {
    throw new ConfigError(`${path}: ${error.message}`);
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

function evaluateVisuals({ root, trust, config, candidateRoot, floorRoot }) {
  if (!config.visuals) {
    throw new AuthoritativeUpgradeError(
      'trusted generation does not configure visual policy',
    );
  }
  const profileSet = parseVisualProfileSet(
    readTrusted(root, config.visuals.profiles, trust),
  );
  const checkpointPolicy = parseVisualCheckpointPolicy(
    readTrusted(root, config.visuals.checkpoints, trust),
  );
  const candidatePath = join(candidateRoot, 'manifest.json');
  let stats;
  try {
    stats = lstatSync(candidatePath);
  } catch {
    throw new VisualContractError('candidate visual manifest is missing');
  }
  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new VisualContractError(
      'candidate visual manifest must be a regular file, not a symbolic link',
    );
  }
  const candidate = parseVisualManifest(readFileSync(candidatePath, 'utf8'), {
    profileSet,
    checkpointPolicy,
    bundleRoot: candidateRoot,
    requireFiles: true,
  });
  if (candidate.approval.status !== 'unapproved') {
    throw new VisualContractError('candidate visual manifest cannot claim approval');
  }
  let floor = null;
  if (floorRoot) {
    const floorPath = join(floorRoot, 'manifest.json');
    let floorStats;
    try {
      floorStats = lstatSync(floorPath);
    } catch {
      throw new VisualContractError(
        'trusted-base visual floor manifest is missing',
      );
    }
    if (floorStats.isSymbolicLink() || !floorStats.isFile()) {
      throw new VisualContractError(
        'trusted-base visual floor manifest must be a regular file, not a symbolic link',
      );
    }
    floor = parseVisualManifest(readFileSync(floorPath, 'utf8'), {
      profileSet,
      checkpointPolicy,
      bundleRoot: floorRoot,
      requireFiles: true,
    });
    if (floor.approval.status !== 'unapproved') {
      throw new VisualContractError(
        'trusted-base operational visual floor cannot claim approval',
      );
    }
  }
  let baseline = null;
  let comparison;
  if (!trustedFileExists(root, config.visuals.baseline, trust)) {
    comparison = unavailableVisualComparison(
      `reviewed visual baseline is not present at trusted revision ${trust.ref}`,
      candidate,
    );
  } else {
    baseline = parseVisualManifest(
      readTrusted(root, config.visuals.baseline, trust),
      {
        profileSet,
        checkpointPolicy,
        readImage: trustedVisualImageReader(
          root,
          trust,
          dirname(config.visuals.baseline),
        ),
        requireFiles: true,
      },
    );
    comparison = compareVisualManifests(baseline, candidate);
    if (floor) {
      comparison = compareVisualOperationalFloor(floor, candidate);
    }
    if (comparison.status === 'error') {
      throw new VisualContractError(comparison.reason);
    }
  }
  return {
    rollout: 'advisory',
    status: comparison.status,
    candidate: {
      status: 'available-unapproved',
      manifestPath: 'candidate-visuals/manifest.json',
      canonicalHash: candidate.canonicalHash,
      images: candidate.images.length,
      repetitions: candidate.capture.repetitions,
    },
    baseline: {
      status: baseline ? 'reviewed' : 'not-reviewed',
      manifestPath: config.visuals.baseline,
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

function unconfiguredVisuals() {
  return {
    rollout: 'advisory',
    status: 'not-evaluated',
    candidate: {
      status: 'unavailable',
      manifestPath: null,
      canonicalHash: null,
      images: 0,
      repetitions: 0,
    },
    baseline: {
      status: 'not-reviewed',
      manifestPath: null,
      canonicalHash: null,
    },
    comparison: unavailableVisualComparison('visual policy is not configured'),
  };
}

function trustedVisualImageReader(root, trust, manifestDirectory) {
  return (imagePath) => {
    const repositoryPath = `${manifestDirectory}/${imagePath}`.replace(/^\.\//, '');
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

function scanRevision(ts, root, config, commit) {
  const tree = execFileSync(
    'git',
    [
      'ls-tree',
      '-r',
      '-z',
      '--full-tree',
      commit,
      '--',
      ...config.patterns.roots,
    ],
    {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  const entries = tree
    .split('\0')
    .filter(Boolean)
    .map((record) => {
      const match = /^([0-9]{6}) blob ([a-f0-9]{40,64})\t(.+)$/.exec(record);
      if (!match) {
        throw new ConfigError(
          'trusted pattern source tree contains an unsupported entry',
        );
      }
      const [, mode, oid, file] = match;
      const parts = file.split('/');
      const selected =
        config.patterns.extensions.some((extension) =>
          file.endsWith(extension),
        ) &&
        !config.patterns.exclude.some((suffix) => file.endsWith(suffix)) &&
        !parts.some(
          (part) => part === 'node_modules' || part.startsWith('.'),
        );
      if (!selected) return null;
      if (mode !== '100644') {
        throw new ConfigError(
          `pattern source ${file} at ${commit} must be a regular file`,
        );
      }
      return {
        file,
        text: execFileSync('git', ['cat-file', 'blob', oid], {
          cwd: root,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          maxBuffer: 16 * 1024 * 1024,
        }),
      };
    })
    .filter(Boolean);
  if (entries.length === 0) {
    throw new ConfigError(
      `pattern scan found no source files at revision ${commit}`,
    );
  }
  return scanEntries(ts, config, entries);
}

function renderAuthoritativeMarkdown(verdict) {
  return renderVerdictMarkdown(verdict)
    .replace(
      '# ux-guard advisory verdict report',
      '# ux-guard trusted authoritative advisory report',
    )
    .replace(
      '> Advisory evidence only. Journey and visual results do not change the command exit status.',
      '> Authoritative regeneration used code, policy, baselines, and targets from the immutable trusted base. This remains advisory and is not a required gate.',
    )
    .replace(
      '- **Execution trust:** Candidate ux-guard code produced this diagnostic; only pinned-base authoritative regeneration may create the authoritative advisory artifact.',
      '- **Execution trust:** Trusted-base ux-guard code aggregated candidate shards and regenerated this advisory result.',
    );
}
