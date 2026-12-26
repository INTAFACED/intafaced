import { sure } from '@intafaced/feature-kit';
/** A number that follows from a text and nothing else. */
export function hashOf(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Chance that is the same for the same seed. */
export class Dice {
  private state: number;
  constructor(seed: number | string) {
    this.state = typeof seed === 'number' ? seed >>> 0 : hashOf(seed);
  }
  /** From 0 up to, but not, 1. */
  next = (): number => {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  chance = (p: number): boolean => this.next() < p;
  /** A whole number from `low` to `high`, both included. */
  whole = (low: number, high: number): number => low + Math.floor(this.next() * (high - low + 1));
  one = <T>(list: readonly T[]): T => {
    if (list.length === 0) throw new Error('nothing to choose from');
    return sure(list[Math.floor(this.next() * list.length)]);
  };
  /** One of them, by weight. */
  byWeight = <T>(list: readonly T[], weight: (item: T) => number): T => {
    let left = this.next() * list.reduce((sum, item) => sum + weight(item), 0);
    for (const item of list) if ((left -= weight(item)) < 0) return item;
    return sure(list.at(-1));
  };
}
