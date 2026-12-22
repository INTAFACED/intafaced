import { expect, test } from '@playwright/test';
import { boxOf as box4, connectDeskWallet, openDesk, openTradeDesk, publishLiveFigures, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';
useDemoNode();
void LOADING; void connectDeskWallet; void box4;


const SIZES = [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
];
const LEAST = { 'order-entry': [255, 330], chart: [228, 146], depth: [172, 146], tape: [172, 146] };

const cell = (page, id) => page.locator('.sm-cell').filter({ has: page.getByTestId(id) });
const boxOf = async (locator) => {
  const { x, y, width, height } = await locator.boundingBox();
  return [x, y, width, height].map(Math.round);
};
const cells = (page) =>
  page.locator('.sm-cell').evaluateAll((all) =>
    all.map((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { id: el.querySelector('.pd-slot').dataset.panel, type: el.dataset.kind, x, y, width, height };
    }),
  );
const still = (page) =>
  page.waitForFunction(() =>
    document.getAnimations().every((one) => !(one.effect?.target instanceof Element && one.effect.target.matches('.pd-slot, .pd-drop'))),
  );

async function expectWhole(page) {
  await still(page);
  const all = await cells(page);
  const canvas = await page.locator('.sm-canvas').boundingBox();
  const faults = [];
  let area = 0;
  for (const a of all) {
    const [w, h] = LEAST[a.type] ?? [182, 146];
    if (a.width < w - 1 || a.height < h - 1) faults.push(`${a.id} is ${Math.round(a.width)}x${Math.round(a.height)}`);
    area += (a.width + 4) * (a.height + 4);
    for (const b of all)
      if (
        a.id < b.id &&
        Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1 &&
        Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1
      )
        faults.push(`${a.id} over ${b.id}`);
  }
  expect(faults).toEqual([]);
  expect(area / ((canvas.width + 4) * (canvas.height + 4))).toBeCloseTo(1, 2);
}

async function hold(page, id) {
  const at = await page.getByTestId(id).evaluate((panel) => {
    const head = panel.querySelector('.pd-panel-head, .chart-header');
    const box = head.getBoundingClientRect();
    for (let x = box.left + 30; x < box.right; x += 4) {
      const y = box.top + box.height / 2;
      const el = document.elementFromPoint(x, y);
      if (el && head.contains(el) && !el.closest('button, input, a, label, .pd-head-search')) return { x, y };
    }
    return null;
  });
  expect(at, `${id} has somewhere to hold it by`).not.toBeNull();
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
}
const over = async (page, id, across, down) => {
  const box = await page.getByTestId(id).boundingBox();
  await page.mouse.move(box.x + box.width * across, box.y + box.height * down, { steps: 8 });
};
const outline = (page) => page.getByTestId('perps-drop');
const size = (page) => page.getByTestId('perps-ticket').filter({ visible: true }).getByRole('textbox', { name: /^Size/ });
const shot = (page, name) =>
  process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/widgets-${name}.png` }) : undefined;
const remove = async (page, id) => {
  await page.getByTestId(id).getByRole('button', { name: 'Panel menu' }).click();
  await page.getByRole('menuitem', { name: 'Remove panel' }).click();
  await expect(page.locator('.sm-cell').getByTestId(id)).toHaveCount(0);
};
const card = async (page, type) => {
  await page.getByTestId('perps-panel-add').click();
  return page.getByTestId(`perps-gallery-${type}`);
};
const shares = async (page) => {
  const [all, canvas] = [await cells(page), await page.locator('.sm-canvas').boundingBox()];
  const share = (part, whole) => Math.round((part / whole) * 200) / 2;
  return all
    .map((one) => {
      const across = [share(one.x - canvas.x, canvas.width), share(one.width, canvas.width)];
      return [one.id, ...across, share(one.y - canvas.y, canvas.height), share(one.height, canvas.height)].join(' ');
    })
    .sort();
};
const sorted = (all) => all.map(({ id, x, y, width, height }) => [id, ...[x, y, width, height].map(Math.round)].join(' ')).sort();


const say = (what, value) => console.log('DBG ' + what + ' ' + JSON.stringify(value));
const pic = (page, name) => page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/dbg-${name}.png` });
const listOf = (id, name, symbols) => ({ id, name, flag: null, sections: [{ id: 'main', title: 'Main', collapsed: false, symbols }] });
const rect = (el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 10) / 10); };
void rect;
for (const W1 of [1280, 1440, 1710])
test('dbg watch ' + W1, async ({ page }) => {
  await openDesk(page, W1, W1 === 1710 ? 985 : 900, async () => {
    await publishLiveFigures(page);
    await routeDeskSettings(page, 'trade.watchlists', [listOf('majors', 'Majors', ['ETH-PERP', 'XSTK-PERP', 'BTC-PERP', 'BTC-USDC'])]);
  });
  const panel = page.getByTestId('perps-markets');
  const dump = () => panel.evaluate((el) => {
    const rect = (n) => { const r = n.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((x) => Math.round(x * 10) / 10); };
    const words = (n) => { const r = document.createRange(); r.selectNodeContents(n); const b = r.getBoundingClientRect(); return [b.left, b.right].map((x) => Math.round(x * 10) / 10); };
    const scroll = el.querySelector('.lt-table-scroll');
    return { panel: rect(el), list: rect(el.querySelector('[data-testid="venue-contract-list"]') ?? el), scroll: scroll && [scroll.clientWidth, scroll.scrollWidth, scroll.clientHeight, scroll.scrollHeight],
      th: [...el.querySelectorAll('thead th')].map((n) => { const s = getComputedStyle(n); return [n.dataset.colKey, rect(n)[0], rect(n)[2], words(n), s.minInlineSize, s.paddingLeft, s.paddingRight, s.width]; }),
      rows: [...el.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((n) => { const s = getComputedStyle(n); return [rect(n)[0], rect(n)[2], words(n), s.paddingLeft, s.paddingRight]; })) };
  });
  say('venue ' + W1, await dump());
  await panel.getByTestId('perps-watchlist-switch').click();
  await page.getByRole('menuitemradio', { name: 'Majors' }).click();
  await expect(panel.locator('tbody tr[data-symbol]')).toHaveCount(4);
  say('majors ' + W1, await dump());
  await panel.locator('tbody tr[data-symbol]').nth(1).hover();
  say('keys ' + W1, await panel.locator('tbody tr[data-symbol]').nth(1).locator('.pdm-row-keys').evaluate((n) => { const r = n.getBoundingClientRect(); return [r.left, r.width, getComputedStyle(n).position, getComputedStyle(n.parentElement).position]; }));
  await pic(page, 'watch-' + W1);
});
test('dbg tabs', async ({ page }) => {
  await openTradeDesk(page, 1440, 900);
  const blotter = page.getByTestId('perps-blotter');
  say('tabs', await blotter.locator('.pd-blotter').evaluate((el) => {
    const row = el.querySelector(':scope > .lit-segmented'); const s = getComputedStyle(row); const b = getComputedStyle(el);
    return { blotter: el.getBoundingClientRect().width, inner: el.clientWidth, container: b.containerType, cname: b.containerName, bpad: [b.paddingLeft, b.paddingRight], attr: [...row.attributes].map((a) => a.name + '=' + a.value), gap: s.columnGap, pad: s.padding, client: row.clientWidth, scroll: row.scrollWidth, keys: [...row.children].map((k) => { const r = k.getBoundingClientRect(); const ks = getComputedStyle(k); return [k.textContent, r.left, r.width, ks.paddingLeft, ks.fontSize, ks.letterSpacing]; }) };
  }));
  await pic(page, 'trade-1440');
  const chart = page.getByTestId('perps-chart').first();
  await chart.getByTestId('perps-chart-studies').click();
  say('fly', await page.getByTestId('perps-fly-studies').locator('.lo-fly-title').evaluate((el) => {
    const out = [];
    const walk = (rules, path) => { for (const r of rules) { if (r.selectorText !== undefined) { let full = path ? r.selectorText.replaceAll('&', ':is(' + path + ')') : r.selectorText; if (path && !r.selectorText.includes('&')) full = ':is(' + path + ') ' + r.selectorText; try { if (r.style?.fontWeight && el.matches(full)) out.push([full.slice(0, 200), r.style.fontWeight]); } catch { out.push(['bad ' + full.slice(0, 90)]); } if (r.cssRules?.length) walk(r.cssRules, full); } else if (r.cssRules) walk(r.cssRules, path); } };
    for (const sheet of document.styleSheets) { try { walk(sheet.cssRules, ''); } catch { out.push('sheet'); } }
    const up = []; for (let n = el; n; n = n.parentElement) up.push(n.tagName + '.' + String(n.className).slice(0, 60));
    return { weight: getComputedStyle(el).fontWeight, out, up };
  }));
});
test('dbg drag', async ({ page }) => {
  page.on('pageerror', (e) => say('pageerror', String(e.stack ?? e).slice(0, 3000)));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) say('console', m.text().slice(0, 3000)); });
  page.on('framenavigated', (f) => say('nav', f.url()));
  await openDesk(page, 1440, 900);
  await hold(page, 'perps-account');
  await over(page, 'perps-markets', 0.5, 0.5);
  await page.mouse.up();
  await expectWhole(page);
  say('canvas after swap', await page.locator('.sm-canvas').evaluate((n) => [n.className, n.clientWidth, n.clientHeight]));
  say('cells', await cells(page));
  const canvas = await page.locator('.sm-canvas').boundingBox();
  await hold(page, 'perps-blotter');
  say('canvas while held', await page.locator('.sm-canvas').evaluate((n) => [n.className, n.clientWidth, n.clientHeight]));
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + 3, { steps: 8 });
  await page.waitForTimeout(1500);
  await pic(page, 'drag-1440-held');
  say('body', await page.locator('body').evaluate((n) => n.innerText.slice(0, 1500)));
  say('said', await page.getByTestId('perps-drag-said').textContent({ timeout: 3000 }));
  await pic(page, 'drag-1440');
  say('at', await page.getByTestId('perps-blotter').evaluate((panel) => {
    const head = panel.querySelector('.pd-panel-head'); const box = head.getBoundingClientRect(); const out = [];
    for (let x = box.left + 2; x < box.left + 90; x += 4) { const el = document.elementFromPoint(x, box.top + box.height / 2); out.push([Math.round(x), el?.tagName + '.' + String(el?.className?.baseVal ?? el?.className).slice(0, 40)]); }
    return out;
  }));
});
test('dbg hover', async ({ page }) => {
  await openDesk(page, 1710, 985);
  const searchKeys = page.locator('[data-testid="perps-market-search-open"]');
  await searchKeys.first().hover({ force: true });
  await page.mouse.down();
  await page.mouse.move(1, 1);
  await page.mouse.up();
  await pic(page, 'hover-1710');
  const keys = page.locator('.pd .pd-panel-head .lt-table-key');
  say('keys', await keys.evaluateAll((all) => all.map((el) => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return [el.closest('.pd-panel').dataset.type, r.left, r.top, r.width, r.height, top?.tagName + '.' + String(top?.className?.baseVal ?? top?.className), document.querySelectorAll('[role="dialog"],[role="menu"],[role="listbox"]').length]; })));
  await keys.first().hover({ force: true });
  say('hover', await keys.first().evaluate((el) => [getComputedStyle(el).backgroundImage, el.matches(':hover'), el.disabled]));
});
