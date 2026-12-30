# Sources

Every outside fact that Chalu uses, what we worked out from it, and what we had to assume
because no source gives it. All links were read on 30 December 2026.

No public source says how often Battery Smart's stations or chargers fail, or how long they
stay out of service. Nothing in this project claims to know.

## Facts about the network

| Fact | Used for | Source |
|---|---|---|
| Revenue in FY26: ₹314.72 crore. 80+ cities. 300,000+ batteries. An average of 244,994 in service in FY26 | Money lost per missed swap, size of the network | [Autocar Pro, on the draft prospectus](https://www.autocarpro.in/feature/inside-battery-smarts-per-battery-economics-136687) |
| Partners pay for electricity and staff. A three-wheeler takes two batteries, a two-wheeler one. A swap takes 2 to 7 minutes | How drivers and stocks behave in the simulator | the same article |
| 44.01 million swaps in FY26. On average 1,408 stations in FY26, and 1,310 in the quarter to June 2026. 768.89 MWh of batteries | Money per swap, swaps per station, size of the speed test | [Sahyadri Startups](https://sahyadristartups.com/spotlight/battery-smart-ipo-debt-battery-expansion/) |
| 1,600+ stations in 50+ cities and 270,000+ connected batteries | A second, earlier count | [Autocar Pro](https://www.autocarpro.in/news/battery-smart-concludes-debut-hacksmart-tech-hackathon-with-aws-130961), [SMEStreet](https://smestreet.in/sectors/battery-smart-hosts-hacksmart-to-solve-ev-tech-challenges-11074577) |
| Batteries are monitored in real time. Partners earn ₹25 to ₹30 per swap. 500 to 600 batteries a week are set aside for inspection. Stations have isolation tools and trained people | The idea that batteries can act as sensors; "set the battery aside"; open point in [SAFETY.md](SAFETY.md) | [Blume Ventures, 2025](https://blume.vc/commentaries/hidden-in-plain-sight-how-two-iitians-electrified-indias-last-mile-one-battery-swap-at-a-time) |
| Partners get help through tickets and a support centre that is open day and night | What we compare with: the "ticket desk" in [RESULTS.md](RESULTS.md). How that desk works inside is our own model, not a description of the company | [Partner app](https://play.google.com/store/apps/details?id=com.batterysmart.partner), [partner page](https://www.batterysmart.in/partners) |
| The task: five things the agent must do | [README](../README.md) | [HackSmart 2.0](https://spaces.geekroom.co.in/hackathons/hacksmart-2) |

## Facts about electricity and chargers

| Fact | Used for | Source |
|---|---|---|
| An e-rickshaw charger gives 58.4 V and 25 A. A steady red light is a fault that needs the charger switched off and on; a blinking one clears by itself. It works at 160 to 280 V and 0 to 50 °C | Current a healthy charger gives, the step "restart the charger", low voltage | [Servotech datasheet](https://www.servotech.in/blog/wp-content/uploads/2026/01/Electric-3-Wheeler-Battery-Charger-2.pdf) |
| Towns had power for up to 23.4 hours a day in FY26, the countryside for 22.6 | A power cut in the area is a common cause and must not cost a technician's trip | [Press Information Bureau](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2352234&reg=3&lang=1) |
| Uttar Pradesh ended the prepaid mode of its smart meters in May 2026; until then most of them were prepaid | "Low balance" and "bill not paid" are both possible reasons for a dead meter | [Business Today](https://www.businesstoday.in/india/story/up-smart-electricity-meters-postpaid-mode-after-consumer-complaints-529732-2026-05-05) |

The sources of the safety rules are listed next to each rule in [SAFETY.md](SAFETY.md#where-the-rules-come-from).

## Method

Choosing the next question or repair by expected cost: D. Heckerman, J. S. Breese and
K. Rommelse, [Decision-Theoretic Troubleshooting](https://www.microsoft.com/en-us/research/publication/decision-theoretic-troubleshooting/),
1995. Our planner looks three steps ahead and adds waiting, technicians, drivers and safety
rules.

## What we worked out

| Figure | How |
|---|---|
| ₹71.5 of revenue per swap | ₹314.72 crore / 44.01 million swaps, both FY26 |
| About 86 swaps per station and day | 44.01 million / 1,408 stations / 365 days |
| About 2.56 kWh per battery | 768.89 MWh / 300,000 batteries. At 51 V that is about 50 Ah |
| About 790 station-hours without supply per day, if every station were in a town | (24 − 23.4) hours × 1,310 stations. An upper-end picture of area cuts, not of faults |

A simulated station has 24 chargers and 44 to 64 drivers a day. Real stations are probably
larger: about 113,000 batteries are not in a vehicle at any moment (300,000 less two for each
three-wheeler and one for each two-wheeler), which is some 86 per station.

## What we assumed

These need the company's own data before a pilot.

| Assumption | Where it is set |
|---|---|
| A battery on charge reports its current about every 30 seconds, and the system knows which charger it is on. The press only says that batteries are connected and monitored in real time | [config.ts](../src/core/config.ts) |
| Which chargers hang on which switch is known. Here the letter in a charger's name says it: R3 is on the switch of row R | [findings.ts](../src/core/sense/findings.ts) |
| How often each fault happens. The agent corrects this from confirmed repairs | [causes.ts](../src/core/catalog/causes.ts) |
| How likely each reading or answer is under each fault, and that about one answer in 15 is wrong | [likelihoods.ts](../src/core/catalog/likelihoods.ts) |
| Costs: ₹60 for a driver's wasted visit, ₹400 for a technician's special trip, ₹150 for a stop on a planned trip, about ₹1,000 a day for a partner's time, ₹600 when a person takes over | [config.ts](../src/core/config.ts) |
| How long cuts and repairs take, how fast people and technicians travel | [config.ts](../src/core/config.ts), [causes.ts](../src/core/catalog/causes.ts) |
| How many drivers come in each hour of the day | [impact.ts](../src/core/think/impact.ts) |
| Temperature limits: 60 °C, or 3 °C in 90 seconds without current | [config.ts](../src/core/config.ts) |
| How the simulated people behave: partners, technicians, drivers | [people.ts](../src/core/twin/people.ts) |

The stations carry the names of real neighbourhoods in East Delhi. Their positions, wiring,
partners and drivers are invented.
