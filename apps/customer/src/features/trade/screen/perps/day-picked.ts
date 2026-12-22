import { useSyncExternalStore } from 'react';
import type { DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { orderColour } from './layouts';

export interface DayLink {
  readonly group: string;
  readonly listed: boolean;
}

const LISTS = 'closed-trades';

export function dayLinkOf(layoutId: string, desk: DeskWorkspaceV2, panel: DeskPanel): DayLink {
  const colourOf = (one: DeskPanel) => desk.links?.members[one.id] ?? orderColour(desk) ?? 'none';
  const colour = colourOf(panel);
  const listed = desk.panels.some((one) => one.type === LISTS && colourOf(one) === colour);
  return { group: `${layoutId}:${listed ? colour : panel.id}`, listed };
}

const picked = new Map<string, string>();
const heard = new Set<() => void>();

function listen(changed: () => void): () => void {
  heard.add(changed);
  return () => heard.delete(changed);
}

export function useDayPicked(link: DayLink, owner: string | null): [day: string | null, pick: (day: string | null) => void] {
  const key = `${link.group}:${owner}`;
  const read = () => picked.get(key) ?? null;
  const day = useSyncExternalStore(listen, read, read);
  return [
    day,
    (next) => {
      if (next === null) picked.delete(key);
      else picked.set(key, next);
      heard.forEach((changed) => changed());
    },
  ];
}
