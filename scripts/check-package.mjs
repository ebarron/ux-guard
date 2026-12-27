#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AUTHORITATIVE_BUNDLE_VERSION,
} from '../lib/authoritative.mjs';
import {
  JOURNEY_BASELINE_VERSION,
  JOURNEY_COMPARISON_VERSION,
} from '../lib/baselines.mjs';
import {
  JOURNEY_ARTIFACT_VERSION,
  JOURNEY_POLICY_VERSION,
} from '../lib/journey-policy.mjs';
import { INTERFACE_EVIDENCE_VERSION } from '../lib/interface-evidence.mjs';
import {
  INTERFACE_AUDIT_VERSION,
  INTERFACE_INTENT_VERSION,
} from '../lib/interfaces.mjs';
import { JOURNEY_REPORT_VERSION } from '../lib/journeys.mjs';
import { OBSERVATION_VERSION } from '../lib/observations.mjs';
import {
  RUN_ENVELOPE_VERSION,
  UX_GUARD_TOOL_VERSION,
} from '../lib/run-contract.mjs';
import { RATCHET_DECISION_VERSION } from '../lib/ratchet.mjs';
import { JOURNEY_SHARD_VERSION } from '../lib/shards.mjs';
import {
  OWNER_TARGETS_VERSION,
  TARGET_ATTAINMENT_VERSION,
} from '../lib/targets.mjs';
import { VERDICT_REPORT_VERSION } from '../lib/verdicts.mjs';
import {
  VISUAL_CHECKPOINT_POLICY_VERSION,
  VISUAL_COMPARISON_VERSION,
  VISUAL_MANIFEST_VERSION,
  VISUAL_PROFILE_SET_VERSION,
} from '../lib/visuals.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_NAME = '@edjbarron/ux-guard';
const PACKAGE_VERSION = '0.11.0';
const TYPESCRIPT_VERSION = '5.9.3';
const PARSE5_VERSION = '8.0.1';
const RELEASE_WORKFLOW_PATH = '.github/workflows/release.yml';
const EXPORTS = {
  './authoritative': './lib/authoritative.mjs',
  './baselines': './lib/baselines.mjs',
  './browser-contracts': './lib/browser-contracts.mjs',
  './component-contracts': './lib/component-contracts.mjs',
  './design-rules': './lib/design-rules.mjs',
  './divider-evidence': './lib/divider-evidence.mjs',
  './doctor': './lib/doctor.mjs',
  './interface-evidence': './lib/interface-evidence.mjs',
  './interfaces': './lib/interfaces.mjs',
  './journey-policy': './lib/journey-policy.mjs',
  './journeys': './lib/journeys.mjs',
  './observations': './lib/observations.mjs',
  './playwright': './lib/playwright.mjs',
  './prototype-parity': './lib/prototype-parity.mjs',
  './ratchet': './lib/ratchet.mjs',
  './run-contract': './lib/run-contract.mjs',
  './shards': './lib/shards.mjs',
  './source-analysis': './lib/source-analysis.mjs',
  './table-evidence': './lib/table-evidence.mjs',
  './targets': './lib/targets.mjs',
  './ui-pattern-collector': './lib/ui-pattern-collector.mjs',
  './ui-pattern-consistency': './lib/ui-pattern-consistency.mjs',
  './ui-pattern-consistency-browser': './lib/ui-pattern-consistency-browser.mjs',
  './ui-pattern-evidence-draft': './lib/ui-pattern-evidence-draft.mjs',
  './ui-pattern-evidence-progress': './lib/ui-pattern-evidence-progress.mjs',
  './ui-patterns': './lib/ui-patterns.mjs',
  './visuals': './lib/visuals.mjs',
  './verdicts': './lib/verdicts.mjs',
};
const LIBRARY_FILES = [
  'authoritative.mjs',
  'badge-evidence.mjs',
  'baselines.mjs',
  'browser-contracts.mjs',
  'catalog.mjs',
  'cli.mjs',
  'component-contracts.mjs',
  'config.mjs',
  'contract-audit.mjs',
  'contracts-command.mjs',
  'design-rules-command.mjs',
  'design-rules.mjs',
  'discovery.mjs',
  'divider-evidence.mjs',
  'doctor.mjs',
  'interface-evidence.mjs',
  'interfaces.mjs',
  'journey-policy.mjs',
  'journeys.mjs',
  'observations.mjs',
  'pattern-review-diagnostics.mjs',
  'patterns.mjs',
  'playwright.mjs',
  'prototype-parity.mjs',
  'quiet-button-review.mjs',
  'ratchet.mjs',
  'review-app',
  'review-assessment-stage.mjs',
  'review-audit-flight.mjs',
  'review-audit-worker.mjs',
  'review-audit.mjs',
  'review-build.mjs',
  'review-command.mjs',
  'review-docx.mjs',
  'review-rerun.mjs',
  'review-server.mjs',
  'review-session.mjs',
  'review-store.mjs',
  'review-timing.mjs',
  'review-verification.mjs',
  'review-watch.mjs',
  'review.mjs',
  'run-contract.mjs',
  'semantic-ui-patterns.mjs',
  'shards.mjs',
  'source-analysis.mjs',
  'table-evidence.mjs',
  'targets.mjs',
  'text-entry-evidence.mjs',
  'ui-pattern-advisory.mjs',
  'ui-pattern-captured-dom.mjs',
  'ui-pattern-collector.mjs',
  'ui-pattern-consistency-browser.mjs',
  'ui-pattern-consistency.mjs',
  'ui-pattern-evidence-assessment.mjs',
  'ui-pattern-evidence-draft-server.mjs',
  'ui-pattern-evidence-draft.mjs',
  'ui-pattern-evidence-progress.mjs',
  'ui-pattern-evidence-supersession.mjs',
  'ui-pattern-local-id.mjs',
  'ui-pattern-proof-png.mjs',
  'ui-pattern-review-recommendations.mjs',
  'ui-pattern-store.mjs',
  'ui-pattern-tab-lineage.mjs',
  'ui-pattern-utility-review.mjs',
  'ui-patterns.mjs',
  'use-case-intent.mjs',
  'verdicts.mjs',
  'visuals.mjs',
  'yaml.mjs',
];
const REVIEW_APP_FILES = ['app.css', 'app.js', 'evidence-groups.js', 'index.html', 'proof-retirement.js', 'staged-evidence.js'];
const PACKED_FILES = [
  'docs/cli-reference.md',
  'docs/component-contracts.md',
  'docs/design-rules.md',
  'docs/migration-0.10.md',
  'docs/ratchet-model.md',
  'docs/scoring-and-backslide.md',
  'docs/test-suite.md',
  'docs/ui-pattern-collector.md',
  'docs/ui-pattern-review.md',
  'docs/use-case-review-design.md',
  'docs/use-case-review.md',
  'LICENSE',
  'NOTICE',
  'README.md',
  'bin/ux-guard.mjs',
  ...LIBRARY_FILES.filter((name) => name !== 'review-app').map((name) => `lib/${name}`),
  ...REVIEW_APP_FILES.map((name) => `lib/review-app/${name}`),
  'package.json',
  'scripts/verify-review-source.mjs',
  'skills/ux-guard/SKILL.md',
  'templates/ui-pattern-collector-adapter.mjs',
].sort();
const ROOT_FILES = new Set([
  '.github',
  '.gitignore',
  '.npmrc',
  'CHANGELOG.md',
  'CODE_OF_CONDUCT.md',
  'CONTRIBUTING.md',
  'docs',
  'examples',
  'LICENSE',
  'NOTICE',
  'PROVENANCE.md',
  'README.md',
  'SECURITY.md',
  'bin',
  'lib',
  'package-lock.json',
  'package.json',
  'scripts',
  'skills',
  'templates',
  'test',
]);

