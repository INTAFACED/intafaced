// tooling-tests: first. It takes about 35 s on CI (#14528), its cases side by side.
// The look gate's in-page checks on planted pages: each check still catches its fault on text and controls a person
// sees, and none judges what the browser never draws (a closed <details>, display: none; #9596's false red).
// Run: node --test tooling/ci/look-gate/look-gate.test.mjs (also by the tooling-tests gate). It needs a Chromium:
// Playwright's own, or the machine's Chrome (GitHub's runners have one); with neither it says so and skips.
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_ROOMS, connectDemoWallet } from '../../../apps/customer/tests/demo-world/page.mjs';
import { decodePng } from './png.mjs';
import {
  CLIPPED_COPY,
  DESK_STATES,
  GENERATED_ID,
  HIDE_TEXT_CSS,
  LOADING,
  contrastFindings,
  fitToPage,
  focusState,
  fontFindings,
  measure,
  parkPointer,
  venueTargets,
} from './look-gate.mjs';
import { placeOf } from './policy.mjs';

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

/** The gate's sizing before 23 Nov: one resize to the height read first. */
async function oneResize(page) {
  const { width, height } = page.viewportSize();
  const full = await page.evaluate(() => Math.ceil(document.documentElement.scrollHeight));
  if (full > height) await page.setViewportSize({ width, height: full });
}

/**
 * check()'s contrast pass: the whole page in one viewport (fitToPage, as check() sizes it), measure, then the shot with
 * all text hidden, then the worst pixel under each text box.
 */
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

// #999 on white is 2.84:1, under the 4.5 body text needs.
const GREY = '<p class="faint" style="color:#999;font-size:13px">Rail connection details</p>';
const FAINT = ['p.faint "Rail connection details" 2.84 < 4.5'];

