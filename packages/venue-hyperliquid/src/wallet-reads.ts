import type { AsOf, UserVenueAccount, UserVenueOpeningRoom, UserVenueSideRoom } from '@intafaced/venue-contracts';
import type { AccountMove } from './account-feed.js';
import { amt, arr, BPS_PER_X, int, obj, type FetchLike, type HyperliquidOptions } from './core.js';
import { HyperliquidMarketStream } from './market-stream.js';
import { HL_TESTNET } from './network.js';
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
    readonly onLive?: (user: string, live: boolean) => void;
    readonly over?: HyperliquidOptions['marketStream'];
  };
}

/** How old the opening room may be while the venue pushes none: every read of it weighs 20. */
const ROOM_FRESH_MS = 10_000;

export class HyperliquidWalletReads extends HyperliquidReads {
  private readonly readUsers = new Set<string>();
  private changedAtMs = Number.NEGATIVE_INFINITY;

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
          ? {
              marketStream: options.accountStream.over ?? true,
              onAccountMoved: options.accountStream.onMoved,
              ...(options.accountStream.onLive ? { onAccountLive: options.accountStream.onLive } : {}),
            }
          : {}),
      },
      HL_TESTNET,
      (stream) => new HyperliquidMarketStream(stream),
    );
  }

  /**
   * What the venue itself says each side may open in one market. Its two figures come in the order buy, sell. The box's own
   * `activeAssetData` is kept for half an hour, so only the browser answers this.
   */
  async openingRoom(account: UserVenueAccount, symbol: string): Promise<AsOf<UserVenueOpeningRoom | null>> {
    const m = await this.market(symbol);
    if (m.kind !== 'perpetual') return this.asOf(null);
    const withinMs = Math.min(ROOM_FRESH_MS, this.clock().getTime() - this.changedAtMs);
    const data = obj(await this.info({ type: 'activeAssetData', user: this.user(account), coin: m.coin }, { withinMs }), 'activeAssetData');
    const margins = arr(data.availableToTrade, 'availableToTrade');
    const sizes = arr(data.maxTradeSzs, 'maxTradeSzs');
    const side = (at: 0 | 1): UserVenueSideRoom => ({ margin: amt(margins[at], 'availableToTrade'), size: amt(sizes[at], 'maxTradeSzs') });
    return this.asOf({
      symbol,
      leverageBps: int(obj(data.leverage, 'leverage').value, 'leverage value') * BPS_PER_X,
      markPrice: amt(data.markPx, 'markPx'),
      buy: side(0),
      sell: side(1),
    });
  }

  forgetOwnReads(actionType?: string): void {
    this.changedAtMs = this.clock().getTime();
    this.forgetReads([...this.readUsers], actionType);
    for (const user of this.readUsers) this.marketStream?.forgetAccount(user);
  }

  protected override user(account: UserVenueAccount): string {
    const user = super.user(account);
    this.readUsers.add(user);
    return user;
  }
}
