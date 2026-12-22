import { expect } from '@playwright/test';
import { connectDeskWallet, openDesk } from './desk-fit.test-util.mjs';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';

const SHARED = new Set(['trade.desk.settings', 'trade.desk.layouts']);
const SLOW_START = { timeout: 45_000 };

export function accountStore() {
  const records = new Map();
  const route = async (page) => {
    await page.route(/\/api\/identity\/trpc\/preferences\.(get|set)(\?|$)/, (route) => {
      const url = new URL(route.request().url());
      const read = url.pathname.endsWith('/preferences.get');
      const body = read ? JSON.parse(url.searchParams.get('input') ?? '{}') : JSON.parse(route.request().postData() ?? '{}');
      const { namespace } = body;
      if (!SHARED.has(namespace)) return route.fallback();
      const held = records.get(namespace) ?? { version: 0, value: null };
      const next = read ? held : { version: held.version + 1, value: body.value ?? null };
      if (!read) records.set(namespace, next);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ result: { data: { namespace, ...next, ...(read ? {} : { outcome: 'stored' }) } } }),
      });
    });
  };
  const kept = () => records.get('trade.desk.layouts')?.value?.perps ?? { layouts: [], active: null };
  return { route, saved: () => JSON.stringify(kept()), opens: () => kept().layouts.find((one) => one.id === kept().active)?.name ?? null };
}

export const settled = (page) =>
  page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

export async function connected(page) {
  const connect = page.getByRole('button', { name: 'Connect Demo Wallet' }).first();
  const positions = page.getByTestId('venue-positions').locator('tbody tr[data-symbol]').first();
  await expect(connect.or(positions).first()).toBeVisible(SLOW_START);
  if (await connect.isVisible()) await connectDeskWallet(page);
  await expect(positions).toBeVisible(SLOW_START);
  await settled(page);
}

export async function openLinkedDesk(page, width, height, answers, path) {
  await openDesk(page, width, height, answers, path);
  await connected(page);
}

export const shot = async (page, name) => {
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}.png` });
};
