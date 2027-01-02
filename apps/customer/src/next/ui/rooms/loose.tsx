/** What came to this wallet without the link. Only the seller knows what it was for, so they say it, and the two answers stand beside each amount. */
import { useState, type JSX } from 'react';
import { clockTime } from '../../../shared/time.ts';
import { cmp } from '../../base/dec.ts';
import type { GetPaidPart, Loose, Sale } from '../../plug/rooms/get-paid.ts';
import { useSpeech } from '../../speech/speech.ts';
import { cash } from '../columns/figure.ts';
import { useOne } from './family.tsx';
import './loose.css';

export function CameLoose({
  of,
  take,
  stray,
}: {
  of: Pick<Sale, 'loose'> & { readonly offer: Pick<Sale['offer'], 'code' | 'amount' | 'paid' | 'kind' | 'state'> };
  take: GetPaidPart['byHand'];
  /** It was for nothing here. Where it stands now it can be refunded. */
  stray?: ((payment: string) => void) | undefined;
}): JSX.Element | null {
  const { say, money, no } = useSpeech(),
    { busy, bad, run } = useOne(),
    [done, add] = useState<readonly string[]>([]),
    keyOf = (l: Loose): string => `${l.tx} ${l.log}`,
    all = (of.loose ?? []).filter((l) => !done.includes(keyOf(l))),
    says = (l: Loose, as: 'paid' | 'stray') =>
      void run(as, async () => {
        const said = await take(of.offer.code, l, as);
        if ('refused' in said) throw new Error(no(said.refused, said.words));
        add((was) => [...was, keyOf(l)]);
        if (as === 'stray') stray?.(said.done.payment);
      });
  if (all.length === 0) return null;
  return (
    <section className="gr-loose">
      <h3>{say('Sent without the link')}</h3>
      <p className="rk-note">{say('This came to your wallet by transfer. Check with your buyer before you count it.')}</p>
      {all.map((l) => (
        <div key={keyOf(l)}>
          <p>
            <b>{money(cash(l.amount))}</b> · {clockTime(l.at)} ·{' '}
            <span translate="no">
              {l.from.slice(0, 6)}…{l.from.slice(-4)}
            </span>
          </p>
          <div className="gr-loose-does">
            {of.offer.paid === true || cmp(l.amount, of.offer.amount) < 0 ? null : (
              <button type="button" className="press quiet" disabled={!!busy} onClick={() => says(l, 'paid')}>
                {say('It paid for this')}
              </button>
            )}
            <button type="button" className="press quiet" disabled={!!busy} onClick={() => says(l, 'stray')}>
              {say('Refund it')}
            </button>
          </div>
        </div>
      ))}
      {of.offer.kind === 'member' && of.offer.state !== 'ended' ? (
        <p className="rk-note">{say('This opens no group access. To give it, import them under Existing members.')}</p>
      ) : null}
      {bad ? <p role="alert">{bad}</p> : null}
    </section>
  );
}
/** Before it goes back: an exchange sends from an address that isn't its customer's. */
export function BackByHand(): JSX.Element {
  const { say } = useSpeech();
  return (
    <p className="rk-warn">
      {say('It goes back to the wallet it came from. If that was an exchange, it’s lost there: ask your buyer first.')}
    </p>
  );
}
