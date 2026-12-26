import assert from 'node:assert/strict';
import { test } from 'node:test';
import { navSurfaces, validateCatalog } from '../lib/catalog.mjs';
import {
  computeReview,
  emitCatalog,
  emptyReview,
  serializeReview,
  stampCandidate,
  subjectKey,
  unifiedDiff,
  validateReviewDecisionCompleteness,
  validateUseCaseCandidate,
  validateUseCaseReview,
} from '../lib/review.mjs';
import { parseYamlSubset } from '../lib/yaml.mjs';
import { CATALOG, NAV, ts } from './helpers.mjs';
import { draft } from './review-helpers.mjs';

const SHA = 'c'.repeat(64);

function candidate(overrides = {}) {
  return stampCandidate(draft(overrides), {
    commit: null,
    rootCommits: [],
    inputs: [{ path: 'src/nav.tsx', sha256: SHA }],
  });
}

function scope(value) {
  return {
    proposalIds: value.proposals.map(({ id }) => id),
    subjectKeys: [
      ...value.surfaces.map(({ id }) => subjectKey('surface', id)),
      ...value.workflows.map(({ id }) => subjectKey('workflow', id)),
    ],
  };
}

function evaluate(value, decisions = {}, { catalog = CATALOG, discovered = [] } = {}) {
  const review = validateUseCaseReview({ ...emptyReview('ux-guard/use-case-candidate.json', SHA), ...decisions }, scope(value));
  return computeReview({
    candidate: value,
    review,
    activeCatalog: { path: 'ux/use-cases.yml', origin: 'config', text: catalog },
    discoveredSurfaces: discovered,
  });
}

function item(state, id) {
  return state.useCases.find((entry) => entry.id === id);
}

function subject(state, key) {
  return state.subjects.find((entry) => entry.key === key);
}

test('use-case candidates validate strictly and reject approval, forged identity, and unsafe paths', () => {
  const value = candidate();
  assert.equal(value.kind, 'ux-guard-use-case-candidate');
  assert.deepEqual(value.approval, { status: 'unapproved', activatesCatalog: false });
  assert.equal(validateUseCaseCandidate(structuredClone(value)).proposals.length, 3);
  assert.deepEqual(
    value.proposals.map(({ definitionStatus }) => definitionStatus),
    ['proposal', 'draft', 'proposal'],
  );
  const ownerless = validateUseCaseCandidate(
    draft({
      proposals: [
        {
          id: 'access-console',
          title: 'Access Console',
          persona: 'Console administrator',
          goal: 'Use the Console securely.',
          success: 'The administrator signs in and can end the session.',
          tier: 'secondary',
          effect: 'read',
        },
      ],
    }),
    { draft: true },
  );
  assert.equal(ownerless.proposals[0].owner, undefined);
  assert.equal(ownerless.proposals[0].starts, undefined);
  const authored = candidate({
    proposals: [{ ...draft().proposals[0], narrativeJourneys: [] }],
  });
  assert.equal(authored.proposals[0].definitionStatus, 'draft');
  assert.deepEqual(item(evaluate(authored), 'review-dashboard').draftCompleteness.missing, ['narrativeJourneys']);
  const newReview = { ...emptyReview('ux-guard/use-case-candidate.json', SHA), proposals: {
    'review-dashboard': { action: 'approve' },
  } };
  assert.throws(() => validateReviewDecisionCompleteness(authored, newReview), /complete Critical User Journeys/);
  assert.throws(() => candidate({
    proposals: [{ ...draft().proposals[0], narrativeJourneys: [{ title: 'Monitor work', route: '/dashboard' }] }],
  }), /narrativeJourneys\[0\]\.route is not a recognized field/);

  const cases = [
    [{ approval: { status: 'approved', activatesCatalog: true } }, /inactive activation envelope/],
    [{ source: { catalog: 'ux/use-cases.yml', navigation: ['src/nav.tsx'], commit: 'a'.repeat(40) } }, /computed by ux-guard review prepare/],
    [{ source: { catalog: '../outside.yml', navigation: ['src/nav.tsx'] } }, /stay within the repository/],
    [{ source: { catalog: 'ux/use-cases.yml', navigation: ['C:/nav.tsx'] } }, /repository-relative/],
    [{ proposals: [{ id: 'Bad Id', title: 'x' }] }, /kebab-case/],
    [{ proposals: [{ id: 'a', title: 'x', tier: 'urgent' }] }, /tier must be one of/],
    [{ proposals: [{ id: 'a', title: 'x', definitionStatus: 'ready' }] }, /definitionStatus must be one of/],
    [{ proposals: [{ id: 'a', title: 'x', outcome: 'nowhere' }] }, /unknown outcome/],
    [{ proposals: [{ id: 'a', title: 'x' }, { id: 'a', title: 'y' }] }, /repeats id a/],
    [{ proposals: [{ id: 'a', title: 'x', surprise: true }] }, /not a recognized field/],
    [{ proposals: [], surfaces: [], workflows: [] }, /at least one proposal/],
  ];
  for (const [overrides, pattern] of cases) {
    assert.throws(() => validateUseCaseCandidate(draft(overrides), { draft: true }), pattern);
  }
  const forged = structuredClone(value);
  forged.source.inputs = [{ path: 'b.tsx', sha256: SHA }, { path: 'a.tsx', sha256: SHA }];
  assert.throws(() => validateUseCaseCandidate(forged), /unique and sorted/);
  assert.throws(() => validateUseCaseCandidate({ ...value, kind: 'ux-guard-use-case-draft' }), /kind must be/);
});

