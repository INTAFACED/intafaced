import { describe, expect, it } from 'vitest';
import { readVenueFigure, type SummaryRead } from './VenueWalletRoom';
import { createVenueAccountApi } from './venue-account-api';
import { venueWalletCopy } from './venue-wallet-copy';
import { createVenueWalletApi } from './venue-wallet-api';
import type { ApiClient } from '../../../shared/api';

/** J-wallet-09: every refusal the venue room can meet reads in the room's own words, with its code as the reference. */
const { t } = venueWalletCopy.forLocale('en');

describe('the connection check before a signed venue action', () => {
  /** An ApiClient whose call answers `body` through the call's own record, as the real client parses an answer. */
  const answering = (body: unknown) =>
    ({
      call: async (record: { output: { safeParse: (v: unknown) => { success: boolean } } }) =>
        record.output.safeParse(body).success ? { ok: true, data: body } : { ok: false, reason: 'uncertain', message: 'unparsed' },
    }) as unknown as ApiClient;

  it('takes svc-protocol’s live answer (J-wallet-09 #3: a never-schema read every live answer as uncertain)', async () => {
    const live = { address: '0x' + 'a'.repeat(40), action: 'deposit', live: true, expiresAt: '2026-11-09T14:50:13.000Z' };
    expect(await createVenueWalletApi(answering(live)).authorize(live.address, 'deposit')).toEqual({ ok: true, data: live });
  });
});

describe('the asset the room moves is the venue’s own (#13164)', () => {
  // Shaped like Hyperliquid: spot USDC beside the perpetual account's USDC-PERP, the asset its account summary names.
  const answers: Record<string, unknown> = {
    '/venue/account-summary': {
      venueId: 'hyperliquid-testnet',
      asOf: '2026-12-05T00:00:00.000Z',
      value: { asset: 'USDC-PERP', equity: '40' },
    },
    '/venue/balances': {
      venueId: 'hyperliquid-testnet',
      asOf: '2026-12-05T00:00:01.000Z',
      value: [
        { asset: 'USDC', free: '3', locked: '0', total: '3' },
        { asset: 'USDC-PERP', free: '40', locked: '0', total: '40' },
      ],
    },
  };
  const client = (down: string | null = null) => {
    const rest: ApiClient['rest'] = async (path, schema) =>
      path === down ? { ok: false, reason: 'unreachable', message: 'down' } : { ok: true, data: schema.parse(answers[path]) };
    return { rest } as ApiClient;
  };

  const summaryOf =
    (down: string | null = null): SummaryRead =>
    async () =>
      down === '/venue/account-summary'
        ? { ok: false, reason: 'unreachable', message: 'down' }
        : { ok: true, data: answers['/venue/account-summary'] as { value: { asset: string } } };

  it('the figure is the free balance of the asset the venue withdraws, never spot USDC', async () => {
    expect(await readVenueFigure(createVenueAccountApi(client()), summaryOf(), '0xabc')).toEqual({
      asset: 'USDC-PERP',
      free: '40',
      asOf: '2026-12-05T00:00:01.000Z',
    });
  });

  it('a summary that can’t be read leaves the figure unread, never a guessed asset or 0', async () => {
    expect(await readVenueFigure(createVenueAccountApi(client()), summaryOf('/venue/account-summary'), '0xabc')).toBeNull();
  });
});
