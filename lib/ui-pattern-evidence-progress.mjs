import { lstatSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { ensureLocalDirectory, resolveRepositoryPath } from './config.mjs';
import { ReviewError } from './review.mjs';
import { readRepositoryFile, ReviewConflictError, writeNewFile } from './review-store.mjs';
import { sha256 } from './run-contract.mjs';
import { makeUiPatternEvidenceReceipt, verifiedEvidenceHandoffFrame, writeUiPatternEvidenceReceipt } from './ui-pattern-evidence-draft.mjs';

const label = 'UI-pattern work-in-progress draft';
const choices = new Set(['', 'correct', 'misclassified', 'not-enough-evidence']);
const empty = { decisions: [], skipped: [] };
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const unannotated = rows => rows.map(({ suggestion, ...decision }) => decision);

function working(plan, submitted, { stored = false, previous = [] } = {}) {
  const ids = new Set(plan.rows.map(({ id }) => id));
  if (!Array.isArray(submitted?.decisions) || !Array.isArray(submitted.skipped) ||
      submitted.decisions.length > ids.size || submitted.skipped.length > ids.size) {
    throw new ReviewError('Draft progress must contain decisions and skipped recommendations for current review rows');
  }
  const decisions = new Map();
  const saved = new Map(previous.map(row => [row.id, row]));
  for (const { id, disposition, rationale, suggestion } of submitted.decisions.map(value => value ?? {})) {
    if (!ids.has(id) || decisions.has(id) || !choices.has(disposition) ||
        typeof rationale !== 'string' || rationale.length > 2000) {
      throw new ReviewError('Draft progress contains an invalid or duplicate decision');
    }
    const decision = { id, disposition, rationale };
    if (suggestion !== undefined) {
      const prediction = plan.presentation?.model?.[id];
      decision.suggestion = suggestion;
      if (typeof suggestion !== 'string' || !/^[a-f0-9]{64}$/.test(suggestion) ||
          !['correct', 'misclassified'].includes(disposition) ||
          (!stored && !same(saved.get(id), decision) && !(prediction?.digest === suggestion &&
            (prediction.verdict === 'yes' && disposition === 'correct' ||
             prediction.verdict === 'no' && disposition === 'misclassified' && rationale === prediction.reason)))) {
        throw new ReviewError('Draft choice does not match the identified model suggestion');
      }
    }
    decisions.set(id, decision);
  }
  const skipped = new Set(submitted.skipped);
  if (skipped.size !== submitted.skipped.length || [...skipped].some(id => !ids.has(id))) {
    throw new ReviewError('Draft progress contains an invalid or duplicate skipped recommendation');
  }
  return {
    decisions: plan.rows.map(({ id }) => decisions.get(id)).filter(row => row?.disposition || row?.rationale),
    skipped: plan.rows.map(({ id }) => id).filter(id => skipped.has(id)),
  };
}

const hash = /^[a-f0-9]{64}$/;
const version = /^[1-9]\d*:[a-f0-9]{64}$/;

function handoffRecord(value, plan) {
  const { predecessorBinding, predecessorCheckpoint, successorBinding, carried } = value ?? {};
  const result = { predecessorBinding, predecessorCheckpoint, successorBinding, carried };
  if (!hash.test(predecessorBinding) || !version.test(predecessorCheckpoint) || successorBinding !== plan.bindingHash ||
      predecessorBinding === successorBinding || !Array.isArray(carried) || !carried.length ||
      new Set(carried.map(row => row?.id)).size !== carried.length ||
      carried.some(row => !row || !plan.rows.some(r => r.id === row.id) || !hash.test(row.basis) || !hash.test(row.decision) ||
        !same(Object.keys(row).sort(), ['basis', 'decision', 'id'])) || !same(result, value)) {
    throw new ReviewError(`${label} has invalid handoff provenance`);
  }
  return result;
}

function entry(plan, value, completing, handoff) {
  return { kind: 'ui-pattern-evidence-work-in-progress', version: 1, bindingHash: plan.bindingHash,
    completing, ...value, ...(handoff ? { handoff } : {}) };
}

function directory(root, path) {
  return resolveRepositoryPath(root, `${path}.work-in-progress`, label);
}

function read(root, path, plan) {
  const full = directory(root, path);
  try {
    lstatSync(full);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  ensureLocalDirectory(root, full, label, false);
  const slots = readdirSync(full, { withFileTypes: true })
    .filter(file => !/^\.[1-9]\d*\.json\.[a-f0-9]{12}\.tmp$/.test(file.name))
    .map(file => file.isFile() && /^([1-9]\d*)\.json$/.exec(file.name));
  const ordered = slots.map(match => match ? Number(match[1]) : NaN).sort((a, b) => a - b);
  if (ordered.some((slot, index) => slot !== index + 1)) throw new ReviewError(`${label} has invalid history`);
  const slot = ordered.length;
  if (!slot) return null;
  const file = readRepositoryFile(root, `${path}.work-in-progress/${slot}.json`, label);
  const stored = JSON.parse(file.text);
  const value = working(plan, stored, { stored: true });
  if (stored.bindingHash !== plan.bindingHash) throw new ReviewError(`${label} does not match the exact current evidence pack`);
  const handoff = Object.hasOwn(stored, 'handoff') ? handoffRecord(stored.handoff, plan) : undefined;
  if (typeof stored.completing !== 'boolean' || !same(stored, entry(plan, value, stored.completing, handoff))) {
    throw new ReviewError(`${label} does not match the exact current evidence pack`);
  }
  if (handoff) {
    const first = slot === 1 ? stored : JSON.parse(readRepositoryFile(root, `${path}.work-in-progress/1.json`, label).text);
    const origin = new Map(working(plan, first, { stored: true }).decisions.map(decision => [decision.id, sha256(decision)]));
    if (first.bindingHash !== plan.bindingHash || first.completing !== false || !same(first.handoff, handoff) ||
        origin.size !== handoff.carried.length || handoff.carried.some(({ id, decision }) => origin.get(id) !== decision)) {
      throw new ReviewError(`${label} does not match its saved handoff origin`);
    }
  }
  if (stored.completing && !same(makeUiPatternEvidenceReceipt(plan, stored).decisions, unannotated(value.decisions))) {
    throw new ReviewError(`${label} has invalid complete decisions`);
  }
  return { slot, version: `${slot}:${file.sha256}`, completing: stored.completing, ...value, ...(handoff ? { handoff } : {}) };
}

// Immutable slots provide a compare-and-swap even for two local listeners.
// The final slot reserves completion; if publishing the separate receipt
// fails, only those same validated decisions may retry it.
function append(root, path, plan, latest, value, completing, handoff = latest?.handoff) {
  const full = directory(root, path);
  ensureLocalDirectory(root, dirname(full), label, true);
  try {
    mkdirSync(full, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const slot = (latest?.slot ?? 0) + 1;
  const text = JSON.stringify(entry(plan, value, completing, handoff)) + '\n';
  writeNewFile(root, `${path}.work-in-progress/${slot}.json`, text, label, { atomic: true, mode: 0o600 });
  return { version: `${slot}:${sha256(text)}`, completing, ...value, ...(handoff ? { handoff } : {}) };
}

export class EvidenceProgressConflict extends ReviewConflictError {
  constructor() {
    super('Another tab changed the saved draft.');
  }
}

function checkpointOf(latest) {
  if (!latest) return null;
  const { slot, ...checkpoint } = latest;
  return checkpoint;
}

export function readEvidenceProgress(root, path, plan) {
  return checkpointOf(read(root, path, plan));
}

// Explicit local action, separate from ordinary Save and final submission.
// The only source of a carried decision is an exact immutable working slot.
export function handoffEvidenceProgress({ predecessor, successor }) {
  const before = predecessor.plan, after = successor.plan;
  if (before.bindingHash === after.bindingHash ||
      directory(predecessor.root, predecessor.path) === directory(successor.root, successor.path)) {
    throw new ReviewError('Evidence handoff requires distinct bindings and a separate successor draft');
  }
  if (readRepositoryFile(predecessor.root, predecessor.path, 'Predecessor evidence receipt') ||
      readRepositoryFile(successor.root, successor.path, 'Successor evidence receipt')) {
    throw new ReviewError('Evidence handoff does not carry or edit submitted receipts');
  }
  const source = read(predecessor.root, predecessor.path, before);
  if (!source || source.completing || source.version !== predecessor.checkpoint) {
    throw new ReviewError('Evidence handoff requires the exact unsubmitted predecessor checkpoint');
  }
  const from = verifiedEvidenceHandoffFrame(before), to = verifiedEvidenceHandoffFrame(after);
  const beforeRows = new Map(before.rows.map(row => [row.id, row]));
  const afterRows = new Map(after.rows.map(row => [row.id, row]));
  const decisions = [], carried = [], results = [];
  for (const decision of source.decisions) {
    const { id, disposition, rationale } = decision;
    const row = afterRows.get(id);
    if (!disposition || disposition === 'not-enough-evidence' || (disposition === 'misclassified' && !rationale.trim())) {
      results.push({ id, status: disposition === 'not-enough-evidence' ? 'insufficient-proof' : 'no-complete-choice' });
      continue;
    }
    if (!row) {
      results.push({ id, status: 'no-successor-review-row' });
      continue;
    }
    if (from.ambiguous(beforeRows.get(id)) || to.ambiguous(row)) {
      results.push({ id, status: 'ambiguous-proof' });
      continue;
    }
    const one = from.row(beforeRows.get(id)), two = to.row(row);
    if (!one || !two) {
      results.push({ id, status: 'unverified-proof' });
      continue;
    }
    const changes = Object.keys(one).filter(field => one[field] !== two[field]);
    if (changes.length || row.patternId !== beforeRows.get(id).patternId) {
      results.push({ id, status: 'changed-review-basis', changes: [...changes,
        ...(row.patternId === beforeRows.get(id).patternId ? [] : ['pattern'])] });
      continue;
    }
    decisions.push(decision);
    carried.push({ id, basis: sha256(one), decision: sha256(decision) });
    results.push({ id, status: 'carried' });
  }
  if (!carried.length) return { status: 'no-matching-choices', checkpoint: null, results };
  const provenance = handoffRecord({ predecessorBinding: before.bindingHash, predecessorCheckpoint: source.version,
    successorBinding: after.bindingHash, carried }, after);
  const target = read(successor.root, successor.path, after);
  if (target) {
    if (!same(target.handoff, provenance)) throw new ReviewError('Evidence handoff will not overwrite an existing successor draft');
    return { status: 'already-staged', checkpoint: checkpointOf(target), results };
  }
  // Model recommendations and skipped hints are not a decision. A suggestion
  // annotation on an already saved owner choice is provenance, not a new vote.
  const value = working(after, { decisions, skipped: [] }, { stored: true });
  try {
    const checkpoint = append(successor.root, successor.path, after, null, value, false, provenance);
    return { status: 'staged', checkpoint, results };
  } catch (error) {
    if (error instanceof ReviewConflictError) throw new EvidenceProgressConflict();
    throw error;
  }
}

export function storeEvidenceProgress(root, path, plan, submitted, { complete = false } = {}) {
  if (submitted?.bindingHash !== plan.bindingHash) throw new ReviewError(`${label} requires the exact evidence binding`);
  const receipt = complete ? makeUiPatternEvidenceReceipt(plan, submitted) : null;
  const latest = read(root, path, plan);
  const value = working(plan, complete ? { ...submitted, skipped: submitted.skipped ?? latest?.skipped ?? [] } : submitted,
    { previous: latest?.decisions });

  if (latest?.completing) {
    if (!complete || !same(unannotated(latest.decisions), receipt.decisions)) throw new EvidenceProgressConflict();
  } else {
    if (!complete && same(value, latest ? { decisions: latest.decisions, skipped: latest.skipped } : empty)) {
      return checkpointOf(latest);
    }
    // Earlier clients can complete from an untouched stage, but may not
    // unknowingly replace a working draft saved by a newer client.
    if ((submitted.baseVersion ?? null) !== (latest?.version ?? null)) throw new EvidenceProgressConflict();
    try {
      const suggestions = complete ? new Map(value.decisions.map(row => [row.id, row.suggestion])) : null;
      const checked = complete ? { ...value, decisions: receipt.decisions.map(row => suggestions.get(row.id)
        ? { ...row, suggestion: suggestions.get(row.id) } : row) } : value;
      const saved = append(root, path, plan, latest, checked, complete);
      if (!complete) return saved;
    } catch (error) {
      if (error instanceof ReviewConflictError) throw new EvidenceProgressConflict();
      throw error;
    }
  }

  return writeUiPatternEvidenceReceipt(root, path, plan, submitted);
}
