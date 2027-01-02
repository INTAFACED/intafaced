/** A shop's till, in rupiah or in dollars: one price, one code that is paid once, cash beside it, and what came in. It reads of no other money anywhere. */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ComponentType, type JSX, type ReactNode } from 'react';
import { takenIn } from '@intafaced/money-contract/ways';
import { clockTime, dayDate, dayIn } from '../../../../shared/time.ts';
import { add, sub } from '../../../base/dec.ts';
import { BACK_THERE_IN_LIST, MAY_BE_UNDONE, REFUSED, THERE_IN_LIST } from '../../../get-paid/words.ts';
import type { RefundAsk, Shop, ShopDay, ShopPart, ShopSale } from '../../../plug/rooms/shop.ts';
import { SpeechSwitch } from '../../../speech/switch.tsx';
import { useKnown, useSomeRead } from '../../columns/kit.tsx';
import { fromMinor, ReceiptNo, Sum, toMinor, useAsked, useOne } from '../family.tsx';
import { isTooMuch, MoneyIn, TooMuch, Typed, useShopMoney, type ShopMoney } from './money.tsx';
import type { ScreenProps } from '../screen.ts';
import { Chips, onceEach } from '../till/again.tsx';
import { HeldOut } from '../till/tap.tsx';
import { Code } from '../till/ticket.tsx';
import { GiveBack, leftOf, WentBack } from './back.tsx';
import { Asked, AskOwner } from './ask.tsx';
import { useShopTill } from './arrivals.ts';
import { useBefore } from './before.ts';
import { BookPage, Held } from './book.tsx';
import { GuestsPage } from './guests.tsx';
import { partsOf, splitAt, splitIn, SplitBill } from './split.tsx';
import { CashReceipt, cashTill, EndShift, TakeCash, withKept, type CashTill } from './cash.tsx';
import { hasReceipt, ShareReceipt } from './receipt.tsx';
import { Begin, Cashiers, WORK } from './staff.tsx';
import { Who } from './who.tsx';
import { TestMoney } from '../test-money.tsx';
import '../till/till.css';

type Box = ComponentType<{ className?: string; label?: string; children: ReactNode }>;
type Props = ScreenProps<ShopPart> & {
  /** The laptop and the phone each have their own. */ readonly pane: Box;
  /** What stands on the first page for somebody who has no shop and works in none. `opens`: here they could open one. Missing: they are asked to. */
  readonly simple?: (opens: boolean) => ReactNode;
  /** Where whoever pays opens a code. Missing: the code is no link, and is scanned as it stands. */ readonly link?: (
    code: string,
    /** The cashier who shows it. Null: the owner. */ staff: string | null,
  ) => string;
  /** What a cashier's own link says behind its #. */ readonly hands?: string;
  /** What the owner alone has to see first, over every page of the shop. */ readonly first?: ReactNode;
  /** What they sold and the shop's book doesn't have, beside the till and the book. Theirs alone too. */ readonly besides?: ReactNode;
};
export function ShopRoom({ engine, at, to, door, pane, plug, simple, first, besides, link, hands }: Props): JSX.Element {
  const { owner } = engine,
    user = useSyncExternalStore(owner.watch, owner.read, owner.read),
    { say, usd } = useShopMoney(),
    Pane = pane;
  return user ? (
    <Mine
      key={user}
      plug={plug}
      engine={engine}
      at={at}
      to={to}
      pane={pane}
      simple={simple}
      first={first}
      besides={besides}
      link={link}
      hands={hands}
    />
  ) : (
    <Pane className="till-box" label={say('Your shop')}>
      <div className="till">
        <SpeechSwitch has={usd ? 'es' : 'id'} />
        <h2>{say('Your shop')}</h2>
        <p>
          {at.startsWith(WORK)
            ? say('You work here with an INTAFACED account of your own. Sign in or create one, then type your PIN.')
            : usd
              ? say('Your buyer scans one code. The dollars (USDC) land in your wallet.')
              : say('Customers scan one QRIS code. You get rupiah.')}
        </p>
        <button type="button" className="press" onClick={door}>
          {say('Sign in')}
        </button>
      </div>
    </Pane>
  );
}
type Inside = Pick<Props, 'engine' | 'at' | 'to'>;
const EDIT = 'name',
  STAFF = 'cashiers',
  BOOK = 'book',
  GUESTS = 'guests',
  OWNERS = [EDIT, STAFF, BOOK, GUESTS],
  MANAGERS = [STAFF, BOOK];
