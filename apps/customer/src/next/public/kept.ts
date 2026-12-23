/** Something that is asked for once and kept. It is asked again when it grows old, and half a minute after a failure. */
const AFTER_FAILURE = 30_000;

export class Kept<T> {
  value: T | null = null;
  private askedAt = -Infinity;
  private asking = false;
  private failed = false;

  constructor(
    private readonly ask: () => Promise<T>,
    private readonly how: { clock: () => number; onNews: () => void },
  ) {}

  /** It was asked for, and the answer isn't here yet. */
  get isAsking(): boolean {
    return this.asking;
  }
  /** What is here is being read again. */
  get renewing(): boolean {
    return this.asking && this.value !== null;
  }

  /** What is here now. The old one counts until a new one has come. */
  get(goodFor: number): T | null {
    const now = this.how.clock();
    if (!this.asking && now - this.askedAt >= (this.failed ? AFTER_FAILURE : goodFor)) {
      this.asking = true;
      this.askedAt = now;
      void this.ask()
        .then(
          (value) => {
            this.value = value;
            this.failed = false;
          },
          () => {
            // Whoever shows it sees that it isn't there, or how old it is.
            this.failed = true;
            this.askedAt = this.how.clock();
          },
        )
        .finally(() => {
          this.asking = false;
          this.how.onNews();
        });
    }
    return this.value;
  }
}

/**
 * One of them for each name. `most`: so many are asked for at once. Another one waits until somebody asks for it again, so what nobody wants
 * any more is never read, and holds up nobody.
 */
export class KeptBy<T> {
  private readonly all = new Map<string, Kept<T>>();

  constructor(
    private readonly ask: (name: string) => Promise<T>,
    private readonly how: { clock: () => number; onNews: () => void },
    private readonly most = Infinity,
  ) {}

  get(name: string, goodFor: number): T | null {
    let one = this.all.get(name);
    if (one === undefined) {
      one = new Kept(() => this.ask(name), this.how);
      this.all.set(name, one);
    }
    // Those that grow old together are read again one after the other, so that what somebody waits for gets through.
    if (one.value !== null && [...this.all.values()].some(({ renewing }) => renewing)) return one.value;
    if (!one.isAsking && [...this.all.values()].filter(({ isAsking }) => isAsking).length >= this.most) return one.value;
    return one.get(goodFor);
  }
}
