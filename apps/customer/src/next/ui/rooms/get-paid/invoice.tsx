/** An invoice for one customer: who it is for, its lines and the day it is due. Beside it, the page that its link opens. */
import { useRef, useState, type JSX } from 'react';
import { dayIn, MOST_LINES, readBill, type ReadBill, type TypedLine } from '../../../get-paid/bill.ts';
import { dayOf, sum } from '../../../get-paid/words.ts';
import { thereSays } from '../../../get-paid/there.ts';
import type { Came, Offer } from '../../../plug/rooms/get-paid.ts';
import { Meant } from '../../../speech/meant.tsx';
import { useSpeech } from '../../../speech/speech.ts';
import { Sum } from '../family.tsx';
import { No, useGo, useHere } from './kit.tsx';

type Invoice = NonNullable<Offer['invoice']>;
type Lines = Readonly<Invoice['lines']>;
/** As whoever pays reads them. What a seller wrote is theirs, and no word of the app. */
export const LinesOf = ({ lines }: { lines: Lines }): JSX.Element => (
  <dl className="gr-facts">
    {lines.map((l, i) => (
      <div key={`${i} ${l.words}`}>
        <dt translate="no">{l.words}</dt>
        <dd>{l.count === 1 ? sum(l.each) : `${l.count} × ${sum(l.each)}`}</dd>
      </div>
    ))}
  </dl>
);
type Billed = Pick<Offer, 'code' | 'got'> & { readonly invoice: Invoice };
type Arrivals = readonly Pick<Came, 'code' | 'final' | 'stray'>[];
/** Where an invoice stands: paid, once the network can't take it back, or until when it can be. Whether it is late, the clock says, as the service does. */
export function billSays({ code, got, invoice: { paid, dueAt } }: Billed, came: Arrivals, now = Date.now()): string {
  if (!paid) return Date.parse(dueAt) <= now ? 'Past due' : `Due ${dayOf(dueAt)}`;
  if (got === '0') return 'Refunded';
  // What came longer ago than this list goes back is final.
  return thereSays(!came.some((c) => c.code === code && !c.stray && !c.final));
}
/** The same for a list, behind the name of whoever it is for. */
export const billFor = (of: Billed, came: Arrivals): string => `${of.invoice.to} · ${billSays(of, came)}`;

