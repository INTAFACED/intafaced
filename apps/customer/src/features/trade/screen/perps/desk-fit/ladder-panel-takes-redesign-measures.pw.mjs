import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

test('desk at 1710x985: the ladder panel takes the redesign ladder picture measures', async ({ page }) => {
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
  await expect.soft(panel.getByTestId('perps-book-row').first()).toBeVisible();
  await expect.soft(panel.getByTestId('perps-book-last')).toBeVisible();
  await expect.soft(panel.getByTestId('perps-book-orders')).toBeVisible();

  if (process.env.PERPS_FIT_SHOTS) await panel.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/ladder-1710.png` });

  const m = await panel.evaluate((root) => {
    const q = (id) => root.querySelector(`[data-testid="${id}"]`);
    const box = (el) => el.getBoundingClientRect();
    const css = (el) => getComputedStyle(el);
    const head = root.querySelector(':scope > .pd-panel-head');
    const body = root.querySelector(':scope > .pd-panel-body');
    const pnl = q('perps-book-pnl');
    const openRow = q('perps-book-open-pnl').parentElement;
    const orders = q('perps-book-orders');
    const hide = q('perps-book-hide-pnl');
    const ordersLines = [...orders.children].map((el) => box(el).top);
    const sides = q('perps-book-sides');
    const long = q('perps-book-long');
    const short = q('perps-book-short');
    const limit = q('perps-book-long-limit');
    const size = q('perps-book-size');
    const [less, more] = size.querySelectorAll('button');
    const input = size.querySelector('input');
    const probe = (value) => {
      const el = document.createElement('span');
      el.style.color = value;
      sides.append(el);
      const colour = css(el).color;
      el.remove();
      return colour;
    };
    const row = q('perps-book-row');
    const price = row.querySelector('[data-testid="perps-book-price"]');
    const pill = root.querySelector('.lt-book-last-price');
    const [zoomOut, zoomIn] = [q('perps-book-zoom-out'), q('perps-book-zoom-in')];
    const ruleBelow = box(sides).bottom - parseFloat(css(sides).borderBottomWidth);
    return {
      bodyInset: [parseFloat(css(body).paddingLeft), parseFloat(css(body).paddingRight)],
      pnlFromRule: box(pnl).top - box(head).bottom,
      pnlType: [parseFloat(css(pnl).fontSize), parseFloat(css(pnl).lineHeight)],
      figureBeforeName: box(openRow.querySelector('dd')).right <= box(openRow.querySelector('dt')).left,
      hideAtEnd: Math.abs(box(hide).right - (box(body).right - parseFloat(css(body).paddingRight))),
      ordersBeforeHide: box(hide).left - box(orders).right,
      hideTop: box(hide).top - box(pnl).top,
      ordersBesideFigures: box(orders).top < box(pnl.querySelector('dl')).bottom && box(orders).left > box(openRow).left,
      ordersLines,
      position: !/No position|Position didn’t load/.test(orders.textContent),
      keys: [long, size, short].map((el) => ({
        left: box(el).left,
        right: box(el).right,
        top: box(el).top,
        bottom: box(el).bottom,
        width: box(el).width,
        height: box(el).height,
      })),
      sideKeys: [long, short].map((el) => ({ weight: css(el).fontWeight, bg: css(el).backgroundColor, colour: css(el).color })),
      upText: probe('var(--ds-summit-bid)'),
      downText: probe('var(--ds-summit-ask)'),
      tints: ['bid', 'ask'].map((side) => probe(`color-mix(in srgb, var(--ds-summit-${side}) 9%, transparent)`)),
      trackBg: probe('var(--lit-solid-bg-raised)'),
      track: { bg: css(size).backgroundColor, height: box(size).height },
      steppers: [less, more].map((el) => [box(el).width, box(el).height]),
      input: { size: parseFloat(css(input).fontSize), align: css(input).textAlign },
      limit: { left: box(limit).left, right: box(limit).right, top: box(limit).top, height: box(limit).height },
      rule: { width: css(sides).borderBottomWidth, gap: ruleBelow - box(limit).bottom },
      rowHeight: box(row).height,
      price: { size: parseFloat(css(price).fontSize), family: css(price).fontFamily, align: css(price).textAlign },
      pill: { height: box(pill).height, weight: css(pill).fontWeight, pad: parseFloat(css(pill).paddingLeft) },
      zoom: [zoomOut, zoomIn].map((el) => ({
        left: box(el).left,
        right: box(el).right,
        width: box(el).width,
        height: box(el).height,
        border: css(el).borderTopWidth,
      })),
    };
  });
  const at = JSON.stringify(m);
  for (const inset of m.bodyInset) expect.soft(inset, at).toBeCloseTo(10, 1);
  expect.soft(m.pnlFromRule, at).toBeCloseTo(4, 0);
  expect.soft(m.pnlType[0], at).toBeCloseTo(11, 1);
  expect.soft(m.pnlType[1], at).toBeCloseTo(16, 1);
  expect.soft(m.figureBeforeName, at).toBe(false);
  expect.soft(m.hideAtEnd, at).toBeLessThanOrEqual(1);
  expect.soft(m.ordersBeforeHide, at).toBeCloseTo(4, 0);
  expect.soft(m.hideTop, at).toBeCloseTo(32, 0);
  expect.soft(m.ordersBesideFigures, at).toBe(false);
  expect.soft(m.ordersLines.length, at).toBe(m.position ? 1 : 2);
  for (let i = 1; i < m.ordersLines.length; i++) expect.soft(m.ordersLines[i] - m.ordersLines[i - 1], at).toBeCloseTo(18, 0);

  const [long, size, short] = m.keys;
  for (const key of m.keys) {
    expect.soft(key.height, at).toBeCloseTo(32, 0);
  }
  expect.soft(Math.abs(short.width - long.width), at).toBeLessThanOrEqual(1);
  expect.soft(Math.abs(size.width - 2 * long.width), at).toBeLessThanOrEqual(1);
  expect.soft(size.left - long.right, at).toBeCloseTo(4, 0);
  expect.soft(short.left - size.right, at).toBeCloseTo(4, 0);
  expect.soft(m.track.bg, at).toBe(m.trackBg);
  for (const [i, key] of m.sideKeys.entries()) {
    expect.soft(key.weight, at).toBe('700');
    expect.soft(key.bg, at).toBe(m.tints[i]);
  }
  expect.soft(m.sideKeys[0].colour, at).toBe(m.upText);
  expect.soft(m.sideKeys[1].colour, at).toBe(m.downText);
  for (const [w, h] of m.steppers) {
    expect.soft(w, at).toBeCloseTo(24, 0);
    expect.soft(h, at).toBeCloseTo(24, 0);
  }
  expect.soft(m.input.size, at).toBeCloseTo(11, 1);
  expect.soft(m.input.align, at).toBe('center');
  expect.soft(m.limit.height, at).toBeCloseTo(32, 0);
  expect.soft(m.limit.top - long.bottom, at).toBeCloseTo(4, 0);
  expect.soft(Math.abs(m.limit.left - long.left), at).toBeLessThanOrEqual(1);
  expect.soft(Math.abs(m.limit.right - short.right), at).toBeLessThanOrEqual(1);
  expect.soft(m.rule, at).toEqual({ width: '0px', gap: expect.any(Number) });
  expect.soft(m.rule.gap, at).toBeCloseTo(0, 0);

  expect.soft(m.rowHeight, at).toBeCloseTo(28, 0);
  expect.soft(m.price.size, at).toBeCloseTo(13, 1);
  expect.soft(m.price.family, at).toMatch(/Manrope/);
  expect.soft(m.price.align, at).toBe('center');
  expect.soft(m.pill.height, at).toBeCloseTo(24, 0);
  expect.soft(m.pill.weight, at).toBe('700');
  expect.soft(m.pill.pad, at).toBeCloseTo(16, 1);

  const [out, into] = m.zoom;
  expect.soft(out.width, at).toBeCloseTo(28, 0);
  expect.soft(into.width, at).toBeCloseTo(27, 0);
  for (const key of m.zoom) {
    expect.soft(key.height, at).toBeCloseTo(28, 0);
    expect.soft(key.border, at).toBe('1px');
  }
  expect.soft(Math.abs(into.left - out.right), at).toBeLessThanOrEqual(0.5);
});
