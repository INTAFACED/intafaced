import { clockTime, dayDate } from '../../../../shared/time.ts';
import { billSays } from '../../../base/bill-goes.ts';
import type { BankHome, BankOrder, BankPart, BankPlan } from '../../../plug/rooms/bank.ts';
import { monthDay } from '../payday/monthly.ts';

export const canStartInvoice = (home: BankHome | null | undefined) => Boolean(home?.directory.length && home.invoices && !home.unavailable);

const labels = {
  name: /^(?:from|supplier|beneficiary|recipient|biller|creditor|landlord|pay to|payee|name|vendor|account name)(?: name)?$/i,
  account: /^(?:(?:account|acct?|a\/c)(?: (?:no\.?|number))?|iban|bank account)$/i,
  bank: /^(?:bank(?: code)?|sort code|routing(?: number)?|bsb(?: (?:no\.?|number|code))?)$/i,
  amount: /^(?:amount(?: due)?|balance due|total(?: due)?|grand total)$/i,
  due: /^(?:due(?: date| day)?|pay by)$/i,
  reference: /^(?:reference|ref\.?|invoice(?: (?:no\.?|number|#))?|payment reference)$/i,
};
export type InvoiceFields = Record<keyof typeof labels, string>;
export const keys = Object.keys(labels) as (keyof InvoiceFields)[];
export const clean = (s: string) => s.replace(/[ -]/g, '').toUpperCase();
export const nameOf = (s: string) => s.trim().replace(/ +/g, ' ').toUpperCase();

/** An Australian branch and the account beside it, as they mostly stand there: "BSB 062-000 Acc: 1234 5678". Each gets its own line. */
const BSB = /^(\s*)bsb(?: (?:no\.?|number|code))?\s*[:=#]?\s*(\d{3}[ -]?\d{3})(?!\d)[\s,;|/]*/gim;

/** Keep unknown, ambiguous and missing fields blank. Never infer an amount from a subtotal or a date from a locale. */
export function readInvoice(text: string): InvoiceFields {
  const result: InvoiceFields = { name: '', account: '', bank: '', amount: '', due: '', reference: '' };
  const seen = new Set<keyof InvoiceFields>();
  for (const line of text.replace(BSB, '$1BSB: $2\n').split(/\r?\n/)) {
    const pair = /^\s*([^:=\t#]+?)\s*[:=\t#]\s*(.+?)\s*$/.exec(line);
    if (!pair?.[1] || !pair[2]) continue;
    const key = keys.find((k) => labels[k].test(pair[1] ?? ''));
    if (!key) continue;
    const value = pair[2];
    result[key] = seen.has(key) && result[key] !== value ? '' : value;
    seen.add(key);
  }
  return result;
}

/** The labels above as they stand in the middle of a line, the longest first: "Total due:" is one label and not two. */
const INSIDE =
  /(^|\s)((?:invoice|account|routing) (?:number|no\.?|#)|(?:payment )?reference|ref\.?|invoice|bank account|bank code|sort code|bsb|account name|(?:beneficiary|recipient|supplier|payee|vendor) name|pay to|beneficiary|recipient|supplier|payee|vendor|account|acct?|iban|bank|(?:amount|balance|total) due|grand total|total|amount|due (?:date|day)|due|pay by|from) ?[:=]/gi;
/**
 * An invoice that was copied as one line gets its lines back. Anything else stays as it is. Its total is never read from there: "VAT amount:" and
 * "Total incl. VAT:" can't be told from the total once the lines are gone, so the page asks for it, with the original beside it.
 */
export function linesOf(text: string): string {
  const line = text.trim();
  if (line.includes('\n')) return line;
  const lines = line.replace(INSIDE, (_, __, label: string) => `\n${labels.amount.test(label) ? '· ' : ''}${label}:`).trim(),
    { account, name } = readInvoice(lines);
  return account && name ? lines : line;
}

/** The lines that an invoice has, from what its square code says. */
const asLines = (name: string, iban: string, total: string, reference: string | undefined): string =>
  [`Pay to: ${name}`, `IBAN: ${iban}`, total && `Total: ${total}`, reference && `Reference: ${reference}`].filter(Boolean).join('\n');
/**
 * The square code on a Swiss invoice, one fact on each line (SIX, "Swiss Implementation Guidelines QR-bill"): who is paid stands first and in full, and where
 * each later fact stands is fixed, so a code with other lines isn't read. Somebody else who pays or gets the money changes nothing here.
 */
function swissSlipIn(text: string): string | null {
  const all = text.split(/\r?\n/).map((x) => x.trim()),
    [, version, letters, iban, , name] = all,
    [amount, currency] = [all[18] ?? '', all[19] ?? ''],
    [kind, structured, free] = [all[27], all[28], all[29]];
  if (!/^02\d\d$/.test(version ?? '') || letters !== '1' || !/^(?:CH|LI)\d{2}[0-9A-Z]{17}$/.test(iban ?? '') || !name) return null;
  if ((currency !== 'CHF' && currency !== 'EUR') || !['QRR', 'SCOR', 'NON'].includes(kind ?? '') || (kind === 'NON') !== !structured)
    return null;
  // Some slips leave the sum to whoever pays, and the page asks for it then.
  const total = /^(?:0|[1-9]\d*)\.\d{2}$/.test(amount) ? `${currency} ${amount}` : '';
  return asLines(name, iban!, total, structured || free);
}
/** The square code on a European invoice: one fact on each line. */
function slipIn(text: string): string | null {
  if (/^SPC\r?\n/.test(text)) return swissSlipIn(text);
  const [tag, version, letters, kind, , name, iban, amount = '', , structured, free] = text.split(/\r?\n/).map((x) => x.trim());
  if (tag !== 'BCD' || !/^00[12]$/.test(version ?? '') || !/^[1-8]$/.test(letters ?? '') || kind !== 'SCT' || !name || !iban) return null;
  // An amount written in another way could mean two things, so the page asks for it.
  const total = /^EUR\d+(?:\.\d{1,2})?$/.test(amount) ? 'EUR ' + amount.slice(3) : '';
  return asLines(name, iban, total, structured || free);
}
/** An invoice that somebody pasted or scanned where they pay. Null: these lines aren't one. */
export function invoiceIn(text: string, origin: string): string | null {
  if (!text.includes('\n')) return null;
  const slip = slipIn(text);
  if (slip || /^(?:BCD|SPC)\b/.test(text)) return slip;
  const { account, amount, name } = readInvoice(text);
  return (account && (amount || name)) || checkoutIn(text, origin) ? text : null;
}

/** The page of a payment link of ours, with the seller's address that their app wrote behind the #. */
export function checkoutIn(text: string, origin: string): string | null {
  for (const [word] of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    try {
      const u = new URL(word);
      if (u.origin === origin && /^\/pay\/[A-Za-z0-9_-]{16}$/.test(u.pathname))
        return u.pathname + (/^#to=0x[0-9a-f]{40}/i.exec(u.hash)?.[0] ?? '');
    } catch {
      continue;
    }
  }
  return null;
}

export function priceOf(raw: string) {
  const match =
    /^(?:(USD|EUR|GBP|IDR|AUD|CHF|AU?\$|\$|€|£|Rp|S?Fr\.?)\s*)?((?:0|[1-9]\d{0,11}|[1-9]\d{0,2}(?:,\d{3}){1,3}|[1-9]\d{0,2}(?:['’]\d{3}){1,3}))(?:\.(\d{1,2}))?\s*(USD|EUR|GBP|IDR|AUD|CHF)?$/i.exec(
      raw.trim(),
    );
  // "$" alone says US dollars. With a code behind the sum, the code says which dollars.
  const named = match?.[4]?.toUpperCase(),
    isDollars = match?.[1] === '$' && (named === 'USD' || named === 'AUD');
  if (!match?.[2] || (match[1] && named && !isDollars)) return null;
  const code = named ?? (match[1] ?? '').toUpperCase();
  const currency =
    code === '$'
      ? 'USD'
      : code === '€'
        ? 'EUR'
        : code === '£'
          ? 'GBP'
          : code === 'RP'
            ? 'IDR'
            : /^AU?\$$/.test(code)
              ? 'AUD'
              : /^S?FR/.test(code)
                ? 'CHF'
                : code;
  if (!currency || (currency === 'IDR' && match[3])) return null;
  const minor = BigInt(match[2].replace(/[,'’]/g, '') + (currency === 'IDR' ? '' : (match[3] ?? '').padEnd(2, '0'))).toString();
  return minor === '0' || minor.length > 12 ? null : { currency, minor };
}
export function dueDay(day: string) {
  if (day.startsWith('0000') || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const date = new Date(day + 'T00:00:00');
  if (!Number.isFinite(date.getTime()) || date.getDate() !== Number(day.slice(-2))) return null;
  return date.getTime();
}

/** An invoice without a day can be paid now. Only one that waits for its day needs one. */
export const DAY_LIKE = 'Use a due date like 2027-01-15.';
export function inspect(fields: InvoiceFields, home: BankHome, withoutReference = false) {
  const name = nameOf(fields.name),
    account = clean(fields.account),
    bank = clean(fields.bank);
  const price = priceOf(fields.amount);
  const matches = home.directory.filter(
    (d) => nameOf(d.name) === name && clean(d.account) === account && (!bank || clean(d.bank) === bank),
  );
  const destination = matches.length === 1 ? matches[0] : undefined;
  const previous = home.invoices?.find((i) => home.payees.some((p) => p.id === i.payee && nameOf(p.name) === name));
  const prior = home.payees.find((p) => p.id === previous?.payee);
  const reference = withoutReference ? '' : fields.reference.trim().toUpperCase();
  const existing = home.orders.find(
    (o) =>
      o.stage !== 'cancelled' &&
      !(o.fromWallet && o.stage === 'returned') &&
      o.reference === reference &&
      home.payees.some((p) => p.id === o.payee && nameOf(p.name) === name),
  );
  const due = dueDay(fields.due);
  const problem = !home.invoices
    ? 'This bank can’t check previous invoices yet.'
    : !name || !account
      ? 'Check the name and account.'
      : !destination
        ? 'This name and account don’t match one bank record.'
        : !price || price.currency !== destination.currency
          ? 'Check the total and currency. This account takes ' + destination.currency + '.'
          : !due && fields.due.trim()
            ? DAY_LIKE
            : !withoutReference && !/^[A-Z0-9][A-Z0-9_./-]{0,47}$/.test(reference)
              ? 'Check the invoice reference. Use up to 48 letters, digits, dots, slashes, underscores or dashes.'
              : null;
  return { destination, price, previous, prior, existing, reference, due, invoiceDueDay: fields.due, problem };
}

type Reading = ReturnType<typeof inspect>;
/** `D`: whoever sets a bill aside has its day, and only one that is paid now can be without. */
export async function checkInvoice<D extends number | null>(
  bank: Pick<BankPart, 'save' | 'quote'>,
  reading: Omit<Reading, 'due'> & { readonly due: D },
) {
  const { destination, price, previous, reference, problem, due, existing } = reading;
  if (problem || existing || !destination || !price) throw new Error('Check the invoice details again.');
  const { name, account, country, bank: code } = destination;
  const saved = await bank.save({ id: crypto.randomUUID(), name, account, country, bank: code });
  if (saved.match !== 'exact' || !saved.id) throw new Error('The bank couldn’t verify that name and account.');
  const { preview, ...quote } = await bank.quote(saved.id, price.minor);
  if (!preview) throw new Error('The bank could not confirm the rate and when this can leave. Check again.');
  if (quote.payee !== saved.id || quote.minor !== price.minor || quote.currency !== price.currency || quote.fee !== '0')
    throw new Error('The quote changed. Check the invoice again.');
  const terms: Omit<BankPlan, 'firstMs'> = {
    ...quote,
    id: crypto.randomUUID(),
    source: 'new',
    cadence: 'once',
    times: '1',
    ...(reference
      ? { reference, ...(due ? { invoiceDueDay: reading.invoiceDueDay } : {}), previousInvoice: previous?.plan ?? 'first' }
      : {}),
  };
  return { terms, preview, changed: Boolean(previous && previous.payee !== saved.id), due, destination };
}

export function recentPayment(orders: readonly BankOrder[], plan: Pick<BankPlan, 'payee' | 'minor'>, due: number) {
  const active = orders.filter(
    (o) =>
      !o.toSign &&
      o.payee === plan.payee &&
      o.minor === plan.minor &&
      o.stage !== 'cancelled' &&
      o.stage !== 'returned' &&
      o.stage !== 'stopped',
  );
  active.sort((a, b) => Number(b.dueMs) - Number(a.dueMs) || a.id.localeCompare(b.id));
  const next = new Map(active.map((o) => [o.repeatedFrom, o]));
  let prior = active.find((o) => Math.abs(Number(o.dueMs) - due) <= 60_000);
  for (let i = 0; prior && i < active.length; i++) {
    const successor = next.get(prior.id);
    if (!successor) break;
    prior = successor;
  }
  return prior;
}

const DAY_MS = 86_400_000;
/** The room for it, as the bank counts: what goes within a day shares it with all else that leaves, a later one counts with the bills. */
export function roomFor({ preview, due }: Pick<Awaited<ReturnType<typeof checkInvoice>>, 'preview' | 'due'>, when: 'now' | 'due') {
  const soon = when === 'now' || due === null || due <= Number(preview.atMs) + DAY_MS;
  return { soon, left: soon ? preview.nowLeft : preview.dayLeft };
}

const moment = (ms: string): string => dayDate(Number(ms)) + ', ' + clockTime(Number(ms));
/** The day printed on the bill beside when its money went and came. Null while there is none of them. */
export function datesOf({ invoiceDueDay, leftMs, arrivedMs }: Pick<BankOrder, 'invoiceDueDay' | 'leftMs' | 'arrivedMs'>): string | null {
  const all = [
    invoiceDueDay && 'due ' + dayDate(invoiceDueDay),
    leftMs && 'sent ' + moment(leftMs),
    arrivedMs && 'arrived ' + moment(arrivedMs),
  ]
    .filter(Boolean)
    .join(' · ');
  return all ? all[0]!.toUpperCase() + all.slice(1) : null;
}

const LEFT: Partial<Record<BankOrder['stage'], string>> = {
  accepted: 'The bank accepted the transfer.',
  on_way: 'On the way to their account.',
  arrived: 'Arrived in their account.',
  stopped: 'Stopped by the bank.',
  returned: 'Returned by the bank.',
  cancelled: 'Cancelled.',
};
/** One that goes from their own wallet: its dollars wait in the payment contract, and Spending never has them. */
const FROM_WALLET: Partial<Record<BankOrder['stage'], string>> = {
  waiting: 'Not sent from your wallet yet. It expires after about 10 minutes.',
  on_way: 'The bank has paid it. This is being written down.',
  arrived: 'Arrived in their account.',
  cancelling: 'Not paid. The money is on its way back to your wallet.',
  cancelled: 'Not paid. Nothing left your wallet.',
  returned: 'Not paid. The money is back in your wallet.',
};
export const receiptLine = (o: BankOrder, frozen = false): string =>
  (o.fromWallet && (FROM_WALLET[o.stage] ?? 'Set aside for them. Waiting for confirmation that it arrived. Don’t pay again.')) ||
  (billSays(o, Date.now(), frozen) ??
    (o.expired ? 'It didn’t go out in time. What was set aside is free again.' : (LEFT[o.stage] ?? 'Checking with the bank.')));

const LONG_MS = 3 * 3_600_000;
/**
 * What is said of a bill under way while its bank doesn't answer: when they paid it, how old the last answer is, and after some hours what becomes of the
 * money. From their own wallet it waits in the payment contract, which gives it back by itself once its time is over. What left Spending comes back only when
 * the bank says that it wasn't paid, so no more than that is said.
 */
export function silenceSays(o: BankOrder, now: number): { paid: string; heard: string; long: string | null } {
  return {
    paid: o.fromWallet ? `You paid on ${moment(o.dueMs)}` : `Due to leave Spending on ${moment(o.dueMs)}`,
    heard: o.heardMs ? `Last answer from the bank: ${moment(o.heardMs)}` : 'The bank hasn’t said anything about this payment yet.',
    long:
      // One that they haven't signed has moved nothing and ends by itself. One that isn't paid says already that it comes back.
      now - Number(o.dueMs) < LONG_MS || o.stage === 'waiting' || o.stage === 'cancelling'
        ? null
        : o.fromWallet
          ? 'This is taking longer than usual. Your money isn’t lost: it arrives in their account, or it comes back to your wallet.'
          : 'This is taking longer than usual. If the bank says it wasn’t paid, the money comes back to Spending.',
  };
}

/** Whether a monthly bill goes on after this one. Null: it was for one time. */
export function monthsAfter(order: BankOrder, orders: readonly BankOrder[]): string | null {
  const newest = orders.filter((o) => o.plan === order.plan).reduce((a, b) => (Number(b.dueMs) > Number(a.dueMs) ? b : a), order),
    { monthly } = newest;
  if (!monthly) return null;
  // A later month that still waits is the next one. One that is over has the one after it.
  const at = newest.id !== order.id && (newest.stage === 'waiting' || newest.stage === 'reserved') ? newest.dueMs : monthly.nextMs;
  return monthly.stopped || at === null
    ? 'The monthly bill is stopped. No other month will leave.'
    : `The next month stays scheduled, for ${monthDay(at, monthly.timeZone)}.`;
}
