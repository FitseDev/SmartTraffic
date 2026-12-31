import React, { useEffect, useRef, useState } from 'react';
import { LANES } from '../traffic/controller';

const VEHICLE_CLASSES = new Set(['car', 'truck', 'bus', 'motorcycle']);
const EMPTY_COUNTS = Object.fromEntries(LANES.map((lane) => [lane.id, 0]));
const INITIAL_ZONES = {
  N: { x: 0.34, y: 0.02, width: 0.32, height: 0.3 },
  E: { x: 0.68, y: 0.34, width: 0.3, height: 0.32 },
  S: { x: 0.34, y: 0.68, width: 0.32, height: 0.3 },
  W: { x: 0.02, y: 0.34, width: 0.3, height: 0.32 },
};

const clamp = (value) => Math.min(1, Math.max(0, value));

function containsPoint(zone, x, y) {
  return (
    x >= zone.x &&
    x <= zone.x + zone.width &&
    y >= zone.y &&
    y <= zone.y + zone.height
  );
}

export default function CameraDetector({ active, onActivate, onCounts }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const modelRef = useRef(null);
  const modelPromiseRef = useRef(null);
  const timerRef = useRef(null);
  const sessionRef = useRef(0);
  const lastCountsRef = useRef('');
  const drawStartRef = useRef(null);
  const zonesRef = useRef(INITIAL_ZONES);
  const tracksRef = useRef([]);
  const nextTrackIdRef = useRef(1);
  const onCountsRef = useRef(onCounts);
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');
  const [zones, setZones] = useState(INITIAL_ZONES);
  const [selectedLane, setSelectedLane] = useState('N');
  const [draftZone, setDraftZone] = useState(null);
  const [trackedVehicles, setTrackedVehicles] = useState([]);
  const [videoSize, setVideoSize] = useState(null);
  onCountsRef.current = onCounts;

  const releaseCamera = () => {
    sessionRef.current += 1;
    window.clearTimeout(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  };

  const stopCamera = () => {
    releaseCamera();
    setStatus('idle');
    setError('');
    setTrackedVehicles([]);
    tracksRef.current = [];
    setVideoSize(null);
    lastCountsRef.current = '';
    onCountsRef.current(EMPTY_COUNTS);
  };

  const startCamera = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera access requires HTTPS or localhost in a supported browser.');
      setStatus('error');
      return;
    }

    onActivate();
    releaseCamera();
    const session = sessionRef.current;
    setStatus('loading');
    setError('');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
      });

      if (session !== sessionRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      streamRef.current = stream;
      const video = videoRef.current;
      video.srcObject = stream;
      await video.play();
      setVideoSize({ width: video.videoWidth, height: video.videoHeight });

      if (!modelRef.current) {
        if (!modelPromiseRef.current) {
          modelPromiseRef.current = (async () => {
            const [cocoSsd, tf] = await Promise.all([
              import('@tensorflow-models/coco-ssd'),
              import('@tensorflow/tfjs'),
            ]);
            await tf.ready();
            return cocoSsd.load({ base: 'lite_mobilenet_v2' });
          })();
        }
        modelRef.current = await modelPromiseRef.current;
      }

      if (session !== sessionRef.current) return;
      setStatus('running');

      const detectFrame = async () => {
        if (session !== sessionRef.current || !video.videoWidth) return;
        const predictions = await modelRef.current.detect(video, 20, 0.45);
        const vehicles = predictions.filter(
          (prediction) => VEHICLE_CLASSES.has(prediction.class)
        );
        const counts = { ...EMPTY_COUNTS };
        const unmatchedTracks = new Set(tracksRef.current.map((track) => track.id));
        const currentTracks = vehicles.map((vehicle) => {
          const [x, y, width, height] = vehicle.bbox;
          const center = {
            x: (x + width / 2) / video.videoWidth,
            y: (y + height / 2) / video.videoHeight,
          };
          let closest = null;
          let closestDistance = 0.14;

          for (const track of tracksRef.current) {
            if (!unmatchedTracks.has(track.id) || track.class !== vehicle.class) continue;
            const previous = track.path[track.path.length - 1];
            const distance = Math.hypot(center.x - previous.x, center.y - previous.y);
            if (distance < closestDistance) {
              closest = track;
              closestDistance = distance;
            }
          }

          const id = closest?.id ?? nextTrackIdRef.current++;
          unmatchedTracks.delete(id);
          const path = [...(closest?.path || []), center].slice(-8);
          const [boxX, boxY, boxWidth, boxHeight] = vehicle.bbox;
          const lane = LANES.find((item) =>
            containsPoint(zonesRef.current[item.id], center.x, center.y)
          );
          if (lane) counts[lane.id] = Math.min(40, counts[lane.id] + 1);

          return {
            id,
            class: vehicle.class,
            bbox: vehicle.bbox,
            path,
            missed: 0,
            box: { x: boxX, y: boxY, width: boxWidth, height: boxHeight },
          };
        });
        const missingTracks = tracksRef.current
          .filter((track) => unmatchedTracks.has(track.id))
          .map((track) => ({ ...track, missed: track.missed + 1 }))
          .filter((track) => track.missed <= 2);
        const nextTracks = [...currentTracks, ...missingTracks];

        tracksRef.current = nextTracks;
        setTrackedVehicles(nextTracks);
        const signature = JSON.stringify(counts);
        if (signature !== lastCountsRef.current) {
          lastCountsRef.current = signature;
          onCountsRef.current(counts);
        }
        timerRef.current = window.setTimeout(detectFrame, 450);
      };

      detectFrame().catch((detectionError) => {
        if (session === sessionRef.current) {
          setError(`Vehicle detection stopped: ${detectionError.message}`);
          setStatus('error');
          releaseCamera();
        }
      });
    } catch (cameraError) {
      if (session === sessionRef.current) {
        setError(`Could not start camera detection: ${cameraError.message}`);
        setStatus('error');
        releaseCamera();
      }
    }
  };

  const getPosition = (event) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: clamp((event.clientX - bounds.left) / bounds.width),
      y: clamp((event.clientY - bounds.top) / bounds.height),
    };
  };

  const beginZone = (event) => {
    if (status !== 'running') return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = getPosition(event);
    drawStartRef.current = point;
    setDraftZone({ ...point, width: 0, height: 0 });
  };

  const moveZone = (event) => {
    if (!drawStartRef.current) return;
    const point = getPosition(event);
    const start = drawStartRef.current;
    setDraftZone({
      x: Math.min(start.x, point.x),
      y: Math.min(start.y, point.y),
      width: Math.abs(point.x - start.x),
      height: Math.abs(point.y - start.y),
    });
  };

  const finishZone = (event) => {
    if (!drawStartRef.current) return;
    moveZone(event);
    const point = getPosition(event);
    const start = drawStartRef.current;
    const nextZone = {
      x: Math.min(start.x, point.x),
      y: Math.min(start.y, point.y),
      width: Math.abs(point.x - start.x),
      height: Math.abs(point.y - start.y),
    };
    if (nextZone.width >= 0.025 && nextZone.height >= 0.025) {
      const updatedZones = { ...zonesRef.current, [selectedLane]: nextZone };
      zonesRef.current = updatedZones;
      setZones(updatedZones);
    }
    drawStartRef.current = null;
    setDraftZone(null);
  };

  useEffect(() => {
    if (active) return;
    releaseCamera();
    if (status !== 'idle') {
      setStatus('idle');
      setError('');
      setTrackedVehicles([]);
      tracksRef.current = [];
      setVideoSize(null);
      lastCountsRef.current = '';
      onCountsRef.current(EMPTY_COUNTS);
    }
  }, [active]);

  useEffect(() => () => {
    sessionRef.current += 1;
    window.clearTimeout(timerRef.current);
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  return (
    <section className="camera-card">
      <div className="camera-heading">
        <div>
          <h2>Camera feed</h2>
        </div>
        {status === 'idle' || status === 'error' ? (
          <button className="btn primary camera-start" onClick={startCamera}>
            Start camera
          </button>
        ) : (
          <button className="btn camera-stop" onClick={stopCamera}>
            {status === 'loading' ? 'Cancel startup' : 'Stop camera'}
          </button>
        )}
      </div>
      {error && <p className="camera-error" role="alert">{error}</p>}
      <div
        className={`camera-frame ${status === 'running' ? 'camera-live' : ''}`}
        style={{ aspectRatio: videoSize ? `${videoSize.width} / ${videoSize.height}` : '16 / 9' }}
        onPointerDown={beginZone}
        onPointerMove={moveZone}
        onPointerUp={finishZone}
        onPointerCancel={finishZone}
        aria-label="Camera preview. Drag to define the selected lane's detection zone."
      >
        <video ref={videoRef} muted playsInline className={status === 'running' ? '' : 'video-hidden'} />
        {status !== 'running' && (
          <div className="camera-placeholder">
            <span className="camera-glyph" aria-hidden="true">◎</span>
            <strong>{status === 'loading' ? 'Starting camera' : 'Camera is off'}</strong>
            <span>
              {status === 'loading'
                ? 'Allow access to begin detection'
                : 'Start camera to track vehicles'}
            </span>
          </div>
        )}
        {status === 'loading' && (
          <div className="camera-loading-track" role="status">
            <span />
          </div>
        )}
        {status === 'running' && (
          <>
            {LANES.map((lane) => {
              const zone = lane.id === selectedLane && draftZone ? draftZone : zones[lane.id];
              return (
                <div
                  key={lane.id}
                  className={`camera-zone ${lane.id === selectedLane ? 'selected' : ''}`}
                  style={{
                    left: `${zone.x * 100}%`,
                    top: `${zone.y * 100}%`,
                    width: `${zone.width * 100}%`,
                    height: `${zone.height * 100}%`,
                  }}
                >
                  <span>{lane.label}</span>
                </div>
              );
            })}
            <svg
              className="tracking-trails"
              viewBox={`0 0 ${videoSize?.width || 1} ${videoSize?.height || 1}`}
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {trackedVehicles
                .filter((vehicle) => vehicle.path.length > 1)
                .map((vehicle) => (
                  <polyline
                    key={vehicle.id}
                    points={vehicle.path
                      .map((point) => `${point.x * videoSize.width},${point.y * videoSize.height}`)
                      .join(' ')}
                  />
                ))}
            </svg>
            {trackedVehicles.map((vehicle) => {
              const { x, y, width, height } = vehicle.box;
              return (
                <div
                  key={vehicle.id}
                  className={`vehicle-box ${vehicle.missed ? 'track-fading' : ''}`}
                  style={{
                    left: `${(x / (videoSize?.width || 1)) * 100}%`,
                    top: `${(y / (videoSize?.height || 1)) * 100}%`,
                    width: `${(width / (videoSize?.width || 1)) * 100}%`,
                    height: `${(height / (videoSize?.height || 1)) * 100}%`,
                    opacity: vehicle.missed ? 0.55 : 1,
                  }}
                >
                  <span>V{String(vehicle.id).padStart(2, '0')}</span>
                </div>
              );
            })}
          </>
        )}
      </div>
      {status === 'running' && (
        <>
          <div className="camera-lane-list">
            {LANES.map((lane) => (
              <button
                key={lane.id}
                className={`camera-lane ${selectedLane === lane.id ? 'active' : ''}`}
                onClick={() => setSelectedLane(lane.id)}
              >
                {lane.label}
              </button>
            ))}
          </div>
          <p className="camera-status" role="status">
            {trackedVehicles.filter((vehicle) => !vehicle.missed).length} vehicles tracked.
            {' '}Drag on the preview to set the {LANES.find((lane) => lane.id === selectedLane).label} zone.
          </p>
        </>
      )}
      <p className="camera-privacy">
        Local processing · Demo only, not for real signal control.
      </p>
    </section>
  );
}
