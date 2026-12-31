// The last dollars, wanted by everybody at the same moment: a shop, a stall, the rent and a landlord each ask for most of what is free. Whatever comes
// first gets it. The bank answers all of them, promises no dollar twice, and still answers a stranger afterwards.
import { randomUUID } from 'node:crypto';
import { begin } from './parts.mjs';
import { line, start, sum } from './sum.mjs';
import { cents, said, terminal, tool, transfersRun, until, wait } from './world.mjs';

const SLOW = 8000;
const outcome = (p) =>
  Promise.race([
    p.then(
      (x) => String(x),
      (e) => `no: ${String(e.message).slice(0, 90)}`,
    ),
    wait(SLOW).then(() => 'NO ANSWER'),
  ]);

export async function rush({ t, kit, print, rounds = 4, w = null }) {
  w ??= await begin(t, kit);
  const { me, friend, ids } = w;
  w.life ??= await start(me);
  const faults = [];
  await tool('/fund', { owner: me.id, fundId: 'life:rush', assetId: 'USDC', amount: '300' });
  w.life.cards.push(
    (ids.card = (
      await me.write('cards.issue', { cardId: randomUUID(), assetId: 'USDC', cardType: 'virtual', perAuthorizationLimit: '300' })
    ).id),
  );
  const bank = transfersRun();
  const payee =
    bank &&
    (await me.write('bankPay.save', { id: randomUUID(), name: 'Test Cottage', country: 'GB', bank: '000000', account: '00000001' }));
  for (let round = 1; round <= rounds; round++) {
    const free = cents((await tool('/standing', { owner: me.id })).body.free);
    // Seven tenths each: only one of them fits, except a small one afterwards.
    const each = Number((free * 7n) / 10n / 1_000_000n);
    if (each < 2) break;
    const minor = String(each * 100);
    const quote = bank && (await me.read('bankPay.quote', { payee: payee.id, minor: String(each * 80) }));
    const bill = { id: randomUUID(), shop: 'Warung', category: '5814', minor };
    await friend.write('cards.openBill', bill);
    const shop = { name: 'Cafe', category: '5812', country: 'US', online: true };
    const day = (n) => `${new Date(Date.now() + n * 864e5).toISOString().slice(0, 10)}T00:00:00.000Z`;
    const names = ['shop', 'stall', 'rent', ...(bank ? ['landlord'] : [])];
    const landlord = () =>
      me
        .write('bankPay.schedule', {
          ...quote,
          id: randomUUID(),
          source: 'new',
          firstMs: String(Date.now() + 300),
          cadence: 'once',
          times: '1',
        })
        .then((o) => o.stage);
    const got = await Promise.all([
      outcome(
        terminal({ is: 'ask', id: `rush-${randomUUID()}`, card: ids.card, minor, currency: 'USD', shop }).then(
          (r) => r.body?.approved ?? r.status,
        ),
      ),
      outcome(me.write('cards.payBill', { ...bill, cardId: ids.card }).then((b) => b.state)),
      outcome(
        me
          .write('payYourself.bill', { action: 'reserve', id: randomUUID(), name: `Rent ${round}`, amount: String(each), dueAt: day(4) })
          .then((b) => b.stage),
      ),
      ...(bank ? [outcome(landlord())] : []),
    ]);
    print(`round ${round}: ${said(free)} free, each wants ${each}: ${names.map((n, i) => `${n} ${got[i]}`).join(', ')}`);
    got.forEach((g, i) => g === 'NO ANSWER' && faults.push(`round ${round}: ${names[i]} got no answer within ${SLOW / 1000} s`));
    const stranger = await outcome(friend.read('payYourself.summary').then(() => 'answered'));
    if (stranger !== 'answered') faults.push(`round ${round}: somebody else asks the bank: ${stranger}`);
    let s = null;
    await until('it adds up', async () => (s = await sum(me, w.life)).off === 0n, { seconds: 30, every: 1000 }).catch(() => {});
    print(`  ${s ? line(s) : 'no sum'}`);
    if (!s || s.off !== 0n) faults.push(`round ${round}: the sum is off`);
    else if (s.parts['Spending, free'] < 0n) faults.push(`round ${round}: more was promised than there was`);
  }
  print(faults.length ? `FAULTS\n${faults.join('\n')}` : 'EVERYBODY GOT AN ANSWER, AND NO DOLLAR WAS PROMISED TWICE');
  return { w, faults };
}
