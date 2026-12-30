# Results

All numbers here come from simulation. They compare ways of working on the same bad days. They
do not predict what Battery Smart would see, because we do not have the company's data.

This file is written by `npm run eval`, which takes a few minutes. Do not edit it by hand.

## In short

Over 24 simulated days at 15 stations, with 490 faults that somebody other than the power company could end:

- **Stations come back sooner.** Median 23 min, against 79 min for our model of a ticket desk. A row of chargers: 10 min against 62 min, and 9 min with a fixed checklist. A single charger: 27 min against 4.9 h.
- **Fewer drivers leave empty-handed.** No more than on the same days without any fault (−2.7 (−4.2 to −1.3) a day). With the ticket desk, faults turn away 27 a day. 746 of the 746 drivers who were moved got their batteries at the other station.
- **Technicians go where they are needed.** 6.9 visits a day, against 22 if somebody is sent for every alarm and 14 after a fixed checklist. 0.1 a day found nothing to repair, against 2.3 and 5.8.
- **Closed means working.** 0 of 1075 cases were closed while something was still broken. Without the load test it was 53 of 1125.
- **No safety rule was broken**, checked by a separate auditor that reads the record afterwards.

A fixed checklist loses about as many charger-hours as Chalu (183 against 170 a day). Chalu gets there with 51% fewer questions and 49% fewer visits. It leaves some single chargers, and some rows with a wiring fault, for the next planned round on purpose, when waiting costs less than a special trip.

## The comparison

Every column faces the same faults at the same moments. In brackets: 95% interval.

|  | Ticket desk | Alarm, then a technician | Alarm, then a checklist | Chalu |
| --- | ---: | ---: | ---: | ---: |
| Whole station back, median | 79 min (67 min to 89 min) | 52 min (44 min to 59 min) | 58 min (41 min to 68 min) | 23 min (20 min to 27 min) |
| Row of 8 chargers back, median | 62 min (54 min to 1.6 h) | 55 min (38 min to 68 min) | 9 min (9 min to 32 min) | 10 min (8 min to 22 min) |
| Single charger back, median | 4.9 h (4.5 h to 5.6 h) | 5.4 h (4.8 h to 6.9 h) | 38 min (32 min to 41 min) | 27 min (23 min to 31 min) |
| Over within an hour | 19.8% | 25.9% | 61.0% | 64.7% |
| Fault noticed after, median | 44 min | 2 min | 2 min | 2 min |
| Charger-hours lost a day | 360 (316 to 412) | 373 (328 to 427) | 183 (146 to 239) | 170 (138 to 205) |
| Drivers turned away a day, compared with no faults | 27 (24 to 31) | −1.9 (−3.8 to 0.0) | −2.5 (−4.2 to −1.0) | −2.7 (−4.2 to −1.3) |
| Special technician trips a day | 5.0 (4.2 to 5.8) | 12 (11 to 13) | 9.8 (5.5 to 18) | 1.8 (1.4 to 2.3) |
| Stops on planned rounds a day | 9.7 (8.8 to 11) | 9.8 (8.7 to 11) | 3.7 (3.1 to 4.2) | 5.0 (4.3 to 5.8) |
| Visits with nothing to repair, a day | 1.4 (1.0 to 1.8) | 2.3 (1.6 to 3.1) | 5.8 (1.8 to 13) | 0.1 (0.0 to 0.2) |
| Questions and steps for partners a day | 51 (48 to 54) | 11 (9.2 to 13) | 200 (190 to 210) | 99 (95 to 103) |
| Cost a day, by the price list below | ₹7,481 (₹6,899 to ₹8,121) | ₹6,102 (₹5,662 to ₹6,575) | ₹5,801 (₹4,020 to ₹9,232) | ₹2,023 (₹1,756 to ₹2,298) |
| Closed while still broken | 24 of 994 | 0 of 1087 | 0 of 1057 | 0 of 1075 |
| Opened when nothing was wrong | not measured | 0 of 1087 | 0 of 1057 | 0 of 1075 |
| Named the right fault | not measured | 943 of 1087 | 1040 of 1057 | 1059 of 1075 |
| Broken safety rules | 4 | 0 | 0 | 0 |

