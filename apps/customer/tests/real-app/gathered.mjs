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

/** A missing part is retried alone, where the walk can hold or lose it without disturbing the other answers. */
export function retryAlone(page, paths) {
  return page.route(
    (url) => url.pathname === '/api/v1/together',
    async (route) => {
      const asked = asksOf(route.request().url());
      if (!asked.some((url) => paths.includes(url.pathname))) return route.fallback();
      const response = await route.fetch();
      if (!response.ok()) return route.fulfill({ response });
      const json = await response.json();
      asked.forEach((url, i) => {
        if (paths.includes(url.pathname)) json.answers[i] = null;
      });
      return route.fulfill({ response, json });
    },
  );
}
