import React from 'react';
import { computeGreenTime } from '../traffic/controller';

function Slider({ label, value, min, max, step = 1, unit = '', onChange, disabled = false }) {
  return (
    <label className="slider">
      <span className="slider-label">
        {label} <em>{value}{unit}</em>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

export default function ControlPanel({ state, dispatch }) {
  const {
    config,
    lanes,
    laneDefinitions,
    sensorMode,
    running,
    pendingPriority,
  } = state;

  const patchConfig = (patch) =>
    dispatch({ type: 'SET_CONFIG', patch });

  return (
    <div className="controls">
      {/* ---- Run controls ---- */}
      <div className="card" id="operation">
        <div className="btn-row">
          <button
            className={`btn primary ${running ? 'stop' : ''}`}
            onClick={() => dispatch({ type: 'TOGGLE_RUNNING' })}
          >
            {running ? 'Pause' : 'Start'}
          </button>
          <button className="btn" onClick={() => dispatch({ type: 'RESET' })}>
            Reset
          </button>
        </div>

        <div className="segmented">
          <button
            className={sensorMode === 'auto' ? 'active' : ''}
            onClick={() => dispatch({ type: 'SET_SENSOR_MODE', mode: 'auto' })}
          >
            Simulation
          </button>
          <button
            className={sensorMode === 'manual' ? 'active' : ''}
            onClick={() => dispatch({ type: 'SET_SENSOR_MODE', mode: 'manual' })}
          >
            Manual
          </button>
        </div>
      </div>

      {sensorMode === 'manual' && (
        <div className="card" id="queue-controls">
          <h2>Lane vehicles</h2>
          {laneDefinitions.map((lane) => {
            const v = Math.round(lanes[lane.id].vehicles);
            return (
              <Slider
                key={lane.id}
                label={lane.label}
                value={v}
                min={0}
                max={40}
                unit={` veh → ${computeGreenTime(v, config)}s`}
                onChange={(value) =>
                  dispatch({ type: 'SET_VEHICLES', laneId: lane.id, value })
                }
              />
            );
          })}
        </div>
      )}

      <details className="card advanced-controls">
        <summary>Advanced settings</summary>
        <div className="advanced-content">
          <h2>Emergency priority</h2>
          <div className="btn-grid">
            {laneDefinitions.map((lane, index) => (
              <button
                key={lane.id}
                className={`btn danger ${
                  pendingPriority === index ? 'pending' : ''
                }`}
                onClick={() => dispatch({ type: 'EMERGENCY', laneId: lane.id })}
              >
                {lane.label}
              </button>
            ))}
          </div>
          <h2>Signal timing</h2>
          <Slider
            label="Min green"
            value={config.minGreen}
            min={4}
            max={Math.min(20, config.maxGreen)}
            unit="s"
            onChange={(v) => patchConfig({ minGreen: v })}
          />
          <Slider
            label="Max green"
            value={config.maxGreen}
            min={Math.max(15, config.minGreen)}
            max={90}
            unit="s"
            onChange={(v) => patchConfig({ maxGreen: v })}
          />
          <Slider
            label="Seconds / vehicle"
            value={config.secondsPerVehicle}
            min={0.5}
            max={5}
            step={0.5}
            unit="s"
            onChange={(v) => patchConfig({ secondsPerVehicle: v })}
          />
          <Slider
            label="Yellow"
            value={config.yellow}
            min={2}
            max={6}
            unit="s"
            onChange={(v) => patchConfig({ yellow: v })}
          />
          <Slider
            label="All-red"
            value={config.allRed}
            min={0}
            max={5}
            unit="s"
            onChange={(v) => patchConfig({ allRed: v })}
          />
        </div>
      </details>
    </div>
  );
}