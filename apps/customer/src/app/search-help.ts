import { useMemo, useState } from 'react';
import { OPS_HOME_CONFIG } from '@intafaced/contracts/ops-public-procedures';
import { PLATFORM_KB_SPINE } from '@intafaced/contracts/support-platform-help';
import type { ApiClient } from '../shared/api';
import { useApi } from '../features/session/session';
import { held, useResource, type Resource } from '../shared/resource';
import { usePreferences } from '../shared/preferences';
import { helpHref, helpVersion, type HelpArticle } from '../features/public/help-guards';
import { matchHelp } from '../features/public/help-match';
import { kbArticleText } from '../features/public/kb-text';
import { usePublishedAnswers } from '../features/public/published-help';
import { HIDDEN_FEATURE_ARTICLES } from '../features/more/support-desk';

export type HelpCap = number | null | 'loading' | 'failed';
const HELP_MIN_CHARS = 2;
const CAP_TTL_MS = 5 * 60_000;
const capByApi = new WeakMap<ApiClient, { at: number; data: { searchResultCap: number | null } }>();
const textCache = new WeakMap<HelpArticle, { lang: string; text: ReturnType<typeof kbArticleText> }>();

const BUILT_IN: readonly HelpArticle[] = PLATFORM_KB_SPINE.filter(({ id }) => !HIDDEN_FEATURE_ARTICLES.has(id)).map(
  ({ id, titleKey, bodyKey }) => ({ id, titleKey, bodyKey }),
);

function cachedArticleText(article: HelpArticle, lang: string): ReturnType<typeof kbArticleText> {
  const hit = textCache.get(article);
  if (hit && hit.lang === lang) return hit.text;
  const text = kbArticleText(article);
  textCache.set(article, { lang, text });
  return text;
}

export interface HelpRow {
  id: string;
  title: string;
  lang: string;
  href: string;
}
export type HelpState =
  { status: 'idle' } | { status: 'unset' } | { status: 'loading' } | { status: 'ready'; rows: HelpRow[] } | { status: 'failed' };

export function useHelpResultCap(open: boolean): HelpCap {
  const api = useApi();
  const { resource, reload } = useResource(
    async (signal) => {
      if (!open) return held<{ searchResultCap: number | null }>();
      const hit = capByApi.get(api);
      if (hit && Date.now() - hit.at < CAP_TTL_MS) return { ok: true, data: hit.data };
      const read = await api.call(OPS_HOME_CONFIG, undefined, { signal });
      if (read.ok) capByApi.set(api, { at: Date.now(), data: { searchResultCap: read.data.searchResultCap } });
      return read;
    },
    open ? 'search-help-cap' : 'search-help-cap:idle',
  );
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open && resource.status === 'failed') reload();
  }
  if (!open || resource.status === 'loading') return 'loading';
  return resource.status === 'ready' ? resource.data.searchResultCap : 'failed';
}

/**
 * The help articles for what is typed, found on the device: a key or a phrase typed here by mistake goes nowhere.
 * When the published list can't be read, the articles that ship with the app still answer, and finding none of them proves nothing.
 */
function searchHelp({
  query,
  cap,
  published,
  lang,
}: {
  query: string;
  cap: HelpCap;
  published: Resource<HelpArticle[]>;
  lang: string;
}): HelpState {
  if (query.trim().length < HELP_MIN_CHARS) return { status: 'idle' };
  if (cap === 'loading' || cap === 'failed') return { status: cap };
  if (cap === null || !Number.isInteger(cap) || cap < 1) return { status: 'unset' };
  if (published.status === 'loading') return { status: 'loading' };
  const articles = published.status === 'ready' ? published.data : BUILT_IN;
  const rows = matchHelp(articles, query, (article) => cachedArticleText(article, lang)).flatMap<HelpRow>((article) => {
    const { title, titleLanguage } = cachedArticleText(article, lang);
    return title ? [{ id: article.id, title, lang: titleLanguage ?? 'und', href: helpHref(article.id, helpVersion(article)) }] : [];
  });
  if (!rows.length && published.status === 'failed') return { status: 'failed' };
  return { status: 'ready', rows: rows.slice(0, cap) };
}

export function useHelpSearch(query: string, cap: HelpCap): HelpState {
  const { language } = usePreferences();
  const wantsHelp = query.trim().length >= HELP_MIN_CHARS && cap !== null && cap !== 'failed';
  const published = usePublishedAnswers(wantsHelp).resource;
  return useMemo(() => searchHelp({ query, cap, published, lang: language }), [query, cap, published, language]);
}
