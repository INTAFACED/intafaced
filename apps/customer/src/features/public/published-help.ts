import { SUPPORT_KB_POPULAR } from '@intafaced/contracts/support-customer-procedures';
import { parsesAs } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { HIDDEN_FEATURE_ARTICLES } from '../more/support-desk';
import { useSession } from '../session/session';
import { helpWindow, type HelpArticle } from './help-guards';

const ANSWERS_MAX = 500;

/** Every help article there is for this person, read whole, so that a search over it never has to send what was typed. */
export function usePublishedAnswers() {
  const { api, userId } = useSession();
  return useResource<HelpArticle[]>(
    async (signal) => {
      const read = await api.call(SUPPORT_KB_POPULAR, { limit: ANSWERS_MAX }, { signal, accept: parsesAs(helpWindow(ANSWERS_MAX)) });
      return read.ok ? { ok: true, data: read.data.filter((article) => !HIDDEN_FEATURE_ARTICLES.has(article.id)) } : read;
    },
    `help-answers:${userId ?? 'public'}`,
  );
}
