// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HyperliquidTestnetUserVenue, parseRecording, replayRecording } from '@intafaced/venue-hyperliquid';
import { HyperliquidWalletReads } from '@intafaced/venue-hyperliquid/wallet-reads';
import { decodeVenueWire, encodeVenueWire, type UserVenueAccount, type VenueIntent as AdapterIntent } from '@intafaced/venue-contracts';
import { venueAccountSummarySchema, type VenueAccountSummary } from '@intafaced/contracts/trade-venue-door';
import { venueWithdrawalSchema, type VenueWithdrawal } from '@intafaced/contracts/protocol-venue-account';
import type { VenueIntent } from '../venue-api';
import type { ActionResult } from '../venue/VenueKit';

// J-derivatives-25 #10 #11, the move out of the trading account with Hyperliquid's own answers. The venue's answers are
// recorded ones read by the real adapter: the account summary from J-derivatives-03's frozen run, and a withdrawal's ledger
// entry (the debit only: pending, no network fee, no paying transaction) from J-derivatives-25-hl-withdraw. The wallet,
// its chain and the partner are this test's stand-ins. The venue is named as paying on the pay-in's chain: Hyperliquid's
// testnet bridge pays on another chain, which the room refuses at review (MoveOut.dom.test.tsx).

const OWNER = '0x1111111111111111111111111111111111111111';
const ACCOUNT: UserVenueAccount = { venueId: 'hyperliquid-testnet', owner: OWNER, subAccount: null };
const NONCE = '1796338800000';
const NONCE_2 = '1796338860000';
const TOKEN = '0x3333333333333333333333333333333333333333';
const PAY_IN = '0x2222222222222222222222222222222222222222';
const SENT = `0x${'fe'.repeat(32)}`;
const SENT_2 = `0x${'fd'.repeat(32)}`;
const sentHash = (i: number) => (i === 0 ? SENT : SENT_2);
const VENUE = { id: undefined, name: 'Hyperliquid TEST', withdrawalChainId: 84532 };

const RECORDED_SUMMARY = join(
  process.cwd(),
  '..',
  '..',
  'packages',
  'venue-hyperliquid',
  'recordings',
  'frozen-2026-12-04-J-derivatives-03.json',
);
const RECORDED_WITHDRAWAL = join(
  process.cwd(),
  '..',
  '..',
  'packages',
  'venue-hyperliquid',
  'recordings',
  'J-derivatives-25-hl-withdraw.json',
);

function reads(path: string): HyperliquidWalletReads {
  const recording = parseRecording(JSON.parse(readFileSync(path, 'utf8')));
  return new HyperliquidWalletReads({ fetch: replayRecording(recording, { trader: OWNER }), warn: () => undefined });
}
const wire = <T,>(schema: { parse: (v: unknown) => T }, value: unknown): T =>
  schema.parse(JSON.parse(JSON.stringify(encodeVenueWire(value))));
const recordedSummary = async (): Promise<VenueAccountSummary> =>
  wire(venueAccountSummarySchema, (await reads(RECORDED_SUMMARY).accountSummary(ACCOUNT)).value);
const recordedWithdrawal = async (): Promise<VenueWithdrawal | null> => {
  const w = (await reads(RECORDED_WITHDRAWAL).withdrawal(ACCOUNT, NONCE)).value;
  return w === null ? null : wire(venueWithdrawalSchema, w);
};

const adapter = new HyperliquidTestnetUserVenue({
  appEnv: 'test',
  fetch: () => Promise.reject(new Error('a withdrawal is prepared with no venue answer')),
});

let now = 0;
let intents: VenueIntent[] = [];
let stepUpFields: Record<string, unknown>[] = [];
let withdrawal: VenueWithdrawal | null = null;
let paidLater: VenueWithdrawal | null = null;
let credited = true;
/** The venue's record by nonce, when a test makes more than one withdrawal; else `withdrawal`. */
let withdrawals: Record<string, VenueWithdrawal | null> = {};
let nonces: string[] = [];
let balances: bigint[] = [];
let balanceReads = 0;
let sends: { to: string; data: string }[] = [];

