/** The shop's book: what came and went since the last close, whether every rupiah of it is explained, and the days that are closed. */
import { useCallback, useState, type JSX } from 'react';
import { clockTime, dayDate } from '../../../../shared/time.ts';
import { sub } from '../../../base/dec.ts';
import { rupiah } from '../../../base/rupiah.ts';
import type { Book, BookDay, Gap, ShopPart } from '../../../plug/rooms/shop.ts';
import { keep } from '../../columns/paper.tsx';
import { Sum, useAsked, useOne } from '../family.tsx';
import { CashOf, CountToClose, countOf, DrawerLines, signed } from './cash.tsx';
import { NewGuests } from './guests.tsx';

const sales = (n: string): string => (n === '1' ? '1 sale' : `${n} sales`);
/** Where the shop's rupiah lie. Nothing pays them out, so nothing here says when that would be. */
export const Held = ({ all, checked }: { all: string | null | undefined; checked: boolean }): JSX.Element | null =>
  all && all !== '0' ? (
    <p>
      {checked ? `${rupiah(all)} of yours is at the payment partner.` : `Your book shows ${rupiah(all)} in sales after refunds.`} Nothing
      has been paid out to a bank account.
    </p>
  ) : null;
function Lines({ day }: { day: BookDay }): JSX.Element {
  return (
    <dl className="till-sums">
      <div>
        <dt>{day.cash ? `QRIS · ${sales(day.sales)}` : sales(day.sales)}</dt>
        <dd>{rupiah(day.gross)}</dd>
      </div>
      <div>
        <dt>Fee</dt>
        <dd>{rupiah(day.fee)}</dd>
      </div>
      <div>
        <dt>Given back</dt>
        <dd>{rupiah(day.back)}</dd>
      </div>
      {day.guests && day.guests !== '0' ? (
        <div>
          <dt>New guests</dt>
          <dd>{rupiah(day.guests)}</dd>
        </div>
      ) : null}
    </dl>
  );
}
/** "…b94afc": the end of the number that stands on the receipt. */
function Unexplained({ gap }: { gap: Gap }): JSX.Element {
  // Refunds are negative in the book. Compare how much was refunded, not the net balance.
  const refund = (gap.ours ?? gap.theirs)?.startsWith('-'),
    diff = (BigInt(gap.ours ?? '0') - BigInt(gap.theirs ?? '0')) * (refund ? -1n : 1n),
    amount = rupiah(String(diff < 0n ? -diff : diff)),
    kind = refund ? 'Refund' : 'Sale';
  let why: string;
  if (gap.ours === null) why = `Only the partner shows this ${amount} ${refund ? 'refund' : 'sale'}.`;
  else if (gap.theirs === null) why = `The partner hasn’t listed this ${amount} ${refund ? 'refund' : 'sale'}.`;
  else if (refund) why = diff > 0n ? `The partner shows ${amount} less refunded.` : `The partner shows ${amount} more refunded.`;
  else why = diff > 0n ? `${amount} is missing at the partner.` : `The partner shows ${amount} more than your book.`;
  return (
    <li>
      <b>
        {kind} …{gap.receipt.slice(-6)}
      </b>{' '}
      {why}
    </li>
  );
}
function Open({ engine, book, again }: { engine: ShopPart; book: Book; again(): Promise<unknown> }): JSX.Element {
  const { open, gaps } = book,
    { busy, bad, run, hush } = useOne(),
    // One number until the day is closed, so a second press after a lost answer closes the same one.
    [id, next] = useState(() => crypto.randomUUID()),
    [typed, type] = useState(''),
    [from, begin] = useState(''),
    count = countOf(typed, from),
    empty = !open.cash && open.sales === '0' && open.back === '0' && (open.guests ?? '0') === '0',
    // Right after closing, a big "Rp 0" reads like a loss. So the day that was just closed stays until something new comes in.
    closed = empty && gaps?.length === 0 ? book.days[0] : undefined,
    day = closed ?? open;
  return (
    <>
      <header>
        <h2>{closed ? `Day ${closed.no}, closed` : book.days.length ? 'Since you last closed' : 'Not closed yet'}</h2>
        {day.cash ? (
          <div className="till-two">
            <div>
              <Sum>{signed(day.net)}</Sum>
              <p>QRIS</p>
            </div>
            <div>
              <Sum>{signed(sub(day.cash.gross, day.cash.back))}</Sum>
              <p>Cash</p>
            </div>
          </div>
        ) : (
          <Sum>{signed(day.net)}</Sum>
        )}
      </header>
      <Lines day={day} />
      {day.cash ? <DrawerLines drawer={day.cash} closed={!!closed} /> : null}
      {open.cash ? (
        <CountToClose
          drawer={open.cash}
          busy={!!busy}
          typed={typed}
          set={(to, last) => {
            hush();
            // A sale from here on is no part of what they are counting.
            if (typed === '') begin(last);
            type(to);
          }}
        />
      ) : null}
      {gaps === null ? (
        <p role="status">
          The payment partner doesn’t answer right now, so nobody can check this. Keep the book open to retry automatically.
        </p>
      ) : gaps.length ? (
        <div role="alert">
          <p>The day stays open. This page checks again automatically.</p>
          <ul className="till-gaps">
            {gaps.map((gap) => (
              <Unexplained key={gap.receipt} gap={gap} />
            ))}
          </ul>
        </div>
      ) : empty ? (
        <p role="status">Nothing has come in since.</p>
      ) : (
        <p role="status">Every rupiah matches the partner’s statement.</p>
      )}
      {bad ? <p role="alert">{bad}</p> : null}
      <button
        type="button"
        className="press"
        disabled={empty || !gaps || gaps.length > 0 || (!!open.cash && !count) || !!busy}
        onClick={() =>
          void run('close', async () => {
            try {
              await engine.closeDay(id, count ?? undefined);
              next(crypto.randomUUID());
            } finally {
              type('');
              await again();
            }
          })
        }
      >
        {busy ? 'Closing…' : 'Close the day'}
      </button>
    </>
  );
}
const WEEK_MS = 7 * 86_400_000;
export function BookPage({ engine, shop, back }: { engine: ShopPart; shop: string; back(): void }): JSX.Element {
  const asked = useAsked(
      useCallback(() => engine.book(), [engine]),
      10_000,
    ),
    came = useAsked(
      useCallback(() => engine.guests(), [engine]),
      10_000,
    ),
    // What is older is on the page of its own.
    lately = (came.is?.guests ?? []).filter((one) => Number(one.atMs) > Date.now() - WEEK_MS),
    [said, tell] = useState(''),
    book = asked.is,
    save = (of: Parameters<ShopPart['file']>[0]): void => void keep(engine.file(of, shop), tell);
  if (!book)
    return (
      <>
        <p role="status">{asked.lost === null ? 'Opening your book…' : 'Can’t read your book right now. Keep this page open.'}</p>
        <button type="button" className="till-back" onClick={back}>
          Back to the till
        </button>
      </>
    );
  return (
    <>
      <Open engine={engine} book={book} again={asked.again} />
      {book.gaps?.length === 0 && asked.lost === null ? <Held all={book.held} checked /> : null}
      <NewGuests guests={lately} />
      {book.days.length ? (
        <section aria-label="Closed days">
          <ul className="till-staff">
            {book.days.map((day) => (
              <li key={day.no}>
                <button type="button" aria-label={`Save day ${day.no} as a file`} onClick={() => save({ day: day.no! })}>
                  <b>
                    Day {day.no} · {dayDate(Number(day.closedMs))}, {clockTime(Number(day.closedMs))}
                  </b>
                  <span>
                    {signed(day.net)} · {sales(day.sales)}
                    {day.cash ? <CashOf drawer={day.cash} /> : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <div className="till-files">
        <button type="button" className="till-back" onClick={() => save({ month: 'this' })}>
          Save this month
        </button>
        <button type="button" className="till-back" onClick={() => save({ month: 'last' })}>
          Save last month
        </button>
      </div>
      {said ? <p role="status">{said}</p> : null}
      <button type="button" className="till-back" onClick={back}>
        Back to the till
      </button>
    </>
  );
}
