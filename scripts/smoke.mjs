/**
 * npm run smoke [words from a journey's name]
 *
 * Opens the built page in a real Chrome and goes through what a visitor would try first. Every
 * check reads what is on the page. The page's clock is driven from here, so hours at the station
 * take seconds.
 */
import assert from 'node:assert/strict';
import { listenForErrors, openChrome, servePage } from './lib/page.mjs';

/** The page moves on by one second at most each time it looks at its clock. */
const STEP_MS = 1000;

/** Runs in the page: everything that the checks look at, read in one go. Only what can be seen counts. */
function read() {
  const all = (selector) => [...document.querySelectorAll(selector)].filter((e) => e.checkVisibility());
  const text = (selector) => all(selector)[0]?.innerText ?? '';
  return {
    title: text('main h1'),
    main: text('main'),
    sign: text('[role=status]').split('\n').at(-1).trim(),
    phone: text('.phone'),
    job: text('.job'),
    log: text('.log'),
    incidents: all('.incident').map((e) => e.innerText),
    names: all('[aria-label]').map((e) => e.getAttribute('aria-label')),
    charts: all('main [role=slider] svg').length,
  };
}

class Visitor {
  static async arrive(browser, url) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 800 } });
    page.setDefaultTimeout(10_000);
    const visitor = new Visitor();
    Object.assign(visitor, { page, errors: listenForErrors(page) });
    await page.clock.install({ time: new Date('2027-02-20T10:00:00') });
    await page.goto(url);
    await page.locator('main > *').first().waitFor();
    await page.clock.pauseAt(new Date('2027-02-20T10:01:00'));
    return visitor;
  }

  see() {
    return this.page.evaluate(read);
  }
  press(name) {
    return this.page.getByRole('button', { name }).first().click();
  }
  goTo(name) {
    return this.page.getByRole('navigation').getByRole('link', { name }).click();
  }

  /** Lets the page's time pass until something can be seen. `always` has to hold all the way. */
  async until(what, isTrue, { seconds = 100, always = () => {} } = {}) {
    for (let i = 0; i <= seconds; i++) {
      const now = await this.see();
      if (isTrue(now)) return now;
      always(now);
      await this.page.clock.fastForward(STEP_MS);
    }
    throw new Error(`Waited ${seconds} seconds of the page's time, but never saw ${what}.`);
  }
}

