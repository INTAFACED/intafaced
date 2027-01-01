/** Pay on the laptop: the line and the people in it, what is between them and others, and the card for the shops. */
import { useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type JSX } from 'react';
import type { Dec } from '../../../plug.ts';
import type { PayPart } from '../../../plug/rooms/pay.ts';
import { cmp, sub } from '../../../base/dec.ts';
import { HouseIs, cash, useKnown, useOpen, usePlug, type House } from '../../columns/kit.tsx';
import type { Page } from '../../columns/trail.ts';
import { Hold } from '../../glass/hold.tsx';
import { MoveCard, Review } from '../../glass/money-form.tsx';
import { Title } from '../../glass/parts.tsx';
import { Pane } from '../../glass/pool.tsx';
import type { PayAsked } from '../../pay/form.ts';
import { sum } from '../../pay/words.ts';
import { MyCode } from '../../pay/my-code.tsx';
import { GlassPaid, GlassPay, GlassSurePay } from '../../pay/glass.tsx';
import { usePay } from '../../pay/here.ts';
import type { ScreenProps } from '../screen.ts';
import { GoesOut, useDue } from './next.tsx';
import { Lately, OpenOnes, useOpenOnes } from './open.tsx';
import { usePrepared } from './prepared.ts';
import { AtShop, Bill, CanSend, Examples, Line, People, useHasCard, Ways, type Begins } from './parts.tsx';
import '../../glass/money.css';
import { Invoice } from './invoice.tsx';
import { ShopPay, scan } from './shop-pay.tsx';
import './pay.css';

