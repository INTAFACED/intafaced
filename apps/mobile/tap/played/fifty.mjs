// Fifty payments in a row between the two phones, most of them with something going wrong. Each has to be paid once.
import { setTimeout as wait } from 'node:timers/promises';
import { hold, until } from './phones.mjs';
import { billOf, inApp, isBill, sell } from './together.mjs';

/** What happens in a payment. Every ten payments each comes once. */
export const KINDS = [
  'nothing goes wrong',
  'the phones come apart while they talk',
  'held three times before paying, and the yes arrives twice at once',
  'the payment arrives, and its answer gets lost',
  'the payment never arrives',
  'the customer’s phone loses its network after the hold',
  'the till loses its network while the customer pays',
  'the paying app isn’t in front',
  'the first bill is replaced by another',
  'the yes is sent again after it was paid, and the old bill opened again',
];
const SIGN = /\/get-paid\/v1\/(open\/)?buys\/[^/]+\/sign$/;
const receipt = (text) => /Receipt (…\S+)/.exec(text)?.[1] ?? null;
/** What Android does with a till's link while another app is in front. */
const heldBy = (link) => `am start -a android.nfc.action.NDEF_DISCOVERED -d '${link}' app.intafaced.pay`;
const offline = (phone, is) => phone.shell(`cmd connectivity airplane-mode ${is ? 'enable' : 'disable'}`);
/** Between $0.01 and $9.97, never the same twice. */
export const priceOf = (i) => ((1 + i * 199) % 997) / 100;
/** The bills of this sale that lie open. Android ends a browser without pages when it likes, and then there are none. */
const tabs = async ({ browser }, link) => {
  const all = await fetch(`http://127.0.0.1:${browser}/json`).then(
    (r) => r.json(),
    () => [],
  );
  return all.filter((one) => one.type === 'page' && isBill(one.url, link));
};

export async function payment(W, i, snap = async () => {}) {
  const kind = i % KINDS.length;
  const amount = priceOf(i).toFixed(2);
  const button = `Hold to pay $${amount}`;
  const touch = (more) => hold(W.pay.radio, W.till.radio, more);
  const notes = [];
  const began = Date.now();
  let arrived = 0;
  let bad = null;
  W.door.cut = (req) => {
    if (req.method !== 'POST' || !SIGN.test(req.url.split('?')[0])) return null;
    const what = bad?.() ?? null;
    if (what !== 'before') arrived += what === 'twice' ? 2 : 1;
    return what;
  };
  if (!(await W.counter.text()).includes('What for?')) await W.counter.press('Take another payment');
  let link = await sell(W, amount, `Sale ${i + 1}`);
  await wait(600);
  await snap('1-amount');
  if (kind === 8) {
    const first = link;
    await W.counter.press('← Back');
    link = await sell(W, amount, `Sale ${i + 1} again`);
    if (first === link) throw new Error('two sales have one link');
  }
  if (kind === 1) {
    const through = 1 + (Math.floor(i / KINDS.length) % 5);
    const { did } = await touch({ through });
    await wait(300);
    if (did !== 'apart' || (await tabs(W, link)).length) throw new Error(`a broken touch did ${did}`);
    notes.push(`apart after ${through} of 6`);
  }
  if (kind === 7) {
    await W.pay.shell('input keyevent HOME');
    await W.pay.shell(heldBy(link));
  } else {
    const { did } = await touch();
    if (did !== inApp(link)) throw new Error(`the touch opened ${did}`);
  }
  let bill = await billOf(W, link);
  await bill.says(button);
  if (kind === 2) {
    // The phones still lie together: the bill that lies open stays.
    await W.pay.shell(heldBy(link));
    await wait(1_500);
    if ((await tabs(W, link)).length !== 1) throw new Error('the same bill opened twice');
    // Back in the app and held once more: the bill opens anew.
    bill.close();
    await touch();
    bill = await billOf(W, link, bill.id);
    await bill.says(button);
    bad = () => 'twice';
  }
  const read = await bill.text();
  if (!read.includes(`@${W.name}`) || !read.includes(`$${amount}`)) throw new Error(`the bill says ${read.slice(0, 300)}`);
  await snap('2-bill');
  if (kind === 3 || kind === 4) {
    const end = Date.now() + 6_000;
    bad = () => (Date.now() < end ? (kind === 3 ? 'after' : 'before') : null);
  }
  if (kind === 6) await offline(W.till, true);
  const at = Date.now();
  if (kind === 9) bad = () => 'kept';
  await bill.press(button, 1300);
  if (kind === 5) {
    await offline(W.pay, true);
    await wait(2_500);
    await offline(W.pay, false);
  }
  if (kind === 6) {
    await bill.says('Receipt', 60_000);
    await offline(W.till, false);
  }
  // As long as the page offers the button again, a person holds it again.
  let again = 0;
  const done = await until(
    'the receipt',
    async () => {
      const said = await bill.text();
      if (receipt(said)) return said;
      if (said.includes(button) && Date.now() - at > 4_000 * (again + 1)) {
        again += 1;
        await bill.press(button, 1300).catch(() => {});
      }
      return null;
    },
    90_000,
  );
  await W.counter.says('Receipt', 90_000);
  const took = Date.now() - at;
  const [theirs, ours] = [receipt(done), receipt(await W.counter.text())];
  if (!theirs || theirs !== ours) throw new Error(`the receipts are ${theirs} and ${ours}`);
  await wait(400);
  await snap('3-paid');
  // A paid sale is held out no more.
  const after = await touch();
  if (after.did !== 'other') throw new Error(`a paid sale still opens ${after.did}`);
  await bill.shut();
  if (kind === 9) {
    // As long as the phones may still lie together, the paying app opens the same bill only once.
    await wait(8_500);
    await W.pay.shell(heldBy(link));
    await until('the old bill', async () => (await tabs(W, link)).length);
    const old = await billOf(W, link);
    await old.says(theirs);
    if (await old.run(() => /Hold to pay/.test(document.body.innerText))) throw new Error('a paid bill offers to pay again');
    await old.shut();
    notes.push(`sent again: ${await W.door.again()} and ${await W.door.again()}`);
    notes.push('the old bill only shows its receipt');
  }
  if (again) notes.push(`held ${again + 1} times`);
  if (arrived !== 1) notes.push(`the yes arrived ${arrived} times`);
  return { i, kind, amount, receipt: theirs, took, whole: Date.now() - began, notes: notes.join(', ') };
}

