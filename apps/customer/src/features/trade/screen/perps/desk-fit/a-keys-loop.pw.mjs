import { expect, test } from '@playwright/test';
import { boxOf, openTradeDesk, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const LOOK = {
  fill: ['background-color', 'background-image'],
  text: ['color', 'fill'],
  edge: ['border-top-color', 'border-bottom-color', 'border-top-width', 'border-bottom-width', 'box-shadow', 'outline-style'],
  weight: ['font-weight'],
  underline: ['text-decoration-line'],
  shape: ['opacity', 'transform', 'scale'],
};
const looks = (locator) =>
  locator.evaluate(
    (el, groups) =>
      Object.fromEntries(
        Object.entries(groups).map(([g, props]) => [g, props.map((p) => getComputedStyle(el).getPropertyValue(p)).join('|')]),
      ),
    LOOK,
  );
const changed = (a, b) => Object.keys(LOOK).filter((g) => a[g] !== b[g]);

async function reactions(page, control) {
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
  await page.mouse.move(1, 1);
  const rest = await looks(control);
  await control.hover({ force: true });
  const over = changed(rest, await looks(control));
  const old = await control.elementHandle();
  await page.mouse.down();
  const held = changed(rest, await looks(control));
  const why = [];
  for (const wait of [0, 20, 60, 200]) {
    await page.waitForTimeout(wait);
    why.push([changed(rest, await looks(control)).join() || '-', await control.evaluate((el, was) => {
      const r = el.getBoundingClientRect();
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return [el === was, el.matches(':hover'), el.matches(':active'), el.disabled, at === el || el.contains(at) ? 'itself' : (at?.outerHTML ?? '').slice(0, 90)].join(' ');
    }, old)].join(' '));
  }
  await page.mouse.move(1, 1);
  await page.mouse.up();
  return { over, held, why };
}
const still = { over: [], held: [] };


test('KEYSLOOP the two keys that change', async ({ page }) => {
  test.setTimeout(600_000);
  await openTradeDesk(page, 1710, 985);
  if (Number(process.env.RATE) > 1) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.RATE) });
  const shown = (selector) => page.locator(selector).locator('visible=true').first();
  const count = {};
  for (let n = 0; n < 60; n += 1)
    for (const [name, over, wanted] of [['perps-chart-interval', 'fill', 'fill'], ['perps-book-head-flatten', '', 'edge']]) {
      const got = await reactions(page, shown(`[data-testid=${name}]`));
      const ok = got.over.join() === over && got.held.join() === wanted;
      count[name] ??= [0, 0];
      count[name][ok ? 0 : 1] += 1;
      if (!ok) console.log('SEEN', name, JSON.stringify(got));
      await page.keyboard.press('Escape');
    }
  console.log('COUNT', JSON.stringify(count));
});
