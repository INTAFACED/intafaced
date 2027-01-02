// What our own wallet holds against what our books say went there. The wallet and the exchange were not lost with the machine, so their amounts
// count and our books have to match them: what lay there before, each transfer by its transaction, asset and time, what it cost, and what
// was taken back. Only reads. Whatever can't be read, or can't be told apart, is unknown, and unknown never passes.
const WAD = 18;
const EXACT = /^-?\d+(\.\d{1,18})?$/;

/** An amount as a whole number of 10^-18. Null: this is no exact amount. */
export function exact(text) {
  if (typeof text !== 'string' || !EXACT.test(text)) return null;
  const [whole, frac = ''] = text.replace('-', '').split('.');
  return (text.startsWith('-') ? -1n : 1n) * BigInt(whole + frac.padEnd(WAD, '0'));
}
const moment = (text) => {
  const at = typeof text === 'string' ? Date.parse(text) : NaN;
  return Number.isNaN(at) ? null : at;
};
const total = (all) => all.reduce((sum, one) => sum + one, 0n);
const MOVED = 'treasury.own_funds.moved';
const TAKEN_BACK = 'operator.reversal';
const COSTS = { fee: 'own-funds-cost:venue-withdrawal-fee:', networkFee: 'own-funds-cost:network-fee:' };

/**
 * `start`   what the wallet held before our first transfer: `{ at, balances, seen }`, `seen` being the arrivals already in it
 * `wallet`  `{ address, balances, arrivals, departures }`, as the wallet's own side says it
 * `venue`   `{ builder, earned, claims, balances, withdrawals }`, as the exchange says it
 * `books`   `{ place, entries, balances }` from `readBooks`
 * Answers `{ state: 'agree' | 'differ' | 'unknown', why, assets }`; `assets` only where everything could be read.
 */
