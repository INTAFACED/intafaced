type Tagged =
  | { readonly $n: string }
  | { readonly $d: string }
  | { readonly $m: readonly (readonly [unknown, unknown])[] }
  | { readonly $s: readonly unknown[] };

function wrap(value: unknown): unknown {
  if (typeof value === 'bigint') return { $n: value.toString() } satisfies Tagged;
  if (value instanceof Date) return { $d: value.toISOString() } satisfies Tagged;
  if (value instanceof Map) return { $m: [...value].map(([k, v]) => [wrap(k), wrap(v)] as const) } satisfies Tagged;
  if (value instanceof Set) return { $s: [...value].map(wrap) } satisfies Tagged;
  if (Array.isArray(value)) return value.map(wrap);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).flatMap(([k, v]) => (v === undefined ? [] : [[k, wrap(v)]])));
}

/** Undoes one tag. `JSON.parse` calls it from the inside out, so what a tag holds is already itself again. */
function unwrap(_key: string, value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if ('$n' in value) return BigInt(String(value.$n));
  if ('$d' in value) return new Date(String(value.$d));
  if ('$m' in value && Array.isArray(value.$m)) return new Map(value.$m);
  if ('$s' in value && Array.isArray(value.$s)) return new Set(value.$s);
  return value;
}

export const freeze = (value: unknown): string => JSON.stringify(wrap(value));
/** Reads back what `freeze` wrote. Only the store's own file is read with it, and the store checks each account's sum when it opens. */
export const thaw = <T>(text: string): T => JSON.parse(text, unwrap);
