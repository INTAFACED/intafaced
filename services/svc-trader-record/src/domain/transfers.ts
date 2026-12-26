import { abs, CENT, formatAmount, mul, ZERO, type Amount } from '../money.js';
import type { Snapshot } from '../venue/snapshot.js';
import type { Event, Transfer } from './events.js';
import {
  atTime,
  DAY,
  fail,
  isBridged,
  isTransfer,
  iso,
  nearest,
  noEvidence,
  onDay,
  pass,
  show,
  usd,
  type Finding,
  type Proofs,
  type SignedMove,
  type Staked,
  type Want,
} from './evidence.js';
import { sure } from '@intafaced/feature-kit';
import { SCALE } from '@intafaced/money-math';

const HOUR = 3_600_000;
const ONE: Amount = SCALE;
/** The venue lists a transfer over the bridge some moments after Arbitrum has it. */
const BRIDGE_MS = 15 * 60_000;
/** HYPE against USDC. */
const HYPE = '@107';

interface TransfersInput {
  readonly address: string;
  readonly events: readonly Event[];
  readonly since: readonly Event[];
  readonly now: Snapshot;
  readonly proofs: Proofs;
  readonly wants: Want[];
  /** From when on the record is judged. What was staked before that is none of its business. */
  readonly start: number;
}

/**
 * Money that came from somebody else or went to them is in their list as well, word for word: who, to whom, which coin, how much, its
 * value, its fee and when. Over the bridge Arbitrum has the transaction. Each statement counts for one entry: what two rows here share,
 * two statements have to say. So a row that is there twice, or in place of another one, shows.
 *
 * What goes into staking and comes back is in the venue's own history of staking as well. What stays with this address (between its own
 * balances) or comes from the venue itself (rewards, coins given out) nobody else lists. There the money has to add up, coin by coin, and
 * the venue's own sum of what was paid in and out.
 */
export function compareTransfers(input: TransfersInput): Finding {
  const { address, events, since, now, proofs, wants, start } = input;
  const transfers = events.filter(isTransfer);
  const sums = compareSums(input);
  if (sums.outcome !== 'passed') return sums;
  const missing = compareSigned([...transfers, ...since.filter(isTransfer)], { now: now.at, signed: proofs.signed, address });
  if (missing) return missing;
  const staked = compareStaking([...transfers, ...since.filter(isTransfer)], { now: now.at, staking: proofs.staking, start });
  if (staked) return staked;

  /** How many statements of a kind have been used. */
  const used = new Map<string, number>();
  const use = (key: string, there: number): boolean => {
    const count = used.get(key) ?? 0;
    used.set(key, count + 1);
    return count < there;
  };
  let open: Finding | null = null;
  const asked = new Set<string>();
  for (const e of transfers) {
    const [at, when] = [iso(e.t), atTime(e.t)];
    if (isBridged(e)) {
      const proof = proofs.bridge.get(e.hash);
      const amount = abs(e.external);
      const what = e.external > ZERO ? 'deposit' : 'withdrawal';
      const again: Want[] = [{ kind: 'bridge', hash: e.hash }];
      if (proof === undefined) return noEvidence(`On ${when} there is a ${what} that we could not find on Arbitrum.`);
      const same = proof.moves.filter(
        (m) => m.out === e.external < ZERO && m.who === address && m.amount === amount && (!m.out || m.nonce === e.nonce),
      );
      if (!use(`bridge ${e.hash} ${e.external} ${e.nonce}`, same.length))
        return noEvidence(`On ${when} there is a ${what} of ${show(amount)} USDC that Arbitrum does not have for this address.`, again);
      if (Math.abs(proof.t - e.t) > BRIDGE_MS) return fail(`Arbitrum has the ${what} of ${when} on ${atTime(proof.t)}.`, { at }, again);
      // External: a withdrawal costs a dollar, a deposit nothing.
      if (formatFees(e) !== (e.external < ZERO ? '1 USDC' : ''))
        return noEvidence(`On ${when} the fee of a ${what} is not the published one.`);
      continue;
    }
    if (e.venueType === 'accountActivationGas') {
      // External: the first transfer to a new account costs it one unit of its coin, at the same moment. In a coin that is no dollar it is
      // less than one, and always less than what came in.
      const opens = transfers.find((x) => x.moves.some((m) => m.amount > ZERO));
      const [paid, came] = [e.fees[0], opens?.moves[0]];
      const isFee = paid?.token === 'USDC' ? paid.amount === ONE : paid?.token === came?.token && sure(paid).amount < sure(came).amount;
      if (opens?.t !== e.t || !isFee || !use('activation', 1))
        return noEvidence(`On ${when} there is a fee for opening the account that does not belong to its first transfer.`);
      continue;
    }
    if (e.other === null) continue;
    const list = proofs.counterpart(e.other, e.hash);
    if (list === undefined) {
      const key = `${e.other} ${e.hash}`;
      if (!asked.has(key)) wants.push({ kind: 'counterpart', address: e.other, t: e.t, hash: e.hash });
      asked.add(key);
      open ??= noEvidence(`Not every transfer has been looked up on the other side yet, for example the one on ${when}.`);
      continue;
    }
    if (!use(`${e.other} ${e.hash} ${e.raw}`, list.filter((s) => s.t === e.t && s.raw === e.raw).length))
      return noEvidence(`On ${when} there is an entry (${e.note}) that the list of the other side does not have, or not like this.`, [
        { kind: 'counterpart', address: e.other, t: e.t, hash: e.hash },
      ]);
  }
  if (open) return open;
  return pass(
    `Each transfer from or to somebody else is in their list as well, each one over the bridge is on Arbitrum, and staking is as Hyperliquid's history of it says. ${sums.says}`,
  );
}

