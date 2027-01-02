/** Cash at the till: what the customer hands over and gets back, and a drawer that is opened in the morning and counted whenever somebody leaves it. */
import { Fragment, useState, type JSX, type ReactNode } from 'react';
import { clockTime } from '../../../../shared/time.ts';
import { sub } from '../../../base/dec.ts';
import type { CashKept, CashTaken, Counted, Drawer, DrawerDay, ShopDay, ShopPart, ShopSale } from '../../../plug/rooms/shop.ts';
import { Sum, useOne } from '../family.tsx';
import { MoneyIn, Typed, useShopMoney, type ShopMoney } from './money.tsx';
import { named, Who, WHO } from './who.tsx';
import type { Plain } from '../../../speech/speech.ts';

/** What a till needs to take cash. Null: this shop's service takes none yet, and nothing here is offered. */
export interface CashTill {
  readonly engine: ShopPart;
  readonly drawer: Drawer | null;
  /** The cashier who stands here. Missing: the owner. */
  readonly staff: string | undefined;
  again(): Promise<unknown>;
}
export const cashTill = (engine: ShopPart, day: ShopDay, again: CashTill['again']): CashTill | null =>
  day.drawer === undefined ? null : { engine, drawer: day.drawer, staff: day.link ?? undefined, again };

/** The shop's list, with what this browser holds and the shop doesn't have yet. What somebody else took on this phone isn't shown to whoever stands here now. */
export function withKept(day: ShopDay, kept: Iterable<CashKept>): ShopDay {
  const has = new Set(day.sales.map((one) => one.id)),
    more = [...kept]
      .filter((one) => !has.has(one.id) && (one.staff ?? null) === (day.link ?? null))
      .map(({ id, minor, what, atMs, split, given, doneMs, why }): ShopSale => ({
        id,
        minor,
        what,
        code: '',
        madeMs: atMs,
        arrivedMs: why ? null : atMs,
        receipt: null,
        by: day.me,
        split: split ?? null,
        closed: !!why,
        refunded: '0',
        refunds: [],
        cash: { given, why, waits: doneMs || why ? undefined : true },
      }));
  return more.length ? { ...day, sales: [...more, ...day.sales].sort((a, b) => Number(b.madeMs) - Number(a.madeMs)) } : day;
}

/** The notes somebody is likely to hand over for it, smallest first. */
export function notesFor(minor: string, usd = false): string[] {
  const price = BigInt(minor),
    up = (usd ? [500n, 1_000n, 2_000n, 5_000n, 10_000n] : [10_000n, 20_000n, 50_000n, 100_000n]).map(
      (note) => ((price + note - 1n) / note) * note,
    );
  return [...new Set(up)]
    .filter((one) => one > price)
    .sort((a, b) => (a < b ? -1 : 1))
    .slice(0, 3)
    .map(String);
}
function Field({ label, value, set, busy }: { label: Plain; value: string; set(to: string): void; busy: boolean }): JSX.Element {
  return (
    <label>
      {useShopMoney().say(label)}
      <MoneyIn label={label} focus value={value} busy={busy} set={set} />
    </label>
  );
}

function OpenDrawer({ till: { engine, staff, again } }: { till: CashTill }): JSX.Element {
  const [typed, type] = useState(''),
    // One number until it is open, so a second press after a lost answer opens it once.
    [id, next] = useState(() => crypto.randomUUID()),
    { busy, bad, run, hush } = useOne(),
    { say, heard, counted } = useShopMoney(),
    amount = counted(typed),
    write = (to: string): void => {
      hush();
      next(crypto.randomUUID());
      type(to);
    };
  return (
    <form
      className="till-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (amount)
          void run('open', async () => {
            try {
              await engine.openDrawer({ id, counted: amount, staff });
            } finally {
              // Somebody else may have opened it just now.
              await again();
            }
          });
      }}
    >
      <p>{say('Count the drawer before the first cash of the day.')}</p>
      <Field label={'In the drawer now'} value={typed} busy={!!busy} set={write} />
      <Typed value={typed} set={write} busy={!!busy} none />
      {bad ? <p role="alert">{heard(bad)}</p> : null}
      <button className="press" disabled={!amount || !!busy}>
        {say(busy ? 'Opening…' : 'Open the drawer')}
      </button>
    </form>
  );
}

