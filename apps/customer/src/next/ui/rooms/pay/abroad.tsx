/** Paying at a shop's till in Singapore, Thailand, Malaysia, Brazil or India: the price in its money and in dollars, one hold, and what became of it. */
import { useCallback, useContext, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { saysOf, WAYS, type SpendState } from '@intafaced/money-contract/ways';
import type { AbroadPrice, AbroadShop } from '@intafaced/personal-pay-contract';
import { clockTime, dayDate } from '../../../../shared/time.ts';
import { nearest, usd } from '../../../base/cents.ts';
import { add, cmp, isZero, places, sub } from '../../../base/dec.ts';
import { money } from '../../../base/format.ts';
import { useFreeze } from '../../../base/frozen.ts';
import { NOT_YET } from '../../../base/known.ts';
import { known, useLive } from '../../../base/use-live.ts';
import type { Dec } from '../../../plug.ts';
import type { AbroadCode, AbroadPaid, AbroadPart, AbroadSaid, PayPart, ShopCode } from '../../../plug/rooms/pay.ts';
import type { Page } from '../../columns/trail.ts';
import { HouseIs, Sign, usePlug } from '../../columns/kit.tsx';
import { HALTED } from '../../../base/stopped.ts';
import { FROZEN } from '../../pay/words.ts';
import { Letter, ReceiptNo, Sum, afterSays, canUse, useAsked, useOne } from '../family.tsx';
import { LoanFor } from '../borrow/to-pay.tsx';
import { Code } from '../till/ticket.tsx';
import { Bring, useTopUp } from './bring.tsx';
import { localAmount } from './local-amount.ts';
import { PASSES } from './passes-in.ts';
import { ASKED, useAsking, WalletAsking, WalletCut } from '../../pay/wallet-asks.tsx';
import type { HoldOf } from './shop-pay.tsx';
import {
  BACK_TO_WALLET,
  bringFor,
  FromBoth,
  fromSays,
  limitNo,
  partsOf,
  RaiseLimit,
  savingsFirst,
  shortOf,
  shortSays,
  thenSays,
} from './pay-from.tsx';
import { Top } from './shop-top.tsx';
import { codeSays } from './state.ts';

export { localAmount };

const PAID_IN = new Set(Object.values(WAYS).flatMap(({ currency }) => currency?.code ?? []));
/** A shop's code of a country where shops can be paid from here. */
export const isPaidHere = (code: ShopCode | null | undefined): boolean => !!code && PAID_IN.has(code.currency);

/** One that is paid from the wallet itself, and not out of Spending as in Indonesia. */
export const isAbroad = (code: ShopCode | null | undefined): boolean => isPaidHere(code) && code?.currency !== 'IDR';

const AWAY = 'from-wallet-';
/** So long a payment that nobody knows yet may still be on its way to us. */
export const WAITS_MS = 60_000;
/** The number of a payment that went from the wallet, out of its place in this room. */
export const receiptOf = (id: string | undefined): string | null => (id?.startsWith(AWAY) ? id.slice(AWAY.length) : null);

const local = (currency: string, amount: string): string => `${currency} ${money(amount, { places: 2 })}`;
/** To the cent, and to the last millionth where there are any: what stands here is what leaves. */
const dollars = (of: string): string => usd(of, { places: Math.max(2, places(of)) });
/** Our part, to the nearest cent: what stands beside it is exact. Less than a cent is said as it is. */
const part = (of: string): string => (cmp(of, '0.01') < 0 ? dollars(of) : usd(nearest(of)));
/** What a code claims, where nobody has checked it. */
export function FromCode({ code, children }: { code: ShopCode | null; children: ReactNode }): JSX.Element {
  const said = code ? codeSays(code) : [];
  return (
    <div className="py-says-code">
      {said.length ? (
        <>
          <b>From the code · Not verified</b>
          <dl>
            {said.map(([name, is]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{is}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : null}
      <p className="rk-note">{children}</p>
    </div>
  );
}

interface Props {
  readonly engine: PayPart;
  readonly code: string;
  readonly to: (where: string) => void;
  readonly hold: HoldOf;
  readonly bring: (page: Page | null) => void;
  readonly back: () => void;
}
export function Abroad({ engine, code, to, hold, bring, back }: Props): JSX.Element {
  const { abroad, leftOpen } = engine,
    asked = useAsked(
      useCallback(() => abroad.shop(code), [abroad, code]),
      null,
    ),
    shop = asked.is,
    says = engine.scan(code);
  if (shop === undefined)
    return (
      <>
        <Top title="Pay a shop" press={back} words="Cancel" />
        {asked.lost === null ? (
          <p role="status">Reading the code…</p>
        ) : (
          <>
            <FromCode code={says}>This shop can’t be paid right now. Nothing was paid.</FromCode>
            <button type="button" className="press" onClick={() => void asked.again()}>
              Check again
            </button>
          </>
        )}
      </>
    );
  if (shop?.paid) return <AbroadReceipt abroad={abroad} id={shop.paid} done={back} />;
  if (shop === null || shop.taken || shop.closed)
    return (
      <>
        <Top title={shop?.name ?? 'This shop can’t be paid here'} press={back} words="Done" />
        {shop ? (
          <p role="status">
            {shop.closed
              ? 'The shop doesn’t take this code any more. Nothing left your wallet. Ask for a new one.'
              : 'This bill has already been paid. Nothing left your wallet.'}
          </p>
        ) : (
          <FromCode code={says}>Only simulated shops can be paid so far. Nothing left your wallet.</FromCode>
        )}
      </>
    );
  return <Ask abroad={abroad} leftOpen={leftOpen} shop={shop} code={code} to={to} hold={hold} bring={bring} back={back} />;
}

const Row = ({ name, children }: { name: string; children: ReactNode }): JSX.Element => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);
/** Of what the sum is made, where the shop adds something to its bill. */
const adds = ({ bill, charge, tip }: AbroadPrice, currency: string): string | null => {
  const more = [
    isZero(charge) ? null : `the shop adds ${local(currency, charge)}`,
    isZero(tip) ? null : `${local(currency, tip)} is your tip`,
  ];
  return more.some(Boolean) ? `${local(currency, bill)}, ${more.filter(Boolean).join(', and ')}.` : null;
};
function Ask({
  abroad,
  leftOpen,
  shop,
  code,
  to,
  hold,
  bring,
  back,
}: Omit<Props, 'engine'> & Pick<PayPart, 'abroad' | 'leftOpen'> & { shop: AbroadShop }): JSX.Element {
  const { currency } = shop,
    [typed, type] = useState(''),
    [more, tip] = useState(''),
    // One number for this scan. A second press, or one after a lost answer, is the same payment again.
    [id, renew] = useState(() => crypto.randomUUID()),
    { busy, bad, run, hush } = useOne(),
    { leave } = useContext(HouseIs),
    plug = usePlug(),
    frozen = useFreeze(plug),
    asks = useAsking(),
    began = useRef(false),
    wallet = useLive(plug.pay?.now ?? NOT_YET),
    now = known(wallet) ?? undefined,
    amount = shop.amount === null ? localAmount(typed, currency) : undefined,
    noTip = /^0*$/.test(more.trim()),
    extra = noTip ? undefined : localAmount(more, currency),
    isWhole = amount !== null && extra !== null,
    asked = useAsked(
      useCallback(async () => {
        if (!isWhole) return null;
        const said: AbroadSaid = { code, ...(amount ? { amount } : {}), ...(extra ? { tip: extra } : {}) };
        return { said, price: await abroad.price(said) };
      }, [abroad, code, amount, extra, isWhole]),
      isWhole ? 10_000 : null,
    ),
    is = asked.lost === null ? (asked.is ?? null) : null,
    price = is?.price ?? null,
    // This leaves the wallet itself, so what earns in savings isn't counted.
    has = now ? (now.most === null || now.saved === null ? null : sub(now.most, now.saved ?? '0')) : undefined,
    // The wallet first, and savings for the rest, where they can pay it in the same step.
    both = price ? partsOf(now ?? undefined, price.amount) : null,
    lacks = price ? shortOf(now, price.amount) : null,
    most = WAYS[wayIn(currency)].most,
    over = !!price && cmp(price.amount, most) > 0,
    limit = price && limitNo(now, price.amount),
    stops = frozen ? FROZEN : now?.halted ? HALTED : now?.stopped ? 'You stopped payments, so nothing goes out.' : (now?.cant ?? null),
    // Said with both ways on, where the button that pays would stand.
    cut = now?.shut && stops === now.cant ? stops : null,
    ready = !!price && !busy && frozen === false && !stops && !over && !limit && has !== undefined && has !== null && !lacks,
    brings = bringFor(now, lacks),
    isShort = !!lacks && !stops && !over && !limit,
    // Trading goes before a loan, so that one is offered only where Trading hasn't enough either.
    { less } = useTopUp(isShort ? brings : null, wallet.is === 'known' ? wallet.at : null, 'wallet', (arrived) => {
      // The transfer's page lies over this one on the phone. Once the money is here, the payment is next.
      if (began.current && arrived) bring(null);
      began.current = false;
    }),
    goBring = (page: Page | null): void => {
      began.current = true;
      bring(page);
    };
  const pay = (): void =>
    void run('pay', async () => {
      if (!ready || !is) return;
      // Written down first: the page can go at any moment from here on.
      leftOpen.pressed(AWAY + id);
      try {
        await abroad.pay(id, { ...is.said, shop: shop.name, savings: both?.savings }, is.price);
      } catch (error) {
        // Only a clear no leaves the shop open here, and the next press is a new payment. After anything else the payment itself is looked up.
        if (error instanceof Error && error.name === 'AbroadNo') {
          leftOpen.told(AWAY + id);
          renew(crypto.randomUUID());
          void asked.again();
          throw error;
        }
      }
      to(`shop/${AWAY}${id}`);
    });
  return (
    <>
      <Top title={shop.name} city={shop.city} press={back} words="Cancel" />
      {shop.amount !== null ? (
        <Sum>{local(currency, price?.total ?? shop.amount)}</Sum>
      ) : (
        <Much className="py-much" name={`Amount in ${currency}`} currency={currency} off={!!busy} value={typed} write={type} hush={hush} />
      )}
      {price && adds(price, currency) ? <p className="rk-note">{adds(price, currency)}</p> : null}
      {shop.asksTip ? (
        <Much className="py-tip" name={`Tip in ${currency}`} currency={currency} off={!!busy} value={more} write={tip} hush={hush}>
          Tip, if you like
        </Much>
      ) : null}
      {(typed && amount === null) || extra === null ? <p className="rk-note">Enter an amount with at most two decimals.</p> : null}
      {isWhole ? (
        <dl className="py-sums">
          <Row name="You pay">
            <b>{price ? dollars(price.amount) : '…'}</b>
          </Row>
          <Row name="Rate">{price ? `$1 = ${currency} ${money(price.perDollar, { places: 4 })}` : '…'}</Row>
          <Row name="Our part">{price ? (isZero(price.ours) ? 'None' : `${part(price.ours)} of it, at most 2%`) : '…'}</Row>
          {both ? (
            <FromBoth of={both} />
          ) : (
            <Row name={fromSays(now)}>{price && !lacks ? afterSays(has, price.amount).words : canUse(has)}</Row>
          )}
        </dl>
      ) : null}
      {both && thenSays(now ?? undefined, both) ? <p className="rk-note">{thenSays(now ?? undefined, both)}</p> : null}
      {both ? <p className="rk-note">{BACK_TO_WALLET}</p> : null}
      {asked.lost !== null ? <p className="rk-warn">The price can’t be read right now. Nothing was paid.</p> : null}
      {stops && stops !== cut ? <p className="rk-warn">{stops}</p> : null}
      {over ? <p className="rk-warn">One payment to a shop can be {dollars(most)} at most.</p> : null}
      {limit && !stops ? <p className="rk-warn">{limit}</p> : null}
      {price && !stops && !over ? <RaiseLimit costs={price.amount} /> : null}
      {bad ? (
        <p className="rk-warn" role="alert">
          {bad}
        </p>
      ) : null}
      {isShort && now ? (
        <>
          <p className="rk-warn" role="status">
            {shortSays(now, lacks)}
          </p>
          {less && !savingsFirst(now) ? (
            <LoanFor lacks={less}>
              <Bring goes={goBring} needs={brings ?? lacks} />
            </LoanFor>
          ) : (
            <Bring goes={goBring} needs={brings ?? lacks} />
          )}
          <button type="button" className="press quiet" onClick={() => leave?.({ room: 'money', part: 'add' })}>
            Add money
          </button>
        </>
      ) : cut ? (
        <WalletCut words={cut} />
      ) : (
        <>
          <WalletAsking />
          {hold({
            off: !ready,
            go: pay,
            words: busy ? (asks ? ASKED : 'Paying…') : price ? `Hold to pay ${dollars(price.amount)}` : 'Hold to pay',
          })}
        </>
      )}
    </>
  );
}
const wayIn = (currency: string) =>
  (Object.keys(WAYS) as (keyof typeof WAYS)[]).find((id) => WAYS[id].currency?.code === currency) ?? 'shop';
function Much({
  className,
  name,
  currency,
  off,
  value,
  write,
  hush,
  children,
}: {
  className: string;
  name: string;
  currency: string;
  off: boolean;
  value: string;
  write(text: string): void;
  hush(): void;
  children?: ReactNode;
}): JSX.Element {
  return (
    <label className={className}>
      {children ? <span>{children}</span> : null}
      <span>{currency}</span>
      <input
        aria-label={name}
        inputMode="decimal"
        placeholder="0"
        autoComplete="off"
        maxLength={16}
        disabled={off}
        value={value}
        onChange={(e) => {
          hush();
          write(e.target.value);
        }}
      />
    </label>
  );
}

export const STATE: Readonly<Record<SpendState, string>> = {
  to_sign: 'Not paid yet',
  sending: 'Paying',
  held: 'Paying',
  paid: 'Paid',
  returned: 'Money back',
  missed: 'Not paid',
  unclear: 'Checking',
};
/** The same of one payment. Dollars that went straight to the partner can have an end before they are back. */
export const stateOf = ({ state, straight }: Pick<AbroadPaid, 'state' | 'straight'>): string =>
  straight && straight.dollars !== 'there' ? (straight.dollars === 'kept' ? 'Not paid' : 'On its way back') : STATE[state];
/** What came back of a paid one. */
export const cameBack = ({ amount, refunded, backs }: AbroadPaid): { readonly of: Dec; readonly all: boolean } => {
  const of = add(refunded, ...(backs ?? []).map((one) => one.amount));
  return { of, all: cmp(of, amount) >= 0 };
};
const isOver = (state: SpendState): boolean => state === 'paid' || state === 'returned' || state === 'missed';
/** What became of it. While nobody knows, it says so and offers no second payment. */
export function AbroadReceipt({
  abroad,
  id,
  since,
  told,
  done,
}: {
  abroad: AbroadPart;
  id: string;
  /** When it was pressed, where the page went before an answer came. */ since?: number | undefined;
  /** Its end stands there to be read. */ told?: () => void;
  done(): void;
}): JSX.Element {
  const [every, set] = useState<number | null>(1_500),
    asked = useAsked(
      useCallback(async () => {
        const now = await abroad.look(id);
        // It may not have reached us yet, so nobody says that nothing was paid.
        if (!now && since !== undefined && Date.now() - since <= WAITS_MS) {
          set(1_500);
          return undefined;
        }
        // A shop at our own till can give back long after the payment itself is final.
        set(now && !isOver(now.state) ? 1_500 : now?.final && (now.backs === undefined || cameBack(now).all) ? null : 10_000);
        return now;
      }, [abroad, id, since]),
      every,
    ),
    one = asked.is,
    isEnd = one === null || (!!one && isOver(one.state));
  useEffect(() => {
    if (isEnd) told?.();
  }, [isEnd, told]);
  if (!one)
    return (
      <>
        <Top title="Pay a shop" press={done} words="Done" />
        <p role="status">{one === null ? 'This payment isn’t here. Nothing was paid.' : 'Checking this payment. Don’t pay again.'}</p>
      </>
    );
  const { way } = one,
    isTill = way === 'card' || way === 'till',
    isPaid = one.state === 'paid',
    isBack = isPaid && cameBack(one).all;
  return (
    <>
      <Top title={one.shop} press={done} words="Done" />
      <Sum>{isTill ? dollars(one.amount) : one.total}</Sum>
      {isTill && one.total !== one.shop ? <p className="rk-note">{one.total}</p> : null}
      <p className="py-state" role="status">
        {isPaid && !isBack ? (
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d="M3.400 8.400l3 3 6.200-6.800" />
          </svg>
        ) : null}
        {isBack ? 'Refunded' : STATE[one.state]}
        {isPaid && !isBack ? <span>{`${dayDate(one.at)}, ${clockTime(one.at)}`}</span> : null}
      </p>
      <p className="rk-note">
        {isPaid && one.sharedBy
          ? `Paid with @${one.sharedBy}’s card. Nothing left your wallet.`
          : isPaid
            ? `${dollars(one.amount)} left your wallet${one.ours && !isZero(one.ours) ? `, ${part(one.ours)} of it for us` : ''}.${
                isZero(one.refunded) ? '' : ` ${dollars(one.refunded)} came back.`
              }`
            : // One from the wallet at our till is only known once it is paid.
              `${way === 'till' ? STATE[one.state] : saysOf(way, one.state, one.shop)}${one.state === 'returned' ? ` It is ${dollars(one.amount)}.` : ''}`}
      </p>
      {isPaid
        ? one.backs?.map(({ amount, at }, i) => (
            <p key={i} className="rk-note">{`${dollars(amount)} came back ${dayDate(at)}, ${clockTime(at)}.`}</p>
          ))
        : null}
      {isPaid && one.backs === null ? <p className="rk-note">Refunds couldn’t be read. Activity may have them.</p> : null}
      {isPaid && one.savings ? <p className="rk-note">{`${dollars(one.savings)} of it came from savings.`}</p> : null}
      {asked.lost !== null && !isOver(one.state) ? <p className="rk-note">No response right now. Don’t pay this again.</p> : null}
      <ReceiptNo of={id} />
    </>
  );
}

/** The receipt of a rupiah shop and of an invoice is the one the bank keeps, under the same number. A pass is its own. */
export const placeOf = ({ id, way }: { id: string; way: string }): string =>
  way === 'pass' ? `${PASSES}${id}` : way === 'bill' ? `invoice/${id}` : `shop/${way === 'shop' ? '' : AWAY}${id}`;
/** Where a receipt is found again. Nothing while there is none, or nobody can say. */
export function AbroadLately({ abroad, to }: { abroad: AbroadPart; to: (where: string) => void }): JSX.Element | null {
  const list = useAsked(
    useCallback(() => abroad.lately(), [abroad]),
    10_000,
  ).is?.paid.filter((one) => one.way !== 'bill' && one.way !== 'card' && one.way !== 'till');
  return list?.length ? (
    <section className="py-tries">
      <h3>Paid lately</h3>
      {list.slice(0, FEW).map((one) => (
        <button key={one.id} type="button" className="py-hit" onClick={() => to(placeOf(one))}>
          <Letter of={one.shop} />
          <span>
            <b>{`${one.shop} · ${one.total}`}</b>
            <small>{one.state === 'paid' ? `${dayDate(one.at)}, ${clockTime(one.at)}` : stateOf(one)}</small>
          </span>
          <Sign of="go" />
        </button>
      ))}
    </section>
  ) : null;
}
/** Codes to try it with, a few at first. */
const FEW = 5;
export function AbroadTries({ codes, read }: { codes: readonly AbroadCode[]; read(code: string): void }): JSX.Element {
  const [shown, show] = useState<string | null>(null),
    [all, open] = useState(false),
    // One for each country first.
    firsts = codes.filter((one, i) => codes.findIndex((x) => x.country === one.country) === i),
    list = all ? [...firsts, ...codes.filter((one) => !firsts.includes(one))] : firsts.slice(0, FEW);
  return (
    <section className="py-tries">
      <h3>In other countries</h3>
      {list.map((one) => (
        <div key={one.code}>
          <button type="button" className="py-hit" onClick={() => read(one.code)}>
            <Letter of={one.name} />
            <span>
              <b>{one.amount ? `${one.name} · ${local(one.currency, one.amount)}` : one.name}</b>
              <small>{`${one.country} · ${one.about}`}</small>
            </span>
            <Sign of="go" />
          </button>
          <button
            type="button"
            className="m-copy"
            aria-expanded={shown === one.code}
            onClick={() => show(shown === one.code ? null : one.code)}
          >
            {shown === one.code ? 'Hide code' : 'Show code to scan'}
          </button>
          {shown === one.code ? <Code url={one.code} words="On your phone, open Pay and press Scan." copy="Copy code" /> : null}
        </div>
      ))}
      {list.length < codes.length ? (
        <button type="button" className="m-copy" onClick={() => open(true)}>
          Show all {codes.length}
        </button>
      ) : null}
    </section>
  );
}
