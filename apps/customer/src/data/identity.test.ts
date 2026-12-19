import { describe, expect, it } from 'vitest';
import { createApiClient } from '../shared/api';
import { fetchPayeeCard } from './identity';

const ID = '1f985d42-852d-4b50-a4d9-bdfa0384027c';
const trpc = (data: unknown) => new Response(JSON.stringify({ result: { data } }), { status: 200 });
const error = (status: number, body: unknown = { error: { message: 'x' } }) => new Response(JSON.stringify(body), { status });

function client(answer: (url: string) => Response | Promise<Response>) {
  const urls: string[] = [];
  const api = createApiClient({
    fetch: (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return answer(String(input));
    }) as typeof fetch,
  });
  return { api, urls };
}

describe('fetchPayeeCard (J-pay-01 #2)', () => {
  it('asks by user id and answers the trimmed name and the month joined; a blank name is none', async () => {
    const { api, urls } = client(() => trpc({ found: true, name: ' Monkey ', memberSince: '2026-03' }));
    expect(await fetchPayeeCard(api, ID)).toEqual({ kind: 'ok', name: 'Monkey', memberSince: '2026-03' });
    expect(decodeURIComponent(urls[0]!)).toBe(`/api/identity/trpc/users.payeeCard?input={"userId":"${ID}"}`);
    expect(await fetchPayeeCard(client(() => trpc({ found: true, name: '  ', memberSince: '2026-03' })).api, ID)).toEqual({
      kind: 'ok',
      name: null,
      memberSince: '2026-03',
    });
  });
  it('is none when not found, refused, missing or of the wrong shape: the screen then shows no name line', async () => {
    expect(await fetchPayeeCard(client(() => trpc({ found: false })).api, ID)).toEqual({ kind: 'none' });
    expect(await fetchPayeeCard(client(() => error(404)).api, ID)).toEqual({ kind: 'none' });
    expect(await fetchPayeeCard(client(() => trpc({ found: true, name: 'x', memberSince: 'March' })).api, ID)).toEqual({ kind: 'none' });
  });
});
