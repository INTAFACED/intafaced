/** Names for parts of the money that stays safe: "Tax", "Holiday". One card for laptop and phone; each gives its own classes. */
import { useState, type JSX } from 'react';
import { whichDollars } from '../../base/command/numbers.ts';
import { add, cmp, isDec, sub } from '../../base/dec.ts';
import { cents } from '../../base/safe-short.ts';
import { useCovered } from '../../base/veil.ts';
import type { Dec } from '../../plug.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import { plainly } from '../columns/number.ts';
import { useAmount } from '../columns/which-number.tsx';

const sumOf = (pots: readonly { readonly amount: Dec }[]): Dec => add('0', ...pots.map((p) => p.amount));
/** Why this figure can't be the safe money, or null. A pot is a part of it, so it never gets smaller than they are together. */
export function underPots(
  figure: Dec | null,
  pots: readonly { readonly amount: Dec }[] | undefined,
  ofBills: Dec | null | undefined,
): string | null {
  if (!pots?.length) return null;
  const total = add(ofBills ?? '0', sumOf(pots));
  if (cmp(figure ?? '0', total) >= 0) return null;
  const sum = cents(total, false, 'ceil');
  return ofBills && cmp(ofBills, '0') > 0
    ? `Your bills and pots add up to ${sum}. Remove one first.`
    : `Your pots add up to ${sum}. Remove one first.`;
}

function Money({ of, c }: { of: Dec; c: string }): JSX.Element {
  return <span className={`${c}-amt`}>{useCovered(cents(of, false, 'floor'))}</span>;
}

/** `billsNeed`: what the bills need of `target`, which no pot can be made of. `c`: what the classes of this card begin with. `sub`: those of the line over it. */
export function Pots({
  target,
  billsNeed,
  c,
  sub: head,
  field,
}: {
  target: Dec | null;
  billsNeed: Dec | null;
  c: string;
  sub: string;
  field: string;
}): JSX.Element | null {
  const safe = usePlug().safeMoney,
    setting = useKnown(safe?.setting),
    [open, setOpen] = useState(false),
    [name, setName] = useState(''),
    [amount, setAmount] = useState(''),
    [wrong, setWrong] = useState<string | null>(null),
    typed = useAmount(amount, setAmount);
  const { addPot, removePot } = safe ?? {};
  if (!setting || !addPot || !removePot) return null;
  const pots = setting.pots ?? [],
    clean = plainly(amount.trim().replace(/^\$\s*/, '')),
    sure = isDec(clean) && !whichDollars(clean) && cmp(clean, '0') > 0,
    /** Null: a bill can't be read, and then nobody knows what is left beside them. */
    all = billsNeed === null ? null : add(billsNeed, sumOf(pots)),
    /** What the figure becomes where the pots need more than it has. */
    grows = sure && all !== null && cmp(add(all, clean), target ?? '0') > 0 ? add(all, clean) : null,
    rest = target !== null && all !== null && pots.length && cmp(target, all) > 0 ? sub(target, all) : null,
    shut = (): void => {
      setOpen(false);
      setName('');
      setAmount('');
      setWrong(null);
    },
    save = (): void => {
      const which = whichDollars(clean);
      if (!name.trim()) setWrong('Enter a name for this pot.');
      else if (which) setWrong(which);
      else if (!sure) setWrong('Enter an amount above zero.');
      else if (pots.length >= 20) setWrong('20 pots is the most. Remove one first.');
      else if (addPot(name, clean)) shut();
      else setWrong('Your safe money can’t be read right now. Try again in a moment.');
    };
  return (
    <div className={head}>
      <div className={`${head}-head`}>
        <span>Pots</span>
        <button type="button" className={`${c}-add`} onClick={() => (open ? shut() : setOpen(true))}>
          {open ? 'Cancel' : '+ Add pot'}
        </button>
      </div>
      {open ? (
        <form
          className={`${c}-form`}
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className={`${c}-pair`}>
            <label className={field}>
              <span>Pot</span>
              <input type="text" value={name} placeholder="Tax" maxLength={40} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className={field}>
              <span>Amount ($)</span>
              <input type="text" {...typed.field} placeholder="500" />
            </label>
          </div>
          {typed.which}
          {grows ? (
            <p className="words" role="status">
              {`Must stay safe becomes ${cents(grows, false, 'ceil')}.`}
            </p>
          ) : null}
          {wrong && !typed.asks ? (
            <p className={`words ${c}-err`} role="alert">
              {wrong}
            </p>
          ) : null}
          <button type="submit" className={`${c}-save`}>
            Save pot
          </button>
        </form>
      ) : pots.length ? (
        <ul className={`${c}-list`}>
          {pots.map((p) => (
            <li key={p.id} className={`${c}-row`}>
              <span className={`${c}-name`}>
                <b>{p.name}</b>
              </span>
              <Money of={p.amount} c={c} />
              <button type="button" className={`${c}-del`} aria-label={`Remove ${p.name}`} onClick={() => removePot(p.id)}>
                ×
              </button>
            </li>
          ))}
          {rest ? (
            <li className={`${c}-row`}>
              <span className={`${c}-name`}>
                <small>Without a name</small>
              </span>
              <Money of={rest} c={c} />
            </li>
          ) : null}
        </ul>
      ) : (
        <p className="words">Give money a name: tax, rent, a holiday.</p>
      )}
    </div>
  );
}
