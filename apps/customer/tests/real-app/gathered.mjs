// What an open page asks again and again goes out together, in one question (GET /api/v1/together, src/shared/together.ts). A walk
// that watches a read looks for it here: by itself, or inside such a question.

/** The addresses that a request asks: its own, or each of those it gathers. */
export function asksOf(url) {
  const own = new URL(url);
  return own.pathname === '/api/v1/together' ? own.searchParams.getAll('ask').map((one) => new URL(one, own)) : [own];
}

/** What each of them was answered: `{ url, status, body }`. Unchanged parts revalidate with `status: 304` (authenticated live check, body omitted). A part that got no answer is left out: the page asks it alone then. */
export async function answersOf(response) {
  const asked = asksOf(response.url());
  const body = await response.json().catch(() => null);
  if (new URL(response.url()).pathname !== '/api/v1/together') return [{ url: asked[0], status: response.status(), body }];
  return asked.flatMap((url, i) => (body?.answers?.[i] ? [{ url, ...body.answers[i] }] : []));
}
