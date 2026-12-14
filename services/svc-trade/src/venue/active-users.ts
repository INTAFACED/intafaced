export class ActiveUsers {
  private readonly lastSeen = new Map<string, number>();

  constructor(
    private readonly windowMs: number,
    private readonly now: () => Date = () => new Date(),
  ) {
    if (!(Number.isSafeInteger(windowMs) && windowMs > 0))
      throw new Error(`the active window is a whole number of ms above zero, not ${windowMs}`);
  }

  touch(userId: string): void {
    this.lastSeen.delete(userId);
    this.lastSeen.set(userId, this.now().getTime());
  }

  active(): ReadonlyMap<string, number> {
    const since = this.now().getTime() - this.windowMs;
    for (const [userId, at] of this.lastSeen) {
      if (at >= since) break;
      this.lastSeen.delete(userId);
    }
    return new Map(this.lastSeen);
  }
}

export const VENUE_DESK_ACTIVE_MS = 30_000;
