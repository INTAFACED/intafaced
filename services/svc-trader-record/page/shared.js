import { api, take, now } from './service.js';
import { h, put, Mark } from './kit.js';

export const DAY = 86_400_000;
export const root = document.getElementById('app');
const MONTHS = 'January February March April May June July August September October November December'.split(' ');
export const atTime = (t) => {
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${new Date(t).toISOString().slice(11, 16)} (UTC)`;
};
/** 130 is "about 2 hours and 10 minutes". */
export const some = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
export const long = (m) => {
  const a = Math.floor(m / 60),
    b = m % 60;
  return [a ? some(a, 'hour') : '', b || !a ? some(b, 'minute') : ''].filter(Boolean).join(' and ');
};

// ---------- what every room uses
export const toast = (words) => {
  document.querySelector('.toast')?.remove();
  const t = h('div.toast', { role: 'status' }, words);
  root.append(t);
  setTimeout(() => t.remove(), 3200);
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
export const say = (err) => (err instanceof TypeError ? 'We can’t be reached right now. Nothing is lost: try again.' : err.message);
export function Act(words, run, box, cls = '.main-do') {
  const b = h(
    `button${cls}`,
    {
      type: 'button',
      onclick: async () => {
        if (b.disabled) return;
        b.disabled = true;
        put(box);
        try {
          await run();
        } catch (err) {
          put(box, h('p.no', { role: 'alert' }, say(err)));
        }
        b.disabled = false;
      },
    },
    words,
  );
  return b;
}
/** Saves a file of a record under the name the service gives it. */
export const save = async (path) => {
  const { name, blob } = await take(path),
    a = h('a', { href: URL.createObjectURL(blob), download: name });
  root.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 20_000);
  toast(`${name} is saved.`);
};
export const minus = (t) => t.replace('-', '−');

/**
 * The records seen on this device: their links, so that whoever closed the page finds the way back, and for those made here the key that can delete them. The service gives that key
 * once, in the answer to making a record, so it is never dropped by itself. Nothing is asked about the records here: that would count as opening them, and one that nobody opens has
 * to go after its 90 days.
 */
const held = new Map();
export const mine = {
  read() {
    try {
      return JSON.parse(localStorage.getItem('intafaced.records')) ?? [];
    } catch {
      return [];
    }
  },
  write(list) {
    try {
      let others = 0;
      localStorage.setItem('intafaced.records', JSON.stringify(list.filter((x) => x.key || ++others <= 12)));
    } catch {
      /* a browser that keeps nothing */
    }
  },
  note(r) {
    if (r.deleteKey) held.set(r.id, r.deleteKey);
    const was = this.read(),
      key = this.key(r.id);
    this.write([
      {
        id: r.id,
        address: r.address,
        state: r.state === 'ready' ? (r.result.files.length ? 'signed' : 'not signed') : r.state,
        at: now(),
        ...(key ? { key } : r.deletedBy === 'link' ? { link: true } : {}),
      },
      ...was.filter((x) => x.id !== r.id),
    ]);
  },
  /** Null for everybody who only has the link. */
  key(id) {
    return held.get(id) ?? this.read().find((x) => x.id === id)?.key ?? null;
  },
  /** From the maker's own link. */
  take(id, key) {
    if (this.key(id) === null) held.set(id, key);
  },
  drop(id) {
    held.delete(id);
    this.write(this.read().filter((x) => x.id !== id));
  },
};

/** What is open. `turn` goes up with every step to another page, so that an answer to an earlier one comes too late. */
export const here = { turn: 0, room: null };
/** What the service says about its times. */
export const pace = { small: null, middle: null, keepDays: null, pointsPerMinute: 1 };
/**
 * A second press, or another try after a lost answer, is the same request until its record is finished. It is kept over a reload as well: only
 * whoever has this key gets the one that can delete the record.
 */
const REQUEST = 'intafaced.record-request';
let asked = null;
export const keyFor = (body) => {
  const wish = JSON.stringify(body);
  try {
    asked ??= JSON.parse(sessionStorage.getItem(REQUEST));
  } catch {
    /* a browser that keeps nothing */
  }
  if (asked?.wish !== wish)
    asked = { wish, key: [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('') };
  try {
    sessionStorage.setItem(REQUEST, JSON.stringify(asked));
  } catch {
    /* the same */
  }
  return asked.key;
};
/** Which record came of it. */
export const became = (id) => {
  if (asked === null) return;
  asked.id = id;
  try {
    sessionStorage.setItem(REQUEST, JSON.stringify(asked));
  } catch {
    /* the same */
  }
};
/** This record is over, whoever sees that and wherever: from now on the same wish is a new request. Another record's end says nothing about it. */
export const answered = (id) => {
  try {
    asked ??= JSON.parse(sessionStorage.getItem(REQUEST));
  } catch {
    /* a browser that keeps nothing */
  }
  if (asked?.id !== id) return;
  asked = null;
  try {
    sessionStorage.removeItem(REQUEST);
  } catch {
    /* the same */
  }
};
export const kept = () =>
  pace.keepDays
    ? `We keep this until you delete the record, or until nobody has opened it for ${pace.keepDays === 1 ? 'a day' : `${pace.keepDays} days`}. Then it is deleted by itself.`
    : 'We keep this until you delete the record.';
/** A sheet with what was found on it. */
export const Sheet = (state) =>
  h(
    `div.sheet-of.${state}`,
    { 'aria-hidden': 'true' },
    h('b', null),
    Array.from({ length: 11 }, (_, i) => h('i', { style: `width:${[70, 92, 84, 96, 60, 88, 93, 79, 95, 66, 90][i]}%` })),
    h('em', null, Mark(state === 'good' ? 'seal' : state === 'asks' ? 'find' : state === 'test' ? 'warn' : 'shut')),
  );
export const followed = ({ followedSince }) =>
  `We have been following this address since ${atTime(followedSince)}, so that later records of it stay complete. That ends when this record is deleted, unless another one wants it too.`;
/** The example has made-up figures and an address of its own. It is the same for everybody and nobody can delete it; its files are the samples for the check. */
export const EXAMPLE = 'example';
let kept_ = null;
export const example = () =>
  (kept_ ??= api('GET', '/example/record.json').catch((e) => {
    kept_ = null;
    throw e;
  }));
/** Whoever has the key, and for a record from before there were keys whoever has its link. */
export const mayDelete = (r) => r.id !== EXAMPLE && (mine.key(r.id) !== null || r.deletedBy === 'link');
export const NAMES = {
  entries: 'Kinds of entries',
  trades: 'Trades follow on',
  money: 'The money adds up',
  results: 'Results',
  volume: 'Traded amount',
  fees: 'Fees',
  funding: 'Funding',
  transfers: 'Paid in and out',
  start: 'Start',
};
/** What each check asks, for whoever waits. Whether it holds is said by the service alone, in its own words. */
export const ASKS = {
  entries: 'do we know every kind there is?',
  trades: 'does each one lead to the next?',
  money: 'does it come to what is there now?',
  results: 'are they the ones Hyperliquid states?',
  volume: 'is it the sum Hyperliquid counts?',
  fees: 'does each fit the schedule of its day?',
  funding: 'one for every hour, and no other?',
  transfers: 'are they in the other side’s list too?',
  start: 'does it begin at nothing?',
};
export const AGAINST = () =>
  h(
    'div.against',
    null,
    Object.entries(NAMES).map(([k, w]) => h('div.ck', null, h('i.dot'), h('b', null, w), h('span', null, ASKS[k]))),
  );
