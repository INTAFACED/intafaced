// Our own money on the day the machine is lost: our fee, its claim at the exchange and its way to our own wallet, all of it after the
// minute the machine comes back to. The exchange and the wallet have it then, and our books have forgotten it.
import { MARKET, Person, onRecord } from './person.mjs';
import { exchange, pause } from './stack.mjs';

const units = (text) => {
  const [whole, frac = ''] = String(text).replace('-', '').split('.');
  return (String(text).startsWith('-') ? -1n : 1n) * BigInt(whole + frac.padEnd(18, '0'));
};
const sum = (all) => all.reduce((total, one) => total + units(one), 0n);
const hash = (n) => `0x${String(n).padStart(64, '0')}`;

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
  const pay = async (nonce, n) => {
    const { venue } = await exchange('/venue');
    const account = { venueId: venue.id, owner: builder, subAccount: null };
    const { settled } = await exchange('/test/settle-withdrawals', { account, nonce, txHash: hash(n) });
    if (settled !== 1) throw new Error(`our own money: the exchange had no withdrawal ${nonce} to pay`);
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
      const price = String(Math.round(Number(kept.near) * 0.8));
      const { outcome } = await kept.order({ side: 'buy', amount: '0.001', price, waits: true });
      if (!outcome.accepted) throw new Error(`our own money: the waiting order was refused: ${JSON.stringify(outcome).slice(0, 300)}`);
      await until('the first transfer to our wallet', open);
    },
    /** After the minute: one transfer that was on its way arrives, a second leaves and arrives, and a third is on its way when all is lost. */
    async after() {
      const before = (await both()).there.claimed;
      const [, , first] = open();
      await pay(first, 1);
      const [, , second] = await until('the second transfer', () =>
        sweeps().find(([, state, nonce]) => state === 'sent' && nonce !== first),
      );
      await pay(second, 2);
      await until('the booking of the second transfer', () => sweeps().some(([, state, nonce]) => state === 'posted' && nonce === second));
      const price = String(Math.round(Number(kept.near) * 1.03));
      const { outcome } = await kept.order({ side: 'buy', amount: '0.15', price });
      if (!outcome.accepted) throw new Error(`our own money: the last order was refused: ${JSON.stringify(outcome).slice(0, 300)}`);
      await until('the claim of the last fee', async () => (await both()).there.claimed > before);
      [, , last] = await until('the third transfer', () => sweeps().find(([, state, nonce]) => state === 'sent' && nonce !== second));
      const now = await both();
      return { nonces: [first, second, last], say: say(now) };
    },
    /** After the comeback, once everybody is back: what our books lack is found at the exchange, and no transfer left again. */
    async back(nonces) {
      const unknown = nonces.filter((nonce) => !sweeps().some(([, , one]) => one === nonce)).length;
      if (unknown < 2) throw new Error(`our own money: only ${unknown} transfers were forgotten, so this proves little`);
      await pay(last, 3);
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
      return { ...now, unknown, say: say(now) };
    },
  };
}
