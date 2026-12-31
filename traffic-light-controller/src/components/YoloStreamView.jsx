import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiUrl, wsUrl } from '../lib/api';

const ALL_APPROACHES = ['north', 'south', 'east', 'west'];
const clamp01 = (v) => Math.min(1, Math.max(0, v));

function buildWsUrl(mode, phoneUrl, videoFile) {
  if (mode === 'live') {
    return wsUrl(`/ws/live?url=${encodeURIComponent(phoneUrl)}`);
  }
  return wsUrl(`/ws/video?file=${encodeURIComponent(videoFile || 'street.mp4')}`);
}

function rectToPoly(rect) {
  const x1 = Number(rect.x.toFixed(4));
  const y1 = Number(rect.y.toFixed(4));
  const x2 = Number((rect.x + rect.width).toFixed(4));
  const y2 = Number((rect.y + rect.height).toFixed(4));
  return [
    [x1, y1],
    [x2, y1],
    [x2, y2],
    [x1, y2],
  ];
}

export default function YoloStreamView({ mode, defaultPhoneUrl = '', onTelemetry }) {
  const wsRef = useRef(null);
  const fileInputRef = useRef(null);
  const drawStartRef = useRef(null);
  const dragCornerRef = useRef(null);
  const zoneTarget = mode === 'live' ? 'phone' : 'street';

  const [status, setStatus] = useState('idle'); // idle | loading | running | paused | ended | error
  const [message, setMessage] = useState('');
  const [image, setImage] = useState('');
  const [fps, setFps] = useState(0);
  const [timeSec, setTimeSec] = useState(0);
  const [cameraLost, setCameraLost] = useState(false);
  const [zones, setZones] = useState(['north', 'south', 'east', 'west']);
  const [zonePolys, setZonePolys] = useState({});
  const [phoneUrl, setPhoneUrl] = useState(defaultPhoneUrl || 'http://admin:admin@PHONE-IP:8081/video');
  const [lastSignal, setLastSignal] = useState(null);

  // Uploaded video selection & upload state
  const [videos, setVideos] = useState([]);
  const [selectedVideo, setSelectedVideo] = useState('street.mp4');
  const [uploading, setUploading] = useState(false);

  // Interactive zone editor state
  const [editingZones, setEditingZones] = useState(false);
  const [selectedApproach, setSelectedApproach] = useState('north');
  const [draftRect, setDraftRect] = useState(null);
  const [zoneStatus, setZoneStatus] = useState('');

  useEffect(() => {
    if (defaultPhoneUrl) setPhoneUrl(defaultPhoneUrl);
  }, [defaultPhoneUrl]);

  const loadZonesFromServer = useCallback(() => {
    fetch(apiUrl(`/api/zones/${zoneTarget}`))
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (json?.zones) {
          setZonePolys(json.zones);
          const keys = Object.keys(json.zones);
          if (keys.length) setZones(keys);
        }
      })
      .catch(() => {});
  }, [zoneTarget]);

  const loadVideos = useCallback(() => {
    if (mode !== 'video') return;
    fetch(apiUrl('/api/videos'))
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (json?.videos) {
          setVideos(json.videos);
          if (json.default && !json.videos.some((v) => v.id === selectedVideo)) {
            setSelectedVideo(json.default);
          }
        }
      })
      .catch(() => {});
  }, [mode, selectedVideo]);

  useEffect(() => {
    loadZonesFromServer();
    loadVideos();
  }, [zoneTarget, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const disconnect = useCallback(() => {
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore close errors
      }
      wsRef.current = null;
    }
    setStatus('idle');
    setMessage('');
  }, []);

  const connect = useCallback(
    (overrideVideo) => {
      disconnect();
      const targetVideo = overrideVideo ?? selectedVideo;
      setStatus('loading');
      setMessage(
        mode === 'live'
          ? 'Connecting to live IP camera…'
          : `Starting YOLO11 stream for ${targetVideo}…`
      );
      setCameraLost(false);

      const ws = new WebSocket(buildWsUrl(mode, phoneUrl, targetVideo));
      wsRef.current = ws;

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'status') {
            setStatus(msg.status || 'running');
            setMessage(msg.message || '');
            if (msg.zones?.length) setZones(msg.zones);
            if (msg.zonePolys) setZonePolys(msg.zonePolys);
          } else if (msg.type === 'error') {
            setStatus('error');
            setMessage(msg.message || 'Stream error');
          } else if (msg.type === 'ended') {
            setStatus('ended');
            setMessage(msg.message || 'Video ended.');
          } else if (msg.type === 'frame') {
            setStatus('running');
            if (msg.image) setImage(`data:image/jpeg;base64,${msg.image}`);
            setFps(Number(msg.fps ?? 0));
            setTimeSec(Number(msg.t ?? 0));
            setCameraLost(Boolean(msg.cameraLost));
            if (msg.zones?.length) setZones(msg.zones);
            setLastSignal(msg.signal || null);
            onTelemetry({
              source: mode,
              signal: msg.signal,
              t: Number(msg.t ?? 0),
              fps: Number(msg.fps ?? 0),
              cameraLost: Boolean(msg.cameraLost),
            });
          }
        } catch {
          // ignore malformed packets
        }
      };

      ws.onerror = () => {
        setStatus('error');
        setMessage('WebSocket connection failed. Start backend/backend_server.py or set VITE_API_BASE to a hosted backend.');
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
          setStatus((prev) => (prev === 'error' || prev === 'ended' ? prev : 'idle'));
        }
      };
    },
    [disconnect, mode, onTelemetry, phoneUrl, selectedVideo]
  );

  useEffect(() => {
    setImage('');
    setLastSignal(null);
    setCameraLost(false);
    setEditingZones(false);
    setZoneStatus('');
    if (mode === 'video') {
      connect(selectedVideo);
    } else {
      disconnect();
    }
    return () => disconnect();
  }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const sendControl = (action, extra = {}) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ action, ...extra }));
      if (action === 'pause') setStatus('paused');
      if (action === 'resume' || action === 'restart') setStatus('running');
    }
  };

  const triggerEmergency = (phase) => {
    sendControl('emergency', { phase });
  };

  const handleVideoChange = (nextId) => {
    setSelectedVideo(nextId);
    connect(nextId);
  };

  const handleFileUpload = async (file) => {
    if (!file) return;
    setUploading(true);
    setMessage(`Uploading ${file.name}…`);
    try {
      const res = await fetch(
        apiUrl(`/api/videos/upload?filename=${encodeURIComponent(file.name)}`),
        {
          method: 'POST',
          headers: { 'Content-Type': file.type || 'application/octet-stream' },
          body: file,
        }
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      await loadVideos();
      setSelectedVideo(json.video.id);
      setMessage(`Uploaded ${json.video.name} (${json.video.sizeMb} MB).`);
      connect(json.video.id);
    } catch (err) {
      setMessage(`Upload failed: ${err.message}`);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Interactive rectangle zone drawing over the feed
  const getNormPoint = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: clamp01((event.clientX - rect.left) / rect.width),
      y: clamp01((event.clientY - rect.top) / rect.height),
    };
  };

  const beginCornerDrag = (event, approach, cornerIdx) => {
    if (!editingZones) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setSelectedApproach(approach);
    dragCornerRef.current = { approach, cornerIdx };
  };

  const beginDraw = (event) => {
    if (!editingZones || dragCornerRef.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const pt = getNormPoint(event);
    drawStartRef.current = pt;
    setDraftRect({ x: pt.x, y: pt.y, width: 0, height: 0 });
  };

  const moveDraw = (event) => {
    if (!editingZones) return;
    if (dragCornerRef.current) {
      const pt = getNormPoint(event);
      const { approach, cornerIdx } = dragCornerRef.current;
      setZonePolys((prev) => {
        const poly = prev[approach];
        if (!Array.isArray(poly)) return prev;
        const nextPoly = poly.map((coord, i) =>
          i === cornerIdx ? [Number(pt.x.toFixed(4)), Number(pt.y.toFixed(4))] : coord
        );
        return { ...prev, [approach]: nextPoly };
      });
      return;
    }
    if (!drawStartRef.current) return;
    const pt = getNormPoint(event);
    const s = drawStartRef.current;
    setDraftRect({
      x: Math.min(s.x, pt.x),
      y: Math.min(s.y, pt.y),
      width: Math.abs(pt.x - s.x),
      height: Math.abs(pt.y - s.y),
    });
  };

  const finishDraw = (event) => {
    if (!editingZones) return;
    if (dragCornerRef.current) {
      const { approach } = dragCornerRef.current;
      dragCornerRef.current = null;
      setZoneStatus(`Adjusted ${approach.toUpperCase()} polygon corner — click Save zones to apply.`);
      return;
    }
    if (!drawStartRef.current) return;
    const pt = getNormPoint(event);
    const s = drawStartRef.current;
    const nextRect = {
      x: Math.min(s.x, pt.x),
      y: Math.min(s.y, pt.y),
      width: Math.abs(pt.x - s.x),
      height: Math.abs(pt.y - s.y),
    };
    drawStartRef.current = null;
    setDraftRect(null);
    if (nextRect.width >= 0.03 && nextRect.height >= 0.03) {
      setZonePolys((prev) => ({ ...prev, [selectedApproach]: rectToPoly(nextRect) }));
      setZoneStatus(`Updated ${selectedApproach.toUpperCase()} — click Save zones to apply.`);
    }
  };

  const removeApproachZone = (approach) => {
    setZonePolys((prev) => {
      const next = { ...prev };
      delete next[approach];
      return next;
    });
    setZoneStatus(`Cleared ${approach.toUpperCase()} — click Save zones to persist.`);
  };

  const saveZonesToServer = async () => {
    setZoneStatus('Saving zones…');
    try {
      const res = await fetch(apiUrl(`/api/zones/${zoneTarget}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ zones: zonePolys }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setZonePolys(json.zones);
      const keys = Object.keys(json.zones);
      if (keys.length) setZones(keys);
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ action: 'reload_zones' }));
      }
      setZoneStatus(`Saved to ${zoneTarget}_zones.json and applied live.`);
    } catch (err) {
      setZoneStatus(`Save failed: ${err.message}`);
    }
  };

  const queues = lastSignal?.queues || {};
  const waits = lastSignal?.waits || {};

  return (
    <section
      className="traffic-monitor"
      aria-label={mode === 'live' ? 'Live IP camera YOLO stream' : 'Uploaded video YOLO stream'}
    >
      <div className="monitor-section">
        <div className="monitor-heading">
          <h2>{mode === 'live' ? 'Live IP camera (YOLO11)' : 'Uploaded street video (YOLO11)'}</h2>
          <span>
            {status === 'running' ? `${fps.toFixed(1)} FPS · ${timeSec.toFixed(1)}s` : status.toUpperCase()}
          </span>
        </div>

        {mode === 'video' && (
          <div className="video-source-bar">
            <select
              className="video-select"
              value={selectedVideo}
              onChange={(event) => handleVideoChange(event.target.value)}
              aria-label="Choose video clip"
            >
              {videos.length === 0 && <option value="street.mp4">street.mp4</option>}
              {videos.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.uploaded ? `Uploaded: ${v.name}` : v.name} ({v.sizeMb} MB)
                </option>
              ))}
            </select>
            <input
              ref={fileInputRef}
              type="file"
              accept="video/mp4,video/webm,video/quicktime,video/*"
              className="hidden-file-input"
              onChange={(e) => handleFileUpload(e.target.files?.[0])}
            />
            <button
              type="button"
              className="btn"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploading ? 'Uploading…' : 'Upload clip'}
            </button>
          </div>
        )}

        {mode === 'live' && (
          <form
            className="live-url-form"
            onSubmit={(event) => {
              event.preventDefault();
              connect();
            }}
          >
            <input
              type="text"
              value={phoneUrl}
              onChange={(event) => setPhoneUrl(event.target.value)}
              placeholder="http://admin:admin@PHONE-IP:8081/video"
              aria-label="Phone IP camera MJPEG URL"
            />
            {status === 'running' || status === 'loading' ? (
              <button className="btn" type="button" onClick={disconnect}>
                Disconnect
              </button>
            ) : (
              <button className="btn primary" type="submit">
                Connect camera
              </button>
            )}
          </form>
        )}

        <div
          className={`stream-viewport ${editingZones ? 'zone-edit-cursor' : ''}`}
          onPointerDown={beginDraw}
          onPointerMove={moveDraw}
          onPointerUp={finishDraw}
          onPointerCancel={finishDraw}
        >
          {image && !cameraLost ? (
            <img
              src={image}
              alt="YOLO annotated traffic feed"
              className="stream-image"
              draggable={false}
            />
          ) : (
            <div className="camera-offline stream-placeholder" role="status">
              <strong>
                {cameraLost
                  ? 'Camera signal lost'
                  : status === 'loading'
                    ? 'Starting YOLO11 tracker…'
                    : status === 'error'
                      ? 'Stream unavailable'
                      : mode === 'live'
                        ? 'Enter phone camera URL'
                        : 'Video stream stopped'}
              </strong>
              <span>
                {cameraLost
                  ? 'Controller automatically switched to fixed-time fallback mode.'
                  : message ||
                    (mode === 'live'
                      ? 'Start IP Camera Lite on the same Wi-Fi and click Connect camera.'
                      : 'Click Start stream to analyze the selected video with ByteTrack.')}
              </span>
            </div>
          )}

          {editingZones && (
            <svg
              className="zone-editor-svg"
              viewBox="0 0 1 1"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {Object.entries(zonePolys).map(([approach, pts]) => {
                if (!Array.isArray(pts) || pts.length < 3) return null;
                const active = approach === selectedApproach;
                return (
                  <g key={approach}>
                    <polygon
                      points={pts.map(([x, y]) => `${x},${y}`).join(' ')}
                      className={`editor-poly ${active ? 'selected' : ''}`}
                    />
                    {pts.map(([x, y], idx) => (
                      <circle
                        key={`${approach}-${idx}`}
                        cx={x}
                        cy={y}
                        r={active ? 0.017 : 0.012}
                        className={`editor-handle ${active ? 'selected' : ''}`}
                        onPointerDown={(e) => beginCornerDrag(e, approach, idx)}
                      />
                    ))}
                  </g>
                );
              })}
              {draftRect && (
                <rect
                  x={draftRect.x}
                  y={draftRect.y}
                  width={draftRect.width}
                  height={draftRect.height}
                  className="editor-draft"
                />
              )}
            </svg>
          )}

          {status === 'running' && (
            <span className={`camera-live-label ${cameraLost ? 'lost-pill' : ''}`}>
              {editingZones ? `DRAW ${selectedApproach.toUpperCase()}` : cameraLost ? 'FALLBACK' : 'LIVE YOLO'}
            </span>
          )}
        </div>

        <div className="media-toolbar">
          <div className="media-btn-group">
            {mode === 'video' && (
              <>
                {status === 'running' ? (
                  <button className="btn" type="button" onClick={() => sendControl('pause')}>
                    Pause
                  </button>
                ) : status === 'paused' ? (
                  <button className="btn primary" type="button" onClick={() => sendControl('resume')}>
                    Resume
                  </button>
                ) : (
                  <button className="btn primary" type="button" onClick={() => connect()}>
                    Start stream
                  </button>
                )}
                <button
                  className="btn"
                  type="button"
                  onClick={() =>
                    wsRef.current?.readyState === WebSocket.OPEN ? sendControl('restart') : connect()
                  }
                >
                  Restart
                </button>
              </>
            )}
            <button
              className={`btn ${editingZones ? 'primary' : ''}`}
              type="button"
              onClick={() => {
                setEditingZones((prev) => !prev);
                setZoneStatus('');
              }}
            >
              {editingZones ? 'Done editing' : 'Edit zones'}
            </button>
            {status === 'running' && (
              <>
                <button
                  className={`btn danger emergency-inline ${lastSignal?.pendingPriority === 'NS' ? 'pending' : ''}`}
                  type="button"
                  onClick={() => triggerEmergency('NS')}
                >
                  Emergency NS
                </button>
                <button
                  className={`btn danger emergency-inline ${lastSignal?.pendingPriority === 'EW' ? 'pending' : ''}`}
                  type="button"
                  onClick={() => triggerEmergency('EW')}
                >
                  Emergency EW
                </button>
              </>
            )}
          </div>
          {message && status !== 'running' && <small className="muted-copy">{message}</small>}
        </div>

        {editingZones && (
          <div className="zone-editor-bar">
            <div className="zone-approach-pills">
              {ALL_APPROACHES.map((approach) => (
                <button
                  key={approach}
                  type="button"
                  className={selectedApproach === approach ? 'active' : ''}
                  onClick={() => setSelectedApproach(approach)}
                >
                  {approach.toUpperCase()}
                  {zonePolys[approach] ? ' ✓' : ''}
                </button>
              ))}
            </div>
            <div className="zone-editor-actions">
              <button
                type="button"
                className="btn"
                onClick={() => removeApproachZone(selectedApproach)}
                disabled={!zonePolys[selectedApproach]}
              >
                Clear {selectedApproach}
              </button>
              <button type="button" className="btn primary" onClick={saveZonesToServer}>
                Save zones
              </button>
            </div>
            <small className="muted-copy">
              {zoneStatus || `Drag a box on the feed above to define the ${selectedApproach.toUpperCase()} queue zone.`}
            </small>
          </div>
        )}
      </div>

      <div className="monitor-section">
        <div className="monitor-heading">
          <h2>Detected approach queues</h2>
          <span>{zones.length} ZONES</span>
        </div>
        <div className="lane-tracker-grid">
          {zones.map((zone) => {
            const count = Math.round(Number(queues[zone] ?? 0));
            const wait = Number(waits[zone] ?? 0);
            return (
              <article key={zone} className="lane-tracker-card">
                <div>
                  <span className="lane-tracker-label">{zone.toUpperCase()}</span>
                  <strong className="lane-tracker-count">{count}<small> veh</small></strong>
                </div>
                <div className="lane-tracker-meter">
                  <span style={{ width: `${Math.min(100, (count / 10) * 100)}%` }} />
                </div>
                <span className="lane-tracker-green">wait {wait.toFixed(0)}s</span>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
