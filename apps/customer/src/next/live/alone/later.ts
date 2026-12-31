/** The same contract while its file is still on the way: it comes with the first thing somebody reads or presses there. */
import type { AlonePart } from '../../plug/alone';
import { UNSENT, type Later } from '../later';
import { perKey } from '../store';

export function aloneLater(part: Later<AlonePart>): AlonePart {
  const here = async (): Promise<AlonePart | null> => part.here() ?? (await part.get().catch(() => null));
  return {
    may: part.live((now) => now.may),
    now: part.live((now) => now.now),
    runs: part.live((now) => now.runs),
    money: part.live((now) => now.money),
    free: part.live((now) => now.free),
    result: perKey((id) => part.live((now) => now.result(id))),
    begun: (test) => part.here()?.begun(test) ?? null,
    start: async (ask, step) => (await here())?.start(ask, step) ?? { is: 'no', words: UNSENT.words, begun: false },
    stop: async (id, closes) => (await here())?.stop(id, closes) ?? { ok: false, words: UNSENT.words },
    stopAll: async (closes) => (await here())?.stopAll(closes) ?? { ok: false, words: UNSENT.words },
    endWallet: async (elsewhere) => (await here())?.endWallet(elsewhere) ?? { ok: false, words: UNSENT.words },
    renew: async (id) => (await here())?.renew(id) ?? { ok: false, words: UNSENT.words },
    bringBack: async (...given) => (await here())?.bringBack(...given) ?? { ok: false, words: UNSENT.words },
  };
}
