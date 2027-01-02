/** What `plug/unsent.ts` promises, kept under one trading account of one person in this browser. */
import type { Draft, Known, Live, MarketId, Outcome } from '../../plug';
import type { Unsent, UnsentPart } from '../../plug/unsent';
import type { Scope } from '../kept';

type Orders = Readonly<Record<string, Unsent>>;
/** Older than this nobody is still writing it. */
export const UNSENT_MS = 24 * 3_600_000;
/** As `keeper` keeps something. `look` takes in what another tab wrote or took away meanwhile. */
interface Kept {
  read(): Known<Orders>;
  set(next: Orders): boolean;
  look(): unknown;
}
const isOne = (one: unknown): one is Unsent => {
  const { market, at } = (one ?? {}) as Partial<Unsent>;
  return typeof market === 'string' && typeof at === 'number' && Date.now() - at < UNSENT_MS;
};

export function createUnsent(
  account: Scope,
  kept: Kept,
): UnsentPart & { sends(draft: Draft, go: () => Promise<Outcome>): Promise<Outcome> } {
  const now = (): Orders => {
    kept.look();
    const is = kept.read(),
      value: unknown = 'value' in is ? is.value : null;
    return Object.fromEntries(Object.entries(value && typeof value === 'object' ? value : {}).filter(([, one]) => isOne(one)));
  };
  const watchers = new Set<() => void>(),
    tell = (): void => watchers.forEach((run) => run());
  /** The same object for as long as nothing in it has changed, as whoever draws it expects. */
  let last: { readonly key: string; readonly is: Known<{ readonly of: string; readonly orders: Orders } | null> } | null = null;
  const write = (change: (orders: Orders) => Orders): void => {
    if (account.read() === null) return;
    kept.set(change(now()));
    tell();
  };
  const watched: Live<{ readonly of: string; readonly orders: Orders } | null> = {
    read() {
      const of = account.read(),
        value = of === null ? null : { of, orders: now() },
        key = JSON.stringify(value);
      if (last?.key !== key) last = { key, is: { is: 'known', value, at: Date.now() } };
      return last.is;
    },
    watch(run) {
      watchers.add(run);
      const stop = account.watch(run);
      return () => {
        watchers.delete(run);
        stop();
      };
    },
  };
  return {
    all: watched,
    keep(place, one) {
      if (!one && !(place in now())) return;
      write((orders) =>
        Object.fromEntries([
          ...Object.entries(orders).filter(([at]) => at !== place),
          ...(one ? [[place, { ...one, at: Date.now() }] as const] : []),
        ]),
      );
    },
    /**
     * Before an order leaves, what was being written for its market goes out of the browser: a page that is loaded again a moment later must not offer it a
     * second time. It comes back only when nothing went out, for the account it was written for, and never over what was typed since.
     */
    async sends(draft, go) {
      const market: MarketId | null = draft.do === 'open' || draft.do === 'ladder' || draft.do === 'flip' ? draft.market : null,
        of = account.read();
      if (market === null || of === null) return go();
      const left = Object.entries(now()).filter(([, one]) => one.market === market);
      if (left.length) write((orders) => Object.fromEntries(Object.entries(orders).filter(([, one]) => one.market !== market)));
      const answer = await go();
      if (answer.result === 'refused' && left.length && account.read() === of)
        write((orders) => ({ ...Object.fromEntries(left), ...orders }));
      return answer;
    },
  };
}
