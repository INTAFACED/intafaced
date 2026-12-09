import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DepositTerms,
  DepositsOnTheirWay,
  WithdrawalView,
  depositStatusText,
  readFailedState,
  readVenueFigure,
  type SummaryRead,
} from './VenueWalletRoom';
import { venueRefusal } from './connect-wallet';
import { withdrawNetwork } from './DepositTerms';
import {
  canonicalAmount,
  createVenueAccountApi,
  doorAtPress,
  outcomeUnknown,
  plainDecimal,
  scaledDecimal,
  venueDepositRouteSchema,
  venueDepositsSchema,
  type VenueDeposit,
  type VenueStatus,
  toTokenUnits,
  venueWithdrawalKey,
  withDomainTypes,
  withdrawalAfter,
} from './venue-account-api';
import { venueWalletCopy } from './venue-wallet-copy';
import { createVenueWalletApi } from './venue-wallet-api';
import type { ApiClient } from '../../../shared/api';

/** J-wallet-09: every refusal the venue room can meet reads in the room's own words, with its code as the reference. */
const { t } = venueWalletCopy.forLocale('en');
const failed = (code: string | undefined, message = '', reason: 'error' | 'unreachable' = 'error') =>
  ({ ok: false, reason, code, message }) as Parameters<typeof venueRefusal>[0];

describe('venue room refusals', () => {
  it('a listed wallet and a blank list are refused by name, with the code shown', () => {
    expect(venueRefusal(failed('protocol.wallet_sanctioned'), t)).toEqual({
      variant: 'refused',
      title: 'This wallet can’t be connected',
      body: 'This wallet is on the sanctions list, so it cannot be connected or used. Nothing was connected.',
      reference: 'protocol.wallet_sanctioned',
    });
    expect(venueRefusal(failed('protocol.wallet_sanctions_unset'), t).title).toBe('No wallet can be screened');
  });

  it('a connections read refused for the region says the region refusal in words and keeps Connect; any other failure is a failed read', () => {
    const region = readFailedState(failed('denied.region_blocked', 'TEST region, not served at launch'), null, t);
    expect(region).toMatchObject({
      kind: 'ready',
      partial: { missing: { title: 'Not available in your region', reference: 'denied.region_blocked' } },
    });
    expect(JSON.stringify(region)).toContain('Connecting a wallet is not available where you are: TEST region, not served at launch.');
    expect(readFailedState(failed('protocol.something_new'), null, t)).toMatchObject({
      kind: 'refused',
      refusal: { title: 'Your wallet connections could not be read' },
    });
  });

  it('an expired connection asks the wallet to sign again; a code that leads the message is read too', () => {
    expect(venueRefusal(failed(undefined, 'protocol.venue_connection_expired: ended'), t)).toMatchObject({
      title: 'Your wallet must sign again',
      reference: 'protocol.venue_connection_expired',
    });
    expect(venueRefusal(failed('trade.user_venue_off'), t).title).toBe('There is no venue in this build');
  });

  it('anything else says nothing went through, and an unreachable service says so', () => {
    expect(venueRefusal(failed('protocol.something_new'), t).title).toBe('That did not go through');
    expect(venueRefusal(failed(undefined, '', 'unreachable'), t).variant).toBe('unreachable');
  });
});

