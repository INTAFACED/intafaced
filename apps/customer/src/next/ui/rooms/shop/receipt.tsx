/** The receipt that a guest takes along: the phone sends it in whatever they write in, and where a browser can't, it is copied. It names no customer and no note of the shop. */
import { useState, type JSX } from 'react';
import { clockTime, dayDate } from '../../../../shared/time.ts';
import { add, sub } from '../../../base/dec.ts';
import type { Shop, ShopSale } from '../../../plug/rooms/shop.ts';
import { useShopMoney, type ShopMoney } from './money.tsx';

/** Only what came or was taken in cash, and is in the book or safely on its way there. */
export const hasReceipt = ({ arrivedMs, cash }: ShopSale): boolean => arrivedMs !== null && !cash?.why;
export function receiptText(shop: Shop, sale: ShopSale, { say, show, date }: Pick<ShopMoney, 'say' | 'show' | 'date'>): string {
  const { minor, cash, receipt, by, refunds } = sale,
    at = Number(sale.arrivedMs ?? sale.madeMs),
    back = add('0', ...refunds.filter((one) => one.state === 'done').map((one) => one.minor));
  return [
    say('RECEIPT FOR PAYMENT'),
    [shop.name, shop.city].filter(Boolean).join(', '),
    `${date(dayDate(at), at)}, ${clockTime(at)}`,
    by === null ? null : say('Cashier: {name}', { name: by }),
    '',
    say('Total: {amount}', { amount: show(minor) }),
    ...(cash
      ? [say('Cash received: {amount}', { amount: show(cash.given) }), say('Change: {amount}', { amount: show(sub(cash.given, minor)) })]
      : [say('Paid with QRIS')]),
    back === '0' ? null : say('Given back: {amount}', { amount: show(back) }),
    receipt ? say('Receipt number: {number}', { number: receipt }) : null,
    '',
    say('Simulated money. Not a real payment.'),
  ]
    .filter((line) => line !== null)
    .join('\n');
}
export function ShareReceipt({ shop, sale }: { shop: Shop; sale: ShopSale }): JSX.Element {
  const m = useShopMoney(),
    [said, tell] = useState<'copied' | 'not' | null>(null),
    share = async (): Promise<void> => {
      tell(null);
      const text = receiptText(shop, sale, m);
      try {
        if (typeof navigator.share === 'function') return await navigator.share({ text });
      } catch (error) {
        // They closed the phone's own sheet.
        if (error instanceof Error && error.name === 'AbortError') return;
      }
      try {
        await navigator.clipboard.writeText(text);
        tell('copied');
      } catch {
        tell('not');
      }
    };
  return (
    <>
      <button type="button" className="till-back" onClick={() => void share()}>
        {m.say('Share receipt')}
      </button>
      {said ? (
        <p role="status">{m.say(said === 'copied' ? 'Receipt copied. Paste it into a message.' : 'The receipt couldn’t be shared.')}</p>
      ) : null}
    </>
  );
}
