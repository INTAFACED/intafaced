/** What came to this wallet without the link. Only the seller knows what it was for, so they say it, and the two answers stand beside each amount. */
import { useContext, useState, useSyncExternalStore, type JSX } from 'react';
import { clockTime } from '../../../shared/time.ts';
import { cameElse, type CameElse } from '../../base/came-else.ts';
import { cmp } from '../../base/dec.ts';
import type { GetPaidPart, Loose, Sale } from '../../plug/rooms/get-paid.ts';
import { useSpeech } from '../../speech/speech.ts';
import { cash } from '../columns/figure.ts';
import { HouseIs, useKnown } from '../columns/kit.tsx';
import type { Page } from '../columns/trail.ts';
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
/**
 * What came in another coin and may have been meant for that link or sale. Nothing once it is paid, and nothing where it pays another wallet than the one
 * that is open here: then whoever stands at the till reads nothing of their own there.
 */
export function useCameElse(
  of: Pick<Sale['offer'], 'amount' | 'paid' | 'createdAt' | 'wallet'> | undefined,
  wallet: GetPaidPart['wallet'],
): readonly CameElse[] {
  const plug = useContext(HouseIs)?.plug,
    open = useSyncExternalStore(wallet.watch, wallet.read, wallet.read),
    moves = useKnown(plug?.money?.moves),
    holdings = useKnown(plug?.holdings);
  if (!of?.wallet || of.wallet.toLowerCase() !== open?.toLowerCase() || of.paid === true || !moves || !holdings) return [];
  return cameElse({ amount: of.amount, since: Date.parse(of.createdAt), now: Date.now() }, moves, holdings);
}
/** `opens`: the form that sends it back, filled in. Without one, it says where that is. */
export function InAnotherCoin({
  all,
  opens,
}: {
  all: readonly CameElse[];
  opens?: ((page: Page) => void) | undefined;
}): JSX.Element | null {
  const { say, money } = useSpeech();
  if (all.length === 0) return null;
  return (
    <section className="gr-loose">
      <h3>{say('Came in another coin')}</h3>
      <p className="rk-note">{say('Only USDC counts as paid here. Check with your buyer, send this back, and they can pay again.')}</p>
      {all.map(({ id, amount, asset, worth, at, from }) => (
        <div key={id}>
          <p>
            <b translate="no">
              {amount} {asset}
            </b>{' '}
            · {say('about {amount}', { amount: money(cash(worth)) })} · {clockTime(at)} ·{' '}
            <span translate="no">
              {from.slice(0, 6)}…{from.slice(-4)}
            </span>
          </p>
          {opens ? (
            <div className="gr-loose-does">
              <button
                type="button"
                className="press quiet"
                onClick={() => opens({ k: 'send', to: from, name: null, asset, amount, from: 'wallet' })}
              >
                {say('Send it back')}
              </button>
            </div>
          ) : null}
        </div>
      ))}
      {opens ? null : <p className="rk-note">{say('Send it back from Money.')}</p>}
      <BackByHand />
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
