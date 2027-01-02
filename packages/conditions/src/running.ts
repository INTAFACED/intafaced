/**
 * Studies over candles that grow at their end. A price changes only the newest candle, so each step of a formula remembers what it held just before that one
 * and goes on from there. It walks the same path as from the first candle on, so every figure is the same to its last digit.
 */
import type { Candle, Columns, Line, Study, Used } from './study-kinds.js';

/** What one step of a formula keeps: its figures, with room for more candles, and what it held before the last of them. */
interface Kept {
  room: Line;
  held: object | null;
}
/** Every step of one study, in the order they are asked for, which its formula alone decides. */
class Tape {
  readonly steps: Kept[] = [];
  next = 0;
  /** Everything before this candle stands. 0: nothing does. */
  upto = 0;
}
let tape: Tape | null = null;
const NOTHING: Line = new Float64Array(0);

/** At least so long, with what it holds already. */
function roomy(was: Line, n: number): Line {
  if (was.length >= n) return was;
  const out = new Float64Array(n + 300);
  out.set(was);
  return out;
}
/** A study asks for its steps in one order, so what a step held is always of its own kind. */
const begun = <S extends object>(held: object | null, _first: S): held is S => held !== null;
const copied = <S extends object>(held: S): S => {
  const out = { ...held };
  for (const [name, one] of Object.entries(out)) if (Array.isArray(one)) Object.assign(out, { [name]: one.slice() });
  return out;
};
/**
 * One figure for each candle, from what came before it. `f` may look at any candle up to its own, and carries from one to the next only what lies in `s`,
 * plain numbers or a list of them: whatever it kept elsewhere would be forgotten or counted twice.
 */
export function walk<S extends object>(n: number, first: S, f: (i: number, s: S) => number): Line {
  const one = tape && (tape.steps[tape.next++] ??= { room: NOTHING, held: null }),
    held = one?.held ?? null,
    goes = !!tape?.upto && begun(held, first),
    from = goes && tape ? tape.upto : 0,
    s = copied(goes ? held : first);
  if (one) one.room = roomy(one.room, n);
  const out = one ? one.room.subarray(0, n) : new Float64Array(n);
  for (let i = from; i < n; i++) {
    if (one && i === n - 1) one.held = copied(s);
    out[i] = f(i, s);
  }
  return out;
}
/** A figure that needs nothing but the candles and other lines. */
export const each = (n: number, f: (i: number) => number): Line => walk(n, {}, f);

const NAMES = ['t', 'o', 'h', 'l', 'c', 'v'] as const;
interface Worked {
  readonly tape: Tape;
  turn: number;
  lines: Line[];
  /** With the holes of the list in it. */
  wide: Line[];
}
/** The studies of one chart. Holes stay in its list and out of every sum. */
export class Running {
  private readonly list: Candle[] = [];
  /** Where in the list each candle stands that is no hole. */
  private readonly places: number[] = [];
  private readonly rooms: Record<(typeof NAMES)[number], Line> = { t: NOTHING, o: NOTHING, h: NOTHING, l: NOTHING, c: NOTHING, v: NOTHING };
  private turn = 0;
  /** The first candle that this turn changed. */
  private from = 0;
  private readonly done = new Map<string, Worked>();

  /** The candles as they are now. Only the newest may be the same object with other figures in it. */
  take(now: readonly Candle[]): void {
    const { list, places, rooms } = this,
      most = Math.min(list.length, now.length - 1);
    let i = 0;
    while (i < most && list[i] === now[i]) i++;
    list.length = i;
    while ((places.at(-1) ?? -1) >= i) places.pop();
    this.from = places.length;
    for (const name of NAMES) rooms[name] = roomy(rooms[name], now.length);
    for (const b of now.slice(i)) {
      if (b.c === b.c) {
        for (const name of NAMES) rooms[name][places.length] = b[name];
        places.push(list.length);
      }
      list.push(b);
    }
    this.turn++;
  }
  /** A study with what the person set: one figure for each place of the list, NaN where there is none. */
  lines(study: Study, { id, p }: Pick<Used, 'id' | 'p'>): readonly Line[] {
    const key = `${id}|${p.join()}`,
      n = this.places.length,
      { list, places, rooms } = this;
    let one = this.done.get(key);
    if (!one) {
      for (const [k, { turn }] of this.done) if (turn < this.turn - 1) this.done.delete(k);
      this.done.set(key, (one = { tape: new Tape(), turn: -1, lines: [], wide: [] }));
    }
    const whole = n === list.length;
    if (one.turn === this.turn) return whole ? one.lines : one.wide;
    if (one.turn !== this.turn - 1 || this.from < one.tape.upto || n <= one.tape.upto) one.tape.upto = 0;
    const from = one.tape.upto,
      column = (name: (typeof NAMES)[number]) => rooms[name].subarray(0, n),
      outer = tape;
    tape = one.tape;
    tape.next = 0;
    // Until it is through, nothing of it stands.
    tape.upto = from;
    one.turn = -1;
    try {
      one.lines = study.run(
        { n, t: column('t'), o: column('o'), h: column('h'), l: column('l'), c: column('c'), v: column('v') } satisfies Columns,
        p,
      );
    } finally {
      tape = outer;
    }
    one.tape.upto = Math.max(0, n - 1);
    one.turn = this.turn;
    if (whole) {
      one.wide = [];
      return one.lines;
    }
    one.wide = one.lines.map((line, k) => {
      const was = one.wide[k],
        first = was ? from : 0,
        out = roomy(was ? new Float64Array(was.buffer) : NOTHING, list.length);
      out.fill(Number.NaN, (places[first - 1] ?? -1) + 1);
      for (let i = first; i < n; i++) out[places[i] ?? -1] = line[i] ?? Number.NaN;
      return out.subarray(0, list.length);
    });
    return one.wide;
  }
}
