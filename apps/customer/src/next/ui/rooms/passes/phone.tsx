/** Shop passes on the phone: their own first, then the shops. A form or a pass takes the whole page. */
import type { JSX } from 'react';
import type { PassesPart } from '../../../plug/rooms/passes.ts';
import { useLive } from '../../../base/use-live.ts';
import { Hold } from '../../glass/hold.tsx';
import { useOpens } from '../../phone/opens.ts';
import { Pane } from '../../phone/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { TestMoney } from '../test-money.tsx';
import { Buy, One, Shops, TELLS, useAhead, useSignedIn, Yours } from './parts.tsx';

export function PassesPhone(props: ScreenProps<PassesPart>): JSX.Element {
  const user = useSignedIn(props.engine);
  return user ? (
    <Mine key={user} {...props} />
  ) : (
    <Pane className="ps-main" label="Shop passes">
      <p className="rk-note">{TELLS}</p>
      <button type="button" className="press" onClick={props.door}>
        Sign in
      </button>
    </Pane>
  );
}
const Head = ({ children }: { children: string }): JSX.Element => (
  <div className="ttl">
    <h2>{children}</h2>
  </div>
);
function Mine({ engine, at, to }: ScreenProps<PassesPart>): JSX.Element {
  const open = useOpens(),
    [kind, shop, said] = at.split('/'),
    all = useLive(engine.all),
    isNew = 'value' in all && !all.value.length;
  useAhead(engine);
  if (kind)
    return (
      <Pane className="ps-main" label="Shop pass">
        <div className="py-bill py-till">
          <TestMoney />
          {kind === 'shop' && shop ? (
            <Buy
              key={shop}
              engine={engine}
              id={shop}
              said={said}
              to={to}
              bring={(page) => open(page, -1)}
              hold={({ off, go, words }) => (
                <Hold off={off} go={go} thumb>
                  {words}
                </Hold>
              )}
            />
          ) : (
            <One key={kind} engine={engine} id={kind} back={() => to('')} />
          )}
        </div>
      </Pane>
    );
  return (
    <>
      {isNew ? null : (
        <Pane label="Your passes">
          <Head>Your passes</Head>
          <Yours engine={engine} to={to} />
        </Pane>
      )}
      <Pane label="Buy a shop pass">
        <Head>Buy a shop pass</Head>
        <p className="rk-note ps-pad">{TELLS}</p>
        <Shops engine={engine} to={to} />
        <div className="ps-pad">
          <TestMoney />
        </div>
      </Pane>
    </>
  );
}
