/** Selling for rupiah: one price, one shop code that is paid once, and what came in. The shop reads of no other money anywhere. */
import { useCallback, useState, useSyncExternalStore, type ComponentType, type JSX, type ReactNode } from 'react';
import { clockTime, dayIn } from '../../../../shared/time.ts';
import { add, sub } from '../../../base/dec.ts';
import { rupiah, wholeRupiah } from '../../../base/rupiah.ts';
import type { Shop, ShopDay, ShopPart, ShopSale } from '../../../plug/rooms/shop.ts';
import { ReceiptNo, Sum, useAsked, useOne } from '../family.tsx';
import type { ScreenProps } from '../screen.ts';
import { Code } from '../till/ticket.tsx';
import { GiveBack, WentBack } from './back.tsx';
import { useShopTill } from './arrivals.ts';
import { BookPage, Held } from './book.tsx';
import { GuestsPage } from './guests.tsx';
import { partsOf, splitAt, splitIn, SplitBill } from './split.tsx';
import { Begin, Cashiers, WORK } from './staff.tsx';
import { TestMoney } from '../test-money.tsx';
import '../till/till.css';

type Box = ComponentType<{ className?: string; label?: string; children: ReactNode }>;
type Props = ScreenProps<ShopPart> & { /** The laptop and the phone each have their own. */ readonly pane: Box };
export function ShopRoom({ engine, at, to, door, pane, plug }: Props): JSX.Element {
  const { owner } = engine,
    user = useSyncExternalStore(owner.watch, owner.read, owner.read),
    Pane = pane;
  return user ? (
    <Mine key={user} plug={plug} engine={engine} at={at} to={to} pane={pane} />
  ) : (
    <Pane className="till-box" label="Your shop">
      <div className="till">
        <h2>Your shop</h2>
        <p>
          {at.startsWith(WORK)
            ? 'You work here with an INTAFACED account of your own. Sign in or create one, then type your PIN.'
            : 'Customers scan one QRIS code. You get rupiah.'}
        </p>
        <button type="button" className="press" onClick={door}>
          Sign in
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
  OWNERS = [EDIT, STAFF, BOOK, GUESTS];
function Mine({ engine, at, to, pane: Pane, plug }: Inside & Pick<Props, 'pane' | 'plug'>): JSX.Element {
  const opened = at.startsWith(WORK) ? at.slice(WORK.length) : null,
    split = splitIn(at),
    splits = split !== null,
    id = OWNERS.includes(at) || split || opened !== null ? '' : at,
    // A shift that ran out leaves somebody at a till that isn't theirs any more, and no form of their own belongs there.
    [worked, work] = useState(false),
    [waits, wait] = useState(true),
    asked = useAsked(
      useCallback(async () => {
        const day = await engine.day();
        if (day?.me) work(true);
        const one = day?.sales.find((each) => each.id === id);
        wait(splits || (!!id && !one?.arrivedMs && !one?.closed));
        return day;
      }, [engine, id, splits]),
      waits && (id || splits) ? 2_000 : 10_000,
    ),
    day = asked.is,
    // Whose shift runs on this phone is back at the till with their link, without the PIN.
    link = opened !== null && opened === day?.link ? null : opened,
    // A cashier who types the owner's address stays at the till.
    settles = OWNERS.includes(at) && !day?.me,
    sure = asked.lost === null && !!day?.checked,
    selling = !!day?.shop && link === null && !settles && !(worked && !day.me),
    sound = useShopTill(plug, engine, day, selling, asked.lost !== null),
    named = async (): Promise<void> => {
      await asked.again();
      to('');
    };
  return (
    <>
      <Pane className="till-box" label="Your shop">
        <div className="till" onSubmitCapture={sound.unlock}>
          {day === null ? (
            <p role="status">Rupiah can’t be taken here yet.</p>
          ) : day === undefined ? (
            <p role="status">{asked.lost === null ? 'Opening your shop…' : 'Can’t read your shop right now. Keep this page open.'}</p>
          ) : link !== null ? (
            <Begin engine={engine} staff={link} done={named} />
          ) : worked && !day.me ? (
            <>
              <h2>Your shift has ended</h2>
              <p>Open your link again to go on. If it no longer works, ask the owner.</p>
            </>
          ) : id ? (
            <Sale
              key={id}
              sale={day.sales.find((one) => one.id === id)}
              sales={day.sales}
              sure={sure}
              to={to}
              engine={day.me ? null : engine}
              again={asked.again}
              cancel={async () => {
                await engine.cancel(id);
                await asked.again();
              }}
            />
          ) : split && day.shop ? (
            <SplitBill key={split.id} sell={sound.sell} split={split} sales={day.sales} sure={sure} to={to} />
          ) : !day.shop || (at === EDIT && !day.me) ? (
            <Name key={day.shop?.number} engine={engine} shop={day.shop} done={named} />
          ) : at === BOOK && !day.me ? (
            <BookPage engine={engine} shop={day.shop.name} back={() => to('')} />
          ) : at === GUESTS && !day.me ? (
            <GuestsPage engine={engine} back={() => to('')} />
          ) : at === STAFF && !day.me ? (
            <Cashiers engine={engine} staff={day.staff} again={asked.again} back={() => to('')} />
          ) : (
            <Form
              sell={sound.sell}
              shop={day.shop}
              me={day.me}
              to={to}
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
    as = { name: asCode(name), city: asCode(city) },
    shown = as.name && as.city ? { name: as.name, city: as.city } : null,
    off = !shown || !!busy;
  return (
    <>
      <header>
        <h2>{shop ? shop.name : 'Open your shop'}</h2>
        <p>{shop ? `National shop number ${shop.number}` : 'Customers scan one QRIS code. You get rupiah, without a fee.'}</p>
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
          Shop name
          <input
            maxLength={25}
            placeholder="Kopi Satu"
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
        <label>
          Town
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
        {as.name === null || as.city === null ? (
          <p role="alert">A QRIS code takes plain letters, numbers and signs.</p>
        ) : shown ? (
          <p>
            Customers read “{shown.name}, {shown.city}” before they pay.
          </p>
        ) : null}
        {bad ? <p role="alert">{bad}</p> : null}
        <button className="press" disabled={off}>
          {busy ? 'Saving…' : shop ? 'Save' : 'Open the shop'}
        </button>
      </form>
      {shop ? (
        <button type="button" className="till-back" onClick={() => void done()}>
          Back to the till
        </button>
      ) : (
        <p>Working in somebody’s shop? Open the link they gave you.</p>
      )}
    </>
  );
}

type Till = Pick<Inside, 'to'> & {
  sell: ShopPart['sell'];
  shop: Shop;
  /** The cashier who stands here. Null: the owner. */ me: string | null;
  leave(): Promise<void>;
};
function Form({ sell, shop, me, to, leave }: Till): JSX.Element {
  const [typed, type] = useState(''),
    [note, say] = useState(''),
    what = note.trim(),
    minor = wholeRupiah(typed),
    { busy, bad, run, hush } = useOne(),
    // One number for one sale: a second press, or one after a lost answer, asks for the same one. Another price is another sale.
    [drafts] = useState(() => new Map<string, string>());
  const open = async (): Promise<void> => {
    if (!minor) return;
    const key = JSON.stringify([minor, what]),
      id = drafts.get(key) ?? crypto.randomUUID();
    drafts.set(key, id);
    await sell({ id, minor, what });
    to(id);
  };
  return (
    <>
      <header>
        <h2>{shop.name}</h2>
        <p>
          {me ?? shop.city} ·{' '}
          {me ? (
            <button type="button" className="till-edit" disabled={!!busy} onClick={() => void run('leave', leave)}>
              End my shift
            </button>
          ) : (
            <>
              <button type="button" className="till-edit" onClick={() => to(EDIT)}>
                Change
              </button>{' '}
              ·{' '}
              <button type="button" className="till-edit" onClick={() => to(STAFF)}>
                Cashiers
              </button>{' '}
              ·{' '}
              <button type="button" className="till-edit" onClick={() => to(BOOK)}>
                Book
              </button>{' '}
              ·{' '}
              <button type="button" className="till-edit" onClick={() => to(GUESTS)}>
                New guests
              </button>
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
        <label>
          Amount
          <span className="till-amount">
            <span aria-hidden>Rp</span>
            <input
              aria-label="Amount in rupiah"
              inputMode="numeric"
              placeholder="0"
              autoComplete="off"
              maxLength={16}
              autoFocus={matchMedia('(pointer: fine)').matches}
              disabled={!!busy}
              value={typed}
              onChange={(e) => {
                hush();
                type(e.target.value);
              }}
            />
          </span>
        </label>
        {typed && !minor ? <p role="alert">Use whole rupiah, without cents.</p> : null}
        <label>
          Note for yourself
          <input
            maxLength={60}
            placeholder="Optional"
            disabled={!!busy}
            value={note}
            onChange={(e) => {
              hush();
              say(e.target.value);
            }}
          />
        </label>
        {bad ? <p role="alert">{bad}</p> : null}
        <button className="press" disabled={!minor || !!busy}>
          {busy === 'open' ? 'Making code…' : minor ? 'Show code for ' + rupiah(minor) : 'Show code'}
        </button>
        {minor ? (
          <button type="button" className="till-back" disabled={!!busy} onClick={() => to(splitAt({ id: crypto.randomUUID(), minor }))}>
            Split this bill
          </button>
        ) : null}
      </form>
    </>
  );
}

function Sale({
  sale,
  sales,
  sure,
  to,
  engine,
  again,
  cancel,
}: {
  sale: ShopSale | undefined;
  sales: readonly ShopSale[];
  sure: boolean;
  to(where: string): void;
  /** Null: a cashier, who gives nothing back. */
  engine: ShopPart | null;
  again(): Promise<unknown>;
  cancel(): Promise<void>;
}): JSX.Element {
  const { busy, bad, run } = useOne(),
    split = sale?.split,
    open = split ? partsOf(split, sales) : null;
  const next =
    split && open && open.paid !== split.minor ? (
      <button type="button" className="press" onClick={() => to(splitAt(split))}>
        Back to the bill · {rupiah(sub(split.minor, open.paid))} open
      </button>
    ) : (
      <button type="button" className="press" onClick={() => to('')}>
        Take another payment
      </button>
    );
  if (!sale)
    return (
      <>
        <p role="status">This sale isn’t in your newest ones.</p>
        {next}
      </>
    );
  const { minor, what, code, arrivedMs, receipt, by, closed } = sale;
  return (
    <>
      {arrivedMs ? (
        <>
          <section className="till-receipt" role="status">
            <h2 className="till-paid long">{rupiah(minor)} received</h2>
            {what ? <bdi>{what}</bdi> : null}
            <p>{[clockTime(Number(arrivedMs)), by].filter(Boolean).join(' · ')}</p>
            {receipt ? (
              <p>
                <ReceiptNo of={receipt} />
              </p>
            ) : null}
            <WentBack sale={sale} />
            <TestMoney />
          </section>
          {open && open.paid === split?.minor ? (
            <p role="status">
              The whole bill {open.back === '0' ? 'is' : 'was'} paid: {rupiah(split.minor)}
              {open.back === '0' ? null : `. ${rupiah(open.back)} of it went back.`}
            </p>
          ) : null}
          {next}
          {engine ? <GiveBack engine={engine} sale={sale} again={again} /> : null}
        </>
      ) : closed ? (
        <>
          <section className="till-ticket">
            <Sum>{rupiah(minor)}</Sum>
            {what ? <bdi>{what}</bdi> : null}
          </section>
          <h2 role="status">Cancelled</h2>
          <p>Nobody can pay this code any more.</p>
          {next}
        </>
      ) : (
        <>
          <section className="till-ticket">
            <Sum>{rupiah(minor)}</Sum>
            {what ? <bdi>{what}</bdi> : null}
          </section>
          {sure ? (
            <h2 role="status">Waiting for payment</h2>
          ) : (
            <p role="status">Can’t check this sale right now. It may have been paid: don’t take it a second time.</p>
          )}
          <Code url={code} words="Your customer opens Pay and presses Scan. It can be paid once." copy="Copy code" />
          <TestMoney />
          {bad ? <p role="alert">{bad}</p> : null}
          <button type="button" className="till-back" onClick={() => to(split ? splitAt(split) : '')}>
            {split ? 'Back to the bill' : 'New sale'}
          </button>
          <button type="button" className="till-back" disabled={!!busy} onClick={() => void run('cancel', cancel)}>
            {busy ? 'Cancelling…' : 'Cancel this code'}
          </button>
        </>
      )}
    </>
  );
}

const isToday = (one: ShopSale): boolean => dayIn(Number(one.arrivedMs ?? one.madeMs)) === dayIn(Date.now());
function Today({ day, sure, to }: { day: ShopDay; sure: boolean; to(where: string): void }): JSX.Element {
  const lines = day.sales.filter(isToday),
    paid = lines.filter((one) => one.arrivedMs !== null),
    // A hundred are read, so a busier day than that isn't all here.
    partly = lines.length >= 100,
    // What went back today counts today, whenever it was sold.
    back = add(
      '0',
      ...day.sales.flatMap((one) =>
        one.refunds.filter((r) => r.state === 'done' && r.atMs && dayIn(Number(r.atMs)) === dayIn(Date.now())).map((r) => r.minor),
      ),
    ),
    came = add('0', ...paid.map((one) => one.minor));
  return (
    <section className="till-today" aria-label="Today">
      <header>
        <h2>{(partly ? 'Newest today' : 'Today') + (day.me ? ', by you' : '')}</h2>
        <Sum>{rupiah(sub(came, back))}</Sum>
        <p>{(paid.length === 1 ? '1 sale' : `${paid.length} sales`) + (back === '0' ? '' : ` · ${rupiah(back)} given back`)}</p>
        {sure ? null : <p role="status">Couldn’t check just now. A new payment can be missing here.</p>}
        <Held all={day.held} checked={false} />
      </header>
      <ul>
        {lines.map((one) => (
          <li key={one.id}>
            <button type="button" onClick={() => to(one.id)}>
              <time>{clockTime(Number(one.arrivedMs ?? one.madeMs))}</time>
              <span>
                <b>{one.what || (one.split ? `Part of ${rupiah(one.split.minor)}` : 'Sale')}</b>
                <small>
                  {[
                    one.arrivedMs
                      ? one.refunded === '0'
                        ? 'received'
                        : `${rupiah(one.refunded)} given back`
                      : one.closed
                        ? 'cancelled'
                        : 'not paid yet',
                    day.me ? null : one.by,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </span>
              <strong className={one.arrivedMs ? undefined : one.closed ? 'dim' : 'open'}>{rupiah(one.minor)}</strong>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
