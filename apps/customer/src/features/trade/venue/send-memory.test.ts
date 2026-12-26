import { NOTIFY_ANSWER_WAIT } from '@intafaced/contracts/notify-notify-procedures';
import { venueClientOrderId } from '@intafaced/venue-contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountHeard } from '../../../shared/account-stands';
import type { OrderIntent, VenueApi, VenuePosition } from '../venue-api';
import { createVenueActions, type Acting } from './send-action';
import { closesOfGone, deskMemory, noOrders, planMemory, shownOnDesk, type SendMemory } from './send-memory';
import { holdBook, type Held } from './unanswered';
import { heardOfWaits, ownTryOf, waitTries } from '../../notifications/plain';
import { becameOf, waitedOrder } from './waited-order.testkit';
import { findOutWaits, type FoundWait } from './waits-out';

const partial = <T>(x: Partial<T>): T => x as T;
const OWNER = '0x1111111111111111111111111111111111111111';
const VENUE = 'hl';
const TYPED = { domain: { name: 'Exchange' }, types: {}, primaryType: 'Agent', message: {} };
type Road = 'answers' | 'answer lost' | 'never arrives';

function browser(): Storage {
  const kept = new Map<string, string>();
  return {
    getItem: (name) => kept.get(name) ?? null,
    setItem: (name, value) => void kept.set(name, value),
    removeItem: (name) => void kept.delete(name),
    key: (i) => [...kept.keys()][i] ?? null,
    clear: () => kept.clear(),
    get length() {
      return kept.size;
    },
  };
}

/** One exchange behind our service, and a road to it that can break on either side of it. */
function exchange() {
  const orders = new Map<string, { status: string; filled: string }>();
  const at = { road: 'answers' as Road, settles: 'waiting', written: [] as number[] };
  const asOf = '2026-12-23T00:00:00.000Z';
  const answer = <T>(data: T) => ({ ok: true as const, data });
  const venue = {
    prepare: vi.fn(async ({ intent, signer }: { intent: OrderIntent; signer: unknown }) => {
      const id = venueClientOrderId(VENUE, intent.clientOrderKey);
      const prepared = { venueId: VENUE, signer, nonce: '7', venueClientOrderId: id, typedData: TYPED, digest: '0xcd' };
      return answer({ actionKey: intent.clientOrderKey, prepared, reused: false, signed: false, lastOutcome: null });
    }),
    submit: vi.fn(async (key: string) => {
      at.written.push(holdBook(OWNER).list().length);
      if (at.road !== 'never arrives') orders.set(venueClientOrderId(VENUE, key), { status: 'filled', filled: '1' });
      if (at.road !== 'answers') return { ok: false, reason: 'uncertain', message: 'no answer' };
      return answer({ actionKey: key, outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf }, readBack: null });
    }),
    orderByClientId: async (_: string, id: string) => answer({ value: orders.get(id) ?? null, asOf }),
  };
  const api = { call: vi.fn(async () => answer({ state: at.settles, detail: null })) };
  const sign = vi.fn(async () => ({ status: 'signed', signature: '0xsig' }));
  return { at, orders, venue: partial<VenueApi>(venue as never), api, submit: venue.submit, sign };
}
type World = ReturnType<typeof exchange>;

const order = (draft: string, reduceOnly = false): OrderIntent => ({
  kind: 'place_order',
  symbol: 'BTC-PERP',
  side: reduceOnly ? 'sell' : 'buy',
  type: 'market',
  amount: '1',
  price: '100',
  timeInForce: 'IOC',
  reduceOnly,
  clientOrderKey: `order:test:btc:${draft}`,
  builderFee: null,
});

const desk = (world: World) =>
  through(
    world,
    deskMemory(() => ({ owner: OWNER, api: world.api as never, venue: world.venue, say: (words) => words })),
  );
function through({ venue, sign }: World, memory: SendMemory) {
  const acting = partial<Acting>({
    owner: OWNER,
    venue,
    sign,
    connect: async () => ({ ok: true }),
    session: () => null,
    say: (words: string) => words,
  } as never);
  return createVenueActions(() => acting, memory);
}

/** An order our service made ready itself: it then waits for the date or the exits. */
async function prepared({ venue }: World, draft: string) {
  const answer = await venue.prepare({ intent: order(draft), signer: { role: 'owner', address: OWNER } } as never);
  if (!answer.ok) throw new Error('the test service prepares every order');
  return [answer.data, { intent: order(draft) }] as const;
}

