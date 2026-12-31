/** What the box remembers of one person: what they open, their own words, their last searches. Never an address, a key or a recovery phrase, never whom they pay or an amount to pay out. */
import { isPersonalText, QUESTION_WORDS } from '@intafaced/contracts/personal-text';
import type { Known, Live, MarketId, Plug, Time } from '../../plug.ts';
import { aboutPaying } from '../pay-said.ts';

/** `line`: a whole trade with blanks, "long {market} risk {amount} stop 1%". `row`: the id of anything the box can find. */
export type Word = { word: string; line: string; first: Readonly<Record<string, string>> } | { word: string; row: string; title: string };
interface Use {
  points: number;
  at: Time;
  texts: readonly string[];
}
/** The last thing done, by the row and its action; `text` and `here` when the row came from a typed line. */
export interface Last {
  row: string;
  act: string;
  text?: string;
  here?: MarketId | null;
}
export interface Kept {
  uses: Readonly<Record<string, Use>>;
  words: readonly Word[];
  recent: readonly string[];
  last?: Last | null;
}
export type Shelf = Live<Kept> & { set(next: Kept): void };

const EMPTY: Kept = { uses: {}, words: [], recent: [] };
const DAY = 86_400_000,
  HALF = 10 * DAY,
  LEARNED = 17 * DAY;
