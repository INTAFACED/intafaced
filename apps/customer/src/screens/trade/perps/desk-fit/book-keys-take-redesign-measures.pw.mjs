import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

// The book's keys as the redesign's own code draws them (issue 13770), read at the reference's window: Long and Short
// with their words 13px bold, 12 in from each side; the size's − and + 24 tall; the size field 68 wide and 32 tall; the
// zoom keys 34px boxes, the second 33 wide on the first's edge (issue 14333); none of them fades (the desk reacts at
// once); both zoom keys are live at open and each takes a fill under the pointer and while pressed.
test('desk at 1710x985: the book’s Long, Short, size keys, size field and zoom keys take the redesign’s measures', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openDesk(page, 1710, 985);
  const book = page.getByTestId('venue-book-tape');
  await expect(book.getByTestId('perps-book-row').first()).toBeVisible();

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
    expect([key.size, key.weight], at).toEqual(['13px', '700']);
    expect(key.pad, at).toEqual(['12px', '12px']);
    expect(key.room, `the words keep room each side: ${at}`).toBeGreaterThanOrEqual(4);
    expect(key.fades, at).toBe(false);
  }
  for (const key of m.steps) {
    expect(key.height, at).toBeCloseTo(24, 0);
    expect(key.fades, at).toBe(false);
  }
  expect(m.field.width, at).toBeCloseTo(68, 0);
  expect(m.field.height, at).toBeCloseTo(32, 0);
  // Zoom out 34 wide, zoom in 33: it stands on zoom out's edge, as the reference's does (issue 14333).
  expect(
    m.zoom.map((key) => Math.round(key.width)),
    at,
  ).toEqual([34, 33]);
  for (const key of m.zoom) {
    expect(key.height, at).toBeCloseTo(34, 0);
    expect(key.fades, at).toBe(false);
  }

  // The book opens one step in, so both zoom keys are live: each takes the desk's fill layer
  // under the pointer and while pressed, as the reference's do.
  for (const id of ['perps-book-zoom-out', 'perps-book-zoom-in']) {
    const key = book.getByTestId(id);
    await expect(key).toBeEnabled();
    const fill = () => key.evaluate((el) => `${getComputedStyle(el).backgroundColor}|${getComputedStyle(el).backgroundImage}`);
    const rest = await fill();
    await key.hover();
    expect(await fill(), id).not.toBe(rest);
    await page.mouse.down();
    expect(await fill(), id).not.toBe(rest);
    // Let go off the key, so no press lands and the book stays at the step it opened at: five levels a side.
    await page.mouse.move(1, 1);
    await page.mouse.up();
    await expect(book.getByTestId('perps-book-row')).toHaveCount(10);
  }
});
