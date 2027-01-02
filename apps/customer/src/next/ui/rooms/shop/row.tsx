/** The way back to a shop from Money, for whoever has one or works in one. Everybody else sees no line for it. */
import { useCallback, useContext, type JSX } from 'react';
import type { More } from '../../../plug/more.ts';
import type { ShopPart } from '../../../plug/rooms/shop.ts';
import { HouseIs } from '../../columns/kit.tsx';
import { useAsked } from '../family.tsx';

type Draw = (line: { readonly name: string; readonly sub: string; go(): void }) => JSX.Element;
export default function ShopRow({ more, draw }: { more: More; draw: Draw }): JSX.Element | null {
  const { leave } = useContext(HouseIs),
    day = useAsked(
      useCallback(async () => ((await more.part('shop')) as ShopPart).day(), [more]),
      null,
    ).is;
  return day?.shop && leave
    ? draw({
        name: day.me ? 'Open the till' : 'Your shop',
        sub: `${day.shop.name}, ${day.shop.city}`,
        go: () => leave({ room: 'more', part: 'shop' }),
      })
    : null;
}
