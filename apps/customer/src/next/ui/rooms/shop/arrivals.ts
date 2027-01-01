import { useEffect, useEffectEvent, useState } from 'react';
import type { Plug } from '../../../plug.ts';
import type { ShopDay, ShopPart } from '../../../plug/rooms/shop.ts';
import { useTillSound } from '../till-sound.tsx';
import { spoken } from '../../../speech/amount.ts';
import { fromMinor } from '../family.tsx';
import { useShopMoney } from './money.tsx';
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
  read(day: ShopDay, say: (text: string) => void, words: (minor: string) => string | null = received): void {
    const now = Number(day.nowMs);
    if (!day.checked || !Number.isSafeInteger(now) || now <= 0) return;
    let newest = 0,
      amount = '';
    for (const sale of day.sales) {
      if (sale.closed) this.here.delete(sale.id);
      // In dollars it is there as soon as it is in a block, and the screen says that it can still be taken back.
      const came = sale.arrivedMs ?? (sale.onWay === 'received' ? day.nowMs : null),
        number = sale.receipt ?? sale.id;
      if (!came || !(sale.receipt || sale.onWay === 'received') || !this.here.delete(sale.id) || this.heard.has(number)) continue;
      this.heard.add(number);
      const at = Number(came);
      if (!Number.isSafeInteger(at) || at <= newest || at > now || now - at >= 60_000) continue;
      newest = at;
      amount = sale.minor;
    }
    if (newest) {
      const text = words(amount);
      if (text) say(text);
    }
  }
}

export function useShopTill(plug: Plug, engine: ShopPart, day: ShopDay | null | undefined, open: boolean, lost: boolean) {
  const { usd, lang, say } = useShopMoney(),
    [arrivals] = useState(() => new Arrivals()),
    sound = useTillSound(open, plug),
    announce = useEffectEvent((book: ShopDay) => {
      if (!sound.ready()) return;
      if (usd)
        arrivals.read(
          book,
          (text) => sound.play(text, lang),
          (minor) => say('{amount} received', { amount: spoken(fromMinor(minor), lang) }),
        );
      else arrivals.read(book, (text) => sound.play(text, 'id'));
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
