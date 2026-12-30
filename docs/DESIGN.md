# Design

**Chalu** (चालू) is Hindi for "up and running". It is an agent that takes a battery-swap
station from the first sign of a fault to a fix that has been proven under load. It answers
track 3 of HackSmart 2.0, *Station Back in Service*.

This page is for someone who will read or change the code. What the agent may ask of a person
is in [SAFETY.md](SAFETY.md), the measurements are in [RESULTS.md](RESULTS.md), and where every
outside fact comes from is in [SOURCES.md](SOURCES.md).

## The idea

Every battery in the network already reports its own current, voltage, charge and
temperature. So the batteries on charge are up to 24 sensors inside every station. A tripped
main switch, a dead charger, a locked battery and an area power cut each leave a different
pattern in those currents.

Chalu reads the pattern, works out what is probably wrong, asks the partner only the questions
that would change its mind, sends a technician when that is the cheapest way out, moves the
drivers who would find no battery, and closes the case when the batteries themselves show that
the current is back. It needs no new hardware.

## What the brief asks for, and where it lives

| The brief says | What Chalu does | Code |
|---|---|---|
| Work out what is likely wrong | Weighs 14 causes against everything it has seen and shows which clue moved the odds | [findings.ts](../src/core/sense/findings.ts), [beliefs.ts](../src/core/think/beliefs.ts) |
| Guide the partner through safe checks | Picks the next step by expected cost, from a fixed list of 16, in Hindi or English | [planner.ts](../src/core/think/planner.ts), [steps.ts](../src/core/catalog/steps.ts), [safety.ts](../src/core/guard/safety.ts) |
| Bring in a technician when needed | Compares "now", "with the next planned round" and "not at all" in rupees. Chooses who will finish first, lists the parts to carry, and sends someone else if nobody comes | [dispatch.ts](../src/core/act/dispatch.ts) |
| Limit the impact on drivers | Works out which arriving drivers would find fewer than two charged batteries, moves only those, and keeps two batteries for each at the other station | [impact.ts](../src/core/think/impact.ts), [drivers.ts](../src/core/act/drivers.ts) |
| Confirm the station works before closing | Load test, read from battery current. Nobody's word closes a case | [verify.ts](../src/core/act/verify.ts) |

## The life of a case

[agent.ts](../src/core/case/agent.ts) runs one round every 30 seconds, for all stations:

```
notice ─► update the odds ─► choose the cheapest next move ─► safety guard ─► ask, book or wait
   ▲                                                                                  │
   └────────────── load test ◄── a repair, or the power is back ◄─────────────────────┘
```

**Notice.** A battery that was drawing 3 A or more and stops was cut off; one that is nearly
full just fades out, and that is no fault. Two batteries cut off within a minute of each other,
with nobody else in the row still drawing current, mean that the row has lost its supply. A
problem has to be there on two readings before a case opens. If half the trackers or more are
silent, the agent is blind and concludes nothing.

**How big is it?** When too few low batteries are on charge to tell a dead charger from a dark
station, the first question is "How many are off?". The case then becomes a case about the row
or the station. A bigger case speaks for the smaller ones inside it.

**The odds.** Fourteen causes, one of which is "something else". Each clue has a table of how
likely it is under each cause: the pattern of the current, what neighbouring stations on the
same supply line see, the temperature, the partner's answers, the result of a repair, what the
technician found, the history of that battery and that charger. The odds are always worked out
again from all clues, and only the newest answer to each question counts, so nothing is counted
twice. An answer from a partner is taken to be wrong about once in 15 times.

**The next move.** The planner looks three steps ahead over questions, repairs, waiting,
technicians and handing over to a person, and prices each path in rupees: drivers turned away
until the end, the technician's trip, the partner's time, and the cost of being wrong. The
method is decision-theoretic troubleshooting (Heckerman, Breese and Rommelse, 1995). The
options it turned down are kept in the record with their prices.

**A second look.** People misread things. If one answer alone stands in the way of a repair, for
example "the switch is up", the agent may ask for the same look again, once. The new answer
replaces the old one. Before this, a single wrong answer could cost a row of chargers hours.

**The guard.** Plain rules between every decision and the partner. See [SAFETY.md](SAFETY.md).

