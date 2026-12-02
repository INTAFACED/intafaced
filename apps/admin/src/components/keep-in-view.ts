/**
 * A ref for the current room's link in a sideways-scrolling room strip: when it is drawn, the strip scrolls just enough
 * to show it whole, centred where it can be, so a phone never opens on its own room cut at the edge.
 * The rooms on either side stay cut, which shows the strip scrolls; every link stays in the tab order. Only the strip
 * scrolls (block 'nearest'): the page itself does not move.
 */
export function keepCurrentInView(link: HTMLAnchorElement | null): void {
  link?.scrollIntoView({ block: 'nearest', inline: 'center' });
}
