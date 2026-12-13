import type { UserVenueAccount } from '@intafaced/venue-contracts';
import type { FetchLike } from './core.js';
import { HyperliquidReads } from './reads.js';

/**
 * External: Hyperliquid limits each IP to 1,200 request weight a minute.
 */
export interface HyperliquidWalletReadsOptions {
  readonly fetch: FetchLike;
  readonly clock?: () => Date;
  readonly timeoutMs?: number;
  readonly perpDexs?: readonly string[];
  readonly warn: (message: string) => void;
}

export class HyperliquidWalletReads extends HyperliquidReads {
  private readonly readUsers = new Set<string>();

  constructor(options: HyperliquidWalletReadsOptions) {
    super({
      appEnv: 'test',
      fetch: options.fetch,
      shareReads: true,
      warn: options.warn,
      ...(options.clock ? { clock: options.clock } : {}),
      ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
      ...(options.perpDexs ? { perpDexs: options.perpDexs } : {}),
    });
  }

  forgetOwnReads(): void {
    this.forgetReads([...this.readUsers]);
  }

  protected override user(account: UserVenueAccount): string {
    const user = super.user(account);
    this.readUsers.add(user);
    return user;
  }
}
