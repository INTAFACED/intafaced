import {
  DESK_LINK_COLOURS,
  type DeskLinkColour,
  type DeskLinkContext,
  type DeskPanelLinks,
} from '@intafaced/contracts/desk-layouts-preferences';

export type { DeskLinkContext as LinkContext };
export type DeskLinks = DeskPanelLinks;
export type PanelId = string;

export const NO_LINKS: DeskLinks = { members: {}, groups: {} };

function groupOf(links: DeskLinks, panel: PanelId): DeskLinkColour | undefined {
  return Object.hasOwn(links.members, panel) ? links.members[panel] : undefined;
}

function membersOf(links: DeskLinks, colour: DeskLinkColour): PanelId[] {
  return Object.keys(links.members).filter((panel) => links.members[panel] === colour);
}

export function contextOf(links: DeskLinks, panel: PanelId, own: DeskLinkContext): DeskLinkContext {
  const colour = groupOf(links, panel);
  return (colour && links.groups[colour]) ?? own;
}

function prune(members: DeskLinks['members'], groups: DeskLinks['groups']): DeskLinks {
  const kept: DeskLinks['groups'] = {};
  for (const colour of DESK_LINK_COLOURS) {
    const group = groups[colour];
    if (group && Object.values(members).includes(colour)) kept[colour] = group;
  }
  return { members, groups: kept };
}

export function joinGroup(links: DeskLinks, panel: PanelId, colour: DeskLinkColour, current: DeskLinkContext): DeskLinks {
  const members = { ...links.members, [panel]: colour };
  const groups = links.groups[colour] ? links.groups : { ...links.groups, [colour]: { ...current } };
  return prune(members, groups);
}

export function leaveGroup(links: DeskLinks, panel: PanelId): DeskLinks {
  if (groupOf(links, panel) === undefined) return links;
  const { [panel]: _left, ...members } = links.members;
  return prune(members, links.groups);
}

export function changeSymbol(links: DeskLinks, panel: PanelId, next: DeskLinkContext): { links: DeskLinks; reached: PanelId[] } {
  const colour = groupOf(links, panel);
  if (colour === undefined) return { links, reached: [panel] };
  return { links: { ...links, groups: { ...links.groups, [colour]: { ...next } } }, reached: membersOf(links, colour) };
}

type Listener = (context: DeskLinkContext) => void;

export function createLinkGroups(initial: DeskLinks = NO_LINKS) {
  let current = initial;
  const listeners = new Map<PanelId, Set<Listener>>();
  return {
    links: () => current,
    subscribe(panel: PanelId, listener: Listener): () => void {
      const set = listeners.get(panel) ?? new Set<Listener>();
      set.add(listener);
      listeners.set(panel, set);
      return () => set.delete(listener);
    },
    join(panel: PanelId, colour: DeskLinkColour, own: DeskLinkContext) {
      current = joinGroup(current, panel, colour, own);
    },
    leave(panel: PanelId) {
      current = leaveGroup(current, panel);
    },
    change(panel: PanelId, next: DeskLinkContext): PanelId[] {
      const result = changeSymbol(current, panel, next);
      current = result.links;
      for (const member of result.reached) for (const listener of listeners.get(member) ?? []) listener(next);
      return result.reached;
    },
  };
}
