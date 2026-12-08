// How the desk's overlays move: the kit's popover, menu, tooltip, dialog and toggle, and the desk's own popovers,
// toggle, chart menu and loading bars, read in Chromium from the stylesheets the app ships. Each one opens over its
// duration on its curve from its start offset; with the system's reduced-motion setting every duration is 0.
// The tooltip's open and close delays are props, not styles: packages/ui components.test.tsx reads them.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const css = [
  '../../../../../../../packages/ui/src/theme/tokens.css',
  '../../../../../../../packages/ui/src/lit/lit.css',
  '../../../../../../../packages/ui/src/lit/components/components.css',
  '../../../../../../../packages/ui/src/lit/templates/templates.css',
  '../overlays.css',
  '../perps.css',
  '../redesign/chart-menus.css',
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n');

const MEDIUM = 'cubic-bezier(0.05, 0.39, 0.42, 0.94)';
const EASE_OUT = 'ease-out';
const ROOT_PX = 16;
const DROP = -2.5 * ROOT_PX;

const markup = `
  <div class="lt-pop" data-testid="popover">Popover</div>
  <div class="lt-pop" data-testid="popover-start" data-starting-style>Popover</div>
  <div class="lt-menu" data-testid="menu">Menu</div>
  <div class="lt-menu" data-testid="menu-start" data-starting-style>Menu</div>
  <div class="lt-tip" data-testid="tooltip">Tip</div>
  <div class="lt-tip" data-testid="tooltip-start" data-starting-style>Tip</div>
  <button class="lit-switch" role="switch" aria-checked="false" data-testid="switch"></button>
  <dialog class="lt-dialog" data-testid="dialog">Dialog</dialog>
  <div class="lt-ghost" data-busy><span class="lt-ghost-item" data-testid="ghost-elsewhere"></span></div>
  <div class="pd">
    <div class="lo-root"><div class="lo-panel lo-menu" data-testid="desk-popover">Panel</div>
      <div class="lo-panel lo-menu lo-drawing-menu" data-testid="desk-drawings">Drawing tools</div>
      <div class="lo-panel lo-menu lo-drawing-menu" data-testid="desk-drawings-leaving" data-leaving>Drawing tools</div></div>
    <div class="lo-switch-row" role="switch" aria-checked="false"><span class="lo-switch-track"><span class="lo-switch-knob" data-testid="desk-knob"></span></span></div>
    <div class="lt-ghost" data-busy><span class="lt-ghost-item" data-testid="desk-ghost"></span></div>
    <div class="rd">
      <div class="lo-panel lo-menu lo-flyover lo-comparisons" data-testid="comparisons">Comparisons</div>
      <div class="lo-panel lo-menu lo-flyover lo-comparisons" data-leaving data-testid="comparisons-leaving">Comparisons</div>
      <div class="cc-interval-menu" data-testid="chart-menu">Menu</div>
      <div class="cc-interval-menu" data-testid="chart-menu-start" data-starting-style>Menu</div>
    </div>
  </div>`;

