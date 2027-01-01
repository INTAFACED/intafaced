// Our own money on the day the machine is lost: our fee, its claim at the exchange and its way to our own wallet, all of it after the
// minute the machine comes back to. The exchange and the wallet have it then, and our books have forgotten it.
import { isDeepStrictEqual } from 'node:util';
import { loadProfile } from '../scripts/owner-settings.mjs';
import { compareFeeWallet, oneUnitMore, plain, readBooks } from './fee-wallet.mjs';
import { MARKET, Person, onRecord } from './person.mjs';
import { compose, exchange, healthy, pause } from './stack.mjs';

const units = (text) => {
  const [whole, frac = ''] = String(text).replace('-', '').split('.');
  return (String(text).startsWith('-') ? -1n : 1n) * BigInt(whole + frac.padEnd(18, '0'));
};
const sum = (all) => all.reduce((total, one) => total + units(one), 0n);
const hash = (n) => `0x${String(n).padStart(64, '0')}`;
/** Our wallet as the setting names it. Outside it is an account at the stand-in exchange, which isn't lost with the machine. */
const [WALLET_ID, WALLET] = loadProfile().values.TRADE_OWN_FUNDS_WALLET.value.split('=');
/** What lay in the wallet before our books began. They don't know it. */
const BEFORE = '250.000001';

