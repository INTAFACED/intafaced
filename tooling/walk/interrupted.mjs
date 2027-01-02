// One trader's day where things go wrong, on one account: the answer to a payment gets lost, an assistant is sent away while it waits for a yes, the
// sign-in service restarts, and the same person comes back on devices they never used. The rows that go well are those of day/after.mjs.
// Main walks it again after a change that can reach it (tooling/ci/recovery-pick.mjs), on a machine and a practice stack of its own. By hand, and
// never beside the beta: a file with `return kit.interrupted({ home, user: () => user, who: t.who, print })` for
// `walk.mjs run <file> --branch <pushed branch> --own-prices`. With `fault: 'paid twice'` or `fault: 'stop gone'` something wrong really happens
// before they come back, and the walk has to end red.
//
// Three clocks, never mixed: every minute here is a real one; prices are set by hand at the practice exchange and move none of them; "elsewhere" is a
// new sign-in in an empty browser, and no night went by. Nobody's clock is changed.
import { execFile, spawn } from 'node:child_process';
import { connect } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import * as kit from './kit.mjs';
import * as after from './day/after.mjs';
import { day, dollars, holds, losesTheAnswer, until, visit } from './day.mjs';
import { exact, holdsBelong, movement } from './reckon.mjs';
import { heldFor, isPaid, reserved, sheetOf } from './settled.mjs';

const { fail, units } = kit;
const app = (file) => import(pathToFileURL(path.resolve(file)).href);
const { GATE_URL, STACK_PORTS } = await app('tooling/scripts/local-test-facts.mjs');
const STACK = path.resolve('tooling/scripts/local-test-stack.mjs');
const SIGN = '*/people-pay/v1/payments/*/sign*';
/** What is paid beside the day's own payments, each amount once, so that one of them is found by it. */
const LOST = '2.35';
const ASKED = '7.35';
const PENDING = '8.45';
const words = (t) => t.page.evaluate(() => document.body.innerText);
const button = (t, name) => t.page.getByRole('button', { name, exact: typeof name === 'string' });

/**
 * The program an owner downloads from "Your AI", run as their assistant would run it. It asks the same address as the app, which is a name of this
 * machine alone. Its six words are compared here and never printed, and no picture is taken while they are on the screen.
 */
async function assistant(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'assistant-'));
  const file = path.join(dir, 'assistant.mjs');
  const door = path.join(dir, 'door.mjs');
  let child;
  const ends = () => {
    child?.kill();
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    await visit(t, '/my/ai/new');
    const start = button(t, 'Connect your assistant');
    await start.waitFor();
    const [download] = await Promise.all([t.page.waitForEvent('download'), start.click()]);
    await download.saveAs(file);
    writeFileSync(
      door,
      `import https from 'node:https';
const [host, port] = process.env.DOOR.split(':');
globalThis.fetch = (at, { method, headers, body }) => new Promise((ok, no) => {
  const url = new URL(at);
  const more = { host: url.host, 'content-length': Buffer.byteLength(body) };
  https.request({ host, port, servername: url.hostname, ca: process.env.CERT, path: url.pathname, method, headers: { ...headers, ...more } }, async (r) =>
    ok(new Response(Buffer.concat(await r.toArray()), { status: r.statusCode }))).on('error', no).end(body);
});
`,
    );
    child = spawn(process.execPath, ['--import', pathToFileURL(door).href, file], {
      env: { PATH: process.env.PATH, DOOR: kit.here.door, CERT: kit.here.cert },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let id = 0;
    const ask = async (name, args = {}) => {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })}\n`);
      const { value } = await kit.within(15_000, lines.next(), `the assistant's program does not answer to ${name}`);
      return JSON.parse(JSON.parse(value).result.content[0].text);
    };
    const { match } = await ask('access');
    const shown = t.page.locator('.ai-words li');
    await shown.first().waitFor();
    const same = (await shown.allInnerTexts()).join(' ').trim() === match;
    if (!match || !same) throw new Error('the six words of the program are not those on the page');
    await button(t, /^They match/).click();
    let job;
    await until('the assistant is connected', async () => {
      job = (await ask('status')).job;
      return Boolean(job?.id) || 'not yet';
    });
    return { id: job.id, room: `/my/ai/${job.id}`, pays: `/my/pay/ai/${job.id}`, ask, ends };
  } catch (e) {
    // A broken part is pictured, and the words may still stand there.
    await visit(t, '/home');
    ends();
    throw e;
  }
}

