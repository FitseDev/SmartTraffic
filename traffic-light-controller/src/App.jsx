import React, { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import {
  MAX_CAMERA_COUNT,
  MAX_LANE_COUNT,
  computeGreenTime,
  createInitialState,
  reducer,
} from './traffic/controller';
import { NsewTwinRunner } from './traffic/nsewController';
import Intersection from './components/Intersection';
import ControlPanel from './components/ControlPanel';
import LaneCameraGrid from './components/LaneCameraGrid';
import CameraDetector from './components/CameraDetector';
import BlenderDemoView from './components/BlenderDemoView';
import YoloStreamView from './components/YoloStreamView';
import TelemetryPanel from './components/TelemetryPanel';
import BenchmarkPanel from './components/BenchmarkPanel';
import { apiUrl } from './lib/api';
import './App.css';

const MODES = [
  { id: 'simulation', label: 'Simulation' },
  { id: 'blender', label: 'Blender 3D' },
  { id: 'video', label: 'Uploaded Video' },
  { id: 'live', label: 'Live Camera' },
  { id: 'vision', label: 'Browser Vision' },
];

const MAX_HISTORY = 90;
const MAX_LOG = 300;
const RENDER_BACKEND_URL = 'https://smarttraffic-5fe5.onrender.com';

function makeHistoryPoint(t, signal) {
  const queues = signal?.queues || {};
  const totalQueued = ['north', 'south', 'east', 'west'].reduce(
    (sum, a) => sum + Math.round(Number(queues[a] ?? 0)),
    0
  );
  return {
    t: Number(Number(t || 0).toFixed(1)),
    phase: signal?.phase || 'NS',
    state: signal?.state || 'GREEN',
    totalQueued,
    nsPressure: Number(signal?.phase_pressure?.NS ?? 0),
    ewPressure: Number(signal?.phase_pressure?.EW ?? 0),
    decision: signal?.decision || '',
  };
}

function SetupDialog({
  initialCameraCount,
  initialLaneCount,
  onConfigure,
  onClose,
}) {
  const [cameraCount, setCameraCount] = useState(initialCameraCount);
  const [laneCount, setLaneCount] = useState(initialLaneCount);

  const submit = (event) => {
    event.preventDefault();
    onConfigure(cameraCount, laneCount);
    onClose();
  };

  return (
    <div className="setup-overlay" onMouseDown={onClose}>
      <form
        className="setup-card"
        onSubmit={submit}
        role="dialog"
        aria-modal="true"
        aria-labelledby="setup-title"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose();
        }}
      >
        <button
          className="setup-close"
          type="button"
          aria-label="Close setup"
          onClick={onClose}
        >
          ×
        </button>
        <span className="setup-eyebrow">INTERSECTION SETUP</span>
        <h2 id="setup-title">Configure your traffic view</h2>
        <p>Choose how many cameras and signalized lanes to show.</p>
        <div className="setup-fields">
          <label>
            <span>Number of cameras</span>
            <input
              type="number"
              min="1"
              max={MAX_CAMERA_COUNT}
              step="1"
              required
              autoFocus
              value={cameraCount}
              onChange={(event) => setCameraCount(Number(event.target.value))}
            />
            <small>1–{MAX_CAMERA_COUNT} cameras</small>
          </label>
          <label>
            <span>Number of lanes</span>
            <input
              type="number"
              min="1"
              max={MAX_LANE_COUNT}
              step="1"
              required
              value={laneCount}
              onChange={(event) => setLaneCount(Number(event.target.value))}
            />
            <small>1–{MAX_LANE_COUNT} signalized approaches</small>
          </label>
        </div>
        <button className="btn primary setup-submit" type="submit">
          Apply setup
        </button>
      </form>
    </div>
  );
}

