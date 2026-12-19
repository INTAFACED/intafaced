import { useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { usePopover } from '../popover';
import { wingsCopy } from '../wings/wings-copy';
import type { DeskMode } from './desk-fold';

export type WingSide = 'start' | 'end';
const WING_NAME = { start: 'The market', end: 'You' } as const;

export function DeskZones({
  mode,
  strip,
  wing,
  wings,
  close,
  children,
}: {
  mode: DeskMode;
  strip: ReactNode;
  wing: WingSide | null;
  wings: ((side: WingSide) => ReactNode) | null;
  close: (focusWasInside: boolean) => void;
  children: ReactNode;
}) {
  const { t } = wingsCopy.useCopy();
  const beside = mode === 'full' && wings !== null;
  const zone = (side: WingSide) =>
    wings ? (
      <aside className="dz-wing" data-side={side} aria-label={t(WING_NAME[side])} data-testid={`perps-wing-${side}`}>
        {wings(side)}
      </aside>
    ) : null;
  return (
    <div className="dz" data-beside={beside ? '' : undefined}>
      {beside ? zone('start') : null}
      <div className="dz-core" data-strip={strip ? '' : undefined}>
        {strip}
        {children}
      </div>
      {beside ? zone('end') : null}
      {!beside && wing && wings ? (
        <Drawer side={wing} close={close}>
          {wings(wing)}
        </Drawer>
      ) : null}
    </div>
  );
}

const STAYS_OPEN_ON_A_PRESS = '*';

function Drawer({ side, close, children }: { side: WingSide; close: (focusWasInside: boolean) => void; children: ReactNode }) {
  const { t } = wingsCopy.useCopy();
  const box = useRef<HTMLElement | null>(null);
  const shut = () => close(box.current?.contains(document.activeElement) ?? false);
  const { id } = usePopover(true, shut, STAYS_OPEN_ON_A_PRESS);
  const name = t(WING_NAME[side]);
  return (
    <aside
      id={id}
      className="dz-wing dz-drawer"
      data-side={side}
      aria-label={name}
      tabIndex={-1}
      data-testid={`perps-drawer-${side}`}
      ref={(el) => {
        if (el && box.current !== el) el.focus({ preventScroll: true });
        box.current = el;
      }}
    >
      {children}
      <Button tone="bare" className="dz-drawer-close" aria-label={t('Close wing', { wing: name })} onClick={shut}>
        <X aria-hidden="true" />
      </Button>
    </aside>
  );
}
