import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sleep } from '@intafaced/contracts/sleep';
import type { OrderIntent, VenueApi } from '../venue-api';
import { createVenueActions, type Acting, type RunAction } from './send-action';
import { planMemory } from './send-memory';

const partial = <T>(x: Partial<T>): T => x as T;
const OWNER = '0x1111111111111111111111111111111111111111';
const TYPED = { domain: { name: 'INTAFACED Practice' }, types: {}, primaryType: 'Order', message: {} };
const HELD_MS = 15_000;
/** Our service looks this long for an action that it doesn't know. */
const LOOKS_MS = 1_600;
const UNKNOWN = { ok: false, reason: 'error', code: 'trade.venue_action_unknown', message: 'no action of yours' } as const;
const UNREAD = { ok: false, reason: 'uncertain', message: 'no answer' } as const;
const BUSY = { ok: false, reason: 'error', code: 'trade.venue_market_busy', message: 'another order is still waiting' } as const;

/** Our service as it holds markets: for fifteen seconds once an order is ready, and until the venue answers once it is signed. */
function service() {
  const held = new Map<string, { key: string; until: number | null }>();
  const marketOf = new Map<string, string>();
  const at = { slowMs: 0, sendMs: 0, prepared: 'answers', submitted: 'answers', away: 0 };
  const sent: string[] = [];
  const released: string[] = [];
  const taken = (market: string, key: string) => {
    const one = held.get(market);
    return one !== undefined && one.key !== key && (one.until === null || one.until > Date.now());
  };
  const venue = {
    prepare: async ({ intent, signer }: { intent: OrderIntent; signer: unknown }) => {
      const { clientOrderKey: key, symbol } = intent;
      await sleep(at.slowMs / 2);
      if (taken(symbol, key)) return BUSY;
      held.set(symbol, { key, until: Date.now() + HELD_MS });
      marketOf.set(key, symbol);
      await sleep(at.slowMs / 2);
      if (at.prepared === 'answer lost') return UNREAD;
      const prepared = { venueId: 'hl', signer, nonce: '7', venueClientOrderId: '0xid', typedData: TYPED, digest: '0xcd' };
      return { ok: true, data: { actionKey: key, prepared, reused: sent.includes(key), signed: sent.includes(key), lastOutcome: null } };
    },
    submit: async (key: string) => {
      if (at.submitted === 'refused') return { ok: false, reason: 'error', code: 'trade.daily_loss', message: 'refused' };
      if (at.submitted === 'busy sending') return { ok: false, reason: 'error', code: 'idempotency.in_progress', message: 'being sent' };
      const market = marketOf.get(key)!;
      if (taken(market, key)) return BUSY;
      held.set(market, { key, until: null });
      sent.push(key);
      await sleep(at.sendMs);
      if (at.submitted === 'answer lost') return UNREAD;
      held.delete(market);
      const outcome = { definite: true, accepted: true, venueRef: null, order: null, asOf: new Date().toISOString() };
      return { ok: true, data: { actionKey: key, outcome, readBack: null } };
    },
    release: async (key: string) => {
      released.push(key);
      if (at.away > 0) return ((at.away -= 1), UNREAD);
      if (!marketOf.has(key)) return sleep(LOOKS_MS).then(() => UNKNOWN);
      for (const [market, one] of held) if (one.key === key && one.until !== null) held.delete(market);
      return { ok: true, data: { state: 'free' } };
    },
  };
  const sign = vi.fn(async () => ({ status: 'signed', signature: '0xsig' }));
  const acting = partial<Acting>({
    owner: OWNER,
    venue: partial<VenueApi>(venue as never),
    sign,
    connect: async () => ({ ok: true }),
    session: () => null,
    say: (words: string) => words,
  } as never);
  const memory = planMemory({ holds: () => true, wroteDown: () => true, words: '' });
  /** Two places of the page that send: a row, and the button that closes everything. */
  return { at, sent, released, sign, row: createVenueActions(() => acting, memory).run, all: createVenueActions(() => acting, memory).run };
}

const close = (draft: string, symbol = 'BTC-PERP'): OrderIntent => ({
  kind: 'place_order',
  symbol,
  side: 'sell',
  type: 'market',
  amount: '1',
  price: '100',
  timeInForce: 'IOC',
  reduceOnly: true,
  clientOrderKey: `close:test:${draft}`,
  builderFee: null,
});

