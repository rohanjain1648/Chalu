# Chalu (चालू)

**Chalu** (*चालू*, Hindi for "up and running") is an autonomous fault-recovery agent for electric-vehicle battery-swap stations. It takes a station from the first electrical anomaly in battery telemetry to a repair that has been **proven under sustained load**—guiding shop partners in Hindi, Hinglish, or English, dispatching technicians with parts lists only when a trip pays off, diverting incoming drivers before they arrive to empty racks, and enforcing deterministic electrical safety rules that neither a planner nor an LLM can bypass.

Built for **HackSmart 2.0 — Track 3 (*Station Back in Service*)**. Everything in the demo runs on a live, deterministic, physics-based simulation of 15 stations in East Delhi (`North 1`, `East 2`, `River 3`, `South 4`, and `Ring 5` feeders) with no external hardware, accounts, API keys, or database required.

![The station view in Chalu: on the left, the physical charging wall with a tripped main switch and all 24 chargers dark plus the inbound driver runway; in the middle, Bayesian cause probabilities, log-odds clues, expected-cost options in rupees, and the audited case log; on the right, the bilingual partner phone interface.](docs/images/station.png)

---

## Table of Contents

- [Core Insight: Batteries as Zero-Hardware Sensors](#core-insight-batteries-as-zero-hardware-sensors)
- [Quick Start & Run Modes](#quick-start--run-modes)
- [Interactive Demo Walkthrough](#interactive-demo-walkthrough)
- [Track 3 Requirements Coverage](#track-3-requirements-coverage)
- [System Architecture & Isolation Guarantees](#system-architecture--isolation-guarantees)
- [How Chalu Works: End-to-End Pipeline](#how-chalu-works-end-to-end-pipeline)
  - [1. Sensing & Pattern Recognition](#1-sensing--pattern-recognition)
  - [2. Bayesian Diagnosis Across 14 Causes](#2-bayesian-diagnosis-across-14-causes)
  - [3. 3-Step Decision-Theoretic Planner & Impact Forecasting](#3-3-step-decision-theoretic-planner--impact-forecasting)
  - [4. Safety Guard, 16 Fixed Steps & Independent Auditor](#4-safety-guard-16-fixed-steps--independent-auditor)
  - [5. Technician Dispatch & Driver Diversion](#5-technician-dispatch--driver-diversion)
  - [6. Load Verification, Reopen Watch & Event Sourcing](#6-load-verification-reopen-watch--event-sourcing)
- [Bilingual NLU & Optional Claude Integration](#bilingual-nlu--optional-claude-integration)
- [Server, Multi-Screen Rooms & Real-Station Feed Status](#server-multi-screen-rooms--real-station-feed-status)
- [Evaluation Results & Network-Scale Benchmarks](#evaluation-results--network-scale-benchmarks)
- [Repository Layout, Commands & Configuration](#repository-layout-commands--configuration)
- [What Is Simulated, Assumed & Required Before a Pilot](#what-is-simulated-assumed--required-before-a-pilot)
- [Further Reading & License](#further-reading--license)

---

## Core Insight: Batteries as Zero-Hardware Sensors

Swap-station batteries already report their own charging current (`amps`), pack voltage (`volts`), state of charge (`soc`), and pack temperature (`tempC`) roughly every 30 seconds. A station with 24 chargers arranged in three three-phase rows (`R1`–`R8`, `Y1`–`Y8`, `B1`–`B8`) therefore contains up to **24 live electrical sensors** with no additional panel hardware.

Different physical faults leave distinct signatures in those currents and across neighbouring stations on the same supply feeder:

| Physical Failure | Telemetry & Network Signature |
|---|---|
| **Area power cut** | All charging currents drop together across the station *and* sibling stations on the same feeder go dark |
| **Low mains voltage** | All chargers remain live but draw reduced current across the station and feeder neighbours |
| **Main / row switch trip** | One row (8 chargers) or all three rows drop to `0 A` within `60 s`, while feeder neighbours stay live |
| **Single charger hung / dead** | One dock draws `0 A` despite a low-SoC battery (`expected >= 6 A`), while sibling chargers in the same row draw normal current |
| **Loose battery plug** | Current alternates rapidly between flowing and `0 A` (`>= 3` transitions inside a 10-reading window) |
| **Locked battery** | Battery fails to charge on its current dock, and when swapped with a donor dock, the `0 A` symptom follows the `batteryId` |
| **Thermal runaway risk** | Battery reaches `>= 60 °C`, or heats by `>= +3 °C` across 4 zero-current readings (`90 s`) when it should be cooling |

The same sensors verify the fix: because a nearly full battery naturally tapers and draws little current, Chalu waits for low-SoC batteries to sustain **>= 80% of expected current** without interruption for **5, 10, or 15 minutes** before closing a case.

---

## Quick Start & Run Modes

### Prerequisites

- [Node.js](https://nodejs.org) **22.12 or later** (CI runs on Node 22 and 24).
- No account, API key, or database is needed.

### Install & Run

```bash
npm install
npm start
```

Open [http://localhost:8787](http://localhost:8787).

| Command | What It Starts | When to Use It |
|---|---|---|
| `npm start` | Builds `src/web` into `dist/` and starts the Hono server on `127.0.0.1:8787` | Full experience with shared rooms, server SSE, and optional Claude support |
| `npm start -- --lan` | Binds `0.0.0.0:8787` and detects your machine's LAN Wi-Fi/Ethernet IPv4 address | Interactive two-device demo: click the QR icon beside the partner's name and scan with a real phone on the same Wi-Fi to play the partner live |
| `npm run dev` | Starts Vite dev server at [http://localhost:5173](http://localhost:5173) | Frontend/core development; runs the entire city + agent inside the browser tab if no backend is running, or proxies `/api` to `127.0.0.1:8787` when paired with `npm run serve` |
| `npm run serve` | Starts the Hono backend without rebuilding `dist/` | Pair with `npm run dev` for hot-reloading frontend work |

### Docker

A multi-stage [Dockerfile](Dockerfile) (`node:22-alpine`) builds the bundle, prunes dev dependencies, runs as unprivileged user `node`, exposes port `8787`, and includes a `/api/health` healthcheck:

```bash
docker build -t chalu .
docker run --rm -p 8787:8787 chalu
```

---

## Interactive Demo Walkthrough

The web UI has three top-level views (**Station**, **City**, **Proof**) plus a dedicated mobile **Phone** view (`/#/phone/<roomId>`).

### Things to Try in Two Minutes

1. **Play the guided story**: Click **Play the two-minute story** in the Station view. This runs a live 11-scene simulation at Laxmi Nagar (`LXN`) defined in [src/core/story.ts](src/core/story.ts)—a lunchtime main-switch trip, driver diversion, safety check, one-time reset, post-reset dead charger (`charger_dead`), battery exchange test, and a planned technician dispatch. You can pause, speed up (`Faster`), or intervene at any point.
2. **Trip the main switch & inspect the middle column**: Click **Trip the main switch** (or click the main breaker directly on the wall diagram). Watch:
   - *What it could be*: Bayesian posterior across the 14 causes and `+`/`−` log-odds clues showing why each clue shifted the odds.
   - *What to do next*: every candidate step and action ranked by total expected cost in ₹ (downtime + driver loss + technician cost + partner time + misdiagnosis risk).
3. **Play the partner & test bluff detection**: Answer Chalu on the right-hand phone using the Hindi/English quick buttons, or type free text such as `switch gir gaya hai` or `कोई धुआँ नहीं है`. Then click **Say it is done without doing it**—Chalu checks battery telemetry, sees no current or unchanged `batteryId`, refuses to believe the claim, and prompts again or escalates.
4. **Trigger a feeder-wide power cut**: Click **Cut the power on North 1** (or switch to the **City** tab and click any feeder source pole). No partner is bothered, no technician is wasted, and all three stations on `North 1` (`Laxmi Nagar`, `Shakarpur`, `Nirman Vihar`) collapse into **one city-level incident**.
5. **Trigger a thermal emergency**: Click **Overheat a battery** (or **Add smoke** below the wall). Diagnosis stops immediately, open questions are withdrawn, the partner receives evacuation instructions (`101` / `112`), the pack is blocked, incoming drivers are diverted, and the station remains locked until a human clears it.
6. **Break anything & test adverse partners**: Click any pole, meter, main switch, row switch (`R`, `Y`, `B`), or charger (`R1`–`B8`) in the diagram to inject faults—including **Burn the contactor, a fault on no list** (`unlisted`)—or switch the partner persona dropdown between *is helpful*, *often gets it wrong*, *says "done" without doing it*, *does not answer*, and *is played by you*.
7. **Inspect the real ground truth**: The footer beneath the charging wall reveals what is physically broken (`What is really wrong: ... Chalu is not told`). Use **Save the record** at the bottom of the center column to export the full `.jsonl` event stream of the session.

---

## Track 3 Requirements Coverage

| Track 3 Brief Requirement | How Chalu Addresses It | Primary Modules |
|---|---|---|
| **Work out what is likely wrong** | Recomputes a full Bayesian posterior over 14 causes (including `other` / "Something else") from battery patterns, feeder neighbours, 14-day dock/battery history, pack temperatures, partner answers, and technician findings; surfaces top log-odds clues | [findings.ts](src/core/sense/findings.ts), [beliefs.ts](src/core/think/beliefs.ts), [causes.ts](src/core/catalog/causes.ts), [likelihoods.ts](src/core/catalog/likelihoods.ts) |
| **Guide the partner through safe checks** | 3-step expected-cost planner chooses from 16 fixed bilingual steps filtered by an 8-rule safety guard: asks about smoke/water/heat/smell first, inspects before touching, allows at most one switch reset per 12 hours, and stops on danger | [planner.ts](src/core/think/planner.ts), [steps.ts](src/core/catalog/steps.ts), [safety.ts](src/core/guard/safety.ts), [lexicon.ts](src/core/language/lexicon.ts) |
| **Bring in a technician when needed** | Prices `tech_now` (₹400) vs `tech_planned` (₹150) vs waiting/partner steps; picks the technician with lowest `ETA + skill/part penalty`; generates a structured job card; merges concurrent cases into one trip; reassigns after 30 min no-show | [dispatch.ts](src/core/act/dispatch.ts), [agent.ts](src/core/case/agent.ts) |
| **Limit the impact on drivers** | Forecasts stock depletion over the fault + 4-hour recovery tail; diverts only inbound drivers who would arrive to `< 2` ready packs; routes to the nearest healthy station within 10 km road distance & 80% battery range; holds 2 packs for 45 min | [impact.ts](src/core/think/impact.ts), [drivers.ts](src/core/act/drivers.ts) |
| **Confirm the station works before closing** | Enforces a continuous current load test (`>= 80%` expected amps for 5, 10, or 15 min) read solely from battery telemetry; watches closed cases for 60 min and reopens if the same fault returns | [verify.ts](src/core/act/verify.ts), [observe.ts](src/core/case/observe.ts) |

---

## System Architecture & Isolation Guarantees

The engine in `src/core/` has **zero third-party runtime dependencies** and runs identically across three hosts: the browser UI (`PageHost`), the Node/Hono server (`ServerHost` + `Rooms`), and the headless multi-core evaluation runner (`src/eval`).

```mermaid
flowchart LR
    Twin["Simulated City and Hardware (src/core/twin)"] -->|"BatterySample and Reply"| Sense["Sense (battery-log, findings)"]
    Sense --> Think["Think (beliefs, impact, planner)"]
    Think --> Guard["Safety Guard (guard/safety.ts)"]
    Guard --> Act["Act and Verify (dispatch, drivers, verify)"]
    Act -->|"Effect: messages, bookings, moves"| Twin
    AgentLoop["Case Loop and Event Log (case/agent.ts, state.ts)"] -.->|"Appends Entry"| Audit["Independent Auditor (guard/audit.ts)"]
    Twin -.->|"Hidden ground truth"| Eval["Evaluator (src/eval/truth.ts)"]
```

Three architectural invariants are enforced in [tests/architecture.test.ts](tests/architecture.test.ts):

1. **Zero leakage from ground truth**: No module under `sense/`, `think/`, `guard/`, `act/`, `case/`, `language/`, `learn/`, or `catalog/` may import anything from `twin/`. The agent sees only `BatterySample[]`, `Reply` messages, and `Directory` queries (`stations`, `technicians()`, `inbound()`).
2. **Zero external dependencies in `src/core`**: Pure TypeScript using only relative imports so the exact same decision engine executes in browser workers, Node servers, and Vitest.
3. **Independent safety auditing**: `src/core/guard/audit.ts` contains only `import type` statements and shares zero runtime logic with `src/core/guard/safety.ts`, preventing a bug in the guard from hiding inside the auditor.

---

## How Chalu Works: End-to-End Pipeline

`Agent.tick(now)` in [src/core/case/agent.ts](src/core/case/agent.ts) runs every 30 simulated seconds across all stations (`sense → notice → update beliefs → plan → guard → act → verify`).

### 1. Sensing & Pattern Recognition

- **Charging curve ([config.ts](src/core/config.ts))**: Chargers deliver `25 A` at `58.4 V` up to `taperFrom = 0.82` SoC, tapering exponentially above that (`25 * exp(-(soc - 0.82) / 0.06)`). Readings where expected current is below `6 A` (`tellingAmps`) are treated as `idle` because full packs draw near zero even on healthy chargers.
- **Per-dock classification ([findings.ts](src/core/sense/findings.ts))**:
  - `silent`: no sample for `> 240 s`.
  - `flicker`: `>= 3` transitions between flowing (`> 1 A`) and dead (`<= 1 A`) inside the last 10 telling samples.
  - `dead`: `3` consecutive telling samples at `<= 1 A`.
  - `weak`: `3` consecutive telling samples at `< 60%` of expected current.
  - `ok`: latest telling sample at `>= 60%` of expected current.
- **Blindness & confirmation**: If `>= 50%` of occupied docks at a station are `silent`, the agent marks the station `blind` and refuses to open cases or draw conclusions. Otherwise, an anomaly must persist for `30 s` (`120 s` settle window when docks are `unsure`) before opening a case.
- **Simultaneous drop & scope**: If `>= 2` batteries drop from `>= 3 A` within `60 s` of each other while nothing else in the row/station flows, Chalu classifies `row_dead` or `all_dead`. When too few low-SoC batteries exist to tell a single dead charger from a dark row/station—and feeder neighbours cannot settle it—the agent asks `how_many` first. Larger-scope cases (`station > row > dock`) absorb or suspend child cases inside them.

### 2. Bayesian Diagnosis Across 14 Causes

[src/core/think/beliefs.ts](src/core/think/beliefs.ts) evaluates `P(cause | evidence)` across 14 causes defined in [src/core/catalog/causes.ts](src/core/catalog/causes.ts):

| Cause ID | Scope | Resolved By | Base Weight (of 109) | Default Repair Time |
|---|---|---|---:|---:|
| `grid_outage` | `station` | Power company | 30 | 10 min |
| `supply_cut` | `station` | Partner (bill / recharge) | 4 | 15 min |
| `low_voltage` | `station` | Power company | 7 | 15 min |
| `phase_loss` | `row` | Power company | 4 | 20 min |
| `main_trip` | `station` | Partner (1 reset) | 8 | 15 min |
| `row_trip` | `row` | Partner (1 reset) | 9 | 15 min |
| `wiring_fault` | `station`, `row` | Technician (`cable`) | 3 | 45 min |
| `charger_dead` | `dock` | Technician (`charger`) | 8 | 20 min |
| `charger_hung` | `dock` | Partner (restart) | 7 | 10 min |
| `charger_hot` | `dock` | Partner (clear vents) | 5 | 20 min |
| `loose_plug` | `dock` | Partner (replug) | 8 | 15 min |
| `battery_locked` | `dock` | Partner (set aside) | 9 | 10 min |
| `tracker_silent` | `dock` | Nobody (wait next pack) | 5 | 10 min |
| `other` | `station`, `row`, `dock` | Technician (`electrical`) | 2 | 45 min |

Key probabilistic mechanics:
- **No double-counting**: `latestFacts(evidence)` keeps only the newest observation per `EvidenceVar` (`pattern`, `neighbours`, `history`, `pack_temp`, `how_many`, `lights`, `meter`, `main_switch`, `row_switch`, `charger_light`, `vents`, `swap_test`, `replug`, `restart_charger`, `clear_vents`, `reset_main`, `reset_row`, `technician`) and recomputes from priors on every update.
- **Zero-lockout prevention**: Likelihood rows in [likelihoods.ts](src/core/catalog/likelihoods.ts) sum to 100% and include an additive smoothing floor (`FLOOR = 0.004`) plus an out-of-scope weight (`0.02`), ensuring a noisy partner answer (~1 in 15 assumed wrong) never permanently rules out the true cause.
- **Post-outage priors**: Within 45 minutes of grid/main power returning, priors automatically boost `charger_hung` by `6×` and `main_trip` by `2×`.
- **Explainability**: `whatMattered()` measures the marginal `log2`-odds contribution of each clue via leave-one-out subtraction so operators see exactly which signal moved the diagnosis.
- **Online experience & repeat watchlist ([experience.ts](src/core/learn/experience.ts))**: Confirmed closures increment cause counts atop the 109-case baseline (self-recovering utility faults teach nothing). Chargers repaired `>= 3` times within 14 days are flagged on the **City** page.

### 3. 3-Step Decision-Theoretic Planner & Impact Forecasting

Rather than running a static decision tree, [planner.ts](src/core/think/planner.ts) implements 3-step memoized decision-theoretic troubleshooting (Heckerman, Breese & Rommelse, 1995):

- **Impact model ([impact.ts](src/core/think/impact.ts))**: Simulates battery readiness and hourly driver arrivals (`BY_HOUR`) in 5-minute steps over the fault duration plus a 240-minute recovery aftermath (`2` batteries per swap, `readySoc = 0.90`, `100 min` empty-to-ready charge time). Computes expected drivers turned away as a function of downtime `loss(minutes)`.
- **Rupee cost parameters ([config.ts](src/core/config.ts))**:
  - Revenue lost per missed swap: **₹71.50** (derived from FY26 revenue ₹314.72 crore / 44.01M swaps; [SOURCES.md](docs/SOURCES.md)).
  - Driver wasted visit: **₹60** (assumed).
  - Technician dispatch: **₹400** special trip (`tech_now`), **₹150** stop on next planned round (`tech_planned`).
  - Partner time: **₹4** interruption fee + **₹2/min**.
  - Wrong-action penalties: **₹300** missed charger fault (`no_fault`), **₹100** good battery pulled unnecessarily (`set_aside`), **₹600** human escalation (`human`).
- **Lookahead & second looks**: Evaluates diagnostic checks, repair actions, re-asking a contradicted partner observation once (`again`), and terminal plans (`tech_now`, `tech_planned`, `wait_power`, `recharge_meter`, `set_aside`, `no_fault`, `human`), accounting for the delay and subsequent visit cost of guessing wrong.
- **Anti-spam coordination**: At most one case per station talks to the partner at a time; unanswered questions get one reminder after `4 min` and time out as `partner_silent` after `12 min`.

### 4. Safety Guard, 16 Fixed Steps & Independent Auditor

Every partner interaction must originate from the closed catalog of 16 fixed bilingual prompts in [steps.ts](src/core/catalog/steps.ts) (`7` look-only checks, `6` diagnostic actions, `3` resolution steps) and pass [safety.ts](src/core/guard/safety.ts):

| Rule | Guarantee | Code Check |
|---|---|---|
| `unknown_step` | Rejects any step ID outside the 16-item catalog | `Object.hasOwn(STEPS, stepId)` |
| `danger` | Blocks all instructions whenever danger is active | `dangerFrom(safety, hotBattery)` |
| `danger_first` | Forces the smoke/water/heat/smell check before any first step, and re-verifies every `45 min` | `isSafetyFresh(safety, now)` |
| `look_first` | Prohibits `reset_main`/`reset_row` unless switch seen `down`; prohibits `recharge_meter` unless meter seen `cut` | `step.needs` check |
| `one_reset` | Max `1` reset per switch (`main`, `R`, `Y`, `B`) in `12 hours`—persisting across case close/reopen | `resetsAt(stationId)` |
| `refused` | Never re-asks a step the partner marked as `cannot` in the same case | `s.refused.has(step.id)` |
| `bad_target` | Validates dock existence and requires a healthy donor charger for `swap_test` | `targetProblem(...)` |
| `load_test` | Blocks closing (`how: 'fixed'`) unless a load test passed *after* the last physical change | `checkClose(...)` |

- **Prohibited instructions**: Automated tests assert forbidden actions (`open`, `unscrew`, `wire`, `bypass`) never appear in step prompts (except *"Do not open the meter"*).
- **Three danger triggers**: (1) Partner mentions smoke, fire, sparks, burning smell, water, or hot/swollen/leaking battery in *any* reply (even off-topic or hedged); (2) Any battery reports `>= 60 °C`; (3) Any zero-current battery warms by `>= +3 °C` over 4 samples (`90 s`). Danger withdraws open questions, triggers evacuation (`101`/`112`), blocks the battery, diverts drivers, hands over to operations, and holds until an explicit `all_clear`.
- **Verifying physical execution**: After `swap_test`, `set_aside`, or `low_battery`, Chalu verifies that the `batteryId` on the target charger actually changed (`batteryMoved`). If the same battery remains after 3 minutes, it warns the partner (`not_done`). If a `swap_test` shows the fault moved to the donor charger (`battery_bad`), the case refocusses onto the bad battery's new dock (`battery_moved`).
- **Independent auditor**: [audit.ts](src/core/guard/audit.ts) replays the raw event log independently without importing guard code and surfaces any violation in the UI, unit tests, and evaluation runs.

### 5. Technician Dispatch & Driver Diversion

- **Technician scoring ([dispatch.ts](src/core/act/dispatch.ts))**: Evaluates all active technicians by expected completion time:

  $$\text{expected\_min} = \text{ETA} + 60 \sum_{c:\,\text{lacks skill}} P(c) + 90 \sum_{c:\,\text{lacks part}} P(c)$$

  Generates a job card containing the problem summary, top likely causes (`>= 5%`), parts required for any cause `>= 10%`, missing parts to pick up first, steps already attempted, and reset/wiring warnings.
- **Trip consolidation & no-shows**: Multiple cases at one station share one technician visit (newly opened cases join an on-site technician via `add_to_visit`; `tech_now` cancels a pending `tech_planned` wait). If a technician is `>= 30 min` overdue, Chalu cancels, marks them on a 3-hour cooldown, and re-dispatches. If the technician reports an outside utility fault (`grid_outage`, `phase_loss`, `low_voltage`, `supply_cut`), they are released (`technician_may_leave`). After `2` failed technician repairs (`MAX_REPAIRS`), the case escalates to human operations.
- **Driver diversion ([drivers.ts](src/core/act/drivers.ts))**: When `>= 2` chargers are out, danger is active, or a multi-charger station is within its `240 min` post-recovery stock shortfall, Chalu walks inbound drivers sorted by ETA. Only drivers who would arrive to `< 2` unpromised ready batteries are diverted to the nearest healthy neighbour within `10 km` road distance (`1.3×` straight-line) and `80%` remaining range, reserving `2` packs for `45 min`.

### 6. Load Verification, Reopen Watch & Event Sourcing

- **Load test tiers ([verify.ts](src/core/act/verify.ts))**: Sustained `>= 80%` of `expectedAmps(soc)` with no sample gap `> 120 s` for:
  - **5 minutes** after a standard repair,
  - **10 minutes** after a breaker reset or station/row self-recovery,
  - **15 minutes** after a single-charger self-recovery or any `dock_flicker` (loose plug) case.
- **Partial/full-battery handling**: Station tests pass once `3` docks prove themselves (`2` for a row), relaxing to `1` after `15` extra minutes if low-SoC packs are scarce—while failing immediately if all docks go dark after a failure. Single-charger tests ask once for a low battery (`low_battery`) if stuck on a full pack for `10 min`.
- **Reopen watch & crash recovery**: Closed repairs are monitored for `60 min` (`watchMin`). A recurrence within 1 hour reopens the case and marks the previous fix as failed (unless explained by a new area outage or moved battery). Every case is stored as append-only `CaseEvent` entries (`chalu-record.jsonl`); [recall.ts](src/core/case/recall.ts) supports `Agent.restore(record, memory)` with a 3-minute re-observation window and restarted load tests.

---

## Bilingual NLU & Optional Claude Integration

### Built-in Zero-Dependency Lexicon ([lexicon.ts](src/core/language/lexicon.ts))

Works offline with zero latency across Devanagari Hindi, Romanized Hinglish, and English:
- Context-aware matching for short answers (`"haan"`, `"neeche"`, `"laal batti"`, `"ho gaya"`, `"nahi kar sakta"`).
- Clause splitting on conjunctions (`but`, `lekin`, `magar`, contextual `par`) so multi-part messages like *"light aa rahi hai par meter band hai"* populate multiple facts at once.
- Positional negation (`"dhuan nahi hai"` vs `"no smoke"`), while treating past-tense danger (*"dhuan tha"*) or uncertainty as active danger.
- Dock ID extraction (`R1`–`B8`, `y 4` → `Y4`) and automatic UI language switching (`hi` / `en`).

### Optional Claude Integration ([src/server/claude.ts](src/server/claude.ts))

Enabled automatically when `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_PROFILE`, or a local `ant auth login` session exists (`CLAUDE=off` disables it):

- **Model & resilience ([line.ts](src/server/claude/line.ts))**: Calls `claude-opus-5-6` with structured Zod JSON outputs (`betaZodOutputFormat`), ephemeral prompt caching, server-side fallback beta (`server-side-fallback-2026-07-01`), concurrency cap (`4` in-flight calls), timeouts (`10 s` read / `20 s` decide), and a circuit breaker (`3` consecutive API failures pause calls for `60 s`, falling back seamlessly to the built-in lexicon and planner).
- **Message reader ([read.ts](src/server/claude/read.ts))**: Parses free-form Hindi/Hinglish/English ASR or typos inside `<message>...</message>` fences with prompt-injection resistance. Deterministic danger detection short-circuits before calling Claude; otherwise both readings are merged conservatively (danger fires if *either* sees it; non-danger facts and `done` status must not contradict the word list).
- **Planner advisor (`BRAIN=claude`, [decide.ts](src/server/claude/decide.ts))**: Receives sanitized case state (never raw partner text) and chooses one entry from the guard-filtered, rupee-costed option menu with a `<= 20`-word justification. It cannot invent steps, bypass safety rules, close cases, or issue `all_clear`.
- **Verification note**: Unit tests use a mock Anthropic transport ([tests/server/claude.test.ts](tests/server/claude.test.ts)); a standalone harness ([src/server/check-claude.ts](src/server/check-claude.ts)) can test 11 bilingual/prompt-injection samples against the live API via `npm run check:claude`.

---

## Server, Multi-Screen Rooms & Real-Station Feed Status

The Hono server ([src/server/app.ts](src/server/app.ts), [src/server/rooms.ts](src/server/rooms.ts)) manages up to `100` concurrent simulation rooms (idle timeout `30 min`), pushing coalesced state snapshots and `facts` over Server-Sent Events (15 s heartbeats, slow-client frame dropping):

| Endpoint | Purpose |
|---|---|
| `GET /api/health` | Returns `{ ok, rooms, claude, feed, lan }` |
| `POST /api/rooms` | Creates or rejoins a simulation room (`{ room?: string }`) |
| `GET /api/rooms/:id` | Checks if a room is still active |
| `GET /api/rooms/:id/live` | SSE stream of `SessionView` snapshots, `facts` (connected phones, Claude status), and heartbeats (`?as=phone` hands partner control of the focused station to the mobile device) |
| `POST /api/rooms/:id/command` | Validates and executes UI/simulator `Command` payloads (`Zod`-validated, `4 KB` body limit, same-origin CSRF check, `429` backpressure when `>= 4` messages await Claude) |
| `GET /api/rooms/:id/record` | Downloads the room's full `chalu-record.jsonl` NDJSON event log |

- **Real-station feed (`/api/feed`)**: Set `FEED_TOKEN` and [src/server/feed.ts](src/server/feed.ts) accepts stations, technicians, drivers, battery samples, and replies over HTTP, and hands out messages, bookings, and driver moves as an ordered list to acknowledge. Every event is written to `DATA_DIR` before anyone can read it, so a killed server continues its open cases after a restart. [docs/API.md](docs/API.md) is the guide for connecting it, and `npm run feed:example` plays the whole exchange with simulated stations. It has not been connected to real stations yet. It runs as one process that keeps its history in memory, and it cannot yet tell an empty charger from a battery whose tracker went silent.

---

## Evaluation Results & Network-Scale Benchmarks

All published evaluation figures below are generated by `npm run eval` into [src/web/results.json](src/web/results.json) and [docs/RESULTS.md](docs/RESULTS.md), covering **24 unseen simulated days (`701`–`724`) × 15 stations** (30-hour runs so overnight planned visits count), totaling **490 faults** resolvable without the power company.

To avoid flattering the agent, the simulator's fault generator ([storm.ts](src/core/twin/storm.ts)) deliberately uses a **different distribution** from Chalu's priors (more charger failures, fewer area cuts, and **4% unlisted burnt-contactor faults** that are in no catalog). Times run from the moment equipment breaks (not when noticed) until physical equipment works again. Earlier test days (`201`–`212`, `401`–`412`, `501`–`524`, `601`–`624`) exposed mistakes that were then fixed, so they no longer count as unseen.

### Strategy Comparison (24 Bad Days, 95% Bootstrap Intervals)

| Metric | Ticket Desk (model) | Alarm + Technician | Alarm + Fixed Checklist | Chalu |
|---|---:|---:|---:|---:|
| **Whole station back, median** | 79 min (67–89 min) | 52 min (44–59 min) | 58 min (41–68 min) | **23 min (20–27 min)** |
| **Row of 8 chargers back, median** | 62 min (54 min–1.6 h) | 55 min (38–68 min) | **9 min (9–32 min)** | 10 min (8–22 min) |
| **Single charger back, median** | 4.9 h (4.5–5.6 h) | 5.4 h (4.8–6.9 h) | 38 min (32–41 min) | **27 min (23–31 min)** |
| **Resolved within 1 hour** | 19.8% | 25.9% | 61.0% | **64.7%** |
| **Fault noticed after, median** | 44 min | 2 min | 2 min | **2 min** |
| **Charger-hours lost / day** | 360 (316–412) | 373 (328–427) | 183 (146–239) | **170 (138–205)** |
| **Extra drivers turned away / day** | 27 (24–31) | −1.9 (−3.8 to 0.0) | −2.5 (−4.2 to −1.0) | **−2.7 (−4.2 to −1.3)** |
| **Special trips / day** | 5.0 (4.2–5.8) | 12 (11–13) | 9.8 (5.5–18) | **1.8 (1.4–2.3)** |
| **Planned-round stops / day** | 9.7 (8.8–11) | 9.8 (8.7–11) | **3.7 (3.1–4.2)** | 5.0 (4.3–5.8) |
| **Wasted visits (nothing to fix) / day** | 1.4 (1.0–1.8) | 2.3 (1.6–3.1) | 5.8 (1.8–13) | **0.1 (0.0–0.2)** |
| **Partner questions & steps / day** | 51 (48–54) | **11 (9.2–13)** | 200 (190–210) | 99 (95–103) |
| **Cost / day (agent price model)** | ₹7,481 | ₹6,102 | ₹5,801 | **₹2,023 (₹1,756–2,298)** |
| **Closed while still broken** | 24 of 994 | 0 of 1,087 | 0 of 1,057 | **0 of 1,075** |
| **Named the right fault** | not measured | 943 of 1,087 | 1,040 of 1,057 | **1,059 of 1,075** |
| **Broken safety rules** | 4 | 0 | 0 | **0** |

*Why extra drivers turned away is negative (−2.7/day):* diverting drivers during faults also smooths ordinary queue spikes relative to a no-fault day without diversion; **746 of 746** diverted drivers were served at their destination station.

### Ablation & Adversarial Partner Robustness

| Scenario | Station Median | Single Charger Median | Turned Away / Day | Wasted Visits / Day | Closed Broken | Cost / Day |
|---|---:|---:|---:|---:|---:|---:|
| **Chalu (all parts on)** | 23 min | 27 min | −2.7 | 0.1 | 0 of 1,075 | ₹2,023 |
| **Drivers not moved** | 24 min | 27 min | +18 | 0.1 | 0 of 1,072 | ₹4,765 |
| **No load test** | 25 min | 27 min | −2.8 | 2.8 | **53 of 1,125** | ₹2,645 |
| **1 in 5 partner answers wrong** | 28 min | 27 min | −2.8 | 0.2 | 0 of 1,069 | ₹2,181 |
| **Partner bluffs "done", does nothing** | 74 min | 5.2 h | −1.0 | 1.0 | 0 of 1,089 | ₹6,723 |
| **Partner never answers** | 83 min | 5.0 h | −0.5 | 0.9 | 0 of 1,090 | ₹5,529 |

Across all three adversarial partner scenarios combined, **0 of 3,248 cases** closed while broken and **0** safety rules were broken.

### Weak Points & Trade-offs Observed

- **A fixed checklist is a strong baseline**: It brings rows back just as fast (9 vs 10 min) and is ahead after 2 hours (82% of faults over vs 77%), because Chalu intentionally leaves some single chargers and wiring faults for the next planned round when a ₹400 special trip costs more than the expected lost swaps.
- **Charger-hours lost**: Statistically indistinguishable from the fixed checklist (`−13`, 95% CI `−73 to +37` charger-hours/day), though Chalu reaches it with **51% fewer partner prompts** and **49% fewer technician visits**.
- **It depends on the partner**: If partners never answer or only claim to have done a step, about 1 fault in 10 is over within an hour (9.2% and 12.4%) instead of 2 in 3, because the rest waits for a technician. It stays safe, but it is slower.
- **More questions than a ticket desk**: 99 partner prompts a day against 51 for the ticket desk and 11 when a technician is always sent.
- **Full-battery blind spot**: A charger that fails while holding a `>= 90%` full battery stays invisible until a low-SoC battery is plugged into it.

### Single-Core Network-Scale Benchmark (`npm run bench`)

Measured across **1,310 stations (31,440 chargers)**—matching Battery Smart's June 2026 average station count—over 30 simulated minutes (110 open cases, 292 decisions) on **one CPU core** with a 30-second sample cadence:

| Measurement | Median | 99th Percentile | Worst |
|---|---:|---:|---:|
| **One 30-s telemetry round (all 1,310 stations)** | 110 ms | 235 ms | 260 ms |
| **One planner decision** | 2.2 ms | 9.7 ms | 72.1 ms |

---

## Repository Layout, Commands & Configuration

### Directory Structure

```text
src/
  core/                     # Zero-dependency decision engine & physical digital twin
    sense/                  # BatteryLog rolling windows, pattern/scope/alarm extraction
    catalog/                # 14 causes, likelihood tables, 16 fixed bilingual steps
    think/                  # Bayesian belief updates, 5-min stock impact sim, 3-step planner
    guard/                  # Deterministic 8-rule safety guard & independent log auditor
    act/                    # Technician scoring, driver diversion, load verification
    case/                   # 30-s agent loop, event-sourced state reducer, restore/recall
    language/               # Hindi/Hinglish/English regex lexicon & bilingual templates
    learn/                  # Online prior updates & 14-day repeat-fault watchlist
    twin/                   # Simulated stations, chargers, batteries, faults, drivers, partners
    view/                   # Plain-JSON UI snapshot & case narration
    config.ts               # Tunable electrical, timing, and rupee parameters
    runtime.ts, session.ts  # Agent+twin wiring, variable-speed clock, UI commands
    story.ts                # 11-scene interactive guided tour at Laxmi Nagar (LXN)
  web/                      # React 19 + Vite frontend (station, city, proof, phone views)
  server/                   # Hono HTTP/SSE server, LAN discovery, optional Claude, real-station feed
  eval/                     # Multi-core evaluation harness, ticket-desk baseline, bench, reports
scripts/
  smoke.mjs                 # Playwright end-to-end journey suite in real Chrome
  record-demo.mjs           # Automated demo video & WebVTT subtitle recorder (Chrome + ffmpeg)
tests/                      # Unit, architecture, property-based guard fuzzing, soak, server & eval suites
docs/                       # DESIGN.md, SAFETY.md, API.md, RESULTS.md, SOURCES.md, images/
submission/                 # Presentation (chalu-deck.pptx) and demo video (chalu-demo.mp4, .vtt)
```

### NPM Scripts

| Command | Description |
|---|---|
| `npm start` / `npm start -- --lan` | Build frontend and start server on `:8787` (optionally expose LAN QR phone mode) |
| `npm run dev` | Run Vite dev server on `:5173` (standalone browser simulation or proxied to `:8787`) |
| `npm run serve` | Run Hono server without rebuilding `dist/` |
| `npm run build` | Build production frontend into `dist/` |
| `npm run typecheck` | Run TypeScript strict typecheck (`tsc --noEmit`) |
| `npm test` / `npm run test:watch` | Run Vitest suite (architecture, catalog invariants, 5,000+2,000 guard fuzzing, multi-day agent & server tests) |
| `npm run eval` | Re-run full 24-day multi-core evaluation and overwrite `docs/RESULTS.md` + `src/web/results.json` |
| `npm run eval -- --days 6 --from 901` | Run evaluation on custom day seeds (`--processes N` also supported) |
| `npm run bench` | Run single-core 1,310-station scale benchmark (`-- --write` updates published `results.json`) |
| `npm run feed:example` | Play a full repair through `/api/feed` with simulated stations |
| `npm run check:claude` | Run 11 sample Hindi/Hinglish/English/prompt-injection checks against live Claude API |
| `npm run smoke` | Run 6 real-Chrome Playwright journeys against the built app |
| `npm run demo:video` | Record `submission/chalu-demo.mp4` + `.vtt` subtitles (requires Chrome + `ffmpeg`) |

### Environment Variables

All variables in [.env.example](.env.example) are optional. Copy `.env.example` to `.env` and start with `npm run build && npx tsx --env-file=.env src/server/main.ts` (or export them in your shell before `npm start`):

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8787` | HTTP server port |
| `HOST` | `127.0.0.1` (`0.0.0.0` with `--lan`) | Bind address |
| `DATA_DIR` | `data` | Directory for the real-station case log, read again after a restart |
| `DIST_DIR` | `dist` | Built frontend static directory |
| `FEED_TOKEN` | unset | Bearer token for `/api/feed`; without it the feed is off |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_PROFILE` | unset | Enables Claude message reading alongside the lexicon (also detects `ant auth login`) |
| `BRAIN` | unset | Set `BRAIN=claude` to let Claude pick from the guard-checked planner menu |
| `CLAUDE` | auto | Set `CLAUDE=off` to force offline lexicon-only mode even when credentials exist |

CI runs `npm ci`, `npm run typecheck`, `npm test`, and `npm run build` on Node 22 and 24 via [.github/workflows/ci.yml](.github/workflows/ci.yml).

---

## What Is Simulated, Assumed & Required Before a Pilot

### Real vs. Simulated

- **Real**: the entire fault-detection pipeline, Bayesian inference, 3-step expected-cost planner, 8-rule safety guard, independent event-log auditor, Hindi/Hinglish/English lexicon, load-test verifier, technician/driver coordination logic, event-sourced recovery (`restore`), and Hono/SSE server.
- **Simulated**: stations (named after real East Delhi neighbourhoods with invented coordinates, partners, and feeders), 24-dock chargers, lithium packs, fault injection, driver traffic, technicians, and partner replies.
- **Modeled baseline**: the *Ticket desk* benchmark is our own mathematical model of ticket-and-phone support (not Battery Smart's internal workflow).

### Key Assumptions & Pre-Pilot Engineering Sign-Offs

1. **Telemetry & topology**: Batteries report `amps`, `volts`, `soc`, and `tempC` roughly every `30 s`, the backend maps each `batteryId` to its `dock`, and row-to-breaker wiring is recorded at installation.
2. **Real-world calibration**: Cause priors, clue likelihoods, repair durations, hourly arrival curves, and rupee costs (`src/core/config.ts`, `causes.ts`, `likelihoods.ts`, `impact.ts`) must be calibrated against company history.
3. **Electrical safety sign-off ([docs/SAFETY.md](docs/SAFETY.md))**: Before talking to a real shop partner, an electrical engineer must sign off on (a) whether partners may perform a single reset at all (three-phase station panels exceed standard 240 V guidelines), (b) PPE/training and exact bilingual wording across real hardware panels, and (c) thermal limits (`60 °C` / `+3 °C` over `90 s`) for real pack chemistry. Operations must also align evacuation vs. station isolation-tool protocols and 24/7 escalation staffing.
4. **Messaging & hardware integration**: Chalu outputs structured `Effect` objects (`message`, `book_technician`, `move_drivers`, `block_battery`, `call_human`); `/api/feed` delivers them, but adapters to WhatsApp/partner apps, technician dispatch, and the company's telemetry remain to be built on the other side.

---

## Further Reading & License

- [docs/DESIGN.md](docs/DESIGN.md) — Architecture, belief/planner math, case lifecycle, load-test lessons (including day 519), and design trade-offs.
- [docs/SAFETY.md](docs/SAFETY.md) — Full specification of the 16 allowed steps, 8 guard rules, danger triggers, electrical standards citations, and pilot sign-off checklist.
- [docs/RESULTS.md](docs/RESULTS.md) — Complete auto-generated simulation results across all baselines, ablations, adversarial partners, and scale tests.
- [docs/API.md](docs/API.md) — How to connect real stations through `/api/feed`.
- [docs/SOURCES.md](docs/SOURCES.md) — Public filings, charger datasheets, grid reliability reports, safety references, and explicit assumptions.
- [LICENSE](LICENSE) — MIT License.
