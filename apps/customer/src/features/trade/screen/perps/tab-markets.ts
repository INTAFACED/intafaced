import { useMemo, useRef, useState } from 'react';
import { DESK_LINK_COLOURS, type DeskLinkColour, type DeskLinkContext } from '@intafaced/contracts/desk-layouts-preferences';
import { navigate } from '../../../../app/location';
import { useRunning } from '../../../../shared/running';
import { useSession } from '../../../session';
import { layoutHref } from './places';
import { leftOn, type PerpLayouts } from './layouts';

export function useTabMarkets(
  enabled: boolean,
  state: PerpLayouts,
  market: DeskLinkContext,
  receive: (colour: DeskLinkColour, symbol: string) => boolean,
  keep: () => void,
) {
  const { userId } = useSession();
  const [skipped, setSkipped] = useState(false);
  const available = enabled && typeof window.BroadcastChannel === 'function';
  const params = new URLSearchParams(location.search);
  const id = params.get('deskLink');
  const linked = available && id && /^[a-f0-9-]{36}$/.test(id);
  const name = linked ? JSON.stringify(['desk-market', userId, market.venue, id]) : null;
  const latest = useRef(receive);
  latest.current = receive;
  const channel = useMemo(() => {
    let bus: BroadcastChannel | undefined;
    return {
      start() {
        if (!name) return;
        bus = new BroadcastChannel(name);
        bus.onmessage = ({ data }) => {
          if (typeof data?.symbol !== 'string' || !DESK_LINK_COLOURS.includes(data.colour)) return;
          setSkipped(!latest.current(data.colour, data.symbol));
        };
      },
      stop() {
        bus?.close();
        bus = undefined;
      },
      send(colour: DeskLinkColour | undefined, symbol: string) {
        if (colour) bus?.postMessage({ colour, symbol });
      },
    };
  }, [name]);
  useRunning(channel);
  const address = (pair: string | null) => {
    const url = new URL(location.href);
    if (pair) url.searchParams.set('deskLink', pair);
    else url.searchParams.delete('deskLink');
    if (market.kind !== 'spot') url.searchParams.set('symbol', market.symbol);
    navigate(layoutHref(url.href, state.active), true);
  };
  const open = (layout: string) => {
    const pair = linked ? id! : crypto.randomUUID();
    const symbol = layout === state.active ? market.symbol : (leftOn({ ...state, active: layout }) ?? market.symbol);
    const query = new URLSearchParams({ layout, ...(market.kind === 'spot' ? {} : { symbol }), deskLink: pair });
    const path = market.kind === 'spot' ? `/trade/spot/${encodeURIComponent(symbol)}` : '/trade/futures';
    keep();
    address(pair);
    window.open(`${path}?${query}`, '_blank', 'noopener,noreferrer');
  };
  const disconnect = () => {
    setSkipped(false);
    address(null);
  };
  return {
    send: channel.send,
    skipped: linked && skipped,
    dismiss: () => setSkipped(false),
    menu: available ? { open, disconnect: linked ? disconnect : null } : null,
  };
}
