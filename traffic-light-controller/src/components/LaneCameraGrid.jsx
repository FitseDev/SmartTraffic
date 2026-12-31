import React, { useEffect, useRef, useState } from 'react';
import { computeGreenTime } from '../traffic/controller';

function CameraPanel({ cameraNumber }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const sessionRef = useRef(0);
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');

  const releaseCamera = () => {
    sessionRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  };

  const stopCamera = () => {
    releaseCamera();
    setStatus('idle');
    setError('');
  };

  const startCamera = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera access requires HTTPS or localhost in a supported browser.');
      setStatus('error');
      return;
    }

    const session = ++sessionRef.current;
    setStatus('loading');
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      if (session !== sessionRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      streamRef.current = stream;
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      setStatus('running');
    } catch (cameraError) {
      if (session === sessionRef.current) {
        streamRef.current?.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        if (videoRef.current) videoRef.current.srcObject = null;
        setError(`Could not start camera: ${cameraError.message}`);
        setStatus('error');
      }
    }
  };

  useEffect(() => () => {
    sessionRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  return (
    <article className="camera-panel">
      <header className="camera-panel-heading">
        <strong>Camera {String(cameraNumber).padStart(2, '0')}</strong>
        <button
          className="camera-toggle"
          type="button"
          onClick={status === 'running' ? stopCamera : status === 'loading' ? stopCamera : startCamera}
        >
          {status === 'running'
            ? 'Stop'
            : status === 'loading'
              ? 'Cancel'
              : 'Start camera'}
        </button>
      </header>
      <div className="camera-view">
        <video
          ref={videoRef}
          className={`camera-video ${status === 'running' ? '' : 'hidden'}`}
          muted
          playsInline
          autoPlay
          aria-label={`Live view from camera ${cameraNumber}`}
        />
        {status !== 'running' && (
          <div className="camera-offline" role="status">
            <strong>{status === 'loading' ? 'Starting camera…' : 'Camera is off'}</strong>
            <span>
              {status === 'loading'
                ? 'Waiting for camera permission'
                : 'Start this view to show its live camera feed'}
            </span>
          </div>
        )}
        {status === 'running' && <span className="camera-live-label">LIVE</span>}
      </div>
      {error && <p className="camera-error" role="alert">{error}</p>}
      <footer className="camera-panel-footer">Live local camera preview</footer>
    </article>
  );
}

function LaneTracker({ lane, vehicles, config }) {
  const count = Math.round(vehicles);
  const greenTime = computeGreenTime(count, config);

  return (
    <article className="lane-tracker-card">
      <div>
        <span className="lane-tracker-label">{lane.label}</span>
        <strong className="lane-tracker-count">{count}<small> veh</small></strong>
      </div>
      <div className="lane-tracker-meter" aria-label={`${count} vehicles waiting`}>
        <span style={{ width: `${Math.min(count, 40) / 40 * 100}%` }} />
      </div>
      <span className="lane-tracker-green">{greenTime}s green</span>
    </article>
  );
}

export default function LaneCameraGrid({
  cameras,
  laneDefinitions,
  lanes,
  config,
}) {
  return (
    <section className="traffic-monitor" aria-label="Camera panels and lane tracker">
      <div className="monitor-section">
        <div className="monitor-heading">
          <h2>Camera panels</h2>
          <span>{cameras} {cameras === 1 ? 'CAMERA' : 'CAMERAS'}</span>
        </div>
        <div
          className="camera-grid"
          style={{ '--camera-columns': Math.ceil(Math.sqrt(cameras)) }}
        >
          {Array.from({ length: cameras }, (_, index) => (
            <CameraPanel key={index} cameraNumber={index + 1} />
          ))}
        </div>
      </div>
      <div className="monitor-section">
        <div className="monitor-heading">
          <h2>Lane tracker</h2>
          <span>{laneDefinitions.length} {laneDefinitions.length === 1 ? 'LANE' : 'LANES'}</span>
        </div>
        <div className="lane-tracker-grid">
          {laneDefinitions.map((lane) => (
            <LaneTracker
              key={lane.id}
              lane={lane}
              vehicles={lanes[lane.id].vehicles}
              config={config}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
