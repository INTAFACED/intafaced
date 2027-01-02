/** The till for dollars with cashiers, a drawer and days: the same parts as the shop in rupiah, where somebody opened a shop. */
import { useEffect, useMemo, useSyncExternalStore, type JSX, type ReactNode } from 'react';
import { add, isZero } from '../../../base/dec.ts';
import { linkWith, scannedWith } from '../../../get-paid/whose.ts';
import type { TillPart } from '../../../plug/rooms/till.ts';
import { useSpeech } from '../../../speech/speech.ts';
import { useKnown } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import type { ScreenProps } from '../screen.ts';
import { InDollars } from '../shop/money.tsx';
import { isShopPage, ShopRoom } from '../shop/shop.tsx';
import { WORK } from '../shop/staff.tsx';
import { Leaves } from '../leaves.tsx';
import { Asks } from './asks.tsx';
import { TakenBack } from './sale.tsx';
import { Today, useEarlier, useToday } from './today.tsx';

type Pane = Parameters<typeof ShopRoom>[0]['pane'];
type Room = ScreenProps<TillPart> & { simple: (opens: boolean) => ReactNode; pane: Pane };
/** `simple`: the till as it is for whoever opened no shop. Their codes, a receipt and what they have keep their own pages. */
export function TillShop(props: Room): JSX.Element {
  const { engine, simple, at } = props,
    { shop, owner } = engine;
  // Whoever follows a cashier's link reads why they have to sign in.
  return shop && (at.startsWith(WORK) || (owner.read() && (at === '' || isShopPage(at)))) ? (
    <InDollars value>
      <Opened {...props} shop={shop} />
    </InDollars>
  ) : (
    <>{simple(false)}</>
  );
}
/**
 * The end of each link, which names the wallet that it pays, so that a buyer's page notices another one. It is the wallet that is open at the owner's, and at a
 * cashier's the one in the link that the owner gave them. Never what our own server says. An owner who is paid into another wallet than the open one: none.
 */
function useEnds({ engine: { sales }, at, plug }: Room): (staff: string | null) => string {
  const open = useSyncExternalStore(sales.wallet.watch, sales.wallet.read, sales.wallet.read),
    into = useKnown(sales.morning)?.paidInto?.wallet,
    ours = open && (!into || into.toLowerCase() === open.toLowerCase()) ? linkWith(open) : '',
    kept = useMemo(() => plug.kept?.<Readonly<Record<string, string>>>('till-pays', {}), [plug]),
    told = useKnown(kept) ?? {},
    staff = at.startsWith(WORK) ? at.slice(WORK.length) : '',
    came = scannedWith(staff);
  // The address of the page loses it, and a page that loads again in the middle of a shift still has to know.
  useEffect(() => {
    if (came && told[staff] !== came) kept?.set({ ...told, [staff]: came });
  });
  return (who) => (who === null ? ours : scannedWith(who) || told[who]) || '';
}
function Opened({ shop, ...props }: Room & { shop: NonNullable<TillPart['shop']> }): JSX.Element {
  const { engine, to } = props,
    { sales, owner } = engine,
    user = owner.read(),
    end = useEnds(props),
    earlier = useEarlier(engine);
  return (
    <>
      {/* They were told that it leaves by itself, and after a reload this is the page they stand on. */}
      {user ? <Leaves key={user} sales={sales} /> : null}
      <ShopRoom
        {...props}
        engine={shop}
        link={(code, staff) => sales.urlOf({ code }) + end(staff)}
        hands={end(null)}
        besides={earlier ? <Today day={earlier} to={to} /> : undefined}
        first={
          <>
            <TakenBack sales={sales} />
            <Asks plug={props.plug} />
            <NoSale engine={engine} to={to} />
          </>
        }
      />
    </>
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
