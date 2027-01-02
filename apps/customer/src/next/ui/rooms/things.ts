/** Everything somebody can do here, each with what it does for them: the parts that were here before, and every room that came later. */
import { useContext } from 'react';
import { CHECKLIST } from '../../base/checklist.ts';
import { NOT_YET, someRead } from '../../base/known.ts';
import { FOLLOW_TITLE, followRuns } from '../../base/follow-of.ts';
import { labPlaces } from '../../base/lab-places.ts';
import { placesNextDoor } from '../../base/next-door.ts';
import { FIRST, RECORDED_TITLE, recordedOn, recordedOnPhone } from '../../base/recorded.ts';
import { REPLAY_TITLE } from '../../base/replay-of.ts';
import type { Visit } from '../../base/house.ts';
import { useLive } from '../../base/use-live.ts';
import type { Plug } from '../../plug.ts';
import type { MoreRoom } from '../../plug/more.ts';
import { HouseIs } from '../columns/kit.tsx';
import { known, pageAt, type Page } from '../columns/trail.ts';

export interface Thing {
  readonly id: string;
  readonly title: string;
  readonly sign: string;
  readonly tells: string;
  /** It goes on already, and `tells` says what. */
  readonly on: boolean;
  /** Why it can't be opened now. */
  readonly off: string | null;
  readonly go: () => void;
}
type Under = MoreRoom['under'];
export interface Things {
  readonly under: Under;
  readonly title: string;
  readonly all: readonly Thing[];
}
const TITLES: readonly (readonly [Under, string])[] = [
  ['trade', 'Trade'],
  ['pay', 'Pay and get paid'],
  ['keep', 'Look after your money'],
];
/** Where the parts that Search has by itself stand here, and their sign. */
const WHERE: Readonly<Record<string, readonly [Under, string]>> = {
  lab: ['trade', 'chart'],
  alone: ['trade', 'shut'],
  'next-door-record': ['trade', 'find'],
  'next-door-payouts': ['pay', 'people'],
  'next-door-desks': ['pay', 'link'],
  kept: ['keep', 'shield'],
};
/** What people do most stands first, and the desks for a few last. Every other part stays between them, as it comes. `pay` sends money too. */
const FIRST_OF_ALL = ['buy', 'pay', 'people', 'add', 'withdraw'],
  LAST_OF_ALL = ['next-door-payouts', 'next-door-desks'];
const placeOf = (id: string): number =>
  FIRST_OF_ALL.includes(id) ? FIRST_OF_ALL.indexOf(id) - FIRST_OF_ALL.length : LAST_OF_ALL.indexOf(id) + 1;
/** It stops everything, so it never stands between two ways to begin. */
const isStop = ({ id }: Thing): boolean => id === 'alone';

export function useThings(plug: Plug, open: (page: Page) => void, phone: boolean): readonly Things[] {
  const { leave } = useContext(HouseIs),
    rooms = useLive(plug.nextDoor ?? NOT_YET),
    more = someRead(useLive(plug.more?.rooms ?? NOT_YET)),
    goes = someRead(useLive(plug.more?.goes ?? NOT_YET));
  // Read again when it changes, for `labPlaces`.
  useLive(plug.protected?.here ?? NOT_YET);
  useLive(plug.protected?.accounts ?? NOT_YET);
  const out: Record<Under, Thing[]> = { trade: [], pay: [], keep: [] },
    add = (
      under: Under,
      id: string,
      title: string,
      sign: string,
      tells: string,
      go: () => void,
      on = false,
      off: string | null = null,
    ): void => void out[under].push({ id, title, sign, tells, go, on, off });
  if (!leave) return [];
  add('trade', 'buy', 'Buy a coin', 'dollar', 'Pick one, say how much, and see what it costs before you say yes.', () =>
    open({ k: 'markets', buy: true }),
  );
  for (const { name, title, sign, tells, under, closed } of more) {
    if (closed) continue;
    const now = goes.find(({ room }) => room.name === name)?.now;
    add(under, name, title, sign, now ?? tells, () => leave({ room: 'more', part: name }), !!now);
  }
  // The account is no room here: it opens as a page over this list.
  const visit = (to: Visit) => (to.room === 'account' ? open(pageAt(to) ?? { k: 'account' }) : leave(to));
  for (const one of [...labPlaces(plug, { here: () => null, visit }), ...placesNextDoor(plug.nextDoor)]) {
    const where = WHERE[one.id];
    if (where) add(where[0], one.id, one.title, where[1], one.now?.() ?? '', one.go, false, one.off ?? null);
  }
  if (followRuns(plug))
    add('trade', 'follow', FOLLOW_TITLE, 'people', 'Estimate returns from copying a trader.', () => leave({ room: 'follow' }));
  if (plug.fromWallet && known(rooms)?.some(({ name }) => name === 'onchain'))
    add(
      'trade',
      'fromwallet',
      'Order from your own wallet',
      'wallet',
      'Set a price and let the order wait. The money stays yours until it trades.',
      () => open({ k: 'swap', id: 'ETH', way: 'buy', from: 'wallet' }),
    );
  if (plug.replay) {
    add('trade', 'replay', REPLAY_TITLE, 'clock', 'Live your worst moment again, and see what another move would have made.', () =>
      leave({ room: 'replay' }),
    );
    if (phone ? recordedOnPhone() : recordedOn())
      add('trade', 'recorded', RECORDED_TITLE, 'go', 'Ten real minutes of the market. Decide first, then see what came next.', () =>
        leave({ room: 'desk', part: FIRST }),
      );
  }
  if (!more.some(({ name }) => name === 'pay'))
    add('pay', 'people', 'Send money', 'out', 'To a friend by name, or to any address.', () => open({ k: 'people' }));
  if (plug.kept && plug.mode !== 'watching')
    add('trade', 'checklist', CHECKLIST, 'check', 'Your own lines to tick before an order that adds risk.', () => open({ k: 'checklist' }));
  add('pay', 'add', 'Add money', 'in', 'From a wallet of yours, or from somebody else.', () => open({ k: 'add' }));
  add('pay', 'withdraw', 'Withdraw', 'between', 'To your own wallet, or on to any address.', () =>
    open({ k: 'shift', from: 'trading', to: 'wallet' }),
  );
  add('keep', 'taxes', 'Tax reports', 'check', 'Each year’s gains, fees and funding, as a file.', () => open({ k: 'taxes' }));
  return TITLES.map(([under, title]) => ({
    under,
    title,
    all: out[under].sort(
      (a, b) =>
        Number(isStop(a)) - Number(isStop(b)) ||
        Number(b.on) - Number(a.on) ||
        Number(!!a.off) - Number(!!b.off) ||
        placeOf(a.id) - placeOf(b.id),
    ),
  })).filter(({ all }) => all.length > 0);
}
