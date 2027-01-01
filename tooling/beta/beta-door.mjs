#!/usr/bin/env node
/**
 * An entrance to the beta for people who take no seat at the outer login (project-state#6129). SWITCHED OFF: without `"open": true` in its file it
 * answers nobody, and its public name leads here only once the owner has the tunnel point to it.
 *
 *   https://in.intafaced.com/in/<code>  ->  127.0.0.1:6215 (frontDoor in beta-front.mjs)  ->  the app's own front
 *
 * One code is for one person. Whoever presses "Come in" first has it, in that browser; the same browser may press again, nobody else can. A second
 * device of theirs comes in by /in/another, which makes a link that lasts ten minutes. Each code has an end, all of them together have a most, and one
 * that is taken back is out at once: page, calls and open lines.
 *
 * Behind it is the app's own sign-in, as for everybody: this door tells the front which guest asks, in words that only this process can sign, and the
 * front treats them like any viewer. The guest's address is made up here (`guest-…@local-test.invalid`), so no code ever opens an account that somebody
 * has by their own address. What the outer login protects stays behind it: the mailbox and the pages beside the app read no words of this door, and the
 * film, the tour, builds that are tried out and recording are refused or left out here.
 *
 * The file holds no code, only what it hashes to, and the links go into a private file beside it, never on the screen.
 *
 *   beta-host.mjs door                                    who has come in, by number
 *   beta-host.mjs door make <how many> [--group <the group's part of its link>] [--days 30] [--most 100]
 *   beta-host.mjs door until <number|all> <YYYY-MM-DD>    another end
 *   beta-host.mjs door back <number>                      takes it back, and ends their sign-ins
 *   beta-host.mjs door open | shut
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const DOOR_HOST = 'in.intafaced.com';
const DOOR_ORIGIN = `https://${DOOR_HOST}`;
export const DOOR_LISTEN = 6215;
const COOKIE = '__Host-intafaced_in';
const TRIES_COOKIE = '__Host-intafaced_in_by';
const DAY_MS = 86_400_000;
const PAIR_MS = 10 * 60_000;
const WRONG_PER_MINUTE = 20;
const CODE = /^[a-z2-9]{20}$/;
const GROUP = /^[\w-]{8,64}$/;
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
/** The viewer's name that the front makes of a guest's address. Whoever has one is never recorded. */
export const isGuest = (viewer) => /^guest-[a-z2-9]{12}-local-test-invalid-[0-9a-f]{10}$/.test(String(viewer ?? ''));
const addressOf = (guest) => `${guest}@local-test.invalid`;

const hashed = (text) => createHash('sha256').update(text).digest('hex');
/** Letters thrown evenly: a byte that would favour the first ones is thrown again. */
function thrown(length) {
  let out = '';
  while (out.length < length) for (const b of randomBytes(length)) if (b < 248 && out.length < length) out += LETTERS[b % LETTERS.length];
  return out;
}

// What this process says to itself. The key never leaves it, and is another one after each start.
const OWN_KEY = randomBytes(32);
const OWN_KIND = 'own-door';
const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const sealOf = (key, text) => createHmac('sha256', key).update(text).digest('base64url');
const same = (a, b) => {
  const [x, y] = [Buffer.from(String(a)), Buffer.from(String(b))];
  return x.length === y.length && timingSafeEqual(x, y);
};
function words(email, now) {
  const text = `${part({ alg: 'HS256', kid: OWN_KIND })}.${part({ email, exp: Math.floor(now / 1000) + 60 })}`;
  return `${text}.${sealOf(OWN_KEY, text)}`;
}
/** Who this door says somebody is, or null for anything it didn't sign just now. */
export function doorClaims(token, now = Date.now()) {
  const [head, body, seal, more] = String(token ?? '').split('.');
  if (!head || !body || !seal || more !== undefined || !same(seal, sealOf(OWN_KEY, `${head}.${body}`))) return null;
  const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  return claims.exp * 1000 > now ? claims : null;
}