test('candidate direct-route starts validate and round-trip without impersonating navigation starts', () => {
  const value = candidate();
  value.proposals[0].starts = [{ entry: 'route', route: '/login' }];
  const validated = validateUseCaseCandidate(value);
  assert.deepEqual(validated.proposals[0].starts, [{ entry: 'route', route: '/login' }]);

  const state = evaluate(validated, {
    proposals: { 'review-dashboard': { action: 'approve' } },
  });
  assert.deepEqual(parseYamlSubset(state.catalog.text).use_cases.find(({ id }) => id === 'review-dashboard').starts, [
    { entry: 'route', route: '/login' },
    { nav_id: 'dashboard', route: '/dashboard' },
  ]);

  for (const route of ['login', '//login', '/login/', '/login?next=records', '/login#help', '/login/../records']) {
    const invalid = candidate();
    invalid.proposals[0].starts = [{ entry: 'route', route }];
    assert.throws(() => validateUseCaseCandidate(invalid), /canonical absolute route/);
  }
  const disguised = candidate();
  disguised.proposals[0].starts = [{ entry: 'route', route: '/login', nav_id: 'dashboard' }];
  assert.throws(() => validateUseCaseCandidate(disguised), /not a recognized field/);
});

test('candidate definition status is inferred for legacy files and contradictory declarations fail closed', () => {
  const legacy = structuredClone(candidate());
  for (const proposal of legacy.proposals) delete proposal.definitionStatus;
  assert.deepEqual(
    validateUseCaseCandidate(legacy).proposals.map(({ id, definitionStatus }) => ({ id, definitionStatus })),
    [
      { id: 'review-dashboard', definitionStatus: 'proposal' },
      { id: 'archive-record', definitionStatus: 'draft' },
      { id: 'export-records', definitionStatus: 'proposal' },
    ],
  );

  const completeAsDraft = structuredClone(candidate());
  completeAsDraft.proposals[0].definitionStatus = 'draft';
  assert.throws(
    () => validateUseCaseCandidate(completeAsDraft),
    /definitionStatus is draft, but its definition fields make it a proposal/,
  );
  const incompleteAsProposal = structuredClone(candidate());
  incompleteAsProposal.proposals[1].definitionStatus = 'proposal';
  assert.throws(
    () => validateUseCaseCandidate(incompleteAsProposal),
    /definitionStatus is proposal, but its definition fields make it a draft/,
  );

  const partialQuestion = structuredClone(candidate());
  partialQuestion.questions.push({
    id: 'archive-record-goal',
    question: 'What is the goal?',
    useCaseId: 'archive-record',
    missingFields: ['goal'],
  });
  assert.throws(
    () => validateUseCaseCandidate(partialQuestion),
    /missingFields must exactly match the missing definition fields for archive-record/,
  );
});

