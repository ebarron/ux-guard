import {
  createInterfaceAudit,
  interfaceRatchetSignals,
  renderInterfaceAuditMarkdown,
} from './interfaces.mjs';
import { createRatchetDecision } from './ratchet.mjs';

export const REVIEW_AUDIT_KIND = 'ux-guard-review-audit';
export const REVIEW_AUDIT_VERSION = 2;

export function createReviewAudit({
  context,
  state,
  trust,
  previewFile,
  activeCatalog,
  previewCatalog,
  patterns,
  journeys,
  visuals,
  verdict,
  interfaceIntent = null,
} = {}) {
  const useCases = useCaseAssessments(
    previewCatalog.report,
    activeCatalog.report,
    verdict,
    journeys,
  );
  const interfaces = createInterfaceAudit({
    useCases: previewCatalog.report.useCases,
    intent: interfaceIntent,
    evaluations: useCases.map(browserInterfaceEvaluation),
  });
  const policyFindings = [
    ...activeCatalog.findings.map((finding) => ({
      source: 'active-catalog',
      ...structuredClone(finding),
    })),
    ...previewCatalog.findings.map((finding) => ({
      source: 'unapproved-preview',
      ...structuredClone(finding),
    })),
    ...patterns.summary.findings.map((finding) => ({
      source: 'candidate-source-patterns',
      ...structuredClone(finding),
    })),
  ];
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
  const assessmentStatus =
    evidenceStatus === 'compatible'
      ? 'available'
      : evidenceStatus === 'unconfigured'
        ? 'not-configured'
        : 'unknown';
  const guard = guardRecommendation({
    policyFindings,
    evidenceStatus,
    executionTrust,
    verdict,
    reviewPending: state.summary.unresolvedDecisions,
    interfaces,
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

  return {
    kind: REVIEW_AUDIT_KIND,
    version: REVIEW_AUDIT_VERSION,
    command: 'review audit',
    status: recommendations.length ? 'attention' : 'clear',
    approval: {
      state: 'unapproved',
      activeCatalog: 'reviewed-active-policy',
      previewCatalog: 'unapproved-review-preview',
      reviewDecisionsChanged: false,
      policyChanged: false,
      enforcementChanged: false,
    },
    provenance: {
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
      journeyEvidence: structuredClone(journeys.summary.evidence),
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
      readyForOwnerApproval: state.summary.readyForOwnerApproval,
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
        approval: 'unapproved-review-preview',
        path: context.previewPath,
        sha256: previewFile.sha256,
        entries: state.catalog.entries,
        unboundUseCases: [...state.catalog.unbound],
        omitted: structuredClone(state.catalog.omitted),
        ...structuredClone(previewCatalog.summary),
      },
    },
    controls: {
      sourcePatterns: structuredClone(patterns.summary),
      findings: policyFindings,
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
    },
    guard,
    recommendations,
    safety: {
      readOnly: true,
      advisory: true,
      approved: false,
      adopted: false,
      filesWritten: [],
    },
  };
}

export function renderReviewAuditMarkdown(audit) {
  const lines = [
    '# ux-guard review audit',
    '',
    '> Unapproved, read-only assessment. This report does not approve review decisions, adopt the preview, change policy, promote evidence, or enable enforcement.',
    '',
    '## Provenance',
    '',
    `- Trusted base: \`${audit.provenance.trustedBase.ref}\` at \`${audit.provenance.trustedBase.commit}\``,
    `- Candidate: \`${audit.provenance.candidate.path}\` (\`${audit.provenance.candidate.sha256}\`, ${audit.provenance.candidate.identity.status})`,
    `- Saved review: revision ${audit.provenance.review.revision}, \`${audit.provenance.review.sha256}\``,
    `- Preview: \`${audit.provenance.preview.path}\` (\`${audit.provenance.preview.sha256}\`, exact saved-review match)`,
    `- Journey evidence: ${audit.assessment.evidence.status}, ${audit.assessment.evidence.executionTrust} — ${audit.assessment.evidence.reason}`,
    '',
    '## Review readiness',
    '',
    `- Definitions: ${audit.review.definitions.completeProposals} complete proposals, ${audit.review.definitions.incompleteDrafts} incomplete drafts`,
    `- Decisions: ${audit.review.proposals.decided} decided, ${audit.review.proposals.pending} pending`,
    `- Mappings: ${audit.review.mappings.mapped} mapped, ${audit.review.mappings.awaitingPendingProposals} awaiting pending proposals, ${audit.review.mappings.excluded} excluded, ${audit.review.mappings.unresolved} unresolved`,
    `- Blocking issues: ${audit.review.blockingIssues}`,
    `- Ready for owner approval: ${audit.review.readyForOwnerApproval ? 'yes' : 'no'}`,
    '',
    '## Active policy and unapproved preview',
    '',
    `- Active catalog: ${audit.catalogs.active.useCases.length} use cases, ${audit.catalogs.active.inventory} inventory, ${audit.catalogs.active.unmapped.length} unmapped navigation surfaces`,
    `- Unapproved preview: ${audit.catalogs.preview.useCases.length} use cases, ${audit.catalogs.preview.inventory} inventory, ${audit.catalogs.preview.unmapped.length} unmapped navigation surfaces`,
    `- Preview implementation bindings: ${audit.catalogs.preview.unboundUseCases.length} use cases have unknown or unbound entry points`,
    '- The preview is assessed in memory and remains separate from active policy.',
    '',
    '## Source and control policy',
    '',
    `- Source files scanned: ${audit.controls.sourcePatterns.files}`,
    `- Result: ${audit.controls.sourcePatterns.status}`,
    `- Findings: ${audit.controls.findings.length}`,
    '',
    '## UX evidence',
    '',
    `- Assessment: ${audit.assessment.status}`,
    `- Quality: ${valueLabel(audit.assessment.quality, 'verdict')}`,
    `- Target attainment: ${valueLabel(audit.assessment.targetAttainment, 'status')}`,
    `- Regression: ${valueLabel(audit.assessment.regression, 'status')}`,
    `- Numerical scoring: ${valueLabel(audit.assessment.scoring, 'status')}`,
    '',
    '## Per-use-case assessment',
    '',
  ];
  for (const useCase of audit.assessment.useCases) {
    lines.push(
      `### ${useCase.title} (\`${useCase.id}\`)`,
      '',
      `- Catalog state: ${useCase.catalogState}`,
      `- Entry points: ${useCase.implementation.entryPoints} (${useCase.implementation.status})`,
      `- Evidence: ${useCase.evidence.status} — ${useCase.evidence.reason}`,
      `- Quality: ${useCase.quality.status} — ${useCase.quality.reason}`,
      `- Target attainment: ${useCase.targetAttainment.status} — ${useCase.targetAttainment.reason}`,
      `- Regression: ${useCase.regression.status} — ${useCase.regression.reason}`,
      `- Score: ${useCase.scoring.score === null ? 'not scored' : useCase.scoring.score} — ${useCase.scoring.reason}`,
      '',
    );
  }
  lines.push(renderInterfaceAuditMarkdown(audit.assessment.interfaces), '');
  lines.push(
    '## Check-in guard recommendation',
    '',
    `- Recommended result: ${audit.guard.status} (exit ${audit.guard.recommendedExit})`,
    `- Reason: ${audit.guard.reason}`,
    '- This is a recommendation only. Enforcement remains disabled until a separate reviewed CI decision makes a trusted-base command required.',
    '',
    'Two explicit remediation paths:',
    '',
    ...audit.guard.remediationPaths.map((item, index) => `${index + 1}. ${item}`),
    '',
    '## Next actions',
    '',
  );
  if (audit.recommendations.length === 0) lines.push('- No follow-up was generated.');
  else lines.push(...audit.recommendations.map((item) => `- ${item}`));
  lines.push('');
  return `${lines.join('\n')}\n`;
}

function useCaseAssessments(catalog, activeCatalog, verdict, journeys) {
  const verdictCases = new Map(
    (verdict?.useCases ?? []).map((item) => [item.useCaseId, item]),
  );
  const scoreCases = new Map(
    (verdict?.scoring?.useCases ?? []).map((item) => [item.useCaseId, item]),
  );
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
      catalogState: activeIds.has(entry.id)
        ? 'active-reviewed-and-preview'
        : 'accepted-unapproved-preview',
      implementation: {
        status: starts.length ? 'bound' : 'unknown',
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
        ? structuredClone(score)
        : {
            status: 'not-scored',
            score: null,
            reason: hasPolicy
              ? 'No target-backed numerical score is available.'
              : 'Reviewed journey coverage and reviewed at-most targets are required.',
          },
    };
  });
}

