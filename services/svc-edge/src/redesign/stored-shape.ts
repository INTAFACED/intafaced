/**
 * The check every redesign route's test runs: our answer against the stored answer's shape (`stored-shapes.json`,
 * written by `scripts/stored-shapes.mjs` from the redesign's private repo, names and types only). Same status; for a
 * stored object, every stored top-level field present with the same JSON type. A stored body that was empty, or never
 * recorded (`fields: null`), checks the status and that our body is an object.
 *
 * `noCounterpart` (from `no-counterpart.json`, keyed by route) names the top-level fields our venue has no value for
 * (a company's CEO for a coin, a stock exchange's session for a market that never closes), each with why: those alone may
 * answer `null` in place of the stored type, because a made-up value would be a false one (AGENTS.md floor 8).
 */
export interface StoredShape {
  readonly status: number;
  readonly body: 'object' | 'empty' | 'unrecorded' | string;
  readonly fields: Readonly<Record<string, string>> | null;
}

export function jsonType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/** What differs, one line each; empty when the answer matches the stored shape. */
export function storedShapeMismatches(
  shape: StoredShape,
  answer: { readonly status: number; readonly body: unknown },
  noCounterpart: Readonly<Record<string, string>> = {},
): string[] {
  const { status, body } = answer;
  const out: string[] = [];
  if (status !== shape.status) out.push(`status ${status}, stored ${shape.status}`);
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    out.push(`body is ${jsonType(body)}, not an object`);
    return out;
  }
  const record = new Map(Object.entries(body));
  for (const [field, type] of Object.entries(shape.fields ?? {})) {
    const value: unknown = record.get(field);
    if (!record.has(field)) out.push(`${field}: missing (stored ${type})`);
    else if (value === null && field in noCounterpart) continue;
    else if (jsonType(value) !== type) out.push(`${field}: ${jsonType(value)}, stored ${type}`);
  }
  return out;
}