interface Row extends TypedLine {
  readonly id: number;
}
const row = (id: number): Row => ({ id, words: '', count: '1', each: '' });
export function InvoicePage(): JSX.Element {
  const { engine, Box, to } = useHere(),
    { lang } = useSpeech(),
    // One form is one invoice, however often it is pressed and whatever happens to the answer.
    [opened] = useState(() => Date.now()),
    [whom, name] = useState(''),
    [rows, set] = useState<readonly Row[]>(() => [row(0)]),
    [day, until] = useState(() => dayIn(14)),
    next = useRef(1),
    { busy, no, run } = useGo(),
    read = readBill({ to: whom, lines: rows, day }, lang),
    change = (id: number, to: Partial<TypedLine>): void => set((all) => all.map((r) => (r.id === id ? { ...r, ...to } : r))),
    add = (): void => {
      const id = next.current++;
      set((all) => (all.length < MOST_LINES ? [...all, row(id)] : all));
    },
    make = (): void => {
      const { bill } = read;
      if (bill) void run(() => engine.make({ opened, ...bill })).then((offer) => offer && to(`link-${offer.id}`));
    };
  return (
    <div className="gr two">
      <div className="gr-col">
        <Box className="gr-main">
          <header className="gr-top">
            <button type="button" className="m-copy" onClick={() => to('')}>
              ← Get paid
            </button>
          </header>
          <form
            className="gr-bill"
            onSubmit={(e) => {
              e.preventDefault();
              make();
            }}
          >
            <h2 className="gr-asks">New invoice</h2>
            <label>
              <span>Who it’s for</span>
              <span className="rk-field">
                <input
                  value={whom}
                  maxLength={80}
                  autoComplete="off"
                  placeholder="Name or company"
                  onChange={(e) => name(e.target.value)}
                />
              </span>
            </label>
            <div
              className="gr-items"
              role="group"
              aria-label="What it’s for"
              // Enter goes on to the next line here. It never makes an invoice that isn't finished.
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
                e.preventDefault();
                if (rows.at(-1)!.words.trim() !== '') add();
              }}
            >
              <p aria-hidden>
                <span>What it’s for</span>
                <span>Quantity</span>
                <span>Price each</span>
              </p>
              {rows.map((r, i) => (
                <div key={r.id} className="gr-item">
                  <span className="rk-field">
                    <input
                      value={r.words}
                      maxLength={120}
                      autoComplete="off"
                      autoFocus={r.id > 0}
                      aria-label={`What line ${i + 1} is for`}
                      placeholder={i === 0 ? 'Your work or product' : 'Another item'}
                      onChange={(e) => change(r.id, { words: e.target.value })}
                    />
                  </span>
                  <span className="rk-field">
                    <span className="gr-qty" aria-hidden>
                      Qty
                    </span>
                    <input
                      value={r.count}
                      maxLength={4}
                      inputMode="numeric"
                      autoComplete="off"
                      aria-label={`Quantity of line ${i + 1}`}
                      onChange={(e) => change(r.id, { count: e.target.value })}
                    />
                  </span>
                  <span className="rk-field">
                    <span>$</span>
                    <input
                      value={r.each}
                      maxLength={20}
                      inputMode="decimal"
                      autoComplete="off"
                      aria-label={`Price of line ${i + 1}`}
                      onChange={(e) => change(r.id, { each: e.target.value })}
                    />
                  </span>
                  {rows.length > 1 ? (
                    <button
                      type="button"
                      className="m-copy"
                      aria-label={`Remove line ${i + 1}`}
                      onClick={() => set((all) => all.filter((one) => one.id !== r.id))}
                    >
                      ×
                    </button>
                  ) : null}
                  {read.reads[i]!.is === 'one' ? null : (
                    <div className="gr-meant">
                      <Meant of={read.reads[i]!} off={busy} pick={(each) => change(r.id, { each })} />
                    </div>
                  )}
                </div>
              ))}
              {rows.length < MOST_LINES ? (
                <button type="button" className="m-copy" onClick={add}>
                  Add a line
                </button>
              ) : null}
            </div>
            <label>
              <span>Due date</span>
              <span className="rk-field">
                <input type="date" value={day} min={dayIn(0)} onChange={(e) => until(e.target.value)} />
              </span>
            </label>
            <p className="rk-note">After this day the link can’t be paid any more.</p>
            <button type="submit" className="press" disabled={read.bill === null || busy}>
              {busy ? 'One moment' : read.amount === null ? 'Create invoice' : `Create invoice for ${sum(read.amount)}`}
            </button>
            {read.no === null ? null : (
              <p className="rk-note" role="status">
                {read.no}
              </p>
            )}
            <No words={no} />
          </form>
        </Box>
      </div>
      <div className="gr-col">
        <Seen read={read} whom={whom.trim()} />
      </div>
    </div>
  );
}
function Seen({ read: { title, amount, lines, dueAt }, whom }: { read: ReadBill; whom: string }): JSX.Element {
  const { Box } = useHere();
  return (
    <Box title="What your customer sees" className="gr-they">
      <div className={amount === null ? 'gr-page idea' : 'gr-page'}>
        <div className="gr-sum">
          <h2 translate="no">{title}</h2>
          <Sum>{amount === null ? '$–' : sum(amount)}</Sum>
          <p className="rk-note">
            {whom === '' ? 'Invoice' : `Invoice for ${whom}`}
            {dueAt === null ? '' : `. Due ${dayOf(new Date(dueAt).toISOString())}`}
          </p>
        </div>
        {lines.length > 0 ? <LinesOf lines={lines} /> : null}
        <span className="gr-hold" aria-hidden>
          {amount === null ? 'Hold to pay' : `Hold to pay ${sum(amount)}`}
        </span>
      </div>
      <p className="rk-note">One payment, straight to your wallet. The invoice number is added when you create it.</p>
    </Box>
  );
}
