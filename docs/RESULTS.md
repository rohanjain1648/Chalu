# Results

All numbers here come from simulation. They compare ways of working on the same bad days. They
do not predict what Battery Smart would see, because we do not have the company's data.

This file is written by `npm run eval`, which takes a few minutes. Do not edit it by hand.

## In short

Over 24 simulated days at 15 stations, with 504 faults that somebody other than the power company could end:

- **Stations come back sooner.** Median 21 min, against 72 min for our model of a ticket desk. A single charger: 24 min against 4.0 h.
- **Fewer drivers leave empty-handed.** No more than on the same days without any fault (−3.3 (−5.4 to −1.7) a day). With the ticket desk, faults turn away 28 a day. 715 of the 715 drivers who were moved got their batteries at the other station.
- **Technicians go where they are needed.** 6.6 visits a day, against 23 if somebody is sent for every alarm and 9.8 after a fixed checklist. 0.1 a day found nothing to repair, against 3.1 and 2.5.
- **Closed means working.** 0 of 1040 cases were closed while something was still broken. Without the load test it was 36 of 1091.
- **No safety rule was broken**, checked by a separate auditor that reads the record afterwards.

A fixed checklist loses about as many charger-hours as Chalu (157 against 168 a day). Chalu gets there with 52% fewer questions and 33% fewer visits. It leaves some single chargers for the next planned round on purpose, when waiting costs less than a special trip.

## The comparison

Every column faces the same faults at the same moments. In brackets: 95% interval.

|  | Ticket desk | Alarm, then a technician | Alarm, then a checklist | Chalu |
| --- | ---: | ---: | ---: | ---: |
| Whole station back, median | 72 min (55 min to 89 min) | 48 min (45 min to 52 min) | 41 min (11 min to 69 min) | 21 min (10 min to 29 min) |
| Row of 8 chargers back, median | 70 min (53 min to 90 min) | 49 min (39 min to 59 min) | 10 min (8 min to 54 min) | 83 min (9 min to 2.2 h) |
| Single charger back, median | 4.0 h (3.8 h to 4.5 h) | 3.6 h (3.0 h to 4.4 h) | 31 min (28 min to 38 min) | 24 min (21 min to 29 min) |
| Over within an hour | 18.1% | 29.4% | 64.5% | 64.7% |
| Fault noticed after, median | 43 min | 2 min | 2 min | 2 min |
| Charger-hours lost a day | 354 (317 to 403) | 330 (292 to 380) | 157 (138 to 176) | 168 (144 to 196) |
| Drivers turned away a day, compared with no faults | 28 (24 to 32) | −2.3 (−4.9 to 0.7) | −2.2 (−3.9 to −0.6) | −3.3 (−5.4 to −1.7) |
| Special technician trips a day | 4.2 (3.7 to 4.8) | 12 (10 to 13) | 6.3 (4.8 to 8.0) | 1.8 (1.4 to 2.2) |
| Stops on planned rounds a day | 9.1 (8.4 to 9.8) | 12 (11 to 13) | 3.6 (3.0 to 4.2) | 4.8 (4.2 to 5.6) |
| Visits with nothing to repair, a day | 1.4 (1.0 to 1.8) | 3.1 (2.3 to 4.1) | 2.5 (1.6 to 3.8) | 0.1 (0.0 to 0.3) |
| Questions and steps for partners a day | 50 (45 to 54) | 9.9 (8.4 to 11) | 197 (183 to 212) | 94 (89 to 100) |
| Cost a day, by the price list below | ₹7,141 (₹6,546 to ₹7,780) | ₹6,138 (₹5,563 to ₹6,759) | ₹4,377 (₹3,731 to ₹5,121) | ₹1,847 (₹1,532 to ₹2,136) |
| Closed while still broken | 21 of 964 | 0 of 1037 | 0 of 1031 | 0 of 1040 |
| Opened when nothing was wrong | not measured | 0 of 1037 | 0 of 1031 | 0 of 1040 |
| Named the right fault | not measured | 950 of 1037 | 1008 of 1031 | 1022 of 1040 |
| Broken safety rules | 1 | 0 | 1 | 1 |

- **Ticket desk.** Our model of support by ticket and phone. No battery data, no drivers moved.
- **Alarm, then a technician.** Sees the fault in the battery data and always sends somebody.
- **Alarm, then a checklist.** Sees the fault and asks every partner the same questions in the same order.

Chalu's difference to each, per day, on the same days:

| Chalu minus | Charger-hours lost | Drivers turned away | Technician visits | Cost |
| --- | ---: | ---: | ---: | ---: |
| Ticket desk | −185 (−227 to −150) | −31 (−36 to −26) | −6.7 (−7.6 to −5.8) | −₹5,294 (−₹5,936 to −₹4,680) |
| Alarm, then a technician | −161 (−194 to −132) | −1.1 (−5.1 to 1.9) | −17 (−18 to −15) | −₹4,291 (−₹5,011 to −₹3,655) |
| Alarm, then a checklist | 11 (−10 to 30) | −1.1 (−1.9 to −0.4) | −3.2 (−4.6 to −2.0) | −₹2,530 (−₹3,174 to −₹1,997) |

## What the parts are worth

The same agent with one part switched off.