/** The name of the friend, as Money lists them. */
async function friendsName(t) {
  await visit(t, '/money');
  return /To @(\w+)/.exec(await words(t))?.[1] ?? fail('the first payment to the friend is not listed');
}
/** What they paid, as the service that keeps payments has it, asked by the app itself on this device. */
const sentFrom = async (t) => (await after.answered(t, '/money', '/people-pay/v1/overview')).sent;
/** What money and protection come to right now, from the chain, the exchange and the service that keeps payments: a draft changes none of it. */
async function standsNow(t, at, user) {
  const { friend } = after.sofar();
  return JSON.stringify({
    wallet: exact(await after.inWallet(user)),
    friend: exact(await after.inWallet(friend.user)),
    transfers: (await after.transfers(user)).length,
    left: (await at.departures()).length,
    sent: (await sentFrom(t)).map((one) => one.id).sort(),
    stop: await after.stopOf(at),
  });
}
/** Nothing is held for anybody but for what was agreed, so not for a draft either. */
async function onlyAgreedIsHeld(t, user) {
  const overview = await after.answered(t, '/my/savings', '/savings/v1/overview');
  return after.nothingElseHeld(t, after.whose(user, overview), overview);
}

/** Asks the chain itself whether nothing can take this transfer back any more. The service's "Paid" is another matter. */
async function isFinal(tx) {
  const ask = async (method, ...params) => {
    const r = await fetch(GATE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    return (await r.json()).result ?? fail(`the chain has no answer to ${method}`);
  };
  const [its, last] = [await ask('eth_getTransactionReceipt', tx), await ask('eth_getBlockByNumber', 'finalized', false)];
  const block = await ask('eth_getBlockByNumber', its.blockNumber, false);
  return its.status === '0x1' && block.hash === its.blockHash && BigInt(its.blockNumber) <= BigInt(last.number);
}
/** What the service holds and lists for them right now, in its own words. */
const openNow = (t) => after.answered(t, '/my/limits', '/money/v1/open');

/** Pays the friend from a review that stands open, and holds every side of it against the terms. `hold` does the yes and what comes after it. */
async function pays(ph, user, what, amount, hold) {
  const { friend } = after.sofar();
  const had = { user, payer: await after.inWallet(user), friend: await after.inWallet(friend.user) };
  const pay = movement(what, { way: 'to a person', from: 'wallet', to: 'friend', out: units(amount) });
  const review = await after.reviewOf(ph, { pays: true });
  const calls = { signed: [], asked: 0 };
  const hears = (r) => {
    const { pathname } = new URL(r.url());
    if (r.method() === 'POST' && /\/people-pay\/v1\/payments\/[^/]+\/sign$/.test(pathname)) calls.signed.push(pathname.split('/').at(-2));
    if (/\/people-pay\/v1\/outcomes\//.test(pathname)) calls.asked++;
  };
  ph.page.on('request', hears);
  try {
    await hold(calls);
    await after.paidFriend(pay, { review, had });
    await until('the phone says that it went', async () => isPaid(await sheetOf(ph.page), { name, amount }), 30_000);
  } finally {
    ph.page.off('request', hears);
  }
  if (calls.signed.length !== 1) fail(`${what}: it was sent ${calls.signed.length} times`);
  return { id: calls.signed[0], amount, asked: calls.asked };
}

// What the rows hand on to each other.
let name;
let lost;
let bought;
/** The record that held the assistant's payment before the network was done with it. */
let held;
/** The assistant whose payment they made, and the one they send away. */
let helper;
let sentAway;
let fault = null;
/** Something wrong that really happens. Whatever the account shows after it, the walk has to see it. */
const FAULTS = {
  /** The same payment to the same friend once more, as a second sending would make it. */
  async 'paid twice'({ ph, user }) {
    const had = await after.inWallet(user());
    await after.between(ph, 'Pay', LOST, name);
    // The app warns of the same payment a second time. Here somebody goes past it.
    await button(ph, 'Pay again anyway').tap();
    await holds(ph);
    await after.changed(user(), had);
  },
  /** The trade is closed, and its stop goes with it. */
  'stop gone': ({ lt }) => lt.close('BTC'),
};

const { 'Get paid by it': getPaidByIt } = after.default;
const rows = {
  'Get paid by it': getPaidByIt,
  async 'The answer gets lost'(row) {
    const { lt, ph, part, proof, user, print } = row;
    await after.amongFriends(row);
    await part('A payment whose answer got lost goes once, and the phone finds out by itself', async () => {
      name = await friendsName(ph);
      await after.between(ph, 'Pay', LOST, name);
      // What it asked before the answer was dropped says nothing, so that is counted from there.
      let before = null;
      lost = await pays(ph, user(), 'A payment without an answer', LOST, (calls) =>
        losesTheAnswer(
          ph,
          // The service took it: only the phone never hears so.
          async (status) => {
            if (status === 200) before ??= calls.asked;
            return status === 200;
          },
          async () => {
            await holds(ph);
            await until('the answer is dropped', async () => before !== null || 'it did not come');
            await until('the phone asks what became of it', async () => calls.asked > before || 'it did not ask');
          },
          SIGN,
        ),
      );
      const { spendable } = after.sofar();
      await after.canSpend(spendable, ph, lt);
      const mine = (await sentFrom(ph)).filter((one) => one.id === lost.id || units(one.amount) === units(LOST));
      if (mine.length !== 1) fail(`${mine.length} payments of ${LOST} are on record`);
      print(`sent once, its answer dropped after a 200, asked ${lost.asked} times what became of it`);
      await proof(ph);
    });
  },
  async 'An assistant helps'({ lt, ph, at, part, proof, user, print }) {
    await part('An assistant’s draft is no payment and no yes', async () => {
      helper = await assistant(lt);
      const was = await standsNow(ph, at, user());
      const drafted = await helper.ask('prepare_payment', { handle: name, amount: ASKED, asset: 'USDC', note: 'Lunch' });
      if (!drafted.ok || drafted.authority !== 'drafts_only' || drafted.spendAuthority !== '0')
        fail(`the draft was refused: ${drafted.reason}`);
      await visit(ph, helper.room);
      await button(ph, 'Continue in Pay').waitFor();
      const other = await helper.ask('prepare_payment', { handle: name, amount: '9', asset: 'USDC' });
      if (other.ok || other.reason !== 'changed') fail('it could put another amount in the place of its draft');
      const now = await standsNow(ph, at, user());
      if (now !== was) fail(`the draft changed something: ${was} became ${now}`);
      print(`held beside the draft: ${await onlyAgreedIsHeld(ph, user())}`);
    });
    await part('The owner approves that one payment, and it goes once', async () => {
      await visit(ph, helper.room);
      await button(ph, 'Continue in Pay').tap();
      await button(ph, /^Hold to /)
        .last()
        .waitFor();
      bought = await pays(ph, user(), 'The assistant’s payment', ASKED, () => holds(ph));
      if (bought.id !== helper.id) fail('another payment went than the one that was drafted');
      const { friend } = after.sofar();
      held = (await openNow(ph)).open.find(
        (one) => heldFor([{ ...bought, to: friend.user }], { open: [one], signed: [], sending: [] }).length,
      );
      if (!held) fail('nothing is listed for it, and the network can still take it back');
      print(`listed for it before it is final: ${held.state}`);
      const told = await helper.ask('status');
      if (!told.ok || told.job.receipt) fail('the assistant was told of the payment before its owner shared the receipt');
      await after.canSpend(after.sofar().spendable, ph, lt);
      await proof(ph);
    });
    await part('A second assistant’s payment waits for a yes', async () => {
      sentAway = await assistant(lt);
      const was = await standsNow(ph, at, user());
      const drafted = await sentAway.ask('prepare_payment', { handle: name, amount: PENDING, asset: 'USDC', note: 'Dinner' });
      if (!drafted.ok) fail(`the draft was refused: ${drafted.reason}`);
      await visit(ph, sentAway.room);
      await button(ph, 'Continue in Pay').waitFor();
      const now = await standsNow(ph, at, user());
      if (now !== was) fail(`the draft changed something: ${was} became ${now}`);
      await proof(lt, '/home');
    });
  },
  async 'One is sent away'(row) {
    const { ph, lt, at, part, user, print } = row;
    await after.saves(row);
    await part('The other is disconnected with its payment pending, and can do nothing any more', async () => {
      const was = await standsNow(ph, at, user());
      await visit(ph, sentAway.room);
      await button(ph, 'Disconnect').tap();
      await until('its program is refused', async () => {
        const said = await sentAway.ask('status');
        return (!said.ok && said.reason === 'unavailable') || 'it still gets an answer';
      });
      const again = await sentAway.ask('prepare_payment', { handle: name, amount: PENDING, asset: 'USDC', note: 'Dinner' });
      if (again.ok) fail('it could still write down a payment');
      await visit(lt, sentAway.room);
      await until(
        'the laptop says that it is gone',
        async () => /Drafts removed|Not connected any more/.test(await words(lt)) || (await words(lt)).slice(0, 300),
      );
      if ((await words(lt)).includes(`$${PENDING}`)) fail('its draft is still shown');
      const now = await standsNow(ph, at, user());
      if (now !== was) fail(`sending it away changed something: ${was} became ${now}`);
    });
    await part('The service that signs people in and keeps the connections restarts', async () => {
      // It lives in one process with other services, so its own door says whether it was gone.
      const isOpen = () =>
        new Promise((says) => {
          const door = connect(STACK_PORTS.identity, '127.0.0.1');
          const ends = (is) => (door.destroy(), says(is));
          door.once('connect', () => ends(true)).once('error', () => ends(false));
        });
      if (!(await isOpen())) fail('its door was shut before');
      let busy = true;
      let shut = 0;
      const watches = (async () => {
        for (; busy; await kit.wait(25)) if (!(await isOpen())) shut++;
      })();
      await promisify(execFile)(process.execPath, [STACK, 'restart', 'identity'], { timeout: 90_000 }).finally(() => (busy = false));
      await watches;
      if (!shut || !(await isOpen())) fail(shut ? 'it did not come back' : 'its door never shut');
      print('identity went away and came back; nothing else was told to');
    });
    if (fault)
      await FAULTS[fault](row)
        .then(() => print(`PLANTED: ${fault}`))
        .catch((e) => print(`PLANTED NOTHING: ${kit.why(e)}`));
  },
  async 'Tomorrow, elsewhere'({ at, part, proof, elsewhere, user, print }) {
    const there = {};
    /** A device they never used, signed in once for the whole row. */
    const on = async (size) => {
      there[size] ??= await elsewhere(size);
      there[size].page.setDefaultTimeout(8_000);
      return there[size];
    };
    await after.accounted({ at, part, user, print, on });
    await part('Both payments stand there once, each with the receipt of the transfer on the chain', async () => {
      const { friend } = after.sofar();
      const sent = await sentFrom(await on('laptop'));
      const chain = (await after.transfers(user())).filter((one) => one.to === friend.user.toLowerCase());
      for (const { id, amount } of [lost, bought]) {
        const [mine, moved] = [sent, chain].map((all) =>
          all.filter((one) => (typeof one.amount === 'bigint' ? one.amount : units(one.amount)) === units(amount)),
        );
        if (mine.length !== 1 || moved.length !== 1) fail(`$${amount}: ${mine.length} on record and ${moved.length} on the chain`);
        const [one] = mine;
        if (one.id !== id || !['arrived', 'paid'].includes(one.state) || one.to.handle !== name)
          fail(`$${amount} is another payment, or not paid: ${one.state}`);
        if (one.transaction?.hash.toLowerCase() !== moved[0].tx) fail(`the receipt of $${amount} names another transfer`);
      }
      for (const size of ['laptop', 'phone']) {
        const t = await on(size);
        for (const { id, amount } of [lost, bought]) {
          await visit(t, '/money');
          const line = button(t, new RegExp(`(?:Sent to|To) @${name}[\\s\\S]*${amount.replace('.', '\\.')}`));
          await line.first().waitFor();
          if ((await line.count()) !== 1) fail(`the ${size} lists $${amount} ${await line.count()} times`);
          await line.click();
          await until(`the ${size} opens the receipt of $${amount}`, async () => {
            // The phone opens it over the room, the laptop beside it.
            const text = (size === 'phone' ? await t.page.getByRole('dialog').last().innerText() : await words(t)).replace(/\s+/g, ' ');
            const says =
              size === 'phone'
                ? text.includes(`@${name}`) && text.includes(`$${amount}`) && /Received|Paid/.test(text)
                : text.includes(`@${name} received $${amount} You paid $${amount}, no fee`);
            return says || text.slice(-300);
          });
          if (id === bought.id) await proof(t);
        }
      }
    });
    await part('What the assistant drafted and they paid opens as paid, and never as a new review', async () => {
      const t = await on('phone');
      await visit(t, helper.pays);
      await until('it opens as paid', async () => isPaid(await sheetOf(t.page), { name, amount: ASKED }, { there: true }));
      if (await kit.vis(button(t, /^Hold to /).last())) fail('it can be paid again');
      // The same check on the same sheet has to refuse another payment, and the words of a room with no sheet over it.
      const sheet = await sheetOf(t.page);
      for (const other of [
        { name, amount: LOST },
        { name: `${name}x`, amount: ASKED },
      ])
        if (isPaid(sheet, other, { there: true }) === true) fail('the open sheet passes for another payment');
      await visit(t, '/money');
      const behind = /Received|Paid/.exec(await words(t))?.[0];
      if (isPaid(await sheetOf(t.page), { name, amount: ASKED }, { there: true }) === true) fail('a payment passes with no sheet open');
      print(`with no sheet open the room says “${behind ?? 'nothing of it'}”, and that doesn’t pass`);
    });
    await part('The draft of the one they sent away can’t be opened or paid', async () => {
      const t = await on('phone');
      await visit(t, sentAway.pays);
      await until(
        'the page says that nothing was opened',
        async () => /Nothing was opened|has since replaced it/.test(await words(t)) || (await words(t)).slice(0, 200),
      );
      if (await kit.vis(button(t, /^Hold to /).last())) fail('it can still be paid');
      if ((await sentFrom(t)).some((one) => one.id === sentAway.id)) fail('a payment of it is on record');
      const said = await sentAway.ask('status');
      if (said.ok) fail('after the restart its program gets an answer again');
    });
    await part('The one that stays connected may read and draft, and nothing more', async () => {
      const t = await on('phone');
      const was = await standsNow(t, at, user());
      const said = await helper.ask('status');
      if (!said.ok || said.spendAuthority !== '0' || said.authority !== 'drafts_only') fail('it may do something else now');
      if ((await helper.ask('prepare_payment', { handle: name, amount: '9', asset: 'USDC' })).ok) fail('it could draft a second payment');
      const idea = {
        market: 'SOL',
        interval: '1h',
        days: 90,
        rule: 'sma_cross',
        fast: 10,
        slow: 50,
        money: '500',
        order: '50',
        stopPercent: '2',
      };
      const drafted = await helper.ask('test', idea);
      if (!drafted.ok) fail(`it can’t draft a test any more: ${drafted.reason}`);
      await visit(t, helper.room);
      await until(
        'the phone there shows it connected',
        async () => /Connected until/.test(await words(t)) || (await words(t)).slice(0, 200),
      );
      const now = await standsNow(t, at, user());
      if (now !== was) fail(`its draft changed something: ${was} became ${now}`);
    });
    await part('The stop is the very same one, on BTC', async () => {
      const { outstanding } = after.sofar();
      const now = await after.stopOf(at);
      if (now !== outstanding || JSON.parse(now).length !== 1) fail(`it is ${now}, and it was ${outstanding}`);
      const [, side, amount, remaining, trigger] = JSON.parse(now)[0];
      if ((await at.position('BTC'))?.size !== amount) fail('it does not cover the whole trade');
      print(`the stop: BTC-PERP, ${side}, ${remaining} of ${amount}, at ${trigger}; the same order as on the first day`);
    });
    await part('The receipt of the paid one is shared once the network can’t take it back, and says what was paid', async () => {
      const t = await on('phone');
      await visit(t, helper.room);
      const share = button(t, 'Share receipt');
      // Real minutes: the chain of this machine makes a block final like any other.
      await share.waitFor({ timeout: 300_000 });
      await share.tap();
      let receipt;
      await until('the assistant has the receipt', async () => Boolean((receipt = (await helper.ask('status')).job?.receipt)) || 'not yet');
      const { id, amount, asset, handle } = receipt;
      if (id !== bought.id || units(amount) !== units(ASKED) || asset !== 'USDC' || handle !== name)
        fail('the receipt is of another payment');
      await proof(t);
    });
    await part('Once both payments are final nothing is held for them, and the rest of the wallet is free', async () => {
      const t = await on('phone');
      const { friend, agreed } = after.sofar();
      const to = friend.user.toLowerCase();
      const settled = [lost, bought].map((one) => ({ ...one, to }));
      const [sent, chain] = [await sentFrom(t), await after.transfers(user())];
      for (const { id, amount } of settled) {
        const tx = sent.find((one) => one.id === id)?.transaction?.hash.toLowerCase();
        const moved = chain.filter((one) => one.tx === tx);
        if (moved.length !== 1 || moved[0].to !== to || moved[0].amount !== units(amount)) fail(`$${amount} has no transfer of its own`);
        await until(`the chain can’t take $${amount} back`, async () => (await isFinal(tx)) || 'it still can', 300_000);
      }
      let opened;
      let overview;
      await until(
        'the service lets go of them, and only what can still leave is kept',
        async () => {
          opened = await openNow(t);
          const left = heldFor(settled, opened);
          if (left.length) return left.join('; ');
          overview = await after.answered(t, '/my/savings', '/savings/v1/overview');
          if (overview.free === null) return 'nobody can say what is free';
          const should = (await after.inWallet(user())) - reserved(opened);
          return units(overview.free) === should || `$${overview.free} is free, and it should be ${exact(should)}`;
        },
        60_000,
      );
      // What is still listed belongs to a movement that isn't one of these two.
      const named = after.whose(user(), overview);
      const rest = [...opened.open, ...opened.signed, ...opened.sending];
      holdsBelong(
        agreed.filter((one) => one.to !== 'friend' || !settled.some(({ amount }) => one.out === units(amount))),
        rest.map((one) => ({ from: 'wallet', to: named(one.to), amount: units(one.amount) })),
      );
      await after.nothingElseHeld(t, named, overview);
      // The record it really had, put back into this very answer: had it stayed, this would have been red.
      if (!heldFor(settled, { ...opened, open: [...opened.open, held] }).length) fail('a hold that stays would not be seen');
      print(
        `free: $${overview.free}; still listed: ${rest.map((one) => `${one.state ?? 'signed or sent'} $${one.amount} to ${named(one.to)}`).join(', ') || 'nothing'}; its own record put back is caught`,
      );
    });
    for (const t of Object.values(there)) await t.ctx.close().catch(() => {});
  },
};
export default rows;

/** What has to be seen, row by row. A part that isn't among what was walked is as red as one that broke. */
export const NEEDED = {
  'Get paid by it': [
    'Before the first win they can spend the first dollars in their own wallet',
    'The win leaves trading for what they can spend, to the cent',
    '“Pay myself” on the trade that won',
  ],
  'The answer gets lost': [
    'A friend is paid by name, and has it to the cent',
    'The friend is asked for money, and pays',
    'What they paid themselves is there to spend, to the cent',
    'A payment whose answer got lost goes once, and the phone finds out by itself',
  ],
  'An assistant helps': [
    'An assistant’s draft is no payment and no yes',
    'The owner approves that one payment, and it goes once',
    'A second assistant’s payment waits for a yes',
  ],
  'One is sent away': [
    'What they don’t need now goes into savings, to the cent',
    'The other is disconnected with its payment pending, and can do nothing any more',
    'The service that signs people in and keeps the connections restarts',
  ],
  'Tomorrow, elsewhere': [
    'Every dollar and every open commitment is accounted for there',
    'Both payments stand there once, each with the receipt of the transfer on the chain',
    'What the assistant drafted and they paid opens as paid, and never as a new review',
    'The draft of the one they sent away can’t be opened or paid',
    'The one that stays connected may read and draft, and nothing more',
    'The stop is the very same one, on BTC',
    'The receipt of the paid one is shared once the network can’t take it back, and says what was paid',
    'Once both payments are final nothing is held for them, and the rest of the wallet is free',
  ],
};
/** The one thing that may not be open yet. It is told apart, and never counts as seen. */
export const MAY_WAIT = 'A card for shops';

/** What was walked, held against what has to be seen: `rows` with everything else broken, and how many parts that leaves. */
export function judged(done) {
  const walked = new Map(done.map((one) => [one.row, one]));
  const rows = [...new Set([...Object.keys(NEEDED), ...walked.keys()])].map((row) => {
    const { parts = [], ...rest } = walked.get(row) ?? { row, pictures: [], seconds: 0 };
    const held = parts.map((one) => {
      const fine = one.state === 'works' || one.state === 'broken' || (one.state === 'soon' && one.what === MAY_WAIT);
      return fine ? one : { ...one, state: 'broken', why: `it has to work, and it is "${one.state}": ${one.why ?? 'nobody said why'}` };
    });
    const missing = (NEEDED[row] ?? []).filter((what) => !parts.some((one) => one.what === what));
    return { ...rest, parts: [...held, ...missing.map((what) => ({ what, state: 'broken', why: 'it was never walked' }))] };
  });
  const parts = rows.flatMap((one) => one.parts);
  const of = (state) => parts.filter((one) => one.state === state).map((one) => one.what);
  const needed = Object.values(NEEDED).flat();
  return {
    rows,
    tally: {
      needed: needed.length,
      work: needed.filter((what) => of('works').includes(what)).length,
      broken: of('broken'),
      notOpen: of('soon'),
    },
  };
}

/** Walks it, and says what became of every part. */
export async function walked({ home, user, who, print, fault: planted = null }) {
  if (planted !== null && !FAULTS[planted]) fail(`no fault is called "${planted}": ${Object.keys(FAULTS).join(', ')}`);
  fault = planted;
  const began = performance.now();
  const elsewhere = async (size) => {
    const t = await kit.openTester({ size, shotName: (x) => `elsewhere-${size}-${x}.webp` });
    await kit.signIn(t, who);
    return t;
  };
  try {
    const all = judged(await day('../interrupted', { home, elsewhere, user, print }));
    const { needed, work, broken, notOpen } = all.tally;
    print(
      `${work} of ${needed} needed parts work, one account, ${Math.round((performance.now() - began) / 1000)} real seconds: ${all.rows.map((row) => `${row.row} ${row.seconds}`).join(', ')}`,
    );
    if (notOpen.length) print(`not open yet, and not counted: ${notOpen.join('; ')}`);
    if (broken.length) print(`not as it should be: ${broken.join('; ')}`);
    return all;
  } finally {
    helper?.ends();
    sentAway?.ends();
  }
}

/** The same by hand: fails where a part is anything but seen. */
export async function interrupted(asked) {
  const { broken } = (await walked(asked)).tally;
  if (broken.length) fail(`not as it should be: ${broken.join('; ')}`);
  return dollars(after.sofar().spendable);
}
