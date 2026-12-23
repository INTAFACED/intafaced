import type { VenueApi, VenueIntent } from '../venue-api';
import { isExit } from './unanswered';

/** The next press waits this long at most for a market that is being given back. After that our service says whether it is free. */
const NEXT_WAITS_MS = 3_000;
/** Asked again while the connection is away. Soon after the last one our service lets go by itself. */
const ASKED_AFTER_MS = [0, 1_000, 2_000, 4_000] as const;

/** The markets our service holds for this action from the moment it makes it ready, so that no second order goes out beside it. */
function marketsOf(intent: VenueIntent): readonly string[] {
  if (intent.kind === 'replace_order' || intent.kind === 'amend_order' || intent.kind === 'move_position') return [intent.symbol];
  const orders = intent.kind === 'place_orders' ? intent.orders : intent.kind === 'place_order' ? [intent] : [];
  return orders.filter((order) => !isExit(order)).map((order) => order.symbol);
}

/** What was given up in this page while its market isn't free yet. Every way to send looks here before it asks for that market. */
const givenUp = new Set<{ readonly markets: readonly string[]; readonly free: Promise<void> }>();

export async function freeAgain(intent: VenueIntent): Promise<void> {
  const markets = marketsOf(intent);
  await Promise.all([...givenUp].flatMap((one) => (one.markets.some((market) => markets.includes(market)) ? [one.free] : [])));
}

export interface HeldMarket {
  /** The name our service gave the action. */
  readonly named: (actionKey: string) => void;
  /** It goes out in this step. From here on only its answer frees the market, also when the page closes. */
  readonly leaves: () => void;
  /** `unsent`: it surely never went out, so its market is given back. One that left, or may have, never gives it back. Said once. */
  readonly over: (unsent: boolean) => void;
}

/**
 * One action's hold on its market, from the moment our service is asked to make it ready. A person can give the action up (`signal`)
 * while that is still being asked. Then the service takes the market after they let go, so it is given back once the answer is in,
 * and the next press waits for that.
 */
export function holdMarket(
  intent: VenueIntent,
  key: string,
  { venue, signal }: { readonly venue: Pick<VenueApi, 'release'>; readonly signal?: AbortSignal | undefined },
): HeldMarket {
  const markets = marketsOf(intent);
  if (markets.length === 0) return { named: () => undefined, leaves: () => undefined, over: () => undefined };
  let name = key;
  let isFree: (() => void) | null = null;
  let isOver = false;
  const giveUp = () => {
    if (isFree) return;
    const one = { markets, free: new Promise<void>((resolve) => (isFree = resolve)) };
    givenUp.add(one);
    void one.free.then(() => givenUp.delete(one));
    setTimeout(() => isFree?.(), NEXT_WAITS_MS);
  };
  const giveBack = async () => {
    for (const ms of ASKED_AFTER_MS) {
      if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
      const answer = await venue.release(name);
      if (answer.ok || answer.reason !== 'uncertain') return;
    }
  };
  const pageCloses = () => void venue.release(name);
  const stopListening = () => {
    globalThis.removeEventListener?.('pagehide', pageCloses);
    signal?.removeEventListener('abort', giveUp);
  };
  globalThis.addEventListener?.('pagehide', pageCloses);
  signal?.addEventListener('abort', giveUp);
  return {
    named: (actionKey) => void (name = actionKey),
    leaves: stopListening,
    over: (unsent) => {
      if (isOver) return;
      isOver = true;
      stopListening();
      if (unsent) giveUp();
      // What fails here costs the next press a short wait. It never sends anything.
      void (unsent ? giveBack().catch(() => undefined) : Promise.resolve()).then(() => isFree?.());
    },
  };
}
