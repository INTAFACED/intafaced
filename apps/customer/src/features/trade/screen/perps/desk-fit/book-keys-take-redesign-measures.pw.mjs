import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

test('desk at 1710x985: the book’s Long, Short, size keys, size field and zoom keys take the redesign’s measures', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openDesk(page, 1710, 985);
  await page.getByTestId('venue-book-tape-toggle').click();
  const book = page.getByTestId('venue-book-tape');
  await expect.soft(book.getByTestId('perps-book-row').first()).toBeVisible();

  const m = await book.evaluate((root) => {
    const q = (sel) => root.querySelector(sel);
    const read = (el) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const fades = s.transitionDuration.split(',').some((d) => Number.parseFloat(d) > 0);
      return { width: r.width, height: r.height, size: s.fontSize, weight: s.fontWeight, pad: [s.paddingLeft, s.paddingRight], fades };
    };
    const room = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return (el.getBoundingClientRect().width - range.getBoundingClientRect().width) / 2;
    };
    const [less, more] = q('[data-testid="perps-book-size"]').querySelectorAll('button');
    const sides = ['perps-book-long', 'perps-book-short'].map((id) => q(`[data-testid="${id}"]`));
    return {
      sides: sides.map((el) => ({ ...read(el), room: room(el) })),
      steps: [less, more].map(read),
      field: read(q('[data-testid="perps-book-size"] input')),
      zoom: ['perps-book-zoom-out', 'perps-book-zoom-in'].map((id) => read(q(`[data-testid="${id}"]`))),
    };
  });
  const at = JSON.stringify(m);
  for (const key of m.sides) {
    expect.soft([key.size, key.weight], at).toEqual(['13px', '700']);
    expect.soft(key.pad, at).toEqual(['12px', '12px']);
    expect.soft(key.room, `the words keep room each side: ${at}`).toBeGreaterThanOrEqual(4);
    expect.soft(key.fades, at).toBe(false);
  }
  for (const key of m.steps) {
    expect.soft(key.height, at).toBeCloseTo(24, 0);
    expect.soft(key.fades, at).toBe(false);
  }
  expect.soft(m.field.width, at).toBeCloseTo(68, 0);
  expect.soft(m.field.height, at).toBeCloseTo(32, 0);
  expect.soft(
    m.zoom.map((key) => Math.round(key.width)),
    at,
  ).toEqual([28, 27]);
  for (const key of m.zoom) {
    expect.soft(key.height, at).toBeCloseTo(28, 0);
    expect.soft(key.fades, at).toBe(false);
  }

  for (const id of ['perps-book-zoom-out', 'perps-book-zoom-in']) {
    const key = book.getByTestId(id);
    await expect.soft(key).toBeEnabled();
    const fill = () => key.evaluate((el) => `${getComputedStyle(el).backgroundColor}|${getComputedStyle(el).backgroundImage}`);
    const rest = await fill();
    await key.hover();
    expect.soft(await fill(), id).not.toBe(rest);
    await page.mouse.down();
    expect.soft(await fill(), id).not.toBe(rest);
    await page.mouse.move(1, 1);
    await page.mouse.up();
    await expect.soft(book.getByTestId('perps-book-row')).toHaveCount(10);
  }
});

// Catches: the book inside a chart inherited the old solid button colours even though the standalone ladder and prices had changed.
test('the chart book keeps Obsidian actions distinct from candle colours, including hover and keyboard focus', async ({ page }) => {
  await openDesk(page, 1710, 985);
  await page.getByTestId('venue-book-tape-toggle').click();
  const book = page.getByTestId('venue-book-tape');
  await expect.soft(book.getByTestId('perps-book-long-limit')).toBeEnabled();
  const palette = await book.evaluate((el) => {
    const probe = document.createElement('span');
    el.append(probe);
    const read = (value) => {
      probe.style.color = value;
      return getComputedStyle(probe).color;
    };
    const pair = (side) => ({
      ink: read(`var(--ds-summit-${side})`),
      tint: read(`color-mix(in srgb, var(--ds-summit-${side}) 9%, transparent)`),
    });
    const colours = { bid: pair('bid'), ask: pair('ask'), on: read('var(--lit-on-market)') };
    probe.remove();
    return colours;
  });
  for (const name of ['long', 'short', 'long-limit']) {
    const key = book.getByTestId('perps-book-' + name);
    const { ink, tint } = name === 'short' ? palette.ask : palette.bid;
    await expect.soft(key).toHaveCSS('color', ink);
    await expect.soft(key).toHaveCSS('background-color', tint);
    await key.hover();
    await expect.soft(key).toHaveCSS('background-color', ink);
    await expect.soft(key).toHaveCSS('color', palette.on);
    await page.mouse.move(1, 1);
  }
  await book.getByTestId('perps-book-short').focus();
  await page.keyboard.press('Tab');
  const limit = book.getByTestId('perps-book-long-limit');
  await expect.soft(limit).toBeFocused();
  await expect.soft(limit).toHaveCSS('background-color', palette.bid.ink);
  await expect.soft(limit).toHaveCSS('color', palette.on);
});