**Reading the outcome.** Whether a repair worked is read from the batteries. If a battery
should have moved, its number has to show up on the other charger. If an exchange shows that
the battery is bad and not the charger, the case follows the battery.

**When things change.** What the partner saw goes out of date: if the power comes back next
door but not here, or paying the bill changed nothing, the agent forgets the old answers and
looks again. If the same problem returns within an hour, the case opens again and the step that
"fixed" it counts as failed, unless there is a new reason, such as an area cut.

**One partner, one conversation.** Two cases at one station never talk at the same time. A
partner who does not answer gets one reminder, and after that the agent goes on without them.

## The load test

A charger has proved itself when its battery has taken at least 80% of the current it should
take, without a break, for

| Minutes | When |
|---|---|
| 5 | normally |
| 10 | after a switch was reset, or when a row or station came back by itself |
| 15 | when a single charger came back by itself, or when a charger's current has come and gone in this case, whoever says it is repaired. A loose plug does that |

A nearly full battery takes almost nothing, so it proves nothing. For a single charger the
agent asks for a low battery. A station needs three chargers that have proved themselves and a
row needs two; if after 15 more minutes there are not enough low batteries, one is enough.
Chargers that stay dead while the station comes back get a case of their own.

A row or station test fails when nothing at all is flowing any more, even if some chargers had
already proved themselves. We learned that from simulated day 519, where a case was closed 90
seconds after a new wiring fault had made the whole station dark, because the chargers that had
passed earlier were counted first.

After closing, the agent watches the station for another hour and drivers for four, because
batteries that were not charged during the fault are still missing.

## Technicians

- The one expected to finish first gets the job: travel time, plus 60 minutes weighted by the
  chance that they lack the skill, plus 90 minutes weighted by the chance that they lack the
  part.
- The job card says what is wrong, the likely causes, what was tried, which parts to bring, and
  what to watch out for.
- One trip per case. There is never a second technician for a case that already has one coming.
  A new problem at the same station goes to the one who is already there, and "now" replaces
  "with the next round" if things get worse.
- Someone who is 30 minutes late is taken off the job, and somebody else goes. They are not
  asked again for three hours unless there is nobody else.
- What they find is a clue like any other, only a strong one. "Fixed" from a technician starts
  a load test, and they are asked to stay until it has passed. After two repairs that did not
  hold, a person takes over.
- If the cause turns out to be outside the station, such as an area cut, they may leave.

## Drivers

When two or more chargers are out, or there is danger, the agent goes through the drivers who
are on their way, in order of arrival, and moves only those who would find fewer than two
charged batteries. They go to the nearest station that has power and batteries to spare after
its own drivers, within 10 km by road and within 80% of what their battery can still do. Two
batteries are kept there for 45 minutes. If there is no such station, the agent says so.

## Learning

Every confirmed repair moves the odds of the causes a little. The starting values count as 109
cases, so one odd week does not turn them round. A station that came back by itself teaches
nothing. Chargers that were repaired three times in 14 days are listed on the city page; the
agent does not act on that list yet.

## The record

A case is a list of events, and its state is rebuilt by replaying them. The record holds every
clue, every decision with the rejected options, every question and answer, every visit and
test. Three things come out of that: a person can check any decision later, [audit.ts](../src/core/guard/audit.ts)
can look for broken safety rules without trusting the agent, and an agent that was stopped can
carry on from its record ([recall.ts](../src/core/case/recall.ts)). It starts running load
tests again after a stop, because nobody was watching.

## Where Claude fits

Claude is optional. Without a key, everything on the page works: a list of Hindi, Hinglish and
English words reads the partner's messages.

With a key, the server lets Claude read each message as well, for sentences the word list does
not know. The answer is limited to what can be asked at that moment, and the two readings are
put together: danger counts if either of them sees it, and if they contradict each other the
agent asks again. If Claude is slow or fails, the word list decides alone.

With `BRAIN=claude` it also chooses the next move, from the planner's menu, and the guard checks
the choice like any other. It never sees what the partner wrote while it does that, and it
cannot close a case or give an all-clear.

Why not let a language model decide everything? Somebody standing next to 24 lithium batteries
should not be the one to discover its mistake. And a decision that is computed can be explained,
repeated, and tried on thousands of simulated faults.

## How it is put together

