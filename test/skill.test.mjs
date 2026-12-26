import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PACKAGE_ROOT } from './helpers.mjs';

const path = join(PACKAGE_ROOT, 'skills/ux-guard/SKILL.md');
const source = readFileSync(path, 'utf8');
const portableSource = source.replaceAll('\r\n', '\n');

function assertAuthoringContinuity() {
  const section = portableSource.match(/^## Author or revise a use case\n([\s\S]*?)(?=^## )/m)?.[1];
  assert.ok(section, 'skill needs a dedicated authoring workflow');
  const [outcome, authority, draft, record] = section
    .split(/^\d+\. /m).slice(1).map((step) => step.replace(/\s+/g, ' '));

  assert.match(outcome, /(?:requester|consumer).*primary actor/i);
  const handoff = outcome.search(/handoff/i);
  const verification = outcome.search(/consumer verif/i);
  const implementation = outcome.search(/implementation|tests/i);
  assert.ok(handoff >= 0 && verification >= 0 && implementation > Math.max(handoff, verification),
    'establish handoff and consumer verification before checking implementation');
  assert.match(outcome, /observable result/i);
  assert.match(outcome.slice(implementation), /intended.*delivered.*verified.*separately/i);
  assert.match(outcome, /journey.*product intent.*not a test/i);
  assert.match(outcome, /One primary \*\*Persona\*\* per use case.*multiple \*\*Critical User Journeys\*\*; supporting roles can participate/i);
  assert.match(outcome, /different persona needs its own journey or perspective, author a separate use case/i);

  assert.match(authority, /review --format json.*stable ID.*active.*saved.*pending edits/i);
  assert.match(authority, /owner-approved.*conversation decisions.*explicit unknowns/i);

  const editorLabels = [
    'Use-case id', 'Title', 'Persona', 'Goal', 'Tier', 'Effect', 'Customer Outcomes', 'Rationale',
    'Critical User Journeys', 'Requirements', 'Journey 1 title', 'Scenario steps (one per line)', 'Observable end state',
    'Outcome group (optional)', 'Entry points (optional)', 'Known gaps', 'Assessment evidence and diagnostics',
  ];
  const authorGuide = readFileSync(join(PACKAGE_ROOT, 'docs/use-case-review.md'), 'utf8')
    .split('## Author a use case')[1]?.split('### Export to Word')[0];
  for (const [name, text] of [['skill', draft], ['guide', authorGuide]]) {
    for (const label of editorLabels) assert.ok(text.includes(`**${label}**`), `${name} is missing the exact editor label: ${label}`);
    assert.match(text, /durable scope in \*\*Rationale\*\*/);
    assert.match(text, /technical keys only (?:for|when discussing).*JSON/s);
  }
  assert.match(authorGuide, /one primary \*\*Persona\*\*.*Multiple \*\*Critical User Journeys\*\*.*supporting\s+roles.*a different persona.*its own journey or\s+perspective, author a separate use case/s);
  assert.match(draft, /complete.*versioned/i);
  assert.match(draft, /drafts, diffs, questions, and instructions/i);
  assert.match(draft, /starting with the trigger|beginning with the trigger/i);
  assert.match(draft, /existing ownership and coverage/i);
  assert.match(draft, /each journey.*primary persona.*(?:encounter|experience).*trigger/i);
  assert.match(draft, /receive.*enter.*do.*decide.*responses.*software.*hand off.*result/i);
  assert.match(draft, /requester choices.*consumer verification.*automated work.*actual actors/i);
  assert.match(draft, /kept.*replaced.*conflicting \*\*Requirements\*\*.*audit evidence/i);
  assert.match(draft, /preserve.*wording and order.*unless explicitly revised/i);
  assert.match(draft, /exact changes.*last (?:shown )?version.*saved intent/i);
  assert.match(draft, /never silently.*reorder.*actor.*finish line/i);
  assert.match(draft, /reviewed text.*new revision.*diff.*review/i);

  assert.match(record, /inline.*diff.*follow-up.*complete/i);
  assert.match(record, /no app.*discussion/i);
  assert.match(record, /agreed full draft.*review stage-definition --draft <path>/i);
  assert.match(record, /omit `requirements` to keep them.*ordered list to replace them.*`\[\]` for an intentional clear/i);
  assert.match(record, /app.*matches.*reviewed revision.*owner.*approve.*\*\*Save use-case review\*\*/i);
  assert.match(record, /no extra approval.*activation is separate/i);
}

test('ux-guard skill metadata is concise, valid, and trigger-rich', () => {
  const frontmatter = portableSource.match(/^---\n(?<body>[\s\S]+?)\n---\n/);
  assert.ok(frontmatter, 'skill needs YAML frontmatter');
  assert.match(frontmatter.groups.body, /^name: ux-guard$/m);
  const description = frontmatter.groups.body.match(/^description: (?<value>.+)$/m);
  assert.ok(description);
  for (const trigger of [
    'set up ux-guard',
    'audit UX',
    'update or rerun a post-approval audit',
    'UX_GUARD_AUDIT_RERUN_CONTEXT_V1',
    'explain ux-guard results',
    'regression from main',
    'recommend UX improvements',
    'policy or baseline',
    'review use cases',
    'continue a use-case review',
    'open the ux-guard review app',
    'unmapped workflows and exclusions',
  ]) {
    assert.match(description.groups.value, new RegExp(trigger, 'i'));
  }
  assert.ok(source.split(/\r?\n/).length < 500);
});

test('ux-guard skill preserves approval, evidence, and production-UI guardrails', () => {
  const normalized = source.replace(/\s+/g, ' ');
  for (const guardrail of [
    'must stop before activation or promotion',
    'explicit human approval',
    'Never add a waiver or baseline entry merely to make results green',
    'Never describe baseline equality',
    'Do not alter production UI merely to pass',
    'could not be found or executed',
    'missing or unexecutable evidence',
    'include pattern review only when pattern findings exist',
    'directly usable Agent Skill prompts',
    'supporting file only in the policy-and-baseline review step',
    'no policy, baseline, waiver, or enforcement was activated',
    'approved convention, tolerated existing debt to record in the baseline, or a non-approved pattern',
    'Never infer approval from frequency',
    'real browser harness',
    'leave it unknown; never fabricate',
    'never guess to make coverage look complete',
    '`"definitionStatus": "proposal"`',
    '`"definitionStatus": "draft"`',
    'focused question',
    'never invent a goal or success',
    'rationale only for durable product intent',
    '`assessmentNotes`',
    '`review refresh` to update undecided proposals',
    'If every definition is incomplete',
    'Never write repository identity or hashes yourself',
    'Do not edit `ux-guard/use-case-review.json`',
    'Never run `review activate`',
    'Saving an Approve decision is authoritative definition approval',
    'owner-added use case begins Undecided',
    'Copy audit rerun prompt',
    'Audit refresh required',
    'single primary rerun action',
    'post-save success message only confirms the save',
    'raw prompt is collapsed by default',
    'never run `ux-guard update`',
    'latest authoritative saved owner review',
    'preserves every saved owner decision and owner-authored edit exactly',
    'Never choose by file modification time',
    'unresolved/new',
    'global UI-pattern source inventory',
    'successful approved Browser journey',
    'exactly one versioned pattern-context envelope',
    'Explicit empty observed envelopes are complete context attempts',
    'stale candidate/manifest provenance',
    'Static source, specimens',
    'Never invent a missing journey',
    'every approved use case has independent Browser UI, Agentic, and API rows',
    'missing mappings, missing bindings',
    'unobserved evidence',
    'unscored interfaces',
    'idempotent and safe after partial progress',
    'review rerun-start',
    'review rerun-complete',
    'never hand-author the marker JSON',
    'completed-with-gaps',
    'must leave the marker `in-progress`',
    'do not infer freshness from timestamps',
    'policy, baselines, waivers, targets, release state, product code, and enforcement stayed advisory and inactive',
    'ui-pattern-collector',
    'never copy the generic geometry',
    'Missing or legacy attestation is checkpoint context',
    'never silently change product code',
  ]) {
    assert.match(normalized, new RegExp(guardrail, 'i'));
  }
  assert.doesNotMatch(source, new RegExp(['--no', 'install'].join('-')));
  assert.doesNotMatch(source, /discover write-candidate/);
  assertAuthoringContinuity();
  assert.match(
    source,
    /Show me where ux-guard scoring comes from and explain every score/,
  );
  assert.match(
    source,
    /Compare this branch with origin\/main and explain every backslide signal; do not change policy or baselines/,
  );
  for (const prompt of [
    'Help me define and review ux-guard use cases for this repo',
    "Inspect ux-guard's setup findings and ux-guard/setup-proposal.json",
    "Prepare ux-guard's baseline review work",
    'These exact ux-guard review artifacts and resulting files are approved',
    'Check my current work with ux-guard',
    "Compare this change with origin/main using ux-guard's trusted-base mode",
    'fix the actionable UI issues without weakening policy',
    '/ux-guard update',
    'Update/rerun the ux-guard audit from the latest authoritative saved owner review',
  ]) {
    assert.match(source, new RegExp(prompt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});

test('ux-guard skill is included by the npm package allowlist', () => {
  const pkg = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.files.includes('skills'));
});
