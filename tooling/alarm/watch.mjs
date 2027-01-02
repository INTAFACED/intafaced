#!/usr/bin/env node
// Wakes the founders. It runs on production and on its copy for testing, and each looks at the other from outside:
//   - at home it looks every five seconds at what facts.mjs names and rings the phones itself. It needs no other service of ours: it
//     keeps its own list of the phones and sends the push straight to Apple, Google or Mozilla;
//   - at the other machine it asks the public address. When that is gone, it rings in its place, with the list it was given last.
// A phone needs only what the app already does: installed, signed in, notifications on. Nobody else's service is in between.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parsePushSubscription, sendEncryptedWebPush } from '../beta/beta-push-gateway.mjs';
import { answer, tick, unheard } from './bell.mjs';
import {
  appDown,
  backupOld,
  cannotLook,
  diskFull,
  exchangeAway,
  isNight,
  moneyOff,
  orders,
  ownMoney,
  pageOf,
  refusedByDatabase,
  shops,
  unscreened,
} from './facts.mjs';
import { holds, lock, open, ticket } from './pulse.mjs';

const LOOK_MS = 5_000;
const PHONES_MS = 30_000;
const env = process.env;
const {
  SITE,
  WATCH_KEY,
  WATCH_RINGS = 'on',
  WATCH_PUSHES = 'on',
  WATCH_OTHER_SITE = '',
  WATCH_OTHER_KEY = '',
  WATCH_STATE = '/state',
  WATCH_SYMBOL = 'BTC-PERP',
  WATCH_CONSOLE = '',
  HTTP_PORT = '8088',
} = env;
const log = (what, more = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), what, ...more }));

/** One file for each thing that has to outlive a restart. Losing it rings once too often, never once too little. */
const kept = (name, empty) => {
  const path = join(WATCH_STATE, `${name}.json`);
  let value = empty;
  try {
    value = JSON.parse(readFileSync(path, 'utf8'));
  } catch {}
  return {
    get: () => value,
    set: (next) => {
      if (JSON.stringify(next) === JSON.stringify(value)) return;
      value = next;
      mkdirSync(WATCH_STATE, { recursive: true });
      writeFileSync(`${path}.new`, JSON.stringify(next), { mode: 0o600 });
      renameSync(`${path}.new`, path);
    },
  };
};
/** `{ [alarm]: … }` of bell.mjs: what is wrong here, and what is wrong over there. */
const books = { home: kept('home', {}), other: kept('other', {}) };
/** `[{ person, second, address }]`, the phones of the founders and of the second person. */
const phones = { home: kept('phones', []), other: kept('phones-of-the-other', []) };
const vapids = { home: null, other: kept('sender-of-the-other', null) };
const heard = kept('heard', { byOther: null });
/** Services that have answered on this machine before. A new machine knows of none, and a watch that was only restarted still knows them. */
const answered = kept('answered', []);
/** What the other machine says is wrong with it, when it may not push to a phone itself. */
const told = kept('told-by-the-other', []);
/** What is wrong here and has to be rung from over there. */
let passedOn = [];

const vapid = () => {
  const { publicKey, privateKey, subject } = JSON.parse(readFileSync(env.WATCH_SENDER_FILE, 'utf8'));
  return { publicKey, privateKey, subject };
};

/** A rehearsal's phone listens at a name of its own. Everywhere else a push goes to the browsers' four companies and nowhere else. */
async function toPhone(address, sender, notice) {
  const practice = env.APP_ENV === 'test' && env.WATCH_PRACTICE_PHONE;
  const sub = practice ? JSON.parse(address) : parsePushSubscription(address);
  if (!sub) return false;
  const more = practice
    ? { subscription: { ...sub, url: new URL(sub.endpoint) }, ...(await practicePhone(practice)) }
    : { subscription: address };
  const sent = await sendEncryptedWebPush({ ...more, vapid: sender, wirePayload: notice, urgency: 'high', ttlSeconds: 3600 });
  return sent.ok === true;
}
const practicePhone = async (port) => {
  const https = await import('node:https');
  return {
    lookup: async () => [{ address: '9.9.9.9', family: 4 }],
    requestImpl: (options, done) => https.request({ ...options, port, lookup: undefined }, done),
  };
};

