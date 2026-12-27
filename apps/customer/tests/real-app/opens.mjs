/**
 * Playwright's WebKit now and then never opens a tab's first page: the request leaves, the answer is there, and the tab stays empty for as
 * long as the walk waits. That failed 3 of about 864 runs, and in two hunts on GitHub 48 of 29,000 tabs stood still (27 December 2026). It has
 * nothing to do with the app: a small picture alone stands still as often. Only a tab's very first page does. After a picture opened, the
 * app's first page never stood still, in 29,000 tabs.
 *
 * So each new tab opens one small picture first, and is asked again when that doesn't come. A walk's own first page is the app's, and it is
 * asked for once and waited for as long as ever: an app that hangs on its first page still fails the walk.
 */
export const PICTURE = '/brand/mark-micro.svg';
const WAIT_MS = 5_000;
const TRIES = 4;

/** Gives the tab once it opened the picture. `say` hears of each time it did not. */
export async function opens(tab, say = () => {}) {
  for (let nth = 1; ; nth++) {
    try {
      const answer = await tab.goto(PICTURE, { waitUntil: 'commit', timeout: WAIT_MS });
      if (answer?.ok() !== true) throw new Error(`${PICTURE} was answered with ${answer?.status() ?? 'nothing'}`);
      return tab;
    } catch (error) {
      // Only silence is asked again. Any other failure is told as it is.
      if (error?.name !== 'TimeoutError') throw error;
      say(
        `WebKit did not open a new tab's first page within ${WAIT_MS / 1_000} seconds (${nth} of ${TRIES}); nothing of the app was asked for yet`,
      );
      if (nth === TRIES) throw error;
    }
  }
}
