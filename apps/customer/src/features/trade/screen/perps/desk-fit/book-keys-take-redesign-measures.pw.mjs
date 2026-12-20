import { expect, test } from '@playwright/test';
import { deskRoles, openOwnDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

test('desk at 1710x985: the book’s Long, Short, size keys, size field and zoom keys take the desk’s sizes, and answer a press', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openOwnDesk(page, 1710, 985);
  const roles = await deskRoles(page);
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
    expect([key.size, key.weight], at).toEqual([roles.body, roles.key]);
    expect(key.room, `the words keep room each side: ${at}`).toBeGreaterThanOrEqual(4);
    expect(key.fades, at).toBe(false);
  }
  for (const key of m.steps) {
    expect(key.height, at).toBeCloseTo(roles.control, 0);
    expect(key.fades, at).toBe(false);
  }
  expect(m.field.width, at).toBeGreaterThanOrEqual(40);
  expect(m.field.height, at).toBeLessThanOrEqual(roles.control + 0.5);
  for (const key of m.zoom) {
    expect(key.height, at).toBeLessThanOrEqual(roles.control + 0.5);
    expect(key.fades, at).toBe(false);
  }

  for (const id of ['perps-book-zoom-out', 'perps-book-zoom-in']) {
    const key = book.getByTestId(id);
    await expect(key).toBeEnabled();
    const fill = () => key.evaluate((el) => `${getComputedStyle(el).backgroundColor}|${getComputedStyle(el).backgroundImage}`);
    const rest = await fill();
    await key.hover();
    expect(await fill(), id).not.toBe(rest);
    await page.mouse.down();
    expect(await fill(), id).not.toBe(rest);
    await page.mouse.move(1, 1);
    await page.mouse.up();
    await expect(book.getByTestId('perps-book-row')).toHaveCount(10);
  }
});