```
                 src/core   no packages, runs in a browser, on a server and in a test
   ┌───────────────────────────────────────────────────────────────────────────────┐
   │  twin/     the simulated city: stations, batteries, drivers, people             │
   │    │  battery samples, replies                       ▲  messages, bookings      │
   │    ▼                                                 │                          │
   │  sense/ ──► think/ ──► guard/ ──► act/       case/agent.ts runs the loop        │
   │                                              catalog/  language/  learn/        │
   │                                                                                 │
   │  runtime.ts  city + agent      session.ts  clock, commands, story               │
   │  view/       everything the page shows, as plain data                           │
   └───────────────────────────────────────────────────────────────────────────────┘
          ▲                              ▲                              ▲
     src/web (React)               src/server (Hono)               src/eval
     runs the core in the          cities to share, the            plays whole days and
     page, or follows a            partner's phone, Claude,        counts what happened
     server                        a door for real stations
```

- **The agent cannot see the answer.** The simulator knows which fault is real. The agent gets
  battery samples and people's replies, and a test fails if any part of it imports the
  simulator ([architecture.test.ts](../tests/architecture.test.ts)).
- **One agent, three hosts.** The page, the server and the evaluation run the same class.
- **The page works alone.** The whole city and the agent can run in the browser tab. With the
  server, several screens and a phone share one city.
- **The server** keeps up to 100 cities, each with its own random address, and forgets one
  after 30 minutes without visitors. Real stations use another door, `/api/feed`: samples and
  replies go in, messages and bookings come out ([API.md](API.md)).
- **An outside cause is one incident.** On the city page, all stations that an area cut took
  down are shown as one, until each of them has passed its own test.

## How it is measured

[src/eval](../src/eval) plays whole days of 15 stations with 1.4 faults per station, far more
than a real day has. The mix of faults is deliberately not the one the agent assumes, and 4% are
of a kind that is not on its list. The same days are played by

- a ticket desk, which is our own model and not a description of any company,
- an alarm that always sends a technician,
- an alarm that goes through a fixed checklist with the partner,
- Chalu, and Chalu with one part taken away (moving drivers, the load test),
- Chalu with partners who are often wrong, who say "done" without doing it, or who are silent.

Scores are read from the simulated equipment and not from what the agent believes.

While building, we looked at days 201 to 212, 401 to 412, 501 to 524 and 601 to 624 and fixed
the mistakes they showed us, so they are no longer unseen and do not count. The published days,
701 to 724, are ones we had not looked at. Results move between sets of days: in three of the
earlier sets the median time to bring a whole station back was 24, 21 and 11 minutes.

## Choices we considered

| Question | Options | Choice and reason |
|---|---|---|
| Which track? | Battery matching, custody disputes, station recovery | **Station recovery.** It uses data the company already collects, it can be shown live by breaking things, and it can be measured without private data |
| Who decides? | Language model, fixed script, decision engine | **Decision engine**, with Claude for language. It can explain itself, be tested, and work without a network |
| Who closes a case? | Partner, technician, timer, load test | **Load test.** The only one that is never in a hurry |
| How to show it? | Recorded data, live simulator | **Live simulator** with physical rules, so that a visitor can break something we did not rehearse |

## What is assumed

[SOURCES.md](SOURCES.md#what-we-assumed) has the full list. These matter most, because the idea
stands or falls with them:

1. The system knows which charger a battery is on. If it does not, a QR code on each charger or
   one more question to the partner would give the same.
2. Which chargers share a switch was written down at installation.
3. A battery on charge reports about every 30 seconds.
4. How often each fault happens, and what each clue means, are our estimates. The first is
   corrected by confirmed repairs, the second is not.

The numbers live in four places: [config.ts](../src/core/config.ts) (limits, times, money),
[causes.ts](../src/core/catalog/causes.ts) (how often each fault happens),
[likelihoods.ts](../src/core/catalog/likelihoods.ts) (what each clue means) and
[impact.ts](../src/core/think/impact.ts) (when drivers come).

## Not in scope

- Payments, driver onboarding, battery matching (track 1), custody disputes (track 2).
- A connection to the company's own apps. Chalu hands out messages and bookings as data; nobody
  has connected them to a partner app, a messenger or a phone line yet.
- Stations whose chargers are not on a row switch and one main switch.
