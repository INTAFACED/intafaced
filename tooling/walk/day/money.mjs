// Get paid by it and Live on it: what one win is good for outside trading. Every amount is read on both sides: where it left and where it came in.
// Parts of it open on the beta one after the other. Each asks this very version whether the beta would have it, so nobody has to tell this file.
import { execFileSync, fork } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, openSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as kit from '../kit.mjs';
import { awayFromTheHour, losesTheAnswer, signed, until } from '../day.mjs';

const { fail, here, settlePage, units, wait } = kit;
/** One life with money (tooling/life) knows the bank, the card company and the network of this machine. Read from the version that is walked. */
const life = (file) => import(path.join(process.cwd(), 'tooling/life', file));
const CENT = 10n ** 16n;
const down = (n) => n - (n % CENT);
/** An amount to the cent as the app writes it, without the sign of a dollar. */
const money = (n) => `${(n / 10n ** 18n).toLocaleString('en-US')}.${String((n / CENT) % 100n).padStart(2, '0')}`;
const text = (t) => t.page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
const button = (t, name) => t.page.getByRole('button', { name }).last();
const open = async (t, room) => (await t.page.goto(kit.PUBLIC + room), settlePage(t.page));
const exactly = (what, is, should) => is === should || fail(`${what}: $${money(is)} and not $${money(should)}`);
/** The amount a review says behind one of its words. */
const saidAs = (words, name) =>
  units(new RegExp(`\\b${name} \\$([\\d,]+(?:\\.\\d+)?)`).exec(words)?.[1]) ?? fail(`no "${name}" in: ${words}`);

