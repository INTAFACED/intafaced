#!/usr/bin/env node
/**
 * "Weird: the stop jumped", said in the app's search (apps/customer/src/next/base/felt.ts), and what every sentence somebody has to tell us goes through
 * before it is written down: whatever names a login, a key, a card or an address is taken out. The sentence lands in the quiet inbox of beta-tell.mjs.
 *
 * The list of what Search couldn't answer (`keepAsked`) goes into one private issue, without names.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const REPO = 'INTAFACED/project-state';
const WORDS_MOST = 600;
/** The same sentence again is a press repeated because no answer came. */
export const AGAIN_MS = 2 * 60_000;
const LOOKS_BACK_MS = 120_000;
const STEPS_MOST = 14;

/** Words that stand in every sentence and in no wallet's list. Twelve words in a row without one can be the words that open a wallet. */
const SENTENCE = new Set(
  'the and was not but for from are with did has had its your were his her she him our been does got der die das und ist war nicht ein eine den dem mit auf ich wenn beim'.split(
    ' ',
  ),
);
const WALLET_WORDS = 11;
function withoutWalletWords(text, own = null) {
  // Between two words may stand a space, or a comma, a line or a dot with or without one.
  const parts = text.split(/(\s+|(?<=\p{L})["'”’]*[,;|.·•>][,;|.·•>\s"'“‘]*(?=[\p{L}\d]))/u),
    out = [...parts];
  let run = [];
  const end = () => {
    if (run.length >= WALLET_WORDS && (!own || run.filter((at) => own.has(bare(parts[at]))).length > run.length * 0.7))
      out.fill('', run[0], run.at(-1) + 1)[run[0]] = '(words taken out)';
    run = [];
  };
  parts.forEach((part, at) => {
    if (/^[^\p{L}\p{N}]*$/u.test(part) || /^\d{1,2}[.):]?$/.test(part)) return;
    const word = part
      .toLowerCase()
      .replace(/^\d{1,2}[.):]/, '')
      .replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
    if (/^\p{L}{3,8}$/u.test(word) && !SENTENCE.has(word)) run.push(at);
    else end();
  });
  end();
  return out.join('').replace(/\s+/g, ' ').trim();
}

/** What a login opens with. The first kind is followed by the thing itself; the second also means a mark on the chart, an order's code or a key to press. */
const LOGIN = String.raw`passwords?|passwor[dt]|pwd|kennwort|passcode|passphrase|cvc|cvv|otp|pin[ -]?(?:number|nummer|code)|(?:seed|recovery|secret|wallet)[ -](?:phrase|words)|seed|mnemonic|(?:recovery|backup|security|verification|confirmation|authenticator|2fa|two-factor|one-time|login|sms|unlock)[ -](?:code|key|pin)s?|(?:sicherheits|bestätigungs|wiederherstellungs)code`,
  MAYBE = 'private key|api key|secret|pin|code|key';
const NAMED = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:(${LOGIN})|${MAYBE})(?![\p{L}\p{N}])`, 'giu');
/** "4821 is my pin". */
const TURNED = new RegExp(String.raw`(\S+)(\s+(?:is|was|ist|war)\s+(?:my|mein)\s+(?:${LOGIN}|${MAYBE}))(?![\p{L}\p{N}])`, 'giu');
/** Between the name and the thing: "is", ":", "is now", "for the app is". */
const IS = String.raw`(?:\s+(?:is|was|isn['’]?t|wasn['’]?t|ist|war)(?![\p{L}\p{N}])(?:\s+(?:now|still|just|jetzt)(?![\p{L}\p{N}]))?\s*[:=]*|\s*[:=]+)[\s"'“”‘’„(]*`,
  SAID = new RegExp(IS, 'iuy'),
  SAID_FOR = new RegExp(String.raw`\s+(?:for|to|of|on|für|zu)(?:\s+[\p{L}\p{N}'’.-]+){1,4}?${IS}`, 'iuy'),
  SAID_TO = /\s+(?:to|zu|auf)[\s"'“”‘’„(]+/iuy,
  BESIDE = /[\s"'“”‘’„(,/-]+/uy,
  CHANGED = /(?:chang|set|reset|switch|änder)\p{L}*\s+(?:(?:my|the|mein|das)\s+)?$/iu;
/** Words that say how a login is doing, and so are not the login. */
const STATE =
  'a an the and or but so because then than that this it its they i we you he she my your our what why where when how which who if as at by for from in into of off on to too with without after before again always never ever every time times only even also not no yes is are was were be been has have had does did do can could will would should may must out up down back here there everything nothing something anything wrong right correct incorrect invalid valid missing empty blank gone lost stuck broken old new same different long short weak strong hidden visible shown required needed accepted refused rejected declined expired sent received saved forgotten changed reset resets cut asked working moving jumping loading failing late slow hard safari chrome iphone android nicht falsch richtig weg leer und oder aber abgelehnt';
/** Words that go on after the bare name of a login: "the password field". */
const GOES_ON =
  "field fields box input page screen form row button link label hint icon text line list manager prompt dialog window step rules rule length strength change help reminder recovery protection settings setting problem issue thing mail email message says said shows showed show asks fails failed fail works worked work breaks broke keeps kept round looks looked goes went came comes arrived arrives disappears disappeared vanished jumps jumped flickers stays stayed stopped stops doesn't doesn’t didn't didn’t isn't isn’t wasn't wasn’t won't won’t can't can’t doesnt didnt isnt s number code codes please feld seite geht fehlt funktioniert kommt kam wird wurde";
const STATES = new Set(STATE.split(' ')),
  GOING_ON = new Set(`${STATE} ${GOES_ON}`.split(' '));
const bare = (word) => word.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
/** Takes out what somebody names as their login, code or key. A word that only says how it is doing stays, and with it the sentence. */
export function withoutLogins(text) {
  let out = '',
    from = 0;
  for (const m of text.matchAll(NAMED)) {
    if (m.index < from) continue;
    const login = Boolean(m[1]),
      after = m.index + m[0].length,
      tail = (re) => ((re.lastIndex = after), re.exec(text)?.[0]),
      said = tail(SAID) ?? (login ? tail(SAID_FOR) : undefined) ?? (CHANGED.test(text.slice(from, m.index)) ? tail(SAID_TO) : undefined),
      gap = said ?? tail(BESIDE);
    if (gap === undefined) continue;
    const start = after + gap.length,
      words = [...text.slice(start).matchAll(/\S+/g)],
      plain = (at, set) => !words[at] || !bare(words[at][0]) || set.has(bare(words[at][0]));
    if (!words.length) continue;
    const first = words[0][0];
    if (said !== undefined) {
      // "is wrong again" says how it is. "is correct horse" is the thing itself, and after a colon it always is.
      if (!/[:=]/.test(said) && plain(0, STATES) && (plain(1, GOING_ON) || /[.,;!?]$/.test(first))) continue;
    } else if (login ? plain(0, GOING_ON) : !/\d/.test(first) && !/\p{Lu}{4}|\p{Lu}{2,}-\p{Lu}{2,}/u.test(first)) continue;
    // It may stand in several pieces. An amount and the next ordinary word end it.
    let last = 0;
    while (
      words[last + 1] &&
      !/[.;!?]$/.test(words[last][0]) &&
      !/^[$€£¥]|\d[.,]\d/.test(words[last + 1][0]) &&
      (login ? !plain(last + 1, GOING_ON) : /^\d+$/.test(bare(words[last + 1][0])) && /\d/.test(words[last][0]))
    )
      last++;
    out += `${text.slice(from, start)}(taken out)`;
    from = start + words[last].index + words[last][0].length;
  }
  return (out + text.slice(from)).replace(TURNED, (all, word, rest) => (GOING_ON.has(bare(word)) ? all : `(taken out)${rest}`));
}
/**
 * Somebody's own words without what may never be written down: a login, a card, a link, an address, a key. A price of six figures stays. `most`: how many
 * letters are kept. `own`: every word a wallet can be opened with; with it, twelve ordinary words in a row stay (somebody who talks has many such rows).
 */
export function cleaned(said, { most = WORDS_MOST, own = null } = {}) {
  const text = String(said ?? '')
    .normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .replace(/\b(?:https?|wss?|ethereum|bitcoin|solana):\S+/giu, '(link)')
    .replace(/[^\s@<>"'`]+@[^\s@<>"'`]+/g, '(address)')
    .replace(/(?<![\w.])(?:[\w-]+\.)+[a-z]{2,}\/\S*/giu, '(link)')
    .replace(/\b0x[0-9a-f]{6,}\b/gi, '(address)');
  return withoutLogins(withoutWalletWords(text, own))
    .replace(/(?<![\d.,])\d(?:[ -]?\d){8,}(?![\d.,]*\d)/g, '(number)')
    .replace(/(?=[A-Za-z+/_=-]*\d)(?=[\d+/_=-]*[A-Za-z])[A-Za-z0-9+/_=-]{16,}/g, '(secret)')
    .replace(/[A-Za-z0-9+/_=-]{28,}/g, '(secret)')
    .slice(0, most);
}
const PLACE = /^\/[a-z/]{0,40}(?:\?[a-z]+=[\w:/ -]{1,24}(?:&[a-z]+=[\w:/ -]{1,24}){0,7})?$/i;
/** What the page sent, as it may be kept. Null: it isn't a sentence. */
export function feltEvent(text, { viewer, version, tried = null } = {}) {
  let b;
  try {
    b = JSON.parse(text);
  } catch {
    return null;
  }
  if (!b || typeof b !== 'object' || typeof b.words !== 'string') return null;
  const words = cleaned(b.words.slice(0, 4 * WORDS_MOST));
  if (!/\p{L}{2}/u.test(words)) return null;
  return {
    id: randomBytes(6).toString('hex'),
    viewer,
    words,
    where: typeof b.where === 'string' && PLACE.test(b.where) ? b.where : '/',
    market: typeof b.market === 'string' && /^[\w:/-]{1,24}$/.test(b.market) ? b.market : null,
    screen: typeof b.screen === 'string' && /^[\w ×@.]{1,40}$/u.test(b.screen) ? b.screen : null,
    version: typeof version === 'string' && /^[0-9a-f]{7,40}$/i.test(version) ? version : null,
    ...(tried ? { tried } : {}),
  };
}

const named = (target) =>
  target?.label ||
  target?.testId ||
  target?.role ||
  String(target?.cssPath ?? '')
    .split(' > ')
    .slice(-2)
    .map((x) => x.replace(/:nth-of-type\(\d+\)/g, ''))
    .join(' > ') ||
  'the page';
/** The last things somebody did, in one line each, from their recording. What they typed into a field that isn't a trade's was never recorded. */
export const stepsOf = (events, until) =>
  didIn(events, until - LOOKS_BACK_MS, until + 1_000)
    .slice(-STEPS_MOST)
    .map((l) => `${Math.max(0, Math.round((until - l.ts) / 1000))} s before: ${l.said}`);
/** What somebody did between two moments, each with its time. */
export function didIn(events, from, until) {
  const lines = [];
  for (const e of events) {
    if (!Number.isFinite(e.ts) || e.ts > until || e.ts < from) continue;
    const said =
      e.kind === 'ui.press'
        ? `pressed ${named(e.target)}`
        : e.kind === 'ui.hold'
          ? `held ${named(e.target)}`
          : e.kind === 'ui.key'
            ? e.redacted
              ? null
              : `key ${[e.ctrl && 'Ctrl', e.meta && 'Cmd', e.alt && 'Alt', e.shift && 'Shift', e.key].filter(Boolean).join('+')}`
            : e.kind === 'ui.input'
              ? e.redacted
                ? `typed in ${named(e.target)}`
                : `set ${named(e.target)} to ${e.value}`
              : e.kind === 'ui.nav'
                ? `went to ${e.route}`
                : e.kind === 'fault'
                  ? `FAULT ${String(e.message ?? e.name ?? '').slice(0, 160)}`
                  : e.kind === 'http.headers' && e.status >= 400 && e.status !== 401
                    ? `the server answered ${e.status}`
                    : null;
    if (!said) continue;
    const last = lines.at(-1);
    if (last?.said === said) Object.assign(last, { ts: e.ts, times: last.times + 1 });
    else lines.push({ ts: e.ts, said, times: 1 });
  }
  return lines.map((l) => ({ ts: l.ts, said: `${cleaned(l.said)}${l.times > 1 ? ` ×${l.times}` : ''}` }));
}

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const writePrivate = (file, value) => {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
};
export const feltFile = (root) => path.join(root, 'felt.log');

const run = (cmd, args, input) => {
  const r = spawnSync(cmd, args, { input, encoding: 'utf8', timeout: 120_000 });
  if (r.status !== 0)
    throw new Error(
      `${cmd} ${args.slice(0, 2).join(' ')} failed: ${String(r.stderr || r.error?.message || '')
        .trim()
        .slice(0, 300)}`,
    );
  return String(r.stdout ?? '');
};

const ASKED_TITLE = 'What people on the beta typed into Search without getting an answer';
/** The list of what invited people asked Search and it couldn't answer, kept in one private issue. Our own testers' words are left out, and nobody is named. */
export async function keepAsked({ root, text, sh = run }) {
  const file = path.join(root, 'asked-list.json'),
    had = readJson(file, {});
  if (had.text === text || (!had.issue && !text)) return null;
  const body = `Most asked first. Without amounts, addresses and names, and without whose they were. The beta's machine writes this anew when something is added; no chat is called for it.\n\n\`\`\`\n${text.replaceAll('```', '')}\n\`\`\`\n`;
  const issue =
    had.issue ??
    Number(
      sh('gh', ['issue', 'create', '-R', REPO, '--label', 'beta', '--title', ASKED_TITLE, '--body-file', '-'], body)
        .trim()
        .match(/\/issues\/(\d+)\s*$/)?.[1],
    );
  if (!Number.isInteger(issue)) throw new Error('gh issue create named no issue');
  if (had.issue) sh('gh', ['issue', 'edit', String(issue), '-R', REPO, '--body-file', '-'], body);
  writePrivate(file, { issue, text });
  return issue;
}
