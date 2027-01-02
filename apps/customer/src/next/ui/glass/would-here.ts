/** Who stands where a figure could change, and what it would be then. What works it out is in `would.ts`, and comes with the form. */
import type { Then } from './would.ts';

export class Would {
  private at: Then | null = null;
  private ears = new Set<() => void>();
  read = (): Then | null => this.at;
  watch = (f: () => void): (() => void) => {
    this.ears.add(f);
    return () => this.ears.delete(f);
  };
  say(next: Then | null): void {
    if (next === this.at) return;
    this.at = next;
    for (const f of this.ears) f();
  }
}