/** What the beta would run in this version: the settings its bank gets, and its rooms. */
function onTheBeta() {
  const ask = `for (const name of Object.keys(process.env)) if (name.startsWith('LOCAL_STACK_')) delete process.env[name];
const { stackEnv } = await import(process.cwd() + '/tooling/beta/beta-host.mjs');
Object.assign(process.env, stackEnv({ state: ${JSON.stringify(here.state)} }, {}, false, null));
const { localTestServiceEnvs } = await import(process.cwd() + '/tooling/scripts/local-test-stack.mjs');
const { onBeta, ROOMS } = await import(process.cwd() + '/tooling/beta/beta-rooms-list.mjs');
const bank = Object.entries(localTestServiceEnvs().find((one) => one.name === 'bank').env).filter(([name]) => /^RAIL_|^BANK_WEEKLY/.test(name));
const open = onBeta().map((room) => room.name);
const waits = ROOMS.filter((room) => !open.includes(room.name)).map((room) => [room.name, room.waitsOnBeta ?? 'another part it needs waits']);
console.log('\\n' + JSON.stringify({ bank: Object.fromEntries(bank), waits: Object.fromEntries(waits) }));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', ask], { encoding: 'utf8' }).trim().split('\n').at(-1));
}

/** Pretend firms that the beta starts beside its bank and a walk's machine doesn't: the bank here gets them under the same names. */
async function withFirm(w, rail) {
  const is = (name) => name.startsWith('RAIL_BANK');
  const mine = Object.fromEntries(Object.entries(rail).filter(([name]) => is(name)));
  const file = mine.RAIL_BANK_SECRET_FILE;
  if (file) {
    if (!existsSync(file)) writeFileSync(file, randomBytes(32), { mode: 0o600 });
    const log = openSync(path.join(here.state, 'logs', 'day-transfer-bank.log'), 'a');
    const env = { PATH: process.env.PATH, APP_ENV: 'test', ...mine, TEST_BANK_FILE: file.replace(/\.signing$/, '.sqlite') };
    fork(path.resolve('packages/pretend-rails/src/bank.mjs'), { env, stdio: ['ignore', log, log, 'ipc'] }).unref();
    await w.until('the other bank answers', async () => (await w.answered(`${mine.RAIL_BANK_URL}/health`)).status === 200);
  }
  await w.startRails();
  await w.restartBank();
  if (!file) return;
  const { env } = globalThis.lifeRuns.bank;
  for (const name of Object.keys(env)) if (is(name)) delete env[name];
  Object.assign(env, mine);
  await w.restartBank();
}

/** The same person as the bank knows them, and their Spending: opened by the tool that opens it for everybody who is invited. */
async function banked(t) {
  const w = await life('world.mjs');
  const me = w.person(t, 'me');
  await open(t, '/money');
  await until('the bank knows who asks', async () => Boolean(me.id));
  await w.tool('/set', { owner: me.id, custody: 'off' });
  const standing = async () => {
    const { status, body } = await w.tool('/standing', { owner: me.id, open: true });
    return status === 200 ? body : fail(`the bank answered ${status} about Spending`);
  };
  await until('Spending is open', async () => Boolean(await standing()), 40_000);
  return { w, me, standing, free: async () => units((await standing()).free) };
}

/** Pays somebody from the line of the Pay room, up to the button that is held. */
async function says(t, line, press) {
  await open(t, '/my/pay');
  const box = t.page.getByRole('textbox', { name: 'Who or what you pay' });
  await box.fill(line);
  await box.press('Enter');
  await button(t, press).click();
}
const hold = (t, name = /^Hold to/) => button(t, name).click({ delay: 1300 });

export default {
  /** The win covers the rent, and this much is left. */
  async 'Get paid by it'({ lt, ph, at, part, proof, both }) {
    if (!onTheBeta().bank.BANK_WEEKLY_PAYDAY)
      return part('The win covers the rent, and this much is left', () => 'the beta’s bank sets no bills aside yet');
    const rent = units('150');
    const { me, standing, free } = await banked(lt);
    let out = null;
    let arrives = null;
    await part('The rent is written down, and it waits', async () => {
      await open(lt, '/money');
      await lt.page
        .getByRole('button', { name: /^Pay yourself/ })
        .first()
        .click();
      await lt.page.getByText('Set aside a bill').click();
      const box = (name) => lt.page.getByRole('textbox', { name, exact: true });
      await box('Bill name').fill('Rent');
      await box('Bill in dollars').fill('150');
      await box('Due date (UTC)').fill(new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10));
      await button(lt, 'Review bill').click();
      await button(lt, 'Confirm').click();
      await until('the bank has one bill of $150', async () => {
        const { bills } = await me.read('payYourself.summary');
        return (bills.length === 1 && units(bills[0].amount) === rent && bills[0].stage === 'waiting') || JSON.stringify(bills);
      });
    });
    await part('What the win pays for, said to the cent', async () => {
      await awayFromTheHour();
      await lt.long('BTC', 6000, { stop: false });
      await kit.price('BTC', 62_000);
      await lt.close('BTC');
      const net = (await at.fills()).reduce((n, f) => n + signed(f.realisedPnl ?? '0') - signed(f.venueFee) - signed(f.builderFee), 0n);
      out = down(net);
      const words = ['Pay myself', `Rent, $${money(rent)}`, `leaves you $${money(out - units('1') - rent)}`];
      await until('the win says what it covers', async () => {
        const said = await lt.ask('pay myself');
        return words.every((one) => said.includes(one)) || said;
      });
      await proof(lt);
    });
    await part('It leaves trading once, also when the answer gets lost', async () => {
      const before = await at.equity();
      await lt.page.keyboard.press('Enter');
      const go = button(lt, /^Hold to move/);
      await go.waitFor();
      const review = await text(lt);
      arrives = saidAs(review, 'Arrives');
      exactly('the review lets go', saidAs(review, 'Leaves'), out);
      exactly('the review’s own sum', saidAs(review, 'Fee') + arrives, out);
      await losesTheAnswer(
        lt,
        async () => (await at.equity()) < before,
        () => hold(lt, /^Hold to move/),
      );
      await until('the dollars are on their way', async () => units((await standing()).seen) > 0n, 40_000);
      exactly('trading let go of', before - (await at.equity()), out);
    });
    await part('The rent is set aside, and the rest is theirs, on both', async () => {
      await until('the bank set the rent aside', async () => (await standing()).reservedBills === true || 'not yet', 150_000);
      const now = await standing();
      const held = now.commitments.spaces.reduce((n, [, amount]) => n + units(amount), 0n);
      exactly('in Spending came', units(now.seen), arrives);
      exactly('set aside for the rent', held, rent);
      exactly('left', await free(), arrives - rent);
      await both('/money', [`$${money(arrives - rent)}`, `$${money(rent)} is set aside for Rent`]);
      await proof(ph);
      await proof(lt);
    });
  },

  /** They pay a friend, a shop and a bill, and get paid themselves. */
  async 'Live on it'({ lt, ph, at, part, proof, both, user }) {
    const { bank, waits } = onTheBeta();
    const { w, me, standing, free } = await banked(lt);
    const inWallet = async (of) => (await w.onChain(of)) * 10n ** 12n;
    const friend = await kit.another('phone', 'friend');
    const between = async (from, to) => (await w.transfers(from)).filter((one) => one.from === from && one.to === to);
    let name = null;
    await part('From trading to their own wallet', async () => {
      const trading = await at.equity();
      const wallet = await inWallet(user());
      const review = await lt.out(301, { send: false });
      const [fee, arrives] = [saidAs(review, 'Fee'), saidAs(review, 'Arrives')];
      await lt.out(301);
      await until('the dollars are in the wallet', async () => (await inWallet(user())) > wallet, 40_000);
      exactly('trading let go of', trading - (await at.equity()), units('301'));
      exactly('in the wallet came', (await inWallet(user())) - wallet, arrives);
      exactly('the fee', units('301') - arrives, fee);
    });
    await part('A friend, and the answer gets lost', async () => {
      await open(friend, '/my/pay');
      await until('the friend has a name', async () => Boolean((name = /@(\w{3,32})/.exec(await text(friend))?.[1])));
      const mine = await inWallet(user());
      const theirs = await inWallet(friend.user);
      await says(lt, `@${name} 25 dinner`, /^Review/);
      const review = await text(lt);
      if (!review.includes('$25.00')) fail(`the review doesn’t say $25.00: ${review}`);
      const sent = async () => (await between(user(), friend.user)).length > 0;
      await losesTheAnswer(
        lt,
        async () => true,
        () => hold(lt),
        '*/people-pay/v1/payments/*/sign*',
      );
      await until('the friend has it', sent, 40_000);
      await open(lt, '/my/pay');
      await wait(3000);
      const all = await between(user(), friend.user);
      if (all.length !== 1) fail(`it went out ${all.length} times`);
      exactly('the friend got', (await inWallet(friend.user)) - theirs, units('25'));
      exactly('the wallet paid', mine - (await inWallet(user())), units('25'));
      await until(
        'the friend sees it',
        async () => (await text(friend)).includes('+$25.00') || (await open(friend, '/my/pay'), 'not yet'),
        30_000,
      );
    });
    await part('They ask from the phone, and the friend pays', async () => {
      if (!name) fail('nobody to ask');
      await friend.out(50);
      await until('the friend has dollars', async () => (await inWallet(friend.user)) > units('40'), 40_000);
      const mine = await inWallet(user());
      const theirs = await inWallet(friend.user);
      await says(ph, `ask @${name} for 24`, /^Ask @/);
      await open(friend, '/my/pay');
      await button(friend, /^Pay \$24/).click();
      await hold(friend);
      await until('the dollars came', async () => (await inWallet(user())) > mine, 40_000);
      exactly('the wallet got', (await inWallet(user())) - mine, units('24'));
      exactly('the friend paid', theirs - (await inWallet(friend.user)), units('24'));
      await both('/money', [`$${money(await inWallet(user()))}`]);
      await proof(ph, '/my/pay');
      await proof(lt, '/my/pay');
    });
    const shops = Boolean(bank.RAIL_ISSUER);
    const bills = Boolean(bank.RAIL_BANK);
    if (shops || bills)
      await part('Spending has dollars', async () => {
        await withFirm(w, bank);
        const before = await free();
        await w.tool('/fund', { owner: me.id, fundId: `day:${me.id}`, assetId: 'USDC', amount: '60' });
        await until('they are free', async () => (await free()) === before + units('60') || (await standing()).free, 120_000);
      });
    await part('A shop, with their card', async () => {
      if (!shops) return 'the beta has no card company yet';
      const { takeCard } = await life('steps.mjs');
      const shop = w.person(friend, 'shop');
      await open(friend, '/my/pay');
      await until('the bank knows the shop', async () => Boolean(shop.id));
      await takeCard(me);
      const bill = { id: randomUUID(), shop: 'Warung', category: '5814', minor: '1275' };
      await shop.write('cards.openBill', bill);
      const before = await free();
      await open(ph, `/my/pay/bill/${bill.id}`);
      await losesTheAnswer(
        ph,
        async () => true,
        () => hold(ph, /^Hold to pay/),
        '*/bank/trpc/cards.payBill*',
      );
      await until('the shop has it', async () => (await shop.read('cards.bill', { id: bill.id })).state === 'paid' || 'not paid');
      const took = (await w.cardFirm()).filter((one) => one.is === 'cleared' && one.ask === `bill-${bill.id}`);
      if (took.length !== 1) fail(`the card company took it ${took.length} times`);
      exactly('the shop got', BigInt(took[0].minor) * CENT, units('12.75'));
      exactly('Spending paid', before - (await free()), units('12.75'));
      await open(ph, `/my/pay/bill/${bill.id}`);
      await until('the phone says so', async () => /\$12\.75 Paid/.test(await text(ph)) || text(ph));
      await proof(ph);
    });
    await part('A bill, by bank transfer', async () => {
      if (!bills) return 'the beta’s bank sends nothing to other banks yet';
      const before = await free();
      const due = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
      const to = ['From: Test Apartment', 'Account: 0000000001', 'Routing number: 000000000'];
      await until(
        'the bank takes a bill',
        async () => {
          await open(lt, '/my/pay/invoice/new');
          return lt.page.getByLabel('Original invoice').isVisible();
        },
        60_000,
      );
      await lt.page.getByLabel('Original invoice').fill([...to, 'Total: USD 8.00', `Due date: ${due}`, 'Invoice: DAY-1'].join('\n'));
      await button(lt, 'Check account with bank').click();
      await losesTheAnswer(
        lt,
        async () => true,
        () => hold(lt, /^Hold to pay/),
        '*/bank/trpc/bankPay.schedule*',
      );
      const order = async () => (await me.read('bankPay.orders')).filter((one) => one.reference === 'DAY-1');
      await until('the other bank has it', async () => (await order())[0]?.stage === 'arrived' || JSON.stringify(await order()), 90_000);
      const all = await order();
      if (all.length !== 1) fail(`it went out ${all.length} times`);
      exactly('the landlord got', BigInt(all[0].minor) * CENT, units('8'));
      exactly('Spending paid', before - (await free()), units('8'));
      await proof(lt, '/my/pay');
    });
    await part('A stranger, by a link', async () => {
      if (waits['get-paid']) return `Get paid: ${waits['get-paid']}`;
      await kit.room('get-paid');
      const { buy } = await life('parts.mjs');
      await open(lt, '/my/get-paid');
      const box = lt.page.getByRole('textbox', { name: /^What you sell/ });
      await box.fill('One hour 40');
      await box.press('Enter');
      let code = null;
      await until('the link is there', async () => Boolean((code = /\/pay\/([\w-]+)/.exec(await text(lt))?.[1])));
      const before = await inWallet(user());
      const many = (await w.transfers(user())).length;
      await buy(code, '40');
      await until('the dollars came', async () => (await inWallet(user())) > before, 40_000);
      exactly('the wallet got', (await inWallet(user())) - before, units('40'));
      const came = (await w.transfers(user())).length - many;
      if (came !== 1) fail(`it came ${came} times`);
      await until(
        'the page says who paid',
        async () => (await text(lt)).includes('$40') && !/Nobody has paid yet/.test(await text(lt)),
        30_000,
      );
      await proof(lt);
    });
  },
};
