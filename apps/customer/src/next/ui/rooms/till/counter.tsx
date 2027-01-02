import { useContext, useEffect, useMemo, useState, useSyncExternalStore, type JSX } from 'react';
import { shopJoins } from '../../../base/shop-joins.ts';
import type { TillPart } from '../../../plug/rooms/till.ts';
import { readDollars, typedAs } from '../../../speech/amount.ts';
import { Meant } from '../../../speech/meant.tsx';
import { SpeechSwitch } from '../../../speech/switch.tsx';
import { useSpeech, type Lang } from '../../../speech/speech.ts';
import { HouseIs, useKnown, useOpen } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { CHOOSE_SHOP, isGiven } from '../../pay/my-name.tsx';
import { fromMinor, useOne } from '../family.tsx';
import { Leaves } from '../leaves.tsx';
import { SellAgain } from './again.tsx';
import { Asks } from './asks.tsx';
import type { ScreenProps } from '../screen.ts';
import { Buyer, Seller, TakenBack, type BuyerProps } from './sale.tsx';
import './till.css';

/** What stands in the form: the laptop shows it beside it, as whoever pays will read it. */
export interface Typed {
  readonly title: string;
  readonly amount: string | null;
}
type CounterProps = ScreenProps<TillPart> & {
  typing?: ((now: Typed) => void) | undefined;
  /** They could open a shop with cashiers. */ opens?: boolean;
  /** Opens the move that fills the wallet of whoever pays. Null: back to the sale. */ bring?: BuyerProps['bring'];
};
/** Who said "Not now" to a name for their shop. This browser keeps it under their own name. This holds it where nothing is kept. */
const unnamed = new Set<string>();
export function Counter({ engine, at, to, door, plug, typing, opens = false, bring }: CounterProps): JSX.Element {
  const { owner, sales } = engine,
    user = useSyncExternalStore(owner.watch, owner.read, owner.read);
  // Behind a sale, the cents that a cashier asked to have given back of it.
  const path = /^(?:(sale|pay)\/([A-Za-z0-9_-]{12,40})|(sale)\/([A-Za-z0-9_-]{12,40})\/([1-9]\d{0,13}))$/.exec(at),
    code = path?.[2] ?? path?.[4],
    // A customer stands in this shop and showed it the link.
    guest = shopJoins(at),
    begins = at === '' || !!guest,
    me = useKnown(plug.person?.me),
    { say } = useSpeech(),
    later = useMemo(() => plug.kept?.<boolean>('till-unnamed', false), [plug]),
    // Not read yet is no reason to ask them again.
    asks = useKnown(later) === false || !later,
    // Who reads the name comes late. By then somebody may be at the form, and no question takes that away.
    [begun, begin] = useState(false),
    [, wait] = useState(false);
  return (
    <div className="till" key={JSON.stringify([user, at])}>
      <SpeechSwitch />
      {user ? <Leaves key={user} sales={sales} /> : null}
      {user && path?.[1] !== 'pay' ? <TakenBack sales={sales} but={code} /> : null}
      {!user && guest ? (
        <Joins amount={guest.amount} door={door} />
      ) : !user ? (
        <>
          <h2>{say(path?.[1] === 'pay' ? 'Pay a shop' : 'Take a payment')}</h2>
          <button className="press" onClick={door}>
            {say('Sign in')}
          </button>
        </>
      ) : begins && me && isGiven(me) && !begun && asks && !unnamed.has(user) ? (
        <NameFirst
          handle={me.handle}
          later={() => {
            unnamed.add(user);
            later?.set(true);
            wait(true);
          }}
        />
      ) : begins ? (
        <Start sales={sales} to={to} typing={typing} plug={plug} opens={opens} guest={guest} begin={() => begin(true)} />
      ) : !code ? (
        <p>{say('This isn’t a shop link.')}</p>
      ) : path?.[1] === 'pay' ? (
        <Buyer sales={sales} code={code} plug={plug} bring={bring} />
      ) : (
        <Seller sales={sales} code={code} to={to} asked={path?.[5] && fromMinor(path[5])} />
      )}
      {/* The form says it under its own button. */}
      {user && at !== '' ? <Asks plug={plug} /> : null}
    </div>
  );
}

/** A shop that has nothing here yet, with a customer at its counter. */
function Joins({ amount, door }: { amount: string | null; door(): void }): JSX.Element {
  const { say, money } = useSpeech(),
    { leave } = useContext(HouseIs);
  return (
    <>
      <header>
        <h2>
          {amount
            ? say('A customer here wants to pay you {amount}', { amount: money(cash(amount)) })
            : say('A customer here wants to pay you')}
        </h2>
        <p>{say('You are paid in dollars (USDC), into your own wallet. You need no card machine.')}</p>
        <p>{say('Open an account, then show the customer your code.')}</p>
      </header>
      <button type="button" className="press" onClick={() => (leave ? leave({ room: 'door', part: 'new' }) : door())}>
        {say('Open an account')}
      </button>
      <button type="button" className="till-back" onClick={door}>
        {say('Sign in')}
      </button>
    </>
  );
}