function readJson(path) {
  return JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
}

function verifyMetadata() {
  const pkg = readJson('package.json');
  assert.equal(pkg.name, PACKAGE_NAME);
  assert.equal(pkg.version, PACKAGE_VERSION);
  assert.equal(Object.hasOwn(pkg, 'private'), false);
  assert.equal(pkg.license, 'Apache-2.0');
  assert.deepEqual(pkg.engines, { node: '>=22' });
  assert.deepEqual(pkg.bin, { 'ux-guard': 'bin/ux-guard.mjs' });
  assert.deepEqual(pkg.files, [
    'bin',
    'docs',
    'lib',
    'scripts/verify-review-source.mjs',
    'skills',
    'templates',
    'README.md',
    'LICENSE',
    'NOTICE',
  ]);
  assert.deepEqual(pkg.exports, EXPORTS);
  assert.deepEqual(pkg.dependencies, { parse5: PARSE5_VERSION, typescript: TYPESCRIPT_VERSION });
  assert.deepEqual(pkg.publishConfig, {
    access: 'public',
    provenance: true,
  });

  const lock = readJson('package-lock.json');
  assert.equal(lock.name, PACKAGE_NAME);
  assert.equal(lock.version, PACKAGE_VERSION);
  assert.equal(lock.packages[''].name, PACKAGE_NAME);
  assert.equal(lock.packages[''].version, PACKAGE_VERSION);
  assert.deepEqual(lock.packages[''].dependencies, {
    parse5: PARSE5_VERSION,
    typescript: TYPESCRIPT_VERSION,
  });
  assert.equal(lock.packages['node_modules/parse5'].version, PARSE5_VERSION);
  assert.equal(
    lock.packages['node_modules/typescript'].version,
    TYPESCRIPT_VERSION,
  );
}

