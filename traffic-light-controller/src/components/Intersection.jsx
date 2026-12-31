import React from 'react';
import { computeGreenTime } from '../traffic/controller';
import SignalHead from './SignalHead';

const PHASE_LABEL = {
  GREEN: 'GREEN',
  YELLOW: 'YELLOW',
  ALL_RED: 'ALL RED',
};

const NS_EW_APPROACHES = [
  { id: 'north', label: 'North', phase: 'NS' },
  { id: 'east', label: 'East', phase: 'EW' },
  { id: 'south', label: 'South', phase: 'NS' },
  { id: 'west', label: 'West', phase: 'EW' },
];

function Approach({ label, count, light, footText, isCurrent }) {
  return (
    <div className={`approach ${isCurrent ? 'is-current' : ''}`}>
      <div className="approach-top">
        <span className="approach-name">{label}</span>
        <span className={`approach-count ${count > 0 ? 'has' : ''}`}>
          {count} <small>veh</small>
        </span>
      </div>

      <SignalHead light={light} />

      <div className="queue" aria-hidden="true">
        {Array.from({ length: Math.min(count, 14) }).map((_, i) => (
          <span key={i} className="car" />
        ))}
      </div>

      <div className="approach-foot">{footText}</div>
    </div>
  );
}

export default function Intersection({ state, phaseTelemetry }) {
  const R = 46;
  const C = 2 * Math.PI * R;

  if (phaseTelemetry) {
    const activePhase = phaseTelemetry.phase || 'NS';
    const signalState = phaseTelemetry.state || 'ALL_RED';
    const remaining = Number(phaseTelemetry.remaining ?? 0);
    const target = Number(phaseTelemetry.target ?? (signalState === 'YELLOW' ? 3 : signalState === 'ALL_RED' ? 2 : 8));
    const frac = target > 0 ? Math.min(1, Math.max(0, remaining / target)) : 0;
    const queues = phaseTelemetry.queues || {};
    const waitAge = phaseTelemetry.wait_age || {};

    return (
      <div className="intersection intersection-nsew">
        {NS_EW_APPROACHES.map((approach) => {
          const isCurrent = signalState !== 'ALL_RED' && approach.phase === activePhase;
          const light = !isCurrent
            ? 'red'
            : signalState === 'GREEN'
              ? 'green'
              : signalState === 'YELLOW'
                ? 'yellow'
                : 'red';
          const count = Math.max(0, Math.round(Number(queues[approach.id] ?? 0)));
          const wait = Number(waitAge[approach.id] ?? phaseTelemetry.waits?.[approach.id] ?? 0);
          return (
            <Approach
              key={approach.id}
              label={approach.label}
              count={count}
              light={light}
              isCurrent={isCurrent}
              footText={wait > 0 ? `wait ~${wait.toFixed(0)}s` : `${approach.phase} phase`}
            />
          );
        })}

        <div className="hub">
          <svg className="ring" viewBox="0 0 120 120">
            <circle cx="60" cy="60" r={R} className="ring-track" />
            <circle
              cx="60"
              cy="60"
              r={R}
              className={`ring-progress phase-${signalState.toLowerCase()}`}
              strokeDasharray={C}
              strokeDashoffset={C * (1 - frac)}
              transform="rotate(-90 60 60)"
            />
          </svg>
          <div className="hub-inner">
            <span className={`hub-phase phase-${signalState.toLowerCase()}`}>
              {PHASE_LABEL[signalState] || signalState}
            </span>
            <span className="hub-time">{remaining.toFixed(1)}s</span>
            <span className="hub-lane">
              {signalState === 'ALL_RED' ? 'CLEARANCE' : `${activePhase} PHASE`}
            </span>
          </div>
        </div>
      </div>
    );
  }

  const {
    lanes,
    laneDefinitions,
    current,
    phase,
    remaining,
    phaseDuration,
    config,
  } = state;
  const activeId = current >= 0 ? laneDefinitions[current].id : null;
  const frac = phaseDuration > 0 ? remaining / phaseDuration : 0;

  return (
    <div className="intersection">
      {laneDefinitions.map((lane) => {
        const isCurrent = phase !== 'ALL_RED' && lane.id === activeId;
        const light = !isCurrent
          ? 'red'
          : phase === 'GREEN'
            ? 'green'
            : phase === 'YELLOW'
              ? 'yellow'
              : 'red';
        const count = Math.ceil(lanes[lane.id].vehicles);
        const recommendedGreen = computeGreenTime(count, config);

        return (
          <Approach
            key={lane.id}
            label={lane.label}
            count={count}
            light={light}
            isCurrent={isCurrent}
            footText={`${recommendedGreen}s recommended`}
          />
        );
      })}

      <div className="hub">
        <svg className="ring" viewBox="0 0 120 120">
          <circle cx="60" cy="60" r={R} className="ring-track" />
          <circle
            cx="60"
            cy="60"
            r={R}
            className={`ring-progress phase-${phase.toLowerCase()}`}
            strokeDasharray={C}
            strokeDashoffset={C * (1 - frac)}
            transform="rotate(-90 60 60)"
          />
        </svg>
        <div className="hub-inner">
          <span className={`hub-phase phase-${phase.toLowerCase()}`}>
            {PHASE_LABEL[phase]}
          </span>
          <span className="hub-time">{remaining.toFixed(1)}s</span>
          <span className="hub-lane">
            {phase === 'ALL_RED' ? 'CLEARANCE' : laneDefinitions[current].label}
          </span>
        </div>
      </div>
    </div>
  );
}
