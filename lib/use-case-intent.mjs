import { ConfigError } from './yaml.mjs';

const JOURNEY_FIELDS = ['title', 'steps', 'success'];

// Drafts may be partial; an approved/catalogued journey must be complete.
export function normalizeNarrativeJourneys(value, path) {
  return list(value, path).map((journey, index) => {
    const at = `${path}[${index}]`;
    if (!journey || typeof journey !== 'object' || Array.isArray(journey)) {
      throw new ConfigError(`${at} must be an object`);
    }
    for (const key of Object.keys(journey)) {
      if (!JOURNEY_FIELDS.includes(key)) {
        throw new ConfigError(`${at}.${key} is not a recognized field`);
      }
    }
    return {
      title: line(journey.title === undefined ? '' : journey.title, `${at}.title`),
      steps: journey.steps === undefined
        ? []
        : list(journey.steps, `${at}.steps`).map((step, index) => line(step, `${at}.steps[${index}]`)),
      success: line(journey.success === undefined ? '' : journey.success, `${at}.success`),
    };
  });
}

export function completeNarrativeJourneys(value) {
  return Array.isArray(value) && value.length > 0 && value.every((journey) =>
    hasText(journey?.title) &&
    hasText(journey?.success) &&
    Array.isArray(journey?.steps) && journey.steps.length > 0 &&
    journey.steps.every(hasText),
  );
}

function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function list(value, path) {
  if (!Array.isArray(value) || value.length > 100) {
    throw new ConfigError(`${path} must be a list of at most 100 entries`);
  }
  return value;
}

function line(value, path) {
  if (typeof value !== 'string' || value.length > 4000 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new ConfigError(`${path} must be a single line of up to 4000 characters`);
  }
  return value.trim();
}
