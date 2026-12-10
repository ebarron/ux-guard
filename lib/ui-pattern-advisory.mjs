import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolveExistingRepositoryPath } from './config.mjs';
import { ReviewError } from './review.mjs';
import { readRepositoryFile } from './review-store.mjs';
import { canonicalJson, policyDigest, sha256 } from './run-contract.mjs';
import { paintAttestationProof, validatePaintAttestation } from './ui-pattern-collector.mjs';
import { createUiPatternCatalog, uiPatternCompliance } from './ui-patterns.mjs';
import { uiPatternQuietQualification } from './ui-pattern-store.mjs';

const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const journeyKey = (row) => `${row.useCaseId}\0${row.journeyId}`;
const checkpointKey = (row, name, step) => `${journeyKey(row)}\0${row.variantId}\0${name}\0${step}`;

// Verify the source envelopes, not just the coverage summary in the manifest.
// The manifest can copy media to another namespace but not change its bytes.
export function verifyAdvisoryPatternEnvelopes(root, paths, { manifest, report }, policy) {
  const fail = (detail) => { throw new ReviewError(`Advisory Browser context: ${detail}`); };
  if (!policy || !report || report.run.completion.infrastructureError ||
      policyDigest(policy) !== manifest.source.journeyReport.policyDigest) {
    fail('missing compatible journey execution or infrastructure failure');
  }
  const successful = new Set(report.journeys.filter(({ status }) => status === 'successful').map(journeyKey));
  const approved = new Set(policy.journeys.filter(({ approval, automation }) =>
    approval.status === 'owner-approved' && automation.status === 'bound').map(journeyKey));
  const variants = new Map(policy.coverage.flatMap(({ useCaseId, requiredVariants }) =>
    requiredVariants.map((row) => [journeyKey({ useCaseId, ...row }), row.variantId])));
  const coverage = new Map(manifest.journeyCoverage.journeys.map((row) => [journeyKey(row), row]));
  const checkpoints = new Map();
  for (const cp of manifest.journeyCoverage.atomicCheckpoints) {
    const key = checkpointKey(cp, cp.checkpoint, cp.step);
    if (checkpoints.has(key)) fail(`duplicate manifest checkpoint ${cp.checkpoint}`);
    checkpoints.set(key, cp);
  }
  const unmappedAssets = manifest.journeyCoverage.unmappedObservations;
  const assets = new Map();
  const account = (asset, patternId) => {
    if (assets.has(asset.id)) fail(`duplicate manifest observation ${asset.id}`);
    assets.set(asset.id, { asset, patternId });
  };
  for (const { patternId, assets: entries } of manifest.patterns) {
    for (const asset of entries) {
      if (asset.source.type === 'executed-browser-journey-context') account(asset, patternId);
    }
  }
  for (const asset of unmappedAssets ?? []) account(asset, null);
  const files = [];
  const media = new Map();
  const matchesBytes = ({ path, sha256: expected }) => {
    if (!media.has(path)) media.set(path, createHash('sha256')
      .update(readFileSync(resolveExistingRepositoryPath(root, path, 'Browser checkpoint media'))).digest('hex'));
    return media.get(path) === expected;
  };
  for (const path of [...paths].sort()) {
    const file = readRepositoryFile(root, path, 'Browser context envelope');
    if (!file) fail(`missing envelope ${path}`);
    const e = JSON.parse(file.text);
    const key = journeyKey(e);
    const row = coverage.get(key);
    const { source } = manifest;
    if (!successful.delete(key) || !approved.has(key) || variants.get(key) !== e.variantId ||
        e.kind !== 'ux-guard-ui-pattern-context-envelope' || e.version !== 2 ||
        e.canonicalHash !== sha256({ ...e, canonicalHash: '' }) ||
        !e.attempted || e.interfaceId !== 'browser-ui' || e.executionStatus !== 'successful' ||
        e.errors?.length !== 0 || !Array.isArray(e.checkpoints) || !Array.isArray(e.observations) ||
        !row || row.status !== e.collectionStatus || row.variantId !== e.variantId ||
        row.checkpointCount !== e.checkpoints.length || row.observationCount !== e.observations.length ||
        e.provenance?.candidateCanonicalHash !== source.candidateCanonicalHash ||
        `sha256:${e.provenance?.candidateSha256}` !== source.candidateSha256 ||
        `sha256:${e.provenance?.journeyPolicySha256}` !== source.journeyPolicySha256 ||
        e.provenance?.collector !== source.contextCollector) fail(`invalid or duplicate envelope ${path}`);
    const expected = new Map();
    for (const cp of e.checkpoints) {
      const id = checkpointKey(e, cp.name, cp.step);
      const recorded = checkpoints.get(id);
      if (!recorded || recorded.imageSha256 !== `sha256:${cp.screenshot.sha256}` ||
          !same(recorded.inventory, cp.atomicControls) ||
          !matchesBytes(cp.screenshot) || !matchesBytes(cp.dom)) fail(`unverified checkpoint ${path}/${cp.name}`);
      checkpoints.delete(id);
      for (const id of cp.observationIds) {
        if (expected.has(id)) fail(`duplicate observation ${id}`);
        expected.set(id, cp);
      }
    }
    for (const o of e.observations) {
      const cp = expected.get(o.id);
      const { asset, patternId } = assets.get(o.id) ?? {};
      if (!cp || !asset || journeyKey(o) !== key || journeyKey(asset.source) !== key ||
          o.journeyVariantId !== e.variantId || asset.source.variantId !== e.variantId ||
          o.executionStatus !== 'successful' || o.route !== cp.route || asset.source.route !== cp.route ||
          o.checkpoint !== cp.name || asset.source.checkpoint !== cp.name || o.step !== cp.step ||
          `${cp.step}` !== asset.source.step || o.fingerprint !== asset.source.elementFingerprint ||
          !same(o.screenshot, cp.screenshot) || !same(o.dom, cp.dom) ||
          asset.sha256 !== `sha256:${cp.screenshot.sha256}` || asset.source.domRef.sha256 !== cp.dom.sha256 ||
          o.visualEvidenceMode !== asset.evidenceMode ||
          (asset.crop && !same(o.crop, asset.crop)) ||
          !same(o.focusRect ?? null, asset.focusRect ?? null) ||
          !same(o.paintAttestation, asset.paintAttestation) ||
          !same(asset.source.runtime, {
            component: o.resolvedComponent, adapter: o.adapter, role: o.role,
            accessibility: o.accessibility, ancestry: o.ancestry, props: o.props,
            state: o.state, nativeSemantics: o.nativeSemantics,
          })) fail(`unverified runtime observation ${o.id}`);
      const unmapped = patternId === null;
      const originallyUnmapped = o.patternVariantId === null && o.semanticPatternId === null && o.semanticClassification === 'unresolved';
      if (unmapped !== originallyUnmapped) fail(`observation ${o.id} has a different original pattern association`);
      const originalPatternId = o.patternVariantId ?? (o.semanticClassification === 'classified' ? o.semanticPatternId : null);
      const originalAssociationMode = o.patternVariantId != null ? 'runtime-static-variant'
        : o.semanticClassification === 'classified' ? 'runtime-semantic-direct' : 'runtime-unmapped';
      if (unmappedAssets !== undefined && (
        ['patternVariantId', 'semanticPatternId', 'semanticClassification', 'semanticReason'].some(
          (field) => !Object.hasOwn(o, field) || o[field] !== asset.source[field],
        ) ||
        (asset.source.semanticSubtype ?? null) !== (o.semanticSubtype ?? null) ||
        patternId !== originalPatternId || asset.source.associationMode !== originalAssociationMode ||
        (unmapped && (asset.source.associationDiagnostic ?? null) !== (o.associationDiagnostic ?? null)) ||
        asset.width !== cp.screenshot.width || asset.height !== cp.screenshot.height ||
        !same(asset.crop ?? null, o.crop ?? null) ||
        !matchesBytes({ path: asset.path, sha256: cp.screenshot.sha256 }) ||
        !matchesBytes({ path: asset.source.domRef.path, sha256: cp.dom.sha256 })
      )) fail(`unverified ${unmapped ? 'unmapped' : 'mapped'} observation ${o.id}`);
      validatePaintAttestation(o.paintAttestation);
      if (o.visualEvidenceMode === 'element-observation' && !paintAttestationProof(o.paintAttestation).eligible) {
        fail(`unqualified element proof ${o.id}`);
      }
      assets.delete(o.id);
      expected.delete(o.id);
    }
    if (expected.size) fail(`omitted observations in ${path}`);
    files.push({ path, sha256: file.sha256 });
  }
  if (successful.size || checkpoints.size || assets.size) fail('missing successful journey envelopes, checkpoints, or observations');
  return files;
}

