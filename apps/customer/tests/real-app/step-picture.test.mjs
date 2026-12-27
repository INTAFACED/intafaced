import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fromTop, pageText, takePicture } from './step-picture.mjs';
import { BROWSER_HOOK_TIMEOUT, BROWSER_TEST_TIMEOUT, launchTestBrowser } from './test-browser.mjs';

// The step picture's readying (journey.mjs stepPicture) on planted pages in a real Chromium: a page left scrolled down
// gets a whole-page picture with its bar at the top (J-agents-21 #11 read BROKEN for the bar drawn over the content), a
// focused skip link is hidden, a focused field is left unfocused, and an open menu keeps the state the step ends on. It needs a Chromium:
// Playwright's own, or the machine's Chrome; with neither it says so and skips.
let browser = null;
let why = '';
/** A page that only reads pictures, for every test. */
let reader = null;
const t0 = performance.now();
const lap = (what) => console.log(`TIMES ${what} ${Math.round(performance.now() - t0)}`);
beforeAll(async () => {
  lap('hook');
  await import('@playwright/test');
  lap('imported');
  ({ browser, why } = await launchTestBrowser());
  lap('launched');
  reader = await browser?.newPage();
  lap('reader');
}, BROWSER_HOOK_TIMEOUT);
afterAll(async () => {
  lap('tests over');
  await browser?.close();
  lap('closed');
});

const WINDOW = { viewport: { width: 400, height: 600 }, deviceScaleFactor: 1 };
const BAR = [255, 0, 0];
const PAGE = `
  <style>#skip{position:absolute;left:-9999px}#skip:focus{left:0;top:0;z-index:2;background:#00f;color:#00f}</style>
  <a href="#main" id="skip">Skip to content</a>
  <header style="position:sticky;top:0;height:40px;background:rgb(255,0,0)">bar</header>
  <main id="main" style="height:3000px;background:rgb(255,255,255)">
    <div style="height:1540px"></div><button id="open">Menu</button><input id="field" aria-label="Field"><select id="pick" aria-label="Pick"><option>a</option><option>b</option></select>
  </main>`;

/** Windows a test is done with. Opening one costs more than most tests here, so the next test loads its own page in it. */
const free = [];
async function pageOf(extra = '') {
  const used = free.pop();
  await used?.goto('about:blank'); // a new document: nothing of the test before it is scrolled, focused or listening
  const page = used ?? (await browser.newPage(WINDOW));
  await page.setContent(`<!doctype html><html lang="en"><body style="margin:0">${PAGE}${extra}</body></html>`);
  return { page, close: () => void free.push(page) };
}

/** The colours at these places of one step picture (takePicture), read by drawing the picture on a canvas in the reader. */
async function pixels(page, ...places) {
  const png = (await takePicture(page)).toString('base64');
  return reader.evaluate(
    async ([src, at]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${src}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const g = canvas.getContext('2d');
      g.drawImage(img, 0, 0);
      return at.map(([x, y]) => Array.from(g.getImageData(x, y, 1, 1).data.subarray(0, 3)));
    },
    [png, places],
  );
}

