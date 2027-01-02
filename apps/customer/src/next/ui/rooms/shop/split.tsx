/** One bill that several people pay. Each part is a sale with a code of its own, and together they are the bill, to the rupiah. */
import { useEffect, useState, type JSX } from 'react';
import { add, sub } from '../../../base/dec.ts';
import type { ShopPart, ShopSale, Split } from '../../../plug/rooms/shop.ts';
import { Sum, useOne } from '../family.tsx';
import { isTooMuch, MoneyIn, TooMuch, Typed, useShopMoney } from './money.tsx';
import { TakeCash, type CashTill } from './cash.tsx';

/** Its address says the whole, so the bill stands before its first part and after the page was loaded anew. */
export const splitAt = ({ id, minor }: Split): string => `split-${id}-${minor}`;
export function splitIn(at: string): Split | null {
  const [, id, minor] = /^split-([0-9a-f-]{36})-([1-9]\d{0,11})$/.exec(at) ?? [];
  return id && minor ? { id, minor } : null;
}
/** What came, what went back of it, and what no code stands for yet. A code that is open counts as taken until it is cancelled. A part
 * that was reversed is open again. */
export function partsOf(split: Split, sales: readonly ShopSale[]): { parts: ShopSale[]; paid: string; left: string; back: string } {
  const parts = sales.filter((one) => one.split?.id === split.id && !one.closed && one.unpaid !== 'reversed'),
    sum = (of: ShopSale[]): string => add('0', ...of.map((one) => one.minor));
  return {
    parts,
    paid: sum(parts.filter((one) => one.arrivedMs !== null)),
    left: sub(split.minor, sum(parts)),
    back: add('0', ...parts.map((one) => one.refunded)),
  };
}
/** An equal share in whole rupiah, rounded down: whoever pays last pays what is left. */
export const shareOf = (left: string, people: number): string => (BigInt(left) / BigInt(people)).toString();

export function SplitBill({
  sell,
  split,
  sales,
  sure,
  to,
  cash,
}: {
  sell: ShopPart['sell'];
  split: Split;
  sales: readonly ShopSale[];
  sure: boolean;
  to(where: string): void;
  cash: CashTill | null;
}): JSX.Element {
  const { parts, paid, left, back } = partsOf(split, sales),
    [typed, type] = useState(''),
    m = useShopMoney(),
    { say, heard, show } = m,
    minor = m.read(typed),
    over = !!minor && BigInt(minor) > BigInt(left),
    { busy, bad, run, hush } = useOne(),
    // One number for one part until its answer is here. What is left is no part of it: that falls as soon as the first press is written down.
    [asked] = useState(() => new Map<string, string>()),
    here = parts.find((one) => asked.get(one.minor) === one.id)?.id,
    [inCash, take] = useState(false),
    waits = parts.some((one) => one.arrivedMs === null);
  // The answer that got lost stands in the bill now: its code is shown, and nothing is left to press again.
  useEffect(() => {
    if (here && !busy) to(here);
  }, [here, busy, to]);
  const write = (to: string): void => {
    hush();
    type(to);
  };
  const ask = (amount: string): void =>
    void run('open', async () => {
      const id = asked.get(amount) ?? crypto.randomUUID();
      asked.set(amount, id);
      await sell({ id, minor: amount, what: '', split });
      to(id);
    });
  if (inCash && cash && minor && !over)
    return <TakeCash till={cash} sale={{ minor, what: '', split }} done={to} back={() => take(false)} />;
  return (
    <>
      <section className="till-ticket">
        <Sum>{show(split.minor)}</Sum>
        <p>
          {(paid === split.minor
            ? say('Paid in full')
            : say('{paid} paid · {open} open', { paid: show(paid), open: show(sub(split.minor, paid)) })) +
            (back === '0' ? '' : ` · ${say('{amount} given back', { amount: show(back) })}`)}
        </p>
        {sure ? null : <p role="status">{say('Can’t check right now. A new payment can be missing here.')}</p>}
      </section>
      {parts.length ? (
        <ul className="till-staff">
          {parts.map((one) => (
            <li key={one.id}>
              <button type="button" onClick={() => to(one.id)}>
                <b>{show(one.minor)}</b>
                <span>{say(one.cash ? 'cash' : one.arrivedMs ? 'received' : 'waiting')}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {left === '0' ? (
        waits ? (
          <p role="status">{say('Every part has a code. Press one to show it again.')}</p>
        ) : null
      ) : (
        <form
          className="till-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (minor && !over && !isTooMuch(minor, m.most)) ask(minor);
          }}
        >
          <div className="till-again">
            <span>{say(parts.length ? 'Next part' : 'First part')}</span>
            {[2, 3, 4, 5]
              .map((people) => ({ people, share: shareOf(left, people) }))
              .filter(({ share }) => share !== '0')
              .map(({ people, share }) => (
                <button key={people} type="button" aria-pressed={minor === share} disabled={!!busy} onClick={() => write(m.typed(share))}>
                  <b>1/{people}</b> {show(share)}
                </button>
              ))}
            <button type="button" aria-pressed={minor === left} disabled={!!busy} onClick={() => write(m.typed(left))}>
              <b>{say(parts.length ? 'The rest' : 'All')}</b> {show(left)}
            </button>
          </div>
          <label>
            {say('Amount')}
            <MoneyIn label={'This part'} value={typed} busy={!!busy} set={write} />
          </label>
          <Typed value={typed} set={write} busy={!!busy} />
          {over ? <p role="alert">{say('Only {amount} of this bill has no code yet.', { amount: show(left) })}</p> : null}
          {bad ? <p role="alert">{heard(bad)}</p> : null}
          {over ? null : <TooMuch minor={minor} />}
          <button className="press" disabled={!minor || over || isTooMuch(minor, m.most) || !!busy}>
            {busy ? say('Making code…') : minor && !over ? say('Show code for {amount}', { amount: show(minor) }) : say('Show code')}
          </button>
          {cash && minor && !over ? (
            <button type="button" className="till-back" disabled={!!busy} onClick={() => take(true)}>
              {say('Paid in cash')}
            </button>
          ) : null}
        </form>
      )}
      <button type="button" className={left === '0' && !waits ? 'press' : 'till-back'} onClick={() => to('')}>
        {say(left === '0' && !waits ? 'Take another payment' : 'New sale')}
      </button>
    </>
  );
}
