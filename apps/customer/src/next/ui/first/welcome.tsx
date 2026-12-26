/** The first part of Home uses the same market data, layout and controls as a return visit. */
import { useRef, useState, type ReactNode } from 'react';
import { offeredOf } from '../../base/first-look.ts';
import { isPublicAddress, mayBecomeAddress, notWhole, ONLY_PUBLIC } from '../../base/public-address.ts';
import { Face, cash, useKnown, usePlug } from '../columns/kit.tsx';
import { baseOf } from '../columns/trail.ts';
import { type First } from './entry.ts';
import { Risk } from './risk.tsx';
import { What } from './what.tsx';
import './first.css';

/** `beside`: what stands next to it for somebody without an account. Every sum of the other half begins with a balance, and they have none. */
export function Welcome({
  first,
  phone = false,
  named = phone,
  beside,
}: {
  first: First;
  phone?: boolean;
  /** Our name stands above it, unless something else on the page has said it. */ named?: boolean;
  beside?: ReactNode;
}) {
  const plug = usePlug();
  const [help, explain] = useState(false),
    [why, warn] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const { copy, now } = first;
  const books = useKnown(copy?.books),
    book = offeredOf(books),
    looking = copy?.books?.read().is === 'loading',
    reading = now?.at === 'reading';
  const busy = reading,
    others = now?.at === 'failed' ? now.others : [],
    said =
      why ||
      (now?.at === 'failed'
        ? now.words
        : !reading
          ? ''
          : now.ahead
            ? now.ahead + ' ahead of you'
            : now.again
              ? 'Hyperliquid is slow to answer. Still reading…'
              : 'Reading account…');
  if (!copy) return null;
  const paste = (text: string) => {
    if (!input.current) return;
    input.current.value = '';
    if (!isPublicAddress(text.trim())) {
      warn(ONLY_PUBLIC);
      return;
    }
    warn('');
    input.current.value = text.trim();
  };
  const read = () => {
    const v = input.current?.value.trim() ?? '';
    const short = notWhole(v);
    if (short) return warn(short);
    if (!isPublicAddress(v)) {
      paste(v);
      return;
    }
    if (!copy || busy) return;
    warn('');
    first.open();
    void copy.read({ address: v });
  };
  return (
    <div className={beside === undefined ? 'ft-first ft-start' : 'ft-first ft-start ft-visitor'}>
      <div className="ft-intro">
        {named ? <What /> : null}
        <div className="ft-row">
          <h2>{beside === undefined ? 'Your trades, copied here' : 'What could a 5% move cost you?'}</h2>
          {beside === undefined ? (
            <button type="button" className="ft-link" onClick={first.leave}>
              Skip
            </button>
          ) : null}
        </div>

        {/* What it says about an address stands where the explanation stood: right above the field, whole on the smallest screen, and nothing moves for it. */}
        <div className="ft-told" aria-live="polite">
          <p className={said ? 'ft-said' : undefined}>
            {said ||
              (help
                ? 'In Hyperliquid, open the account menu and copy the 0x address for the account you trade with.'
                : beside === undefined
                  ? 'Copy your positions, coins and orders from Hyperliquid. Your account there stays untouched.'
                  : 'Paste your public Hyperliquid address to see your trades, orders and coins. No sign-in needed.')}
          </p>
        </div>
        <form
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            read();
          }}
        >
          <div className="ft-input">
            <input
              aria-label="Public Hyperliquid address"
              ref={input}
              disabled={busy}
              placeholder="Public address   0x…"
              autoCorrect="off"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              onPaste={(e) => {
                e.preventDefault();
                paste(e.clipboardData.getData('text/plain'));
              }}
              onDrop={(e) => {
                e.preventDefault();
                paste(e.dataTransfer.getData('text/plain'));
              }}
              onChange={(e) => {
                const v = e.target.value;
                if (!mayBecomeAddress(v)) paste(v);
                else warn('');
              }}
            />
            {phone ? (
              <button
                type="button"
                className="ft-link"
                onClick={async () => {
                  try {
                    paste(await navigator.clipboard.readText());
                  } catch {
                    input.current?.focus();
                    warn('Touch and hold the field, then choose Paste.');
                  }
                }}
              >
                Paste
              </button>
            ) : null}
          </div>
          <button className="press" disabled={busy} type="submit">
            {reading ? 'Reading…' : 'Read account'}
          </button>
        </form>
        <div className="ft-row">
          <small>
            {beside === undefined ? 'Address saved with your copy. No wallet connection.' : 'No wallet needed. Forgotten after 15 minutes.'}
          </small>
          <button type="button" className="ft-link" aria-expanded={help} onClick={() => explain(!help)}>
            Find my address
          </button>
        </div>
        {/* Without one the offer isn't there. Nobody has to hear that. The accounts of the address somebody just asked for go before a stranger's. */}
        {(looking || book) && !others.length ? (
          <div className="ft-alt">
            {looking ? (
              <small role="status">Finding a real account…</small>
            ) : book ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  first.open();
                  void copy.read({ book: book.id });
                }}
              >
                <span className="ft-faces" aria-hidden="true">
                  {book.markets.slice(0, 3).map((id) => (
                    <Face key={id} of={baseOf(plug, id)} />
                  ))}
                </span>
                <span className="ft-offer">
                  <b>Look at a real account</b>
                  <small>
                    No address needed.{' '}
                    {book.markets
                      .slice(0, 3)
                      .map((id) => baseOf(plug, id))
                      .join(', ')}
                    {book.markets.length > 3 ? ' and more' : ''}
                  </small>
                </span>
                <span aria-hidden="true">→</span>
              </button>
            ) : null}
          </div>
        ) : null}
        {now?.at === 'copied' || now?.at === 'read' ? (
          <button type="button" className="ft-link" onClick={first.open}>
            {now.at === 'copied' ? 'Return to the copy' : 'Return to the reading'} ↗
          </button>
        ) : null}
        {others.map((one) => (
          <button
            key={one.address}
            type="button"
            className="ft-query"
            onClick={() => {
              first.open();
              void copy.read({ address: one.address });
            }}
          >
            Read {one.name}
          </button>
        ))}
      </div>
      {beside === undefined ? <Risk /> : beside}
    </div>
  );
}
export function Balance({ children }: { children?: ReactNode }) {
  const plug = usePlug(),
    account = useKnown(plug.account),
    who = useKnown(plug.who);
  return (
    <div className="ft-first ft-balance">
      <div className="ft-row">
        <h2>Your money</h2>
        {children}
      </div>
      <strong>{account?.everything !== undefined ? cash(account.everything) : 'Reading balance…'}</strong>
      {who?.next?.wallet ? (
        <div className="ft-row">
          <small>{who.next.words}</small>
          <button type="button" className="press quiet" onClick={() => void who.next?.start()}>
            Go on
          </button>
        </div>
      ) : (
        <small>From us, to trade with at real prices. It isn’t real money.</small>
      )}
    </div>
  );
}
