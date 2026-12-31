"""Closed-loop queue simulation: cars leave only on green, so the signal changes waiting time."""
import random
import controller
from controller import Controller, PHASES

# equal fixed green (8-45 s) with the lowest average wait for each scenario
BEST_FIXED = {"Balanced": 11, "Skewed": 18, "Heavy north": 45}

# vehicles per second on each approach (assumed values, replace with real counts)
SCENARIOS = {
    "Balanced":   dict(north=.15, south=.15, east=.15, west=.15),
    "Skewed":     dict(north=.30, south=.10, east=.08, west=.08),
    "Heavy north": dict(north=.45, south=.12, east=.10, west=.10),
}

def run(rates, adaptive, seed, seconds=900):
    rng = random.Random(seed)   # same seed = identical arrivals for both controllers
    c = Controller(adaptive)
    queue = {a: [] for a in rates}
    credit = dict.fromkeys(rates, 0.0)
    waits = []
    for t in range(seconds):
        for a, r in rates.items():
            if rng.random() < r:
                queue[a].append(t)
        c.tick(1, {a: len(q) for a, q in queue.items()})
        for a in rates:
            green = c.state == "GREEN" and a in PHASES[c.phase] and c.elapsed >= 2
            credit[a] = credit[a] + 1.0 if green else 0.0   # 2 lanes, about 1 veh/s
            while credit[a] >= 1 and queue[a]:
                waits.append(t - queue[a].pop(0))
                credit[a] -= 1
            credit[a] = min(credit[a], 1.0)
    waits += [seconds - t for q in queue.values() for t in q]  # count the stranded cars too
    return sum(waits) / len(waits), max(waits)

def main():
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    results = {}
    for name, rates in SCENARIOS.items():
        controller.FIXED_GREEN = BEST_FIXED[name]
        for adaptive in (False, True):
            runs = [run(rates, adaptive, s) for s in range(30)]
            results[name, adaptive] = [sum(x) / len(x) for x in zip(*runs)]
        f, a = results[name, False], results[name, True]
        print(f"{name:12} avg wait {f[0]:6.1f} -> {a[0]:6.1f} s ({100*(1-a[0]/f[0]):+.0f}% better) | worst {f[1]:.0f} -> {a[1]:.0f} s")

    fig, axes = plt.subplots(1, 2, figsize=(10, 4))
    for ax, i, title in zip(axes, (0, 1), ("Average wait (s)", "Worst wait (s)")):
        for adaptive, off, label in ((False, -.2, "Best fixed"), (True, .2, "Adaptive")):
            ax.bar([k + off for k in range(3)], [results[n, adaptive][i] for n in SCENARIOS], .4, label=label)
        ax.set_xticks(range(3), list(SCENARIOS))
        ax.set_title(title)
        ax.legend()
    fig.suptitle("Simulated, 15 min per run, mean of 30 seeds")
    fig.tight_layout()
    fig.savefig("comparison.png", dpi=150)

if __name__ == "__main__":
    main()
