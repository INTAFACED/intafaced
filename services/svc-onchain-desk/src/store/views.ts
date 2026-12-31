import { planSchema, type OrderState, type OrderView, type PartView, type PlanView } from '@intafaced/onchain-desk-contract';
import { fieldOf } from '@intafaced/feature-kit';
import { getAddress, type Address, type Hex } from 'viem';
import type { App } from '../app.js';
import type { Block } from '../chain/chain.js';
import { COW, tokenAt, TOKENS, type Token } from '../chain/network.js';
import type { Read } from '../chain/reports.js';
import { hashesOf, readCursor, type Cursor } from '../chain/scanner.js';
import { digestInUid, onTheWire, orderUid, uidOf } from '../cow/order.js';
import { orderOfStop, readTerms, type PlanParams, type Terms } from '../cow/plan.js';
import { wire } from '../money.js';
import { must } from '../must.js';
import { within } from '../within.js';
import { atOneMoment } from './db.js';
import { together } from './together.js';

const token = (address: string): Token => {
  const found = tokenAt(address);
  if (found === undefined) throw new Error(`a stored order has a token that is not listed: ${address}`);
  return found;
};

interface FillRow {
  sold: string;
  bought: string;
  fill_block: bigint;
  fill_tx: Hex;
}
/** The trade in a row, when there is one. */
const filledRow = (row: { [K in keyof FillRow]?: FillRow[K] | null }): FillRow | null => {
  const { sold, bought, fill_block, fill_tx } = row;
  return sold && bought && fill_tx && typeof fill_block === 'bigint' ? { sold, bought, fill_block, fill_tx } : null;
};
const fillView = (row: FillRow, { sell, buy, final }: { sell: Token; buy: Token; final: bigint }) => ({
  sold: wire(sell, BigInt(row.sold)),
  bought: wire(buy, BigInt(row.bought)),
  transaction: row.fill_tx,
  block: row.fill_block.toString(),
  settled: row.fill_block <= final,
});

type Says = 'traded' | 'cancelled' | 'nothing';
/**
 * What the contract says of an order, and what happened in the blocks after our copy (`read`). The contract forgets a trade as soon as the owner rules the
 * order out after it: then "cancelled" is all it says, though the money moved. Only the trade itself tells. `unread`: nobody has shown us yet what became of it.
 */
function whatBecame(uid: string, says: Says, read: Read | null): Says | 'unread' {
  if (says !== 'cancelled') return says;
  const kinds = (read?.events ?? []).flatMap((e) => ('uid' in e && e.uid === uid ? [e.kind] : []));
  if (kinds.includes('trade')) return 'traded';
  return read?.sure === true && kinds.includes('invalidated') ? 'cancelled' : 'unread';
}
/** So far behind the newest block an ordinary node has forgotten what the contracts knew at the last one of our copy. */
export const OLDEST_COPY = 900;
/**
 * What the contract says at the block of this answer, or at the newest one we have counted, about orders of which no report has reached us. It says more
 * only when one never did, or not yet. Then the chain is right, and the order is looked after at once instead of when its turn comes. One that isn't in the
 * answer couldn't be asked about.
 */
async function askedAgain(
  app: App,
  uids: readonly Hex[],
  { cursor, at }: { cursor: Cursor | null; at: Hex | undefined },
): Promise<ReadonlyMap<string, Says>> {
  const says = new Map<string, Says>();
  if (uids.length === 0) return says;
  const block = at ?? (await copyAsked(app, cursor));
  if (block === null) return says;
  const answers = await Promise.all(uids.map((uid) => app.chain.filled(uid, block).catch(() => null)));
  for (const [i, uid] of uids.entries()) {
    const is = answers[i];
    if (is) says.set(uid, is.at);
  }
  const ended = uids.filter((uid) => (says.get(uid) ?? 'nothing') !== 'nothing');
  if (ended.length > 0)
    await app.sql`
      UPDATE signed_orders SET next_try_at = now()
      WHERE uid = ANY(${ended}) AND next_try_at > now() + make_interval(secs => ${app.settings.retrySeconds})`;
  return says;
}

const NOT_ASKED: ReadonlyMap<string, Says> = new Map();

