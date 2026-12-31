"""Pressure-aware adaptive traffic controller for the SmartTraffic simulation.

Queue-pressure heuristic; this is not a trained ML model. The public API stays
compatible with the existing Blender scene, simulator and dashboard.
"""

MIN_GREEN = 8.0
MAX_GREEN = 45.0
YELLOW = 3.0
ALL_RED = 2.0
FIXED_GREEN = 20.0
CAPACITY = 30

PHASES = {
    "NS": ("north", "south"),
    "EW": ("east", "west"),
}
APPROACHES = ("north", "south", "east", "west")


def other(phase):
    return "EW" if phase == "NS" else "NS"


class Controller:
    """Queue-aware controller with dynamic green extension and fairness caps."""

    def __init__(self, adaptive=True):
        self.adaptive = bool(adaptive)
        self.phase = "NS"
        self.state = "GREEN"
        self.elapsed = 0.0
        self.target = MIN_GREEN if self.adaptive else FIXED_GREEN
        self.wait_age = {approach: 0.0 for approach in APPROACHES}
        self.pending_priority = None
        self.last_reason = "Initial North-South phase"
        self.last_pressure = {"NS": 0.0, "EW": 0.0}

    def trigger_emergency(self, phase):
        """Request safe emergency pre-emption for NS or EW."""
        phase = str(phase or "").upper()
        if phase not in PHASES:
            return False
        if self.phase == phase and self.state == "GREEN":
            self.target = max(self.target, min(MAX_GREEN, self.elapsed + MIN_GREEN))
            self.pending_priority = None
            self.last_reason = f"Emergency priority holding {phase} green"
            return True
        self.pending_priority = phase
        if self.state == "GREEN":
            # Truncate remaining green smoothly into clearance.
            self.target = min(self.target, self.elapsed + 1.5)
        self.last_reason = f"Emergency pre-emption requested for {phase}"
        return True

    @staticmethod
    def _count(value):
        try:
            return max(0.0, float(value))
        except (TypeError, ValueError):
            return 0.0

    def _phase_pressure(self, phase, queues):
        approaches = PHASES[phase]
        counts = [self._count(queues.get(a, 0)) for a in approaches]
        total = sum(counts)
        largest = max(counts, default=0.0)
        oldest_wait = max((self.wait_age[a] for a in approaches), default=0.0)
        return total + 0.35 * largest + 0.025 * min(oldest_wait, 60.0)

    def green_time(self, queues, phase=None):
        """Estimate a phase duration from combined queues and persistent wait."""
        phase = phase or self.phase
        approaches = PHASES[phase]
        counts = [self._count(queues.get(a, 0)) for a in approaches]
        total = sum(counts)
        largest = max(counts, default=0.0)
        oldest_wait = max((self.wait_age[a] for a in approaches), default=0.0)

        # Both approaches contribute; the largest queue adds a small imbalance
        # bonus, and persistent demand adds a capped wait-age bonus.
        duration = MIN_GREEN + 1.8 * total + 0.7 * largest
        duration += 0.12 * min(oldest_wait, 60.0)
        return max(MIN_GREEN, min(MAX_GREEN, duration))

    def _go(self, state, reason=None):
        self.state = state
        self.elapsed = 0.0
        if reason:
            self.last_reason = reason

    def tick(self, dt, queues):
        """Advance the signal state using the latest queue counts."""
        """queues=None means the camera has failed: run plain fixed-time."""
        dt = max(0.0, float(dt))
        camera_ok = queues is not None
        queues = queues or {}

        # Approximate approach-level queue age. It resets when that approach
        # empties; it is not an individual vehicle's exact waiting time.
        for approach in APPROACHES:
            if self._count(queues.get(approach, 0)) > 0:
                self.wait_age[approach] += dt
            else:
                self.wait_age[approach] = 0.0

        self.last_pressure = {
            phase: round(self._phase_pressure(phase, queues), 2)
            for phase in ("NS", "EW")
        }
        self.elapsed += dt

        if self.state == "GREEN":
            if self.pending_priority and self.pending_priority != self.phase:
                if self.elapsed >= self.target:
                    self._go("YELLOW", f"Emergency clearance for {self.pending_priority}")
                return
            if not self.adaptive or not camera_ok:
                if self.elapsed >= FIXED_GREEN:
                    self._go("YELLOW", "Fixed-time green completed")
                return

            active_approaches = PHASES[self.phase]
            opposing_approaches = PHASES[other(self.phase)]
            mine = sum(self._count(queues.get(a, 0)) for a in active_approaches)
            theirs = sum(self._count(queues.get(a, 0)) for a in opposing_approaches)

            # Recalculate while green. New queue demand can extend service, but
            # the phase can never exceed MAX_GREEN when the other side is waiting.
            previous_target = self.target
            demand_target = self.green_time(queues, self.phase)
            self.target = min(MAX_GREEN, max(self.target, demand_target))
            if self.target > previous_target + 0.5:
                self.last_reason = "Green extended because queue pressure increased"

            if theirs > 0:
                if self.elapsed >= MAX_GREEN:
                    self._go("YELLOW", "Maximum-green fairness limit reached")
                elif self.elapsed >= MIN_GREEN and mine <= 0:
                    self._go("YELLOW", "Gap-out: active approaches are clear")
                elif self.elapsed >= self.target:
                    self._go("YELLOW", "Adaptive green target reached")

        elif self.state == "YELLOW" and self.elapsed >= YELLOW:
            self._go("ALL_RED", "Yellow clearance completed")

        elif self.state == "ALL_RED" and self.elapsed >= ALL_RED:
            if self.pending_priority in PHASES:
                self.phase = self.pending_priority
                self.pending_priority = None
                self.target = max(
                    MIN_GREEN + 4.0,
                    self.green_time(queues, self.phase) if self.adaptive and camera_ok else FIXED_GREEN,
                )
                self._go("GREEN", f"Emergency priority granted to {self.phase}")
            else:
                self.phase = other(self.phase)
                self.target = self.green_time(queues, self.phase) if self.adaptive and camera_ok else FIXED_GREEN
                self._go("GREEN", f"Granted green to {self.phase}")
