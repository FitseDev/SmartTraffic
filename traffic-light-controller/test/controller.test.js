import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialState,
  computeGreenTime,
  reducer,
} from '../src/traffic/controller.js';

test('green time stays between configured limits', () => {
  const config = { minGreen: 8, maxGreen: 45, baseGreen: 8, secondsPerVehicle: 2.5 };

  assert.equal(computeGreenTime(0, config), 8);
  assert.equal(computeGreenTime(4, config), 18);
  assert.equal(computeGreenTime(40, config), 45);
});

test('raising the minimum green also raises the maximum when needed', () => {
  const state = createInitialState();
  const next = reducer(state, { type: 'SET_CONFIG', patch: { minGreen: 50 } });

  assert.equal(next.config.minGreen, 50);
  assert.equal(next.config.maxGreen, 50);
  assert.equal(state.config.maxGreen, 45);
});

test('lowering the maximum green also lowers the minimum when needed', () => {
  const state = createInitialState();
  const next = reducer(state, { type: 'SET_CONFIG', patch: { maxGreen: 6 } });

  assert.equal(next.config.maxGreen, 6);
  assert.equal(next.config.minGreen, 6);
});

test('the first green is lane 1 after the initial all-red clearance', () => {
  const state = {
    ...createInitialState(),
    running: true,
    sensorMode: 'manual',
  };
  const next = reducer(state, { type: 'TICK', dt: state.remaining });

  assert.equal(next.phase, 'GREEN');
  assert.equal(next.current, 0);
});

test('camera vehicle counts update lane demand without discharging it as simulated traffic', () => {
  const state = {
    ...createInitialState(),
    sensorMode: 'camera',
  };
  const measured = reducer(state, {
    type: 'SET_CAMERA_COUNTS',
    counts: { L1: 7, L2: 2, L3: 0, L4: 50 },
  });

  assert.equal(measured.lanes.L1.vehicles, 7);
  assert.equal(measured.lanes.L2.vehicles, 2);
  assert.equal(measured.lanes.L3.vehicles, 0);
  assert.equal(measured.lanes.L4.vehicles, 40);

  const ticked = reducer({ ...measured, running: true, phase: 'GREEN', current: 0 }, {
    type: 'TICK',
    dt: 0.1,
  });
  assert.equal(ticked.lanes.L1.vehicles, 7);
});

test('camera counts are ignored outside camera sensor mode', () => {
  const state = createInitialState();
  const next = reducer(state, {
    type: 'SET_CAMERA_COUNTS',
    counts: { N: 10 },
  });

  assert.equal(next, state);
});

test('switching to camera mode clears simulated demand until detections arrive', () => {
  const state = createInitialState();
  const next = reducer(state, { type: 'SET_SENSOR_MODE', mode: 'camera' });

  assert.equal(next.lanes.L1.vehicles, 0);
  assert.equal(next.lanes.L2.vehicles, 0);
  assert.equal(next.sensorMode, 'camera');
});

test('generated layout creates the requested cameras and signalized lanes', () => {
  const next = reducer(createInitialState(), {
    type: 'CONFIGURE_LAYOUT',
    cameraCount: 3,
    laneCount: 6,
  });

  assert.equal(next.cameraCount, 3);
  assert.deepEqual(next.laneDefinitions.map((lane) => lane.id), [
    'L1', 'L2', 'L3', 'L4', 'L5', 'L6',
  ]);
  assert.deepEqual(Object.keys(next.lanes), [
    'L1', 'L2', 'L3', 'L4', 'L5', 'L6',
  ]);
});

test('generated layout rejects counts outside the supported range', () => {
  assert.throws(
    () => reducer(createInitialState(), {
      type: 'CONFIGURE_LAYOUT',
      cameraCount: 0,
      laneCount: 2,
    }),
    RangeError
  );
});

test('reset keeps the configured layout', () => {
  const configured = reducer(createInitialState(), {
    type: 'CONFIGURE_LAYOUT',
    cameraCount: 2,
    laneCount: 5,
  });
  const reset = reducer(configured, { type: 'RESET' });

  assert.equal(reset.cameraCount, 2);
  assert.equal(reset.laneDefinitions.length, 5);
  assert.equal(Object.keys(reset.lanes).length, 5);
});
