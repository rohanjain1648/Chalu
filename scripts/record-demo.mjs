/**
 * npm run demo:video
 *
 * Records submission/chalu-demo.mp4 from the page as it is now, with subtitles (.vtt) and a poster.
 * Needs Chrome and ffmpeg. The names of single scenes (title, story, city, proof, end) record only
 * those, into the folder for temporary files.
 */
import { readFile, rename, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Film } from './lib/film.mjs';
import { listenForErrors, openChrome, ROOT, servePage } from './lib/page.mjs';

/**
 * What the camera moves in on during each part of the story: seconds after the part began, what to
 * show, and how close to go. What is not on the page just gives the whole picture.
 */
const TALK = '.thread .bubble:nth-last-child(-n + 2), .answers';
const SHOTS = {
  1: [[2.5, '.cabinet', 1.4]],
  2: [[0, '.cabinet', 1.4]],
  3: [[0, '.case h2, .beliefs, .clues', 1.7]],
  4: [[0, '.runway', 1.6]],
  5: [[0, TALK, 1.7], [4.4, '.beliefs, .options', 1.6]],
  6: [[0, TALK, 1.6], [6, '.cabinet', 1.4]],
  7: [[2, '.sign, .load-test', 1.7], [8, '.dock[data-look="dead"], .shelf:last-child', 1.7], [13, '.sign, .load-test', 1.7]],
  8: [[4, '.cabinet', 1.4]],
  9: [[0, '.beliefs, .options', 1.6], [6, TALK, 1.6], [12, '.beliefs, .clues, .options', 1.6]],
  10: [[0, '.job', 1.7]],
  11: [[0, null, 1]],
};

/** Counted with "Start again": an evening with several power cuts, most of them over by the end. */
const EVENING = 7;

const SCENES = {
  async title(f) {
    await f.card(`
      <div class="film-boards">
        <div class="film-board closed"><span lang="hi">बंद</span><small>Closed</small></div>
        <div class="film-board open"><span lang="hi">चालू</span><small>Running</small></div>
      </div>
      <p>Chalu gets a battery-swap station running again, and proves it.</p>`);
    await f.roll(3);
    f.poster = f.picture;
    await f.card();
  },

  async story(f) {
    await f.click(f.page.getByRole('button', { name: 'Play the two-minute story' }));
    let part = 0;
    let shots = [];
    let began = 0;
    for (;;) {
      const seen = await f.frame();
      if (!seen.part && part) return;
      if (seen.part !== part) {
        part = seen.part;
        shots = [...(SHOTS[part] ?? [[0, null, 1]])];
        began = f.seconds;
        console.log(`  ${stamp(began)}  ${seen.caption}`);
      }
      if (shots.length && f.seconds - began >= shots[0][0]) await f.look(...shots.shift().slice(1));
      if (part === 11 && !shots.length && f.seconds - began > 1.4 && !f.asked) {
        f.asked = true;
        await f.click(f.page.getByRole('button', { name: /^Charger Y4\./ }));
      }
    }
  },

  async city(f) {
    await f.click(f.page.getByRole('navigation').getByRole('link', { name: 'City' }));
    await f.say('The same agent looks after fifteen stations. Here is a bad evening, with power cuts and broken chargers all over the city.');
    for (let i = 0; i < EVENING; i++) await f.page.getByRole('button', { name: 'Start again' }).click();
    await f.roll(1.4);
    await f.click(f.page.getByRole('button', { name: 'Start a bad evening' }));
    await f.page.getByRole('button', { name: 'Faster' }).click();
    await f.roll(3.6);
    await f.say('A power cut is one incident, however many stations go dark. Drivers are sent to where charged batteries are waiting for them.');
    await f.look('.city h1, .incident', 1.7);
    await f.roll(4.5);
    await f.look();
    await f.roll(4.3);
  },

  async proof(f) {
    await f.click(f.page.getByRole('navigation').getByRole('link', { name: 'Proof' }));
    const [first, second] = await measured();
    await f.say(first);
    await f.roll(4.6);
    await f.say(second);
    await f.look('svg[role="img"]', 1.5);
    await f.roll(4.4);
  },

  async end(f) {
    await f.say('');
    await f.card(`
      <div class="film-boards"><div class="film-board open"><span lang="hi">चालू</span><small>Running</small></div></div>
      <p>Everything here is simulated. The neighbourhoods are real; the stations, people and numbers are invented.</p>
      <p class="film-small">Try it: <code>npm install</code>, then <code>npm start</code>, and open <code>localhost:8787</code></p>`);
    await f.roll(5);
  },
};

