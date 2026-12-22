import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

test('desk at 1710x985: the chart book’s Long, Short, Flatten, size keys and size field take the Summit measures', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openDesk(page, 1710, 985);
  await page.getByTestId('venue-book-tape-toggle').click();
  const book = page.getByTestId('venue-book-tape');
  await expect(book.getByTestId('perps-book-row').first()).toBeVisible();

  const m = await book.evaluate((root) => {
    const q = (sel) => root.querySelector(sel);
    const read = (el) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el);
      return {
        width: r.width,
        height: r.height,
        size: s.fontSize,
        weight: s.fontWeight,
        corner: s.borderTopLeftRadius,
        room: (r.width - range.getBoundingClientRect().width) / 2,
        fades: s.transitionDuration.split(',').some((d) => Number.parseFloat(d) > 0),
      };
    };
    const [less, more] = q('[data-testid="perps-book-size"]').querySelectorAll('button');
    return {
      sides: ['perps-book-long', 'perps-book-short', 'perps-book-flatten'].map((id) => read(q(`[data-testid="${id}"]`))),
      steps: [less, more].map(read),
      track: read(q('[data-testid="perps-book-size"]')),
      field: read(q('[data-testid="perps-book-size"] input')),
    };
  });
  const at = JSON.stringify(m);
  for (const key of m.sides) {
    expect([key.height, key.size, key.weight, key.corner], at).toEqual([28, '12px', '560', '4px']);
    expect(key.room, `the words keep room each side: ${at}`).toBeGreaterThanOrEqual(4);
    expect(key.fades, at).toBe(false);
  }
  for (const key of m.steps) {
    expect([key.width, key.height], at).toEqual([26, 28]);
    expect(key.fades, at).toBe(false);
  }
  expect(m.track.height, at).toBeCloseTo(28, 0);
  expect(m.field.height, at).toBeGreaterThanOrEqual(24);
  expect(m.field.size, at).toBe('12px');

  const menu = book.getByTestId('perps-book-group');
  await expect(menu).toBeEnabled();
  const fill = () => menu.evaluate((el) => `${getComputedStyle(el).backgroundColor}|${getComputedStyle(el).backgroundImage}`);
  const rest = await fill();
  await menu.hover();
  expect(await fill(), 'the tick size reacts under the pointer').not.toBe(rest);
});

// Catches: the book inside a chart inherited the old solid button colours even though the standalone ladder and prices had changed.
test('the chart book keeps Obsidian actions distinct from candle colours, including hover and keyboard focus', async ({ page }) => {
  await openDesk(page, 1710, 985);
  await page.getByTestId('venue-book-tape-toggle').click();
  const book = page.getByTestId('venue-book-tape');
  await expect(book.getByTestId('perps-book-long-limit')).toBeEnabled();
  const palette = await book.evaluate((el) => {
    const probe = document.createElement('span');
    el.append(probe);
    const read = (value) => {
      probe.style.color = value;
      return getComputedStyle(probe).color;
    };
    const pair = (side) => ({
      ink: read(`var(--ds-summit-${side})`),
      tint: read(`color-mix(in srgb, var(--ds-summit-${side}) 10%, transparent)`),
    });
    const colours = { bid: pair('bid'), ask: pair('ask'), on: read('var(--lit-on-market)') };
    probe.remove();
    return colours;
  });
  for (const name of ['long', 'short', 'long-limit']) {
    const key = book.getByTestId('perps-book-' + name);
    const { ink, tint } = name === 'short' ? palette.ask : palette.bid;
    await expect(key).toHaveCSS('color', ink);
    await expect(key).toHaveCSS('background-color', tint);
    await key.hover();
    await expect(key).toHaveCSS('background-color', ink);
    await expect(key).toHaveCSS('color', palette.on);
    await page.mouse.move(1, 1);
  }
  await book.getByTestId('perps-book-short').focus();
  await page.keyboard.press('Tab');
  await expect(book.getByTestId('perps-book-flatten')).toBeFocused();
  await page.keyboard.press('Tab');
  const limit = book.getByTestId('perps-book-long-limit');
  await expect(limit).toBeFocused();
  await expect(limit).toHaveCSS('background-color', palette.bid.ink);
  await expect(limit).toHaveCSS('color', palette.on);
});
