import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The redesign's panel head, as its workspace picture draws it: the link square sits in a cell 45 wide,
// 17 in from the tile's edge and centred, closed by a divider the head's full height; the market search follows in a
// cell of its own, its magnifier 9 in, closed by a divider too when it shows a market (panel-head-blank-search-draws-no-divider
// holds which). Every panel with a market, the chart included.
test('desk at 1710x985: each panel head holds its link square and its market search in cells of their own', async ({ page }) => {
  await page.setViewportSize({ width: 1710, height: 985 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  await expect(page.getByTestId('perps-chart').locator('.pd-head-search')).toBeVisible();

  const heads = await page.evaluate(() =>
    [...document.querySelectorAll('.pd-panel')].flatMap((panel) => {
      const head = panel.querySelector(':scope > .pd-panel-head');
      const link = head?.querySelector(':scope > .pd-head-link');
      if (!head || !link) return [];
      const box = (el) => el.getBoundingClientRect();
      const divider = (el) => {
        const style = getComputedStyle(el);
        return { width: style.borderInlineEndWidth, style: style.borderInlineEndStyle };
      };
      const search = head.querySelector(':scope > .pd-head-search');
      const glass = search?.querySelector('svg');
      return [
        {
          id: panel.dataset.testid,
          type: panel.dataset.type,
          tile: { left: box(panel).left },
          head: { top: box(head).top, bottom: box(head).bottom, inner: head.clientHeight },
          link: { left: box(link).left, width: box(link).width, top: box(link).top, bottom: box(link).bottom, divider: divider(link) },
          // The square itself, whether the cell holds it alone or inside the key that opens its groups.
          chip: {
            left: box(link.querySelector('.color-chip')).left,
            width: box(link.querySelector('.color-chip')).width,
            mid: (box(link.querySelector('.color-chip')).top + box(link.querySelector('.color-chip')).bottom) / 2,
          },
          search: search
            ? {
                left: box(search).left,
                top: box(search).top,
                bottom: box(search).bottom,
                divider: divider(search),
                narrowed: !!search.querySelector('.pd-narrowed'),
                glass: glass ? box(glass).left : null,
              }
            : null,
        },
      ];
    }),
  );
  expect(heads.map((h) => h.id)).toContain('perps-chart');
  for (const h of heads) {
    const at = JSON.stringify(h);
    expect(h.link.left - h.tile.left, at).toBeCloseTo(0, 0);
    expect(h.link.width, at).toBeCloseTo(45, 0);
    expect(h.link.divider, at).toEqual({ width: '1px', style: 'solid' });
    // The divider runs the head's full height, above its rule.
    expect(h.link.top, at).toBeCloseTo(h.head.top, 0);
    expect(h.link.bottom - h.link.top, at).toBeCloseTo(h.head.inner, 0);
    expect(h.chip.left - h.tile.left, at).toBeCloseTo(17, 0);
    expect(h.chip.width, at).toBeCloseTo(12, 0);
    expect(h.chip.mid, at).toBeCloseTo(h.head.top + h.head.inner / 2, 0);
    if (!h.search) continue;
    expect(h.search.left, at).toBeCloseTo(h.link.left + h.link.width, 0);
    const showsMarket = ['chart', 'asset', 'option-chain'].includes(h.type) || h.search.narrowed;
    if (showsMarket) expect(h.search.divider, at).toEqual({ width: '1px', style: 'solid' });
    expect(h.search.bottom - h.search.top, at).toBeCloseTo(h.head.inner, 0);
    expect(h.search.glass - h.search.left, at).toBeCloseTo(9, 0);
  }
});