- **Ticket desk.** Our model of support by ticket and phone. No battery data, no drivers moved.
- **Alarm, then a technician.** Sees the fault in the battery data and always sends somebody.
- **Alarm, then a checklist.** Sees the fault and asks every partner the same questions in the same order.

Chalu's difference to each, per day, on the same days:

| Chalu minus | Charger-hours lost | Drivers turned away | Technician visits | Cost |
| --- | ---: | ---: | ---: | ---: |
| Ticket desk | −190 (−249 to −134) | −30 (−34 to −26) | −7.8 (−8.7 to −6.8) | −₹5,458 (−₹5,992 to −₹4,880) |
| Alarm, then a technician | −203 (−255 to −148) | −0.8 (−1.8 to 0.0) | −15 (−16 to −14) | −₹4,079 (−₹4,444 to −₹3,683) |
| Alarm, then a checklist | −13 (−73 to 37) | −0.2 (−0.8 to 0.5) | −6.6 (−14 to −2.5) | −₹3,778 (−₹6,966 to −₹2,080) |

## What the parts are worth

The same agent with one part switched off.

|  | Chalu | Chalu, drivers not moved | Chalu, no load test |
| --- | ---: | ---: | ---: |
| Whole station back, median | 23 min (20 min to 27 min) | 24 min (20 min to 27 min) | 25 min (20 min to 28 min) |
| Row of 8 chargers back, median | 10 min (8 min to 22 min) | 9 min (8 min to 22 min) | 9 min (8 min to 21 min) |
| Single charger back, median | 27 min (23 min to 31 min) | 27 min (23 min to 31 min) | 27 min (21 min to 30 min) |
| Over within an hour | 64.7% | 64.1% | 64.1% |
| Fault noticed after, median | 2 min | 2 min | 2 min |
| Charger-hours lost a day | 170 (138 to 205) | 171 (140 to 208) | 180 (147 to 216) |
| Drivers turned away a day, compared with no faults | −2.7 (−4.2 to −1.3) | 18 (15 to 22) | −2.8 (−4.2 to −1.3) |
| Special technician trips a day | 1.8 (1.4 to 2.3) | 1.8 (1.4 to 2.3) | 2.2 (1.8 to 2.6) |
| Stops on planned rounds a day | 5.0 (4.3 to 5.8) | 5.0 (4.3 to 5.8) | 8.4 (7.3 to 9.5) |
| Visits with nothing to repair, a day | 0.1 (0.0 to 0.2) | 0.1 (0.0 to 0.2) | 2.8 (2.0 to 3.4) |
| Questions and steps for partners a day | 99 (95 to 103) | 99 (94 to 103) | 99 (95 to 104) |
| Cost a day, by the price list below | ₹2,023 (₹1,756 to ₹2,298) | ₹4,765 (₹4,337 to ₹5,239) | ₹2,645 (₹2,316 to ₹2,968) |
| Closed while still broken | 0 of 1075 | 0 of 1072 | 53 of 1125 |
| Opened when nothing was wrong | 0 of 1075 | 0 of 1072 | 0 of 1125 |
| Named the right fault | 1059 of 1075 | 1055 of 1072 | 1083 of 1119 |
| Broken safety rules | 0 | 0 | 0 |

## When people do not behave

Chalu again, with every partner behaving in the same bad way.

