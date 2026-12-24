# Simulation

Read this only when asked to project how attributes evolve over time, compare builds, or find
a time-to-kill.

1. **Gather inputs.** Which attributes start at what values, which effects are applied and when,
   and the time window.
2. **Run the simulator** bundled with this skill:
   ```bash
   python3 <this skill's directory>/scripts/simulate.py \
     --config <config.yaml> \
     --duration <seconds> \
     --timestep <seconds>
   ```
   The config defines the starting attributes and a timeline of effect applications. Its format
   is in `references/simulation-config.md`.
3. **Present results.** Show a time-series table of attribute values. Offer a CSV or a
   spreadsheet export when the user wants deeper analysis (see `references/spreadsheets.md`).
4. **Interpret.** Do not just print numbers. Say what happens: "Health reaches 0 at t = 8.5 under
   this poison, so the character dies before the heal at t = 10. Lower the poison damage or
   bring the heal forward."

## Periodic timing in the config

- The simulator follows the spec's periodic timing (§9.3): execution n fires at
  `apply_at + n * period`, and an execution due at the instant of expiry still fires. A periodic
  effect with `duration: D` and `period: P` executes `floor(D / P)` times;
  `execute_on_application: true` adds one more, at `apply_at`.
- "A poison that does 8 damage per second for 12 seconds" is 12 executions, 96 damage:
  `period: 1.0`, `duration: 12.0`, `execute_on_application: false`, executions at t = 1 to 12.
  With `execute_on_application: true` the same effect executes 13 times (t = 0 to 12) for 104
  damage, which is not what the phrase means.
- If the first tick must land at once and the total must stay 12, use
  `execute_on_application: true` with `duration: 11.0` (t = 0 to 11). Say which reading you chose.
- For a lasting effect without a period, `execute_on_application` does not matter: the modifiers
  apply while the effect is active.