function verifyVersions() {
  assert.equal(UX_GUARD_TOOL_VERSION, PACKAGE_VERSION);
  assert.deepEqual(
    {
      authoritativeBundle: AUTHORITATIVE_BUNDLE_VERSION,
      interfaceAudit: INTERFACE_AUDIT_VERSION,
      interfaceEvidence: INTERFACE_EVIDENCE_VERSION,
      interfaceIntent: INTERFACE_INTENT_VERSION,
      journeyArtifact: JOURNEY_ARTIFACT_VERSION,
      journeyBaseline: JOURNEY_BASELINE_VERSION,
      journeyComparison: JOURNEY_COMPARISON_VERSION,
      journeyPolicy: JOURNEY_POLICY_VERSION,
      journeyReport: JOURNEY_REPORT_VERSION,
      journeyShard: JOURNEY_SHARD_VERSION,
      observation: OBSERVATION_VERSION,
      ownerTargets: OWNER_TARGETS_VERSION,
      ratchetDecision: RATCHET_DECISION_VERSION,
      runEnvelope: RUN_ENVELOPE_VERSION,
      targetAttainment: TARGET_ATTAINMENT_VERSION,
      verdictReport: VERDICT_REPORT_VERSION,
      visualCheckpointPolicy: VISUAL_CHECKPOINT_POLICY_VERSION,
      visualComparison: VISUAL_COMPARISON_VERSION,
      visualManifest: VISUAL_MANIFEST_VERSION,
      visualProfileSet: VISUAL_PROFILE_SET_VERSION,
    },
    {
      authoritativeBundle: 2,
      interfaceAudit: 1,
      interfaceEvidence: 1,
      interfaceIntent: 2,
      journeyArtifact: 2,
      journeyBaseline: 1,
      journeyComparison: 2,
      journeyPolicy: 3,
      journeyReport: 5,
      journeyShard: 1,
      observation: 1,
      ownerTargets: 3,
      ratchetDecision: 1,
      runEnvelope: 1,
      targetAttainment: 1,
      verdictReport: 6,
      visualCheckpointPolicy: 1,
      visualComparison: 1,
      visualManifest: 1,
      visualProfileSet: 1,
    },
  );
}

