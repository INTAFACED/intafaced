/** The page on which a leader shows how they trade, or takes it off. */
import { useState, useSyncExternalStore, type JSX } from 'react';
import { Trades } from '../../../get-paid/trades.tsx';
import { shortOf } from '../../../get-paid/trading-says.ts';
import { useLive } from '../../../base/use-live.ts';
import type { MyTrading } from '../../../plug/rooms/get-paid.ts';
import { known } from '../../columns/trail.ts';
import { No, useGo, useHere } from './kit.tsx';

export function TradingPage({ trading }: { trading: MyTrading }): JSX.Element {
  const { engine, Box, to } = useHere(),
    { busy, no, run } = useGo(),
    doing = known(useLive(engine.doing)),
    wallet = useSyncExternalStore(engine.wallet.watch, engine.wallet.read, engine.wallet.read),
    [sure, ask] = useState(false),
    { state, shown, says } = trading,
    show = (words: string): JSX.Element => (
      <button type="button" className="press" disabled={busy || wallet === null} onClick={() => void run(() => engine.showTrading())}>
        {busy ? (doing ?? 'One moment') : wallet === null ? 'Open your wallet first' : words}
      </button>
    );
  return (
    <div className="gr one">
      <Box className="gr-main">
        <header className="gr-top">
          <button type="button" className="m-copy" onClick={() => to('')}>
            ← Get paid
          </button>
        </header>
        <div className="gr-sum">
          <h2>Trading record</h2>
        </div>
        {state === 'none' ? (
          <>
            <p className="rk-note">
              Shows the profit or loss of your trading wallet to everyone who opens your links. It counts every trade, losing months too,
              and updates weekly. You can hide it anytime.
            </p>
            {show(`Show ${shortOf(wallet ?? '')}`)}
            <p className="rk-note">Your wallet signs to prove it’s yours. No money moves. To show another wallet, open it first.</p>
          </>
        ) : null}
        {state === 'reading' ? (
          <p className="rk-note">
            Reading the full trading history of {shortOf(trading.address ?? '')}.{' '}
            {trading.minutesLeft === null
              ? 'This takes about half an hour, or several hours for a long history.'
              : `About ${trading.minutesLeft === 1 ? 'a minute' : `${trading.minutesLeft} minutes`} left.`}{' '}
            You can leave this page.
          </p>
        ) : null}
        {shown ? <Trades trading={shown} /> : null}
        {shown && state === 'shown' && !says ? <p className="rk-note">Visible to everyone who opens your links. Updated weekly.</p> : null}
        {says && state !== 'none' ? (
          <p className="rk-note">
            {state === 'reading' ? '' : shown ? 'The latest update couldn’t be verified, so this record stays for now. ' : 'Not shown. '}
            {says}
          </p>
        ) : null}
        {state === 'failed' ? show('Try again') : null}
        {state === 'none' ? null : sure ? (
          <div className="gr-does">
            <button type="button" className="press quiet" disabled={busy} onClick={() => ask(false)}>
              Keep visible
            </button>
            <button
              type="button"
              className="press quiet"
              disabled={busy}
              onClick={() => void run(() => engine.hideTrading()).then(() => ask(false))}
            >
              {busy ? 'One moment' : 'Hide record'}
            </button>
          </div>
        ) : (
          <button type="button" className="press quiet" disabled={busy} onClick={() => ask(true)}>
            Hide from my links
          </button>
        )}
        <No words={no} />
      </Box>
    </div>
  );
}
