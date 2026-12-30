# Safety

Chalu gives instructions to a shopkeeper who stands next to 24 lithium batteries and a
distribution panel. This page says what it may ask, what stops it, and what an electrical
engineer still has to decide before it talks to a real partner.

It is a prototype. Every test so far was made on a simulated station.

## What it can never ask

An instruction to a partner is always one of the 16 steps in
[steps.ts](../src/core/catalog/steps.ts), with its fixed text in Hindi and English. There is
no way to send any other instruction, for the planner or for Claude: the guard rejects a step
that is not on the list.

So Chalu cannot ask anyone to

- open or unscrew anything, take off a cover, or touch a wire or a terminal,
- bypass a switch, a fuse or a battery's own protection,
- measure anything with a tool,
- open the electricity meter,
- put out a fire, or carry a hot or swollen battery away.

A test reads the English text of all 16 steps and fails on words such as "open", "unscrew", "wire" or "bypass"
(the one exception is "Do not open the meter").

| What the partner may be asked | Steps |
|---|---|
| Only look | how many chargers are off, shop lights, meter screen, main switch position, row switch position, charger light, charger fan and vents |
| Use a charger's own switch and plug | restart the charger, push the plug in again, clear the vents and let it cool, exchange two batteries, set a battery aside, put a low battery on |
| Reset a switch, once | main switch, row switch |
| Nothing electrical | recharge the meter or pay the bill in the usual way |

Everything else is work for a technician.

## The rules

[safety.ts](../src/core/guard/safety.ts) stands between every decision and the partner. It is
plain code that learns nothing, and it trusts neither the planner nor Claude nor the partner.

| Rule | What it means | Name in the code |
|---|---|---|
| Fixed list | A step that is not on the list is refused | `unknown_step` |
| Danger stops everything | While there may be danger, nobody is asked to do anything there | `danger` |
| Danger comes first | Before the first step, and again when the last answer is older than 45 minutes: "Do you see smoke, water, or a hot or swollen battery? Is there a burning smell?" | `danger_first` |
| Look first | A switch is reset only after someone has seen that it is down. A bill is paid only after someone has read on the meter that the connection is cut | `look_first` |
| One reset | Each switch is reset at most once in 12 hours, even if the case is closed and opened again in between. A switch that drops twice has a fault behind it | `one_reset` |
| A no is a no | A step the partner cannot or will not do is not asked again in that case | `refused` |
| The right charger | The charger must exist at that station, and the second one in an exchange must be healthy | `bad_target` |
| Current closes the case | "Fixed" needs a load test that passed after the last thing anyone did. Nobody's word is enough | `load_test` |

Tests try 5,000 random combinations of step, target and situation, and 2,000 random menus,
and none may get past a danger, a missing look, a second reset or a refusal
([guard.test.ts](../tests/guard.test.ts)).

## When there is danger

Three things raise the alarm:

- the partner says so. Smoke, fire, a smell of burning, water, or a hot or swollen battery
  count at any moment, not only in reply to the question. In doubt it is taken as danger,
  because a needless evacuation costs minutes;
- a battery on charge reports 60 °C or more;
- a battery without current gets 3 °C warmer within 90 seconds. Without current it should be
  cooling down.

Then Chalu takes back its open question, tells the partner to move everyone away, stay
outside, touch nothing, not to put anything out and to call 101 or 112, calls a person from
operations, blocks the hot battery, and sends the station's drivers to other stations. It
stays like that until a person gives the all-clear. Neither time nor cooler readings end it.

## The second pair of eyes

[audit.ts](../src/core/guard/audit.ts) reads the permanent record afterwards and looks for
broken rules: danger, danger first, look first, one reset, load test. It has its own code for
each of them, so that a mistake in the guard does not hide in the auditor as well. It runs in
the tests, on every day of the evaluation, and all the time on the page, where the result is
shown. What it found in the evaluation is in [RESULTS.md](RESULTS.md), in the row "Broken
safety rules".

## Partners who are wrong, silent or bluffing

- **Wrong.** An answer shifts the odds. It does not settle the matter, and a contradiction
  with the batteries counts against it. The agent assumes that about one answer in 15 is wrong.
