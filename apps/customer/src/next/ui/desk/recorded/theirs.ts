/**
 * On the desk of an account that was only read: what its own trades ask next. First whether they are safe, then the ten minutes that cost it most, on
 * the very place in the chart where the recorded hour asked its question. It opens by itself once for each account and only for somebody who has none
 * here. Whoever looks elsewhere finds it again under the positions.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  accountAsked,
  accountWished,
  beginWith,
  bringTheirs,
  livedTheirs,
  type Did,
  type Lived,
  readingAs,
  recordedAt,
  seenAccount,
  takeOver,
  THEIRS,
  theirsAre,
} from '../../../base/recorded';
import { coverOf, shareCovered } from '../../../base/cover';
import { aStop, stopNoun } from '../../../base/stop-words';
import { cmp } from '../../../base/dec';
import { still } from '../../../base/known';
import { byLoss, DEFAULT_MOVE } from '../../../base/trade-risk';
import type { Dec, Live, MarketId, Plug, Position, Time } from '../../../plug';
import type { ReplayFrom, ReplayHeld, ReplayPart, ReplayScenarioPublic } from '../../../plug/replay';
import { useFeed, val } from '../core';

export interface Theirs {
  /** The question stands on the chart. */
  readonly open: boolean;
  /** `stop`: they asked for that, so it stands at the head and not the ten minutes. */
  show(on: boolean, stop?: boolean): void;
  readonly stops: boolean;
  /** The stop they weigh, and for which trade. It stands on the account only once they press. */
  readonly weighs: { readonly market: MarketId; readonly stop: Dec } | null;
  weigh(next: { readonly market: MarketId; readonly stop: Dec } | null): void;
  /** When the ten minutes began that cost it most. Undefined: they are being looked for. Null: it has none. */
  readonly began: Time | null | undefined;
  /** What holding on came to in them, where the exchange worked it out. */
  readonly held: ReplayHeld | null;
  /** They have been in those ten minutes. */
  readonly been: boolean;
  /** And they decided there, wherever they came from. */
  readonly lived: Lived | null;
  /** What the search does meanwhile. */
  readonly phase: string;
  /** Nobody could look for them, and why. This looks again. */
  readonly again: (() => void) | null;
  readonly why: string;
  /** The same hour from the exchange once more: it keeps one for a quarter of an hour, and loses it when it starts anew. */
  renew(hour: ReplayScenarioPublic): Promise<ReplayScenarioPublic | null>;
  /** The whole desk turns to them. `as`: they have decided already, so they run at once. */
  turn(as?: Did): void;
  readonly turns: boolean;
  readonly fault: string;
  /** Once the desk stands at now again, the panel is open on its chart. */
  today(): void;
}
export const TheirsContext = createContext<Theirs | null>(null);
export const useTheirs = (): Theirs | null => useContext(TheirsContext);

const NOBODY_LOOKED: Live<Time | null> = still<Time | null>({ is: 'unknown', why: '' });
const LOOKING: Live<Time | null> = still<Time | null>({ is: 'loading' }),
  SILENT: Live<string> = still<string>({ is: 'loading' }),
  UNHELD: Live<ReplayHeld> = still<ReplayHeld>({ is: 'loading' });
/** One word for each reading, for this tab only. */
export const readingAt = (plug: Plug): string | null =>
  plug.mode === 'watching' ? readingAs(plug.borrowed?.at ?? 0, plug.borrowed?.address ?? plug.borrowed?.book) : null;

/** Something of it can go without any stop in the way. One whose orders nobody could read isn't meant. */
export const isBare = (p: Position): boolean => !['whole', 'unread'].includes(coverOf(p).is);
const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);
/** What stands against it, in the words of the trade itself. */
export function lacks(r: Position, coin: string): string {
  const cover = coverOf(r),
    its = `${coin} ${r.side}`;
  return cover.is === 'part'
    ? `${capital(aStop(r.side))} covers only ${shareCovered(cover, r.size)} of its ${its}`
    : cover.is === 'late'
      ? `The ${stopNoun(r.side)} of its ${its} comes after the liquidation`
      : `Its ${its} has no ${stopNoun(r.side)}`;
}
/** The trade that says the most: the one that isn't covered and loses most, and where every trade is, simply the one that loses most. */
export function firstTrade(plug: Plug): Position | undefined {
  const all = byLoss(plug.whatIf, val(plug.positions.read()) ?? [], DEFAULT_MOVE);
  return (all.find((x) => isBare(x.trade)) ?? all[0])?.trade;
}