/** An answer is for the alarm that rang: its link opens nothing when the same thing breaks again another day. */
const turn = (id, since) => `${id} since ${since}`;

const clock = (ms) => new Date(ms).toISOString().slice(11, 16);
let saidNobody = 0;
/** Rings one alarm at everybody it is for. True when at least one phone took it. */
async function ring(where, one) {
  // Of a machine that may not push this one has no phones: then it rings those that said yes here.
  const theirs = where === 'other' && vapids.other.get() !== null;
  const sender = theirs ? vapids.other.get() : vapid();
  const to = phones[theirs ? 'other' : 'home'].get().filter((phone) => one.people === 'everybody' || !phone.second);
  const site = where === 'home' ? SITE : WATCH_OTHER_SITE;
  const words =
    one.kind === 'over'
      ? {
          title: `Over: ${one.title}`,
          body: `${site}, ${clock(one.since)} to ${clock(one.until)} UTC.${one.back.length > 0 ? ` Back: ${one.back.join(', ')}.` : ''}`,
        }
      : { title: `${one.again ? 'STILL: ' : ''}${one.title}`, body: `${one.cause}\nFirst: ${one.step}` };
  const sent = await Promise.all(
    to.map(async ({ person, address }) => {
      const query = new URLSearchParams({ on: where, id: one.id, who: person, t: ticket(WATCH_KEY, turn(one.id, one.since), person) });
      const notice = {
        ...words,
        at: Date.now(),
        alarm: { id: one.id, ...(one.kind === 'over' ? {} : { answer: `https://${SITE}/alarm/answer?${query}` }) },
      };
      try {
        return sender !== null && (await toPhone(address, sender, notice));
      } catch {
        return false;
      }
    }),
  );
  const reached = sent.filter(Boolean).length;
  // With nobody to ring it is tried at every look, and said once in a while.
  if (to.length > 0 || Date.now() - saidNobody > 10 * 60_000) {
    log(one.kind === 'over' ? 'over' : 'rang', { alarm: one.id, where, people: one.people, phones: to.length, reached });
    if (to.length === 0) saidNobody = Date.now();
  }
  return reached > 0;
}
async function keepBook(where, wrong) {
  const before = books[where].get();
  const { book, rings } = tick(before, wrong, Date.now(), isNight(env.WATCH_NIGHT, Date.now()));
  // Written down before anybody is rung: whoever answers at once has to find it.
  books[where].set(book);
  for (const one of rings)
    if (!(await ring(where, one)) && one.kind !== 'over') books[where].set(unheard(books[where].get(), one.id, before[one.id]));
}

const driver = createRequire(new URL('../../services/svc-trade/package.json', import.meta.url));
const sql = env.DATABASE_URL
  ? (await import(pathToFileURL(driver.resolve('postgres')).href)).default(env.DATABASE_URL, {
      max: 1,
      connect_timeout: 4,
      onnotice: () => {},
    })
  : null;
const targets = () => JSON.parse(readFileSync(env.WATCH_TARGETS_FILE, 'utf8')).filter((one) => one.labels.service !== 'watch');
/** What each look said last, and which of them the database refuses. */
const last = new Map();
const refused = new Set();
/** A look that fails says nothing new: what was wrong before is not over because nobody could ask. */
const unless = async (words, look) => {
  try {
    const found = await look();
    last.set(words, found);
    refused.delete(words);
    return found;
  } catch (err) {
    log(`could not look at ${words}`, { why: err instanceof Error ? err.message : String(err) });
    if (refusedByDatabase(err)) refused.add(words);
    return last.get(words) ?? [];
  }
};