describe('the venue account (J-wallet-09 #3, #5)', () => {
  it("keeps a withdrawal's key until the venue answers definitely, so a retry is never a second withdrawal", () => {
    // Before anything signed reaches the venue: an unknown answer, or a wallet that did not sign, keeps the same key.
    expect(withdrawalAfter({ at: 'prepare', failed: 'unreachable' })).toBe('retry');
    expect(withdrawalAfter({ at: 'prepare', failed: 'uncertain' })).toBe('retry');
    expect(withdrawalAfter({ at: 'sign', signed: false })).toBe('retry');
    // A submit whose answer was lost may have reached the venue: its record decides, then the same key comes back.
    expect(withdrawalAfter({ at: 'submit', failed: 'unreachable' })).toBe('follow-then-retry');
    expect(withdrawalAfter({ at: 'submit', failed: 'aborted' })).toBe('follow-then-retry');
    expect(withdrawalAfter({ at: 'submit', definite: false, accepted: false })).toBe('follow');
    expect(withdrawalAfter({ at: 'submit', definite: true, accepted: true })).toBe('follow');
    // Only a definite no makes the next withdrawal a new key.
    expect(withdrawalAfter({ at: 'prepare', failed: 'error' })).toBe('new');
    expect(withdrawalAfter({ at: 'submit', failed: 'forbidden' })).toBe('new');
    expect(withdrawalAfter({ at: 'submit', definite: true, accepted: false })).toBe('new');
    expect(['unreachable', 'uncertain', 'aborted', 'invalid_response'].every((r) => outcomeUnknown(r as 'unreachable'))).toBe(true);
    expect(['error', 'unauthorized', 'forbidden', 'not_mounted', 'not_supported'].some((r) => outcomeUnknown(r as 'error'))).toBe(false);
  });

  it('a refused withdrawal, a signature that does not match, and a missing step-up each say nothing was sent', () => {
    expect(venueRefusal(failed('trade.venue.insufficient_balance'), t)).toMatchObject({
      title: 'Not enough on the venue',
      body: expect.stringContaining('Nothing was sent.'),
      reference: 'trade.venue.insufficient_balance',
    });
    expect(venueRefusal(failed('trade.venue.signature_mismatch'), t).title).toBe('The signature does not match this wallet');
    expect(venueRefusal(failed('identity.step_up_required'), t).title).toBe('Confirm it’s you first');
    expect(venueRefusal(failed('trade.venue.venue_down'), t).title).toBe('The venue is not answering');
    expect(venueRefusal(failed('trade.venue.something_new'), t)).toMatchObject({
      title: 'The venue refused this',
      reference: 'trade.venue.something_new',
    });
  });

  it('amounts stay decimal strings: token units exactly, the canonical form svc-trade hashes, no trailing zeros shown', () => {
    expect(toTokenUnits('25', 6)).toBe(25_000_000n);
    expect(toTokenUnits('0.000001', 6)).toBe(1n);
    expect(toTokenUnits('0.0000001', 6)).toBeNull();
    expect(toTokenUnits('0', 6)).toBeNull();
    expect(toTokenUnits('-1', 6)).toBeNull();
    expect(toTokenUnits('1e3', 6)).toBeNull();
    expect(canonicalAmount('010.500')).toBe('10.5');
    expect(canonicalAmount('7.')).toBeNull();
    expect(plainDecimal('25.000000')).toBe('25');
    expect(plainDecimal('14.75')).toBe('14.75');
    expect(plainDecimal('0')).toBe('0');
    // A credit is known by comparing the venue's figures exactly, never as floating point.
    expect(scaledDecimal('25.000000000000000001')! - scaledDecimal('25')!).toBe(1n);
    expect(scaledDecimal('-1.5')).toBe(-1_500_000_000_000_000_000n);
    expect(scaledDecimal('1e3')).toBeNull();
  });

  it('one withdrawal is one business key: the owner and the moment it was asked, never a random id', () => {
    expect(venueWithdrawalKey('0xABCDEF0000000000000000000000000000000001', 1_762_678_800_000)).toBe(
      'venue-withdraw:0xabcdef0000000000000000000000000000000001:1762678800000',
    );
  });

  it('the venue payload gets its domain declared for the wallet, and nothing else changes', () => {
    const typed = {
      domain: { name: 'INTAFACED TEST venue simulator', version: '1', chainId: 84532 },
      types: { Action: [{ name: 'kind', type: 'string' }] },
      primaryType: 'Action',
      message: { kind: 'withdraw' },
    };
    expect(withDomainTypes(typed)).toEqual({
      ...typed,
      types: {
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'version', type: 'string' },
          { name: 'chainId', type: 'uint256' },
        ],
        Action: typed.types.Action,
      },
    });
  });

  it('a withdrawal shows pending, then done, with the venue fee and the network fee, or "not known" (never 0)', () => {
    const base = {
      nonce: '1',
      asset: 'USDC',
      amount: '10',
      destination: '0xabcdef0000000000000000000000000000000001',
      status: 'pending' as const,
      fee: { known: true as const, value: '1' },
      networkFee: { known: false as const },
    };
    const pending = renderToStaticMarkup(<WithdrawalView amount="10" record={base} t={t} />);
    expect(pending).toContain('Pending');
    expect(pending).toMatch(/data-testid="venue-fee">1 TEST USDC</);
    expect(pending).toMatch(/data-testid="network-fee">not known</);
    const done = renderToStaticMarkup(
      <WithdrawalView amount="10" record={{ ...base, status: 'done', networkFee: { known: true, value: '0.25' } }} t={t} />,
    );
    expect(done).toContain('Done');
    expect(done).toMatch(/data-testid="network-fee">0.25 TEST USDC</);
    expect(renderToStaticMarkup(<WithdrawalView amount="10" record={null} t={t} />)).toContain('Not known: the venue is checking it');
  });
});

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

  it('an answer that is not live is not taken as live', async () => {
    const odd = { address: '0x' + 'a'.repeat(40), action: 'deposit', live: false, expiresAt: '2026-11-09T14:50:13.000Z' };
    expect((await createVenueWalletApi(answering(odd)).authorize(odd.address, 'deposit')).ok).toBe(false);
  });
});

