import { useState } from 'react';
import { OPS_HOME_CONFIG } from '@intafaced/contracts/ops-public-procedures';
import { PLATFORM_KB_SPINE } from '@intafaced/contracts/support-platform-help';
import { useApi } from '../features/session/session';
import { useResource, type Resource } from '../shared/resource';
import { helpHref, helpVersion, type HelpArticle } from '../features/public/help-guards';
import { matchHelp } from '../features/public/help-match';
import { kbArticleText } from '../features/public/kb-text';
import { usePublishedAnswers } from '../features/public/published-help';
import { HIDDEN_FEATURE_ARTICLES } from '../features/more/support-desk';

export type HelpCap = number | null | 'loading' | 'failed';
const HELP_MIN_CHARS = 2;
const BUILT_IN: readonly HelpArticle[] = PLATFORM_KB_SPINE.filter(({ id }) => !HIDDEN_FEATURE_ARTICLES.has(id)).map(
  ({ id, titleKey, bodyKey }) => ({ id, titleKey, bodyKey }),
);

export interface HelpRow {
  id: string;
  title: string;
  lang: string;
  href: string;
}
export type HelpState =
  | { status: 'idle' }
  | { status: 'unset' }
  | { status: 'loading' }
  | { status: 'ready'; rows: HelpRow[] }
  | { status: 'failed' };

export function useHelpResultCap(open: boolean): HelpCap {
  const api = useApi();
  const { resource, reload } = useResource((signal) => api.call(OPS_HOME_CONFIG, undefined, { signal }), 'search-help-cap');
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open && resource.status === 'failed') reload();
  }
  if (resource.status === 'loading') return 'loading';
  return resource.status === 'ready' ? resource.data.searchResultCap : 'failed';
}

/**
 * The help articles for what is typed, found on the device: a key or a phrase typed here by mistake goes nowhere.
 * When the published list can't be read, the articles that ship with the app still answer, and finding none of them proves nothing.
 */
function searchHelp(query: string, cap: HelpCap, published: Resource<HelpArticle[]>): HelpState {
  if (query.trim().length < HELP_MIN_CHARS) return { status: 'idle' };
  if (cap === 'loading' || cap === 'failed') return { status: cap };
  if (cap === null || !Number.isInteger(cap) || cap < 1) return { status: 'unset' };
  if (published.status === 'loading') return { status: 'loading' };
  const articles = published.status === 'ready' ? published.data : BUILT_IN;
  const rows = matchHelp(articles, query, (article) => kbArticleText(article)).flatMap<HelpRow>((article) => {
    const { title, titleLanguage } = kbArticleText(article);
    return title ? [{ id: article.id, title, lang: titleLanguage ?? 'und', href: helpHref(article.id, helpVersion(article)) }] : [];
  });
  if (!rows.length && published.status === 'failed') return { status: 'failed' };
  return { status: 'ready', rows: rows.slice(0, cap) };
}

export const useHelpSearch = (query: string, cap: HelpCap): HelpState => searchHelp(query, cap, usePublishedAnswers().resource);
