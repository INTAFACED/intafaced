/**
 * The rooms that came later. Each is one line in `ROOMS`, and its engine a file of its own, fetched when somebody opens it. This list comes with the first
 * open Search or signed-in Home, so it imports nothing that weighs. What a room needs of the app stands in `RoomDeps`.
 */
import type { ApiClient } from '../../../shared/api';
import { someRead } from '../../base/known';
import { ROOM_NAMES } from '../../base/room-names';
import type { Live } from '../../plug';
import type { Held, More, MoreRoom } from '../../plug/more';
import type { NextDoor } from '../../plug/next-door';
import type { Dec, Refused } from '../../plug';
import type { Connector } from '../../plug/rooms/ai';
import type { BorrowPart } from '../../plug/rooms/borrow';
import type { CardPart } from '../../plug/rooms/card';
import type { FeesPart } from '../../plug/rooms/fees';
import type { GetPaidPart } from '../../plug/rooms/get-paid';
import type { GroupPart } from '../../plug/rooms/group';
import type { PassesPart } from '../../plug/rooms/passes';
import type { PayPart } from '../../plug/rooms/pay';
import type { PayoutsPart } from '../../plug/rooms/payouts';
import type { SavingsPart } from '../../plug/rooms/savings';
import type { ShopPart } from '../../plug/rooms/shop';
import type { TillPart } from '../../plug/rooms/till';
import type { LimitsPart } from '../../plug/rooms/limits';
import { later, type Later } from '../later';
import type { Apart } from '../money/moved';
import type { next, pay, paysItself } from '../moves/sending/pay';
import type { read } from '../services';
import type { Acting } from '../../../features/trade/plain';
import { has, lazyLive, live, LOADING, map, perKey, reached, type Answer, type Get, type Store } from '../store';
import type { sign } from '../wallet';

export interface RoomDeps {
  readonly api: () => ApiClient;
  readonly userId: Store<string | null>;
  /** The wallet that is open in this tab, in lower case. */
  readonly address: Store<string | null>;
  /** The one we made for them, in lower case, whichever is open. Null: there is none, or nobody has said yet. */
  readonly made?: Store<string | null>;
  /** Its name, where it is one they brought, and what connects that one to their account. */
  readonly brought?: Store<string | null>;
  /** The one they chose lets nobody in, and none is open. */
  readonly shut?: Store<{ readonly name: string } | null>;
  readonly connect?: (address: string) => Promise<{ readonly ok: true } | { readonly ok: false; readonly detail: string | null }>;
  /** The services that run now, as the front door names them. */
  readonly running: Live<readonly NextDoor[]>;
  readonly sign: typeof sign;
  /** Whether that wallet can send, and not only sign. */
  readonly sends: Store<boolean>;
  readonly pay: typeof pay;
  /** Whether it is the wallet that the app made, which sends without asking them again. */
  readonly quiet?: typeof paysItself;
  /** The number that the wallet's next payment takes. Null: nobody can say. */
  readonly next: typeof next;
  /** Who answers for that network, after the wallet was asked to go there. */
  readonly reach: (address: string, chainId: number) => Promise<unknown>;
  /** Whether the network that this wallet has under that number knows this contract. Null: nobody can say. */
  readonly finds?: (address: string, chainId: number, contract: string) => Promise<boolean | null>;
  /** One thing at a time for this wallet, in every tab of this browser. Null: another one is at it. */
  readonly alone: <T>(address: string, work: () => Promise<T>) => Promise<{ done: T } | null>;
  readonly read: typeof read;
  /** Reads these keys again, now. */
  readonly again: (...keys: string[]) => void;
  /** Money of theirs came or went, so what shows the wallet reads it now. */
  readonly moved: () => void;
  /** Who signs at the exchange, for what only the owner may do there. */
  readonly acting: () => Acting;
  /** Dollars that lie free in the trading account. Null: not known. */
  readonly mayLeave: Store<Dec | null>;
  /** What moved beside their trading account, loans among it: the list behind Activity. */
  readonly apart: (get: Get) => Answer<readonly Apart[]>;
  /** The most they want to owe so that a payment may offer a loan. Null: off. */
  readonly loanToPay: Live<Dec | null> & { set(next: Dec | null): boolean };
  /** The exchange lends on coins here, or this person still owes something. */
  readonly lends: Store<boolean>;
  /** Opens their wallet where it isn't. One made with their account asks nothing. */
  readonly opens: () => Promise<Refused | null>;
  /** Lets them choose which of their wallets is open here. */
  readonly choose: () => void;
  /** Opens the one we made, from a press that says so. */
  readonly openOurs?: () => Promise<void>;
  /** In basis points: our fee on a trade now and the most of it on any order, whether this wallet agreed to that (null: nobody could say), and the one signature that does. */
  readonly fee: {
    now(): { readonly bps: Dec; readonly most: Dec; readonly agreed: boolean } | null;
    look(): Promise<void>;
    agree(): Promise<Refused | null>;
  };
}
export interface RoomOf<E = unknown> extends MoreRoom {
  /** The services it can't be without, as the front door names them. */
  readonly needs: readonly string[];
  /** What else has to be so. Read with every open Search, so it is one that is known there already. */
  when?(deps: RoomDeps): Store<boolean>;
  /** Whether nothing is in it for this person yet, so that no list offers it. Asked with every open Search. */
  emptyFor?(deps: RoomDeps): Live<boolean>;
  /** Its engine: `(deps) => import('./card').then((m) => m.createCard(deps))`. */
  engine(deps: RoomDeps): Promise<E>;
  /** What goes on there now, for Home: "$42.10 left today." Null: nothing. A room that says it brings its engine to every signed-in Home, so keep that file small. */
  goes?(engine: E): Live<string | null>;
  /** Single things of theirs in it that Search finds by name. Its engine comes with the first search, so keep that file small. */
  holds?(engine: E): Live<readonly Held[]>;
  /** The same where one small read says it, without the engine. */
  has?(deps: RoomDeps): Live<readonly Held[]>;
}
/** Gives a room its own engine's type, and the list none of them. */
export const roomOf = <E>(room: RoomOf<E>): RoomOf => room;