const JOURNEYS = [
  ['Main switch: closed, asked, reset, tested, running again', async (v) => {
    assert.equal((await v.see()).sign, 'Running');
    await v.press('Trip the main switch');
    await v.until('the sign turn to closed', (p) => p.sign === 'Closed');
    const closed = 'Closed. It was this: main switch tripped.';
    const signWaits = { always: (p) => assert.ok(p.sign === 'Closed' || p.log.includes(closed), `the sign said “${p.sign}” before the load test was passed`) };
    await v.until('the question about danger, with the switch still down', (p) => /Asked \w+ about smoke, water, heat and smell first/.test(p.log) && p.names.includes('Main switch, down'), signWaits);
    await v.until('the switch pushed up', (p) => p.names.includes('Main switch, up'), signWaits);
    const testing = await v.until('the load test', (p) => p.names.includes('Load test'), signWaits);
    assert.equal(testing.sign, 'Closed', 'current alone must not turn the sign');
    const end = await v.until('the case closed', (p) => p.log.includes(closed), signWaits);
    assert.match(end.log, /\w\d+(, \w\d+)* and \w\d+ passed\./, 'the log names the chargers that passed the load test');
    assert.equal(end.sign, 'Running');
    assert.match(end.main, /\d+ entries audited, no safety rule broken/);
  }],

  ['One dead charger: the shop stays open, a technician brings a spare', async (v) => {
    const start = v.page.getByRole('button', { name: /^Kill charger/ });
    const dock = (await start.innerText()).split(' ').at(-1);
    await start.click();
    const stopped = (p) => p.names.some((n) => n.startsWith(`Charger ${dock}.`) && n.includes('reports 0 of'));
    const open = { seconds: 200, always: (p) => assert.equal(p.sign, 'Running', 'one charger must not close the shop') };
    await v.until(`${dock} without current`, stopped, open);
    await v.until('the partner asked to exchange two batteries', (p) => /Asked \w+: exchange/i.test(p.log), open);
    await v.until('a job card that brings a charger', (p) => /Bring\s[^\n]*charger/i.test(p.job), open);
    await v.press('Faster');
    const end = await v.until('the case closed', (p) => p.log.includes('Closed. It was this:'), open);
    assert.ok(end.log.includes('It was this: charger failed.'), 'the charger was found, not something else');
    assert.ok(!stopped(end), `${dock} charges again`);
  }],

  ['Hot battery: diagnosis stops, everybody out', async (v) => {
    await v.press('Overheat a battery');
    const p = await v.until('the danger sign', (x) => x.sign === 'Danger, stay away');
    assert.ok(p.main.includes('The diagnosis has stopped.'), 'the page says that the diagnosis has stopped');
    assert.ok(!/What it could be|What to do next/.test(p.main), 'nothing is being worked out any more');
    assert.ok(p.phone.includes('Move everyone away and stay outside.'), 'the partner is told to get everyone out');
  }],

  ['Area power cut: one incident for three stations, no questions', async (v) => {
    await v.goTo('City');
    await v.until('the city', (p) => p.title === 'All 15 stations are running');
    await v.press('Supply line North 1');
    await v.press('Cut the power');
    const cut = await v.until('all three stations in the incident', (p) => p.incidents.some((i) => i.includes('Laxmi Nagar, Shakarpur and Nirman Vihar')));
    assert.equal(cut.incidents.length, 1, 'one cause is one incident');
    assert.match(cut.incidents[0], /Area power cut on supply line North 1\s+One incident, not 3/);
    assert.match(cut.incidents[0], /No partner was asked anything/);
    assert.equal(cut.title, '12 of 15 stations are running');
    await v.press(/^Supply line North 1/);
    await v.press('Bring the power back');
    await v.until('all stations running again', (p) => p.title === 'All 15 stations are running' && p.incidents.length === 0);
  }],

  ['Proof page: numbers and a chart, said to be simulated', async (v) => {
    await v.goTo('Proof');
    const p = await v.until('a heading', (x) => x.title !== '' && x.sign === '', { seconds: 5 });
    assert.match(p.main, /simulat/i, 'it says that the numbers are simulated');
    assert.doesNotMatch(p.main, /NaN|undefined|Infinity|\[object/, 'every number is a number');
    assert.ok(p.main.match(/\d+/g).length > 20, 'there are numbers');
    assert.ok(p.charts > 0, 'there is a chart');
  }],

  ['The story plays to its end', async (v) => {
    await v.press('Play the two-minute story');
    const parts = [];
    const signs = [];
    const end = await v.until('the end of the story', (p) => {
      const part = p.names.find((n) => /^Part \d+ of \d+$/.test(n));
      if (part && parts.at(-1) !== part) parts.push(part);
      if (signs.at(-1) !== p.sign) signs.push(p.sign);
      return !part;
    }, { seconds: 240 });
    const of = parts[0]?.split(' ').at(-1);
    assert.deepEqual(parts, Array.from({ length: Number(of) }, (_, i) => `Part ${i + 1} of ${of}`), 'every part was shown, in order');
    assert.deepEqual(signs, ['Running', 'Closed', 'Running'], 'the sign closed once and opened once');
    assert.match(end.job, /^Job card for \w+/, 'one charger is left for a technician');
  }],
];

const seconds = (since) => `${((performance.now() - since) / 1000).toFixed(1)} s`;
const wanted = process.argv.slice(2).join(' ').toLowerCase();
const began = performance.now();
let failed = 0;
let site;
let browser;
try {
  site = await servePage();
  console.log(`built   the page (${seconds(began)})`);
  browser = await openChrome();
  for (const [name, travel] of JOURNEYS.filter(([n]) => n.toLowerCase().includes(wanted))) {
    const since = performance.now();
    let visitor;
    try {
      visitor = await Visitor.arrive(browser, site.url);
      await travel(visitor);
      assert.deepEqual(visitor.errors, [], 'nothing was reported in the console');
      console.log(`ok      ${name} (${seconds(since)})`);
    } catch (e) {
      failed++;
      console.log(`FAILED  ${name}\n        ${String(e.message).split('\n').slice(0, 8).join('\n        ')}`);
      for (const line of new Set(visitor?.errors)) console.log(`        In the console: ${line.split('\n')[0]}`);
    } finally {
      await visitor?.page.close();
    }
  }
} catch (e) {
  failed++;
  console.log(`FAILED  ${e.message}`);
} finally {
  await browser?.close();
  await site?.close();
}
console.log(`${failed ? `${failed} failed` : 'All journeys work'}, ${seconds(began)} in all.`);
process.exitCode = failed ? 1 : 0;