describe('the venue deposit terms and list (J-dex-protocol-05 #1, #2)', () => {
  const route = venueDepositRouteSchema.parse({
    chainId: 84532,
    token: '0x000000000000000000000000000000000000d011',
    tokenDecimals: 6,
    address: '0x00000000000000000000000000000000de905170',
    asset: 'USDC',
    minimum: '5',
    confirmations: 3,
    network: 'TEST chain',
  });
  const row = (over: Partial<VenueDeposit>): VenueDeposit => ({
    depositRef: '84532:0x1:0',
    txHash: `0x${'a'.repeat(64)}`,
    asset: 'USDC',
    amount: '25',
    status: 'confirming',
    confirmations: 1,
    required: 3,
    reason: null,
    seenAt: '2026-11-11T12:00:00.000Z',
    explorerUrl: null,
    ...over,
  });

  it('the terms are the venue’s own: its minimum and confirmations in words, or "publishes no" when it names none', () => {
    const html = renderToStaticMarkup(<DepositTerms route={route} t={t} />);
    expect(html).toContain('Deposits under 5 TEST USDC are not credited by the venue.');
    expect(html).toContain('The venue credits a deposit after 3 confirmations on TEST chain.');
    expect(html).toContain('Your wallet signs each deposit');
    const bare = renderToStaticMarkup(<DepositTerms route={{ ...route, minimum: null, confirmations: null, network: null }} t={t} />);
    expect(bare).toContain('The venue publishes no minimum.');
    expect(bare).toContain('The venue publishes no confirmation count.');
    expect(bare).toContain('<dt>Network</dt><dd>Base Sepolia test network</dd>');
    expect(bare).not.toMatch(/Deposits under|after \d+ confirmations/);
  });

  // Catches: the Deposit terms naming the network differently from Money, or dropping the asset or fee; the markup is free text, so no type or schema holds it.
  it('names the network as Money does, the asset and the fee, with the venue’s own name beside it when it differs (#14801)', () => {
    const html = renderToStaticMarkup(<DepositTerms route={route} t={t} />);
    expect(html).toContain('<dt>Network</dt><dd>Base Sepolia test network</dd>');
    expect(html).toContain('<dt>The venue’s name for it</dt><dd>TEST chain</dd>');
    expect(html).toContain('<dt>Asset</dt><dd>USDC</dd>');
    expect(html).toContain(
      '<dt>Fee</dt><dd>INTAFACED charges no deposit fee; the venue’s is not published. Your wallet pays Base Sepolia test network’s network fee, in ETH.</dd>',
    );
    const same = renderToStaticMarkup(<DepositTerms route={{ ...route, network: 'Base Sepolia test network' }} t={t} />);
    expect(same).not.toContain('The venue’s name for it');
  });

  // Catches: the withdraw form's network relabelled away from the venue's own name, which only a full journey run saw; both labels are plain strings, so no type tells them apart.
  it('the withdraw form fills the network by the venue’s own name, else the app’s name for its chain (J-dex-protocol-05 #3, #14825)', () => {
    expect(withdrawNetwork(route)).toBe('TEST chain');
    expect(withdrawNetwork({ ...route, network: null })).toBe('Base Sepolia test network');
  });

  it('each row says the venue’s state: confirming k of N, credited, or below the minimum and not credited', () => {
    expect(depositStatusText(row({}), t)).toBe('Confirming 1 of 3');
    expect(depositStatusText(row({ status: 'credited', confirmations: 3 }), t)).toBe('Credited by the venue');
    expect(depositStatusText(row({ status: 'not_credited', reason: 'below_minimum' }), t)).toBe('Below the minimum: not credited');
  });

  it('a network with no explorer shows the hash alone; one with an explorer links the transaction', () => {
    const plain = renderToStaticMarkup(<DepositsOnTheirWay deposits={[row({})]} t={t} />);
    expect(plain).toContain(`<code>0x${'a'.repeat(64)}</code>`);
    expect(plain).not.toContain('View on explorer');
    const linked = renderToStaticMarkup(<DepositsOnTheirWay deposits={[row({ explorerUrl: `/chain/tx/0x${'a'.repeat(64)}` })]} t={t} />);
    expect(linked).toContain(`href="/chain/tx/0x${'a'.repeat(64)}"`);
    expect(linked).toContain('View on explorer');
    expect(renderToStaticMarkup(<DepositsOnTheirWay deposits={[]} t={t} />)).toContain('The venue has seen no deposit');
  });

  it('a deposit read with an amount that is not a decimal string is refused, never read as money', () => {
    const answer = { venueId: 'v', asOf: '2026-11-11T12:00:00.000Z', value: [row({})] };
    expect(venueDepositsSchema.safeParse(answer).success).toBe(true);
    expect(venueDepositsSchema.safeParse({ ...answer, value: [{ ...row({}), amount: 25 }] }).success).toBe(false);
    // An explorer link that is not https or a path on this app (a script URL, another scheme) is refused.
    for (const explorerUrl of ['javascript:alert(1)', 'http://x.test/tx/1', '//x.test/tx/1'])
      expect(venueDepositsSchema.safeParse({ ...answer, value: [row({ explorerUrl })] }).success, explorerUrl).toBe(false);
    expect(venueDepositsSchema.safeParse({ ...answer, value: [row({ explorerUrl: 'https://x.test/tx/1' })] }).success).toBe(true);
  });
});