/** A page holding every part, with the stylesheets the app ships, under the given motion setting. */
async function deskPage(browser, reducedMotion) {
  const context = await browser.newContext({ reducedMotion, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.setContent(`<!doctype html><html lang="en" data-look="lit"><head><style>${css}</style></head><body>${markup}</body></html>`);
  return page;
}

/** The transition a part opens with (or, given `pseudo`, its ::after), and where it sits. */
const read = (page, id, pseudo) =>
  page.getByTestId(id).evaluate((el, pseudo) => {
    const s = getComputedStyle(el, pseudo ?? null);
    const y = s.translate === 'none' ? 0 : Number.parseFloat(s.translate.split(' ')[1] ?? '0');
    return { duration: s.transitionDuration, curve: s.transitionTimingFunction, translateY: y, opacity: s.opacity };
  }, pseudo);

/** The keyframe animation a part opens with: its duration, curve and the offset it starts from. */
const readAnimation = (page, id) =>
  page.getByTestId(id).evaluate((el) => {
    const s = getComputedStyle(el);
    // Played again from its start here, in one synchronous read, so a slow machine can't finish it before it is read.
    const host = el;
    host.style.animation = 'none';
    host.getBoundingClientRect();
    host.style.animation = '';
    const animation = el.getAnimations()[0];
    let startY = null;
    if (animation) {
      animation.pause();
      animation.currentTime = 0;
      startY = new DOMMatrixReadOnly(getComputedStyle(el).transform).m42;
    }
    return { name: s.animationName, duration: s.animationDuration, curve: s.animationTimingFunction, startY };
  });

/** A dialog's way in and out: each running transition's property, duration, curve and starting value. */
const dialogMotion = (page, how) =>
  page.getByTestId('dialog').evaluate((el, how) => {
    const dialog = el;
    if (how === 'open') dialog.showModal();
    else dialog.close();
    const backdrop = getComputedStyle(dialog, '::backdrop');
    const running = dialog.getAnimations().map((a) => {
      const timing = a.effect.getComputedTiming();
      const frames = a.effect.getKeyframes();
      return {
        property: a.transitionProperty,
        duration: timing.duration,
        curve: frames[0]?.easing === 'linear' ? timing.easing : frames[0]?.easing,
        from: String(frames[0]?.[a.transitionProperty] ?? ''),
      };
    });
    return {
      running,
      drawn: getComputedStyle(dialog).display !== 'none',
      backdrop: { animation: backdrop.animationName, transition: backdrop.transitionDuration },
    };
  }, how);

test.describe('the desk moves as the redesign does', () => {
  test('a popover fades in while it drops 2.5rem into place over 100ms on the medium curve, and leaves the same way', async ({
    browser,
  }) => {
    const page = await deskPage(browser, 'no-preference');
    const open = await read(page, 'popover');
    const start = await read(page, 'popover-start');
    expect(open).toMatchObject({ duration: '0.1s, 0.1s', curve: `${MEDIUM}, ${MEDIUM}`, translateY: 0, opacity: '1' });
    expect(start).toMatchObject({ translateY: DROP, opacity: '0' });
    const desk = await readAnimation(page, 'desk-popover');
    expect(desk).toEqual({ name: 'lo-pop', duration: '0.1s', curve: MEDIUM, startY: DROP });
  });

  test('the comparisons menu fades in while it drops 2.5rem into place over 100ms on ease-out, and leaves the same way (#14509)', async ({
    browser,
  }) => {
    const page = await deskPage(browser, 'no-preference');
    expect(await readAnimation(page, 'comparisons')).toEqual({ name: 'lo-pop', duration: '0.1s', curve: EASE_OUT, startY: DROP });
    const leaving = await readAnimation(page, 'comparisons-leaving');
    expect(leaving).toMatchObject({ name: 'lo-leave', duration: '0.1s', curve: EASE_OUT });
  });

  test('the desk’s drawing tools fade in while they drop 2.5rem into place over 100ms on the ease-out curve, and leave the same way (#14510)', async ({
    browser,
  }) => {
    const page = await deskPage(browser, 'no-preference');
    expect(await readAnimation(page, 'desk-drawings')).toEqual({ name: 'lo-pop', duration: '0.1s', curve: EASE_OUT, startY: DROP });
    expect(await readAnimation(page, 'desk-drawings-leaving')).toMatchObject({ name: 'lo-leave', duration: '0.1s', curve: EASE_OUT });
  });

  test('a menu fades in while it drops 2.5rem into place over 200ms on the medium curve, and leaves the same way', async ({ browser }) => {
    const page = await deskPage(browser, 'no-preference');
    for (const [open, start] of [
      ['menu', 'menu-start'],
      ['chart-menu', 'chart-menu-start'],
    ]) {
      expect(await read(page, open)).toMatchObject({ duration: '0.2s, 0.2s', curve: `${MEDIUM}, ${MEDIUM}`, translateY: 0 });
      expect(await read(page, start)).toMatchObject({ translateY: DROP, opacity: '0' });
    }
  });

  test('a tooltip fades over 200ms on the medium curve without moving', async ({ browser }) => {
    const page = await deskPage(browser, 'no-preference');
    expect(await read(page, 'tooltip')).toMatchObject({ duration: '0.2s', curve: MEDIUM, translateY: 0 });
    expect(await read(page, 'tooltip-start')).toMatchObject({ translateY: 0, opacity: '0' });
  });

  test('a dialog comes in and goes out over 200ms on the medium curve, dropping 2.5rem, and its backdrop appears at once', async ({
    browser,
  }) => {
    const page = await deskPage(browser, 'no-preference');
    const open = await dialogMotion(page, 'open');
    const byProperty = Object.fromEntries(open.running.map((t) => [t.property, t]));
    expect(byProperty.opacity).toMatchObject({ duration: 200, curve: MEDIUM, from: '0' });
    expect(byProperty.translate?.duration).toBe(200);
    expect(Number.parseFloat(byProperty.translate.from.split(' ')[1])).toBe(DROP);
    expect(open.backdrop).toEqual({ animation: 'none', transition: '0s' });
    await page.getByTestId('dialog').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const close = await dialogMotion(page, 'close');
    expect(close.running.find((t) => t.property === 'opacity')).toMatchObject({ duration: 200, curve: MEDIUM });
    // Drawn while it leaves, gone once it has.
    expect(close.drawn).toBe(true);
    await expect.poll(() => page.getByTestId('dialog').isVisible(), { timeout: 2000 }).toBe(false);
  });

  test('a toggle’s knob slides over 200ms on the medium curve', async ({ browser }) => {
    const page = await deskPage(browser, 'no-preference');
    expect(await read(page, 'switch', '::after')).toMatchObject({ duration: '0.2s, 0.2s', curve: `${MEDIUM}, ${MEDIUM}` });
    // The desk's knob moves its transform alone, as the redesign's does: not its inset, not its colour.
    const knob = page.getByTestId('desk-knob');
    const motion = () =>
      knob.evaluate((el) => {
        const s = getComputedStyle(el);
        return { property: s.transitionProperty, duration: s.transitionDuration, curve: s.transitionTimingFunction };
      });
    expect(await motion()).toEqual({ property: 'transform', duration: '0.2s', curve: MEDIUM });
    // Switched on, it sits 1.1429rem further along, carried there by its transform, its inset unchanged.
    const before = await knob.evaluate((el) => ({ x: el.getBoundingClientRect().x, inset: getComputedStyle(el).insetInlineStart }));
    await page.locator('.pd .lo-switch-row').evaluate((el) => el.setAttribute('aria-checked', 'true'));
    await expect
      .poll(() => knob.evaluate((el) => el.getBoundingClientRect().x), { timeout: 2000 })
      .toBeCloseTo(before.x + 1.1429 * ROOT_PX, 0);
    expect(await knob.evaluate((el) => getComputedStyle(el).insetInlineStart)).toBe(before.inset);
  });

  test('the desk’s loading bars stand still; elsewhere they keep their pulse', async ({ browser }) => {
    const page = await deskPage(browser, 'no-preference');
    expect(await page.getByTestId('desk-ghost').evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
    expect(await page.getByTestId('ghost-elsewhere').evaluate((el) => getComputedStyle(el).animationName)).toBe('lt-pulse');
  });

  test('with the system’s reduced-motion setting every one of them is instant', async ({ browser }) => {
    const page = await deskPage(browser, 'reduce');
    for (const id of ['popover', 'menu', 'chart-menu', 'tooltip', 'desk-knob'])
      expect((await read(page, id)).duration.split(', ').every((d) => d === '0s')).toBe(true);
    expect((await read(page, 'switch', '::after')).duration).toBe('0s, 0s');
    for (const id of ['desk-popover', 'comparisons', 'desk-drawings', 'desk-drawings-leaving'])
      expect((await readAnimation(page, id)).name).toBe('none');
    const open = await dialogMotion(page, 'open');
    expect(open.running).toEqual([]);
    await dialogMotion(page, 'close');
    expect(await page.getByTestId('dialog').isVisible()).toBe(false);
  });
});
