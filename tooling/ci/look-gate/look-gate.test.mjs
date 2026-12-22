// tooling-tests: first. It takes about 35 s on CI (#14528), its cases side by side.
// The look gate's in-page checks on planted pages: each check still catches its fault on text and controls a person
// sees, and none judges what the browser never draws (a closed <details>, display: none; #9596's false red).
// Run: node --test tooling/ci/look-gate/look-gate.test.mjs (also by the tooling-tests gate). It needs a Chromium:
// Playwright's own, or the machine's Chrome (GitHub's runners have one); with neither it says so and skips.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_ROOMS, connectDemoWallet, prepareDemoPage } from '../../../apps/customer/tests/demo-world/page.mjs';
import { decodePng, encodePng } from './png.mjs';
import {
  CLIPPED_COPY,
  DESK_STATES,
  GENERATED_ID,
  HIDE_TEXT_CSS,
  LOADING,
  bindSide,
  contrastFindings,
  fitToPage,
  focusState,
  fontFindings,
  measure,
  neededBeforeChecks,
  parkPointer,
  picturesDiffer,
  sameBuildDir,
  serveSides,
  venueTargets,
} from './look-gate.mjs';
import { readDrawn, readHeadings } from './drawn-rules.mjs';
import { newFindings, placeOf } from './policy.mjs';

let browser = null;
let why = '';
try {
  const { chromium } = await import('@playwright/test');
  browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
} catch (error) {
  why = String(error?.message ?? error).split('\n')[0];
}
const skip = browser ? false : `no Chromium to drive: ${why}`;
test.after(() => browser?.close());

async function pageOf(html, viewport = { width: 400, height: 400 }) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.setContent(`<!doctype html><html lang="en"><body style="margin:0;background:#fff">${html}</body></html>`);
  return { page, close: () => context.close() };
}

async function oneResize(page) {
  const { width, height } = page.viewportSize();
  const full = await page.evaluate(() => Math.ceil(document.documentElement.scrollHeight));
  if (full > height) await page.setViewportSize({ width, height: full });
}

async function contrastOn(html, viewport, fit = fitToPage) {
  const { page, close } = await pageOf(html, viewport);
  try {
    await fit(page);
    const m = await page.evaluate(measure, { maxText: 400 });
    const hide = await page.addStyleTag({ content: HIDE_TEXT_CSS });
    const blank = decodePng(await page.screenshot({ animations: 'disabled', caret: 'hide' }));
    await hide.evaluate((el) => el.remove());
    return contrastFindings(m.texts, blank).map((f) => f.split(' (')[0]);
  } finally {
    await close();
  }
}

const measured = async (html) => {
  const { page, close } = await pageOf(html);
  try {
    return await page.evaluate(measure, { maxText: 400 });
  } finally {
    await close();
  }
};

const GREY = '<p class="faint" style="color:#999;font-size:13px">Rail connection details</p>';
const FAINT = ['p.faint "Rail connection details" 2.84 < 4.5'];

