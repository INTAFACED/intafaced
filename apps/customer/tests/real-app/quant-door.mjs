import { expect } from './journey.mjs';
import { api } from './stack.mjs';

// svc-quant's own doors through Edge, signed in as a journey's person with a session of its own (stack.mjs api), so a
// step checks what the service stored or computed beside what its screen shows. A tRPC reply's data and refusal, as the
// doors answer them.
export const quantDataOf = (body) => body?.result?.data?.json ?? body?.result?.data;
export const quantRefusalOf = (body) => body?.error?.json?.message ?? body?.error?.message ?? '';

/** One svc-quant call as `who`; a query goes as GET with its input, a mutation as POST. */
export async function quantCall(who, procedure, input, kind = 'query') {
  const session = await api(who);
  const res =
    kind === 'query'
      ? await session.get(`/api/quant/trpc/${procedure}?input=${encodeURIComponent(JSON.stringify(input))}`)
      : await session.post(`/api/quant/trpc/${procedure}`, input);
  return { status: res.status, data: quantDataOf(res.body), body: res.body };
}

/** The same call, which must answer 200; its data. */
export async function quantCallOk(who, procedure, input, kind) {
  const res = await quantCall(who, procedure, input, kind);
  expect(res.status, `${procedure}: ${JSON.stringify(res.body).slice(0, 400)}`).toBe(200);
  return res.data;
}
