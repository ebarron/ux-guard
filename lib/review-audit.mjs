import {
  createInterfaceAudit,
  interfaceRatchetSignals,
} from './interfaces.mjs';
import { createRatchetDecision } from './ratchet.mjs';
import { sha256, UX_GUARD_TOOL_VERSION } from './run-contract.mjs';

export const REVIEW_AUDIT_KIND = 'ux-guard-review-audit';
export const REVIEW_AUDIT_VERSION = 4;

export function createReviewAudit({
  context,
  state,
  trust,
  previewFile,
  assessmentRefresh,
  activeCatalog,
  previewCatalog,
  patterns,
  journeys,
  visuals,
  verdict,
  interfaceIntent = null,
  interfaceEvidence = [],
} = {}) {
  const evidenceStatus = journeys.summary.evidence?.status ?? (
    journeys.summary.reportPresent ? 'compatible' : 'missing'
  );
  const evidenceReason = journeys.summary.evidence?.reason ?? (
    journeys.summary.reportPresent
      ? 'The configured journey evidence is compatible with this ux-guard version.'
      : 'Current journey evidence is not available.'
  );
  const executionTrust =
    verdict?.regression?.journeyComparison?.trust?.execution ??
    (evidenceStatus === 'compatible' ? 'candidate-untrusted' : 'unknown');
  const useCases = useCaseAssessments(
    previewCatalog.report,
    activeCatalog.report,
    verdict,
    journeys,
  );
  const interfaces = createInterfaceAudit({
    useCases: previewCatalog.report.useCases,
    intent: interfaceIntent,
    evaluations: [
      ...useCases.map((useCase) =>
        browserInterfaceEvaluation(useCase, executionTrust),
      ),
      ...interfaceEvidence.flatMap(({ evaluations }) => evaluations),
    ],
  });
  const activePolicyFindings = activeCatalog.findings.map((finding) => ({
      source: 'active-catalog',
      ...structuredClone(finding),
    }));
  const previewPolicyFindings = previewCatalog.findings.map((finding) => ({
      source: 'approved-inactive-catalog',
      ...structuredClone(finding),
    }));
  const patternGrowth = patterns.summary.findings.map((finding) => ({
      source: 'candidate-source-patterns',
      ...structuredClone(finding),
    }));
  const uiPatternCompliance = patterns.uiPatterns?.compliance ?? null;
  const uiPatternEvidenceGaps = patterns.uiPatterns?.provenance?.evidence?.gaps ?? [];
  const uiPatternViolations = (uiPatternCompliance?.violations ?? []).map(
    (violation) => ({
      source: 'reviewed-ui-pattern-catalog',
      type: 'ui-pattern-violation',
      patternId: violation.patternId,
      category: violation.category,
      patternStatus: violation.patternStatus,
      count: violation.count,
      excess: violation.excess,
      locations: structuredClone(violation.locations),
      message:
        `${violation.name} (${violation.patternId}) has ` +
        `${violation.excess || violation.count} non-compliant usage(s).`,
    }),
  );
  const policyFindings = [
    ...activePolicyFindings,
    ...previewPolicyFindings,
    ...patternGrowth,
    ...uiPatternViolations,
  ];
  const knownControlDebt = summarizePatternDebt(patterns.scan);
  const controlAudit = {
    status:
      activePolicyFindings.length ||
      patternGrowth.length ||
      uiPatternViolations.length ||
      uiPatternEvidenceGaps.length
        ? 'needs-attention'
        : knownControlDebt.total
          ? 'known-debt-no-growth'
          : 'clean',
    enforceableFindings: activePolicyFindings,
    newGrowth: patternGrowth,
    previewCandidates: previewPolicyFindings,
    knownDebt: knownControlDebt,
    compliance: uiPatternCompliance,
    reviewedCatalog: patterns.uiPatterns?.provenance ?? null,
  };
  const assessmentStatus =
    evidenceStatus === 'compatible'
      ? 'available'
      : evidenceStatus === 'unconfigured'
        ? 'not-configured'
        : 'evidence-unavailable';
  const guard = guardRecommendation({
    policyFindings,
    evidenceStatus,
    executionTrust,
    verdict,
    reviewPending: state.summary.unresolvedDecisions,
    interfaces,
    knownControlDebt,
  });
  const useCaseAudit = createUseCaseAudit({
    state,
    useCases,
    interfaces,
    evidenceStatus,
  });
  const summary = createAuditSummary({
    state,
    useCaseAudit,
    controlAudit,
    guard,
    evidenceStatus,
    evidenceReason,
    executionTrust,
  });
  const recommendations = auditRecommendations({
    state,
    previewCatalog,
    policyFindings,
    evidenceStatus,
    evidenceReason,
    executionTrust,
    verdict,
  });
  if (uiPatternEvidenceGaps.length) {
    recommendations.push('No qualifying current proof for one or more saved UI-pattern approvals. Review the evidence gaps before using those approvals for promotion.');
  }

  const audit = {
    kind: REVIEW_AUDIT_KIND,
    version: REVIEW_AUDIT_VERSION,
    command: 'review audit',
    status: recommendations.length ? 'attention' : 'clear',
    canonicalHash: null,
    summary,
    approval: {
      state: 'reviewed-intent',
      activeCatalog: 'active-reviewed-policy',
      reviewCatalog: 'approved-reviewed-intent',
      reviewDecisionsChanged: false,
      policyChanged: false,
      enforcementChanged: false,
    },
    provenance: {
      tool: { name: 'ux-guard', version: UX_GUARD_TOOL_VERSION },
      trustedBase: { ref: trust.ref, commit: trust.commit },
      candidate: {
        path: context.candidatePath,
        sha256: context.candidateSha256,
        identity: structuredClone(context.identity),
      },
      review: {
        path: context.reviewPath,
        sha256: context.reviewSha256,
        revision: context.review.revision,
        saved: context.reviewSha256 !== null,
      },
      preview: {
        path: context.previewPath,
        sha256: previewFile.sha256,
        matchesSavedReview: true,
      },
      ...(assessmentRefresh ? { assessmentRefresh: structuredClone(assessmentRefresh) } : {}),
      journeyEvidence: structuredClone(journeys.summary.evidence),
      interfaceEvidence: interfaceEvidence.map(({ provenance }) =>
        structuredClone(provenance),
      ),
    },
    review: {
      definitions: structuredClone(state.summary.definitions),
      proposals: structuredClone(state.summary.proposals),
      mappings: {
        discovered: state.summary.discovered,
        mapped: state.summary.mapped,
        awaitingPendingProposals: state.summary.proposed,
        excluded: state.summary.excluded,
        unresolved: state.summary.unresolved,
        surfaces: structuredClone(state.summary.surfaces),
        workflows: structuredClone(state.summary.workflows),
      },
      unresolvedDecisions: state.summary.unresolvedDecisions,
      blockingIssues: state.summary.blockingIssues,
      readyForActivation: state.summary.readyForActivation,
      subjects: structuredClone(state.subjects),
      unresolved: structuredClone(state.unresolved),
      issues: structuredClone(state.issues),
    },
    catalogs: {
      active: {
        approval: 'reviewed-active-policy',
        path: state.catalog.path,
        sha256: state.catalog.activeSha256,
        ...structuredClone(activeCatalog.summary),
      },
      preview: {
        approval: 'approved-reviewed-intent',
        path: assessmentRefresh?.inactivePreview.path ?? context.previewPath,
        sha256: assessmentRefresh?.inactivePreview.sha256 ?? previewFile.sha256,
        entries: state.catalog.entries,
        unboundUseCases: [...state.catalog.unbound],
        omitted: structuredClone(state.catalog.omitted),
        ...structuredClone(previewCatalog.summary),
      },
    },
    controls: {
      sourcePatterns: structuredClone(patterns.summary),
      knownDebt: knownControlDebt,
      findings: policyFindings,
      audit: controlAudit,
    },
    assessment: {
      status: assessmentStatus,
      evidence: {
        status: evidenceStatus,
        reason: evidenceReason,
        executionTrust,
      },
      journeys: structuredClone(journeys.summary),
      visuals: structuredClone(visuals),
      quality: verdict
        ? structuredClone(verdict.quality)
        : unavailable('Compatible journey measurements are required for a quality verdict.'),
      targetAttainment: verdict
        ? structuredClone(verdict.targetAttainment)
        : unavailable('Compatible journey measurements and reviewed targets are required.'),
      regression: verdict
        ? structuredClone(verdict.regression)
        : unavailable('Compatible journey measurements and a reviewed trusted baseline are required.'),
      scoring: verdict
        ? structuredClone(verdict.scoring)
        : {
            status: 'not-scored',
            score: null,
            reason: 'Compatible measurements and reviewed at-most targets are required.',
          },
      useCases,
      interfaces,
      interfaceEvidence: interfaceEvidence.map(({ provenance }) =>
        structuredClone(provenance),
      ),
      useCaseAudit,
    },
    guard,
    recommendations,
    safety: {
      readOnly: true,
      advisory: true,
      definitionIntentApproved: true,
      catalogActivated: false,
      filesWritten: [],
    },
  };
  audit.canonicalHash = reviewAuditHash(audit);
  return audit;
}