/** The last block of our copy, while a node still knows it. How old it is by the clock says nothing: a network may have rested. */
async function copyAsked(app: App, cursor: Cursor | null): Promise<Hex | null> {
  const newest = cursor && (await app.chain.latest().catch(() => null));
  return newest && newest.time - cursor.time <= BigInt(OLDEST_COPY) ? cursor.hash : null;
}

const UNREAD = 'It can’t trade any more. Whether it traded before you stopped it is still being looked up.';
const NOT_FINAL = 'If the network takes that back, the order can trade again.';
/** What to say of an order that is over as far as we see, while the network can still take that back. */
const endsSoon = (state: OrderState): string | null =>
  state === 'filled'
    ? `It traded, but not in a final block yet. ${NOT_FINAL}`
    : state === 'cancelled'
      ? `You cancelled it on the chain, but not in a final block yet. ${NOT_FINAL}`
      : null;

const OPEN: readonly OrderState[] = ['stored', 'open', 'cancelling'];
/**
 * Whether an order traded, was made impossible or ran out is what the chain says. The stored word is what we did about it, and loses
 * when the two disagree: the chain can take blocks back, and then an order that had run out is open again.
 * `now`: the moment at which its time is held against what the wallet needs, and `at` the block of that. Without them it is the last one that was counted.
 * `read`: what happened between our copy and that block.
 */
export async function orderViews(
  app: App,
  by: { uid: string } | { wallet: Address; now: bigint; at?: Hex | undefined; read: Read | null },
): Promise<OrderView[]> {
  const now = 'now' in by ? app.sql`${by.now}::bigint` : app.sql`COALESCE((SELECT max(block_time) FROM scan_cursor), 0)`;
  // From one moment: were a trade written down between the two, the contract would be asked at its block about a row that doesn't have it yet.
  const { rows, cursor } = await atOneMoment(app.sql, async (tx) => ({
    rows: await tx<
      (Partial<FillRow> & {
        uid: Hex;
        wallet: Address;
        kind: 'swap' | 'limit';
        sell_token: Address;
        buy_token: Address;
        sell_units: string;
        buy_units: string;
        valid_to: bigint;
        state: OrderState;
        note: string | null;
        created_at: Date;
        gone_block: bigint | null;
        over: boolean;
        untraded: boolean;
      })[]
    >`
    SELECT o.uid, o.wallet, o.kind, o.sell_token, o.buy_token, o.sell_units::text AS sell_units, o.buy_units::text AS buy_units, o.valid_to,
           o.state, o.note, o.created_at, f.sold::text AS sold, f.bought::text AS bought, f.block_number AS fill_block, f.tx_hash AS fill_tx,
           i.block_number AS gone_block, o.valid_to < ${now} AS over, o.untraded
    FROM signed_orders o LEFT JOIN fills f ON f.uid = o.uid LEFT JOIN invalidated i ON i.uid = o.uid
    WHERE ${'uid' in by ? tx`o.uid = ${by.uid}` : tx`o.wallet = ${by.wallet}`}
    -- What can still trade comes first: it must never be hidden by a hundred newer ones.
    ORDER BY f.uid IS NULL AND i.uid IS NULL AND o.valid_to >= ${now} DESC, o.created_at DESC
    LIMIT ${'uid' in by ? 1 : tx`100 + (SELECT count(*) FROM signed_orders WHERE wallet = ${by.wallet} AND valid_to >= ${now})`}`,
    cursor: await readCursor(tx),
  }));
  const final = cursor?.final ?? 0n;
  const asks = askedAgain(
    app,
    // Whatever we did about it: also one that was called back or turned down, or that ran out, may have traded in its last seconds.
    rows.filter((r) => !r.fill_tx && r.gone_block === null && !r.untraded).map((r) => r.uid),
    { cursor, at: 'at' in by ? by.at : undefined },
  );
  // Whoever asks for all of it at one block waits for that themselves. Anyone else gets each order as we last read it when the network is slow.
  const says = 'at' in by && by.at !== undefined ? await asks : ((await within(app.settings.answersWithinMs / 3, asks)) ?? NOT_ASKED);
  return rows.map((row) => {
    const sell = token(row.sell_token);
    const buy = token(row.buy_token);
    const traded = filledRow(row);
    const asked = says.get(row.uid);
    const said = asked && whatBecame(row.uid, asked, 'read' in by ? by.read : null);
    // That its time is over ends it only once the contract has said that it didn't trade. While nobody can be asked, it may have.
    const untraded = row.over && (row.untraded || said === 'nothing');
    const ranOut = untraded && OPEN.includes(row.state);
    const stored = ranOut ? 'expired' : row.state === 'expired' && !row.over ? 'open' : row.state;
    const isUnread = row.gone_block === null && said === 'unread';
    const gone = row.gone_block !== null || said === 'cancelled' || isUnread;
    const state: OrderState = traded || said === 'traded' ? 'filled' : gone ? 'cancelled' : stored;
    const fill = traded ? fillView(traded, { sell, buy, final }) : null;
    // CoW dropping or refusing it is nobody's last word: its signature is out. Its time being over is, once a final block says so.
    const settled =
      state === 'filled'
        ? fill?.settled === true
        : !isUnread &&
          (state === 'cancelled' || state === 'expired' || state === 'refused') &&
          ((row.gone_block !== null && row.gone_block <= final) || ((untraded || gone) && row.valid_to < (cursor?.finalTime ?? 0n)));
    const ends = (state === 'filled' && traded) || (state === 'cancelled' && gone) ? endsSoon(state) : null;
    return {
      uid: row.uid,
      kind: row.kind,
      wallet: getAddress(row.wallet),
      sellToken: sell.address,
      buyToken: buy.address,
      sellAmount: wire(sell, BigInt(row.sell_units)),
      atLeast: wire(buy, BigInt(row.buy_units)),
      validTo: Number(row.valid_to),
      state,
      note:
        state === 'filled' && !traded
          ? 'It traded. We are looking up the amounts.'
          : isUnread
            ? UNREAD
            : ends !== null && !settled
              ? ends
              : state === row.state
                ? row.note
                : null,
      fill,
      // Whoever has it already is not asked, neither while CoW is being told nor after that, nor when CoW itself didn't want it.
      mayStillTrade: (state === 'cancelling' || state === 'cancelled' || state === 'refused') && !gone && !untraded,
      settled,
      createdAt: row.created_at.toISOString(),
    };
  });
}

