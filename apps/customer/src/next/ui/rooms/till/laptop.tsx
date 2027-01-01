import { useCallback, useState, type JSX } from 'react';
import type { Dec } from '../../../plug.ts';
import type { TillPart } from '../../../plug/rooms/till.ts';
import { Speaks } from '../../../speech/speaks.tsx';
import { useSpeech } from '../../../speech/speech.ts';
import { Pane } from '../../glass/pool.tsx';
import { usePay } from '../../pay/here.ts';
import { bringing, Flowing, type Flow } from '../pay/flowing.tsx';
import type { ScreenProps } from '../screen.ts';
import { TestMoney } from '../test-money.tsx';
import { Counter, type Typed } from './counter.tsx';
import { Dollars, useSimulated } from './dollars.tsx';
import { TillShop } from './shop.tsx';
import { TheyRead } from './they-read.tsx';
import { anyIn, Today, useBeside } from './today.tsx';

export const Till = (props: ScreenProps<TillPart>): JSX.Element => (
  <Speaks>
    <Room {...props} />
  </Speaks>
);
function Room(props: ScreenProps<TillPart>): JSX.Element {
  const { at, to, engine } = props,
    { say } = useSpeech(),
    user = engine.owner.read(),
    pays = at.startsWith('pay/'),
    day = useBeside(props.plug, engine, at),
    [typed, typing] = useState<Typed>({ title: '', amount: null }),
    [flow, set] = useState<Flow | null>(null),
    [leaves, take] = useState<Dec | null>(null),
    end = useCallback(() => set(null), []);
  // The owner's own page: no code stands on it, and it stands beside none.
  if (user && /^(dollars|supplier|paid\/.+)$/.test(at))
    return (
      <>
        <Pane className="till-box">
          <Dollars pays={() => to('supplier')} opens={(id) => to(`paid/${id}`)} back={() => to('')} />
        </Pane>
        {at === 'dollars' ? null : (
          <Pane className="till-box" label={say('Pay a supplier')}>
            <Supplier key={`${user} ${at}`} {...props} />
          </Pane>
        )}
      </>
    );
  return (
    <TillShop
      {...props}
      pane={Pane}
      simple={(opens) => (
        <>
          <Pane className="till-box" label={say(pays ? 'Pay a shop' : 'Take a payment')}>
            <Counter {...props} typing={typing} opens={opens} bring={(page) => set(bringing(page))} />
          </Pane>
          {pays && flow ? (
            <Pane className="till-box">
              <div className="till-supplier">
                <Flowing flow={flow} set={set} end={end} leaves={leaves} take={take} />
              </div>
            </Pane>
          ) : null}
          {/* An empty day beside a code that waits says nothing the code doesn't. */}
          {day && !pays && (at === '' || anyIn(day)) ? (
            <Pane className="till-box">
              <Today day={day} to={to} />
              {at === '' && !anyIn(day) ? <TheyRead typed={typed} /> : null}
            </Pane>
          ) : null}
        </>
      )}
    />
  );
}
/** The same form, review and receipt as in Pay, so a shop pays in one way only. */
function Supplier({ engine, at, to }: ScreenProps<TillPart>): JSX.Element | null {
  const pay = usePay(),
    simulated = useSimulated(engine),
    paid = at.startsWith('paid/') ? at.slice(5) : null,
    [flow, set] = useState<Flow>(() => ({
      n: 1,
      asked: { supplier: simulated ? 'simulated' : 'real' },
      over: paid ? { k: 'paid', id: paid } : null,
      ...(paid ? { bare: true as const } : {}),
    })),
    [leaves, take] = useState<Dec | null>(null),
    end = useCallback(() => to('dollars'), [to]);
  return pay ? (
    <div className="till-supplier">
      {simulated ? <TestMoney /> : null}
      <Flowing flow={flow} set={set} end={end} leaves={leaves} take={take} />
    </div>
  ) : null;
}
