// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ApiClient, ApiResult } from '../../../../shared/api';
import { createGetPaid } from '../../../live/rooms/get-paid/index.ts';
import type { Paid } from '../../../live/moves/sending/send.ts';
import type { Plug } from '../../../plug.ts';
import type { Came, Morning, Offer, Sale } from '../../../plug/rooms/get-paid.ts';
import { Counter } from './counter.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => vi.restoreAllMocks());
const partial = <T,>(fields: Partial<T>): T => fields as T;
const code = 'ABC123123123',
  ME = `0x${'1'.repeat(40)}`,
  BUYER = `0x${'3'.repeat(40)}`,
  TOKEN = '0x000000000000000000000000000000000000d011',
  PAYMENT = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11',
  at = new Date().toISOString();

/** $2.50 as our service hands it to the seller's own wallet. */
async function handed(id: string) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`get-paid:number:${id}`))),
    number = `0x${Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')}`,
    word = (of: bigint | string): string => (typeof of === 'bigint' ? of.toString(16) : of.slice(2)).padStart(64, '0'),
    words = [ME, BUYER, 2_500_000n, 0n, BigInt(Math.floor(Date.now() / 1000) + 600), number, 224n, 65n, 1n, 2n, 27n];
  return { payment: id, chainId: 84532, to: TOKEN, data: `0xcf092995${words.map(word).join('')}` };
}
/** The till on the real engine, before a service that goes on saying what it said until `says` is called. */
async function till(back: string, paid: Paid) {
  const send = await handed(back),
    pay = vi.fn(async () => paid),
    tell = new Set<() => void>(),
    line = (some: Partial<Came>): Sale => ({
      offer: partial<Offer>({ code, title: 'Flat white', amount: '20', dueAt: at, kind: 'sale', state: 'open', paid: true }),
      came: [
        partial<Came>({
          ...{ id: PAYMENT, code, kind: 'sale', how: 'wallet', wallet: BUYER, amount: '20', back: '0', backComing: '0', backAt: null },
          ...{ at, final: true, stray: false, ownBack: true, left: '17.5', toSend: null },
          ...some,
        }),
      ],
    }),
    morning = partial<Morning>({
      ...{ buys: [], came: [], practice: true },
      network: { name: 'Base Sepolia', chainId: 84532, token: TOKEN, coin: 'USDC' },
    });
  const answer = (of: unknown, when = 1) => ({ data: of, failure: null, at: when }),
    fixed = answer(morning);
  let now = answer(line({ toSend: { back, amount: '2.5', until: new Date(Date.now() + 600_000).toISOString(), over: false } }));
  const sales = createGetPaid(
    {
      api: () =>
        partial<ApiClient>({
          scopedRest: (async (): Promise<ApiResult<unknown>> => ({
            ok: true,
            data: { back: { id: back }, send },
          })) as never,
        }),
      userId: { read: () => 'user-1', watch: () => () => undefined },
      address: { read: () => ME, watch: () => () => undefined },
      sign: vi.fn(),
      reach: async () => null,
      next: async () => 7,
      pay,
      alone: async (_, work) => ({ done: await work() }),
      read: ((key: string) => ({
        read: () => (key.includes(':sale:') ? now : fixed),
        watch: (on: () => void) => {
          const own = () => on();
          tell.add(own);
          return () => void tell.delete(own);
        },
      })) as never,
      again: () => undefined,
      choose: () => undefined,
      moved: () => undefined,
    },
    { origin: () => 'https://here.test', wait: async () => undefined },
  );
  const host = document.createElement('div'),
    root = createRoot(host),
    engine = { owner: sales.user, sales };
  document.body.append(host);
  await act(async () => root.render(<Counter plug={partial<Plug>({})} at={`sale/${code}`} engine={engine} to={vi.fn()} door={vi.fn()} />));
  const button = () => [...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Hold to'));
  return {
    host,
    button,
    async hold() {
      const on = button()!;
      on.setPointerCapture = () => undefined;
      await act(async () => void on.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 1 })));
      await vi.waitFor(() => expect(pay).toHaveBeenCalledTimes(1), { timeout: 4000 });
      await act(async () => undefined);
    },
    /** The service answers once more. */
    says: (some?: Partial<Came>) =>
      act(async () => {
        now = answer(some ? line(some) : now.data, now.at + 1);
        for (const one of [...tell]) one();
      }),
    close: () => act(() => (root.unmount(), host.remove())),
  };
}

// Catches: a button to send it again, seconds after the seller's wallet has sent it (#22927), and “on the way” for what another network took (2 Jan 2027).
it('a refund that the wallet has sent is being sent until our service has seen it, and can be sent again only after a while', async () => {
  const { host, hold, button, says, close } = await till('sent-1', { is: 'sent', hash: '0xabc' });
  expect(host.textContent).toContain('isn’t sent yet');
  await hold();
  for (const again of [false, true]) {
    if (again) await says();
    expect(host.textContent).toContain('Sending your refund of $2.50…');
    expect(host.textContent).not.toMatch(/on the way|going back|sent yet/);
    expect(button()).toBeUndefined();
  }
  const later = Date.now() + 61_000;
  vi.spyOn(Date, 'now').mockReturnValue(later);
  await says();
  expect(host.textContent).toContain('isn’t sent yet');
  expect(button()?.textContent).toContain('Hold to send $2.50');
  // Once it is seen, it counts once.
  await says({ back: '2.5' });
  expect(host.textContent).toContain(
    '$2.50 went back to the card or wallet that paid. For a few more minutes the network could still undo it.',
  );
  // Catches: a shop that reads the guest has it, where the card was somebody else's and its owner has it (#23596).
  expect(host.textContent).not.toMatch(/on the way|Refunded|guest/);
  expect(host.textContent).not.toContain('going back');
  close();
});
it.each<[string, Paid]>([
  ['gave no answer', { is: 'lost' }],
  ['said no', { is: 'no', refused: 'next.wallet_rejected', words: 'Rejected in your wallet.' }],
])('a refund whose wallet %s can be sent at once', async (how, paid) => {
  const { host, hold, button, close } = await till(how, paid);
  await hold();
  expect(host.textContent).toContain('isn’t sent yet');
  expect(button()?.textContent).toContain('Hold to send $2.50');
  close();
});
