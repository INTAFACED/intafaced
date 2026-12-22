import { expect, test } from '@playwright/test';
import { host } from '../testing/chart-settings.test-util.mjs';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const FACE = /desk-inter/;
const facesAsked = (page) => {
  const asked = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'font') asked.push(new URL(request.url()).pathname.split('/').at(-1));
  });
  return asked;
};

const widths = (page) =>
  page.getByTestId('perps-bar').evaluate((bar) => {
    const family = getComputedStyle(bar).fontFamily;
    const pen = document.createElement('canvas').getContext('2d');
    pen.font = `500 12px ${family}`;
    const word = bar.appendChild(document.createElement('span'));
    word.style.cssText = 'position:absolute;white-space:pre;letter-spacing:0;font-weight:500;font-size:12px';
    const seen = ['58,847.0', '111,111', '888,888'].map((text) => {
      word.textContent = text;
      return { text, page: word.getBoundingClientRect().width, canvas: pen.measureText(text).width };
    });
    word.remove();
    return { family, seen };
  });

const FONT_ENGINE_ROUNDS_PX = 1.5;

// Catches: a chart whose figures differ from the page's, or figures of uneven width, because a canvas cannot turn a font's features on; both draw without an error.
test('desk at 1440: the page and the chart draw the same even figures, in Inter', async ({ page }) => {
  const asked = facesAsked(page);
  await openDesk(page, 1440, 900);
  await expect(host(page).locator('canvas').first()).toBeAttached({ timeout: 60_000 });
  const { family, seen } = await widths(page);
  expect(family).toMatch(/^"?Inter Desk/);
  const [price, ones, eights] = seen;
  expect(Math.abs(price.page - 53.09), JSON.stringify(seen)).toBeLessThan(FONT_ENGINE_ROUNDS_PX);
  expect(ones.page).toBeCloseTo(eights.page, 1);
  for (const { text, page: onPage, canvas } of seen) expect(Math.abs(canvas - onPage), text).toBeLessThan(FONT_ENGINE_ROUNDS_PX);
  expect(asked.filter((file) => FACE.test(file))).toHaveLength(1);
  expect(
    asked.filter((file) => /manrope-latin/.test(file)),
    'the phone’s face is not drawn first, so no letter changes shape',
  ).toEqual([]);
  const elsewhere = await page.evaluate(() =>
    [...document.querySelectorAll('.pd *, [data-testid="perps-bar"] *')]
      .filter((el) => el.checkVisibility() && [...el.childNodes].some((one) => one.nodeType === 3 && one.data.trim()))
      .map((el) => `${getComputedStyle(el).fontFamily.split(',')[0]} ${el.className}: ${el.textContent.trim().slice(0, 40)}`)
      .filter((one) => !/^"?Inter Desk/.test(one)),
  );
  expect(elsewhere, 'every word on the desk is in its face').toEqual([]);
});

// Catches: the desk's face growing the phone's or the app's own download; a font loads for whatever page names it.
for (const [name, width, height, path] of [
  ['the phone desk', 390, 844, '/trade/futures'],
  ['Home', 1440, 900, '/home'],
])
  test(`${name} never asks for the desk's face`, async ({ page }) => {
    const asked = facesAsked(page);
    if (width < 1024) {
      await openDesk(page, width, height, async () => {}, path);
      await expect(page.getByTestId('perps-phone-tabs')).toBeVisible({ timeout: 60_000 });
      expect(await page.getByTestId('perps-phone-tabs').evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/^"?Manrope/);
    } else {
      await openDesk(page, width, height, async () => {}, path);
      await expect(page.locator('main')).toBeVisible({ timeout: 60_000 });
    }
    await page.evaluate(() => document.fonts.ready);
    expect(asked.filter((file) => FACE.test(file))).toEqual([]);
  });