export const isOver = (p: Pick<PartView, 'state'>): boolean => p.state === 'filled' || p.state === 'missed' || p.state === 'cancelled';

export interface Plan {
  readonly id: Hex;
  /** The schedule that fetches its money, or null if it never had one. */
  readonly schedule: Hex | null;
  readonly account: Address;
  readonly wallet: Address;
  readonly params: PlanParams;
  readonly terms: Terms;
  readonly sell: Token;
  readonly buy: Token;
  readonly perPart: bigint;
  readonly parts: readonly PartView[];
  /** The account still agrees to it and it is not over: whatever money lies in the account, it can trade. */
  readonly canTrade: boolean;
  /** The account still agrees to it, whether it can trade or not. As long as it does, CoW may still fetch money for it. */
  readonly agreed: boolean;
  /** All of it traded or is over, but a trade is not in a final block. If the network takes it back, the order can trade again. */
  readonly settling: boolean;
  /** It is over or stopped for good: a final block says so, and nothing wakes it. */
  readonly settled: boolean;
  /** Money in the account is still its own: it can trade, or it could again if the network took back its trade or its cancelling. */
  readonly holds: boolean;
  /** That money: of each part that was fetched for and can still trade, and of each that could again. */
  readonly held: bigint;
  /** The time of a part is over, and whether it traded could not be asked. */
  readonly unsure: boolean;
  /** CoW still fetches money for it from the wallet. */
  readonly fetches: boolean;
  /** The order account lets CoW take a part of it. Without that it cannot trade, whatever else is right. */
  readonly canSpend: boolean;
  /** The block that holds its beginning. */
  readonly block: bigint;
  readonly tx: Hex;
  readonly document: string | null;
}

const windows = (terms: Terms): { from: number; to: number }[] =>
  terms.kind === 'stop'
    ? [{ from: 0, to: terms.validTo }]
    : Array.from({ length: terms.parts }, (_, i) => ({
        from: terms.firstAt + i * terms.every,
        to: terms.firstAt + i * terms.every + terms.openFor - 1,
      }));

/** Every order that is not over counts, however old. Of the others the newest are shown. */
export const MOST_RUNNING = 500;
const MOST_OVER = 50;
/** So many parts that were offered or paid for, and have no trade, are looked up on the chain, the newest ones. */
const ASKED_AGAIN = 5;