export const doorPaths = (root = path.join(os.homedir(), '.intafaced', 'beta')) => ({
  dir: path.join(root, 'door'),
  file: path.join(root, 'door', 'door.json'),
  key: path.join(root, 'door', 'key'),
});
const EMPTY = Object.freeze({ kind: 'intafaced-beta-door', open: false, most: 100, codes: [] });
/** Null: it is there and can't be read, which opens nothing. */
function readDoor(paths) {
  try {
    const doc = JSON.parse(fs.readFileSync(paths.file, 'utf8'));
    return doc?.kind === EMPTY.kind && Array.isArray(doc.codes) ? doc : null;
  } catch (err) {
    return err.code === 'ENOENT' ? structuredClone(EMPTY) : null;
  }
}
const pause = (ms) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** One change at a time, whether it comes from here or from the command beside it. `change` throws to leave everything as it was. */
function changeDoor(paths, change) {
  fs.mkdirSync(paths.dir, { recursive: true, mode: 0o700 });
  const lock = `${paths.file}.lock`;
  for (let tries = 0; ; tries++) {
    try {
      fs.closeSync(fs.openSync(lock, 'wx', 0o600));
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      // Left behind by one that was cut off: a change takes milliseconds.
      const since = fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs;
      if (since !== undefined && Date.now() - since > 5_000) fs.rmSync(lock, { force: true });
      else if (tries > 100) throw new Error('the door is being changed by somebody else');
      else pause(10);
    }
  }
  try {
    const doc = readDoor(paths);
    if (doc === null) throw new Error(`${paths.file} can't be read, so nothing was changed`);
    const out = change(doc);
    const next = `${paths.file}.${process.pid}.tmp`;
    fs.writeFileSync(next, `${JSON.stringify(doc, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(next, paths.file);
    return out;
  } finally {
    fs.rmSync(lock, { force: true });
  }
}
function keyOf(paths) {
  try {
    return fs.readFileSync(paths.key, 'utf8').trim();
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  fs.mkdirSync(paths.dir, { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(paths.key, `${randomBytes(32).toString('hex')}\n`, { mode: 0o600, flag: 'wx' });
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }
  return fs.readFileSync(paths.key, 'utf8').trim();
}

const stands = (one, now) => one.back === undefined && Date.parse(one.ends) > now;
/** What a code is now. `mine`: this browser pressed it before. */
function codeNow(doc, code, by, now) {
  const one = doc.codes.find((c) => c.hash === hashed(code));
  if (!one || !stands(one, now)) return { is: 'over' };
  if (one.guest === undefined) return { is: 'free', one };
  return by && one.by === hashed(by) ? { is: 'mine', one } : { is: 'used' };
}
/** Takes the code for whoever pressed. Throws nothing: 'used' or 'over' is an answer. */
function comeIn(paths, code, by, now) {
  return changeDoor(paths, (doc) => {
    const at = codeNow(doc, code, by, now);
    if (at.is === 'free') Object.assign(at.one, { guest: `guest-${thrown(12)}`, by: hashed(by), in: new Date(now).toISOString() });
    return at.one ? { is: 'in', guest: at.one.guest, group: at.one.group ?? null } : at;
  });
}

const cookieIn = (headers, name) =>
  String(headers.cookie ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1) ?? null;
const kept = (name, value, seconds) => `${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;
const safe = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** What a guest may ask of the front beside the app itself. Everything else under its own paths is for the beta's own people. */
const FRONTS = /^\/__beta\/(?:state|watch\.js|code|error|asked|felt|answer|tell(?:[/-].*)?)$/;
const isForbidden = (pathname) => (/^\/__(?:beta|tour)/.test(pathname) && !FRONTS.test(pathname)) || /^\/film(?:\/|$)/.test(pathname);

/**
 * The entrance itself. `to`: the port of the app's front. `as`: its name and origin there. `style` and `mark`: how the beta's own pages look.
 */
export function createDoor({ paths = doorPaths(), to, as, style = '', mark = '<b>INTAFACED</b>', now = () => Date.now() }) {
  let read = { at: null, doc: null };
  const doc = () => {
    const at = fs.statSync(paths.file, { throwIfNoEntry: false });
    const sign = at ? `${at.ino} ${at.mtimeMs} ${at.size}` : 'none';
    if (read.at !== sign) read = { at: sign, doc: readDoor(paths) };
    return read.doc;
  };
  const guestIn = (headers) => {
    const [guest, seal, more] = (cookieIn(headers, COOKIE) ?? '').split('.');
    const d = doc();
    if (!guest || !seal || more !== undefined || d?.open !== true || !same(seal, sealOf(keyOf(paths), guest))) return null;
    const one = d.codes.find((c) => c.guest === guest);
    return one && stands(one, now()) ? { guest, ends: Date.parse(one.ends) } : null;
  };
  const wrong = new Map();
  const tooMany = (req, add) => {
    const who = String(req.headers['cf-connecting-ip'] ?? req.socket.remoteAddress),
      minute = Math.floor(now() / 60_000);
    if (wrong.size > 5_000) wrong.clear();
    const count = (wrong.get(who)?.minute === minute ? wrong.get(who).count : 0) + add;
    wrong.set(who, { minute, count });
    return count > WRONG_PER_MINUTE;
  };
  /** A second device of somebody who is in, for ten minutes and once. */
  const pairs = new Map();
  const pairOf = (code) => {
    const one = pairs.get(hashed(code));
    return one && one.until > now() ? one : null;
  };

  const page = (res, status, { title, line, rest = '' }, headers = {}) => {
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="dark"><meta name="robots" content="noindex"><title>${title} · INTAFACED</title><style>${style}
.go{min-block-size:48px;min-inline-size:220px;margin-block-start:16px;padding:0 20px;font:500 15px/20px var(--font,sans-serif);color:#f6f7f8;background:#1c1e22;border:1px solid #6c7079;border-radius:10px;cursor:pointer}.go:focus-visible{outline:2px solid #f6f7f8;outline-offset:2px}
.copy{display:block;inline-size:100%;margin-block-start:12px;padding:14px;font:400 14px/20px ui-monospace,monospace;color:#f6f7f8;background:#07080a;border:1px solid #383b41;border-radius:8px;overflow-wrap:anywhere;user-select:all}</style></head>
<body><div class="brand">${mark}</div><main><section class="panel"><div class="card"><h1>${title}</h1><p class="line">${line}</p>${rest}</div></section></main></body></html>`;
    res.writeHead(status, {
      'content-type': 'text/html; charset=utf-8',
      'content-length': Buffer.byteLength(html),
      'cache-control': 'no-store',
      // The path holds the code, so nobody is told it. With `no-referrer` a browser also hides from us which page pressed the button (`Origin: null`).
      'referrer-policy': 'strict-origin',
      'x-content-type-options': 'nosniff',
      'content-security-policy':
        "default-src 'none'; style-src 'unsafe-inline'; font-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      ...headers,
    });
    res.end(html);
  };
  const OVER = { title: 'This invitation is over', line: 'Ask whoever sent it for a new one.' };
  const USED = {
    title: 'This invitation was used',
    line: `It is for one person. Was it you, on another device? Open ${DOOR_HOST}/in/another there, and it gives you a link for this one.`,
  };
  const BUSY = { title: 'Try again in a minute', line: 'Too many invitations were tried from here.' };
  const wantsPage = (req) => req.method === 'GET' && /\btext\/html\b/.test(String(req.headers.accept ?? ''));
  const refuse = (req, res) => {
    req.resume();
    if (wantsPage(req))
      return page(res, 403, { title: 'Come in by your invitation', line: 'Open the link you were sent, on this device.' });
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    res.end('come in by your invitation first');
  };
  const letIn = (res, guest, group, extra = []) => {
    const ends = Date.parse(doc().codes.find((c) => c.guest === guest).ends);
    const seconds = Math.max(1, Math.floor((ends - now()) / 1000));
    res.writeHead(303, {
      location: group ? `/join/${group}` : '/',
      'set-cookie': [kept(COOKIE, `${guest}.${sealOf(keyOf(paths), guest)}`, seconds), ...extra],
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    });
    res.end();
  };
  function invited(req, res, code) {
    req.resume();
    const by = cookieIn(req.headers, TRIES_COOKIE);
    if (tooMany(req, 0)) return page(res, 429, BUSY);
    const pair = CODE.test(code) ? pairOf(code) : null;
    const at = pair ? { is: 'free' } : CODE.test(code) ? codeNow(doc(), code, by, now()) : { is: 'over' };
    if (at.is === 'over' || at.is === 'used') {
      tooMany(req, 1);
      return page(res, at.is === 'over' ? 404 : 409, at.is === 'over' ? OVER : USED);
    }
    if (req.method === 'POST') {
      // Only the button on this very page: a link that somebody else's page presses for them would put them into another person's account.
      if (req.headers.origin !== DOOR_ORIGIN || !by)
        return page(res, 403, { title: 'Press the button once more', line: 'Open your link again.' });
      if (pair) {
        pairs.delete(hashed(code));
        return doc().codes.some((c) => c.guest === pair.guest && stands(c, now())) ? letIn(res, pair.guest, null) : page(res, 404, OVER);
      }
      const now_ = comeIn(paths, code, by, now());
      if (now_.is !== 'in') return page(res, 409, now_.is === 'used' ? USED : OVER);
      return letIn(res, now_.guest, now_.group);
    }
    // Chats open a link by themselves to draw a picture of it. So opening it uses nothing up: only the press does.
    page(
      res,
      200,
      {
        title: pair ? 'Come in on this device' : 'You are invited',
        line: pair
          ? 'You go on with your own account.'
          : 'This link is for you alone. It opens INTAFACED in this browser. The money in it isn’t real.',
        rest: '<form method="post"><button class="go">Come in</button></form>',
      },
      by ? {} : { 'set-cookie': kept(TRIES_COOKIE, randomBytes(24).toString('base64url'), 30 * 86_400) },
    );
  }
  function another(req, res) {
    req.resume();
    const who = guestIn(req.headers);
    if (!who) return refuse(req, res);
    if (req.method !== 'POST')
      return page(res, 200, {
        title: 'Your other device',
        line: 'Make a link and open it there. It works once, for ten minutes. It opens your account, so send it to nobody.',
        rest: '<form method="post"><button class="go">Make the link</button></form>',
      });
    if (req.headers.origin !== DOOR_ORIGIN) return refuse(req, res);
    for (const [key, one] of pairs) if (one.guest === who.guest || one.until <= now()) pairs.delete(key);
    const code = thrown(20);
    pairs.set(hashed(code), { guest: who.guest, until: now() + PAIR_MS });
    page(res, 200, {
      title: 'Open this on your other device',
      line: 'Within ten minutes, once.',
      rest: `<code class="copy">${safe(`${DOOR_ORIGIN}/in/${code}`)}</code>`,
    });
  }

  /** What goes on to the front: nothing that a guest could say about themselves, and who this door says they are. */
  const passed = (req, guest) => {
    const headers = {};
    for (const [k, v] of Object.entries(req.headers))
      if (!/^(?:cf-access-|x-beta-|x-forwarded-|x-intafaced-|forwarded$|x-real-ip$)/.test(k)) headers[k] = v;
    headers.host = as.host;
    if (headers.origin === DOOR_ORIGIN) headers.origin = as.origin;
    // A page that pretends to come from the beta's own address isn't one of ours.
    else if (headers.origin === as.origin) headers.origin = 'null';
    if (typeof headers.referer === 'string')
      headers.referer = headers.referer.startsWith(`${DOOR_ORIGIN}/`)
        ? as.origin + headers.referer.slice(DOOR_ORIGIN.length)
        : `${as.origin}/`;
    const cookies = String(req.headers.cookie ?? '')
      .split(';')
      .map((c) => c.trim())
      .filter((c) => c && !/^(?:CF_Authorization|__Host-intafaced_in|__Host-intafaced_in_by|intafaced_(?:tour|try|full_way))=/i.test(c));
    if (cookies.length > 0) headers.cookie = cookies.join('; ');
    else delete headers.cookie;
    headers['cf-access-jwt-assertion'] = words(addressOf(guest), now());
    return headers;
  };
  const there = (location) =>
    location === as.origin || location.startsWith(`${as.origin}/`) ? DOOR_ORIGIN + location.slice(as.origin.length) : location;
  const asks = (req) => {
    const url = new URL(req.url, DOOR_ORIGIN);
    if (!url.searchParams.has('try')) return req.url;
    url.searchParams.delete('try');
    return url.pathname + url.search;
  };
  const isOdd = (req) => {
    const raw = String(req.url ?? '').split(/[?#]/)[0];
    return !raw.startsWith('/') || !URL.canParse(raw, DOOR_ORIGIN) || new URL(raw, DOOR_ORIGIN).pathname !== raw || raw.startsWith('//');
  };

  const server = http.createServer((req, res) => {
    const shut = doc()?.open !== true;
    if (req.headers.host !== DOOR_HOST || shut || isOdd(req)) {
      req.resume();
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      return res.end('not found');
    }
    const pathname = req.url.split('?')[0];
    if (pathname === '/in/another') return another(req, res);
    if (pathname.startsWith('/in/')) return invited(req, res, pathname.slice('/in/'.length));
    const who = guestIn(req.headers);
    if (!who) return refuse(req, res);
    let decoded = pathname;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {}
    if (isForbidden(pathname) || isForbidden(decoded)) {
      req.resume();
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      return res.end('not found');
    }
    const up = http.request({ host: '127.0.0.1', port: to, method: req.method, path: asks(req), headers: passed(req, who.guest) }, (ur) => {
      const headers = { ...ur.headers };
      delete headers.connection;
      delete headers['keep-alive'];
      delete headers['transfer-encoding'];
      if (typeof headers.location === 'string') headers.location = there(headers.location);
      res.writeHead(ur.statusCode ?? 502, headers);
      ur.on('error', () => res.destroy());
      ur.pipe(res);
    });
    up.on('error', () => {
      if (res.headersSent) return res.destroy();
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('the beta is not up');
    });
    res.on('close', () => up.destroy());
    req.on('error', () => up.destroy());
    req.pipe(up);
  });
  const lines = new Set();
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const who = req.headers.host === DOOR_HOST && !isOdd(req) ? guestIn(req.headers) : null;
    if (!who || isForbidden(req.url.split('?')[0]))
      return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    const up = net.connect(to, '127.0.0.1', () => {
      const rows = [`${req.method} ${asks(req)} HTTP/1.1`];
      for (const [k, v] of Object.entries(passed(req, who.guest))) for (const one of [].concat(v)) rows.push(`${k}: ${one}`);
      up.write(`${rows.join('\r\n')}\r\n\r\n`);
      if (head.length) up.write(head);
      up.pipe(socket).pipe(up);
    });
    const line = { headers: { cookie: req.headers.cookie }, socket };
    lines.add(line);
    up.on('error', () => socket.destroy());
    socket.on('close', () => (lines.delete(line), up.destroy()));
  });
  // An open line outlives the look at its beginning, so whoever is out by now loses it.
  const looks = setInterval(() => {
    for (const line of lines) if (!guestIn(line.headers)) line.socket.destroy();
  }, 2_000);
  looks.unref();
  server.on('close', () => clearInterval(looks));
  return server;
}

/** How many more there may be. One that was taken back, or ran out before anybody used it, makes room again. */
const standing = (doc, now) => doc.codes.filter((c) => stands(c, now)).length;
const numberIn = (doc, text) => {
  const one = doc.codes.find((c) => String(c.n) === text);
  if (!one) throw new Error(`there is no invitation number ${text}`);
  return one;
};
/** The commands. What it prints names nobody and shows no code. Gives back whose sign-ins are to be ended. */
export function doorCommand(argv, { paths = doorPaths(), now = Date.now(), say = console.log } = {}) {
  const at = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const [what, ...rest] = argv;
  if (what === undefined) {
    const doc = readDoor(paths);
    if (doc === null) throw new Error(`${paths.file} can't be read, so the door is shut`);
    say(`The entrance is ${doc.open ? 'OPEN' : 'shut'}. ${standing(doc, now)} of at most ${doc.most} invitations stand.`);
    for (const c of doc.codes)
      say(
        `  ${String(c.n).padStart(3)}  ${c.back ? `taken back ${c.back}` : !stands(c, now) ? `over since ${c.ends}` : c.in ? `came in ${c.in}, until ${c.ends}` : `not used yet, until ${c.ends}`}`,
      );
    return null;
  }
  if (what === 'make') {
    const count = Number(rest[0]),
      days = Number(at('--days') ?? 30),
      group = at('--group')?.split('/').at(-1);
    if (!Number.isInteger(count) || count < 1 || count > 1000) throw new Error('how many? door make 10');
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error('--days is 1 to 365');
    if (group !== undefined && !GROUP.test(group)) throw new Error("--group is the group's own link, or its last part");
    const codes = Array.from({ length: count }, () => thrown(20));
    const [first, ends] = changeDoor(paths, (doc) => {
      if (at('--most') !== undefined) doc.most = Number(at('--most'));
      if (!Number.isInteger(doc.most) || doc.most < 1) throw new Error('--most is a whole number');
      if (standing(doc, now) + count > doc.most)
        throw new Error(`${standing(doc, now)} of at most ${doc.most} stand already, so ${count} more are too many`);
      const from = Math.max(0, ...doc.codes.map((c) => c.n)) + 1,
        end = new Date(now + days * DAY_MS).toISOString();
      for (const [i, code] of codes.entries())
        doc.codes.push({ n: from + i, hash: hashed(code), made: new Date(now).toISOString(), ends: end, ...(group ? { group } : {}) });
      return [from, end];
    });
    const file = path.join(paths.dir, `links-${new Date(now).toISOString().replace(/\D/g, '').slice(0, 14)}-${first}.txt`);
    fs.writeFileSync(file, codes.map((code, i) => `${first + i}\t${DOOR_ORIGIN}/in/${code}\n`).join(''), { mode: 0o600, flag: 'wx' });
    say(
      `${count} invitation(s), number ${first} to ${first + count - 1}, each for one person, until ${ends}. Their links stand only in ${file}. Nothing was sent.`,
    );
    return null;
  }
  if (what === 'until') {
    const end = Date.parse(`${rest[1]}T23:59:59.999Z`);
    if (!/^\d{4}-\d\d-\d\d$/.test(rest[1] ?? '') || Number.isNaN(end)) throw new Error('until when? door until 3 2027-02-28');
    const changed = changeDoor(paths, (doc) => {
      const all = rest[0] === 'all' ? doc.codes.filter((c) => stands(c, now)) : [numberIn(doc, rest[0])];
      for (const c of all) if (c.back === undefined) c.ends = new Date(end).toISOString();
      if (standing(doc, now) > doc.most) throw new Error(`then more than ${doc.most} would stand`);
      return all.length;
    });
    say(`${changed} invitation(s) last until the end of ${rest[1]}.`);
    return null;
  }
  if (what === 'back') {
    const one = changeDoor(paths, (doc) => {
      const found = numberIn(doc, rest[0]);
      found.back ??= new Date(now).toISOString();
      return { ...found };
    });
    say(`Invitation ${one.n} is taken back: ${one.guest ? 'whoever used it is out' : 'nobody had used it'}.`);
    return one.guest ? addressOf(one.guest) : null;
  }
  if (what === 'open' || what === 'shut') {
    changeDoor(paths, (doc) => void (doc.open = what === 'open'));
    say(
      what === 'open'
        ? `The entrance answers now. People reach it once the tunnel leads ${DOOR_HOST} to 127.0.0.1:${DOOR_LISTEN}, with no outer login before it.`
        : 'The entrance is shut: whoever came in by it is out until it opens again.',
    );
    return null;
  }
  throw new Error('door [make <how many> | until <number|all> <day> | back <number> | open | shut]');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  console.error('use beta-host.mjs door');
  process.exit(1);
}
