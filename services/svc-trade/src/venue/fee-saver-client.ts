export interface FeeSaverCoupon {
  readonly voucherId: string;
  readonly code: string;
  readonly discountBps: number;
  readonly sequence: number | null;
}

export interface FeeSaverSource {
  ask(userId: string, orderKey: string, mode: 'quote' | 'take' | 'read'): Promise<FeeSaverCoupon | null | undefined>;
}

export class FixedFeeSaver implements FeeSaverSource {
  readonly calls: Array<{ userId: string; orderKey: string; mode: string }> = [];
  private readonly taken = new Map<string, FeeSaverCoupon>();
  constructor(
    public coupon: Omit<FeeSaverCoupon, 'sequence'> | null | undefined,
    public usesLeft = 1,
  ) {}
  async ask(userId: string, orderKey: string, mode: 'quote' | 'take' | 'read') {
    this.calls.push({ userId, orderKey, mode });
    if (this.coupon === undefined) return undefined;
    const had = this.taken.get(orderKey);
    if (had) return had;
    if (mode === 'read' || !this.coupon || this.usesLeft <= 0) return null;
    if (mode === 'quote') return { ...this.coupon, sequence: null };
    this.usesLeft -= 1;
    const use = { ...this.coupon, sequence: this.taken.size + 1 };
    this.taken.set(orderKey, use);
    return use;
  }
}
