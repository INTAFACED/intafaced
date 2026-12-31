import type { PayPart } from '../../../plug/rooms/pay.ts';
import { Pane } from '../../glass/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { Checkout } from './checkout.tsx';
export function Pay(props: ScreenProps<PayPart>) {
  return (
    <Pane className="py-pane">
      <Checkout {...props} />
    </Pane>
  );
}