export function compareFeeWallet({ start, wallet, venue, books }) {
  const unknown = [];
  const differ = [];
  const money = (text, what) => exact(text) ?? (unknown.push(`${what} is no exact amount`), 0n);
  const time = (text, what) => moment(text) ?? (unknown.push(`${what} has no time`), 0);
  const list = (value, what) => (Array.isArray(value) ? value : (unknown.push(`${what} could not be read`), []));
  const assetOf = (one, what) => one.asset || (unknown.push(`${what} names no asset`), '');
  const held = (value, what) => {
    const all = new Map();
    for (const one of list(value, what)) {
      if (all.has(one.asset)) unknown.push(`${what} names ${one.asset} twice`);
      all.set(assetOf(one, what), money(one.total, `${what} in ${one.asset}`));
    }
    return all;
  };

  const before = held(start?.balances, 'what the wallet held before');
  const since = time(start?.at, 'what the wallet held before');
  const now = held(wallet?.balances, 'what the wallet holds');
  const lying = held(venue?.balances, 'what lies at the exchange');
  const kept = held(books?.balances, "our books' balance of the wallet");
  const seen = new Set(list(start?.seen, 'what had arrived before'));
  const address = String(wallet?.address ?? '').toLowerCase();
  if (!address) unknown.push('the wallet has no address');

  // One line for each transaction and asset, filled from each side by itself.
  const lines = new Map();
  const line = (tx, asset) => {
    const key = `${tx} ${asset}`;
    if (!lines.has(key)) lines.set(key, { tx, asset, sent: null, got: null, booked: 0n, costs: { fee: 0n, networkFee: 0n }, posts: [] });
    return lines.get(key);
  };

  const inside = new Map();
  for (const one of list(wallet?.arrivals, "the wallet's arrivals")) {
    if (seen.has(one.arrivalId)) continue;
    const what = `the arrival ${one.arrivalId}`;
    const [asset, amount, at] = [assetOf(one, what), money(one.amount, what), time(one.arrivedAt, what)];
    if (at < since) unknown.push(`${what} is older than the count of what lay there before, which doesn't name it`);
    // Two sums under one transaction can't be told apart.
    if (inside.has(one.arrivalId)) unknown.push(`${what} is there more than once`);
    inside.set(one.arrivalId, asset);
    line(one.arrivalId, asset).got = { amount, at };
  }
  const gone = new Map();
  for (const one of list(wallet?.departures, 'what left the wallet')) {
    const what = `what left the wallet as ${one.departureId}`;
    const asset = assetOf(one, what);
    gone.set(asset, (gone.get(asset) ?? 0n) + money(one.amount, what) + money(one.accountFee ?? '0', what));
  }

  const left = new Map();
  const nonces = new Set();
  for (const one of list(venue?.withdrawals, 'the transfers at the exchange')) {
    const what = `the transfer ${one?.nonce}`;
    if (!one?.nonce || !['done', 'pending', 'failed'].includes(one.status)) {
      unknown.push(`${what} can't be read at the exchange`);
      continue;
    }
    if (nonces.has(one.nonce)) unknown.push(`${what} is at the exchange more than once`);
    nonces.add(one.nonce);
    if (one.status === 'failed') continue;
    const asset = assetOf(one, what);
    if (!one.fee?.known || !one.networkFee?.known) {
      unknown.push(`what ${what} cost is not known`);
      continue;
    }
    const [amount, fee, networkFee] = [one.amount, one.fee.value, one.networkFee.value].map((text) => money(text, what));
    left.set(asset, (left.get(asset) ?? 0n) + amount + fee);
    if (one.status === 'pending') continue;
    if (!one.txHash) unknown.push(`${what} names no transaction`);
    if (!one.destination) unknown.push(`where ${what} went is not known`);
    else if (one.destination.toLowerCase() !== address) differ.push(`${what} went to another address than our wallet`);
    const at = time(one.requestedAt, what);
    const into = line(one.txHash, asset);
    if (into.sent) unknown.push(`${one.txHash} holds more than one transfer`);
    into.sent = { amount: amount - networkFee, fee, networkFee, at };
  }

  const place = books?.place;
  if (!place) unknown.push('our books name no wallet');
  const entries = list(books?.entries, 'our books');
  const moves = new Map(entries.filter((one) => one.reason === MOVED).map((one) => [one.id, one]));
  // A reversal made by mistake is taken back by another one, so what an entry is about can lie several steps back. They come in the order they were booked.
  for (const one of entries) if (one.reason === TAKEN_BACK && moves.has(one.reverses)) moves.set(one.id, moves.get(one.reverses));
  const booked = new Map();
  for (const one of entries) {
    const what = `the entry ${one.id}`;
    const [asset, size, at] = [assetOf(one, what), money(one.amount, what), time(one.at, what)];
    if (one.direction !== 'credit' && one.direction !== 'debit') unknown.push(`${what} has no direction`);
    // What we hold somewhere is a credit there, and so is what a transfer cost us.
    const amount = one.direction === 'credit' ? size : -size;
    const isPlace = one.owner === place;
    if (isPlace) booked.set(asset, (booked.get(asset) ?? 0n) + amount);
    const move = one.reason === MOVED ? one : one.reason === TAKEN_BACK ? moves.get(one.reverses) : null;
    if (!move?.reference) {
      unknown.push(`${what} on our wallet names no transfer`);
      continue;
    }
    if (at < moment(move.at)) differ.push(`${what} takes back what was booked later`);
    const cost = Object.keys(COSTS).find((kind) => one.owner.startsWith(COSTS[kind]));
    if (!isPlace && !cost) continue;
    const into = line(move.reference, asset);
    if (isPlace) into.booked += amount;
    else into.costs[cost] += amount;
    if (one.reason === MOVED) into.posts.push(at);
  }

  for (const { tx, asset, sent, got, booked: ours, costs, posts } of lines.values()) {
    const what = `${tx} in ${asset}`;
    if (!sent && got) unknown.push(`${what} reached the wallet and the exchange did not send it`);
    if (sent && !got) differ.push(`${what}: the exchange sent ${sent.amount}, the wallet never got it`);
    if (sent && got && sent.amount !== got.amount) differ.push(`${what}: the exchange sent ${sent.amount}, the wallet got ${got.amount}`);
    const should = got?.amount ?? 0n;
    if (ours !== should) differ.push(`${what}: the wallet got ${should}, our books say ${ours}`);
    for (const kind of Object.keys(COSTS))
      if (costs[kind] !== (sent?.[kind] ?? 0n)) differ.push(`${what}: its ${kind} was ${sent?.[kind] ?? 0n}, our books say ${costs[kind]}`);
    if (sent && got && got.at < sent.at) differ.push(`${what} arrived before it was sent`);
    if (got && posts.some((at) => at < got.at)) differ.push(`${what} was booked before it arrived`);
  }

  const builder = String(venue?.builder ?? '').toLowerCase();
  const [earned, claimed] = [new Map(), new Map()];
  for (const one of list(venue?.earned, 'what we earned at the exchange')) earned.set(assetOf(one, 'a fee'), money(one.earned, 'our fee'));
  for (const one of list(venue?.claims, 'our claims at the exchange')) {
    if (!builder || String(one.builder).toLowerCase() !== builder) unknown.push(`the claim ${one.claimId} is not under our address`);
    const asset = assetOf(one, 'a claim');
    claimed.set(asset, (claimed.get(asset) ?? 0n) + money(one.amount, `the claim ${one.claimId}`));
  }

  const assets = {};
  for (const asset of new Set([before, now, lying, kept, gone, left, booked, earned, claimed].flatMap((all) => [...all.keys()]))) {
    const of = (all) => all.get(asset) ?? 0n;
    const mine = [...lines.values()].filter((one) => one.asset === asset);
    const arrived = total(mine.map((one) => one.got?.amount ?? 0n));
    const costs = total(mine.flatMap((one) => (one.sent ? [one.sent.fee, one.sent.networkFee] : [])));
    // The exchange pays our fee and a reward in one sum. What is more than our fee is something else, and nobody can say how much of it went on.
    if (of(claimed) > of(earned)) unknown.push(`${asset}: more was claimed than our fee, so the claim is mixed with something else`);
    if (of(claimed) - of(lying) !== of(left))
      differ.push(`${asset}: ${of(claimed)} was claimed, ${of(lying)} still lies there, and ${of(left)} left the exchange`);
    if (of(before) + arrived - of(gone) !== of(now))
      differ.push(`${asset}: the wallet holds ${of(now)}; it began with ${of(before)}, got ${arrived} and sent ${of(gone)}`);
    if (of(before) + of(booked) !== of(now))
      differ.push(`${asset}: the wallet holds ${of(now)}; it began with ${of(before)} and our books say ${of(booked)} came`);
    if (-of(kept) !== of(booked)) differ.push(`${asset}: our entries add up to ${of(booked)} and our balance says ${-of(kept)}`);
    assets[asset] = {
      before: of(before),
      earned: of(earned),
      claimed: of(claimed),
      lying: of(lying),
      costs,
      arrived,
      booked: of(booked),
      holds: of(now),
    };
  }
  if (unknown.length) return { state: 'unknown', why: unknown, assets: null };
  return { state: differ.length ? 'differ' : 'agree', why: differ, assets };
}

