/** The way to the service. Nobody signs in here: whoever has the link of a record can read it. */
export const now = () => Date.now();
export const b64Of = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 32_768) s += String.fromCharCode(...bytes.subarray(i, i + 32_768));
  return btoa(s);
};
export const hashOf = async (bytes) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** What the service says when it says no, in its own words. */
export class Refusal extends Error {
  constructor(code, says) {
    super(says);
    this.code = code;
  }
}
/** Nobody has answered, or somebody in front of the service has: a TypeError, as when a browser gets nowhere. */
const away = () => new TypeError('away');
async function send(path, init) {
  const res = await fetch(path, { ...init, signal: AbortSignal.timeout(120_000) }).catch(() => {
    throw away();
  });
  if (res.ok) return res;
  const said = await res.json().catch(() => null);
  if (!said?.error) throw away();
  throw new Refusal(said.error.code, said.error.message);
}
export async function api(method, path, body, key) {
  const headers = { ...(body ? { 'content-type': 'application/json' } : {}), ...(key ? { 'idempotency-key': key } : {}) };
  const res = await send(path, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  return res.json().catch(() => {
    throw away();
  });
}
/** A file, under the name the service gives it. */
export async function take(path) {
  const res = await send(path);
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? path.split('/').at(-1);
  return {
    name,
    blob: await res.blob().catch(() => {
      throw away();
    }),
  };
}

/** For whoever has no file at hand: ours, and the three ways in which one goes wrong. */
export async function sample(kind) {
  const { name, blob } = await take(`/example/${kind === 'overview' ? 'overview' : 'signed'}.csv`),
    was = await blob.text();
  if (kind === 'digit') {
    const at = was.indexOf('The result after everything: ') + 29;
    return new File([was.slice(0, at) + '9' + was.slice(at + 1)], name);
  }
  if (kind === 'excel') return new File([was.replaceAll('\n', '\r\n')], name.replace('.csv', ' (1).csv'));
  return new File([blob], name);
}