/** Orders from elsewhere that are asked after, and those that are shown. An account with more is said to have more. */
const MOST_ELSEWHERE = 200;
const SHOWN_ELSEWHERE = 40;

interface PlanRow {
  readonly plan: Hex;
  readonly schedule: Hex | null;
  readonly handler: Address;
  readonly salt: Hex;
  readonly static_input: Hex;
  readonly tx_hash: Hex;
  readonly block_number: bigint;
  /** Its schedule was ended, as far as we have read. */
  readonly revoked: boolean | null;
  /** A final block has proven that it is over for good, and it was not made again since. */
  readonly ended: boolean;
}

/** The block at which the chain is asked. `stored`: it is not asked at all, and only what we had read counts. */
export type At = Hex | 'stored';
const NO_LIMIT = 2n ** 256n - 1n;

/** Everything that may trade from one order account. */
export interface AccountOrders {
  /** Repeated and stop orders as this desk makes them. */
  readonly plans: readonly Plan[];
  /** What else the account agreed to, and still does. It may trade, and it may be over: only whoever made it knows. */
  readonly others: readonly Other[];
  /** There are more running orders than we look at. */
  readonly more: boolean;
}
/** An order that this desk could not have made. */
export interface Other {
  readonly id: Hex;
  /** Null for many orders that were agreed to with one number. */
  readonly params: Pick<PlanParams, 'handler' | 'salt'> | null;
  readonly tx: Hex | null;
}

/**
 * `block`: the one at which the chain is asked. We count on meanwhile, and an order that came after that block is not known to the contract
 * there. It would look as if it had been stopped, so it is left for the next look.
 */
export async function ordersOf(
  app: App,
  {
    wallet,
    account,
    block,
    at,
    read: newer = null,
  }: { wallet: Address; account: Address; block: Pick<Block, 'number' | 'time'>; at: At; read?: Read | null },
): Promise<AccountOrders> {
  const now = block.time;
  const select = (over: boolean, limit: number) => app.sql<PlanRow[]>`
    SELECT p.plan, p.handler, p.salt, p.static_input, p.tx_hash, p.block_number,
           COALESCE(p.over_at >= GREATEST(p.block_number, p.made_again), false) AS ended,
           (SELECT s.schedule FROM schedules s WHERE s.account = p.account AND s.plan = p.plan AND s.wallet = ${wallet} ORDER BY s.epoch DESC LIMIT 1) AS schedule,
           (SELECT s.revoked_block IS NOT NULL FROM schedules s WHERE s.account = p.account AND s.plan = p.plan AND s.wallet = ${wallet} ORDER BY s.epoch DESC LIMIT 1) AS revoked
    FROM plans p WHERE p.account = ${account} AND p.block_number <= ${block.number} AND ${over ? app.sql`p.ends_at < ${now}` : app.sql`p.ends_at >= ${now}`}
    ORDER BY p.block_number DESC LIMIT ${limit}`;
  const [running, over, cursor] = await Promise.all([select(false, MOST_RUNNING + 1), select(true, MOST_OVER), readCursor(app.sql)]);
  const spendable = new Map<string, bigint>(
    await Promise.all(
      TOKENS.map(async (t): Promise<[string, bigint]> => [
        t.address,
        at === 'stored' ? NO_LIMIT : await app.chain.allowance(t.address, { owner: account, spender: COW.vaultRelayer.address }, at),
      ]),
    ),
  );
  const final = cursor && (await hashesOf(app.sql, [cursor.final])).get(cursor.final);
  const reads = planReads(app.sql, account);
  const rows = [...running, ...over];
  const read: { plan?: Plan; other?: Other; proven?: Hex }[] = [];
  // A few at a time and in their order: each of them asks the node as well.
  for (let i = 0; i < rows.length; i += PLANS_AT_ONCE)
    read.push(
      ...(await Promise.all(
        rows.slice(i, i + PLANS_AT_ONCE).map(async (row) => {
          const plan = await readPlan(app, { reads, wallet, account, row, now, cursor, final: final ?? null, spendable, at, read: newer });
          // Nothing is left out in silence: what cannot be read or written down is shown as an order from elsewhere.
          if (plan !== null && planSchema.safeParse(planView(plan, null)).success)
            return plan.settled && !row.ended ? { plan, proven: row.plan } : { plan };
          const agreed = at === 'stored' || (await app.chain.planAgreed(account, row.plan, at));
          return agreed ? { other: { id: row.plan, params: row, tx: row.tx_hash } } : {};
        }),
      )),
    );
  // Written down, so that whoever was told so isn't told otherwise when no node can be asked.
  const proven = read.flatMap((r) => r.proven ?? []);
  if (proven.length > 0 && cursor !== null)
    await app.sql`UPDATE plans SET over_at = GREATEST(over_at, ${cursor.final}) WHERE account = ${account} AND plan = ANY(${proven})`;
  const plans = read.flatMap((r) => r.plan ?? []);
  const others = read.flatMap((r) => r.other ?? []);
  const elsewhere = await madeElsewhere(app, account, at);
  return { plans, others: [...others, ...elsewhere.orders], more: running.length > MOST_RUNNING || elsewhere.more };
}