test('review decisions round-trip canonically and reject unknown proposals, subjects, and actions', () => {
  const value = candidate();
  const review = validateUseCaseReview(
    {
      ...emptyReview('ux-guard/use-case-candidate.json', SHA),
      proposals: { 'review-dashboard': { action: 'approve', note: 'Matches the roadmap.' } },
      added: [
        {
          id: 'legacy-owner-addition',
          origin: 'added',
          title: 'Legacy owner addition',
        },
      ],
      mappings: { 'workflow:bulk-import': { disposition: 'excluded', useCaseIds: [], rationale: 'Not offered.' } },
    },
    scope(value),
  );
  const text = serializeReview(review);
  assert.deepEqual(validateUseCaseReview(JSON.parse(text), scope(value)), review);
  assert.equal(serializeReview(JSON.parse(text)), text);
  assert.equal(
    JSON.parse(text).added[0].decision,
    undefined,
    'legacy owner-added approval is preserved without a destructive migration',
  );

  const bad = [
    [{ proposals: { ghost: { action: 'approve' } } }, /unknown proposal/],
    [{ proposals: { 'review-dashboard': { action: 'ship-it' } } }, /action must be one of/],
    [{ proposals: { 'review-dashboard': { action: 'approve', fields: { title: 'x' } } } }, /fields is not a recognized field/],
    [{ proposals: { 'review-dashboard': { action: 'revise', fields: { assessmentNotes: ['authoritative'] } } } }, /assessmentNotes is not a recognized field/],
    [{ proposals: { 'review-dashboard': { action: 'merge', into: 'review-dashboard' } } }, /into itself/],
    [{ mappings: { 'surface:ghost': { disposition: 'excluded', useCaseIds: [], rationale: 'x' } } }, /unknown surface or workflow/],
    [{ approval: { status: 'approved', activatesCatalog: true } }, /inactive activation envelope/],
    [{ added: [{ id: 'review-dashboard', origin: 'added', title: 'Dup' }] }, /duplicates proposal/],
    [{ added: [{ id: 'piece', origin: 'split', title: 'Piece', from: 'ghost' }] }, /unknown proposal/],
    [{ added: [{ id: 'owner-addition', origin: 'added', decision: 'ship-it', title: 'Invalid decision' }] }, /decision must be one of/],
    [{ added: [{ id: 'piece', origin: 'split', from: 'review-dashboard', decision: 'approved', title: 'Invalid split decision' }] }, /decision is only valid for owner-added/],
    [{ revision: -1 }, /non-negative integer/],
  ];
  for (const [patch, pattern] of bad) {
    assert.throws(
      () => validateUseCaseReview({ ...emptyReview('ux-guard/use-case-candidate.json', SHA), ...patch }, scope(value)),
      pattern,
    );
  }
});

test('incomplete drafts remain undecided until explicitly completed and approved', () => {
  const value = candidate();
  const pending = validateUseCaseReview(
    {
      ...emptyReview('ux-guard/use-case-candidate.json', SHA),
      proposals: {
        'archive-record': {
          action: 'pending',
          fields: {
            goal: 'Remove an old record from the active list.',
            success: 'The record is archived.',
          },
        },
      },
    },
    scope(value),
  );
  assert.doesNotThrow(() => validateReviewDecisionCompleteness(value, pending));
  const draftState = computeReview({
    candidate: value,
    review: pending,
    activeCatalog: { path: 'ux/use-cases.yml', origin: 'config', text: CATALOG },
  });
  const draftItem = item(draftState, 'archive-record');
  assert.equal(draftItem.definitionStatus, 'draft');
  assert.equal(draftItem.action, 'pending');
  assert.equal(draftItem.catalogEntry, null);
  assert.equal(draftItem.draftCompleteness.complete, true);
  assert.deepEqual(draftItem.changedFields, ['goal', 'success']);

  const revised = structuredClone(pending);
  revised.proposals['archive-record'].action = 'revise';
  assert.doesNotThrow(() => validateReviewDecisionCompleteness(value, revised));
  const accepted = computeReview({
    candidate: value,
    review: revised,
    activeCatalog: { path: 'ux/use-cases.yml', origin: 'config', text: CATALOG },
  });
  assert.equal(item(accepted, 'archive-record').action, 'revise');
  assert.equal(item(accepted, 'archive-record').catalogEntry.goal, 'Remove an old record from the active list.');

  const approveIncomplete = structuredClone(pending);
  approveIncomplete.proposals['archive-record'] = { action: 'approve' };
  assert.throws(
    () => validateReviewDecisionCompleteness(value, approveIncomplete),
    /incomplete draft and cannot be approved as proposed; complete Goal, Customer Outcomes/,
  );
  const reviseIncomplete = structuredClone(pending);
  reviseIncomplete.proposals['archive-record'] = { action: 'revise', fields: { goal: 'Archive it.' } };
  assert.throws(
    () => validateReviewDecisionCompleteness(value, reviseIncomplete),
    /cannot approve the completed use case until Customer Outcomes/,
  );
});

