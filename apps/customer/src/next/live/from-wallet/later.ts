/** The same contract while its file is still on the way. Nobody fetches it before they are signed in and the front door says that the service runs. */
import type { FromWallet, WalletOutcome, WalletTrades } from '../../plug/from-wallet';
import type { Known, Live, Refused } from '../../plug';
import { still } from '../../base/known';
import { asks, UNSENT, type Later } from '../later';
import { derive, type Store } from '../store';

const NO_TRADES: Live<WalletTrades> = still({ is: 'known', value: { list: [], more: false }, at: 0 });

/** `may`: somebody is signed in, and the service runs or something they confirmed waits for it. */
export function fromWalletLater(part: Later<FromWallet>, may: Store<boolean>): FromWallet {
  const work = asks<FromWallet, Refused>(part, UNSENT);
  const runs = part.live((now) => now.here),
    here = derive((get): Known<boolean> => (part.here() || get(may) ? get(runs) : { is: 'known', value: false, at: 0 }));
  /** The lists of what waits read these for everybody. Where it doesn't run, neither its file nor an answer is asked for. */
  const once = <T>(pick: (now: FromWallet) => Live<T>): Live<T> => {
    const all = part.live(pick);
    return derive((get): Known<T> => {
      const is = get(here);
      return 'value' in is && is.value ? get(all) : { is: 'loading' };
    });
  };
  return {
    here,
    now: once((now) => now.now),
    items: once((now) => now.items),
    permits: once((now) => now.permits),
    aside: once((now) => now.aside),
    trades: once((now) => now.trades ?? NO_TRADES),
    look: (ask) => part.here()?.look(ask) ?? [],
    prove: () => work((now) => now.prove()),
    gift: () => work((now) => now.gift()),
    quote: (ask) => work((now) => now.quote(ask)),
    review: (ask) => work((now) => now.review(ask)),
    act: (item, what) => work((now) => now.act(item, what)),
    allow: (to) => work((now) => now.allow(to)),
    raise: (item, to) => work((now) => now.raise(item, to)),
    cut: (permit, to) => work((now) => now.cut(permit, to)),
    bringBack: (ends) => work((now) => now.bringBack(ends)),
    wayHome: () => work((now) => now.wayHome()),
    endAll: (elsewhere) => work((now) => now.endAll(elsewhere)),
    async send(reviewed, agreed, step): Promise<WalletOutcome> {
      const o = await work((now) => now.send(reviewed, agreed, step));
      return 'refused' in o ? { result: 'refused', code: o.refused, words: o.words } : o;
    },
  };
}
