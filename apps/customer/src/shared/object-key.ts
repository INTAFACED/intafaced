const keys = new WeakMap<object, string>();
let next = 0;

export function keyOf(value: object | null | undefined): string {
  if (!value) return '-';
  let key = keys.get(value);
  if (!key) keys.set(value, (key = `#${++next}`));
  return key;
}