describe('the look gate on planted pages', { concurrency: true }, () => {
  test('contrast: low-contrast text a person sees fails, wherever it is on the page', { skip }, async () => {
    assert.deepEqual(await contrastOn(GREY), FAINT, 'in plain view');
    assert.deepEqual(
      await contrastOn(`<details open><summary style="color:#000">More</summary>${GREY}</details>`),
      FAINT,
      'in an open <details>',
    );
    assert.deepEqual(await contrastOn(`<div style="height:1500px"></div>${GREY}`), FAINT, 'below the first screen');
    assert.deepEqual(
      await contrastOn(
        `<div style="height:1500px"></div><div style="content-visibility:auto;contain-intrinsic-size:auto 40px">${GREY}</div>`,
      ),
      FAINT,
      'below the first screen under content-visibility: auto, which only defers painting',
    );
    assert.deepEqual(
      await contrastOn(`${GREY}<nav style="position:fixed;inset:0 0 auto 0;height:60px;background:#fff;color:#000">Bar</nav>`),
      FAINT,
      'under a fixed bar',
    );
    assert.deepEqual(await contrastOn(`<div inert>${GREY}</div>`), FAINT, 'inert content is still drawn');
  });

  test(
    'contrast: text on an inactive control is not judged (WCAG 1.4.3); the same text active, or a label, still is',
    { skip },
    async () => {
      // External: The console's disabled "Search accounts" and "Propose for approval" (#11477): dimmed because they cannot be pressed,
      // which WCAG 1.4.3 exempts as an inactive user interface component, as axe's color-contrast does.
      const style = 'color:#999;background:#fff;border:0;font-size:13px';
      assert.deepEqual(await contrastOn(`<button class="off" disabled style="${style}">Search accounts</button>`), [], 'a disabled button');
      assert.deepEqual(
        await contrastOn(`<span class="aria" role="button" aria-disabled="true" style="${style}">Look up</span>`),
        [],
        'an aria-disabled control',
      );
      assert.deepEqual(
        await contrastOn(`<button class="on" style="${style}">Search accounts</button>`),
        ['button.on "Search accounts" 2.84 < 4.5'],
        'the same button, active',
      );
      assert.deepEqual(
        await contrastOn(`<label class="lbl" style="${style}">Name <input disabled style="border:0;background:#fff"></label>`),
        ['label.lbl "Name" 2.84 < 4.5'],
        'the label beside a disabled input',
      );
    },
  );

  // Catches: page text dimmed by an open modal's veil fails for a contrast nobody is asked to read (#15318), or the exemption
  // grows to faint text a person does read; only a browser draws the veil, so no type, lint or other test sees it.
  test('contrast: page text behind an open modal is not judged; text in it, over it or with none open still is', { skip }, async () => {
    const buy = '<a class="buy" style="background:#c6ff4a;color:#111;font-size:13px">Buy</a>';
    const veil = '<div style="position:fixed;inset:0;z-index:40;background:rgba(5,6,10,.7)"></div>';
    const sheet = (body = '', attrs = 'role="dialog" aria-modal="true"', css = '') =>
      `<section ${attrs} style="position:fixed;inset:200px 0 0 0;z-index:41;background:#fff;${css}">${body}</section>`;
    const native = (body, how, css = '') =>
      `<style>dialog::backdrop{background:rgba(5,6,10,.7)}</style><dialog style="background:#fff;${css}"><b>Move</b>${body}</dialog><script>document.querySelector('dialog').${how}</script>`;
    const toast = (css = '') => `<div style="position:fixed;inset:0 0 auto 0;z-index:50;background:#fff;${css}">${GREY}</div>`;
    const BUY = /^a\.buy "Buy" [123]\.\d\d < 4\.5$/;

    const veiled = await contrastOn(buy + veil + sheet('', 'role="dialog"'));
    assert.equal(veiled.length, 1, 'a role="dialog" without aria-modal exempts nothing');
    assert.match(veiled[0], BUY);
    for (const [css, what] of [
      ['display:none', 'a closed modal'],
      ['visibility:hidden', 'a hidden modal'],
      ['opacity:0', 'a see-through modal'],
      ['inset:0 auto auto 0;width:0;height:0;overflow:hidden', 'a zero-size modal'],
      ['transform:translateY(100vh)', 'a modal parked off the screen'],
    ])
      assert.deepEqual(await contrastOn(buy + veil + sheet('', undefined, css)), veiled, `${what} exempts nothing`);

    for (const [html, want, what] of [
      [buy + veil + sheet(), [], 'behind an aria-modal sheet and its veil'],
      [buy + veil + sheet(GREY), FAINT, 'faint text inside the sheet'],
      [GREY + sheet(), FAINT, 'faint page text no veil covers'],
      [buy + veil + sheet() + toast(), FAINT, 'a faint toast over the veil'],
      [buy + veil + sheet() + toast('pointer-events:none'), FAINT, 'a faint toast over the veil that takes no press'],
      [buy + native('', 'showModal()'), [], 'behind a showModal() dialog'],
      [buy + native(GREY, 'showModal()'), FAINT, 'faint text inside the dialog'],
      [GREY + native('', 'show()'), FAINT, 'a dialog opened by show() is not modal'],
      [GREY + native('', 'close()'), FAINT, 'a closed dialog'],
      [veil + sheet(GREY) + native('', 'showModal()'), [], 'in a sheet under a second modal'],
      [buy + veil + sheet() + native(GREY, 'showModal()'), FAINT, 'in the second modal, the topmost'],
    ])
      assert.deepEqual(await contrastOn(html), want, what);
  });

  test('contrast: a fixed dock is not measured as the background of text it covers only once vh content grows', { skip }, async () => {
    const room = (extra = '') => `<div style="background:#111;color:#ddd;padding-bottom:112px">
      <div style="height:308px"></div>${extra}<div style="height:min(40vh,280px)"></div>
      <p class="row" style="margin:0;font-size:16px;line-height:20px">Market</p></div>
      <nav style="position:fixed;inset:auto 0 0 0;height:80px;background:#d0d0d0"></nav>`;
    const dock = await contrastOn(room(), undefined, oneResize);
    assert.equal(dock.length, 1, 'one resize: the planted page does put the dock under "Market"');
    assert.match(dock[0], /^p\.row "Market" 1\.\d\d < 4\.5$/);
    assert.deepEqual(await contrastOn(room()), [], 'height read until it holds: "Market" on its own panel');
    assert.deepEqual(
      await contrastOn(room('<p class="faint" style="margin:0;color:#444;font-size:13px">Rail connection details</p>')),
      ['p.faint "Rail connection details" 1.93 < 4.5'],
      'dim text on the growing page',
    );
    const { page, close } = await pageOf(room());
    try {
      assert.deepEqual(await fitToPage(page), { settled: true, fits: true });
      assert.deepEqual(
        await page.evaluate(() => [innerHeight, document.documentElement.scrollHeight]),
        [720, 720],
        'the page is 308 + 280 + 20 + 112 px tall at its settled height',
      );
    } finally {
      await close();
    }
  });

  test(
    'the height: a page that is tall while it loads and then shrinks is shot at its own height, not the tallest (#11334)',
    { skip },
    async () => {
      const { page, close } = await pageOf(
        `<div id="room" style="height:2000px;background:#111"></div>
       <script>setTimeout(() => { document.getElementById('room').style.height = '600px'; }, 300);</script>`,
      );
      try {
        assert.deepEqual(await fitToPage(page), { settled: true, fits: true });
        assert.equal(page.viewportSize().height, 600, 'the viewport ends at the room, not at its loading height');
      } finally {
        await close();
      }
    },
  );

  test(
    'the height: a shell at least as tall as the viewport, under a header, is shot at its content, not grown to the cap (#11446)',
    { skip },
    async () => {
      const shell = (minHeight, content) =>
        `<header style="height:200px;background:#222"></header>
         <main style="min-height:${minHeight};background:#111"><div style="height:${content}px;background:#333"></div></main>`;
      for (const [minHeight, content, want] of [
        ['100vh', 300, 720],
        ['calc(100vh - 64px)', 400, 720],
        ['calc(100vh - 64px)', 900, 1100],
      ]) {
        const { page, close } = await pageOf(shell(minHeight, content), { width: 400, height: 720 });
        try {
          assert.deepEqual(await fitToPage(page), { settled: true, fits: true }, `${minHeight}, ${content} px`);
          assert.equal(page.viewportSize().height, want, `${minHeight}, ${content} px of content: shot ${want} px tall`);
        } finally {
          await close();
        }
      }
    },
  );

  test('the height: a footer drawn after a viewport-tall shell is never in the shot, and the gate says so (#11849)', { skip }, async () => {
    const page_ = (footer) =>
      `<main style="min-height:100vh;background:#111"><div style="height:300px;background:#333"></div></main>${footer}`;
    for (const [footer, fits, why] of [
      ['<footer style="height:80px;background:#222;color:#ddd">Terms</footer>', false, 'a footer with words'],
      ['<footer style="height:80px;background:#222"></footer>', false, 'an empty painted footer'],
      ['<div style="height:80px"></div>', true, 'an unpainted spacer'],
    ]) {
      const { page, close } = await pageOf(page_(footer), { width: 400, height: 720 });
      try {
        assert.deepEqual(await fitToPage(page), { settled: true, fits }, why);
      } finally {
        await close();
      }
    }
  });

  test('the pointer: a click on landing leaves no hover drawn in the shot (#11334)', { skip }, async () => {
    const { page, close } = await pageOf(
      `<style>#chart{height:300px;background:#111}#chart:hover{background:#f00}</style><div id="chart"></div>`,
    );
    try {
      await page.mouse.click(200, 150);
      await parkPointer(page);
      assert.equal(await page.evaluate(() => document.querySelector('#chart:hover') === null), true, 'nothing is hovered');
    } finally {
      await close();
    }
  });

  test('the pointer: a chart drawn under the Connect click keeps no hover once parked (#12277)', { skip }, async () => {
    const { page, close } = await pageOf(
      `<style>#chart{position:fixed;inset:0;display:none;background:#111}</style>
       <div id="chart"></div>
       <button style="margin:150px">Connect Demo Wallet</button>
       <script>
         const chart = document.querySelector('#chart');
         chart.addEventListener('mouseover', () => (chart.dataset.plus = 'shown'));
         document.querySelector('button').addEventListener('click', () => setTimeout(() => (chart.style.display = 'block'), 100));
       </script>`,
    );
    try {
      await connectDemoWallet(page, { signedIn: true });
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      await parkPointer(page);
      assert.equal(await page.evaluate(() => document.querySelector('#chart').dataset.plus), undefined, 'the chart was never hovered');
    } finally {
      await close();
    }
  });

  // Catches: a room judged as a customer without a wallet because it loaded slowly, or a check that hangs because the room
  // took its Connect key away.
  test('the demo wallet: a key drawn late is pressed, and one that leaves for good is let go (#16440)', { skip }, async () => {
    const connects = async (html) => {
      const { page, close } = await pageOf(html);
      try {
        await connectDemoWallet(page, { signedIn: true });
        return await page.evaluate(() => document.body.dataset.connected ?? 'no');
      } finally {
        await close();
      }
    };
    const [late, gone] = await Promise.all([
      connects(`<div id="room" aria-busy="true"></div><script>
        setTimeout(() => {
          document.querySelector('#room').outerHTML = '<button>Connect Demo Wallet</button>';
          document.querySelector('button').onclick = () => (document.body.dataset.connected = 'yes');
        }, 6500);
      </script>`),
      connects(`<button onmouseover="this.remove()">Connect Demo Wallet</button>`),
    ]);
    assert.deepEqual({ late, gone }, { late: 'yes', gone: 'no' });
  });

  // Catches: a check that waits for a silent network on the trading desk, which asks for prices as long as it is open (it
  // ran main's browser checks out of their time on 23 December), or that judges a room before its code has arrived.
  test('the demo wallet: a room is loaded once its code is here, however often it asks for prices', { skip }, async () => {
    const opens = async (html, beforeItsCode) => {
      const context = await browser.newContext();
      try {
        const page = await context.newPage();
        await prepareDemoPage(page, { signedIn: true, refusal: { code: 'look_gate.no_answer', message: 'No answer.' } });
        await page.route('http://room.test/', (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html>${html}` }));
        await page.route('http://room.test/room.js', async (route) => {
          await beforeItsCode();
          await route.fulfill({
            contentType: 'text/javascript',
            body: `document.body.innerHTML = '<button>Connect Demo Wallet</button>';
              document.querySelector('button').onclick = () => (document.body.dataset.connected = 'yes');`,
          });
        });
        const began = Date.now();
        await page.goto('http://room.test/', { waitUntil: 'commit' });
        await connectDemoWallet(page, { signedIn: true });
        return { seconds: (Date.now() - began) / 1000, connected: await page.evaluate(() => document.body.dataset.connected ?? 'no') };
      } finally {
        await context.close();
      }
    };
    // The room asks for its code, then a desk without the key is opened and let go, which takes the five seconds of rest,
    // and only then does the room's code arrive.
    let desk;
    const room = await opens('<main>The room</main><script type="module" src="/room.js"></script>', async () => {
      desk = await opens(`<main>The desk</main><script>
        const ask = () => fetch('/api/v1/venue/best-prices').catch(() => {}).then(() => setTimeout(ask, 100));
        ask();
      </script>`);
    });
    assert.equal(room.connected, 'yes', 'a key whose code arrives late is pressed');
    assert.ok(desk.seconds < 25, `a desk without the key is let go once its code is here, not after ${desk.seconds} s`);
  });

  test('contrast: text the browser never draws is not judged (#9596)', { skip }, async () => {
    for (const [html, where] of [
      [`<details><summary style="color:#000">Rail connection details</summary>${GREY}</details>`, 'a closed <details>'],
      [`<div style="display:none">${GREY}</div>`, 'display: none'],
      [`<div hidden>${GREY}</div>`, 'the hidden attribute'],
      [`<div hidden="until-found">${GREY}</div>`, 'hidden="until-found"'],
      [`<div style="visibility:hidden">${GREY}</div>`, 'visibility: hidden'],
      [`<div style="opacity:0">${GREY}</div>`, 'an ancestor at opacity 0'],
      [`<div aria-hidden="true" style="height:0;overflow:hidden">${GREY}</div>`, 'aria-hidden with no box'],
    ])
      assert.deepEqual(await contrastOn(html), [], `inside ${where}`);
    assert.deepEqual(
      await contrastOn(
        `<details><summary class="faint" style="color:#999;font-size:13px">Rail connection details</summary>${GREY}</details>`,
      ),
      ['summary.faint "Rail connection details" 2.84 < 4.5'],
      'the summary of a closed <details>',
    );
  });

  test('money: a figure on a see-through panel fails; one in a closed section is not judged', { skip }, async () => {
    const money = '<div style="background:rgba(0,0,0,0.4)"><span data-slot="money">1,000.00 USDT</span></div>';
    assert.equal((await measured(money)).money.length, 1, 'in plain view');
    assert.deepEqual((await measured(`<details><summary>More</summary>${money}</details>`)).money, [], 'in a closed <details>');
  });

  test('targets: small crowded controls fail; the same in a closed section are no targets', { skip }, async () => {
    const pair =
      '<button style="display:block;width:20px;height:16px;padding:0">+</button><button style="display:block;width:20px;height:16px;padding:0">-</button>';
    assert.equal((await measured(`<div style="margin:40px">${pair}</div>`)).small.length, 2, 'in plain view');
    assert.equal((await measured(`<div style="margin:40px" inert>${pair}</div>`)).small.length, 2, 'inert, outside the gallery marker');
    assert.deepEqual(
      (await measured(`<div style="margin:40px" inert data-look-gate-picture>${pair}</div>`)).small,
      [],
      'the gallery picture',
    );
    assert.deepEqual((await measured(`<details><summary>More</summary>${pair}</details>`)).small, [], 'in a closed <details>');
  });

  test('copy at 130%: a row that cuts its label fails; the same in a closed section is not judged', { skip }, async () => {
    const row =
      '<div class="row" style="width:120px;overflow:hidden"><span class="label" data-look-gate-copy style="display:block;width:max-content">A long pseudo label that runs on</span></div>';
    const cut = async (html) => {
      const { page, close } = await pageOf(html);
      try {
        return await page.evaluate(CLIPPED_COPY, GENERATED_ID);
      } finally {
        await close();
      }
    };
    assert.deepEqual(await cut(row), [['span.label', 'is cut by div.row']], 'in plain view');
    assert.deepEqual(await cut(`<details open><summary>More</summary>${row}</details>`), [['span.label', 'is cut by div.row']], 'open');
    assert.deepEqual(await cut(`<details><summary>More</summary>${row}</details>`), [], 'in a closed <details>');
    assert.deepEqual(await cut(`<div style="display:none">${row}</div>`), [], 'under display: none');
    const sr = (style) =>
      `<div class="lt-sr" style="position:absolute;width:1px;height:1px;overflow:hidden;${style}"><table><caption data-look-gate-copy>A chart's data, for screen readers</caption></table></div>`;
    assert.deepEqual(await cut(sr('clip-path:inset(50%)')), [], 'inside a box clipped to nothing');
    assert.deepEqual(await cut(sr('')), [], 'inside a 1 px box that cuts what it holds');
    assert.deepEqual(
      await cut(`<div style="position:relative">${row}</div>`),
      [['span.label', 'is cut by div.row']],
      'a visible box around still cuts',
    );
  });

  test('focus: a control a fixed bar paints over fails; one clear of it passes', { skip }, async () => {
    const bar = '<nav data-obscures="bottom" style="position:fixed;inset:auto 0 0 0;height:80px;background:#000"></nav>';
    const at = async (top) => {
      const { page, close } = await pageOf(`<button id="go" style="position:absolute;top:${top}px;left:20px">Go</button>${bar}`);
      try {
        await page.focus('#go');
        return (await page.evaluate(focusState, GENERATED_ID)).covered;
      } finally {
        await close();
      }
    };
    assert.equal(await at(350), true, 'under the bottom bar');
    assert.equal(await at(100), false, 'clear of the bar');
  });

  test(
    'focus: a box taller than the space between the bars is judged by its top, and an overlap running off the screen is still seen',
    { skip },
    async () => {
      const dock = '<nav data-obscures="bottom" style="position:fixed;inset:auto 0 0 0;height:80px;background:#000"></nav>';
      const band = '<header data-obscures="top" style="position:fixed;inset:0 0 auto 0;height:60px;background:#000"></header>';
      const covered = async (top, height, bars = dock) => {
        const { page, close } = await pageOf(
          `<div id="box" tabindex="0" style="position:absolute;top:${top}px;left:20px;width:200px;height:${height}px;background:#eee"></div>${bars}`,
        );
        try {
          await page.focus('#box');
          await page.evaluate(() => window.scrollTo(0, 0));
          return (await page.evaluate(focusState, GENERATED_ID)).covered;
        } finally {
          await close();
        }
      };
      assert.equal(await covered(20, 400), false, 'tall, top clear, tail ending on the screen');
      assert.equal(await covered(20, 600), false, 'tall, top clear, tail running off the screen');
      assert.equal(await covered(340, 600), true, 'tall, its top under the dock');
      assert.equal(await covered(30, 600, dock + band), true, 'tall, its top under the top bar');
      assert.equal(await covered(390, 30), true, 'a short box under the dock, running off the screen');
    },
  );

  test('font: text whose first family is no loaded web font fails; the same in a closed section is not judged', { skip }, async () => {
    const text = '<p style="font-family:NoSuchWebFont,sans-serif">Drawn in a fallback</p>';
    const fonts = async (html) => {
      const { page, close } = await pageOf(html);
      try {
        return await fontFindings(page, await page.evaluate(measure, { maxText: 400 }));
      } finally {
        await close();
      }
    };
    const found = await fonts(text);
    assert.equal(found.length, 1, 'in plain view');
    assert.match(found[0], /^p "Drawn in a fallback": first family "NoSuchWebFont" is not a web font/);
    assert.deepEqual(await fonts(`<details><summary></summary>${text}</details>`), [], 'in a closed <details>');
  });

  test('loading: the gate waits out the app\'s "Opening room…" panel, not only a lazy room\'s loading line', { skip }, async () => {
    const panel = '<div class="lt-room room-loading" role="status"><span class="room-loading__words">Opening room…</span></div>';
    const stillLoading = async (html) => {
      const { page, close } = await pageOf(html);
      try {
        return await page.evaluate((s) => !!document.querySelector(s), LOADING);
      } finally {
        await close();
      }
    };
    assert.equal(await stillLoading(`<header>Home</header>${panel}`), true, 'the panel');
    assert.equal(await stillLoading('<p class="loading">Loading…</p>'), true, "a lazy room's loading line");
    assert.equal(await stillLoading('<section aria-busy="true"></section>'), true, 'a busy region');
    assert.equal(await stillLoading('<main><h1>Open your account</h1><form></form></main>'), false, 'a settled room');
  });

  test('loading: a room still behind its loader after the wait fails as not settled, and is not judged (#10999)', { skip }, async () => {
    const { roomLoaded } = await import('./look-gate.mjs');
    assert.equal(typeof roomLoaded, 'function', 'the gate has a room-loaded check');
    const panel = '<div class="lt-room room-loading" role="status"><span class="room-loading__words">Opening room…</span></div>';
    const run = async (html, arrives, roomWait = 1_000) => {
      const { page, close } = await pageOf(html);
      try {
        if (arrives !== undefined)
          await page.evaluate(
            (ms) =>
              setTimeout(
                () =>
                  document
                    .querySelector('.room-loading, .loading--room')
                    .replaceWith(Object.assign(document.createElement('main'), { textContent: 'Sign in' })),
                ms,
              ),
            arrives,
          );
        const row = { findings: {}, notes: [] };
        return { loaded: await roomLoaded(page, row, 1_000, roomWait), row };
      } finally {
        await close();
      }
    };
    const slow = await run(`<header>INTAFACED</header>${panel}`);
    assert.equal(slow.loaded, false, 'a planted slow import: the room never arrives within the wait');
    assert.deepEqual(Object.keys(slow.row.findings), ['settled']);
    assert.match(slow.row.findings.settled[0], /^not settled: the room's loader \(\.room-loading\) still drawn after 1 s/);
    const line = await run('<div class="loading loading--room" role="status">Loading…</div>');
    assert.equal(line.loaded, false, "the room's loading line (shared/ui.tsx Loading room)");
    assert.match(line.row.findings.settled[0], /\(\.loading--room\)/);
    const lazy = await run(panel, 200);
    assert.deepEqual(
      [lazy.loaded, lazy.row.findings, lazy.row.notes],
      [true, {}, []],
      'a lazy room that arrives in time is shot as the room',
    );
    const late = await run(panel, 1_500, 20_000);
    assert.deepEqual(
      [late.loaded, late.row.findings, late.row.notes],
      [true, {}, []],
      'a room that opens after the first wait and before the last is shot as the room',
    );
    const stuck = await run(panel, undefined, 2_000);
    assert.equal(stuck.loaded, false, 'a planted room that never opens still fails, at the last wait');
    assert.match(stuck.row.findings.settled[0], /still drawn after 2 s/);
    const busy = await run('<main><h1>Orders</h1><section aria-busy="true"></section></main>', undefined, 20_000);
    assert.deepEqual([busy.loaded, busy.row.findings, busy.row.notes], [true, {}, ['still loading after 1 s']]);
  });

  test('loading: a loader gone for one look, as when a room forwards, is not a loaded room (#16605)', { skip }, async () => {
    const { roomLoaded } = await import('./look-gate.mjs');
    const { page, close } = await pageOf('<div class="room-loading" role="status">Opening room…</div>');
    try {
      await page.evaluate(() => {
        const look = document.querySelector.bind(document);
        let looks = 0;
        document.querySelector = (selector) => {
          if (selector.includes('.room-loading')) looks++;
          if (looks === 5) document.body.innerHTML = '<main>The desk</main>';
          return looks === 1 ? null : look(selector);
        };
      });
      const row = { findings: {}, notes: [] };
      assert.deepEqual([await roomLoaded(page, row, 20_000), row], [true, { findings: {}, notes: [] }]);
      assert.equal(await page.locator('main').textContent(), 'The desk');
    } finally {
      await close();
    }
  });
});

test('the demo world draws the perp desk once, at /trade/futures, never at its old forwarded address', () => {
  const paths = DEMO_ROOMS.map((r) => r.path);
  assert.equal(paths.includes('/trade/perps'), false, `DEMO_ROOMS still opens /trade/perps: ${paths.join(', ')}`);
  assert.deepEqual(
    DEMO_ROOMS.filter((r) => r.path === '/trade/futures'),
    [{ path: '/trade/futures', signedIn: true }],
  );
});

test('the perp desk is drawn as a new tester too: signed in, with no wallet installed or connected, as its own room', () => {
  const node = 'http://127.0.0.1:1/demo-node';
  const desk = venueTargets(['/trade/futures'], node);
  const fresh = desk.find((t) => t.name === 'venue new-tester /trade/futures');
  assert.ok(fresh, `no new tester's desk among ${desk.map((t) => t.name).join(', ')}`);
  assert.deepEqual(fresh.venue, { signedIn: true, node: null, wallet: false });
  assert.equal(fresh.room, 'venue-new-tester-trade-futures');
  assert.equal(fresh.customer, true);
  assert.deepEqual(placeOf(fresh.name), { surface: 'customer', room: 'venue-new-tester-trade-futures' });
  const trader = desk.find((t) => t.name === 'venue /trade/futures');
  assert.deepEqual(trader.venue, { signedIn: true, node, wallet: true });
  assert.equal(
    venueTargets(['/money'], node).some((t) => t.path === '/trade/futures'),
    false,
  );
});

// Catches: a desk state no room's first load draws going unjudged until after merge (#14753: on a phone the Scanner layout,
// two presses away, drew its headlines under the dock). Each DESK_STATES row is its own room, opened by those presses.
test('the desk is drawn in each desk state as its own room, opened by the presses a trader makes', () => {
  const node = 'http://127.0.0.1:1/demo-node';
  const scanner = venueTargets(['/trade/futures'], node).find((t) => t.name === 'venue scanner /trade/futures');
  assert.ok(scanner, 'no Scanner layout room');
  assert.deepEqual(scanner.venue, { signedIn: true, node, wallet: true, presses: ['perps-layout-add', 'perps-preset-scanner'] });
  assert.equal(scanner.room, 'venue-scanner-trade-futures');
  assert.deepEqual(placeOf(scanner.name), { surface: 'customer', room: 'venue-scanner-trade-futures' });
  assert.deepEqual(
    DESK_STATES.map((s) => s.path).filter((p) => !DEMO_ROOMS.some((r) => r.path === p && r.signedIn)),
    [],
    'a desk state opens on a signed-in demo room',
  );
});

// Catches: serving PR before/after builds on different ports changes window.location.origin and causes spurious
// diffs on every PR for rooms that display the origin (/pay/receive, /developers, /uc/safe/post-quantum), or
// mixing sides on one origin hides real diffs or leaks requests without an explicit side header.
test('serveSides: before and after share one origin without mixing files, and reject missing or unknown sides', { skip }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'look-gate-sides-'));
  const before = join(root, 'before');
  const after = join(root, 'after');
  mkdirSync(before);
  mkdirSync(after);
  writeFileSync(
    join(before, 'index.html'),
    '<!doctype html><html lang="en"><body><p id="s">before</p><p id="j"></p><p id="o"></p><script src="/side.js"></script></body></html>',
  );
  writeFileSync(
    join(before, 'side.js'),
    'document.getElementById("j").textContent="before-js";document.getElementById("o").textContent=location.origin;',
  );
  writeFileSync(
    join(after, 'index.html'),
    '<!doctype html><html lang="en"><body><p id="s">after</p><p id="j"></p><p id="o"></p><script src="/side.js"></script></body></html>',
  );
  writeFileSync(
    join(after, 'side.js'),
    'document.getElementById("j").textContent="after-js";document.getElementById("o").textContent=location.origin;',
  );
  const { server, origin } = await serveSides({ before, after }, [], 0);
  try {
    assert.equal((await fetch(origin)).status, 400, 'missing x-look-side fails closed');
    assert.equal((await fetch(origin, { headers: { 'x-look-side': 'toString' } })).status, 400, 'unknown side fails closed');
    const open = async (side) => {
      const context = await browser.newContext({ viewport: { width: 400, height: 200 }, reducedMotion: 'reduce' });
      try {
        await bindSide(context, origin, side);
        const page = await context.newPage();
        await page.goto(`${origin}/`, { waitUntil: 'load' });
        return await page.evaluate(() => ({
          side: document.getElementById('s')?.textContent,
          script: document.getElementById('j')?.textContent,
          origin: document.getElementById('o')?.textContent,
        }));
      } finally {
        await context.close();
      }
    };
    const [a, b] = await Promise.all([open('before'), open('after')]);
    assert.equal(a.origin, origin, 'before renders the shared origin');
    assert.equal(b.origin, origin, 'after renders the exact same origin');
    assert.equal(a.side, 'before', 'before context reads the before document');
    assert.equal(b.side, 'after', 'after context reads the after document');
    assert.equal(a.script, 'before-js', 'before context reads the before script');
    assert.equal(b.script, 'after-js', 'after context reads the after script');
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

// Catches: sameBuildDir falsely skipping a changed build or picturesDiffer missing a 1-pixel change on the buffer fast-path.
test('sameBuildDir and picturesDiffer fast-path identical bytes and catch 1-byte / 1-pixel planted faults', () => {
  const root = mkdtempSync(join(tmpdir(), 'look-gate-same-'));
  const a = join(root, 'a');
  const b = join(root, 'b');
  try {
    mkdirSync(join(a, 'assets'), { recursive: true });
    mkdirSync(join(b, 'assets'), { recursive: true });
    writeFileSync(join(a, 'index.html'), '<html>same</html>');
    writeFileSync(join(b, 'index.html'), '<html>same</html>');
    writeFileSync(join(a, 'assets', 'app.js'), 'console.log(1);');
    writeFileSync(join(b, 'assets', 'app.js'), 'console.log(1);');
    assert.equal(sameBuildDir(a, b), true);
    writeFileSync(join(b, 'assets', 'app.js'), 'console.log(2);');
    assert.equal(sameBuildDir(a, b), false, '1-byte content diff must not skip');
    writeFileSync(join(b, 'assets', 'app.js'), 'console.log(1);');
    writeFileSync(join(b, 'assets', 'extra.js'), 'export {};');
    assert.equal(sameBuildDir(a, b), false, 'added file must not skip');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  const pngA = encodePng({ width: 2, height: 1, data: new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]) });
  const pngSame = Buffer.from(pngA);
  const pngDiff = encodePng({ width: 2, height: 1, data: new Uint8Array([10, 20, 30, 255, 80, 50, 60, 255]) });
  assert.deepEqual(picturesDiffer(pngA, pngSame), { differ: false, differing: 0, diff: null });
  const changed = picturesDiffer(pngA, pngDiff);
  assert.equal(changed.differ, true);
  assert.equal(changed.differing, 1);
  assert.ok(Buffer.isBuffer(changed.diff));
});

// Catches: lazy before-side checking skipping a baseline check when after has a finding or cross-route date conflict,
// or readHeadings drifting from readDrawn().headings for manifest before-headings.
test('neededBeforeChecks skips clean rooms, checks every failing room, and widens cross-route dates across reached rooms', () => {
  const reached = [{ name: '/home' }, { name: '/money' }, { name: '/pay' }];
  const cleanAfter = [
    { target: '/home', viewport: 'phone', findings: {} },
    { target: '/home', viewport: 'phone rtl', findings: {} },
    { target: '/money', viewport: 'computer', findings: {} },
  ];
  assert.deepEqual([...neededBeforeChecks(cleanAfter, reached)], [], 'clean after needs zero before checks');

  const withFinding = [
    ...cleanAfter,
    { target: '/money', viewport: 'phone', findings: { contrast: ['p.faint 2.84 < 4.5'] } },
    { target: '/pay', viewport: 'phone copy-130', findings: { copy: ['span.label is cut at 130%'] } },
  ];
  assert.deepEqual(
    [...neededBeforeChecks(withFinding, reached)].sort(),
    ['/money|phone', '/pay|phone copy-130'],
    'only the exact failing (target, viewport) keys need a before check',
  );

  const beforeRows = [{ target: '/pay', viewport: 'phone copy-130', findings: { copy: ['span.label is cut at 130%'] } }];
  assert.deepEqual(
    newFindings(beforeRows, withFinding).map((f) => [f.target, f.viewport, f.kind]),
    [['/money', 'phone', 'contrast']],
    'planted fresh finding is caught while pre-existing baseline finding is filtered',
  );

  const withCrossDate = [
    { target: '/money', viewport: 'phone', findings: { 'dates-cross-route': ['date style "Dec 9" conflicts'] } },
    { target: '/home', viewport: 'computer', findings: {} },
  ];
  assert.deepEqual(
    [...neededBeforeChecks(withCrossDate, reached)].sort(),
    ['/home|phone', '/money|phone', '/pay|phone'],
    'cross-route date finding on phone checks all reached rooms on phone',
  );
});

// Catches: readHeadings drifting from readDrawn().headings when manifest takes before headings from the initial shot.
test('readHeadings matches readDrawn().headings on rendered pages', { skip }, async () => {
  const { page, close } = await pageOf(
    `<main><div class="app-panel"><span class="app-head">Balances <span class="app-panel__count">4</span></span><h3>Inner</h3></div><section aria-label="Quick move"><span>Move</span></section><div role="dialog"><h2>Hidden dialog</h2></div></main>`,
  );
  try {
    const [fast, full] = await Promise.all([page.evaluate(readHeadings, {}), page.evaluate(readDrawn, {})]);
    assert.deepEqual(fast, full.headings);
    assert.deepEqual(fast, ['Balances', 'Quick move']);
  } finally {
    await close();
  }
});
