/** Pay on the phone: the line and the people first. Forms and reviews are the sheets every room of the phone has. */
import { useContext, useEffect, useRef, useSyncExternalStore, type JSX } from 'react';
import type { PayPart } from '../../../plug/rooms/pay.ts';
import { HouseIs, useKnown, usePlug } from '../../columns/kit.tsx';
import { Hold } from '../../glass/hold.tsx';
import { usePay } from '../../pay/here.ts';
import { useBetween } from '../../pay/all-between.ts';
import { PayLine } from '../../pay/lines.tsx';
import { MyCode } from '../../pay/my-code.tsx';
import { useOpens } from '../../phone/opens.ts';
import { Line as Row } from '../../phone/home.tsx';
import { Pane } from '../../phone/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { sum } from '../../pay/words.ts';
import { dayOf } from '../../pay/more-words.ts';
import { Letter } from '../family.tsx';
import { GoesOut, useDue } from './next.tsx';
import { usePrepared } from './prepared.ts';
import { isShop, together, useShopsPaid } from './shops-paid.ts';
import { AtShop, Bill, Examples, Line, People, useHasCard, Ways, type Begins } from './parts.tsx';
import { Invoice, hand } from './invoice.tsx';
import { ShopPay, scan } from './shop-pay.tsx';
import { ShopJoins } from './shop-joins.tsx';
import { StopBill } from './stop-bill.tsx';
import { PASSES } from './passes-in.ts';
import './pay.css';

