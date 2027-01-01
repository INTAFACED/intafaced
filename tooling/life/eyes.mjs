// What the app tells the person, beside what whoever keeps the money says. It reads the page as a person does: by its words.
import { unexplained, unpromised } from './adds.mjs';
import { cents, said, until, wait } from './world.mjs';
import { text } from './steps.mjs';

const amount = (words, after) => {
  const m = new RegExp(`${after}\\s*(?:<\\s*)?([−-]?)\\$([\\d,]+(?:\\.\\d+)?)`).exec(words);
  return m ? (m[1] ? -1n : 1n) * cents(m[2].replaceAll(',', '')) : null;
};
const near = (a, b, room = 10_000n) => a !== null && b !== null && (a > b ? a - b : b - a) <= room;

/** Under the name of the trading account: where it lies, and who may take money out of it. */
const HELD = '(?:In your account at [^.$]+\\. )?Only you can take it out';
/** What the head of Money says is held: for each bill, for the card, and what can't leave for another reason. The places under it say it once more. */
export const keptBack = (body) => {
  const from = Math.max(0, body.indexOf('Everything you have')),
    to = body.slice(from).search(new RegExp(`Trading ${HELD}`));
  const head = body.slice(from, from + (to < 0 ? 900 : to));
  return [
    ...head.matchAll(
      /(?:Set aside for [^$]+|Held for card purchases|Dollars in trading(?=\s*\$[\d,.]+\s*<?[\d.]+%, held)|Kept back)\s*(\$[\d,.]+)/g,
    ),
  ].reduce((n, [, x]) => n + amount(x, ''), 0n);
};
/** Money's own figures. `coins`: what the test coins in the wallet are worth, which no sum of dollars knows. */
export async function moneySays(p) {
  const { page } = p.t;
  if (!page.url().endsWith('/money')) await page.goto('/money');
  const body = await text(page.locator('body'));
  // While a payment is open on the page, its amount stands under the wallet's name instead of who has the key.
  const its = 'Your wallet (?:Only you have the key|[−+]\\$[\\d,.]+)';
  const wallet = amount(body, its);
  const dollars = amount(body, `${its} \\$[\\d,.]+ Dollars`) ?? 0n;
  const at = body.search(new RegExp(its));
  return {
    words: body.slice(Math.max(0, body.indexOf('Everything you have')), Math.max(0, body.indexOf('Everything you have')) + 900),
    // Its own words, for whoever has to find out why no amount stands there.
    row: at < 0 ? 'no wallet on the page' : body.slice(at, at + 160),
    all: amount(body, 'Everything you have'),
    trading: amount(body, `Trading ${HELD}(?:,?\\s*[−+]\\$[\\d,.]+ in 24h)?`),
    wallet: dollars,
    coins: wallet === null ? null : wallet - dollars,
    spending: amount(body, 'Spending(?: Money you pay with(?: Can leave now)?)?'),
    kept: keptBack(body),
    canSpend: amount(body, 'You can spend'),
    // The month that runs, under "Month by month", ends on what they have now.
    month: amount(body, 'You have now'),
    monthly: /It began with[^]*?You have now \$[\d,.]+/.exec(body)?.[0] ?? 'no month on the page',
  };
}

/**
 * Waits until the app shows what is there, and says what it doesn't: `wrong` is empty when all of it is right. `words` is the page as it stood while it was
 * wrong, and `beside` what the caller read at that moment: a page that rights itself later no longer tells why.
 */
