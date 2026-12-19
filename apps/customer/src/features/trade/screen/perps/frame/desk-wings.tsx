import { useRef, useState, type ReactNode, type RefObject } from 'react';
import type { DeskPanel } from '@intafaced/contracts/desk-layouts-preferences';
import { useWhenSet } from '../../../../../shared/outside';
import type { DeskParts } from '../../futures/desk-parts';
import { DeskMarkets } from '../DeskMarkets';
import { EndWing } from '../wings/EndWing';
import { StartWing } from '../wings/StartWing';
import type { DeskMode } from './desk-fold';
import type { WingSide } from './DeskZones';

export interface Wings {
  open: WingSide | null;
  toggle: (side: WingSide) => void;
  close: (focusWasInside: boolean) => void;
  keys: Record<WingSide, RefObject<HTMLButtonElement | null>>;
}

export function useWings(mode: DeskMode, accountAsked: boolean): Wings {
  const [open, setOpen] = useState<WingSide | null>(null);
  const start = useRef<HTMLButtonElement>(null);
  const end = useRef<HTMLButtonElement>(null);
  const keys = { start, end };
  useWhenSet(accountAsked && mode !== 'phone' ? 'account' : null, () => setOpen('end'));
  return {
    open: mode === 'half' || mode === 'laptop' ? open : null,
    toggle: (side) => setOpen((now) => (now === side ? null : side)),
    close: (focusWasInside) => {
      if (focusWasInside && open) keys[open].current?.focus();
      setOpen(null);
    },
    keys,
  };
}

export function wingOf({
  parts,
  layer,
  openAlert,
  markets,
  keepList,
}: {
  parts: DeskParts;
  layer: RefObject<HTMLDivElement | null>;
  openAlert: (symbol: string) => void;
  markets: DeskPanel | undefined;
  keepList: (panelId: string, list: string) => void;
}): (side: WingSide) => ReactNode {
  return (side) =>
    side === 'start' ? (
      <StartWing parts={parts} layer={layer} scanner={<Scanner parts={parts} markets={markets} keepList={keepList} />} />
    ) : (
      <EndWing parts={parts} openAlert={openAlert} />
    );
}

function Scanner({
  parts,
  markets,
  keepList,
}: {
  parts: DeskParts;
  markets: DeskPanel | undefined;
  keepList: (panelId: string, list: string) => void;
}) {
  const [own, setOwn] = useState<string | undefined>(undefined);
  const kept = typeof markets?.settings.list === 'string' ? markets.settings.list : undefined;
  return (
    <DeskMarkets
      status={parts.status}
      listing={parts.listing}
      perps={parts.perps}
      market={parts.market}
      choose={parts.choose}
      kind={parts.kind}
      narrow
      list={kept ?? own}
      showList={(list) => {
        setOwn(list);
        if (markets) keepList(markets.id, list);
      }}
    />
  );
}
