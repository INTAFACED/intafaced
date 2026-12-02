/**
 * THE PEOPLE ON THE DESK NOW: each person who called the user-venue door within the last `windowMs`, so a
 * background reader of every person's venue account reads theirs at once and everyone else's at a bounded pace. The desk
 * calls the door while it is open, and a bot calls it to trade, so an open desk or a working bot keeps its person here.
 *
 * In memory, in this process: it holds no money and no state another part relies on. A restart forgets it, and each
 * person comes back on their next call; until then their account is read in the slower round, never not at all.
 */
export class ActiveUsers {
  private readonly lastSeen = new Map<string, number>();

  constructor(
    private readonly windowMs: number,
    private readonly now: () => Date = () => new Date(),
  ) {
    if (!(Number.isSafeInteger(windowMs) && windowMs > 0))
      throw new Error(`the active window is a whole number of ms above zero, not ${windowMs}`);
  }

  /** This person called the door now. */
  touch(userId: string): void {
    this.lastSeen.delete(userId);
    this.lastSeen.set(userId, this.now().getTime());
  }

  /** Everyone who called the door within the window, with the time of their last call (ms); anyone older is forgotten. */
  active(): ReadonlyMap<string, number> {
    const since = this.now().getTime() - this.windowMs;
    for (const [userId, at] of this.lastSeen) {
      if (at >= since) break;
      this.lastSeen.delete(userId);
    }
    return new Map(this.lastSeen);
  }
}

/**
 * How long a person counts as on the desk after their last call to the door: an open desk reads the door every 2 s
 * (apps/customer VENUE_POLL_MS), so a person whose calls stop for this long has closed it.
 */
export const VENUE_DESK_ACTIVE_MS = 30_000;