/** The addresses of a shop's own pages. Opened in the till for dollars, they lead into the shop there. */
export const isShopPage = (at: string): boolean =>
  OWNERS.includes(at) || at.startsWith(WORK) || splitIn(at) !== null || /^[0-9a-f-]{36}$/.test(at);
function Mine({
  engine,
  at,
  to,
  pane: Pane,
  plug,
  simple,
  first,
  besides,
  link: linkOf,
  hands,
}: Inside & Pick<Props, 'pane' | 'plug' | 'simple' | 'first' | 'besides' | 'link' | 'hands'>): JSX.Element {
  const { say, usd } = useShopMoney(),
    opened = at.startsWith(WORK) ? at.slice(WORK.length) : null,
    split = splitIn(at),
    splits = split !== null,
    id = OWNERS.includes(at) || split || opened !== null ? '' : at,
    // A shift that ran out leaves somebody at a till that isn't theirs any more, and no form of their own belongs there.
    [worked, work] = useState(false),
    [waits, wait] = useState(true),
    // Somebody has said yes: whoever stands at the counter hears of it as soon as it is there.
    [pays, pay] = useState(false),
    // Whoever works at a till for dollars may have a shop in rupiah of their own.
    before = useBefore(plug, usd),
    known = useKnown(before) ?? '',
    // Not part of the question: a till without a connection keeps what it has read on each of its pages, so that the change is there to give.
    here = useRef({ id, splits, at }),
    asked = useAsked(
      useCallback(async () => {
        const { at, id, splits } = here.current,
          day = await engine.day();
        if (day?.me) work(true);
        // A shift that ended says so until they choose, and nobody takes the shop's money into a wallet of their own by mistake.
        if (day?.me || day?.shop) before?.set(day.me ? 'works' : 'own');
        const one = day?.sales.find((each) => each.id === id);
        // Whoever waits for the owner's answer, for a payment or for a refund to arrive, hears of it at once.
        wait(
          splits ||
            (!!id && ((!one?.arrivedMs && !one?.closed) || !!one?.backAgreed || !!day?.asks?.some((ask) => ask.sale === id && !ask.no))),
        );
        pay(!!day?.sales.some((each) => each.paying && !each.arrivedMs && !each.closed && (splits || each.id === id)));
        return { day, at };
      }, [engine, before]),
      waits && (id || splits) ? (pays ? 500 : 2_000) : 10_000,
    ),
    kept = useSomeRead(engine.kept),
    got = asked.is,
    day = got?.day ? withKept(got.day, kept) : got?.day,
    // What was sold or paid a moment ago is missing in what was read on the page before.
    unread = !!got && got.at !== at && (id ? !day?.sales.some((one) => one.id === id) : splits && asked.lost === null),
    cash = day ? cashTill(engine, day, asked.again) : null,
    // Whose shift runs on this phone is back at the till with their link, without the PIN.
    link = opened !== null && opened === day?.link ? null : opened,
    // Whoever types an address that isn't theirs stays at the till.
    settles = (!day?.me ? OWNERS : day.manages ? MANAGERS : []).includes(at),
    sure = asked.lost === null && !!day?.checked,
    selling = !!day?.shop && link === null && !settles && !(worked && !day.me),
    sound = useShopTill(plug, engine, day, selling, asked.lost !== null),
    named = async (): Promise<void> => {
      await asked.again();
      to('');
    };
  here.current = { id, splits, at };
  const { again } = asked,
    moved = !!got && got.at !== at;
  useEffect(() => {
    if (moved) void again();
  }, [moved, at, again]);
  // Most who sell have no shop, and don't wait for an answer about one.
  if (simple && !worked && !day?.shop && known !== 'works' && (day === null ? link === null : at === '' && (day || known === '')))
    return <>{simple(!!day)}</>;
  return (
    <>
      <Pane className="till-box" label={say('Your shop')}>
        <div className="till" onSubmitCapture={sound.unlock}>
          <SpeechSwitch has={usd ? 'es' : 'id'} />
          {day?.shop && !day.me ? first : null}
          {day === null ? (
            <p role="status">
              {usd ? say('Can’t read your shop right now. Keep this page open.') : say('Rupiah can’t be taken here yet.')}
            </p>
          ) : day === undefined || unread ? (
            <p role="status">{say(asked.lost === null ? 'Opening your shop…' : 'Can’t read your shop right now. Keep this page open.')}</p>
          ) : link !== null ? (
            <Begin engine={engine} staff={link} done={named} />
          ) : (worked || (known === 'works' && at === '')) && !day.me ? (
            <>
              <h2>{say('Your shift has ended')}</h2>
              <p>{say('Open your link again to go on. If it no longer works, ask the owner.')}</p>
              {kept.some((one) => one.staff && !one.doneMs) ? (
                <p role="alert">{say('Cash you took isn’t in the shop’s book yet. It goes in after your PIN.')}</p>
              ) : null}
              {simple ? (
                <button
                  type="button"
                  className="till-back"
                  onClick={() => {
                    before?.set('');
                    work(false);
                    to('');
                  }}
                >
                  {say('Take a payment of your own')}
                </button>
              ) : null}
            </>
          ) : id ? (
            <Sale
              key={id}
              sale={day.sales.find((one) => one.id === id)}
              sales={day.sales}
              shop={day.shop}
              sure={sure}
              to={to}
              engine={day.me ? null : engine}
              manages={!!day.manages}
              ask={day.asks?.find((one) => one.sale === id)}
              again={asked.again}
              link={linkOf && ((code) => linkOf(code, day.me ? (day.link ?? '') : null))}
              cash={cash}
              kept={engine}
              cancel={async () => {
                const { paid } = await engine.cancel(id);
                await asked.again();
                return paid;
              }}
            />
          ) : split && day.shop ? (
            <SplitBill key={split.id} sell={sound.sell} split={split} sales={day.sales} sure={sure} to={to} cash={cash} />
          ) : !day.shop || (at === EDIT && settles) ? (
            <Name key={day.shop?.number} engine={engine} shop={day.shop} done={named} />
          ) : at === BOOK && settles ? (
            <BookPage owns={!day.me} engine={engine} shop={day.shop.name} sales={day.sales} back={() => to('')} />
          ) : at === GUESTS && settles && !usd ? (
            <GuestsPage engine={engine} back={() => to('')} />
          ) : at === STAFF && settles ? (
            <Cashiers
              engine={engine}
              hands={hands}
              staff={day.staff}
              limits={day.limits}
              manages={!!day.me}
              again={asked.again}
              back={() => to('')}
            />
          ) : (
            <Form
              sell={sound.sell}
              shop={day.shop}
              sales={day.sales}
              me={day.me}
              manages={!!day.manages}
              to={to}
              cash={cash}
              waiting={day.sales.some((one) => one.cash?.waits || one.cash?.why)}
              leave={async () => {
                await engine.leave();
                await asked.again();
              }}
            />
          )}
          {selling ? sound.controls : null}
        </div>
      </Pane>
      {day && (day.sales.some(isToday) || (day.held && day.held !== '0')) && !settles && link === null ? (
        <Pane className="till-box">
          <Today day={day} sure={sure} to={to} />
        </Pane>
      ) : null}
      {besides && day?.shop && !day.me && (at === '' || at === BOOK) ? <Pane className="till-box">{besides}</Pane> : null}
    </>
  );
}

