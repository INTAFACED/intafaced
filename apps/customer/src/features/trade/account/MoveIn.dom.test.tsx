// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BANK_OWN_MOVES_MESSAGE } from '@intafaced/contracts/bank-own-moves-procedures';
import { BANK_OWN_MOVES_TO_WALLET } from '@intafaced/contracts/bank-own-moves-2-procedures';
import { TestSessionProvider } from '../../session';

const OWNER = '0x1111111111111111111111111111111111111111';
const HERE = {
  chainId: 84532,
  token: '0x2222222222222222222222222222222222222222',
  tokenDecimals: 6,
  address: '0x3333333333333333333333333333333333333333',
  asset: 'USDC',
};
const ELSEWHERE = { ...HERE, chainId: 421614 };
type Route = typeof HERE | null;

const moveOf = (id: string, sentAt: string) => ({
  id,
  direction: 'in' as const,
  assetId: 'USDC',
  amount: '100',
  wallet: OWNER,
  status: 'sent' as const,
  partner: 'TEST partner bank',
  partnerRef: null,
  partnerFee: null,
  deliveryTx: `0x${'cd'.repeat(32)}`,
  depositTx: null,
  depositConfirmed: false,
  createdAt: sentAt,
  sentAt,
  depositAt: null,
});

const world = {
  route: HERE as Route,
  afterPayout: undefined as Route | undefined,
  gas: '0xde0b6b3a7640000',
  payouts: [] as string[],
  answers: [] as ('lost' | 'expired')[],
  sends: 0,
  deposit: 'sent' as 'sent' | 'rejected',
};

const api = {
  call: async (record: unknown, input: { moveId: string }) => {
    if (record === BANK_OWN_MOVES_MESSAGE) return { ok: true, data: { message: 'TEST move' } };
    if (record === BANK_OWN_MOVES_TO_WALLET) {
      world.payouts.push(input.moveId);
      if (world.afterPayout !== undefined) world.route = world.afterPayout;
      const answer = world.answers.shift();
      if (answer === 'lost') return { ok: false, reason: 'uncertain', message: 'The connection was lost.' };
      if (answer === 'expired') return { ok: false, reason: 'unauthorized', message: 'Sign in again.' };
      return { ok: true, data: moveOf(input.moveId, '2026-12-22T00:00:00.000Z') };
    }
    return { ok: false, reason: 'error', message: 'not in this test' };
  },
  rest: async (path: string) =>
    path === '/venue/status'
      ? { ok: true, data: { enabled: true, available: true, test: true, chainId: 84532, deposit: world.route } }
      : { ok: false, reason: 'error', message: 'not in this test' },
};
const wallet = {
  status: 'connected' as const,
  address: OWNER,
  chainId: 84532,
  read: async (method: string) => (method === 'eth_getBalance' ? world.gas : null),
  sign: async (request: { kind: string }) => {
    if (request.kind === 'message') return { status: 'signed' as const, signature: `0x${'11'.repeat(65)}` };
    if (world.deposit === 'rejected') return { status: 'rejected' as const };
    world.sends += 1;
    return { status: 'sent' as const, hash: `0x${'ab'.repeat(32)}` };
  },
};

