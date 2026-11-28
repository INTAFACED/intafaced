import { describe, expect, it } from 'vitest';
import { PROTOCOL_EMBEDDED_WALLET_STATUS, PROTOCOL_VENUE_WALLET_STATUS } from '@intafaced/contracts/protocol-wallet-procedures';
import { tradingAccounts } from './trading-accounts';

const CONNECTED = '0x00000000000000000000000000000000000000A1';
const OWN = '0x00000000000000000000000000000000000000B2';
const connection = (address: string, status = 'live') => ({ address, status });
const failed = { ok: false as const, code: 'error', message: 'down' };

/** An api whose two svc-protocol records answer as given; any other call fails the test. */
function apiAnswering(answers: { venue: unknown; own: unknown }) {
  return {
    call: async (record: { name: string }) => {
      if (record.name === PROTOCOL_VENUE_WALLET_STATUS.name) return answers.venue;
      if (record.name === PROTOCOL_EMBEDDED_WALLET_STATUS.name) return answers.own;
      throw new Error(`unexpected call ${record.name}`);
    },
  } as never;
}
const read = (answers: { venue: unknown; own: unknown }) => tradingAccounts(apiAnswering(answers), new AbortController().signal);
const venue = (...connections: unknown[]) => ({ ok: true, data: { connections } });
const own = (address: string | null) => ({ ok: true, data: { provider: null, wallet: address ? { address } : null } });

describe('the person’s trading accounts on Home', () => {
  it('counts the INTAFACED wallet’s venue account when no other wallet is connected', async () => {
    expect(await read({ venue: venue(), own: own(OWN) })).toEqual({ ok: true, data: { owners: [OWN.toLowerCase()], ownUnread: false } });
  });

  it('lists each connected wallet and the INTAFACED wallet once, leaving a blocked wallet out', async () => {
    const answer = await read({
      venue: venue(connection(CONNECTED), connection(OWN), connection('0x00000000000000000000000000000000000000c3', 'blocked')),
      own: own(OWN),
    });
    expect(answer).toEqual({ ok: true, data: { owners: [CONNECTED.toLowerCase(), OWN.toLowerCase()], ownUnread: false } });
  });

  it('has no account with no connected wallet and no INTAFACED wallet', async () => {
    expect(await read({ venue: venue(), own: own(null) })).toEqual({ ok: true, data: { owners: [], ownUnread: false } });
  });

  it('says the INTAFACED wallet’s record was not read, never that there is none', async () => {
    expect(await read({ venue: venue(connection(CONNECTED)), own: failed })).toEqual({
      ok: true,
      data: { owners: [CONNECTED.toLowerCase()], ownUnread: true },
    });
  });

  it('fails when the connected wallets cannot be read', async () => {
    expect(await read({ venue: failed, own: own(OWN) })).toBe(failed);
  });
});
