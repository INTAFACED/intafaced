import { inflateSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

/** The colour of one pixel of the page at (x, y), read from a 1x1 screenshot: [r, g, b]. */
async function pixelAt(page, x, y) {
  const png = await page.screenshot({
    clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 },
    animations: 'disabled',
    caret: 'hide',
  });
  const chunks = [];
  for (let at = 8; at < png.length;) {
    const size = png.readUInt32BE(at);
    if (png.toString('ascii', at + 4, at + 8) === 'IDAT') chunks.push(png.subarray(at + 8, at + 8 + size));
    at += size + 12;
  }
  // One row of one pixel: a filter byte, then the pixel, which no filter changes when nothing lies before or above it.
  const row = inflateSync(Buffer.concat(chunks));
  return [row[1], row[2], row[3]];
}

/** The text-1 colour of the desk, as [r, g, b] 0-255. */
async function textOne(page) {
  return page.locator('.pd').evaluate((desk) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--lit-text-1)';
    desk.append(probe);
    const canvas = document.createElement('canvas').getContext('2d');
    canvas.fillStyle = getComputedStyle(probe).color;
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b] = canvas.getImageData(0, 0, 1, 1).data;
    probe.remove();
    return [r, g, b];
  });
}

/** `over` laid on `under` at `share` (0-1), as the browser blends a see-through layer. */
const laid = (under, over, share) => under.map((c, i) => c + (over[i] - c) * share);

/** WCAG contrast of two [r, g, b] colours. */
function contrast(a, b) {
  const lum = (rgb) =>
    rgb
      .map((c) => c / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The [r, g, b] of a computed CSS colour. */
const rgbOf = (locator) =>
  locator.evaluate((el) => {
    const canvas = document.createElement('canvas').getContext('2d');
    canvas.fillStyle = getComputedStyle(el).color;
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b] = canvas.getImageData(0, 0, 1, 1).data;
    return [r, g, b];
  });

const near = (got, want, what) =>
  expect(
    got.every((c, i) => Math.abs(c - want[i]) <= 2),
    `${what}: got rgb(${got}), want rgb(${want.map(Math.round)})`,
  ).toBe(true);

/**
 * One control's reaction, read off the screen: at rest, under the pointer and held down, at a point of its own ground
 * clear of its words and icon. Returns the three pixels, and the control's text colour in each state.
 */
async function reactionOf(page, control, spot) {
  const box = await control.boundingBox();
  const [x, y] = spot(box);
  await page.mouse.move(2, 2);
  const rest = { ground: await pixelAt(page, x, y), text: await rgbOf(control) };
  await control.hover();
  const over = { ground: await pixelAt(page, x, y), text: await rgbOf(control) };
  await page.mouse.down();
  const pressed = { ground: await pixelAt(page, x, y), text: await rgbOf(control) };
  // Let go away from it, so the press does nothing.
  await page.mouse.move(2, 2);
  await page.mouse.up();
  return { rest, over, pressed };
}

// The redesign's one reaction: under the pointer a layer of text 1 at 10% goes over a control, pressed 15%, at
// once; its words and icons keep their colour and keep their contrast. A ticked box, a solid text-1 fill, thins to 68%
// and 56% of text 1 instead.
test('desk at 1440x900: a top-bar icon, a positions row, a menu item and a ticked box take the overlay under the pointer and a press', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/futures');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const text1 = await textOne(page);
  const reacts = ({ rest, over, pressed }, what) => {
    near(over.ground, laid(rest.ground, text1, 0.1), `${what} under the pointer`);
    near(pressed.ground, laid(rest.ground, text1, 0.15), `${what} pressed`);
    expect(over.text, `${what}: its words keep their colour under the pointer`).toEqual(rest.text);
    expect(pressed.text, `${what}: its words keep their colour pressed`).toEqual(rest.text);
  };

  // A top-bar icon: the icon's own ground, beside the icon.
  const icon = page.getByRole('button', { name: 'Full screen' });
  reacts(await reactionOf(page, icon, (b) => [b.x + 3, b.y + b.height / 2]), 'Full screen');

  // A positions row: its first cell's ground, before its words; the words hold 4.5:1 on it pressed.
  const row = page.getByTestId('perps-blotter').getByRole('row').filter({ hasText: 'BTC-PERP' }).first();
  const cell = row.locator('td').first();
  const rowSeen = await reactionOf(page, cell, (b) => [b.x + 2, b.y + 2]);
  reacts(rowSeen, 'BTC-PERP position row');
  expect(contrast(rowSeen.pressed.text, rowSeen.pressed.ground)).toBeGreaterThanOrEqual(4.5);

  // A menu item: the watchlist menu's first choice.
  await page.getByTestId('perps-markets').getByTestId('perps-watchlist-switch').click();
  const item = page.getByRole('menuitemradio').first();
  await expect(item).toBeVisible();
  const itemSeen = await reactionOf(page, item, (b) => [b.x + 4, b.y + b.height - 4]);
  reacts(itemSeen, 'watchlist menu item');
  expect(contrast(itemSeen.pressed.text, itemSeen.pressed.ground)).toBeGreaterThanOrEqual(4.5);
  await page.keyboard.press('Escape');

  // A ticked box: the order ticket's Reduce-only, its fill read beside the tick against the ticket's ground beside it.
  const tick = page.getByTestId('perps-ticket').getByRole('checkbox', { name: 'Reduce-only' });
  await tick.check();
  const tb = await tick.boundingBox();
  await page.mouse.move(2, 2);
  const ground = await pixelAt(page, tb.x - 3, tb.y + tb.height / 2);
  const boxSeen = await reactionOf(page, tick, (b) => [b.x + 2, b.y + b.height / 2]);
  near(boxSeen.rest.ground, text1, 'ticked box at rest');
  near(boxSeen.over.ground, laid(ground, text1, 0.68), 'ticked box under the pointer');
  near(boxSeen.pressed.ground, laid(ground, text1, 0.56), 'ticked box pressed');
  await expect(tick).toBeChecked();
});
