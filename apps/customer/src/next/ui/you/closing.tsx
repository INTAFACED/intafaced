/** Closing the account: first what is still open, then what is theirs and stays theirs, and only then the press. */
import { useContext, useRef, useState, type JSX } from 'react';
import type { Closing as Found } from '../../plug/person.ts';
import { HouseIs, useKnown, usePlug } from '../columns/kit.tsx';
import { useOn } from '../columns/kept.ts';
import { dateWords } from '../columns/locale.ts';
import type { Act } from '../columns/trail.ts';
import { Mark, Press } from './bits.tsx';
import { AccountForm } from './form.tsx';
import { Row } from './parts.tsx';

const GOES = { home: 'Home', money: 'Money', wallet: 'Wallet' } as const;

export function Closing({ phone = false, back, go }: { phone?: boolean; back(): void; go(act: Act): void }): JSX.Element {
  const p = usePlug().person,
    { leave } = useContext(HouseIs),
    st = useKnown(p?.standing),
    closing = st?.closing,
    // It was closing already when they came here. Once they asked for it here, what the form says stays.
    came = useRef<boolean | null>(null),
    ways = useKnown(p?.security)?.ways,
    kept = useKnown(p?.wallets)?.made?.backedUp ?? null,
    [found, set] = useState<Found | { no: string } | null>(null),
    look = (): void => {
      set(null);
      void p?.closing?.().then(set, () => set({ no: 'That can’t be read right now. Try again in a minute.' }));
    };
  // Asked once, and once more when the wallet that stood in the way has its key written down.
  useOn([kept], () => {
    if (!found || ('inTheWay' in found && found.inTheWay.some((x) => x.to === 'wallet'))) look();
  });
  const settle = (to: Found['inTheWay'][number]['to']): (() => void) | undefined =>
    to === 'wallet' ? p?.picking && (() => p.picking!.set(true)) : to && leave ? () => leave({ room: to }) : undefined;
  // Whether it closes is read after the rest: until then nobody knows whether it did.
  if (st && closing !== undefined) came.current ??= !!closing;
  if (closing && came.current)
    return (
      <div className="y-form">
        <p className="y-lead">It closes on {dateWords(closing.on, { weekday: 'long', day: 'numeric', month: 'long' })}.</p>
        <Press press={() => go({ do: 'keep account' })}>Keep my account</Press>
      </div>
    );
  if (!p?.closing) return <p className="y-say">This can’t be done here.</p>;
  if (!found || !st || !ways)
    return (
      <p className="y-say" role="status">
        Looking at what is still open…
      </p>
    );
  if ('no' in found)
    return (
      <div className="y-form">
        <p className="y-wrong" role="alert">
          {found.no}
        </p>
        <Press quiet press={look}>
          Look again
        </Press>
      </div>
    );
  const { inTheWay, money, stopped } = found;
  return (
    <div className="y-form">
      {stopped ? (
        <p className="y-lead">
          It was to close on {dateWords(stopped.at, { day: 'numeric', month: 'long' })} and stayed open
          {stopped.why.length ? `: ${stopped.why.join('. ')}` : ''}.
        </p>
      ) : null}
      {inTheWay.length ? (
        <>
          <p className="y-lead">
            {inTheWay.length === 1 ? 'One thing comes first.' : `${inTheWay.length} things come first.`} Then it can be closed.
          </p>
          <div className="y-rows y-told">
            {inTheWay.map((x) => {
              const press = settle(x.to);
              return (
                <Row
                  key={x.id}
                  className="two"
                  face={x.to === 'wallet' ? 'wallet' : 'alarm'}
                  name={x.words}
                  more={x.first}
                  {...(press ? { end: GOES[x.to!], press } : {})}
                />
              );
            })}
          </div>
        </>
      ) : null}
      {money.length ? (
        <>
          <p className="y-lead">In your trading account. It is yours and stays yours: closing doesn’t move it.</p>
          <div className="y-rows y-told">
            {money.map((x) => (
              <div key={x.asset} className="y-row">
                <span className="name">{x.asset}</span>
                <span className="end exact">{x.amount}</span>
              </div>
            ))}
          </div>
        </>
      ) : null}
      <p className="y-say">
        {money.length && inTheWay.some((x) => x.id === 'open_position') ? 'What an open trade makes or loses isn’t in it yet. ' : ''}
        Coins in your own wallet stay in your wallet.
      </p>
      {inTheWay.length ? (
        <Press quiet press={look}>
          Look again
        </Press>
      ) : (
        <>
          <Kept />
          {ways.some((w) => w.kind === 'passkey' || w.kind === 'authenticator') ? (
            <AccountForm act={{ do: 'close account' }} phone={phone} back={back} go={go} />
          ) : (
            <>
              <p className="y-lead">Only you may close it, so it asks for a passkey first. Your account has none yet.</p>
              <Press press={() => go({ do: 'add passkey' })}>Add a passkey</Press>
            </>
          )}
        </>
      )}
    </div>
  );
}
/** Whoever has a wallet that we made needs its key once this account is gone: a second passkey opens it only through here. */
function Kept(): JSX.Element | null {
  const p = usePlug().person,
    made = useKnown(p?.wallets)?.made;
  if (!made || !p?.picking) return null;
  // No key of this one is ever shown, and nobody signs in to an account that is closed.
  if (made.opens === 'sign-in')
    return <p className="y-say">Your INTAFACED wallet opens only with your sign-in. Once this account is closed, nothing opens it.</p>;
  return (
    <div className="y-doors y-first">
      <button type="button" className="press quiet" onClick={() => p.picking!.set(true)}>
        <Mark of="key" />
        <span>
          Have you written down your wallet’s key?
          <small>Once this account is closed, only that key opens your wallet.</small>
        </span>
      </button>
    </div>
  );
}
