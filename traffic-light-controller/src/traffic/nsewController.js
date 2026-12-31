// JavaScript port of ZipSmart's pressure-aware NS/EW adaptive controller (controller.py).
// Keeps the exact same heuristic, caps, gap-out rule, and explainable decision telemetry
// so Browser Vision runs completely offline with identical UI telemetry.

export const MIN_GREEN = 8.0;
export const MAX_GREEN = 45.0;
export const YELLOW = 3.0;
export const ALL_RED = 2.0;
export const FIXED_GREEN = 20.0;
export const CAPACITY = 30;

export const PHASES = {
  NS: ['north', 'south'],
  EW: ['east', 'west'],
};

export const APPROACHES = ['north', 'south', 'east', 'west'];

export function otherPhase(phase) {
  return phase === 'NS' ? 'EW' : 'NS';
}

function toCount(value) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, num) : 0;
}

export class NsewController {
  constructor(adaptive = true, fixedGreen = FIXED_GREEN) {
    this.adaptive = Boolean(adaptive);
    this.fixedGreen = Number.isFinite(Number(fixedGreen)) ? Number(fixedGreen) : FIXED_GREEN;
    this.phase = 'NS';
    this.state = 'GREEN';
    this.elapsed = 0.0;
    this.target = this.adaptive ? MIN_GREEN : this.fixedGreen;
    this.waitAge = { north: 0, south: 0, east: 0, west: 0 };
    this.pendingPriority = null;
    this.lastReason = 'Initial North-South phase';
    this.lastPressure = { NS: 0, EW: 0 };
  }

  triggerEmergency(phase) {
    const targetPhase = String(phase || '').toUpperCase();
    if (!PHASES[targetPhase]) return false;
    if (this.phase === targetPhase && this.state === 'GREEN') {
      this.target = Math.max(this.target, Math.min(MAX_GREEN, this.elapsed + MIN_GREEN));
      this.pendingPriority = null;
      this.lastReason = `Emergency priority holding ${targetPhase} green`;
      return true;
    }
    this.pendingPriority = targetPhase;
    if (this.state === 'GREEN') {
      this.target = Math.min(this.target, this.elapsed + 1.5);
    }
    this.lastReason = `Emergency pre-emption requested for ${targetPhase}`;
    return true;
  }

  phasePressure(phase, queues) {
    const approaches = PHASES[phase];
    const counts = approaches.map((a) => toCount(queues?.[a]));
    const total = counts.reduce((sum, n) => sum + n, 0);
    const largest = counts.length ? Math.max(...counts) : 0;
    const oldestWait = approaches.length
      ? Math.max(...approaches.map((a) => this.waitAge[a] || 0))
      : 0;
    return total + 0.35 * largest + 0.025 * Math.min(oldestWait, 60);
  }

  greenTime(queues, phase = this.phase) {
    const approaches = PHASES[phase];
    const counts = approaches.map((a) => toCount(queues?.[a]));
    const total = counts.reduce((sum, n) => sum + n, 0);
    const largest = counts.length ? Math.max(...counts) : 0;
    const oldestWait = approaches.length
      ? Math.max(...approaches.map((a) => this.waitAge[a] || 0))
      : 0;

    let duration = MIN_GREEN + 1.8 * total + 0.7 * largest;
    duration += 0.12 * Math.min(oldestWait, 60);
    return Math.max(MIN_GREEN, Math.min(MAX_GREEN, duration));
  }

  _go(state, reason) {
    this.state = state;
    this.elapsed = 0.0;
    if (reason) this.lastReason = reason;
  }

  tick(dt, queues) {
    const step = Math.max(0, Number(dt) || 0);
    const cameraOk = queues !== null && queues !== undefined;
    const q = queues || {};

    for (const approach of APPROACHES) {
      if (toCount(q[approach]) > 0) {
        this.waitAge[approach] += step;
      } else {
        this.waitAge[approach] = 0;
      }
    }

    this.lastPressure = {
      NS: Number(this.phasePressure('NS', q).toFixed(2)),
      EW: Number(this.phasePressure('EW', q).toFixed(2)),
    };
    this.elapsed += step;

    if (this.state === 'GREEN') {
      if (this.pendingPriority && this.pendingPriority !== this.phase) {
        if (this.elapsed >= this.target) {
          this._go('YELLOW', `Emergency clearance for ${this.pendingPriority}`);
        }
        return;
      }
      if (!this.adaptive || !cameraOk) {
        if (this.elapsed >= this.fixedGreen) {
          this._go('YELLOW', 'Fixed-time green completed');
        }
        return;
      }

      const active = PHASES[this.phase];
      const opposing = PHASES[otherPhase(this.phase)];
      const mine = active.reduce((sum, a) => sum + toCount(q[a]), 0);
      const theirs = opposing.reduce((sum, a) => sum + toCount(q[a]), 0);

      const previousTarget = this.target;
      const demandTarget = this.greenTime(q, this.phase);
      this.target = Math.min(MAX_GREEN, Math.max(this.target, demandTarget));
      if (this.target > previousTarget + 0.5) {
        this.lastReason = 'Green extended because queue pressure increased';
      }

      if (theirs > 0) {
        if (this.elapsed >= MAX_GREEN) {
          this._go('YELLOW', 'Maximum-green fairness limit reached');
        } else if (this.elapsed >= MIN_GREEN && mine <= 0) {
          this._go('YELLOW', 'Gap-out: active approaches are clear');
        } else if (this.elapsed >= this.target) {
          this._go('YELLOW', 'Adaptive green target reached');
        }
      }
    } else if (this.state === 'YELLOW' && this.elapsed >= YELLOW) {
      this._go('ALL_RED', 'Yellow clearance completed');
    } else if (this.state === 'ALL_RED' && this.elapsed >= ALL_RED) {
      if (this.pendingPriority && PHASES[this.pendingPriority]) {
        this.phase = this.pendingPriority;
        this.pendingPriority = null;
        this.target = Math.max(
          MIN_GREEN + 4.0,
          this.adaptive && cameraOk ? this.greenTime(q, this.phase) : this.fixedGreen
        );
        this._go('GREEN', `Emergency priority granted to ${this.phase}`);
      } else {
        this.phase = otherPhase(this.phase);
        this.target =
          this.adaptive && cameraOk ? this.greenTime(q, this.phase) : this.fixedGreen;
        this._go('GREEN', `Granted green to ${this.phase}`);
      }
    }
  }