export async function appKnows(p, there, { seconds = 12, ask = async () => null } = {}) {
  let wrong = ['nothing could be read'],
    words = '';
  const right = async () => {
    // What is there is asked again each time: a moment ago a payment out of trading may still have been unknown there.
    const { parts } = await there();
    const free = parts['Spending, free'];
    const own = parts.trading + parts.wallet + parts.savings + parts['on its way'] + free + parts['Spending, set aside'];
    const dust = parts.trading < 1_000_000n;
    const a = await moneySays(p);
    const tells = [
      // Less than it costs to leave stands under what is kept back.
      ['trading', a.trading ?? 0n, dust ? 0n : parts.trading],
      ['the wallet’s dollars', a.wallet, parts.wallet],
      ['Spending', a.spending ?? (free ? null : 0n), free],
      ['what is kept back', a.kept, parts['Spending, set aside'] + (dust ? parts.trading : 0n)],
      ['everything they have', a.all, own + (a.coins ?? 0n)],
    ];
    if (a.wallet !== parts.wallet && a.coins === null) tells.push([`the wallet has no amount beside it (“${a.row}”)`, null, parts.wallet]);
    if (a.canSpend !== null) tells.push(['what they can spend', a.canSpend, parts.wallet + free]);
    // Its parts are rounded one by one, so it can be a cent further off than an amount of its own.
    if (a.month !== null) tells.push([`what this month ends on (“${a.monthly}”)`, a.month, own + (a.coins ?? 0n), 20_000n]);
    wrong = tells
      .filter(([, app, is, room]) => !near(app, is, room))
      .map(([what, app, is]) => `${what}: the app says ${app === null ? 'nothing' : said(app)}, there is ${said(is)}`);
    words = a.words;
    return !wrong.length;
  };
  if (await until('the app shows what is there', right, { seconds, every: 1500 }).catch(() => false)) return { wrong: [] };
  const first = { wrong, words, beside: await ask().catch((e) => e.message) };
  // A wrong amount that rights itself is another fault than one that stays.
  const from = Date.now();
  const later = await until('the app shows it later', right, { seconds: 60, every: 1500 }).catch(() => false);
  const ended = later ? `right after ${Math.round(seconds + (Date.now() - from) / 1000)} s` : `still so after ${seconds + 60} s`;
  return { ...first, wrong: [...first.wrong, ended] };
}

/** What Activity's list doesn't explain of Spending, asked until it does. `there` is false in a version without the list, `wrong` is null when every cent is in it. */
export async function listKnows(p, ask) {
  // A version without the list needn't be waited for.
  const there = await p.read('spending.list').then(
    () => true,
    (e) => e.status !== 404,
  );
  if (!there) return { there, wrong: null };
  let wrong = 'the list was never read';
  const right = async () => {
    const { rows, more } = await p.read('spending.list');
    const { free, aside } = unexplained(rows, await ask(), p.id);
    const lines = rows.map((r) => `${r.kind} ${r.name ?? ''} ${r.stage} ${r.cents}, gone ${r.gone}, waits ${r.waits}`).join(', ');
    wrong = more
      ? 'it has more than one page'
      : `${said(free)} of what isn’t free and ${said(aside)} of what is set aside stand in no line of the list, or in two. The list: ${lines || 'empty'}`;
    return !more && free === 0n && aside === 0n;
  };
  return until('the list explains what is in Spending', right, { seconds: 12, every: 1500 }).then(
    () => ({ there, wrong: null }),
    () => ({ there, wrong }),
  );
}

/** What the money service has written down of the payments from the wallet, held against the network until both agree. */
export async function promisesKnow(p, ask) {
  let wrong = ['the receipts were never read'];
  const right = async () => {
    const receipts = [];
    for (let before = ''; before !== null;) {
      const page = await p.wallet(`/receipts${before && `?before=${encodeURIComponent(before)}`}`);
      receipts.push(...page.receipts);
      before = page.next;
    }
    const { ward, open } = await p.wallet('/open');
    const waiting = open.filter((r) => !r.fact).map((r) => `${r.amount} ${r.state} for ${r.room}`);
    wrong = unpromised(receipts, ward, (await ask()).left);
    if (wrong.length && waiting.length) wrong.push(`still open: ${waiting.join(', ')}`);
    return !wrong.length;
  };
  return until('the receipts say what left the wallet', right, { seconds: 15, every: 1500 }).then(
    () => [],
    () => wrong,
  );
}

/** Every line of Activity, and which of these payments stands there not at all or more than once. */
export async function history(p, events) {
  const { page } = p.t;
  await page.goto('/money');
  await page.getByRole('tab', { name: 'Activity', exact: true }).click();
  await wait(4000);
  const lines = await text(page.locator('body'));
  const list = lines.slice(Math.max(0, lines.indexOf('Everything that happened')));
  const times = ({ dollars }) => list.split(`$${dollars}`).length - 1;
  return {
    list: list.slice(0, 2500),
    missing: events.filter((e) => times(e) === 0).map((e) => e.what),
    twice: events.filter((e) => times(e) > 1).map((e) => e.what),
  };
}
