/** What everything costs, on the laptop: trading beside all the rest. */
import type { JSX, ReactNode } from 'react';
import type { FeesPart } from '../../../plug/rooms/fees.ts';
import { Title } from '../../glass/parts.tsx';
import { Pane } from '../../glass/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { FromWallet, Leader, Moving, Rest, Trading } from './parts.tsx';

const head = (words: string, mark?: ReactNode): JSX.Element => (
  <Title>
    {words} {mark}
  </Title>
);
export function FeesPage({ engine }: ScreenProps<FeesPart>): JSX.Element {
  const now = { engine, head };
  return (
    <div className="fe">
      <h1>Fees</h1>
      <Pane label="Trading">
        <Trading {...now} />
      </Pane>
      <Pane label="Everything else">
        <FromWallet {...now} />
        <Leader {...now} />
        <Moving {...now} />
        <Rest {...now} />
      </Pane>
    </div>
  );
}
