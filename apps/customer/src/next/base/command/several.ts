/** "Show me nvidia and gold", "compare btc eth sol", "zeig mir btc, eth und sol": a sentence that only names two to four markets, in the order they were said. */
import type { Market } from '../../plug.ts';
import { soundsLikeATrade } from './lines.ts';
import type { Shelf } from './markets.ts';
import { plain } from './plain.ts';
import { soundsLikeQuestion } from './shared-words.ts';
import type { Seen } from './rows.ts';

const LEAD =
    /^(?:(?:please|pls|bitte|can you|could you)[\s,]+)*(?:(?:show(?:\s+me)?|open|zeige?(?:\s+mir)?|öffne|compare|vergleiche?)\s+)?(?:(?:please|bitte)\s+)?/i,
  TAIL = /[\s,]+(?:please|pls|bitte)[.!]*$/i,
  /** "S&P 500" is one name: a sign joins two only where it stands alone. */ BETWEEN =
    /\s*[,;]\s*(?:(?:and|und|&|\+)\s+)?|\s+(?:and|und|&|\+|vs\.?|versus|against|with|mit)\s+/i,
  /** To compare needs no word between the names. */ COMPARES =
    /^\W*(?:(?:please|pls|bitte|can you|could you)[\s,]+)*(?:compare|vergleiche?)\s/i,
  SETS = /\b(?:compare|vergleiche?|vs|versus|against|with|mit)\b/i,
  THE = /^(?:the|den|die|das)\s+/i,
  /** Theirs, or all of it: no name of a market. */ OWN = /^(?:i|me|my|all|everything|mein\w*|alle\w*)$/;
const tight = (x: string): string => plain(x).replaceAll(' ', '');

/**
 * The market people trade under a name: a future before a coin, what is called so before what only follows it ("gold" is no gold coin), one that is
 * open, one of the exchange itself, and then the one that trades most.
 */
function meant(s: Seen, names: Shelf, said: string): Market | null {
  const k = tight(said),
    calls = names.calls.get(k) ?? [],
    rank = (m: Market): number =>
      (m.kind === 'perp' ? 8 : 0) + (calls.includes(m) ? 4 : 0) + (m.open ? 2 : 0) + (m.id.includes(':') ? 0 : 1),
    found = [...new Set([...calls, ...(names.said.get(k) ?? [])])].sort(
      (a, b) => rank(b) - rank(a) || (s.volume.get(b.id) ?? 0) - (s.volume.get(a.id) ?? 0),
    );
  if (found[0]) return found[0];
  const asset = k ? s.plug.daily?.find(said, 3).find((f) => tight(f.asset.name ?? '') === k)?.asset : undefined;
  return asset ? (names.by.get(asset.future ?? asset.main) ?? null) : null;
}

/** Null: the text is something else, such as one market alone or a sentence that trades. `unknown`: the first name that nothing here has. */
export function several(s: Seen, names: Shelf, text: string): { markets: readonly Market[] } | { unknown: string } | null {
  const rest = text.trim().replace(TAIL, '').replace(LEAD, ''),
    parts = rest.split(BETWEEN).map((x) => x.replace(THE, '').trim()),
    said = COMPARES.test(text) ? parts.flatMap((x) => (meant(s, names, x) ? [x] : x.split(/\s+/))) : parts;
  // Two set against each other have an answer of their own: which did better.
  if (
    said.length < (SETS.test(text) ? 3 : 2) ||
    said.length > 4 ||
    said.some((x) => !tight(x)) ||
    names.calls.has(tight(rest)) ||
    soundsLikeATrade(rest)
  )
    return null;
  const found = said.map((x) => meant(s, names, x)),
    markets = [...new Set(found.filter((m) => m !== null))],
    lost = said.filter((_, i) => !found[i]);
  if (!lost.length) return markets.length > 1 ? { markets } : null;
  // "How is btc and eth", "eth funding and gold", "btc and my orders": more is said there than a name.
  const more = (x: string): boolean =>
    plain(x)
      .split(' ')
      .some((w) => OWN.test(w) || /^\d+$/.test(w) || names.own.has(w) || names.said.has(w));
  return markets.length && !soundsLikeQuestion(rest) && !lost.some(more) ? { unknown: lost[0]!.replace(/[.!?]+$/, '') } : null;
}
