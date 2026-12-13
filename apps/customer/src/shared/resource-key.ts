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