export default function App() {
  const [state, dispatch] = useReducer(reducer, undefined, () =>
    createInitialState()
  );
  const [mode, setMode] = useState('blender');
  const [setupOpen, setSetupOpen] = useState(false);
  const [backendInfo, setBackendInfo] = useState(null);
  const [blenderTelemetry, setBlenderTelemetry] = useState(null);
  const [streamTelemetry, setStreamTelemetry] = useState(null);

  // Offline NS/EW smart controller state for Browser Vision mode
  const visionTwinRef = useRef(new NsewTwinRunner());
  const visionQueuesRef = useRef({ north: 0, south: 0, east: 0, west: 0 });
  const visionTimeRef = useRef(0);
  const [visionSignal, setVisionSignal] = useState(null);

  // Rolling chart history & exportable decision log (keyed by active mode)
  const [timelineHistory, setTimelineHistory] = useState([]);
  const [decisionLog, setDecisionLog] = useState([]);
  const lastLogKeyRef = useRef('');

  const pushTelemetrySample = useCallback((t, signal) => {
    if (!signal) return;
    const pt = makeHistoryPoint(t, signal);
    setTimelineHistory((prev) => {
      if (prev.length && prev[prev.length - 1].t === pt.t && prev[prev.length - 1].totalQueued === pt.totalQueued) {
        return prev;
      }
      return [...prev.slice(-(MAX_HISTORY - 1)), pt];
    });
    const logKey = `${pt.phase}|${pt.state}|${pt.decision}`;
    if (logKey !== lastLogKeyRef.current) {
      lastLogKeyRef.current = logKey;
      setDecisionLog((prev) => [...prev.slice(-(MAX_LOG - 1)), pt]);
    }
  }, []);

  useEffect(() => {
    fetch(apiUrl('/api/health'))
      .then((res) => (res.ok ? res.json() : null))
      .then((info) => {
        if (info) {
          setBackendInfo(info);
        } else {
          setMode('simulation');
        }
      })
      .catch(() => {
        setBackendInfo(null);
        setMode('simulation');
      });
  }, []);

  // Keep the Render free instance warm while the dashboard is open
  useEffect(() => {
    const ping = () => {
      fetch(`${RENDER_BACKEND_URL}/api/health`, { cache: 'no-store' }).catch(() => {});
    };
    const id = setInterval(ping, 10 * 60 * 1000);
    return () => clearInterval(id);
  }, []);

  // Reset timeline/log whenever user switches modes
  useEffect(() => {
    setTimelineHistory([]);
    setDecisionLog([]);
    lastLogKeyRef.current = '';
  }, [mode]);

  // Main simulation loop for local Simulation mode
  useEffect(() => {
    if (mode !== 'simulation' || !state.running) return;
    const dt = state.config.tickMs / 1000;
    const id = setInterval(() => dispatch({ type: 'TICK', dt }), state.config.tickMs);
    return () => clearInterval(id);
  }, [mode, state.running, state.config.tickMs]);

  // Offline NS/EW pressure + twin controller loop for Browser Vision mode
  useEffect(() => {
    if (mode !== 'vision') return;
    visionTwinRef.current.reset();
    visionTimeRef.current = 0;
    const snap = visionTwinRef.current.snapshot(visionQueuesRef.current);
    setVisionSignal(snap);
    pushTelemetrySample(0, snap);

    const dt = 0.25;
    const id = setInterval(() => {
      visionTimeRef.current += dt;
      visionTwinRef.current.tick(dt, visionQueuesRef.current);
      const nextSnap = visionTwinRef.current.snapshot(visionQueuesRef.current);
      setVisionSignal(nextSnap);
      pushTelemetrySample(visionTimeRef.current, nextSnap);
    }, dt * 1000);
    return () => clearInterval(id);
  }, [mode, pushTelemetrySample]);

  const handleModeChange = (nextMode) => {
    setMode(nextMode);
    if (nextMode === 'video' || nextMode === 'live') {
      setStreamTelemetry(null);
    }
  };

  const handleVisionCounts = useCallback((counts) => {
    visionQueuesRef.current = {
      north: counts.N ?? 0,
      east: counts.E ?? 0,
      south: counts.S ?? 0,
      west: counts.W ?? 0,
    };
  }, []);

  const handleBlenderTelemetry = useCallback(
    (payload) => {
      setBlenderTelemetry(payload);
      if (payload?.row?.signal) {
        pushTelemetrySample(payload.row.ts ?? 0, payload.row.signal);
      }
    },
    [pushTelemetrySample]
  );

  const handleStreamTelemetry = useCallback(
    (payload) => {
      setStreamTelemetry(payload);
      if (payload?.signal) {
        pushTelemetrySample(payload.t ?? 0, payload.signal);
      }
    },
    [pushTelemetrySample]
  );

  const configureLayout = (cameraCount, laneCount) =>
    dispatch({ type: 'CONFIGURE_LAYOUT', cameraCount, laneCount });

  // Active telemetry & headline KPIs depend on the selected mode
  const isNsewMode = mode === 'blender' || mode === 'video' || mode === 'live' || mode === 'vision';
  const activeSignal =
    mode === 'blender'
      ? blenderTelemetry?.row?.signal || null
      : mode === 'video' || mode === 'live'
        ? streamTelemetry?.signal || null
        : mode === 'vision'
          ? visionSignal
          : null;

  const recommendationLane =
    state.laneDefinitions[state.current >= 0 ? state.current : 0];
  const recommendedGreen = computeGreenTime(
    Math.ceil(state.lanes[recommendationLane.id].vehicles),
    state.config
  );
  const simTotalVehicles = Math.round(
    state.laneDefinitions.reduce((total, lane) => total + state.lanes[lane.id].vehicles, 0)
  );

  const nsewQueuedTotal = activeSignal
    ? Object.values(activeSignal.queues || {}).reduce((acc, v) => acc + Math.round(Number(v || 0)), 0)
    : 0;
  const blenderActiveVehicles = blenderTelemetry?.row?.active_vehicles ?? 0;

  const pillLive = isNsewMode
    ? Boolean(activeSignal) && !(streamTelemetry?.cameraLost && (mode === 'video' || mode === 'live'))
    : state.running;
  const pillLabel = mode === 'blender'
    ? blenderTelemetry ? 'BLENDER TELEMETRY' : 'LOADING BLENDER'
    : mode === 'video' || mode === 'live'
      ? streamTelemetry?.cameraLost
        ? 'CAMERA LOST · FALLBACK'
        : streamTelemetry?.signal
          ? 'YOLO LIVE'
          : 'STREAM IDLE'
      : mode === 'vision'
        ? 'OFFLINE TF.JS'
        : state.running
          ? 'SIMULATION RUNNING'
          : 'SIMULATION PAUSED';

  return (
    <div className="app dashboard-page" id="dashboard">
      <header className="topbar">
        <div className="page-title">
          <span className="brand-kicker">MENGED SIGNAL</span>
          <h1>Adaptive Traffic Controller</h1>
        </div>

        <nav className="mode-tabs" aria-label="Demonstration mode">
          {MODES.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`mode-tab ${mode === item.id ? 'active' : ''}`}
              onClick={() => handleModeChange(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="topbar-actions">
          {mode === 'simulation' && (
            <button className="btn configure-button" onClick={() => setSetupOpen(true)}>
              Configure cameras & lanes
            </button>
          )}
          <div className={`status-pill ${pillLive ? 'live' : 'idle'} ${streamTelemetry?.cameraLost && (mode === 'video' || mode === 'live') ? 'lost' : ''}`}>
            <span className="dot" />
            {pillLabel}
          </div>
        </div>
      </header>

      <section className="metric-row" aria-label="Intersection summary">
        {mode === 'blender' ? (
          <>
            <article className="metric-card">
              <span className="metric-label">ACTIVE VEHICLES</span>
              <strong className="metric-value">{blenderActiveVehicles}</strong>
            </article>
            <article className="metric-card">
              <span className="metric-label">QUEUED VEHICLES</span>
              <strong className="metric-value">{nsewQueuedTotal}</strong>
            </article>
            <article className="metric-card metric-emphasis">
              <span className="metric-label">
                SIGNAL · {activeSignal?.phase || 'NS'} {activeSignal?.state || ''}
              </span>
              <strong className="metric-value">
                {activeSignal ? Number(activeSignal.remaining ?? 0).toFixed(1) : '0.0'}
                <small>s</small>
              </strong>
            </article>
            <article className="metric-card">
              <span className="metric-label">SIMULATION TIME</span>
              <strong className="metric-value">
                {Number(blenderTelemetry?.row?.ts ?? 0).toFixed(1)}
                <small>s</small>
              </strong>
            </article>
          </>
        ) : mode === 'video' || mode === 'live' ? (
          <>
            <article className="metric-card">
              <span className="metric-label">QUEUED VEHICLES</span>
              <strong className="metric-value">{nsewQueuedTotal}</strong>
            </article>
            <article className="metric-card">
              <span className="metric-label">STREAM SPEED</span>
              <strong className="metric-value">
                {Number(streamTelemetry?.fps ?? 0).toFixed(1)}
                <small>fps</small>
              </strong>
            </article>
            <article className="metric-card metric-emphasis">
              <span className="metric-label">
                SIGNAL · {activeSignal?.phase || 'NS'} {activeSignal?.state || ''}
              </span>
              <strong className="metric-value">
                {activeSignal ? Number(activeSignal.remaining ?? 0).toFixed(1) : '0.0'}
                <small>s</small>
              </strong>
            </article>
            <article className="metric-card">
              <span className="metric-label">ELAPSED</span>
              <strong className="metric-value">
                {Number(streamTelemetry?.t ?? 0).toFixed(1)}
                <small>s</small>
              </strong>
            </article>
          </>
        ) : mode === 'vision' ? (
          <>
            <article className="metric-card">
              <span className="metric-label">DETECTED QUEUED</span>
              <strong className="metric-value">{nsewQueuedTotal}</strong>
            </article>
            <article className="metric-card metric-emphasis">
              <span className="metric-label">
                SIGNAL · {activeSignal?.phase || 'NS'} {activeSignal?.state || ''}
              </span>
              <strong className="metric-value">
                {activeSignal ? Number(activeSignal.remaining ?? 0).toFixed(1) : '0.0'}
                <small>s</small>
              </strong>
            </article>
            <article className="metric-card">
              <span className="metric-label">NS / EW PRESSURE</span>
              <strong className="metric-value">
                {Number(activeSignal?.phase_pressure?.NS ?? 0).toFixed(1)}
                <small> / {Number(activeSignal?.phase_pressure?.EW ?? 0).toFixed(1)}</small>
              </strong>
            </article>
          </>
        ) : (
          <>
            <article className="metric-card">
              <span className="metric-label">VEHICLES</span>
              <strong className="metric-value">{simTotalVehicles}</strong>
            </article>
            <article className="metric-card metric-emphasis">
              <span className="metric-label">
                NEXT GREEN · {recommendationLane.label.toUpperCase()}
              </span>
              <strong className="metric-value">
                {recommendedGreen}
                <small>s</small>
              </strong>
            </article>
          </>
        )}
      </section>

      <main className="layout">
        <div className="visual-column">
          {mode === 'simulation' && (
            <LaneCameraGrid
              cameras={state.cameraCount}
              laneDefinitions={state.laneDefinitions}
              lanes={state.lanes}
              config={state.config}
            />
          )}
          {mode === 'blender' && (
            <BlenderDemoView onTelemetry={handleBlenderTelemetry} />
          )}
          {(mode === 'video' || mode === 'live') && (
            <YoloStreamView
              mode={mode}
              defaultPhoneUrl={backendInfo?.defaultPhoneUrl}
              onTelemetry={handleStreamTelemetry}
            />
          )}
          {mode === 'vision' && (
            <CameraDetector
              active={mode === 'vision'}
              onActivate={() => {}}
              onCounts={handleVisionCounts}
            />
          )}
        </div>

        <section className="stage" id="intersection">
          <div className="stage-heading">
            <div>
              <h2>Intersection overview</h2>
              <span className="stage-mode-note">
                {isNsewMode ? 'Paired NS / EW phases' : 'Per-lane signal phases'}
              </span>
            </div>
          </div>
          <Intersection
            state={state}
            phaseTelemetry={isNsewMode ? activeSignal : null}
          />
        </section>

        <aside className="panel">
          {isNsewMode ? (
            <TelemetryPanel
              signal={activeSignal}
              cameraLost={Boolean(streamTelemetry?.cameraLost) && (mode === 'video' || mode === 'live')}
              history={timelineHistory}
              logEntries={decisionLog}
              source={mode}
              onEmergency={
                mode === 'vision'
                  ? (phase) => {
                      visionTwinRef.current.adaptive.triggerEmergency(phase);
                      setVisionSignal(visionTwinRef.current.snapshot(visionQueuesRef.current));
                    }
                  : null
              }
              subtitle={
                mode === 'blender'
                  ? 'Driven by Blender simulation truth.json'
                  : mode === 'live'
                    ? 'YOLO11 + ByteTrack on live IP camera'
                    : mode === 'vision'
                      ? 'Offline TF.js coco-ssd + JS NS/EW controller'
                      : 'YOLO11 + ByteTrack on selected video'
              }
              extraStats={
                mode === 'blender' && blenderTelemetry?.row?.type_counts ? (
                  <div className="stat-chips">
                    {Object.entries(blenderTelemetry.row.type_counts).map(([kind, count]) => (
                      <span key={kind} className="stat-chip">
                        {kind}: <strong>{count}</strong>
                      </span>
                    ))}
                  </div>
                ) : null
              }
            />
          ) : (
            <ControlPanel state={state} dispatch={dispatch} />
          )}
        </aside>
      </main>

      <BenchmarkPanel />

      {setupOpen && (
        <SetupDialog
          key={`${state.cameraCount}-${state.laneDefinitions.length}`}
          initialCameraCount={state.cameraCount}
          initialLaneCount={state.laneDefinitions.length}
          onConfigure={configureLayout}
          onClose={() => setSetupOpen(false)}
        />
      )}
    </div>
  );
}
