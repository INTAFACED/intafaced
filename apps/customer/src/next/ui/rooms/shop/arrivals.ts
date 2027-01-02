import { useEffect, useEffectEvent, useState } from 'react';
import type { Plug } from '../../../plug.ts';
import type { ShopDay, ShopPart } from '../../../plug/rooms/shop.ts';
import { useTillSound } from '../till-sound.tsx';
import { spoken } from '../../../speech/amount.ts';
import { fromMinor } from '../family.tsx';
import { useShopMoney } from './money.tsx';
import { received } from './rupiah-words.ts';

/** The numbers of the codes shown on this phone that nobody has heard of yet, and nothing else about them. */
export interface Unheard {
  read(): readonly string[];
  keep(ids: readonly string[]): void;
}
const MOST_KEPT = 50,
  MOST_SAID = 5;
/**
 * Only codes issued on this phone can ring, each once, however long ago they were paid: a phone sleeps, and may throw the page away meanwhile.
 * A book lists codes in issue order, so several that came together are said in the order in which they were paid.
 */
export class Arrivals {
  private readonly here: Set<string>;
  private readonly heard = new Set<string>();
  constructor(private readonly unheard?: Unheard) {
    this.here = new Set(unheard?.read());
  }
  issued(id: string): void {
    this.here.add(id);
    this.keep();
  }
  private keep(): void {
    this.unheard?.keep([...this.here].slice(-MOST_KEPT));
  }
  read(day: ShopDay, say: (text: string) => void, words: (minor: string) => string | null = received): void {
    const now = Number(day.nowMs);
    if (!day.checked || !Number.isSafeInteger(now) || now <= 0) return;
    const before = this.here.size,
      came: { at: number; text: string }[] = [];
    for (const sale of day.sales) {
      if (sale.closed || sale.unpaid === 'reversed') this.here.delete(sale.id);
      // In dollars it is there as soon as it is in a block, and the screen says that it can still be taken back.
      const since = sale.arrivedMs ?? (sale.onWay === 'received' ? day.nowMs : null),
        number = sale.receipt ?? sale.id;
      if (!since || !(sale.receipt || sale.onWay === 'received') || !this.here.delete(sale.id) || this.heard.has(number)) continue;
      this.heard.add(number);
      const at = Number(since),
        text = words(sale.minor);
      if (Number.isSafeInteger(at) && at > 0 && at <= now && text) came.push({ at, text });
    }
    if (this.here.size !== before) this.keep();
    came.sort((a, b) => a.at - b.at);
    if (came.length)
      say(
        came
          .slice(-MOST_SAID)
          .map((one) => one.text)
          .join('. '),
      );
  }
}

export function useShopTill(plug: Plug, engine: ShopPart, day: ShopDay | null | undefined, open: boolean, lost: boolean) {
  const { usd, lang, say } = useShopMoney(),
    [arrivals] = useState(() => {
      const kept = usd ? plug.kept?.<readonly string[]>('till-unheard-usd', []) : plug.kept?.<readonly string[]>('till-unheard', []);
      return new Arrivals(
        kept && {
          read: () => {
            const is = kept.read();
            return is.is === 'known' ? is.value : [];
          },
          keep: (ids) => void kept.set(ids),
        },
      );
    }),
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
  }, [day, lost, open, sound.running]);
  const sell: ShopPart['sell'] = (sale) => {
    arrivals.issued(sale.id);
    return engine.sell(sale);
  };
  return { ...sound, sell };
}
