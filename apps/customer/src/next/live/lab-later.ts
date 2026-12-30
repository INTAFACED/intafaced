/** Test an idea, whose file comes with the first thing somebody reads or presses there. */
import type { LabPart } from '../plug/lab';
import type { Later } from './later';
import { perKey } from './store';

const LOST = { ok: false, words: 'A part of the app didn’t load. Reload the page and try again.' } as const;

export function labLater(lab: Later<LabPart>): LabPart {
  const ask = async <T>(work: (now: LabPart) => Promise<T>): Promise<T | typeof LOST> => {
    const now = lab.here() ?? (await lab.get().catch(() => null));
    return now ? work(now) : LOST;
  };
  return {
    turn: lab.live((now) => now.turn),
    carry: (words) => lab.here()?.carry(words),
    carried: () => lab.here()?.carried() ?? '',
    waits: lab.live((now) => now.waits),
    goes: lab.live((now) => now.goes),
    ideas: lab.live((now) => now.ideas),
    unfinished: lab.live((now) => now.unfinished),
    tests: perKey((idea) => lab.live((now) => now.tests(idea))),
    test: perKey((id) => lab.live((now) => now.test(id))),
    elsewhere: perKey((id) => lab.live((now) => now.elsewhere(id))),
    read: (what) => ask((now) => now.read(what)),
    confirm: (draft, how) => ask((now) => now.confirm(draft, how)),
    again: (test, numbers) => ask((now) => now.again(test, numbers)),
    final: (test) => ask((now) => now.final(test)),
    also: (...given) => ask((now) => now.also(...given)),
    forget: (idea) => ask((now) => now.forget(idea)),
  };
}
