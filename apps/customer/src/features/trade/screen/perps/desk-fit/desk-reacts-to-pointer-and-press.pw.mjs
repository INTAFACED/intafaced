import { inflateSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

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
  const row = inflateSync(Buffer.concat(chunks));
  return [row[1], row[2], row[3]];
}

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

const laid = (under, over, share) => under.map((c, i) => c + (over[i] - c) * share);

function contrast(a, b) {
  const lum = (rgb) =>
    rgb
      .map((c) => c / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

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

async function reactionOf(page, control, spot) {
  const box = await control.boundingBox();
  const [x, y] = spot(box);
  await page.mouse.move(2, 2);
  const rest = { ground: await pixelAt(page, x, y), text: await rgbOf(control) };
  await control.hover();
  const over = { ground: await pixelAt(page, x, y), text: await rgbOf(control) };
  await page.mouse.down();
  const pressed = { ground: await pixelAt(page, x, y), text: await rgbOf(control) };
  await page.mouse.move(2, 2);
  await page.mouse.up();
  return { rest, over, pressed };
}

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

  const icon = page.getByRole('button', { name: 'Full screen' });
  reacts(await reactionOf(page, icon, (b) => [b.x + 3, b.y + b.height / 2]), 'Full screen');

  const row = page.getByTestId('venue-positions').locator('tr[data-symbol="ETH-PERP"]').first();
  const cell = row.locator('td').first();
  const rowSeen = await reactionOf(page, cell, (b) => [b.x + 2, b.y + 2]);
  expect(rowSeen.over.ground, 'a position that is not picked answers the pointer').not.toEqual(rowSeen.rest.ground);
  expect(rowSeen.over.text, 'its words keep their colour under the pointer').toEqual(rowSeen.rest.text);
  for (const { text, ground } of [rowSeen.over, rowSeen.pressed]) expect(contrast(text, ground)).toBeGreaterThanOrEqual(4.5);

  await page.getByTestId('perps-markets').getByTestId('perps-watchlist-switch').click();
  const item = page.getByRole('menuitemradio').first();
  await expect(item).toBeVisible();
  const itemSeen = await reactionOf(page, item, (b) => [b.x + 4, b.y + b.height - 4]);
  reacts(itemSeen, 'watchlist menu item');
  expect(contrast(itemSeen.pressed.text, itemSeen.pressed.ground)).toBeGreaterThanOrEqual(4.5);
  await page.keyboard.press('Escape');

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
