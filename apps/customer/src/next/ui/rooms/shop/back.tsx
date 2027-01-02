/** Giving rupiah of one sale back, all or a part. The customer gets what they paid with, and the shop reads nothing of that. */
import { useEffect, useState, type JSX } from 'react';
import { clockTime } from '../../../../shared/time.ts';
import { add, sub } from '../../../base/dec.ts';
import type { ShopPart, ShopSale } from '../../../plug/rooms/shop.ts';
import { Hold } from '../../glass/hold.tsx';
import { isLateBack, useOne } from '../family.tsx';
import { MoneyIn, Typed, useShopMoney } from './money.tsx';
import { named, Who, WHO } from './who.tsx';

/** What can still go back. What nobody has answered for yet counts as gone. */
export const leftOf = ({ minor, refunds }: Pick<ShopSale, 'minor' | 'refunds'>): string =>
  sub(minor, add('0', ...refunds.filter((one) => one.state !== 'refused').map((one) => one.minor)));

/** What is over, for whoever wants more back than can go, or more than this manager may give. Null: it fits. */
export function Over({ minor, sale }: { minor: string | null; sale: ShopSale }): JSX.Element | null {
  const { say, show } = useShopMoney(),
    left = leftOf(sale),
    { upTo } = sale;
  if (!minor) return null;
  if (BigInt(minor) > BigInt(left))
    return <p role="alert">{say('Only {amount} of this sale can still go back.', { amount: show(left) })}</p>;
  return upTo && BigInt(minor) > BigInt(upTo) ? (
    <p role="alert">{say('You can give back up to {amount} of this sale now. Ask the owner for more.', { amount: show(upTo) })}</p>
  ) : null;
}
/** The most that whoever reads it can give back themselves. */
export const mostOf = (sale: ShopSale): string => {
  const left = leftOf(sale);
  return sale.upTo && BigInt(sale.upTo) < BigInt(left) ? sale.upTo : left;
};

/** Who gave it back, and who had asked for it. */
export function GaveIt({ by, asked }: { by: string | null; asked: string | null }): JSX.Element {
  const { say } = useShopMoney();
  return (
    <>
      <span>{by === null ? say('Owner') : <Who name={by} />}</span>
      {asked === null ? null : (
        <>
          {' · '}
          <span>{named(say('asked by {who}', { who: WHO }), [asked])}</span>
        </>
      )}
    </>
  );
}
/** What has gone back of a sale, by whom, and what is on its way. In dollars the guest reads the same of each, on the page where they paid. */
export function WentBack({ sale }: { sale: ShopSale }): JSX.Element | null {
  const some = sale.refunds.filter((one) => one.state !== 'refused'),
    { say, show, usd } = useShopMoney(),
    { backAgreed } = sale;
  return some.length || backAgreed ? (
    <>
      {backAgreed ? (
        <p role="status">
          {say(
            sale.arrivedMs
              ? '{amount} goes back to the guest. It’s sent from the owner’s app, which has to be open. The guest has it seconds later.'
              : '{amount} goes back to the guest. It leaves in a few minutes, once the payment is confirmed. Until then the owner can still cancel it.',
            { amount: show(backAgreed) },
          )}
        </p>
      ) : null}
      {some.map((one) => (
        <p key={one.id} role="status">
          {one.state === 'done'
            ? say('{amount} given back', { amount: show(one.minor) }) + (one.atMs ? ' · ' + clockTime(Number(one.atMs)) : '')
            : say(
                // In dollars the shop hears of it from the network, and then the guest's wallet has it.
                usd && !sale.cash
                  ? '{amount} is in the guest’s wallet. For a few more minutes the network could still undo it.'
                  : !one.onWayMs
                    ? 'Giving back {amount}. No response yet, so don’t give it back another way.'
                    : isLateBack(one.onWayMs)
                      ? '{amount} is on its way to the guest and takes longer than usual. It arrives by itself, so don’t give it back another way.'
                      : '{amount} is on its way to the guest. Usually there within a minute.',
                { amount: show(one.minor) },
              )}
          {one.state === 'done' && (one.by || one.asked) ? (
            <>
              {' · '}
              <GaveIt by={one.by ?? null} asked={one.asked ?? null} />
            </>
          ) : null}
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

export function GiveBack({
  engine,
  sale,
  again,
  asked: wants,
}: {
  engine: ShopPart;
  sale: ShopSale;
  again(): Promise<unknown>;
  /** What a cashier asked for. The form begins with it, so that nobody gives the whole sale back instead. */ asked?: string;
}): JSX.Element | null {
  const m = useShopMoney(),
    { say, heard, show } = m,
    left = mostOf(sale),
    first = wants && BigInt(wants) <= BigInt(left) ? wants : left,
    [open, shows] = useState(false),
    [typed, type] = useState(() => m.typed(first)),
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
          type(m.typed(first));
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
      <Over minor={minor} sale={sale} />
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