export function reviewAuditHash(audit) {
  const content = structuredClone(audit);
  content.canonicalHash = null;
  return `sha256:${sha256(content)}`;
}

export function reviewAuditMarkdownBodyHash(audit) {
  return sha256(renderReviewAuditMarkdownBody(audit));
}

export function renderReviewAuditMarkdown(audit) {
  const body = renderReviewAuditMarkdownBody(audit);
  return `${body}- Markdown body SHA-256 (content above this line): \`${sha256(body)}\`\n`;
}

function renderReviewAuditMarkdownBody(audit) {
  const lines = [
    '# ux-guard review audit',
    '',
    '> Advisory and read-only. Saved Approve decisions are authoritative use-case intent. This report does not activate the catalog or enforcement.',
    '',
    '## Audit areas',
    '',
    '- [Overview](#overview)',
    '- [Use cases](#use-cases)',
    '- [Surfaces & workflows](#surfaces--workflows)',
    '- [UI patterns](#ui-patterns)',
    '- [Catalog & evidence](#catalog--evidence)',
    '',
    '## Overview',
    '',
    `- Use-case audit: ${audit.summary.useCases.activeReviewed} active, ${audit.summary.useCases.approvedReview} approved in the saved review but not active, ${audit.summary.useCases.pendingDefinitions} pending`,
    `- UI-pattern compliance: ${audit.summary.controls.compliance?.violations ?? 0} reviewed-catalog violation pattern(s), ${audit.summary.controls.compliance?.pending ?? 0} pending classification, ${audit.summary.controls.newGrowth} legacy growth finding(s), ${audit.summary.controls.knownDebt} known occurrence(s)`,
    `- Guard: ${audit.summary.guard.label}; enforcement is off`,
    `- Journey evidence: ${audit.summary.evidence.status}; provenance ${audit.summary.evidence.provenanceLabel} (\`${audit.summary.evidence.executionTrust}\`) — ${audit.summary.evidence.reason}`,
    '',
    '### Good',
    '',
    ...summaryItems(audit.summary.groups.good),
    '',
    '### Needs attention',
    '',
    ...summaryItems(audit.summary.groups.needsAttention),
    '',
    '### Evidence gaps / unavailable',
    '',
    ...summaryItems(audit.summary.groups.unknownUnavailable),
    '',
    '## Use cases',
    '',
    'The approved use-case definition is the shared intent. Browser UI, Agentic, and API are independent delivery, evidence, and scoring results; no aggregate or compensating score is produced.',
    '',
    `- Active approved use cases: ${audit.assessment.useCaseAudit.activeReviewed.length}`,
    `- Approved in the saved review, not active: ${audit.assessment.useCaseAudit.approvedReview.length}`,
    `- Pending definitions not audited: ${audit.assessment.useCaseAudit.pendingDefinitions.length}`,
    '',
  ];
  for (const [heading, rows] of [
    ['Active approved use cases', audit.assessment.useCaseAudit.activeReviewed],
    ['Approved in the saved review, not active', audit.assessment.useCaseAudit.approvedReview],
  ]) {
    lines.push(`### ${heading}`, '');
    if (rows.length === 0) lines.push('- None.', '');
    for (const row of rows) {
      lines.push(
        `- **${row.title}** (\`${row.useCaseId}\`) — ${row.status}; ${row.lifecycleLabel}`,
      );
      for (const result of row.interfaces) {
        lines.push(
          `  - ${result.interfaceId}: ${result.statusLabel}; trust ${result.trustLabel} (\`${result.trustStatus}\`); enforceability ${result.enforceabilityLabel} (\`${result.enforceabilityStatus}\`); delivery ${result.details.delivery.status}; binding ${result.details.binding.status}; evidence ${result.evidence}; ${result.scoreLabel}${result.score === null ? ` — ${result.scoreReason}` : '/100'}`,
          ...scoreBreakdownMarkdown(result, '    '),
        );
      }
    }
    lines.push('');
  }
  lines.push(
    '### Pending definitions',
    '',
    audit.assessment.useCaseAudit.pendingDefinitions.length
      ? `- ${audit.assessment.useCaseAudit.pendingDefinitions.length} definition(s) remain in Review and are not represented as auditable preview rows.`
      : '- None.',
    '',
    '## Surfaces & workflows',
    '',
    `- Mapped: ${audit.review.mappings.mapped}`,
    `- Awaiting pending proposals: ${audit.review.mappings.awaitingPendingProposals}`,
    `- Excluded: ${audit.review.mappings.excluded}`,
    `- Unresolved: ${audit.review.mappings.unresolved}`,
    '',
  );
  for (const subject of audit.review.subjects ?? []) {
    lines.push(
      `- **${subject.label}** (\`${subject.key}\`) — ${subject.status}; ${subject.type}`,
    );
    if (subject.route) lines.push(`  - Route: \`${subject.route}\``);
    if (subject.entry) lines.push(`  - Entry: \`${subject.entry}\``);
    if (subject.resolvedUseCaseIds?.length) {
      lines.push(
        `  - Use cases: ${subject.resolvedUseCaseIds.map((id) => `\`${id}\``).join(', ')}`,
      );
    }
    for (const issue of subject.issues ?? []) {
      lines.push(`  - Finding: ${issue}`);
    }
  }
  lines.push(
    '',
    '## UI patterns',
    '',
    `- Reviewed catalog violations: ${audit.controls.audit.compliance?.counts.violations ?? 0}`,
    `- Approved/compliant patterns: ${audit.controls.audit.compliance?.counts.compliant ?? 0}`,
    `- Tolerated-debt patterns: ${audit.controls.audit.compliance?.counts.toleratedDebt ?? 0}`,
    `- Candidate/pending patterns: ${audit.controls.audit.compliance?.counts.pending ?? 0}`,
    `- Enforceable policy findings: ${audit.controls.audit.enforceableFindings.length}`,
    `- New pattern/control growth: ${audit.controls.audit.newGrowth.length}`,
    `- Known tolerated debt: ${audit.controls.audit.knownDebt.total} occurrence(s)`,
    audit.controls.audit.newGrowth.length === 0
      ? '- No growth was detected. This is distinct from having no known debt.'
      : '- New growth requires attention independently of known debt.',
    '',
  );
  for (const result of audit.controls.audit.compliance?.results ?? []) {
    lines.push(
      `- \`${result.patternId}\` (${result.category}) — ${result.compliance}; ${result.count} matching usage(s)` +
        `${result.evidenceStatus === 'no-qualifying-current-proof' ? ' — no qualifying current proof; saved approval unchanged, not rated' : ''}` +
        `${result.excess ? `, ${result.excess} violation(s)` : ''}`,
    );
    for (const location of result.locations) {
      lines.push(`  - \`${location.file}:${location.line}:${location.column}\``);
    }
  }
  for (const gap of audit.controls.audit.reviewedCatalog?.evidence?.gaps ?? []) {
    lines.push(`- Evidence gap for \`${gap.patternId}\` (saved revision ${gap.priorReview.revision}): ${gap.reason}`);
    for (const id of gap.missingObservationIds) lines.push(`  - Missing prior observation: \`${id}\``);
  }
  const scoped = audit.controls.audit.reviewedCatalog?.review?.scopedEvidence;
  if (scoped) {
    lines.push(
      `- Verified owner-pinned prospective replacements: ${scoped.prospectiveReplacements.length} group(s). These are not historical continuity.`,
      `- Verified tab continuity: ${scoped.verifiedTabContinuities.length} group(s).`,
      `- Verified supplemental claims: ${scoped.supplementalClaims.length} (historical links or current family coverage).`,
    );
  }
  if (audit.controls.audit.compliance) lines.push('');
  for (const debt of audit.controls.audit.knownDebt.controls) {
    lines.push(
      `- ${debt.label} (\`${debt.rule}\`): ${debt.count} occurrence(s) in ${debt.files} file(s)`,
    );
  }
  lines.push(
    '',
    '## Catalog & evidence',
    '',
    `- Active catalog: \`${audit.catalogs.active.path}\` (\`${audit.catalogs.active.sha256}\`)`,
    `- Reviewed preview: \`${audit.catalogs.preview.path}\` (\`${audit.catalogs.preview.sha256}\`)`,
    `- Preview entries: ${audit.catalogs.preview.entries}`,
    '- Catalog activation: off',
    '- Enforcement: off',
    '',
    '### Guard recommendation',
    '',
    `- Advisory outcome: ${audit.summary.guard.label} (recommended exit ${audit.guard.recommendedExit})`,
    `- Contract result: ${audit.guard.status}`,
    `- Reason: ${audit.guard.reason}`,
    '- Enforcement is off; this recommendation cannot block check-in.',
    '',
    ...audit.guard.remediationPaths.map((item, index) => `${index + 1}. ${item}`),
    '',
    '### Evidence and provenance',
    '',
    `- Canonical audit JSON SHA-256: \`${audit.canonicalHash}\``,
    `- Trusted base: \`${audit.provenance.trustedBase.ref}\` at \`${audit.provenance.trustedBase.commit}\``,
    `- Tool: \`${audit.provenance.tool.name}@${audit.provenance.tool.version}\``,
    `- Candidate: \`${audit.provenance.candidate.path}\` (\`${audit.provenance.candidate.sha256}\`, ${audit.provenance.candidate.identity.status})`,
    `- Saved review: revision ${audit.provenance.review.revision}, \`${audit.provenance.review.sha256}\``,
    `- Preview: \`${audit.provenance.preview.path}\` (\`${audit.provenance.preview.sha256}\`, exact saved-review match)`,
    `- Journey evidence: ${audit.assessment.evidence.status}, ${audit.summary.evidence.provenanceLabel} (\`${audit.assessment.evidence.executionTrust}\`) — ${audit.assessment.evidence.reason}`,
    ...(audit.provenance.interfaceEvidence ?? []).map(
      (evidence) =>
        `- ${evidence.interfaceId} evidence: ${evidence.trust.provenance} (\`${evidence.trust.status}\`), ${evidence.path} (\`${evidence.sha256}\`)`,
    ),
    '- Markdown is a deterministic rendering of the hash-bound canonical audit JSON; it is not the authority.',
    '',
  );
  return `${lines.join('\n')}\n`;
}

