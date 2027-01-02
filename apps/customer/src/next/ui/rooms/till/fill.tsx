/** What the wallet lacks for a sale, brought from Trading in one move, so nobody stands at a counter with a refusal and no way on. */
import { useRef, type JSX } from 'react';
import type { Dec } from '../../../plug.ts';
import { useSpeech } from '../../../speech/speech.ts';
import { cash } from '../../columns/figure.ts';
import { sumIn } from '../../columns/outcome.ts';
import type { Page } from '../../columns/trail.ts';
import { LoanFor } from '../borrow/to-pay.tsx';
import { topUpPage, useTopUp } from '../pay/bring.tsx';
import { useOwnWallet } from '../pay/pay-from.tsx';

/** `bring`: opens that move or its review. Null: it is over, so back to the sale. */
export function Fill({ amount, bring }: { amount: Dec; bring(page: Page | null): void }): JSX.Element | null {
  const { say, money, heard } = useSpeech(),
    own = useOwnWallet('shop', true),
    began = useRef(false),
    { coming, settling, move, less } = useTopUp(own.lacks(amount, null), own.at, 'wallet', () => {
      if (began.current) bring(null);
      began.current = false;
    }),
    open = (page: Page): void => {
      began.current = true;
      bring(page);
    };
  if (coming)
    return (
      <>
        <p role="status">
          {say(
            coming.state === 'needs you'
              ? 'Your transfer from Trading waits for you.'
              : 'Your money is on its way from Trading. You can pay as soon as it’s here.',
          )}
        </p>
        <button type="button" className="press" onClick={() => open({ k: 'move', id: coming.id })}>
          {say('View transfer')}
        </button>
      </>
    );
  if (settling) return <p role="status">{say('Checking your wallet…')}</p>;
  if (own.lacks(amount, null) === null) return null;
  if (move === null) return <p role="status">{say('Checking Trading…')}</p>;
  if (move === 'less')
    return (
      <>
        <p role="status">
          {own.savingsFirst
            ? say('Trading doesn’t have enough either. Move money from savings to your wallet, or add some.')
            : say('Trading doesn’t have enough either. Add money first.')}
        </p>
        {less && !own.savingsFirst ? <LoanFor lacks={less} /> : null}
      </>
    );
  if ('why' in move) return <p role="status">{heard(move.why)}</p>;
  return (
    <>
      <button type="button" className="press" onClick={() => open(topUpPage(move.leaves, 'wallet'))}>
        {say('Move {amount} from Trading', { amount: money(cash(move.leaves)) })}
      </button>
      <p className="rk-note">{say('Includes a {fee} fee, the same for any amount.', { fee: money(sumIn('USDC', move.fee)) })}</p>
    </>
  );
}