/** Better to find out now than after the first two minutes of the film. */
async function needsProofPage(browser, url) {
  const page = await browser.newPage();
  await page.goto(`${url}#/proof`);
  await page.locator('main h1').waitFor({ timeout: 10_000 }).catch(() => { throw new Error('The Proof page is empty.'); });
  await page.close();
}

/** The evaluation in two captions. Every number comes from its last run, and so does every claim. */
async function measured() {
  const { days, policies } = JSON.parse(await readFile(join(ROOT, 'src/web/results.json'), 'utf8'));
  const of = (id) => policies.find((p) => p.id === id);
  const [chalu, desk] = [of('chalu'), of('desk')];
  const minutes = (p) => Math.round(p.back.station.value);
  const n = new Intl.NumberFormat('en-IN');
  const quicker = minutes(chalu) < minutes(desk)
    ? `half of all closed stations were back within ${minutes(chalu)} minutes, against ${minutes(desk)} with our model of a ticket desk.`
    : 'every way of working met the same faults at the same moments.';
  const early = chalu.falseClosures;
  return [
    `Measured on ${days} simulated bad days: ${quicker}`,
    `${early === 0 ? 'None' : n.format(early)} of its ${n.format(chalu.closures)} cases ${early > 1 ? 'were' : 'was'} closed while something was still broken.${chalu.unsafe === 0 ? ' No safety rule was broken.' : ''}`,
  ];
}

const stamp = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const vttTime = (s) => new Date(Math.round(s * 1000)).toISOString().slice(11, 23);
function subtitles({ cues, seconds }) {
  const lines = cues.map((c, i) => ({ ...c, until: cues[i + 1]?.at ?? seconds })).filter((c) => c.text);
  return `WEBVTT\n\n${lines.map((c) => `${vttTime(c.at)} --> ${vttTime(c.until)}\n${c.text}\n`).join('\n')}`;
}

const wanted = process.argv.slice(2);
const names = Object.keys(SCENES).filter((s) => !wanted.length || wanted.includes(s));
if (wanted.some((w) => !SCENES[w])) {
  console.log(`There are these scenes: ${Object.keys(SCENES).join(', ')}.`);
  process.exit(1);
}
const whole = names.length === Object.keys(SCENES).length;
const base = join(whole ? join(ROOT, 'submission') : tmpdir(), whole ? 'chalu-demo' : `chalu-demo-${names.join('-')}`);
const half = `${base}.part.mp4`;
const began = performance.now();
let site, browser, film;
try {
  if (whole) await mkdir(join(ROOT, 'submission'), { recursive: true });
  site = await servePage();
  browser = await openChrome();
  if (names.includes('proof')) await needsProofPage(browser, site.url);
  film = await Film.start(browser, site.url, half);
  const errors = listenForErrors(film.page);
  await film.skip(1);
  for (const name of names) {
    console.log(`${stamp(film.seconds)}  ${name}`);
    await SCENES[name](film);
  }
  await film.end();
  if (errors.length) throw new Error(`The page reported: ${errors[0]}`);
  await rename(half, `${base}.mp4`);
  await writeFile(`${base}.vtt`, subtitles(film));
  if (film.poster) await writeFile(`${base}-poster.jpg`, film.poster);
  const { size } = await stat(`${base}.mp4`);
  console.log(`${base}.mp4\n${stamp(film.seconds)}, ${(size / 1e6).toFixed(1)} MB, recorded in ${((performance.now() - began) / 60_000).toFixed(1)} minutes.`);
} catch (e) {
  await film?.encoder.stop();
  await rm(half, { force: true });
  console.log(`Not recorded. ${e.message}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await site?.close();
}
