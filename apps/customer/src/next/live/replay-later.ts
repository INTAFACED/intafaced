/** The ten minutes over again, whose file comes with the first question. Whose trades they are is known from the start. */
import type { Known, Live, Time } from '../plug';
import type { ReplayOwnOwner, ReplayPart } from '../plug/replay';
import { type Later } from './later';
import { derive, type Store } from './store';

const LOST = { ok: false, words: 'A part of the app didn’t load. Reload the page and try again.' } as const;

export function replayLater(replay: Later<ReplayPart>, owner: Store<ReplayOwnOwner>): ReplayPart {
  const ask = async <T>(work: (now: ReplayPart) => Promise<T>): Promise<T | typeof LOST> => {
    const now = replay.here() ?? (await replay.get().catch(() => null));
    return now ? work(now) : LOST;
  };
  return {
    ownOwner: derive((get): Known<ReplayOwnOwner> => ({ is: 'known', value: get(owner), at: 0 })),
    scenarios: () => ask((now) => now.scenarios()),
    scenario: (id) => ask((now) => now.scenario(id)),
    fromAddress: (from, opts) => ask((now) => now.fromAddress(from, opts)),
    ownAccount: (opts) => ask((now) => now.ownAccount!(opts)),
    run: (what) => ask((now) => now.run(what)),
    ahead(from): Live<Time | null> {
      const now = replay.here();
      if (now) return now.ahead!(from);
      // It looks from now on, whether or not somebody watches, and whoever asks for the same after this takes it over.
      let begun: Live<Time | null> | null = null;
      const begin = (part: ReplayPart): Live<Time | null> => (begun ??= part.ahead!(from));
      void replay.get().then(begin, () => undefined);
      return replay.live(begin);
    },
  };
}
