/**
 * Amounts as a spreadsheet in half of the world writes them: 1.250,50 or 250,5. The whole column is read in one way or not at all, and a person says
 * which, with the total in front of them. What can be meant in two ways is never settled here.
 */
import { D } from './money.js';

const CURRENCY = String.raw`(?:us\$|\p{Sc}|usdc|usdt|usd|dollars?|eur|euros?|chf|gbp|inr|rs)`,
  AROUND = new RegExp(`^${CURRENCY}\\s*|\\s*${CURRENCY}$`, 'giu'),
  /** Spaces and apostrophes stand only between thousands, whatever the cents have in front of them. */
  THOUSANDS = /(?<=\d)[\s'’](?=\d{3}(?!\d))/g,
  WAYS = {
    comma: /^([1-9]\d{0,2}(?:\.\d{3})+|0|[1-9]\d*)(?:,(\d{1,6}))?$/,
    point: /^([1-9]\d{0,2}(?:,\d{3})+|0|[1-9]\d*)(?:\.(\d{1,6}))?$/,
  },
  UNREAD = ['amount_has_comma', 'amount_two_ways', 'amount_not_valid'];

/** `way`: what stands in front of the cents. Written so that nobody can doubt it any more, or null when it is not written like that. */
export function readAs(way, text) {
  const [, whole, part = ''] = WAYS[way].exec(text.replace(AROUND, '').replace(THOUSANDS, '')) ?? [];
  if (whole === undefined || !/[1-9]/.test(whole + part)) return null;
  const cents = part.length === 3 ? `${part}0` : part;
  return `${whole.replace(/\D/g, '')}${cents && `.${cents}`}`;
}

/**
 * Each way in which every amount of the list that could not be read makes sense: one, or two when only the person can know. `total`: of the whole
 * list then, null while an amount is still missing. Nothing when the list mixes both, because then no single answer is right.
 */
export function readings(p) {
  const wrong = new Set(p.problems.filter((x) => x.level === 'error' && UNREAD.includes(x.code)).map((x) => x.line)),
    lines = p.lines.filter((l) => wrong.has(l.line) && Object.keys(WAYS).some((way) => readAs(way, l.amount) !== null)),
    others = p.lines.filter((l) => !lines.includes(l)),
    // An amount that was read already says how this list writes its cents.
    settled = others.some((l) => /^\d+\.\d+$/.test(l.amount));
  const all = Object.keys(WAYS)
    .filter((way) => way === 'point' || !settled)
    .map((way) => ({ way, cells: new Map(lines.map((l) => [l.line, readAs(way, l.amount)])) }))
    .filter(({ cells }) => cells.size > 0 && [...cells.values()].every((v) => v !== null));
  if (all.length === 2 && lines.every((l) => D.of(all[0].cells.get(l.line)) === D.of(all[1].cells.get(l.line)))) all.pop();
  const known = others.every(
      (l) =>
        /^\d+(\.\d+)?$/.test(l.amount) && !p.problems.some((x) => x.line === l.line && x.level === 'error' && x.code.startsWith('amount')),
    ),
    // The one that shows best what is meant: with both signs in it, or else the shortest with one.
    shown = lines.reduce((best, l) => (weight(l.amount) > (best ? weight(best.amount) : 0) ? l : best), null);
  return all.map(({ way, cells }) => ({
    way,
    cells,
    from: shown.amount,
    to: cells.get(shown.line),
    total: known ? D.say([...cells.values(), ...others.map((l) => l.amount)].reduce((sum, v) => sum + D.of(v), 0n)) : null,
  }));
}
const weight = (t) => (/\./.test(t) && /,/.test(t) ? 200 : /[.,]/.test(t) ? 100 : 1) - t.length / 100;

/**
 * The first row for a list that has none, when only one is possible: one column of nothing but addresses, one of nothing but amounts, and at most
 * one more, the names. Null in every other case, because then a person has to say which number is the amount.
 */
export function headingFor(text) {
  if (text.includes('"')) return null;
  const rows = text.split(/\r\n|\r|\n/).filter((r) => /[^\s,;]/.test(r)),
    by = ['\t', ';', ','].find((c) => rows[0]?.includes(c)),
    cells = rows.map((r) => r.split(by).map((c) => c.trim())),
    width = cells[0]?.length ?? 0;
  if (!by || width < 2 || width > 3 || cells.some((r) => r.length !== width)) return null;
  const all = (is) => Array.from({ length: width }, (_, i) => i).filter((i) => cells.every((r) => is.test(r[i]))),
    [addresses, amounts] = [all(/^0x[0-9a-f]{40}$/i), all(/^\d[\d.,'’\s]*$/)];
  if (addresses.length !== 1 || amounts.length !== 1) return null;
  return Array.from({ length: width }, (_, i) => (i === addresses[0] ? 'address' : i === amounts[0] ? 'amount' : 'name')).join(by);
}
