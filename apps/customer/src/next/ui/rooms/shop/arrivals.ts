import { useEffect, useEffectEvent, useState } from 'react';
import type { Plug } from '../../../plug.ts';
import type { ShopDay, ShopPart } from '../../../plug/rooms/shop.ts';
import { useTillSound } from '../till-sound.tsx';
import { received } from './rupiah-words.ts';

/** Only this open till can issue these codes. The first book after a break is a baseline, never a queue of sounds. */
export class Arrivals {
  private readonly here = new Set<string>();
  private readonly heard = new Set<string>();
  private last = 0;
  issued(id: string): void {
    this.here.add(id);
  }
  resetBaseline = (): void => {
    this.last = 0;
  };
  read(day: ShopDay, now: number, say: (text: string) => void): void {
    const live = day.checked && this.last > 0 && now >= this.last && now - this.last <= 15_000;
    this.last = day.checked ? now : 0;
    for (const sale of day.sales) {
      if (sale.closed) this.here.delete(sale.id);
      if (!sale.arrivedMs || !sale.receipt || !this.here.delete(sale.id) || this.heard.has(sale.receipt)) continue;
      this.heard.add(sale.receipt);
      const text = received(sale.minor);
      if (live && text) say(text);
    }
  }
}

export function useShopTill(plug: Plug, engine: ShopPart, day: ShopDay | null | undefined, open: boolean, lost: boolean) {
  const [arrivals] = useState(() => new Arrivals()),
    sound = useTillSound(open, plug),
    say = useEffectEvent((text: string) => sound.play(text, 'id'));
  useEffect(() => {
    document.addEventListener('visibilitychange', arrivals.resetBaseline);
    window.addEventListener('offline', arrivals.resetBaseline);
    window.addEventListener('pagehide', arrivals.resetBaseline);
    return () => {
      document.removeEventListener('visibilitychange', arrivals.resetBaseline);
      window.removeEventListener('offline', arrivals.resetBaseline);
      window.removeEventListener('pagehide', arrivals.resetBaseline);
    };
  }, [arrivals]);
  useEffect(() => {
    if (lost || document.hidden || day === null || (day && !open)) arrivals.resetBaseline();
    else if (day) arrivals.read(day, Date.now(), say);
  }, [arrivals, day, lost, open]);
  const sell: ShopPart['sell'] = (sale) => {
    arrivals.issued(sale.id);
    return engine.sell(sale);
  };
  return { ...sound, sell };
}
