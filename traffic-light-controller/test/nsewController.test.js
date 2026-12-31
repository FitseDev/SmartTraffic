import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_RED,
  FIXED_GREEN,
  MAX_GREEN,
  MIN_GREEN,
  NsewController,
  NsewTwinRunner,
  YELLOW,
} from '../src/traffic/nsewController.js';

test('NS/EW controller gaps out after minimum green when active approaches clear', () => {
  const ctl = new NsewController(true);
  ctl.tick(MIN_GREEN, { north: 0, south: 0, east: 4, west: 2 });

  assert.equal(ctl.state, 'YELLOW');
  assert.match(ctl.lastReason, /Gap-out/i);
});

test('NS/EW controller enforces maximum green fairness cap when opposing side waits', () => {
  const ctl = new NsewController(true);
  ctl.tick(MAX_GREEN, { north: 20, south: 20, east: 3, west: 0 });

  assert.equal(ctl.state, 'YELLOW');
  assert.match(ctl.lastReason, /fairness limit/i);
});

test('NS/EW controller cycles yellow -> all-red -> opposing green phase', () => {
  const ctl = new NsewController(true);
  ctl.tick(MIN_GREEN, { north: 0, south: 0, east: 3, west: 1 });
  assert.equal(ctl.state, 'YELLOW');

  ctl.tick(YELLOW, { north: 0, south: 0, east: 3, west: 1 });
  assert.equal(ctl.state, 'ALL_RED');

  ctl.tick(ALL_RED, { north: 0, south: 0, east: 3, west: 1 });
  assert.equal(ctl.state, 'GREEN');
  assert.equal(ctl.phase, 'EW');
  assert.ok(ctl.target > MIN_GREEN);
});

test('NS/EW twin runner diverges between adaptive gap-out and fixed-time green', () => {
  const twin = new NsewTwinRunner();
  twin.tick(MIN_GREEN, { north: 0, south: 0, east: 5, west: 2 });
  const snap = twin.snapshot({ north: 0, south: 0, east: 5, west: 2 });

  assert.equal(snap.state, 'YELLOW');
  assert.equal(snap.twin.fixedState, 'GREEN');
  assert.equal(snap.twin.fixedTarget, FIXED_GREEN);
  assert.equal(snap.twin.diverged, true);
});

test('NS/EW controller supports safe emergency pre-emption to opposing phase', () => {
  const ctl = new NsewController(true);
  assert.equal(ctl.triggerEmergency('EW'), true);
  assert.equal(ctl.pendingPriority, 'EW');
  ctl.tick(1.6, { north: 10, south: 10, east: 1, west: 0 });
  assert.equal(ctl.state, 'YELLOW');
  ctl.tick(YELLOW, { north: 10, south: 10, east: 1, west: 0 });
  assert.equal(ctl.state, 'ALL_RED');
  ctl.tick(ALL_RED, { north: 10, south: 10, east: 1, west: 0 });
  assert.equal(ctl.phase, 'EW');
  assert.equal(ctl.state, 'GREEN');
  assert.equal(ctl.pendingPriority, null);
  assert.match(ctl.lastReason, /Emergency priority granted/i);
});