/** Orders that this desk could not have made. The contract says which of them the account still agrees to. */
async function madeElsewhere(app: App, account: Address, at: At): Promise<{ orders: Other[]; more: boolean }> {
  const root = at === 'stored' ? null : await app.chain.root(account, at);
  const rows = await app.sql<{ plan: Hex; handler: Address; salt: Hex; tx_hash: Hex }[]>`
    SELECT plan, handler, salt, tx_hash FROM elsewhere WHERE account = ${account} ORDER BY block_number DESC LIMIT ${MOST_ELSEWHERE + 1}`;
  const agreed = await Promise.all(rows.map((row) => at === 'stored' || app.chain.planAgreed(account, row.plan, at)));
  const orders = rows
    .filter((_, i) => agreed[i])
    .map((row): Other => ({ id: row.plan, params: { handler: row.handler, salt: row.salt }, tx: row.tx_hash }));
  return { orders: [...(root === null ? [] : [{ id: root, params: null, tx: null }]), ...orders], more: rows.length > MOST_ELSEWHERE };
}

/** What the page shows of them, and what there is besides. */
export const othersShown = (orders: AccountOrders): readonly Other[] => orders.others.slice(0, SHOWN_ELSEWHERE);

const PLANS_AT_ONCE = 25;
type Digest = { digest: Hex; paid_at: bigint | null; valid_to: bigint | null } & Partial<FillRow>;
/** What our tables have of the plans of one account. Plans that are read at the same time ask for it together. */
function planReads(sql: App['sql'], account: Address) {
  return {
    digests: together(async (all: readonly { plan: Hex; stop: Hex | null; validTo: number | null }[]) => {
      const rows = await sql<(Digest & { n: number })[]>`
        WITH asked AS (SELECT * FROM unnest(${all.map((a) => a.plan)}::text[], ${all.map((a) => a.stop)}::text[], ${all.map((a) => a.validTo)}::bigint[]) WITH ORDINALITY AS a(plan, stop, stop_to, n)),
        digests AS (
          SELECT a.n, o.digest, NULL::bigint AS paid_at, o.valid_to FROM asked a JOIN offers o ON o.account = ${account} AND o.plan = a.plan
          UNION ALL
          SELECT a.n, g.digest, g.block_time AS paid_at, NULL::bigint AS valid_to FROM asked a
          JOIN schedules s ON s.account = ${account} AND s.plan = a.plan JOIN fundings g ON g.schedule = s.schedule
          UNION ALL
          SELECT a.n, a.stop, NULL::bigint, a.stop_to FROM asked a WHERE a.stop IS NOT NULL
        )
        SELECT d.n::int AS n, d.digest, max(d.paid_at) AS paid_at, max(d.valid_to) AS valid_to, max(f.sold)::text AS sold, max(f.bought)::text AS bought,
               max(f.block_number) AS fill_block, max(f.tx_hash) AS fill_tx
        FROM digests d LEFT JOIN fills f ON f.digest = d.digest AND f.owner = ${account} GROUP BY d.n, d.digest`;
      const found = all.map((): Digest[] => []);
      for (const { n, ...row } of rows) must(found[n - 1], 'the order a trade was asked for').push(row);
      return found;
    }),
    document: together(async (hashes: readonly Hex[]) => {
      const rows = await sql<{ hash: Hex; document: string }[]>`SELECT hash, document FROM app_data WHERE hash = ANY(${[...hashes]})`;
      const byHash = new Map(rows.map((r) => [r.hash, r.document]));
      return hashes.map((hash) => byHash.get(hash) ?? null);
    }),
  };
}