/** Whoever pays reads a name before the price. One that nobody chose looks like somebody else's. */
function NameFirst({ handle, later }: { handle: string; later(): void }): JSX.Element {
  const open = useOpen(),
    { say } = useSpeech();
  return (
    <>
      <header>
        <h2>{say('Name your shop')}</h2>
        <p>{say('Your customers read who they pay. Now that is {name}.', { name: `@${handle}` })}</p>
      </header>
      <button type="button" className="press" onClick={() => open('', CHOOSE_SHOP)}>
        {say('Choose a name')}
      </button>
      <button type="button" className="till-back" onClick={later}>
        {say('Not now')}
      </button>
    </>
  );
}

type StartProps = Pick<TillPart, 'sales'> &
  Pick<CounterProps, 'to' | 'typing' | 'plug'> & {
    /** They could open a shop with cashiers. */ opens: boolean;
    /** A customer waits, and typed this price. */ guest: ReturnType<typeof shopJoins>;
    /** They touched the form. */ begin(): void;
  };
/** The one amount that it means. Null: it means none, or two. */
export function price(typed: string, lang: Lang = 'en'): string | null {
  const read = readDollars(typed, lang);
  return read.is === 'one' ? read.amount : null;
}
/** What the shop has stands behind a press: whoever stands at the counter reads the price and nothing else. */
function ToDollars({ to, plug }: Pick<StartProps, 'to' | 'plug'>): JSX.Element | null {
  const { say } = useSpeech();
  return useKnown(plug.pay?.here) ? (
    <button type="button" className="till-back" onClick={() => to('dollars')}>
      {say('Your dollars and suppliers')}
    </button>
  ) : null;
}
/** Whoever wants rupiah has a shop of their own, where nothing else is spoken of. It is in English, and so is the way to it. */
function ToShop(): JSX.Element | null {
  const { leave } = useContext(HouseIs),
    { lang } = useSpeech();
  return leave && lang === 'en' ? (
    <button type="button" className="till-back" onClick={() => leave({ room: 'more', part: 'shop' })}>
      Sell in Indonesia and get rupiah
    </button>
  ) : null;
}
function Start({ sales, to, typing, plug, opens, guest, begin }: StartProps): JSX.Element {
  const hasShop = useKnown(plug.more?.rooms)?.some((one) => one.name === 'shop'),
    [opened] = useState(Date.now),
    { say, lang, money, no } = useSpeech(),
    [typed, type] = useState(() => (guest?.amount ? typedAs(guest.amount, lang) : '')),
    [what, describe] = useState(''),
    read = readDollars(typed, lang),
    amount = read.is === 'one' ? read.amount : null,
    // Somebody in a hurry types only the amount, and the buyer still reads what it is.
    title = what.trim() || say('Sale'),
    { busy, bad, run, hush } = useOne();
  const reads = amount ? title : what.trim();
  useEffect(() => typing?.({ title: reads, amount }), [typing, reads, amount]);
  return (
    <>
      <header>
        <h2>{say('Take a payment')}</h2>
        <p>{say('Your buyer scans one code. The dollars (USDC) land in your wallet.')}</p>
      </header>
      <form
        className="till-form"
        onClickCapture={begin}
        onSubmit={(e) => {
          e.preventDefault();
          if (!amount) return;
          void run('open', async () => {
            const made = await sales.make({ kind: 'sale', amount, title, opened });
            if ('refused' in made) throw new Error(no(made.refused, made.words));
            to('sale/' + made.done.code);
          });
        }}
      >
        <SellAgain
          sales={sales}
          off={!!busy}
          on={{ what: what.trim(), amount }}
          pick={(one) => {
            hush();
            type(typedAs(one.amount, lang));
            describe(one.what);
          }}
        />
        <label>
          {say('Amount')}
          <span className="till-amount">
            <span>{money('$')}</span>
            <input
              aria-label={say('Amount in dollars')}
              inputMode="decimal"
              placeholder="0"
              autoFocus={matchMedia('(pointer: fine)').matches}
              disabled={!!busy}
              value={typed}
              onChange={(e) => {
                hush();
                begin();
                type(e.target.value);
              }}
            />
          </span>
        </label>
        <Meant of={read} pick={type} off={!!busy} />
        <label>
          {say('What for?')}
          <input
            maxLength={200}
            placeholder={say('Coffee and a pastry')}
            disabled={!!busy}
            value={what}
            onChange={(e) => {
              hush();
              begin();
              describe(e.target.value);
            }}
          />
        </label>
        <p>{say('Your buyer reads this before paying. The code lasts 15 minutes.')}</p>
        {bad ? <p role="alert">{bad}</p> : null}
        <button className="press" disabled={!amount || !!busy}>
          {busy ? say('Making code…') : amount ? say('Show code for {amount}', { amount: money(cash(amount)) }) : say('Show code')}
        </button>
        <Asks plug={plug} />
      </form>
      {opens ? (
        <button type="button" className="till-back" onClick={() => to('name')}>
          {say('Cashiers, cash and closing the day')}
        </button>
      ) : null}
      <ToDollars to={to} plug={plug} />
      {hasShop ? <ToShop /> : null}
    </>
  );
}
