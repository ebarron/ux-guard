import { performance } from 'node:perf_hooks';

// Only report fixed phase names and elapsed milliseconds. No paths, results,
// request identifiers or destinations are part of the timing data.
export function reviewTiming() {
  const start = performance.now();
  const phases = [];
  return {
    span(name, operation) {
      const before = performance.now();
      try {
        return operation();
      } finally {
        phases.push([name, performance.now() - before]);
      }
    },
    header() {
      return [...phases, ['total', performance.now() - start]]
        .map(([name, ms]) => `${name};dur=${ms.toFixed(2)}`).join(', ');
    },
    summary() {
      return [...phases, ['total', performance.now() - start]]
        .map(([name, ms]) => `${name} ${Math.round(ms)} ms`).join(' · ');
    },
  };
}