const formatFees = (e: Transfer): string => e.fees.map((fee) => `${formatAmount(fee.amount)} ${fee.token}`).join(', ');

/** Whether an entry is what the address signed. */
function isWhatWasSigned(m: SignedMove, e: Transfer, address: string): boolean {
  const [move] = e.moves;
  if (m.kind === 'withdraw') return m.amount === abs(e.external) + ONE;
  if (e.t !== m.t) return false;
  if (m.kind === 'vault') return e.place === 'vault' && e.other === m.to;
  const out = m.from === address;
  return (
    move !== undefined &&
    e.place === null &&
    move.amount < ZERO === out &&
    abs(move.amount) === m.amount &&
    move.token === m.token &&
    (m.to === null || e.other === (out ? m.to : m.from))
  );
}

/**
 * Money that goes out has been signed for. So whatever the address signed has to be in the list, and as it was signed. The list can be
 * behind by some minutes. Then we wait: what is missing now may belong to something from before the end of the record that is missing too.
 */
function compareSigned(
  transfers: readonly Transfer[],
  { now, signed, address }: { now: number; signed: Proofs['signed']; address: string },
): Finding | null {
  for (const m of [...signed.moves].sort((a, b) => a.t - b.t)) {
    // External: for what came in, the explorer names this address as the sender, and not the real one. So that says nothing.
    if (m.by !== address || (m.kind === 'send' && m.to === address && m.from === address) || m.t > now) continue;
    const listed = transfers.filter((e) => (m.kind === 'withdraw' ? e.signedAt === m.signedAt : e.hash === m.hash));
    const [at, when] = [iso(m.t), atTime(m.t)];
    if (listed.length === 0 && m.t > now - HOUR)
      return noEvidence(`The address moved money on ${when}, and Hyperliquid does not list it yet. Ask again in an hour.`);
    if (listed.length === 0) return fail(`On ${when} the address signed a transfer that Hyperliquid does not list.`, { at });
    if (!listed.some((e) => isWhatWasSigned(m, e, address)))
      return fail(`On ${when} the address signed another transfer than the one Hyperliquid lists.`, { at });
  }
  return null;
}

/** What is in the list of entries and not in the venue's history of staking, and the other way round. */
function unmatched(transfers: readonly Transfer[], staking: Proofs['staking']): { readonly listed: Transfer[]; readonly staked: Staked[] } {
  const staked = [...staking].sort((a, b) => a.t - b.t);
  const listed = transfers.filter((e) => {
    if (e.place !== 'staking') return false;
    const [move] = e.moves;
    const i = staked.findIndex((s) => s.t === e.t && s.amount === abs(sure(move).amount) && s.into === sure(move).amount < ZERO);
    if (i >= 0) staked.splice(i, 1);
    return i < 0;
  });
  return { listed, staked };
}

/**
 * The first staking that only the venue's history of it has, from before its list of entries has any. On a real account that was so for a
 * deposit of 2024. Nothing adds up from the beginning then, but it can from a later moment.
 */
export function stakedBeforeTheList(events: readonly Event[], staking: Proofs['staking']): Staked | null {
  const transfers = events.filter(isTransfer);
  const first = transfers.find((e) => e.place === 'staking')?.t ?? Infinity;
  const [s] = unmatched(transfers, staking).staked;
  return s !== undefined && s.t < first ? s : null;
}

/**
 * The venue keeps a history of staking of its own, from the first time on. What went in has the same moment and amount there. What came back
 * is there as the end of a withdrawal, at the same moment. So a way in and out again that only one of them lacks shows.
 */
