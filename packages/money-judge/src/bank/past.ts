/**
 * Something that somebody can set, like a limit or a freeze, and that a request can overtake: from the moment they press until they hear that it is so,
 * both the old and the new one can hold.
 */
export class Setting<T> {
  private readonly all: { readonly is: T; readonly from: number; until: number }[];
  constructor(first: T) {
    this.all = [{ is: first, from: -Infinity, until: Infinity }];
  }
  /** They press now. The answer says when it held for sure: where none comes, the one before may hold on. */
  begins(is: T, now: number): { over(at: number): void; never(): void } {
    const before = this.all.filter((one) => one.until === Infinity);
    const next = { is, from: now, until: Infinity };
    this.all.push(next);
    return {
      over: (at) => {
        for (const one of before) one.until = Math.min(one.until, at);
      },
      never: () => void this.all.splice(this.all.indexOf(next), 1),
    };
  }
  /** Everything that it can have been at some moment between the two. */
  between(from: number, to: number): readonly T[] {
    return this.all.filter((one) => one.from <= to && one.until >= from).map((one) => one.is);
  }
  get now(): T {
    const last = this.all.at(-1);
    if (last === undefined) throw new Error('a setting always has something');
    return last.is;
  }
  /** Only one is possible from here on. */
  get isSure(): boolean {
    return this.all.filter((one) => one.until === Infinity).length === 1;
  }
}