/** What is paid in cash: the customer hands something over, and the change stands there before anybody presses. */
export function TakeCash({
  till,
  sale,
  before,
  done,
  back,
}: {
  till: CashTill;
  sale: Pick<CashTaken, 'minor' | 'what' | 'split'>;
  /** Calls off the code that was open for it. */
  before?: () => Promise<void>;
  done(id: string): void;
  back(): void;
}): JSX.Element {
  const { minor, what } = sale,
    [typed, type] = useState(''),
    m = useShopMoney(),
    { say, heard, show } = m,
    given = typed === '' ? minor : m.read(typed),
    short = !!given && BigInt(given) < BigInt(minor),
    change = given && !short ? sub(given, minor) : null,
    { busy, bad, run, hush } = useOne(),
    // One number for one sale with the same cash: a second press asks for the same one.
    [drafts] = useState(() => new Map<string, string>()),
    pick = (to: string): void => {
      hush();
      type(to);
    };
  return (
    <>
      <section className="till-ticket">
        <Sum>{show(minor)}</Sum>
        <p>{what ? <bdi>{what}</bdi> : say('In cash')}</p>
      </section>
      {till.drawer ? (
        <form
          className="till-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!given || short) return;
            void run('cash', async () => {
              const id = drafts.get(given) ?? crypto.randomUUID();
              drafts.set(given, id);
              await before?.();
              await till.engine.takeCash({ ...sale, id, given, staff: till.staff });
              void till.again();
              done(id);
            });
          }}
        >
          <div className="till-again">
            <span>{say('Customer gives')}</span>
            {[minor, ...notesFor(minor, m.usd)].map((note) => (
              <button key={note} type="button" aria-pressed={given === note} disabled={!!busy} onClick={() => pick(m.typed(note))}>
                <b>{note === minor ? say('Exact') : show(note)}</b>
              </button>
            ))}
          </div>
          <Field label={'Or another amount'} value={typed} busy={!!busy} set={pick} />
          <Typed value={typed} set={pick} busy={!!busy} />
          {short ? <p role="alert">{say('{amount} is still missing.', { amount: show(sub(minor, given)) })}</p> : null}
          <p className="till-change" role="status">
            <span>{say('Change due')}</span>
            <strong>{change ? show(change) : '–'}</strong>
          </p>
          {bad ? <p role="alert">{heard(bad)}</p> : null}
          <button className="press" disabled={!change || !!busy}>
            {say(busy ? 'Writing it down…' : 'Cash received')}
          </button>
        </form>
      ) : (
        <OpenDrawer till={till} />
      )}
      <button type="button" className="till-back" disabled={!!busy} onClick={back}>
        {say('Back')}
      </button>
    </>
  );
}

/** One sale that was paid in cash, for whoever hands out the change. */
export function CashReceipt({ sale, engine }: { sale: ShopSale; engine: ShopPart }): JSX.Element | null {
  const { busy, bad, run } = useOne(),
    { say, heard, show } = useShopMoney(),
    { id, minor, what, by, cash, madeMs } = sale;
  if (!cash) return null;
  const change = sub(cash.given, minor);
  return (
    <section className="till-receipt" role="status">
      <h2 className="till-paid long">{say('{amount} in cash', { amount: show(minor) })}</h2>
      {what ? <bdi>{what}</bdi> : null}
      <p>
        {clockTime(Number(madeMs))}
        {by ? ' · ' : null}
        {by ? <Who name={by} /> : null}
      </p>
      {cash.why ? (
        <>
          <p role="alert">
            {say('This isn’t in the book.')} {heard(cash.why)}
          </p>
          {bad ? <p role="alert">{heard(bad)}</p> : null}
          <button type="button" className="press" disabled={!!busy} onClick={() => void run('again', () => engine.settle(id, 'again'))}>
            {say(busy ? 'Writing it down…' : 'Write it down again')}
          </button>
          <button
            type="button"
            className="till-back"
            disabled={!!busy}
            onClick={() => void run('out', () => engine.settle(id, 'leave out'))}
          >
            {say('Leave it out')}
          </button>
        </>
      ) : (
        <>
          <p className="till-change">
            <span>{say('Change from {amount}', { amount: show(cash.given) })}</span>
            <strong>{show(change)}</strong>
          </p>
          {cash.waits ? <p>{say('No answer from the shop’s book yet. It is saved here and recorded automatically, once.')}</p> : null}
        </>
      )}
    </section>
  );
}

