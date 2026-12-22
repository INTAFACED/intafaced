import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

const css = [
  '../../../../../../../../packages/ui/src/theme/tokens.css',
  '../../../../../../../../packages/ui/src/lit/lit.css',
  '../../../../../../../../packages/ui/src/lit/components/components.css',
  '../perps.css',
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n');

const MEDIUM = 'cubic-bezier(0.05, 0.39, 0.42, 0.94)';
const LONG = 'cubic-bezier(0, 0.55, 0.45, 1)';
const curveOf = (written) =>
  `cubic-bezier(${written
    .replace(/^cubic-bezier\(|\)$/g, '')
    .split(',')
    .map((n) => String(Number(n)))
    .join(', ')})`;

const markup = `
  <button class="lit-button" data-tone="primary" data-lit-ring="buy" data-testid="submit-buy">Open long</button>
  <button class="lit-button" data-tone="primary" data-lit-ring="sell" data-testid="submit-sell">Open short</button>
  <button class="lit-button" data-lit-ring="buy key" data-testid="key-buy">Buy</button>
  <button class="lit-button" data-lit-ring="sell key" data-testid="key-sell">Sell</button>
  <span data-testid="up" style="color: var(--lit-up)"></span>
  <span data-testid="down" style="color: var(--lit-down)"></span>
  <div class="lit-toasts" data-slot="toast-region" data-stack data-testid="stack">
    <div class="lit-toast" data-slot="toast" style="--toast-place: 2" data-testid="third"><p>Third</p></div>
    <div class="lit-toast" data-slot="toast" style="--toast-place: 1" data-testid="second"><p>Second</p></div>
    <div class="lit-toast" data-slot="toast" style="--toast-place: 0" data-testid="first"><p>First</p></div>
  </div>
  <div class="lit-toasts" data-slot="toast-region" data-stack data-open data-testid="open">
    <div class="lit-toast" data-slot="toast" style="--toast-place: 1" data-testid="open-second"><p>Second</p></div>
    <div class="lit-toast" data-slot="toast" style="--toast-place: 0" data-testid="open-first"><p>First</p></div>
  </div>
  <div class="lit-toasts" data-slot="toast-region" data-stack data-testid="leaving-stack">
    <div class="lit-toast" data-slot="toast" data-leaving style="--toast-place: 0" data-testid="leaving"><p>Gone</p></div>
  </div>
  <div class="pd-drop" data-testid="drop" style="--pd-drop-x: 10; --pd-drop-y: 20; --pd-drop-w: 300; --pd-drop-h: 200"></div>`;

async function partsPage(browser, reducedMotion) {
  const context = await browser.newContext({ reducedMotion, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.setContent(`<!doctype html><html lang="en" data-look="lit"><head><style>${css}</style></head><body>${markup}</body></html>`);
  return page;
}

const ring = (page, id) =>
  page.getByTestId(id).evaluate((el) => {
    const s = getComputedStyle(el, '::after');
    return {
      name: s.animationName,
      duration: s.animationDuration,
      delay: s.animationDelay,
      curve: s.animationTimingFunction,
      colour: s.borderTopColor,
    };
  });

const colourOf = (page, id) => page.getByTestId(id).evaluate((el) => getComputedStyle(el).color);

const notice = (page, id) =>
  page.getByTestId(id).evaluate((el) => {
    const s = getComputedStyle(el);
    const named = { name: s.animationName, duration: s.animationDuration, curve: s.animationTimingFunction };
    for (const run of el.getAnimations()) if (!el.hasAttribute('data-leaving')) run.finish();
    return { ...named, translate: getComputedStyle(el).translate, scale: getComputedStyle(el).scale };
  });

test.describe('the desk moves as the redesign does when a panel moves and an order is sent', () => {
  test('the key that sent an order runs a ring once round its border: up for a buy, down for a sell, at each key’s pace', async ({
    browser,
  }) => {
    const page = await partsPage(browser, 'no-preference');
    const up = await colourOf(page, 'up');
    const down = await colourOf(page, 'down');
    expect(up).not.toBe(down);
    expect(await ring(page, 'submit-buy')).toEqual({
      name: 'lit-ring-draw, lit-ring-clear',
      duration: '0.05s, 0.15s',
      delay: '0s, 0.05s',
      curve: `${MEDIUM}, ${MEDIUM}`,
      colour: up,
    });
    expect(await ring(page, 'submit-sell')).toMatchObject({ duration: '0.05s, 0.15s', colour: down });
    expect(await ring(page, 'key-buy')).toMatchObject({ duration: '0.1s, 0.1s', delay: '0s, 0.1s', colour: up });
    expect(await ring(page, 'key-sell')).toMatchObject({ duration: '0.1s, 0.1s', colour: down });
    await expect.poll(() => page.getByTestId('submit-buy').evaluate((el) => getComputedStyle(el, '::after').opacity)).toBe('0');
  });

  test('order notices stack 8px lower and 5% smaller each, open into a list with 4px gaps, in and out over 200ms', async ({ browser }) => {
    const page = await partsPage(browser, 'no-preference');
    expect(await notice(page, 'first')).toMatchObject({
      translate: '0px',
      scale: '1',
      name: 'lit-toast-stack-in',
      duration: '0.2s',
      curve: MEDIUM,
    });
    expect(await notice(page, 'second')).toMatchObject({ translate: '0px 8px', scale: '0.95' });
    expect(await notice(page, 'third')).toMatchObject({ translate: '0px 16px', scale: '0.9' });
    const order = await page
      .getByTestId('stack')
      .evaluate((el) => [...el.children].map((one) => ({ text: one.textContent, z: Number(getComputedStyle(one).zIndex) })));
    expect(order.map((one) => one.z)).toEqual([1, 2, 3]);
    const open = await page.getByTestId('open').evaluate((el) => {
      for (const run of el.getAnimations({ subtree: true })) run.finish();
      const [second, first] = [...el.children].map((one) => one.getBoundingClientRect());
      return { gap: getComputedStyle(el).rowGap, between: second.top - first.bottom };
    });
    expect(open).toEqual({ gap: '4px', between: 4 });
    const opened = await notice(page, 'open-second');
    expect(['none', '0px'], 'open, a notice behind is no lower').toContain(opened.translate);
    expect(['none', '1'], 'and no smaller').toContain(opened.scale);
    expect(await notice(page, 'leaving')).toMatchObject({ name: 'lit-toast-stack-out', duration: '0.2s', curve: MEDIUM });
  });

  test('the drop target glides from place to place over 100ms on the long curve', async ({ browser }) => {
    const page = await partsPage(browser, 'no-preference');
    const drop = await page.getByTestId('drop').evaluate((el) => {
      const s = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      return {
        property: s.transitionProperty,
        duration: s.transitionDuration,
        curve: s.transitionTimingFunction,
        x: box.x,
        y: box.y,
        w: box.width,
        h: box.height,
      };
    });
    expect(drop).toEqual({
      property: 'translate, inline-size, block-size',
      duration: '0.1s',
      curve: LONG,
      x: 10,
      y: 20,
      w: 300,
      h: 200,
    });
  });

  test('with the system’s reduced-motion setting each one is instant', async ({ browser }) => {
    const page = await partsPage(browser, 'reduce');
    for (const id of ['submit-buy', 'key-sell']) expect((await ring(page, id)).duration).toBe('0s, 0s');
    expect(await page.getByTestId('submit-buy').evaluate((el) => getComputedStyle(el, '::after').opacity)).toBe('0');
    for (const id of ['first', 'leaving']) expect((await notice(page, id)).duration).toBe('0s');
    expect(await page.getByTestId('drop').evaluate((el) => getComputedStyle(el).transitionDuration)).toBe('0s');
  });
});

test.describe('on the desk', () => {
  useDemoNode();

  async function openDesk(browser, reducedMotion) {
    const context = await browser.newContext({ reducedMotion, viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.addInitScript(() => {
      const seen = { settles: [], glides: [] };
      window.__deskMoves = seen;
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        if (this.matches?.('.pd-slot[data-panel]'))
          seen.settles.push({
            panel: this.getAttribute('data-panel'),
            duration: options?.duration,
            curve: options?.easing,
            from: String(frames?.[0]?.transform ?? ''),
          });
        return animate.call(this, frames, options);
      };
      document.addEventListener('transitionrun', (e) => {
        if (!(e.target instanceof Element) || !e.target.matches('.pd-drop')) return;
        const s = getComputedStyle(e.target);
        seen.glides.push({ property: e.propertyName, duration: s.transitionDuration, curve: s.transitionTimingFunction });
      });
    });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'desk_moves.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/futures?layout=trade');
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await expect(page.getByTestId('perps-chart')).toBeVisible();
    return page;
  }

  const moves = async (page) => {
    const seen = await page.evaluate(() => {
      const held = window.__deskMoves;
      return { settles: held.settles.splice(0), glides: held.glides.splice(0) };
    });
    return { ...seen, settles: seen.settles.map((run) => ({ ...run, curve: curveOf(run.curve) })) };
  };

  const sideBorder = (page) => page.locator('.pd-room [role="separator"][aria-orientation="vertical"]').first();

  test('a border moved settles the panels beside it from their old sizes over 100ms on the long curve; none while held', async ({
    browser,
  }) => {
    const page = await openDesk(browser, 'no-preference');
    const border = sideBorder(page);
    const box = await border.boundingBox();
    await moves(page);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2, { steps: 4 });
    expect((await moves(page)).settles, 'nothing settles while the pointer is down').toEqual([]);
    await page.mouse.up();
    await moves(page);
    await border.focus();
    await page.keyboard.press('ArrowRight');
    const { settles } = await moves(page);
    expect(settles.length).toBeGreaterThanOrEqual(2);
    for (const run of settles) {
      expect(run).toMatchObject({ duration: 100, curve: LONG });
      expect(run.from).toMatch(/^matrix\(/);
    }
  });

  test('a panel dragged by its name: the drop target glides between places over 100ms, and the panel settles once let go', async ({
    browser,
  }) => {
    const page = await openDesk(browser, 'no-preference');
    const name = await page.getByTestId('perps-blotter').locator('.pd-panel-head .color-chip').boundingBox();
    const chartSlot = page.locator('.pd-slot:has([data-testid="perps-chart"])');
    const chart = await chartSlot.boundingBox();
    await page.mouse.move(name.x + name.width / 2, name.y + name.height / 2);
    await page.mouse.down();
    await page.mouse.move(chart.x + chart.width / 2, chart.y + chart.height / 2, { steps: 5 });
    await expect(page.locator('.pd-slot[data-drop="swap"]')).toHaveCount(1);
    const drop = page.getByTestId('perps-drop');
    await expect.poll(async () => Math.abs((await drop.boundingBox()).width - chart.width)).toBeLessThanOrEqual(1);
    await moves(page);
    await page.mouse.move(chart.x + 20, chart.y + chart.height / 2, { steps: 2 });
    await expect(page.locator('.pd-slot[data-drop="start"]')).toHaveCount(1);
    const line = await page.evaluate(
      () => 1 + 2 * (parseFloat(getComputedStyle(document.querySelector('.pd-room .pd-frame.lt-split')).columnGap) || 0),
    );
    await expect.poll(async () => Math.abs((await drop.boundingBox()).width - (chart.width - line) / 2)).toBeLessThanOrEqual(1);
    await drop.evaluate((el) => Promise.all(el.getAnimations().map((one) => one.finished)));
    const outline = await drop.boundingBox();
    const { glides, settles } = await moves(page);
    expect(
      glides.map((one) => one.property),
      'the target glides to the half, it does not jump',
    ).toContain('width');
    for (const one of glides) expect(one).toMatchObject({ duration: '0.1s', curve: LONG });
    expect(settles, 'nothing settles while the pointer is down').toEqual([]);
    await page.mouse.up();
    await expect(drop).toHaveCount(0);
    const moved = await page.locator('.pd-slot:has([data-testid="perps-blotter"])').getAttribute('data-panel');
    const after = (await moves(page)).settles;
    expect(after.map((run) => run.panel)).toContain(moved);
    for (const run of after) expect(run).toMatchObject({ duration: 100, curve: LONG });
    const slot = page.locator('.pd-slot:has([data-testid="perps-blotter"])');
    await slot.evaluate((el) => Promise.all(el.getAnimations().map((one) => one.finished)));
    const landed = await slot.boundingBox();
    for (const side of ['x', 'y', 'width', 'height'])
      expect(Math.abs(landed[side] - outline[side]), `it lands where the target stood: ${side}`).toBeLessThanOrEqual(1);
  });

  test('with reduced motion a panel moved is in its place at once, and the drop target jumps', async ({ browser }) => {
    const page = await openDesk(browser, 'reduce');
    await sideBorder(page).focus();
    await page.keyboard.press('ArrowRight');
    const name = await page.getByTestId('perps-blotter').locator('.pd-panel-head .color-chip').boundingBox();
    const chart = await page.locator('.pd-slot:has([data-testid="perps-chart"])').boundingBox();
    await page.mouse.move(name.x + name.width / 2, name.y + name.height / 2);
    await page.mouse.down();
    await page.mouse.move(chart.x + chart.width / 2, chart.y + chart.height / 2, { steps: 5 });
    await page.mouse.move(chart.x + 20, chart.y + chart.height / 2, { steps: 2 });
    await expect(page.locator('.pd-slot[data-drop="start"]')).toHaveCount(1);
    await page.mouse.up();
    expect(await moves(page)).toEqual({ settles: [], glides: [] });
  });
});
