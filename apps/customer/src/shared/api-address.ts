/**
 * The addresses the API client (api.ts) sends a read to, apart from the client so the boot script's build step
 * (app/boot.ts) reads the same ones without loading the client.
 */

/** A procedure as an app calls it: where the edge routes it. */
type Addressed = { readonly module: string; readonly path: string };
type Query = Record<string, string | number | boolean | undefined>;

/** A procedure query's GET address, as `call` sends it. */
export const callUrl = (record: Addressed, input: unknown) =>
  `/api/${encodeURIComponent(record.module)}/trpc/${encodeURIComponent(record.path)}${input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`}`;

/** A REST read's address, as `rest` sends it. */
export const restUrl = (path: string, query: Query = {}) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value));
  return `/api/v1${path}${params.size ? `?${params}` : ''}`;
};

/** A read to prime: a procedure query or a REST read. */
export type PrimeRead = { record: Addressed; input?: unknown } | { path: string; query?: Query };

/** The address `call` or `rest` sends this read to. */
export const primeUrl = (read: PrimeRead) => ('record' in read ? callUrl(read.record, read.input) : restUrl(read.path, read.query));
