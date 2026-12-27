import { isRecord } from './guards.js';

/**
 * Somebody's trades, funding and orders are long lists in which few lines change. A page names the pieces of them it still holds, and the answer
 * sends only the text of the others. A piece is cut out of the answer's own text by what stands in it, so a line that is new, late, corrected or
 * gone changes the piece it is in and leaves the rest alone. Whether the pieces make the answer, word for word, is proven by the digest of the whole
 * that comes with them, never by their short names.
 */
export const LONG_LIST =
  /^\/api\/v1\/venue\/(?:fills|funding-payments|arrivals|departures|own-moves|orders\/history)(?:\?|$)/;

/** About so many characters are one piece, and a longer list has larger ones, so its names stay few. */
const PIECE = 8_192;
const MOST_PIECES = 96;
const NAME_LENGTH = 4;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export interface Piece {
  readonly name: string;
  readonly text: string;
}
/** As it stands in an answer: the name alone where the page holds the text. */
export type SaidPiece = string | readonly [name: string, text: string];

/** Spreads every bit of what went in over all of what comes out. */
function mixed(value: number): number {
  let bits = value;
  bits = Math.imul(bits ^ (bits >>> 16), 0x85ebca6b);
  bits = Math.imul(bits ^ (bits >>> 13), 0xc2b2ae35);
  return (bits ^ (bits >>> 16)) >>> 0;
}

function nameOf(bits: number): string {
  let name = '';
  for (let at = 0; at < NAME_LENGTH; at += 1) name += LETTERS.charAt((bits >>> (6 * at)) & 63);
  return name;
}

/** The whole text in pieces, in its order. A cut stands only between two lines, and after the last one. */
export function piecesOf(text: string): readonly Piece[] {
  let size = PIECE;
  while (text.length / size > MOST_PIECES) size *= 2;
  const pieces: Piece[] = [];
  let begin = 0;
  let sum = 0;
  const cut = (end: number) => {
    if (end > begin) pieces.push({ name: nameOf(mixed(sum)), text: text.slice(begin, end) });
    begin = end;
    sum = 0;
  };
  const last = text.lastIndexOf('}]') + 1;
  for (let line = 0; line < text.length;) {
    const next = text.indexOf('},{', line) + 2;
    const end = line < last ? (next > 1 && next < last ? next : last) : text.length;
    let bits = 0x811c9dc5;
    for (let at = line; at < end; at += 1) bits = Math.imul(bits ^ text.charCodeAt(at), 0x01000193);
    const own = mixed(bits);
    sum = Math.imul(sum ^ own, 0x9e3779b1) + 1;
    // The longer a line, the likelier a cut after it: so a piece has the same size whatever the list.
    if (end === last || own < ((end - line) / size) * 2 ** 32) cut(end);
    line = end;
  }
  cut(text.length);
  return pieces;
}

export const sayPieces = (pieces: readonly Piece[], held: ReadonlySet<string>): readonly SaidPiece[] =>
  pieces.map(({ name, text }) => (held.has(name) ? name : [name, text]));

/** The pieces that were said, each with its text, or null where one is neither sent nor held. */
export function heardPieces(said: unknown, held: ReadonlyMap<string, string>): readonly Piece[] | null {
  if (!Array.isArray(said)) return null;
  const pieces: Piece[] = [];
  for (const one of said as readonly unknown[]) {
    const [name, text]: readonly unknown[] = Array.isArray(one) ? one : [one, typeof one === 'string' ? held.get(one) : undefined];
    if (typeof name !== 'string' || typeof text !== 'string') return null;
    pieces.push({ name, text });
  }
  return pieces;
}

/** Names in one word of an address. */
export const namesIn = (word: string): ReadonlySet<string> =>
  new Set(/^[\w-]*$/.test(word) && word.length % NAME_LENGTH === 0 ? (word.match(/.{4}/g) ?? []) : []);
