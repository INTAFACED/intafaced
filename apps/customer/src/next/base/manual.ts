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
/** Somebody asks what a word means, and not about anything of their own. */
export const asksWord = (text: string): boolean => !/\b(?:i|my|me|mine|we|our)\b/i.test(text) && pageAsked(text) !== null;
/** The page that these words ask about, whole: "what is a trailing stop", "how does leverage work". A bare word is no question. Null: none. */
export function pageAsked(text: string): Head | null {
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
