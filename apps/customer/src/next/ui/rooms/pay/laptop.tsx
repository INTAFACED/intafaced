/** Pay on the laptop: the line and the people in it, what is between them and others, and the card for the shops. */
import { useCallback, useContext, useEffect, useState, useSyncExternalStore, type JSX } from 'react';
import type { Dec } from '../../../plug.ts';
import type { PayPart } from '../../../plug/rooms/pay.ts';
import type { Page } from '../../columns/trail.ts';
import { HouseIs, useKnown, useOpen, usePlug } from '../../columns/kit.tsx';
import { Hold } from '../../glass/hold.tsx';
import { Title } from '../../glass/parts.tsx';
import { Pane } from '../../glass/pool.tsx';
import { sum } from '../../pay/words.ts';
import { takeAsked } from '../../pay/meant.ts';
import { MyCode } from '../../pay/my-code.tsx';
import { usePay } from '../../pay/here.ts';
import type { ScreenProps } from '../screen.ts';
import { bringing, Flowing, type Flow } from './flowing.tsx';
import { GoesOut, useDue } from './next.tsx';
import { Lately, OpenOnes, useOpenOnes } from './open.tsx';
import { usePrepared } from './prepared.ts';
import { useShopsPaid } from './shops-paid.ts';
import { AtShop, Bill, Examples, Line, People, useHasCard, Ways, type Begins } from './parts.tsx';
import { Invoice, hand } from './invoice.tsx';
import { ShopPay, scan } from './shop-pay.tsx';
import { ShopJoins } from './shop-joins.tsx';
import { StopBill } from './stop-bill.tsx';
import { PASSES } from './passes-in.ts';
import './pay.css';

