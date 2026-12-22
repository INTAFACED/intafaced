import type { UserVenueAccount } from '@intafaced/venue-contracts';
import type { AccountMove } from './account-feed.js';
import type { FetchLike, HyperliquidTestnetOptions } from './core.js';
import { HyperliquidMarketStream } from './market-stream.js';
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
  readonly accountStream?: {
    readonly onMoved: (move: AccountMove) => void;
    readonly over?: HyperliquidTestnetOptions['marketStream'];
  };
}

export class HyperliquidWalletReads extends HyperliquidReads {
  private readonly readUsers = new Set<string>();

  constructor(options: HyperliquidWalletReadsOptions) {
    super(
      {
        appEnv: 'test',
        fetch: options.fetch,
        shareReads: true,
        warn: options.warn,
        ...(options.clock ? { clock: options.clock } : {}),
        ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
        ...(options.perpDexs ? { perpDexs: options.perpDexs } : {}),
        ...(options.accountStream
          ? { marketStream: options.accountStream.over ?? true, onAccountMoved: options.accountStream.onMoved }
          : {}),
      },
      (stream) => new HyperliquidMarketStream(stream),
    );
  }

  forgetOwnReads(actionType?: string): void {
    this.forgetReads([...this.readUsers], actionType);
    for (const user of this.readUsers) this.marketStream?.forgetAccount(user);
  }

  protected override user(account: UserVenueAccount): string {
    const user = super.user(account);
    this.readUsers.add(user);
    return user;
  }
}