function compareStaking(
  transfers: readonly Transfer[],
  { now, staking, start }: { now: number; staking: Proofs['staking']; start: number },
): Finding | null {
  const isOurs = ({ t }: { readonly t: number }): boolean => t > start && t <= now;
  const old = stakedBeforeTheList(transfers.filter(isOurs), staking.filter(isOurs));
  const { listed, staked } = unmatched(transfers.filter(isOurs), staking.filter(isOurs));
  const [e] = listed;
  if (e !== undefined)
    return noEvidence(`On ${atTime(e.t)} coins went ${e.note}, and Hyperliquid's history of staking does not have that.`, [], iso(e.t));
  const [s] = staked;
  if (s === undefined) return null;
  const [at, when] = [iso(s.t), atTime(s.t)];
  const what = `${show(s.amount)} coins went ${s.into ? 'into' : 'out of'} staking`;
  if (s.t > now - HOUR)
    return noEvidence(`By Hyperliquid's history of staking ${what} on ${when}, and its list of entries does not have it yet.`);
  if (old !== null)
    return noEvidence(
      `By Hyperliquid's history of staking ${what} on ${onDay(s.t)}, and its list of entries has no staking from that time. That is not your mistake. A record can begin after it, at a moment when nothing but USDC was held and Hyperliquid published the value of the account. There is none so far.`,
      [],
      at,
    );
  return fail(`By Hyperliquid's history of staking ${what} on ${when}. Its list of entries lacks that.`, { at });
}

/**
 * The venue publishes the account's value and its profit at about a hundred moments. One less the other is what had been paid in less paid
 * out by then, whatever was held at what price. It cuts each transfer to whole cents, and so do we. So none of them can be missing.
 */
function compareSums({ events, since, now, proofs, wants }: TransfersInput): Finding {
  // A network fee is paid in HYPE, and counted at its price of the moment. We know between which two prices that was.
  const counted: { t: number; low: Amount; high: Amount }[] = [];
  for (const t of [...events, ...since].filter(isTransfer)) {
    const fee = t.fees.reduce((sum, f) => (f.token === 'HYPE' ? sum + f.amount : sum), ZERO);
    if (fee === ZERO) {
      counted.push({ t: t.t, low: t.netPaid, high: t.netPaid });
      continue;
    }
    const price = proofs.prices(HYPE, Math.floor(t.t / DAY));
    if (price === undefined) wants.push({ kind: 'prices', coin: HYPE });
    if (!price)
      return noEvidence(
        `We do not know what HYPE cost on ${onDay(t.t)}, and a fee was paid in it.`,
        price === null ? [{ kind: 'prices', coin: HYPE }] : [],
      );
    const cut = (dollars: Amount): Amount => (dollars / CENT) * CENT;
    counted.push({ t: t.t, low: cut(t.beforeCut - mul(fee, price[1])), high: cut(t.beforeCut - mul(fee, price[0])) });
  }
  const upTo = (from: number, to: number): { low: Amount; high: Amount } => {
    const inside = counted.filter((c) => c.t > from && c.t <= to);
    return { low: inside.reduce((sum, c) => sum + c.low, ZERO), high: inside.reduce((sum, c) => sum + c.high, ZERO) };
  };
  const fits = (venue: Amount, { low, high }: { low: Amount; high: Amount }): boolean => venue >= low && venue <= high;
  const close = (t: number): boolean => counted.some((x) => Math.abs(x.t - t) < 5_000);
  if (now.netPaidIn === null || now.netPoints.length === 0) return noEvidence('Hyperliquid gives no sum of what was paid in and out.');
  for (const { from, t, net } of now.netPoints) {
    if (close(t) || (from !== null && close(from))) continue;
    const ours = upTo(from ?? 0, t);
    if (!fits(nearest(net), ours))
      return fail(
        `Up to ${atTime(t)} Hyperliquid counts ${usd(net)} paid in less paid out${from === null ? '' : ` since ${atTime(from)}`}. The transfers add up to ${usd(ours.high)}.`,
        { at: iso(t), expected: show(nearest(net)), found: show(ours.high) },
      );
  }
  const all = nearest(now.netPaidIn);
  const ours = upTo(0, now.at);
  if (!fits(all, ours))
    return fail(`Hyperliquid counts ${usd(all)} paid in less paid out. The transfers add up to ${usd(ours.high)}.`, {
      expected: show(all),
      found: show(ours.high),
    });
  return pass("Together they are Hyperliquid's own sum, now and at the earlier moments at which it published one.");
}
