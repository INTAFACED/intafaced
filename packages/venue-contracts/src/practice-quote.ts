/**
 * The quote key follows a conversion from preview through the signed order unchanged.
 * Only the practice app uses cq-p<run>_<id>. The number identifies a run of the
 * already verified owner, never a way to select or open one.
 */
export function practiceQuoteKey(account: string | null, id: string): string | null {
  return account && /^[1-9]\d{0,18}$/.test(account) ? `cq-p${account}_${id}` : null;
}

export function quoteForPracticeAccount(key: string, no: number): boolean {
  const quote = /^convert:[^:]+:(cq-.*)$/.exec(key)?.[1];
  // Other clients and non-conversion orders have their own keys. A previous
  // app's cq- quote without a run has to be reviewed again.
  return quote === undefined || quote.startsWith(`cq-p${no}_`);
}