/**
 * Our books on that wallet, all at one moment. `planted`: SQL that runs first and is rolled back with the rest, so a mistake can be put into the
 * real entries and none of it stays.
 */
export function readBooks(sql, walletId, planted = '') {
  const place = `treasury-wallet:${walletId}`;
  if (!/^[a-z0-9:_-]+$/.test(place)) throw new Error(`${place} is no name of a wallet`);
  const rows = sql(`BEGIN ISOLATION LEVEL REPEATABLE READ;
${planted}
WITH RECURSIVE ours AS (
  SELECT t.id FROM ledger.ledger_tx t WHERE t.reason = '${MOVED}'
  UNION SELECT e.tx_id FROM ledger.ledger_entries e JOIN ledger.accounts a ON a.id = e.account_id WHERE a.owner_id = '${place}'
), all_of_it AS (
  SELECT id FROM ours UNION SELECT r.id FROM ledger.ledger_tx r JOIN all_of_it o ON r.reason = '${TAKEN_BACK}' AND r.meta->>'reverses' = o.id::text
)
SELECT 'entry', t.id, t.reason, t.meta->>'reference', t.meta->>'reverses', to_char(t.posted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
       a.owner_id, e.asset_id, e.direction, e.amount
  FROM all_of_it JOIN ledger.ledger_tx t USING (id) JOIN ledger.ledger_entries e ON e.tx_id = t.id JOIN ledger.accounts a ON a.id = e.account_id
 ORDER BY t.seq, e.id;
SELECT 'balance', asset_id, balance FROM ledger.accounts WHERE owner_id = '${place}' ORDER BY asset_id;
ROLLBACK;`);
  const entries = rows
    .filter(([kind]) => kind === 'entry')
    .map(([, id, reason, reference, reverses, at, owner, asset, direction, amount]) => {
      return { id, reason, reference, reverses, at, owner, asset, direction, amount };
    });
  const balances = rows.filter(([kind]) => kind === 'balance').map(([, asset, balance]) => ({ asset, total: balance }));
  return { place, entries, balances };
}

/** SQL for `readBooks`: the last amount booked into that wallet is more by the smallest unit there is. */
export const oneUnitMore = (walletId) => `SET LOCAL session_replication_role = replica;
UPDATE ledger.ledger_entries SET amount = amount + 0.000000000000000001 WHERE id = (
  SELECT max(e.id) FROM ledger.ledger_entries e JOIN ledger.accounts a ON a.id = e.account_id WHERE a.owner_id = 'treasury-wallet:${walletId}');`;

/** 10^-18 as people read it, every digit kept. */
export function plain(amount) {
  const digits = String(amount < 0n ? -amount : amount).padStart(WAD + 1, '0');
  const frac = digits.slice(-WAD).replace(/0+$/, '');
  return `${amount < 0n ? '-' : ''}${digits.slice(0, -WAD)}${frac ? `.${frac}` : ''}`;
}
