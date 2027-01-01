/** The till for dollars with cashiers, a drawer and days: the same parts as the shop in rupiah, where somebody opened a shop. */
import type { JSX, ReactNode } from 'react';
import { add, isZero } from '../../../base/dec.ts';
import type { TillPart } from '../../../plug/rooms/till.ts';
import { useSpeech } from '../../../speech/speech.ts';
import { cash } from '../../columns/kit.tsx';
import type { ScreenProps } from '../screen.ts';
import { InDollars } from '../shop/money.tsx';
import { isShopPage, ShopRoom } from '../shop/shop.tsx';
import { WORK } from '../shop/staff.tsx';
import { TakenBack } from './sale.tsx';
import { Today, useEarlier, useToday } from './today.tsx';

type Pane = Parameters<typeof ShopRoom>[0]['pane'];
/** `simple`: the till as it is for whoever opened no shop. Their codes, a receipt and what they have keep their own pages. */
export function TillShop({
  engine,
  simple,
  pane,
  ...rest
}: ScreenProps<TillPart> & { simple: (opens: boolean) => ReactNode; pane: Pane }): JSX.Element {
  const { shop, owner, sales } = engine,
    { at, to } = rest,
    earlier = useEarlier(engine);
  // Whoever follows a cashier's link reads why they have to sign in.
  return shop && (at.startsWith(WORK) || (owner.read() && (at === '' || isShopPage(at)))) ? (
    <InDollars value>
      <ShopRoom
        {...rest}
        engine={shop}
        pane={pane}
        simple={simple}
        link={(code) => sales.urlOf({ code })}
        besides={earlier ? <Today day={earlier} to={to} /> : undefined}
        first={
          <>
            <TakenBack sales={sales} />
            <NoSale engine={engine} to={to} />
          </>
        }
      />
    </InDollars>
  ) : (
    <>{simple(false)}</>
  );
}
/** Money that came to a code without paying for it. It is in no day of the shop, and the owner gives it back. */
function NoSale({ engine, to }: { engine: TillPart; to(at: string): void }): JSX.Element | null {
  const day = useToday(engine),
    { say, money } = useSpeech(),
    theirs = day?.strays.filter((one) => one.final && !isZero(one.left)) ?? [],
    first = theirs[0];
  return first ? (
    <p role="alert">
      {say('{amount} more came that isn’t a sale. Give it back.', { amount: money(cash(add('0', ...theirs.map((one) => one.left)))) })}{' '}
      <button type="button" className="till-edit" onClick={() => to('sale/' + first.code)}>
        {say('Give money back')}
      </button>
    </p>
  ) : null;
}