test('complete proposals approve directly while incomplete drafts stay out until completed', () => {
  const value = candidate();
  const state = evaluate(value, {
    proposals: {
      'review-dashboard': { action: 'approve' },
      'archive-record': { action: 'revise', fields: { title: 'Archive an old record' } },
    },
  });
  assert.equal(item(state, 'review-dashboard').definitionStatus, 'proposal');
  assert.equal(item(state, 'review-dashboard').catalogEntry.title, 'Review the dashboard');
  assert.deepEqual(item(state, 'review-dashboard').catalogEntry.starts, [{ nav_id: 'dashboard', route: '/dashboard' }]);
  assert.equal(item(state, 'review-dashboard').catalogEntry.owner, 'product-owner', 'legacy metadata is preserved');
  assert.deepEqual(item(state, 'review-dashboard').assessmentNotes, [
    'The dashboard is a top-level destination with no active use-case mapping.',
  ]);
  assert.equal(
    Object.hasOwn(item(state, 'review-dashboard').effective, 'assessmentNotes'),
    false,
    'assessment diagnostics never become authoritative definition fields',
  );
  assert.equal(
    Object.hasOwn(item(state, 'review-dashboard').catalogEntry, 'assessmentNotes'),
    false,
    'assessment diagnostics never enter the catalog',
  );
  assert.doesNotMatch(state.catalog.text, /assessmentNotes|active use-case mapping/);
  const archive = item(state, 'archive-record');
  assert.equal(archive.effective.title, 'Archive an old record');
  assert.equal(archive.catalogEntry, null);
  assert.equal(archive.action, 'pending');
  assert.deepEqual(archive.draftCompleteness.missing, ['goal', 'success']);
  assert.match(archive.invalidDecision, /completed use case still needs Goal, Customer Outcomes/);
  assert.ok(state.issues.some(({ severity, message }) => severity === 'error' && /archive-record: The completed use case/.test(message)));

  const revised = evaluate(value, {
    proposals: {
      'archive-record': {
        action: 'revise',
        fields: {
          goal: 'Hide records that are no longer used.',
          success: 'The record leaves the active list.',
        },
      },
    },
  });
  assert.equal(item(revised, 'archive-record').catalogEntry.owner, undefined);
  assert.equal(item(revised, 'archive-record').catalogEntry.starts, undefined);
  assert.deepEqual(item(revised, 'archive-record').implementationCoverage, { status: 'unknown', entryPoints: 0 });
  assert.deepEqual(revised.catalog.unbound, ['archive-record']);
  assert.ok(
    revised.issues.some(
      ({ severity, message }) =>
        severity === 'warning' && /archive-record: No entry points are bound; implementation coverage is unknown/.test(message),
    ),
  );
  assert.match(revised.catalog.text, /id: archive-record/);
  assert.doesNotMatch(revised.catalog.text, /owner: records-owner/);
  assert.equal(revised.summary.proposals.revise, 1);
  assert.equal(revised.summary.proposals.pending, 2);
  assert.deepEqual(revised.summary.definitions, {
    active: 1,
    adequatelyCovered: 1,
    activeNeedsReconciliation: 0,
    activeRevisionDrafts: 0,
    activeRevisions: 0,
    completeProposals: 2,
    incompleteDrafts: 1,
    completedDrafts: 1,
    acceptedCompletedDrafts: 1,
    approvedRevisedProposals: 0,
    decisionsNeeded: 2,
  });
});

