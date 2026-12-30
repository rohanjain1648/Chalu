import { spawn } from 'node:child_process';
import { once } from 'node:events';

export const FPS = 30;
const SIZE = { width: 1440, height: 810 };
const FRAME = { width: 1920, height: 1080 };
const POINTER_MS = 700;

/**
 * Films a page picture by picture. The page's clock, its animations and the camera all follow the
 * film's own time, so the film is smooth however slowly this computer makes the pictures.
 */
export class Film {
  /** Milliseconds on the page's clock since filming began. Runs ahead of the film while skipping. */
  now = 0;
  frames = 0;
  /** What was written at the bottom of the picture, and when. */
  cues = [];

  static async start(browser, url, out) {
    const page = await browser.newPage({ viewport: SIZE, deviceScaleFactor: FRAME.width / SIZE.width });
    page.setDefaultTimeout(15_000);
    const film = new Film();
    film.page = page;
    await page.clock.install({ time: new Date('2027-02-20T10:00:00') });
    await page.goto(url);
    await page.locator('main > *').first().waitFor();
    await page.clock.pauseAt(new Date('2027-02-20T10:01:00'));
    await page.evaluate(stage);
    film.camera = await page.context().newCDPSession(page);
    film.encoder = encoder(out);
    return film;
  }

  get seconds() {
    return this.frames / FPS;
  }

  /** Records for a while. */
  async roll(seconds) {
    for (let n = Math.round(seconds * FPS); n > 0; n--) await this.frame();
  }

  /** One picture later. Resolves to what the story strip of the page says, if there is one. */
  async frame() {
    this.frames++;
    const seen = await this.pass(Math.round((this.frames * 1000) / FPS) - Math.round(((this.frames - 1) * 1000) / FPS));
    if (seen.caption !== this.cues.at(-1)?.text) this.cues.push({ at: this.seconds, text: seen.caption });
    const { data } = await this.camera.send('Page.captureScreenshot', { format: 'jpeg', quality: 95, optimizeForSpeed: true });
    this.picture = Buffer.from(data, 'base64');
    await this.encoder.write(this.picture);
    return seen;
  }

  /** Lets time pass on the page without recording it. */
  async skip(seconds) {
    for (let ms = seconds * 1000; ms > 0; ms -= 100) await this.pass(Math.min(ms, 100));
  }

  async pass(ms) {
    await this.page.clock.runFor(ms);
    this.now += ms;
    const settle = () => this.page.evaluate((t) => window.film.settle(t), this.now);
    const seen = await settle();
    if (seen.fonts === 'loaded') return seen;
    await this.page.evaluate(() => document.fonts.ready.then(() => undefined));
    return settle();
  }

  /** Writes at the bottom of the picture. Without words, the story of the page is shown there. */
  say(text = null) {
    return this.page.evaluate((t) => window.film.say(t), text);
  }
  /** Moves in on some parts of the page, or back to all of it. */
  look(selector = null, zoom = 1) {
    return this.page.evaluate(([s, z]) => window.film.look(s, z), [selector, zoom]);
  }
  /** Covers the page with a card, or takes the card away. */
  card(html = null) {
    return this.page.evaluate((h) => window.film.card(h), html);
  }

  /** Shows the pointer going somewhere and clicking there. */
  async click(target) {
    const box = await target.boundingBox();
    const at = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.6 };
    await this.page.evaluate(([p, takes]) => window.film.point(p, takes), [at, POINTER_MS]);
    await this.roll(POINTER_MS / 1000 + 0.1);
    await this.page.mouse.click(at.x, at.y);
    // The real pointer waits where nothing lights up under it.
    await this.page.mouse.move(SIZE.width / 2, SIZE.height - 2);
  }

  async end() {
    await this.encoder.end();
    await this.page.close();
  }
}

