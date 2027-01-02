/**
 * The manual lies over the room somebody is in, so a half-written order stays as it is. Here stands only which page is open, and what Search knows of
 * them. The pages (`manual/pages/`) come as a file of their own, the first time somebody asks for one or opens Search.
 */
import type { Place } from './command/rows.ts';
import type { Visit } from './house.ts';

export const MANUAL = '/manual';
/** The address of a page; without one, of the list of them all. */
export const manualHref = (id?: string): string => (id ? `${MANUAL}/${id}` : MANUAL);
/** The page an address asks for. Empty: the list. Null: it is another address. */
export function manualAt(pathname: string): string | null {
  const hit = /^\/manual(?:\/([\w-]*))?\/*$/.exec(pathname);
  return hit ? (hit[1] ?? '') : null;
}

/** What Search holds of a page. */
export interface Head {
  readonly id: string;
  readonly title: string;
  /** What it says first, in two sentences at most. */
  readonly opens: string;
  /** What people type when they want it. */
  readonly asked: readonly string[];
  /** Whole questions whose answer stands further down the page, or on several: "how do I invite a friend". */
  readonly answers?: readonly Answer[];
}
/** What Search says to one question, before "Read more". The name of it is the answer itself, never the question again. */
export interface Answer {
  readonly title: string;
  readonly says: string;
  /** One wording of each: word order, "my", "please" and the like don't count. */
  readonly asked: readonly string[];
}
export interface OpenAt {
  /** Empty: the list of all pages. */ readonly id: string;
  /** The side it lies on: away from what was pressed. Absent where nothing in the room was: at the left, or beside the form. */
  readonly side?: 'left' | 'right';
  /** The word whose "?" opened it. */ readonly by?: string;
}

/** How the product on screen goes to a room of its own: the house alone would only change the address. Null: the desk, which the house moves. */
let way: ((to: Visit) => void) | null = null;
let now: OpenAt | null = null,
  heads: readonly Head[] = [];
const all = new Set<() => void>();
const tell = (): void => {
  for (const one of all) one();
};
export const manual = {
  read: (): OpenAt | null => now,
  heads: (): readonly Head[] => heads,
  watch(one: () => void): () => void {
    all.add(one);
    return () => void all.delete(one);
  },
  way: (): typeof way => way,
  /** A product says so while it stands on screen, and takes it back with what it gets. */
  leads(go: (to: Visit) => void): () => void {
    way = go;
    return () => {
      if (way === go) way = null;
    };
  },
  open(id = '', side: OpenAt['side'] = now?.side, by?: string): void {
    now = { id, side, by };
    tell();
  },
  close(): void {
    if (!now) return;
    now = null;
    tell();
  },
};
let coming: Promise<void> | null = null;
/** Search asks for them when it opens. Without them it answers as it did before. */
export const bringManual = (): Promise<void> =>
  (coming ??= import('../manual/index.ts').then(
    ({ HEADS }) => {
      heads = HEADS;
      tell();
    },
    () => void (coming = null),
  ));

const QUESTION =
  /^(?:(?:what|wtf)(?:['’]?s| is| are| does| do)?(?: an?| the)?|explain(?: to me)?(?: what)?(?: an?| the)?|how (?:does|do|to|can|is|are)(?: i| an?| the)*(?: (?:use|set|get|make|change|see|find|trade with))?(?: an?| the)?|(?:the )?meaning of(?: an?)?|tell me about(?: an?| the)?|help(?: me)?(?: with)?) /;
const plain = (text: string): string =>
  text
    .trim()
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[?!.]+$/, '')
    .replace(/\s+/g, ' ');
/** What a question may hold or leave out and stay the same question. Never who, what, why, when, where or should: "what should I buy" isn't "how do I buy". */
const LOOSE = new Set(
  'a an the i me my mine you your we our am is are be do does did can could would will may to of in on at for it this that there here please just now how get got any some actually really so and im ive'.split(
    ' ',
  ),
);
const QUESTIONS =
  /\?\s*$|^(?:(?:please|hey|hi|ok|okay|so|and)[, ]+)*(?:how|what|whats|who|why|when|where|can|could|is|are|am|do|does|did|will|should|may|i (?:want|need|forgot|lost))\b/i;
const senseOf = (text: string): string =>
  [
    ...new Set(
      plain(text)
        .replace(/[^\p{L}\p{N} ]+/gu, '')
        .split(' ')
        .filter((w) => w && !LOOSE.has(w))
        .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)),
    ),
  ]
    .sort()
    .join(' ');
const BARE = /^(?:what)?$/;
let senses: { of: readonly Head[]; by: ReadonlyMap<string, Head> } | null = null;
/** The answer to exactly this question, as the head of its page. Null: no page has it. All words that carry its sense have to be the same. */
export function questionAsked(text: string): Head | null {
  if (text.length > 80 || !QUESTIONS.test(text.trim())) return null;
  if (senses?.of !== heads)
    senses = {
      of: heads,
      by: new Map(
        heads.flatMap(({ id, answers = [] }) =>
          answers.flatMap(({ title, says, asked }) =>
            // One without a word that carries its sense, "what is this", counts only as it is written.
            asked.map((one) => [BARE.test(senseOf(one)) ? plain(one) : senseOf(one), { id, title, opens: says, asked: [] }] as const),
          ),
        ),
      ),
    };
  const sense = senseOf(text);
  return senses.by.get(BARE.test(sense) ? plain(text) : sense) ?? null;
}
/** Somebody asks what a word means or how something works here, and not how their own things stand. */
export const asksWord = (text: string): boolean =>
  questionAsked(text) !== null || (!/\b(?:i|my|me|mine|we|our)\b/i.test(text) && pageAsked(text) !== null);
/** The page that these words ask about, whole: "what is a trailing stop", "how does leverage work". A bare word is no question. Null: none. */
export function pageAsked(text: string): Head | null {
  const own = questionAsked(text);
  if (own) return own;
  const said = plain(text);
  if (said.length > 60) return null;
  const about = said.replace(QUESTION, '').replace(/ (?:mean|means|work|works|do|for|here)$/, '');
  if (about === said) return null;
  return heads.find(({ title, asked }) => [title, ...asked].some((one) => plain(one) === about)) ?? null;
}
/** The page for somebody who asks how to do a thing that Search then offers to do: "how do I close my trade". The thing stands first, this under it. */
export const pageHow = (text: string): Head | null => pageAsked(text) ?? pageAsked(text.replace(/\b(?:my|the)\b/i, 'a'));
/** A page is found by one of its words, or by the whole of a longer name: "pay my rent" holds words of several, and asks for none of them. */
export const manualFits = (id: string, text: string): boolean => {
  const said = plain(text),
    page = heads.find((one) => `manual-${one.id}` === id);
  return !said.includes(' ') || (!!page && [page.title, ...page.asked].some((one) => plain(one).includes(said)));
};
/** These words are one of its own, whole: then it stands above the pages that only hold them, "phone" above "lost my phone". */
export const manualNamed = (id: string, text: string): boolean => {
  const said = plain(text),
    page = heads.find((one) => `manual-${one.id}` === id);
  return !!page && [page.title, ...page.asked].some((one) => plain(one) === said);
};
/** The place in Search of the page with this very title. Null: none has it, or people also type it to do that, "follow a trader". */
export const manualTitled = (text: string): string | null => {
  const said = plain(text),
    page = heads.find(({ title, asked }) => plain(title) === said && !asked.some((one) => plain(one) === said));
  return page ? `manual-${page.id}` : null;
};
/** The whole of it is what a page is called or asked by, "sell at a counter": no coin with an unknown name. */
export const manualSays = (text: string): boolean => heads.some((one) => manualNamed(`manual-${one.id}`, text));
/** Every page as a line of Search, under whatever else the words find. */
export const manualPlaces = (): readonly Place[] =>
  heads.map(({ id, title, opens, asked }) => ({
    id: `manual-${id}`,
    title,
    kind: 'manual',
    also: asked.join(' '),
    now: () => opens,
    go: () => manual.open(id),
  }));
