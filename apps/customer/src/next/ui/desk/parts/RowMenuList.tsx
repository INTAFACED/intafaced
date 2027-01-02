/** The list a right click on a row opens. Each line does what its button does elsewhere: a draft, a form or a review. None of them sends anything. */
import { useLayoutEffect, useRef, type ComponentProps, type ReactNode } from 'react';
import { cmp } from '../../../base/dec';
import { orderType } from '../../../base/distance.ts';
import { roomOf } from '../../../base/size';
import { canGoToEntry, TO_ENTRY } from '../../../base/stop-to-entry.ts';
import { toEntry } from '../../../base/to-entry.ts';
import { base, Icon, price, units, useFeed, useMarket, usePlug, useShell, val } from '../core';
import { walk } from '../look/walk';
import type { RowMenuProps } from './RowMenu';

type Line = readonly [icon: ComponentProps<typeof Icon>['name'], words: string, act: () => void];

export function RowMenuList({ of, x, y, from, close }: RowMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!,
      room = roomOf(el.ownerDocument.defaultView!);
    el.showPopover();
    el.style.left = Math.max(4, Math.min(x, room.w - el.offsetWidth - 4)) + 'px';
    el.style.top = Math.max(4, Math.min(y, room.h - el.offsetHeight - 4)) + 'px';
    el.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }, [x, y]);
  return (
    <div
      ref={ref}
      popover="auto"
      role="menu"
      className="floating deskPop boxMenu rowMenu"
      onKeyDown={(e) => walk(e, ref.current!)}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      onToggle={(e) => {
        if (e.newState !== 'closed') return;
        const here = e.currentTarget.ownerDocument;
        // Closed with Escape the keyboard goes on from the row. What a line opened keeps it.
        if (here.activeElement === here.body) (from.matches('button') ? from : from.querySelector<HTMLElement>('button'))?.focus();
        close();
      }}
    >
      {of.is === 'position' ? (
        <PositionLines market={of.market} close={close} />
      ) : of.is === 'order' ? (
        <OrderLines id={of.id} close={close} />
      ) : (
        <MarketLines market={of.market} close={close} />
      )}
    </div>
  );
}

function Lines({ name, lines, ends = [], close }: { name: ReactNode; lines: readonly Line[]; ends?: readonly Line[]; close: () => void }) {
  const line = ([icon, words, act]: Line, danger = false) => (
    <button
      key={words}
      type="button"
      role="menuitem"
      className={danger ? 'dangerAction' : undefined}
      onClick={() => {
        close();
        act();
      }}
    >
      <Icon name={icon} size={13} />
      {words}
    </button>
  );
  return (
    <>
      <small className="popName">{name}</small>
      {lines.map((one) => line(one))}
      {ends.length > 0 && lines.length > 0 && <hr />}
      {ends.map((one) => line(one, true))}
    </>
  );
}

function PositionLines({ market, close }: { market: string; close: () => void }) {
  const { prepare, popup, review } = useShell(),
    r = val(useFeed(usePlug().positions))?.find((one) => one.market === market),
    coin = base(market);
  // It closed while the menu stood open.
  if (!r) return <small className="popName">{`No open ${coin} position.`}</small>;
  const long = r.side === 'long';
  return (
    <Lines
      name={`${coin} ${r.side}, ${units(r.size)}`}
      close={close}
      lines={[
        ['plus', `Add to ${r.side}`, () => prepare({ action: long ? 'Buy at market' : 'Sell at market', market, size: true })],
        ['edit', 'Stop loss and take profit', () => popup({ edit: r })],
        ...(canGoToEntry(r) ? [['shield', TO_ENTRY, () => review(toEntry([market]))] as const] : []),
        ...(r.marginMode === 'isolated' ? [['money', 'Add or remove margin', () => popup({ margin: r })] as const] : []),
        ['move', 'Reverse position', () => review({ do: 'flip', market })],
      ]}
      ends={[
        ['minus', 'Close half', () => review({ do: 'close', kind: 'market', market, share: '0.5' })],
        ['close', 'Close position', () => review({ do: 'close', kind: 'market', market, share: '1' })],
      ]}
    />
  );
}

function OrderLines({ id, close }: { id: string; close: () => void }) {
  const { popup, review } = useShell(),
    all = val(useFeed(usePlug().orders)),
    o = all?.find((one) => one.id === id),
    m = useMarket(o?.market ?? '');
  if (!o) return <small className="popName">This order is no longer open</small>;
  const coin = base(o.market),
    // What the same words cancel everywhere: stops and targets of an open trade stay.
    beside = all!.filter((one) => one.market === o.market && !one.closesOnly && !one.waitsFor);
  return (
    <Lines
      name={`${coin} ${orderType(o).toLowerCase()}, ${price(o.trigger ?? o.price, m)}`}
      close={close}
      lines={[['edit', 'Change order', () => popup({ edit: o })]]}
      ends={[
        ['close', 'Cancel order', () => review({ do: 'cancel', orders: [o.id] })],
        ...(beside.length > 1
          ? [['close', `Cancel all ${coin} orders`, () => review({ do: 'cancel', orders: 'all', market: o.market })] as const]
          : []),
      ]}
    />
  );
}

function MarketLines({ market, close }: { market: string; close: () => void }) {
  const { prepare, popup, review } = useShell(),
    p = usePlug(),
    m = useMarket(market),
    r = val(useFeed(p.positions))?.find((one) => one.market === market),
    coin = m?.base ?? base(market),
    perp = m?.kind === 'perp';
  return (
    <Lines
      name={coin}
      close={close}
      lines={[
        ['up', perp ? 'Buy / Long' : 'Buy', () => prepare({ action: 'Buy at market', market, size: true })],
        ['down', perp ? 'Sell / Short' : 'Sell', () => prepare({ action: 'Sell at market', market, size: true })],
        ...(p.daily?.alerts ? [['bell', 'Price alert', () => popup('search', `alert ${coin.toLowerCase()} `)] as const] : []),
      ]}
      ends={
        r && cmp(r.size, '0') > 0 ? [['close', `Close ${r.side}`, () => review({ do: 'close', kind: 'market', market, share: '1' })]] : []
      }
    />
  );
}
