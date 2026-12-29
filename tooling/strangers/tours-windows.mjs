#!/usr/bin/env node
// Both tours for somebody new, in this machine's real Google Chrome against the practice stack: walked, skipped, come back to, with less motion, on a slow
// machine, and with Ctrl K pressed in the middle. Nobody is signed in and nothing is sent. The films lie in no repository: with STAND_INS set, films of the
// same size, codec and length take their place (their sum is answered for in this browser alone), so the player and its clock are the app's own.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const [out, ...wanted] = process.argv.slice(2),
  { chromium } = createRequire(path.join(process.cwd(), 'package.json'))('@playwright/test'),
  ready = JSON.parse(fs.readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'win-stack-ready.json'), 'utf8')),
  front = ready.customerUrl.replace(/\/$/, ''),
  standIns = process.env.STAND_INS,
  DESK = '[role=dialog][aria-label="A short look around"]:not(#phone-around)',
  PHONE = '#phone-around',
  LINE = 'dialog[open] input[role="combobox"]',
  TEN = '10 charts majors 15m';
fs.mkdirSync(out, { recursive: true });
let bad = 0;

/** A person with a Chrome of their own, whose things stay when it is closed. */
async function person(name, { calm = false, slow = 0, phone = null, line = null } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), `tour-${name}-`)),
    faults = new Set(),
    rows = [];
  let n = 0,
    context,
    page;
  const say = (words) => rows.push(words);
  const opens = async () => {
    context = await chromium.launchPersistentContext(home, {
      channel: process.platform === 'linux' ? 'chromium' : 'chrome',
      headless: false,
      args: ['--no-first-run'],
      locale: 'en-US',
      ...(phone
        ? { viewport: phone, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }
        : { viewport: { width: 1536, height: 730 }, deviceScaleFactor: 1.25 }),
      ...(calm && { reducedMotion: 'reduce' }),
    });
    if (standIns) {
      await context.addInitScript(() => {
        // Only a film's bytes are answered for here; every other sum is the browser's own.
        const real = crypto.subtle.digest.bind(crypto.subtle),
          asked = window.fetch.bind(window),
          sums = [];
        window.fetch = async (...a) => {
          const answer = await asked(...a),
            sum = /\/film\/try\/onboarding\/[^/]*\.([0-9a-f]{64})\.mp4$/.exec(String(a[0]?.url ?? a[0]))?.[1];
          if (sum && answer.ok) {
            const whole = answer.arrayBuffer.bind(answer);
            answer.arrayBuffer = async () => {
              const bytes = await whole();
              sums.push([bytes, sum]);
              return bytes;
            };
          }
          return answer;
        };
        crypto.subtle.digest = async (how, bytes) => {
          const sum = sums.find(([one]) => one === bytes)?.[1];
          return sum ? Uint8Array.from(sum.match(/../g), (x) => parseInt(x, 16)).buffer : real(how, bytes);
        };
      });
      await context.route('**/film/try/onboarding/*.mp4', (r) => {
        const file = path.join(standIns, `${/onboarding\/([a-z]+)\./.exec(r.request().url())[1]}.mp4`);
        return fs.existsSync(file) ? r.fulfill({ path: file, contentType: 'video/mp4' }) : r.abort();
      });
    }
    page = context.pages()[0] ?? (await context.newPage());
    page.setDefaultTimeout(20_000);
    page.on('pageerror', (e) => faults.add(String(e).slice(0, 160)));
    page.on('response', (r) => r.status() >= 500 && faults.add(`${r.status()} ${new URL(r.url()).pathname}`));
    if (slow || line) {
      const cdp = await context.newCDPSession(page);
      if (slow) await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow });
      if (line) await cdp.send('Network.enable').then(() => cdp.send('Network.emulateNetworkConditions', { offline: false, ...line }));
    }
    return page;
  };
  await opens();
  const me = {
    get page() {
      return page;
    },
    say,
    is: (what, yes, more = '') => {
      if (!yes) bad++;
      say(`${yes ? 'ok  ' : 'FAIL'} ${what}${more === '' ? '' : ` (${more})`}`);
    },
    comes: async (what, ms = 30_000) => {
      const from = Date.now();
      return page
        .locator(what)
        .first()
        .waitFor({ state: 'visible', timeout: ms })
        .then(
          () => Date.now() - from,
          () => null,
        );
    },
    goes: async (what, ms = 30_000) => {
      const from = Date.now();
      return page
        .locator(what)
        .first()
        .waitFor({ state: 'detached', timeout: ms })
        .then(
          () => Date.now() - from,
          () => null,
        );
    },
    sees: (what) =>
      page
        .locator(what)
        .first()
        .isVisible()
        .catch(() => false),
    charts: () => page.locator('[data-box^=chart]').count(),
    at: () => new URL(page.url()).pathname,
    shot: (what) => page.screenshot({ path: path.join(out, `${name}-${++n}-${what}.png`) }).catch(() => {}),
    again: async () => {
      await context.close();
      await opens();
    },
    done: async () => {
      say(`faults: ${[...faults].slice(0, 6).join(' ; ') || 'none'}`);
      await context.close();
    },
    rows,
  };
  return me;
}
const fits = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