|  | Chalu | One answer in five is wrong | Says "done", does nothing | Never answers |
| --- | ---: | ---: | ---: | ---: |
| Whole station back, median | 23 min (20 min to 27 min) | 28 min (25 min to 46 min) | 74 min (65 min to 80 min) | 83 min (75 min to 1.6 h) |
| Row of 8 chargers back, median | 10 min (8 min to 22 min) | 10 min (9 min to 51 min) | 3.2 h (2.6 h to 3.5 h) | 3.4 h (2.8 h to 3.9 h) |
| Single charger back, median | 27 min (23 min to 31 min) | 27 min (22 min to 30 min) | 5.2 h (4.3 h to 6.4 h) | 5.0 h (4.4 h to 6.6 h) |
| Over within an hour | 64.7% | 62.7% | 12.4% | 9.2% |
| Fault noticed after, median | 2 min | 2 min | 2 min | 2 min |
| Charger-hours lost a day | 170 (138 to 205) | 192 (157 to 228) | 533 (473 to 599) | 543 (485 to 612) |
| Drivers turned away a day, compared with no faults | −2.7 (−4.2 to −1.3) | −2.8 (−4.4 to −1.0) | −1.0 (−3.0 to 1.1) | −0.5 (−2.5 to 1.7) |
| Special technician trips a day | 1.8 (1.4 to 2.3) | 2.1 (1.6 to 2.6) | 6.3 (5.7 to 7.0) | 6.3 (5.5 to 7.0) |
| Stops on planned rounds a day | 5.0 (4.3 to 5.8) | 5.1 (4.4 to 5.9) | 13 (12 to 14) | 14 (13 to 14) |
| Visits with nothing to repair, a day | 0.1 (0.0 to 0.2) | 0.2 (0.0 to 0.4) | 1.0 (0.5 to 1.5) | 0.9 (0.5 to 1.3) |
| Questions and steps for partners a day | 99 (95 to 103) | 103 (99 to 107) | 170 (159 to 182) | 53 (45 to 62) |
| Cost a day, by the price list below | ₹2,023 (₹1,756 to ₹2,298) | ₹2,181 (₹1,868 to ₹2,486) | ₹6,723 (₹6,246 to ₹7,229) | ₹5,529 (₹5,089 to ₹6,004) |
| Closed while still broken | 0 of 1075 | 0 of 1069 | 0 of 1089 | 0 of 1090 |
| Opened when nothing was wrong | 0 of 1075 | 0 of 1069 | 3 of 1092 | 0 of 1090 |
| Named the right fault | 1059 of 1075 | 1053 of 1069 | 915 of 1086 | 949 of 1090 |
| Broken safety rules | 0 | 0 | 0 | 0 |

It gets slower, because more has to wait for a technician. Together, 0 of 3,248 cases were closed while something was still broken, and no safety rule was broken.

## One process for the whole network

1,310 stations with 31,440 chargers, 30 simulated minutes, 110 cases, on one core of a laptop. A new round of battery readings comes every 30 seconds.

| Milliseconds | Median | 99th percentile | Worst |
| --- | ---: | ---: | ---: |
| One round of readings, all stations | 110 | 235 | 260 |
| One decision | 2.2 | 9.7 | 72.1 |

1,310 is the average number of stations in the June 2026 quarter, from press coverage of the company's filing (see [SOURCES.md](SOURCES.md)).

## How it was measured

**The bad day.** Every station gets 1.4 faults between 07:12 and 20:00, and about two in three supply lines have an area power cut or low voltage. That is far more than on a real day. The mix is deliberately not the one the agent assumes: chargers fail more often, area cuts are rarer, and 4% of the faults are of a kind the agent has no name for. Days 701 to 724 were not looked at while building the agent. Days 201 to 212, 401 to 412, 501 to 524 and 601 to 624 were: they showed us mistakes that we then fixed, so they no longer count.

**The clock.** Times run from the moment something breaks, not from the moment it is noticed, until the simulated equipment works again. Faults that only the power company can end are left out, because no policy can shorten them. A run lasts 30 hours, so that visits planned for the next morning are included.

**The truth.** Scores are read from the simulated equipment. The agent never sees it, and a test fails if any agent module imports the simulator.

**The ticket desk is our own model**, not Battery Smart's process, which we have not seen. We made it kind: partners report as soon as they notice, answer every call, and are never misunderstood. Assumed medians: 6 minutes to notice a dark station, 15 for a row, 60 for one charger, and 20 minutes until the first call.

**The price list** is the one the agent itself uses (`src/core/config.ts`): ₹71.50 of revenue and ₹60 of a driver's time for every driver turned away, ₹400 for a special trip, ₹150 for a stop on a planned round, ₹4 for interrupting a partner plus ₹2 a minute, ₹600 when a person has to take over. Only the revenue comes from the company's filing. The rest is assumed.

**Intervals** come from drawing whole days again, 1,000 times. Faults on one day share the same technicians and traffic, so they are not independent.

## What this does not show

- How often things really break, or how long repairs really take. Both need the company's records.
- How real partners answer. Ours make a mistake in 6% of answers and write in Hindi, Hinglish and English, but they are made up.
- Whether real chargers and batteries give signals as clean as ours. Readings here have noise and gaps, but no broken sensors.
- A charger that dies with a full battery on it stays unnoticed until a low battery goes on. A full battery draws no current either way.