const NAME = 'command';
/** Extra token patterns beyond `isPersonalText`: prefixed API keys and JWTs shorter than the unbroken run check. */
const SECRET_TOKEN = /\b(?:sk|pk|rk|ghp|gho|ghu|ghs|ghr|xox[baprs]|glpat)_[A-Za-z0-9_-]{8,}\b|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/;
const UNBROKEN = /[!-~]{20,}/;
const ONLY_WORDS = /^[a-z]{1,19}(?:[-/'.,?!][a-z]{0,19})*$/i;
const BLANKS = /\{(?:market|amount|price|stop|target)\}/g;

/** Money that leaves the account: "withdraw 500", "cash out 500", "take 500 out", "move 500 to my wallet". Margin only moves inside it. */
const LEAVES =
  /\b(?:withdraw|cash ?out|send|transfer|pay)\b|\b(?:take|pull|move)\s+\$?(?:\d|\{amount\})\S*\s+(?:\S+\s+){0,3}?(?:out|(?:to|into)\s+(?:\S+\s+)?wallet)\b/i;
const leaves = (text: string): boolean => LEAVES.test(text) && !/\bmargin\b/i.test(text);
const saysPayout = (text: string): boolean => /\d/.test(text) && leaves(text);
/** The examples a word may keep for its blanks: of a line that takes money out, never how much. It asks each time. */
export function examplesOf(line: string, first: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  return leaves(line) ? Object.fromEntries(Object.entries(first).filter(([, x]) => !/\d/.test(x))) : first;
}
/** The same object where nothing had to go: who edits a word knows it by that. */
function withoutPayout(w: Word): Word {
  const first = 'line' in w && w.first ? examplesOf(w.line, w.first) : null;
  return first && 'line' in w && first !== w.first && Object.keys(first).length < Object.keys(w.first).length ? { ...w, first } : w;
}

function hasSeedPhrase(text: string): boolean {
  const spoken = text.toLowerCase().match(/[a-z]+/g) ?? [];
  let run = 0;
  for (const word of spoken) {
    run = word.length >= 3 && word.length <= 8 && !QUESTION_WORDS.has(word) ? run + 1 : 0;
    if (run >= 12) return true;
  }
  return false;
}
/** Real secret shapes inside a trade line or shortcut: keys, addresses, emails, tokens, card/phone numbers, or 12+ word recovery phrases (not 6-word trade commands). */
function isSecretTradeText(text: string): boolean {
  const words = text.trim().split(/\s+/);
  if (
    words.some(
      (w) =>
        (UNBROKEN.test(w) && !ONLY_WORDS.test(w)) ||
        /0x[0-9a-f]{4}/i.test(w) ||
        /[0-9a-f]{32,}/i.test(w) ||
        /\S@\S/.test(w) ||
        SECRET_TOKEN.test(w),
    )
  )
    return true;
  if (/\d(?:[ -]?\d){8}/.test(text)) return true;
  return hasSeedPhrase(text);
}
/** A search that nobody else in this browser may find: a secret, or money between people. */
const isSecretText = (text: string): boolean => isPersonalText(text) || SECRET_TOKEN.test(text) || aboutPaying(text) || saysPayout(text);
const isSecretId = (id: string): boolean =>
  /0x[0-9a-f]{4}/i.test(id) ||
  /[0-9a-f]{32,}/i.test(id) ||
  /\S@\S/.test(id) ||
  /\d(?:[ -]?\d){8}/.test(id) ||
  SECRET_TOKEN.test(id) ||
  (/\s/.test(id) && hasSeedPhrase(id));

function isPersonalLast(last: Last): boolean {
  return (
    isSecretId(last.row) ||
    isSecretTradeText(last.act) ||
    (last.text !== undefined && (isSecretTradeText(last.text) || aboutPaying(last.text) || saysPayout(last.text))) ||
    (typeof last.here === 'string' && isSecretId(last.here))
  );
}
export function isPersonalWord(w: Word): boolean {
  if (isSecretTradeText(w.word)) return true;
  if ('line' in w)
    return (
      isSecretTradeText(w.line.replace(BLANKS, '')) ||
      saysPayout(w.line) ||
      (!!w.first && Object.entries(w.first).some(([k, v]) => isSecretTradeText(k) || isSecretTradeText(v)))
    );
  return isSecretId(w.row) || isSecretTradeText(w.title) || saysPayout(w.title);
}
function sanitize(kept: Kept): Kept {
  const uses: Record<string, Use> = {};
  for (const [id, u] of Object.entries(kept.uses)) {
    if (!u || isSecretId(id)) continue;
    uses[id] = { ...u, texts: Array.isArray(u.texts) ? u.texts.filter((t) => t && !isSecretText(t)) : [] };
  }
  const words = kept.words.filter((w) => !isPersonalWord(w)).map(withoutPayout),
    recent = kept.recent.filter((t) => t.length >= 2 && !/0x|withdraw|send/i.test(t) && !isSecretText(t)),
    last = kept.last && !isPersonalLast(kept.last) ? kept.last : null;
  return { uses, words, recent, ...(last ? { last } : {}) };
}

/** What an older version wrote down goes through today's rules too. A broken note is an empty one. */
function cleaned(was: Partial<Kept> | null): Kept {
  try {
    if (!was) return EMPTY;
    return sanitize({
      uses: was.uses ?? {},
      words: Array.isArray(was.words) ? was.words : [],
      recent: Array.isArray(was.recent) ? was.recent : [],
      last: was.last ?? null,
    });
  } catch {
    return EMPTY;
  }
}

/** The person's account keeps it when the plug can; else this browser does. Either way nothing is read that wouldn't be written today. */
export function shelfOf(plug: Plug): Shelf {
  if (plug.kept) {
    const kept = plug.kept<Kept>(NAME, EMPTY);
    let raw: Known<Kept> | null = null,
      clean: Known<Kept> | null = null;
    return {
      // Cleaned once for each thing the keeper holds, whoever wrote it, so a read stays the same object until something changes.
      read: () => {
        const now = kept.read();
        if (clean === null || now !== raw) {
          raw = now;
          clean = 'value' in now ? { ...now, value: cleaned(now.value) } : now;
        }
        return clean;
      },
      watch: (f) => kept.watch(f),
      set: (next) => kept.set(next),
    };
  }
  const store = (globalThis as { localStorage?: Storage }).localStorage,
    key = `intafaced:${NAME}`,
    on = new Set<() => void>();
  let now: Kept = EMPTY;
  try {
    now = cleaned(JSON.parse(store?.getItem(key) ?? 'null') as Partial<Kept> | null);
  } catch {
    /* a broken note is an empty one */
  }
  let known = { is: 'known' as const, value: now, at: Date.now() };
  return {
    read: () => known,
    watch: (f) => {
      on.add(f);
      return () => on.delete(f);
    },
    set: (next) => {
      const clean = sanitize(next);
      known = { is: 'known', value: clean, at: Date.now() };
      try {
        store?.setItem(key, JSON.stringify(clean));
      } catch {
        /* full or forbidden: it holds until the page closes */
      }
      for (const f of on) f();
    },
  };
}

export class Mine {
  private shelf: Shelf;
  private now: () => Time;
  constructor(shelf: Shelf, now: () => Time) {
    this.shelf = shelf;
    this.now = now;
  }
  get kept(): Kept {
    const k = this.shelf.read();
    return 'value' in k ? k.value : EMPTY;
  }
  watch(f: () => void): () => void {
    return this.shelf.watch(f);
  }
  private set(next: Partial<Kept>): void {
    this.shelf.set(sanitize({ ...this.kept, ...next }));
  }

  /** What was opened lately and often counts most; half of it is gone after ten days. */
  points(id: string): number {
    const u = this.kept.uses[id];
    return u ? u.points * 0.5 ** (Math.max(0, this.now() - u.at) / HALF) : 0;
  }
  /** Was this chosen before, with exactly this text, or with a longer one that begins the same way? */
  learned(id: string, text: string): boolean {
    const u = this.kept.uses[id];
    return !!u && this.now() - u.at < LEARNED && u.texts.some((t) => t.startsWith(text));
  }
  often(): string[] {
    return Object.keys(this.kept.uses)
      .map((id) => [id, this.points(id)] as const)
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => id);
  }
  used(id: string, text: string): void {
    if (isSecretId(id)) return;
    const was = this.kept.uses[id]?.texts ?? [],
      points = this.points(id) + 1;
    const uses = {
      ...this.kept.uses,
      [id]: { points, at: this.now(), texts: text && !isSecretText(text) ? [text, ...was.filter((x) => x !== text)].slice(0, 3) : was },
    };
    const ids = Object.keys(uses);
    if (ids.length > 300) delete uses[ids.reduce((a, b) => (uses[a]!.at <= uses[b]!.at ? a : b))];
    this.set({ uses });
  }
  forget(id: string): void {
    const { [id]: _, ...uses } = this.kept.uses;
    this.set({ uses });
  }

  last(last: Last): void {
    this.set({ last: isPersonalLast(last) ? null : last });
  }

  word(typed: string): Word | undefined {
    return this.kept.words.find((w) => w.word === typed.toLowerCase());
  }
  wordFor(row: string): string | null {
    return this.kept.words.find((w) => 'row' in w && w.row === row)?.word ?? null;
  }
  keep(w: Word): boolean {
    if (isPersonalWord(w)) return false;
    this.set({ words: [...this.kept.words.filter((x) => x.word !== w.word && !('row' in x && 'row' in w && x.row === w.row)), w] });
    return true;
  }
  drop(word: string): void {
    this.set({ words: this.kept.words.filter((w) => w.word !== word) });
  }

  recent(text: string): void {
    const t = text.trim();
    if (t.length < 2 || /0x|withdraw|send/i.test(t) || isSecretText(t)) return;
    this.set({ recent: [t, ...this.kept.recent.filter((x) => x !== t && !isSecretText(x))].slice(0, 30) });
  }
}
