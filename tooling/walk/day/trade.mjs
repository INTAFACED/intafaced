// Size, Enter, Protect and Manage: one account, and each row goes on with the trades of the one before.
import * as kit from '../kit.mjs';
import { bySentence, dollars, holds, losesTheAnswer, near, recorded, signed, STOP, TARGET, times, until, visit } from '../day.mjs';

const { fail, hour, units, wait } = kit;

export default {
  /** They say what they can lose, and it is never more than that at the stop. */
  async Size({ lt, ph, at, part, proof }) {
    const fits = async (coin, stop, risk) => {
      await until(`${coin} is open with its stop`, async () =>
        Boolean((await at.position(coin)) && (await at.exits(coin, STOP)).length === 1),
      );
      const p = await at.position(coin);
      const size = units(p.size);
      const entry = units(p.entryPrice);
      const paid = (await at.fills())
        .filter((f) => f.symbol === `${coin}-PERP`)
        .reduce((n, f) => n + signed(f.venueFee) + signed(f.builderFee), 0n);
      const loses = times(size, entry - units(stop)) + 2n * paid;
      const most = units(risk);
      if (loses > most || loses < (most * 3n) / 4n) fail(`${coin} loses ${dollars(loses)} at its stop, and they said $${risk}`);
    };
    await part('On the laptop, in one sentence', async () => {
      await bySentence(lt, 'long btc risk $100 stop 58000');
      await fits('BTC', '58000', '100');
      await proof(lt, '/trade/futures?symbol=BTC-PERP');
    });
    await part('On the phone, by what they can lose', async () => {
      await bySentence(ph, 'long eth risk $50 stop 2900');
      await fits('ETH', '2900', '50');
      await proof(ph, '/coin/ETH');
    });
  },
  /** It goes out once, exactly as read, with its stop. */
  async Enter({ lt, ph, at, part, proof }) {
    await part('At market, pressed twice and with the answer lost', async () => {
      await losesTheAnswer(
        lt,
        async () => (await at.entries('SOL')) > 0,
        () => lt.long('SOL', 600, { stop: 140 }),
      );
      await until('the order has its stop', async () => (await at.exits('SOL', STOP)).length === 1 || 'no stop');
      await visit(lt, '/trade/futures');
      await wait(2000);
      const many = await at.entries('SOL');
      if (many !== 1) fail(`${many} orders went out`);
      await proof(lt, '/trade/futures?symbol=SOL-PERP');
    });
    await part('At a price, from the phone', async () => {
      await ph.long('XRP', 300, { limit: 2, stop: 1.9 });
      const [one, ...more] = await at.waiting('XRP');
      if (more.length || !one || units(one.price) !== units('2') || units(one.remaining) !== units('150'))
        fail(`waiting: ${JSON.stringify([one, ...more].map((o) => [o?.remaining, o?.price]))}`);
      await proof(ph, '/coin/XRP');
    });
  },
  /** What covers the trade is at the exchange, and both devices say the same. */
  async Protect({ lt, ph, at, part, proof, shows }) {
    await part('A stop moved on the laptop, read on the phone', async () => {
      const f = await recorded('next-front.mjs');
      await lt.go('/trade/futures');
      const move = await f.anotherStop(lt.page, 'BTC-PERP', '59000');
      const { sends, words } = await f.review(move);
      if (!sends) fail(words);
      await f.send(move);
      await until('one stop at 59,000 covers all of it', async () => {
        const all = await at.exits('BTC', STOP);
        const p = await at.position('BTC');
        return (
          (all.length === 1 && units(all[0].trigger.price) === units('59000') && units(all[0].remaining) >= units(p.size)) ||
          JSON.stringify(all)
        );
      });
      await shows(ph, '/coin/BTC', ['59,000']);
      await proof(ph);
    });
    await part('A stop moved on the phone, read on the laptop', async () => {
      await visit(ph, '/coin/ETH');
      await ph.page.getByRole('button', { name: /^Move (stop loss|auto-)/i }).tap();
      const sheet = ph.page.getByRole('dialog').last();
      await sheet.getByRole('button', { name: 'At a price', exact: true }).tap();
      await sheet.getByRole('textbox').first().fill('2950');
      await sheet.getByRole('button').last().tap();
      await holds(ph);
      await until('one stop at 2,950', async () => {
        const all = await at.exits('ETH', STOP);
        return (all.length === 1 && units(all[0].trigger.price) === units('2950')) || JSON.stringify(all.map((o) => o.trigger.price));
      });
      await shows(lt, '/trade/futures?symbol=ETH-PERP', ['2,950']);
    });
    await part('Two targets that never close more than the trade', async () => {
      await lt.go('/trade/futures');
      const form = lt.page.getByRole('form', { name: /^Order for / });
      await lt.long('LINK', 400, { stop: 19, target: 22, send: false }).catch(() => {});
      await lt.page.keyboard.press('Escape');
      await form.getByRole('button', { name: '+ Another target', exact: true }).click();
      await form.getByRole('textbox', { name: 'Take profit 2', exact: true }).fill('24');
      await form.locator('button[type="submit"]').click();
      await lt.page
        .getByRole('button', { name: /^Confirm/ })
        .last()
        .click();
      await until('two targets and one stop', async () => {
        const [aims, stops, p] = [await at.exits('LINK', TARGET), await at.exits('LINK', STOP), await at.position('LINK')];
        const sum = aims.reduce((n, o) => n + units(o.remaining), 0n);
        return (aims.length === 2 && stops.length === 1 && p && sum === units(p.size)) || `${aims.length} targets, ${stops.length} stops`;
      });
      await proof(lt, '/trade/futures?symbol=LINK-PERP');
    });
  },
  /** One press or one thumb, and it can only do what it says. */
  async Manage({ lt, ph, at, part, both }) {
    const halved = async (t, coin) => {
      const before = units((await at.position(coin)).size);
      await t.close(coin, { half: true });
      const left = units((await at.position(coin))?.size ?? '0');
      if (!near(left, before / 2n, before / 50n)) fail(`half of ${before} left ${left}`);
    };
    // Each walk holds a trade over a full hour, so the sum at the end never depends on the clock (#21823).
    await hour('BTC');
    await part('Half, from the laptop', () => halved(lt, 'BTC'));
    await part('Half, from the phone', () => halved(ph, 'ETH'));
    await part('A trade from the laptop closed on the phone', async () => {
      await ph.close('SOL');
      if (await at.position('SOL')) fail('SOL is still open');
    });
    await part('Close all at once, and nothing is left behind', async () => {
      await lt.go('/trade/futures');
      await lt.page.keyboard.press('Escape');
      await lt.page.getByRole('button', { name: 'Close all', exact: true }).first().click();
      await lt.page.getByRole('button', { name: /^Confirm close all/ }).click();
      await until('nothing is open', async () => {
        for (const coin of ['BTC', 'ETH', 'LINK'])
          if ((await at.position(coin)) || (await at.exits(coin, STOP)).length) return `${coin} is there`;
        return true;
      });
    });
    await part('An order that waits is taken back', async () => {
      const f = await recorded('next-front.mjs');
      const off = f.cancel(lt.page, '2');
      const { sends, words } = await f.review(off);
      if (!sends) fail(words);
      await f.send(off);
      await until('nothing waits', async () => (await at.waiting('XRP')).length === 0 || 'it still waits');
    });
    await part('What is left, to the cent, on both', async () => {
      const made = (await at.fills()).reduce((n, f) => n + signed(f.realisedPnl ?? '0') - signed(f.venueFee) - signed(f.builderFee), 0n);
      const held = (await at.funding()).reduce((n, f) => n + signed(f.amount), 0n);
      if (!held) fail('a full hour passed with BTC open, and no funding is on record');
      const equity = await at.equity();
      if (equity !== units('10000') + made + held)
        fail(`the exchange has ${dollars(equity)}, the trades made ${dollars(made)} and their funding ${dollars(held)}`);
      await both('/home', [dollars(equity)]);
    });
  },
};
