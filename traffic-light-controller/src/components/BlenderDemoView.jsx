import React, { useEffect, useState } from 'react';
import { apiUrl } from '../lib/api';

const SPEEDS = [0.25, 0.5, 1, 1.5, 2];

function frameUrl(mode, frameNo) {
  return apiUrl(`/api/blender/frame/${frameNo}?mode=${encodeURIComponent(mode)}`);
}

function BlenderFrameLayer({ mode, row, bboxRes, showBoxes, playing, speed, label }) {
  const [bboxW, bboxH] = row?.bbox_resolution || bboxRes || [1280, 720];
  const frameNo = row?.frame ?? 0;
  const vehicles = row?.vehicles || [];
  const signal = row?.signal;
  const queued = signal
    ? Object.values(signal.queues || {}).reduce((acc, v) => acc + Math.round(Number(v || 0)), 0)
    : 0;

  return (
    <div className="blender-pane">
      {label && (
        <div className="blender-pane-head">
          <strong>{label}</strong>
          <span>
            {signal ? `${signal.phase} ${signal.state} · ${queued} queued` : ''}
          </span>
        </div>
      )}
      <div className="stream-viewport" style={{ aspectRatio: `${bboxW} / ${bboxH}` }}>
        <img
          src={frameUrl(mode, frameNo)}
          alt={`Blender ${mode} intersection frame ${frameNo}`}
          className="stream-image"
        />
        {showBoxes && (
          <svg
            className="blender-bbox-layer"
            viewBox={`0 0 ${bboxW} ${bboxH}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {vehicles.map((vehicle) => {
              const box = vehicle.bbox;
              if (!box || box.length !== 4) return null;
              const [x1, y1, x2, y2] = box;
              const text = `${(vehicle.approach || '?').toUpperCase()} ${(vehicle.kind || 'veh').toUpperCase()} #${vehicle.id ?? '?'}`;
              return (
                <g key={vehicle.id}>
                  <rect
                    x={x1}
                    y={y1}
                    width={Math.max(1, x2 - x1)}
                    height={Math.max(1, y2 - y1)}
                    className="bbox-rect"
                  />
                  <rect
                    x={x1}
                    y={Math.max(0, y1 - 20)}
                    width={Math.max(66, text.length * 6.8)}
                    height={19}
                    rx={4}
                    className="bbox-label-bg"
                  />
                  <text x={x1 + 5} y={Math.max(13, y1 - 6)} className="bbox-label-text">
                    {text}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
        <span className="camera-live-label">
          {label ? mode.toUpperCase() : playing ? `PLAYING · ${speed}×` : `PAUSED · ${speed}×`}
        </span>
      </div>
    </div>
  );
}

export default function BlenderDemoView({ onTelemetry }) {
  const [modes, setModes] = useState(null);
  const [adaptiveMeta, setAdaptiveMeta] = useState(null);
  const [fixedMeta, setFixedMeta] = useState(null);
  const [compareMode, setCompareMode] = useState(false);
  const [error, setError] = useState('');
  const [frameIdx, setFrameIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [showBoxes, setShowBoxes] = useState(true);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch(apiUrl('/api/blender/modes')).then((r) => (r.ok ? r.json() : null)),
      fetch(apiUrl('/api/blender/meta?mode=adaptive')).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      }),
    ])
      .then(([modesJson, aMeta]) => {
        if (cancelled) return;
        setModes(modesJson);
        setAdaptiveMeta(aMeta);
        setFrameIdx(0);
        if (modesJson?.fixed?.available) {
          fetch(apiUrl('/api/blender/meta?mode=fixed'))
            .then((r) => (r.ok ? r.json() : null))
            .then((fMeta) => {
              if (!cancelled && fMeta?.available) setFixedMeta(fMeta);
            })
            .catch(() => {});
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(`Blender demo needs the Python backend (${err.message}). Run backend/backend_server.py locally or point VITE_API_BASE at a hosted backend.`);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const rows = adaptiveMeta?.rows || [];
  const fixedRows = fixedMeta?.rows || [];
  const currentRow = rows[frameIdx] || null;
  const fixedRow = fixedRows[Math.min(frameIdx, Math.max(0, fixedRows.length - 1))] || null;

  // Preload next 5 frames for smooth, flicker-free playback & scrubbing
  useEffect(() => {
    if (!rows.length) return;
    for (let offset = 1; offset <= 5; offset += 1) {
      const idx = (frameIdx + offset) % rows.length;
      const aNo = rows[idx]?.frame;
      if (aNo !== undefined) {
        const img = new Image();
        img.src = frameUrl('adaptive', aNo);
      }
      if (compareMode && fixedRows.length) {
        const fNo = fixedRows[Math.min(idx, fixedRows.length - 1)]?.frame;
        if (fNo !== undefined) {
          const imgF = new Image();
          imgF.src = frameUrl('fixed', fNo);
        }
      }
    }
  }, [frameIdx, rows, fixedRows, compareMode]);

  useEffect(() => {
    if (!currentRow) return;
    onTelemetry({
      source: 'blender',
      row: currentRow,
      fixedRow: compareMode ? fixedRow : null,
      frameIdx,
      frameCount: rows.length,
    });
  }, [currentRow, fixedRow, compareMode, frameIdx, rows.length, onTelemetry]);

  useEffect(() => {
    if (!playing || rows.length <= 1) return;
    const baseMs = Math.max(80, (adaptiveMeta?.sampleSeconds || 0.5) * 1000);
    const intervalMs = Math.max(80, baseMs / speed);
    const id = window.setInterval(() => {
      setFrameIdx((prev) => (prev + 1) % rows.length);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [playing, speed, rows.length, adaptiveMeta?.sampleSeconds]);

  if (error) {
    return (
      <section className="card stream-card">
        <h2>Blender 3D Simulation</h2>
        <p className="camera-error" role="alert">{error}</p>
        <p className="muted-copy">Start the server from ZipSmart with <code>./run.sh</code> or <code>.venv/bin/python backend_server.py</code>.</p>
      </section>
    );
  }

  if (!adaptiveMeta) {
    return (
      <section className="card stream-card">
        <h2>Blender 3D Simulation</h2>
        <p className="muted-copy">Loading rendered frames and telemetry from <code>render/adaptive/truth.json</code>…</p>
      </section>
    );
  }

  const frameNo = currentRow?.frame ?? 0;
  const timestamp = Number(currentRow?.ts ?? 0);
  const vehicles = currentRow?.vehicles || [];
  const approachCounts = currentRow?.approach_counts || {};
  const queues = currentRow?.signal?.queues || {};
  const fixedAvailable = Boolean(fixedMeta?.available || modes?.fixed?.available);

  return (
    <section className="traffic-monitor" aria-label="Blender intersection demonstration">
      <div className="monitor-section">
        <div className="monitor-heading">
          <h2>Blender intersection render</h2>
          <span>
            FRAME {String(frameNo).padStart(3, '0')} · {timestamp.toFixed(1)}s
          </span>
        </div>

        <div className={`blender-stage-grid ${compareMode && fixedRow ? 'side-by-side' : ''}`}>
          <BlenderFrameLayer
            mode="adaptive"
            row={currentRow}
            bboxRes={adaptiveMeta.bboxResolution}
            showBoxes={showBoxes}
            playing={playing}
            speed={speed}
            label={compareMode && fixedRow ? 'Adaptive Controller' : null}
          />
          {compareMode && fixedRow && (
            <BlenderFrameLayer
              mode="fixed"
              row={fixedRow}
              bboxRes={fixedMeta?.bboxResolution}
              showBoxes={showBoxes}
              playing={playing}
              speed={speed}
              label="Fixed-Time (20s)"
            />
          )}
        </div>

        <div className="media-toolbar">
          <div className="media-btn-group">
            <button
              className={`btn primary ${playing ? 'stop' : ''}`}
              type="button"
              onClick={() => setPlaying((p) => !p)}
            >
              {playing ? 'Pause' : 'Play'}
            </button>
            <button className="btn" type="button" onClick={() => setFrameIdx(0)}>
              Restart
            </button>
            {fixedAvailable && (
              <button
                className={`btn ${compareMode ? 'primary' : ''}`}
                type="button"
                onClick={() => setCompareMode((c) => !c)}
              >
                {compareMode ? 'Single view' : 'Compare vs Fixed'}
              </button>
            )}
          </div>

          <label className="timeline-slider">
            <span>Timeline</span>
            <input
              type="range"
              min={0}
              max={Math.max(0, rows.length - 1)}
              value={frameIdx}
              onChange={(e) => {
                setPlaying(false);
                setFrameIdx(Number(e.target.value));
              }}
            />
            <small>{frameIdx + 1}/{rows.length}</small>
          </label>

          <div className="speed-pills" role="group" aria-label="Playback speed">
            {SPEEDS.map((option) => (
              <button
                key={option}
                type="button"
                className={speed === option ? 'active' : ''}
                onClick={() => setSpeed(option)}
              >
                {option}×
              </button>
            ))}
          </div>

          <label className="checkbox-toggle">
            <input
              type="checkbox"
              checked={showBoxes}
              onChange={(e) => setShowBoxes(e.target.checked)}
            />
            <span>Show boxes</span>
          </label>
        </div>
      </div>

      <div className="monitor-section">
        <div className="monitor-heading">
          <h2>Approach tracker</h2>
          <span>{currentRow?.active_vehicles ?? vehicles.length} ACTIVE</span>
        </div>
        <div className="lane-tracker-grid">
          {['north', 'south', 'east', 'west'].map((approach) => {
            const queued = Math.round(Number(queues[approach] ?? 0));
            const fixedQueued = compareMode && fixedRow
              ? Math.round(Number(fixedRow.signal?.queues?.[approach] ?? 0))
              : null;
            const active = Math.round(Number(approachCounts[approach] ?? 0));
            return (
              <article key={approach} className="lane-tracker-card">
                <div>
                  <span className="lane-tracker-label">{approach.toUpperCase()}</span>
                  <strong className="lane-tracker-count">
                    {queued}
                    <small> q</small>
                  </strong>
                </div>
                <div className="lane-tracker-meter">
                  <span style={{ width: `${Math.min(100, (queued / 10) * 100)}%` }} />
                </div>
                <span className="lane-tracker-green">
                  {fixedQueued !== null
                    ? `fixed ${fixedQueued} q · ${active} active`
                    : `${active} active in scene`}
                </span>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
