import type { z } from 'zod';
import {
  HEADLINES_MAX,
  HEADLINES_SOURCE_UNSET,
  HEADLINES_UNAVAILABLE,
  type headlinesAnswer,
} from '@intafaced/contracts/trade-headlines-procedures';
import { FactsError, OUTSIDE_FETCH_MS, outsideFetch, plainText, type OutsideFetch } from './outside-json.js';

export type Headlines = z.infer<typeof headlinesAnswer>;

export interface HeadlinesReader {
  headlines(query: { asset: string; name?: string | undefined }): Promise<Headlines>;
}

/** `TRADE_HEADLINES_SOURCE`: blank refuses by name; `rss` reads the public feeds below, which take no key and no sign-up. */
export const HEADLINES_SOURCES = ['', 'rss'] as const;
export type HeadlinesSourceName = (typeof HEADLINES_SOURCES)[number];

export interface Feed {
  /** The site, as a headline names it. */
  readonly name: string;
  readonly url: string;
}

/** Two crypto news sites' public RSS feeds. */
const PUBLIC_FEEDS: readonly Feed[] = [
  { name: 'Cointelegraph', url: 'https://cointelegraph.com/rss' },
  { name: 'Decrypt', url: 'https://decrypt.co/feed' },
];

/** News moves fast but not by the second: the feeds are read again after five minutes. */
const FEEDS_TTL_MS = 5 * 60_000;
/** A feed that fails keeps its last read for up to an hour, still dated when read. */
const FEEDS_STALE_MS = 60 * 60_000;
/**
 * The most of one feed's body read before it is given up as unread: both feeds measured under 60 KB on
 * 6 Dec 2026, so half a megabyte is well above either, and a huge or endless body costs no more memory than this.
 */
export const FEED_BYTES_MAX = 512 * 1024;

interface Item {
  title: string;
  url: string;
  source: string;
  publishedAt: string;
  categories: string[];
}

interface FeedRead {
  at: number;
  items: Item[];
}

export const unsetHeadlines: HeadlinesReader = {
  headlines: () =>
    Promise.reject(new FactsError('No headline source is set (TRADE_HEADLINES_SOURCE)', HEADLINES_SOURCE_UNSET, 'PRECONDITION_FAILED')),
};

export function headlinesReader(
  source: HeadlinesSourceName,
  deps: { fetch?: OutsideFetch; now?: () => number; feeds?: readonly Feed[] } = {},
): HeadlinesReader {
  return source === 'rss' ? rssHeadlines(deps) : unsetHeadlines;
}

/**
 * The feeds' latest items, read together and kept in memory, so a desk full of readers costs each site one read every
 * five minutes. A coin's headlines are those naming it, by its symbol or its name, in the headline or its categories.
 */