export function Pay(props: ScreenProps<PayPart>): JSX.Element {
  const { owner } = props.engine.card,
    user = useSyncExternalStore(owner.watch, owner.read, owner.read),
    { leave } = useContext(HouseIs),
    /** What is paid with a pass lies in the room of passes. */ to = (where: string): void =>
      where.startsWith(PASSES) && leave ? leave({ room: 'more', part: where }) : props.to(where);
  return user ? <Yours key={user} {...props} to={to} /> : <Outside door={props.door} />;
}
function Yours({ engine, at, to }: ScreenProps<PayPart>): JSX.Element {
  const pay = usePay(),
    open = useOpen(),
    between = useOpenOnes(),
    shops = useShopsPaid(engine),
    due = useDue(between.all ? between.open : null),
    people = useKnown(usePlug().pay?.people),
    [said, say] = useState({ n: 0, text: '' }),
    [flow, set] = useState<Flow | null>(null),
    [leaves, take] = useState<Dec | null>(null),
    [kind, id] = at.split('/'),
    bill = kind === 'bill' && id ? id : null,
    /** Something else has the place of the line. */ taken =
      !!bill || kind === 'invoice' || kind === 'shop' || kind === 'joins' || kind === 'stop',
    end = useCallback(() => {
      set(null);
      take(null);
    }, []),
    begins: Begins = {
      people: (asked) => {
        if (taken) to('');
        set((was) => ({ n: (was?.n ?? 0) + 1, asked, over: null }));
      },
      address: (address, amount) => open('pay', { k: 'send', to: address, name: null, ...(amount ? { asset: 'USDC', amount } : {}) }),
      bill: (one) => {
        end();
        to(`bill/${one}`);
      },
      shop(code) {
        end();
        scan(code);
        to('shop');
      },
      pass: (where) => to(where),
      invoice(text) {
        end();
        hand(text);
        to('invoice/new');
      },
      bring(page) {
        if (page.k !== 'suremoney' && page.k !== 'move') return;
        if (taken) to('');
        set((was) => ({ n: (was?.n ?? 0) + 1, asked: {}, bare: true, over: page }));
      },
    };
  // Somebody's own code was opened: the form that pays them stands there, and nothing goes by that.
  useEffect(() => {
    if (kind === 'to' && id) set((was) => ({ n: (was?.n ?? 0) + 1, asked: { names: [id] }, over: null }));
    // "Send anna 20", said in Search on the desk.
    const asked = kind ? null : takeAsked();
    if (asked) set((was) => ({ n: (was?.n ?? 0) + 1, asked, over: null }));
    if (kind === 'ask') set((was) => ({ n: (was?.n ?? 0) + 1, asked: { way: 'ask' }, over: null }));
  }, [kind, id]);
  const bringToShop = (page: Page | null): void => {
    const next = bringing(page);
    if (next) set(next);
    else end();
  };
  const prepared = usePrepared(kind === 'ai' && id ? id : null, (page) => {
    if (page.k === 'surepay' || page.k === 'paid') set((was) => ({ n: (was?.n ?? 0) + 1, asked: {}, bare: true, over: page }));
  });
  /** Nobody paid yet, and nobody paid them: the line in the middle of the room, and beside it what else it can do. */
  const fresh =
    !!pay && !!people && !people.length && !!between.all && !between.open.length && !between.all.done.length && !shops.all?.length;
  const card = useHasCard(),
    ways = (
      <Pane label="Payment options">
        <Title>Payment options</Title>
        <Ways
          begins={begins}
          engine={engine}
          invoice={(invoiceId) => {
            end();
            to('invoice/' + invoiceId);
          }}
          joins={() => {
            end();
            to('joins');
          }}
        />
      </Pane>
    );
  return (
    <div className={`py${fresh ? ' fresh' : ''}`}>
      <div className="py-left">
        <Pane className="py-main" label="Pay">
          {kind === 'invoice' && id ? (
            <>
              <div hidden={!!flow?.bill}>
                <Invoice key={id} engine={engine} id={id} back={() => to('')} bring={bringToShop} />
              </div>
              {flow?.bill ? <Flowing flow={flow} set={set} end={end} leaves={leaves} take={take} /> : null}
            </>
          ) : kind === 'shop' ? (
            <>
              <div hidden={!!flow?.bill}>
                <ShopPay
                  key={at}
                  engine={engine}
                  id={id}
                  to={to}
                  bring={bringToShop}
                  hold={({ off, go, words }) => (
                    <Hold off={off} go={go}>
                      {words}
                    </Hold>
                  )}
                />
              </div>
              {flow?.bill ? <Flowing flow={flow} set={set} end={end} leaves={leaves} take={take} /> : null}
            </>
          ) : kind === 'joins' ? (
            <ShopJoins engine={engine} back={() => to('')} />
          ) : kind === 'stop' && id ? (
            <StopBill key={id} engine={engine} id={id} back={() => to('')} bring={bringToShop} />
          ) : bill ? (
            <Bill
              engine={engine}
              id={bill}
              back={() => to('')}
              hold={({ off, go, words }) => (
                <Hold off={off} go={go}>
                  {words}
                </Hold>
              )}
            />
          ) : flow ? (
            <Flowing flow={flow} set={set} end={end} leaves={leaves} take={take} />
          ) : (
            <>
              {prepared ? (
                <p className="rk-warn" role="alert">
                  {prepared}
                </p>
              ) : null}
              <Line key={said.n} said={said.text} engine={engine} begins={begins} figure={!!pay}>
                {pay ? (
                  <Known begins={begins} />
                ) : (
                  <p className="rk-note">Payments by name are unavailable. You can still use an address or a link.</p>
                )}
              </Line>
            </>
          )}
        </Pane>
        {pay && between.open.length ? (
          <OpenOnes
            of={between.open}
            answer={(item) => {
              if (taken) to('');
              set((was) => ({ n: (was?.n ?? 0) + 1, asked: {}, bare: true, over: { k: 'surepay', draft: { do: 'answer', item } } }));
            }}
          />
        ) : null}
        {pay && due ? (
          <Pane className="py-next" label={due.title}>
            <Title more={due.sum === null ? undefined : sum(due.sum)}>{due.title}</Title>
            <GoesOut due={due} opens={(one) => open(one, { k: 'paid', id: one })} />
          </Pane>
        ) : null}
        {fresh && card ? ways : null}
      </div>
      {fresh ? null : pay ? (
        <Lately
          all={between.all}
          shops={shops}
          to={(where) => {
            end();
            to(where);
          }}
        />
      ) : (
        <Pane className="py-off">
          <p className="rk-note">Recent payments unavailable.</p>
        </Pane>
      )}
      <div className="py-side">
        {card ? (
          <Pane className="py-shop-pane" label="Pay by card">
            <AtShop engine={engine} />
          </Pane>
        ) : null}
        {fresh ? (
          <Pane label="Receive money">
            <Title>Receive money</Title>
            <MyCode says="Share your name or QR code." go={(page) => open('me', page)} />
          </Pane>
        ) : null}
        {fresh && !card ? ways : null}
        {pay && !fresh ? (
          <Pane label="Payment options">
            <Title>Payment options</Title>
            <Ways
              begins={begins}
              engine={engine}
              invoice={(invoiceId) => {
                end();
                to('invoice/' + invoiceId);
              }}
              joins={() => {
                end();
                to('joins');
              }}
            />
            <Title>Examples</Title>
            <Examples
              press={(text) => {
                end();
                if (taken) to('');
                say(({ n }) => ({ n: n + 1, text }));
              }}
            />
          </Pane>
        ) : null}
      </div>
    </div>
  );
}
function Known({ begins }: { begins: Begins }): JSX.Element {
  const people = useKnown(usePlug().pay?.people);
  return people?.length ? <People begins={begins} most={12} /> : people ? <Examples /> : <p className="rk-note">Loading recipients</p>;
}
/** Without an account: what this room is, and the way in. */
function Outside({ door }: { door(): void }): JSX.Element {
  return (
    <div className="py outside">
      <Pane className="py-main" label="Pay">
        <h2 className="py-says">Pay people, wallets and merchants</h2>
        <Examples />
        <button type="button" className="press" onClick={door}>
          Sign in to pay
        </button>
      </Pane>
    </div>
  );
}
