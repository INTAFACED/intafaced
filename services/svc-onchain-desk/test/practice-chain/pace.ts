/** A block this often until the last thing that somebody did is final. */
export const EVERY_MS = 2_000;
/** And this often while nobody does anything: as on the public network. A part of a repeated order opens with a block, so it may not be long. */
const ASLEEP_MS = 12_000;
/** A block is final when it is more than 700 seconds old, as the service asks for on the public network too. */
export const FINAL_AFTER = 360;
/** The service asks what stood at the final block, and some blocks may come between its two questions. */
export const SPARE_STATES = 40;

/**
 * When the next block is due. What somebody did is final only once so many blocks came after it, and most people leave when they have done it: a
 * network that fell asleep before that would need more than an hour for it.
 */
export class Pace {
  private left = FINAL_AFTER + SPARE_STATES;
  private last = 0;

  isDue({ happened, now }: { readonly happened: boolean; readonly now: number }): boolean {
    if (happened) this.left = FINAL_AFTER + SPARE_STATES;
    if (this.left === 0 && now - this.last < ASLEEP_MS) return false;
    this.last = now;
    this.left = Math.max(0, this.left - 1);
    return true;
  }
}
