/** Cash at the till: what the customer hands over and gets back, and a drawer that is opened in the morning and counted whenever somebody leaves it. */
import { useState, type JSX } from 'react';
import { clockTime } from '../../../../shared/time.ts';
import { sub } from '../../../base/dec.ts';
import { rupiah, wholeRupiah } from '../../../base/rupiah.ts';
import type { CashKept, CashTaken, Counted, Drawer, DrawerDay, ShopDay, ShopPart, ShopSale } from '../../../plug/rooms/shop.ts';
import { Sum, useOne } from '../family.tsx';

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
export function notesFor(minor: string): string[] {
  const price = BigInt(minor),
    up = [10_000n, 20_000n, 50_000n, 100_000n].map((note) => ((price + note - 1n) / note) * note);
  return [...new Set(up)]
    .filter((one) => one > price)
    .sort((a, b) => (a < b ? -1 : 1))
    .slice(0, 3)
    .map(String);
}
/** An empty drawer is counted too. */
const counted = (typed: string): string | null => (typed.trim() === '0' ? '0' : wholeRupiah(typed));

function Field({ label, value, set, busy }: { label: string; value: string; set(to: string): void; busy: boolean }): JSX.Element {
  return (
    <label>
      {label}
      <span className="till-amount">
        <span aria-hidden>Rp</span>
        <input
          aria-label={`${label} in rupiah`}
          inputMode="numeric"
          placeholder="0"
          autoComplete="off"
          maxLength={16}
          autoFocus={matchMedia('(pointer: fine)').matches}
          disabled={busy}
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      </span>
    </label>
  );
}
const WHOLE = 'Use whole rupiah, without cents.';

function OpenDrawer({ till: { engine, staff, again } }: { till: CashTill }): JSX.Element {
  const [typed, type] = useState(''),
    // One number until it is open, so a second press after a lost answer opens it once.
    [id, next] = useState(() => crypto.randomUUID()),
    { busy, bad, run, hush } = useOne(),
    amount = counted(typed);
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
      <p>Count the drawer before the first cash of the day.</p>
      <Field
        label="In the drawer now"
        value={typed}
        busy={!!busy}
        set={(to) => {
          hush();
          next(crypto.randomUUID());
          type(to);
        }}
      />
      {typed && !amount ? <p role="alert">{WHOLE}</p> : null}
      {bad ? <p role="alert">{bad}</p> : null}
      <button className="press" disabled={!amount || !!busy}>
        {busy ? 'Opening…' : 'Open the drawer'}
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
    given = typed === '' ? minor : wholeRupiah(typed),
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
        <Sum>{rupiah(minor)}</Sum>
        <p>{what ? <bdi>{what}</bdi> : 'In cash'}</p>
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
            <span>Customer gives</span>
            {[minor, ...notesFor(minor)].map((note) => (
              <button key={note} type="button" aria-pressed={given === note} disabled={!!busy} onClick={() => pick(note)}>
                <b>{note === minor ? 'Exact' : rupiah(note)}</b>
              </button>
            ))}
          </div>
          <Field label="Or another amount" value={typed} busy={!!busy} set={pick} />
          {typed && !given ? <p role="alert">{WHOLE}</p> : null}
          {short ? <p role="alert">{rupiah(sub(minor, given))} is still missing.</p> : null}
          <p className="till-change" role="status">
            <span>Change</span>
            <strong>{change ? rupiah(change) : '–'}</strong>
          </p>
          {bad ? <p role="alert">{bad}</p> : null}
          <button className="press" disabled={!change || !!busy}>
            {busy ? 'Writing it down…' : 'Cash received'}
          </button>
        </form>
      ) : (
        <OpenDrawer till={till} />
      )}
      <button type="button" className="till-back" disabled={!!busy} onClick={back}>
        Back
      </button>
    </>
  );
}