export function PayPhone(props: ScreenProps<PayPart>): JSX.Element {
  const { owner } = props.engine.card,
    user = useSyncExternalStore(owner.watch, owner.read, owner.read),
    { leave } = useContext(HouseIs),
    /** What is paid with a pass lies in the room of passes. */ to = (where: string): void =>
      where.startsWith(PASSES) && leave ? leave({ room: 'more', part: where }) : props.to(where);
  return user ? <Yours key={user} {...props} to={to} /> : <Outside door={props.door} />;
}
function Yours({ engine, at, to }: ScreenProps<PayPart>): JSX.Element {
  const pay = usePay(),
    open = useOpens(),
    card = useHasCard(),
    people = useKnown(usePlug().pay?.people),
    between = useBetween(usePlug().pay),
    due = useDue(between ? between.on : null),
    [kind, id] = at.split('/'),
    begins: Begins = {
      people: (asked) => open({ k: 'pay', ...asked }, -1),
      address: (address, amount) => open({ k: 'send', to: address, name: null, ...(amount ? { asset: 'USDC', amount } : {}) }, -1),
      bill: (one) => to(`bill/${one}`),
      shop(code) {
        scan(code);
        to('shop');
      },
      pass: (where) => to(where),
      invoice(text) {
        hand(text);
        to('invoice/new');
      },
      bring: (page) => open(page, -1),
    },
    asked = useRef(''),
    begin = useRef(begins);
  // Somebody's own code was scanned: the form that pays them opens once, and nothing goes by that.
  useEffect(() => {
    begin.current = begins;
  });
  useEffect(() => {
    const which = kind === 'to' && id ? id : kind === 'ask' ? '/ask' : null;
    if (!which || !pay || asked.current === which) return;
    asked.current = which;
    begin.current.people(kind === 'ask' ? { way: 'ask' } : { names: [which] });
  }, [kind, id, pay]);
  const prepared = usePrepared(kind === 'ai' && id ? id : null, (page) => open(page, -1));
  if (kind === 'invoice' && id)
    return (
      <Pane className="py-main" label="Pay an invoice">
        <Invoice
          key={id}
          activity={() => open({ k: 'activity' }, -1)}
          engine={engine}
          id={id}
          back={() => to('')}
          bring={(page) => open(page, -1)}
        />
      </Pane>
    );
  if (kind === 'shop')
    return (
      <Pane className="py-main" label="Pay a shop">
        <ShopPay
          key={at}
          engine={engine}
          id={id}
          to={to}
          bring={(page) => open(page, -1)}
          hold={({ off, go, words }) => (
            <Hold off={off} go={go} thumb>
              {words}
            </Hold>
          )}
        />
      </Pane>
    );
  if (kind === 'joins')
    return (
      <Pane className="py-main" label="Pay a shop">
        <ShopJoins engine={engine} back={() => to('')} />
      </Pane>
    );
  if (kind === 'stop' && id)
    return (
      <Pane className="py-main" label="Bill">
        <StopBill key={id} engine={engine} id={id} back={() => to('')} bring={(page) => open(page, -1)} />
      </Pane>
    );
  if (kind === 'bill' && id)
    return (
      <Pane className="py-main" label="Bill">
        <Bill
          engine={engine}
          id={id}
          back={() => to('')}
          hold={({ off, go, words }) => (
            <Hold off={off} go={go} thumb>
              {words}
            </Hold>
          )}
        />
      </Pane>
    );
  return (
    <div className="pyp">
      <Pane className="py-main" label="Pay">
        {prepared ? (
          <p className="rk-warn" role="alert">
            {prepared}
          </p>
        ) : null}
        <Line engine={engine} begins={begins} figure={!!pay} phone>
          {!pay ? (
            <p className="rk-note">Payments by name are unavailable. You can still use an address or a link.</p>
          ) : people?.length ? (
            <People begins={begins} most={8} />
          ) : people ? (
            <Examples />
          ) : null}
        </Line>
      </Pane>
      {pay && people && !people.length ? (
        <Pane label="Receive money">
          <div className="ttl">
            <h2>Receive money</h2>
          </div>
          <MyCode says="Share your name or QR code." go={(page) => open(page, -1)} />
        </Pane>
      ) : null}
      {pay ? <Between engine={engine} to={to} /> : null}
      {pay && due ? (
        <Pane className="py-next" label={due.title}>
          <div className="ttl">
            <h2>{due.title}</h2>
            {due.sum === null ? null : <span>{sum(due.sum)}</span>}
          </div>
          <GoesOut due={due} opens={(one) => open({ k: 'paid', id: one })} />
        </Pane>
      ) : null}
      {card ? (
        <Pane className="py-shop-pane" label="Pay by card">
          <AtShop engine={engine} />
        </Pane>
      ) : null}
      {pay ? (
        <Pane label="Payment options">
          <div className="ttl">
            <h2>Payment options</h2>
          </div>
          <Ways begins={begins} engine={engine} invoice={(invoiceId) => to('invoice/' + invoiceId)} joins={() => to('joins')} />
        </Pane>
      ) : null}
    </div>
  );
}
const FEW = 5;
function Between({ engine, to }: Pick<ScreenProps<PayPart>, 'engine' | 'to'>): JSX.Element | null {
  const pay = usePlug().pay!,
    said = pay.items.read(),
    all = useBetween(pay),
    shops = useShopsPaid(engine),
    // What asks for an answer, what nobody can be sure of and what goes on stand there all. What is over fills up the rest.
    stands = all ? [...all.needs, ...all.unsure, ...all.on] : [],
    shown = all ? [...stands, ...together(all.done, shops.all).slice(0, Math.max(0, FEW - stands.length))] : [];
  if (said.is !== 'unknown' && !shops.lost && !shown.length) return null;
  return (
    <Pane className="people" label="Payments">
      <div className="ttl">
        <h2>Payments</h2>
      </div>
      {said.is === 'unknown' ? <p className="words">Payments unavailable right now.</p> : null}
      {shops.lost ? <p className="words">Shops you paid couldn’t be read. Activity may have them.</p> : null}
      {shown.map((x) =>
        isShop(x) ? (
          <Row
            key={x.id}
            face={<Letter of={x.shop} />}
            name={x.shop}
            sub={x.says}
            b={sum(x.amount)}
            d={dayOf(x.at)}
            press={() => to(x.where)}
          />
        ) : (
          <PayLine key={x.id} x={x} />
        ),
      )}
    </Pane>
  );
}
function Outside({ door }: { door(): void }): JSX.Element {
  return (
    <Pane className="py-main" label="Pay">
      <h2 className="py-says">Pay people, wallets and merchants</h2>
      <Examples />
      <button type="button" className="press" onClick={door}>
        Sign in to pay
      </button>
    </Pane>
  );
}