/** As a shop code carries it: "Café" is "Cafe" there. Null: a letter that no such code has. */
export function asCode(typed: string): string | null {
  const text = typed.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[‘’]/g, "'").trim().replace(/\s+/g, ' ');
  return /^[\x20-\x7e]*$/.test(text) ? text : null;
}
/** The two lines every shop code has of its shop. National rules say how long they may be. */
function Name({ engine, shop, done }: { engine: ShopPart; shop: Shop | null; done(): Promise<void> }): JSX.Element {
  const [name, call] = useState(shop?.name ?? ''),
    [city, move] = useState(shop?.city ?? ''),
    { busy, bad, run, hush } = useOne(),
    { say, heard, usd } = useShopMoney(),
    // Only a QRIS code is so strict about letters, and only it names the town.
    as = usd ? { name: name.trim(), city: '' } : { name: asCode(name), city: asCode(city) },
    shown = as.name && (usd || as.city) ? { name: as.name, city: as.city ?? '' } : null,
    off = !shown || !!busy;
  return (
    <>
      <header>
        <h2>{shop ? shop.name : say('Open your shop')}</h2>
        {usd ? (
          shop ? null : (
            <p>
              {say('Cashiers with a PIN, cash beside the codes, split bills and a day that closes. The dollars still land in your wallet.')}
            </p>
          )
        ) : (
          <p>
            {shop
              ? say('National shop number {number}', { number: shop.number })
              : say('Customers scan one QRIS code. You get rupiah, without a fee.')}
          </p>
        )}
      </header>
      <form
        className="till-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (shown)
            void run('open', async () => {
              await engine.open(shown);
              await done();
            });
        }}
      >
        <label>
          {say('Shop name')}
          <input
            maxLength={usd ? 64 : 25}
            placeholder={usd ? say('Corner Café') : 'Kopi Satu'}
            autoComplete="organization"
            autoFocus={matchMedia('(pointer: fine)').matches}
            disabled={!!busy}
            value={name}
            onChange={(e) => {
              hush();
              call(e.target.value);
            }}
          />
        </label>
        {usd ? null : (
          <label>
            {say('Town')}
            <input
              maxLength={15}
              placeholder="Ubud"
              autoComplete="address-level2"
              disabled={!!busy}
              value={city}
              onChange={(e) => {
                hush();
                move(e.target.value);
              }}
            />
          </label>
        )}
        {as.name === null || as.city === null ? (
          <p role="alert">{say('A QRIS code takes plain letters, numbers and signs.')}</p>
        ) : shown ? (
          <p>{say('Customers read “{name}” before they pay.', { name: usd ? shown.name : `${shown.name}, ${shown.city}` })}</p>
        ) : null}
        {bad ? <p role="alert">{heard(bad)}</p> : null}
        <button className="press" disabled={off}>
          {say(busy ? 'Saving…' : shop ? 'Save' : 'Open the shop')}
        </button>
      </form>
      {shop || usd ? (
        <button type="button" className="till-back" onClick={() => void done()}>
          {say('Back to the till')}
        </button>
      ) : null}
      {shop ? null : <p>{say('Working in somebody’s shop? Open the link they gave you.')}</p>}
    </>
  );
}