function summaryItems(items) {
  return items.length
    ? items.map(({ label, count }) => `- ${label}${count === null ? '' : `: ${count}`}`)
    : ['- None.'];
}

function scoreBreakdownMarkdown(result, indent) {
  if (result.score === null || !result.scoreBreakdown) {
    const lines = [
      `${indent}- Score readiness: ${result.scoreReadiness.status} — ${result.scoreReadiness.reason}`,
      `${indent}- Next scoring action: ${result.scoreNextAction}`,
    ];
    const basis = result.scoreReadiness.reviewedTargetBasis;
    if (basis) {
      lines.push(
        `${indent}- Reviewed target check: ${basis.status}${basis.canonicalHash ? ` (${basis.canonicalHash})` : ''} — ${basis.reason}`,
      );
    }
    const proposal = result.scoreReadiness.targetProposal;
    if (proposal) {
      lines.push(
        `${indent}- Missing target proposal: ${proposal.requirement}`,
      );
      for (const candidate of proposal.candidates) {
        lines.push(
          `${indent}  - journeyRef=${candidate.journeyRef}; metric=${candidate.metric}; operator=${candidate.operator}; value=<required>; observedValue=${candidate.observedValue}`,
        );
      }
    }
    return lines;
  }
  const breakdown = result.scoreBreakdown;
  const lines = [
    `${indent}- Score contract: ${breakdown.kind} v${breakdown.version}; ${breakdown.aggregation} non-compensating aggregation`,
    `${indent}- Formula: ${breakdown.formula.attained}; when breached, ${breakdown.formula.breached}; breached zero target = ${breakdown.formula.zeroTargetBreach}`,
    `${indent}- Failed outcome: ${breakdown.formula.failedExecution}`,
    `${indent}- Target basis: ${breakdown.basis.type}${breakdown.basis.targetHash ? ` (${breakdown.basis.targetHash})` : ''}`,
  ];
  if (breakdown.basis.provenance) {
    lines.push(
      `${indent}- Target provenance: ${breakdown.basis.provenance.type}; ${breakdown.basis.provenance.path} (${breakdown.basis.provenance.sha256})`,
    );
  }
  if (breakdown.evidence) {
    lines.push(
      `${indent}- Evidence provenance: ${breakdown.evidence.label}; ${breakdown.evidence.path ?? 'inline evidence'} (${breakdown.evidence.sha256 ?? breakdown.evidence.canonicalHash}); producer ${breakdown.evidence.producer.name}@${breakdown.evidence.producer.version}`,
    );
  }
  for (const journey of breakdown.journeys) {
    lines.push(
      `${indent}- Evidence: ${journey.journeyRef}; execution ${journey.executionStatus}; score ${journey.score ?? 'not scored'}; ${journey.reason}`,
    );
    for (const metric of journey.metrics) {
      lines.push(
        `${indent}  - ${metric.metric}: actual ${metric.actual ?? 'unavailable'}, at-most target ${metric.target}, score ${metric.score ?? 'not scored'} — ${metric.reason}`,
      );
    }
  }
  return lines;
}

