// The ways back, each in the middle of a payment of $10 or of its refund: who has the money to the cent, and what both pages say then.
// Every number is read from the network itself. What a page says is printed, so that somebody can compare it with the written steps.
import { createRequire } from 'node:module';
import { copyFileSync, rmSync, writeFileSync } from 'node:fs';
import { containers, pause, run } from './stack.mjs';
const need = createRequire(new URL('../../apps/customer/package.json', import.meta.url));
const { createWalletClient, http, parseAbi, formatUnits } = need('viem');
const { privateKeyToAccount } = need('viem/accounts');

const RELEASE = '/opt/intafaced/.real-money/release.json';
const KEPT = '/root/kept.json';
const TEN = 10_000_000n;
const REFUND = ['Refund', /^Hold to refund/, /^Hold to send/, /^MetaMask/, /^Open MetaMask/, /^Connect/];
const plain = (text) => text.replace(/\s+/g, ' ').trim();
const SHUT = /real money aren.t open here/i;

/** Everything a part needs, around what the day itself already has. */
function tools(c, ten) {
  let started = null;
  const t = {
    ten,
    count: async () => [await c.has(c.at.payer), await c.has(c.at.paid)],
    there: async () => (await c.moves(c.at.payer, c.at.paid)).length,
    back: async () => (await c.moves(c.at.paid, c.at.payer)).length,
    begin: async () => (started = await t.count()),
    /** What has changed for each of them since `begin`, in dollars. */
    async money(payer, seller, words) {
      const now = await t.count();
      const is = now.map((n, i) => formatUnits(n - started[i], 6));
      c.ok(
        is[0] === String(payer) && is[1] === String(seller),
        `${words}: the payer ${is[0]}, the seller ${is[1]} (expected ${payer}, ${seller})`,
      );
    },
    async tell(words, who) {
      await c.shot(
        who.page,
        plain(words)
          .replace(/[^a-z0-9]+/gi, '-')
          .slice(0, 50),
      );
      const text = plain(await c.words(who.page));
      const at = who === c.seller ? Math.max(0, text.search(/← Get paid/)) : 0;
      c.say(`«${words}» ${who.name} reads: ${text.slice(at, at + 1100)}`);
      return text;
    },
    /** The wallet's window stands open on the next thing it is to send, until somebody says yes. */
    window(who) {
      let yes;
      const gate = new Promise((done) => (yes = done));
      const w = { on: false, yes };
      who.wallet.beforeNextSend(
        () => true,
        () => ((w.on = true), gate),
      );
      return w;
    },
    async open(url) {
      const payer = await c.open(url);
      return payer;
    },
    /** Up to the open window of the wallet that sends it: everything is signed, and nothing is sent. */
    async approves(payer) {
      const w = t.window(payer);
      await c.until(payer, () => w.on, { press: c.PAY, seconds: 90, what: 'the wallet’s window that sends it' });
      return w;
    },
    arrives: (payer, seconds = 60, press = []) => c.until(payer, /^\s*(Received|Paid)\s*$/m, { press, seconds, what: '“Received”' }),
    async paid(payer) {
      await c.until(payer, /^\s*Paid\s*$/m, { seconds: 420, what: '“Paid”' });
      return (await c.words(payer.page)).match(/Payment ID\s+(\S+)/)?.[1];
    },
    async pays(url) {
      const payer = await t.open(url);
      await t.arrives(payer, 90, c.PAY);
      return payer;
    },
    async sellerSees(url, id) {
      const code = new URL(url).pathname.split('/').pop();
      await c.seller.page.goto(`/my/get-paid/paid-${code}.${id}`);
      await c.until(c.seller, /From wallet/, { seconds: 40, what: 'the payment on the seller’s side' });
    },
    async refundWindow() {
      const w = t.window(c.seller);
      await c.until(c.seller, () => w.on, { press: REFUND, seconds: 120, what: 'the wallet’s window that sends the refund' });
      return w;
    },
    refunds: (n, seconds = 120, press = REFUND) =>
      c.until(c.seller, async () => (await t.back()) === n, { press, seconds, what: `refund number ${n} on the network` }),
    refunded: (payer) => c.until(payer, /Refunded/, { seconds: 90 }),
    /** It stays so for a while, also when the page is left to itself. */
    async stays(words, n, of) {
      await pause(15_000);
      c.ok((await of()) === n, words);
    },
    async restart(stopFirst = false) {
      run('docker', [stopFirst ? 'stop' : 'restart', 'intafaced-svc-get-paid'], { quiet: true });
    },
    async healthy() {
      for (let i = 0; i < 90; i += 1) {
        if (containers().some((x) => x.name === 'svc-get-paid' && x.health === 'healthy')) return;
        await pause(1000);
      }
      throw new Error('the service of the payment links didn’t come back');
    },
    signs: async (lasts) => {
      rmSync(RELEASE, { force: true });
      await c.signed('sign-first', 'nino', lasts);
      const two = await c.signed('sign-second', 'phantom');
      c.ok(/both have signed/.test(two.text), `both have signed${lasts ? `, for ${lasts}` : ''}`);
      copyFileSync(RELEASE, KEPT);
    },
    takeAway: () => (rmSync(RELEASE), c.say('the signed file is taken away')),
    putBack: () => (copyFileSync(KEPT, RELEASE), c.say('the signed file is put back')),
    /** The seller sends it in MetaMask, without our app. */
    async byHand() {
      const client = createWalletClient({ account: privateKeyToAccount(c.keys.paid), transport: http(c.NODE) });
      const hash = await client.writeContract({
        address: c.USDC,
        abi: parseAbi(['function transfer(address to, uint256 value) returns (bool)']),
        functionName: 'transfer',
        args: [c.at.payer, TEN],
        chain: null,
      });
      await c.read.waitForTransactionReceipt({ hash });
      c.say('the seller has sent $10 by hand');
    },
    /** One answer of our app on its way to the page: asked, held, and then let through or lost. */
    async holdAnswer(who, path, work) {
      let used = false;
      await who.page.route(path, async (route) => {
        if (used || route.request().method() !== 'POST') return route.fallback();
        used = true;
        await work(route);
      });
      return () => used;
    },
    close: (who) => who.page.close(),
  };
  return t;
}

