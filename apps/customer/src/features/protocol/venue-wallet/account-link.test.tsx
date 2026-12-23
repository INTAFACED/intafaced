import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { VenueConnection, VenueMadeWallet } from './venue-wallet-api';
import { AccountLinkNote, accountLinkOf } from './AccountLink';
import { venueWalletCopy } from './venue-wallet-copy';

const { t } = venueWalletCopy.forLocale('en');
const ADDRESS = '0x' + 'ab'.repeat(20);
const NOW = Date.parse('2026-11-27T10:00:00.000Z');
const conn = (over: Partial<VenueConnection>): VenueConnection =>
  ({ address: ADDRESS, status: 'live', expiresAt: '2026-11-28T10:00:00.000Z', ...over }) as VenueConnection;

describe('a browser wallet and the account (the grant needs the account’s record)', () => {
  it('the wallet the account made reads the server’s verdict: a disconnected one is not connected, as the check refuses it (#13081)', () => {
    const made = (status: VenueMadeWallet['status']): VenueMadeWallet => ({ address: ADDRESS.toUpperCase().replace('0X', '0x'), status });
    expect(accountLinkOf([], ADDRESS, NOW, made('live'))).toBe('live');
    expect(accountLinkOf([], ADDRESS, NOW, made('disconnected'))).toBe('none');
    expect(
      renderToStaticMarkup(<AccountLinkNote link={accountLinkOf([], ADDRESS, NOW, made('disconnected'))} href="/wallet/venue" t={t} />),
    ).not.toContain('Connected to your account');
    expect(accountLinkOf([], ADDRESS, NOW, made('blocked'))).toBe('blocked');
    expect(accountLinkOf([conn({ status: 'expired' })], ADDRESS, NOW, made('expired'))).toBe('expired');
    expect(accountLinkOf([conn({ status: 'expired' })], ADDRESS, NOW, made('live'))).toBe('live');
    expect(accountLinkOf([conn({ status: 'blocked' })], ADDRESS, NOW, made('live'))).toBe('blocked');
    expect(accountLinkOf([conn({})], ADDRESS, NOW, { address: '0x' + 'cd'.repeat(20), status: 'disconnected' })).toBe('live');
    expect(accountLinkOf([], ADDRESS, NOW, { address: '0x' + 'cd'.repeat(20), status: 'live' })).toBe('none');
  });
});
