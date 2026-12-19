export const PINNED_ROOM = { above: 'data-pinned-above', below: 'data-pinned-below' } as const;
export const pinnedRoomOf = (el: HTMLElement | null) => ({
  above: parseFloat(el?.getAttribute(PINNED_ROOM.above) ?? '0'),
  below: parseFloat(el?.getAttribute(PINNED_ROOM.below) ?? '0'),
});
