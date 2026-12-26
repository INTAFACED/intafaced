/**
 * Ordinary words that are also the name of a coin: ME, NOT, NEAR, TIME, ONE. The rule: such a word is the coin only where a coin stands and no other
 * coin is named. Written in capitals among small letters ("buy ME"), or with its sign ("$ME"), it is always the coin.
 */
const words = (t: string): ReadonlySet<string> => new Set(t.split(' '));
/** Pronouns, adverbs and what a trade is made of. They follow a verb or an amount all the time ("buy now", "500 up"), so there they aren't the coin. */
const LOOSE = words(
  'me not no it all in for on be is at to of by so as if or we us you he she they now up down out off one two six time cash hold risk sell bid sl tp perp perps coin trade swap test would say move based max wait stop sent sign has had get got go it’s cost head lets ok hope guess fun lucky happy like just more less ' +
    // German
    'sei sein war am um im an es er sie ich du mir mich mal nu nun da ja nein so zu ab',
);
/** Words of every day that nobody says between a verb and an amount unless they mean the coin: "buy near", "500 of gas". */
const COMMON = words(
  'near super people usual gas sand sky baby layer met init prove pump render virtual stable meme bio alt ace blur app lite net bot snap snow ramp ice bird arm vol meta hood earth farm launch liquid points rise drop rain rank rare rich quant signal stack star steel strict wow war wars wash tilt trend shoe lady island god hop ex dime cope cook bridge pair fund grass banana cake river head power safe magic energy defense s u w g h x ' +
    // German
    'not alt gut rot rune',
);
const VERB = words(
    'long short buy sell close exit flip reverse trim reduce bid add cancel purchase kauf kaufe kaufen verkauf verkaufe verkaufen schließ schliess schließe schliesse shorte longe',
  ),
  /** Between a verb and the coin. */ LEADS = words(
    'of on in into when if wenn falls sobald my some more half quarter third usd usdc dollar dollars bucks worth of von auf in für fuer mein meine meinen etwas mehr',
  ),
  ENDS = words('long short stop sl target tp perp perps spot position positions coin coins orders order trade'),
  JOINS = words('and und or oder plus except but besides außer ausser vs versus'),
  /** After a correction the name alone is the coin: "long eth, no wait, near". */ TURNS = words(
    'no wait sorry mean meant actually that it nein warte meine meinte lieber doch rather',
  );
const isAmount = (w: string | undefined): boolean => !!w && /^\$?\.?\d[\d.,]*(?:k|m)?\$?$/.test(w);

export const everyday = (w: string): boolean => LOOSE.has(w) || COMMON.has(w);

/** Which words of this sentence are only words, though a coin carries the same name. `isCoin`: whether something is traded under that name. */
export function ordinaryIn(text: string, isCoin: (w: string) => boolean): ReadonlySet<string> {
  const raw = text.replace(/[’‘]/g, "'").match(/[$#]?[\p{L}\p{N}][\p{L}\p{N}:&/._'-]*|,/gu) ?? [],
    all = raw.map((w) => w.toLowerCase().replace(/[.'/:-]+$/, '')),
    mixed = /\p{Ll}/u.test(text),
    loud = (i: number): boolean =>
      /^[$#]\p{L}/u.test(raw[i]!) ||
      (mixed && /^\p{Lu}[\p{Lu}\p{N}]+$/u.test(raw[i]!.replace(/[.'/:-]+$/, ''))) ||
      /^\p{Lu}$/u.test(raw[i]!);
  if (!all.some((w, i) => everyday(w) && !loud(i) && isCoin(w))) return NOTHING;
  const names = (i: number): boolean =>
      i >= 0 && i < all.length && !everyday(all[i]!) && !VERB.has(all[i]!) && !isAmount(all[i]) && isCoin(all[i]!),
    other = all.some((w, i) => names(i) || (everyday(w) && loud(i) && isCoin(w))),
    out = new Set<string>(),
    kept = new Set<string>();
  const stands = (i: number): boolean => {
    const w = all[i]!,
      before = all[i - 1],
      behind = all[i + 1];
    if (loud(i)) return true;
    if (COMMON.has(w)) {
      // Beside another coin only what is counted up with it: "close btc and near".
      if (other)
        return (
          (JOINS.has(before ?? '') && names(i - 2)) ||
          (JOINS.has(behind ?? '') && names(i + 2)) ||
          (TURNS.has(before ?? '') && (behind === undefined || behind === ',' || ENDS.has(behind)))
        );
      return (
        before === undefined || VERB.has(before) || LEADS.has(before) || isAmount(before) || JOINS.has(before) || ENDS.has(behind ?? '')
      );
    }
    if (other) return false;
    if (before === 'of' || before === 'von') return true;
    // "50 me" is the coin and "buy me 50" isn't. "Long me 50" can only be the coin.
    if (w === 'me') return before === undefined || before === 'long' || before === 'short' || isAmount(before);
    if (w === 'one' || w === 'six') return isAmount(before);
    return w === 'not' || w === 'move' ? before === 'long' || before === 'short' : false;
  };
  all.forEach((w, i) => {
    if (everyday(w) && isCoin(w)) (stands(i) ? kept : out).add(w);
  });
  for (const w of kept) out.delete(w);
  return out;
}
const NOTHING: ReadonlySet<string> = new Set();