type Till = Pick<Inside, 'to'> & {
  sell: ShopPart['sell'];
  shop: Shop;
  sales: readonly ShopSale[];
  /** Who stands here. Null: the owner. */ me: string | null;
  /** Theirs are the cashiers and the book too. */ manages: boolean;
  leave(): Promise<void>;
  cash: CashTill | null;
  /** Cash on this phone that the shop's book doesn't have yet. */ waiting: boolean;
};
function Form({ sell, shop, sales, me, manages, to, leave, cash, waiting }: Till): JSX.Element {
  const [typed, type] = useState(''),
    [note, describe] = useState(''),
    m = useShopMoney(),
    { say, heard, usd, show } = m,
    what = note.trim(),
    minor = m.read(typed),
    lately = usd ? onceEach(sales.map(({ what: words, minor: cents }) => ({ what: words, amount: fromMinor(cents) }))) : [],
    { busy, bad, run, hush } = useOne(),
    // One number for one sale: a second press, or one after a lost answer, asks for the same one. Another price is another sale.
    [drafts] = useState(() => new Map<string, string>()),
    [step, go] = useState<'cash' | 'end' | null>(null);
  const write = (to: string): void => {
      hush();
      type(to);
    },
    open = async (): Promise<void> => {
      if (!minor || isTooMuch(minor, m.most)) return;
      const key = JSON.stringify([minor, what]),
        id = drafts.get(key) ?? crypto.randomUUID();
      drafts.set(key, id);
      await sell({ id, minor, what });
      to(id);
    };
  if (step === 'cash' && cash && minor) return <TakeCash till={cash} sale={{ minor, what }} done={to} back={() => go(null)} />;
  if (step === 'end' && cash?.drawer)
    return <EndShift till={{ ...cash, drawer: cash.drawer }} waiting={waiting} leave={leave} back={() => go(null)} />;
  return (
    <>
      <header>
        <h2>{shop.name}</h2>
        <p>
          {me ? <Who name={me} /> : shop.city}
          {me || shop.city ? ' · ' : null}
          {me ? (
            <button
              type="button"
              className="till-edit"
              disabled={!!busy}
              onClick={() => (cash?.drawer ? go('end') : void run('leave', leave))}
            >
              {say('End my shift')}
            </button>
          ) : (
            <button type="button" className="till-edit" onClick={() => to(EDIT)}>
              {say('Change')}
            </button>
          )}
          {me && !manages ? null : (
            <>
              {' '}
              ·{' '}
              <button type="button" className="till-edit" onClick={() => to(STAFF)}>
                {say('Cashiers')}
              </button>{' '}
              ·{' '}
              <button type="button" className="till-edit" onClick={() => to(BOOK)}>
                {say('Book')}
              </button>
            </>
          )}
          {me ? null : (
            <>
              {' '}
              ·{' '}
              {usd ? (
                <button type="button" className="till-edit" onClick={() => to('dollars')}>
                  {say('Your dollars')}
                </button>
              ) : (
                <button type="button" className="till-edit" onClick={() => to(GUESTS)}>
                  {say('New guests')}
                </button>
              )}
            </>
          )}
        </p>
      </header>
      <form
        className="till-form"
        onSubmit={(e) => {
          e.preventDefault();
          void run('open', open);
        }}
      >
        {lately.length ? (
          <Chips
            all={lately}
            off={!!busy}
            on={{ what, amount: minor && fromMinor(minor) }}
            pick={(one) => {
              write(m.typed(toMinor(one.amount)));
              describe(one.what);
            }}
          />
        ) : null}
        <label>
          {say('Amount')}
          <MoneyIn label="Amount" focus value={typed} busy={!!busy} set={write} />
        </label>
        <Typed value={typed} set={write} busy={!!busy} />
        <label>
          {usd ? say('What for?') : say('Note for yourself')}
          <input
            maxLength={60}
            placeholder={say('Optional')}
            disabled={!!busy}
            value={note}
            onChange={(e) => {
              hush();
              describe(e.target.value);
            }}
          />
        </label>
        {bad ? <p role="alert">{heard(bad)}</p> : null}
        <TooMuch minor={minor} />
        <button className="press" disabled={!minor || isTooMuch(minor, m.most) || !!busy}>
          {busy === 'open' ? say('Making code…') : minor ? say('Show code for {amount}', { amount: show(minor) }) : say('Show code')}
        </button>
        {minor ? (
          <div className="till-files">
            {takenIn(usd ? 'USD' : 'IDR').includes('cash') && cash ? (
              <button type="button" className="till-back" disabled={!!busy} onClick={() => go('cash')}>
                {say('Paid in cash')}
              </button>
            ) : null}
            <button type="button" className="till-back" disabled={!!busy} onClick={() => to(splitAt({ id: crypto.randomUUID(), minor }))}>
              {say('Split this bill')}
            </button>
          </div>
        ) : null}
      </form>
    </>
  );
}

