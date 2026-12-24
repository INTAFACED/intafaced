import { SUPPORT_KB_POPULAR } from '@intafaced/contracts/support-customer-procedures';
import { parsesAs, type ApiClient } from '../../shared/api';
import { held, useResource } from '../../shared/resource';
import { HIDDEN_FEATURE_ARTICLES } from '../more/support-desk';
import { useSession } from '../session/session';
import { helpWindow, type HelpArticle } from './help-guards';

const ANSWERS_MAX = 500;
const HELP_TTL_MS = 5 * 60_000;
const cacheByApi = new WeakMap<ApiClient, Map<string, { at: number; data: HelpArticle[] }>>();

/** Every help article there is for this person, read whole, so that a search over it never has to send what was typed. */
export function usePublishedAnswers(enabled = true) {
  const { api, userId } = useSession();
  const scope = userId ?? 'public';
  return useResource<HelpArticle[]>(
    async (signal) => {
      if (!enabled) return held<HelpArticle[]>();
      const cached = cacheByApi.get(api)?.get(scope);
      if (cached && Date.now() - cached.at < HELP_TTL_MS) return { ok: true, data: cached.data };
      const read = await api.call(SUPPORT_KB_POPULAR, { limit: ANSWERS_MAX }, { signal, accept: parsesAs(helpWindow(ANSWERS_MAX)) });
      if (!read.ok) return read;
      const data = read.data.filter((article) => !HIDDEN_FEATURE_ARTICLES.has(article.id));
      let map = cacheByApi.get(api);
      if (!map) {
        map = new Map();
        cacheByApi.set(api, map);
      }
      map.set(scope, { at: Date.now(), data });
      return { ok: true, data };
    },
    enabled ? `help-answers:${scope}` : 'help-answers:idle',
  );
}
