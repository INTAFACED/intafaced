/** Loads the page again at this address, without the step the browser keeps: that one would open the room somebody has just left. */
export function openAgainAt(href: string): void {
  history.replaceState(null, '', href);
  location.reload();
}
