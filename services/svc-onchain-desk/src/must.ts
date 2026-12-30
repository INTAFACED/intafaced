/** What has to be there. When it is not, that is an error that says so, and never a blank that goes on. */
export function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`missing: ${what}`);
  return value;
}