function browserInterfaceEvaluation(useCase) {
  const measured = ['measured', 'incomplete'].includes(useCase.evidence.status);
  return {
    useCaseId: useCase.id,
    interfaceId: 'browser-ui',
    delivery: {
      status: 'unknown',
      rationale:
        'Browser delivery intent has not yet been reviewed in the interface-intent contract.',
    },
    binding: {
      status: useCase.implementation.status,
      variants: [],
    },
    execution: {
      status: measured
        ? useCase.evidence.status === 'measured'
          ? 'successful'
          : 'unexecutable'
        : 'not-evaluated',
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
      status: 'unknown',
      reason: 'No reviewed journey coverage policy at the trusted base names this use case.',
    };
  }
  if (evidenceStatus !== 'compatible') {
    return {
      status: 'unknown',
      reason: reason ?? 'Compatible journey evidence is not available.',
    };
  }
  if (!quality) {
    return {
      status: 'unknown',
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
        'Compatible candidate diagnostics are available, but a pinned-base authoritative runner has not regenerated them as trusted execution.',
    });
  }
  if (['partial', 'incompatible', 'not-evaluated'].includes(verdict?.targetAttainment?.status)) {
    categories.executionOrEvidence.push({
      type: 'target-evidence-unavailable',
      reason: 'One or more reviewed targets could not be evaluated from trusted evidence.',
    });
  }
  for (const finding of policyFindings) {
    const category =
      finding.source === 'unapproved-preview'
        ? categories.policyCandidate
        : categories.codeRegression;
    category.push({
      type:
        finding.source === 'unapproved-preview'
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
  const decision = createRatchetDecision({ categories });
  return {
    ...decision,
    status:
      decision.recommendedExit === 2 &&
      evidenceStatus === 'compatible' &&
      executionTrust !== 'trusted-base'
        ? 'block-untrusted-execution'
        : decision.status,
    reason:
      decision.recommendedExit === 2
        ? 'Required execution or evidence is unavailable or untrusted.'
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
      `Complete ${state.summary.unresolvedDecisions} remaining review decision(s) before requesting catalog adoption.`,
    );
  }
  if (state.catalog.unbound.length) {
    recommendations.push(
      `Keep implementation coverage unknown for ${state.catalog.unbound.length} unbound preview use case(s) until evidence-backed entry points are known.`,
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
      'Use the pinned-base authoritative runner before treating this compatible candidate evidence as a check-in result.',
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

function valueLabel(value, field) {
  return value?.[field] ?? 'not evaluated';
}
