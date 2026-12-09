/**
 * THE DEMO WORLD'S HEADLINES: svc-trade's `facts.headlines` as a test stack answers it, from one TEST feed. The recording
 * holds no headline read (the beta's news feeds are outside sites, read live), so without these the asset panel's Recent
 * headlines shows only that the feeds could not be read, and the scanner layout draws no headline for pictures or the
 * desk-parity reading (issue 14408). Every title starts with `TEST`, every link is on example.com (a name kept for
 * examples, never a real article) and the feed is called TEST feed.
 */

const TEST_FEED = { name: 'TEST feed', url: 'https://example.com/test-feed' };

/** How long before the demo world's clock each TEST headline is dated: 48 minutes, 3 hours, 2 days. */
const AGES_MS = [48 * 60_000, 3 * 3_600_000, 2 * 86_400_000];

/**
 * What follows each TEST title's name, so the rows are as long as real headlines (issue 12921): the first two run past
 * two lines in the asset panel, as the redesign's scanner picture's do (S03), and the third keeps to one.
 */
const TAILS = [', a TEST line long enough to run past two lines of the panel', ', a TEST line that runs onto a second line', ''];

const ok = (data) => ({ status: 200, json: { result: { data } } });

/** The headlines answer for one read, or null when it is not a headlines read (or its input is malformed: refused). */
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
