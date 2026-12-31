import React from 'react';

function downloadText(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default function QueueTimelineChart({ history = [], logEntries = [], source = 'session' }) {
  const exportCsv = () => {
    const header = 'time_s,phase,state,total_queued,ns_pressure,ew_pressure,decision\n';
    const rows = logEntries
      .map((item) => {
        const reason = String(item.decision || '').replaceAll('"', '""');
        return `${item.t},${item.phase},${item.state},${item.totalQueued},${item.nsPressure},${item.ewPressure},"${reason}"`;
      })
      .join('\n');
    downloadText(`menged-${source}-log.csv`, header + rows, 'text/csv;charset=utf-8');
  };

  const exportJson = () => {
    downloadText(
      `menged-${source}-log.json`,
      JSON.stringify({ source, entries: logEntries }, null, 2),
      'application/json'
    );
  };

  const W = 280;
  const H = 84;
  const pad = 6;
  const pts = history.slice(-60);
  const maxVal = Math.max(
    6,
    ...pts.map((p) => Math.max(p.totalQueued, p.nsPressure, p.ewPressure))
  );

  const toX = (i) =>
    pts.length <= 1 ? pad : pad + (i / (pts.length - 1)) * (W - pad * 2);
  const toY = (v) => H - pad - (Math.max(0, v) / maxVal) * (H - pad * 2);

  const lineFor = (key) =>
    pts.map((p, i) => `${toX(i).toFixed(1)},${toY(p[key]).toFixed(1)}`).join(' ');

  return (
    <div className="card timeline-card">
      <div className="timeline-card-head">
        <h2>Queue timeline</h2>
        <span>{pts.length} samples</span>
      </div>

      {pts.length >= 2 ? (
        <svg className="sparkline-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Queued vehicles and phase pressure over time">
          {pts.map((p, i) => {
            if (i === 0) return null;
            const x1 = toX(i - 1);
            const x2 = toX(i);
            const fill =
              p.phase === 'NS'
                ? 'rgba(34, 197, 94, 0.08)'
                : 'rgba(245, 179, 1, 0.09)';
            return <rect key={i} x={x1} y={0} width={Math.max(1, x2 - x1)} height={H} fill={fill} />;
          })}
          <polyline points={lineFor('nsPressure')} className="spark-ns" />
          <polyline points={lineFor('ewPressure')} className="spark-ew" />
          <polyline points={lineFor('totalQueued')} className="spark-total" />
        </svg>
      ) : (
        <p className="muted-copy">Collecting live samples…</p>
      )}

      <div className="spark-legend">
        <span><i className="leg-dot leg-total" /> Total queued</span>
        <span><i className="leg-dot leg-ns" /> NS press.</span>
        <span><i className="leg-dot leg-ew" /> EW press.</span>
      </div>

      {logEntries.length > 0 && (
        <div className="export-row">
          <button className="btn export-btn" type="button" onClick={exportCsv}>
            Export CSV ({logEntries.length})
          </button>
          <button className="btn export-btn" type="button" onClick={exportJson}>
            JSON
          </button>
        </div>
      )}
    </div>
  );
}
