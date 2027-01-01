/** Shop passes on the laptop: the shops, a form or one pass, and beside it every pass they have. */
import { useContext, type JSX } from 'react';
import type { PassesPart } from '../../../plug/rooms/passes.ts';
import { HouseIs } from '../../columns/kit.tsx';
import { Hold } from '../../glass/hold.tsx';
import { Title } from '../../glass/parts.tsx';
import { Pane } from '../../glass/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { TestMoney } from '../test-money.tsx';
import { Buy, One, Shops, TELLS, useAhead, useSignedIn, Yours } from './parts.tsx';

export function Passes(props: ScreenProps<PassesPart>): JSX.Element {
  const user = useSignedIn(props.engine);
  return user ? (
    <Mine key={user} {...props} />
  ) : (
    <div className="ps one">
      <Pane className="ps-main" label="Shop passes">
        <h2>Shop passes</h2>
        <p className="rk-note">{TELLS}</p>
        <button type="button" className="press" onClick={props.door}>
          Sign in
        </button>
      </Pane>
    </div>
  );
}
function Mine({ engine, at, to }: ScreenProps<PassesPart>): JSX.Element {
  const [kind, shop, said] = at.split('/');
  const { open } = useContext(HouseIs);
  useAhead(engine);
  return (
    <div className="ps">
      <Pane className={kind ? 'ps-main' : ''} label={kind ? 'Shop pass' : 'Shops'}>
        {kind === 'shop' && shop ? (
          <div className="py-bill py-till">
            <TestMoney />
            <Buy
              key={shop}
              engine={engine}
              id={shop}
              said={said}
              to={to}
              bring={(page) => open('home', 0, page.k, page)}
              hold={({ off, go, words }) => (
                <Hold off={off} go={go}>
                  {words}
                </Hold>
              )}
            />
          </div>
        ) : kind ? (
          <div className="py-bill py-till">
            <TestMoney />
            <One key={kind} engine={engine} id={kind} back={() => to('')} />
          </div>
        ) : (
          <>
            <Title>Buy a shop pass</Title>
            <p className="rk-note ps-pad">{TELLS}</p>
            <Shops engine={engine} to={to} />
            <div className="ps-pad">
              <TestMoney />
            </div>
          </>
        )}
      </Pane>
      <Pane className="ps-side" label="Your passes">
        <Title>Your passes</Title>
        <Yours engine={engine} to={to} none="None yet. What is left on a pass stands here." />
      </Pane>
    </div>
  );
}