test('reject and split leave dependent mappings unresolved until they are remapped', () => {
  const value = candidate();
  const rejected = evaluate(value, { proposals: { 'review-dashboard': { action: 'reject', note: 'Not a goal.' } } });
  const dashboard = subject(rejected, 'surface:dashboard');
  assert.equal(dashboard.status, 'unresolved');
  assert.match(dashboard.issues[0], /review-dashboard was rejected/);
  assert.equal(item(rejected, 'review-dashboard').catalogEntry, null);

  const parts = ['review-dashboard-alerts', 'review-dashboard-trends'].map((id) => ({
    id,
    origin: 'split',
    from: 'review-dashboard',
    title: id,
    persona: 'Operator',
    tier: 'secondary',
    effect: 'read',
    goal: 'Watch one signal.',
    success: 'The signal is visible.',
  }));
  const split = evaluate(value, {
    proposals: { 'review-dashboard': { action: 'split', parts: parts.map(({ id }) => id) } },
    added: parts,
  });
  assert.equal(subject(split, 'surface:dashboard').status, 'unresolved');
  assert.match(subject(split, 'surface:dashboard').issues[0], /was split; choose one of its parts/);
  assert.deepEqual(
    split.useCases.filter(({ catalogEntry }) => catalogEntry && catalogEntry.id.startsWith('review-dashboard')).map(({ id }) => id),
    parts.map(({ id }) => id),
  );

  const remapped = evaluate(value, {
    proposals: { 'review-dashboard': { action: 'split', parts: parts.map(({ id }) => id) } },
    added: parts,
    mappings: { 'surface:dashboard': { disposition: 'use-case', useCaseIds: ['review-dashboard-alerts'], rationale: '' } },
  });
  assert.equal(subject(remapped, 'surface:dashboard').status, 'mapped');

  const lonely = evaluate(value, {
    proposals: { 'review-dashboard': { action: 'split', parts: [parts[0].id] } },
    added: [parts[0]],
  });
  assert.ok(lonely.issues.some(({ message }) => /needs at least two parts/.test(message)));
});

test('merge folds starts and mappings into an approved target and rejects unapproved targets', () => {
  const value = candidate();
  const pendingTarget = evaluate(value, { proposals: { 'archive-record': { action: 'merge', into: 'export-records' } } });
  assert.ok(pendingTarget.issues.some(({ message }) => /export-records, which is not approved/.test(message)));
  assert.equal(subject(pendingTarget, 'workflow:archive').status, 'unresolved');

  const merged = evaluate(value, {
    proposals: {
      'export-records': { action: 'approve' },
      'archive-record': { action: 'merge', into: 'export-records' },
    },
  });
  assert.equal(subject(merged, 'workflow:archive').status, 'mapped');
  assert.deepEqual(subject(merged, 'workflow:archive').resolvedUseCaseIds, ['export-records']);
  assert.equal(item(merged, 'archive-record').catalogEntry, null);

  const intoExisting = evaluate(value, {
    proposals: {
      'export-records': {
        action: 'merge',
        into: 'create-record',
      },
    },
  });
  const existing = intoExisting.catalog.text;
  assert.match(existing, /- nav_id: records\n {8}route: \/records\/export/);
  assert.equal(intoExisting.useCases.find(({ id }) => id === 'export-records').catalogEntry, null);
});

test('added use cases and split parts must be complete and cannot collide with the catalog', () => {
  const value = candidate();
  const state = evaluate(value, {
    added: [
      { id: 'create-record', origin: 'added', title: 'Duplicate of the active catalog' },
      { id: 'audit-history', origin: 'added', title: 'Audit history', persona: 'Auditor' },
    ],
  });
  assert.ok(
    state.issues.some(({ message }) =>
      /create-record duplicates the stable ID of an active catalog definition/.test(
        message,
      ),
    ),
  );
  assert.match(item(state, 'audit-history').omitted[0], /missing tier, effect, goal, success/);
  assert.equal(state.summary.proposals.added, 2);
  assert.equal(state.summary.proposals.approvedAdded, 2);
  assert.equal(item(state, 'audit-history').legacyApproval, true);

  const definition = {
    id: 'manage-alerts',
    origin: 'added',
    decision: 'pending',
    title: 'Manage alerts',
    persona: 'Operator',
    tier: 'primary',
    effect: 'change',
    goal: 'Keep alert rules aligned with operational intent.',
    success: 'The intended alert rules are active.',
  };
  const pending = evaluate(value, { added: [definition] });
  assert.equal(item(pending, 'manage-alerts').action, 'pending');
  assert.equal(item(pending, 'manage-alerts').catalogEntry, null);
  assert.equal(pending.approval.approvedDefinitions, 0);
  assert.equal(pending.summary.proposals.pendingAdded, 1);
  assert.equal(pending.summary.definitions.decisionsNeeded, 4);
  assert.ok(
    pending.unresolved.some(({ scope }) => scope === 'use-case:manage-alerts'),
  );

  const approved = evaluate(value, {
    added: [{ ...definition, decision: 'approved' }],
  });
  assert.equal(item(approved, 'manage-alerts').action, 'add');
  assert.equal(item(approved, 'manage-alerts').catalogEntry.id, 'manage-alerts');
  assert.equal(approved.approval.approvedDefinitions, 1);
  assert.equal(approved.summary.proposals.approvedAdded, 1);
  assert.equal(approved.summary.proposals.pendingAdded, 0);
  assert.throws(
    () =>
      validateReviewDecisionCompleteness(
        value,
        validateUseCaseReview(
          {
            ...emptyReview('ux-guard/use-case-candidate.json', SHA),
            added: [
              {
                id: 'incomplete-owner-addition',
                origin: 'added',
                decision: 'approved',
                title: 'Incomplete owner addition',
              },
            ],
          },
          scope(value),
        ),
      ),
    /cannot approve this owner-added use case until/,
  );

  const orphan = evaluate(value, {
    added: [{ id: 'orphan-part', origin: 'split', from: 'export-records', title: 'Orphan' }],
  });
  assert.ok(orphan.issues.some(({ message }) => /export-records is not split into it/.test(message)));
});

