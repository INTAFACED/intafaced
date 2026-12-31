/** How a leader trades: the few lines that whoever thinks of paying them reads, and the page on which a leader shows them or takes them off. */
import { useState, useSyncExternalStore, type JSX } from 'react';
import { useRecordPage } from '../../../get-paid/record-page.ts';
import { shortOf, tradingSays } from '../../../get-paid/trading-says.ts';
import { useLive } from '../../../base/use-live.ts';
import type { MyTrading, Trading } from '../../../plug/rooms/get-paid.ts';
import { known } from '../../columns/trail.ts';
import { No, useGo, useHere } from './kit.tsx';

export function Trades({ trading }: { trading: Trading }): JSX.Element {
  const { head, more } = tradingSays(trading),
    whole = useRecordPage(trading.record);
  return (
    <div className="gr-trades">
      <b>{head}</b>
      <p className="rk-note">{more}</p>
      {whole ? (
        <a className="m-copy" href={whole} target="_blank" rel="noreferrer">
          See every trade
        </a>
      ) : null}
    </div>
  );
}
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
          <h2>How you trade</h2>
        </div>
        {state === 'none' ? (
          <>
            <p className="rk-note">
              What you made or lost with the wallet you trade with, for everybody who opens a link of yours. All of it, the bad months too,
              and read again every week. You can take it off whenever you like.
            </p>
            {show(`Show ${shortOf(wallet ?? '')}`)}
            <p className="rk-note">Your wallet signs that it’s yours. That moves nothing. For another wallet, open that one first.</p>
          </>
        ) : null}
        {state === 'reading' ? (
          <p className="rk-note">
            Reading everything that {shortOf(trading.address ?? '')} ever traded.{' '}
            {trading.minutesLeft === null
              ? 'A short history takes about half an hour, a long one some hours.'
              : `About ${trading.minutesLeft === 1 ? 'a minute' : `${trading.minutesLeft} minutes`} left.`}{' '}
            You can leave this page.
          </p>
        ) : null}
        {shown ? <Trades trading={shown} /> : null}
        {says && state !== 'none' ? (
          <p className="rk-note">
            {state === 'reading'
              ? ''
              : shown
                ? 'The newest one couldn’t be checked, so this one stands a little longer. '
                : 'Nothing of it is shown. '}
            {says}
          </p>
        ) : null}
        {state === 'failed' ? show('Try again') : null}
        {state === 'none' ? null : sure ? (
          <div className="gr-few">
            <button type="button" className="press quiet" disabled={busy} onClick={() => ask(false)}>
              Leave it on
            </button>
            <button
              type="button"
              className="press quiet"
              disabled={busy}
              onClick={() => void run(() => engine.hideTrading()).then(() => ask(false))}
            >
              {busy ? 'One moment' : 'Take it off'}
            </button>
          </div>
        ) : (
          <button type="button" className="press quiet" disabled={busy} onClick={() => ask(true)}>
            Take it off my page
          </button>
        )}
        <No words={no} />
      </Box>
    </div>
  );
}
