/**
 * What the pages of a walk went through: each page that was loaded, each error the page met, and which line of the app loaded it again or led it
 * away. It is told only when the walk fails. On 1 January 2027 a page loaded itself again just after an order, once in 28 walks, and nothing
 * could say why (#22209).
 *
 * The run is public, so an address is told without what follows its path, and nothing as long as a key is told at all.
 */
const LEFT = 'intafaced.walk.left ';
const MOST = 60;
const LONGEST = 1_200;

const safe = (words) =>
  String(words)
    .replace(/(https?:\/\/[^\s?#)]+)[?#][^\s)]*/g, '$1')
    .replace(/[\w-]{40,}/g, '…')
    .slice(0, LONGEST);

/** In the page: a load that the app itself asks for is told with the lines that asked. One that the walk asks for isn't heard here. */
function tellsWhoLeaves(mark) {
  globalThis.navigation?.addEventListener('navigate', (event) => {
    if (event.destination.sameDocument) return;
    const lines = (new Error().stack ?? '').split('\n').slice(2, 8);
    console.debug(`${mark}${event.navigationType}\n${lines.join('\n')}`);
  });
}

/** One log for all pages of a worker. `told` gives what it holds and begins anew. */
export function pageLog(now = () => new Date().toISOString().slice(11, 23)) {
  let lines = [];
  const put = (what) => {
    lines.push(`${now()} ${safe(what)}`);
    if (lines.length > MOST) lines.shift();
  };
  const quietly = (hear) => (it) => {
    try {
      hear(it);
    } catch {
      /* listening never stops a page or a walk */
    }
  };
  return {
    /** Hears every page of this context, also those that open later. */
    async hears(context) {
      context.on(
        'request',
        quietly((request) => {
          if (request.isNavigationRequest() && !request.frame().parentFrame()) put(`the page loads: ${request.url()}`);
        }),
      );
      context.on(
        'weberror',
        quietly((broke) => {
          const error = broke.error();
          put(`the page broke: ${error?.stack || error?.message || error}`);
        }),
      );
      context.on(
        'console',
        quietly((said) => {
          if (said.text().startsWith(LEFT)) put(`the app itself leaves the page: ${said.text().slice(LEFT.length)}`);
        }),
      );
      await context.addInitScript(tellsWhoLeaves, LEFT).catch(() => {});
    },
    told() {
      const all = lines;
      lines = [];
      return all;
    },
  };
}