test('active definitions stay visible and semantic overlap reconciles to one stable definition', () => {
  const value = candidate();
  const catalog = emitCatalog({
    version: 1,
    inventory: 'partial',
    use_cases: [
      {
        id: 'define-sites',
        title: 'Define Sites',
        persona: 'Storage administrator',
        tier: 'secondary',
        effect: 'change',
        goal: 'Define deployment sites.',
        success: 'Sites are available for placement decisions.',
        starts: [{ entry: 'route', route: '/automation/sites' }],
      },
      {
        id: 'define-platform-blueprint',
        title: 'Define a Platform Blueprint',
        persona: 'Platform administrator',
        tier: 'primary',
        effect: 'change',
        goal: 'Define a reusable platform blueprint.',
        success: 'The blueprint is available for application deployment.',
        starts: [{ entry: 'route', route: '/automation/blueprints' }],
      },
      {
        id: 'configure-storage-classes',
        title: 'Configure storage classes',
        persona: 'Storage administrator',
        tier: 'secondary',
        effect: 'change',
        owner: 'storage-platform',
        goal:
          'Publish service offerings for application storage provisioning.',
        success:
          'Application teams can select approved service offerings.',
        rationale:
          'Storage class configuration defines the service offerings available for application storage.',
        starts: [{ entry: 'route', route: '/automation/policies' }],
        gaps: ['Runtime evidence is not yet bound.'],
      },
    ],
  });
  const source = {
    id: 'new-use-case-1',
    origin: 'added',
    decision: 'approved',
    title: 'Manage storage service offerings',
    persona: 'Storage administrator',
    tier: 'primary',
    effect: 'change',
    goal: 'Publish service offerings for application storage provisioning.',
    success: 'Application teams can select approved service offerings.',
    rationale:
      'Service offerings define the application storage choices available to platform teams.',
    requirements: ['Keep service offerings aligned with application needs.'],
  };
  const overlapping = evaluate(
    value,
    { added: [source] },
    { catalog },
  );
  assert.deepEqual(
    overlapping.useCases
      .filter(({ origin }) => origin === 'existing')
      .map(({ id }) => id),
    [
      'define-sites',
      'define-platform-blueprint',
      'configure-storage-classes',
    ],
  );
  assert.equal(item(overlapping, 'define-sites').semanticStatus, 'adequately-covered');
  assert.equal(
    item(overlapping, 'define-platform-blueprint').semanticStatus,
    'adequately-covered',
  );
  assert.equal(
    item(overlapping, 'configure-storage-classes').semanticStatus,
    'needs-reconciliation',
  );
  assert.equal(
    item(overlapping, 'new-use-case-1').semanticStatus,
    'needs-reconciliation',
  );
  assert.equal(overlapping.semantic.overlaps.length, 1);
  assert.equal(overlapping.semantic.overlaps[0].resolution, 'unresolved');
  assert.equal(overlapping.summary.readyForActivation, false);

  const archived = {
    id: source.id,
    title: source.title,
    persona: source.persona,
    tier: source.tier,
    effect: source.effect,
    goal: source.goal,
    success: source.success,
    rationale: source.rationale,
    requirements: source.requirements,
  };
  const reconciled = evaluate(
    value,
    {
      existing: {
        'configure-storage-classes': {
          action: 'revise',
          fields: {
            title: source.title,
            persona: source.persona,
            tier: source.tier,
            effect: source.effect,
            goal: source.goal,
            success: source.success,
            rationale: source.rationale,
            requirements: source.requirements,
          },
        },
      },
      reconciliations: [
        {
          sourceId: source.id,
          sourceOrigin: 'added',
          targetId: 'configure-storage-classes',
          disposition: 'revise-existing',
          rationale:
            'Retain the stable storage-class ID and owner-authored broader intent.',
          source: archived,
        },
      ],
    },
    { catalog },
  );
  const storage = item(reconciled, 'configure-storage-classes');
  assert.equal(storage.semanticStatus, 'revision-saved');
  assert.equal(storage.effective.title, source.title);
  assert.equal(storage.effective.owner, 'storage-platform');
  assert.deepEqual(storage.effective.starts, [
    { entry: 'route', route: '/automation/policies' },
  ]);
  assert.deepEqual(storage.effective.gaps, [
    'Runtime evidence is not yet bound.',
  ]);
  assert.equal(item(reconciled, source.id), undefined);
  assert.equal(reconciled.semantic.reconciliations[0].status, 'resolved');
  const preview = parseYamlSubset(reconciled.catalog.text);
  assert.equal(
    preview.use_cases.filter(
      ({ id }) => id === 'configure-storage-classes',
    ).length,
    1,
  );
  assert.equal(
    preview.use_cases.some(({ id }) => id === source.id),
    false,
  );
});

