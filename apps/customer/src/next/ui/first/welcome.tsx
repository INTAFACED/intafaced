/** The first part of Home uses the same market data, layout and controls as a return visit. */
import { useRef, useState, type ReactNode } from 'react';
import { cash, useKnown, usePlug } from '../columns/kit.tsx';
import { type First } from './entry.ts';
import { Risk } from './risk.tsx';
import './first.css';

export function Welcome({ first, phone = false }: { first: First; phone?: boolean }) {
  const plug = usePlug();
  const [help, explain] = useState(false),
    [why, warn] = useState(''),
    [working, wait] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const { copy, now } = first;
  const books = useKnown(copy?.books),
    book = books?.[0],
    reading = now?.at === 'reading';
  const busy = working || reading;
  const sample = async () => {
    if (busy) return;
    wait(true);
    warn('');
    try {
      const { snapshot } = await import('../../testing/first.ts');
      const found = snapshot(plug);
      if (!found) warn('Waiting for current prices. Try again shortly.');
      else {
        first.open();
        first.read(found);
      }
    } catch {
      warn('Couldn’t open this preview. Try again.');
    } finally {
      wait(false);
    }
  };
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
    if (!copy) {
      warn('This preview uses the sample below. Your address stays here.');
      return;
    }
    if (busy) return;
    warn('');
    first.open();
    copy.read({ address: v });
  };
  return (
    <div className="first ft-start">
      <div className="ft-intro">
        <div className="ft-row">
          <h2>Your trades, in play money</h2>
          <button type="button" className="ft-link" onClick={first.leave}>
            Skip
          </button>
        </div>
        <p>Bring your positions, coins and orders over from Hyperliquid. Your account there stays untouched.</p>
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
              disabled={!copy}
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
            {phone && copy ? (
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
          <button className="press" disabled={busy || !copy} type="submit">
            {reading ? 'Reading…' : 'Read account'}
          </button>
        </form>
        <div className="ft-row">
          <small>{copy ? 'Saved with your copy. No wallet connection.' : 'Preview · Try the sample below. No address needed.'}</small>
          <button type="button" className="ft-link" aria-expanded={help} onClick={() => explain(!help)}>
            Find my address
          </button>
        </div>
        {help ? <p>In Hyperliquid, open the account menu and copy the 0x address for the account you trade with.</p> : null}
        <div className="ft-alt">
          {book && copy ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                first.open();
                copy.read({ book: book.id });
              }}
            >
              <b>Borrow a public account</b>
              <small>
                {book.words}
                {book.noStop ? ' · ' + book.noStop + ' without a stop' : ''}
              </small>
            </button>
          ) : !copy ? (
            <button type="button" disabled={busy} onClick={() => void sample()}>
              <b>Try a sample account</b>
              <small>BTC, ETH, SOL · 3 open · 1 without a stop</small>
            </button>
          ) : null}
        </div>
        {why || now?.at === 'failed' || reading ? (
          <p role="status">
            {why ||
              (now?.at === 'failed'
                ? now.words
                : now?.at === 'reading' && now.ahead
                  ? now.ahead + ' ahead of you'
                  : 'Reading your account…')}
          </p>
        ) : null}
      </div>
      <Risk />
    </div>
  );
}
export function Balance({ children }: { children?: ReactNode }) {
  const plug = usePlug(),
    account = useKnown(plug.account),
    who = useKnown(plug.who);
  return (
    <div className="first ft-balance">
      <div className="ft-row">
        <h2>Play money</h2>
        {children}
      </div>
      <strong>{account?.everything !== undefined ? cash(account.everything) : 'Reading balance…'}</strong>
      {who?.next ? (
        <div className="ft-row">
          <small>{who.next.words}</small>
          <button type="button" className="press quiet" onClick={() => void who.next?.start()}>
            Go on
          </button>
        </div>
      ) : (
        <small>Real prices · No real money moves</small>
      )}
    </div>
  );
}
