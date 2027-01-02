/**
 * "Note a bill", "add a bill", "remind me to pay rent 9500 on friday": a bill they want to be counted, and no payment. It leads to the form in Money with
 * what was said of it. What can't be read for certain stays empty there, and a sum that can be two amounts is asked for first.
 */
import type { Dec } from '../../plug.ts';
import { billAsked, notesBills, type BillAsked } from '../bill-asked.ts';
import { oneLineOn } from '../one-line.ts';
import { whichDollars } from './numbers.ts';
import { PAYS_SELF } from './room-names.ts';
import { marketsOf, type Row, type Seen } from './rows.ts';
import { amountOf, cash } from './words.ts';
import { cap } from './cap.ts';

const ASK = String.raw`^(?:(?:please|can you|could you|i want to|i need to|help me)\s+)*`,
  THE = String.raw`(?:(?:an?|the|my|our|this|another|new|upcoming)\s+)*`,
  /** "Bill", "phone bill", "rent": what it is called, with what stands behind it. */ BILL = String.raw`((?:[\p{L}&'’-]+\s+){0,2}?bills?|rent)(?:\s+reminders?)?(?![\p{L}\d])(.*)$`,
  NOTES = new RegExp(String.raw`${ASK}(?:note(?:\s+down)?|add|record|enter|track|log|create|set(?:\s+up)?)\s+${THE}${BILL}`, 'iu'),
  REMINDER = new RegExp(String.raw`${ASK}(?:add|create|new)\s+${THE}reminder(?:\s+(?:for|about|of|to\s+pay)\s+${THE}(.+))?$`, 'iu'),
  TO_PAY = new RegExp(String.raw`${ASK}remind\s+me\s+(?:that\s+i\s+(?:have|need)\s+)?to\s+pay\s+(.+)$`, 'iu'),
  ABOUT = new RegExp(String.raw`${ASK}remind\s+me\s+(?:(?:of|about|that)\s+)?${THE}${BILL}`, 'iu');

/** What was said behind the verb: its name, its sum and its day, in any order. Null: nothing here is about a bill. */
function saidIn(text: string): string | null {
  const pays = TO_PAY.exec(text)?.[1];
  if (pays) return PAYS_SELF.test(`pay ${pays}`) ? null : pays;
  const reminder = REMINDER.exec(text);
  if (reminder) return reminder[1] ?? '';
  const bill = NOTES.exec(text) ?? ABOUT.exec(text);
  return bill && `${bill[1]} ${bill[2]}`;
}

const DAY = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'],
  MONTH =
    'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?',
  LEADS = String.raw`(?:^|\s)(?:(?:is|due|on|by|before|for|at|the)\s+)*`,
  ENDS = String.raw`(?=\s|$)`,
  when = (is: string): RegExp => new RegExp(`${LEADS}${is}${ENDS}`, 'iu'),
  /** A day that can be two days, or that the form has no place for. */ UNCLEAR = when(
    String.raw`(?:(?:next|this|every|each)\s+\p{L}+|end\s+of\s+(?:the\s+|this\s+)?month|monthly|weekly|(?:\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:${MONTH})|(?:${MONTH})\s+\d{1,2}(?:st|nd|rd|th)?))`,
  ),
  NEAR = when('(today|tonight|tomorrow)'),
  WEEKDAY = when(`(${DAY.join('|')})`),
  IN = when(String.raw`in\s+(an?|\d{1,3})\s+(days?|weeks?)`),
  OF_MONTH = when(String.raw`(\d{1,2})(?:st|nd|rd|th)(?:\s+of\s+(?:the|this)\s+month)?`),
  /** The form takes no later day. */ MOST = 45;

/** How many days it is until then by their own clock. Null: no such day in the months around. */
function untilDate(date: number, now: number): number | null {
  const from = new Date(now),
    today = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  for (const ahead of [0, 1, 2]) {
    const day = new Date(from.getFullYear(), from.getMonth() + ahead, date);
    // February has no 30th, and the day after it isn't meant.
    if (day.getDate() === date && day >= today) return Math.round((day.getTime() - today.getTime()) / 86_400_000);
  }
  return null;
}
function dueIn(text: string, now: number): { days?: string; rest: string } {
  const cut = (by: RegExp): string => text.replace(by, ' ');
  if (UNCLEAR.test(text)) return { days: '', rest: cut(UNCLEAR) };
  let found: { days: number | null; rest: string } | null = null,
    m: RegExpExecArray | null;
  if ((m = NEAR.exec(text))) found = { days: m[1]!.toLowerCase() === 'tomorrow' ? 1 : 0, rest: cut(NEAR) };
  // On a Friday "on friday" is the next one: for this one somebody says today.
  else if ((m = WEEKDAY.exec(text)))
    found = { days: (DAY.indexOf(m[1]!.toLowerCase()) - new Date(now).getDay() + 7) % 7 || 7, rest: cut(WEEKDAY) };
  else if ((m = IN.exec(text))) found = { days: (/^a/i.test(m[1]!) ? 1 : Number(m[1])) * (/^w/i.test(m[2]!) ? 7 : 1), rest: cut(IN) };
  else if ((m = OF_MONTH.exec(text))) found = { days: untilDate(Number(m[1]), now), rest: cut(OF_MONTH) };
  if (!found) return { rest: text };
  return { days: found.days === null || found.days > MOST ? '' : String(found.days), rest: found.rest };
}