function createUseCaseAudit({
  state,
  useCases,
  interfaces,
  evidenceStatus,
}) {
  const assessments = new Map(useCases.map((item) => [item.id, item]));
  const rows = interfaces.useCases.map((entry) => {
    const assessment = assessments.get(entry.useCaseId);
    const lifecycle =
      assessment?.catalogState === 'approved-review-intent'
        ? 'approved-review'
        : 'active-reviewed';
    const interfaceRows = entry.interfaces.map((result) =>
      interfaceAuditRow(result, { evidenceStatus }),
    );
    const status = combinedUseCaseStatus(
      interfaceRows.map((result) => result.status),
    );
    const outcomeTrust =
      status === 'passed' &&
      interfaceRows.some(
        ({ status: interfaceStatus }) => interfaceStatus === 'passed',
      ) &&
      interfaceRows.every(
        ({ status: interfaceStatus, trustStatus }) =>
          interfaceStatus === 'not-applicable' ||
          trustStatus === 'candidate-untrusted',
      )
        ? 'candidate-untrusted'
        : null;
    return {
      useCaseId: entry.useCaseId,
      title: assessment?.title ?? entry.useCaseId,
      lifecycle,
      lifecycleLabel:
        lifecycle === 'approved-review'
          ? 'approved in saved review; catalog not active'
          : 'active approved catalog',
      status,
      statusLabel: presentationLabel(status, outcomeTrust),
      catalogState: assessment?.catalogState ?? 'unknown',
      interfaces: interfaceRows,
    };
  });
  const auditedIds = new Set(rows.map(({ useCaseId }) => useCaseId));
  const pendingDefinitions = state.useCases
    .filter((item) => !auditedIds.has(item.id))
    .map((item) => ({
      useCaseId: item.id,
      title: item.effective?.title ?? item.proposed?.title ?? item.id,
      reason:
        item.action === 'pending'
          ? 'The definition is still pending and is not in the saved preview audit.'
          : 'The definition is not represented in the saved preview audit.',
    }))
    .sort((left, right) => left.title.localeCompare(right.title));
  return {
    statusCounts: countBy(rows, ({ status }) => status),
    interfaceStatusCounts: countBy(
      rows.flatMap(({ interfaces: results }) => results),
      ({ status }) => status,
    ),
    interfaceTrustCounts: countBy(
      rows.flatMap(({ interfaces: results }) => results),
      ({ trustStatus }) => trustStatus,
    ),
    interfaceScoreStatusCounts: countBy(
      rows.flatMap(({ interfaces: results }) => results),
      ({ scoreStatus }) => scoreStatus,
    ),
    activeReviewed: rows.filter(({ lifecycle }) => lifecycle === 'active-reviewed'),
    approvedReview: rows.filter(({ lifecycle }) => lifecycle === 'approved-review'),
    pendingDefinitions,
    rows,
  };
}

function interfaceAuditRow(result, { evidenceStatus }) {
  const status = interfacePresentationStatus(result, { evidenceStatus });
  const trustStatus = result.evidenceTrust.status;
  const enforceabilityStatus = result.enforceability.status;
  return {
    interfaceId: result.interfaceId,
    status,
    statusLabel: presentationLabel(status, trustStatus),
    statusReason: interfaceOutcomeReason(result, status),
    quality: result.quality.status,
    compliance: result.requirements.status,
    trustStatus,
    trustLabel: trustLabel(trustStatus),
    trustReason: result.evidenceTrust.reason,
    enforceabilityStatus,
    enforceabilityLabel: enforceabilityLabel(enforceabilityStatus),
    enforceabilityReason: result.enforceability.reason,
    score: result.score.value,
    scoreStatus: result.score.status,
    scoreLabel:
      result.score.value === null
        ? result.score.status === 'pending-target-review'
          ? 'Score pending target values'
          : 'Not scored'
        : trustStatus === 'candidate-untrusted'
          ? `Local score ${result.score.value}`
          : `Score ${result.score.value}`,
    scoreReason: result.score.reason,
    scoreNextAction: scoreNextAction(result),
    outcomes: structuredClone(result.execution.outcomes ?? []),
    scoreBreakdown: structuredClone(result.score.breakdown ?? null),
    scoreReadiness: structuredClone(result.scoreReadiness),
    regression: result.regression.status,
    evidence: interfaceEvidenceStatus(result, status),
    details: structuredClone(result),
  };
}

