import type { JSX } from 'react';
import type { ShopPart } from '../../../plug/rooms/shop.ts';
import { Pane } from '../../glass/pool.tsx';
import { InRupiah } from '../../../speech/in-rupiah.tsx';
import type { ScreenProps } from '../screen.ts';
import { ShopRoom } from './shop.tsx';

export const YourShop = (props: ScreenProps<ShopPart>): JSX.Element => (
  <InRupiah>
    <ShopRoom {...props} pane={Pane} />
  </InRupiah>
);