vi.mock('@intafaced/contracts/sleep', () => ({
  sleep: async (ms: number) => {
    now += ms;
  },
}));
vi.mock('../../session', () => ({
  useSession: () => ({
    userId: 'user-1',
    api: {
      call: async () => ({
        ok: true,
        data: {
          payIn: { address: PAY_IN, token: TOKEN, tokenDecimals: 6, chainId: 84532 },
          partnerFee: null,
          credits: credited ? sends.map((_, i) => ({ txHash: sentHash(i), status: 'available' })) : [],
        },
      }),
    },
  }),
}));
vi.mock('../../money', () => ({
  StepUpConfirm: (props: { request: () => { fields: Record<string, unknown> }; onApproved: (id: string) => void }) => (
    <button
      type="button"
      data-testid="step-up-approve"
      onClick={() => {
        stepUpFields.push(props.request().fields);
        props.onApproved('approval-1');
      }}
    >
      Confirm
    </button>
  ),
}));
vi.mock('../venue/VenueKit', () => ({
  useVenueActions: () => ({
    run: async (intent: VenueIntent): Promise<ActionResult> => {
      intents.push(intent);
      try {
        await adapter.prepare(ACCOUNT, { role: 'owner', address: OWNER }, decodeVenueWire<AdapterIntent>(intent));
      } catch (error) {
        return { kind: 'refused', code: 'not_offered', message: (error as Error).message, beforeWallet: false };
      }
      const nonce = nonces[intents.length - 1] ?? NONCE;
      return { kind: 'outcome', outcome: { definite: true, accepted: true } as never, reused: false, clientOrderId: null, nonce };
    },
  }),
}));
vi.mock('../../protocol', async (original) => {
  const real = await original<typeof import('../../protocol')>();
  return {
    ...real,
    usePolled: () => ({
      data: { payIn: { address: PAY_IN, token: TOKEN, tokenDecimals: 6, chainId: 84532 }, partnerFee: null, credits: [] },
      reload: () => undefined,
    }),
    createVenueAccountApi: () => ({
      withdrawal: async (_owner: string, nonce: string) => ({
        ok: true,
        data: {
          asOf: '2026-12-04T00:00:00.000Z',
          value: nonce in withdrawals ? withdrawals[nonce] : sends.length && paidLater ? paidLater : withdrawal,
        },
      }),
    }),
    useWallet: () => ({
      call: async () => {
        const balance = balances[Math.min(balanceReads++, balances.length - 1)];
        return balance === undefined ? null : `0x${balance.toString(16)}`;
      },
      sign: async (request: { to: string; data: string }) => {
        sends.push({ to: request.to, data: request.data });
        return { status: 'sent', hash: sentHash(sends.length - 1) };
      },
    }),
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { MoveOut } = await import('./MoveOut');

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  now = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  intents = [];
  stepUpFields = [];
  withdrawal = null;
  paidLater = null;
  credited = true;
  withdrawals = {};
  nonces = [];
  balances = [];
  balanceReads = 0;
  sends = [];
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const render = (summary: VenueAccountSummary) =>
  act(() => root.render(<MoveOut owner={OWNER} venue={VENUE} summary={summary} partner="TEST partner bank" onMoved={() => undefined} />));

async function moveOut(amount: string) {
  const input = host.querySelector('input[name="move-out-amount"]') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, amount);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Review move out')!.click());
  await act(async () => (host.querySelector('[data-testid="step-up-approve"]') as HTMLButtonElement).click());
}

const settle = () => vi.waitFor(() => expect(host.querySelector('[role="status"]:not([data-testid])')).toBeNull(), { timeout: 5_000 });

describe("J-derivatives-25 #10 #11: the move out read from Hyperliquid's recorded answers", () => {
  it("asks the venue to withdraw the asset its own summary names, which the venue's adapter prepares", async () => {
    const summary = await recordedSummary();
    expect(summary.asset).toBe('USDC-PERP');
    render(summary);
    await moveOut('12.5');
    expect(intents).toHaveLength(1);
    expect(intents[0]).toMatchObject({ kind: 'withdraw', asset: summary.asset, amount: '12.5', destination: OWNER });
    // The second factor is bound to the same asset as the withdrawal it approves.
    expect(stepUpFields[0]).toMatchObject({ asset: summary.asset, amount: '12.5', destination: OWNER });
    expect(host.querySelector('[data-testid="move-out-refusal"]')).toBeNull();
  });

  it('follows a withdrawal the venue reports only as a debit until it reaches the wallet, then sends what arrived once', async () => {
    withdrawal = await recordedWithdrawal();
    expect(withdrawal).toMatchObject({ nonce: NONCE, amount: '12.5', status: 'pending', networkFee: { known: false } });
    expect(withdrawal?.txHash).toBeUndefined();
    // The wallet's pay-in token balance, read before the signature and then from its chain: the bridge pays 11.5 (the
    // amount less the venue's 1.0 fee) by the third read.
    balances = [3_000_000n, 3_000_000n, 14_500_000n];
    render(await recordedSummary());
    await moveOut('12.5');
    await vi.waitFor(() => expect(host.querySelector('[data-testid="move-out-done"]')).not.toBeNull(), { timeout: 5_000 });
    expect(sends).toEqual([
      { to: TOKEN, data: `0xa9059cbb${PAY_IN.slice(2).padStart(64, '0')}${(11_500_000).toString(16).padStart(64, '0')}` },
    ]);
    expect(host.querySelector('[data-leg="send"]')!.textContent).toContain('Your wallet sends 11.50 ');
  });

  it('shows the withdrawal as the venue reports it last: paid with its transaction, when that lands after the wallet saw the money', async () => {
    withdrawal = await recordedWithdrawal();
    const paidTx = `0x${'ab'.repeat(32)}`;
    paidLater = { ...withdrawal!, status: 'done', txHash: paidTx };
    balances = [3_000_000n, 14_500_000n];
    render(await recordedSummary());
    await moveOut('12.5');
    await vi.waitFor(() => expect(host.querySelector('[data-testid="move-out-done"]')).not.toBeNull(), { timeout: 5_000 });
    expect(sends).toHaveLength(1);
    expect(host.querySelector('[data-leg="withdrawal"] [data-tx]')!.getAttribute('data-tx')).toBe(paidTx);
  });

  it('follows a send the partner has not yet credited by that send after a reload, never sending again', async () => {
    withdrawal = await recordedWithdrawal();
    credited = false;
    balances = [3_000_000n, 14_500_000n];
    const summary = await recordedSummary();
    render(summary);
    await moveOut('12.5');
    await vi.waitFor(() => expect(host.querySelector('[data-testid="move-out-unconfirmed"]')).not.toBeNull(), { timeout: 5_000 });
    expect(sends).toHaveLength(1);
    act(() => root.unmount());
    root = createRoot(host);
    render(summary);
    const kept = host.querySelector('[data-testid="move-out-on-its-way"]');
    expect(kept?.getAttribute('data-nonce')).toBe(NONCE);
    // The send left the wallet, so its balance is back where it was; the partner credits it now.
    balances = [3_000_000n];
    balanceReads = 0;
    credited = true;
    await act(async () => [...kept!.querySelectorAll('button')].find((b) => b.textContent === 'Check again')!.click());
    await vi.waitFor(() => expect(host.querySelector('[data-testid="move-out-done"]')).not.toBeNull(), { timeout: 5_000 });
    expect(intents).toHaveLength(1);
    expect(sends).toHaveLength(1);
    await settle();
  });

  it("keeps a withdrawal on its way when nothing arrives in the room's wait, across a reload, and sends nothing", async () => {
    withdrawal = await recordedWithdrawal();
    balances = [3_000_000n];
    const summary = await recordedSummary();
    render(summary);
    await moveOut('12.5');
    await vi.waitFor(() => expect(host.querySelector('[data-testid="move-out-on-its-way"]')).not.toBeNull(), { timeout: 5_000 });
    expect(host.querySelector('[data-testid="move-out-on-its-way"]')!.getAttribute('data-nonce')).toBe(NONCE);
    act(() => root.unmount());
    root = createRoot(host);
    render(summary);
    const kept = host.querySelector('[data-testid="move-out-on-its-way"]');
    expect(kept?.getAttribute('data-nonce')).toBe(NONCE);
    // It arrives later: Check again follows the same withdrawal and sends what arrived, once, no second withdrawal.
    balances = [15_500_000n];
    balanceReads = 0;
    await act(async () => [...kept!.querySelectorAll('button')].find((b) => b.textContent === 'Check again')!.click());
    await vi.waitFor(() => expect(host.querySelector('[data-testid="move-out-done"]')).not.toBeNull(), { timeout: 5_000 });
    expect(intents).toHaveLength(1);
    expect(sends).toHaveLength(1);
    expect(sends[0]!.data.endsWith((12_500_000).toString(16).padStart(64, '0'))).toBe(true);
    await settle();
  });

  it('keeps a second move out beside one still on its way, and follows each to its own send, once (#13279)', async () => {
    const recorded = (await recordedWithdrawal())!;
    nonces = [NONCE, NONCE_2];
    withdrawals = { [NONCE]: recorded, [NONCE_2]: { ...recorded, nonce: NONCE_2, amount: '10' } };
    const units = (n: number) => (n * 1_000_000).toString(16).padStart(64, '0');
    const onItsWay = () => [...host.querySelectorAll('[data-testid="move-out-on-its-way"]')].map((e) => e.getAttribute('data-nonce'));
    const checkAgain = (nonce: string) =>
      act(async () =>
        [...host.querySelector(`[data-testid="move-out-on-its-way"][data-nonce="${nonce}"]`)!.querySelectorAll('button')]
          .find((b) => b.textContent === 'Check again')!
          .click(),
      );
    render(await recordedSummary());

    // The first withdrawal, 12.5: nothing reaches the wallet in the room's wait, so it stays on its way.
    balances = [3_000_000n];
    await moveOut('12.5');
    await vi.waitFor(() => expect(onItsWay()).toEqual([NONCE]), { timeout: 5_000 });

    // The second, 10, while the first is on its way. The first's payout (11.5, its amount less the venue's 1.0 fee) lands
    // meanwhile: that rise is the first's, so the second claims none of it and stays on its way beside it.
    balances = [3_000_000n, 14_500_000n];
    balanceReads = 0;
    await moveOut('10');
    await vi.waitFor(() => expect(onItsWay()).toEqual([NONCE, NONCE_2]), { timeout: 5_000 });
    expect(intents).toMatchObject([
      { kind: 'withdraw', amount: '12.5' },
      { kind: 'withdraw', amount: '10' },
    ]);
    expect(sends).toEqual([]);

    // The first, from its own Check again: what arrived, 11.5, is sent on, once; the second is still kept.
    balances = [14_500_000n];
    balanceReads = 0;
    await checkAgain(NONCE);
    await vi.waitFor(() => expect(host.querySelector('[data-testid="move-out-done"]')).not.toBeNull(), { timeout: 5_000 });
    expect(sends).toEqual([{ to: TOKEN, data: `0xa9059cbb${PAY_IN.slice(2).padStart(64, '0')}${units(11.5)}` }]);
    expect(onItsWay()).toEqual([NONCE_2]);

    // The second's payout (9.0) lands after the first was sent on: its own Check again sends 9.0, once.
    balances = [12_000_000n];
    balanceReads = 0;
    await checkAgain(NONCE_2);
    await vi.waitFor(() => expect(sends).toHaveLength(2), { timeout: 5_000 });
    await vi.waitFor(() => expect(host.querySelector('[data-testid="move-out-done"]')).not.toBeNull(), { timeout: 5_000 });
    expect(sends[1]).toEqual({ to: TOKEN, data: `0xa9059cbb${PAY_IN.slice(2).padStart(64, '0')}${units(9)}` });
    expect(onItsWay()).toEqual([]);
    expect(intents).toHaveLength(2);
    expect(localStorage.getItem(`intafaced:trading-move-out:w:${OWNER}`)).toBeNull();
    await settle();
  });
});
