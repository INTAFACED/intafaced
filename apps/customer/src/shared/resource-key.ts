/**
 * A `useResource` key built from every input a load reads, values and objects alike: a string or number stands for
 * itself, and an object or function (an API client) for its own identity, so a new client is a new key and the load
 * runs again, as it would for a changed value. Ids are held weakly; nothing is kept alive by being keyed.
 */
const ids = new WeakMap<object, number>();
let next = 0;

function part(value: unknown): string {
  if ((typeof value === 'object' && value !== null) || typeof value === 'function') {
    let id = ids.get(value);
    if (id === undefined) {
      id = ++next;
      ids.set(value, id);
    }
    return `#${id}`;
  }
  return `${typeof value}:${String(value)}`;
}

export function keyOf(...values: readonly unknown[]): string {
  return values.map(part).join('|');
}
