/** Which wallet their links pay: the one the app gave them, or one of their own that they open here and that signs for it. */
import { useState, useSyncExternalStore, type JSX } from 'react';
import { useLive } from '../../../base/use-live.ts';
import { shortOf } from '../../../get-paid/trading-says.ts';
import type { Morning, PaidInto } from '../../../plug/rooms/get-paid.ts';
import { Sign } from '../../columns/kit.tsx';
import { known } from '../../columns/trail.ts';
import { No, useGo, useHere } from './kit.tsx';

/** What becomes of the links that are out there. */
const linksSay = (open: number): string =>
  open === 0 ? '' : open === 1 ? 'Your open link stops working and says so. ' : `Your ${open} open links stop working and say so. `;
const nameOf = ({ own }: PaidInto): string => (own ? 'Your own wallet' : 'Your INTAFACED wallet');

export function PaidIntoRow({ into, press }: { into: PaidInto; press(): void }): JSX.Element {
  return (
    <button type="button" className="gr-row gr-way" onClick={press}>
      <i className="rk-dot" aria-hidden>
        <Sign of="wallet" />
      </i>
      <span>
        <b>Paid into</b>
        <small>{into.wallet === null ? 'Choose a wallet' : `${nameOf(into)}, ${shortOf(into.wallet)}`}</small>
      </span>
      <Sign of="go" />
    </button>
  );
}
export function PaidIntoPage({ into, morning }: { into: PaidInto; morning: Morning }): JSX.Element {
  const { engine, Box, to } = useHere(),
    { busy, no, run } = useGo(),
    doing = known(useLive(engine.doing)),
    open = useSyncExternalStore(engine.wallet.watch, engine.wallet.read, engine.wallet.read),
    [sure, ask] = useState<'this' | 'ours' | null>(null),
    isOther = open !== null && open.toLowerCase() !== into.wallet?.toLowerCase(),
    links = morning.offers.filter((o) => o.state !== 'ended' && !o.paid && o.moved !== true).length,
    change = (): void =>
      void run(() => (sure === 'ours' ? engine.payIntoOurs() : engine.payInto())).then((done) => {
        if (done) ask(null);
      });
  return (
    <div className="gr one">
      <Box className="gr-main">
        <header className="gr-top">
          <button type="button" className="m-copy" onClick={() => to('')}>
            ← Get paid
          </button>
        </header>
        <div className="gr-sum">
          <h2>Paid into</h2>
        </div>
        {into.wallet === null ? (
          <p className="rk-note">No wallet yet.</p>
        ) : (
          <dl className="gr-facts">
            <div>
              <dt>{nameOf(into)}</dt>
              <dd>
                <code>{into.wallet}</code>
              </dd>
            </div>
          </dl>
        )}
        {sure !== null ? (
          <>
            <p className="rk-note">{linksSay(links)}New links pay the new wallet.</p>
            <p className="rk-note">
              Connect your online shop again, and give cashiers a new link. Members keep the payments they signed, into the old wallet.
            </p>
            <div className="gr-does">
              <button type="button" className="press quiet" disabled={busy} onClick={() => ask(null)}>
                Keep this one
              </button>
              <button type="button" className="press" disabled={busy} onClick={change}>
                {busy ? (doing ?? 'One moment') : sure === 'ours' ? 'Use my INTAFACED wallet' : `Use ${shortOf(open ?? '')}`}
              </button>
            </div>
          </>
        ) : (
          <>
            {isOther ? (
              <button type="button" className="press" onClick={() => ask('this')}>
                Use {shortOf(open)} instead
              </button>
            ) : (
              <button type="button" className="press quiet" onClick={() => engine.otherWallet()}>
                Use another wallet
              </button>
            )}
            {into.own ? (
              <button type="button" className="press quiet" onClick={() => ask('ours')}>
                Use my INTAFACED wallet
              </button>
            ) : null}
            <p className="rk-note">Your wallet signs to prove it’s yours. No money moves.</p>
            <p className="rk-note">Refunds leave the wallet that was paid. A contract wallet, such as Safe, can’t be used.</p>
          </>
        )}
        <No words={no} />
      </Box>
    </div>
  );
}
