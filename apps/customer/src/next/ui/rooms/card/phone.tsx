import type { CardPart } from '../../../plug/rooms/card.ts';
import { Pane } from '../../phone/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { Cards } from './cards.tsx';
export function CardPhone(props: ScreenProps<CardPart>) {
  return (
    <Pane className="pc-pane pc-phone">
      <Cards {...props} />
    </Pane>
  );
}
