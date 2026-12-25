// What an open page asks again and again goes out together, in one question (GET /api/v1/together, src/shared/together.ts). A walk
// that watches a read looks for it here: by itself, or inside such a question.

/** The addresses that a request asks: its own, or each of those it gathers. */
export function asksOf(url) {
  const own = new URL(url);
  return own.pathname === '/api/v1/together' ? own.searchParams.getAll('ask').map((one) => new URL(one, own)) : [own];
}

/** What each of them was answered: `{ url, status, body }`. A part that got no answer is left out: the page asks it alone then. */
export async function answersOf(response) {
  const asked = asksOf(response.url());
  const body = await response.json().catch(() => null);
  if (new URL(response.url()).pathname !== '/api/v1/together') return [{ url: asked[0], status: response.status(), body }];
  return asked.flatMap((url, i) => (body?.answers?.[i] ? [{ url, ...body.answers[i] }] : []));
}

const isOf = (url, path) => url.pathname === `/api/v1/venue/${path}`;

/** Waits for the page's next `n` answered reads of one of our exchange addresses, such as `fills`. */
export async function nextReads(page, path, n) {
  for (let i = 0; i < n; i += 1)
    await page.waitForResponse(
      async (r) =>
        asksOf(r.url()).some((url) => isOf(url, path)) &&
        (await answersOf(r)).some((one) => isOf(one.url, path) && one.status >= 200 && one.status < 300),
      { timeout: 30_000 },
    );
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
