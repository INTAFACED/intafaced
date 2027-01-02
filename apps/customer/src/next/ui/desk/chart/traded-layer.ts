/** How much was traded at each price, behind the candles: of what is on the screen, of each day, of each session, and of what somebody marked. */
import type { Candle, Time } from '../../../plug.ts';
import type { None, Session } from './city-sessions.ts';
import { counts } from './counted.ts';
import type { Ground, Layer } from './layers.ts';
import type { FineCandles, Profile } from './profile.ts';
import { fullTime } from './scale.ts';
import type { Word } from './shape-ink.ts';
import { Slot } from './slot.ts';
import { DAY, type Interval, lasts } from './steps.ts';
import type { Kept, Traded } from './volumes.ts';

/** Words begin here. */
const PAD = 12;
const dayOf = (t: Time): string => 'day ' + Math.floor(t / DAY) * DAY;

export class TradedLayer implements Layer {
  readonly lies = 'below';
  /** The newest profile that stands on the chart by itself, not one that was drawn. */
  readonly newest = new Slot<Profile | null>(null);
  /** Why no session is drawn, if that is asked for. */
  readonly noSession = new Slot<None | null>(null);
  private is: Traded | null = null;
  /** Null until something on the chart is counted. */
  private fine: FineCandles | null = null;
  private readonly profiles = new Map<string, Kept>();
  private readonly on: Ground;
  constructor(on: Ground) {
    this.on = on;
  }
  rest(): void {
    this.fine?.end();
  }
  get grows(): boolean {
    return this.profiles.size > 0;
  }
  get points(): Traded['stands'] {
    return this.is?.stands ?? [];
  }
  draw(c: CanvasRenderingContext2D, from: number, to: number): void {
    const { on } = this,
      { setup, list, bar, X } = on,
      how = setup.profile,
      drawn = new Set(on.visible.flatMap((d) => (d.shape === 'profile' ? [d.id] : []))),
      can = how || drawn.size ? on.counted() : null;
    if (!how && !drawn.size) this.fine?.end();
    const first = list[on.left] ?? list[from],
      last = list[to];
    this.is = null;
    // An old trade that plays stands before every candle there is, until its own have come.
    if (can && how && first && last)
      on.inside(c, () => {
        this.is = can.drawTraded(c, {
          how,
          first,
          last,
          list,
          iv: setup.iv,
          until: on.until === null ? Number.POSITIVE_INFINITY : on.until + 1,
          now: this.now,
          bar,
          X,
          pad: PAD,
          wide: this.wide,
          fine: this.finer(can),
          y: on.y,
          edge: on.edge,
          profile: this.of,
        });
      });
    const now = this.is as Traded | null,
      why = !can && how === 'sessions' && first && last ? 'coming' : (now?.why ?? null);
    for (const id of now?.ids ?? []) drawn.add(id);
    this.noSession.set(now?.shown.length ? null : why);
    for (const id of this.profiles.keys()) if (!drawn.has(id)) this.profiles.delete(id);
    this.newest.set(now?.newest ?? null);
  }
  said(c: CanvasRenderingContext2D): readonly Word[] {
    const { on } = this,
      stands = on.setup.profile === 'screen' ? this.newest.read() : null;
    return [...(this.is?.names ?? []), ...((stands && counts()?.namesOf(c, stands, on.X - this.wide - 6, on.y, on.words)) ?? [])];
  }
  private get now(): Time {
    return this.on.plug.replayAt ?? Date.now();
  }
  private get wide(): number {
    return Math.min(300, this.on.X * 0.26);
  }
  private finer(can: NonNullable<ReturnType<typeof counts>>): FineCandles {
    return (this.fine ??= new can.FineCandles(this.on.plug, this.on.market, () => this.on.again()));
  }
  /** Worked out again only when the time or its candles changed. `reach`: how far back its candles have to go, so that all days on the screen share one source. */
  readonly of = (
    id: string,
    from: Time,
    to: Time,
    reach = from,
    source?: { readonly list: readonly Candle[]; readonly step: Interval },
  ): Profile | null => {
    const { on } = this,
      can = on.counted();
    if (!can) return null;
    const candles = source ?? this.finer(can).of(reach, this.now, { list: on.list, step: on.setup.iv }),
      size = Number(on.step(candles.list.at(-1)?.c || 1)),
      now = can.keptOf(this.profiles.get(id), candles, from, on.until === null ? to : Math.min(to, on.until + 1), size);
    this.profiles.set(id, now);
    return now.is;
  };
  /** The profile of the day at a place, where each day has its own. Else the one that stands. */
  at(place: number): Profile | null {
    const t = this.on.list[place]?.t;
    return (t !== undefined && this.profiles.get(dayOf(t))?.is) || this.newest.read();
  }
  /** The day of that profile. */
  dayAt(place: number): string | null {
    const t = this.on.list[place]?.t;
    return t !== undefined && this.profiles.get(dayOf(t))?.is ? fullTime(t, true, this.now) : null;
  }
  /** The session at a place, or else the last one before it, and its profile. `open`: it goes on, as far as anybody here may know. */
  sessionAt(place: number): { of: Session; its: Profile; open: boolean } | null {
    const t = this.on.list[place]?.t ?? Number.POSITIVE_INFINITY,
      all = this.is?.shown ?? [],
      of = all.findLast((s) => s.from <= t) ?? all[0],
      its = of && this.profiles.get('session ' + of.id)?.is;
    return of && its ? { of, its, open: of.to > (this.on.until ?? this.now) } : null;
  }
  /** "5m candles", and from when on if they don't reach back to its beginning. */
  sourceOf = (p: Profile): string =>
    `${p.step} candles${p.since === null ? '' : ` since ${fullTime(p.since, lasts(p.step) >= DAY, this.now)}`}`;
}