// Side by side: each test has a window of its own in the one browser, and most of its time is the page's own frames.
describe.concurrent('step picture from the top', { timeout: BROWSER_TEST_TIMEOUT }, () => {
  // A Linux GPU dropped and smeared labels even with the correct DOM. Check both drawing paths in the PNG.
  it('repeats readable text in the page and in the chart canvas', async (t) => {
    if (!browser) return t.skip(`no Chromium to drive: ${why}`);
    const page = await browser.newPage({ viewport: { width: 1024, height: 512 }, deviceScaleFactor: 1 });
    try {
      await page.setContent(
        '<body style="margin:0;background:black;color:white;font:24px/64px sans-serif"><canvas width="1024" height="256" style="display:block"></canvas>',
      );
      await page.evaluate(() => {
        const ctx = document.querySelector('canvas').getContext('2d');
        ctx.font = '24px sans-serif';
        ctx.fillStyle = 'white';
        const labels = 'Markets 0123456789   '.repeat(3);
        for (let row = 0; row < 4; row++) {
          ctx.fillText(labels, 8, row * 64 + 40);
          document.body.appendChild(document.createElement('div')).textContent = labels;
        }
      });
      const rows = await page.evaluate(
        async (src) => {
          const image = new Image();
          image.src = 'data:image/png;base64,' + src;
          await image.decode();
          const reader = document.createElement('canvas');
          reader.width = image.width;
          reader.height = image.height;
          const ctx = reader.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(image, 0, 0);
          // Compare each label with the first row drawn by the same renderer, independent of the installed font.
          const stripe = image.width * 64;
          const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
          return Array.from({ length: 8 }, (_, row) => {
            const reference = row < 4 ? 0 : 4;
            let ink = 0;
            let different = 0;
            for (let i = 0; i < stripe; i++) {
              const lit = pixels[4 * (row * stripe + i)] > 128;
              if (lit) ink++;
              const expected = pixels[4 * (reference * stripe + i)] > 128;
              if (lit !== expected) different++;
            }
            return { row, ink, different };
          });
        },
        (await takePicture(page)).toString('base64'),
      );
      for (const { row, ink, different } of rows) {
        const label = `${row < 4 ? 'chart' : 'page'} row ${row % 4}`;
        // A blank row or solid block can repeat perfectly. Expect sparse lettering with few changed pixels.
        expect(ink, label).toBeGreaterThan(1000);
        expect(ink, label).toBeLessThan(12000);
        expect(different, label).toBeLessThan(50);
      }
    } finally {
      await page.close();
    }
  });

  it('a page left scrolled down gets its bar at the top of the picture, not over the content', async (t) => {
    if (!browser) return t.skip(`no Chromium to drive: ${why}`);
    const { page, close } = await pageOf();
    await page.evaluate(() => window.scrollTo(0, 1500));
    // The fault, as the picture stood before: the bar drawn at the scroll height, over the content.
    expect(await pixels(page, [200, 1510])).toEqual([BAR]);
    expect(await fromTop(page)).toBe('scrolled');
    expect(await pixels(page, [200, 10], [200, 1510])).toEqual([BAR, [255, 255, 255]]);
    close();
  });

  it('a focused skip link is not drawn over the page', async (t) => {
    if (!browser) return t.skip(`no Chromium to drive: ${why}`);
    const { page, close } = await pageOf();
    await page.focus('#skip');
    expect(await pixels(page, [5, 5])).toEqual([[0, 0, 255]]);
    expect(await fromTop(page)).toBe('at top');
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
    expect(await pixels(page, [5, 5])).toEqual([BAR]);
    close();
  });

  it('an open menu keeps the page as the step left it: not scrolled, still focused', async (t) => {
    if (!browser) return t.skip(`no Chromium to drive: ${why}`);
    const { page, close } = await pageOf('<ul role="menu" style="position:absolute;top:1520px"><li role="menuitem">One</li></ul>');
    await page.evaluate(() => window.scrollTo(0, 1500));
    await page.focus('#open');
    expect(await fromTop(page)).toBe('kept: something open');
    expect(await page.evaluate(() => [window.scrollY, document.activeElement.id])).toEqual([1500, 'open']);
    close();
  });

  it('under an open modal dialog the page still goes to the top, and the dialog keeps its focus', async (t) => {
    if (!browser) return t.skip(`no Chromium to drive: ${why}`);
    const { page, close } = await pageOf(
      '<div role="dialog" aria-modal="true" style="position:fixed;top:100px;left:0;width:200px;height:100px;background:#0f0"><button id="in">OK</button></div>',
    );
    await page.evaluate(() => window.scrollTo(0, 1500));
    await page.focus('#in');
    expect(await fromTop(page)).toBe('scrolled, dialog kept open');
    expect(await page.evaluate(() => [window.scrollY, document.activeElement.id])).toEqual([0, 'in']);
    expect(await pixels(page, [300, 10])).toEqual([BAR]);
    close();
  });

  // Catches: a step picture that resizes the page under an open panel, so the next press finds it gone; only a real
  // Chromium passes the page through a 1 pixel window, so no type, lint or other test sees it.
  it('taking the picture never changes the width the page sees while a panel is open, so a panel shown on wide screens only stays', async (t) => {
    if (!browser) return t.skip(`no Chromium to drive: ${why}`);
    const { page, close } = await pageOf('<div role="dialog" id="panel" style="position:fixed;top:40px;right:0">Notifications</div>');
    // The app's shell draws its bell, and the bell's open panel, for one side of a width only.
    await page.evaluate(() => {
      matchMedia('(min-width: 300px)').addEventListener('change', () => document.getElementById('panel')?.remove());
    });
    const png = await takePicture(page);
    await page.evaluate(() => new Promise((frame) => requestAnimationFrame(() => requestAnimationFrame(frame))));
    expect(await page.locator('#panel').count()).toBe(1);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([400, 600]);
    close();
  });

  it('an open dialog that is not modal keeps the page as the step left it', async (t) => {
    if (!browser) return t.skip(`no Chromium to drive: ${why}`);
    const { page, close } = await pageOf('<div role="dialog" style="position:absolute;top:1520px">Note</div>');
    await page.evaluate(() => window.scrollTo(0, 1500));
    expect(await fromTop(page)).toBe('kept: something open');
    expect(await page.evaluate(() => window.scrollY)).toBe(1500);
    close();
  });

  it('a focused field is left unfocused while the page goes to the top, so the capture does not bring it back into view', async (t) => {
    if (!browser) return t.skip(`no Chromium to drive: ${why}`);
    const { page, close } = await pageOf();
    await page.evaluate(() => window.scrollTo(0, 1500));
    await page.focus('#field');
    expect(await fromTop(page)).toBe('scrolled');
    expect(await page.evaluate(() => [window.scrollY, document.activeElement === document.body])).toEqual([0, true]);
    close();
  });

  it('a picked list is left unfocused, so the whole-page picture is not scrolled back to it under the bar', async (t) => {
    if (!browser) return t.skip(`no Chromium to drive: ${why}`);
    const { page, close } = await pageOf();
    await page.evaluate(() => window.scrollTo(0, 1500));
    await page.selectOption('#pick', 'b');
    expect(await fromTop(page)).toBe('scrolled');
    expect(await page.evaluate(() => [window.scrollY, document.activeElement === document.body])).toEqual([0, true]);
    expect(await pixels(page, [200, 10], [200, 1510])).toEqual([BAR, [255, 255, 255]]);
    close();
  });

  it('a page left with a text field focused gets its bar at the top of the picture', async (t) => {
    if (!browser) return t.skip(`no Chromium to drive: ${why}`);
    const { page, close } = await pageOf();
    await page.evaluate(() => window.scrollTo(0, 1500));
    await page.focus('#field');
    expect(await fromTop(page)).toBe('scrolled');
    expect(await pixels(page, [200, 10], [200, 1510])).toEqual([BAR, [255, 255, 255]]);
    close();
  });

  it('a page that scrolls itself back after the scroll to the top is taken to the top again', async (t) => {
    if (!browser) return t.skip(`no Chromium to drive: ${why}`);
    const { page, close } = await pageOf();
    await page.evaluate(() => {
      window.scrollTo(0, 1500);
      // An effect that brings a section back into view once, a moment after the page reached the top.
      const back = () => {
        if (window.scrollY !== 0) return;
        window.removeEventListener('scroll', back);
        setTimeout(() => window.scrollTo(0, 1500), 50);
      };
      window.addEventListener('scroll', back);
    });
    expect(await fromTop(page)).toBe('scrolled again: the page scrolled itself back');
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await pixels(page, [200, 10], [200, 1510])).toEqual([BAR, [255, 255, 255]]);
    close();
  });

  it('a dropdown still fading in is drawn whole, not see-through with the page showing through its rows', async (t) => {
    if (!browser) return t.skip(`no Chromium to drive: ${why}`);
    // The top bar's dropdown fades in from opacity 0 (shell.css .tb-popover, tb-pop); J-home-ia-02 #1's picture caught it
    // part-way, its rows over the page's text (issue 11232, run 46084497896).
    const { page, close } = await pageOf(
      '<style>@keyframes pop{from{opacity:0}}</style><div role="group" aria-label="Trade" style="position:absolute;top:100px;left:0;width:200px;height:100px;background:rgb(0,0,0);animation:pop 600ms linear"></div>',
    );
    expect(await fromTop(page)).toBe('at top');
    expect(await pixels(page, [100, 150])).toEqual([[0, 0, 0]]);
    close();
  });

  it('a page that animates for ever (a loading shimmer) is still pictured, within the bound', async (t) => {
    if (!browser) return t.skip(`no Chromium to drive: ${why}`);
    const { page, close } = await pageOf(
      '<style>@keyframes shine{to{opacity:.2}}</style><div style="position:absolute;top:100px;width:50px;height:10px;background:#888;animation:shine 400ms infinite alternate"></div>',
    );
    expect(await fromTop(page)).toBe('at top');
    const started = Date.now();
    expect((await takePicture(page)).length).toBeGreaterThan(0);
    expect(Date.now() - started).toBeLessThan(5000);
    close();
  });

  it('a page held by a browser dialog is left as it stands after the bound, and readying never throws', async (t) => {
    if (!browser) return t.skip(`no Chromium to drive: ${why}`);
    const { page } = await pageOf();
    page.on('dialog', () => {}); // a listener that leaves the dialog open, as a test that waits on one does
    await page.evaluate(() => window.scrollTo(0, 1500));
    void page.evaluate(() => alert('held')).catch(() => {});
    expect(await fromTop(page, 300)).toBe('not readied');
    await page.close(); // never handed on: its dialog still stands
    expect(await fromTop(page)).toBe('not readied');
  });

  // Catches: a typed password or a link's token kept in a public run's files, after a Playwright update writes a field's
  // value another way or the hiding is edited. Types and lint see only a string, and the picture's tests see only dots.
  it('step text: reads the page, and hides what a password field holds and the one-time part of a link', async (t) => {
    if (!browser) return t.skip(`no Chromium to drive: ${why}`);
    const { page, close } = await pageOf(`
      <input type="password" aria-label="Password" value="Plain-pass-1">
      <input type="password" aria-label="Again" placeholder="Again" value='quo"ted:  2'>
      <a href="/reset?token=abc123&lang=en">Reset</a>`);
    const text = await pageText(page);
    expect(text).toMatch(/^url: about:blank\nviewport: 400x600\ntitle: \n\n/);
    expect(text).toContain('- button "Menu"');
    expect(text).toContain('- textbox "Password": (hidden)');
    expect(text).toContain('/reset?token=(hidden)&lang=en');
    expect(text).not.toMatch(/Plain-pass|quo|ted:|abc123/);
    close();
  });
});