/** They have been here before: they met the welcome, pressed Skip and stood on their desk. */
async function knows(p) {
  await p.goto(`${front}/`);
  await p.locator(`${DESK} .ar-hello .ar-quiet`).first().click({ timeout: 60_000 });
  await p.locator(DESK).first().waitFor({ state: 'detached', timeout: 60_000 });
}
const walks = {
  /** All five pages with their films, then the desk. */
  async whole(me, how = {}) {
    const p = me.page;
    await p.goto(`${front}/`);
    const came = await me.comes(`${DESK} .ar-hello .ar-button`, 60_000);
    me.is('the welcome comes by itself at the plain address', came !== null, `${came} ms`);
    me.is('nothing is wider than the window', await fits(p));
    await wait(1500);
    await me.shot('welcome');
    await p.locator(`${DESK} .ar-hello .ar-button`).click();
    for (let i = 1; i <= 5; i++) {
      const on = await p
        .waitForFunction((i) => document.querySelector('.ar-dots')?.getAttribute('aria-label') === `Page ${i + 1} of 6`, i, {
          timeout: 30_000,
        })
        .then(
          () => true,
          () => false,
        );
      await wait(how.stays ?? 2500);
      const film = await p.evaluate(() => {
        const v = [...document.querySelectorAll('.ar video')].find((v) => !v.paused) ?? document.querySelector('.ar video');
        const q = v?.getVideoPlaybackQuality();
        return v
          ? `film at ${v.currentTime.toFixed(1)} of ${(v.duration || 0).toFixed(1)} s, ${v.paused ? 'still' : 'plays'}, ${q.droppedVideoFrames} of ${q.totalVideoFrames} pictures dropped`
          : 'no film, finished picture';
      });
      me.is(`page ${i + 1} of 6`, on, film);
      await me.shot(`page${i + 1}`);
      await p.locator(`${DESK} .ar-hands .ar-button`).click();
    }
    const gone = await me.goes(DESK);
    me.is('the last press opens the desk', gone !== null, `${gone} ms, ${me.at()}`);
    await wait(2000);
    await me.shot('desk');
    me.is('the desk stands with its boxes', (await p.locator('.summit [data-box]').count()) >= 4);
    await p.reload();
    await wait(5000);
    me.is('a reload stays on the desk', !(await me.sees(DESK)), me.at());
  },
  calm: (me) => walks.whole(me),
  slow: (me) => walks.whole(me, { stays: 4000 }),
  /** Skipped; Chrome is closed, opened again, and the plain address is typed. */
  async back(me) {
    await me.page.goto(`${front}/`);
    me.is('the welcome', (await me.comes(`${DESK} .ar-hello .ar-quiet`, 60_000)) !== null);
    await me.page.locator(`${DESK} .ar-hello .ar-quiet`).click();
    me.is('Skip leads to the desk', (await me.goes(DESK)) !== null, me.at());
    await wait(2500);
    await me.shot('desk');
    await me.again();
    await me.page.goto(`${front}/`);
    await wait(7000);
    me.is('Chrome opened anew, plain address: no welcome', !(await me.sees(DESK)), me.at());
    await me.shot('came-back');
    await me.page.goto(`${front}/?around`);
    me.is('a link with ?around opens it again', (await me.comes(DESK)) !== null);
    await me.page.keyboard.press('Escape');
    me.is('Esc leaves it', (await me.goes(DESK)) !== null);
    await me.page.reload();
    await wait(5000);
    me.is('a reload after that link does not bring it back', !(await me.sees(DESK)), new URL(me.page.url()).search);
  },
  /** How long from the headline of the search page until its examples can be pressed, with nobody touching anything. */
  async examples(me) {
    const p = me.page;
    await p.goto(`${front}/?around`);
    await me.comes(`${DESK} .ar-hello .ar-button`, 60_000);
    await p.locator(`${DESK} .ar-hello .ar-button`).click();
    await wait(2000);
    await p.locator(`${DESK} .ar-hands .ar-button`).click();
    await p.waitForFunction(() => document.querySelector('.ar-words.on')?.getAttribute('data-page') === 'search');
    const from = Date.now(),
      came = await p
        .locator(`${DESK} .ar-answer`)
        .nth(1)
        .waitFor({ state: 'visible', timeout: 100_000 })
        .then(
          () => Date.now() - from,
          () => null,
        );
    const film = await p.evaluate(() =>
      [...document.querySelectorAll('.ar video')]
        .map(
          (v) =>
            `${(v.duration || 0).toFixed(1)} s, ${v.getVideoPlaybackQuality().droppedVideoFrames}/${v.getVideoPlaybackQuality().totalVideoFrames} dropped`,
        )
        .join(' ; '),
    );
    me.is('the examples can be pressed', came !== null, `${came} ms after the headline; films: ${film || 'none'}`);
    await me.shot('examples');
    await p.locator(`${DESK} .ar-answer`).nth(1).click();
    const line = await me.comes(LINE);
    me.is('an example opens the line', line !== null, `${line} ms`);
    await p.waitForFunction(([l, w]) => document.querySelector(l)?.value === w, [LINE, TEN], { timeout: 15_000 }).catch(() => {});
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => document.querySelectorAll('[data-box^=chart]').length === 10, null, { timeout: 20_000 }).catch(() => {});
    me.is('ten charts', (await me.charts()) === 10, await me.charts());
    await me.shot('ten');
    await p.getByRole('button', { name: 'Open it now' }).click();
    await me.goes(DESK);
    await wait(2000);
    me.is('they stay on the desk', (await me.charts()) === 10, await me.charts());
    await p.reload();
    await wait(6000);
    me.is('they stay after a reload', (await me.charts()) === 10, await me.charts());
    await me.shot('after-reload');
  },
  /** Ctrl K at every moment, then typed at once as fast hands do: every letter has to arrive, and Chrome's own address bar must not get the keys. */
  async keys(me) {
    // Before any of the app's own, so that none of them can keep the key from it.
    await me.page.addInitScript(() =>
      addEventListener(
        'keydown',
        (e) => e.key.toLowerCase() === 'k' && e.ctrlKey && setTimeout(() => window.__k?.push(e.defaultPrevented)),
        true,
      ),
    );
    for (const [where, after, gap, delay] of [
      ['on the welcome', null, 0, 60],
      ['300 ms after Get started', 300, 0, 60],
      ['2 s after Get started', 2000, 0, 60],
      ['2 s after Get started, fast hands', 2000, 0, 25],
      ['2 s after Get started, in one burst', 2000, 0, 0],
      ['4 s after Get started, a breath before typing', 4000, 400, 60],
    ]) {
      const p = me.page;
      await p.goto(`${front}/?around`);
      await me.comes(`${DESK} .ar-hello .ar-button`, 60_000);
      await wait(1500);
      if (after !== null) {
        await p.locator(`${DESK} .ar-hello .ar-button`).click();
        await wait(after);
      }
      await p.evaluate(() => (window.__k = []));
      await p.keyboard.press('Control+k');
      await wait(gap);
      await p.keyboard.type(TEN, { delay });
      await wait(3000);
      const got = await p
          .locator(LINE)
          .first()
          .inputValue({ timeout: 1000 })
          .catch(() => null),
        kept = await p.evaluate(() => window.__k[0]);
      me.is(`Ctrl K ${where}: the line holds every letter`, got === TEN, JSON.stringify(got));
      me.is(`Ctrl K ${where}: Chrome's address bar doesn't get it`, kept === true, `handled: ${kept}`);
      await me.shot('keys');
    }
  },
  /** Ctrl K pressed on the picture that stands there before the app itself has loaded, with the typing right behind it. */
  async early(me) {
    const p = me.page;
    await p.addInitScript(() => {
      window.__k = [];
      const t0 = Date.now();
      window.__log = [];
      let was = '';
      setInterval(() => {
        const one = document.querySelector('.ar-held'),
          tour = document.querySelector('.ar'),
          now = [
            document.querySelector('#around-ahead') ? 'picture' : tour ? 'window' : 'no tour',
            one ? `held ${one.value.length}` : 'held none',
            document.querySelector('[data-theirs]') ? 'their desk in it' : '',
            document.querySelector('.topbar .search') ? 'desk there' : 'no desk',
            document.querySelector('dialog[open] input[role=combobox]') ? 'LINE' : '',
          ]
            .filter(Boolean)
            .join(', ');
        if (now !== was) window.__log.push(`${Date.now() - t0} ${(was = now)}`);
      }, 15);
      addEventListener('keydown', (e) => e.key === 'k' && e.ctrlKey && setTimeout(() => window.__k.push(e.defaultPrevented)), true);
    });
    for (const [where, before, gap, delay, words = TEN] of [
      ['the moment the picture stands', 0, 0, 25],
      ['the moment the picture stands, in one burst', 0, 0, 0],
      ['the moment the picture stands, a breath before typing', 0, 300, 60],
      ['100 ms later', 100, 0, 40],
      ['250 ms later', 250, 0, 40],
      ['600 ms later', 600, 0, 40],
      ['the moment the picture stands, dollars', 0, 0, 25, '$100 ETH'],
      ['the moment the picture stands, dollars again', 0, 0, 25, '$100 ETH'],
      ['the moment the picture stands, dollars a third time', 0, 0, 25, '$100 ETH'],
    ]) {
      await p.goto(`${front}/?around`, { waitUntil: 'commit' });
      await p.waitForFunction(() => document.querySelector('#around-ahead')?.getClientRects().length, null, {
        polling: 10,
        timeout: 60_000,
      });
      await wait(before);
      const on = await p.evaluate(() => (document.querySelector('#around-ahead') ? 'the picture' : 'the app'));
      await p.keyboard.press('Control+k');
      await wait(gap);
      await p.keyboard.type(words, { delay });
      await me.comes(LINE, 15_000);
      await wait(3000);
      const got = await p
        .locator(LINE)
        .first()
        .inputValue({ timeout: 1000 })
        .catch(() => null);
      me.is(`Ctrl K ${where}, on ${on}: the line holds every letter`, got === words, JSON.stringify(got));
      me.is(`Ctrl K ${where}: Chrome doesn't get it`, (await p.evaluate(() => window.__k[0])) === true);
      me.say(`     ${await p.evaluate(() => window.__log.join(' > '))}`);
      if (got !== words) {
        await p.keyboard.press('Control+k');
        await p.keyboard.type(words, { delay: 60 });
        await wait(4000);
        const again = await p
          .locator(LINE)
          .first()
          .inputValue({ timeout: 1000 })
          .catch(() => null);
        me.is(`     pressed once more, the line holds every letter`, again === words, JSON.stringify(again));
      }
      await me.shot('early');
    }
  },
  /** A sum changed while the line is still on its way, in one burst. What stands there in the end has to be what a field would hold. Never Enter. */
  async edits(
    me,
    places = [
      ['first picture, Ctrl K', `${front}/?around`, () => document.querySelector('#around-ahead')?.getClientRects().length, true],
      ['from the film', `${front}/trade/perps?from=film&place=search`, () => !/[?&]from=/.test(location.search), false],
    ],
  ) {
    const p = me.page;
    for (const round of [1, 2])
      for (const [name, place, comes, asks] of places)
        for (const [keys, whole] of [
          [['$100.05 ETH'], '$100.05 ETH'],
          [['$100', 'once it is visible', '.05 ETH'], '$100.05 ETH'],
          [['$100', 'ArrowLeft', '5'], '$1050'],
          [['$100', 'Control+a', '$25'], '$25'],
          [['$1005', 'ArrowLeft', 'Delete'], '$100'],
          [['$100', 'Shift+ArrowLeft', '5'], '$105'],
          // Marked in the held line and marked further in the real one: it has to go on in the same direction.
          [['$100', 'Shift+ArrowLeft', 'once it is visible', 'Shift+ArrowLeft', '5'], '$15'],
        ]) {
          await p.goto(place, { waitUntil: 'commit' });
          await p.waitForFunction(comes, null, { polling: 10, timeout: 60_000 });
          const early = await p.evaluate(() => !document.querySelector('dialog[open] input[role=combobox]'));
          if (asks) await p.keyboard.press('Control+k');
          for (const one of keys)
            await (one === 'once it is visible'
              ? me.comes(LINE, 15_000)
              : /^[$.\d]/.test(one)
                ? p.keyboard.type(one)
                : p.keyboard.press(one));
          await me.comes(LINE, 15_000);
          await wait(2500);
          const got = await p
            .locator(LINE)
            .first()
            .inputValue({ timeout: 1000 })
            .catch(() => null);
          me.is(
            `${name}, ${keys.join(' ')}: ${whole}`,
            got === whole,
            `${JSON.stringify(got)}, round ${round}, ${early ? 'before the line stood' : 'the line stood already'}`,
          );
          await me.shot('edit');
        }
  },
  async editsSlow(me) {
    await walks.edits(me);
  },
  /** The same for whoever knows the desk already: Ctrl K on its own first picture, before any of its files is here. */
  async editsDesk(me) {
    await knows(me.page);
    await walks.edits(me, [
      ["the desk's first picture, Ctrl K", `${front}/trade/futures?symbol=BTC-PERP`, () => document.body?.childElementCount, true],
    ]);
    me.is('no welcome on the way', !(await me.sees(DESK)), me.at());
  },
  async editsDeskSlow(me) {
    await walks.editsDesk(me);
  },
  /** Home's own first picture. Its line always lies on the page, so it stands once it has the keyboard. Never Enter. */
  async home(me) {
    const p = me.page,
      sent = [];
    p.on('request', (r) => r.method() === 'POST' && /submit|prepare|order/i.test(new URL(r.url()).pathname) && sent.push(r.url()));
    await knows(p);
    const line = () =>
        p.evaluate(() => {
          const one = document.querySelector('input[role="combobox"]');
          return !one ? 'no line' : one === document.activeElement ? one.value : `shut${one.value && `, holding ${one.value}`}`;
        }),
      stands = () =>
        p
          .waitForFunction(() => document.activeElement?.matches('input[role="combobox"]'), null, { polling: 20, timeout: 15_000 })
          .catch(() => {});
    for (const round of [1, 2])
      for (const at of ['/home', '/'])
        for (const [keys, whole] of [
          [['$100.05 ETH'], '$100.05 ETH'],
          [['$100', 'once it is visible', '.05 ETH'], '$100.05 ETH'],
          [['$100', 'ArrowLeft', '5'], '$1050'],
          [['$100', 'Control+a', '$25'], '$25'],
          [['$1005', 'ArrowLeft', 'Delete'], '$100'],
          [['$100', 'Shift+ArrowLeft', 'once it is visible', 'Shift+ArrowLeft', '5'], '$15'],
          [['$100', 'Escape'], 'shut'],
          [['$100', 'Escape', 'Control+k', '$25'], '$25'],
        ]) {
          await p.goto(`${front}${at}`, { waitUntil: 'commit' });
          await p.waitForFunction(() => document.body?.childElementCount, null, { polling: 10, timeout: 60_000 });
          const early = (await line()) === 'no line';
          await p.keyboard.press('Control+k');
          for (const one of keys)
            await (one === 'once it is visible' ? stands() : /^[$.\d]/.test(one) ? p.keyboard.type(one) : p.keyboard.press(one));
          if (whole === 'shut') await p.waitForSelector('input[role="combobox"]', { timeout: 15_000 }).catch(() => {});
          else await stands();
          await wait(2500);
          const got = await line();
          me.is(
            `Home's first picture at ${at}, Ctrl K, ${keys.join(' ')}: ${whole}`,
            got === whole,
            `${JSON.stringify(got)}, round ${round}, ${early ? 'before the line was there' : 'the line was there already'}, ${me.at()}`,
          );
          await me.shot('home');
        }
    me.is('nothing was sent', sent.length === 0, sent.length);
  },
  async homeSlow(me) {
    await walks.home(me);
  },
  async earlySlow(me) {
    await walks.early(me);
  },
  /** Two of twelve recorded newcomers met the welcome again after Skip and Home. The same steps, each time with a browser that knows nobody. */
  async again(me) {
    for (let n = 1; n <= 10; n++) {
      // A Chrome that knows nobody, each time.
      const one = await person(`again${n}`),
        p = one.page,
        back = () => p.evaluate(() => !!document.querySelector('.ar'));
      try {
        await p.addInitScript(() => {
          const t0 = Date.now();
          window.__log = [];
          let was = '';
          setInterval(() => {
            const a = document.querySelector('.ar'),
              now = `${location.pathname} ${a ? a.className + (a.inert ? ' inert' : '') + (a.closest('#around-ahead') ? ' ahead' : '') : '-'}`;
            if (now !== was) window.__log.push(`${Date.now() - t0} ${(was = now)}`);
          }, 15);
        });
        await p.goto(`${front}/`);
        const welcome = p.getByRole('dialog', { name: 'A short look around' });
        await welcome.getByRole('button', { name: 'Skip', exact: true }).first().click();
        await welcome.waitFor({ state: 'detached' });
        await p.getByRole('button', { name: 'Home', exact: true }).first().click();
        await p.waitForURL((u) => u.pathname === '/home');
        await wait(700);
        await p.keyboard.press('Control+k');
        await wait(n % 2 ? 0 : 900);
        await p.keyboard.type('sign in', { delay: 60 });
        await wait(3000);
        me.is(
          `try ${n}: Skip, Home, Ctrl K: the welcome stays away`,
          !(await back()),
          await p.evaluate(() => window.__log.slice(-6).join(' > ')),
        );
        if (await back()) await one.shot('came-back');
      } catch (e) {
        me.is(`try ${n} stopped: ${String(e.message).split('\n')[0].slice(0, 120)}`, false, one.at());
        await one.shot('stopped');
      }
      await one.done().catch(() => {});
    }
  },
  /** A new account's first order from the desk, by the keyboard alone: does Enter do what the button in front of them says? */
  async allow(me) {
    const p = me.page,
      who = `tour-${randomBytes(4).toString('hex')}@local-test.invalid`,
      cdp = await p.context().newCDPSession(p),
      press = (name) => p.getByRole('button', { name, exact: true }).click(),
      stands = () =>
        p.evaluate(() => {
          const a = document.activeElement,
            all = [...document.querySelectorAll('button')].filter(
              (x) => x.getClientRects().length && /^(Allow trading|Hold to|Confirm|Review)/.test(x.innerText.trim()),
            );
          return all
            .map(
              (x) =>
                `${x.innerText.trim().replace(/\s+/g, ' ')}${x.disabled ? ', off' : ''}${x.closest('dialog') ? ', in the dialog' : ''}${x === a ? ', has the keyboard' : ''}`,
            )
            .join(' ; ');
        });
    await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    await p.goto(`${front}/register`);
    await p.getByLabel('Email', { exact: true }).fill(who);
    await press('Send me a code');
    let code = null;
    for (let i = 0; i < 80 && !code; i++, await wait(500)) {
      const mail = fs.existsSync(ready.outboxPath)
        ? fs
            .readFileSync(ready.outboxPath, 'utf8')
            .split('\n')
            .findLast((line) => line.includes(who))
        : null;
      // The outbox is plain lines, and the address itself may hold digits.
      code = mail ? (/\b(\d{6})\b/.exec(mail.replaceAll(who, ''))?.[1] ?? null) : null;
    }
    await p.getByLabel('The 6 digits', { exact: true }).fill(code);
    await p.getByLabel('Full name, as on your papers', { exact: true }).fill('TEST Tour Walker');
    await p.getByLabel('Born: day month year', { exact: true }).fill('14061992');
    for (const land of ['Nationality', 'Country you live in']) await p.getByLabel(land, { exact: true }).selectOption('DE');
    await p.getByRole('radio', { name: 'No', exact: true }).check();
    await p.getByLabel('Choose a password', { exact: true }).fill(`TEST-${randomBytes(12).toString('base64url')}-9a`);
    await press('Open my account');
    await p.waitForURL((u) => !/^\/(login|register)/.test(u.pathname), { timeout: 45_000 });
    await p.goto(`${front}/trade/futures?symbol=BTC-PERP`);
    await p.waitForFunction(() => /Available\s+\$?[1-9]/.test(document.body.innerText), null, { timeout: 45_000 });
    await wait(3000);
    await p.keyboard.press('Control+k');
    await me.comes(LINE);
    await p.keyboard.type('long BTC risk $25 stop 2%', { delay: 50 });
    await wait(1500);
    let took = 0;
    for (let i = 1; i <= 6 && !took; i++) {
      await p.keyboard.press('Enter');
      await wait(3000);
      const now = await stands();
      me.say(`     after Enter ${i}: ${now}`);
      await me.shot(`enter${i}`);
      if (/(Hold to|Confirm)[^;]*in the dialog/.test(now)) took = i;
    }
    // Plain Enter only checks the account again there: nobody agrees to a fee with a press meant for something else. The button itself takes Enter.
    me.is('Enter alone agrees to nothing', took === 0, `${took} presses`);
    let on = '';
    for (let i = 0; i < 12 && !on.startsWith('Allow trading'); i++) {
      await p.keyboard.press('Tab');
      on = await p.evaluate(() => document.activeElement?.innerText?.trim() ?? '');
    }
    me.is('Tab reaches "Allow trading"', on.startsWith('Allow trading'), on);
    await me.shot('tab');
    await p.keyboard.press('Enter');
    await wait(5000);
    const now = await stands();
    me.is('Enter on the button goes on to the order', /(Hold to|Confirm)[^;]*in the dialog/.test(now), now);
    await me.shot('after-tab');
  },
  async phone(me) {
    const p = me.page;
    await p.goto(`${front}/`);
    const came = await me.comes(`${PHONE} [data-do=on] >> visible=true`, 60_000);
    me.is('the phone welcome comes', came !== null, `${came} ms`);
    me.is('nothing is wider than the phone', await fits(p));
    await me.shot('welcome');
    await p.locator(`${PHONE} .pa-hello [data-do=on]`).tap();
    await wait(1500);
    await p.reload();
    me.is(
      'a reload in the middle goes on there',
      (await me.comes(PHONE)) !== null,
      await p
        .locator(PHONE)
        .getAttribute('data-page')
        .catch(() => null),
    );
    for (let i = 0; i < 5 && (await me.sees(PHONE)); i++) {
      await wait(2500);
      await me.shot(
        `page${await p
          .locator(PHONE)
          .getAttribute('data-page')
          .catch(() => '')}`,
      );
      await p
        .locator(`${PHONE} .pa-foot .main`)
        .tap({ timeout: 5000 })
        .catch(() => {});
      await wait(900);
    }
    me.is('it ends', (await me.goes(PHONE)) !== null, me.at());
    await wait(3000);
    await me.shot('markets');
    await me.again();
    await me.page.goto(`${front}/`);
    await wait(6000);
    me.is('opened anew: no welcome', !(await me.sees(PHONE)), me.at());
  },
};
const who = {
  whole: {},
  calm: { calm: true },
  // A cheap laptop on a poor line.
  slow: { slow: 4, line: { latency: 150, downloadThroughput: 200_000, uploadThroughput: 90_000 } },
  back: {},
  examples: {},
  keys: {},
  early: {},
  earlySlow: { slow: 4, line: { latency: 150, downloadThroughput: 200_000, uploadThroughput: 90_000 } },
  edits: {},
  editsSlow: { slow: 4 },
  home: {},
  homeSlow: { slow: 4 },
  editsDesk: {},
  editsDeskSlow: { slow: 4 },
  allow: {},
  again: {},
  phone: { phone: { width: 390, height: 844 } },
};
for (const name of wanted.length ? wanted : Object.keys(walks)) {
  const from = Date.now(),
    me = await person(name, who[name]);
  await walks[name](me).catch(async (e) => {
    me.is(`stopped: ${String(e.message).split('\n')[0].slice(0, 200)}`, false, me.at());
    await me.shot('stopped');
  });
  await me.done().catch(() => {});
  const told = `== ${name}, ${Math.round((Date.now() - from) / 1000)} s\n${me.rows.join('\n')}\n`;
  console.log(told);
  fs.appendFileSync(path.join(out, 'tours.md'), `${told}\n`);
}
console.log(bad ? `${bad} FAILED` : 'all ok');
process.exit(bad ? 1 : 0);