export function Pay(props: ScreenProps<PayPart>): JSX.Element {
  const { owner } = props.engine.card,
    user = useSyncExternalStore(owner.watch, owner.read, owner.read);
  return user ? <Yours key={user} {...props} /> : <Outside door={props.door} />;
}
interface Flow {
  readonly n: number;
  readonly asked: PayAsked;
  /** An ask that is answered has no form. */ readonly bare?: true;
  /** What stands over the form: its review, then what became of it, and between them the money that has to come over first. */
  readonly over: Extract<Page, { k: 'surepay' | 'paid' | 'suremoney' | 'move' }> | null;
  /** It is for the shop's bill under it, which stays as it is. */ readonly till?: true;
  /** Where that money was missing: there it goes on. */ readonly goesOn?: Extract<Page, { k: 'surepay' }> | null;
}
function Yours({ engine, at, to }: ScreenProps<PayPart>): JSX.Element {
  const pay = usePay(),
    open = useOpen(),
    between = useOpenOnes(),
    due = useDue(between.all ? between.open : null),
    people = useKnown(usePlug().pay?.people),
    [said, say] = useState({ n: 0, text: '' }),
    [flow, set] = useState<Flow | null>(null),
    [leaves, take] = useState<Dec | null>(null),
    [kind, id] = at.split('/'),
    bill = kind === 'bill' && id ? id : null,
    /** Something else has the place of the line. */ taken = !!bill || kind === 'invoice' || kind === 'shop',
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
      bring(page) {
        if (page.k !== 'suremoney' && page.k !== 'move') return;
        if (taken) to('');
        set((was) => ({ n: (was?.n ?? 0) + 1, asked: {}, bare: true, over: page }));
      },
    };
  // Somebody's own code was opened: the form that pays them stands there, and nothing goes by that.
  useEffect(() => {
    if (kind === 'to' && id) set((was) => ({ n: (was?.n ?? 0) + 1, asked: { names: [id] }, over: null }));
  }, [kind, id]);
  const bringToShop = (page: Page | null): void => {
    if (page?.k === 'shift' && page.amount)
      set({
        n: 0,
        asked: {},
        bare: true,
        till: true,
        over: { k: 'suremoney', draft: { do: 'move', asset: 'USDC', amount: page.amount, from: page.from, to: page.to } },
      });
    else if (page?.k === 'move') set({ n: 0, asked: {}, bare: true, till: true, over: page });
    else end();
  };
  const prepared = usePrepared(kind === 'ai' && id ? id : null, (page) => {
    if (page.k === 'surepay' || page.k === 'paid') set((was) => ({ n: (was?.n ?? 0) + 1, asked: {}, bare: true, over: page }));
  });
  /** Nobody paid yet, and nobody paid them: the line in the middle of the room, and beside it what else it can do. */
  const fresh = !!pay && !!people && !people.length && !!between.all && !between.open.length && !between.all.done.length;
  const card = useHasCard(),
    ways = (
      <Pane label="Payment options">
        <Title>Payment options</Title>
        <Ways
          begins={begins}
          bank={engine.bank}
          invoice={(invoiceId) => {
            end();
            to('invoice/' + invoiceId);
          }}
        />
      </Pane>
    );
  return (
    <div className={`py${fresh ? ' fresh' : ''}`}>
      <div className="py-left">
        <Pane className="py-main" label="Pay">
          {kind === 'invoice' && id ? (
            <Invoice key={id} engine={engine} id={id} back={() => to('')} />
          ) : kind === 'shop' ? (
            <>
              <div hidden={!!flow?.till}>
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
              {flow?.till ? <Flowing flow={flow} set={set} end={end} leaves={leaves} take={take} /> : null}
            </>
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
        <Lately all={between.all} />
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
        {pay && people && !people.length ? (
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
              bank={engine.bank}
              invoice={(invoiceId) => {
                end();
                to('invoice/' + invoiceId);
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
/** The form, its review and its receipt, one after the other in the same place. They are those of the Money room, so a payment is agreed to in one way only. */
function Flowing({
  flow,
  set,
  end,
  leaves,
  take,
}: {
  flow: Flow;
  set(next: Flow): void;
  end(): void;
  leaves: Dec | null;
  take(amount: Dec | null): void;
}): JSX.Element {
  const house = useContext(HouseIs),
    most = useKnown(usePlug().pay?.now)?.most ?? null,
    { over } = flow,
    here = useMemo<House>(
      () => ({
        ...house,
        open(lane, at, id, page, walk) {
          if (page?.k === 'surepay' || page?.k === 'paid') set({ ...flow, over: page });
          else if (page?.k === 'move') set({ ...flow, over: page, goesOn: over?.k === 'surepay' ? over : (flow.goesOn ?? null) });
          else if (page?.k === 'suremoney') set({ ...flow, over: page, goesOn: over?.k === 'surepay' ? over : null });
          // What is missing, its fee included, was worked out already: its review is next, and the payment stays filled in under it.
          else if (page?.k === 'shift' && page.amount)
            set({
              ...flow,
              over: { k: 'suremoney', draft: { do: 'move', asset: 'USDC', amount: page.amount, from: page.from, to: page.to } },
              goesOn: over?.k === 'surepay' ? over : null,
            });
          else if (page?.k === 'pay') set({ n: flow.n + 1, asked: page, over: null });
          else house.open(lane, at, id, page, walk);
        },
      }),
      [house, flow, set, over],
    ),
    isBringing = over?.k === 'suremoney' || over?.k === 'move',
    moved = useKnown(usePlug().money?.moves)?.find((m) => over?.k === 'move' && m.id === over.id),
    goOn = useCallback(() => {
      if (flow.goesOn) set({ ...flow, over: flow.goesOn, goesOn: null });
      else if (flow.bare) end();
      else set({ ...flow, over: null });
    }, [flow, set, end]),
    after = leaves && most && cmp(leaves, most) <= 0 ? `${cash(sub(most, leaves))} left after this.` : undefined;
  // It is here: back to the payment, with everything still filled in.
  useEffect(() => {
    if (moved?.state === 'arrived') goOn();
  }, [moved?.state, goOn]);
  return (
    <HouseIs.Provider value={here}>
      <div className="py-top">
        <CanSend after={over ? undefined : after} />
        <button
          type="button"
          className="m-copy"
          onClick={() => (isBringing ? goOn() : over?.k === 'surepay' && !flow.bare ? set({ ...flow, over: null }) : end())}
        >
          {isBringing && (flow.goesOn || flow.till || !flow.bare)
            ? 'Back to the payment'
            : over?.k === 'surepay' && !flow.bare
              ? 'Edit'
              : over?.k === 'paid' || over?.k === 'move'
                ? 'Done'
                : 'Cancel'}
        </button>
      </div>
      <div className="money in-sheet py-flow">
        <div className="m-form" hidden={!!over || flow.bare}>
          <GlassPay key={flow.n} asked={flow.asked} address={() => house.open('home', 0, 'pay', { k: 'people' })} flows={take} />
        </div>
        {over?.k === 'surepay' ? <GlassSurePay key={JSON.stringify(over.draft)} draft={over.draft} /> : null}
        {over?.k === 'paid' ? <GlassPaid key={over.id} id={over.id} /> : null}
        {over?.k === 'suremoney' ? <Review key={JSON.stringify(over.draft)} draft={over.draft} leave={goOn} /> : null}
        {over?.k === 'move' ? <MoveCard key={over.id} id={over.id} /> : null}
      </div>
    </HouseIs.Provider>
  );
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
