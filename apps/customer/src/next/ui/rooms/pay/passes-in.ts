/** What the line of Pay knows of shops that are paid with a pass. Their forms, passes and codes lie in a room of their own, and the line leads there. */
import { useEffect, useState } from 'react';
import { isZero } from '../../../base/dec.ts';
import type { PassesPart, PassShop } from '../../../plug/rooms/passes.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';

export type { PassShop };
/** How such a place begins. The Pay room hands it on to that other room. */
export const PASSES = 'passes/';
export interface PassAt {
  readonly shop: PassShop;
  readonly amount?: string;
}
export const placeOfForm = ({ shop, amount }: PassAt): string =>
  `${PASSES}shop/${encodeURIComponent(shop.id)}${amount ? `/${amount}` : ''}`;
const low = (text: string): string =>
  text
    .trim()
    .replace(/^pay\s+/i, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
/** "Grocer One", and "grocer one 23.47" with the price at its till. Anything else behind the name isn't read. */
export function passIn(line: string, shops: readonly PassShop[]): PassAt | null {
  const text = low(line),
    shop = shops.find((one) => text === low(one.name) || text.startsWith(`${low(one.name)} `));
  if (!shop) return null;
  const rest = text.slice(low(shop.name).length).trim();
  if (!rest) return { shop };
  const amount = /^\$?((?:0|[1-9]\d{0,5})(?:\.\d{1,2})?)\$?$/.exec(rest)?.[1];
  return amount && !isZero(amount) ? { shop, amount } : null;
}
export function passesLike(line: string, shops: readonly PassShop[]): readonly PassShop[] {
  const text = low(line);
  return text.length < 2 ? [] : shops.filter((one) => low(one.name).startsWith(text)).slice(0, 5);
}
const NONE: readonly PassShop[] = [];
/** The shops are fetched with the first letters, and not for everybody who opens Pay. */
export function usePassShops(typing: boolean): { readonly has: boolean; readonly shops: readonly PassShop[] } {
  const { more } = usePlug(),
    has = !!useKnown(more?.rooms)?.some((one) => one.name === 'passes' && !one.closed),
    [shops, set] = useState(NONE),
    asks = has && typing && shops === NONE;
  useEffect(() => {
    if (!asks) return;
    let gone = false;
    // Without an answer the line goes on without them, and the next letters ask again.
    more
      ?.part('passes')
      .then((part) => (part as PassesPart).shops())
      .then(
        (all) => !gone && set(all),
        () => undefined,
      );
    return () => void (gone = true);
  }, [asks, more]);
  return { has, shops: has ? shops : NONE };
}
