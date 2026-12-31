import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCustomBenchmark, runScenario } from '../src/traffic/benchmark.js';

test('scenario simulation is deterministic per seed', () => {
  const rates = { north: 0.2, south: 0.1, east: 0.1, west: 0.1 };
  const a = runScenario(rates, true, 7, 20);
  const b = runScenario(rates, true, 7, 20);
  assert.deepEqual(a, b);
  assert.ok(a.avgWait > 0);
});

test('custom benchmark returns finite before/after metrics', () => {
  const result = computeCustomBenchmark(
    { north: 0.4, south: 0.1, east: 0.1, west: 0.1 },
    20,
    5
  );
  assert.equal(result.seeds, 5);
  assert.equal(result.fixedGreen, 20);
  for (const key of ['fixedAvgWait', 'adaptiveAvgWait', 'avgWaitChangePct', 'fixedWorstWait', 'adaptiveWorstWait']) {
    assert.ok(Number.isFinite(result[key]), `${key} should be finite`);
  }
});
