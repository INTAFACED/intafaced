/** What the lines around it have already proved to be there. Should that proof ever be wrong, it stops here instead of going on with nothing. */
export function sure<T>(value: T): NonNullable<T> {
  if (value === undefined || value === null) throw new Error('sure: something is missing that has to be here');
  return value;
}