/** One line for each, in the order in which they stand in Search and in "Everything you can do". */
export const ROOMS: readonly RoomOf[] = [
  roomOf<TillPart>({
    name: 'till',
    title: ROOM_NAMES.till,
    called: ['take a payment', 'till', 'counter'],
    also: 'sell shop checkout QR receipt refund supplier invoice',
    tells: 'Take dollars with a code, keep them, and pay a supplier with them.',
    sign: 'in',
    under: 'pay',
    needs: ['get-paid'],
    has: (deps) => lazyLive(() => import('./shop/own-till.ts').then((m) => m.ownTill(deps, 'usd'))),
    engine: async (deps) => {
      const [{ createGetPaid }, { saleCards }, { createShop }] = await Promise.all([
          import('./get-paid'),
          import('./card/sale.ts'),
          import('./shop'),
        ]),
        runs = deps.running.read();
      return {
        owner: deps.userId,
        sales: { ...createGetPaid(deps), cards: saleCards(deps) },
        // Cashiers, the drawer and the days are kept by the bank's service. Without it the till is the simple one.
        shop: 'value' in runs && runs.value.some((one) => one.name === 'bank') ? createShop(deps, 'usd') : undefined,
      };
    },
  }),
  roomOf<ShopPart>({
    name: 'shop',
    title: ROOM_NAMES.shop,
    called: ['my shop', 'your shop', 'shop', 'open a shop'],
    also: 'qris rupiah indonesia merchant cafe warung till cashier sell counter',
    tells: 'Take QRIS payments and get rupiah.',
    sign: 'in',
    under: 'pay',
    needs: ['bank'],
    has: (deps) => lazyLive(() => import('./shop/own-till.ts').then((m) => m.ownTill(deps))),
    engine: (deps) => import('./shop').then((m) => m.createShop(deps)),
  }),
  roomOf<PayPart>({
    name: 'pay',
    title: ROOM_NAMES.pay,
    called: ['pay', 'scan', 'pay somebody'],
    also: 'send person name address link code qr bill split ask shop',
    tells: 'Pay people, wallets and merchants.',
    sign: 'out',
    under: 'pay',
    needs: ['bank'],
    parts: [
      {
        id: 'pay-ask',
        title: 'Request money',
        called: ['request money'],
        tells: 'The recipient can pay or decline.',
        part: 'pay/ask',
      },
    ],
    engine: (deps) => import('./pay').then((m) => m.createPay(deps)),
  }),
  roomOf<PassesPart>({
    name: 'passes',
    title: ROOM_NAMES.passes,
    called: ['shop passes', 'shop pass', 'my passes', 'gift card', 'gift cards', 'shop voucher', 'voucher', 'pay with a pass'],
    also: 'store credit barcode code till supermarket books left rest',
    tells: 'Pay a shop that doesn’t take us, with a code for its till.',
    sign: 'card',
    under: 'pay',
    needs: ['people-pay'],
    emptyFor: (deps) => lazyLive(() => import('./passes/closed.ts').then((m) => m.passesClosed(deps))),
    engine: (deps) => import('./passes').then((m) => m.createPasses(deps)),
    goes: (passes) => passes.left,
    holds: (passes) => passes.held,
  }),
  roomOf<GetPaidPart>({
    name: 'get-paid',
    title: ROOM_NAMES['get-paid'],
    called: ['get paid', 'sell', 'sell something', 'my sales', 'members'],
    also: 'invoice bill link group membership subscription telegram discord earn checkout customers refund',
    tells: 'Payment links, memberships and invoices.',
    sign: 'in',
    under: 'pay',
    needs: ['get-paid'],
    engine: (deps) => import('./get-paid').then((m) => m.createGetPaid(deps)),
  }),
  roomOf<PayoutsPart>({
    name: 'payouts',
    title: ROOM_NAMES.payouts,
    called: ['payout desk', 'payouts', 'payout', 'payroll', 'pay my team', 'pay my people'],
    also: 'salary wages staff team many people list bulk mass firm company approve csv',
    tells: 'Pay a whole list of people at once, from your own wallet.',
    sign: 'people',
    under: 'pay',
    needs: ['firm-payouts'],
    engine: (deps) => import('./payouts').then((m) => m.createPayouts(deps)),
    goes: (desk) => desk.waits,
  }),
  roomOf<CardPart>({
    name: 'card',
    title: ROOM_NAMES.card,
    called: ['card', 'my card', 'cards'],
    also: 'freeze shop limit lost purchase spend refused',
    tells: 'Balance, purchases, limits and freeze.',
    sign: 'card',
    under: 'pay',
    needs: ['bank'],
    parts: [
      {
        id: 'card-share',
        title: 'Share a card',
        called: [
          'share a card with somebody',
          'share a card with someone',
          'shared card',
          'shared cards',
          'family card',
          'team card',
          'card for somebody else',
          'card for someone else',
          'card for two people',
        ],
        tells: 'Somebody else pays from your wallet, up to your limit for a day.',
        part: 'card/share',
      },
    ],
    emptyFor: (deps) => lazyLive(() => import('./card/closed.ts').then((m) => m.cardsClosed(deps))),
    engine: (deps) => import('./card').then((m) => m.createCard(deps)),
  }),
  roomOf<Connector>({
    name: 'ai',
    title: ROOM_NAMES.ai,
    called: ['your ai', 'my ai', 'assistant', 'connect my ai'],
    also: 'agent bot program mcp idea test pair',
    tells: 'Review backtest results before you approve automated trading.',
    sign: 'link',
    under: 'keep',
    needs: [],
    engine: () => import('./your-ai'),
  }),
  roomOf<SavingsPart>({
    name: 'savings',
    title: ROOM_NAMES.savings,
    called: ['savings', 'my savings', 'earn'],
    also: 'earn interest grow wait yield save pool',
    tells: 'Earn variable interest on spare dollars.',
    sign: 'grows',
    under: 'keep',
    needs: ['savings'],
    engine: (deps) => import('./savings').then((m) => m.createSavings(deps)),
    goes: (savings) => savings.waits,
  }),
  roomOf<BorrowPart>({
    name: 'borrow',
    title: ROOM_NAMES.borrow,
    called: ['borrow', 'loan', 'my loan', 'pay back'],
    also: 'borrow dollars on bitcoin coins credit interest owe repay keep',
    tells: 'Borrow dollars against your BTC or HYPE.',
    sign: 'dollar',
    under: 'keep',
    needs: [],
    when: (deps) => deps.lends,
    engine: (deps) => import('./borrow').then((m) => m.createBorrow(deps)),
  }),
  roomOf<LimitsPart>({
    name: 'limits',
    title: ROOM_NAMES.limits,
    called: ['limits', 'limit', 'daily limit', 'what can leave', 'stop payments'],
    also: 'most in a day off pause wallet still go signed later',
    tells: 'The most you pay in a day, what can still go to people, and one press that stops new payments.',
    sign: 'out',
    under: 'keep',
    needs: ['money'],
    engine: (deps) => import('./limits').then((m) => m.createLimits(deps)),
  }),
  roomOf<GroupPart>({
    name: 'group',
    title: ROOM_NAMES.group,
    called: ['my group', 'trading group', 'leave my group', 'start a group', 'lead a group'],
    also: 'invitation leader join leave community markets scans sessions lessons results',
    tells: 'Its markets, scans, sessions and the leader’s results. Or start one of your own.',
    sign: 'person',
    under: 'trade',
    needs: [],
    engine: (deps) => import('./group').then((m) => m.groupOf(deps)),
    goes: (group) => group.waits,
  }),
  roomOf<FeesPart>({
    name: 'fees',
    title: ROOM_NAMES.fees,
    called: ['all fees', 'fee page', 'fee schedule', 'what does it cost'],
    also: 'fee tier maker taker commission costs prices',
    tells: 'What trading, swapping and moving money cost, and who gets it.',
    sign: 'percent',
    under: 'keep',
    needs: [],
    engine: (deps) => import('./fees').then((m) => m.createFees(deps)),
  }),
];

