/**
 * What else can be done here, on Home for who never heard the names: each part says what it does for a person, stands there only while it runs for them,
 * and what goes on already comes first.
 */
import { useContext, useMemo } from 'react';
import { NOT_YET } from '../../base/known.ts';
import { FOLLOW_TITLE, followRuns } from '../../base/follow-of.ts';
import { KEPT_DOOR, KEPT_TITLE } from '../../base/kept-of.ts';
import { aloneAsked } from '../../base/alone-of.ts';
import { LAB_TITLE, labRuns } from '../../base/lab-of.ts';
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
export function useDoors(plug: Plug, open: (p: Page) => void): readonly Door[] {
  const { leave } = useContext(HouseIs),
    person = known(useLive(plug.who))?.as === 'person',
    rooms = useLive(plug.nextDoor ?? NOT_YET),
    here = known(useLive(plug.protected?.here ?? NOT_YET)) === true,
    accounts = known(useLive(plug.protected?.accounts ?? NOT_YET))?.length,
    // Whoever's wallet can't send yet isn't led to a form that would turn them away.
    may = useLive(plug.fromWallet?.sends ?? NOT_YET),
    sends = !plug.fromWallet?.sends || known(may) === true,
    coin = known(useLive(plug.fromWallet?.now ?? NOT_YET))?.coins.find((one) => one !== 'USDC') ?? 'ETH',
    also = known(useLive(plug.also ?? NOT_YET)),
    ideas = also?.ideas.filter(({ run }) => run.state === 'running').length ?? 0,
    orders = also?.orders.length ?? 0;
  // What goes on stands first, so nothing is drawn before that is read: a row would move away under a finger.
  const waits = !!plug.also && (!also || also.coming);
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
        () => {
          aloneAsked.test();
          leave({ room: 'lab' });
        },
      );
    if (leave && rooms && followRuns(plug))
      door(FOLLOW_TITLE, 'people', 'See what copying somebody would have left you.', null, () => leave({ room: 'follow' }));
    if (orders > 0 || (sends && !!plug.fromWallet && known(rooms)?.some((one) => one.name === 'onchain')))
      door(
        orders ? 'Wallet orders' : 'Order from your own wallet',
        'wallet',
        'Set a buy price and let the order wait.',
        orders ? `${orders} open order${orders === 1 ? '' : 's'}.` : null,
        () => open(orders ? { k: 'fromwallet' } : { k: 'swap', id: coin, way: 'buy', from: 'wallet' }),
      );
    if (here && accounts !== undefined)
      door(
        accounts ? KEPT_TITLE : KEPT_DOOR,
        'shield',
        'Set a daily limit on what can leave.',
        accounts ? 'What may leave today, and who can help.' : null,
        () => open({ k: 'account', act: { do: accounts ? 'kept money' : 'protect' } }),
      );
    return out.sort((a, b) => Number(b.on) - Number(a.on));
  }, [plug, leave, waits, person, rooms, here, accounts, sends, coin, ideas, orders, open]);
}