|  | Chalu | Chalu, drivers not moved | Chalu, no load test |
| --- | ---: | ---: | ---: |
| Whole station back, median | 21 min (10 min to 29 min) | 22 min (9 min to 29 min) | 20 min (9 min to 28 min) |
| Row of 8 chargers back, median | 83 min (9 min to 2.2 h) | 65 min (9 min to 2.1 h) | 9 min (9 min to 1.9 h) |
| Single charger back, median | 24 min (21 min to 29 min) | 25 min (21 min to 29 min) | 21 min (20 min to 27 min) |
| Over within an hour | 64.7% | 64.9% | 66.7% |
| Fault noticed after, median | 2 min | 2 min | 2 min |
| Charger-hours lost a day | 168 (144 to 196) | 169 (145 to 193) | 170 (146 to 197) |
| Drivers turned away a day, compared with no faults | −3.3 (−5.4 to −1.7) | 17 (13 to 21) | −2.6 (−4.0 to −1.2) |
| Special technician trips a day | 1.8 (1.4 to 2.2) | 1.8 (1.4 to 2.2) | 2.0 (1.5 to 2.5) |
| Stops on planned rounds a day | 4.8 (4.2 to 5.6) | 4.8 (4.2 to 5.6) | 7.5 (6.6 to 8.7) |
| Visits with nothing to repair, a day | 0.1 (0.0 to 0.3) | 0.1 (0.0 to 0.3) | 2.3 (1.6 to 3.1) |
| Questions and steps for partners a day | 94 (89 to 100) | 94 (89 to 99) | 93 (89 to 99) |
| Cost a day, by the price list below | ₹1,847 (₹1,532 to ₹2,136) | ₹4,453 (₹3,876 to ₹5,006) | ₹2,427 (₹2,153 to ₹2,755) |
| Closed while still broken | 0 of 1040 | 0 of 1039 | 36 of 1091 |
| Opened when nothing was wrong | 0 of 1040 | 0 of 1039 | 0 of 1091 |
| Named the right fault | 1022 of 1040 | 1019 of 1039 | 1051 of 1087 |
| Broken safety rules | 1 | 1 | 1 |

## When people do not behave

Chalu again, with every partner behaving in the same bad way.

|  | Chalu | One answer in five is wrong | Says "done", does nothing | Never answers |
| --- | ---: | ---: | ---: | ---: |
| Whole station back, median | 21 min (10 min to 29 min) | 27 min (20 min to 39 min) | 1.9 h (1.6 h to 2.3 h) | 2.1 h (2.0 h to 2.2 h) |
| Row of 8 chargers back, median | 83 min (9 min to 2.2 h) | 82 min (9 min to 2.1 h) | 3.3 h (2.5 h to 3.6 h) | 3.4 h (2.7 h to 4.3 h) |
| Single charger back, median | 24 min (21 min to 29 min) | 23 min (20 min to 29 min) | 4.8 h (4.1 h to 5.7 h) | 4.0 h (3.3 h to 4.5 h) |
| Over within an hour | 64.7% | 63.7% | 11.1% | 8.1% |
| Fault noticed after, median | 2 min | 2 min | 2 min | 2 min |
| Charger-hours lost a day | 168 (144 to 196) | 178 (155 to 204) | 612 (539 to 689) | 622 (537 to 712) |
| Drivers turned away a day, compared with no faults | −3.3 (−5.4 to −1.7) | −3.2 (−5.1 to −1.6) | 3.0 (−1.6 to 10) | 2.3 (−0.8 to 6.3) |
| Special technician trips a day | 1.8 (1.4 to 2.2) | 2.0 (1.6 to 2.3) | 6.3 (5.5 to 7.0) | 5.9 (5.3 to 6.6) |
| Stops on planned rounds a day | 4.8 (4.2 to 5.6) | 4.9 (4.3 to 5.7) | 14 (13 to 15) | 14 (13 to 15) |
| Visits with nothing to repair, a day | 0.1 (0.0 to 0.3) | 0.3 (0.1 to 0.4) | 0.8 (0.5 to 1.2) | 0.9 (0.6 to 1.3) |
| Questions and steps for partners a day | 94 (89 to 100) | 96 (91 to 102) | 165 (154 to 177) | 54 (48 to 60) |
| Cost a day, by the price list below | ₹1,847 (₹1,532 to ₹2,136) | ₹1,960 (₹1,684 to ₹2,219) | ₹7,172 (₹6,400 to ₹8,148) | ₹5,844 (₹5,330 to ₹6,468) |
| Closed while still broken | 0 of 1040 | 0 of 1040 | 0 of 1091 | 0 of 1058 |
| Opened when nothing was wrong | 0 of 1040 | 0 of 1040 | 0 of 1091 | 0 of 1058 |
| Named the right fault | 1022 of 1040 | 1020 of 1040 | 884 of 1091 | 923 of 1058 |
| Broken safety rules | 1 | 0 | 0 | 0 |

It gets slower, because more has to wait for a technician. Together, 0 of 3,189 cases were closed while something was still broken, and no safety rule was broken.

## One process for the whole network

1,310 stations with 31,440 chargers, 30 simulated minutes, 110 cases, on one core of a laptop. A new round of battery readings comes every 30 seconds.

| Milliseconds | Median | 99th percentile | Worst |
| --- | ---: | ---: | ---: |
| One round of readings, all stations | 107 | 218 | 229 |
| One decision | 1.8 | 12.3 | 17.4 |

1,310 is the average number of stations in the June 2026 quarter, from press coverage of the company's filing (see [SOURCES.md](SOURCES.md)).

## How it was measured

**The bad day.** Every station gets 1.4 faults between 07:12 and 20:00, and about two in three supply lines have an area power cut or low voltage. That is far more than on a real day. The mix is deliberately not the one the agent assumes: chargers fail more often, area cuts are rarer, and 4% of the faults are of a kind the agent has no name for. Days 601 to 624 were not looked at while building the agent. Days 201 to 212, 401 to 412 and 501 to 524 were: they showed us mistakes that we then fixed, so they no longer count.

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