/**
 * A press made while the page's first read of svc-trade's door is still on its way, or after it failed, reads the door
 * itself: it is never refused as "The venue is not answering" for a read that simply has not landed.
 */
describe('the venue door as a press finds it', () => {
  const open: VenueStatus = { enabled: true, available: true, test: true, label: 'TEST', chainId: 31337, deposit: null };
  const reader = (answer: VenueStatus | null) => {
    const calls: number[] = [];
    const read = async () => {
      calls.push(1);
      return answer ? ({ ok: true, data: answer } as const) : ({ ok: false, reason: 'unreachable', message: 'down' } as const);
    };
    return { calls, read };
  };

  it('a press before the first read lands reads the door now, and goes on when it is open', async () => {
    const { calls, read } = reader(open);
    expect(await doorAtPress({ status: 'loading' }, read)).toEqual(open);
    expect(calls).toHaveLength(1);
  });

  it('a read that failed is read again at the press: "try again in a moment" is true', async () => {
    const { calls, read } = reader(open);
    const failed = { status: 'failed', failure: { ok: false, reason: 'unreachable', message: 'down' } } as const;
    expect(await doorAtPress(failed, read)).toEqual(open);
    expect(calls).toHaveLength(1);
  });

  it('a read already in is used as it is, with no second read; a door that is down at the press stays refused', async () => {
    const { calls, read } = reader(open);
    const down: VenueStatus = { enabled: true, available: false, refusal: { code: 'venue_down' } };
    expect(await doorAtPress({ status: 'ready', data: down }, read)).toEqual(down);
    expect(calls).toHaveLength(0);
    expect(await doorAtPress({ status: 'loading' }, reader(null).read)).toBeNull();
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
