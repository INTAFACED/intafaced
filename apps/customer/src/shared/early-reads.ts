/**
 * The prices that Home's charts are drawn from. The app asked for them only once its files had run and it knew who is signed in, so every chart stood
 * empty for that long. Now these questions leave with the page itself (`app/boot.ts`), and `api.ts` takes the answers instead of asking again. They are
 * the same for everybody: nothing in them is about a person. One that failed or came too late counts as never asked, and the app asks by itself.
 */
export const PRICES: readonly string[] = ['/api/v1/venue/tickers', '/api/v1/venue/market-states'];
export const PASTS: readonly string[] = [
  `/api/trade/trpc/facts.marketDays?input=${encodeURIComponent('{"compact":true}')}`,
  `/api/trade/trpc/facts.dayLines?input=${encodeURIComponent('{"every":"30m","compact":true}')}`,
];
const TIMEOUT_MS = 15_000;
/** What was asked longer ago than this says too little about the prices of now. */
const FRESH_MS = 10_000;
const NAME = '__ifcReads';

type Reads = Record<string, { readonly at: number; readonly answer: Promise<Response>; taken?: true }>;

/** What the head script runs, with the addresses in `reads`. */
export const readEarly = `
    if (AbortSignal.timeout) {
      window.${NAME} = {};
      reads.forEach(function (url) {
        var answer = fetch(url, { credentials: 'same-origin', signal: AbortSignal.timeout(${TIMEOUT_MS}) });
        answer.catch(function () {});
        window.${NAME}[url] = { at: performance.now(), answer: answer };
      });
    }`;

/** The answer to a question the head script asked: for everybody who wants it while it is on its way, and once when it is here. */
export function takeEarlyRead(url: string): Promise<Response | null> | undefined {
  const reads = (globalThis as { [NAME]?: Reads })[NAME];
  const one = reads && Object.hasOwn(reads, url) ? reads[url] : undefined;
  if (!reads || !one) return undefined;
  if (performance.now() - one.at > FRESH_MS) {
    delete reads[url];
    return undefined;
  }
  if (!one.taken) {
    one.taken = true;
    const gone = () => void delete reads[url];
    one.answer.then(gone, gone);
  }
  return one.answer.then(
    (answer) => (answer.ok ? answer.clone() : null),
    () => null,
  );
}
