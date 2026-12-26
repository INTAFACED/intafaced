/** Answers that are asked for once and used for a while. Whoever comes while one is on its way gets the same one. */
export class Kept<T> {
  private readonly answers = new Map<string, { at: number; value: Promise<T> }>();

  /** The last answer, if it is younger than `forMs`. How old it may be is up to the one who asks: 0 always asks again. */
  get(key: string, forMs: number, read: () => Promise<T>): Promise<T> {
    const now = performance.now();
    const hit = this.answers.get(key);
    if (hit && now - hit.at < forMs) return hit.value;
    const value = read();
    this.answers.set(key, { at: now, value });
    value.catch(() => {
      if (this.answers.get(key)?.value === value) this.answers.delete(key);
    });
    return value;
  }

  forget(key: string): void {
    this.answers.delete(key);
  }
}
