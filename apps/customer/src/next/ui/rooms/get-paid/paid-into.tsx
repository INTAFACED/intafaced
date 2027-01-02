/** Which wallet their links pay: the one the app gave them, or one of their own that they open here and that signs for it. */
import { useContext, useEffect, useState, useSyncExternalStore, type JSX } from 'react';
import { day, hour } from '../../../base/locale.ts';
import { useLive } from '../../../base/use-live.ts';
import { shortOf } from '../../../get-paid/trading-says.ts';
import type { Morning, PaidInto } from '../../../plug/rooms/get-paid.ts';
import { HouseIs, Sign } from '../../columns/kit.tsx';
import { leftFor } from '../../columns/left.ts';
import { known } from '../../columns/trail.ts';
import { No, useGo, useHere } from './kit.tsx';

/** What becomes of the links that are out there. */
const linksSay = (open: number): string =>
  open === 0
    ? 'After that, new links pay the new wallet.'
    : open === 1
      ? 'After that, your open link stops working and says so. New links pay the new wallet.'
      : `After that, your ${open} open links stop working and say so. New links pay the new wallet.`;
const from = (at: string): string => `${day(Date.parse(at))}, ${hour(Date.parse(at))}`;
const nameOf = ({ own }: PaidInto): string => (own ? 'Your own wallet' : 'Your INTAFACED wallet');

/** With real money their links pay a wallet of their own or none, because a refund couldn't leave the one that the app made. */
export const needsOwn = (into: PaidInto | undefined): boolean => into?.ownOnly === true && !into.own;
/** Instead of everything that makes a link, until they have set one. */
export function OwnFirst(): JSX.Element {
  const { to } = useHere();
  return (
    <div className="gr-sell">
      <h2 className="gr-asks">Set your own wallet first</h2>
      <p className="rk-note">
        Your links pay into a wallet of yours, such as MetaMask. The wallet that the app made for you can’t send a refund with real money
        yet.
      </p>
      <button type="button" className="press" onClick={() => to('into')}>
        Choose your wallet
      </button>
    </div>
  );
}

export function PaidIntoRow({ into, press }: { into: PaidInto; press(): void }): JSX.Element {
  return (
    <button type="button" className="gr-row gr-way" onClick={press}>
      <i className="rk-dot" aria-hidden>
        <Sign of="wallet" />
      </i>
      <span>
        <b>Paid into</b>
        <small>{into.wallet === null || needsOwn(into) ? 'Choose a wallet' : `${nameOf(into)}, ${shortOf(into.wallet)}`}</small>
      </span>
      <Sign of="go" />
    </button>
  );
}
/** At the top of Get paid while another wallet waits, or while nobody can pay them. */
export function IntoNeeds({ into: { next, pausedAt }, press }: { into: PaidInto; press(): void }): JSX.Element {
  const row = (title: string, more: string): JSX.Element => (
    <button type="button" className="gr-row" onClick={press}>
      <i className="rk-dot" aria-hidden>
        <Sign of="wallet" />
      </i>
      <span>
        <b className="wraps">{title}</b>
        <small>{more}</small>
      </span>
      <Sign of="go" />
    </button>
  );
  return (
    <>
      {next ? row(`Paid into ${shortOf(next.wallet)} from ${from(next.counts)}`, 'Not you? Stop it here.') : null}
      {pausedAt === undefined ? null : row('Your links are paused', 'They take no payments until you resume them.')}
    </>
  );
}
/** On the page of a link that still can be paid. */
export const IntoSays = ({ into: { next, pausedAt } }: { into: PaidInto }): JSX.Element | null =>
  pausedAt !== undefined ? (
    <p className="rk-note">Paused with all your links.</p>
  ) : next ? (
    <p className="rk-note">Stops working {from(next.counts)}, when your new wallet counts.</p>
  ) : null;
