import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

test('desk at 1710x985: the ladder panel takes the Summit book measures, from its top row to its keys', async ({ page }) => {
  await page.setViewportSize({ width: 1710, height: 985 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/futures?layout=trade');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  await page.getByTestId('perps-panel-add').click();
  await page.getByTestId('perps-gallery-depth').click();
  await page.keyboard.press('Escape');
  const panel = page.getByTestId('perps-depth');
  await expect(panel.getByTestId('perps-book-row').first()).toBeVisible();
  await expect(panel.getByTestId('perps-book-last')).toBeVisible();
  await expect(panel.getByTestId('perps-book-orders')).toBeVisible();

  if (process.env.PERPS_FIT_SHOTS) await panel.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/ladder-1710.png` });

  const m = await panel.evaluate((root) => {
    const q = (id) => root.querySelector(`[data-testid="${id}"]`);
    const box = (el) => el.getBoundingClientRect();
    const css = (el) => getComputedStyle(el);
    const body = root.querySelector(':scope > .pd-panel-body');
    const book = q('perps-book-alone');
    const inset = (el) => [box(el).left - box(book).left, box(book).right - box(el).right];
    const high = (el) => Math.round(box(el).height);
    const probe = (value) => {
      const el = document.createElement('span');
      el.style.color = value;
      book.append(el);
      const colour = css(el).color;
      el.remove();
      return colour;
    };
    const row = q('perps-book-row');
    const size = q('perps-book-size');
    const [less, more] = size.querySelectorAll('button');
    const keys = ['perps-book-long', 'perps-book-short', 'perps-book-flatten'].map(q);
    const best = root.querySelector('[data-testid="perps-book-row"][data-best]');
    const middle = q('perps-book-middle').closest('tr') ?? q('perps-book-middle').parentElement;
    return {
      bodyInset: [parseFloat(css(body).paddingLeft), parseFloat(css(body).paddingRight)],
      tableInset: inset(root.querySelector('.dp-table')),
      bar: high(root.querySelector('.dp-bar')),
      position: high(q('perps-book-orders')),
      headings: high(root.querySelector('.dp-table thead tr')),
      row: high(row),
      middle: high(middle),
      said: high(q('perps-book-said')),
      type: { row: css(row).fontSize, heading: css(root.querySelector('.dp-table thead th')).fontSize, family: css(row).fontFamily },
      last: [css(q('perps-book-last')).fontSize, css(q('perps-book-last')).fontWeight],
      bestWeight: css(best.querySelector('td')).fontWeight,
      ends: css(q('perps-book-amount').closest('td')).textAlign,
      keys: [size, ...keys].map((el) => ({ left: box(el).left, right: box(el).right, top: box(el).top, bottom: box(el).bottom })),
      steppers: [less, more].map((el) => [Math.round(box(el).width), Math.round(box(el).height)]),
      sides: keys.slice(0, 2).map((el) => ({ bg: css(el).backgroundColor, colour: css(el).color, weight: css(el).fontWeight })),
      tints: ['bid', 'ask'].map((side) => ({
        bg: probe(`color-mix(in srgb, var(--ds-summit-${side}) 10%, transparent)`),
        colour: probe(`var(--ds-summit-${side})`),
        weight: '560',
      })),
      track: [css(size).backgroundColor, probe('var(--ds-summit-field)')],
    };
  });
  const at = JSON.stringify(m);
  expect(m.bodyInset, at).toEqual([0, 0]);
  for (const one of m.tableInset) expect(one, at).toBeCloseTo(10, 0);
  expect([m.bar, m.position, m.headings, m.row, m.middle, m.said], at).toEqual([28, 22, 22, 24, 32, 24]);
  expect([m.type.row, m.type.heading], at).toEqual(['12px', '11px']);
  expect(m.type.family, at).toMatch(/^"?Inter Desk/);
  expect(m.last, at).toEqual(['13px', '650']);
  expect(m.bestWeight, at).toBe('650');
  expect(m.ends, at).toBe('end');

  const [size, long, short, flatten] = m.keys;
  for (const key of m.keys) expect(key.bottom - key.top, at).toBeCloseTo(28, 0);
  expect(new Set(m.keys.map((key) => Math.round(key.top))).size, `the size and its keys on one line: ${at}`).toBe(1);
  expect(size.left - long.right, at).toBeCloseTo(4, 0);
  expect(short.left - size.right, at).toBeCloseTo(4, 0);
  expect(flatten.left - short.right, at).toBeCloseTo(4, 0);
  expect(short.right - short.left, at).toBeCloseTo(long.right - long.left, 0);
  expect(m.steppers, at).toEqual([
    [26, 28],
    [26, 28],
  ]);
  expect(m.sides, at).toEqual(m.tints);
  expect(m.track[0], at).toBe(m.track[1]);
});