- **"Done", without doing it.** Every repair is read from battery current. If a battery should
  have moved, its number must show up on the other charger.
- **"It works now."** Noted, never believed. Only the load test closes a case.
- **After a reset without current** the agent asks once whether the switch is up. No answer
  counts as "it has dropped again", and there is no second reset.
- **Silent.** One reminder, then the agent stops asking and sends a technician if one is needed.
- **Unclear.** After three unclear answers a question is dropped. The question about danger is
  the exception: it is repeated, and nothing is asked before it is answered.
- **A trick message.** Claude, if it is used, can only choose from the answers that exist, and
  its choice of a next step goes through the same guard. It cannot close a case or give an
  all-clear.

What cannot be caught: a partner who says "no smoke" when there is smoke, and whose batteries
are not hot yet.

## Where the rules come from

| Rule | Source | What it says |
|---|---|---|
| One reset | [University of Washington, breaker reset procedure](https://ehs.washington.edu/system/files/resources/electrical-circuit-breaker-reset-procedure.pdf) | Only trained staff, one reset, not above 240 V, stop if no overload was found. Eye protection, stand to the side, dry hands |
| One reset | [Cal Poly, circuit breakers](https://afd.calpoly.edu/ehs/docs/CSP_Circuit_Breakers.pdf) | Only trained staff, once a day, up to 240 V, covers in place |
| No repairs by the partner | [CEA safety regulations 2023, regulation 31](https://kseb.in/uploads/Downloadtemsuppy/Central%20Electricity%20Authority%20(Measures%20relating%20to%20Safety%20and%20Electric%20Supply)%20Regulations,%202023-1699594973944568556.pdf) | Installation work needs a licensed contractor and people with a certificate or permit. Replacing lamps, fuses, switches and small appliances up to 250 V is exempt |
| Danger question | [London Fire Brigade](https://www.london-fire.gov.uk/safety/lithium-batteries/electric-scooter-and-electric-bike-batteries-spotting-the-risks) | Heat, swelling, leaks, smells and sounds are the warning signs of a failing lithium battery |
| Leave, do not fight a fire | [Scottish Fire and Rescue Service](https://firescotland.gov.uk/at-home/e-bike-and-e-scooters) | Do not try to put it out. Get out, stay out, call. Do not cover chargers |
| 112 | [Ministry of Home Affairs, guidelines for 112](https://www.mha.gov.in/files/inline-documents/GuidelinesERSS20_03112026.pdf) | One emergency number for all of India. 101 is the older fire number |

The 60 °C limit, the 3 °C in 90 seconds, the 45 minutes and the 12 hours are our own choices.
No source gives them.

## What has to be signed off before a pilot

**An electrical engineer decides**

1. **Whether a partner may reset a switch at all.** Our step goes further than the two
   procedures above allow: both are for trained staff and stop at 240 V, and a station's main
   switch is probably three-phase. If the answer is no, the two reset steps come off the list
   and a technician goes instead. The agent already copes with a step the partner will not do;
   stations would just come back later.
2. Whether the partner needs training, and what they wear and where they stand for a reset.
3. The wording of all 16 steps, on the real panel and the real charger, in every language used.
4. The temperature limits, for the real battery chemistry and the real sensors.

**The company decides**

5. **What the partner does in a fire.** Our message sends everyone out. Battery Smart has said
   in public that every station has isolation tools and people trained to use them
   ([Blume, 2025](https://blume.vc/commentaries/hidden-in-plain-sight-how-two-iitians-electrified-indias-last-mile-one-battery-swap-at-a-time)).
   The two have to agree.
6. Who answers when Chalu calls a person, at every hour, and how fast.
7. Who may do which work. Chalu chooses technicians by skill and distance. It does not check
   licences or permits.

## Known gaps

- Smoke, water and smells are known only from people.
- A battery that warms up while it is charging raises the alarm at 60 °C, not before.
- A silent tracker raises no alarm.
- "Put a low battery on the charger" does not say to switch the charger off first. The other
  steps that handle a plug or a battery do.
- A partner is asked to look at the panel. We assume it can be seen with its covers on.
