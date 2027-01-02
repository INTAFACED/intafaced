// One limit a day for everything that leaves Spending. Every way out asks for a part of it at the same moment, and together they get no more than the
// one limit. What the card then says is left is exactly what a till takes, and what comes back gives that room back.
import { randomUUID } from 'node:crypto';
import { begin } from './parts.mjs';
import { line, start, sum } from './sum.mjs';
import { cents, said, terminal, tool, transfersRun, until } from './world.mjs';

const DAY = 1000;
const cafe = { name: 'Cafe', category: '5812', country: 'US', online: true };

export async function limit({ t, kit, print }) {
  const w = await begin(t, kit);
  const { me, friend } = w;
  w.life = await start(me);
  const faults = [];
  const holds = (ok, what) => {
    print(`${ok ? 'ok ' : 'NO '} ${what}`);
    if (!ok) faults.push(what);
  };
  await tool('/fund', { owner: me.id, fundId: 'life:limit', assetId: 'USDC', amount: '3000' });
  const card = (
    await me.write('cards.issue', { cardId: randomUUID(), assetId: 'USDC', cardType: 'virtual', perAuthorizationLimit: '1000' })
  ).id;
  w.life.cards.push(card);
  const ask = async (much, id = `limit-${randomUUID()}`) => {
    const r = await terminal({ is: 'ask', id, card, minor: String(much * 100), currency: 'USD', shop: cafe });
    return r.body?.approved ? id : null;
  };
  const free = async () => cents((await tool('/standing', { owner: me.id })).body.free);
  const before = await free();

  // Eight times $150, by every way there is: six of them fit.
  const stall = async () => {
    const bill = { id: randomUUID(), shop: 'Warung', category: '5814', minor: '15000' };
    await friend.write('cards.openBill', bill);
    await me.write('cards.payBill', { ...bill, cardId: card });
    const done = async () => ((b) => ['paid', 'declined'].includes(b.state) && b)(await me.read('cards.bill', { id: bill.id }));
    return (await until('the stall knows', done, { seconds: 60, every: 500 })).state === 'paid';
  };
  const ways = [
    ['a shop', () => ask(150)],
    ['a stall', stall],
    ['a shop', () => ask(150)],
    ['a stall', stall],
    ['a shop', () => ask(150)],
  ];
  if (transfersRun()) {
    const payee = await me.write('bankPay.save', {
      id: randomUUID(),
      name: 'Test Cottage',
      country: 'GB',
      bank: '000000',
      account: '00000001',
    });
    const quote = await me.read('bankPay.quote', { payee: payee.id, minor: '12000' });
    const landlord = async () => {
      const id = randomUUID();
      await me.write('bankPay.schedule', { ...quote, id, source: 'new', firstMs: String(Date.now() + 300), cadence: 'once', times: '1' });
      const stage = async () => (await me.read('bankPay.orders')).find((o) => o.id === id)?.stage;
      // One that waits for tomorrow's limit stays where it is, so nobody waits for it here.
      return until('the landlord has it', async () => (await stage()) === 'arrived', { seconds: 60, every: 1000 }).catch(() => false);
    };
    ways.push(['a landlord', landlord], ['a landlord', landlord], ['a landlord', landlord]);
  } else ways.push(...['a shop', 'a shop', 'a shop'].map((name) => [name, () => ask(150)]));
  const got = await Promise.all(ways.map(([, go]) => go().catch((e) => (print(`   ${String(e.message).slice(0, 160)}`), false))));
  print(`at once: ${ways.map(([name], i) => `${name} ${got[i] ? 'yes' : 'no'}`).join(', ')}`);
  const left = before - (await free());
  holds(left <= cents(DAY), `together ${said(left)} left Spending, and the day has ${DAY}`);
  holds(left >= cents(DAY - 150), 'and what fits into the day goes through');

  const room = (await me.read('cards.partnerHeld', { cardId: card, limit: 50 })).capacity;
  const rest = Number(said(cents(DAY) - left));
  holds(
    room?.available !== undefined && cents(room.available) === cents(rest),
    `the card says ${room?.available} can still be spent, and ${rest} is left`,
  );
  if (rest > 0) {
    holds(!(await ask(rest + 1)), `a dollar more than that is refused`);
    const last = await ask(rest);
    holds(Boolean(last), 'exactly that goes through');
    holds(!(await ask(1)), 'then the day is over, for the card too');
    if (last) {
      await terminal({ is: 'released', id: `free-${last}`, ask: last, card, minor: String(rest * 100), currency: 'USD' });
      await until('it is given free', async () => before - (await free()) === left, { seconds: 20, every: 500 }).catch(() => {});
      holds(Boolean(await ask(rest)), 'what a shop gives free can be spent again the same day');
    }
  }
  let s = null;
  await until('it adds up', async () => (s = await sum(me, w.life)).off === 0n, { seconds: 40, every: 1000 }).catch(() => {});
  holds(s?.off === 0n, s ? line(s) : 'no sum');
  print(faults.length ? `FAULTS\n${faults.join('\n')}` : 'ONE LIMIT, WHICHEVER WAY IT LEAVES');
  return { w, faults };
}
