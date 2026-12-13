import { useCallback, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLifetime } from '../../../shared/lifetime';
import { closeReturnedOffer, consumeMarketArrival } from '../p2p-return';

type Chosen = { id: string; serial: number };

export function useOfferChoice(userId: string | null, arrivedWith: string | null) {
  const [selected, setSelected] = useState<Chosen | null>(() => (arrivedWith ? { id: arrivedWith.toLowerCase(), serial: 0 } : null));
  const lifetime = useRef({ serial: 0, selected });
  const alive = useLifetime(() => {
    lifetime.current.selected = null;
    lifetime.current.serial++;
  });
  const returnTarget = useRef<HTMLElement | null>(null),
    marketHeading = useRef<HTMLDivElement | null>(null);
  const arrivedAs = useRef(userId);
  const placeMarketHeading = useCallback((node: HTMLDivElement | null) => {
    marketHeading.current = node;
    if (node && consumeMarketArrival(arrivedAs.current)) {
      node.focus({ preventScroll: true });
      node.scrollIntoView({ block: 'nearest' });
    }
  }, []);
  const choose = (offerId: string, target: HTMLElement | null) => {
    if (!alive.current) return;
    const next = { id: offerId.toLowerCase(), serial: ++lifetime.current.serial };
    lifetime.current.selected = next;
    returnTarget.current = target;
    setSelected(next);
  };
  const current = () => alive.current && lifetime.current.selected === selected;
  const close = () => {
    if (lifetime.current.selected !== selected) return;
    lifetime.current.selected = null;
    lifetime.current.serial++;
    if (new URLSearchParams(location.search).has('offerId')) {
      closeReturnedOffer(userId);
      return;
    }
    flushSync(() => setSelected(null));
    const target = returnTarget.current?.isConnected ? returnTarget.current : marketHeading.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
  };
  return { selected, choose, close, current, placeMarketHeading };
}
