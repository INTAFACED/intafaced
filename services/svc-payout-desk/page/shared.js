import { digits, h, put } from './kit.js';
import { D } from './money.js';
import { api, Refused } from './service.js';

export const HOST = location.host,
  root = document.getElementById('app');

// ---------- what every room uses
export const untoast = () => document.querySelector('.toast')?.remove();
export const toast = (words, ms = 3200) => {
  untoast();
  const t = h('div.toast', { role: 'status' }, words);
  root.append(t);
  setTimeout(() => t.remove(), ms);
};
export async function copy(text, words) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const a = h('textarea', { style: 'position:fixed;opacity:0' });
    a.value = text;
    document.body.append(a);
    a.select();
    document.execCommand('copy');
    a.remove();
  }
  toast(words);
}
export const Pane = (cls, title, beside, ...kids) =>
  h(
    `section.pane${cls}`,
    { 'data-pane': '' },
    title
      ? h('div.title', null, h('h2', null, title), beside ? (typeof beside === 'string' ? h('span.dim', null, beside) : beside) : null)
      : null,
    ...kids,
  );
export const Press = (words, onclick, cls = '.press.quiet') => h(`button${cls}`, { type: 'button', onclick }, words);
export const Small = (...words) => h('p.small', null, ...words),
  Said = (...words) => h('p.said', null, ...words),
  KV = (a, ...b) => h('div.kv', null, h('span', null, a), h('b', null, ...b));
export const no = (code, message) => new Refused(code, message),
  SAID_NO = 'You said no in your wallet. Nothing was sent.';