export function createAdvisoryPatternArtifacts(context, evidence, currentCandidate, options) {
  const { candidate, review } = context;
  const strictCatalog = createUiPatternCatalog(candidate, review);
  const compliance = uiPatternCompliance(strictCatalog, currentCandidate, {
    ...options,
    quietEvidenceCandidate: candidate,
    quietEvidenceReview: review,
    qualifyQuiet: uiPatternQuietQualification(context),
  });
  const gaps = new Map(evidence.gaps.map((gap) => [gap.patternId, gap]));
  const catalog = {
    ...strictCatalog,
    kind: 'ux-guard-advisory-ui-pattern-catalog',
    canonicalHash: '',
    approval: { ...strictCatalog.approval, status: 'advisory-assessment-not-approval' },
    evidence,
    patterns: strictCatalog.patterns.map((pattern) => gaps.has(pattern.id)
      ? { ...pattern, status: 'not-rated', savedStatus: 'approved', evidenceStatus: gaps.get(pattern.id).status }
      : pattern),
  };
  catalog.canonicalHash = `sha256:${sha256(catalog)}`;
  for (const result of compliance.results) {
    if (!gaps.has(result.patternId)) continue;
    // Quiet may already be pending before staged evidence gaps are applied.
    const previous = {
      compliant: 'compliant', violation: 'violations', 'tolerated-debt': 'toleratedDebt',
    }[result.compliance];
    if (previous) {
      compliance.counts[previous]--;
      compliance.counts.pending++;
    }
    Object.assign(result, {
      compliance: 'pending', patternStatus: 'not-rated', savedStatus: 'approved',
      evidenceStatus: gaps.get(result.patternId).status,
    });
  }
  compliance.violations = compliance.results.filter(({ compliance: status }) => status === 'violation');
  compliance.status = compliance.violations.length ? 'violations' : 'review-required';
  return {
    catalog,
    compliance: {
      kind: 'ux-guard-advisory-ui-pattern-compliance', version: 1,
      catalogCanonicalHash: catalog.canonicalHash,
      ...compliance,
    },
  };
}