export function useTheirDesk(plug: Plug, hours: ReplayPart, visits: boolean, stands: boolean): Theirs | null {
  const key = plug.borrowed ? readingAt(plug) : null,
    at = plug.borrowed?.at ?? null,
    address = plug.borrowed?.address ?? null,
    book = plug.borrowed?.book ?? null,
    who = address ?? book,
    from = useMemo<ReplayFrom | null>(() => (key === null ? null : address ? { address } : book ? { book } : null), [key, address, book]);
  const [opened, show] = useState<{ key: string | null; on: boolean; stop?: boolean }>({ key: null, on: false }),
    // Whoever has an account of their own is asked nothing. They find the line under the positions.
    open = opened.key === key ? opened.on : key !== null && at !== null && visits && !accountAsked(at, who),
    stops = opened.key === key && !!opened.stop;
  const set = useCallback(
    (on: boolean, stop = false) => {
      if (at !== null) seenAccount(at, who);
      show({ key, on, stop });
    },
    [key, at, who],
  );
  // They come from another room and asked for it there. An effect, because this desk may only have been out of sight.
  useEffect(() => {
    if (at !== null && accountWished(at)) show({ key, on: true, stop: true });
  }, [key, at]);
  // They have it before them now. A reload in the middle doesn't ask again what they have answered.
  const [looking, look] = useState<ReturnType<NonNullable<ReplayPart['ahead']>>>(LOOKING),
    phase = val(useFeed(looking.phase ?? SILENT)) ?? '',
    found = useFeed(looking),
    held = val(useFeed(looking.held ?? UNHELD)) ?? null;
  useEffect(() => look((from && hours.ahead?.(from)) || NOBODY_LOOKED), [from, hours]);
  const began = found.is === 'loading' ? undefined : (val(found) ?? null),
    failed = found.is === 'unknown' && looking !== NOBODY_LOOKED,
    again = useMemo(() => (failed && from ? () => look(hours.ahead?.(from) ?? NOBODY_LOOKED) : null), [failed, from, hours]);
  const [weighs, weigh] = useState<Theirs['weighs']>(null),
    [turns, works] = useState(false),
    [fault, tell] = useState(''),
    here = useRef(key),
    left = useRef(false),
    [went, goes] = useState<{ readonly who: string | null; readonly from: boolean }>({ who: null, from: false }),
    been = who !== null && went.who === who,
    lived = livedTheirs(who);
  here.current = key;
  // A room that is only out of sight ends its effects, and begins them again when somebody comes back.
  useEffect(() => {
    left.current = false;
    return () => void (left.current = true);
  }, []);
  useEffect(() => {
    weigh(null);
    tell('');
    works(false);
  }, [key]);
  // Their hour leaves with the account it is about, once no desk shows it any more.
  useEffect(() => {
    const of = theirsAre(hours);
    if (stands && of !== null && of !== key && recordedAt() !== THEIRS) bringTheirs(hours, null);
  }, [stands, key, hours]);
  // Back from there they stand where they pressed: the panel on the chart is open again, and now it asks about today.
  useEffect(() => {
    if (!stands || !been || !went.from || recordedAt() !== null) return;
    goes({ who, from: false });
    show({ key, on: true });
  }, [stands, been, went, who, key]);
  const why = found.is === 'unknown' ? found.why : '',
    renew = useCallback(
      async (hour: ReplayScenarioPublic): Promise<ReplayScenarioPublic | null> => {
        const it = from && (await hours.fromAddress(from, { anew: true }).catch(() => null)),
          now = it?.ok && it.value.ok ? it.value.scenario : null;
        // Only the very same hour takes the place of the one they decided about.
        return now &&
          now.startMs === hour.startMs &&
          now.primaryMarket === hour.primaryMarket &&
          cmp(now.startEquity, hour.startEquity) === 0
          ? now
          : null;
      },
      [from, hours],
    );
  const turn = useCallback(
    (as?: Did) => {
      if (!from || turns) return;
      works(true);
      tell('');
      void hours
        .fromAddress(from)
        .catch(() => ({ ok: false as const, words: 'The ten minutes did not load. Try again.' }))
        .then((it) => {
          if (here.current !== key) return;
          works(false);
          // They went to another room meanwhile, and nothing takes them back from there.
          if (left.current) return;
          if (!it.ok) return tell(it.words);
          if (!it.value.ok) return tell(it.value.words);
          bringTheirs(hours, it.value.scenario, key ?? undefined);
          goes({ who, from: open });
          set(false);
          beginWith(as ?? null);
          takeOver(THEIRS);
        });
    },
    [from, hours, key, who, open, set, turns],
  );
  const today = useCallback(() => goes({ who, from: true }), [who]);
  return useMemo(
    () =>
      key === null
        ? null
        : { open, show: set, stops, weighs, weigh, began, held, been, lived, phase, again, why, renew, turn, turns, fault, today },
    [key, open, set, stops, weighs, began, held, been, lived, phase, again, why, renew, turn, turns, fault, today],
  );
}
