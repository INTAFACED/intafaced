/**
 * The line before its engine is here: whether it is open, and every letter somebody typed or said. What reads those words comes in a file of its own
 * (`found.tsx`), and is handed all of them at once, in the order they stand in the field. From then on this only passes on what the engine says.
 */
import type { State } from '../../base/command/index.ts';
import type { createRoomCommand } from '../room-command.ts';

export type RoomCommand = ReturnType<typeof createRoomCommand>;
type Asks = Parameters<typeof createRoomCommand>[0];

const CLOSED: State = {
  open: false,
  step: 'list',
  text: '',
  select: 0,
  ghost: '',
  groups: [],
  rows: [],
  at: -1,
  acts: [],
  menu: null,
  ask: null,
  review: null,
  hint: null,
  refused: 0,
  missing: [],
  loading: false,
  working: false,
};

export class HeldLine {
  /** The engine, once its file is here. */
  engine: RoomCommand | null = null;
  private held: State = CLOSED;
  /** What else the words may have been, when they were spoken. Null: they were typed. */
  private heard: readonly string[] | null = null;
  private on = new Set<() => void>();
  constructor(private readonly asks: Asks) {}

  read = (): State => this.engine?.c.read() ?? this.held;
  watch = (f: () => void): (() => void) => {
    this.on.add(f);
    return () => void this.on.delete(f);
  };
  /** The words of before hold another order. */
  goesOn = (): boolean => this.engine?.c.goesOn() ?? false;
  isSpoken = (): boolean => (this.engine ? this.engine.c.isSpoken() : this.heard !== null);
  open(): void {
    if (this.engine) this.engine.c.open();
    else if (!this.held.open) this.put({ ...CLOSED, open: true }, null);
  }
  close(): void {
    if (this.engine) this.engine.c.close();
    else if (this.held.open) this.put(CLOSED, null);
  }
  type(text: string): void {
    if (this.engine) this.engine.c.type(text);
    else if (this.held.open) this.put({ ...this.held, text }, null);
  }
  say(text: string, others: readonly string[] = []): void {
    if (this.engine) this.engine.c.say(text, others);
    else if (this.held.open) this.put({ ...this.held, text }, others);
  }
  /** Before the engine is here nothing stands there to be chosen. */
  choose(at: number): void {
    this.engine?.c.choose(at);
  }
  /** The engine is here: it opens as the line stands, with every word of it. */
  fill(make: typeof createRoomCommand): void {
    if (this.engine) return;
    const it = make(this.asks),
      { open, text } = this.held;
    if (open) {
      it.c.open();
      if (this.heard) it.c.say(text, this.heard);
      else it.c.type(text);
    }
    this.engine = it;
    it.c.watch(this.tell);
    this.tell();
  }
  private put(held: State, heard: readonly string[] | null): void {
    this.held = held;
    this.heard = heard;
    this.tell();
  }
  private tell = (): void => {
    for (const f of this.on) f();
  };
}