function interfaceEvidenceStatus(result, status) {
  if (status === 'not-delivered') return 'not-collected-not-delivered';
  if (status === 'unbound') return 'not-auditable-unbound';
  if (status === 'evidence-unavailable') return 'evidence-unavailable';
  if (status === 'not-auditable' && result.execution.status === 'not-evaluated') {
    return 'not-auditable';
  }
  return result.execution.status;
}

function interfacePresentationStatus(result, { evidenceStatus }) {
  if (result.intent.applicability === 'not-applicable') return 'not-applicable';
  if (result.execution.status === 'failed') return 'failed';
  if (result.delivery.status === 'absent') return 'not-delivered';
  if (
    result.regression.status === 'regression' ||
    result.targets.status === 'breached' ||
    result.requirements.status === 'noncompliant' ||
    ['needs-improvement', 'problematic', 'failed'].includes(result.quality.status)
  ) {
    return 'needs-attention';
  }
  if (result.execution.status === 'successful') return 'passed';
  if (
    [
      'unexecutable',
      'skipped',
      'infrastructure-error',
    ].includes(result.execution.status) ||
    result.quality.status === 'incomplete'
  ) {
    return 'not-auditable';
  }
  if (['unknown', 'unbound'].includes(result.binding.status)) return 'unbound';
  if (
    result.interfaceId === 'browser-ui' &&
    result.execution.status === 'not-evaluated' &&
    evidenceStatus !== 'compatible'
  ) {
    return 'evidence-unavailable';
  }
  if (
    ['unknown', 'not-evaluated'].includes(result.execution.status) ||
    ['unknown', 'not-evaluated'].includes(result.quality.status)
  ) {
    return 'not-auditable';
  }
  return 'not-auditable';
}

function combinedUseCaseStatus(statuses) {
  for (const status of [
    'failed',
    'not-delivered',
    'unbound',
    'incompatible',
    'needs-attention',
    'incomplete',
    'evidence-unavailable',
    'not-auditable',
  ]) {
    if (statuses.includes(status)) return status;
  }
  return statuses.every((status) => status === 'not-applicable')
    ? 'not-applicable'
    : statuses.every((status) =>
        ['passed', 'not-applicable'].includes(status),
      )
      ? 'passed'
      : 'not-auditable';
}

function presentationLabel(status, trustStatus = null) {
  if (status === 'passed') {
    return trustStatus === 'candidate-untrusted'
      ? 'Passed (local evidence)'
      : 'Passed';
  }
  if (status === 'failed') {
    return trustStatus === 'candidate-untrusted'
      ? 'Failed (local evidence)'
      : 'Failed';
  }
  if (status === 'needs-attention' && trustStatus === 'candidate-untrusted') {
    return 'Findings (local evidence)';
  }
  return {
    'needs-attention': 'Needs attention',
    incomplete: 'Incomplete',
    'evidence-unavailable': 'Evidence unavailable',
    'not-auditable': 'Evidence needed',
    'not-delivered': 'Not delivered',
    unbound: 'Unbound',
    'not-applicable': 'Not applicable',
    incompatible: 'Incompatible',
  }[status] ?? status;
}

function trustLabel(status) {
  return {
    'candidate-untrusted': 'Local audit run',
    'trusted-base': 'Trusted CI evidence',
    unknown: 'No current evidence',
    'not-applicable': 'Not applicable',
  }[status] ?? status;
}

function enforceabilityLabel(status) {
  return {
    'not-eligible-local-evidence': 'Review/scoring only',
    'eligible-trusted-evidence': 'Trust eligible for enforcement',
    'not-eligible-no-evidence': 'Not eligible',
    'not-applicable': 'Not applicable',
  }[status] ?? status;
}

function interfaceOutcomeReason(result, status) {
  return {
    failed:
      result.quality.findings?.[0]?.summary
        ? `Product behavior failure observed by an executed assertion: ${result.quality.findings[0].summary}`
        : 'Product behavior failure observed by compatible executed evidence; this is not a missing-evidence result.',
    passed:
      result.evidenceTrust.status === 'candidate-untrusted'
        ? 'Current compatible local execution evidence passed.'
        : 'Current compatible execution evidence passed.',
    'needs-attention':
      'Current compatible evidence produced one or more quality, target, compliance, or regression findings.',
    'not-delivered':
      'No implementation was found for this interface.',
    unbound:
      'No executable implementation binding or current execution evidence was found.',
    'evidence-unavailable':
      result.evidenceGaps.at(-1) ?? 'Compatible evidence is unavailable.',
    'not-auditable':
      result.execution.status === 'unexecutable'
        ? 'Evidence incomplete: the available journey could not execute the required assertion.'
        : result.execution.status === 'skipped'
          ? 'Evidence incomplete: the current execution was skipped.'
          : result.execution.status === 'infrastructure-error'
            ? 'Evidence incomplete: the current execution ended in an infrastructure error.'
        : result.evidenceGaps.at(-1) ??
          'Evidence incomplete: current compatible execution evidence is missing.',
    'not-applicable':
      result.intent.rationale ?? 'This interface is explicitly not applicable.',
  }[status];
}

function scoreNextAction(result) {
  if (result.score.value !== null) {
    if (result.execution.status === 'failed') {
      return 'Fix the observed product behavior, then rerun the same compatible execution evidence; targets cannot compensate for a failed required outcome.';
    }
    return result.evidenceTrust.status === 'candidate-untrusted'
      ? 'Keep targets current; reproduce this run with a pinned CI producer only if the score should establish or advance an enforceable ratchet floor.'
      : 'Keep compatible evidence and reviewed at-most targets current.';
  }
  if (result.delivery.status === 'absent') {
    return 'Implement and bind this interface before collecting scoreable evidence.';
  }
  if (['unknown', 'unbound'].includes(result.binding.status)) {
    return 'Bind the interface to an executable journey or equivalent evidence source.';
  }
  if (
    result.evidenceGaps.some((gap) =>
      gap.startsWith('No reviewed journey coverage policy'),
    )
  ) {
    return 'Add reviewed journey coverage and at-most targets for this use case, then run compatible current evidence for this interface.';
  }
  if (result.execution.status !== 'successful') {
    return 'Provide compatible successful execution evidence for this interface.';
  }
  if (result.scoreReadiness.status === 'target-values-required') {
    return 'Choose at least one at-most metric and target value for every current journey using the proposal below; no additional mapping approval is required.';
  }
  return result.scoreReadiness.reason;
}

