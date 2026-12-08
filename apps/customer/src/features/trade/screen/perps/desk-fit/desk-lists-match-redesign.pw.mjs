// The desk's lists as the redesign draws them (intafaced issue 13014), measured in a production build on the demo world
// (perps-fit.playwright.config.mjs): the positions and recent orders 16px in from their panel's edge with the first
// header's words 8px further in, the empty list's 16x20 icon and 24px bold key, the watchlist's chosen row tinted 13% in
// its panel's link colour with a 13px quiet rank, and the market search 324.5px wide, 4px under the column's head, one
// key in its field, 24px bold chips 4px apart, 13px bold group titles in the first text colour, names in the second and
// symbols at 400. At a computer's two sizes and on a phone, nothing of them is cut.
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
import { connectDeskWallet, node, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

const REFUSAL = { code: 'desk_lists_fit.no_answer', message: 'The demo world has no answer for this call.' };
const COMPUTERS = [
  [1440, 900],
  [1710, 985],
];

useDemoNode();

async function openDesk(page, width, height, { wallet = true } = {}) {
  await page.setViewportSize({ width, height });
  await prepareDemoPage(page, { signedIn: true, ...(wallet ? { node: node.url } : {}), refusal: REFUSAL });
  await page.goto('/trade/futures');
  if (wallet) await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
}

/** A colour as the page draws it: a probe given `value` as its colour, inside `el`, so the panel's own tokens apply. */
function drawn(el, value, property = 'color') {
  const probe = document.createElement('span');
  probe.style.setProperty(property, value);
  el.append(probe);
  const out = getComputedStyle(probe).getPropertyValue(property);
  probe.remove();
  return out;
}

/** Where an element's words start, and whether any of it or its parts is cut. */
function words(el) {
  const range = document.createRange();
  range.selectNodeContents(el);
  const r = range.getBoundingClientRect();
  return { start: r.left, end: r.right, cut: [el, ...el.querySelectorAll('*')].some((e) => e.scrollWidth > e.clientWidth + 0.5) };
}

for (const [width, height] of COMPUTERS) {
  test(`desk at ${width}x${height}: positions start 16px in from their panel, the first header's words 8px further in`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    const blotter = page.getByTestId('perps-blotter');
    await expect(blotter.locator('tr[data-symbol="BTC-PERP"]').first()).toBeVisible();
    const seen = await blotter.evaluate((root, source) => {
      const words = new Function(`return ${source}`)();
      const box = root.closest('.pd-panel');
      // The panel's inner edge: inside its hairline.
      const panelStart = box.getBoundingClientRect().left + box.clientLeft;
      const table = root.querySelector('[data-testid="venue-positions"] .lt-table');
      const cell = table.querySelector('tbody tr td:first-child');
      const head = table.querySelector('thead th:first-child .lt-sort');
      return { panelStart, cell: words(cell), head: words(head) };
    }, words.toString());
    expect(seen.cell.start - seen.panelStart, JSON.stringify(seen)).toBeCloseTo(16, 0);
    expect(seen.head.start - seen.cell.start, JSON.stringify(seen)).toBeCloseTo(8, 0);
    expect(seen.head.cut, JSON.stringify(seen)).toBe(false);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/lists-${width}.png` });
  });

  test(`desk at ${width}x${height}: the watchlist starts 16px in, the chosen market tinted 13% in its panel's link colour, its rank 13px and quiet`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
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
        // The row and each of its cells, which the kit fills on their own.
        fills: [...new Set([row, ...row.querySelectorAll('td')].map((el) => getComputedStyle(el).backgroundColor))],
        tint: drawn(row, `color-mix(in srgb, var(${link}) 13%, var(--lit-solid-bg))`, 'background-color'),
        rankSize: parseFloat(getComputedStyle(rank).fontSize),
        rankColour: getComputedStyle(rank).color,
        quiet: drawn(rank, 'var(--lit-text-3)'),
      };
    }, drawn.toString());
    expect(seen.inset, JSON.stringify(seen)).toBeCloseTo(16, 0);
    expect(seen.group, JSON.stringify(seen)).not.toBe('none');
    expect(seen.fills, JSON.stringify(seen)).toEqual([seen.tint]);
    expect(seen.rankSize).toBeCloseTo(13, 1);
    expect(seen.rankColour).toBe(seen.quiet);
  });

  test(`desk at ${width}x${height}: the market search is the redesign's, its one key clearing then closing, nothing cut`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-market-search-open').click();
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
          under: box.top - head.bottom,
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
    expect(seen.under, all).toBeCloseTo(4, 0);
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

    // Typed into, the one key clears; with nothing typed, the same key closes the search.
    const field = search.getByRole('textbox', { name: 'Search markets', exact: true });
    await field.fill('eth');
    await expect(search.locator('.pdm-search-field button')).toHaveCount(1);
    await search.getByRole('button', { name: 'Clear search', exact: true }).click();
    await expect(field).toHaveValue('');
    await search.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(search).toHaveCount(0);
  });
}

for (const [width, height] of [...COMPUTERS, [390, 844]]) {
  test(`desk at ${width}x${height} with no position: the empty list's 16x20 icon and its 24px bold key, whole`, async ({ page }) => {
    await openDesk(page, width, height, { wallet: false });
    if (width < 1024) await showPart(page, 'Positions');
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
  const open = page.getByTestId('perps-market-search-open');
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