/** Takes JPEG pictures and makes the film out of them. No picture is ever written to disk. */
function encoder(out) {
  const ffmpeg = spawn('ffmpeg', [
    '-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-vf', `scale=${FRAME.width}:${FRAME.height}:in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'medium', '-tune', 'animation', '-crf', '25', '-threads', '3', '-g', String(FPS * 5),
    '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', out,
  ], { stdio: ['pipe', 'ignore', 'pipe'] });
  let complaint = '';
  ffmpeg.stderr.on('data', (d) => { complaint += d; });
  ffmpeg.stdin.on('error', () => {});
  const over = new Promise((done, failed) => {
    ffmpeg.on('error', (e) => failed(new Error(e.code === 'ENOENT' ? 'This script needs ffmpeg on the path.' : e.message)));
    ffmpeg.on('close', (code) => (code === 0 ? done() : failed(new Error(`ffmpeg stopped: ${complaint.trim().split('\n')[0] || `code ${code}`}`))));
  });
  over.catch(() => {});
  return {
    async write(picture) {
      if (!ffmpeg.stdin.write(picture)) await Promise.race([once(ffmpeg.stdin, 'drain'), over]);
    },
    end() {
      ffmpeg.stdin.end();
      return over;
    },
    stop() {
      ffmpeg.kill();
      return over.catch(() => {});
    },
  };
}

/** Runs in the page: the caption bar, the camera, the pointer and the clock of every animation. */
function stage() {
  const BAR = 108;
  const MOVE_MS = 1100;
  const style = document.createElement('style');
  style.textContent = `
    .app { height: calc(100dvh - ${BAR}px) !important; min-height: 0 !important; overflow: hidden !important; }
    .app .top { position: relative; z-index: 2; flex: none; background: var(--panel); }
    .app .caption { display: none !important; }
    .app .map, .app:has(.caption) .map { max-height: calc(100dvh - 4.75rem - ${BAR}px); }
    main { transform-origin: 0 0; }
    #film { position: fixed; inset: 0; z-index: 99; pointer-events: none; }
    #film-words { position: absolute; inset: auto 0 0; height: ${BAR}px; display: grid; align-items: center; padding: 0.3rem 1.5rem 0; background: var(--ink); color: var(--enamel); }
    #film-words p { font-size: 2rem; line-height: 1.25; text-wrap: pretty; animation: film-in 0.3s ease-out; }
    #film-pointer { position: absolute; left: 0; top: 0; width: 34px; height: 34px; margin: -3px 0 0 -4px; opacity: 0; filter: drop-shadow(0 1px 2px #0006); }
    .film-card { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; background: var(--panel); text-align: center; }
    .film-card.leaving { animation: film-out 0.4s ease-in both; }
    .film-card p { font-size: 2.9rem; line-height: 1.25; max-width: 72rem; text-wrap: balance; }
    .film-card .film-small { font-size: 2.1rem; margin-top: 1.4rem; }
    .film-card code { font: inherit; font-weight: 600; white-space: nowrap; }
    .film-boards { display: grid; margin-bottom: 2.5rem; padding-top: 3rem; }
    .film-board { grid-area: 1 / 1; position: relative; display: grid; justify-items: center; width: 33rem; padding: 1.9rem 0 1.2rem; border-radius: 8px; font: 400 8.5rem/1.05 var(--sign-face); transform-origin: 50% -3rem; }
    .film-board::before { content: ''; position: absolute; inset: -3rem 4rem auto; height: 3rem; border-inline: 3px solid var(--ink-2); }
    .film-board small { font: 500 2.4rem/1.2 'Anek Devanagari Variable', sans-serif; }
    .film-board.closed { background: var(--ink-2); color: var(--enamel); }
    .film-board.open { background: var(--go); color: var(--go-letters); }
    .film-board.closed { animation: film-gone 0.01s 1s both; }
    .film-board.closed + .open { animation: film-swing 1.5s 1s ease-out both; }
    @keyframes film-in { from { opacity: 0; } }
    @keyframes film-out { to { opacity: 0; } }
    @keyframes film-gone { to { visibility: hidden; } }
    @keyframes film-swing { 0% { transform: rotate(-9deg); visibility: hidden; } 1% { visibility: visible; } 35% { transform: rotate(5deg); } 60% { transform: rotate(-2.5deg); } 80% { transform: rotate(1deg); } 100% { transform: none; } }`;
  document.head.append(style);

  const root = document.createElement('div');
  root.id = 'film';
  root.innerHTML = '<div id="film-words"></div><svg id="film-pointer" viewBox="0 0 24 24"><path d="M3 2v17l4.600-4.200 2.900 6.700 3.100-1.300-2.900-6.600h6.300Z" fill="#fff" stroke="#1b2528" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  document.body.append(root);
  const [words, arrow] = root.children;

  // Every weight and script that the page may need later, so that no letter changes its shape on film.
  const letters = 'Chalu चालू बंद ₹0–−’“” नमस्ते';
  for (const font of ['400 20px "Yatra One"', '400 20px "Anek Devanagari Variable"', '600 20px "Anek Devanagari Variable"']) void document.fonts.load(font, letters);

  const HOME = { x: 0, y: 0, z: 1 };
  const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
  const born = new WeakMap();
  let now = 0;
  let own = null;
  let shown = '';
  let move = { from: HOME, to: HOME, at: -MOVE_MS };
  let trip = null;
  let filmed = null;

  const cameraAt = (t) => {
    const k = ease((t - move.at) / MOVE_MS);
    const mix = (a, b) => a + (b - a) * k;
    return { x: mix(move.from.x, move.to.x), y: mix(move.from.y, move.to.y), z: mix(move.from.z, move.to.z) };
  };

  /** Where something is on the page before the camera moved in, without what a scrolling list hides. */
  function place(e, main, z) {
    const m = main.getBoundingClientRect();
    let { left, top, right, bottom } = e.getBoundingClientRect();
    for (let p = e.parentElement; p && p !== main; p = p.parentElement) {
      if (getComputedStyle(p).overflowY === 'visible') continue;
      const r = p.getBoundingClientRect();
      [left, top, right, bottom] = [Math.max(left, r.left), Math.max(top, r.top), Math.min(right, r.right), Math.min(bottom, r.bottom)];
    }
    return right > left && bottom > top ? { left: (left - m.left) / z, top: (top - m.top) / z, right: (right - m.left) / z, bottom: (bottom - m.top) / z } : null;
  }

  function aim(selector, zoom) {
    const main = document.querySelector('main');
    if (!selector || !main) return HOME;
    const { z: scale } = cameraAt(now);
    const parts = [...main.querySelectorAll(selector)].filter((e) => e.checkVisibility()).map((e) => place(e, main, scale)).filter(Boolean);
    if (!parts.length) return HOME;
    const box = { left: Math.min(...parts.map((p) => p.left)), top: Math.min(...parts.map((p) => p.top)), right: Math.max(...parts.map((p) => p.right)), bottom: Math.max(...parts.map((p) => p.bottom)) };
    const view = { w: innerWidth, h: innerHeight - BAR - document.querySelector('.top').offsetHeight };
    const z = Math.max(1, Math.min(zoom, view.w / (box.right - box.left + 40), view.h / (box.bottom - box.top + 30)));
    const hold = (middle, seen, whole) => Math.min(0, Math.max(seen - whole * z, seen / 2 - middle * z));
    return { z, x: hold((box.left + box.right) / 2, view.w, main.offsetWidth), y: hold((box.top + box.bottom) / 2, view.h, Math.max(main.offsetHeight, view.h)) };
  }

  window.film = {
    say(text) { own = text; },
    look(selector, zoom) { move = { from: cameraAt(now), to: aim(selector, zoom), at: now }; },
    card(html) {
      const old = root.querySelector('.film-card:not(.leaving)');
      if (old) old.classList.add('leaving');
      if (html) root.insertAdjacentHTML('beforeend', `<div class="film-card">${html}</div>`);
    },
    point(to, takes) { trip = { from: trip?.to ?? { x: innerWidth * 0.62, y: innerHeight * 0.7 }, to, at: now, takes }; },
    /** Puts everything where it belongs at this moment. */
    settle(t) {
      now = t;
      const main = document.querySelector('main');
      if (main && main !== filmed) {
        filmed = main;
        move = { from: HOME, to: HOME, at: -MOVE_MS };
      }
      const c = cameraAt(t);
      if (main) main.style.transform = c.z === 1 && !c.x && !c.y ? '' : `translate(${c.x}px, ${c.y}px) scale(${c.z})`;

      const strip = document.querySelector('.caption p');
      const text = own ?? strip?.textContent ?? '';
      if (text !== shown) {
        shown = text;
        words.replaceChildren();
        if (text) words.append(Object.assign(document.createElement('p'), { textContent: text }));
      }

      if (trip) {
        const since = t - trip.at;
        const k = ease(since / trip.takes);
        const press = since > trip.takes && since < trip.takes + 220 ? 0.8 : 1;
        arrow.style.transform = `translate(${trip.from.x + (trip.to.x - trip.from.x) * k}px, ${trip.from.y + (trip.to.y - trip.from.y) * k}px) scale(${press})`;
        arrow.style.opacity = String(Math.min(1, since / 200, Math.max(0, (trip.takes + 1600 - since) / 300)));
      }

      for (const a of document.getAnimations()) {
        if (!born.has(a)) { born.set(a, t); a.pause(); }
        const age = t - born.get(a);
        if (age >= a.effect.getComputedTiming().endTime) a.finish(); else a.currentTime = age;
      }
      for (const card of root.querySelectorAll('.leaving')) if (card.getAnimations().every((a) => a.playState === 'finished')) card.remove();

      return { fonts: document.fonts.status, caption: root.querySelector('.film-card:not(.leaving) p')?.textContent ?? shown, part: Number(document.querySelector('.caption-steps')?.getAttribute('aria-label')?.match(/\d+/)?.[0] ?? 0) };
    },
  };
}
