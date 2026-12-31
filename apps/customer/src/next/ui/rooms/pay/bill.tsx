import { useEffect, useRef, useState } from 'react';
import type { PayPart, TillBill } from '../../../plug/rooms/pay.ts';
import type { PocketCard } from '../../../plug/rooms/card.ts';
import type { ScreenProps } from '../screen.ts';
import { squareCode } from '../../you/qr.ts';

const format = (amount: string) => '$' + (BigInt(amount) / 100n).toString() + '.' + amount.padStart(2, '0').slice(-2);
const words = {
  open: 'Ready to pay',
  checking: 'Waiting for the card issuer',
  paid: 'Paid',
  declined: 'Declined',
  expired: 'Expired',
  review: 'Needs review',
};
export function OpenTill({ engine, to }: ScreenProps<PayPart>) {
  const [amount, set] = useState(''),
    [shop, name] = useState(''),
    [category, choose] = useState('5812'),
    [busy, wait] = useState(false),
    [failed, fail] = useState(false);
  const [id] = useState(() => crypto.randomUUID());
  const lock = useRef(false);
  const [whole = '', fraction = ''] = amount.split('.');
  const valid = shop.trim() && /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(amount) && /[1-9]/.test(amount);
  async function open() {
    if (!valid || lock.current) return;
    lock.current = true;
    wait(true);
    try {
      const bill = await engine.open({ id, minor: BigInt(whole + fraction.padEnd(2, '0')).toString(), shop: shop.trim(), category });
      to('till/' + bill.id);
    } catch {
      fail(true);
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  return (
    <form
      className="py-column"
      onSubmit={(event) => {
        event.preventDefault();
        void open();
      }}
    >
      <h2>Open a till</h2>
      <p>This till takes only our test cards. It can’t pay a real shop.</p>
      <label>
        Shop name
        <input required value={shop} onChange={(e) => name(e.target.value)} maxLength={64} />
      </label>
      <label>
        Category
        <select value={category} onChange={(e) => choose(e.target.value)}>
          <option value="5812">Restaurant · 5812</option>
          <option value="5411">Groceries · 5411</option>
          <option value="4511">Airline · 4511</option>
        </select>
      </label>
      <label>
        Bill in dollars
        <input value={amount} onChange={(e) => set(e.target.value)} inputMode="decimal" placeholder="0.00" required />
      </label>
      {failed ? <p role="alert">No answer. Try the same bill again. If the till is off, no code can be issued.</p> : null}
      <button disabled={!valid || busy} type="submit">
        {busy ? 'Opening…' : 'Show payment code'}
      </button>
    </form>
  );
}
function Code({ id }: { id: string }) {
  const value = window.location.origin + '/my/pay/bill/' + id;
  const rows = squareCode(value);
  return (
    <>
      <p>Scan with your phone within five minutes.</p>
      {rows ? (
        <svg
          className="py-square"
          aria-label="Scan to review this bill"
          role="img"
          viewBox={[-4, -4, rows.length + 8, rows.length + 8].join(' ')}
          shapeRendering="crispEdges"
        >
          <path fill="black" d={rows.flatMap((row, y) => row.map((dark, x) => (dark ? 'M' + x + ' ' + y + 'h1v1h-1z' : ''))).join('')} />
        </svg>
      ) : null}
      <label>
        Or paste this in Pay
        <input readOnly value={value} onFocus={(e) => e.target.select()} />
      </label>
    </>
  );
}
function Choose({ engine, bill, update }: { engine: PayPart; bill: TillBill; update: () => void }) {
  const [cards, list] = useState<readonly PocketCard[] | null>(null),
    [id, select] = useState(''),
    [busy, wait] = useState(false),
    [error, fail] = useState('');
  const lock = useRef(false);
  useEffect(() => {
    let open = true;
    void engine.card
      .list()
      .then((all) => {
        if (!open) return;
        const active = all.filter((c) => c.status === 'active');
        list(active);
        select(active[0]?.id ?? '');
      })
      .catch(() => {
        if (open) fail('Can’t read your cards. Open Card and try again.');
      });
    return () => {
      open = false;
    };
  }, [engine]);
  const cardId = bill.cardId ?? id;
  async function confirm() {
    if (!cardId || lock.current) return;
    lock.current = true;
    wait(true);
    try {
      await engine.confirm(bill, cardId);
      update();
    } catch {
      fail('No answer yet. Check this bill again before paying another way.');
      update();
    } finally {
      wait(false);
      lock.current = false;
    }
  }
  return (
    <>
      {bill.state === 'open' ? (
        <>
          <p>Card · 1 USDC per dollar · No fee</p>
          {cards?.length === 0 ? <p>Open Card to create or unfreeze a card first.</p> : null}
          {cards?.length ? (
            <label>
              Pay from Spending
              <select value={id} onChange={(e) => select(e.target.value)} disabled={busy}>
                {cards.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.purpose ?? 'Everyday'} · {c.panTail} · {c.perAuthorizationLimit} USDC limit
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      {cardId ? (
        <button type="button" onClick={() => void confirm()} disabled={busy}>
          {busy ? 'Checking…' : bill.state === 'checking' ? 'Check the same payment' : 'Pay ' + format(bill.minor)}
        </button>
      ) : null}
    </>
  );
}
export function Receipt({ engine, id, till, to }: { engine: PayPart; id: string; till: boolean; to: (s: string) => void }) {
  const [bill, show] = useState<TillBill | null>(null),
    [error, fail] = useState(false),
    [round, set] = useState(0);
  useEffect(() => {
    let gone = false,
      timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const next = await engine.look(id);
        if (gone) return;
        show(next);
        fail(false);
        if (next.state !== 'checking' && next.state !== 'open') return;
      } catch {
        if (gone) return;
        fail(true);
      }
      timer = setTimeout(() => void check(), 2200);
    }
    void check();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [id, engine, round]);
  if (error) return <p role="alert">Can’t confirm this bill. Keep it open while we check. Don’t pay again.</p>;
  if (!bill) return <p>Reading your bill…</p>;
  if (till && !bill.seller) return <p>This till belongs to someone else.</p>;
  return (
    <div className="py-column">
      <h2>{bill.shop}</h2>
      <strong className="py-total">{format(bill.minor)}</strong>
      <span aria-live="polite">{words[bill.state]}</span>
      <small>Shop category {bill.category} · Test cards only</small>
      {till && bill.state === 'open' ? <Code id={id} /> : null}
      {!till && (bill.state === 'open' || (bill.mine && bill.state === 'checking')) ? (
        <Choose engine={engine} bill={bill} update={() => set((n) => n + 1)} />
      ) : null}
      {bill.state === 'paid' ? (
        <>
          <span>Receipt</span>
          <code>{bill.id}</code>
          <small>The card issuer collected this bill. No real money moved.</small>
        </>
      ) : null}
      {bill.state === 'declined' ? <p>The card didn’t go through. Open Card to see why.</p> : null}
      {bill.state === 'review' || bill.state === 'checking' ? <p>Don’t pay again until this is settled.</p> : null}
      {till && ['declined', 'paid', 'expired'].includes(bill.state) ? (
        <button type="button" onClick={() => to('till')}>
          New bill
        </button>
      ) : null}
    </div>
  );
}