let phonesReadAt = 0;
async function readPhones() {
  const founders = (env.WATCH_FOUNDERS ?? '').split(',').filter(Boolean);
  const second = env.WATCH_SECOND_PERSON || null;
  const people = [...founders, ...(second ? [second] : [])];
  if (!sql || people.length === 0 || Date.now() - phonesReadAt < PHONES_MS) return [];
  // Asked of the database and not of sign-in, which may be what is down. A phone that was signed out rings no more.
  const rows = await sql`
    SELECT user_id, address FROM notify.push_devices d WHERE user_id = ANY(${people}) AND EXISTS (
      SELECT 1 FROM identity.sessions s
       WHERE s.user_id::text = d.user_id AND s.family_id::text = d.sign_in AND NOT s.revoked AND s.expires_at > now())`;
  phonesReadAt = Date.now();
  phones.home.set(rows.map((row) => ({ person: row.user_id, second: row.user_id === second, address: row.address })));
  return [];
}

/** Signed out everywhere, or never said yes to notifications. It reaches the second person, who can tell them. */
const deaf = () =>
  phonesReadAt > 0 && !phones.home.get().some((phone) => !phone.second)
    ? [
        {
          id: 'no-phone',
          title: 'No phone of a founder would ring',
          cause: 'No founder is signed in on a phone with notifications turned on, so an alarm would wake nobody but you.',
          step: `They open ${SITE}, sign in and turn on notifications.`,
          after: 10 * 60_000,
        },
      ]
    : [];

async function home() {
  if (WATCH_RINGS !== 'on') return void (await unless('the phones', readPhones));
  const now = Date.now();
  // A database that is gone is one alarm, and the questions of it say nothing then.
  const [down, ...more] = await Promise.all([
    unless('the services', () =>
      appDown(targets(), {
        has: (one) => answered.get().includes(one),
        add: (one) => answered.set([...new Set([...answered.get(), one])].sort()),
      }),
    ),
    unless('the exchange', () => exchangeAway(env.TRADE_URL, WATCH_SYMBOL)),
    unless('the ledger', () => moneyOff(env.LEDGER_URL, now)),
    unless('the orders', () => (sql ? orders(sql, now) : [])),
    unless('our own money', () => (sql ? ownMoney(sql) : [])),
    unless('the sanctions list', () => (sql ? unscreened(sql) : [])),
    unless('payments to shops', () => (sql ? shops(sql, now, WATCH_CONSOLE) : [])),
    unless('the backup', () => backupOld(env.WATCH_BACKUP_FILE, now)),
    unless('the disk', () => diskFull(WATCH_STATE)),
    unless('the phones', readPhones),
  ]);
  const { byOther } = heard.get();
  const alone =
    byOther !== null && now - byOther > 10 * 60_000
      ? [
          {
            id: 'nobody-outside',
            title: 'Nobody watches from outside',
            cause: 'The other machine has not asked after this one for ten minutes. If this one went down now, no phone would ring.',
            step: 'On the other machine: node tooling/host/host.mjs look.',
            after: 0,
          },
        ]
      : [];
  const wrong = [...down, ...more.flat(), ...cannotLook([...refused])];
  if (WATCH_PUSHES === 'on') await keepBook('home', [...wrong, ...alone, ...deaf()]);
  else passedOn = wrong;
}

/** The other machine, by its public address, as everybody else reaches it. */
async function other() {
  if (!WATCH_OTHER_SITE) return;
  let why = null;
  let said = null;
  try {
    const res = await fetch(`https://${WATCH_OTHER_SITE}/alarm/pulse`, {
      method: 'POST',
      body: lock(WATCH_OTHER_KEY, { from: SITE }),
      signal: AbortSignal.timeout(8_000),
    });
    said = res.ok ? open(WATCH_OTHER_KEY, await res.text()) : null;
    if (!said) why = res.status === 502 ? 'watch' : `status ${res.status}`;
  } catch (err) {
    why = err instanceof Error ? String(err.cause?.code ?? err.name) : 'no answer';
  }
  if (said) {
    phones.other.set(said.phones);
    vapids.other.set(said.sender);
    told.set(said.wrong);
  }
  const gone = {
    id: 'site-gone',
    title: `${WATCH_OTHER_SITE} is gone`,
    cause: `From outside nobody reaches it (${why}). Stops that lie at the exchange go on working without us.`,
    step: "Is the machine on? Look at the hosting company's page. If it is lost: host.mjs back <recovery sheet> on an empty one.",
    after: 30_000,
  };
  const blind = {
    id: 'watch-gone',
    title: `Nobody watches inside ${WATCH_OTHER_SITE}`,
    cause: 'The site answers, and the alarm on that machine does not: an order without an answer or a full disk would ring nowhere.',
    step: 'On that machine: docker compose logs watch.',
    after: 2 * 60_000,
  };
  // Gone, it can't say that the rest is over.
  const rest = vapids.other.get() === null ? [...told.get(), ...deaf()] : [];
  await keepBook('other', why === null ? rest : [...rest, why === 'watch' ? blind : gone]);
}