async function readPlan(
  app: App,
  {
    reads,
    wallet,
    account,
    row,
    now,
    cursor,
    final,
    spendable,
    at,
    read,
  }: {
    reads: ReturnType<typeof planReads>;
    wallet: Address;
    account: Address;
    row: PlanRow;
    now: bigint;
    cursor: Cursor | null;
    /** The newest final block of our copy. */
    final: Hex | null;
    spendable: ReadonlyMap<string, bigint>;
    at: At;
    /** What happened between our copy and that block, where it was read. */
    read: Read | null;
  },
): Promise<Plan | null> {
  const params: PlanParams = { handler: row.handler, salt: row.salt, staticInput: row.static_input };
  const terms = readTerms(params, app.settings.repeatOrders);
  const sell = terms && tokenAt(terms.sellToken);
  const buy = terms && tokenAt(terms.buyToken);
  if (terms === null || !sell || !buy || terms.receiver.toLowerCase() !== wallet) return null;

  // An order at CoW is known by the hash of its content. Which of ours it belongs to was written down when it was offered or paid for.
  // A stop gives the same order from the first second to the last, so its hash is known without that.
  const stop = terms.kind === 'stop' ? digestInUid(orderUid(orderOfStop(terms), account)) : null;
  const known = await reads.digests({ plan: row.plan, stop, validTo: terms.kind === 'stop' ? terms.validTo : null });
  const counted = Number(cursor?.time ?? 0n);
  const perPart = terms.kind === 'stop' ? terms.sellAmount : terms.sellPerPart;
  const parts = windows(terms).map(({ from, to }, i): PartView & { digests: Hex[] } => {
    const mine = known.filter((k) =>
      k.valid_to !== null ? Number(k.valid_to) === to : Number(k.paid_at) >= from && Number(k.paid_at) <= to,
    );
    const fill = mine.map(filledRow).find((row) => row !== null);
    const state = fill ? 'filled' : Number(now) < from ? 'upcoming' : counted <= to ? 'open' : 'missed';
    return {
      number: i + 1,
      from,
      to,
      state,
      funded: mine.some((k) => k.paid_at !== null),
      fill: fill ? fillView(fill, { sell, buy, final: cursor?.final ?? 0n }) : null,
      digests: mine.map((k) => k.digest),
    };
  });
  // It was offered or paid for and we saw no trade: the contract knows. Whoever read "missed" here might sell a second time.
  const unsure = parts.filter((p) => p.digests.length > 0 && p.fill === null).slice(-ASKED_AGAIN);
  // Cancelled at a block that the network can still replace.
  let undone = false;
  // Its time is over, we saw no trade, and nobody can be asked now.
  const unasked = at === 'stored' ? unsure.filter((p) => p.state === 'missed') : [];
  for (const part of unasked) part.state = 'open';
  // A part gets its price just before it begins. When the network replaces blocks from before that, the part can have a second order, and
  // cancelling the first one doesn't stop that.
  const givesAnother = async (part: { to: number; digests: readonly Hex[] }, block: Exclude<At, 'stored'>): Promise<boolean> => {
    if (terms.kind === 'stop' || Number(now) > part.to) return false;
    const given = await app.chain.ask(account, params, block);
    const order = given.at === 'order' ? onTheWire(given.order) : null;
    return order !== null && !part.digests.includes(digestInUid(orderUid(order, account)));
  };
  if (at !== 'stored')
    await Promise.all(
      unsure.map(async (part) => {
        const says = await Promise.all(
          part.digests.map(async (digest) => {
            const uid = uidOf(digest, account, part.to);
            const { at: what } = await app.chain.filled(uid, at);
            if (whatBecame(uid, what, read) === 'traded') return 'traded';
            if (what !== 'cancelled') return what;
            // Its owner made it impossible on the chain. We saw no trade of it, and there can be none any more.
            const forGood =
              final !== null &&
              (await app.chain.filled(uid, final).then(
                (f) => f.at !== 'nothing',
                () => false,
              ));
            if (!forGood) undone = true;
            return what;
          }),
        );
        if (says.includes('traded')) part.state = 'filled';
        else if (says.every((what) => what === 'cancelled') && !(await givesAnother(part, at))) part.state = 'cancelled';
      }),
    );
  const over = parts.every(isOver);
  const settling = over && parts.some((p) => p.state === 'filled' && p.fill?.settled !== true);
  const agreed =
    (!over || settling || parts.some((p) => p.state === 'cancelled')) &&
    (at === 'stored' ? row.revoked !== true && !row.ended : await app.chain.planAgreed(account, row.plan, at));
  const canTrade = !over && agreed;
  const fetches = canTrade && row.schedule !== null && (at === 'stored' || (await app.chain.schedule(row.schedule, at)).wallet === wallet);
  const canSpend = (spendable.get(sell.address) ?? 0n) >= perPart;
  const document = await reads.document(terms.appData);
  // Each part that ended did so in a final block, or the account doesn't agree to the order there any more. A stop is one and the same order from its
  // first second to its last. A part of a repeated order is only once the final block has its price.
  const finalTime = Number(cursor?.finalTime ?? 0n);
  const cancelledForGood = async (part: PartView & { digests: Hex[] }): Promise<boolean> => {
    if (part.to < finalTime) return true;
    if (undone || final === null) return false;
    return terms.kind === 'stop' || (part.from <= finalTime && !(await givesAnother(part, final).catch(() => true)));
  };
  const overForGood = async (): Promise<boolean> => {
    const each = parts.map((p) =>
      p.state === 'cancelled'
        ? cancelledForGood(p)
        : (p.state === 'filled' && p.fill?.settled === true) || (p.state === 'missed' && p.to < finalTime),
    );
    return (await Promise.all(each)).every(Boolean);
  };
  const stoppedForGood = async (): Promise<boolean> =>
    at !== 'stored' &&
    !agreed &&
    final !== null &&
    parts.every((p) => p.state !== 'filled' || p.fill?.settled === true) &&
    !(await app.chain.planAgreed(account, row.plan, final).catch(() => true));
  const holds = agreed && ((canTrade && canSpend) || settling || undone);
  const keeps = (p: PartView): boolean =>
    p.state === 'open' ? p.funded : p.state === 'filled' ? p.fill?.settled !== true : p.state === 'cancelled' && undone;
  const settled =
    !canTrade && !settling && row.block_number <= (cursor?.final ?? 0n) && ((await overForGood()) || (await stoppedForGood()));
  return {
    id: row.plan,
    schedule: row.schedule,
    wallet,
    account,
    params,
    terms,
    sell,
    buy,
    perPart,
    parts: parts.map(({ digests: _digests, ...part }) => part),
    canTrade,
    agreed,
    settling,
    settled,
    holds,
    held: holds ? perPart * BigInt(parts.filter(keeps).length) : 0n,
    unsure: unasked.length > 0,
    fetches,
    canSpend,
    block: row.block_number,
    tx: row.tx_hash,
    document,
  };
}

