// Get paid by it, Live on it, Learn and Tomorrow, elsewhere: one account from a win to a computer they never used.
import * as kit from '../kit.mjs';
import { dollars, drawsLevel, holds, levels, signed, STOP, until, visit } from '../day.mjs';

const { fail, units, wait } = kit;
const plus = (n) => (n > 0n ? '+' : '') + dollars(n);
const sheet = (t) => t.page.getByRole('dialog').last();

/** What "You can spend" says in Money, on each of them, until it is this. */
async function canSpend(amount, ...all) {
  for (const t of all) {
    await visit(t, '/money');
    await until(
      `${t.size}: they can spend ${dollars(amount)}`,
      async () => {
        const said = /You can spend(?: now)?\s+(\$[\d,.]+)/.exec(await t.page.evaluate(() => document.body.innerText))?.[1];
        // What they paid themselves lands in Spending a minute or two later. Until then, and from then on, the figure is exact.
        return said === dollars(amount) || (t !== friend && coming > 0n && said === dollars(amount + coming)) || `it says ${said}`;
      },
      150_000,
    );
  }
}
/** What the open review says will arrive. */
async function arriving(t) {
  let arrives;
  await until('the review says what arrives', async () => {
    const text = await sheet(t).innerText();
    const [, before, after] = /\$([\d,.]+) arrives|Arrives\s+\$([\d,.]+)/.exec(text) ?? [];
    arrives = units((before ?? after ?? '').replaceAll(',', ''));
    return Boolean(arrives) || text;
  });
  return arrives;
}
/** Opens the form to pay somebody or to ask them, with the amount in it and the person chosen. */
async function between(t, way, amount, name) {
  await visit(t, '/money');
  await t.page.getByRole('button', { name: way, exact: true }).first().tap();
  // Paying begins in the room that also scans. A name typed there opens the same form with the person in it.
  if (way === 'Pay') {
    await t.page.getByRole('textbox', { name: 'Pay to' }).fill(name);
    await t.page
      .getByRole('status')
      .getByRole('button', { name: new RegExp(name) })
      .first()
      .tap();
  }
  const inputs = sheet(t).locator('input');
  await inputs.first().waitFor();
  await inputs.first().fill(amount);
  if (way !== 'Pay') {
    const known = sheet(t).getByRole('button', { name }).first();
    // Somebody they paid before stands there already. Anybody else is found by the name.
    if (!(await kit.vis(known))) await inputs.nth(1).fill(name);
    await known.tap();
  }
  await sheet(t)
    .getByRole('button', { name: new RegExp(`^(Review|${way} )`) })
    .last()
    .tap();
}

// What the rows hand on to each other.
let friend;
/** Dollars in their own wallet and in Spending: both can be spent. */
let spendable = 0n;
/** What "Pay myself" sent to Spending, until it was seen there. */
let coming = 0n;
let costs = 0n;
let moved = 0n;
const closed = async (at, coin) =>
  (await at.fills())
    .filter((f) => f.symbol === `${coin}-PERP`)
    .reduce((n, f) => n + signed(f.realisedPnl ?? '0') - signed(f.venueFee) - signed(f.builderFee), 0n) +
  (await at.funding()).filter((f) => f.symbol === `${coin}-PERP`).reduce((n, f) => n + signed(f.amount), 0n);