test('supporting workflows require an explicit relationship and do not become use cases', () => {
  const value = candidate();
  const invalid = evaluate(value, {
    mappings: {
      'workflow:bulk-import': {
        disposition: 'supporting-workflow',
        useCaseIds: ['create-record'],
        rationale: '',
      },
    },
  });
  assert.equal(subject(invalid, 'workflow:bulk-import').status, 'unresolved');
  assert.match(
    subject(invalid, 'workflow:bulk-import').issues[0],
    /supporting workflow needs a rationale/,
  );

  const supported = evaluate(value, {
    mappings: {
      'workflow:bulk-import': {
        disposition: 'supporting-workflow',
        useCaseIds: ['create-record'],
        rationale:
          'Bulk import supports record creation but is not a distinct user goal.',
      },
    },
  });
  assert.equal(subject(supported, 'workflow:bulk-import').status, 'supporting');
  assert.deepEqual(
    subject(supported, 'workflow:bulk-import').resolvedUseCaseIds,
    ['create-record'],
  );
  assert.equal(
    supported.useCases.some(({ id }) => id === 'bulk-import'),
    false,
  );
});

test('unresolved and exclusion accounting keeps unknowns visible instead of reporting success', () => {
  const value = candidate();
  const state = evaluate(value, {}, { discovered: navSurfaces(ts, 'src/nav.tsx', `${NAV.trim().slice(0, -2)}  { id: 'settings', label: 'Settings', route: '/settings' },\n];\n`) });
  assert.equal(state.summary.discovered, 6);
  assert.equal(state.summary.mapped, 1);
  assert.equal(state.summary.proposed, 2);
  assert.equal(state.summary.excluded, 1);
  assert.equal(state.summary.unresolved, 2);
  assert.equal(subject(state, 'surface:settings').origin, 'discovered');
  assert.equal(subject(state, 'surface:settings').status, 'unresolved');
  assert.equal(state.summary.readyForActivation, false);
  assert.ok(state.unresolved.some(({ scope: where }) => where === 'use-case:review-dashboard'));
  assert.ok(state.unresolved.some(({ scope: where }) => where === 'workflow:bulk-import'));

  const noRationale = evaluate(value, {
    mappings: { 'workflow:bulk-import': { disposition: 'excluded', useCaseIds: [], rationale: '   ' } },
  });
  assert.equal(subject(noRationale, 'workflow:bulk-import').status, 'unresolved');
  assert.match(subject(noRationale, 'workflow:bulk-import').issues[0], /exclusion needs a rationale/);

  const emptyMapping = evaluate(value, {
    mappings: { 'workflow:bulk-import': { disposition: 'use-case', useCaseIds: [], rationale: '' } },
  });
  assert.equal(subject(emptyMapping, 'workflow:bulk-import').status, 'unresolved');
});