/** Whoever comes here and finds a change waiting has seen it, so Home on this device says it no longer. Who has just asked for it here still finds it there. */
function useSeen(change: string | undefined): void {
  const house = useContext(HouseIs),
    [found] = useState(change);
  useEffect(() => {
    if (found !== undefined && house) leftFor(house.plug).seeInto(found);
  }, [found, house]);
}
export function PaidIntoPage({ into, morning }: { into: PaidInto; morning: Morning }): JSX.Element {
  const { engine, Box, to } = useHere(),
    { busy, no, run } = useGo(),
    doing = known(useLive(engine.doing)),
    open = useSyncExternalStore(engine.wallet.watch, engine.wallet.read, engine.wallet.read),
    [sure, ask] = useState<'this' | 'ours' | null>(null),
    isOther = open !== null && open.toLowerCase() !== into.wallet?.toLowerCase(),
    links = morning.offers.filter((o) => o.state !== 'ended' && !o.paid && o.moved !== true).length,
    { next, pausedAt } = into,
    isNow = open !== null && open.toLowerCase() === into.wallet?.toLowerCase(),
    change = (): void =>
      void run(() => (sure === 'ours' ? engine.payIntoOurs() : engine.payInto())).then((done) => {
        if (done) ask(null);
      });
  useSeen(next?.id);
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
        ) : needsOwn(into) ? (
          <p className="rk-note">
            Open a wallet of your own, such as MetaMask. The one that the app made for you can’t send a refund with real money yet, so no
            link pays into it.
          </p>
        ) : (
          <dl className="gr-facts">
            <div>
              <dt>{nameOf(into)}</dt>
              <dd>
                <code>{into.wallet}</code>
              </dd>
            </div>
            {next ? (
              <div>
                <dt>From {from(next.counts)}</dt>
                <dd>
                  <code>{next.wallet}</code>
                </dd>
              </div>
            ) : null}
          </dl>
        )}
        {pausedAt === undefined ? null : <p className="rk-note">Your links are paused. They take no payments until you resume them.</p>}
        {next ? (
          <>
            <p className="rk-note">Until then your links pay the wallet you have now. Not you? Stop it and freeze your account.</p>
            <div className="gr-does">
              <button
                type="button"
                className="press quiet"
                disabled={busy}
                onClick={() => (isNow ? void run(() => engine.agreeInto(next)) : engine.otherWallet())}
              >
                {isNow ? 'Use it now' : `Open ${shortOf(into.wallet ?? '')} to use it now`}
              </button>
              <button type="button" className="press" disabled={busy} onClick={() => void run(() => engine.stopInto(next))}>
                Stop this change
              </button>
            </div>
          </>
        ) : sure !== null ? (
          <>
            {morning.offers.length === 0 ? null : (
              <p className="rk-note">Your links pay the wallet you have now for 24 more hours, and you can stop the change until then.</p>
            )}
            <p className="rk-note">{morning.offers.length === 0 ? 'New links pay the new wallet.' : linksSay(links)}</p>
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
            {into.own && into.ownOnly !== true ? (
              <button type="button" className="press quiet" onClick={() => ask('ours')}>
                Use my INTAFACED wallet
              </button>
            ) : null}
            <p className="rk-note">Your wallet signs to prove it’s yours. No money moves.</p>
            <p className="rk-note">Refunds leave the wallet that was paid. A contract wallet, such as Safe, can’t be used.</p>
          </>
        )}
        {sure !== null || (morning.offers.length === 0 && pausedAt === undefined) ? null : (
          <button
            type="button"
            className="press quiet"
            disabled={busy}
            onClick={() => void run(() => engine.pauseLinks(pausedAt === undefined))}
          >
            {pausedAt === undefined ? 'Pause all my links' : 'Resume my links'}
          </button>
        )}
        {busy && sure === null && doing ? <p className="rk-note">{doing}</p> : null}
        <No words={no} />
      </Box>
    </div>
  );
}
