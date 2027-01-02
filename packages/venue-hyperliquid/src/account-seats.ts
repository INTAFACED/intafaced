import { AccountFeed, type AccountMove } from './account-feed.js';
import type { Json } from './core.js';
import type { HyperliquidMarketStream } from './market-stream.js';

/** External: "Maximum of 10 unique users across user-specific websocket subscriptions" (Hyperliquid's rate limits, for one address). */
export const MOST_ACCOUNT_SEATS = 10;
/** Somebody who trades keeps their seat for so long after their last press, so that two don't take it from each other all day. */
const KEEPS_MS = 600_000;
/** An answer that isn't there yet: what the exchange pushes after an order of ours comes within this, or it is asked for. */
const PUSHED_WITHIN_MS = 700;
/** So long after a press somebody waits for the push instead of asking. */
const EXPECTED_MS = 10_000;
/** What can be on its way from before a change, when that change is answered. */
const ON_ITS_WAY_MS = 1_000;
/** What comes at every change. The leverage of a market does too, but an order goes out by it, so nobody waits for that. */
const AWAITED = new Set(['clearinghouseState', 'spotClearinghouseState', 'frontendOpenOrders']);

export interface AccountSeat {
  readonly stream: HyperliquidMarketStream;
  /** The last thing the exchange pushed for this read, and when. */
  latest(body: Record<string, Json>): { readonly text: string; readonly atMs: number } | undefined;
  /** Waits a moment for what the exchange pushes after a press. Null: nothing is on its way. */
  untilPushed(body: Record<string, Json>): Promise<void> | null;
}

/**
 * The few accounts whose every change the exchange pushes to us, which costs no request weight. They go to whoever sends orders: those ask for the
 * same things again after every press. Everybody else is read as before. A push that doesn't come, or is old, is asked for as before too.
 */
export class AccountSeats {
  private readonly seated = new Map<string, { pressedMs: number; sentMs: number }>();
  private readonly stream: HyperliquidMarketStream;

  constructor(
    private readonly options: {
      readonly seats: number;
      readonly clock: () => Date;
      readonly open: (account: AccountFeed) => HyperliquidMarketStream;
      readonly moved: (move: AccountMove) => void;
    },
  ) {
    const { seats, open, moved } = options;
    if (!(Number.isSafeInteger(seats) && seats > 0 && seats <= MOST_ACCOUNT_SEATS))
      throw new Error(`accounts followed over the live connection are 1 to ${MOST_ACCOUNT_SEATS}, not ${seats}`);
    this.stream = open(new AccountFeed(moved, true));
  }

  of(user: string): AccountSeat | null {
    const seat = this.seated.get(user);
    if (seat === undefined) return null;
    const { stream } = this;
    return {
      stream,
      latest: (body) => {
        const last = stream.latest(body);
        return last !== undefined && body.type === 'activeAssetData' && last.atMs < seat.sentMs + ON_ITS_WAY_MS ? undefined : last;
      },
      untilPushed: (body) =>
        AWAITED.has(String(body.type)) && this.now() - seat.pressedMs < EXPECTED_MS ? stream.untilPushed(body, PUSHED_WITHIN_MS) : null,
    };
  }

  /** Something goes out for this account now. What was pushed before it no longer counts. Only an order is worth a seat. */
  presses(user: string, { isOrder }: { readonly isOrder: boolean }): void {
    const now = this.now();
    const seat = this.seated.get(user);
    if (seat !== undefined) {
      if (isOrder) seat.pressedMs = now;
    } else {
      if (!isOrder || !this.makesRoom(now)) return;
      this.seated.set(user, { pressedMs: now, sentMs: now });
    }
    this.stream.forgetAccount(user, { isSameKind: isOrder });
  }

  /** What went out is answered, or its answer is lost. */
  sent(user: string): void {
    const seat = this.seated.get(user);
    if (seat !== undefined) seat.sentMs = this.now();
  }

  close(): void {
    this.stream.close();
  }

  private makesRoom(now: number): boolean {
    if (this.seated.size < this.options.seats) return true;
    const [longest] = [...this.seated].sort(([, a], [, b]) => a.pressedMs - b.pressedMs);
    if (longest === undefined || now - longest[1].pressedMs < KEEPS_MS) return false;
    this.seated.delete(longest[0]);
    this.stream.leaveAccount(longest[0]);
    return true;
  }

  private now(): number {
    return this.options.clock().getTime();
  }
}