/** Schedules of this wallet for orders we don't read: we know nothing about what they will need. */
export async function fetchesElsewhere(app: App, wallet: Address, account: Address): Promise<boolean> {
  const [row] = await app.sql`
    SELECT 1 FROM schedules s WHERE s.wallet = ${wallet} AND s.revoked_block IS NULL
      AND NOT EXISTS (SELECT 1 FROM plans p WHERE p.account = s.account AND p.plan = s.plan AND s.account = ${account}) LIMIT 1`;
  return row !== undefined;
}

/** Trades out of the account that belong to no order we know. Said as they are, never guessed. */
export async function unmatchedTrades(app: App, account: Address): Promise<{ sold: string; symbol: string; tx: Hex }[]> {
  const rows = await app.sql<{ sold: string; sell_token: Address; tx_hash: Hex }[]>`
    SELECT f.sold::text AS sold, f.sell_token, f.tx_hash FROM fills f
    WHERE f.owner = ${account} AND NOT EXISTS (SELECT 1 FROM offers o WHERE o.digest = f.digest AND o.account = f.owner)
      AND NOT EXISTS (SELECT 1 FROM fundings g JOIN schedules s ON s.schedule = g.schedule WHERE g.digest = f.digest AND s.account = f.owner)
    ORDER BY f.block_number DESC LIMIT 5`;
  return rows.flatMap((row) => {
    const sell = tokenAt(row.sell_token);
    return sell ? [{ sold: wire(sell, BigInt(row.sold)), symbol: sell.symbol, tx: row.tx_hash }] : [];
  });
}

