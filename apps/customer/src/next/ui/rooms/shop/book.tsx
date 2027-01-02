/** The shop's book: what came and went since the last close, whether every rupiah of it is explained, and the days that are closed. */
import { useCallback, useEffect, useMemo, useState, type JSX } from 'react';
import { clockTime, dayDate } from '../../../../shared/time.ts';
import { add, sub } from '../../../base/dec.ts';
import type { Book, BookDay, DrawerDay, Gap, Gave, ShopPart, ShopSale } from '../../../plug/rooms/shop.ts';
import { keep } from '../../columns/paper.tsx';
import { Sum, useAsked, useOne } from '../family.tsx';
import { CashOf, CountToClose, countOf, DrawerLines } from './cash.tsx';
import { GaveIt } from './back.tsx';
import { NewGuests } from './guests.tsx';
import { useShopMoney, type ShopMoney } from './money.tsx';
import { named, WHO } from './who.tsx';

const sales = (n: string, { say }: ShopMoney): string => (n === '1' ? say('1 sale') : say('{n} sales', { n }));
/** Where the shop's rupiah lie. Nothing pays them out, so nothing here says when that would be. Dollars lie in the owner's own wallet, which says so itself. */
export function Held({ all, checked }: { all: string | null | undefined; checked: boolean }): JSX.Element | null {
  const { usd, say, show } = useShopMoney();
  return all && all !== '0' && !usd ? (
    <p>
      {checked
        ? say('{amount} of yours is at the payment partner. Nothing has been paid out.', { amount: show(all) })
        : say('Your book shows {amount} in sales after refunds. Nothing has been paid out.', { amount: show(all) })}
    </p>
  ) : null;
}
function Lines({ day }: { day: BookDay }): JSX.Element {
  const m = useShopMoney(),
    { say, show } = m;
  return (
    <dl className="till-sums">
      <div>
        <dt>{day.cash ? `${m.came} · ${sales(day.sales, m)}` : sales(day.sales, m)}</dt>
        <dd>{show(day.gross)}</dd>
      </div>
      <div>
        <dt>{say('Fee')}</dt>
        <dd>{show(day.fee)}</dd>
      </div>
      <div>
        <dt>{say('Given back')}</dt>
        <dd>{show(day.back)}</dd>
      </div>
      {day.guests && day.guests !== '0' ? (
        <div>
          <dt>{say('New guests')}</dt>
          <dd>{show(day.guests)}</dd>
        </div>
      ) : null}
      {day.reversed && day.reversed !== '0' ? (
        <div>
          <dt>{say('Reversed sales')}</dt>
          <dd>{show(day.reversed)}</dd>
        </div>
      ) : null}
    </dl>
  );
}
/** "…b94afc": the end of the number that stands on the receipt. */
function Unexplained({ gap }: { gap: Gap }): JSX.Element {
  const { usd, show, say } = useShopMoney();
  if (usd)
    return gap.ours === null ? (
      <li>{say('Something went back that isn’t whole cents. Receipt …{end}', { end: gap.receipt.slice(-6) })}</li>
    ) : (
      <li>
        {say('{amount} that we wrote down as paid isn’t in the shop’s wallet any more. Receipt …{end}', {
          amount: show(gap.ours),
          end: gap.receipt.slice(-6),
        })}
      </li>
    );
  // Refunds are negative in the book. Compare how much was refunded, not the net balance.
  const refund = (gap.ours ?? gap.theirs)?.startsWith('-'),
    diff = (BigInt(gap.ours ?? '0') - BigInt(gap.theirs ?? '0')) * (refund ? -1n : 1n),
    amount = show(String(diff < 0n ? -diff : diff)),
    kind = say(gap.reversed ? 'Reversal' : refund ? 'Refund' : 'Sale');
  let why: string;
  if (gap.reversed)
    why =
      gap.ours === null
        ? say('Only the partner shows this {amount} reversal.', { amount })
        : gap.theirs === null
          ? say('The partner hasn’t listed this {amount} reversal.', { amount })
          : diff > 0n
            ? say('The partner shows {amount} less reversed.', { amount })
            : say('The partner shows {amount} more reversed.', { amount });
  else if (gap.ours === null)
    why = refund
      ? say('Only the partner shows this {amount} refund.', { amount })
      : say('Only the partner shows this {amount} sale.', { amount });
  else if (gap.theirs === null)
    why = refund
      ? say('The partner hasn’t listed this {amount} refund.', { amount })
      : say('The partner hasn’t listed this {amount} sale.', { amount });
  else if (refund)
    why =
      diff > 0n
        ? say('The partner shows {amount} less refunded.', { amount })
        : say('The partner shows {amount} more refunded.', { amount });
  else
    why =
      diff > 0n
        ? say('{amount} is missing at the partner.', { amount })
        : say('The partner shows {amount} more than your book.', { amount });
  return (
    <li>
      <b>
        {kind} …{gap.receipt.slice(-6)}
      </b>{' '}
      {why}
    </li>
  );
}
/** Who gave back what, and who had asked for it: what the owner reads in the evening. And which sales the partner took back. */
function GaveBack({ gave }: { gave: readonly Gave[] }): JSX.Element | null {
  const { say, show, date } = useShopMoney(),
    title = say(gave.some((one) => one.reversed) ? 'Given back or reversed, last 7 days' : 'Given back, last 7 days');
  return gave.length ? (
    <section aria-label={title}>
      <h3>{title}</h3>
      <ul className="till-new">
        {gave.map((one) => (
          <li key={one.id}>
            <span>
              <b>{one.what || say('Sale')}</b>
              <small>
                {date(dayDate(Number(one.atMs)), Number(one.atMs))}, {clockTime(Number(one.atMs))}
                {one.cash ? ` · ${say('cash')}` : null}
                {one.of ? ` · …${one.of.slice(-6)}` : null}
              </small>
            </span>
            <span>
              <b>{show(one.minor)}</b>
              <small>{one.reversed ? say('reversed') : <GaveIt by={one.by} asked={one.asked} />}</small>
            </span>
          </li>
        ))}
      </ul>
    </section>
  ) : null;
}
/** Paid a moment ago and not confirmed yet, so it is in no day: cents, or null. */
function justPaid(all: readonly ShopSale[]): string | null {
  const some = all.filter((one) => one.onWay === 'received' && !one.arrivedMs);
  return some.length ? add('0', ...some.map((one) => one.minor)) : null;
}
function Open({
  engine,
  book,
  coming,
  again,
}: {
  engine: ShopPart;
  book: Book;
  coming: string | null;
  again(): Promise<unknown>;
}): JSX.Element {
  const { open, gaps } = book,
    going = book.going && book.going !== '0' ? book.going : null,
    { busy, bad, run, hush } = useOne(),
    // One number until the day is closed, so a second press after a lost answer closes the same one.
    [id, next] = useState(() => crypto.randomUUID()),
    [typed, type] = useState(''),
    [from, begin] = useState(''),
    m = useShopMoney(),
    { say, heard, usd, signed, show } = m,
    count = countOf(m.counted(typed), from),
    empty = !open.cash && open.sales === '0' && open.back === '0' && (open.guests ?? '0') === '0' && (open.reversed ?? '0') === '0',
    // Right after closing, a big "Rp 0" reads like a loss. So the day that was just closed stays until something new comes in.
    closed = empty && gaps?.length === 0 ? book.days[0] : undefined,
    day = closed ?? open;
  return (
    <>
      <header>
        <h2>
          {closed ? say('Day {n}, closed', { n: closed.no ?? '' }) : say(book.days.length ? 'Since you last closed' : 'Not closed yet')}
        </h2>
        {day.cash ? (
          <div className="till-two">
            <div>
              <Sum>{signed(day.net)}</Sum>
              <p>{m.came}</p>
            </div>
            <div>
              <Sum>{signed(sub(day.cash.gross, day.cash.back))}</Sum>
              <p>{say('Cash')}</p>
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
          {usd
            ? say(
                'The incoming payments of the shop’s wallet can’t be read right now, so this can’t be checked. Keep the book open to retry automatically.',
              )
            : say('The payment partner isn’t responding, so this can’t be checked. Keep the book open to retry automatically.')}
        </p>
      ) : gaps.length ? (
        <div role="alert">
          <p>{say('The day stays open. This page checks again automatically.')}</p>
          <ul className="till-gaps">
            {gaps.map((gap) => (
              <Unexplained key={`${gap.receipt} ${!!gap.reversed}`} gap={gap} />
            ))}
          </ul>
        </div>
      ) : going ? (
        <p role="status">{say('A refund of {amount} isn’t finished yet. You can close the day once it is.', { amount: show(going) })}</p>
      ) : !empty ? (
        <p role="status">
          {say(usd ? 'Every cent matches what came to the shop’s wallet.' : 'Every rupiah matches the partner’s statement.')}
        </p>
      ) : coming ? null : (
        <p role="status">{say('Nothing has come in since.')}</p>
      )}
      {coming ? (
        <p role="status">
          {empty
            ? say('{amount} received. It counts once it’s confirmed.', { amount: show(coming) })
            : say('{amount} received and not confirmed yet. If you close before it is, it goes into the next day.', {
                amount: show(coming),
              })}
        </p>
      ) : null}
      {bad ? <p role="alert">{heard(bad, 'Not closed yet. Press again: it stays one day.')}</p> : null}
      <button
        type="button"
        className="press"
        disabled={empty || !!going || !gaps || gaps.length > 0 || (!!open.cash && !count) || !!busy}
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
        {say(busy ? 'Closing…' : 'Close the day')}
      </button>
    </>
  );
}
/** What the drawer says of nobody is the owner's, which only the owner reads as "you". */
function readByManager(book: Book, owner: string): Book {
  const hands = (all: DrawerDay['since']): DrawerDay['since'] => all.map((one) => ({ ...one, by: one.by ?? owner })),
    day = (one: BookDay): BookDay => ({
      ...one,
      cash: one.cash && {
        ...one.cash,
        openedBy: one.cash.openedBy ?? owner,
        since: hands(one.cash.since),
        counts: one.cash.counts.map((count) => ({ ...count, by: count.by ?? owner, hands: hands(count.hands) })),
      },
    });
  return { ...book, open: day(book.open), days: book.days.map(day) };
}
const WEEK_MS = 7 * 86_400_000;
export function BookPage({
  engine,
  shop,
  sales: sold,
  owns,
  back,
}: {
  engine: ShopPart;
  /** A manager reads nothing of the offers. */ owns: boolean;
  shop: string;
  sales: readonly ShopSale[];
  back(): void;
}): JSX.Element {
  const m = useShopMoney(),
    { say, heard, signed } = m,
    [waits, wait] = useState(false),
    asked = useAsked(
      useCallback(() => engine.book(), [engine]),
      waits ? 3_000 : 10_000,
    ),
    came = useAsked(
      useCallback(async () => (owns ? engine.guests() : null), [engine, owns]),
      10_000,
    ),
    // What is older is on the page of its own.
    lately = (came.is?.guests ?? []).filter((one) => Number(one.atMs) > Date.now() - WEEK_MS),
    [said, tell] = useState(''),
    book = useMemo(() => (owns || !asked.is ? asked.is : readByManager(asked.is, say('Owner'))), [owns, asked.is, say]),
    save = (of: Parameters<ShopPart['file']>[0]): void => void keep(engine.file(of, shop), tell);
  // Somebody stands there and wants to close, so a refund on its way is looked at more often.
  useEffect(() => wait(!!book?.going && book.going !== '0'), [book]);
  if (!book)
    return (
      <>
        <p role="status">{say(asked.lost === null ? 'Opening your book…' : 'Can’t read your book right now. Keep this page open.')}</p>
        <button type="button" className="till-back" onClick={back}>
          {say('Back to the till')}
        </button>
      </>
    );
  return (
    <>
      <Open engine={engine} book={book} coming={justPaid(sold)} again={asked.again} />
      {book.gaps?.length === 0 && asked.lost === null ? <Held all={book.held} checked /> : null}
      <NewGuests guests={lately} />
      <GaveBack gave={book.gave ?? []} />
      {book.days.length ? (
        <section aria-label={say('Closed days')}>
          <ul className="till-staff">
            {book.days.map((day) => (
              <li key={day.no}>
                <button
                  type="button"
                  aria-label={say('Save day {n} as a file', { n: day.no ?? '' })}
                  onClick={() => save({ day: day.no! })}
                >
                  <b>
                    {say('Day {n}', { n: day.no ?? '' })} · {m.date(dayDate(Number(day.closedMs)), Number(day.closedMs))},{' '}
                    {clockTime(Number(day.closedMs))}
                  </b>
                  <span>
                    {signed(day.net)} · {sales(day.sales, m)}
                    {day.by ? <span> · {named(say('closed by {who}', { who: WHO }), [day.by])}</span> : null}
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
          {say('Save this month')}
        </button>
        <button type="button" className="till-back" onClick={() => save({ month: 'last' })}>
          {say('Save last month')}
        </button>
      </div>
      {said ? <p role="status">{heard(said, 'The file can’t be made right now.')}</p> : null}
      <button type="button" className="till-back" onClick={back}>
        {say('Back to the till')}
      </button>
    </>
  );
}
