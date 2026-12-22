import { useMemo, useRef, useState } from 'react';
import { DESK_LINK_COLOURS, type DeskLinkColour, type DeskLinkContext } from '@intafaced/contracts/desk-layouts-preferences';
import { navigate } from '../../../../app/location';
import { useRunning } from '../../../../shared/running';
import { useSession } from '../../../session';
import { layoutHref } from './places';
import { leftOn, type PerpLayouts } from './layouts';

interface Area {
  left: number;
  top: number;
  width: number;
  height: number;
}
type ManyScreens = Screen & { isExtended?: boolean };
type ScreenArea = Pick<Screen, 'availWidth' | 'availHeight'> & { availLeft: number; availTop: number };
type ScreensWindow = Window & { getScreenDetails?: () => Promise<{ screens: ScreenArea[]; currentScreen: ScreenArea }> };

const CASCADE_PX = 32;
const besideThis = (): Area => ({
  left: window.screenX + CASCADE_PX,
  top: window.screenY + CASCADE_PX,
  width: window.outerWidth,
  height: window.outerHeight,
});
const windowOver = ({ left, top, width, height }: Area) =>
  `popup,noopener,noreferrer,left=${Math.round(left)},top=${Math.round(top)},width=${Math.round(width)},height=${Math.round(height)}`;

async function otherScreen(): Promise<Area | null> {
  try {
    const details = await (window as ScreensWindow).getScreenDetails?.();
    const other = details?.screens.find((one) => one !== details.currentScreen);
    return other ? { left: other.availLeft, top: other.availTop, width: other.availWidth, height: other.availHeight } : null;
  } catch {
    return null;
  }
}

export type LayoutWindows = NonNullable<ReturnType<typeof useTabMarkets>['menu']>;

export function useTabMarkets(
  enabled: boolean,
  state: PerpLayouts,
  market: DeskLinkContext,
  receive: (colour: DeskLinkColour, symbol: string) => boolean,
  keep: () => void,
) {
  const { userId } = useSession();
  const [skipped, setSkipped] = useState(false);
  const [blocked, setBlocked] = useState(false);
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
  const spot = market.kind === 'spot';
  const address = (pair: string | null) => {
    const url = new URL(location.href);
    if (pair) url.searchParams.set('deskLink', pair);
    else url.searchParams.delete('deskLink');
    if (!spot) url.searchParams.set('symbol', market.symbol);
    navigate(layoutHref(url.href, state.active), true);
  };
  const open = (layout: string) => {
    const pair = linked ? id! : crypto.randomUUID();
    const symbol = layout === state.active ? market.symbol : (leftOn({ ...state, active: layout }) ?? market.symbol);
    const query = new URLSearchParams({ layout, ...(spot ? {} : { symbol }), deskLink: pair });
    keep();
    address(pair);
    window.open(`${spot ? `/trade/spot/${encodeURIComponent(symbol)}` : '/trade/futures'}?${query}`, '_blank', 'noopener,noreferrer');
  };
  const addressOf = (layout: string) => {
    const symbol = layout === state.active ? market.symbol : (leftOn({ ...state, active: layout }) ?? market.symbol);
    return '/trade/futures?' + new URLSearchParams({ layout, symbol });
  };
  const openWindow = (layout: string) => {
    keep();
    window.open(addressOf(layout), '_blank', windowOver(besideThis()));
  };
  const openOnOtherScreen = async (layout: string) => {
    keep();
    const address = addressOf(layout);
    const other = await otherScreen();
    if (navigator.userActivation?.isActive === false) return setBlocked(true);
    window.open(address, '_blank', windowOver(other ?? besideThis()));
  };
  const disconnect = () => {
    setSkipped(false);
    address(null);
  };
  return {
    send: channel.send,
    skipped: linked && skipped,
    dismiss: () => setSkipped(false),
    menu: available
      ? {
          open,
          disconnect: linked ? disconnect : null,
          openWindow,
          openOnOtherScreen: (window.screen as ManyScreens).isExtended === true ? openOnOtherScreen : null,
          blocked,
          unblock: () => setBlocked(false),
        }
      : null,
  };
}