/** Money that was fetched for a part that can still trade. CoW fetches it only once. */
export const committed = (plan: Plan): bigint =>
  plan.canTrade ? plan.perPart * BigInt(plan.parts.filter((p) => p.funded && p.state === 'open').length) : 0n;
export const committedIn = (plans: readonly Plan[], of: Token): bigint =>
  plans.filter((p) => p.sell === of).reduce((sum, p) => sum + committed(p), 0n);

export const heldIn = (plans: readonly Plan[], of: Token): bigint =>
  plans.filter((p) => p.sell === of).reduce((sum, p) => sum + p.held, 0n);

/** What a plan can still take out of the wallet. */
export const remaining = (plan: Plan): bigint =>
  plan.fetches && plan.canSpend
    ? plan.perPart * BigInt(plan.parts.filter((p) => !p.funded && (p.state === 'upcoming' || p.state === 'open')).length)
    : 0n;
/** What a plan can still take out of the order account: what waits there for it, and what will still be fetched. */
export const inUse = (plan: Plan): bigint => (plan.canSpend ? committed(plan) + remaining(plan) : 0n);
export const inUseBy = (plans: readonly Plan[], of: Token): bigint =>
  plans.filter((p) => p.sell === of).reduce((sum, p) => sum + inUse(p), 0n);
export const neededForPlans = (plans: readonly Plan[], of: Token): bigint =>
  plans.filter((p) => p.sell === of).reduce((sum, p) => sum + remaining(p), 0n);

function feeIn(document: string | null): number | null {
  if (document === null) return null;
  const bps = fieldOf(fieldOf(fieldOf(JSON.parse(document), 'metadata'), 'partnerFee'), 'volumeBps');
  return typeof bps === 'number' ? bps : 0;
}

/** Of an order with very many parts: the latest that began, and the next ones. */
function someOf(parts: readonly PartView[]): PartView[] {
  if (parts.length <= 50) return [...parts];
  const next = parts.findIndex((p) => p.state === 'upcoming');
  const begun = next < 0 ? parts.length : next;
  return parts.slice(Math.max(0, begun - 40), begun + 5);
}

export function planView(plan: Plan, note: string | null): PlanView {
  const { terms, parts } = plan;
  const over = parts.every(isOver);
  const shown = plan.canTrade || over ? parts : parts.filter((p) => isOver(p) || p.funded);
  return {
    id: plan.id,
    schedule: plan.schedule,
    params: { handler: getAddress(plan.params.handler), salt: plan.params.salt, staticInput: plan.params.staticInput },
    kind: terms.kind,
    wallet: getAddress(plan.wallet),
    account: getAddress(plan.account),
    sellToken: plan.sell.address,
    buyToken: plan.buy.address,
    sellPerPart: wire(plan.sell, plan.perPart),
    toleranceBps: terms.kind === 'repeat' ? terms.toleranceBps : null,
    trigger: terms.kind === 'stop' ? wire({ decimals: 18 }, terms.trigger) : null,
    atLeast: wire(plan.buy, terms.kind === 'stop' ? terms.leastAmount : terms.leastPerPart),
    endsAt: must(parts.at(-1), 'the last part').to,
    feeBps: feeIn(plan.document),
    stillTakes: wire(plan.sell, remaining(plan)),
    stillUses: wire(plan.sell, inUse(plan)),
    state: plan.canTrade
      ? 'active'
      : plan.settling
        ? 'settling'
        : over && !parts.every((p) => p.state === 'cancelled')
          ? 'finished'
          : 'stopped',
    settled: plan.settled,
    // As long as it could trade again, it can be stopped.
    canStop: plan.agreed && (plan.canTrade || plan.settling || parts.some((p) => p.state === 'cancelled')),
    partsInAll: parts.length,
    partsFilled: parts.filter((p) => p.state === 'filled').length,
    parts: someOf(shown),
    note,
    transaction: plan.tx,
  };
}
