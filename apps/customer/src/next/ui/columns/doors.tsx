/**
 * What else can be done here, on Home for who never heard the names: each part says what it does for a person, stands there only while it runs for them,
 * and what goes on already comes first.
 */
import { useContext, useMemo } from 'react';
import { NOT_YET } from '../../base/known.ts';
import { FOLLOW_TITLE, followRuns } from '../../base/follow-of.ts';
import { KEPT_DOOR, KEPT_TITLE } from '../../base/kept-of.ts';
import { LAB_TITLE, labRuns, toIdeaPage } from '../../base/lab-of.ts';
import { EVERYTHING_TITLE } from '../../base/more-of.ts';
import { useLive } from '../../base/use-live.ts';
import type { Plug } from '../../plug.ts';
import { HouseIs } from './kit.tsx';
import { known, type Page } from './trail.ts';

export const DOORS_TITLE = 'More you can do';
export interface Door {
  readonly name: string;
  /** What it does for a person, or what goes on there already. */
  readonly tells: string;
  /** It goes on already. */
  readonly on: boolean;
  /** Its sign. */
  readonly sign: string;
  readonly go: () => void;
}
/**
 * How many protected accounts they have, for every row that leads there. Null: it isn't offered here, nobody knows yet, or they have none and their wallet
 * can't send, which setting one up takes.
 */
export function useKeptCount(plug: Plug): number | null {
  const person = known(useLive(plug.who ?? NOT_YET))?.as === 'person',
    here = known(useLive(plug.protected?.here ?? NOT_YET)) === true,
    count = known(useLive(plug.protected?.accounts ?? NOT_YET))?.length,
    may = useLive(plug.fromWallet?.sends ?? NOT_YET),
    sends = !plug.fromWallet?.sends || known(may) === true;
  if (!person || plug.mode === 'watching' || plug.borrowed || plug.replayAt !== undefined) return null;
  return here && count !== undefined && (count > 0 || sends) ? count : null;
}
/** They have some, and no device of theirs hears of it with the app closed. What nobody could read says nothing. */
export function useKeptSilent(plug: Plug): boolean {
  const some = (useKeptCount(plug) ?? 0) > 0,
    told = known(useLive(plug.person?.telling ?? NOT_YET));
  return some && !!told && !told.ways.some((one) => one.way === 'push' && one.state === 'on');
}
/** The row among their places in Money for whoever has none. `silent`: beside one they have, by `useKeptSilent`. */
export const KEPT_ROW = {
  name: KEPT_TITLE,
  does: 'Daily limit, main key, recovery',
  press: 'Set up',
  silent: 'Warnings only while the app is open',
  to: { k: 'account', act: { do: 'protect' } },
} as const satisfies { to: Page } & Record<'name' | 'does' | 'press' | 'silent', string>;
export function useDoors(plug: Plug, open: (p: Page) => void): readonly Door[] {
  const { leave } = useContext(HouseIs),
    person = known(useLive(plug.who))?.as === 'person',
    rooms = useLive(plug.nextDoor ?? NOT_YET),
    accounts = useKeptCount(plug),
    // Whoever's wallet can't send yet isn't led to a form that would turn them away.
    may = useLive(plug.fromWallet?.sends ?? NOT_YET),
    sends = !plug.fromWallet?.sends || known(may) === true,
    coin = known(useLive(plug.fromWallet?.now ?? NOT_YET))?.coins.find((one) => one !== 'USDC') ?? 'ETH',
    also = known(useLive(plug.also ?? NOT_YET)),
    running = also?.ideas.filter(({ run }) => run.state === 'running') ?? [],
    copies = running.filter(({ run }) => run.what === 'copy').length,
    ideas = running.length - copies,
    orders = also?.orders.length ?? 0;
  // What goes on stands first, so nothing is drawn before that is read: a row would move away under a finger.
  const later = useLive(plug.more?.goes ?? NOT_YET),
    waits = (!!plug.also && (!also || also.coming)) || (!!plug.more && later.is === 'loading'),
    goes = known(later);
  return useMemo(() => {
    if (waits || !person || plug.mode === 'watching' || plug.borrowed || plug.replayAt !== undefined) return [];
    const out: Door[] = [],
      door = (name: string, sign: string, does: string, now: string | null, go: () => void): void =>
        void out.push({ name, sign, tells: now ?? does, on: now !== null, go });
    if (leave && rooms && labRuns(plug))
      door(
        LAB_TITLE,
        'chart',
        'See what it would have made before you risk anything.',
        ideas ? `${ideas} idea${ideas === 1 ? ' is' : 's are'} running.` : null,
        () => toIdeaPage(leave),
      );
    if (leave && rooms && followRuns(plug))
      door(
        FOLLOW_TITLE,
        'people',
        'Estimate returns from copying a trader.',
        copies ? `You copy ${copies} trader${copies === 1 ? '' : 's'}.` : null,
        () => leave({ room: 'follow' }),
      );
    if (orders > 0 || (sends && !!plug.fromWallet && known(rooms)?.some((one) => one.name === 'onchain')))
      door(
        orders ? 'Wallet orders' : 'Order from your own wallet',
        'wallet',
        'Set a buy price and let the order wait.',
        orders ? `${orders} open order${orders === 1 ? '' : 's'}.` : null,
        () => open(orders ? { k: 'fromwallet' } : { k: 'swap', id: coin, way: 'buy', from: 'wallet' }),
      );
    if (accounts !== null)
      door(
        accounts ? KEPT_TITLE : KEPT_DOOR,
        'shield',
        'Set a daily limit on what can leave.',
        accounts ? 'What may leave today, and who can help.' : null,
        () => open({ k: 'account', act: { do: accounts ? 'kept money' : 'protect' } }),
      );
    if (leave && plug.more) {
      for (const { room, now } of goes ?? []) door(room.title, room.sign, room.tells, now, () => leave({ room: 'more', part: room.name }));
      out.sort((a, b) => Number(b.on) - Number(a.on));
      door(EVERYTHING_TITLE, 'go', 'Every part of the app, and what it does for you.', null, () => leave({ room: 'more' }));
      return out;
    }
    return out.sort((a, b) => Number(b.on) - Number(a.on));
  }, [plug, leave, waits, goes, person, rooms, accounts, sends, coin, ideas, copies, orders, open]);
}