const page = (title, body) =>
  `<!doctype html><meta name=viewport content="width=device-width"><meta name=robots content=noindex><title>${title}</title>` +
  `<style>body{background:#0b0c0e;color:#e8e8ea;font:17px system-ui;margin:0;padding:12vh 24px;max-width:34em}button{font:inherit;width:100%;padding:18px;border-radius:12px;border:1px solid #555;background:#17191d;color:inherit}p{white-space:pre-line;color:#a9abb2}a{display:block;padding:14px 0;color:#e8e8ea}</style>` +
  `<h1>${title}</h1>${body}`;
const safe = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://watch');
  const say = (status, text, type = 'text/html; charset=utf-8') =>
    res
      .writeHead(status, {
        'content-type': type,
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
      })
      .end(text);
  if (url.pathname === '/health') return say(200, 'ok', 'text/plain');
  if (url.pathname === '/alarm/pulse' && req.method === 'POST') {
    let text = '';
    for await (const piece of req) if ((text += piece).length > 4_000) return say(413, '', 'text/plain');
    if (!open(WATCH_KEY, text)) return say(401, '', 'text/plain');
    heard.set({ byOther: Date.now() });
    return say(
      200,
      lock(
        WATCH_KEY,
        WATCH_PUSHES === 'on' ? { phones: phones.home.get(), sender: vapid(), wrong: [] } : { phones: [], sender: null, wrong: passedOn },
      ),
      'text/plain',
    );
  }
  if (url.pathname === '/alarm/answer') {
    const [on, id, who, t] = ['on', 'id', 'who', 't'].map((name) => url.searchParams.get(name) ?? '');
    const book = books[on === 'other' ? 'other' : 'home'];
    const one = book.get()[id];
    if (!one) return say(200, page('It is over', '<p>This alarm is not on any more.</p>'));
    if (!holds(WATCH_KEY, turn(id, one.since), who, t)) return say(404, page('Nothing here', ''));
    const there = pageOf(one.page);
    // It rings once, so there is nothing to answer: the tap opens the alarm itself.
    if (there && one.once && req.method === 'GET')
      return res.writeHead(303, { location: there, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end();
    if (req.method === 'POST') {
      book.set(answer(book.get(), id, who, Date.now()));
      log('answered', { alarm: id });
    }
    const taken = book.get()[id].answered;
    return say(
      200,
      page(
        safe(one.title),
        `<p>${safe(one.cause)}\n\nFirst: ${safe(one.step)}</p>` +
          (taken
            ? `<p>Somebody is on it since ${clock(taken.at)} UTC.${one.once ? '' : ' It rings again if it is still wrong in an hour.'}</p>`
            : '<form method=post><button>I have it</button></form>') +
          (there ? `<p><a href="${safe(there)}">Open this alarm in the console</a></p>` : ''),
      ),
    );
  }
  say(404, '', 'text/plain');
});
server.requestTimeout = 10_000;
server.listen(Number(HTTP_PORT), () => log('watching', { site: SITE, other: WATCH_OTHER_SITE || null }));

const forever = async (look) => {
  for (;;) {
    const from = Date.now();
    await look().catch((err) => log('a look broke off', { why: err instanceof Error ? err.message : String(err) }));
    await new Promise((go) => setTimeout(go, Math.max(0, LOOK_MS - (Date.now() - from))));
  }
};
void forever(home);
void forever(other);
process.once('SIGTERM', () => process.exit(0));
