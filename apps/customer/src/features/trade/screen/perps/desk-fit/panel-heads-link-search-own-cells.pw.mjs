import { connectDeskWallet, deskRoles, keepOwnDesk, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

test('desk at 1710x985: each panel head holds its link square and its market search as keys of their own, level and apart', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1710, height: 985 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await keepOwnDesk(page);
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
  const { control, pad } = await deskRoles(page);
  for (const h of heads) {
    const at = JSON.stringify(h);
    expect(h.link.width, at).toBeCloseTo(control, 0);
    expect(h.link.top, at).toBeGreaterThanOrEqual(h.head.top - 0.5);
    expect(h.link.bottom, at).toBeLessThanOrEqual(h.head.bottom + 0.5);
    expect(Math.abs(h.chip.left + h.chip.width / 2 - h.link.left - h.link.width / 2), at).toBeLessThanOrEqual(1);
    expect(h.chip.mid, at).toBeCloseTo(h.head.top + h.head.inner / 2, 0);
    if (!h.search) continue;
    expect(h.search.left, at).toBeGreaterThanOrEqual(h.link.left + h.link.width - 0.5);
    expect(h.search.left, at).toBeLessThanOrEqual(h.link.left + h.link.width + pad);
    expect(h.search.top, at).toBeGreaterThanOrEqual(h.head.top - 0.5);
    expect(h.search.bottom, at).toBeLessThanOrEqual(h.head.bottom + 0.5);
  }
});