/** One press, one answer: what went wrong stands where it was pressed, also when the room was drawn again meanwhile (`data-said`, see `show`). */
export function Act(words, run, box, cls = '.main-do') {
  const b = h(
    `button${cls}`,
    {
      type: 'button',
      onclick: async () => {
        if (b.disabled) return;
        b.disabled = true;
        b.setAttribute('aria-busy', 'true');
        if (box) put(box);
        try {
          await run();
        } catch (e) {
          const t = e?.code === 4001 ? SAID_NO : (e?.message ?? String(e)),
            now = box?.isConnected ? box : [...root.querySelectorAll('[data-said]')].find((x) => x.dataset.said === box?.dataset.said);
          if (now) put(now, h('p.no', { role: 'alert' }, t));
          else toast(t);
        }
        b.disabled = false;
        b.removeAttribute('aria-busy');
      },
    },
    words,
  );
  return b;
}
/** Gives a file to the person. */
export function saveFile(name, blob) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  root.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 20_000);
  toast(`${name} is saved.`);
}
/** "2026-12-27 05:41:09 +08:00": the time that this computer shows, and with what stands behind it the same moment everywhere. */
export const here = (iso) => {
  const d = new Date(iso),
    off = -d.getTimezoneOffset(),
    by = Math.abs(off);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())} ${off < 0 ? '-' : '+'}${two(Math.floor(by / 60))}:${two(by % 60)}`;
};
/** "January 2027", for what somebody is paid. `on`: how many months from now. */
export const monthOf = (on = 0, from = Date.now()) => {
  const d = new Date(from);
  return new Date(d.getFullYear(), d.getMonth() + on, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
};
export const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' '),
  two = (n) => String(n).padStart(2, '0');
export const dayOf = (iso) => {
    const d = new Date(iso);
    return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  },
  timeOf = (iso) => {
    const d = new Date(iso);
    return `${two(d.getHours())}:${two(d.getMinutes())}`;
  },
  when = (iso) => `${dayOf(iso)}, ${timeOf(iso)}`;
export const left = (iso) => {
  const m = Math.max(0, Math.floor((Date.parse(iso) - Date.now()) / 60_000)),
    a = Math.floor(m / 60);
  return a ? `${a} ${a === 1 ? 'hour' : 'hours'}` : `${m} ${m === 1 ? 'minute' : 'minutes'}`;
};
/** Every digit of an amount: cents as always, what comes after them quietly. Never rounded. */
export const coins = (v) => {
    const [a, tail] = digits(v);
    return [a, tail ? h('span.tail', null, tail) : null];
  },
  usdc = (v) => [...coins(v), ' USDC'],
  plain = (v) => digits(v).join('');
export const big = (v) => {
  const [a, tail] = digits(v);
  return [
    a.slice(0, -3),
    h('i', null, a.slice(-3)),
    tail ? h('span.tail', { style: 'font-size:.56em;letter-spacing:0;margin-left:1px' }, tail) : null,
    h('span.unit', null, 'USDC'),
  ];
};
/** Its amount, or null when it could not be read: then it is shown as it was written and never as one of its meanings. */
export const read_ = (l, p) =>
  !isAmount(l.amount) || p.problems.some((x) => x.line === l.line && x.level === 'error' && x.code.startsWith('amount')) ? null : l.amount;
export const isAmount = (t) => /^\d+(\.\d+)?$/.test(t ?? ''),
  isLess = (a, b) => D.of(a) < D.of(b),
  least = (own, all) => (own !== null && isLess(own, all) ? own : all),
  same = (a, b) => a.toLowerCase() === b.toLowerCase(),
  some = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
/** The first line of each person. Two lines with one address are two payments to one person; a line without an address stands for itself. */
export const oncePerPerson = (lines) => {
    const seen = new Set();
    return lines.filter((l) => {
      const who = l.address.trim().toLowerCase() || `line ${l.line}`;
      return !seen.has(who) && seen.add(who);
    });
  },
  /** How many people these lines are. What the service calls `people` are the lines, so that number is said as payments. */
  peopleIn = (lines) => oncePerPerson(lines).length;
/** "today", "yesterday" or "24 Dec", for something that was paid. */
export const dayWord = (iso, now = Date.now()) => {
  const day = (t) => new Date(new Date(t).getFullYear(), new Date(t).getMonth(), new Date(t).getDate(), 12).getTime(),
    ago = Math.round((day(now) - day(iso)) / 86_400_000);
  return ago === 0 ? 'today' : ago === 1 ? 'yesterday' : `on ${dayOf(iso)}`;
};
/** The first and last characters are what a person compares, so they stand out. */
export const Address = (a) =>
  /^0x[0-9a-fA-F]{40}$/.test(a)
    ? h('code.addr-of', { title: a }, h('b', null, a.slice(0, 6)), h('span', null, a.slice(6, -4)), h('b', null, a.slice(-4)))
    : h('code.addr-of.bad', null, a || 'no address');
export const TxLink = (t) => h('a.text', { href: t.url, target: '_blank', rel: 'noreferrer' }, `${t.hash.slice(0, 8)}…${t.hash.slice(-6)}`);
export const memory = {
  get(k) {
    try {
      return JSON.parse(localStorage.getItem(k) ?? 'null');
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* the page works without it */
    }
  },
  drop(k) {
    try {
      localStorage.removeItem(k);
    } catch {
      /* nothing was kept */
    }
  },
};

// ---------- the words of its states
export const STATES = {
  draft: 'Draft',
  awaiting_approval: 'Waiting for approval',
  approved: 'Approved',
  sending: 'On its way',
  seen: 'In the network, not certain yet',
  paid: 'Paid',
  expired: 'Approval ended',
  withdrawn: 'Withdrawn',
  closed: 'Over for good, not paid',
};
export const LINES = {
  listed: 'not sent',
  waiting: 'waiting',
  sending: 'on its way',
  seen: 'not certain yet',
  paid: 'paid',
  refused: 'came back, not certain yet',
  returned: 'came back',
  not_paid: 'not paid',
};
export const FREE = ['draft', 'awaiting_approval', 'approved', 'expired'],
  NEVER_SEND =
    'The money stays in that wallet until a payout is approved. Never send USDC to the payout contract yourself: nobody could get it back.',
  /** In practice nobody needs to know what a test network is. */
  NO_VALUE = (network, practice) =>
    practice ? 'This is for practice: the money isn’t real.' : `${network} is a test network: this money has no value.`,
  /** How long until nothing can change a payout any more. In practice our own network is quicker. */
  untilFinal = () => (S.config?.practice ? 'a minute' : '15 minutes');
/** What is true of every public network, said before anybody is paid and to whoever is paid. */
export const EVERYBODY = (practice) =>
    `${practice ? 'On a public network anybody can look up the whole transaction once it is paid' : 'Once it is paid, anybody can look up the whole transaction on the network'}: every address and every amount, without names. So the people you pay together can find out what the others got.${practice ? ' Here in practice they can’t.' : ''}`,
  BY_LINK = 'Anybody with the link to the approval page can read the whole list.',
  AGAIN =
    'Everybody has to approve again then. If everybody had approved the old list, whoever kept the approvals can still send that one until they end. Only one of the two can ever be paid.';

// ---------- what this browser knows of the desk
/** Whose desk was open in this browser, so that it is there by its name when somebody comes back. Its key is not kept: the wallet opens it. */
export const HOME = 'payout-desk:firm';
/** The sign-in belongs to this tab and ends with it. */
export const SESSION = 'payout-desk:session',
  session = {
    read() {
      try {
        return JSON.parse(sessionStorage.getItem(SESSION) ?? 'null');
      } catch {
        return null;
      }
    },
    keep(key) {
      S.key = key;
      try {
        if (key === null) sessionStorage.removeItem(SESSION);
        else sessionStorage.setItem(SESSION, JSON.stringify(key));
      } catch {
        /* then it lasts until the page is loaded again */
      }
    },
  };
export const S = {
  key: session.read(),
  config: null,
  firm: null,
  payouts: [],
  p: null,
  statement: null,
  /** Each paid payout in full, by its id. */
  paid: new Map(),
  /** What each address got the last time before the payout that is open. */
  before: null,
  edit: null,
  filter: 'all',
  find: '',
};
export const call = (method, path, body, headers = {}) => api(method, path, body, { authorization: `Bearer ${S.key}`, ...headers });
export const codeOf = (url) => url.split('/').at(-1);