/** As much as that, or more. */
const isMore = (most: string, minor: string): boolean => BigInt(most) >= BigInt(minor);
function Sale({
  sale,
  sales,
  shop,
  sure,
  to,
  engine,
  manages,
  ask,
  again,
  cancel,
  link,
  cash: till,
  kept,
}: {
  sale: ShopSale | undefined;
  sales: readonly ShopSale[];
  shop: Shop | null;
  sure: boolean;
  to(where: string): void;
  /** Null: a cashier or a manager. What a manager can give back stands in the sale. */
  engine: ShopPart | null;
  /** What others ask for is theirs to answer. */ manages: boolean;
  /** The newest that is asked for this sale. */
  ask: RefundAsk | undefined;
  again(): Promise<unknown>;
  /** True: somebody had paid it already. */
  cancel(): Promise<boolean>;
  link: ((code: string) => string) | undefined;
  cash: CashTill | null;
  /** What holds cash that the shop hasn't heard of. */
  kept: ShopPart;
}): JSX.Element {
  const { busy, bad, run } = useOne(),
    { say, heard, usd, show, date } = useShopMoney(),
    [inCash, take] = useState(false),
    split = sale?.split,
    open = split ? partsOf(split, sales) : null;
  const next =
    split && open && open.paid !== split.minor ? (
      <button type="button" className="press" onClick={() => to(splitAt(split))}>
        {say('Back to the bill · {amount} open', { amount: show(sub(split.minor, open.paid)) })}
      </button>
    ) : (
      <button type="button" className="press" onClick={() => to('')}>
        {say('Take another payment')}
      </button>
    );
  if (!sale)
    return (
      <>
        <p role="status">{say('This sale isn’t in your newest ones.')}</p>
        {next}
      </>
    );
  const { minor, what, code, arrivedMs, receipt, by, closed, onWay, refusedUntilMs } = sale;
  if (inCash && till && !arrivedMs && !onWay)
    return (
      <TakeCash
        till={till}
        sale={{ minor, what, ...(split ? { split } : {}) }}
        // Its code is called off first, so nobody pays it a second time.
        before={async () => {
          // The page reads the sale again with it, and says below to hand the cash back.
          if (!closed && (await cancel())) throw new Error(say('This was paid by phone just now. Hand the cash back.'));
        }}
        done={to}
        back={() => take(false)}
      />
    );
  // The shop in dollars has PDF receipts for code sales; cash sales share a text receipt.
  const isReversed = sale.unpaid === 'reversed',
    reversedMs = Number(sale.reversed?.atMs ?? 0);
  const takeAlong = (!usd || sale.cash) && shop && hasReceipt(sale) && !isReversed ? <ShareReceipt shop={shop} sale={sale} /> : null;
  const payInCash = till ? (
    <button type="button" className="till-back" disabled={!!busy} onClick={() => take(true)}>
      {say('Paid in cash instead')}
    </button>
  ) : null;
  // Dollars go back from the owner's own wallet, which signs on the sale's own page. Cash goes back out of the drawer.
  const signs = usd && !sale.cash ? (asked = '') => to(`sale/${code}${asked}`) : null,
    /** Null: nobody is asked for anything. While somebody is, this is the only way to give back, so nobody takes the whole sale for what was asked. */
    asked =
      engine && ask && !ask.no ? (
        <Asked key={ask.id} engine={engine} sale={sale} ask={ask} again={again} signs={signs && (() => signs(`/${ask.minor}`))} />
      ) : manages && ask && !ask.no && !ask.mine && !ask.agreed ? (
        <Asked
          key={ask.id}
          engine={kept}
          sale={sale}
          ask={ask}
          again={again}
          signs={sale.upTo && isMore(sale.upTo, ask.minor) ? null : 'no'}
        />
      ) : null,
    asks =
      engine || asked ? null : (
        <>
          {sale.upTo ? <GiveBack engine={kept} sale={sale} again={again} /> : null}
          {sale.upTo && isMore(sale.upTo, leftOf(sale)) ? null : <AskOwner engine={kept} sale={sale} ask={ask} again={again} />}
        </>
      );
  if (sale.cash)
    return (
      <>
        <CashReceipt sale={sale} engine={kept} />
        <WentBack sale={sale} />
        {asked}
        {next}
        {takeAlong}
        {sale.cash.waits || sale.cash.why || asked ? null : engine ? <GiveBack engine={engine} sale={sale} again={again} /> : asks}
      </>
    );
  const cashOnly = sale.cashBack ? <p>{say('Refunds for this sale: cash only.')}</p> : null;
  const handBack = inCash ? (
    <p role="alert">{say('This was paid by phone just now. If you have taken cash for it, hand it back.')}</p>
  ) : null;
  if (onWay === 'busy' && !arrivedMs)
    return (
      <>
        <section className="till-ticket">
          <Sum>{show(minor)}</Sum>
          {what ? <bdi>{what}</bdi> : null}
        </section>
        <h2 role="status">{say('Not paid yet')}</h2>
        <p>{say('Somebody is paying this right now.')}</p>
        {handBack}
      </>
    );
  return (
    <>
      {arrivedMs || onWay ? (
        <>
          <section className="till-receipt" role="status">
            {isReversed ? (
              <>
                <h2>{say('{amount} reversed', { amount: show(sale.reversed?.minor ?? minor) })}</h2>
                {reversedMs ? (
                  <p>
                    {date(dayDate(reversedMs), reversedMs)}, {clockTime(reversedMs)}
                  </p>
                ) : null}
              </>
            ) : (
              <h2 className="till-paid long">{say('{amount} received', { amount: show(minor) })}</h2>
            )}
            {arrivedMs ? null : <p>{say(MAY_BE_UNDONE)}</p>}
            {handBack}
            {what ? <bdi>{what}</bdi> : null}
            <p>
              {isReversed && sale.reversed && sale.reversed.minor !== minor
                ? `${say('Total: {amount}', { amount: show(minor) })} · `
                : null}
              {arrivedMs ? clockTime(Number(arrivedMs)) : null}
              {arrivedMs && by ? ' · ' : null}
              {by ? <Who name={by} /> : null}
            </p>
            {receipt ? (
              <p>
                <ReceiptNo of={receipt} />
              </p>
            ) : null}
            <WentBack sale={sale} />
            <TestMoney />
          </section>
          {isReversed ? (
            <p role="alert">{say('This payment was reversed after it arrived. Check your account before you hand anything over.')}</p>
          ) : null}
          {open && open.paid === split?.minor ? (
            <p role="status">
              {open.back === '0'
                ? say('The whole bill is paid: {amount}', { amount: show(split.minor) })
                : say('The whole bill was paid: {amount}. {back} of it went back.', {
                    amount: show(split.minor),
                    back: show(open.back),
                  })}
            </p>
          ) : null}
          {asked}
          {next}
          {takeAlong}
          {isReversed || (!arrivedMs && !signs) ? null : cashOnly ? (
            cashOnly
          ) : !engine ? (
            asks
          ) : asked ? null : signs ? (
            // Also while the network could still undo the sale: signed there, it leaves once the sale is final.
            <button type="button" className="till-back" onClick={() => signs()}>
              {say('Give money back')}
            </button>
          ) : (
            <GiveBack engine={engine} sale={sale} again={again} />
          )}
        </>
      ) : closed ? (
        <>
          <section className="till-ticket">
            <Sum>{show(minor)}</Sum>
            {what ? <bdi>{what}</bdi> : null}
          </section>
          <h2 role="status">{say(usd ? 'Closed' : 'Cancelled')}</h2>
          <p>{say('Nobody can pay this code any more.')}</p>
          {next}
          {payInCash}
        </>
      ) : (
        <>
          <section className="till-ticket">
            <Sum>{show(minor)}</Sum>
            {what ? <bdi>{what}</bdi> : null}
          </section>
          {sure && refusedUntilMs ? (
            <p role="status">{say(REFUSED, { time: clockTime(Number(refusedUntilMs)) })}</p>
          ) : sure ? (
            <div role="status">
              <h2>{say('Waiting for payment')}</h2>
              {sale.paying ? (
                <p>{say('Somebody is paying this right now.')}</p>
              ) : sale.unpaid === 'missed' ? (
                <p>{say('The last payment didn’t arrive. This code can be paid again.')}</p>
              ) : null}
            </div>
          ) : (
            <p role="status">{say('Can’t check this sale right now. It may have been paid: don’t charge again.')}</p>
          )}
          {link ? (
            <HeldOut url={link(code)} />
          ) : (
            <>
              {/* Above the code, because the customer looks at it before they try another app. */}
              <p className="till-who">{say('Pay with the INTAFACED app')}</p>
              <Code
                url={code}
                words={say(
                  'Your customer opens Pay in the INTAFACED app and presses Scan. Other bank and wallet apps can’t pay this code. It can be paid once.',
                )}
                copy={say('Copy code')}
              />
            </>
          )}
          {cashOnly}
          <TestMoney />
          {bad ? <p role="alert">{heard(bad)}</p> : null}
          {payInCash}
          <button type="button" className="till-back" onClick={() => to(split ? splitAt(split) : '')}>
            {say(split ? 'Back to the bill' : 'New sale')}
          </button>
          <button type="button" className="till-back" disabled={!!busy} onClick={() => void run('cancel', cancel)}>
            {say(busy ? 'Cancelling…' : 'Cancel this code')}
          </button>
        </>
      )}
    </>
  );
}

