/**
 * Every page of the app shows prices, and it asked for them only once its files ran: nearly a second after the page on a line of 10 Mbit/s, then a whole
 * way to the server and back with nothing else to do. The two lists are the same for everybody, so the head script (`app/boot.ts`) asks for them with the
 * page itself, and the app takes that answer instead of asking again.
 */
const LISTS = ['/api/v1/venue/tickers', '/api/v1/venue/market-states'];
const NAME = '__ifcPrices';
/** Files that take longer than this ask by themselves, so that no price is older than it would be. */
const GOOD_MS = 5_000;
/** The app asks for the prices in two places at once. Both get this one answer; whoever asks later wants a new one. */
const SHARED_MS = 1_000;

interface Asked {
  readonly at: number;
  readonly answer: Promise<Response | null>;
  taken?: number;
}

/** What the head script runs. An answer that isn't the list is none: then the app asks as before, and says what is wrong. */
export const askPricesEarly = `
    var prices = (window.${NAME} = {});
    ${JSON.stringify(LISTS)}.forEach(function (list) {
      prices[list] = {
        at: performance.now(),
        answer: fetch(list, { credentials: 'same-origin', signal: AbortSignal.timeout(${GOOD_MS}) }).then(
          function (answer) { return answer.ok ? answer : null; },
          function () { return null; }
        )
      };
    });`;

/** The answer to a question the head script asked. Undefined: it didn't ask this one, or too long ago. */
export function takeEarlyPrices(url: string): Promise<Response | null> | undefined {
  const asked = (globalThis as { [NAME]?: Record<string, Asked> })[NAME],
    one = asked?.[url];
  if (!asked || !one) return undefined;
  const now = performance.now();
  one.taken ??= now;
  if (now - one.at < GOOD_MS && now - one.taken < SHARED_MS) return one.answer.then((answer) => answer?.clone() ?? null);
  delete asked[url];
  return undefined;
}
