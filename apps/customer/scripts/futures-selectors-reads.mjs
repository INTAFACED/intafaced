export const REAL_APP = 'apps/customer/tests/real-app';
export const JOURNEY = /^J-(derivatives-(0[1-8]|2[5-9]|3[0-5])|portfolio-1[89]|charts-desk-(14|15|20)|wallet-26)(-[a-z-]+)?\.pw\.mjs$/;
export const HELPERS = ['futures-desk.mjs', 'venue.mjs'];
export const HELPER_FAMILY = /^venue-[a-z-]+\.mjs$/;
const OWN = /^apps\/customer\/scripts\/futures-selectors(?:-reads)?(?:\.test)?\.(?:mjs|json)$/;

export function changesTheList(path) {
  if (OWN.test(path)) return true;
  if (!path.startsWith(`${REAL_APP}/`)) return false;
  const file = path.slice(REAL_APP.length + 1);
  return !file.includes('/') && (JOURNEY.test(file) || HELPERS.includes(file) || HELPER_FAMILY.test(file));
}