/** What the new front writes down before its order leaves. */
const fromTheNewFront = (draft: string): Held => {
  const key = order(draft).clientOrderKey;
  const sent = [{ by: 'order' as const, id: venueClientOrderId(VENUE, key), key }];
  return { review: 'r1', market: 'BTC-PERP', does: 'open', since: Date.now(), words: '', sent, asked: [], lost: true };
};

describe('today’s desk and the new front share one memory of an order without an answer', () => {
  beforeEach(() => vi.stubGlobal('localStorage', browser()));
  afterEach(() => vi.unstubAllGlobals());

  // Catches: the order leaves before the other front can know of it, so a page that dies here lets the same order out twice.
  it('writes an order down before it leaves, and forgets it only when the answer is there', async () => {
    const world = exchange();
    const actions = desk(world);
    const press = () => actions.run(order('a'));
    const answers = await Promise.all([press(), press(), press()]);
    expect(answers.map((one) => one.kind)).toEqual(['outcome', 'outcome', 'outcome']);
    expect(world.at.written).toEqual([1]);
    expect(holdBook(OWNER).list()).toEqual([]);
    world.at.road = 'answer lost';
    await actions.run(order('b'));
    expect(holdBook(OWNER).list()).toMatchObject([{ market: 'BTC-PERP', does: 'open', lost: true }]);
  });

  // Catches: a list of positions that says nothing about a close and still ends it: one of another venue, one read before the close went out,
  // or one that still holds the position. Its next close would then go out before anybody looked at what the first one did.
  it.each<[string, Partial<Held>, number, string[], boolean]>([
    ['its position is gone', {}, 1_000, ['ETH-PERP'], true],
    ['its position is still there', {}, 1_000, ['BTC-PERP'], false],
    ['the list is older than the close', {}, -1_000, [], false],
    ['it went to another venue', { sent: [{ by: 'order', id: '0xlost', key: 'lost', venue: 'other' }] }, 1_000, [], false],
    ['it was no close', { does: 'open' }, 1_000, [], false],
  ])('ends a close with its position, and nothing else: %s', (_name, over, later, open, gone) => {
    const held: Held = { ...fromTheNewFront('lost'), does: 'close', ...over };
    holdBook(OWNER).put(held);
    const value = open.map((symbol) => partial<VenuePosition>({ symbol, side: 'long', size: '1' }));
    closesOfGone(OWNER, { asOf: new Date(held.since + later).toISOString(), value } as never);
    expect(
      holdBook(OWNER)
        .list()
        .map((one) => one.gone === true),
    ).toEqual([gone]);
  });

  // Catches: an order whose answer was lost in one front goes out a second time from the other, or from this one after a reload.
  it.each([
    [
      'the new front',
      async (world: World) => {
        holdBook(OWNER).put(fromTheNewFront('lost'));
        world.orders.set(venueClientOrderId(VENUE, order('lost').clientOrderKey), { status: 'filled', filled: '1' });
      },
    ],
    [
      'this desk, before a reload',
      async (world: World) => {
        world.at.road = 'answer lost';
        await desk(world).run(order('lost'));
        world.at.road = 'answers';
      },
    ],
    [
      'the new front, which has said so only there',
      async (world: World) => {
        const held = fromTheNewFront('lost');
        world.orders.set(venueClientOrderId(VENUE, order('lost').clientOrderKey), { status: 'filled', filled: '1' });
        holdBook(OWNER).put(held);
        holdBook(OWNER).settle(held, 'next', { reached: true, words: '' });
      },
    ],
  ])('says once that the order lost in %s did arrive, before it sends the next', async (_, lose) => {
    const world = exchange();
    await lose(world);
    const actions = desk(world);
    expect(await actions.run(order('again'))).toMatchObject({ kind: 'refused', code: 'trade.venue_order_arrived' });
    expect(world.orders.size).toBe(1);
    expect(await actions.run(order('again'))).toMatchObject({ kind: 'outcome' });
    expect(world.orders.size).toBe(2);
  });

  // Catches: a way of sending that signs without asking: an order lost with a page goes out twice, or the market stays shut.
  it.each([
    ['is pressed', async (world: World) => desk(world).run(order('next'))],
    [
      'waits for its price',
      async (world: World) => desk(world).run({ ...order('next'), trigger: { price: '90', source: 'mark', role: 'take_profit' } }),
    ],
    ['comes prepared, with an expiry or exits', async (world: World) => desk(world).sendPrepared(...(await prepared(world, 'next')))],
    [
      'was signed before, and is sent again',
      async (world: World) => {
        const kept = { digest: '0xcd', signature: '0xsig', signedBy: OWNER };
        return desk(world).resend(order('next'), { signature: kept });
      },
    ],
  ])('asks about what a dead page left behind before it signs an order that %s', async (_, sendNext) => {
    const world = exchange();
    // It arrived, and the page died before the answer. This browser can't tell whether another tab is still sending it.
    holdBook(OWNER).put({ ...fromTheNewFront('gone'), since: Date.now() - 60_000, lost: false });
    world.orders.set(venueClientOrderId(VENUE, order('gone').clientOrderKey), { status: 'filled', filled: '1' });
    expect(await sendNext(world)).toMatchObject({ kind: 'refused', code: 'trade.venue_order_arrived' });
    expect(world.sign).not.toHaveBeenCalled();
    expect(world.orders.size).toBe(1);
    // It never left our service, and nothing but this press asks about it.
    holdBook(OWNER).put(fromTheNewFront('lost'));
    world.at.settles = 'lapsed';
    expect(await sendNext(world)).toMatchObject({ kind: 'outcome' });
    expect(holdBook(OWNER).list()).toEqual([]);
  });

  // Catches: a lost order that may still arrive no longer stands in the way, or one that never can blocks the market for good.
  it('holds the next order back while the lost one may still arrive, and lets it go when it can’t', async () => {
    const world = exchange();
    holdBook(OWNER).put(fromTheNewFront('lost'));
    const actions = desk(world);
    expect(await actions.run(order('next'))).toMatchObject({ kind: 'refused', code: 'trade.venue_order_unanswered' });
    expect(world.submit).not.toHaveBeenCalled();
    world.at.settles = 'lapsed';
    expect(await actions.run(order('next'))).toMatchObject({ kind: 'outcome' });
    expect(world.orders.size).toBe(1);
  });

  // Catches: the memory taking away the way out of a position, or the repeat of the lost order itself.
  it('never stands in the way of a whole close, nor of the same order sent again', async () => {
    const world = exchange();
    world.at.road = 'never arrives';
    const actions = desk(world);
    await actions.run(order('close', true));
    expect(await actions.run(order('other close', true))).toMatchObject({ kind: 'refused' });
    world.at.road = 'answers';
    expect(await actions.run(order('whole', true), { whole: true })).toMatchObject({ kind: 'outcome' });
    expect(await actions.resend(order('close', true))).toMatchObject({ kind: 'outcome' });
    expect(holdBook(OWNER).list()).toEqual([]);
  });

  // Catches: a copy that tells what became of the orders of the account before it, waits for one that it never sent, or calls it never sent
  // because its own exchange doesn't know it, so that the same goes out twice once the account is back.
  it('keeps what one account sent for that account, while another one stands behind the address', async () => {
    const world = exchange();
    let clock = Date.now();
    const stands = (account: string) => accountHeard(OWNER, { venueId: VENUE, account, asOf: new Date((clock += 1_000)).toISOString() });
    const book = holdBook(OWNER);
    const actions = desk(world);
    stands('1');
    const early = { ...fromTheNewFront('early'), review: 'early', does: 'close' as const };
    book.put(early);
    book.settle(early, null, { reached: true, words: 'It arrived.' });
    world.at.road = 'answer lost';
    await actions.run(order('lost'));
    world.at.road = 'answers';
    const lostId = venueClientOrderId(VENUE, order('lost').clientOrderKey);
    const there = world.orders.get(lostId)!;

    stands('2');
    world.orders.clear();
    world.at.settles = 'lapsed';
    expect([book.list(), book.told(), book.of('BTC-PERP')]).toEqual([[], [], null]);
    expect(book.unsaid('desk', { market: 'BTC-PERP', does: 'close', review: '' })).toBeNull();
    expect(book.knows(order('lost').clientOrderKey)).toBe(true);
    // What the copy does there is told there, and takes nothing away of the other one.
    expect(await actions.run(order('of the copy'))).toMatchObject({ kind: 'outcome' });
    const own = { ...fromTheNewFront('own'), review: 'own' };
    book.put(own);
    book.settle(own, null, { reached: false, words: 'It didn’t.' });
    expect(book.told()).toMatchObject([{ review: 'own' }]);

    stands('1');
    world.orders.set(lostId, there);
    expect(book.told()).toMatchObject([{ review: 'early', said: [] }]);
    expect(book.list()).toMatchObject([{ lost: true, account: '1' }]);
    expect(await actions.run(order('again'))).toMatchObject({ kind: 'refused', code: 'trade.venue_order_arrived' });
  });

  // Catches: what became of an order from before the account was noted, told on a copy that was made since.
  it('tells nothing of which nobody can say whose it was, and still says it before the same goes out again', () => {
    const who = `0x${'2'.repeat(40)}`;
    const book = holdBook(who);
    const early = fromTheNewFront('early');
    book.put(early);
    book.settle(early, null, { reached: true, words: 'It arrived.' });
    expect(book.told()).toMatchObject([{ review: 'r1' }]);
    accountHeard(who, { venueId: VENUE, account: '2', asOf: new Date().toISOString() });
    expect(book.told()).toEqual([]);
    expect(book.unsaid('desk', { market: 'BTC-PERP', does: 'open', review: '' })).toMatchObject({ review: 'r1' });
  });

  // Catches: the answer about a lost order that comes from the account that has just taken the place of its own, taken for the truth about it.
  it('takes no answer about a lost order from another account than its own', async () => {
    const world = exchange();
    let clock = Date.now() + 60_000;
    const stands = (account: string) => accountHeard(OWNER, { venueId: VENUE, account, asOf: new Date((clock += 1_000)).toISOString() });
    stands('1');
    holdBook(OWNER).put(fromTheNewFront('lost'));
    // The copy is made while it is asked about: its exchange shows nothing of it, and our service has nothing more to send.
    world.at.settles = 'lapsed';
    world.api.call.mockImplementationOnce(async () => {
      stands('2');
      return { ok: true as const, data: { state: 'lapsed', detail: null } };
    });
    expect(await desk(world).run(order('of the copy'))).toMatchObject({ kind: 'outcome' });
    stands('1');
    expect(holdBook(OWNER).list()).toMatchObject([{ review: 'r1', lost: true }]);
    // Made and cleared again in that moment: nobody can say which one answered.
    world.api.call.mockImplementationOnce(async () => {
      stands('2');
      stands('1');
      return { ok: true as const, data: { state: 'lapsed', detail: null } };
    });
    expect(await desk(world).run(order('next'))).toMatchObject({ kind: 'refused', code: 'trade.venue_order_unanswered' });
    expect(holdBook(OWNER).list()).toMatchObject([{ review: 'r1', lost: true }]);
  });

  it('sends nothing when what was sent before can’t be read', async () => {
    const world = exchange();
    localStorage.setItem(`if.venue.unanswered.${OWNER}.r1`, '{');
    expect(await desk(world).run(order('a'))).toMatchObject({ kind: 'refused', code: 'trade.venue_orders_unreadable' });
    expect(world.submit).not.toHaveBeenCalled();
  });

  // Catches: the desk shows that the lost order was filled, and then still refuses the next one because of it.
  it('goes on at once after the desk itself has shown the lost order', async () => {
    const world = exchange();
    world.at.road = 'answer lost';
    const actions = desk(world);
    await actions.run(order('lost'));
    shownOnDesk(OWNER, venueClientOrderId(VENUE, order('lost').clientOrderKey));
    world.at.road = 'answers';
    expect(await actions.run(order('next'))).toMatchObject({ kind: 'outcome' });
    expect(holdBook(OWNER).unsaid('next', { market: 'BTC-PERP', does: 'open', review: '' })).toMatchObject({ reached: true });
  });

  // Catches: a new kind of plan in the new front that sends an order without having asked, or without having written it down.
  it('gives a plan leave only while it holds the market, and lets nothing out that isn’t written down', async () => {
    const world = exchange();
    const [holding, written] = [new Set<string>(), new Set<string>()];
    const words = 'Review this first.';
    const plan = planMemory({ holds: (market) => holding.has(market), wroteDown: (key) => written.has(key), words });
    const refused = { kind: 'refused', code: 'trade.venue_order_not_asked', message: words };
    for (const memory of [plan, noOrders(words)]) {
      expect(await through(world, memory).run(order('a'))).toMatchObject(refused);
      expect(await through(world, memory).sendPrepared(...(await prepared(world, 'a')))).toMatchObject(refused);
    }
    expect(world.sign).not.toHaveBeenCalled();
    holding.add('BTC-PERP');
    expect(await through(world, plan).run(order('b'))).toMatchObject(refused);
    expect(world.submit).not.toHaveBeenCalled();
    const onSigned = () => void written.add(order('b').clientOrderKey);
    expect(await through(world, plan).run(order('b'), { onSigned })).toMatchObject({ kind: 'outcome' });
  });
});

