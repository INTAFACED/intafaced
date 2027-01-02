/** Giving rupiah of one sale back, all or a part. The customer gets what they paid with, and the shop reads nothing of that. */
import { useEffect, useState, type JSX } from 'react';
import { clockTime } from '../../../../shared/time.ts';
import { add, sub } from '../../../base/dec.ts';
import type { ShopPart, ShopSale } from '../../../plug/rooms/shop.ts';
import { Hold } from '../../glass/hold.tsx';
import { isLateBack, useOne } from '../family.tsx';
import { MoneyIn, Typed, useShopMoney } from './money.tsx';

/** What can still go back. What nobody has answered for yet counts as gone. */
export const leftOf = ({ minor, refunds }: Pick<ShopSale, 'minor' | 'refunds'>): string =>
  sub(minor, add('0', ...refunds.filter((one) => one.state !== 'refused').map((one) => one.minor)));

/** What has gone back of a sale, and what is on its way. */
export function WentBack({ sale }: { sale: ShopSale }): JSX.Element | null {
  const some = sale.refunds.filter((one) => one.state !== 'refused'),
    { say, show } = useShopMoney();
  return some.length ? (
    <>
      {some.map((one) => (
        <p key={one.id} role="status">
          {one.state === 'done'
            ? say('{amount} given back', { amount: show(one.minor) }) + (one.atMs ? ' · ' + clockTime(Number(one.atMs)) : '')
            : say(
                !one.onWayMs
                  ? 'Giving back {amount}. No response yet, so don’t give it back another way.'
                  : isLateBack(one.onWayMs)
                    ? '{amount} is on its way to the guest and takes longer than usual. It arrives by itself, so don’t give it back another way.'
                    : '{amount} is on its way to the guest. Usually there within a minute.',
                { amount: show(one.minor) },
              )}
        </p>
      ))}
    </>
  ) : null;
}

/**
 * One number for one refund until its answer is here, so a press after a lost answer asks for the same one, also after the page was left.
 * What is left of the sale is no part of it: that falls as soon as the first press is written down.
 */
const asked = new Map<string, string>();

export function GiveBack({ engine, sale, again }: { engine: ShopPart; sale: ShopSale; again(): Promise<unknown> }): JSX.Element | null {
  const m = useShopMoney(),
    { say, heard, show } = m,
    left = leftOf(sale),
    [open, shows] = useState(false),
    [typed, type] = useState(() => m.typed(left)),
    minor = m.read(typed),
    over = !!minor && BigInt(minor) > BigInt(left),
    ready = !!minor && !over,
    { busy, bad, run, hush } = useOne(),
    of = (amount: string): string => `${sale.id} ${amount}`,
    write = (to: string): void => {
      hush();
      type(to);
    },
    isHere = sale.refunds.some((one) => one.state !== 'refused' && asked.get(of(one.minor)) === one.id);
  // The answer that got lost stands in the sale now, so nothing is left to press again.
  useEffect(() => {
    if (isHere && !busy) shows(false);
  }, [isHere, busy]);
  if (left === '0') return null;
  if (!open)
    return (
      <button
        type="button"
        className="till-back"
        onClick={() => {
          for (const one of sale.refunds) if (asked.get(of(one.minor)) === one.id) asked.delete(of(one.minor));
          hush();
          type(m.typed(left));
          shows(true);
        }}
      >
        {say('Give money back')}
      </button>
    );
  return (
    <div className="till-form till-giveback">
      <label>
        {say('Give back')}
        <MoneyIn label="Give back" value={typed} busy={!!busy} set={write} />
      </label>
      <Typed value={typed} set={write} busy={!!busy} />
      {over ? <p role="alert">{say('Only {amount} of this sale can still go back.', { amount: show(left) })}</p> : null}
      {bad ? <p role="alert">{heard(bad, 'This wasn’t given back. Nothing has moved.')}</p> : null}
      <div className="till-return">
        <Hold
          off={!ready || !!busy}
          go={() => {
            if (!minor || over) return;
            void run('back', async () => {
              const id = asked.get(of(minor)) ?? crypto.randomUUID();
              asked.set(of(minor), id);
              const state = await engine.giveBack({ id, sale: sale.id, minor });
              asked.delete(of(minor));
              await again();
              if (state === 'refused') throw new Error('This wasn’t given back. Nothing has moved.');
              shows(false);
            });
          }}
        >
          {busy ? say('Giving back…') : ready ? say('Hold to give back {amount}', { amount: show(minor) }) : say('Hold to give back')}
        </Hold>
      </div>
      <button type="button" className="till-back" disabled={!!busy} onClick={() => shows(false)}>
        {say('Keep it')}
      </button>
    </div>
  );
}
