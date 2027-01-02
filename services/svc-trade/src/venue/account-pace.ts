const ROUND_KEEPS = 4;

export class AccountPace {
  private credit: number;
  private lastMs: number | null = null;
  private after: string | null = null;
  private roundBegan: Date | null = null;
  private roundClean = true;
  private roundKeys = new Set<string>();
  private firstInARow = 0;

  constructor(
    private readonly perMinute: number | null,
    private readonly now: () => Date,
  ) {
    if (perMinute !== null && !(Number.isSafeInteger(perMinute) && perMinute > 0)) {
      throw new Error(`an account pace is a whole number of accounts a minute above zero, not ${perMinute}`);
    }
    this.credit = perMinute ?? 0;
  }

  private earn(now: Date, perMinute: number): number {
    const nowMs = now.getTime();
    if (this.lastMs !== null) this.credit = Math.min(perMinute, this.credit + ((nowMs - this.lastMs) * perMinute) / 60_000);
    this.lastMs = nowMs;
    return Math.floor(this.credit);
  }

  /** Who goes before the round, out of the same pace. One look in `ROUND_KEEPS` stays for the round, so that nobody in it waits for ever. */
  takeFirst<T>(accounts: readonly T[]): T[] {
    if (this.perMinute === null || accounts.length === 0) return [...accounts];
    const first: T[] = [];
    let left = this.earn(this.now(), this.perMinute);
    for (const one of accounts) {
      if (left < 1) break;
      if (this.firstInARow >= ROUND_KEEPS - 1) {
        this.firstInARow = 0;
        left -= 1;
        if (left < 1) break;
      }
      left -= 1;
      this.firstInARow += 1;
      first.push(one);
    }
    this.credit -= first.length;
    return first;
  }

  take<T>(
    accounts: readonly T[],
    keyOf: (a: T) => string,
  ): { readonly due: T[]; readonly round: { readonly began: Date; readonly ends: boolean } } {
    const now = this.now();
    const sorted = [...accounts].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0));
    let n = sorted.length;
    if (this.perMinute !== null) n = this.earn(now, this.perMinute);
    const after = this.after;
    const next = after === null ? 0 : sorted.findIndex((a) => keyOf(a) > after);
    const from = next < 0 ? 0 : next;
    if (from === 0 && (n > 0 || this.roundBegan === null)) {
      this.roundBegan = now;
      this.roundClean = true;
      this.roundKeys = new Set();
    }
    const due = sorted.slice(from, from + n);
    if (this.perMinute !== null) this.credit -= due.length;
    for (const a of due) this.roundKeys.add(keyOf(a));
    const ends = from + due.length >= sorted.length;
    if (ends && sorted.some((a) => !this.roundKeys.has(keyOf(a)))) this.roundClean = false;
    if (ends) this.after = null;
    else {
      const last = due.at(-1);
      if (last !== undefined) this.after = keyOf(last);
    }
    return { due, round: { began: this.roundBegan ?? now, ends } };
  }

  spoilRound(): void {
    this.roundClean = false;
  }

  get roundIsClean(): boolean {
    return this.roundClean;
  }
}

export class AccountReadPace {
  private nextMs: number | null = null;

  constructor(
    private readonly perMinute: number,
    private readonly now: () => Date,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  ) {
    if (!(Number.isSafeInteger(perMinute) && perMinute > 0)) {
      throw new Error(`an account read pace is a whole number of accounts a minute above zero, not ${perMinute}`);
    }
  }

  async wait(): Promise<void> {
    const nowMs = this.now().getTime();
    const at = this.nextMs === null ? nowMs : Math.max(nowMs, this.nextMs);
    this.nextMs = at + 60_000 / this.perMinute;
    if (at > nowMs) await this.sleep(at - nowMs);
  }
}

export function accountPaceSetting(raw: string, name: string): number | null {
  const v = raw.trim();
  if (v === '') return null;
  if (!/^\d+$/.test(v) || Number(v) < 1 || !Number.isSafeInteger(Number(v))) {
    throw new Error(`${name} must be blank (the reader's default) or a whole number of accounts a minute above zero, not "${raw}"`);
  }
  return Number(v);
}
