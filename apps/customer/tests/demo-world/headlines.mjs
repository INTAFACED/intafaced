const TEST_FEED = { name: 'TEST feed', url: 'https://example.com/test-feed' };

const AGES_MS = [48 * 60_000, 3 * 3_600_000, 2 * 86_400_000];

const TAILS = [
  ', a TEST line long enough to run past two lines of the panel',
  ', a TEST line that runs onto a second line',
  ', a third TEST line that runs onto a second line',
];

const ok = (data) => ({ status: 200, json: { result: { data } } });

export function headlinesAnswer(url, method, { now }) {
  if (method !== 'GET' || url.pathname !== '/api/trade/trpc/facts.headlines') return null;
  let asset;
  let name;
  try {
    ({ asset, name } = JSON.parse(url.searchParams.get('input') ?? '{}') ?? {});
  } catch {
    return null;
  }
  if (typeof asset !== 'string' || !asset.trim()) return null;
  const coin = asset.trim();
  const named = typeof name === 'string' && name.trim() ? `${name.trim()} (${coin})` : coin;
  return ok({
    asset: coin,
    headlines: AGES_MS.map((age, i) => ({
      title: `TEST headline ${i + 1} naming ${named}${TAILS[i]}`,
      url: `https://example.com/test-feed/${encodeURIComponent(coin.toLowerCase())}-${i + 1}`,
      source: TEST_FEED.name,
      publishedAt: new Date(now - age).toISOString(),
    })),
    sources: [{ ...TEST_FEED, unread: false }],
    readAt: new Date(now).toISOString(),
  });
}
