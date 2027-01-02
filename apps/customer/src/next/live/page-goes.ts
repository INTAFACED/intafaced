/**
 * Whether this page is on its way out. Its last answers aren't answers: the browser breaks off what is still being asked, and that reads like a refusal in
 * the moment before the page is gone. Nobody may write down for good what came in that moment.
 */
let goes = false;
/** Somebody who was asked "leave this page?" may stay. */
const STAYED_MS = 3_000;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    goes = true;
    setTimeout(() => void (goes = false), STAYED_MS);
  });
  window.addEventListener('pagehide', () => void (goes = true));
  window.addEventListener('pageshow', () => void (goes = false));
}
export const pageGoes = (): boolean => goes;
