/** The first part of Home uses the same market data, layout and controls as a return visit. */
import { useContext, useRef, useState, type ReactNode } from 'react';
import { Face, HouseIs, cash, useKnown, usePlug } from '../columns/kit.tsx';
import { baseOf } from '../columns/trail.ts';
import { type First } from './entry.ts';
import { Risk } from './risk.tsx';
import './first.css';

/** `beside`: what stands next to it for somebody without an account. Every sum of the other half begins with a balance, and they have none. */
export function Welcome({ first, phone = false, beside }: { first: First; phone?: boolean; beside?: ReactNode }) {
  const plug = usePlug();
  const house = useContext(HouseIs);
  const [help, explain] = useState(false),
    [why, warn] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const { copy, now } = first;
  const books = useKnown(copy?.books),
    book = books?.find((b) => b.noStop > 0) ?? books?.[0],
    looking = copy?.books?.read().is === 'loading',
    reading = now?.at === 'reading';
  const busy = reading;
  if (!copy) return null;
  const paste = (text: string) => {
    if (!input.current) return;
    input.current.value = '';
    if (!/^0x[a-f0-9]{40}$/i.test(text.trim())) {
      warn('Use only the public address, starting with 0x. Never paste a key or recovery words.');
      return;
    }
    warn('');
    input.current.value = text.trim();
  };
  const read = () => {
    const v = input.current?.value.trim() ?? '';
    if (!/^0x[a-f0-9]{40}$/i.test(v)) {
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
        <div className="ft-row">
          <h2>{beside === undefined ? 'Your trades, copied here' : 'What could a 5% move cost you?'}</h2>
          {beside === undefined ? (
            <button type="button" className="ft-link" onClick={first.leave}>
              Skip
            </button>
          ) : null}
        </div>

        <p>
          {beside === undefined
            ? 'Copy your positions, coins and orders from Hyperliquid. Your account there stays untouched.'
            : 'Paste your public Hyperliquid address to see your trades, orders and coins. No sign-in needed.'}
        </p>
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
                if (v && !/^(?:0|0x[0-9a-f]{0,40})$/i.test(v)) paste(v);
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
            {beside === undefined ? 'Address saved with your copy. No wallet connection.' : 'Kept 15 minutes. No wallet needed.'}
          </small>
          <button type="button" className="ft-link" aria-expanded={help} onClick={() => explain(!help)}>
            Find my address
          </button>
        </div>
        {help ? <p>In Hyperliquid, open the account menu and copy the 0x address for the account you trade with.</p> : null}
        {/* Without one the offer isn't there. Nobody has to hear that. */}
        {looking || book ? (
          <div className="ft-alt">
            {looking ? (
              <small role="status">Finding a public account…</small>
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
                  <b>Borrow a public account</b>
                  <small>
                    {book.words}
                    {book.noStop ? ' · ' + book.noStop + ' without a stop' : ''}
                  </small>
                </span>
                <span aria-hidden="true">→</span>
              </button>
            ) : null}
          </div>
        ) : null}
        {plug.replay && house?.leave ? (
          <div className="ft-alt">
            <button type="button" onClick={() => house.leave?.({ room: 'replay' })}>
              <span className="ft-offer">
                <b>Both futures</b>
                <small>Live a trader’s worst ten minutes twice</small>
              </span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        ) : null}
        {now?.at === 'copied' || now?.at === 'read' ? (
          <button type="button" className="ft-link" onClick={first.open}>
            {now.at === 'copied' ? 'Return to the copy' : 'Return to the reading'} ↗
          </button>
        ) : null}
        {copy && now?.at === 'failed'
          ? now.others.map((one) => (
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
            ))
          : null}
        {why || now?.at === 'failed' || reading ? (
          <p role="status">
            {why ||
              (now?.at === 'failed' ? now.words : now?.at === 'reading' && now.ahead ? now.ahead + ' ahead of you' : 'Reading account…')}
          </p>
        ) : null}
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
