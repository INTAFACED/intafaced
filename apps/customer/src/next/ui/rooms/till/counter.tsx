import { useState, useSyncExternalStore, type JSX } from 'react';
import { cmp, plain } from '../../../base/dec.ts';
import type { TillPart } from '../../../plug/rooms/till.ts';
import { cash } from '../../columns/kit.tsx';
import { useOne } from '../family.tsx';
import { SellAgain } from './again.tsx';
import type { ScreenProps } from '../screen.ts';
import { Buyer, Seller } from './sale.tsx';
import './till.css';

export function Counter({ engine, at, to, door, plug }: ScreenProps<TillPart>): JSX.Element {
  const { owner, sales } = engine,
    user = useSyncExternalStore(owner.watch, owner.read, owner.read);
  const path = /^(sale|pay)\/([A-Za-z0-9_-]{12,40})$/.exec(at),
    code = path?.[2];
  return (
    <div className="till" key={JSON.stringify([user, at])}>
      {!user ? (
        <>
          <h2>{path?.[1] === 'pay' ? 'Pay a shop' : 'Take a payment'}</h2>
          <button className="press" onClick={door}>
            Sign in
          </button>
        </>
      ) : at === '' ? (
        <Start sales={sales} to={to} />
      ) : !code ? (
        <p>This isn’t a shop link.</p>
      ) : path?.[1] === 'pay' ? (
        <Buyer sales={sales} code={code} plug={plug} />
      ) : (
        <Seller sales={sales} code={code} to={to} />
      )}
    </div>
  );
}

type StartProps = Pick<TillPart, 'sales'> & Pick<ScreenProps, 'to'>;
export function price(typed: string): string | null {
  const amount = typed.trim().replace(',', '.');
  return /^(0|[1-9]\d{0,11})(\.\d{1,2})?$/.test(amount) && cmp(amount, '0') > 0 ? plain(amount) : null;
}
function Start({ sales, to }: StartProps): JSX.Element {
  const [opened] = useState(Date.now),
    [typed, type] = useState(''),
    [what, say] = useState(''),
    amount = price(typed),
    title = what.trim(),
    { busy, bad, run, hush } = useOne();
  return (
    <>
      <header>
        <h2>Take a payment</h2>
        <p>One buyer · USDC</p>
      </header>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!amount || !title) return;
          void run('open', async () => {
            const made = await sales.make({ kind: 'sale', amount, title, opened });
            if ('refused' in made) throw new Error(made.words);
            to('sale/' + made.done.code);
          });
        }}
      >
        <SellAgain
          sales={sales}
          off={!!busy}
          on={{ what: title, amount: typed }}
          pick={(one) => {
            hush();
            type(one.amount);
            say(one.what);
          }}
        />
        <label>
          Amount
          <span className="till-amount">
            $
            <input
              aria-label="Amount in dollars"
              inputMode="decimal"
              disabled={!!busy}
              value={typed}
              onChange={(e) => {
                hush();
                type(e.target.value);
              }}
            />
          </span>
        </label>
        {typed && !amount ? <p role="alert">Use a positive amount with up to two decimal places.</p> : null}
        <label>
          What for?
          <input
            maxLength={200}
            placeholder="Coffee and a pastry"
            disabled={!!busy}
            value={what}
            onChange={(e) => {
              hush();
              say(e.target.value);
            }}
          />
        </label>
        <p>The buyer will see this description. The code lasts 15 minutes.</p>
        {bad ? <p role="alert">{bad}</p> : null}
        <button className="press" disabled={!amount || !title || !!busy}>
          {busy ? 'Making code…' : amount ? 'Show code for ' + cash(amount) : 'Show code'}
        </button>
      </form>
    </>
  );
}
