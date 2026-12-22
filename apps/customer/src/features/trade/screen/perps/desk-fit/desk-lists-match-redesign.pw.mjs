import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
import { connectDeskWallet, node, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

const REFUSAL = { code: 'desk_lists_fit.no_answer', message: 'The demo world has no answer for this call.' };
const COMPUTERS = [
  [1440, 900],
  [1710, 985],
];

useDemoNode();

async function openDesk(page, width, height, { wallet = true, path = '/trade/futures' } = {}) {
  await page.setViewportSize({ width, height });
  await prepareDemoPage(page, { signedIn: true, ...(wallet ? { node: node.url } : {}), refusal: REFUSAL });
  await page.goto(path);
  if (wallet) await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
}

function drawn(el, value, property = 'color') {
  const probe = document.createElement('span');
  probe.style.setProperty(property, value);
  el.append(probe);
  const out = getComputedStyle(probe).getPropertyValue(property);
  probe.remove();
  return out;
}

function words(el) {
  const range = document.createRange();
  range.selectNodeContents(el);
  const r = range.getBoundingClientRect();
  return { start: r.left, end: r.right, cut: [el, ...el.querySelectorAll('*')].some((e) => e.scrollWidth > e.clientWidth + 0.5) };
}

for (const [width, height] of COMPUTERS) {
  test(`desk at ${width}x${height}: positions start 12px in from their panel, the first header's words over them`, async ({ page }) => {
    await openDesk(page, width, height);
    const blotter = page.getByTestId('perps-blotter');
    await expect(blotter.locator('tr[data-symbol="BTC-PERP"]').first()).toBeVisible();
    const seen = await blotter.evaluate((root, source) => {
      const words = new Function(`return ${source}`)();
      const box = root.closest('.pd-panel');
      const panelStart = box.getBoundingClientRect().left + box.clientLeft;
      const table = root.querySelector('[data-testid="venue-positions"] .lt-table');
      const cell = table.querySelector('tbody tr td:first-child');
      const head = table.querySelector('thead th:first-child .lt-sort');
      return { panelStart, cell: words(cell), head: words(head) };
    }, words.toString());
    expect(seen.cell.start - seen.panelStart, JSON.stringify(seen)).toBeGreaterThanOrEqual(11.5);
    expect(seen.cell.start - seen.panelStart, JSON.stringify(seen)).toBeLessThanOrEqual(13.5);
    expect(seen.head.start - seen.cell.start, JSON.stringify(seen)).toBeCloseTo(0, 0);
    expect(seen.head.cut, JSON.stringify(seen)).toBe(false);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/lists-${width}.png` });
  });

  test(`desk at ${width}x${height}: the watchlist starts 10px in, the chosen market tinted 8% in its panel's link colour with a 2px mark, its rank 13px and quiet`, async ({
    page,
  }) => {
    await openDesk(page, width, height, { path: '/trade/futures?layout=trade' });
    const list = page.getByTestId('venue-contract-list');
    const chosen = list.locator('tbody tr[data-selected]');
    await expect(chosen).toHaveCount(1);
    const seen = await chosen.evaluate((row, source) => {
      const drawn = new Function(`return ${source}`)();
      const panel = row.closest('.pd-panel');
      const group = panel.querySelector('.color-chip').getAttribute('data-group');
      const link = { 1: '--lit-link-3', 2: '--lit-link-2', 3: '--lit-link-1', 4: '--lit-link-4' }[group];
      const rank = row.querySelector('.lt-market-rank');
      const cell = row.querySelector('td:first-child');
      const range = document.createRange();
      range.selectNodeContents(cell);
      return {
        inset: range.getBoundingClientRect().left - panel.getBoundingClientRect().left - panel.clientLeft,
        group,
        fills: [...new Set([row, ...row.querySelectorAll('td')].map((el) => getComputedStyle(el).backgroundColor))],
        tint: drawn(row, `color-mix(in srgb, var(${link}) 8%, transparent)`, 'background-color'),
        mark: getComputedStyle(row).boxShadow,
        link: drawn(row, `var(${link})`),
        rankSize: parseFloat(getComputedStyle(rank).fontSize),
        rankColour: getComputedStyle(rank).color,
        quiet: drawn(rank, 'var(--lit-text-3)'),
      };
    }, drawn.toString());
    expect(seen.inset, JSON.stringify(seen)).toBeCloseTo(10, 0);
    expect(seen.group, JSON.stringify(seen)).not.toBe('none');
    expect(
      seen.fills.filter((fill) => fill !== 'rgba(0, 0, 0, 0)'),
      JSON.stringify(seen),
    ).toEqual([seen.tint]);
    expect(seen.mark, JSON.stringify(seen)).toBe(`${seen.link} 2px 0px 0px 0px inset`);
    expect(seen.rankSize).toBeCloseTo(13, 1);
    expect(seen.rankColour).toBe(seen.quiet);
  });

  test(`desk at ${width}x${height}: the market search is the redesign's, its one key clearing then closing, nothing cut`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-watchlist-add').click();
    const search = page.getByRole('dialog', { name: 'Search markets' });
    await expect(search.locator('.pdm-hit').first()).toBeVisible();
    const seen = await search.evaluate(
      (popup, source) => {
        const drawn = new Function(`return ${source.drawn}`)();
        const words = new Function(`return ${source.words}`)();
        const head = document.querySelector('[data-testid="perps-markets"] .pdm-head').getBoundingClientRect();
        const box = popup.getBoundingClientRect();
        const chips = [...popup.querySelectorAll('.pdm-chips button')];
        const title = popup.querySelector('.pdm-group-title');
        const symbol = popup.querySelector('.pdm-hit-symbol');
        const kind = popup.querySelector('.pdm-hit-kind');
        return {
          width: box.width,
          top: box.top,
          expectedTopOnPixelGrid: Math.round((head.top - 4 - box.height) * devicePixelRatio) / devicePixelRatio,
          inWindow: box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
          fieldKeys: [...popup.querySelectorAll('.pdm-search-field button')].map((b) => b.getAttribute('aria-label')),
          chips: chips.map((c) => ({
            h: c.getBoundingClientRect().height,
            size: Math.round(parseFloat(getComputedStyle(c).fontSize)),
            weight: getComputedStyle(c).fontWeight,
            ...words(c),
          })),
          chipGaps: chips.slice(1).map((c, i) => c.getBoundingClientRect().left - chips[i].getBoundingClientRect().right),
          title: {
            size: Math.round(parseFloat(getComputedStyle(title).fontSize)),
            weight: getComputedStyle(title).fontWeight,
            colour: getComputedStyle(title).color,
          },
          first: drawn(title, 'var(--lit-text-1)'),
          kind: getComputedStyle(kind).color,
          second: drawn(kind, 'var(--lit-text-2)'),
          symbolWeight: getComputedStyle(symbol).fontWeight,
          kindWeight: getComputedStyle(kind).fontWeight,
          rowHeight: popup.querySelector('.pdm-hit').getBoundingClientRect().height,
        };
      },
      { drawn: drawn.toString(), words: words.toString() },
    );
    const all = JSON.stringify(seen);
    expect(seen.width, all).toBeCloseTo(324.5, 0);
    expect(seen.top, `the watchlist stays in view under its search: ${all}`).toBe(seen.expectedTopOnPixelGrid);
    expect(seen.inWindow, all).toBe(true);
    expect(seen.fieldKeys).toEqual(['Close']);
    for (const chip of seen.chips) {
      expect(chip.h, all).toBeCloseTo(24, 0);
      expect([chip.size, chip.weight, chip.cut], all).toEqual([13, '700', false]);
    }
    for (const gap of seen.chipGaps) expect(gap, all).toBeCloseTo(4, 0);
    expect(seen.title, all).toEqual({ size: 13, weight: '700', colour: seen.first });
    expect(seen.kind, all).toBe(seen.second);
    expect(seen.symbolWeight, all).toBe('400');
    expect(seen.kindWeight, all).toBe('400');
    expect(seen.rowHeight, all).toBeCloseTo(32, 0);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/search-${width}.png` });

    const field = search.getByRole('combobox', { name: 'Search markets', exact: true });
    await field.fill('eth');
    await expect(search.locator('.pdm-search-field button')).toHaveCount(1);
    await search.getByRole('button', { name: 'Clear search', exact: true }).click();
    await expect(field).toHaveValue('');
    await search.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(search).toHaveCount(0);
  });
}

for (const [width, height] of COMPUTERS)
  test(`desk at ${width}x${height} with no position: one 40px row under the headings, its 26px key whole at the end`, async ({ page }) => {
    await openDesk(page, width, height, { wallet: false });
    const empty = page.getByTestId('perps-empty-positions');
    await expect(empty).toBeVisible();
    const seen = await empty.evaluate((root, source) => {
      const words = new Function(`return ${source}`)();
      const key = root.querySelector('button');
      const text = root.querySelector('p');
      const [row, k, said] = [root, key, text].map((el) => el.getBoundingClientRect());
      const panel = root.closest('section.pd-panel').getBoundingClientRect();
      return {
        row: row.height,
        icons: root.querySelectorAll('svg').length,
        text: [Math.round(parseFloat(getComputedStyle(text).fontSize)), getComputedStyle(text).fontWeight],
        start: said.left - panel.left,
        end: panel.right - k.right,
        key: k.height,
        cut: words(key).cut,
      };
    }, words.toString());
    const all = JSON.stringify(seen);
    expect([seen.row, seen.key].map(Math.round), all).toEqual([40, 26]);
    expect([seen.text, seen.icons, seen.cut], all).toEqual([[12, '470'], 0, false]);
    for (const inset of [seen.start, seen.end]) expect(Math.abs(inset - 12), all).toBeLessThanOrEqual(1.5);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/empty-${width}.png` });
  });

