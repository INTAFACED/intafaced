// Open, Find, Study, Walk away and Come back: one account from the morning look to what the night did.
import * as kit from '../kit.mjs';
import { dollars, holds, signed, STOP, until, visit } from '../day.mjs';

const { fail, settlePage, units } = kit;
const AWAY = 'Can I walk away?';
/** Every dollar figure of an answer, in no order. */
const figures = (text) => [...new Set(text.match(/[+−]?\$[\d,]+(?:\.\d+)?/g))].sort().join(' ');
const shut = (t) => t.page.keyboard.press('Escape');

export default {
  /** What they have, what needs them, what comes next. */
  async Open({ lt, ph, at, part, proof, both }) {
    await part('What they have, to the cent, on both', async () => {
      await lt.long('BTC', 500, { stop: false });
      await ph.long('SOL', 500, { stop: 140 });
      await both('/home', [dollars(await at.equity())]);
      await proof(lt);
    });
    await part('What happens by itself next', () => both('/home', ['140.00']));
    await part('The trade without a stop gets one from Home', async () => {
      await proof(ph, '/home');
      await ph.page.getByRole('button', { name: 'Set stop loss', exact: true }).tap();
      const sheet = ph.page.getByRole('dialog').last();
      const review = sheet.getByRole('button', { name: 'Review', exact: true });
      const hold = ph.page.getByRole('button', { name: /^Hold to / }).last();
      await review.or(hold).first().waitFor();
      if (await review.isVisible()) await review.tap();
      await holds(ph);
      await until('BTC has its stop', async () => {
        const [stops, p] = [await at.exits('BTC', STOP), await at.position('BTC')];
        return (stops.length === 1 && units(stops[0].remaining) >= units(p.size)) || `${stops.length} stops`;
      });
    });
  },
  /** The few markets worth a look, in their own words. */
  async Find({ lt, ph, part, proof }) {
    let best;
    await part('The coin that rose most, opened as a chart beside their work', async () => {
      await lt.go('/trade/futures');
      await shut(lt);
      const rows = await lt.page.locator('[data-box="watchlist1"] button').allInnerTexts();
      const risen = rows.flatMap((row) => {
        const [, coin, sign, much] = /^\s*([A-Z\d]+)\s[\s\S]*?([+−])([\d.]+)%/.exec(row) ?? [];
        return coin ? [[coin, (sign === '+' ? 1n : -1n) * units(much)]] : [];
      });
      if (risen.length < 20) fail(`the list has ${risen.length} markets with a move`);
      [[best]] = risen.sort((a, b) => (a[1] < b[1] ? 1 : -1));
      await lt.ask('coins up today');
      await lt.page.keyboard.press('Enter');
      const chart = lt.page.locator('.chart').first();
      await until(`a chart of ${best} stands on the desk`, async () => {
        const shown = await chart.getAttribute('data-market');
        return shown === `${best}-PERP` || `${shown}`;
      });
      await proof(lt);
    });
    await part('The same coin on the phone', async () => {
      await visit(ph, '/home');
      const answer = await ph.ask('coins up more than 5%');
      const less = (answer.match(/\+[\d.]+%/g) ?? []).filter((one) => units(one.slice(1, -1)) <= units('5'));
      if (less.length) fail(`it also names what rose ${less.join(' ')}`);
      await proof(ph);
      await ph.page
        .getByRole('button', { name: /^Open / })
        .last()
        .tap();
      await until(`the page of ${best} opens`, async () => new URL(ph.page.url()).pathname === `/coin/${best}` || ph.page.url());
    });
    await part('“rsi below 40” opens as a scan, and the charts stay', async () => {
      await visit(lt, '/trade/futures');
      const charts = await lt.page.locator('.chart').count();
      await lt.ask('rsi below 40');
      await lt.page.keyboard.press('Enter');
      const scan = lt.page.locator('[data-box^="scanner"]').first();
      await scan.waitFor();
      const now = await lt.page.locator('.chart').count();
      if (now < charts) fail(`${charts} charts stood there, and now ${now}`);
    });
  },
  /** Charts, their own levels, and the order they were writing. */
  async Study({ lt, ph, at, part, proof, shows }) {
    const kept = () =>
      lt.page.evaluate(() => {
        const key = Object.keys(localStorage).find((k) => k.endsWith('desk:drawings:BTC-PERP'));
        return JSON.parse(localStorage.getItem(key) ?? '[]').flatMap((one) => (one.shape === 'level' ? one.at.map(({ p }) => p) : []));
      });
    await part('Their own level is still there after a reload', async () => {
      await visit(lt, '/trade/futures?symbol=BTC-PERP');
      const box = lt.page.locator('[data-box="chart1"]');
      await box.getByRole('button', { name: 'Draw', exact: true }).click();
      await box.getByRole('button', { name: 'Level', exact: true }).click();
      const at = await box.locator('canvas[role="application"]').first().boundingBox();
      await lt.page.mouse.click(at.x + at.width / 2, at.y + at.height / 3);
      await until('the level is kept', async () => (await kept()).length === 1 || JSON.stringify(await kept()));
      const [drawn] = await kept();
      await lt.page.reload();
      await settlePage(lt.page);
      const now = await kept();
      if (now.length !== 1 || now[0] !== drawn) fail(`drawn at ${drawn}, and after the reload ${JSON.stringify(now)}`);
      await proof(lt);
    });
    await part('A half-written order waits while they look elsewhere, and through a reload', async () => {
      const form = lt.page.getByRole('form', { name: /^Order for / }).first();
      const written = { Size: '777', 'Stop loss price': '57777' };
      const box = (name) => form.getByRole('textbox', { name, exact: true });
      const stands = async (when) => {
        for (const [name, value] of Object.entries(written))
          await until(`${name} is there ${when}`, async () => (await box(name).inputValue()) === value || 'not yet');
      };
      for (const [name, value] of Object.entries(written)) await box(name).fill(value);
      await lt.go('/home');
      await lt.go('/trade/futures');
      await stands('after Home');
      await lt.page.reload();
      await stands('after a reload');
      await form.getByRole('button', { name: 'Start again' }).click();
    });
    await part('On the phone it waits behind its closed sheet, and through a reload', async () => {
      const amount = () => ph.page.getByRole('dialog').last().locator('input').first();
      const opens = async () => {
        await visit(ph, '/coin/LINK');
        await ph.page.getByRole('button', { name: 'Long', exact: true }).last().tap();
        await amount().waitFor();
      };
      await opens();
      await amount().fill('77');
      await ph.page.getByRole('dialog').last().getByRole('button', { name: /close/i }).first().tap();
      await ph.page.getByRole('button', { name: 'Long', exact: true }).last().tap();
      for (const when of ['after its sheet was closed', 'after a reload']) {
        await until(`77 is there ${when}`, async () => (await amount().inputValue()) === '77' || 'not yet');
        if (when !== 'after a reload') await opens();
      }
      await ph.page.getByRole('button', { name: 'Start again' }).last().tap();
    });
    await part('Their trade and its stop on the chart in their hand', async () => {
      const [stop] = await at.exits('BTC', STOP);
      await shows(ph, '/coin/BTC', [Number(stop.trigger.price).toLocaleString('en-US')]);
      await proof(ph);
    });
  },
  /** "Can I leave?" answered, and the night does what it said. */
  async 'Walk away'({ lt, ph, at, part, proof }) {
    const asked = async (t) => {
      await visit(t, '/home');
      return t.ask(AWAY);
    };
    await part('The same answer on both, with the trade that has no stop', async () => {
      await lt.long('ETH', 500, { stop: false });
      await until(
        'both give the same figures',
        async () => {
          const [a, b] = [await asked(lt), await asked(ph)];
          const [laptop, phone] = [figures(a), figures(b)];
          if (laptop && laptop === phone && [a, b].every((x) => x.includes('ETH'))) return true;
          return `laptop ${laptop}, phone ${phone}. ${a} ## ${b}`;
        },
        20_000,
      );
      await proof(ph);
    });
    await part('The stop it offers stands at the exchange after one hold', async () => {
      await asked(lt);
      await proof(lt);
      await lt.page.keyboard.press('Enter');
      await lt.page
        .getByRole('dialog')
        .last()
        .getByRole('button', { name: /^Review/ })
        .click();
      await holds(lt);
      await until('ETH has its stop', async () => (await at.exits('ETH', STOP)).length === 1 || 'no stop');
    });
    await part('In the night a stop goes off by itself, and only that one', async () => {
      await kit.price('SOL', 139);
      await until('SOL is closed', async () => !(await at.position('SOL')) || 'SOL is still open', 30_000);
      for (const coin of ['BTC', 'ETH'])
        if (!(await at.position(coin)) || (await at.exits(coin, STOP)).length !== 1) fail(`${coin} is not as they left it`);
    });
  },
  /** What happened while they were gone, to the cent. */
  async 'Come back'({ lt, ph, at, part, proof, both }) {
    await part('What the night cost, the same on both', async () => {
      const cost = (await at.fills())
        .filter((f) => f.symbol === 'SOL-PERP')
        .reduce((n, f) => n + signed(f.realisedPnl ?? '0') - signed(f.venueFee) - signed(f.builderFee), 0n);
      if (cost >= 0n) fail(`the stop cost ${dollars(cost)}`);
      await both('/money/activity', [dollars(cost)]);
      await proof(lt);
      await proof(ph);
    });
    await part('What is left, to the cent, on both', async () => both('/home', [dollars(await at.equity())]));
  },
};
