import { add, cmp, mul, sub } from '../../base/dec';
import { dollars } from '../../base/dollars';
import { ENTER } from '../../base/keys';
import { noStopStatus, startA, stopCap, stopNoun } from '../../base/stop-words';
import type { Dec, Draft, Outcome, Preview, Reviewed, Size } from '../../plug';
import { base, Icon, Pair, price } from './core';
import { Rungs } from './parts/Ladder';
import { valid } from './parts/plan';

type Ladder = Extract<Draft, { do: 'ladder' }>;
type Accepted = Extract<Outcome, { result: 'accepted' }>;

/** The same orders: each with the price and the size that it had. */
const alike = (one: Preview['rungs'], other: Preview['rungs']) =>
  !!one && one.length === other?.length && one.every((r, i) => cmp(r.price, other[i]!.price) === 0 && cmp(r.size, other[i]!.size) === 0);
/**
 * How big it is when the same ladder is asked for once more, so that every order keeps the size that was read. Coins and dollars that somebody typed do
 * that by themselves. A risk and a share of what is free would each become another size, so for those it is looked for: `comesTo` is what the engine
 * makes of a size, and only one that makes these very orders is taken. Null: there is none right now, such as while the price can't be read.
 *
 * Coins are shared out evenly, dollars so that each order is worth the same, and what is left over goes to the nearest ones, a step each. So neither the
 * coins of all of them nor their dollars always come back to the same orders. But where some amount of dollars does, the least one that does is what
 * they are worth, or just enough for the whole steps of one of them, or for one step fewer: these are all there are to look at.
 */
export function sizeRead({ size }: Pick<Ladder, 'size'>, read: Preview, step: Dec, comesTo: (size: Size) => Preview['rungs']): Size | null {
  const { rungs } = read;
  if (size.in === 'base' || size.in === 'quote' || !rungs) return size;
  const all = String(rungs.length),
    enough = (at: Dec, coins: Dec) => mul(mul(at, coins, 'ceil'), all, 'ceil');
  const amounts = [
    add(...rungs.map((one) => one.value)),
    ...rungs.flatMap((one) => [enough(one.price, one.size), enough(one.price, sub(one.size, step))]),
  ];
  const sizes: Size[] = [
    { in: 'base', amount: add(...rungs.map((one) => one.size)) },
    ...amounts.map((amount) => ({ in: 'quote', amount }) as const),
  ];
  return sizes.find((one) => alike(comesTo(one), rungs)) ?? null;
}
/** The stop that goes with each of them: their own, or the one of the position that they take along. */
const stopOf = (d: Ladder, v: Preview): Dec | null => (valid(d.stop) ? d.stop : v.cover?.taken ? v.cover.stop : null);

/** How many of them are at the exchange, and what became of each. What had to go first, such as another leverage, is none of them. */
function placedOf({ draft, preview }: Reviewed, out: Accepted) {
  const d = draft as Ladder,
    all = out.parts ?? [],
    each = all.filter((p) => p.placed !== undefined),
    before = all.filter((p) => p.placed === undefined),
    there = each.filter((p) => p.placed),
    whole = there.filter((p) => p.state === 'done').length;
  // One can be there without its stop or its target. The names in the answer are of what stands: nothing beside that one means that its stop doesn't
  // either. With one of the two, only its own line says which.
  const names = 1 + (stopOf(d, preview) ? 1 : 0) + (valid(d.target) ? 1 : 0),
    odd = there.length > whole,
    bare = odd && out.orders.length <= whole * names + 1;
  return { of: d.count, placed: there.length, whole: whole === d.count, odd, bare, each, before };
}
/** "3 orders placed", or "2 of 3 orders placed". */
export function placedWords(sealed: Reviewed, out: Accepted): string {
  const { of, placed } = placedOf(sealed, out);
  return placed === of ? of + ' orders placed' : placed + ' of ' + of + ' orders placed';
}
/** What became of each order of a ladder, by itself: "3 orders placed" is never said while one of them isn't there. */
export function Laddered({ out, sealed, close }: { out: Accepted; sealed: Reviewed; close: () => void }) {
  const d = sealed.draft as Ladder,
    v = sealed.preview,
    stop = stopOf(d, v),
    { whole, odd, bare, each, before } = placedOf(sealed, out),
    // Nothing more to say about any of them than where it waits.
    quiet = whole && cmp(out.filled, '0') <= 0 && !!v.rungs;
  return (
    <div className="receipt" role={whole ? 'status' : 'alert'}>
      {whole && <Icon name="check" size={22} />}
      <h2>{placedWords(sealed, out)}</h2>
      {!whole && <p>Only what is placed is at the exchange. Nothing else goes out by itself.</p>}
      <div className="facts">
        {quiet ? (
          <Rungs list={v.rungs!} base={base(d.market)} />
        ) : (
          each.map((p, i) => (
            <p key={i} className={p.state === 'done' ? '' : 'warn'}>
              {dollars(p.words)}
            </p>
          ))
        )}
        {quiet && <Pair name="Average if all fill">{price(v.average)}</Pair>}
        <Pair name={stopCap(d.side)}>
          {stop && !odd ? (
            price(stop) + ' · With each order'
          ) : (
            <span className="warn">
              {!stop
                ? noStopStatus(d.side)
                : bare
                  ? 'Not with every order · Check open orders'
                  : `${startA(stopNoun(d.side))} or a target is missing · Check open orders`}
            </span>
          )}
        </Pair>
        {before.map((p, i) => (
          <p key={'before' + i} className={p.state === 'done' ? '' : 'warn'}>
            {dollars(p.words)}
          </p>
        ))}
      </div>
      <div className="confirmFoot">
        <span />
        <button className="primary" autoFocus onClick={close}>
          Done <kbd>{ENTER}</kbd>
        </button>
      </div>
    </div>
  );
}
