// Learn and Tomorrow, elsewhere: what the trades taught, and the same person at a computer and a phone they never used.
import * as kit from '../kit.mjs';
import { awayFromTheHour, dollars, signed, until } from '../day.mjs';

const { fail, settlePage, wait } = kit;
const withSign = (n) => (n > 0n ? '+' : '') + dollars(n);
const NAME = 'Day one';
const WORD = 'dayone';

export default {
  /** What they earn by, and what costs them. */
  async Learn({ lt, ph, at, part, proof, shows }) {
    const sums = async () => {
      const all = (await at.fills()).map((f) => ({
        coin: f.symbol.replace('-PERP', ''),
        made: signed(f.realisedPnl ?? '0'),
        fee: signed(f.venueFee) + signed(f.builderFee),
      }));
      const sum = (some, of) => some.reduce((n, one) => n + of(one), 0n);
      const net = (coin) =>
        sum(
          all.filter((one) => one.coin === coin),
          (one) => one.made - one.fee,
        );
      return { net, made: sum(all, (one) => one.made), fees: sum(all, (one) => one.fee), all: sum(all, (one) => one.made - one.fee) };
    };
    await part('A win and a loss', async () => {
      await awayFromTheHour();
      await lt.long('BTC', 6000, { stop: false });
      await kit.price('BTC', 62_000);
      await lt.close('BTC');
      await ph.short('ETH', 5000, { stop: false });
      await kit.price('ETH', 3050);
      await ph.close('ETH');
      const { net, all } = await sums();
      if (!(net('BTC') > 0n && net('ETH') < 0n)) fail(`BTC made ${dollars(net('BTC'))} and ETH ${dollars(net('ETH'))}`);
      const equity = await at.equity();
      if (equity !== kit.units('10000') + all) fail(`the exchange has ${dollars(equity)}, and the trades made ${dollars(all)}`);
    });
    await part('What each coin brought, every fee inside, on both', async () => {
      const { net, made, fees, all } = await sums();
      const coins = [withSign(net('BTC')), withSign(net('ETH')), withSign(all)];
      await shows(lt, '/money/activity', [...coins, withSign(made), dollars(-fees)]);
      await shows(ph, '/money/activity', coins);
      await proof(lt);
      await proof(ph);
    });
    await part('What it cost, asked in one line, on both', async () => {
      const { fees } = await sums();
      for (const t of [lt, ph]) {
        await t.go('/home');
        await until(`the ${t.size} answers with ${dollars(fees)}`, async () => {
          const said = await t.ask('fees this month');
          return said.includes(dollars(fees)) || said;
        });
      }
    });
  },

  /** Their desk, lists and words on another computer. */
  async 'Tomorrow, elsewhere'({ lt, at, part, proof, elsewhere, shows }) {
    const { page } = lt;
    const button = (t, name) => t.page.getByRole('button', { name }).filter({ visible: true });
    await part('A desk, a list and a word of their own', async () => {
      await page.goto(`${kit.PUBLIC}/trade/futures?symbol=BTC-PERP`);
      await settlePage(page);
      await button(lt, 'Manage watchlists').click();
      await page.getByRole('textbox', { name: 'List name' }).fill(NAME);
      await button(lt, 'New list').click();
      await button(lt, /^Add BTC/).click();
      await button(lt, 'Remove BTC-PERP').waitFor();
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Desks', exact: true }).click();
      await page.getByRole('textbox', { name: 'Name for this desk' }).fill(NAME);
      await button(lt, /^Save/).last().click();
      await page.getByRole('button', { name: NAME, exact: true }).first().waitFor();
      await lt.ask('long btc 250.01 stop 58000');
      await page.keyboard.press('Control+s');
      await page.getByRole('textbox', { name: 'Word' }).fill(WORD);
      await button(lt, /^Save/).last().click();
      // What changed goes to the account a second and a half after the last press.
      await wait(3000);
    });
    /** The word opens the order as it was written down, and nothing is sent by it. */
    const reads = (t) =>
      until(`the ${t.size} knows the word`, async () => {
        const said = await t.ask(WORD);
        return (said.includes('$250.01') && said.includes('58,000')) || said;
      });
    const sent = async () => (await at.fills()).length;
    const before = await sent();
    await part('Another computer has all three, and the same money', async () => {
      const t = await elsewhere('laptop');
      await shows(t, '/home', [dollars(await at.equity())]);
      await t.page.goto(`${kit.PUBLIC}/trade/futures`);
      await settlePage(t.page);
      await t.page.getByRole('button', { name: NAME, exact: true }).first().waitFor();
      await button(t, 'Manage watchlists').click();
      await until('the list is there', async () => {
        const all = await t.page.getByRole('combobox').evaluateAll((some) => some.map((one) => one.textContent).join(' '));
        return all.includes(NAME) || all;
      });
      await t.page.keyboard.press('Escape');
      await reads(t);
      await proof(t);
    });
    await part('Another phone knows the word and the same money', async () => {
      const t = await elsewhere('phone');
      await shows(t, '/home', [dollars(await at.equity())]);
      await reads(t);
      await proof(t);
      if ((await sent()) !== before) fail('a word sent an order');
    });
  },
};
