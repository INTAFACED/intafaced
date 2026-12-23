import { useState } from 'react';
import { BIP39_ENGLISH } from '@intafaced/contracts/bip39-english';
import { OPS_HOME_CONFIG } from '@intafaced/contracts/ops-public-procedures';
import { isPersonalText } from '@intafaced/contracts/personal-text';
import { SUPPORT_SEARCH_KB } from '@intafaced/contracts/support-customer-procedures';
import { publishedCopy, publishedLanguageFor } from '../shared/copy';
import type { ApiClient } from '../shared/api';
import { useApi } from '../features/session/session';
import { held, useResource } from '../shared/resource';
import { useTimeout } from '../shared/outside';
import { helpHref } from '../features/public/help-guards';
import { HIDDEN_FEATURE_ARTICLES } from '../features/more/support-desk';
import type { KbArticle } from '../features/more/support-schemas';
import { isHiddenPath } from './feature-registry';

export type HelpCap = number | null | 'loading' | 'failed';
const HELP_MIN_CHARS = 2;
const HELP_DEBOUNCE_MS = 250;
const WAIT_FROM = 3;
const LISTED: ReadonlySet<string> = new Set(BIP39_ENGLISH);

export interface HelpRow {
  id: string;
  title: string;
  lang: string;
  href: string;
}
export type HelpState =
  | { status: 'idle' }
  | { status: 'waiting' }
  | { status: 'unset' }
  | { status: 'loading' }
  | { status: 'ready'; rows: HelpRow[] }
  | { status: 'failed' };

/** True while every word so far, three or more, is on the BIP-39 list. The last one may still be half typed. */
function staysOnList(text: string): boolean {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  const last = words.pop();
  if (last === undefined || words.length + 1 < WAIT_FROM) return false;
  return words.every((word) => LISTED.has(word)) && BIP39_ENGLISH.some((word) => word.startsWith(last));
}

function helpRows(articles: readonly KbArticle[], cap: number, depositsHidden: boolean): HelpRow[] {
  const rows: HelpRow[] = [];
  for (const article of articles) {
    if (rows.length >= cap) break;
    if (article.published === false || (depositsHidden && HIDDEN_FEATURE_ARTICLES.has(article.id))) continue;
    const title = publishedCopy(article.titleKey);
    if (!title) continue;
    rows.push({
      id: article.id,
      title,
      lang: publishedLanguageFor(article.titleKey) ?? 'und',
      href: helpHref(article.id, article.version),
    });
  }
  return rows;
}

async function searchHelp(
  api: Pick<ApiClient, 'call'>,
  query: string,
  cap: number | null,
  signal: AbortSignal,
  depositsHidden = isHiddenPath('/uc/recharge'),
): Promise<HelpState> {
  const q = query.trim();
  if (q.length < HELP_MIN_CHARS || isPersonalText(q)) return { status: 'idle' };
  if (cap === null || !Number.isInteger(cap) || cap < 1) return { status: 'unset' };
  const answer = await api.call(SUPPORT_SEARCH_KB, { q, limit: cap }, { signal });
  return answer.ok ? { status: 'ready', rows: helpRows(answer.data, cap, depositsHidden) } : { status: 'failed' };
}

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

export function useHelpSearch(query: string, enabled: boolean, cap: HelpCap): HelpState {
  const api = useApi();
  const q = isPersonalText(query) ? '' : query.trim();
  const waits = staysOnList(q);
  const asking = enabled && !waits && q.length >= HELP_MIN_CHARS && typeof cap === 'number' ? { q, cap } : null;
  const wanted = asking ? `${asking.cap}:${asking.q}` : null;
  const [settled, setSettled] = useState<string | null>(null);
  if (wanted === null && settled !== null) setSettled(null);
  useTimeout(() => setSettled(wanted), wanted !== null && wanted !== settled ? HELP_DEBOUNCE_MS : null, wanted);
  const ready = asking !== null && settled === wanted;
  const { resource } = useResource<HelpState>(
    (signal) => (ready ? searchHelp(api, asking.q, asking.cap, signal).then((data) => ({ ok: true as const, data })) : held<HelpState>()),
    ready ? `search-help:${settled}` : 'search-help:waiting',
  );
  if (!enabled || q.length < HELP_MIN_CHARS) return { status: 'idle' };
  if (waits) return { status: 'waiting' };
  if (cap === 'loading') return { status: 'loading' };
  if (cap === 'failed') return { status: 'failed' };
  if (cap === null) return { status: 'unset' };
  if (!ready || resource.status === 'loading') return { status: 'loading' };
  return resource.status === 'ready' ? resource.data : { status: 'failed' };
}
