// ---------------------------------------------------------------------------
// Lane definitions (clockwise order around the junction)
// ---------------------------------------------------------------------------
export const LANES = [
  { id: 'N', label: 'North' },
  { id: 'E', label: 'East' },
  { id: 'S', label: 'South' },
  { id: 'W', label: 'West' },
];

export const DEFAULT_CAMERA_COUNT = 4;
export const DEFAULT_LANE_COUNT = 4;
export const MAX_CAMERA_COUNT = 16;
export const MAX_LANE_COUNT = 16;

function createLaneDefinitions(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: `L${index + 1}`,
    label: `Lane ${index + 1}`,
  }));
}

export const DEFAULT_CONFIG = {
  minGreen: 8,            // s — never shorter than this
  maxGreen: 45,           // s — never longer than this
  baseGreen: 8,           // s — fixed overhead (start-up lost time)
  secondsPerVehicle: 2.5, // s — added per queued vehicle
  yellow: 3,              // s — clearance interval
  allRed: 2,              // s — safety gap between phases
  saturationFlow: 1.5,    // veh/s discharged during green
  arrivalRate: 0.5,       // veh/s per lane (simulated detector)
  tickMs: 100,            // simulation resolution
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ---------------------------------------------------------------------------
// THE ADAPTIVE ALGORITHM
// green = clamp(base + vehicles * perVehicle, min, max)
// ---------------------------------------------------------------------------
export function computeGreenTime(vehicles, cfg) {
  const raw = cfg.baseGreen + vehicles * cfg.secondsPerVehicle;
  return Math.round(clamp(raw, cfg.minGreen, cfg.maxGreen));
}

function makeLanes(laneDefinitions, initial = 3) {
  const out = {};
  for (const l of laneDefinitions) {
    out[l.id] = { vehicles: initial, greenTime: 0, served: 0 };
  }
  return out;
}

export function createInitialState(config = DEFAULT_CONFIG) {
  const laneDefinitions = createLaneDefinitions(DEFAULT_LANE_COUNT);
  return {
    running: false,
    sensorMode: 'auto', // auto = simulated traffic, camera = local vision, manual = operator input
    config,
    cameraCount: DEFAULT_CAMERA_COUNT,
    laneDefinitions,
    lanes: makeLanes(laneDefinitions),
    current: -1,        // no lane owns a phase until the first green
    phase: 'ALL_RED',
    remaining: 2,
    phaseDuration: 2,
    pendingPriority: null, // lane index requested by an emergency vehicle
    cycle: 0,
  };
}

// ---------------------------------------------------------------------------
// Phase sequencing
// ---------------------------------------------------------------------------
function pickNextLane(lanes, laneDefinitions, current, priority) {
  const n = laneDefinitions.length;

  // 1) Emergency pre-emption wins
  if (priority != null && priority !== current) return priority;

  // 2) Next lane clockwise that actually has demand
  const searchCount = current < 0 ? n : n - 1;
  for (let k = 1; k <= searchCount; k++) {
    const idx = (current + k + n) % n;
    if (lanes[laneDefinitions[idx].id].vehicles >= 1) return idx;
  }

  // 3) Nobody is waiting -> plain round-robin
  return current < 0 ? 0 : (current + 1) % n;
}

function tick(state, dt) {
  const cfg = state.config;
  const { laneDefinitions } = state;

  // ---- 1. Update per-lane vehicle counts (the "detectors") ----
  const lanes = {};
  for (let i = 0; i < laneDefinitions.length; i++) {
    const id = laneDefinitions[i].id;
    const lane = state.lanes[id];
    let { vehicles, served } = lane;

    // Simulated arrivals (Bernoulli approximation of a Poisson process)
    if (state.sensorMode === 'auto' && Math.random() < cfg.arrivalRate * dt) {
      vehicles += 1;
    }

    // Discharge while this lane holds the green
    if (
      state.sensorMode !== 'camera' &&
      i === state.current &&
      state.phase === 'GREEN' &&
      vehicles > 0
    ) {
      const leave = Math.min(vehicles, cfg.saturationFlow * dt);
      vehicles -= leave;
      served += leave;
    }

    lanes[id] = { ...lane, vehicles, served };
  }

  // ---- 2. Countdown & phase transitions ----
  let remaining = state.remaining - dt;
  let phase = state.phase;
  let current = state.current;
  let pendingPriority = state.pendingPriority;
  let cycle = state.cycle;
  let phaseDuration = state.phaseDuration;

  if (remaining <= 0) {
    if (phase === 'GREEN') {
      phase = 'YELLOW';
      remaining = phaseDuration = cfg.yellow;
    } else if (phase === 'YELLOW') {
      phase = 'ALL_RED';
      remaining = phaseDuration = cfg.allRed;
    } else {
      // ALL_RED -> GREEN for the next chosen lane
      const nextIdx = pickNextLane(lanes, laneDefinitions, current, pendingPriority);
      if (
        pendingPriority != null &&
        (pendingPriority === current || pendingPriority === nextIdx)
      ) {
        pendingPriority = null;
      }

      current = nextIdx;
      phase = 'GREEN';
      const id = laneDefinitions[current].id;
      const green = computeGreenTime(Math.ceil(lanes[id].vehicles), cfg);
      lanes[id] = { ...lanes[id], greenTime: green };
      remaining = phaseDuration = green;
      cycle += 1;
    }
  }

  return {
    ...state,
    lanes,
    phase,
    current,
    remaining: Math.max(0, remaining),
    phaseDuration,
    pendingPriority,
    cycle,
  };
}

// ---------------------------------------------------------------------------
// Reducer
// ---------------------------------------------------------------------------
export function reducer(state, action) {
  switch (action.type) {
    case 'CONFIGURE_LAYOUT': {
      const { cameraCount, laneCount } = action;
      if (
        !Number.isInteger(cameraCount) ||
        cameraCount < 1 ||
        cameraCount > MAX_CAMERA_COUNT ||
        !Number.isInteger(laneCount) ||
        laneCount < 1 ||
        laneCount > MAX_LANE_COUNT
      ) {
        throw new RangeError(
          `Camera count must be 1-${MAX_CAMERA_COUNT} and lane count must be 1-${MAX_LANE_COUNT}.`
        );
      }
      const laneDefinitions = createLaneDefinitions(laneCount);
      return {
        ...createInitialState(state.config),
        cameraCount,
        laneDefinitions,
        lanes: makeLanes(laneDefinitions),
      };
    }

    case 'TICK':
      if (!state.running) return state;
      return tick(state, action.dt);

    case 'TOGGLE_RUNNING':
      return { ...state, running: !state.running };

    case 'RESET':
      return {
        ...createInitialState(state.config),
        sensorMode: state.sensorMode,
        cameraCount: state.cameraCount,
        laneDefinitions: state.laneDefinitions,
        lanes: makeLanes(state.laneDefinitions),
      };

    case 'SET_SENSOR_MODE': {
      if (state.sensorMode === action.mode) return state;
      if (action.mode !== 'camera') return { ...state, sensorMode: action.mode };
      const lanes = Object.fromEntries(
        state.laneDefinitions.map((lane) => [
          lane.id,
          { ...state.lanes[lane.id], vehicles: 0 },
        ])
      );
      return { ...state, sensorMode: action.mode, lanes };
    }

    case 'SET_VEHICLES': {
      const lane = state.lanes[action.laneId];
      return {
        ...state,
        lanes: {
          ...state.lanes,
          [action.laneId]: {
            ...lane,
            vehicles: clamp(action.value, 0, 40),
          },
        },
      };
    }

    case 'SET_CAMERA_COUNTS': {
      if (state.sensorMode !== 'camera') return state;
      const lanes = { ...state.lanes };
      for (const lane of state.laneDefinitions) {
        const count = action.counts[lane.id];
        if (Number.isFinite(count)) {
          lanes[lane.id] = {
            ...lanes[lane.id],
            vehicles: clamp(Math.round(count), 0, 40),
          };
        }
      }
      return { ...state, lanes };
    }

    case 'SET_CONFIG': {
      const config = { ...state.config, ...action.patch };
      if ('minGreen' in action.patch && !('maxGreen' in action.patch)) {
        config.maxGreen = Math.max(config.maxGreen, config.minGreen);
      } else if ('maxGreen' in action.patch && !('minGreen' in action.patch)) {
        config.minGreen = Math.min(config.minGreen, config.maxGreen);
      } else if (config.minGreen > config.maxGreen) {
        config.minGreen = config.maxGreen;
      }
      return { ...state, config };
    }

    case 'EMERGENCY': {
      const idx = state.laneDefinitions.findIndex((l) => l.id === action.laneId);
      if (idx < 0) return state;
      // Already green on that lane -> nothing to do
      if (idx === state.current && state.phase === 'GREEN') return state;

      // Pre-emption truncates the running green to clear the junction safely
      const remaining =
        state.phase === 'GREEN'
          ? Math.min(state.remaining, 1.5)
          : state.remaining;

      return { ...state, pendingPriority: idx, remaining };
    }

    default:
      return state;
  }
}