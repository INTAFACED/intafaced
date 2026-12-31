import type { CardPart } from '../../../plug/rooms/card.ts';
import { Pane } from '../../glass/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { Cards } from './cards.tsx';
export function Card(props: ScreenProps<CardPart>) {
  return (
    <Pane className="pc-pane">
      <Cards {...props} />
    </Pane>
  );
}