function countBy(items, select) {
  const counts = {};
  for (const item of items) {
    const key = select(item);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

function createAuditSummary({
  state,
  useCaseAudit,
  controlAudit,
  guard,
  evidenceStatus,
  evidenceReason,
  executionTrust,
}) {
  const good = [];
  const needsAttention = [];
  const unknownUnavailable = [];
  if (state.summary.unresolved === 0) {
    good.push({
      id: 'mappings-resolved',
      label: 'No unresolved surface or workflow mappings',
      count: 0,
    });
  }
  if (controlAudit.newGrowth.length === 0) {
    good.push({
      id: 'no-control-growth',
      label: 'No new control-pattern growth',
      count: 0,
    });
  }
  if (guard.recommendedExit === 0) {
    good.push({
      id: 'guard-pass',
      label: 'The advisory guard would pass',
      count: null,
    });
  }
  if (useCaseAudit.interfaceStatusCounts.passed) {
    good.push({
      id: 'interface-passes',
      label: 'Interface audit passes',
      count: useCaseAudit.interfaceStatusCounts.passed,
    });
  }
  if (useCaseAudit.pendingDefinitions.length) {
    needsAttention.push({
      id: 'pending-definitions',
      label: 'Definitions still pending review',
      count: useCaseAudit.pendingDefinitions.length,
    });
  }
  if (controlAudit.knownDebt.total) {
    needsAttention.push({
      id: 'known-control-debt',
      label: 'Known control-pattern debt remains',
      count: controlAudit.knownDebt.total,
    });
  }
  if (controlAudit.enforceableFindings.length) {
    needsAttention.push({
      id: 'enforceable-findings',
      label: 'Enforceable policy findings',
      count: controlAudit.enforceableFindings.length,
    });
  }
  if (controlAudit.newGrowth.length) {
    needsAttention.push({
      id: 'new-growth',
      label: 'New control-pattern growth',
      count: controlAudit.newGrowth.length,
    });
  }
  const interfaceFindings =
    (useCaseAudit.interfaceStatusCounts.failed ?? 0) +
    (useCaseAudit.interfaceStatusCounts['needs-attention'] ?? 0);
  if (interfaceFindings) {
    needsAttention.push({
      id: 'interface-findings',
      label: 'Interface audit findings',
      count: interfaceFindings,
    });
  }
  const scoreTargetsPending =
    useCaseAudit.interfaceScoreStatusCounts['pending-target-review'] ?? 0;
  if (scoreTargetsPending) {
    needsAttention.push({
      id: 'score-targets-pending',
      label: 'Interface scores awaiting explicit target values',
      count: scoreTargetsPending,
    });
  }
  if (evidenceStatus !== 'compatible') {
    unknownUnavailable.push({
      id: 'evidence-unavailable',
      label: `Journey evidence is ${evidenceStatus}`,
      count: null,
    });
  }
  const deliveryGaps =
    (useCaseAudit.interfaceStatusCounts['not-delivered'] ?? 0) +
    (useCaseAudit.interfaceStatusCounts.unbound ?? 0);
  if (deliveryGaps) {
    needsAttention.push({
      id: 'interface-delivery-gaps',
      label: 'Interfaces not delivered or unbound',
      count: deliveryGaps,
    });
  }
  const notAuditable =
    (useCaseAudit.interfaceStatusCounts['evidence-unavailable'] ?? 0) +
    (useCaseAudit.interfaceStatusCounts['not-auditable'] ?? 0);
  if (notAuditable) {
    unknownUnavailable.push({
      id: 'interface-evidence-unavailable',
      label: 'Interface outcomes lacking compatible evidence',
      count: notAuditable,
    });
  }
  return {
    groups: { good, needsAttention, unknownUnavailable },
    useCases: {
      activeReviewed: useCaseAudit.activeReviewed.length,
      approvedReview: useCaseAudit.approvedReview.length,
      pendingDefinitions: useCaseAudit.pendingDefinitions.length,
      statusCounts: structuredClone(useCaseAudit.statusCounts),
      interfaceStatusCounts: structuredClone(
        useCaseAudit.interfaceStatusCounts,
      ),
      interfaceTrustCounts: structuredClone(
        useCaseAudit.interfaceTrustCounts,
      ),
      interfaceScoreStatusCounts: structuredClone(
        useCaseAudit.interfaceScoreStatusCounts,
      ),
    },
    controls: {
      enforceableFindings: controlAudit.enforceableFindings.length,
      newGrowth: controlAudit.newGrowth.length,
      previewCandidates: controlAudit.previewCandidates.length,
      knownDebt: controlAudit.knownDebt.total,
      knownDebtRules: controlAudit.knownDebt.controls.length,
      compliance: controlAudit.compliance
        ? structuredClone(controlAudit.compliance.counts)
        : null,
    },
    guard: {
      advisoryOutcome: guard.advisoryOutcome,
      recommendedExit: guard.recommendedExit,
      label: {
        0: 'Would pass',
        1: 'Would block',
        2: 'Would fail closed',
        3: 'Would be pending review',
      }[guard.recommendedExit],
      enforcement: 'off',
    },
    evidence: {
      status: evidenceStatus,
      executionTrust,
      provenanceLabel:
        executionTrust === 'candidate-untrusted'
          ? 'Local audit run'
          : executionTrust === 'trusted-base'
            ? 'Trusted CI evidence'
            : 'No current evidence',
      reason: evidenceReason,
    },
  };
}

function useCaseAssessments(catalog, activeCatalog, verdict, journeys) {
  const verdictCases = new Map(
    (verdict?.useCases ?? []).map((item) => [item.useCaseId, item]),
  );
  const scoreCases = new Map(
    (verdict?.scoring?.useCases ?? []).map((item) => [item.useCaseId, item]),
  );
  const scoreJourneys = verdict?.scoring?.journeys ?? [];
  const targetJourneys = verdict?.targetAttainment?.journeys ?? [];
  const policyIds = new Set(
    journeys.policy?.coverage?.map(({ useCaseId }) => useCaseId) ?? [],
  );
  const activeIds = new Set(activeCatalog.useCases.map(({ id }) => id));
  const evidenceStatus = journeys.summary.evidence?.status ?? (
    journeys.summary.reportPresent ? 'compatible' : 'missing'
  );
  return catalog.useCases.map((entry) => {
    const quality = verdictCases.get(entry.id);
    const score = scoreCases.get(entry.id);
    const targets = targetJourneys.filter(({ journeyRef }) =>
      journeyRef.startsWith(`journey.${entry.id}.`)
    );
    const starts = Array.isArray(entry.starts) ? entry.starts : [];
    const active = activeIds.has(entry.id);
    const hasPolicy = policyIds.has(entry.id);
    const targetStatus = hasPolicy
      ? aggregateTargetStatus(targets, verdict?.targetAttainment)
      : {
          status: 'not-evaluated',
          reason: 'Reviewed journey coverage policy is required before targets apply.',
        };
    const evidence = evidenceForUseCase({
      hasPolicy,
      evidenceStatus,
      quality,
      reason: journeys.summary.evidence?.reason,
    });
    return {
      id: entry.id,
      title: entry.title,
      catalogState: active
        ? 'active-reviewed-and-preview'
        : 'approved-review-intent',
      implementation: {
        status: starts.length ? 'bound' : 'unbound',
        entryPoints: starts.length,
        navigation: starts.filter((start) => typeof start.nav_id === 'string').length,
        directRoutes: starts.filter((start) => start.entry === 'route').length,
        assistant: starts.filter((start) => start.entry === 'assistant').length,
      },
      evidence,
      quality: quality
        ? {
            status: quality.verdict,
            reason: quality.reason,
          }
        : {
            status: 'not-evaluated',
            reason: hasPolicy
              ? evidence.reason
              : 'No reviewed journey coverage policy at the trusted base names this use case.',
          },
      targetAttainment: targetStatus,
      regression: verdict && hasPolicy
        ? {
            status: verdict.regression.status,
            reason: `Shared trusted comparison: ${verdict.regression.reason}`,
          }
        : {
            status: 'not-evaluated',
            reason: 'Compatible measurements and a reviewed trusted baseline are required.',
          },
      scoring: score
        ? {
            ...structuredClone(score),
            breakdown: {
              kind: verdict.scoring.kind,
              version: verdict.scoring.version,
              aggregation: verdict.scoring.aggregation,
              formula: {
                operator: 'at-most',
                attained: '100 when actual <= target',
                breached: 'round(100 * target / actual)',
                zeroTargetBreach: '0',
                failedExecution:
                  '0 when compatible executed evidence proves a required journey outcome failed',
              },
              basis: structuredClone(verdict.scoring.basis),
              journeys: scoreJourneys
                .filter(({ useCaseId }) => useCaseId === entry.id)
                .map((journey) => ({
                  ...structuredClone(journey),
                  executionStatus:
                    journey.executionStatus ??
                    (journey.score === null ? 'unmeasured' : 'successful'),
                })),
            },
          }
        : {
            status: 'not-scored',
            score: null,
            reason: hasPolicy
              ? 'No target-backed numerical score is available.'
              : 'Reviewed journey coverage and reviewed at-most targets are required.',
            breakdown: null,
          },
    };
  });
}

function browserInterfaceEvaluation(useCase, executionTrust) {
  const measured = ['measured', 'incomplete'].includes(useCase.evidence.status);
  const delivered = useCase.implementation.status === 'bound';
  const executionStatus = measured
    ? useCase.evidence.status === 'measured'
      ? 'successful'
      : 'unexecutable'
    : 'not-evaluated';
  const evidenceTrust = measured ? executionTrust : 'unknown';
  return {
    useCaseId: useCase.id,
    interfaceId: 'browser-ui',
    delivery: {
      status: delivered ? 'delivered' : 'absent',
      rationale:
        delivered
          ? `${useCase.implementation.entryPoints} approved entry-point binding${useCase.implementation.entryPoints === 1 ? '' : 's'} found.`
          : 'No approved Browser UI entry-point binding was found.',
    },
    binding: {
      status: delivered ? 'bound' : 'unbound',
      variants: [],
    },
    evidenceTrust: {
      status: evidenceTrust,
      provenance:
        evidenceTrust === 'trusted-base'
          ? 'pinned-ci'
          : evidenceTrust === 'candidate-untrusted'
            ? 'local-candidate'
            : 'none',
      reference: null,
      reason:
        evidenceTrust === 'trusted-base'
          ? 'Evidence was regenerated by the pinned trusted-base runner.'
          : evidenceTrust === 'candidate-untrusted'
            ? 'This evidence was produced locally rather than by a pinned CI producer bound to a reviewed commit or artifact.'
            : 'No current compatible execution evidence was supplied.',
    },
    enforceability: {
      status:
        evidenceTrust === 'trusted-base'
          ? 'eligible-trusted-evidence'
          : evidenceTrust === 'candidate-untrusted'
            ? 'not-eligible-local-evidence'
            : 'not-eligible-no-evidence',
      reason:
        evidenceTrust === 'trusted-base'
          ? 'Evidence provenance is eligible for an enforceable ratchet decision.'
          : evidenceTrust === 'candidate-untrusted'
            ? 'Valid for audit review and provisional scoring; a pinned CI producer must reproduce it before it can establish or advance an enforceable ratchet floor.'
            : 'Current compatible evidence is required before enforcement eligibility can be assessed.',
    },
    execution: {
      status: executionStatus,
      evidence: [],
    },
    requirements: { results: [] },
    quality: {
      status: useCase.quality.status,
      verdict: useCase.quality.status,
    },
    targets: {
      status: useCase.targetAttainment.status,
      findings: [],
    },
    score: {
      status: useCase.scoring.status,
      value: useCase.scoring.score,
      reason: useCase.scoring.reason,
      breakdown: structuredClone(useCase.scoring.breakdown),
    },
    scoreReadiness: {
      status:
        useCase.scoring.score !== null
          ? evidenceTrust === 'candidate-untrusted'
            ? 'ready-local'
            : 'ready'
          : executionStatus === 'successful'
            ? 'target-values-required'
            : 'evidence-required',
      blocker:
        useCase.scoring.score !== null
          ? null
          : executionStatus === 'successful'
            ? 'reviewed-at-most-targets'
            : 'compatible-successful-evidence',
      reason:
        useCase.scoring.score !== null
          ? evidenceTrust === 'candidate-untrusted'
            ? 'A provisional local score is available. Trusted CI provenance is required only for ratchet enforcement.'
            : 'A trusted target-backed score is available.'
          : useCase.scoring.reason,
      reviewedTargetBasis: null,
      targetProposal: null,
    },
    regression: structuredClone(useCase.regression),
    operationalFloor: {
      status:
        useCase.regression.status === 'not-evaluated'
          ? 'not-evaluated'
          : 'available',
      reference: null,
    },
    recommendations: [],
    evidenceGaps: measured ? [] : [useCase.evidence.reason],
  };
}

function evidenceForUseCase({ hasPolicy, evidenceStatus, quality, reason }) {
  if (!hasPolicy) {
    return {
      status: 'not-auditable',
      reason: 'No reviewed journey coverage policy at the trusted base names this use case.',
    };
  }
  if (evidenceStatus !== 'compatible') {
    return {
      status: 'evidence-unavailable',
      reason: reason ?? 'Compatible journey evidence is not available.',
    };
  }
  if (!quality) {
    return {
      status: 'evidence-unavailable',
      reason: 'No evaluated journey evidence is available for this use case.',
    };
  }
  return {
    status: quality.coverage.status === 'complete' ? 'measured' : 'incomplete',
    reason: quality.reason,
  };
}

function aggregateTargetStatus(targets, overall) {
  if (!overall || !['met', 'breached', 'partial'].includes(overall.status)) {
    return {
      status: 'not-evaluated',
      reason: overall?.reason ?? 'Reviewed targets and compatible measurements are required.',
    };
  }
  if (targets.length === 0) {
    return {
      status: 'not-targeted',
      reason: 'No reviewed metric target is configured for this use case.',
    };
  }
  const metrics = targets.flatMap(({ metrics }) => metrics);
  const status = metrics.some(({ status }) => status === 'breached')
    ? 'breached'
    : metrics.every(({ status }) => status === 'met')
      ? 'met'
      : 'partial';
  return {
    status,
    reason: `${metrics.length} reviewed metric target${metrics.length === 1 ? '' : 's'} evaluated.`,
  };
}

function guardRecommendation({
  policyFindings,
  evidenceStatus,
  executionTrust,
  verdict,
  reviewPending,
  interfaces,
  knownControlDebt,
}) {
  const categories = interfaceRatchetSignals(interfaces);
  if (evidenceStatus !== 'compatible') {
    categories.executionOrEvidence.push({
      type: 'runtime-evidence-unavailable',
      reason:
        'Required runtime evidence is missing, incompatible, invalid, or not configured; it cannot be treated as a pass.',
    });
  } else if (executionTrust !== 'trusted-base') {
    categories.executionOrEvidence.push({
      type: 'untrusted-execution',
      reason:
        'Compatible local evidence is valid for audit review and provisional scoring, but it cannot establish or advance an enforceable ratchet floor until a pinned CI producer reproduces it for a reviewed commit or artifact.',
    });
  }
  if (['partial', 'incompatible', 'not-evaluated'].includes(verdict?.targetAttainment?.status)) {
    categories.executionOrEvidence.push({
      type: 'target-evidence-unavailable',
      reason:
        'One or more reviewed targets could not be evaluated for an enforceable ratchet decision; this does not suppress a target-backed local score.',
    });
  }
  for (const finding of policyFindings) {
    const category =
      finding.source === 'approved-inactive-catalog'
        ? categories.policyCandidate
        : categories.codeRegression;
    category.push({
      type:
        finding.source === 'approved-inactive-catalog'
          ? 'catalog-policy-candidate'
          : 'catalog-or-source-regression',
      finding,
    });
  }
  if (verdict?.regression?.status === 'regression') {
    categories.codeRegression.push({
      type: 'trusted-regression',
      reason: verdict.regression.reason,
    });
  }
  if (verdict?.targetAttainment?.status === 'breached') {
    categories.knownDebt.push({
      type: 'reviewed-target-breach',
      reason: verdict.targetAttainment.reason,
    });
  }
  if (reviewPending) {
    categories.advisory.push({
      type: 'definition-review-pending',
      count: reviewPending,
    });
  }
  for (const debt of knownControlDebt.controls) {
    categories.knownDebt.push({
      type: 'source-pattern-debt',
      ...debt,
      reason: `${debt.rule} remains present without confirmed growth.`,
    });
  }
  const decision = createRatchetDecision({ categories });
  return {
    ...decision,
    advisoryOutcome: {
      0: 'would-pass',
      1: 'would-block',
      2: 'would-fail-closed',
      3: 'would-require-review',
    }[decision.recommendedExit],
    status:
      decision.recommendedExit === 2 &&
      evidenceStatus === 'compatible' &&
      executionTrust !== 'trusted-base'
        ? 'block-untrusted-execution'
        : decision.status,
    reason:
      decision.recommendedExit === 2
        ? 'The result is not eligible for enforcement because execution is missing, failed, or local-only; local-only provenance does not erase audit findings or target-backed provisional scores.'
        : decision.recommendedExit === 3
          ? 'A candidate change to reviewed intent or policy requires separate human review.'
          : decision.recommendedExit === 1
            ? 'A directional regression was confirmed against the trusted floor.'
            : categories.knownDebt.length
              ? 'Known debt remains visible, but no directional regression was confirmed.'
              : 'No blocking finding was observed in the available trusted-base evidence.',
    reviewPending,
    remediationPaths: [...decision.remediationPaths],
  };
}

function auditRecommendations({
  state,
  previewCatalog,
  policyFindings,
  evidenceStatus,
  evidenceReason,
  executionTrust,
  verdict,
}) {
  const recommendations = [];
  if (state.summary.unresolvedDecisions) {
    recommendations.push(
      `Complete ${state.summary.unresolvedDecisions} remaining review decision(s) before activating the full reviewed catalog.`,
    );
  }
  if (state.catalog.unbound.length) {
    recommendations.push(
      `Bind ${state.catalog.unbound.length} approved use case(s) to evidence-backed entry points before treating their Browser UI delivery as auditable.`,
    );
  }
  if (previewCatalog.report.unmapped.length) {
    recommendations.push(
      `Review ${previewCatalog.report.unmapped.length} unmapped navigation surface(s); partial inventory keeps them visible without claiming coverage.`,
    );
  }
  if (policyFindings.length) {
    recommendations.push(
      'Fix candidate source/catalog findings or prepare a visible policy candidate for separate approval; do not update the trusted baseline merely to make the result green.',
    );
  }
  if (evidenceStatus !== 'compatible') {
    recommendations.push(`Regenerate current compatible journey evidence before scoring: ${evidenceReason}`);
  } else if (executionTrust !== 'trusted-base') {
    recommendations.push(
      'Use a pinned CI producer bound to a reviewed commit or artifact only when this local result should establish or advance an enforceable ratchet floor; local audit outcomes and target-backed provisional scores remain valid.',
    );
  }
  if (verdict?.scoring?.status === 'not-scored') {
    recommendations.push(
      'Do not invent thresholds. Numerical scores require reviewed at-most targets plus successful compatible measurements.',
    );
  }
  return recommendations;
}

function unavailable(reason) {
  return { status: 'not-evaluated', reason };
}

function summarizePatternDebt(scan) {
  const controls = Object.entries(scan?.debt ?? {})
    .map(([rule, counts]) => ({
      rule,
      label: patternControlLabel(rule),
      count: Object.values(counts).reduce((total, count) => total + count, 0),
      files: Object.keys(counts).length,
    }))
    .filter(({ count }) => count > 0)
    .sort((left, right) => left.rule.localeCompare(right.rule));
  return {
    status: controls.length ? 'present' : 'none',
    total: controls.reduce((total, { count }) => total + count, 0),
    controls,
  };
}

function patternControlLabel(rule) {
  return {
    'hard-coded-color': 'Hard-coded colors',
    'icon-library': 'Icon-library usage',
    'inline-style': 'Inline styles',
    'px-literal': 'Pixel literals',
    'raw-button': 'Raw button elements',
  }[rule] ?? rule;
}