/** The seller's address in the link isn't the one that our server names. Whoever holds to pay reads that, and nothing leaves their wallet. */
export async function swapped(W) {
  const before = (await W.left()).length;
  await W.counter.press('Take another payment');
  const link = await sell(W, '3.00', 'Swapped');
  const other = link.replace(/#to=.*/, `#to=0x${'a1'.repeat(20)}`);
  await W.pay.shell(heldBy(other));
  const bill = await billOf(W, link);
  await bill.press('Hold to pay $3.00', 1300);
  await bill.says('This page names another address than the seller gave.');
  await wait(3_000);
  await bill.shut();
  return (await W.left()).length === before;
}

/** The receipt of the sale that stands at the till, as a file in the phone's Downloads. Gives back its name. Nothing else that the page says is written. */
export async function receiptFile({ till, counter }) {
  const files = async () => (await till.shell('ls /sdcard/Download')).split('\n').filter(Boolean);
  // A receipt is for good only when the network can't take the payment back any more.
  await until('Save receipt', async () => (await counter.text()).includes('Save receipt (PDF)'), 8 * 60_000);
  const before = await files();
  await counter.press('Save receipt (PDF)');
  await counter.says('Saved in Downloads.');
  const [name, ...more] = (await files()).filter((one) => !before.includes(one));
  if (!/^receipt-\w+( \(\d+\))?\.pdf$/.test(name ?? '') || more.length) throw new Error(`Downloads has ${[name, ...more].join(', ')} more`);
  const pdf = await till.shell(`cat '/sdcard/Download/${name}'`);
  if (!pdf.startsWith('%PDF-') || !pdf.endsWith('%%EOF')) throw new Error(`${name} is no whole PDF`);
  const other = await counter.run(
    () =>
      new Promise((said) => {
        const { intafacedReceipt: phone } = globalThis;
        phone.onmessage = ({ data }) => said(data);
        phone.postMessage(`other.apk\n${btoa('%PDF-1.4 %%EOF')}`);
      }),
  );
  if (other !== 'failed' || (await files()).length !== before.length + 1) throw new Error(`the page could write another file: ${other}`);
  return name;
}

/**
 * A refund from a wallet that opens with a passkey, which the app's window hasn't: it says where that can be confirmed, and nothing leaves the wallet. Every
 * wallet made here signs without one, so the page is told that this one doesn't, as it is of a wallet with a passkey.
 */
export async function refundElsewhere({ counter, shop, dollars }) {
  if (await counter.run(() => 'PublicKeyCredential' in window)) throw new Error('this window has passkeys now: refund in it instead');
  const source = `{ const ask = fetch; globalThis.fetch = async (...asked) => {
    const said = await ask(...asked);
    if (!said.url.includes('embeddedWallet.status')) return said;
    return new Response((await said.text()).replace(/,?"noPasskey":true/g, ''), { status: said.status, headers: said.headers });
  }; }`;
  const before = await dollars(shop.wallet);
  await counter.send('Page.enable');
  const { identifier } = await counter.send('Page.addScriptToEvaluateOnNewDocument', { source });
  await counter.send('Page.reload');
  const button = await until('a refund', async () => /Hold to refund \$[\d.,]+/.exec(await counter.text())?.[0], 60_000);
  await counter.press(button, 1300);
  await counter.says('This app can’t use passkeys. Open INTAFACED in your browser to confirm this. Nothing was signed or sent.');
  await counter.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  return (await dollars(shop.wallet)) === before;
}

/** What the network itself says about all of them. */
export async function tally(W, done, before) {
  const units = (amount) => BigInt(amount.replace('.', '')) * 10_000n;
  const sum = done.reduce((a, one) => a + units(one.amount), 0n);
  const [guest, shop, left] = [await W.dollars(W.guest.wallet), await W.dollars(W.shop.wallet), await W.left()];
  const sorted = (list) => list.map(String).sort().join();
  return {
    payments: done.length,
    receipts: new Set(done.map((one) => one.receipt)).size,
    moved: left.length,
    allToTheShop: left.every((one) => one.toShop),
    eachAmountOnce: sorted(left.map((one) => one.units)) === sorted(done.map((one) => units(one.amount))),
    sum: String(sum),
    customerPaid: String(before.guest - guest),
    shopGot: String(shop - before.shop),
    customer: [String(before.guest), String(guest)],
    shop: [String(before.shop), String(shop)],
  };
}