export function rssHeadlines({
  fetch = outsideFetch,
  now = Date.now,
  feeds = PUBLIC_FEEDS,
}: { fetch?: OutsideFetch; now?: () => number; feeds?: readonly Feed[] } = {}): HeadlinesReader {
  const kept = new Map<string, FeedRead>();
  let reading: Promise<void> | null = null;
  let readAt: number | null = null;

  const readFeed = async (feed: Feed): Promise<void> => {
    try {
      const response = await fetch(feed.url, { method: 'GET', signal: AbortSignal.timeout(OUTSIDE_FETCH_MS) });
      if (!response.ok) throw new Error(`answered ${response.status}`);
      const items = parseRss(await cappedText(response, FEED_BYTES_MAX), feed.name);
      if (items.length === 0) throw new Error('answered no items');
      kept.set(feed.url, { at: now(), items });
    } catch {
      // The last read stands in for up to an hour; the answer marks the feed unread either way.
      const last = kept.get(feed.url);
      if (last && now() - last.at >= FEEDS_STALE_MS) kept.delete(feed.url);
    }
  };

  const current = async (): Promise<void> => {
    if (readAt !== null && now() - readAt < FEEDS_TTL_MS) return;
    reading ??= (async () => {
      const started = now();
      await Promise.all(feeds.map(readFeed));
      readAt = started;
    })().finally(() => {
      reading = null;
    });
    await reading;
  };

  return {
    async headlines({ asset: raw, name }) {
      await current();
      const at = readAt ?? now();
      const fresh = feeds.filter((feed) => (kept.get(feed.url)?.at ?? -1) >= at);
      const usable = feeds.filter((feed) => kept.has(feed.url));
      if (usable.length === 0) {
        throw new FactsError('No headline feed could be read', HEADLINES_UNAVAILABLE, 'SERVICE_UNAVAILABLE');
      }
      const asset = raw.trim();
      const names = matcher(asset, name);
      const all = usable.flatMap((feed) => kept.get(feed.url)?.items ?? []);
      const seen = new Set<string>();
      const headlines = all
        .filter((item) => names(item))
        .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
        .filter((item) => {
          const key = item.title.toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .slice(0, HEADLINES_MAX)
        .map(({ title, url, source, publishedAt }) => ({ title, url, source, publishedAt }));
      return {
        asset,
        headlines,
        sources: feeds.map((feed) => ({ name: feed.name, url: siteOf(feed.url), unread: !fresh.includes(feed) })),
        readAt: new Date(at).toISOString(),
      };
    },
  };
}

/**
 * Whether a headline names the coin: its symbol as a whole word in capitals (three letters or more, so "OP" never
 * matches "op-ed"), or its name as a whole word in any case. A venue's thousand-coin symbol (`kPEPE`) names PEPE.
 */
function matcher(asset: string, name: string | undefined): (item: Item) => boolean {
  const symbol = /^k[A-Z0-9]{2,}$/.test(asset) ? asset.slice(1) : asset;
  const tests: RegExp[] = [];
  if (symbol.length >= 3) tests.push(new RegExp(`(^|[^\\p{L}\\p{N}])\\$?${escape(symbol)}($|[^\\p{L}\\p{N}])`, 'u'));
  const word = name?.trim();
  if (word && word.length >= 3) tests.push(new RegExp(`(^|[^\\p{L}\\p{N}])${escape(word)}($|[^\\p{L}\\p{N}])`, 'iu'));
  if (tests.length === 0) return () => false;
  return (item) => [item.title, ...item.categories].some((text) => tests.some((test) => test.test(text)));
}

/** The body as text, refused once it is over `max` bytes, by its declared length or as it streams in. */
async function cappedText(response: Response, max: number): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) {
    await response.body?.cancel();
    throw new Error(`declared ${declared} bytes, over ${max}`);
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new Error(`over ${max} bytes`);
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function siteOf(feedUrl: string): string {
  const url = new URL(feedUrl);
  return `${url.protocol}//${url.host}/`;
}

/** The items of an RSS 2.0 feed: headline, link, time and categories; an item missing any of the first three is left out. */
export function parseRss(xml: string, source: string): Item[] {
  const items: Item[] = [];
  for (const [, body = ''] of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/g)) {
    const title = textOf(body, 'title');
    const link = textOf(body, 'link');
    const date = textOf(body, 'pubDate');
    const published = date ? Date.parse(date) : Number.NaN;
    if (!title || !link || !Number.isFinite(published) || !link.startsWith('https://')) continue;
    items.push({
      title,
      url: withoutTracking(link),
      source,
      publishedAt: new Date(published).toISOString(),
      categories: [...body.matchAll(/<category\b[^>]*>([\s\S]*?)<\/category>/g)].map(([, c = '']) => plainText(cdata(c))).filter(Boolean),
    });
  }
  return items;
}

function textOf(body: string, tag: string): string {
  const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`).exec(body);
  return match ? plainText(cdata(match[1] ?? '')) : '';
}

function cdata(text: string): string {
  return text.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1');
}

/** The article's own address, without the feed's campaign tags. */
function withoutTracking(link: string): string {
  try {
    const url = new URL(link);
    url.search = new URLSearchParams([...url.searchParams].filter(([key]) => !key.startsWith('utm_'))).toString();
    return url.toString();
  } catch {
    return link;
  }
}
