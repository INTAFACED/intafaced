/** Receipt for selling a coin that lay in the wallet. The dollars land in the wallet. */
import { timeWords } from './locale.ts';
import { type JSX } from 'react';
import type { Dec } from '../../plug.ts';
import { exact } from './cents.ts';
import { MadeOf } from './home.tsx';
import { Face, Fact, Head, Part, Row, Sign, cash, many, priced, useAsset, useKnown, useMarket, usePlug } from './kit.tsx';

export function Sold(x: { asset: string; amount: Dec; price: Dec; gets: Dec; fee: Dec; left: Dec; dollars: Dec; at: number }): JSX.Element {
  const a = useAsset(x.asset),
    m = useMarket(a?.main),
    plug = usePlug();
  useKnown(plug.holdings);
  return (
    <>
      <Head
        face={<Sign of="check" />}
        name={`${a?.name ?? x.asset} sold`}
        sub={timeWords(x.at, { hour: '2-digit', minute: '2-digit' })}
        figure={cash(x.gets)}
        more="in your wallet"
      />
      <div className="body">
        <p className="lead">
          {many(x.amount, 8)} {x.asset} at {priced(m, x.price)}. The dollars are in your wallet.
        </p>
        <Fact name="You got">
          <b>{cash(x.gets)}</b>
        </Fact>
        <Fact name="Fee inside it">{exact(x.fee)}</Fact>
        <Fact name="Dollars in your wallet">{cash(x.dollars)}</Fact>
        <Fact name="You keep">{Number(x.left) ? `${many(x.left)} ${x.asset}` : 'nothing of it'}</Fact>
        <Part name="From here" />
        <Row id="wallet" to={{ k: 'place', where: 'wallet' }} face={<Sign of="wallet" />} name="Look at your wallet" />
        {a ? <Row id="coin" to={{ k: 'coin', id: a.id }} face={<Face of={x.asset} />} name={`Look at ${a.name ?? x.asset}`} /> : null}
        <Row id="activity" to={{ k: 'activity' }} face={<Sign of="clock" />} name="See it under Activity" />
        <MadeOf mine={x.asset} still />
      </div>
    </>
  );
}
export const plantLiq = (p: { liquidation: string | null }) => (p.liquidation ? p.liquidation : 'none');