function verifyRepositoryBoundary() {
  const tracked = execFileSync(
    'git',
    ['ls-files', '-z'],
    { cwd: ROOT, encoding: 'utf8' },
  )
    .split('\0')
    .filter(Boolean);
  for (const path of tracked) {
    const [top] = path.split('/');
    assert.ok(ROOT_FILES.has(top), `unexpected tracked path: ${path}`);
  }
  assert.ok(!tracked.includes('action.yml'), 'action.yml must remain excluded');
  assert.ok(
    !tracked.some(
      (path) =>
        path === '.uxguard.json' ||
        path.startsWith('ux/') ||
        path.includes('playwright.config'),
    ),
    'consumer configuration must remain excluded',
  );
  assert.deepEqual(readdirSync(join(ROOT, 'lib')).sort(), LIBRARY_FILES);
  assert.deepEqual(readdirSync(join(ROOT, 'lib', 'review-app')).sort(), REVIEW_APP_FILES);

  const testFiles = readdirSync(join(ROOT, 'test'))
    .filter((name) => name.endsWith('.test.mjs'))
    .sort();
  const testCount = testFiles.reduce((count, name) => {
    const source = readFileSync(join(ROOT, 'test', name), 'utf8');
    return count + [...source.matchAll(/^test\(/gm)].length;
  }, 0);
  assert.equal(testCount, 483);
}

function verifyPackedBoundary() {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const output = execFileSync(
    npm,
    ['pack', '--dry-run', '--json', '--ignore-scripts'],
    { cwd: ROOT, encoding: 'utf8' },
  );
  const [packed] = JSON.parse(output);
  assert.equal(packed.name, PACKAGE_NAME);
  assert.equal(packed.version, PACKAGE_VERSION);
  assert.deepEqual(
    packed.files.map(({ path }) => path).sort(),
    PACKED_FILES,
  );
}

function verifyDocumentation() {
  const read = (path) => readFileSync(join(ROOT, path), 'utf8');
  const readme = read('README.md');
  const cli = read('docs/cli-reference.md');
  const scoring = read('docs/scoring-and-backslide.md');
  const skill = read('skills/ux-guard/SKILL.md');
  const collector = read('docs/ui-pattern-collector.md');
  const template = read('templates/ui-pattern-collector-adapter.mjs');
  const normalizedReadme = readme.replace(/^>\s?/gm, '').replace(/\s+/g, ' ');
  const normalizedScoring = scoring.replace(/\s+/g, ' ');
  const normalizedSkill = skill.replace(/\s+/g, ' ');

  assert.match(
    readme,
    /\[Scoring and backslide protection\]\(#scoring-and-backslide-protection\)/,
  );
  assert.match(
    cli,
    /\[Scoring and backslide protection\]\(#scoring-and-backslide-protection\)/,
  );
  assert.ok(readme.includes('docs/scoring-and-backslide.md'));
  assert.ok(cli.includes('scoring-and-backslide.md'));

  for (const truth of [
    'round(100 * target / actual)',
    'There is no product-wide scalar score.',
    '`report` exits 0 whenever it renders successfully',
    'Requiring `report` alone does not block advisory backslide',
  ]) {
    assert.ok(
      normalizedScoring.includes(truth),
      `scoring documentation is missing: ${truth}`,
    );
  }
  for (const prompt of [
    'Show me where ux-guard scoring comes from and explain every score',
    'Compare this branch with origin/main and explain every backslide signal; do not change policy or baselines',
  ]) {
    assert.ok(
      normalizedReadme.includes(prompt),
      `README is missing Agent Skill prompt: ${prompt}`,
    );
    assert.ok(
      normalizedSkill.includes(prompt),
      `skill is missing Agent Skill prompt: ${prompt}`,
    );
  }
  for (const truth of [
    'capturePlaywrightPaintAttestations',
    'checkpoint-context',
    'element-proof',
    'never element proof',
  ]) {
    assert.ok(
      `${collector}\n${template}`.includes(truth),
      `collector documentation is missing: ${truth}`,
    );
  }
}

function verifyReleaseWorkflow() {
  const source = readFileSync(join(ROOT, RELEASE_WORKFLOW_PATH), 'utf8');
  assert.match(source, /^on:\n  workflow_dispatch:\n/m);
  assert.doesNotMatch(source, /^\s+(?:push|pull_request|schedule):/m);
  assert.match(source, /^\s+environment: npm$/m);
  for (const permission of [
    'attestations: write',
    'contents: write',
    'id-token: write',
  ]) {
    assert.match(source, new RegExp(`^\\s+${permission}$`, 'm'));
  }
  for (const command of [
    'npm ci --ignore-scripts',
    'npm run check:hygiene',
    'npm run check:test-catalog',
    'npm run check:package',
    'npm test',
    'npm run test:install',
    'npm publish "$TARBALL" --provenance --access public',
    'gh release create "$TAG"',
    'gh release edit "$TAG" --draft=false --latest',
  ]) {
    assert.ok(source.includes(command), `release workflow is missing: ${command}`);
  }
  assert.match(source, /sha256sum/);
  assert.match(source, /npm sbom --sbom-format cyclonedx/);
  assert.match(source, /subject-path:/);
  assert.match(source, /sbom-path:/);
  assert.match(source, /github\.ref == 'refs\/heads\/main'/);
  assert.match(source, /release already exists/);
  assert.match(source, /tag already exists/);
  assert.match(source, /package version already exists/);
  assert.match(source, /unset NODE_AUTH_TOKEN NPM_TOKEN/);
  assert.doesNotMatch(source, /_authToken|secrets\./);

  const actionLines = source
    .split(/\r?\n/)
    .filter((line) => /^\s*uses:/.test(line));
  assert.ok(actionLines.length >= 5);
  for (const line of actionLines) {
    assert.match(
      line,
      /^\s*uses: actions\/(?:attest|checkout|setup-node)@[a-f0-9]{40} # v\d/,
      `release action is not pinned to a reviewed commit: ${line}`,
    );
  }
}

verifyMetadata();
verifyVersions();
verifyRepositoryBoundary();
verifyPackedBoundary();
verifyDocumentation();
verifyReleaseWorkflow();
process.stdout.write('ux-guard package boundary: clean\n');
