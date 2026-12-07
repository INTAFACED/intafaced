import { renderToString } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { LinksView, createLinkInputSchema, linkState } from './Links';
import type { BusinessPayApi } from '../../pay-api';
const pay = { access: () => ({ ok: false, reason: 'forbidden', message: 'TEST' }) } as unknown as BusinessPayApi;
const link = {
  id: '11111111-1111-4111-8111-111111111111',
  label: 'TEST workshop',
  prefix: 'TEST-prefix',
  amount: '9007199254740993.000000000000000001',
  currency: 'USDT',
  active: true,
  expiresAt: '2099-10-16T00:00:00Z',
  maxUses: 3,
  uses: 1,
  createdAt: '2026-10-16T00:00:00Z',
};
const props = { pay, merchantId: 'TEST', retry: () => {}, loadedAt: '2026-10-16T00:00:00Z', limit: 25, more: () => {} };
it('derives expiry, exhaustion and disabled status without treating an unreadable expiry as usable', () => {
  const now = Date.parse('2026-10-16T00:00:00Z');
  expect(linkState(link, now)).toBe('active');
  expect(linkState({ ...link, active: false }, now)).toBe('inactive');
  expect(linkState({ ...link, expiresAt: '2026-10-15T00:00:00Z' }, now)).toBe('expired');
  expect(linkState({ ...link, uses: 3 }, now)).toBe('exhausted');
  expect(linkState({ ...link, expiresAt: null }, now)).toBe('unknown');
});
it('rejects invalid amounts and use caps; requires an asset for a fixed amount without inventing a default', () => {
  const input = { merchantId: link.id, label: 'TEST' };
  expect(createLinkInputSchema.safeParse(input).success).toBe(true);
  expect(createLinkInputSchema.safeParse({ ...input, amount: '1' }).success).toBe(false);
  expect(createLinkInputSchema.safeParse({ ...input, amount: '1', currency: 'USDT' }).success).toBe(true);
  expect(createLinkInputSchema.safeParse({ ...input, amount: '0', currency: 'USDT' }).success).toBe(false);
  expect(createLinkInputSchema.safeParse({ ...input, maxUses: 1.5 }).success).toBe(false);
  expect(createLinkInputSchema.safeParse({ ...input, maxUses: 1_000_001 }).success).toBe(false);
  // A catalogue price is named by its id; the service sets the amount and asset from it.
  expect(createLinkInputSchema.safeParse({ ...input, priceId: '33333333-3333-4333-8333-333333333333' }).success).toBe(true);
  expect(createLinkInputSchema.safeParse({ ...input, priceId: 'TEST price' }).success).toBe(false);
});
it('shows exact amounts and scoped loaded counts, with no placeholder card on a list that works', () => {
  const out = renderToString(<LinksView {...props} resource={{ status: 'ready', data: [link] }} />);
  expect(out).toContain('9,007,199,254,740,993.00');
  expect(out).toContain('1 shown from 1 link.');
  expect(out).toContain('1 of 3');
  expect(out).not.toMatch(/You’ll be able to/);
  expect(out).not.toContain('token=');
});
it('does not offer a real deactivate action without verified company authority', () => {
  const out = renderToString(<LinksView {...props} linkId={link.id} resource={{ status: 'ready', data: [link] }} />);
  expect(out).toMatch(/disabled=""[^>]*>Deactivate link/);
  expect(out).toContain('Only the account owner can create or turn off payment links.');
  // The address is shown only when the service sent it; until then the page says plainly that it can't be shown again.
  expect(out).toContain('Link address');
  expect(out).toContain('can’t be shown again');
  expect(out).not.toContain('can’t be filtered by payment link yet');
  expect(out).not.toContain('data-testid="link-address"');
  const withAddress = renderToString(
    <LinksView
      {...props}
      linkId={link.id}
      resource={{ status: 'ready', data: [{ ...link, checkoutUrl: 'https://checkout.test.invalid/pay/checkout?token=TEST-token' }] }}
    />,
  );
  expect(withAddress).toContain('data-testid="link-address"');
  expect(withAddress).toContain('https://checkout.test.invalid/pay/checkout?token=TEST-token');
  expect(withAddress).toContain('>Copy<');
  expect(withAddress).toContain('Open the link');
  expect(withAddress).toContain('QR code for the link address');
  expect(withAddress).not.toContain('can’t be shown again');
  const unsafe = renderToString(
    <LinksView
      {...props}
      linkId={link.id}
      resource={{ status: 'ready', data: [{ ...link, checkoutUrl: 'javascript:alert(1)' as never }] }}
    />,
  );
  // An address that is not http or https is never made clickable.
  expect(unsafe).not.toContain('javascript:');
  expect(unsafe).toContain('can’t be shown again');
});

it('takes an after-payment message or an https page only (M-adv-payments-core-19)', () => {
  const input = { merchantId: link.id, label: 'TEST' };
  const ok = (confirmation: unknown) => createLinkInputSchema.safeParse({ ...input, confirmation }).success;
  expect(ok({ kind: 'message', message: 'TEST thanks' })).toBe(true);
  expect(ok({ kind: 'message', message: '   ' })).toBe(false);
  expect(ok({ kind: 'message', message: 'x'.repeat(501) })).toBe(false);
  expect(ok({ kind: 'redirect', url: 'https://shop.example/thanks' })).toBe(true);
  expect(ok({ kind: 'redirect', url: 'http://shop.example/thanks' })).toBe(false);
  expect(ok({ kind: 'redirect', url: 'https://' })).toBe(false);
  expect(ok({ kind: 'redirect', url: 'javascript:alert(1)' })).toBe(false);
  // The same test as the service's URL parse: a host with a space does not pass here and fail there.
  expect(ok({ kind: 'redirect', url: 'https://shop example.com/thanks' })).toBe(false);
  expect(ok({ kind: 'redirect', url: 'HTTPS://shop.example/thanks' })).toBe(true);
});