/** One sale that was paid in cash, for whoever hands out the change. */
export function CashReceipt({ sale, engine }: { sale: ShopSale; engine: ShopPart }): JSX.Element | null {
  const { busy, bad, run } = useOne(),
    { id, minor, what, by, cash, madeMs } = sale;
  if (!cash) return null;
  const change = sub(cash.given, minor);
  return (
    <section className="till-receipt" role="status">
      <h2 className="till-paid long">{rupiah(minor)} in cash</h2>
      {what ? <bdi>{what}</bdi> : null}
      <p>{[clockTime(Number(madeMs)), by].filter(Boolean).join(' · ')}</p>
      {cash.why ? (
        <>
          <p role="alert">This isn’t in the book. {cash.why}</p>
          {bad ? <p role="alert">{bad}</p> : null}
          <button type="button" className="press" disabled={!!busy} onClick={() => void run('again', () => engine.settle(id, 'again'))}>
            {busy ? 'Writing it down…' : 'Write it down again'}
          </button>
          <button
            type="button"
            className="till-back"
            disabled={!!busy}
            onClick={() => void run('out', () => engine.settle(id, 'leave out'))}
          >
            Leave it out
          </button>
        </>
      ) : (
        <>
          <p className="till-change">
            <span>Change from {rupiah(cash.given)}</span>
            <strong>{rupiah(change)}</strong>
          </p>
          {cash.waits ? <p>No answer from the shop’s book yet. It is kept here and goes in by itself, once.</p> : null}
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
    amount = counted(typed),
    off = waiting || !!busy;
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
        <h2>End your shift</h2>
        <p>Count the drawer, so that whatever happens after you isn’t yours.</p>
      </header>
      <form
        className="till-form"
        onSubmit={(e) => {
          e.preventDefault();
          end(false);
        }}
      >
        <Field
          label="In the drawer now"
          value={typed}
          busy={!!busy}
          set={(to) => {
            hush();
            tell(false);
            next(crypto.randomUUID());
            // A sale from here on is no part of what they are counting.
            if (typed === '') begin(drawer.last);
            type(to);
          }}
        />
        {typed && !amount ? <p role="alert">{WHOLE}</p> : null}
        {wrong ? <p role="alert">That doesn’t match the book. Count once more, or leave it: the owner sees the difference.</p> : null}
        {waiting ? <p role="alert">Cash on this phone isn’t in the book yet. Your shift can end as soon as it is.</p> : null}
        {bad ? <p role="alert">{bad}</p> : null}
        {wrong ? (
          <button type="button" className="press" disabled={off} onClick={() => end(true)}>
            {busy ? 'Ending…' : `${rupiah(amount ?? '0')} is right, end my shift`}
          </button>
        ) : (
          <button className="press" disabled={!amount || off}>
            {busy ? 'Ending…' : 'Count and end my shift'}
          </button>
        )}
      </form>
      <button type="button" className="till-back" disabled={off} onClick={() => void run('leave', leave)}>
        End it without counting
      </button>
      <button type="button" className="till-back" disabled={!!busy} onClick={back}>
        Back to the till
      </button>
    </>
  );
}

/** "Rp 5,000 missing", "Rp 2,000 too much", or that it fits. */
const offSays = (off: string): string =>
  off === '0' ? 'Right to the rupiah' : off.startsWith('-') ? `${rupiah(off.slice(1))} missing` : `${rupiah(off)} too much`;
/** Who had the drawer, by what they took and gave back. */
const whoHad = (hands: DrawerDay['since']): string =>
  hands.length
    ? hands
        .map(({ by, minor }) => `${by ?? 'you'} ${minor.startsWith('-') ? `gave back ${rupiah(minor.slice(1))}` : `took ${rupiah(minor)}`}`)
        .join(', ')
    : 'nobody sold in cash';

export const signed = (whole: string): string => (whole.startsWith('-') ? '−' + rupiah(whole.slice(1)) : rupiah(whole));
/** One closed day's cash, beside what came by phone. */
export const CashOf = ({ drawer }: { drawer: DrawerDay }): JSX.Element => (
  <small>
    Cash {signed(sub(drawer.gross, drawer.back))} · {offSays(drawer.off)}
  </small>
);
/** The cash of a day that is open or closed, and each count with whoever had the drawer before it. */
export function DrawerLines({ drawer, closed }: { drawer: DrawerDay; closed: boolean }): JSX.Element {
  const begins = (at: number): string => drawer.counts[at - 1]?.atMs ?? drawer.openedMs;
  return (
    <section aria-label="Cash">
      <dl className="till-sums">
        <div>
          <dt>
            Opened {clockTime(Number(drawer.openedMs))} by {drawer.openedBy ?? 'you'}
          </dt>
          <dd>{rupiah(drawer.float)}</dd>
        </div>
        <div>
          <dt>{drawer.sales === '1' ? '1 cash sale' : `${drawer.sales} cash sales`}</dt>
          <dd>{rupiah(drawer.gross)}</dd>
        </div>
        {drawer.back === '0' ? null : (
          <div>
            <dt>Cash given back</dt>
            <dd>−{rupiah(drawer.back)}</dd>
          </div>
        )}
        {drawer.off === '0' ? null : (
          <div>
            <dt>Counted differently</dt>
            <dd>{(drawer.off.startsWith('-') ? '' : '+') + signed(drawer.off)}</dd>
          </div>
        )}
        <div className="all">
          <dt>{closed ? 'Left in the drawer' : 'Should be in the drawer'}</dt>
          <dd>{signed(drawer.has)}</dd>
        </div>
      </dl>
      {drawer.counts.length ? (
        <ul className="till-counts">
          {drawer.counts.map((one, at) => (
            <li key={`${one.atMs}-${at}`}>
              <span>
                {clockTime(Number(one.atMs))}, {one.by ?? 'you'} counted {rupiah(one.counted)}
              </span>
              <b>{offSays(one.off)}</b>
              {one.off === '0' ? null : (
                <small>
                  Since {clockTime(Number(begins(at)))}: {whoHad(one.hands)}
                </small>
              )}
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
  const amount = counted(typed),
    off = amount ? sub(amount, drawer.has) : null,
    from = drawer.counts.at(-1)?.atMs ?? drawer.openedMs;
  return (
    <div className="till-form">
      <Field label="Counted in the drawer" value={typed} busy={busy} set={(to) => set(to, drawer.last)} />
      {typed && !amount ? <p role="alert">{WHOLE}</p> : null}
      {off ? (
        <p role="status">
          {offSays(off)}
          {off === '0' ? '.' : `. Since ${clockTime(Number(from))}: ${whoHad(drawer.since)}.`}
        </p>
      ) : null}
    </div>
  );
}
export const countOf = (typed: string, last: string): Pick<Counted, 'counted' | 'last'> | null => {
  const amount = counted(typed);
  return amount ? { counted: amount, last } : null;
};
