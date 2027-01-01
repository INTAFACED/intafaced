// Two sums the app works out itself, held to what the exchange says: what an account has set aside, and what it was worth on a day that is over.
// Each says what the app shows, what the exchange says, and null where one of them doesn't say it. Nothing here is a rule of the app.
import { coinName } from '@intafaced/contracts/coin-name';
import { encodeVenueWire } from '@intafaced/venue-contracts';
import * as theirs from '@APP@/apps/customer/src/next/live/orders/aside.ts';
import * as past from '@APP@/apps/customer/src/next/live/money/past.ts';
import { absB, fmtDec, parseDec, UNIT } from './independent-oracle.mjs';

const { cameIn, driftOf, isDollar, madeOf, pastOf } = past;
const dec = (v) => parseDec(v) ?? 0n;
const larger = (a, b) => (a > b ? a : b);
const sum = (all) => all.reduce((a, b) => a + b, 0n);
const isCoinMarket = (coin) => /^@|\//.test(coin);
const listOf = (coin) => (coin.includes(':') ? coin.slice(0, coin.indexOf(':')) : '');

/** The futures markets in which an order waits that would open something. Its margin follows the leverage of that market, which the exchange names one by one. */
export const opensIn = (orders) => [
  ...new Set(orders.filter((o) => !o.reduceOnly && !o.isTrigger && !/^[@#+]|\//.test(o.coin)).map((o) => String(o.coin))),
];

/**
 * External: `hold` of the one dollar balance is the margin of every position, what the main list keeps back above that (a tenth of a cross position's
 * value where that is more), 101% of what resting futures orders keep, and what resting buys of coins cost. In lists with money of their own the orders
 * keep what such a list is worth, less what its positions keep and what may leave. Found on a thousand accounts, 26 December 2026 (`free-margin.ts`).
 * `moved`: how far prices went between the two reads.
 */
export function asideBeside({ raw, spot, orders, mode, metaRaw, summary, vhOrders, vhPositions, moved }) {
  const wire = (one) => encodeVenueWire(one);
  const now = wire(summary);
  // Where each list has money of its own, a review counts the list of its market alone (`behindMarket`), and the account all of them together.
  // An app from before that counted the margin of the main list only, and the orders of every list.
  const { behindMarket, liesApart } = theirs;
  const each = !!behindMarket && liesApart(now);
  const shown = (inList) => {
    // The account's own row, as `standing` in live/act.ts asks for it: from the version on that stops at the exchange's own figures, by another name.
    const told = (theirs.asideShown ?? theirs.setAside)({
      summary: inList === undefined ? now : behindMarket(now, inList === '' ? 'BTC-PERP' : `${inList}:X-PERP`),
      orders: vhOrders.map(wire),
      positions: vhPositions.map(wire),
      status: { venue: {} },
    });
    return told === null ? null : dec(told);
  };
  const nameOf = (index) => metaRaw.spotMeta.tokens.find((t) => t.index === index)?.name;
  const inDollars = (dex) => !dex || nameOf(metaRaw.metaAndAssetCtxs[dex]?.[0]?.collateralToken ?? 0) === 'USDC';
  const lists = raw.clearinghouseStates
    .filter(([dex]) => inDollars(dex))
    .map(([dex, state]) => {
      const cross = state.crossMarginSummary;
      const used = dec(cross.totalMarginUsed);
      const each = state.assetPositions
        .map((x) => x.position)
        .filter((p) => p.leverage?.type !== 'isolated')
        .map((p) => larger(dec(p.marginUsed), dec(p.positionValue) / 10n));
      const kept = dex ? used : larger(larger(used, dec(cross.totalNtlPos) / 10n), sum(each));
      const leaves = dec(state.withdrawable);
      const waits = opensIn(orders).some((coin) => listOf(coin) === dex);
      return {
        dex,
        used: dec(state.marginSummary.totalMarginUsed),
        extra: kept - used,
        inOrders: !waits ? 0n : leaves > 0n ? dec(cross.accountValue) - kept - leaves : null,
      };
    });
  const pairs = new Map(metaRaw.spotMeta.universe.map((one) => [one.name, one]));
  const buys = sum(
    orders
      // External: a buy of a prediction ("#965531") keeps what it costs too (48.48795 of 1,648.4557 held beside futures, 1 January 2027).
      .filter(
        (o) =>
          o.side === 'B' &&
          !o.isTrigger &&
          (String(o.coin).startsWith('#') || (isCoinMarket(o.coin) && pairs.get(o.coin)?.tokens[1] === 0)),
      )
      .map((o) => (dec(o.limitPx) * dec(o.sz)) / UNIT),
  );
  const own = spot.balances.find((b) => b.coin === 'USDC');
  const hold = dec(own?.hold ?? '0');
  const [used, extra] = [sum(lists.map((one) => one.used)), sum(lists.map((one) => one.extra))];
  // The exchange rounds each order to a millionth.
  const slack = UNIT / 200n + (BigInt(orders.length) * UNIT) / 1_000_000n + ((used + extra) * moved) / UNIT;
  const close = (a, b) => a !== null && b !== null && absB(a - b) <= slack;
  if (each) {
    // What buys of coins keep lies on the side for coins, and that is no list.
    const beside = lists.map((one) => ({ app: shown(one.dex), said: one.inOrders === null ? null : one.used + one.inOrders }));
    const total = (of) => (beside.some((one) => one[of] === null) ? null : sum(beside.map((one) => one[of])));
    return { app: total('app'), said: total('said'), fits: beside.every((one) => close(one.app, one.said)), leavesOut: false };
  }
  const app = shown();
  let said;
  if (mode === 'unifiedAccount') said = used + buys + ((hold - used - extra - buys) * 100n) / 101n;
  else {
    const waits = lists.map((one) => one.inOrders);
    said = waits.includes(null) ? null : used + sum(waits) + hold;
  }
  // External: `hold` is never more than `total`. In each of 59 accounts whose orders need more than lies there the two were the same to the last digit
  // (1 January 2027).
  if (mode === 'unifiedAccount' && hold > 0n && hold === dec(own?.total)) {
    // So an order can't keep more than that: between the two lies what the main list keeps back above its margin, and that is free to some orders.
    const [least, most] = [said > hold ? hold : said, larger(hold, used)];
    return {
      app,
      said: app !== null && app > most ? most : least,
      fits: app !== null && app >= least - slack && app <= most + slack,
      leavesOut: false,
      atLeast: true,
    };
  }
  // The exchange's own word, to the last digit: all that it holds back (`hold`), which is what may not leave. An app that stops there repeats it.
  if (mode === 'unifiedAccount' && app !== null && app === hold) return { app, said: hold, fits: true, leavesOut: false };
  const fits = (one) => close(one, said);
  const apart = mode === 'unifiedAccount' ? 0n : sum(lists.filter((one) => one.dex).map((one) => one.used));
  return { app, said, fits: fits(app), leavesOut: app !== null && !fits(app) && fits(app + apart) };
}

const DUST = UNIT / 1_000_000n;
/** What moved each coin in the exchange's own lists after a moment, without a rule of the app. Dollars are left out: their check is the worth itself. */
function coinsSince(record, spotMeta, address, fills, moves) {
  const me = address.toLowerCase();
  const nameOf = new Map(spotMeta.tokens.map((t) => [t.index, t.name]));
  const pairs = new Map(spotMeta.universe.map((one) => [one.name, [nameOf.get(one.tokens[0]), nameOf.get(one.tokens[1])]]));
  const rows = [];
  const put = (at, coin, amount) => {
    if (coin && amount !== 0n) rows.push({ at, coin: coinName(coin), amount });
  };
  for (const f of fills) {
    // External: a part of a prediction is traded as `#N`, settled too, and lies among the balances as `+N`.
    if (f.coin[0] === '#') put(f.time, `+${f.coin.slice(1)}`, f.side === 'B' ? dec(f.sz) : -dec(f.sz));
    const pair = pairs.get(f.coin);
    if (!pair) continue;
    const [size, paid] = [dec(f.sz), (dec(f.px) * dec(f.sz)) / UNIT];
    const way = f.side === 'B' ? 1n : -1n;
    put(f.time, pair[0], way * size);
    put(f.time, pair[1], -way * paid);
    put(f.time, f.feeToken, -dec(f.fee));
  }
  for (const { time, delta: d } of moves) {
    const amount = dec(d.amount);
    if (d.type === 'spotTransfer' || d.type === 'send') {
      const [from, to] = [String(d.user).toLowerCase() === me, String(d.destination).toLowerCase() === me];
      if (from) {
        put(time, d.token, -amount);
        put(time, d.feeToken || 'USDC', -dec(d.fee));
        put(time, 'HYPE', -dec(d.nativeTokenFee));
      }
      if (to) put(time, d.token, amount);
    } else if (d.type === 'cStakingTransfer') put(time, d.token, d.isDeposit ? -amount : amount);
    else if (d.type === 'spotGenesis' || d.type === 'rewardsClaim') put(time, d.token || 'USDC', amount);
    else if (/Gas(?:Auction)?$/.test(d.type)) put(time, d.token, -amount);
    else if (d.type === 'borrowLend') {
      // External: it names what of it is interest. The rest stayed theirs, or was owed before as after.
      const moves = d.interestAmount === undefined ? amount : dec(d.interestAmount);
      put(time, d.token, /^(?:supply|repay)$/.test(d.operation) ? -moves : moves);
    }
  }
  return rows.filter((one) => !isDollar(one.coin)).sort((a, b) => b.at - a.at);
}

/** Where something of theirs lay beside the account at a moment, the exchange's own record has it and the app's sum says that it hasn't. */
function besideAt(moves, at) {
  const left = new Map();
  for (const { time, delta: d } of moves) {
    if (time > at) continue;
    // External: only who leads a vault earns its commission, and a leader always holds a part of it.
    if (/^vault(?:Create|Deposit|Withdraw|Distribution|LeaderCommission)$/.test(d.type)) return true;
    const [kind, out] =
      d.type === 'cStakingTransfer'
        ? ['stake', d.isDeposit]
        : d.type === 'borrowLend'
          ? [/^(?:supply|withdraw)$/.test(d.operation) ? 'lent' : 'owed', /^(?:supply|repay)$/.test(d.operation)]
          : [null, false];
    if (kind === null) continue;
    const name = `${kind} ${d.token}`;
    // What comes back brings its interest along, which was never put in.
    const amount = dec(d.amount) - dec(d.interestAmount ?? '0');
    left.set(name, (left.get(name) ?? 0n) + (out ? amount : -amount));
  }
  return [...left.values()].some((one) => absB(one) > DUST);
}

/**
 * What the app says the account was worth at each moment the exchange recorded: how many of each coin lay there, by the exchange's own lists, and where
 * it was dollars alone, the worth to the cent. `since`: from when on every trade is known.
 */
export function pastBeside({ record, moved, lying, vhPositions, history, metaRaw, fills, moves, since, coinDays }) {
  const none = { coins: { same: 0, off: 0 }, worth: { same: 0, off: [] }, withCoins: 0, noSecondSource: 0, stops: false };
  const saved = Array.isArray(record.rest?.portfolio) ? new Map(record.rest.portfolio) : null;
  if (!saved?.get('allTime') || !history.pnl.known || history.pnl.value.length === 0) return { ...none, not: 'pastNotSaved' };
  // External: every record begins with a zero of its own, also where money lay there already (three accounts, 27 December 2026). It says nothing.
  const record0 = saved.get('allTime').accountValueHistory.map(([at, v]) => [at, dec(v)]);
  const worthThen = new Map(record0[0]?.[1] === 0n ? record0.slice(1) : record0);
  const line = (one) => one.value.map((p) => ({ at: p.at.toISOString(), value: fmtDec(p.value) }));
  const pnl = line(history.pnl);

  // ---- as the app does it: live/money/then.ts, for the exchange's side alone
  // What lies there is what its total counts: with the money in a list of its own, with what is lent out, and without what is owed.
  const has = lying.holdings
    .filter((one) => one.where === 'trading' && !one.onItsWay)
    .map((one) => ({ where: 'trading', asset: one.asset, amount: dec(one.amount) }));
  const there = cameIn(moved);
  const dollars = sum(has.filter((one) => isDollar(one.asset)).map((one) => one.amount));
  const open = sum(vhPositions.map((p) => absB((p.size * p.markPrice) / UNIT)));
  const [first, last] = [dec(pnl[0].value), dec(pnl.at(-1).value)];
  const began = history.accountValue.known ? history.accountValue.value[0] : undefined;
  // No list tells of interest before it is paid, as `driftNow` there has it.
  const told = dollars - lying.interest;
  const found =
    driftOf(told, { at: -Infinity, worth: 0n, made: last }, there, open) ??
    (began ? driftOf(told, { at: began.at.getTime(), worth: began.value, made: last - first }, there, open) : null);
  const drift = found === null ? null : found + lying.interest;
  if (drift === null) {
    // How far the lists are from what lies there.
    const legs = there.flatMap((one) => one.legs.filter((leg) => leg.where === 'trading'));
    const gap = absB(dollars - last - sum(legs.filter((leg) => isDollar(leg.asset)).map((leg) => leg.amount)));
    const kind = there.some((one) => one.beside !== undefined) ? 'beside' : legs.some((leg) => !isDollar(leg.asset)) ? 'coins' : 'dollars';
    const size = gap <= 10n * UNIT ? 'upTo10' : gap <= 1000n * UNIT ? 'upTo1000' : 'more';
    return { ...none, not: 'pastNotKnown', why: `${Number.isFinite(since) ? 'tradesCut' : 'whole'}_${kind}_${size}` };
  }
  const assets = [...new Set([...has, ...moved.flatMap((one) => one.legs)].map((one) => one.asset))].filter((one) => !isDollar(one));
  const weight = new Map(assets.map((asset, i) => [asset, BigInt(i + 1) * UNIT]));
  // From the version on that reads it: what the exchange wrote down for the whole account, as `wrote` in live/money/then.ts hands it on.
  const wrote =
    history.whole?.known && past.saidIn
      ? { at: past.saidIn(line(history.whole)), of: new Set(pnl.map((one) => Date.parse(one.at))), within: past.byPrice(open) }
      : undefined;
  const back = (price, said = wrote) =>
    pastOf({
      ...(said ? { said } : {}),
      now: record.wsFinishedAtMs,
      has: has.filter((one) => one.amount !== 0n),
      worth: 0n,
      made: madeOf([pnl], pnl),
      moved: there,
      drift,
      known: Number.isFinite(since) ? [{ from: since, words: 'cut off' }] : [],
      price,
      paid: () => 0n,
      only: ['trading'],
    });
  // Each coin at what it traded for on that day: a price on the way from the first to the last one, as a candle tells it, and the lowest and the highest.
  const daysOf = new Map();
  for (const [token, rows] of Object.entries(coinDays ?? {})) {
    const name = coinName(metaRaw.spotMeta.tokens.find((t) => t.index === Number(token))?.name ?? '');
    if (name && !daysOf.has(name)) daysOf.set(name, rows);
  }
  const dayOf = (asset, at) => {
    const row = daysOf.get(asset)?.find((one) => one[0] <= at && at <= one[1]);
    if (!row) return null;
    const [from, to, open, high, low, close] = row;
    return { price: dec(open) + ((dec(close) - dec(open)) * BigInt(at - from)) / BigInt(to - from + 1), low: dec(low), high: dec(high) };
  };
  // A coin without a price of that day is given one beyond every account: the app then takes nothing from the exchange's figure, and that day isn't compared.
  const BEYOND = 10n ** 9n * UNIT;
  // Priced at a number of its own for each coin, the rest says how many of which lay there.
  const [bare, counted, alone] = [
    back((asset, at) => dayOf(asset, at)?.price ?? BEYOND),
    back((asset) => weight.get(asset) ?? 0n, null),
    back(() => 0n, null),
  ];
  if ('why' in bare || 'why' in counted || 'why' in alone) return { ...none, not: 'pastNotKnown', why: 'stops' };
  const byLists = new Map(alone.moments.map((one) => [one.t, one.worth]));
  const inCoins = new Map(counted.moments.slice(0, -1).map((one) => [one.t, one.worth]));

  // ---- as the exchange lists it
  const rows = coinsSince(record, metaRaw.spotMeta, record.address, fills, moves);
  const lay = new Map();
  for (const one of has) if (!isDollar(one.asset)) lay.set(one.asset, (lay.get(one.asset) ?? 0n) + one.amount);
  // External: the exchange's amounts of one coin don't add up to the last digit: 638,540.3348651699 and 473,875.29892 HPL came, 1,112,415.6336999999 went,
  // and nothing lies there. Nobody holds less than nothing, so a coin that comes out a little under it, worth less than a cent, is none.
  const contexts = new Map((metaRaw.spotMetaAndAssetCtxs?.[1] ?? []).map((one) => [one.coin, one]));
  const names = new Map(metaRaw.spotMeta.tokens.map((t) => [t.index, coinName(t.name)]));
  const each = new Map();
  for (const { name, tokens } of metaRaw.spotMeta.universe)
    if (tokens[1] === 0 && !each.has(names.get(tokens[0]))) each.set(names.get(tokens[0]), dec(contexts.get(name)?.markPx));
  const underNothing = (coin, amount) => amount < 0n && (each.get(coin) ?? 0n) > 0n && (-amount * each.get(coin)) / UNIT < UNIT / 100n;
  let next = 0;
  // Staked coins and a part of a vault count in the exchange's record of the whole account, and no list of moves tells all of them: a coin can be staked
  // at the start of its network, and a leader's part grows by itself.
  const staked = record.rest?.delegatorSummary ?? {};
  const besideNow =
    ['delegated', 'undelegated', 'totalPendingWithdrawal'].some((key) => dec(staked[key]) > 0n) ||
    (Array.isArray(record.rest?.userVaultEquities) && record.rest.userVaultEquities.some((one) => dec(one.equity) > 0n));
  const out = {
    alone: { same: 0, off: 0 },
    coins: { same: 0, off: 0 },
    worth: { same: 0, off: [] },
    withCoins: 0,
    noSecondSource: 0,
  };
  for (const { t, worth } of bare.moments.slice(0, -1).reverse()) {
    for (; next < rows.length && rows[next].at > t; next++) lay.set(rows[next].coin, (lay.get(rows[next].coin) ?? 0n) - rows[next].amount);
    const app = inCoins.get(t);
    if (app === undefined) continue;
    const said = sum([...lay].map(([coin, amount]) => (underNothing(coin, amount) ? 0n : (amount * (weight.get(coin) ?? UNIT)) / UNIT)));
    const slack = DUST * BigInt(assets.length * (assets.length + 1) + 1);
    if (absB(app - byLists.get(t) - said) <= slack) out.coins.same++;
    else out.coins.off++;
    const whole = worthThen.get(t);
    const here = [...lay]
      .filter(([coin, amount]) => absB(amount) > DUST && !underNothing(coin, amount))
      .map(([coin, amount]) => ({ amount, day: dayOf(coin, t) }));
    if (whole === undefined || besideNow || here.some((one) => one.day === null) || besideAt(moves, t)) {
      out.noSecondSource++;
      continue;
    }
    if (here.length > 0) {
      // The exchange counts a coin at its price of that very moment, which no list names. It lay between the lowest and the highest trade of that day, so
      // the app's worth with each coin at those two has to enclose what the exchange wrote down.
      const at = (of) => sum(here.map((one) => (one.amount * one.day[of]) / UNIT));
      const room = UNIT / 10n + absB(whole) / 100_000n;
      const [low, high] = [worth - at('price') + at('low') - room, worth - at('price') + at('high') + room];
      out.withCoins++;
      if (whole >= low && whole <= high) out.worth.same++;
      else out.worth.off.push({ at: t, app: worth, said: whole, low, high });
      continue;
    }
    // Two figures of the exchange, each rounded, and every trade's fee among them.
    const near = (one) => absB(one - whole) <= UNIT / 10n + absB(whole) / 100_000n;
    if (near(byLists.get(t))) out.alone.same++;
    else out.alone.off++;
    if (near(worth)) out.worth.same++;
    else out.worth.off.push({ at: t, app: worth, said: whole });
  }
  return { ...out, stops: counted.stopped !== null };
}
