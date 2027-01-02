/** One payment that came in: what is certain about it, what can go back, and the way of the money to trading. */
import { useState, type JSX } from 'react';
import { cmp } from '../../../base/dec.ts';
import { NOT_YET } from '../../../base/known.ts';
import { useLive } from '../../../base/use-live.ts';
import { MAY_BE_UNDONE, mayAskSays, sum, sumInCents, waitsSays } from '../../../get-paid/words.ts';
import type { Came } from '../../../plug/rooms/get-paid.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { WalletAsking } from '../../pay/wallet-asks.tsx';
import { known } from '../../columns/trail.ts';
import { useAmount } from '../../columns/which-number.tsx';
import { Sum } from '../family.tsx';
import { BackByHand } from '../loose.tsx';
import { ReceiptFile } from '../receipt-file.tsx';
import { No, useGo, useHere } from './kit.tsx';
import { isGone, leavesSays, notSentSays, timeOf } from './says.ts';

/** Only money that nothing can take back, and of which nothing went back, is offered for trading. What was paid by card isn't in the wallet at all. */
export const canTrade = (c: Pick<Came, 'final' | 'back' | 'backComing' | 'wallet' | 'toSend' | 'waiting'>): boolean =>
  c.wallet !== null && c.final && c.back === '0' && c.backComing === '0' && !c.toSend && !c.waiting?.length;
const whereIs = ({ wallet, final, stray, from, back, backComing, left }: Came, spends: boolean | null): string =>
  stray
    ? `${from} sent this without a purchase. Refund it if you don’t know what it’s for.`
    : back !== '0' || backComing !== '0'
      ? `${sum(left)} kept${wallet !== null || spends === false ? ' in your wallet' : spends ? ' in Spending' : ''}.`
      : wallet === null
        ? `Paid by card${spends === null ? '' : spends ? '. In Spending' : ', into your wallet'}.`
        : final
          ? 'In your wallet, confirmed.'
          : `In your wallet. ${MAY_BE_UNDONE}`;

