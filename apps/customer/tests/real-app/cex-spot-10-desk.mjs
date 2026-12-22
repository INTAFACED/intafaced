import { expect } from './journey.mjs';

// What J-cex-spot-10's two files on today's custodial desk read alike: a rate as written, an account's fills, the ticket.

/** `bps` as the desk and the fee page write a rate: 8 → "0.08%". */
export const pct = (bps) => `${Math.floor(bps / 100)}.${String(bps % 100).padStart(2, '0')}%`;

/** The account's own fills of order `id`, once the service has settled at least one. */
export async function fillsOf(client, symbol, id) {
  let fills = [];
  await expect
    .poll(
      async () => {
        const { status, body } = await client.get(`/api/v1/account/trades?symbol=${encodeURIComponent(symbol)}&limit=100`);
        expect(status).toBe(200);
        fills = (Array.isArray(body) ? body : (body.trades ?? [])).filter((f) => f.order === id);
        return fills.length;
      },
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0);
  return fills;
}

export const tab = (page, name) => page.locator('[role=tab]', { hasText: new RegExp(`^${name}$`) });
export const buyForm = (page) => page.locator('form[data-testid="dk-form"][data-side=buy]');
export const feeLine = (page) => buyForm(page).locator('[data-testid="dk-fees"] > span').first();

/** The desk's own order check for the next change the person makes; returns its body. */
export async function checkOf(page, act) {
  const answer = page.waitForResponse((r) => r.url().includes('/api/v1/orders/preview') && r.request().method() === 'POST');
  await act();
  const res = await answer;
  expect(res.status()).toBe(200);
  return res.json();
}
