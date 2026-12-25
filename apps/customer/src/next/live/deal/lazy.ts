import type { Plug } from '../../plug';
import { lazyLive } from '../store';

type Deals = NonNullable<Plug['deal']>;

/** Share each trade's answer while the code is on its way. */
export function lazyDeals(load: () => Promise<Deals>): Deals {
  let ready: Deals | undefined;
  let loading: Promise<Deals> | undefined;
  const pending = new Map<string, ReturnType<Deals>>();
  return (market, id) => {
    // The address changes from null to the trade's id. A second loading state would take its chart off the page.
    if (ready) return ready(market, id);
    const key = `${market} ${id ?? ''}`;
    let live = pending.get(key);
    if (!live) {
      live = lazyLive(async () => {
        loading ??= load().catch((error: unknown) => {
          loading = undefined;
          throw error;
        });
        ready = await loading;
        pending.clear();
        return ready(market, id);
      });
      pending.set(key, live);
    }
    return live;
  };
}
