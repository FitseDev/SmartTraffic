# Smarter adaptive traffic controller upgrade

This patch replaces three files: `controller.py`, `blender_scene.py`, and
`dashboard_blender.py`. It preserves the existing controller API and the current
NS/EW phase design, so it does not require a new architecture.

## What the new controller does

- **Combined queue pressure:** both approaches in a phase contribute to its green-time target. The older controller only used the single largest queue.
- **Persistent queue awareness:** a capped age bonus helps a continuously queued approach influence timing. This is an approach-level estimate, not exact per-vehicle waiting time.
- **Dynamic green extension:** the target is re-evaluated while green. If demand grows, the target can extend, but it remains capped at 45 seconds.
- **Gap-out:** if both active approaches become empty and the opposing phase has traffic, it moves into yellow after the minimum green.
- **Fairness cap:** when the opposing phase has demand, a green phase cannot run beyond 45 seconds.
- **Explainable decisions:** each telemetry tick includes decision reason, NS/EW pressure scores, and approach queue-age estimates. The dashboard displays them.
- **Fixed-time mode remains available** for comparison.

This is a rule-based adaptive controller, not machine learning or AI. It is more explainable and easier to validate in a hackathon demo.

## Apply safely

From `~/Projects/SmartTrafficCrowded/ZipSmart`, back up your files:

```bash
cp controller.py controller.py.before_smart
cp blender_scene.py blender_scene.py.before_smart
cp dashboard_blender.py dashboard_blender.py.before_smart
```

Extract this ZIP into `~/Projects/SmartTrafficCrowded`, overwriting those three files.

## Test

Generate a short render first:

```bash
SIM_SECONDS=20 STEP=5 blender -b -P blender_scene.py -- adaptive
```

Then run the dashboard:

```bash
streamlit run dashboard_blender.py -- render/adaptive
```

The dashboard will show a controller explanation and relative NS/EW pressure scores.

Run the separate simulator benchmark with:

```bash
python simulate.py
```

The benchmark uses assumed arrival rates and a simplified queue model. Treat its output as a repeatable simulation comparison, not real-world traffic performance.