// Each case opens its own browser context and mostly waits on the gate's settle windows (8.7 s of CPU in 90 s on
// 4 cores, 9 Dec), so they run side by side: one slot of the tooling tests instead of 90 s of it.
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
      // The console's disabled "Search accounts" and "Propose for approval" (#11477): dimmed because they cannot be pressed,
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

  test('contrast: a fixed dock is not measured as the background of text it covers only once vh content grows', { skip }, async () => {
    // /trade/spot's "Market" and /charts' note (22 Nov): a block sized in vh (capped, as the app's clamps are) grows when
    // the viewport is set to the page's height, the page grows past it, and the dock lands on text the bottom padding
    // (wider than the dock) keeps clear at any one height. Read again until the height holds, the dock is back over the
    // padding.
    const room = (extra = '') => `<div style="background:#111;color:#ddd;padding-bottom:112px">
      <div style="height:308px"></div>${extra}<div style="height:min(40vh,280px)"></div>
      <p class="row" style="margin:0;font-size:16px;line-height:20px">Market</p></div>
      <nav style="position:fixed;inset:auto 0 0 0;height:80px;background:#d0d0d0"></nav>`;
    const dock = await contrastOn(room(), undefined, oneResize);
    assert.equal(dock.length, 1, 'one resize: the planted page does put the dock under "Market"');
    assert.match(dock[0], /^p\.row "Market" 1\.\d\d < 4\.5$/);
    assert.deepEqual(await contrastOn(room()), [], 'height read until it holds: "Market" on its own panel');
    // Real low contrast on the same growing page is still caught.
    assert.deepEqual(
      await contrastOn(room('<p class="faint" style="margin:0;color:#444;font-size:13px">Rail connection details</p>')),
      ['p.faint "Rail connection details" 1.93 < 4.5'],
      'dim text on the growing page',
    );
    // The settled height: the page fits its viewport, the dock back over the padding.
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
      // /p2p/methods on #11333 (no app code changed): shot 1759 px tall on one side and 1183 on the other, the extra rows
      // empty, because a viewport grown to a tall loading state never reads a smaller height again (scrollHeight is at least
      // the viewport's).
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
      // The console's trade desk (trade-ops/layout.tsx: min-height calc(100vh - 64px) under a ~295 px header) reads 231 px
      // taller than any viewport it is given, so each resize grew it again: 900 + 6 × 231 = 2286 px, two thirds empty.
      // A room whose content ends at H is shot at max(H, the viewport floor).
      const shell = (minHeight, content) =>
        `<header style="height:200px;background:#222"></header>
         <main style="min-height:${minHeight};background:#111"><div style="height:${content}px;background:#333"></div></main>`;
      for (const [minHeight, content, want] of [
        ['100vh', 300, 720], // content ends at 500: the floor
        ['calc(100vh - 64px)', 400, 720], // content ends at 600: the floor
        ['calc(100vh - 64px)', 900, 1100], // content ends at 1100, past the floor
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
    // A footer after a min-height: 100vh main sits below any viewport the page is given: the one-viewport shot never
    // holds it. The shell's own empty excess (#11446) may be left out; what is drawn below it may not pass as fitting.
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
    // venue /trade/spot/PURR-USDC on #11333: Connect TEST Wallet's click left the pointer over the chart, which drew its
    // crosshair where the pointer sat.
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
    // venue /trade/spot/PURR-USDC on #12246: the price chart drew under the pointer Connect TEST Wallet's click left behind,
    // and its axis plus, which stays where the pointer last was so it can be reached, stayed in the shot after parking.
    const { page, close } = await pageOf(
      `<style>#chart{position:fixed;inset:0;display:none;background:#111}</style>
       <div id="chart"></div>
       <button style="margin:150px">Connect TEST Wallet</button>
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
    // The visible summary of a closed section is still judged.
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
    // A screen-reader-only box around the text (the kit's .lt-sr, holding a chart's data table): nobody sees it cut.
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
      // #11127: /money's table region (945 px at 200% text) kept its top clear and its tail under the dock; the finding came
      // and went with whether the middle of that tail fell on the screen or below it.
      const dock = '<nav data-obscures="bottom" style="position:fixed;inset:auto 0 0 0;height:80px;background:#000"></nav>';
      const band = '<header data-obscures="top" style="position:fixed;inset:0 0 auto 0;height:60px;background:#000"></header>';
      const covered = async (top, height, bars = dock) => {
        const { page, close } = await pageOf(
          `<div id="box" tabindex="0" style="position:absolute;top:${top}px;left:20px;width:200px;height:${height}px;background:#eee"></div>${bars}`,
        );
        try {
          await page.focus('#box');
          // The box is placed where the walk would find it: no scroll moves it.
          await page.evaluate(() => window.scrollTo(0, 0));
          return (await page.evaluate(focusState, GENERATED_ID)).covered;
        } finally {
          await close();
        }
      };
      // Its tail's middle on the screen (370 px) and below it (470 px): one verdict for both, its top being clear.
      assert.equal(await covered(20, 400), false, 'tall, top clear, tail ending on the screen');
      assert.equal(await covered(20, 600), false, 'tall, top clear, tail running off the screen');
      assert.equal(await covered(340, 600), true, 'tall, its top under the dock');
      assert.equal(await covered(30, 600, dock + band), true, 'tall, its top under the top bar');
      // A box that fits, under the dock and past the screen's edge: its overlap's middle (405 px) was off the screen.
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
    // The panel the app draws while the session restores or a room's code loads (#11271: /reg shot as it, under a
    // signed-in bar), as apps/customer/src/app/RoomLoading.tsx draws it.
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
    // check() and picture() call roomLoaded(page, row) before they shoot; read through the module so this file still
    // runs where it is missing.
    const { roomLoaded } = await import('./look-gate.mjs');
    assert.equal(typeof roomLoaded, 'function', 'the gate has a room-loaded check');
    const panel = '<div class="lt-room room-loading" role="status"><span class="room-loading__words">Opening room…</span></div>';
    // A lazy room: its loader stands until the room's code arrives `arrives` ms later (never, when undefined).
    const run = async (html, arrives) => {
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
        return { loaded: await roomLoaded(page, row, 1_000), row };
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
    // A part's own busy region that stays is the room's real state: noted, still judged.
    const busy = await run('<main><h1>Orders</h1><section aria-busy="true"></section></main>');
    assert.deepEqual([busy.loaded, busy.row.findings, busy.row.notes], [true, {}, ['still loading after 1 s']]);
  });
});

// #13787: /trade/futures replaced /trade/perps, which only forwards there, so a /trade/perps room drew the same desk twice.
test('the demo world draws the perp desk once, at /trade/futures, never at its old forwarded address', () => {
  const paths = DEMO_ROOMS.map((r) => r.path);
  assert.equal(paths.includes('/trade/perps'), false, `DEMO_ROOMS still opens /trade/perps: ${paths.join(', ')}`);
  assert.deepEqual(
    DEMO_ROOMS.filter((r) => r.path === '/trade/futures'),
    [{ path: '/trade/futures', signedIn: true }],
  );
});

// #13124: the signed-in desk as a new tester opens it (signed in, no wallet in the browser, as perps-fit's openNewTester).
// Before it, the gate drew /trade/perps only as the seeded trader with the TEST wallet connected, so a change to what a
// new tester sees there (#13111: the phone stack's order around the account panel's next step) reached no picture.
test('the perp desk is drawn as a new tester too: signed in, with no wallet installed or connected, as its own room', () => {
  const node = 'http://127.0.0.1:1/demo-node';
  const desk = venueTargets(['/trade/futures'], node);
  const fresh = desk.find((t) => t.name === 'venue new-tester /trade/futures');
  assert.ok(fresh, `no new tester's desk among ${desk.map((t) => t.name).join(', ')}`);
  assert.deepEqual(fresh.venue, { signedIn: true, node: null, wallet: false });
  assert.equal(fresh.room, 'venue-new-tester-trade-futures');
  assert.equal(fresh.customer, true);
  assert.deepEqual(placeOf(fresh.name), { surface: 'customer', room: 'venue-new-tester-trade-futures' });
  // The seeded trader's desk stays as it was: the TEST wallet on the demo node, connected on landing.
  const trader = desk.find((t) => t.name === 'venue /trade/futures');
  assert.deepEqual(trader.venue, { signedIn: true, node, wallet: true });
  // A run narrowed to other rooms draws no desk.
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
