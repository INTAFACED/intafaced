// Which files the futures desk's selector contract (futures-selectors.mjs) is built from: its one home, read by that
// script and by the pre-push check that re-runs its "is current" test when a push changes one (tooling/scripts/
// pre-push-changed.mjs). No imports: the hook reads it without the script's parser.

export const REAL_APP = 'apps/customer/tests/real-app';
/** The futures journeys the contract covers: J-derivatives-01…08 and 25…35 (every part file), and the desk's neighbours. */
export const JOURNEY = /^J-(derivatives-(0[1-8]|2[5-9]|3[0-5])|portfolio-1[89]|charts-desk-(14|15|20)|wallet-26)(-[a-z-]+)?\.pw\.mjs$/;
/** Helpers always read; any `venue-*.mjs` a covered journey imports is read too. */
export const HELPERS = ['futures-desk.mjs', 'venue.mjs'];
export const HELPER_FAMILY = /^venue-[a-z-]+\.mjs$/;
/** The contract's own files: the script, this file, its checked-in list and its test. */
const OWN = /^apps\/customer\/scripts\/futures-selectors(?:-reads)?(?:\.test)?\.(?:mjs|json)$/;

/** Whether a change to this repo path can make the checked-in list stale (every `venue-*.mjs`, imported or not). */
export function changesTheList(path) {
  if (OWN.test(path)) return true;
  if (!path.startsWith(`${REAL_APP}/`)) return false;
  const file = path.slice(REAL_APP.length + 1);
  return !file.includes('/') && (JOURNEY.test(file) || HELPERS.includes(file) || HELPER_FAMILY.test(file));
}
