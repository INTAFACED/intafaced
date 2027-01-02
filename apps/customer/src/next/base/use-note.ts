/** One note while somebody reads or writes it, the same on every screen. */
import { useState } from 'react';
import type { MarketId, Plug, Time } from '../plug';
import { CHANGED, type Noted, type TradeNote } from '../plug/notes';
import { NOT_YET } from './known';
import { planKey, setupKey, tradeKey } from './trade-notes';
import { useLive } from './use-live';

/** `openedAt` null: there is no trade there yet, so it goes with the next one. */
export interface About {
  readonly market: MarketId;
  readonly openedAt: Time | null;
}
/** All of them. Null: not read, or there is no account of their own here. */
export function useNoted(plug: Pick<Plug, 'notes'>): Noted | null {
  const now = useLive(plug.notes?.read ?? NOT_YET);
  return 'value' in now ? now.value : null;
}
export const noteOf = (noted: Noted | null, { market, openedAt }: About): TradeNote | null =>
  (openedAt === null ? noted?.planned.get(market) : noted?.of.get(tradeKey({ market, openedAt }))) ?? null;

interface Typed {
  readonly setup: string;
  readonly words: string;
  /** What stood there when they began. */
  readonly was: TradeNote | null;
  readonly whose: string;
}
export interface Writing {
  /** False: what stands there isn't read, so nothing can be written yet. */
  readonly ready: boolean;
  /** What is saved. */
  readonly saved: TradeNote | null;
  readonly setup: string;
  readonly words: string;
  /** Setups they used before that fit what is typed, the last one first. */
  readonly offers: readonly string[];
  readonly changed: boolean;
  readonly busy: boolean;
  /** Why it wasn't saved. */
  readonly wrong: string;
  /** Another device wrote this meanwhile. Saving once more puts this one in its place. */
  readonly other: TradeNote | null;
  change(part: Partial<Pick<Typed, 'setup' | 'words'>>): void;
  /** True once it is saved, or there was nothing to save. */
  save(): Promise<boolean>;
  drop(): void;
}
const OFFERS = 6;
export function useNote(plug: Pick<Plug, 'notes'>, about: About): Writing {
  const noted = useNoted(plug),
    saved = noteOf(noted, about),
    [typed, type] = useState<Typed | null>(null),
    [busy, work] = useState(false),
    [wrong, say] = useState(''),
    [clash, clashes] = useState(false);
  const setup = typed?.setup ?? saved?.setup ?? '',
    words = typed?.words ?? saved?.words ?? '',
    was = typed ? typed.was : saved,
    changed = !!typed && (typed.setup.trim() !== (was?.setup ?? '') || typed.words.trim() !== (was?.words ?? '')),
    other = clash && saved && saved.at !== was?.at ? saved : null,
    key = setupKey(setup);
  return {
    ready: noted !== null,
    saved,
    setup,
    words,
    offers: (noted?.setups ?? []).filter((one) => setupKey(one) !== key && setupKey(one).includes(key)).slice(0, OFFERS),
    changed,
    busy,
    wrong,
    other,
    change: (part) => {
      if (!noted) return;
      say('');
      type({ setup, words, was, whose: typed?.whose ?? noted.whose, ...part });
    },
    async save() {
      if (busy) return false;
      if (!typed || !changed) return true;
      work(true);
      const stands = clash ? saved : typed.was,
        { market, openedAt } = about,
        trade = stands?.trade ?? (openedAt === null ? planKey(market, Date.now()) : tradeKey({ market, openedAt }));
      const done = await plug.notes!.write({ trade, market, setup: typed.setup, words: typed.words }, stands, typed.whose);
      work(false);
      if ('ok' in done) {
        type(null);
        clashes(false);
        say('');
        return true;
      }
      clashes(done.refused === CHANGED);
      say(done.words);
      return false;
    },
    drop: () => {
      type(null);
      clashes(false);
      say('');
    },
  };
}
