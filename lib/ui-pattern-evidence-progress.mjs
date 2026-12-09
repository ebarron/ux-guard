import { lstatSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { ensureLocalDirectory, resolveRepositoryPath } from './config.mjs';
import { ReviewError } from './review.mjs';
import { readRepositoryFile, ReviewConflictError, writeNewFile } from './review-store.mjs';
import { sha256 } from './run-contract.mjs';
import { makeUiPatternEvidenceReceipt, writeUiPatternEvidenceReceipt } from './ui-pattern-evidence-draft.mjs';

const label = 'UI-pattern work-in-progress draft';
const choices = new Set(['', 'correct', 'misclassified', 'not-enough-evidence']);
const empty = { decisions: [], skipped: [] };
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

function working(plan, submitted) {
  const ids = new Set(plan.rows.map(({ id }) => id));
  if (!Array.isArray(submitted?.decisions) || !Array.isArray(submitted.skipped) ||
      submitted.decisions.length > ids.size || submitted.skipped.length > ids.size) {
    throw new ReviewError('Draft progress must contain decisions and skipped recommendations for current review rows');
  }
  const decisions = new Map();
  for (const { id, disposition, rationale } of submitted.decisions.map(value => value ?? {})) {
    if (!ids.has(id) || decisions.has(id) || !choices.has(disposition) ||
        typeof rationale !== 'string' || rationale.length > 2000) {
      throw new ReviewError('Draft progress contains an invalid or duplicate decision');
    }
    decisions.set(id, { id, disposition, rationale });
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

function entry(plan, value, completing) {
  return { kind: 'ui-pattern-evidence-work-in-progress', version: 1, bindingHash: plan.bindingHash,
    completing, ...value };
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
  const value = working(plan, stored);
  if (typeof stored.completing !== 'boolean' || !same(stored, entry(plan, value, stored.completing))) {
    throw new ReviewError(`${label} does not match the exact current evidence pack`);
  }
  if (stored.completing && !same(makeUiPatternEvidenceReceipt(plan, stored).decisions, value.decisions)) {
    throw new ReviewError(`${label} has invalid complete decisions`);
  }
  return { slot, version: `${slot}:${file.sha256}`, completing: stored.completing, ...value };
}

// Immutable slots provide a compare-and-swap even for two local listeners.
// The final slot reserves completion; if publishing the separate receipt
// fails, only those same validated decisions may retry it.
function append(root, path, plan, latest, value, completing) {
  const full = directory(root, path);
  ensureLocalDirectory(root, dirname(full), label, true);
  try {
    mkdirSync(full, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const slot = (latest?.slot ?? 0) + 1;
  const text = JSON.stringify(entry(plan, value, completing)) + '\n';
  writeNewFile(root, `${path}.work-in-progress/${slot}.json`, text, label, { atomic: true, mode: 0o600 });
  return { version: `${slot}:${sha256(text)}`, completing, ...value };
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

export function storeEvidenceProgress(root, path, plan, submitted, { complete = false } = {}) {
  if (submitted?.bindingHash !== plan.bindingHash) throw new ReviewError(`${label} requires the exact evidence binding`);
  const receipt = complete ? makeUiPatternEvidenceReceipt(plan, submitted) : null;
  const value = receipt ? null : working(plan, submitted);
  const latest = read(root, path, plan);

  if (latest?.completing) {
    if (!complete || !same(latest.decisions, receipt.decisions)) throw new EvidenceProgressConflict();
  } else {
    if (!complete && same(value, latest ? { decisions: latest.decisions, skipped: latest.skipped } : empty)) {
      return checkpointOf(latest);
    }
    // Earlier clients can complete from an untouched stage, but may not
    // unknowingly replace a working draft saved by a newer client.
    if ((submitted.baseVersion ?? null) !== (latest?.version ?? null)) throw new EvidenceProgressConflict();
    try {
      const saved = append(root, path, plan, latest,
        complete ? { decisions: receipt.decisions, skipped: latest?.skipped ?? [] } : value, complete);
      if (!complete) return saved;
    } catch (error) {
      if (error instanceof ReviewConflictError) throw new EvidenceProgressConflict();
      throw error;
    }
  }

  return writeUiPatternEvidenceReceipt(root, path, plan, submitted);
}
