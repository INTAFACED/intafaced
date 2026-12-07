import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { VenueConnection, VenueMadeWallet } from './venue-wallet-api';
import { AccountLinkNote, accountLinkOf } from './AccountLink';
import { venueWalletCopy } from './venue-wallet-copy';

/**
 * A browser wallet connected only in this browser is not yet the account's, so no testnet grant reaches it;
 * the wallet panels say so and lead to the one signed connection, and /wallet/venue switches network itself.
 */
const { t } = venueWalletCopy.forLocale('en');
const ADDRESS = '0x' + 'ab'.repeat(20);
const NOW = Date.parse('2026-11-27T10:00:00.000Z');
const conn = (over: Partial<VenueConnection>): VenueConnection =>
  ({ address: ADDRESS, status: 'live', expiresAt: '2026-11-28T10:00:00.000Z', ...over }) as VenueConnection;

describe('a browser wallet and the account (the grant needs the account’s record)', () => {
  it('reads the account’s own record of this wallet: none, live, expired (by the clock too) or blocked', () => {
    expect(accountLinkOf([], ADDRESS, NOW)).toBe('none');
    expect(accountLinkOf([conn({ address: '0x' + 'cd'.repeat(20) })], ADDRESS, NOW)).toBe('none');
    expect(accountLinkOf([conn({ address: ADDRESS.toUpperCase().replace('0X', '0x') })], ADDRESS, NOW)).toBe('live');
    expect(accountLinkOf([conn({ status: 'expired' })], ADDRESS, NOW)).toBe('expired');
    expect(accountLinkOf([conn({ expiresAt: '2026-11-27T09:59:59.000Z' })], ADDRESS, NOW)).toBe('expired');
    expect(accountLinkOf([conn({ status: 'blocked' })], ADDRESS, NOW)).toBe('blocked');
  });

  it('the wallet the account made reads the server’s verdict: a disconnected one is not connected, as the check refuses it (#13081)', () => {
    const made = (status: VenueMadeWallet['status']): VenueMadeWallet => ({ address: ADDRESS.toUpperCase().replace('0X', '0x'), status });
    // Live with no signed connection, as svc-protocol's check admits the account's own made wallet.
    expect(accountLinkOf([], ADDRESS, NOW, made('live'))).toBe('live');
    // Disconnected: status lists no row for it, and the line says not connected, with the link to connect it again.
    expect(accountLinkOf([], ADDRESS, NOW, made('disconnected'))).toBe('none');
    expect(
      renderToStaticMarkup(<AccountLinkNote link={accountLinkOf([], ADDRESS, NOW, made('disconnected'))} href="/wallet/venue" t={t} />),
    ).not.toContain('Connected to your account');
    expect(accountLinkOf([], ADDRESS, NOW, made('blocked'))).toBe('blocked');
    // A live made wallet with an expired signed connection is still live; a blocked row stays blocked.
    expect(accountLinkOf([conn({ status: 'expired' })], ADDRESS, NOW, made('live'))).toBe('live');
    expect(accountLinkOf([conn({ status: 'blocked' })], ADDRESS, NOW, made('live'))).toBe('blocked');
    // Another wallet's verdict says nothing about this one: its own record decides.
    expect(accountLinkOf([conn({})], ADDRESS, NOW, { address: '0x' + 'cd'.repeat(20), status: 'disconnected' })).toBe('live');
    expect(accountLinkOf([], ADDRESS, NOW, { address: '0x' + 'cd'.repeat(20), status: 'live' })).toBe('none');
  });
});