/** Counting while the till stays open, at the end of a shift. Whoever counts hears whether it fits, and the owner reads by how much it doesn't. */
export function EndShift({
  till,
  waiting,
  leave,
  back,
}: {
  till: CashTill & { drawer: Drawer };
  /** Cash this phone still has to tell the shop. */
  waiting: boolean;
  leave(): Promise<void>;
  back(): void;
}): JSX.Element {
  const { engine, staff, again, drawer } = till,
    [typed, type] = useState(''),
    [from, begin] = useState(drawer.last),
    [id, next] = useState(() => crypto.randomUUID()),
    [wrong, tell] = useState(false),
    { busy, bad, run, hush } = useOne(),
    { say, heard, show, counted } = useShopMoney(),
    amount = counted(typed),
    off = waiting || !!busy,
    write = (to: string): void => {
      hush();
      tell(false);
      next(crypto.randomUUID());
      // A sale from here on is no part of what they are counting.
      if (typed === '') begin(drawer.last);
      type(to);
    };
  const end = (sure: boolean): void => {
    if (!amount) return;
    void run('count', async () => {
      try {
        const fits = await engine.count({ id, counted: amount, last: from, staff, sure });
        if (!fits && !sure) return tell(true);
      } catch (e) {
        await again();
        type('');
        throw e;
      }
      await leave();
    });
  };
  return (
    <>
      <header>
        <h2>{say('End your shift')}</h2>
        <p>{say('Count the drawer, so that whatever happens after you isn’t yours.')}</p>
      </header>
      <form
        className="till-form"
        onSubmit={(e) => {
          e.preventDefault();
          end(false);
        }}
      >
        <Field label={'In the drawer now'} value={typed} busy={!!busy} set={write} />
        <Typed value={typed} set={write} busy={!!busy} none />
        {wrong ? (
          <p role="alert">{say('That doesn’t match the book. Count once more, or leave it: the owner sees the difference.')}</p>
        ) : null}
        {waiting ? <p role="alert">{say('Cash on this phone isn’t in the book yet. Your shift can end as soon as it is.')}</p> : null}
        {bad ? <p role="alert">{heard(bad)}</p> : null}
        {wrong ? (
          <button type="button" className="press" disabled={off} onClick={() => end(true)}>
            {busy ? say('Ending…') : say('{amount} is right, end my shift', { amount: show(amount ?? '0') })}
          </button>
        ) : (
          <button className="press" disabled={!amount || off}>
            {say(busy ? 'Ending…' : 'Count and end my shift')}
          </button>
        )}
      </form>
      <button type="button" className="till-back" disabled={off} onClick={() => void run('leave', leave)}>
        {say('End it without counting')}
      </button>
      <button type="button" className="till-back" disabled={!!busy} onClick={back}>
        {say('Back to the till')}
      </button>
    </>
  );
}

/** "Rp 5,000 missing", "Rp 2,000 too much", or that it fits. */
const offSays = (off: string, { usd, say, show }: ShopMoney): string =>
  off === '0'
    ? say(usd ? 'Right to the cent' : 'Right to the rupiah')
    : off.startsWith('-')
      ? say('{amount} missing', { amount: show(off.slice(1)) })
      : say('{amount} too much', { amount: show(off) });
/** Since when who had the drawer, by what they took and gave back. `before` stands in front of it, and `after` behind. */
function sinceSays(from: string, hands: DrawerDay['since'], { say, show }: ShopMoney, before = '', after = ''): ReactNode[] {
  const each = hands.map(({ by, minor }, i) => {
    const back = minor.startsWith('-'),
      amount = show(back ? minor.slice(1) : minor);
    return (
      // Each says itself, so that any number of them reads in one language.
      <Fragment key={`hand-${i}`}>
        {by === null
          ? back
            ? say('you gave back {amount}', { amount })
            : say('you took {amount}', { amount })
          : named(back ? say('{who} gave back {amount}', { who: WHO, amount }) : say('{who} took {amount}', { who: WHO, amount }), [by])}
      </Fragment>
    );
  });
  const who = each.length ? each.map(() => WHO).join(', ') : say('nobody sold in cash');
  return named(before + say('Since {time}: {who}', { time: clockTime(Number(from)), who }) + after, each);
}

