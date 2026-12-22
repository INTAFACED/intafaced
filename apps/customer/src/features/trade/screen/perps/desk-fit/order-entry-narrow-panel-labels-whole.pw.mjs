import { expect, test } from '@playwright/test';
import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const AT = '2026-12-01T00:00:00.000Z';
const layout = (id, name, panels) => ({
  id,
  name,
  savedAt: AT,
  desk: { v: 2, columns: 24, panels: panels.map(([pid, type, x, y, w, h]) => ({ id: pid, type, settings: {}, grid: { x, y, w, h } })) },
});
const LAYOUTS = {
  layouts: [],
  active: null,
  deleted: [],
  perps: {
    active: 'my-desk',
    layouts: [
      layout('my-desk', 'My desk', [
        ['chart', 'chart', 0, 0, 18, 24],
        ['depth', 'depth', 18, 0, 3, 24],
        ['order', 'order-entry', 21, 0, 3, 24],
      ]),
    ],
  },
};

const labelsAndFieldsFit = (panel) =>
  panel.evaluate((root) => {
    const body = root.querySelector(':scope > .pd-panel-body');
    const broken = [];
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const owner = node.parentElement;
      if (!owner.getClientRects().length || !owner.closest('.lt-field, dt, legend, [data-testid="venue-order-types"]')) continue;
      for (const m of node.data.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
        if (tops.size > 1) broken.push(m[0]);
      }
    }
    const cut = [...body.querySelectorAll('input, select, textarea')]
      .filter((el) => el.getClientRects().length && el.type !== 'checkbox' && el.type !== 'radio' && el.type !== 'range')
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.getAttribute('aria-label') ?? el.name ?? el.id ?? el.outerHTML.slice(0, 80));
    const outside = [...body.querySelectorAll('label, dt, dd, legend, output')]
      .filter((el) => el.getClientRects().length)
      .filter((el) => {
        const r = el.getBoundingClientRect();
        const b = body.getBoundingClientRect();
        return r.left < b.left - 0.5 || r.right > b.right + 0.5;
      })
      .map((el) => el.textContent.trim().slice(0, 40));
    const overlaps = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    const over = [...body.querySelectorAll('.lt-field > small')]
      .filter((note) => note.getClientRects().length)
      .filter((note) => {
        const range = document.createRange();
        range.selectNodeContents(note);
        const drawn = [...range.getClientRects()].filter((r) => r.width > 0);
        return [...note.parentElement.querySelectorAll('input, select')].some(
          (box) => box.getClientRects().length && drawn.some((r) => overlaps(r, box.getBoundingClientRect())),
        );
      })
      .map((note) => note.textContent.trim().slice(0, 40));
    return { width: Math.round(body.getBoundingClientRect().width), broken, cut, outside, over };
  });

test('desk at 1440x900 with a 3-column order-entry panel: every ticket label keeps its words whole and every field shows its value whole (#15286)', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, () => routeDeskSettings(page, 'trade.desk.layouts', LAYOUTS));
  const nav = page.getByRole('navigation', { name: 'Layouts' });
  await nav.getByRole('button', { name: 'My desk', exact: true }).click();
  const panel = page.locator('section.pd-panel[data-type="order-entry"]');
  await expect(panel.getByText('Time in force', { exact: false }).first()).toBeAttached();
  const seen = await labelsAndFieldsFit(panel);
  expect(seen.width).toBeGreaterThan(0);
  expect({ broken: seen.broken, cut: seen.cut, outside: seen.outside, over: seen.over }).toEqual({
    broken: [],
    cut: [],
    outside: [],
    over: [],
  });
});