test('mapped surfaces become catalog starts that the catalog check accepts', () => {
  const value = candidate();
  const state = evaluate(value, {
    proposals: { 'review-dashboard': { action: 'approve' }, 'export-records': { action: 'approve' } },
  });
  const catalog = parseYamlSubset(state.catalog.text);
  const surfaces = navSurfaces(ts, 'src/nav.tsx', NAV);
  const report = validateCatalog(catalog, surfaces);
  assert.deepEqual(report.unmapped, []);
  assert.deepEqual(
    catalog.use_cases.map(({ id }) => id),
    ['create-record', 'review-dashboard', 'export-records'],
  );
  assert.equal(catalog.inventory, 'partial');

  const hidden = candidate();
  hidden.surfaces[0].kind = 'hidden';
  const hiddenState = evaluate(hidden, {
    proposals: { 'review-dashboard': { action: 'approve' } },
  });
  assert.deepEqual(
    parseYamlSubset(hiddenState.catalog.text).use_cases.find(({ id }) => id === 'review-dashboard').starts,
    [{ entry: 'route', route: '/dashboard' }],
  );
  assert.ok(
    hiddenState.issues.every(({ message }) => !/navigation surface dashboard is not mapped/.test(message)),
    'hidden routes are not navigation coverage obligations',
  );
});

test('the generated catalog diff is exact, deterministic, and keeps the active entries', () => {
  const value = candidate();
  const decisions = { proposals: { 'review-dashboard': { action: 'approve' } } };
  const first = evaluate(value, decisions);
  const second = evaluate(value, decisions);
  assert.equal(first.catalog.diff, second.catalog.diff);
  assert.match(first.catalog.diff, /^--- a\/ux\/use-cases\.yml\n\+\+\+ b\/ux\/use-cases\.yml\n@@ /);
  assert.match(first.catalog.diff, /\n\+  - id: review-dashboard\n/);
  assert.doesNotMatch(first.catalog.diff, /^-  - id: create-record$/m);
  assert.equal(first.catalog.activeSha256.length, 64);
  assert.equal(first.catalog.changed, true);

  const created = evaluate(value, decisions, { catalog: null });
  assert.match(created.catalog.diff, /^--- \/dev\/null\n/);
  assert.equal(created.catalog.exists, false);

  const commented = evaluate(value, decisions, { catalog: `# Owned by product.\n${CATALOG}` });
  assert.ok(commented.issues.some(({ message }) => /Comments in ux\/use-cases\.yml are not preserved/.test(message)));
  assert.match(commented.catalog.diff, /^-# Owned by product\.$/m);

  const nothing = evaluate(value, {}, { catalog: null });
  assert.equal(nothing.catalog.text, null);
  assert.ok(nothing.issues.some(({ message }) => /no use cases yet/.test(message)));
});

test('catalog YAML emission round-trips through the strict parser or refuses to write', () => {
  const entry = {
    id: 'tricky',
    title: `Create: a "quoted" customer's record #1`,
    persona: "Owner's delegate",
    tier: 'primary',
    effect: 'create',
    owner: 'true',
    goal: 'Keep # inside text',
    success: '42',
    starts: [{ entry: 'assistant', prompt: 'Create a record for me' }],
  };
  const text = emitCatalog({ version: 1, inventory: 'partial', use_cases: [entry] });
  assert.deepEqual(parseYamlSubset(text).use_cases[0], entry);
  assert.throws(
    () => emitCatalog({ version: 1, inventory: 'partial', use_cases: [{ ...entry, goal: 'two\nlines' }] }),
    /line breaks/,
  );
});

test('unified diffs use minimal hunks with three lines of context', () => {
  const before = 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n';
  const after = 'a\nB\nc\nd\ne\nf\ng\nh\ni\nj\nk\n';
  assert.equal(
    unifiedDiff(before, after, 'x.yml'),
    [
      '--- a/x.yml',
      '+++ b/x.yml',
      '@@ -1,5 +1,5 @@',
      ' a',
      '-b',
      '+B',
      ' c',
      ' d',
      ' e',
      '@@ -8,3 +8,4 @@',
      ' h',
      ' i',
      ' j',
      '+k',
      '',
    ].join('\n'),
  );
  assert.equal(unifiedDiff(before, before, 'x.yml'), '');
  assert.equal(unifiedDiff('', 'x\n', 'x.yml', true), '--- /dev/null\n+++ b/x.yml\n@@ -0,0 +1,1 @@\n+x\n');
  assert.equal(unifiedDiff('a\r\nb\r\n', 'a\nb\n', 'x.yml'), '');
});