/** Our service, which gives a waiting order to one try only. Each message to it can be lost on the way there or on the way back. */
function waitService() {
  const kept = { answer: null as string | null, by: null as string | null, moved: false };
  const lose: ('there' | 'back' | 'neither')[] = [];
  const call = async (_record: unknown, { answer, by }: { answer: string; by: string }) => {
    const lost = lose.shift();
    const said = () => {
      if (answer === 'not_sent' && kept.by === by) Object.assign(kept, { answer: null, by: null });
      else if (answer === 'opened' && kept.moved) return { ok: false, reason: 'error', status: 409, code: 'alert.wait_moved' };
      else if (answer === 'opened' && kept.answer === null) Object.assign(kept, { answer, by });
      else if (answer === 'opened' && kept.by !== by) return { ok: false, reason: 'error', status: 409, code: 'alert.wait_answered' };
      return { ok: true, data: { alert: { wait: { ...kept } } } };
    };
    if (lost === 'there') return { ok: false, reason: 'uncertain', message: 'no answer' };
    const answered = said();
    return lost === 'back' ? { ok: false, reason: 'uncertain', message: 'no answer' } : answered;
  };
  return { kept, lose, call };
}

describe('a waiting order goes out at most once', () => {
  /** Somebody else in each test: a page tells our service about one person's orders once at a time. */
  let [person, users] = ['', 0];
  beforeEach(() => {
    person = `u${++users}`;
    vi.stubGlobal('localStorage', browser());
    vi.stubGlobal('window', new EventTarget());
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** One page with that order's review open. Every yes there makes an order of its own, as the reviews do. */
  function page(world: World, service: ReturnType<typeof waitService>, name: string) {
    const waited = waitedOrder({ api: { call: service.call } as never, userId: person, owner: OWNER, say: (words) => words }, 'w1');
    const actions = desk(world);
    let presses = 0;
    const yes = (draft = `${name}-${++presses}`) =>
      actions.run(order(draft), { around: (send, proof) => waited.send(order(draft).clientOrderKey, send, becameOf, proof) });
    return { yes, waited };
  }
  const no = (code: string) => expect.objectContaining({ kind: 'refused', code });
  const refusedOnce = ({ submit }: World) =>
    submit.mockResolvedValueOnce({ ok: false, reason: 'error', message: 'too small', code: 'trade.venue.refused' } as never);

  // Catches: two tabs or two devices that both say yes to one waiting order, at the same moment or one after the other.
  it.each([
    ['an order of its own', 'one', 'two'],
    ['an order with the same key', 'same', 'same'],
  ])('only the first of two pages that say yes sends it, each with %s', async (_, first, second) => {
    const [world, service] = [exchange(), waitService()];
    const [one, two] = [page(world, service, 'one'), page(world, service, 'two')];
    const both = await Promise.all([one.yes(first), two.yes(second)]);
    expect(both.map(({ kind }) => kind).sort()).toEqual(['outcome', 'refused']);
    expect(await two.yes()).toEqual(no('trade.wait_answered'));
    expect([one.waited.asks(), two.waited.asks()]).toEqual([false, false]);
    expect(await one.yes()).toEqual(no('trade.wait_answered'));
    expect(world.submit).toHaveBeenCalledTimes(1);
    expect(service.kept.answer).toBe('opened');
  });

  // Catches: an order written for the exchange we traded on before, sent on the new one from a review that was open already.
  it('one of another exchange never goes out, and says why', async () => {
    const [world, service] = [exchange(), waitService()];
    const { yes, waited } = page(world, service, 'one');
    service.kept.moved = true;
    for (const _ of [1, 2]) expect(await yes()).toMatchObject({ kind: 'refused', code: 'trade.wait_moved', message: 'Other exchange' });
    expect(world.submit).not.toHaveBeenCalled();
    expect(waited.asks()).toBe(false);
  });

  // Catches: an order that went out and keeps asking, because the message that says so was lost.
  it.each(['there', 'back'] as const)(
    'sends nothing while our service’s answer is lost on the way %s, and once when it comes',
    async (way) => {
      const [world, service] = [exchange(), waitService()];
      const { yes, waited } = page(world, service, 'one');
      service.lose.push(way, 'there');
      expect(await yes()).toEqual(no('trade.wait_not_taken'));
      expect(world.submit).not.toHaveBeenCalled();
      expect(waited.asks()).toBe(true);
      expect(await yes()).toMatchObject({ kind: 'outcome' });
      expect(world.submit).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(service.kept.answer).toBe('opened');
    },
  );

  it('one that may have gone out never asks again; the same order may be sent again under its own key', async () => {
    const [world, service] = [exchange(), waitService()];
    const { yes, waited } = page(world, service, 'one');
    world.at.road = 'never arrives';
    expect(await yes('a')).toMatchObject({ kind: 'unknown' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(service.kept.answer).toBe('opened');
    expect(waited.asks()).toBe(false);
    refusedOnce(world);
    expect(await yes('a')).toMatchObject({ kind: 'refused' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(service.kept.answer).toBe('opened');
    expect(await page(world, service, 'two').yes()).toEqual(expect.objectContaining({ kind: 'refused' }));
    expect(world.submit).toHaveBeenCalledTimes(2);
  });

  // Catches: a close that the exchange refused and that never asks again, or one given back after it was sent on the second try.
  it('one the exchange refused asks again, also when the first message about that is lost', async () => {
    const [world, service] = [exchange(), waitService()];
    refusedOnce(world);
    service.lose.push('neither', 'there');
    expect(await page(world, service, 'one').yes()).toMatchObject({ kind: 'refused', code: 'trade.venue.refused' });
    expect(service.kept.answer).toBe('opened');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(service.kept.answer).toBeNull();
    expect(await page(world, service, 'two').yes()).toMatchObject({ kind: 'outcome' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(service.kept.answer).toBe('opened');
    expect(world.submit).toHaveBeenCalledTimes(2);
  });

  /** As the desk does after it is opened again, and every few seconds while an order that waited has no answer. */
  const findsOut = async (world: World, service: ReturnType<typeof waitService>) => {
    const found: FoundWait[] = [];
    const api = {
      call: (record: unknown, input: never) => (record === NOTIFY_ANSWER_WAIT ? service.call(record, input) : world.api.call()),
    };
    await findOutWaits({ api: api as never, venue: world.venue, userId: person }, (one) => void found.push(one));
    return found.map(({ arrived }) => arrived);
  };
  const ours = ({ kept }: ReturnType<typeof waitService>) => ownTryOf(waitTries(person).list(), kept as never)?.is ?? null;
  /** The browser is off the network for as long as `lose` says, then back on it. */
  const back = async () => {
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
  };

  // Catches: an order gone from every list while nothing was sent, because the connection dropped just after the yes, for longer than
  // the page kept telling our service, or until the page was gone.
  it.each([
    ['the same page', false],
    ['the next page', true],
  ])('one that the connection dropped under still asks, and our service hears so from %s', async (_name, reloads) => {
    const [world, service] = [exchange(), waitService()];
    const first = page(world, service, 'one');
    service.lose.push('back', ...Array<'there'>(40).fill('there'));
    expect(await first.yes()).toEqual(no('trade.wait_not_taken'));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(service.kept.answer).toBe('opened');
    // The desk doesn't believe that somebody answered it, and says that it asks.
    expect(ours(service)).toBe('unsent');
    if (reloads) {
      // This also puts the clock back.
      vi.clearAllTimers();
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      vi.stubGlobal('window', new EventTarget());
      vi.resetModules();
      const next = await import('../../notifications/screen/wait-tries');
      service.lose.length = 0;
      await next.giveBackUnsent({ call: service.call } as never, person);
    } else {
      service.lose.length = 0;
      await back();
    }
    expect(service.kept.answer).toBeNull();
    expect(world.submit).not.toHaveBeenCalled();
    expect(await page(world, service, 'two').yes()).toMatchObject({ kind: 'outcome' });
    expect(world.submit).toHaveBeenCalledTimes(1);
  });

  // Catches: an order that left on a dead connection, reached nobody, and is gone for good.
  it('one that left without an answer asks again once it is known that it never arrived', async () => {
    const [world, service] = [exchange(), waitService()];
    const { yes, waited } = page(world, service, 'one');
    world.at.road = 'never arrives';
    expect(await yes('a')).toMatchObject({ kind: 'unknown' });
    expect(ours(service)).toBe('lost');
    expect(await findsOut(world, service)).toEqual([]);
    expect([service.kept.answer, waited.asks()]).toEqual(['opened', false]);
    world.at.settles = 'never_sent';
    expect(await findsOut(world, service)).toEqual([false]);
    await vi.advanceTimersByTimeAsync(0);
    expect([service.kept.answer, waited.asks()]).toEqual([null, true]);
    expect(await findsOut(world, service)).toEqual([]);
    world.at.road = 'answers';
    expect(await page(world, service, 'two').yes()).toMatchObject({ kind: 'outcome' });
    expect(world.orders.size).toBe(1);
    expect(await yes()).toEqual(no('trade.wait_answered'));
  });

  // Catches: an order that did go out and asks again, because its answer was lost.
  it('one that did arrive without an answer stays answered, and that is said once', async () => {
    const [world, service] = [exchange(), waitService()];
    world.at.road = 'answer lost';
    expect(await page(world, service, 'one').yes()).toMatchObject({ kind: 'unknown' });
    expect(await findsOut(world, service)).toEqual([true]);
    expect(await findsOut(world, service)).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(service.kept.answer).toBe('opened');
    const two = page(world, service, 'two');
    expect(await two.yes()).toEqual(no('trade.venue_order_arrived'));
    expect(await two.yes()).toEqual(no('trade.wait_answered'));
    expect(world.submit).toHaveBeenCalledTimes(1);
  });

  // Catches: "Nothing was sent. Type it again" about an order that was signed for an exchange that is gone: it may have filled there.
  it('one at an exchange that is gone is never called unsent, and is asked about once', async () => {
    const [world, service] = [exchange(), waitService()];
    world.at.road = 'never arrives';
    expect(await page(world, service, 'one').yes()).toMatchObject({ kind: 'unknown' });
    world.at.settles = 'elsewhere';
    expect(await findsOut(world, service)).toEqual([true]);
    expect(await findsOut(world, service)).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect([service.kept.answer, ours(service)]).toEqual(['opened', null]);
    expect(world.submit).toHaveBeenCalledTimes(1);
  });

  // Catches: asking about an order that is still on its way, which would take it back from under the page that sends it.
  it('leaves one that is on its way in any tab to that tab', async () => {
    const [world, service] = [exchange(), waitService()];
    let answers = () => undefined as void;
    world.submit.mockImplementationOnce(
      () => new Promise((resolve) => void (answers = () => resolve({ ok: false, reason: 'uncertain', message: 'no answer' } as never))),
    );
    world.at.settles = 'never_sent';
    const sending = page(world, service, 'one').yes();
    await vi.advanceTimersByTimeAsync(10);
    expect(ours(service)).toBe('out');
    expect(await findsOut(world, service)).toEqual([]);
    expect(service.kept.answer).toBe('opened');
    answers();
    expect(await sending).toMatchObject({ kind: 'unknown' });
    expect(await findsOut(world, service)).toEqual([false]);
  });

  // Catches: an order held for a try that our service was told about already, because that try's own message came later.
  it('one that a slow message of an earlier try took is given back when our service lists it', async () => {
    const [world, service] = [exchange(), waitService()];
    service.lose.push('there');
    await page(world, service, 'one').yes();
    await vi.advanceTimersByTimeAsync(0);
    const [late] = waitTries(person).list();
    expect(late).toMatchObject({ is: 'unsent', told: true });
    Object.assign(service.kept, { answer: 'opened', by: late!.by });
    heardOfWaits({ call: service.call } as never, person, [{ id: 'w1', wait: { ...service.kept } }] as never);
    await vi.advanceTimersByTimeAsync(0);
    expect(service.kept.answer).toBeNull();
    Object.assign(service.kept, { answer: 'opened', by: late!.by });
    expect(await page(world, service, 'two').yes()).toMatchObject({ kind: 'outcome' });
    expect(world.submit).toHaveBeenCalledTimes(1);
  });
});
