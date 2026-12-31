import React from 'react';
import QueueTimelineChart from './QueueTimelineChart';

const APPROACHES = ['north', 'south', 'east', 'west'];

export default function TelemetryPanel({
  signal,
  cameraLost = false,
  subtitle = '',
  extraStats = null,
  history = [],
  logEntries = [],
  source = 'session',
  onEmergency = null,
}) {
  if (!signal) {
    return (
      <div className="controls">
        <div className="card telemetry-empty">
          <h2>Controller telemetry</h2>
          <p className="muted-copy">Waiting for simulation or camera telemetry…</p>
        </div>
      </div>
    );
  }

  const queues = signal.queues || {};
  const waitAge = signal.wait_age || {};
  const waits = signal.waits || {};
  const pressure = signal.phase_pressure || { NS: 0, EW: 0 };
  const twin = signal.twin || null;
  const nsPressure = Number(pressure.NS ?? 0);
  const ewPressure = Number(pressure.EW ?? 0);
  const maxPressure = Math.max(4, nsPressure, ewPressure);
  const maxQueue = Math.max(5, ...APPROACHES.map((a) => Number(queues[a] ?? 0)));
  const oldestWait = Math.max(0, ...APPROACHES.map((a) => Number(waitAge[a] ?? waits[a] ?? 0)));
  const phase = signal.phase || 'NS';
  const state = signal.state || 'GREEN';
  const remaining = Number(signal.remaining ?? 0);
  const elapsed = Number(signal.elapsed ?? 0);
  const target = Number(signal.target ?? 0);

  return (
    <div className="controls telemetry-stack">
      {cameraLost && (
        <div className="card alert-banner" role="alert">
          <strong>CAMERA LOST · FIXED-TIME</strong>
          <span>No live frame detected. Running fixed-time fallback timing.</span>
        </div>
      )}

      <div className="card signal-summary-card">
        <div className="signal-summary-top">
          <span className={`signal-badge state-${state.toLowerCase()}`}>
            {state.replace('_', ' ')}
          </span>
          <strong className="signal-phase-code">{phase}</strong>
        </div>
        <div className="signal-summary-time">
          <span>{remaining.toFixed(1)}s remaining</span>
          <small>elapsed {elapsed.toFixed(1)}s / target {target.toFixed(1)}s</small>
        </div>
        {subtitle && <p className="telemetry-subtitle">{subtitle}</p>}
      </div>

      {signal.decision && (
        <div className="card">
          <h2>Why this decision?</h2>
          <p className="decision-copy">{signal.decision}</p>
        </div>
      )}

      {onEmergency && (
        <div className="card emergency-card">
          <h2>Emergency priority</h2>
          <div className="btn-row">
            <button
              type="button"
              className={`btn danger ${signal.pendingPriority === 'NS' ? 'pending' : ''}`}
              onClick={() => onEmergency('NS')}
            >
              Pre-empt NS
            </button>
            <button
              type="button"
              className={`btn danger ${signal.pendingPriority === 'EW' ? 'pending' : ''}`}
              onClick={() => onEmergency('EW')}
            >
              Pre-empt EW
            </button>
          </div>
          {signal.pendingPriority && (
            <small className="muted-copy">
              Clearing safely for {signal.pendingPriority} emergency vehicle…
            </small>
          )}
        </div>
      )}

      {twin && (
        <div className={`card twin-card ${twin.diverged ? 'twin-diverged' : ''}`}>
          <div className="twin-head">
            <h2>Adaptive vs fixed twin</h2>
            <span className={`twin-pill ${twin.diverged ? 'diff' : 'same'}`}>
              {twin.diverged ? 'DIVERGED' : 'ALIGNED'}
            </span>
          </div>
          <div className="twin-grid">
            <div>
              <small>Adaptive</small>
              <strong>{phase} · {state.replace('_', ' ')}</strong>
              <span>{twin.adaptiveSwitches} switches · NS {twin.adaptiveGreenNs}s / EW {twin.adaptiveGreenEw}s</span>
            </div>
            <div>
              <small>Fixed 20s</small>
              <strong>{twin.fixedPhase} · {twin.fixedState.replace('_', ' ')}</strong>
              <span>{twin.fixedSwitches} switches · NS {twin.fixedGreenNs}s / EW {twin.fixedGreenEw}s</span>
            </div>
          </div>
        </div>
      )}

      <div className="card">
        <h2>Phase pressure</h2>
        <div className="pressure-row">
          <div className="pressure-label">
            <span>NS (North + South)</span>
            <strong>{nsPressure.toFixed(1)}</strong>
          </div>
          <div className="lane-tracker-meter">
            <span
              className={phase === 'NS' ? 'meter-active' : ''}
              style={{ width: `${Math.min(100, (nsPressure / maxPressure) * 100)}%` }}
            />
          </div>
        </div>
        <div className="pressure-row">
          <div className="pressure-label">
            <span>EW (East + West)</span>
            <strong>{ewPressure.toFixed(1)}</strong>
          </div>
          <div className="lane-tracker-meter">
            <span
              className={phase === 'EW' ? 'meter-active' : ''}
              style={{ width: `${Math.min(100, (ewPressure / maxPressure) * 100)}%` }}
            />
          </div>
        </div>
      </div>

      <QueueTimelineChart history={history} logEntries={logEntries} source={source} />

      <div className="card">
        <h2>Approach queues</h2>
        <div className="telemetry-queues">
          {APPROACHES.map((approach) => {
            const count = Math.round(Number(queues[approach] ?? 0));
            const wait = Number(waits[approach] ?? waitAge[approach] ?? 0);
            return (
              <div key={approach} className="pressure-row">
                <div className="pressure-label">
                  <span>{approach.toUpperCase()}</span>
                  <strong>
                    {count} veh{wait > 0 ? ` · ${wait.toFixed(0)}s` : ''}
                  </strong>
                </div>
                <div className="lane-tracker-meter">
                  <span style={{ width: `${Math.min(100, (count / maxQueue) * 100)}%` }} />
                </div>
              </div>
            );
          })}
        </div>
        <p className="telemetry-footnote">
          Longest queued approach: {oldestWait.toFixed(1)}s (approach-level estimate).
        </p>
      </div>

      {extraStats && (
        <div className="card">
          <h2>Source details</h2>
          <div className="extra-stats">{extraStats}</div>
        </div>
      )}
    </div>
  );
}
