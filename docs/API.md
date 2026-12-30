# Connecting real stations

This is for the engineer who connects Battery Smart's telemetry to Chalu. The station feed takes
battery readings and replies in, and gives messages, bookings and driver moves out. It is plain
HTTP with JSON. So far it has only been run with simulated stations.

You send five things and fetch one:

| You | Call | How often |
|---|---|---|
| send your stations | `PUT /stations` | once, and when something changes |
| send your technicians | `PUT /technicians` | every few minutes |
| send drivers on their way to a station | `PUT /drivers` | every 1 to 2 minutes |
| send battery readings | `POST /samples` | every 30 seconds |
| send what partners and technicians say | `POST /replies` | at once |
| fetch what has to be done | `GET /effects`, then `POST /effects/ack` | every 2 to 5 seconds, and right after a reply |

## Start

```bash
FEED_TOKEN=<a long random secret> DATA_DIR=data npm start
```

All paths below start with `http://localhost:8787/api/feed`. Without `FEED_TOKEN` there is no feed.
Every request needs the header `Authorization: Bearer <token>`. Put a reverse proxy with HTTPS in
front of it, because the server itself speaks only HTTP.

To watch the whole exchange with simulated stations first:

```bash
npm run feed:example
```

## Times, places, errors

- **Times you send** are ISO 8601 with a time zone (`2027-01-15T12:30:00+05:30`, or `Z`) or Unix
  seconds. A time without a zone is refused, and so are milliseconds.
- **Times you get** are ISO 8601 in Indian time, `+05:30`. In effects and in the record the field is called `at`.
- **Places** are `lat` and `lon` in degrees, inside India. Distances are estimated from them, not taken from a road map.
- **Errors** look like `{"error": "samples.3.soc: is a share from 0 to 1, not percent"}`. A refused
  request changes nothing.

| Status | Meaning |
|---|---|
| 400 | Something in the request is wrong. The text says what and where. |
| 401 | The token is missing or wrong. |
| 404 | There is no such station. Send it to `/stations` first. |
| 409 | The id of this reply was used for a different one, or a charger cannot be taken away while its station has an open case. |
| 413 | More than 4 MB at once. |
| 503 | The server cannot write its record. Look at the disk, then restart it. |

Fields that are not listed here are refused, so that a spelling mistake does not go unnoticed.

## `PUT /stations`

Adds stations or updates them. Stations that are not in the list stay as they are. Up to 5,000 at once.

```bash
curl -X PUT http://localhost:8787/api/feed/stations \
  -H "Authorization: Bearer $FEED_TOKEN" -H "Content-Type: application/json" \
  -d '{"stations":[{"id":"DL-0412","name":"Laxmi Nagar","partner":"Imran","feeder":"North 1",
       "lat":28.6304,"lon":77.2773,"docks":["R1","R2","Y1","Y2","B1","B2"],"demandPerDay":62}]}'
```

| Field | Meaning |
|---|---|
| `partner` | Name used in messages. |
| `feeder` | Stations with the same value lose power together. This is how an area power cut is told from a fault in one station, so it matters. If you do not know it, give each station a value of its own. |
| `docks` | The chargers. The letter is the phase and the row switch (`R`, `Y`, `B`), the number is the place in the row. |
| `demandPerDay` | Drivers who swap here on a normal day. |

## `PUT /technicians`

The whole list. Whoever is not in it is no longer sent anywhere.

```bash
curl -X PUT http://localhost:8787/api/feed/technicians \
  -H "Authorization: Bearer $FEED_TOKEN" -H "Content-Type: application/json" \
  -d '{"technicians":[{"id":"T1","name":"Arif","lat":28.64,"lon":77.28,"skills":["electrical","charger"],
       "parts":{"charger":1,"plug":2},"rounds":["10:30","16:30"]}]}'
```

