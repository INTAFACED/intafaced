/** The day around one person while its file is still on the way (`around.ts`). Its lists and the price of a coin are here from the start. */
import type { Refused } from '../plug';
import type { MarketsPart } from '../plug/markets';
import type { Around } from './around';
import type { Later } from './later';
import { perKey, type Store } from './store';

const COMES = 'Your alerts are still loading. Try again in a moment.';
const LOST: Refused = {
  refused: 'next.not_loaded',
  words: 'A part of the app didn’t load, so nothing was changed. Reload the page and try again.',
};
const OTHER: Refused = { refused: 'next.other_account', words: 'Another account is open now. Nothing was changed.' };

export function daily(
  around: Later<Around>,
  { userId, lists, swap }: Pick<MarketsPart, 'lists' | 'swap'> & { readonly userId: Store<string | null> },
): Required<MarketsPart> {
  type Full = MarketsPart & Required<Pick<MarketsPart, 'board' | 'paths' | 'facts' | 'did'>>;
  const { live, here } = around;
  const full = (one: Around): Full => one.daily as Full;
  /** A change belongs to whoever asked for it, also when somebody else signed in before the file was here. */
  const change = async <T>(work: (now: Full) => Promise<T | Refused>): Promise<T | Refused> => {
    const now = here();
    if (now) return work(full(now));
    const user = userId.read();
    const came = await around.get().catch(() => null);
    if (!came) return LOST;
    return userId.read() === user ? work(full(came)) : OTHER;
  };
  /** For what is only read: it brings the file along, and hears of it when it is there. */
  const ask = (): void => void around.get().catch(() => undefined);
  const alerts = live((one) => one.daily.alerts),
    inbox = live((one) => one.daily.inbox);
  const moved = perKey((group) => live((one) => one.daily.moved((group || undefined) as Parameters<MarketsPart['moved']>[0])));
  return {
    may: live((one) => one.daily.may),
    lists,
    swap,
    assets: live((one) => one.daily.assets),
    asset: perKey((id) => live((one) => one.daily.asset(id))),
    find(text, most) {
      const now = here();
      if (now) return now.daily.find(text, most);
      ask();
      return [];
    },
    moved: (group) => moved(group ?? ''),
    board: live((one) => full(one).board),
    paths: perKey((back) => live((one) => full(one).paths(back as Parameters<Full['paths']>[0]))) as Full['paths'],
    facts: perKey((id) => live((one) => full(one).facts(id))),
    did: perKey((id) => live((one) => full(one).did(id))),
    away: live((one) => one.daily.away),
    todo: live((one) => one.daily.todo),
    alerts: {
      ...alerts,
      look(what) {
        const now = here();
        if (now) return now.daily.alerts.look(what);
        ask();
        return { way: null, away: null, problem: COMES };
      },
      make: (what) => change((now) => now.alerts.make(what)),
      change: (id, what) => change((now) => now.alerts.change(id, what)),
      pause: (id, paused) => change((now) => now.alerts.pause(id, paused)),
      remove: (id) => change((now) => now.alerts.remove(id)),
      ways: live((one) => one.daily.alerts.ways),
      listens() {
        let gone = false;
        let stop: (() => void) | undefined;
        void around.get().then(
          (now) => {
            if (!gone) stop = now.daily.alerts.listens?.();
          },
          () => undefined,
        );
        return () => {
          gone = true;
          stop?.();
        };
      },
      turn: (way, on) => change((now) => now.alerts.turn(way, on)),
    },
    inbox: {
      ...inbox,
      mark: (which) => change((now) => now.inbox.mark(which)),
      older: () => around.get().then((now) => now.daily.inbox.older()),
      arrives(hear) {
        let gone = false;
        let stop = (): void => undefined;
        void around.get().then(
          (now) => {
            if (!gone) stop = now.daily.inbox.arrives(hear);
          },
          () => undefined,
        );
        return () => {
          gone = true;
          stop();
        };
      },
    },
  };
}
