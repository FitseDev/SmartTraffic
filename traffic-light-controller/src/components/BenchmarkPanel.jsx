import React, { useEffect, useState } from 'react';
import { apiUrl } from '../lib/api';
import staticBenchmark from '../data/benchmark.json';
import { computeCustomBenchmark } from '../traffic/benchmark';

const PRESETS = [
  { label: 'Balanced', rates: { north: 0.15, south: 0.15, east: 0.15, west: 0.15 }, fixedGreen: 11 },
  { label: 'Rush hour North', rates: { north: 0.45, south: 0.12, east: 0.10, west: 0.10 }, fixedGreen: 25 },
  { label: 'Stadium exit East', rates: { north: 0.08, south: 0.08, east: 0.50, west: 0.12 }, fixedGreen: 20 },
  { label: 'Evening Skewed', rates: { north: 0.30, south: 0.10, east: 0.08, west: 0.08 }, fixedGreen: 18 },
];

export default function BenchmarkPanel() {
  const [data, setData] = useState(null);
  const [offlineMode, setOfflineMode] = useState(false);
  const [loading, setLoading] = useState(true);

  // Interactive "What-If" scenario playground state
  const [rates, setRates] = useState({ north: 0.30, south: 0.12, east: 0.10, west: 0.10 });
  const [fixedGreen, setFixedGreen] = useState(20);
  const [customResult, setCustomResult] = useState(null);
  const [customLoading, setCustomLoading] = useState(false);
  const [customError, setCustomError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetch(apiUrl('/api/benchmark'))
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((json) => {
        if (!cancelled) {
          setData(json);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setOfflineMode(true);
          setData({
            ...staticBenchmark,
            note: `${staticBenchmark.note} Bundled snapshot — live backend not connected.`,
          });
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const runCustom = async (nextRates = rates, nextFixed = fixedGreen) => {
    setCustomLoading(true);
    setCustomError('');
    try {
      let json;
      if (offlineMode) {
        json = computeCustomBenchmark(nextRates, nextFixed, 15);
      } else {
        try {
          const res = await fetch(apiUrl('/api/benchmark/custom'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ rates: nextRates, fixedGreen: nextFixed, seeds: 15 }),
          });
          const body = await res.json();
          if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
          json = body;
        } catch {
          json = computeCustomBenchmark(nextRates, nextFixed, 15);
        }
      }
      setCustomResult(json);
    } catch (err) {
      setCustomError(`Could not run scenario: ${err.message}`);
    } finally {
      setCustomLoading(false);
    }
  };

  const applyPreset = (preset) => {
    setRates(preset.rates);
    setFixedGreen(preset.fixedGreen);
    runCustom(preset.rates, preset.fixedGreen);
  };

  return (
    <section className="card benchmark-section" aria-label="Adaptive vs fixed-time benchmark">
      <div className="benchmark-header">
        <div>
          <span className="setup-eyebrow">SIMULATE.PY BENCHMARK</span>
          <h2>Adaptive vs best-tuned fixed signal</h2>
        </div>
        <span className="benchmark-note">
          {data?.note || '30-seed closed-loop queue simulation (separate from camera/video feeds)'}
        </span>
      </div>

      {loading && <p className="muted-copy">Running cached 30-seed comparison…</p>}

      {data?.scenarios && (
        <>
          <div className="benchmark-cards">
            {data.scenarios.map((row) => {
              const improved = row.avgWaitChangePct <= 0;
              return (
                <article key={row.scenario} className="benchmark-card">
                  <span className="metric-label">{row.scenario.toUpperCase()} · FIXED {row.bestFixedGreen}s</span>
                  <div className="benchmark-value-row">
                    <strong>{row.adaptiveAvgWait.toFixed(1)}<small>s</small></strong>
                    <span className={`delta-pill ${improved ? 'good' : 'warn'}`}>
                      {row.avgWaitChangePct > 0 ? '+' : ''}{row.avgWaitChangePct.toFixed(1)}%
                    </span>
                  </div>
                  <small className="muted-copy">
                    vs {row.fixedAvgWait.toFixed(1)}s fixed avg wait
                  </small>
                </article>
              );
            })}
          </div>

          <div className="benchmark-table-wrap">
            <table className="benchmark-table">
              <thead>
                <tr>
                  <th>Scenario</th>
                  <th>Best fixed green</th>
                  <th>Fixed avg wait</th>
                  <th>Adaptive avg wait</th>
                  <th>Change</th>
                  <th>Fixed worst wait</th>
                  <th>Adaptive worst wait</th>
                </tr>
              </thead>
              <tbody>
                {data.scenarios.map((row) => (
                  <tr key={row.scenario}>
                    <td><strong>{row.scenario}</strong></td>
                    <td>{row.bestFixedGreen} s</td>
                    <td>{row.fixedAvgWait.toFixed(1)} s</td>
                    <td>{row.adaptiveAvgWait.toFixed(1)} s</td>
                    <td>
                      <span className={row.avgWaitChangePct <= 0 ? 'delta-text-good' : 'delta-text-warn'}>
                        {row.avgWaitChangePct > 0 ? '+' : ''}{row.avgWaitChangePct.toFixed(1)}%
                      </span>
                    </td>
                    <td>{row.fixedWorstWait.toFixed(1)} s</td>
                    <td>{row.adaptiveWorstWait.toFixed(1)} s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <details className="playground-details">
        <summary>What-if scenario playground (custom arrival rates)</summary>
        <div className="playground-body">
          <div className="playground-presets">
            {PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="btn playground-preset-btn"
                onClick={() => applyPreset(preset)}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="playground-sliders">
            {['north', 'south', 'east', 'west'].map((approach) => (
              <label key={approach} className="slider">
                <span className="slider-label">
                  {approach.toUpperCase()} arrival rate <em>{rates[approach].toFixed(2)} veh/s</em>
                </span>
                <input
                  type="range"
                  min={0.02}
                  max={0.60}
                  step={0.02}
                  value={rates[approach]}
                  onChange={(e) =>
                    setRates((prev) => ({ ...prev, [approach]: Number(e.target.value) }))
                  }
                />
              </label>
            ))}
            <label className="slider">
              <span className="slider-label">
                Fixed green baseline <em>{fixedGreen} s</em>
              </span>
              <input
                type="range"
                min={8}
                max={45}
                step={1}
                value={fixedGreen}
                onChange={(e) => setFixedGreen(Number(e.target.value))}
              />
            </label>
          </div>

          <div className="playground-actions">
            <button
              type="button"
              className="btn primary"
              disabled={customLoading}
              onClick={() => runCustom()}
            >
              {customLoading ? 'Simulating 15 seeds…' : 'Run custom benchmark'}
            </button>
            {customError && <small className="camera-error">{customError}</small>}
          </div>

          {customResult && (
            <div className="playground-result">
              <article className="benchmark-card">
                <span className="metric-label">CUSTOM AVG WAIT · ADAPTIVE</span>
                <div className="benchmark-value-row">
                  <strong>{customResult.adaptiveAvgWait.toFixed(1)}<small>s</small></strong>
                  <span className={`delta-pill ${customResult.avgWaitChangePct <= 0 ? 'good' : 'warn'}`}>
                    {customResult.avgWaitChangePct > 0 ? '+' : ''}{customResult.avgWaitChangePct.toFixed(1)}%
                  </span>
                </div>
                <small className="muted-copy">
                  vs {customResult.fixedAvgWait.toFixed(1)}s fixed ({customResult.fixedGreen}s green) · {customResult.seeds} seeds
                </small>
              </article>
              <article className="benchmark-card">
                <span className="metric-label">WORST WAIT</span>
                <div className="benchmark-value-row">
                  <strong>{customResult.adaptiveWorstWait.toFixed(1)}<small>s</small></strong>
                </div>
                <small className="muted-copy">
                  vs {customResult.fixedWorstWait.toFixed(1)}s fixed worst wait
                </small>
              </article>
            </div>
          )}
        </div>
      </details>
    </section>
  );
}