  snapshot(queues, twin = null) {
    const q = queues || {};
    const target =
      this.state === 'GREEN'
        ? this.target
        : this.state === 'YELLOW'
          ? YELLOW
          : ALL_RED;
    const remaining = Math.max(0, target - this.elapsed);
    const out = {
      phase: this.phase,
      state: this.state,
      elapsed: Number(this.elapsed.toFixed(2)),
      target: Number(target.toFixed(2)),
      remaining: Number(remaining.toFixed(2)),
      decision: this.lastReason,
      pendingPriority: this.pendingPriority,
      phase_pressure: { ...this.lastPressure },
      wait_age: {
        north: Number(this.waitAge.north.toFixed(1)),
        south: Number(this.waitAge.south.toFixed(1)),
        east: Number(this.waitAge.east.toFixed(1)),
        west: Number(this.waitAge.west.toFixed(1)),
      },
      queues: {
        north: Math.round(toCount(q.north)),
        south: Math.round(toCount(q.south)),
        east: Math.round(toCount(q.east)),
        west: Math.round(toCount(q.west)),
      },
      capacity: CAPACITY,
    };
    if (twin) out.twin = twin;
    return out;
  }
}

export class NsewTwinRunner {
  constructor() {
    this.adaptive = new NsewController(true);
    this.fixed = new NsewController(false);
    this.adaptiveSwitches = 0;
    this.fixedSwitches = 0;
    this._lastAdaptivePhase = this.adaptive.phase;
    this._lastFixedPhase = this.fixed.phase;
    this.adaptiveGreen = { NS: 0, EW: 0 };
    this.fixedGreen = { NS: 0, EW: 0 };
  }

  reset() {
    this.adaptive = new NsewController(true);
    this.fixed = new NsewController(false);
    this.adaptiveSwitches = 0;
    this.fixedSwitches = 0;
    this._lastAdaptivePhase = this.adaptive.phase;
    this._lastFixedPhase = this.fixed.phase;
    this.adaptiveGreen = { NS: 0, EW: 0 };
    this.fixedGreen = { NS: 0, EW: 0 };
  }

  tick(dt, queues) {
    this.adaptive.tick(dt, queues);
    this.fixed.tick(dt, queues);
    if (this.adaptive.phase !== this._lastAdaptivePhase) {
      this.adaptiveSwitches += 1;
      this._lastAdaptivePhase = this.adaptive.phase;
    }
    if (this.fixed.phase !== this._lastFixedPhase) {
      this.fixedSwitches += 1;
      this._lastFixedPhase = this.fixed.phase;
    }
    if (this.adaptive.state === 'GREEN') {
      this.adaptiveGreen[this.adaptive.phase] += dt;
    }
    if (this.fixed.state === 'GREEN') {
      this.fixedGreen[this.fixed.phase] += dt;
    }
  }

  snapshot(queues) {
    const fixedTarget =
      this.fixed.state === 'GREEN'
        ? this.fixed.target
        : this.fixed.state === 'YELLOW'
          ? YELLOW
          : ALL_RED;
    const twin = {
      fixedPhase: this.fixed.phase,
      fixedState: this.fixed.state,
      fixedElapsed: Number(this.fixed.elapsed.toFixed(1)),
      fixedTarget: Number(fixedTarget.toFixed(1)),
      fixedRemaining: Number(Math.max(0, fixedTarget - this.fixed.elapsed).toFixed(1)),
      fixedReason: this.fixed.lastReason,
      diverged:
        this.fixed.phase !== this.adaptive.phase ||
        this.fixed.state !== this.adaptive.state,
      adaptiveSwitches: this.adaptiveSwitches,
      fixedSwitches: this.fixedSwitches,
      adaptiveGreenNs: Number(this.adaptiveGreen.NS.toFixed(1)),
      adaptiveGreenEw: Number(this.adaptiveGreen.EW.toFixed(1)),
      fixedGreenNs: Number(this.fixedGreen.NS.toFixed(1)),
      fixedGreenEw: Number(this.fixedGreen.EW.toFixed(1)),
    };
    return this.adaptive.snapshot(queues, twin);
  }
}