/** One closed day's cash, beside what came by phone. */
export function CashOf({ drawer }: { drawer: DrawerDay }): JSX.Element {
  const m = useShopMoney();
  return (
    <small>
      {m.say('Cash')} {m.signed(sub(drawer.gross, drawer.back))} · {offSays(drawer.off, m)}
    </small>
  );
}
/** The cash of a day that is open or closed, and each count with whoever had the drawer before it. */
export function DrawerLines({ drawer, closed }: { drawer: DrawerDay; closed: boolean }): JSX.Element {
  const m = useShopMoney(),
    { say, show, signed } = m,
    begins = (at: number): string => drawer.counts[at - 1]?.atMs ?? drawer.openedMs;
  return (
    <section aria-label={say('Cash')}>
      <dl className="till-sums">
        <div>
          <dt>
            {drawer.openedBy === null
              ? say('Opened {time} by you', { time: clockTime(Number(drawer.openedMs)) })
              : named(say('Opened {time} by {who}', { time: clockTime(Number(drawer.openedMs)), who: WHO }), [drawer.openedBy])}
          </dt>
          <dd>{show(drawer.float)}</dd>
        </div>
        <div>
          <dt>{drawer.sales === '1' ? say('1 cash sale') : say('{n} cash sales', { n: drawer.sales })}</dt>
          <dd>{show(drawer.gross)}</dd>
        </div>
        {drawer.back === '0' ? null : (
          <div>
            <dt>{say('Cash given back')}</dt>
            <dd>−{show(drawer.back)}</dd>
          </div>
        )}
        {drawer.off === '0' ? null : (
          <div>
            <dt>{say('Counted differently')}</dt>
            <dd>{(drawer.off.startsWith('-') ? '' : '+') + signed(drawer.off)}</dd>
          </div>
        )}
        <div className="all">
          <dt>{say(closed ? 'Left in the drawer' : 'Should be in the drawer')}</dt>
          <dd>{signed(drawer.has)}</dd>
        </div>
      </dl>
      {drawer.counts.length ? (
        <ul className="till-counts">
          {drawer.counts.map((one, at) => (
            <li key={`${one.atMs}-${at}`}>
              <span>
                {one.by === null
                  ? say('{time}, you counted {amount}', { time: clockTime(Number(one.atMs)), amount: show(one.counted) })
                  : named(
                      say('{time}, {who} counted {amount}', { time: clockTime(Number(one.atMs)), who: WHO, amount: show(one.counted) }),
                      [one.by],
                    )}
              </span>
              <b>{offSays(one.off, m)}</b>
              {one.off === '0' ? null : <small>{sinceSays(begins(at), one.hands, m)}</small>}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
/** The owner's own count, which closes the drawer with the day. The difference stands there before they press. */
export function CountToClose({
  drawer,
  busy,
  set,
  typed,
}: {
  drawer: DrawerDay;
  busy: boolean;
  typed: string;
  set(to: string, last: string): void;
}): JSX.Element {
  const m = useShopMoney(),
    amount = m.counted(typed),
    off = amount ? sub(amount, drawer.has) : null,
    from = drawer.counts.at(-1)?.atMs ?? drawer.openedMs;
  return (
    <div className="till-form">
      <Field label={'Counted in the drawer'} value={typed} busy={busy} set={(to) => set(to, drawer.last)} />
      <Typed value={typed} set={(to) => set(to, drawer.last)} busy={busy} none />
      {off ? (
        <p role="status">{off === '0' ? `${offSays(off, m)}.` : sinceSays(from, drawer.since, m, `${offSays(off, m)}. `, '.')}</p>
      ) : null}
    </div>
  );
}
export const countOf = (amount: string | null, last: string): Pick<Counted, 'counted' | 'last'> | null =>
  amount ? { counted: amount, last } : null;