describe('a market is free again at once when nothing was sent, and only then', () => {
  let page: EventTarget;
  let world: ReturnType<typeof service>;
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
    page = new EventTarget();
    vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
    vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page));
    world = service();
  });
  afterEach(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const settled = async <T>(asked: Promise<T>): Promise<T> => {
    let over = false;
    void asked.finally(() => (over = true)).catch(() => undefined);
    while (!over) await vi.advanceTimersByTimeAsync(10);
    return asked;
  };
  const DONE = { kind: 'outcome', outcome: { accepted: true } };

  // Catches: a close taken back at the last moment, or refused, after which nothing closes that position for fifteen seconds.
  it.each<[string, (run: RunAction) => ReturnType<RunAction>]>([
    ['taken back in the step in which it would leave', (run) => run(close('first'), { leaves: () => false })],
    [
      'given up while it is being signed',
      (run) => {
        const back = new AbortController();
        world.sign.mockImplementationOnce(async () => (back.abort(), { status: 'signed', signature: '0xsig' }));
        return run(close('first'), { givenUp: back.signal });
      },
    ],
    [
      'declined in the wallet',
      (run) => {
        world.sign.mockResolvedValueOnce({ status: 'rejected', signature: '' });
        return run(close('first'));
      },
    ],
    [
      'refused by our service before it was sent',
      async (run) => {
        world.at.submitted = 'refused';
        return run(close('first')).finally(() => (world.at.submitted = 'answers'));
      },
    ],
    [
      'made ready without an answer',
      async (run) => {
        world.at.prepared = 'answer lost';
        return run(close('first')).finally(() => (world.at.prepared = 'answers'));
      },
    ],
  ])('%s', async (_name, first) => {
    world.at.slowMs = 100;
    expect(await settled(first(world.row))).not.toMatchObject({ kind: 'outcome' });
    expect(await settled(world.all(close('second')))).toMatchObject(DONE);
    expect(world.sent).toEqual(['close:test:second']);
    expect(world.released).toEqual(['close:test:first']);
    expect(Date.now()).toBeLessThan(1_000);
  });

  // Catches: a close our service refused outright, after which the next press waits for a market that was never held.
  it('one that our service refused to make ready gives nothing back, and the next press goes out without a wait', async () => {
    world.at.submitted = 'answer lost';
    await settled(world.row(close('open', 'ETH-PERP')));
    expect(await settled(world.row(close('refused', 'ETH-PERP')))).toMatchObject({ kind: 'refused', code: BUSY.code });
    const from = Date.now();
    expect(await settled(world.all(close('again', 'ETH-PERP')))).toMatchObject({ kind: 'refused', code: BUSY.code });
    expect(Date.now() - from).toBeLessThan(100);
    expect(world.released).toEqual([]);
  });

  // Catches: the market taken after the person let go, by an answer that was still on its way, so that their next press is refused.
  it('given up while our service is still being asked: the next press waits for that answer, and only one order goes out', async () => {
    world.at.slowMs = 1_200;
    const back = new AbortController();
    const first = world.row(close('first'), { givenUp: back.signal });
    await vi.advanceTimersByTimeAsync(100);
    back.abort();
    const other = world.all(close('elsewhere', 'ETH-PERP'));
    const second = world.all(close('second'));
    await vi.advanceTimersByTimeAsync(1_250);
    expect(world.sent).toEqual(['close:test:elsewhere']);
    expect(await settled(second)).toMatchObject(DONE);
    expect(await first).toEqual({ kind: 'rejected' });
    expect(await other).toMatchObject(DONE);
    expect(world.sent).toEqual(['close:test:elsewhere', 'close:test:second']);
    expect(world.sign).toHaveBeenCalledTimes(2);
  });

  // Catches: a market that stays held because the connection was away in that moment, or a press that waits for it without an end.
  it('is asked for again when the connection comes back, and the next press never waits longer than three seconds', async () => {
    world.at.away = 2;
    await settled(world.row(close('first'), { leaves: () => false }));
    await vi.advanceTimersByTimeAsync(3_100);
    expect(world.released).toHaveLength(3);
    expect(await settled(world.all(close('second')))).toMatchObject(DONE);

    world.at.away = 99;
    await settled(world.row(close('third'), { leaves: () => false }));
    const from = Date.now();
    expect(await settled(world.all(close('fourth')))).toMatchObject({ kind: 'refused', code: BUSY.code });
    expect(Date.now() - from).toBeLessThanOrEqual(3_100);
  });

  // Catches: a tab that closes in that moment and leaves the position without a way out in the next one.
  it('is given back when the page closes, but not once the order is on its way', async () => {
    world.at.slowMs = 100;
    world.at.sendMs = 100;
    const going = world.row(close('first'));
    await vi.advanceTimersByTimeAsync(60);
    page.dispatchEvent(new Event('pagehide'));
    expect(world.released).toEqual(['close:test:first']);
    await vi.advanceTimersByTimeAsync(80);
    expect(world.sent).toEqual(['close:test:first']);
    page.dispatchEvent(new Event('pagehide'));
    await settled(going);
    page.dispatchEvent(new Event('pagehide'));
    expect(world.released).toHaveLength(1);
  });

  // Catches: a market given back while an order may be at the exchange, so that a second one goes out beside it.
  it.each<[string, () => Promise<unknown>]>([
    [
      'its answer was lost',
      () => {
        world.at.submitted = 'answer lost';
        return world.row(close('first'));
      },
    ],
    [
      'it was given up after it had left',
      () => {
        world.at.submitted = 'answer lost';
        world.at.sendMs = 100;
        const back = new AbortController();
        setTimeout(() => back.abort(), 50);
        return world.row(close('first'), { givenUp: back.signal, leaves: () => true });
      },
    ],
    [
      'it was lost, and a second try of the same one is refused',
      async () => {
        world.at.submitted = 'answer lost';
        await world.row(close('first'));
        world.at.submitted = 'refused';
        return world.row(close('first'), { resendLostWithSameSignature: true });
      },
    ],
  ])('never when %s', async (_name, first) => {
    await settled(first());
    await vi.advanceTimersByTimeAsync(2_000);
    expect(world.released).toEqual([]);
    expect(await settled(world.all(close('second')))).toMatchObject({ kind: 'refused', code: BUSY.code });
    expect(world.sent).toEqual(['close:test:first']);
  });

  // Catches: the same for one that another tab is sending under the same name at this moment.
  it('never when another request is sending that same order', async () => {
    world.at.submitted = 'busy sending';
    await settled(world.row(close('first')));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(world.released).toEqual([]);
  });

  // Catches: a call for nothing after every order, or a second press that waits although nothing was given up.
  it('asks for nothing after an order that was answered', async () => {
    expect(await settled(world.row(close('first')))).toMatchObject(DONE);
    expect(await settled(world.all(close('second')))).toMatchObject(DONE);
    expect(world.released).toEqual([]);
    expect(Date.now()).toBeLessThan(200);
  });
});
