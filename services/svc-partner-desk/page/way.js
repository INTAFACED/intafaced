/**
 * What stands beside "trade" on the way from the link to a first trade. Who trades is told once a day is closed, and never before. So nobody is
 * called "ready": whoever had not traded by the last close may have done it since.
 */
export function notTraded(closedDays, { feeSigned, trading }) {
  const n = feeSigned - trading;
  return closedDays && n > 0 ? `${n} had not traded by the last close.` : 'Counted when the day closes.';
}