const SEND_PAY = /\/v1\/open\/buys\/[^/]+\/send/;
const SIGN_PAY = /\/v1\/open\/buys\/[^/]+\/sign/;
const SEND_BACK = /\/v1\/backs\/[^/]+\/send/;

export const PARTS = {
  /** The service is started anew between the yes and the sending. */
  async restart(c, ten) {
    const t = tools(c, ten);
    await t.signs();
    await t.begin();
    const payer = await t.open(ten);
    const w = await t.approves(payer);
    await t.restart();
    c.say('the service is started anew while the payer’s wallet stands open');
    await t.healthy();
    await t.money(0, 0, 'approved, started anew, not sent');
    w.yes();
    await t.arrives(payer, 90);
    await t.money(-10, 10, 'then the wallet sends');
    await t.tell('payment after a new start', payer);
    const id = await t.paid(payer);
    c.ok((await t.there()) === 1, 'it was paid once and says Paid');

    await t.sellerSees(ten, id);
    const r = await t.refundWindow();
    await t.restart();
    await t.healthy();
    r.yes();
    await t.refunds(1, 90, []);
    await t.refunded(payer);
    await t.money(0, 0, 'the refund after a new start');
    await t.stays('it went back once', 1, t.back);
    await t.tell('refund after a new start', payer);
    await t.tell('refund after a new start', c.seller);

    // The harder moment: signed, and the service is gone before the last look.
    const second = await c.link('Soup $10');
    const other = await t.open(second);
    await t.holdAnswer(other, SEND_PAY, async (route) => {
      await t.restart(true);
      await route.continue();
    });
    await c.until(other, () => containers().every((x) => x.name !== 'svc-get-paid' || x.state !== 'running'), {
      press: c.PAY,
      seconds: 90,
      what: 'the service to be gone after the signature',
    });
    await pause(8000);
    await t.tell('signed, and the service is gone', other);
    await t.money(0, 0, 'signed, and the service is gone');
    run('docker', ['start', 'intafaced-svc-get-paid'], { quiet: true });
    await t.healthy();
    await pause(10_000);
    await t.tell('the service is back', other);
    await t.arrives(other, 90, c.PAY);
    await t.money(-10, 10, 'the service is back, and Send is pressed');
    c.ok((await t.there()) === 2, 'it was paid once');
    const two = await t.paid(other);
    await t.sellerSees(second, two);
    await t.holdAnswer(c.seller, SEND_BACK, async (route) => {
      await t.restart(true);
      await route.continue();
    });
    await c.until(c.seller, () => containers().every((x) => x.name !== 'svc-get-paid' || x.state !== 'running'), {
      press: REFUND,
      seconds: 90,
      what: 'the service to be gone after the refund’s signature',
    });
    await pause(8000);
    await t.tell('refund signed, and the service is gone', c.seller);
    run('docker', ['start', 'intafaced-svc-get-paid'], { quiet: true });
    await t.healthy();
    await pause(10_000);
    await t.tell('refund signed, and the service is back', c.seller);
    await t.refunds(2);
    await t.refunded(other);
    await t.money(0, 0, 'the refund after the service came back');
    await t.stays('it went back once', 2, t.back);
  },

  /** The page is closed after the yes, and after the sending. And one is approved and left alone. */
  async closed(c, ten) {
    const t = tools(c, ten);
    await t.signs();
    await t.begin();
    const leftAt = Date.now();
    const left = await t.open(await c.link('Salad $10'));
    await t.approves(left);
    const leftUrl = left.page.url();
    await t.close(left);
    c.say('one payment is approved and never sent');

    let payer = await t.open(ten);
    const w = await t.approves(payer);
    await t.close(payer);
    payer = await c.again(payer);
    await payer.page.goto(ten);
    await c.until(payer, /Not sent yet/, { seconds: 40 });
    await t.tell('closed after the yes, opened again', payer);
    await t.money(0, 0, 'closed after the yes');
    await t.arrives(payer, 90, [/^Send it from/, /^Send \$/]);
    await t.money(-10, 10, 'sent from the page that was opened again');
    w.yes();
    await t.stays('a late yes in the old window sends nothing more', 1, t.there);

    const second = await c.link('Soup $10');
    let other = await t.open(second);
    await c.until(other, async () => (await t.there()) === 2, { press: c.PAY, seconds: 90, what: 'the second on the network' });
    await t.close(other);
    other = await c.again(other);
    await other.page.goto(second);
    await t.arrives(other, 60);
    await t.tell('closed after the sending, opened again', other);
    await t.money(-20, 20, 'closed after the sending');

    await t.sellerSees(ten, await t.paid(payer));
    const r = await t.refundWindow();
    await t.close(c.seller);
    const idOf = (await c.words(payer.page)).match(/Payment ID\s+(\S+)/)?.[1];
    // First with the wallet locked, as it is after a while: what does the page say then?
    await c.again(c.seller, false);
    await t.sellerSees(ten, idOf);
    await c.until(c.seller, /Open your wallet first/, { seconds: 40, press: [/^Hold to send/], what: 'what it says with a locked wallet' });
    await t.tell('refund opened again with a locked wallet', c.seller);
    await t.money(-20, 20, 'with a locked wallet nothing is sent');
    await t.close(c.seller);
    await c.again(c.seller);
    await t.sellerSees(ten, idOf);
    await c.until(c.seller, /Hold to send/, { seconds: 40, what: 'the refund that waits', press: [/^MetaMask/, /^Open MetaMask/] });
    await t.tell('refund closed after the yes, opened again', c.seller);
    await t.money(-20, 20, 'the refund isn’t sent');
    await t.refunds(1);
    await t.refunded(payer);
    await t.money(-10, 10, 'the refund is sent from the page that was opened again');
    r.yes();
    await t.stays('a late yes in the old window sends no second refund', 1, t.back);

    const id = await t.paid(other);
    await t.sellerSees(second, id);
    await t.refunds(2);
    await t.close(c.seller);
    await c.again(c.seller);
    await t.sellerSees(second, id);
    await c.until(c.seller, /Fully refunded/, { seconds: 90 });
    await t.tell('refund closed after the sending, opened again', c.seller);
    await t.refunded(other);
    await t.money(0, 0, 'both went back once');
    c.ok((await t.back()) === 2, 'two refunds in all');

    // What was approved and left: nothing is paid, and the link opens again by itself.
    const again = await c.again(left);
    await again.page.goto(leftUrl);
    await c.until(again, /Not sent|Not paid|over|Pay \$/, { seconds: 40 });
    await t.tell(`approved and left alone, ${Math.round((Date.now() - leftAt) / 60_000)} minutes later`, again);
    await c.until(again, /^Pay \$|Payment method/m, { seconds: 1500, what: 'the link to be free again' });
    c.say(`the link that was approved and left is free again after ${Math.round((Date.now() - leftAt) / 60_000)} minutes`);
    await t.tell('free again', again);
    await t.money(0, 0, 'approved and left alone');
  },

  /** An answer is lost on its way: to the payer's wallet, to our service, to the page. */
  async lost(c, ten) {
    const t = tools(c, ten);
    const door = (mode) => (writeFileSync('/root/door/mode', mode), c.say(`our service’s way to the network: ${mode}`));
    await t.signs();
    await t.begin();
    // 1. The network takes it, and the wallet never hears so.
    const payer = await t.open(ten);
    Object.assign(c.walletDoor, { mode: 'lost', only: 'eth_sendRawTransaction' });
    await c.until(payer, async () => (await t.there()) === 1, { press: c.PAY, seconds: 90, what: 'the payment on the network' });
    await pause(1500);
    await t.tell('the wallet heard no answer', payer);
    c.walletDoor.mode = 'ok';
    await t.arrives(payer, 60);
    await t.money(-10, 10, 'the wallet heard no answer, and the page says Received by itself');

    // 2. The network is silent for our service, from before the sending on.
    const second = await c.link('Soup $10');
    const other = await t.open(second);
    const w = await t.approves(other);
    door('lost');
    w.yes();
    await c.until(other, async () => (await t.there()) === 2, { seconds: 30, what: 'the second on the network' });
    await pause(25_000);
    await t.tell('our service can’t see the network', other);
    await t.money(-20, 20, 'our service can’t see it, and the money is there');
    // Somebody presses whatever the page offers.
    const presses = c.until(other, () => false, { press: c.PAY, seconds: 20 }).catch(() => 'nothing more came');
    await presses;
    await t.tell('pressed again while our service can’t see', other);
    c.ok((await t.there()) === 2, 'whatever is pressed meanwhile, it is paid once');
    door('ok');
    await t.arrives(other, 120);
    await t.money(-20, 20, 'our service sees the network again');

    // 3. The same for the refunds.
    await t.sellerSees(ten, await t.paid(payer));
    Object.assign(c.walletDoor, { mode: 'lost', only: 'eth_sendRawTransaction' });
    await t.refunds(1);
    await pause(1500);
    await t.tell('refund, and the wallet heard no answer', c.seller);
    c.walletDoor.mode = 'ok';
    await t.refunded(payer);
    await t.stays('it went back once', 1, t.back);
    await t.money(-10, 10, 'the refund whose answer got lost');

    await t.sellerSees(second, await t.paid(other));
    const r = await t.refundWindow();
    door('silent');
    r.yes();
    await c.until(c.seller, async () => (await t.back()) === 2, { seconds: 30, what: 'the second refund on the network' });
    await pause(25_000);
    await t.tell('refund, and our service can’t see the network', c.seller);
    await c.until(c.seller, () => false, { press: REFUND, seconds: 20 }).catch(() => undefined);
    await t.tell('refund pressed again while our service can’t see', c.seller);
    door('ok');
    await t.refunded(other);
    await t.stays('whatever was pressed, it went back once', 2, t.back);
    await t.money(0, 0, 'both are back');

    // 4. Our own answer to the page is lost, right after the signature was handed in.
    const third = await c.link('Bread $10');
    const last = await t.open(third);
    await t.holdAnswer(last, SIGN_PAY, async (route) => {
      await route.fetch().catch(() => null);
      await route.abort();
    });
    await t.arrives(last, 120, c.PAY);
    c.ok((await t.there()) === 3, 'our answer to the signature got lost, and it is paid once');
    await t.money(-10, 10, 'our answer got lost');
  },

  /** The signed file is taken away in the middle, and the money goes back by hand. */
  async file(c, ten) {
    const t = tools(c, ten);
    await t.signs();
    await t.begin();
    // 1. Signed, and the file is gone before the wallet is asked to send.
    const payer = await t.open(ten);
    await t.holdAnswer(payer, SEND_PAY, async (route) => {
      t.takeAway();
      await pause(1500);
      await route.continue();
    });
    await c.until(payer, SHUT, { press: ['MetaMask', /^Pay \$/], seconds: 90, what: 'the refusal' });
    await t.tell('approved, and the file is gone', payer);
    await t.money(0, 0, 'approved, and the file is gone before it was sent');
    await pause(5000);
    c.ok(payer.wallet.sends.length === 0, 'the wallet was never asked to send');

    // 2. The window stands open when the file goes.
    t.putBack();
    const second = await c.link('Soup $10');
    const other = await t.open(second);
    const w = await t.approves(other);
    t.takeAway();
    await pause(1500);
    w.yes();
    await t.arrives(other, 60);
    await t.money(-10, 10, 'the window was open when the file went, and the yes still pays');
    await t.tell('paid, and the file is gone', other);
    const id = await t.paid(other);
    c.ok(true, 'without the file it still turns from Received to Paid');

    // 3. The refund is refused, and goes back by hand.
    await t.sellerSees(second, id);
    await c.until(c.seller, SHUT, { press: REFUND, seconds: 90, what: 'the refusal of the refund' });
    await t.tell('the refund is refused', c.seller);
    await t.money(-10, 10, 'the refund is refused');
    await t.byHand();
    await t.money(0, 0, 'given back by hand');
    await pause(20_000);
    await c.seller.page.reload();
    await c.until(c.seller, /From wallet/, { seconds: 40 });
    await pause(3000);
    await t.tell('after the refund by hand', c.seller);
    await other.page.reload();
    await pause(6000);
    await t.tell('after the refund by hand', other);
    await c.until(c.seller, SHUT, { press: REFUND, seconds: 90, what: 'the refusal after the refund by hand' });
    await t.money(0, 0, 'Refund pressed all the same, without the file');

    // 4. What the written steps warn of: with a signed file the app doesn't know of it.
    await c.give(c.at.paid, (await c.has(c.at.paid)) + TEN);
    await t.begin();
    t.putBack();
    await c.seller.page.reload();
    const n = await t.back();
    const twice = await t.refunds(n + 1, 90).then(
      () => true,
      () => false,
    );
    await t.tell('Refund pressed after a refund by hand, with a signed file', c.seller);
    c.say(`with a signed file the app ${twice ? 'DOES' : 'does NOT'} send a second $10 after a refund by hand`);

    // 5. A refund is under way when the file goes: signed and not sent, and with its window open.
    const third = await c.link('Bread $10');
    const last = await t.pays(third);
    await t.begin();
    const fourth = await c.link('Cake $10');
    const more = await t.pays(fourth);
    const fourthId = await t.paid(more);
    await t.sellerSees(third, await t.paid(last));
    await t.begin();
    await t.holdAnswer(c.seller, SEND_BACK, async (route) => {
      t.takeAway();
      await pause(1500);
      await route.continue();
    });
    await c.until(c.seller, SHUT, { press: ['Refund', /^Hold to refund/], seconds: 120, what: 'the refusal of a signed refund' });
    await t.tell('refund signed, and the file is gone', c.seller);
    await t.money(0, 0, 'the refund is signed, and the file is gone');
    await t.tell('refund signed, and the file is gone', last);
    await t.byHand();
    await t.money(10, -10, 'that one went back by hand');
    await pause(15_000);
    await c.seller.page.reload();
    await pause(6000);
    await t.tell('a signed refund, then one by hand', c.seller);

    t.putBack();
    await t.sellerSees(fourth, fourthId);
    await c.until(c.seller, /this wallet has less/, {
      press: REFUND,
      seconds: 60,
      what: 'the other refund to be refused while the first one is signed',
    });
    await t.tell('another refund while the signed one still counts', c.seller);
    await c.give(c.at.paid, (await c.has(c.at.paid)) + TEN);
    await t.begin();
    await c.seller.page.reload();
    const r = await t.refundWindow();
    t.takeAway();
    await pause(1500);
    r.yes();
    await t.refunded(more);
    await t.money(10, -10, 'its window was open when the file went, and the yes still gives back');
    await t.tell('refund sent after the file went', c.seller);
  },

  /** The time that both signed ends in the middle. */
  async end(c, ten) {
    const t = tools(c, ten);
    const MINUTES = 9;
    await t.signs(`${MINUTES} minutes`);
    const ends = Date.now() + MINUTES * 60_000;
    const rest = () => Math.max(0, ends - Date.now());
    await t.begin();
    const a = await t.pays(ten);
    const second = await c.link('Soup $10');
    const b = await t.pays(second);
    const third = await c.link('Bread $10');
    const fourth = await c.link('Cake $10');
    await t.money(-20, 20, 'two are paid in time');
    const idB = await t.paid(b);
    const idA = await t.paid(a);
    await t.sellerSees(ten, idA);
    const r = await t.refundWindow();
    c.say(`one refund is signed and its window is open, ${Math.round(rest() / 1000)} s before the end`);
    const d = await t.open(third);
    const w = await t.approves(d);
    const e = await t.pays(fourth);
    c.ok(
      rest() > 20_000,
      `one payment is approved and its window is open, another was just sent, ${Math.round(rest() / 1000)} s before the end`,
    );
    await t.money(-30, 30, 'right before the end');
    await pause(rest() + 20_000);
    c.say('the signed time is over');
    w.yes();
    r.yes();
    await pause(15_000);
    await t.tell('the payer said yes after the end', d);
    await t.tell('the seller said yes to a refund after the end', c.seller);
    await t.money(-30, 30, 'a yes after the end moves nothing, neither way');
    await c.until(d, () => false, { press: c.PAY, seconds: 15 }).catch(() => undefined);
    await t.tell('pressed again after the end', d);
    await t.paid(e);
    c.ok(true, 'what was sent before the end still becomes Paid');
    await t.sellerSees(second, idB);
    await c.until(c.seller, SHUT, { press: REFUND, seconds: 90, what: 'the refusal after the end' });
    await t.tell('a refund begun after the end', c.seller);
    for (let i = 0; i < 3; i += 1) await t.byHand();
    await t.money(0, 0, 'all three went back by hand');
    await pause(150_000);
    await d.page.reload();
    await pause(6000);
    await t.tell('some minutes after the end', d);
    await t.sellerSees(ten, idA);
    await pause(5000);
    await t.tell('the refund that was signed, some minutes after the end', c.seller);
    await t.money(0, 0, 'nothing moved by itself afterwards');
  },
};