| Field | Meaning |
|---|---|
| `skills` | Any of `electrical`, `charger`, `battery`. |
| `parts` | What is on the vehicle: `charger`, `switch`, `plug`, `cable`, `tracker`, each with a number. |
| `freeAt` | Optional. When they can leave for something urgent. Without it: now. |
| `rounds` | The times of day, in India, at which their planned round passes. At least one. |

Between two lists the server adds its own urgent bookings and assumes 45 minutes of work for each.
Your next list replaces that, so `freeAt` has to include the jobs that you got from here.

## `PUT /drivers`

The whole list of drivers who are expected at a station soon. Up to 10,000.

```bash
curl -X PUT http://localhost:8787/api/feed/drivers \
  -H "Authorization: Bearer $FEED_TOKEN" -H "Content-Type: application/json" \
  -d "{\"drivers\":[{\"id\":\"D77\",\"name\":\"Ravi K.\",\"stationId\":\"DL-0412\",\"lat\":28.62,\"lon\":77.27,
       \"arrivesAt\":$(($(date +%s) + 1500)),\"rangeKm\":9.5}]}"
```

`rangeKm` is what is left in the battery. Set `promised` to true for drivers who were moved here by a
`move_drivers` effect. A list older than 10 minutes is ignored, and nobody is moved until a new one comes.

## `POST /samples`

What each battery on a charger reports. Up to 5,000 at once; one request per station is fine too.

```bash
curl -X POST http://localhost:8787/api/feed/samples \
  -H "Authorization: Bearer $FEED_TOKEN" -H "Content-Type: application/json" \
  -d "{\"samples\":[{\"at\":$(date +%s),\"stationId\":\"DL-0412\",\"dock\":\"R1\",\"batteryId\":\"BAT-1\",
       \"amps\":21.4,\"soc\":0.43,\"tempC\":36.5}]}"
```

| Field | Unit |
|---|---|
| `at` | When the battery measured it, not when you forward it. |
| `amps` | Ampere. Positive while charging. |
| `soc` | Charge as a share from 0 to 1, not percent. |
| `tempC` | Pack temperature in °C. From 60 on, all work at the station stops and a person is called. |
| `volts` | Volt. Optional, and not used yet. |

The answer says what happened to the readings: `{"accepted":24,"late":0,"future":0}`.

- `late`: not newer than the last reading of that charger or battery. Repeats land here, so sending twice is harmless.
- `future`: more than 60 seconds ahead of the server. Keep the clocks on both sides in sync.
- One unknown station or charger refuses the whole batch.

A charger counts as dead after three readings without current. A battery that has said nothing for 4
minutes counts as silent. If half of a station is silent, the server decides nothing there until it hears more.

## `GET /effects` and `POST /effects/ack`

```bash
curl http://localhost:8787/api/feed/effects -H "Authorization: Bearer $FEED_TOKEN"
```

```json
{ "effects": [
    { "id": 2, "at": "2027-01-15T12:20:30+05:30", "kind": "message", "stationId": "DL-0412", "caseId": "CH-0001",
      "lang": "hi", "text": { "hi": "…", "en": "First, look around from where you are. …" }, "tone": "plain",
      "question": { "kind": "safety" },
      "buttons": [ { "outcome": "clear", "label": { "hi": "…", "en": "No, everything looks normal" } },
                   { "outcome": "danger", "label": { "hi": "…", "en": "Yes" } } ] } ],
  "next": 2 }
```

Carry them out in order, then acknowledge the last one:

```bash
curl -X POST http://localhost:8787/api/feed/effects/ack \
  -H "Authorization: Bearer $FEED_TOKEN" -H "Content-Type: application/json" -d '{"upTo":2}'
```

You get everything that is not acknowledged yet, 200 at a time (`?limit=` up to 1000). To read older
ones again, use `?after=<id>`.

**Delivery is at least once.** An effect is on the disk before you can see it, and it comes again
until you acknowledge it. If your side stops between carrying out and acknowledging, you see it twice.
The ids never repeat and never change, so remember the last one that you carried out.