export function Receipt({ code, id }: { code: string; id: string }): JSX.Element {
  const { engine, Box, to, trade, spends } = useHere(),
    now = useLive(engine.sale(code)),
    sale = known(now),
    came = sale?.came.find((c) => c.id === id),
    bill = sale?.offer.invoice;
  if (!came)
    return (
      <div className="gr one">
        <Box>
          <p className="rk-note">
            {now.is === 'unknown' ? now.why : sale ? 'This payment no longer exists. The network reversed its block.' : 'Loading payment'}
          </p>
          <button type="button" className="press quiet" onClick={() => to('')}>
            Get paid
          </button>
        </Box>
      </div>
    );
  const gone = isGone(came);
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
            <p className="rk-note">{gone ? 'Fully refunded.' : whereIs(came, spends)}</p>
          </div>
          <dl className="gr-facts">
            {bill ? <Fact name="Invoice">{`${bill.number} · ${bill.to}`}</Fact> : null}
            <Fact name="For">{came.for}</Fact>
            <Fact name="Date">{timeOf(came.at)}</Fact>
            {came.back !== '0' ? (
              <Fact name="Refunded">
                {sum(came.back)}
                {came.backAt ? `, ${timeOf(came.backAt)}` : ''}
              </Fact>
            ) : null}
            {came.backComing !== '0' ? <Fact name="Refund on its way">{sum(came.backComing)}</Fact> : null}
            {came.wallet === null ? null : <Fact name="From wallet">{`${came.wallet.slice(0, 6)}…${came.wallet.slice(-4)}`}</Fact>}
            <Fact name="Payment ID">
              <code>{came.id}</code>
            </Fact>
          </dl>
          {came.final ? <ReceiptFile className="m-copy" get={() => engine.receipt({ sold: came.id })} /> : null}
          {came.transaction?.url ? (
            <a className="m-copy" href={came.transaction.url} target="_blank" rel="noreferrer">
              View on explorer
            </a>
          ) : null}
        </Box>
      </div>
      <div className="gr-col">
        {canTrade(came) ? (
          <Box title="Trading">
            <div className="gr-in">
              <p className="rk-note">Trade with this money. You see the available amount and what arrives before anything moves.</p>
              <button type="button" className="press" onClick={() => trade(came.amount)}>
                Move to trading
              </button>
            </div>
          </Box>
        ) : null}
        {gone ? null : came.wallet === null ? (
          <Box title="Refund">
            <div className="gr-in">
              <p className="rk-note">Paid by card, so the refund goes to the card. Refund it in Take a payment.</p>
            </div>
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
  return (
    <>
      <Waiting came={came} />
      <Refund came={came} />
    </>
  );
}
/** Given back, and it hasn't left. While the network could still undo the payment they can take it back. */
function Waiting({ came }: { came: Came }): JSX.Element | null {
  const { engine, Box } = useHere(),
    { busy, no, run } = useGo();
  if (!came.waiting?.length) return null;
  return (
    <Box title="Refund">
      <div className="gr-in">
        {came.waiting.map((one) => (
          <div key={one.back}>
            <p className="rk-note">{waitsSays(one, { came, byItself: engine.leavesByItself?.(came) === true })}</p>
            {came.final ? null : (
              <button
                type="button"
                className="press quiet"
                disabled={busy}
                onClick={() => void run(() => engine.cancelBack(came, one.back))}
              >
                {busy ? 'One moment' : `Cancel the refund of ${sumInCents(one.amount)}`}
              </button>
            )}
          </div>
        ))}
        <No words={no} />
      </div>
    </Box>
  );
}
function Refund({ came }: { came: Came }): JSX.Element {
  const { engine, Box, Hold } = useHere(),
    left = came.left,
    leaving = useKnown(engine.leaving ?? NOT_YET),
    allAsked = useKnown(engine.inWallet ?? NOT_YET),
    { pay } = usePlug(),
    [on, open] = useState(false),
    [text, type] = useState(left),
    { field, which, asks } = useAmount(text, type),
    { busy, no, run } = useGo(),
    valid = /^\d{1,12}(\.\d{1,6})?$/.test(text) && !/^0+(\.0+)?$/.test(text) && cmp(text, left) <= 0;
  if (came.toSend) {
    const { amount, over, back } = came.toSend,
      asked = allAsked?.find((one) => one.back === back);
    if (!over && leaving?.includes(back))
      return (
        <Box title="Refund">
          <div className="gr-in">
            <p className="rk-note">Sending your refund of {sumInCents(amount)}…</p>
          </div>
        </Box>
      );
    return (
      <Box title="Refund">
        <div className="gr-in">
          <p className="rk-note">{notSentSays(came.toSend)}</p>
          {!over && asked ? <p className="rk-warn">{mayAskSays(asked.name)}</p> : null}
          {over ? null : (
            <Hold off={busy} go={() => void run(() => engine.sendBack(came))}>
              {busy ? 'One moment' : `Hold to send ${sum(amount)}`}
            </Hold>
          )}
          <No words={no} />
        </div>
      </Box>
    );
  }
  // While one is on its way from their own wallet, the next waits until our service has seen it.
  if (left === '0' || (came.ownBack && came.backComing !== '0')) return <></>;
  if (!on)
    return (
      <Box title="Refund">
        <div className="gr-in">
          <p className="rk-note">Refund all or part of it. The money goes back only to the wallet that paid.</p>
          <WalletAsking />
          <button type="button" className="press quiet" onClick={() => (type(left), open(true))}>
            Refund
          </button>
        </div>
      </Box>
    );
  return (
    <Box title="Refund">
      <div className="gr-in">
        <label className="rk-field">
          <span>$</span>
          <input {...field} aria-label="Refund amount" />
        </label>
        {which}
        {came.byHand ? <BackByHand /> : null}
        <p className={valid || asks || text === '' ? 'rk-note' : 'rk-warn'}>
          {!valid && !asks && text !== '' ? `You can refund up to ${sum(left)}.` : leavesSays(came, valid ? text : left)}
        </p>
        <Hold off={!valid || busy} go={() => void run(() => engine.giveBack(came, text)).then((done) => done && open(false))}>
          {busy ? 'One moment' : valid ? `Hold to refund ${sum(text)}` : 'Enter an amount'}
        </Hold>
        <WalletAsking />
        <button type="button" className="press quiet" onClick={() => (pay?.leaveAsked?.(), open(false))}>
          Cancel
        </button>
        <No words={no} />
      </div>
    </Box>
  );
}