/** `sql`: as in bad-day.mjs. Every step answers once the thing has happened, or throws what it waited for. */
export function ownMoney(sql) {
  let builder;
  let kept;
  let last;
  // The jobs read a few accounts a minute, as the exchange limits what one address may ask. So a whole round takes minutes.
  const until = async (words, ready, seconds = 300) => {
    const asked = Date.now();
    do {
      const answer = await ready();
      if (answer) return answer;
      await pause(1000);
    } while (Date.now() - asked < seconds * 1000);
    throw new Error(`our own money: ${words} did not happen within ${seconds} s`);
  };
  const sweeps = () => sql(`SELECT seq, state, prepared->>'nonce' FROM trade.own_funds_sweeps ORDER BY seq`);
  const open = () => sweeps().find(([, state]) => state === 'sent');
  const account = async (owner) => ({ venueId: (await exchange('/venue')).venue.id, owner, subAccount: null });
  const transfer = async (nonce) => (await exchange('/withdrawal', { account: await account(builder), nonce })).value;
  /** The exchange pays: what it sent, less the network's fee, reaches the address it was sent to, and then it says that it is done. */
  const pay = async (nonce, n) => {
    const { asset, amount, networkFee, destination } = (await transfer(nonce)) ?? {};
    if (!networkFee?.known) throw new Error(`our own money: the exchange doesn't say what withdrawal ${nonce} costs`);
    const arrives = { asset, amount: plain(units(amount) - units(networkFee.value)), depositRef: hash(n) };
    const { credited } = await exchange('/test/deposit', { account: await account(destination), ...arrives });
    const { settled } = await exchange('/test/settle-withdrawals', { account: await account(builder), nonce, txHash: hash(n) });
    return { credited, settled };
  };
  const payFirst = async (nonce, n) => {
    const { credited, settled } = await pay(nonce, n);
    if (!credited || settled !== 1) throw new Error(`our own money: the exchange had no withdrawal ${nonce} to pay`);
  };
  /** The wallet and the exchange, each by its own record. An answer that says "unknown" stays one. */
  const outside = async (known) => {
    const totals = (await exchange('/builder-totals', { builder })).value;
    const gone = (await onRecord(builder, '/departures')).filter((one) => one.kind === 'withdrawal').map((one) => one.nonce);
    const withdrawals = [];
    for (const nonce of new Set([...gone, ...known])) withdrawals.push(await transfer(nonce));
    return {
      wallet: {
        address: WALLET,
        balances: await onRecord(WALLET, '/balances'),
        arrivals: await onRecord(WALLET, '/arrivals'),
        departures: await onRecord(WALLET, '/departures'),
      },
      venue: {
        builder,
        earned: totals.known ? totals.value.assets : null,
        claims: (await exchange('/builder-claims', { builder })).value,
        balances: await onRecord(builder, '/balances'),
        withdrawals,
      },
    };
  };
  let start;
  /** Our books between two looks outside. Where those two differ, the amounts are of two moments, and that is no answer. */
  const look = async (planted) => {
    // One that was refused never left. If it did after all, the exchange lists it by itself.
    const known = sweeps().flatMap(([, state, nonce]) => (state === 'failed' ? [] : [nonce]));
    const first = await outside(known);
    const books = readBooks(sql, WALLET_ID, planted);
    const mixed = !isDeepStrictEqual(first, await outside(known));
    const found = compareFeeWallet({ start, ...first, books });
    return { ...first, books, ...(mixed ? { state: 'unknown', why: ['something moved while we looked'], assets: null } : found) };
  };
  const agree = async (words, seconds) => {
    let now;
    await until(words, async () => (now = await look()).state === 'agree', seconds).catch((err) => {
      throw new Error(`${err.message}: ${now.state}: ${now.why.slice(0, 5).join('; ')}`);
    });
    return now;
  };
  /** Everything comes once more: each payment from outside, and our own look for what was forgotten, by a service that remembers nothing. */
  const again = async (nonces) => {
    for (const [at, nonce] of nonces.entries()) {
      const { credited, settled } = await pay(nonce, at + 1);
      if (credited || settled) throw new Error(`our own money: withdrawal ${nonce} was paid a second time`);
    }
    compose(['restart', 'svc-trade'], { quiet: true });
    if ((await healthy(['svc-trade'], 240, { patient: true })).length) throw new Error('our own money: svc-trade did not come back');
    const asked = async () => (await exchange('/test/requests', { owner: builder })).byPath['/departures'] ?? 0;
    const before = await asked();
    // The second one begins when the first is through.
    await until('two more looks for forgotten transfers', async () => (await asked()) >= before + 2);
  };
  /** What has to be caught, each put in and taken out again. Nothing of it stays in the books. */
  const caught = async () => {
    const more = await look(oneUnitMore(WALLET_ID));
    if (more.state !== 'differ') throw new Error(`our own money: one unit too much in our books reads "${more.state}"`);
    await exchange('/test/switches', { builderTotalsUnknown: true });
    const silent = await look().finally(() => exchange('/test/switches', { builderTotalsUnknown: false }));
    if (silent.state !== 'unknown') throw new Error(`our own money: an exchange that doesn't answer reads "${silent.state}"`);
  };
  /** What the exchange says about us, and what our books say: earned, claimed, lying there, paid out. In 10^-18 USDC. */
  const both = async () => {
    const totals = (await exchange('/builder-totals', { builder })).value.value.assets.find((one) => one.asset === 'USDC');
    const claims = (await exchange('/builder-claims', { builder })).value;
    const lying = (await onRecord(builder, '/balances')).filter((one) => one.asset === 'USDC').map((one) => one.total);
    const paid = (await onRecord(builder, '/departures')).filter((one) => one.kind === 'withdrawal');
    const booked = (reason) =>
      sum(
        sql(
          `SELECT e.amount FROM ledger.ledger_entries e JOIN ledger.ledger_tx t ON t.id = e.tx_id WHERE t.reason = '${reason}' AND e.direction = 'debit'`,
        ).flat(),
      );
    const there = { earned: units(totals.earned), claimed: sum(claims.map((one) => one.amount)), lying: sum(lying) };
    const [earned, claimed, moved] = ['trade.builder_fee.earned', 'trade.builder_fee.received', 'treasury.own_funds.moved'].map(booked);
    const ours = { earned, claimed, lying: claimed - moved };
    const left = sum(paid.flatMap((one) => [one.amount, one.accountFee ?? '0']));
    return { there: { ...there, left }, ours: { ...ours, left: moved }, sent: paid.length };
  };
  const differ = ({ there, ours }) => Object.keys(there).filter((what) => there[what] !== ours[what]);
  const say = ({ there, ours }) =>
    Object.keys(there)
      .map((what) => `${what}: exchange ${there[what]}, books ${ours[what]}`)
      .join('; ');

  return {
    /** Before the minute: somebody we'll still know afterwards, with an order that only waits, so it has cost nothing yet. */
    async before() {
      kept = await (await new Person('stays-known').signUp()).openWallet();
      builder = (await kept.must('GET', '/api/v1/venue/status')).builder.address.toLowerCase();
      const { asks } = (await kept.must('GET', `/api/v1/venue/public-book?symbol=${MARKET}`)).value;
      kept.near = asks[0].price;
      await exchange('/test/deposit', { account: await account(WALLET), asset: 'USDC', amount: BEFORE, depositRef: 'before-our-books' });
      const balances = await onRecord(WALLET, '/balances');
      const seen = (await onRecord(WALLET, '/arrivals')).map((one) => one.arrivalId);
      start = { at: new Date().toISOString(), balances, seen };
      if (readBooks(sql, WALLET_ID).entries.length) throw new Error('our own money: our books knew the wallet before the first transfer');
      const price = String(Math.round(Number(kept.near) * 0.8));
      const { outcome } = await kept.order({ side: 'buy', amount: '0.001', price, waits: true });
      if (!outcome.accepted) throw new Error(`our own money: the waiting order was refused: ${JSON.stringify(outcome).slice(0, 300)}`);
      await until('the first transfer to our wallet', open);
    },
    /** After the minute: one transfer that was on its way arrives, a second leaves and arrives, and a third is on its way when all is lost. */
    async after() {
      const before = (await both()).there.claimed;
      const [, , first] = open();
      await payFirst(first, 1);
      const [, , second] = await until('the second transfer', () =>
        sweeps().find(([, state, nonce]) => state === 'sent' && nonce !== first),
      );
      await payFirst(second, 2);
      await until('the booking of the second transfer', () => sweeps().some(([, state, nonce]) => state === 'posted' && nonce === second));
      const price = String(Math.round(Number(kept.near) * 1.03));
      const { outcome } = await kept.order({ side: 'buy', amount: '0.15', price });
      if (!outcome.accepted) throw new Error(`our own money: the last order was refused: ${JSON.stringify(outcome).slice(0, 300)}`);
      await until('the claim of the last fee', async () => (await both()).there.claimed > before);
      [, , last] = await until('the third transfer', () => sweeps().find(([, state, nonce]) => state === 'sent' && nonce !== second));
      await agree('the same in our wallet as in our books', 60);
      const now = await both();
      return { nonces: [first, second, last], say: say(now) };
    },
    /** After the comeback, once everybody is back: what our books lack is found at the exchange, and no transfer left again. */
    async back(nonces) {
      const unknown = nonces.filter((nonce) => !sweeps().some(([, , one]) => one === nonce)).length;
      if (unknown < 2) throw new Error(`our own money: only ${unknown} transfers were forgotten, so this proves little`);
      await payFirst(last, 3);
      let now;
      await until('the same figures in our books as at the exchange', async () => differ((now = await both())).length === 0, 900).catch(
        (err) => {
          throw new Error(`${err.message}: ${say(now)}`);
        },
      );
      if (now.sent !== nonces.length) throw new Error(`our own money left ${now.sent} times instead of ${nonces.length}`);
      const twice = sql(
        `SELECT count(*) FROM (SELECT meta->>'reference' FROM ledger.ledger_tx WHERE reason = 'treasury.own_funds.moved' GROUP BY 1 HAVING count(*) > 1) t`,
      );
      if (twice[0][0] !== '0') throw new Error(`our own money: ${twice[0][0]} transfers are booked twice`);
      const wallet = await agree('the same in our wallet as in our books', 120);
      await caught();
      await again(nonces);
      const after = await agree('the same in our wallet as in our books after everything came once more', 60);
      for (const side of ['books', 'wallet', 'venue'])
        if (!isDeepStrictEqual(after[side], wallet[side])) throw new Error(`our own money: what came once more changed ${side}`);
      const came = after.wallet.arrivals.length - start.seen.length;
      if (came !== nonces.length) throw new Error(`our own money: ${came} transfers reached our wallet instead of ${nonces.length}`);
      const { USDC: usdc, ...others } = after.assets;
      const more = Object.keys(others).filter((asset) => Object.values(others[asset]).some((amount) => amount !== 0n));
      if (more.length) throw new Error(`our own money: there is ${more} too, and nobody said so`);
      const { before, arrived, holds, claimed, lying, costs, booked } = Object.fromEntries(
        Object.entries(usdc).map(([what, amount]) => [what, plain(amount)]),
      );
      const inWallet =
        `our wallet holds ${holds} USDC: ${before} from before and ${arrived} in ${nonces.length} transfers, and our books say ${booked} came. ` +
        `Of ${claimed} claimed, ${lying} still lies at the exchange and ${costs} were fees on the way. One unit of 10^-18 more in our books is caught, ` +
        `an exchange that doesn't answer reads unknown, and after everything came once more not one entry or amount had changed`;
      return { ...now, unknown, say: say(now), inWallet };
    },
  };
}
