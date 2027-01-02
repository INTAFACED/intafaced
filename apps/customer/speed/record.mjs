// Makes recording.txt new, for record.walk.mjs: it opens every screen as a TEST person on GitHub's machine, walks every step of screens.mjs on the real services and keeps what these answered. Nothing that signs anybody in is kept.
import { press, SCREENS } from './screens.mjs';
import { questionsOf } from './replay.mjs';

const SECRET = /token|secret|ticket|password|signature|privatekey|cookie|credential/i;
const quiet = (value, name = '') =>
  Array.isArray(value)
    ? value.map((one) => quiet(one))
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, quiet(one, key)]))
      : // A coin's own address is called its token, too.
        typeof value === 'string' && ((SECRET.test(name) && !/^0x[0-9a-f]{40}$/i.test(value)) || /eyJ[\w-]{8,}\.[\w-]{8,}\./.test(value))
        ? 'TEST-left-out'
        : value;

export async function record({ pages, visitor, origin, wait, print }) {
  const answers = {};
  const seenByVisitor = {};
  const live = {};
  let nobody = null;
  const keep = (into) => async (response) => {
    const url = new URL(response.url());
    if (url.origin !== origin || !/^\/(api|__test-wallet-provider)\//.test(url.pathname)) return;
    const request = response.request();
    const at = Date.now();
    const body = await response.json().catch(() => undefined);
    if (body === undefined || response.status() === 304) return;
    const { how, parts } = questionsOf(request.method(), url.pathname + url.search, request.postData() ?? '');
    if (into === seenByVisitor && parts[0].includes('auth.refresh')) nobody = { at, status: response.status(), body: quiet(body) };
    parts.forEach((part, i) => {
      const one =
        how === 'together'
          ? body.answers?.[i]
          : how === 'batch'
            ? { status: body[i]?.error?.data?.httpStatus ?? 200, body: body[i] }
            : { status: response.status(), body };
      if (!part || !one || one.status === 304 || one.body === undefined || one.status >= 500) return;
      if (into[part]?.status === 200 && one.status !== 200) return;
      into[part] = { at, status: one.status, body: quiet(one.body) };
    });
  };
  const hear = (socket) => {
    const mine = {};
    socket.on('framereceived', ({ payload }) => {
      let message;
      try {
        message = JSON.parse(String(payload));
      } catch {
        return;
      }
      if (!message.ch) return;
      const key = [message.ch, message.market ?? '', message.interval ?? ''].join('|');
      const now = (mine[key] ??= { first: [], next: [] });
      const { type } = message.data ?? {};
      if (type === 'snapshot') Object.assign(now, { first: [message], next: [] });
      else if (type === 'status') now.first.push(message);
      else if (message.ch === 'candles' && now.first.length === 0) now.first.push(message);
      else now.next.push(message);
      if (now.next.length > (live[key]?.next.length ?? -1) && now.next.length <= 45) live[key] = structuredClone(now);
    });
  };
  for (const [size, page] of Object.entries(pages)) {
    const mine = keep(answers);
    page.on('response', mine);
    page.on('websocket', hear);
    for (const screen of SCREENS[size].filter((one) => !one.visitor)) {
      // As in a browser that was never here, except for its permission to trade: what it kept it wouldn't ask for.
      if (page.url().startsWith(origin))
        await page.evaluate(() =>
          Object.keys(localStorage).forEach((key) => /trading-key|made-wallet|venue\.turn/.test(key) || localStorage.removeItem(key)),
        );
      await page.goto(origin + screen.path);
      await wait(screen.live ? 14_000 : 5000);
      const text = await page.evaluate(() => document.body.innerText);
      const lacks = screen.stands.filter((words) => !words.test(text));
      if (lacks.length) print(`${size} ${screen.name}: not on the screen: ${lacks.join(' ')}`);
      for (const step of screen.presses ?? []) {
        if (!(await press(page, step, size))) print(`${size} ${screen.name}: nothing to press for "${step[0]}"`);
        await wait(1500);
      }
    }
    page.off('response', mine);
    page.off('websocket', hear);
  }
  for (const [size, page] of Object.entries(visitor)) {
    page.on('response', keep(seenByVisitor));
    for (const screen of SCREENS[size].filter((one) => one.visitor)) {
      await page.goto(origin + screen.path);
      await wait(4000);
      const text = await page.evaluate(() => document.body.innerText);
      if (screen.stands.some((words) => !words.test(text))) print(`${size} ${screen.name}: not on the screen`);
    }
  }
  const sorted = (all) => Object.fromEntries(Object.entries(all).sort(([a], [b]) => (a < b ? -1 : 1)));
  return {
    says: 'TEST data of a TEST person, recorded by record.mjs',
    at: Date.now(),
    nobody,
    answers: sorted(answers),
    visitor: sorted(seenByVisitor),
    live: sorted(live),
  };
}

/**
 * The repository is public, so the recording names nobody: every wallet, contract, transaction, person, name and mail in it becomes a number, the same
 * one wherever it stands. Addresses made of zeros are the test network's own coins and stay.
 */
export function nameless(text) {
  const kinds = [
    [/0x(?!0{20})[0-9a-f]{64}(?![0-9a-f])/gi, (n) => `0x${String(n).padStart(63, '0').padStart(64, '2')}`],
    [/0x(?!0{20})[0-9a-f]{40}(?![0-9a-f])/gi, (n) => `0x${String(n).padStart(39, '0').padStart(40, '1')}`],
    // An order's own name, and the test wallet's at its maker.
    [/0x(?!0{20})[0-9a-f]{32}(?![0-9a-f])/gi, (n) => `0x${String(n).padStart(31, '0').padStart(32, '3')}`],
    [/testw_[0-9a-f]{24}/g, (n) => `testw_${String(n).padStart(24, '0')}`],
    [/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`],
    [/trader_[0-9a-f]{12}/g, (n) => `trader_${String(n).padStart(12, '0')}`],
    [/[\w.+-]+@local-test\.invalid/g, (n) => `person${n}@local-test.invalid`],
  ];
  for (const [found, made] of kinds) {
    const all = [...new Set([...text.matchAll(found)].map(([one]) => one.toLowerCase()))];
    all.forEach((one, i) => {
      // An address also stands without its 0x inside a question to the chain.
      const bare = one.replace(/^0x/, '').replace(/[.+]/g, '\\$&');
      text = text.replace(new RegExp(bare, 'gi'), made(i + 1).replace(/^0x/, ''));
    });
  }
  return text;
}
/** What may not stand in a public file. Null: nothing of it is there. */
export function tells(text) {
  const wallet = /0x(?!0{20}|[123]000000000)(?:[0-9a-f]{64}|[0-9a-f]{40}|[0-9a-f]{32})(?![0-9a-f])/i;
  const mail = /[\w.+-]+@(?!local-test\.invalid)[\w-]+\.[a-z]{2,}/i;
  const person = /(?<![0-9a-f-])(?!00000000-0000-4000-8000-)[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![0-9a-f-])/i;
  // A key, a session or a signature is a long run of letters and digits in no order. What the services answer has none: words, amounts and moments are short.
  const key = /(?<![\w/.%=-])(?!0x|TEST|testw_0{16}|00000000-0000-4000-8000-)(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]{32,}(?![\w-])/i;
  for (const found of [
    /eyJ[\w-]{8,}\.[\w-]{8,}/,
    wallet,
    mail,
    person,
    key,
    /testw_(?!0{16})/,
    /-----BEGIN/,
    /(?<![\w/.])\d{1,3}(?:\.\d{1,3}){3}(?![\w.])/,
  ]) {
    const [one] = found.exec(text) ?? [];
    if (one) return one.slice(0, 12);
  }
  return null;
}
/** The whole recording as text (recording.txt). It refuses to be written while anything in it names somebody. */
export function told(recording) {
  const text = nameless(`${written(asTable(JSON.parse(JSON.stringify(recording))))}\n`);
  const one = tells(text);
  if (one) throw new Error(`the recording still holds something that names somebody: ${one}…`);
  return text;
}

/** Three hundred markets name the same thirty things each. Such a list becomes a table: the names once, and a row for each. `readRecording` turns it back. */
function asTable(value) {
  if (Array.isArray(value)) {
    const rows = value.map(asTable);
    if (rows.length < 6 || !rows.every((one) => one && typeof one === 'object' && !Array.isArray(one))) return rows;
    const names = [...new Set(rows.map((one) => JSON.stringify(Object.keys(one))))];
    return {
      TABLE: names.map((one) => JSON.parse(one)),
      rows: rows.map((one) => [names.indexOf(JSON.stringify(Object.keys(one))), ...Object.values(one)]),
    };
  }
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, asTable(one)]));
}
/** So much stands on one line. Everything longer goes on over several, so that a new recording can be read as a difference. */
const LINE = 400;
function written(value, indent = '') {
  const short = JSON.stringify(value);
  if (short.length <= LINE || value === null || typeof value !== 'object') return short;
  const inside = `${indent} `;
  if (Array.isArray(value)) return `[\n${value.map((one) => inside + written(one, inside)).join(',\n')}\n${indent}]`;
  const rows = Object.entries(value).filter(([, one]) => one !== undefined);
  return `{\n${rows.map(([key, one]) => `${inside}${JSON.stringify(key)}: ${written(one, inside)}`).join(',\n')}\n${indent}}`;
}