export default {
  /** The win becomes money to live on, and the trade that is still open keeps all it needs. */
  async 'Get paid by it'({ lt, ph, at, part, proof }) {
    await part('Before the first win they can spend the first dollars in their own wallet', async () => {
      spendable = kit.here.people.first;
      await canSpend(spendable, ph, lt);
    });
    await part('The win leaves trading for what they can spend, to the cent', async () => {
      await lt.long('BTC', 500, { stop: 58000 });
      await lt.long('SOL', 1000, { stop: 140 });
      await kit.price('SOL', 165);
      await lt.close('SOL');
      const open = await at.position('BTC');
      const before = await at.equity();
      await visit(ph, '/money');
      const move = ph.page.getByRole('button', { name: /^Move \$/ }).first();
      await move.waitFor({ timeout: 20_000 });
      const amount = units((await move.innerText()).replace(/[^\d.]/g, ''));
      if (amount > (await closed(at, 'SOL'))) fail(`it offers ${dollars(amount)}, and the trade made ${dollars(await closed(at, 'SOL'))}`);
      await move.tap();
      const arrives = await arriving(ph);
      await holds(ph);
      await until(`${dollars(amount)} left trading`, async () => {
        const gone = before - (await at.equity());
        return gone === amount || `${dollars(gone)} left`;
      });
      costs = amount - arrives;
      spendable += arrives;
      moved = amount;
      await canSpend(spendable, ph, lt);
      const now = await at.position('BTC');
      if (now?.size !== open.size || (await at.exits('BTC', STOP)).length !== 1) fail('the open trade is not as it was');
      await proof(ph);
      await proof(lt);
    });
    await part('“Pay myself” on the trade that won', async () => {
      await visit(ph, '/money/activity');
      await ph.page.getByText('SOL sold').last().tap();
      await ph.page.getByText('View trade history').last().tap();
      const pays = ph.page.getByRole('button', { name: /^Pay myself/ });
      const there = await pays.waitFor({ timeout: 5000 }).then(
        () => true,
        () => false,
      );
      if (!there) return 'this account has no Spending yet';
      const before = await at.equity();
      await pays.tap();
      const arrives = await arriving(ph);
      await holds(ph);
      // The win pays once: what "Move" already took of it is not offered again.
      const won = await closed(at, 'SOL');
      const rest = won - (won % 10n ** 16n) - moved;
      await until(`the rest of the win, ${dollars(rest)}, left trading`, async () => {
        const gone = before - (await at.equity());
        return gone === rest || `${dollars(gone)} left`;
      });
      costs += rest - arrives;
      coming = arrives;
      return null;
    });
  },
  /** They pay a friend, and the friend pays them. */
  async 'Live on it'({ lt, ph, part, proof }) {
    await part('A friend is paid by name, and has it to the cent', async () => {
      if (!moved) fail('the win wasn’t paid out, so there is nothing to live on');
      friend = await kit.another('phone', 'friend');
      friend.page.setDefaultTimeout(8_000);
      await visit(friend, '/money');
      // Nobody is found by their name before they say so (#22103).
      await friend.page.getByRole('button', { name: 'Let others find me', exact: true }).tap();
      let name;
      await until('the friend can be found by their name', async () => {
        const text = await friend.page.evaluate(() => document.body.innerText);
        name = /You are @(\w+)/.exec(text)?.[1];
        return Boolean(name) || (/Others can’t find @\w+ yet/.exec(text)?.[0] ?? 'their name isn’t shown');
      });
      await between(ph, 'Pay', '10.25', name);
      await holds(ph);
      spendable -= units('10.25');
      await canSpend(kit.here.people.first + units('10.25'), friend);
      await canSpend(spendable, ph, lt);
      await proof(ph);
    });
    await part('The friend is asked for money, and pays', async () => {
      await visit(ph, '/money');
      const name = /To @(\w+)/.exec(await ph.page.evaluate(() => document.body.innerText))?.[1] ?? fail('the payment is not listed');
      await between(ph, 'Ask', '4.15', name);
      await visit(friend, '/money');
      await friend.page.getByText('asks you').first().tap();
      await sheet(friend)
        .getByRole('button', { name: /^(Pay|Review)/ })
        .last()
        .tap();
      await holds(friend);
      spendable += units('4.15');
      await canSpend(spendable, ph, lt);
      await proof(lt);
    });
    await part('What they paid themselves is there to spend, to the cent', async () => {
      if (!coming) return 'this account has no Spending yet';
      spendable += coming;
      coming = 0n;
      await canSpend(spendable, ph, lt);
      return null;
    });
    await part('A card for shops', async () => {
      await visit(ph, '/my/card');
      await until('the card’s page is read', async () => /Card/.test(await ph.page.evaluate(() => document.body.innerText)) || 'not yet');
      const makes = ph.page.getByRole('button', { name: /^Create card/ });
      if (!(await kit.vis(makes))) return 'no new card can be made here yet';
      await makes.tap();
      await until('the card is theirs', async () => !(await kit.vis(makes)) || 'not yet');
      return null;
    });
  },
  /** Their own numbers. */
  async Learn({ lt, ph, at, part, proof, both }) {
    let results;
    await part('What each trade brought, after its costs, on both', async () => {
      await ph.long('ETH', 500, { stop: 2900 });
      await kit.price('ETH', 2950);
      await ph.close('ETH');
      results = [await closed(at, 'SOL'), await closed(at, 'ETH')];
      if (results[0] <= 0n || results[1] >= 0n) fail(`one should have won and one lost: ${results.map(plus).join(' and ')}`);
      await both('/money/activity', results.map(plus));
      await proof(lt);
      await proof(ph);
    });
    await part('What it costs them, when they ask', async () => {
      const paid = (await at.fills()).reduce((n, f) => n + signed(f.venueFee) + signed(f.builderFee), costs);
      for (const t of [lt, ph]) {
        await visit(t, '/home');
        const said = await t.ask('how much did i pay in fees');
        if (!said.includes(dollars(paid))) fail(`the ${t.size} says “${said.slice(0, 200)}”, and it was ${dollars(paid)}`);
      }
    });
    await part('Which trade was best and which was worst, when they ask', async () => {
      for (const t of [lt, ph])
        for (const [which, coin, made] of [
          ['best', 'SOL', results[0]],
          ['worst', 'ETH', results[1]],
        ]) {
          await visit(t, '/home');
          const said = (await t.ask(`${which} trade`)).replaceAll('\u2060', '');
          const first = said.slice(0, said.indexOf(dollars(made).slice(-3)) + 3);
          if (!first.includes(coin) || !first.includes(plus(made))) fail(`the ${t.size} says “${said.slice(0, 200)}”`);
        }
    });
  },
  /** Their desk follows them. What they hadn't sent doesn't. */
  async 'Tomorrow, elsewhere'({ lt, at, part, proof, elsewhere }) {
    const there = {};
    /** A device they never used, signed in once for the whole row. */
    const on = async (size) => {
      there[size] ??= await elsewhere(size);
      there[size].page.setDefaultTimeout(8_000);
      return there[size];
    };
    const LIST = '[data-box^="watchlist"]';
    await part('Their list and their own line on the chart are there', async () => {
      await visit(lt, '/trade/futures');
      await lt.ask('star AVAX');
      await lt.page.keyboard.press('Enter');
      await visit(lt, '/trade/futures?symbol=BTC-PERP');
      const drawn = await drawsLevel(lt, 'BTC');
      const fresh = await on('laptop');
      await until(
        'the line is there',
        async () => {
          await visit(fresh, '/trade/futures?symbol=BTC-PERP');
          const now = await levels(fresh, 'BTC');
          return (now.length === 1 && now[0] === drawn) || `drawn at ${drawn}, and there ${JSON.stringify(now)}`;
        },
        30_000,
      );
      const list = (await fresh.page.locator(LIST).first().innerText()).split('Most traded')[0];
      if (!/\bAVAX\b/.test(list)) fail(`AVAX is not on the list there: ${list.slice(0, 200)}`);
      await proof(fresh);
    });
    await part('A word of their own is the same trade there, at the new price, and on a new phone', async () => {
      await visit(lt, '/trade/futures');
      await lt.ask('long sol risk $100 stop 132');
      await lt.page.keyboard.press('Control+s');
      await lt.page.getByRole('dialog').last().locator('input').first().waitFor();
      await lt.page.keyboard.type('mornin');
      await lt.page.keyboard.press('Enter');
      await wait(2500);
      // The stop was a fifth below the price, so it is a fifth below the new one.
      await kit.price('SOL', 170);
      for (const t of [await on('laptop'), await on('phone')])
        await until(
          `the ${t.size} there knows the word`,
          async () => {
            await visit(t, t.size === 'phone' ? '/home' : '/trade/futures');
            const said = await t.ask('mornin sol 100');
            return ['Long SOL', '$100', '136.00'].every((one) => said.includes(one)) || said;
          },
          30_000,
        );
      await proof(await on('phone'));
    });
    await part('An order they hadn’t sent is not there, and none was sent', async () => {
      const [laptop, phone] = [await on('laptop'), await on('phone')];
      const sent = await at.entries('LINK');
      await visit(lt, '/trade/futures?symbol=LINK-PERP');
      const size = (t) =>
        t.page
          .getByRole('form', { name: /^Order for / })
          .first()
          .locator('input');
      await size(lt).first().waitFor();
      await lt.page
        .getByRole('textbox', { name: /^(Size|Risk)$/ })
        .first()
        .fill('777');
      await wait(2500);
      await visit(laptop, '/trade/futures?symbol=LINK-PERP');
      await size(laptop).first().waitFor();
      await visit(phone, '/coin/LINK');
      await phone.page.getByRole('button', { name: 'Long', exact: true }).last().tap();
      await sheet(phone).locator('input').first().waitFor();
      await wait(1500);
      for (const t of [laptop, phone]) {
        const typed = await t.page.locator('input').evaluateAll((all) => all.map((one) => one.value));
        if (typed.includes('777')) fail(`the ${t.size} there has the order they hadn’t sent`);
      }
      if ((await at.entries('LINK')) !== sent) fail('an order went out');
    });
    for (const t of Object.values(there)) await t.ctx.close().catch(() => {});
  },
};
