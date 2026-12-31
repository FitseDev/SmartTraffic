// Browser port of backend/simulate.py so the benchmark and what-if playground
// also work on static hosting (Vercel) without the Python backend.

import { APPROACHES, NsewController, PHASES } from './nsewController.js';

export const SCENARIOS = {
  Balanced: { north: 0.15, south: 0.15, east: 0.15, west: 0.15 },
  Skewed: { north: 0.3, south: 0.1, east: 0.08, west: 0.08 },
  'Heavy north': { north: 0.45, south: 0.12, east: 0.1, west: 0.1 },
};

export const BEST_FIXED = { Balanced: 11, Skewed: 18, 'Heavy north': 45 };

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function runScenario(rates, adaptive, seed, fixedGreen = 20, seconds = 900) {
  const rng = mulberry32(seed);
  const controller = new NsewController(adaptive, fixedGreen);
  const approaches = Object.keys(rates);
  const queue = Object.fromEntries(approaches.map((a) => [a, []]));
  const credit = Object.fromEntries(approaches.map((a) => [a, 0]));
  const waits = [];

  for (let t = 0; t < seconds; t += 1) {
    for (const a of approaches) {
      if (rng() < rates[a]) queue[a].push(t);
    }
    const queues = Object.fromEntries(approaches.map((a) => [a, queue[a].length]));
    controller.tick(1, queues);
    for (const a of approaches) {
      const green =
        controller.state === 'GREEN' &&
        PHASES[controller.phase].includes(a) &&
        controller.elapsed >= 2;
      credit[a] = green ? credit[a] + 1 : 0;
      while (credit[a] >= 1 && queue[a].length) {
        waits.push(t - queue[a].shift());
        credit[a] -= 1;
      }
      credit[a] = Math.min(credit[a], 1);
    }
  }
  for (const a of approaches) {
    for (const t of queue[a]) waits.push(seconds - t);
  }
  const total = waits.reduce((sum, w) => sum + w, 0);
  return {
    avgWait: total / waits.length,
    worstWait: waits.reduce((max, w) => (w > max ? w : max), 0),
  };
}

function summarize(fixedRuns, adaptiveRuns, fixedGreen, seeds) {
  const mean = (rows, key) => rows.reduce((sum, row) => sum + row[key], 0) / rows.length;
  const fixedAvg = mean(fixedRuns, 'avgWait');
  const adaptiveAvg = mean(adaptiveRuns, 'avgWait');
  return {
    fixedGreen,
    seeds,
    fixedAvgWait: Number(fixedAvg.toFixed(1)),
    adaptiveAvgWait: Number(adaptiveAvg.toFixed(1)),
    avgWaitChangePct: Number(((adaptiveAvg / fixedAvg - 1) * 100).toFixed(1)),
    fixedWorstWait: Number(mean(fixedRuns, 'worstWait').toFixed(1)),
    adaptiveWorstWait: Number(mean(adaptiveRuns, 'worstWait').toFixed(1)),
  };
}

export function computeCustomBenchmark(rates, fixedGreen = 20, seeds = 15) {
  const safeRates = {};
  for (const a of APPROACHES) {
    const value = Number(rates?.[a] ?? 0.15);
    safeRates[a] = Math.max(0.01, Math.min(0.8, Number.isFinite(value) ? value : 0.15));
  }
  const safeFixed = Math.max(8, Math.min(45, Number(fixedGreen) || 20));
  const safeSeeds = Math.max(5, Math.min(30, Math.round(Number(seeds) || 15)));

  const fixedRuns = [];
  const adaptiveRuns = [];
  for (let seed = 0; seed < safeSeeds; seed += 1) {
    fixedRuns.push(runScenario(safeRates, false, seed, safeFixed));
    adaptiveRuns.push(runScenario(safeRates, true, seed, safeFixed));
  }
  return { rates: safeRates, ...summarize(fixedRuns, adaptiveRuns, safeFixed, safeSeeds) };
}
