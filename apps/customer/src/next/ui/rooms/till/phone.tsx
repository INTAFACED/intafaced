import { useEffect, useEffectEvent, type JSX } from 'react';
import type { TillPart } from '../../../plug/rooms/till.ts';
import { Speaks } from '../../../speech/speaks.tsx';
import { useSpeech } from '../../../speech/speech.ts';
import { usePay } from '../../pay/here.ts';
import { broughtAs } from '../../pay/phone.tsx';
import { useOpens } from '../../phone/opens.ts';
import { Pane } from '../../phone/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { Counter } from './counter.tsx';
import { Dollars, useSimulated } from './dollars.tsx';
import { TillShop } from './shop.tsx';
import { anyIn, Today, useBeside } from './today.tsx';

export const Till = (props: ScreenProps<TillPart>): JSX.Element => (
  <Speaks>
    <Room {...props} />
  </Speaks>
);
function Room(props: ScreenProps<TillPart>): JSX.Element {
  const { at, engine, to } = props,
    { say } = useSpeech(),
    pays = at.startsWith('pay/'),
    day = useBeside(props.plug, engine, at),
    open = useOpens(),
    pay = usePay(),
    simulated = useSimulated(engine),
    supplier = (): void => open({ k: 'pay', supplier: simulated ? 'simulated' : 'real' }, -1),
    begin = useEffectEvent(() => {
      if (at === 'supplier') supplier();
      else open({ k: 'paid', id: at.slice(5) }, -1);
      to('dollars');
    }),
    deep = !!pay && (at === 'supplier' || at.startsWith('paid/'));
  // Its own address opens the form once, and nothing goes by that.
  useEffect(() => {
    if (deep) begin();
  }, [deep]);
  if (engine.owner.read() && /^(dollars|supplier|paid\/.+)$/.test(at))
    return (
      <Pane className="till-box">
        <Dollars pays={supplier} opens={(id) => open({ k: 'paid', id }, -1)} back={() => to('')} />
      </Pane>
    );
  return (
    <TillShop
      {...props}
      pane={Pane}
      simple={(opens) => (
        <>
          <Pane className="till-box" label={say(pays ? 'Pay a shop' : 'Take a payment')}>
            <Counter {...props} opens={opens} bring={(page) => open(page ? broughtAs(page, true) : null, -1)} />
          </Pane>
          {day && anyIn(day) && !pays ? (
            <Pane className="till-box">
              <Today day={day} to={to} />
            </Pane>
          ) : null}
        </>
      )}
    />
  );
}