/** So long Home waits for what goes on in a room before it draws the others. */
const WAITS_MS = 4_000;

export function createRooms(deps: RoomDeps, list: readonly RoomOf[] = ROOMS): More {
  const engines = new Map<string, Later<unknown>>(list.map((room) => [room.name, later(() => room.engine(deps))])),
    part = (name: string): Promise<unknown> => engines.get(name)?.get() ?? Promise.reject(new Error(`No room is called ${name}`)),
    /** Those that can be empty, and what they are in the list then. */
    empty = new Map(
      list.flatMap((room) => (room.emptyFor ? [[room.name, { now: room.emptyFor(deps), shut: { ...room, closed: true } as const }]] : [])),
    ),
    open = (get: Get): Answer<readonly RoomOf[]> => {
      const now = get(deps.running);
      if (now.is === 'loading') return LOADING;
      if (now.is === 'unknown') return { missing: 'unread', why: now.why };
      const value = list.filter(
        (room) => room.needs.every((name) => now.value.some((one) => one.name === name)) && (!room.when || get(room.when(deps))),
      );
      return { value, at: now.at, late: now.is === 'old' };
    },
    says = perKey((name) =>
      lazyLive<string | null>(async () => {
        const engine = await part(name);
        return list.find((room) => room.name === name)!.goes!(engine);
      }),
    ),
    held = perKey((name) =>
      lazyLive<readonly Held[]>(async () => {
        const room = list.find((one) => one.name === name)!;
        return room.has ? room.has(deps) : room.holds!(await part(name));
      }),
    ),
    late = reached(Date.now() + WAITS_MS);
  return {
    rooms: live<readonly MoreRoom[]>(
      (get) => get(deps.userId) ?? '',
      (get) =>
        map(open(get), (now) =>
          now.map((room) => {
            const one = empty.get(room.name),
              said = one && get(one.now);
            // Until it is known it isn't offered, so that no line goes away again under somebody's finger.
            return said && (said.is === 'loading' || ('value' in said && said.value)) ? one.shut : room;
          }),
        ),
    ),
    goes: live(
      (get) => get(deps.userId) ?? '',
      (get) => {
        if (get(deps.userId) === null) return { value: [], at: 0 };
        const now = open(get);
        if (!has(now)) return now;
        const all = now.value.filter((room) => room.goes).map((room) => ({ room, said: get(says(room.name)) }));
        if (all.some(({ said }) => said.is === 'loading') && !get(late)) return LOADING;
        return map(now, () => all.flatMap(({ room, said }) => ('value' in said && said.value ? [{ room, now: said.value }] : [])));
      },
    ),
    holds: live<readonly Held[]>(
      (get) => get(deps.userId) ?? '',
      (get) => {
        if (get(deps.userId) === null) return { value: [], at: 0 };
        // What is still on its way is missing until it is here: Search waits for nothing.
        return map(open(get), (all) => all.filter((room) => room.holds || room.has).flatMap((room) => [...someRead(get(held(room.name)))]));
      },
    ),
    part,
  };
}
