import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

// The desk's own panel and chart menus; the top bar's menus (account, settings, alerts, news) open rooms and dialogs of
// their own and are left to their own checks.
const KEYS = 'main button[aria-expanded]:not([data-testid="perps-bar"] *)';
const ITEMS =
  ':is([role=dialog], [role=menu], [role=listbox], [popover]) :is(button, [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=switch], [role=checkbox], [role=tab])';
const LEAVE = /^(Close|Cancel|Disconnect|Flatten everything|Delete.*|Remove.*|Reset.*)$/i;

// What a person could see change: the address, focus, every control's state, open layers, words, inline sizes, chart
// pixels, and the pressed item's own pressed, checked, expanded or selected state; the item itself is left out otherwise.
const seen = (page) =>
  page.evaluate(() => {
    const me = document.querySelector('[data-sweep-item]');
    const out = (e) => !me?.contains(e);
    const hash = (s, h = 0) => {
      for (let i = 0; i < s.length; i += 3) h = (h * 31 + s.charCodeAt(i)) | 0;
      return h;
    };
    const controls = [...document.querySelectorAll('button, [role], input, select, a[href]')]
      .filter((e) => e.checkVisibility() && out(e))
      .map(
        (e) =>
          ['aria-label', 'aria-pressed', 'aria-expanded', 'aria-checked', 'aria-selected', 'aria-current']
            .map((a) => e.getAttribute(a))
            .join('|') +
          (e.value ?? '') +
          (e.disabled ? '!' : ''),
      );
    const canvases = [...document.querySelectorAll('canvas')].filter((c) => c.checkVisibility()).map((c) => hash(c.toDataURL()));
    const styles = [...document.querySelectorAll('main [style]')].filter(out).map((e) => e.getAttribute('style'));
    const active = document.activeElement;
    return JSON.stringify({
      url: location.href,
      focus: active && out(active) ? active.outerHTML.slice(0, 120) : '',
      own: me ? ['aria-pressed', 'aria-checked', 'aria-expanded', 'aria-selected'].map((a) => me.getAttribute(a)).join('|') : '',
      controls: hash(controls.join('\n')),
      words: hash(document.body.innerText),
      styles: hash(styles.join('\n')),
      canvases,
    });
  });

const nameOf = (e) => e.getAttribute('aria-label') ?? e.innerText.trim().slice(0, 40);

async function openKey(page) {
  const button = page.locator('[data-sweep-key]');
  if ((await button.count()) === 0 || !(await button.isVisible())) return false;
  if ((await button.getAttribute('aria-expanded')) !== 'true') {
    const opened = await button.click({ timeout: 2000 }).then(
      () => true,
      () => false,
    );
    if (!opened) return false;
  }
  // An inline disclosure opens no layer: it is not a menu, so it is left out.
  return expect
    .poll(() => page.locator(ITEMS).filter({ visible: true }).count(), { timeout: 2000 })
    .toBeGreaterThan(0)
    .then(
      () => true,
      () => false,
    );
}

// Catches: a desk menu or popover item that does nothing when pressed (an indicator, a chart switch, a panel or order
// action): no state, words, layer, focus, address or chart pixel changes. Each item is wired by hand, so a new one can
// ship unwired, and types and lint can't see a handler that does nothing.
test('desk at 1440x900: every item in every desk panel and chart menu changes something a person can see', async ({ page }) => {
  test.setTimeout(300_000);
  await openDesk(page, 1440, 900);
  const keys = await page.evaluate(
    ({ sel, nameSrc }) => [
      ...new Set(
        [...document.querySelectorAll(sel)].filter((e) => e.checkVisibility() && !e.disabled).map(new Function(`return ${nameSrc}`)()),
      ),
    ],
    { sel: KEYS, nameSrc: nameOf.toString() },
  );
  const start = page.url();
  const dead = [];
  let pressed = 0;
  for (const key of keys) {
    const found = await expect
      .poll(
        () =>
          page.evaluate(
            ({ sel, key, nameSrc }) => {
              document.querySelector('[data-sweep-key]')?.removeAttribute('data-sweep-key');
              const named = new Function(`return ${nameSrc}`)();
              const button = [...document.querySelectorAll(sel)].find((e) => e.checkVisibility() && named(e) === key);
              button?.setAttribute('data-sweep-key', '');
              return Boolean(button);
            },
            { sel: KEYS, key, nameSrc: nameOf.toString() },
          ),
        { timeout: 5000 },
      )
      .toBe(true)
      .then(
        () => true,
        () => false,
      );
    if (!found || !(await openKey(page))) continue;
    const items = await page.evaluate(
      ({ sel, nameSrc }) => {
        const name = new Function(`return ${nameSrc}`)();
        const count = {};
        return [...document.querySelectorAll(sel)]
          .filter((e) => e.checkVisibility() && !e.disabled)
          .map((e) => {
            const n = name(e);
            count[n] = (count[n] ?? 0) + 1;
            return [n, count[n] - 1];
          });
      },
      { sel: ITEMS, nameSrc: nameOf.toString() },
    );
    for (const [name, nth] of items) {
      if (LEAVE.test(name) || !(await openKey(page))) continue;
      const marked = await page.evaluate(
        ({ sel, name, nth, nameSrc }) => {
          const nameOf = new Function(`return ${nameSrc}`)();
          document.querySelector('[data-sweep-item]')?.removeAttribute('data-sweep-item');
          const item = [...document.querySelectorAll(sel)].filter((e) => e.checkVisibility() && nameOf(e) === name)[nth];
          const already = item && ['aria-pressed', 'aria-selected', 'aria-checked'].some((a) => item.getAttribute(a) === 'true');
          if (!item || item.disabled || already || item.closest('[aria-current]:not([aria-current="false"])')) return false;
          item.setAttribute('data-sweep-item', '');
          return true;
        },
        { sel: ITEMS, name, nth, nameSrc: nameOf.toString() },
      );
      if (!marked) continue;
      const item = page.locator('[data-sweep-item]');
      await item.focus({ timeout: 2000 }).catch(() => undefined);
      const before = await seen(page);
      // An item under another layer, or still moving, is no press: it is left out, as a person couldn't press it either.
      const hit = await item.click({ timeout: 2000 }).then(
        () => true,
        () => false,
      );
      if (!hit) continue;
      pressed += 1;
      const changed = await expect
        .poll(() => seen(page), { timeout: 1500 })
        .not.toBe(before)
        .then(
          () => true,
          () => false,
        );
      if (!changed) dead.push(`${key} > ${name}`);
      // A press may open a dialog over the desk: close every layer so the next menu opens on the desk again.
      for (let i = 0; i < 3; i += 1) await page.keyboard.press('Escape');
      // A press that moved to another room (risk rules opens its own settings) is undone, so later menus open on the desk.
      if (page.url() !== start) {
        await page.goto(start);
        await expect.poll(() => page.locator(KEYS).filter({ visible: true }).count(), { timeout: 15_000 }).toBeGreaterThan(5);
      }
    }
    await page.keyboard.press('Escape');
  }
  expect(pressed, 'menu items pressed').toBeGreaterThan(30);
  expect(dead).toEqual([]);
});
