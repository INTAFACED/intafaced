import { useContext, useEffect, useState, useSyncExternalStore, type JSX } from 'react';
import { cmp, plain } from '../../../base/dec.ts';
import type { TillPart } from '../../../plug/rooms/till.ts';
import { cash, HouseIs, useKnown, useOpen } from '../../columns/kit.tsx';
import { CHOOSE_SHOP, isGiven } from '../../pay/my-name.tsx';
import { useOne } from '../family.tsx';
import { SellAgain } from './again.tsx';
import type { ScreenProps } from '../screen.ts';
import { Buyer, Seller, TakenBack } from './sale.tsx';
import './till.css';

/** What stands in the form: the laptop shows it beside it, as whoever pays will read it. */
export interface Typed {
  readonly title: string;
  readonly amount: string | null;
}
type CounterProps = ScreenProps<TillPart> & { typing?: ((now: Typed) => void) | undefined };
export function Counter({ engine, at, to, door, plug, typing }: CounterProps): JSX.Element {
  const { owner, sales } = engine,
    user = useSyncExternalStore(owner.watch, owner.read, owner.read);
  const path = /^(sale|pay)\/([A-Za-z0-9_-]{12,40})$/.exec(at),
    code = path?.[2],
    me = useKnown(plug.person?.me),
    [later, wait] = useState(false);
  return (
    <div className="till" key={JSON.stringify([user, at])}>
      {user && path?.[1] !== 'pay' ? <TakenBack sales={sales} but={code} /> : null}
      {!user ? (
        <>
          <h2>{path?.[1] === 'pay' ? 'Pay a shop' : 'Take a payment'}</h2>
          <button className="press" onClick={door}>
            Sign in
          </button>
        </>
      ) : at === '' && me && isGiven(me) && !later ? (
        <NameFirst handle={me.handle} later={() => wait(true)} />
      ) : at === '' ? (
        <Start sales={sales} to={to} typing={typing} plug={plug} />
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

/** Whoever pays reads a name before the price. One that nobody chose looks like somebody else's. */
function NameFirst({ handle, later }: { handle: string; later(): void }): JSX.Element {
  const open = useOpen();
  return (
    <>
      <header>
        <h2>What is your shop called?</h2>
        <p>Your customers read who they pay. Now that is @{handle}.</p>
      </header>
      <button type="button" className="press" onClick={() => open('', CHOOSE_SHOP)}>
        Choose a name
      </button>
      <button type="button" className="till-back" onClick={later}>
        Not now
      </button>
    </>
  );
}

type StartProps = Pick<TillPart, 'sales'> & Pick<CounterProps, 'to' | 'typing' | 'plug'>;
export function price(typed: string): string | null {
  const amount = typed.trim().replace(',', '.');
  return /^(0|[1-9]\d{0,11})(\.\d{1,2})?$/.test(amount) && cmp(amount, '0') > 0 ? plain(amount) : null;
}
/** What the shop has stands behind a press: whoever stands at the counter reads the price and nothing else. */
function ToDollars({ to, plug }: Pick<StartProps, 'to' | 'plug'>): JSX.Element | null {
  return useKnown(plug.pay?.here) ? (
    <button type="button" className="till-back" onClick={() => to('dollars')}>
      Your dollars and suppliers
    </button>
  ) : null;
}
/** Whoever wants rupiah has a shop of their own, where nothing else is spoken of. */
function ToShop(): JSX.Element | null {
  const { leave } = useContext(HouseIs);
  return leave ? (
    <button type="button" className="till-back" onClick={() => leave({ room: 'more', part: 'shop' })}>
      Sell in Indonesia and get rupiah
    </button>
  ) : null;
}
function Start({ sales, to, typing, plug }: StartProps): JSX.Element {
  const hasShop = useKnown(plug.more?.rooms)?.some((one) => one.name === 'shop'),
    [opened] = useState(Date.now),
    [typed, type] = useState(''),
    [what, say] = useState(''),
    amount = price(typed),
    title = what.trim(),
    { busy, bad, run, hush } = useOne();
  useEffect(() => typing?.({ title, amount }), [typing, title, amount]);
  return (
    <>
      <header>
        <h2>Take a payment</h2>
        <p>Your buyer scans one code. The dollars (USDC) land in your wallet.</p>
      </header>
      <form
        className="till-form"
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
              placeholder="0"
              autoFocus={matchMedia('(pointer: fine)').matches}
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
        <p>Your buyer reads this before paying. The code lasts 15 minutes.</p>
        {bad ? <p role="alert">{bad}</p> : null}
        <button className="press" disabled={!amount || !title || !!busy}>
          {busy ? 'Making code…' : amount ? 'Show code for ' + cash(amount) : 'Show code'}
        </button>
      </form>
      <ToDollars to={to} plug={plug} />
      {hasShop ? <ToShop /> : null}
    </>
  );
}