const SUM = /(?<![\p{L}\d.,$€£])(\$?\s?\d[\d.,]*(?:\s?k)?)(?:\s*(?:\$|(?:usd[ct]?|dollars?|bucks)(?![\p{L}])))?(?=[\s.,!?]|$)/giu,
  /** Other money than dollars: the form counts dollars, so its sum isn't put there. */ OTHER =
    /[€£¥₹]\s*[\d.,]+k?|[\d.,]+k?\s*(?:[€£¥₹]|(?:eur(?:os?)?|gbp|pounds?|chf|francs?|idr|rupiah|inr|rupees?|yen|jpy)(?![\p{L}]))/giu;

/** What somebody says of a bill. `unsure`: the question when its sum can be two amounts. Null: the words are about something else. */
export function billSaid(text: string, now: number): (BillAsked & { readonly unsure?: string }) | null {
  const said = saidIn(
    text
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/[\s.!?]+$/, ''),
  );
  if (said === null) return null;
  const { days, rest } = dueIn(said, now),
    sums = [...rest.matchAll(SUM)],
    // With two numbers nobody can say which one is the sum.
    only = sums.length === 1 && rest.search(OTHER) < 0 ? sums[0]! : null,
    read = only && amountOf(only[1]!),
    amount: Dec | null = read && Number(read) > 0 ? read : null,
    unsure = only ? whichDollars(only[1]!) : null,
    name = rest
      .replace(OTHER, ' ')
      .replace(only?.[0] ?? '', ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^(?:(?:an?|the|my|our|for)\s+)+/i, '')
      .replace(/(?:\s+(?:of|for|is|due|on|by|at|is due))+$/i, '')
      .replace(/^(?:bills?(?:\s+(?:for|of|to pay)\s*)?|of|is|due)(?=\s|$)\s*/i, '')
      .trim();
  return {
    ...(name ? { name: cap(name).slice(0, 40) } : {}),
    ...(amount ? { amount } : {}),
    ...(days === undefined ? {} : { days }),
    ...(unsure ? { unsure } : {}),
  };
}

const POT = new RegExp(
  String.raw`${ASK}(?:(?:add|make|create|open|set\s+up|show)\s+)?${THE}(?:(?:savings?|money)\s+)?pots?(?:\s+for\s+.+)?$`,
  'iu',
);
/** "Pots", "add a pot for tax": the names for parts of the safe money. */
export function potRow(s: Seen, text: string): Row | null {
  const visit = s.host.visit;
  if (!visit || !s.plug.safeMoney?.addPot || !oneLineOn() || !POT.test(text.trim()) || marketsOf(s.plug).calls.has('pot')) return null;
  return {
    id: 'pot',
    title: 'Pots',
    note: 'In Money, under Safe money',
    word: null,
    named: true,
    thing: { is: 'place', place: { id: 'pots', title: 'Pots', kind: 'room', go: () => visit({ room: 'money' }) } },
    off: null,
    means: 'pots',
  };
}

const dueWords = (days: string): string => (days === '0' ? 'due today' : days === '1' ? 'due tomorrow' : `due in ${days} days`);
/** The one row for it, in place of everything that only shares a word with it. Null: something else was typed, or Money has no such form for them. */
export function billRow(s: Seen, text: string): Row | null {
  const visit = s.host.visit,
    said = visit && billSaid(text, s.now());
  if (!visit || !said || !notesBills(s.plug)) return null;
  // A coin can be called that, and "add bill 100" then means more of it.
  if (/^add (?:bill|rent)\b/i.test(text.trim()) && marketsOf(s.plug).calls.has(text.trim().split(/\s+/)[1]!.toLowerCase())) return null;
  const { unsure, ...bill } = said,
    about = [bill.name, bill.amount && `$${cash(bill.amount)}`, bill.days && dueWords(bill.days)].filter(Boolean).join(' · ');
  return {
    id: 'bill',
    title: 'Add a bill reminder',
    note: about || 'In Money, under Safe money',
    word: null,
    named: true,
    thing: {
      is: 'place',
      place: {
        id: 'note-bill',
        title: 'Add a bill reminder',
        kind: 'room',
        go: () => {
          billAsked.set(bill);
          visit({ room: 'money' });
        },
      },
    },
    off: unsure ?? null,
    means: `bill|${JSON.stringify(bill)}`,
  };
}
