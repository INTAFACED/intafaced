import type { JSX } from 'react';
import type { ShopPart } from '../../../plug/rooms/shop.ts';
import { Pane } from '../../phone/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { ShopRoom } from './shop.tsx';

export const YourShop = (props: ScreenProps<ShopPart>): JSX.Element => <ShopRoom {...props} pane={Pane} />;
