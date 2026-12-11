/**
 * A short key for one object's identity, for a load's key (`useResource(load, key)`) when the load reads an object such
 * as the session's api client: a new object is a new key, so the read runs again exactly when the object changes.
 */
const keys = new WeakMap<object, string>();
let next = 0;

export function keyOf(value: object | null | undefined): string {
  if (!value) return '-';
  let key = keys.get(value);
  if (!key) keys.set(value, (key = `#${++next}`));
  return key;
}
