import type { Sql, TransactionSql } from 'postgres';

/**
 * Orders are prepared and signed by one process at a time: the one at the desk. With two of them, a new version beside the old one or
 * one that was cut off and comes back, each would count a person's one-time numbers, stops and open orders by itself.
 *
 * The desk is one row in the database. The process there says twice a second that it is alive. Another takes its place only when it left
 * or was silent for three seconds, and that raises `turn`. Every order is stored and signed under a lock on the turn, so whoever lost
 * the desk can store and sign nothing, however late it notices. It then ends at once, which is the same as its machine dying: the
 * order it may have been sending is read back from the exchange by the process that is at the desk now.
 */
const SILENT_SECONDS = 3;
const BEAT_MS = 500;

export class OrderDeskLost extends Error {
  readonly code = 'trade.order_desk_lost';
  constructor(turn: string) {
    super(`another process prepares and signs orders now (this one had turn ${turn}); nothing was stored or signed here`);
  }
}

interface AtDesk {
  readonly turn: string;
  readonly lost: () => OrderDeskLost;
}
const desks = new WeakMap<Sql, AtDesk>();

export interface OrderDeskDeps {
  /** Called once, before anything else happens here. The service ends itself. */
  readonly onLost: (error: OrderDeskLost) => void;
  readonly onWaiting?: () => void;
  readonly beatMs?: number;
  readonly retryMs?: number;
}

/** Waits until the desk is free, takes it for every store on `sql`, and gives back how to leave it. */
export async function takeOrderDesk(sql: Sql, deps: OrderDeskDeps): Promise<() => Promise<void>> {
  const take = () => sql<{ turn: string }[]>`
    UPDATE trade.order_desk SET turn = turn + 1, seen_at = clock_timestamp()
    WHERE seen_at IS NULL OR seen_at < clock_timestamp() - make_interval(secs => ${SILENT_SECONDS})
    RETURNING turn::text`;
  let [mine] = await take();
  if (!mine) deps.onWaiting?.();
  while (!mine) {
    await new Promise((go) => setTimeout(go, deps.retryMs ?? 200));
    [mine] = await take();
  }
  const { turn } = mine;
  let left = false;
  const lost = () => {
    const error = new OrderDeskLost(turn);
    if (!left) {
      left = true;
      clearInterval(beat);
      deps.onLost(error);
    }
    return error;
  };
  let asking = false;
  const beat = setInterval(() => {
    if (asking) return;
    asking = true;
    sql`UPDATE trade.order_desk SET seen_at = clock_timestamp() WHERE turn = ${turn} RETURNING 1`
      .then((rows) => {
        if (rows.length === 0 && !left) lost();
      })
      // The database can't be reached, so nothing can be signed here either. It says who is at the desk once it is back.
      .catch(() => undefined)
      .finally(() => {
        asking = false;
      });
  }, deps.beatMs ?? BEAT_MS);
  beat.unref();
  desks.set(sql, { turn, lost });
  return async () => {
    if (left) return;
    left = true;
    clearInterval(beat);
    await sql`UPDATE trade.order_desk SET seen_at = NULL WHERE turn = ${turn}`;
  };
}

/**
 * The first step of a transaction that stores or signs an order: nobody takes the desk before that transaction has ended. Gives back this
 * process's turn, or null where there is no desk (a test of a store by itself).
 */
export async function holdOrderDesk(sql: Sql, tx: TransactionSql): Promise<string | null> {
  const desk = desks.get(sql);
  if (!desk) return null;
  const held = await tx`SELECT 1 FROM trade.order_desk WHERE turn = ${desk.turn} FOR KEY SHARE`;
  if (held.length === 0) throw desk.lost();
  return desk.turn;
}
