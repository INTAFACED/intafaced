import { cmp } from '../../base/dec';
import { dollars } from '../../base/dollars';
import { ENTER } from '../../base/keys';
import type { Dec, Draft, Outcome, Preview, Reviewed, Size } from '../../plug';
import { base, Icon, Pair, price } from './core';
import { Rungs } from './parts/Ladder';
import { valid } from './parts/plan';

type Ladder = Extract<Draft, { do: 'ladder' }>;
type Accepted = Extract<Outcome, { result: 'accepted' }>;

/**
 * How big it is when the same ladder is asked for once more: exactly what was read. Its dollars are shared out over prices that stand still, so the same
 * dollars are the same orders. A risk and a share of what is free would each become another size, so they go as the coins or the dollars they came to.
 */
export function sizeRead({ size }: Pick<Ladder, 'size'>, read: Preview): Size {
  if (size.in === 'risk' && read.size) return { in: 'base', amount: read.size };
  if (size.in === 'free' && read.value) return { in: 'quote', amount: read.value };
  return size;
}
/** The stop that goes with each of them: their own, or the one of the position that they take along. */
const stopOf = (d: Ladder, v: Preview): Dec | null => (valid(d.stop) ? d.stop : v.cover?.taken ? v.cover.stop : null);

/** How many of them are at the exchange, and what became of each. Before them stands what had to go first, such as another leverage. */
function placedOf({ draft, preview }: Reviewed, out: Accepted) {
  const d = draft as Ladder,
    all = out.parts ?? [],
    first = Math.max(0, all.length - d.count),
    each = all.slice(first),
    whole = each.filter((p) => p.state === 'done').length;
  // One that was taken without its target is there all the same, and it ends the press: its order is named, and its answer isn't "done".
  const names = 1 + (stopOf(d, preview) ? 1 : 0) + (valid(d.target) ? 1 : 0),
    odd = whole < each.length && out.orders.length > whole * names ? 1 : 0;
  return { of: d.count, placed: whole + odd, whole: whole === d.count, each, before: all.slice(0, first) };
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
    { whole, each, before } = placedOf(sealed, out),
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
        <Pair name="Stop">{stop ? price(stop) + ' · With each order' : <span className="warn">No stop</span>}</Pair>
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