/** Nobody has said yet whether it arrived. It counts as gone until then. Of a sale that was reversed, what the partner hadn't given back went with the rest. */
const goingOf = ({ refunds, unpaid }: ShopSale): string =>
  add('0', ...refunds.filter((r) => r.state === 'checking' && (unpaid !== 'reversed' || r.onWayMs)).map((r) => r.minor));
function stateOf(sale: ShopSale, { say, show, usd }: ShopMoney): string {
  const { arrivedMs, refunded, closed, cash, onWay } = sale,
    going = goingOf(sale);
  if (cash?.why) return say('cash, not in the book');
  if (cash?.waits) return say('cash, kept on this phone');
  if (sale.unpaid === 'reversed')
    return refunded === '0' || !sale.reversed
      ? say('reversed')
      : `${say('{amount} given back', { amount: show(refunded) })} · ${say('{amount} reversed', { amount: show(sale.reversed.minor) })}`;
  if (sale.backAgreed) return say('{amount} going back', { amount: show(sale.backAgreed) });
  if (going !== '0') return usd ? say(BACK_THERE_IN_LIST, { amount: show(going) }) : say('{amount} going back', { amount: show(going) });
  if (refunded !== '0')
    return cash ? say('{amount} given back in cash', { amount: show(refunded) }) : say('{amount} given back', { amount: show(refunded) });
  if (cash) return say('cash');
  // `busy` is also a card whose owner is still being asked, or said no.
  if (!arrivedMs && onWay) return onWay === 'received' ? say(THERE_IN_LIST) : say('not confirmed yet');
  return arrivedMs ? say('received') : closed ? say(usd ? 'closed, not paid' : 'cancelled') : say('not paid yet');
}
const isToday = (one: ShopSale): boolean => dayIn(Number(one.arrivedMs ?? one.madeMs)) === dayIn(Date.now());
function Today({ day, sure, to }: { day: ShopDay; sure: boolean; to(where: string): void }): JSX.Element {
  const m = useShopMoney(),
    { say, show } = m,
    // A cashier reads only their own. Everybody else reads whose each one is.
    mine = !!day.me && !day.manages,
    lines = day.sales.filter(isToday),
    inCash = lines.filter((one) => one.cash && !one.cash.why),
    paid = lines.filter((one) => one.arrivedMs !== null && !one.cash),
    // A hundred are read, so a busier day than that isn't all here.
    partly = lines.length >= 100,
    // What went back today counts today, whenever it was sold.
    backOf = (cash: boolean): string =>
      add(
        '0',
        ...day.sales
          .filter((one) => !!one.cash === cash)
          .flatMap((one) =>
            one.refunds.filter((r) => r.state === 'done' && r.atMs && dayIn(Number(r.atMs)) === dayIn(Date.now())).map((r) => r.minor),
          ),
      ),
    back = backOf(false),
    // And so does what the partner took back.
    reversed = add(
      '0',
      ...day.sales.flatMap(({ reversed: one }) => (one && dayIn(Number(one.atMs)) === dayIn(Date.now()) ? [one.minor] : [])),
    ),
    going = add('0', ...day.sales.map(goingOf)),
    cashBack = backOf(true),
    sum = (of: ShopSale[]): string => add('0', ...of.map((one) => one.minor)),
    many = (of: ShopSale[]): string => (of.length === 1 ? say('1 sale') : say('{n} sales', { n: of.length })),
    came = show(sub(sum(paid), add(back, going, reversed))),
    gone = (minor: string): string => say('{amount} given back', { amount: show(minor) }),
    went = [
      back === '0' ? '' : gone(back),
      reversed === '0' ? '' : say('{amount} reversed', { amount: show(reversed) }),
      going === '0' ? '' : say('{amount} going back', { amount: show(going) }),
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <section className="till-today" aria-label={say('Today')}>
      <header>
        <h2>{mine ? say(partly ? 'Newest today, by you' : 'Today, by you') : say(partly ? 'Newest today' : 'Today')}</h2>
        {inCash.length || cashBack !== '0' ? (
          <div className="till-two">
            <div>
              <Sum>{came}</Sum>
              <p>
                {m.came} · {many(paid)}
              </p>
              {went ? <p>{went}</p> : null}
            </div>
            <div>
              <Sum>{show(sub(sum(inCash), cashBack))}</Sum>
              <p>
                {say('Cash')} · {many(inCash)}
              </p>
              {cashBack === '0' ? null : <p>{gone(cashBack)}</p>}
            </div>
          </div>
        ) : (
          <>
            <Sum>{came}</Sum>
            <p>{many(paid) + (went ? ` · ${went}` : '')}</p>
          </>
        )}
        {sure ? null : <p role="status">{say('Couldn’t check just now. A new payment can be missing here.')}</p>}
        <Held all={day.held} checked={false} />
      </header>
      <ul>
        {lines.map((one) => (
          <li key={one.id}>
            <button type="button" onClick={() => to(one.id)}>
              <time>{clockTime(Number(one.arrivedMs ?? one.madeMs))}</time>
              <span>
                <b>{one.what || (one.split ? say('Part of {amount}', { amount: show(one.split.minor) }) : say('Sale'))}</b>
                <small>
                  {[
                    stateOf(one, m),
                    day.asks?.some((ask) => ask.sale === one.id && !ask.no && !ask.agreed) ? say('refund asked for') : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  {mine || (!one.by && !day.me) ? null : (
                    <>
                      {' · '}
                      {one.by ? <Who name={one.by} /> : say('Owner')}
                    </>
                  )}
                </small>
              </span>
              <strong className={one.arrivedMs ? undefined : one.closed ? 'dim' : 'open'}>{show(one.minor)}</strong>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