for (const [width, height] of [[390, 844]]) {
  test(`desk at ${width}x${height} with no position: the empty list's 16x20 icon and its 24px bold key, whole`, async ({ page }) => {
    await openDesk(page, width, height, { wallet: false });
    await showPart(page, 'Positions');
    const empty = page.getByTestId('perps-empty-positions');
    await expect(empty).toBeVisible();
    await empty.scrollIntoViewIfNeeded();
    const seen = await empty.evaluate((root, source) => {
      const words = new Function(`return ${source}`)();
      const icon = root.querySelector('.pd-empty-icon').getBoundingClientRect();
      const key = root.querySelector('button');
      const k = key.getBoundingClientRect();
      return {
        icon: [icon.width, icon.height],
        key: {
          h: k.height,
          size: Math.round(parseFloat(getComputedStyle(key).fontSize)),
          weight: getComputedStyle(key).fontWeight,
          inWindow: k.left >= 0 && k.right <= innerWidth,
        },
        words: words(key),
      };
    }, words.toString());
    const all = JSON.stringify(seen);
    expect(seen.icon[0], all).toBeCloseTo(16, 0);
    expect(seen.icon[1], all).toBeCloseTo(20, 0);
    expect(seen.key.h, all).toBeCloseTo(24, 0);
    expect([seen.key.size, seen.key.weight, seen.key.inWindow, seen.words.cut], all).toEqual([13, '700', true, false]);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/empty-${width}.png` });
  });
}

test('desk at 390x844: the market search lies whole in the window, its chips and its one key uncut', async ({ page }) => {
  await openDesk(page, 390, 844);
  await showPart(page, 'Markets');
  const open = page.getByTestId('perps-watchlist-add');
  await open.scrollIntoViewIfNeeded();
  await open.click();
  const search = page.getByRole('dialog', { name: 'Search markets' });
  await expect(search.locator('.pdm-hit').first()).toBeVisible();
  const seen = await search.evaluate((popup, source) => {
    const words = new Function(`return ${source}`)();
    const box = popup.getBoundingClientRect();
    return {
      inWindow: box.left >= 0 && box.right <= innerWidth,
      parts: [...popup.querySelectorAll('.pdm-search-field button, .pdm-chips button, .pdm-group-title, .pdm-hit-open')].map((el) => {
        const r = el.getBoundingClientRect();
        return {
          text: el.textContent.trim() || el.getAttribute('aria-label'),
          inside: r.left >= box.left - 0.5 && r.right <= box.right + 0.5,
          cut: words(el).cut,
        };
      }),
    };
  }, words.toString());
  expect(seen.inWindow, JSON.stringify(seen)).toBe(true);
  for (const part of seen.parts) expect([part.text, part.inside, part.cut]).toEqual([part.text, true, false]);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/search-390.png` });
});