| `kind` | What to do |
|---|---|
| `message` | Show `text` in the language `lang` to the partner, with `buttons` if there are any. `tone` is `plain`, `good` or `danger`. |
| `book_technician` | Send `visit.technicianId`. `when` is `now` or `planned` (on their next round). `job` has the likely causes, what was tried, what to bring and warnings. |
| `add_to_visit` | Give this `job` to the technician who is at the station already. |
| `cancel_technician` | Nobody has to come any more. |
| `technician_may_leave` | The load test has passed. |
| `technician_not_done` | It has not: `docks` still do not charge properly. |
| `move_drivers` | For each of `moves`: send `driverId` to station `to`, and show them `text`. |
| `block_battery` | Do not hand out `batteryId`. `why` is `locked` or `hot`. |
| `call_human` | A person has to call the station. `why` is `danger` or `stuck`. Answer with `all_clear` when it is dealt with. |

## `POST /replies`

```bash
curl -X POST http://localhost:8787/api/feed/replies \
  -H "Authorization: Bearer $FEED_TOKEN" -H "Content-Type: application/json" \
  -d '{"id":"msg-8841","kind":"text","stationId":"DL-0412","text":"sab theek hai, dhua nahi hai"}'
```

Every reply has an `id` that you choose, a `kind` and a `stationId`.

| `kind` | More fields |
|---|---|
| `answer` | The partner pressed a button. `answerTo` is the id of the message under which it was, `outcome` is the one of the button. |
| `text` | What the partner wrote or said, in Hindi or English, in either script. Up to 1,000 characters. |
| `technician_arrived` | |
| `technician_done` | `work`: what they found, `[{"cause":"row_trip","row":"Y"},{"cause":"charger_dead","dock":"B4"}]`. An empty list if there was nothing to repair. The causes are in [causes.ts](../src/core/catalog/causes.ts). |
| `all_clear` | A person has dealt with the danger, or hands the station back. |

- Sending a reply again with the same `id` does nothing and returns the same result. Do that whenever you got no answer.
- `{"accepted":false,"why":"This question is no longer open."}` means that the button was under an older
  question. "Yes, there is danger" is the exception. It always counts.
- With a Claude key on the server, a `text` can take a few seconds. Signs of danger that the word list knows do not wait for it.
- Never send that a station works again as a fact of its own. Only the readings can close a case.

## Looking in

- `GET /` shows the time on the server, open cases, the last effect and the last one acknowledged, and in
  `broken` any safety rule that the independent check of the record found broken. That list should be empty.
- `GET /stations/<id>` shows one station: chargers, stock, the conversation, cases and what they are based on.
- `GET /record?after=0&limit=200` shows the record of all cases, in order. `next` is the `after` of the next page.

## If the server stops

Start it again with the same `DATA_DIR`. Stations, technicians, cases, conversations, questions, bookings,
danger and what was learned come back. Battery readings and drivers are not kept, which has this effect:

- Each station is watched for 3 minutes before anything is decided there. Danger is acted on at once.
- A load test that was running starts again. It never counts readings from before the gap.
- Drivers are moved again only after your next `PUT /drivers`.

A question that was open when the server stopped stays open, unless it asked for work at the switches
and the safety answer is too old by now. Then the partner is asked about danger again first.

`DATA_DIR` holds `network.json` and one file per day, `2027-01-15.jsonl`, with one line for everything
that happened at once. The files are only added to. They contain names and what partners wrote, so protect them, and back them up as a
whole. A last line that was cut short by a crash is removed at the next start.

## What is not there yet

- **One process.** Two servers must not share a `DATA_DIR`. There is no takeover by a second one.
- **Files, not a database.** The whole history is read at the start and kept in memory, and nothing is ever deleted.
- **One company, one token.** No tenants, no roles, no rate limit.
- **No way to say that a charger is empty.** One that had a battery and gets no other for 4 minutes looks
  like a silent battery. If this is common at your stations, it has to be added before a pilot.
- **Stations cannot be removed**, only updated.
- **No push.** You have to ask for effects.
- **No test with real hardware.** The limits for current and temperature come from published data and a simulation.
