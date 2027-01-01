import { useEffect, useEffectEvent, useState } from 'react';
import type { Plug } from '../../../plug.ts';
import type { ShopDay, ShopPart } from '../../../plug/rooms/shop.ts';
import { useTillSound } from '../till-sound.tsx';
import { received } from './rupiah-words.ts';

/**
 * Only codes issued in this visit can ring. A book lists codes in issue order,
 * so compare receipt times before announcing one amount for the whole batch.
 */
export class Arrivals {
  private readonly here = new Set<string>();
  private readonly heard = new Set<string>();
  issued(id: string): void {
    this.here.add(id);
  }
  read(day: ShopDay, say: (text: string) => void): void {
    const now = Number(day.nowMs);
    if (!day.checked || !Number.isSafeInteger(now) || now <= 0) return;
    let newest = 0,
      amount = '';
    for (const sale of day.sales) {
      if (sale.closed) this.here.delete(sale.id);
      if (!sale.arrivedMs || !sale.receipt || !this.here.delete(sale.id) || this.heard.has(sale.receipt)) continue;
      this.heard.add(sale.receipt);
      const at = Number(sale.arrivedMs);
      if (!Number.isSafeInteger(at) || at <= newest || at > now || now - at >= 60_000) continue;
      newest = at;
      amount = sale.minor;
    }
    if (newest) {
      const text = received(amount);
      if (text) say(text);
    }
  }
}

export function useShopTill(plug: Plug, engine: ShopPart, day: ShopDay | null | undefined, open: boolean, lost: boolean) {
  const [arrivals] = useState(() => new Arrivals()),
    sound = useTillSound(open, plug),
    announce = useEffectEvent((book: ShopDay) => {
      if (sound.ready()) arrivals.read(book, (text) => sound.play(text, 'id'));
    });
  useEffect(() => {
    if (open && !lost && !document.hidden && day) announce(day);
  }, [day, lost, open]);
  const sell: ShopPart['sell'] = (sale) => {
    arrivals.issued(sale.id);
    return engine.sell(sale);
  };
  return { ...sound, sell };
}