vi.mock('../../money', async (original) => ({
  ...(await original<typeof import('../../money')>()),
  StepUpConfirm: ({ onApproved }: { onApproved: (id: string) => void }) => (
    <button type="button" data-testid="step-up-approve" onClick={() => onApproved('approval-1')} />
  ),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { TestWalletProvider } from '../../protocol';
const { MoveIn } = await import('./MoveIn');

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime('2026-12-22T12:00:00.000Z');
  localStorage.clear();
  Object.assign(world, {
    route: HERE,
    afterPayout: undefined,
    gas: '0xde0b6b3a7640000',
    payouts: [],
    answers: [],
    sends: 0,
    deposit: 'sent',
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(10)));
async function open(kept: ReturnType<typeof moveOf>[] = []) {
  const moves = { data: kept, failure: null, reload: () => undefined } as never;
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ api, userId: 'TEST-user' }}>
        <TestWalletProvider value={wallet}>
          <MoveIn
            owner={OWNER}
            venue={{ name: 'TEST venue' }}
            partner="TEST partner bank"
            spending={null}
            moves={moves}
            onMoved={() => {}}
          />
        </TestWalletProvider>
      </TestSessionProvider>,
    ),
  );
  await settle();
}
const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = async (label: string) => {
  const button = [...host.querySelectorAll('button')].find((b) => b.textContent === label);
  expect(button, label).toBeTruthy();
  await act(async () => button!.click());
  await settle();
};
async function review() {
  const field = host.querySelector<HTMLInputElement>('input[name="move-amount"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '100');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press('Review move');
}
async function confirm() {
  await act(async () => at('step-up-approve')!.click());
  await settle();
}

const NO_WAY: [string, Route, string][] = [
  ['no deposit address', null, 'TEST venue publishes no deposit address for USDC'],
  [
    'an address on another network',
    ELSEWHERE,
    'TEST venue takes USDC on Arbitrum Sepolia test network. Your partner bank pays your wallet on Base Sepolia',
  ],
];

describe('a move whose second step can’t work', () => {
  // Catches: an amount asked for although the venue can't be paid from this wallet (#16475); the form's types know no route.
  it.each(NO_WAY)('%s: says why and offers no amount', async (_, route, why) => {
    world.route = route;
    await open();
    expect(at('move-blocked')?.textContent).toContain(why);
    expect(host.querySelector('input[name="move-amount"]')).toBeNull();
  });

  // Catches: the partner paying the wallet before anyone looks whether the wallet can pay the venue, so each try takes
  // money out of Spending (#16475). The types and the bank allow it, and the review was drawn while the way was open.
  it.each(NO_WAY)('%s by the time it is confirmed: refused before the partner pays', async (_, route, why) => {
    await open();
    await review();
    world.route = route;
    await confirm();
    expect(world.payouts, 'Spending is not touched').toEqual([]);
    expect(at('move-refusal')?.textContent).toContain('Not moved');
    expect(at('move-refusal')?.textContent).toContain(why);
    expect(at('move-refusal')?.textContent).toContain('Nothing was sent.');
  });

  // Catches: money sent to a wallet that can't pay the network fee to send it on; no other test reads the wallet's coin.
  it('a wallet with nothing to pay the network fee: refused at Review', async () => {
    world.gas = '0x0';
    await open();
    await review();
    expect(at('move-review')).toBeNull();
    expect(at('move-refusal')?.textContent).toContain('Your wallet holds no ETH on Base Sepolia test network');
  });
});

describe('a move that stops after the partner paid the wallet', () => {
  // Catches: "Not moved" shown after the money left Spending, so the person tries again and loses sight of more of it
  // (#16475); both steps share one refusal box, and no type tells which step refused.
  it.each<[string, Route, string, typeof world.deposit]>([
    ...NO_WAY.map(([name, route, why]): [string, Route, string, 'sent'] => [name, route, why, 'sent']),
    ['the wallet declines the deposit', HERE, 'Your wallet didn’t sign the deposit', 'rejected'],
  ])('%s: says the money is in the wallet, never "Not moved"', async (_, route, why, deposit) => {
    Object.assign(world, { afterPayout: route, deposit });
    await open();
    await review();
    await confirm();
    expect(world.payouts).toHaveLength(1);
    expect(world.sends).toBe(0);
    expect(at('move-refusal')?.textContent).toContain('100.00 USDC is in your wallet, not on TEST venue');
    expect(at('move-refusal')?.textContent).toContain(why);
    expect(host.textContent).not.toMatch(/Not moved|Nothing was sent/);
  });

  // Catches: a lost answer read as "Not moved" and a new move offered, which pays the wallet twice; the client's own
  // 'uncertain' reason is easy to treat as any other refusal.
  it('the bank’s answer is lost: says it isn’t known, and asks again about the same move only', async () => {
    world.answers = ['lost', 'expired'];
    await open();
    await review();
    await confirm();
    const unknown = 'We don’t know whether TEST partner bank sent the 100.00 USDC';
    expect(at('move-refusal')?.textContent).toContain(unknown);
    expect(host.querySelector('input[name="move-amount"]'), 'no second move is offered').toBeNull();
    await press('Ask again about this move');
    expect(at('move-refusal')?.textContent, 'a refused question says nothing about the first try').toContain(unknown);
    await press('Ask again about this move');
    expect(world.payouts).toHaveLength(3);
    expect(new Set(world.payouts).size).toBe(1);
    expect(world.sends).toBe(1);
  });
});

describe('moves left unfinished', () => {
  const two = [moveOf('move-2', '2026-12-22T06:30:00.000Z'), moveOf('move-1', '2026-12-22T05:10:00.000Z')];
  const rows = () => [...host.querySelectorAll('[data-testid="moves-unfinished"] > li')];

  // Catches: two identical Deposit buttons with no amount or time, offered where the deposit can't work (#16475); no
  // other test draws more than one unfinished move.
  it('each shows its amount and time, and offers the deposit only while it can work', async () => {
    await open(two);
    expect(rows()).toHaveLength(2);
    for (const row of rows()) expect(row.textContent).toMatch(/TEST partner bank sent 100\.00 USDC to your wallet: .*\d\d:\d\d/);
    expect(new Set(rows().map((row) => row.textContent)).size).toBe(2);
    expect(rows().every((row) => row.querySelector('button')?.textContent === 'Deposit to TEST venue')).toBe(true);
    world.route = ELSEWHERE;
    await act(async () => void (await vi.advanceTimersByTimeAsync(31_000)));
    expect(rows()).toHaveLength(2);
    expect(rows().some((row) => row.querySelector('button'))).toBe(false);
    expect(rows()[0]!.textContent).toContain('it stays in your wallet');
  });

  // Catches: finishing a move from a wallet that never received it, which spends that wallet's own money; both are addresses.
  it('one paid to another wallet is not finished from this one', async () => {
    await open([{ ...two[0]!, wallet: '0x4444444444444444444444444444444444444444' }]);
    expect(rows()[0]!.querySelector('button')).toBeNull();
    expect(rows()[0]!.textContent).toContain('Connect that wallet');
  });
});
