import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const FLOATS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], dialog[open], [popover]:popover-open';
const KEYS = 'main button[aria-expanded="false"]:visible:not([disabled]), main button[aria-haspopup]:visible:not([disabled])';

const drawn = (page) =>
  page.evaluate(
    (floats) =>
      [...document.querySelectorAll(floats)].flatMap((el) => {
        const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
        const floating = ['fixed', 'absolute'].includes(getComputedStyle(el).position);
        if (!floating || width < 5 || height < 5 || el.dataset.testid === 'desk-tip') return [];
        return [{ id: `${el.dataset.testid ?? el.id}|${el.className}`, modal: el.matches('dialog:modal'), left, top, right, bottom }];
      }),
    FLOATS,
  );

const settle = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

// Catches: a menu, popover or dialog cut by the window's edge, drawn over the key that opened it, or opened far from it.
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
])
  test(`desk at ${width}x${height}: everything a key opens is whole on screen, beside its key and not over it`, async ({ page }) => {
    test.setTimeout(240_000);
    await openDesk(page, width, height);
    const wrong = [];
    let opened = 0;
    const count = await page.locator(KEYS).count();
    for (let i = 0; i < count; i++) {
      const key = page.locator(KEYS).nth(i);
      if (!(await key.count())) break;
      const name = (await key.getAttribute('aria-label')) ?? (await key.innerText()).trim();
      const at = await key.boundingBox();
      if (at && at.width < 5) continue;
      const before = (await drawn(page)).map((one) => one.id);
      await key.click();
      await settle(page);
      await page.waitForFunction((busy) => !document.querySelector(busy), '[role="dialog"] [aria-busy="true"]').catch(() => {});
      for (const one of (await drawn(page)).filter((float) => !before.includes(float.id))) {
        opened += 1;
        const cut = one.left < -0.5 || one.top < -0.5 || one.right > width + 0.5 || one.bottom > height + 0.5;
        if (cut) wrong.push(`"${name}" opens ${one.id}, cut by the window: ${[one.left, one.top, one.right, one.bottom].map(Math.round)}`);
        if (one.modal || !at) continue;
        const across = Math.max(one.left - (at.x + at.width), at.x - one.right);
        const down = Math.max(one.top - (at.y + at.height), at.y - one.bottom);
        if (across < -1 && down < -1) wrong.push(`"${name}" is covered by ${one.id}`);
        if (Math.max(across, down) > 48) wrong.push(`"${name}" opens ${one.id} ${Math.round(Math.max(across, down))}px away`);
      }
      await page.keyboard.press('Escape');
      await settle(page);
    }
    expect(opened, 'overlays opened').toBeGreaterThan(5);
    expect(wrong).toEqual([]);
  });
