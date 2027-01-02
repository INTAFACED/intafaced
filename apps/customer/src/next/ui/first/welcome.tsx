/** The first part of Home uses the same market data, layout and controls as a return visit. */
import { useRef, useState, type JSX, type ReactNode } from 'react';
import { offeredOf } from '../../base/first-look.ts';
import { Face, useKnown, usePlug } from '../columns/kit.tsx';
import { cash } from '../columns/figure.ts';
import { later, Waits } from '../columns/later.tsx';
import { ShutWallet, useShut } from '../columns/shut.tsx';
import { useWhy } from '../columns/state.tsx';
import { baseOf } from '../columns/trail.ts';
import { type First } from './entry.ts';
import { What } from './what.tsx';
import { PUBLIC_ACCOUNT } from '../../base/first-words.ts';
import { CALCULATOR, MOVE } from './words.ts';
import './first.css';

const Risk = later<object>(() => import('./risk.tsx').then((m) => m.Risk));
/** The idea to try. Only somebody new sees it, so its files come with them, and its place is kept until then. */
function Idea(): JSX.Element {
  const way = Risk.useWay(true),
    Is = way.is;
  return Is ? (
    <Is />
  ) : (
    <div className="ft-risk ft-coming">
      <div className="ft-row">
        <h2>{CALCULATOR}</h2>
      </div>
      {way.failed ? <Waits way={way} /> : <div className="ft-loading">Reading prices…</div>}
    </div>
  );
}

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
              ? 'Waiting for Hyperliquid…'
              : 'Loading account…');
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
        {named ? <What /> : null}
        <div className="ft-row">
          <h2>{beside === undefined ? 'Import from Hyperliquid' : MOVE}</h2>
          <button type="button" className="ft-link" onClick={first.leave}>
            {beside === undefined ? 'Skip' : 'Back'}
          </button>
        </div>

        {/* What it says about an address stands where the explanation stood: right above the field, whole on the smallest screen, and nothing moves for it. */}
        <div className="ft-told" aria-live="polite">
          <p className={said ? 'ft-said' : undefined}>
            {said ||
              (beside === undefined
                ? 'Copy positions, holdings and orders. Access to Hyperliquid is read-only.'
                : 'View positions, orders and holdings with a public Hyperliquid address. Read-only. No sign-in required.')}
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
              placeholder="Public address"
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
            {reading ? 'Loading…' : 'View account'}
          </button>
        </form>
        <div className="ft-row">
          <small>
            {beside === undefined
              ? 'We save the address with your copy. No wallet connection.'
              : 'Address kept for 15 minutes. No wallet required.'}
          </small>
          <button
            type="button"
            className="ft-link"
            aria-expanded={help}
            onClick={() => explain(!help)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape' || !help) return;
              e.stopPropagation();
              explain(false);
            }}
          >
            Find my address
          </button>
        </div>
        {help ? <p>In Hyperliquid, open the account menu and copy the 0x address for the account you trade with.</p> : null}
        {/* Without one the offer isn't there. Nobody has to hear that. The accounts of the address somebody just asked for go before a stranger's. */}
        {(looking || book) && !others.length ? (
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
                  <b>{PUBLIC_ACCOUNT}</b>
                  <small>{book.words}</small>
                </span>
                <span aria-hidden="true">→</span>
              </button>
            ) : null}
          </div>
        ) : null}
        {now?.at === 'copied' || now?.at === 'read' ? (
          <button type="button" className="ft-link" onClick={first.open}>
            {now.at === 'copied' ? 'View copy' : 'View account'} ↗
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
      {beside === undefined ? <Idea /> : beside}
    </div>
  );
}
export function Balance({ children }: { children?: ReactNode }) {
  const plug = usePlug(),
    account = useKnown(plug.account),
    who = useKnown(plug.who);
  const shut = useShut(plug),
    why = useWhy('Your balance', plug.account, plug.holdings);
  return (
    <div className="ft-first ft-balance">
      <div className="ft-row">
        <h2>Your money</h2>
        {children}
      </div>
      <strong>{account?.everything !== undefined ? cash(account.everything) : shut ? '–' : (why ?? 'Loading balance…')}</strong>
      {shut ? (
        <ShutWallet next={shut} />
      ) : who?.next?.wallet ? (
        <div className="ft-row">
          <small>{who.next.words}</small>
          <button type="button" className="press quiet" onClick={() => void who.next?.start()}>
            Continue
          </button>
        </div>
      ) : (
        <small>We provide simulated funds for trading at market prices. They can’t leave INTAFACED.</small>
      )}
    </div>
  );
}
