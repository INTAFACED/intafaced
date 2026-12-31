/** What somebody stands to lose, for a person who doesn't trade. The figures are the dangers' own (`live/risk/dangers.ts`), and nothing is worked out twice. */
import type { Danger, Dec, Side } from '../plug';
import { abs, add, cmp, isDec, mul, round, sign } from './dec';
import { stopNoun } from './stop-words';

const known = (x: Dec | null | undefined): x is Dec => x != null && isDec(x) && sign(x) > 0;

/** Whole dollars from a hundred on. A loss is rounded up and what somebody has is rounded down, so neither sounds better than it is. */
function said(x: Dec, rounding: 'ceil' | 'floor', de = false): string {
  const places = cmp(x, '100') >= 0 ? 0 : 2;
  const [full = '0', cents = ''] = round(x, places, rounding).split('.');
  const grouped = full.replace(/\B(?=(\d{3})+(?!\d))/g, de ? '.' : ',');
  const number = places === 0 ? grouped : `${grouped}${de ? ',' : '.'}${cents.padEnd(2, '0')}`;
  return de ? `${number} USD` : `$${number}`;
}
/** "about $212 of your $2,380". A loss that is larger than all of it stands alone. */
const lossOf = (cost: Dec, have: Dec | null | undefined): string =>
  `about ${said(cost, 'ceil')}${known(have) && cmp(cost, have) <= 0 ? ` of your ${said(have, 'floor')}` : ''}`;

/** "BTC, ETH and SOL" */
const listed = (names: readonly string[], and: string): string =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${and} ${names.at(-1)!}`;
/**
 * "If both stops are hit, your account drops by about $212 from here". From here: a trade that made something loses this too, and may still
 * end with a gain. Null: a trade has no figure for its stop, and then none is said for all of them. `open`: how many trades are open, null
 * where that isn't known. `coins`: what they own of what they trade. It moves with the same price, so the sentence is then about the trades alone and says
 * so. Null: nobody knows whether there is any.
 */
export function atStake(
  dangers: readonly Danger[] | null | undefined,
  open: number | null,
  de = false,
  sides?: readonly Side[] | null,
  coins: readonly string[] | null = [],
): string | null {
  const stopDangers = (dangers ?? []).filter(({ kind }) => kind === 'stop');
  const costs = stopDangers.map(({ cost }) => cost);
  if (costs.length === 0 || costs.length !== open || !costs.every(known)) return null;
  const inferred: Side[] =
    sides && sides.length === open
      ? [...sides]
      : stopDangers.map((d) =>
          (d.move !== undefined && sign(d.move) > 0) || d.title?.includes('auto-close') || d.words.includes('auto-close')
            ? 'short'
            : 'long',
        );
  const allShort = inferred.every((s) => s === 'short');
  const hasShort = inferred.some((s) => s === 'short');
  const drop = said(add(...costs), 'ceil', de);
  const alone = coins !== null && coins.length === 0;
  if (de) {
    const sg = hasShort ? 'Auto-Ausstieg' : 'Auto-Verkauf';
    const pl = hasShort ? 'Auto-Ausstiege' : 'Auto-Verkäufe';
    const when = `Wenn ${open === 1 ? `dein ${sg} greift` : open === 2 ? `beide ${pl} greifen` : `alle ${open} ${pl} greifen`}`;
    if (alone) return `${when}, sinkt dein Kontowert von jetzt an um etwa ${drop}`;
    const lose = open === 1 ? 'verliert dein Trade' : 'verlieren deine Trades';
    return `${when}, ${lose} von jetzt an etwa ${drop}${coins?.length ? `, deine eigenen ${listed(coins, 'und')} nicht mitgezählt` : ''}`;
  }
  const sg = allShort ? 'auto-close' : hasShort ? 'auto-exit' : 'auto-sell';
  const pl = allShort ? 'auto-closes' : hasShort ? 'auto-exits' : 'auto-sells';
  const when = `If ${open === 1 ? `your ${sg} is` : open === 2 ? `both ${pl} are` : `all ${open} ${pl} are`} hit`;
  if (alone) return `${when}, your account drops by about ${drop} from here`;
  const lose = open === 1 ? 'your trade loses' : 'your trades lose';
  return `${when}, ${lose} about ${drop} from here${coins?.length ? `, not counting the ${listed(coins, 'and')} you own` : ''}`;
}

/** "falls 3.4%", "halves" */
function goes(move: Dec): string {
  const down = sign(move) < 0;
  if (cmp(abs(move), '0.5') === 0) return down ? 'halves' : 'rises by half';
  const far = round(mul(abs(move), '100', 'half-up'), 1, 'half-up');
  return `${down ? 'falls' : 'rises'} ${sign(far) === 0 ? 'less than 0.1' : far}%`;
}
/** Why a trade isn't protected, out of its short title: "BTC has no stop", "BTC: the stop comes too late". */
function because(name: string, title: string): string | null {
  if (title.startsWith(`${name}: `)) return title.slice(name.length + 2);
  return title.startsWith(`${name} has `) ? `it ${title.slice(name.length + 1)}` : null;
}

/** One danger in one sentence, in dollars alone. One that has no such sentence keeps its own words. `name`: its market, as the title says it. `have`: what is there. */
export function plainly({ kind, cost, move, title = '', words }: Danger, name: string, have: Dec | null | undefined): string {
  const lose = known(cost) ? lossOf(cost, have) : null;
  const more = known(cost) ? lossOf(cost, null) : null;
  const guard =
    title.includes('auto-close') || words.includes('auto-close') || (move !== undefined && sign(move) > 0)
      ? stopNoun('short')
      : stopNoun('long');
  if (kind === 'funding' && more) return `Keeping ${name} open costs you ${more} a day.`;
  if (kind === 'slip' && more) return `If the ${name} ${guard} fills 0.1% worse than planned, you lose ${more} more.`;
  if (move === undefined) {
    // The price is at the forced close already, so there is no way left to tell of.
    const why = kind === 'no stop' || kind === 'late stop' ? because(name, title) : null;
    if (lose && (why || kind === 'near liquidation'))
      return `The exchange can close ${name} at any moment, and you can lose ${lose}${why ? `, because ${why}` : ''}.`;
    return words;
  }
  const then = `If ${kind === 'crash' || kind === 'one way' ? 'every price' : name} ${goes(move)}`;
  // Its figure leaves the stops out, and has to say so beside the one that counts them.
  if (kind === 'one way' && lose) return `${then} and no ${guard} helps, you can lose ${lose}.`;
  if (kind === 'crash' || kind === 'one way')
    return lose ? `${then}, you can lose ${lose}.` : `${then}, I can’t work out what you can lose.`;
  if (kind === 'stop')
    return more
      ? `${then}, its ${guard} closes it and your account drops by ${more} from here.`
      : `${then}, its ${guard} closes it. I can’t work out what that costs.`;
  if (kind === 'near liquidation' && lose) return `${then} and its ${guard} fails, the exchange closes it and you can lose ${lose}.`;
  if (kind === 'weekend' && lose) return `${then} at once while its home market is closed, you can lose ${lose}, even with an ${guard}.`;
  if (kind === 'no stop' || kind === 'late stop' || kind === 'stop fired') {
    const why = kind === 'stop fired' ? `its ${guard} fired and the trade isn’t fully closed yet` : because(name, title);
    if (why && lose) return `${then}, you can lose ${lose}, because ${why}.`;
    if (why) return `I can’t work out what ${name} can cost you, and ${why}.`;
  }
  return words;
}
