/** Selling for rupiah: one price, one shop code that is paid once, and what came in. The shop reads of no other money anywhere. */
import { useCallback, useState, type ComponentType, type JSX, type ReactNode } from 'react';
import { clockTime, dayIn } from '../../../../shared/time.ts';
import { add } from '../../../base/dec.ts';
import { rupiah, wholeRupiah } from '../../../base/rupiah.ts';
import type { RupiahSale, RupiahTill, TillPart } from '../../../plug/rooms/till.ts';
import { ReceiptNo, Sum, useAsked, useOne } from '../family.tsx';
import type { ScreenProps } from '../screen.ts';
import { TestMoney } from '../test-money.tsx';
import { Code } from './ticket.tsx';
import './till.css';

/** Where the rupiah side of the till lives: its form, and each of its sales. */
export const inRupiah = (at: string): boolean => at === 'rp' || at.startsWith('rp/');
const Choice = ({ on, to }: { on: 'USD' | 'IDR'; to(where: string): void }): JSX.Element => (
  <div className="till-in" role="radiogroup" aria-label="Price in">
    <button type="button" role="radio" aria-checked={on === 'USD'} onClick={() => to('')}>
      Dollars
    </button>
    <button type="button" role="radio" aria-checked={on === 'IDR'} onClick={() => to('rp')}>
      Rupiah
    </button>
  </div>
);
/** In the form for dollars. Nothing stands there until somebody answers who pays shops in rupiah. */
export function PriceIn({ part, to }: { part: RupiahTill; to(where: string): void }): JSX.Element | null {
  const asked = useAsked(part.day, null);
  return asked.is ? <Choice on="USD" to={to} /> : null;
}

type Day = Awaited<ReturnType<RupiahTill['day']>>;
type Box = ComponentType<{ className?: string; label?: string; children: ReactNode }>;
interface Props extends Pick<ScreenProps<TillPart>, 'at' | 'to'> {
  readonly part: RupiahTill;
  /** The laptop and the phone each have their own. */ readonly pane: Box;
}
export function Rupiah({ part, at, to, pane: Pane }: Props): JSX.Element {
  const id = at.slice(3),
    [waits, wait] = useState(true),
    asked = useAsked(
      useCallback(async () => {
        const day = await part.day();
        wait(!!id && !day?.sales.find((one) => one.id === id)?.arrivedMs);
        return day;
      }, [part, id]),
      waits && id ? 2_000 : 10_000,
    ),
    day = asked.is,
    sure = asked.lost === null && !!day?.checked;
  return (
    <>
      <Pane className="till-box" label="Take a payment">
        <div className="till">
          {day === null ? (
            <p role="status">Rupiah can’t be taken here yet.</p>
          ) : !id ? (
            <Form part={part} to={to} />
          ) : day === undefined ? (
            <p role="status">{asked.lost === null ? 'Checking the sale…' : 'Can’t check this sale right now. Keep this page open.'}</p>
          ) : (
            <Sale sale={day.sales.find((one) => one.id === id)} sure={sure} to={to} />
          )}
        </div>
      </Pane>
      {day?.sales.some(isToday) ? (
        <Pane className="till-box">
          <TodayInRupiah day={day} sure={sure} to={to} />
        </Pane>
      ) : null}
    </>
  );
}

function Form({ part, to }: Pick<Props, 'part' | 'to'>): JSX.Element {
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
    await part.sell({ id, minor, what });
    to('rp/' + id);
  };
  return (
    <>
      <TestMoney />
      <header>
        <h2>Take a payment</h2>
        <p>Your customer scans one code. You get rupiah.</p>
      </header>
      <Choice on="IDR" to={to} />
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
          {busy ? 'Making code…' : minor ? 'Show code for ' + rupiah(minor) : 'Show code'}
        </button>
      </form>
    </>
  );
}

function Sale({ sale, sure, to }: { sale: RupiahSale | undefined; sure: boolean; to(where: string): void }): JSX.Element {
  const next = (
    <button type="button" className="press" onClick={() => to('rp')}>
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
  const { minor, what, code, arrivedMs, receipt } = sale;
  return (
    <>
      <TestMoney />
      {arrivedMs ? (
        <>
          <section className="till-receipt" role="status">
            <h2 className="till-paid long">{rupiah(minor)} received</h2>
            {what ? <bdi>{what}</bdi> : null}
            <p>{clockTime(Number(arrivedMs))}</p>
            {receipt ? (
              <p>
                <ReceiptNo of={receipt} />
              </p>
            ) : null}
          </section>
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
          <Code url={code} words="Your customer scans this in Pay. It can be paid once." copy="Copy code" />
          <button type="button" className="till-back" onClick={() => to('rp')}>
            New sale
          </button>
        </>
      )}
    </>
  );
}

const isToday = (one: RupiahSale): boolean => dayIn(Number(one.arrivedMs ?? one.madeMs)) === dayIn(Date.now());
function TodayInRupiah({ day, sure, to }: { day: NonNullable<Day>; sure: boolean; to(where: string): void }): JSX.Element {
  const lines = day.sales.filter(isToday),
    paid = lines.filter((one) => one.arrivedMs !== null),
    // A hundred are read, so a busier day than that isn't all here.
    partly = lines.length >= 100;
  return (
    <section className="till-today" aria-label="Today">
      <header>
        <h2>{partly ? 'Newest today' : 'Today'}</h2>
        <Sum>{rupiah(add('0', ...paid.map((one) => one.minor)))}</Sum>
        <p>{paid.length === 1 ? '1 sale' : `${paid.length} sales`}</p>
        {sure ? null : <p role="status">Couldn’t check just now. A new payment can be missing here.</p>}
      </header>
      <ul>
        {lines.map((one) => (
          <li key={one.id}>
            <button type="button" onClick={() => to('rp/' + one.id)}>
              <time>{clockTime(Number(one.arrivedMs ?? one.madeMs))}</time>
              <span>
                <b>{one.what || 'Sale'}</b>
                <small>{one.arrivedMs ? 'received' : 'not paid yet'}</small>
              </span>
              <strong className={one.arrivedMs ? undefined : 'open'}>{rupiah(one.minor)}</strong>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
