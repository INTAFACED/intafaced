/** One payment that came in: what is certain about it, what can go back, and the way of the money to trading. */
import { useState, type JSX } from 'react';
import { cmp, sub } from '../../../base/dec.ts';
import { useLive } from '../../../base/use-live.ts';
import { sum } from '../../../get-paid/words.ts';
import type { Came } from '../../../plug/rooms/get-paid.ts';
import { known } from '../../columns/trail.ts';
import { Sum } from '../family.tsx';
import { No, useGo, useHere } from './kit.tsx';
import { timeOf } from './says.ts';

/** Only money that nothing can take back, and of which nothing went back, is offered for trading. What was paid by card isn't in the wallet at all. */
export const canTrade = (c: Pick<Came, 'final' | 'back' | 'backComing' | 'wallet'>): boolean =>
  c.wallet !== null && c.final && c.back === '0' && c.backComing === '0';
const whereIs = ({ wallet, final, stray, from, back, backComing, left }: Came): string =>
  stray
    ? `${from} sent this by themselves and never said yes to it here, so it bought nothing. If you don’t know what it is for, give it back.`
    : back !== '0' || backComing !== '0'
      ? `${sum(left)} of it stays in ${wallet === null ? 'Spending' : 'your wallet'}.`
      : wallet === null
        ? 'Paid by card, and in Spending.'
        : final
          ? 'In your wallet, for good.'
          : 'In your wallet. It is certain in a few minutes.';

export function Receipt({ code, id }: { code: string; id: string }): JSX.Element {
  const { engine, Box, to, trade } = useHere(),
    now = useLive(engine.sale(code)),
    came = known(now)?.came.find((c) => c.id === id);
  if (!came)
    return (
      <div className="gr one">
        <Box>
          <p className="rk-note">
            {now.is === 'unknown'
              ? now.why
              : known(now)
                ? 'This payment isn’t there any more. The network took its block back.'
                : 'Reading it'}
          </p>
          <button type="button" className="press quiet" onClick={() => to('')}>
            Get paid
          </button>
        </Box>
      </div>
    );
  const gone = came.left === '0' && came.backComing === '0';
  return (
    <div className="gr two">
      <div className="gr-col">
        <Box className="gr-main">
          <header className="gr-top">
            <button type="button" className="m-copy" onClick={() => to('')}>
              ← Get paid
            </button>
          </header>
          <div className="gr-sum">
            <h2>From {came.from}</h2>
            <Sum>{sum(came.amount)}</Sum>
            <p className="rk-note">{gone ? 'All of it went back.' : whereIs(came)}</p>
          </div>
          <dl className="gr-facts">
            <Fact name="For">{came.for}</Fact>
            <Fact name="When">{timeOf(came.at)}</Fact>
            {came.back !== '0' ? (
              <Fact name="Went back">
                {sum(came.back)}
                {came.backAt ? `, ${timeOf(came.backAt)}` : ''}
              </Fact>
            ) : null}
            {came.backComing !== '0' ? <Fact name="On its way back">{sum(came.backComing)}</Fact> : null}
            {came.wallet === null ? null : <Fact name="From the wallet">{`${came.wallet.slice(0, 6)}…${came.wallet.slice(-4)}`}</Fact>}
            <Fact name="Receipt">
              <code>{came.id}</code>
            </Fact>
          </dl>
          {came.transaction?.url ? (
            <a className="m-copy" href={came.transaction.url} target="_blank" rel="noreferrer">
              See it on the network
            </a>
          ) : null}
        </Box>
      </div>
      <div className="gr-col">
        {canTrade(came) ? (
          <Box title="Trade with it">
            <div className="gr-in">
              <p className="rk-note">It lies in your wallet. You see what is free there, and what it comes to, before anything moves.</p>
              <button type="button" className="press" onClick={() => trade(came.amount)}>
                Move to trading
              </button>
            </div>
          </Box>
        ) : null}
        {gone ? null : came.wallet === null ? (
          <Box title="Give it back">
            <p className="rk-note">This was paid by card, so it goes back to the card. That is done in your till.</p>
          </Box>
        ) : (
          <GiveBack came={came} />
        )}
      </div>
    </div>
  );
}
const Fact = ({ name, children }: { name: string; children: React.ReactNode }): JSX.Element => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);
function GiveBack({ came }: { came: Came }): JSX.Element {
  const { engine, Box, Hold } = useHere(),
    left = came.left,
    [on, open] = useState(false),
    [text, type] = useState(left),
    { busy, no, run } = useGo(),
    valid = /^\d{1,12}(\.\d{1,6})?$/.test(text) && !/^0+(\.0+)?$/.test(text) && cmp(text, left) <= 0;
  if (left === '0') return <></>;
  if (!on)
    return (
      <Box title="Give it back">
        <div className="gr-in">
          <p className="rk-note">All of it or a part. It goes to the wallet it came from, and never to another one.</p>
          <button type="button" className="press quiet" onClick={() => (type(left), open(true))}>
            Give back
          </button>
        </div>
      </Box>
    );
  return (
    <Box title="Give it back">
      <div className="gr-in">
        <label className="rk-field">
          <span>$</span>
          <input value={text} inputMode="decimal" aria-label="How much goes back" onChange={(e) => type(e.target.value.trim())} />
        </label>
        <p className={valid || text === '' ? 'rk-note' : 'rk-warn'}>
          {!valid && text !== ''
            ? `At most ${sum(left)} can go back.`
            : valid && cmp(text, left) < 0
              ? `${sum(sub(left, text))} of it stays with you.`
              : came.final
                ? 'It leaves your wallet at once.'
                : 'It leaves your wallet as soon as the payment is certain.'}
        </p>
        <Hold off={!valid || busy} go={() => void run(() => engine.giveBack(came, text)).then((done) => done && open(false))}>
          {busy ? 'One moment' : valid ? `Hold to give back ${sum(text)}` : 'How much?'}
        </Hold>
        <button type="button" className="press quiet" onClick={() => open(false)}>
          Cancel
        </button>
        <No words={no} />
      </div>
    </Box>
  );
}
