import { authoredRefusal, type ApiClient, type ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import {
  ACADEMY_CERT_DEFINITIONS,
  ACADEMY_CERT_PROGRESS,
  ACADEMY_CURRICULUM,
  type AcademyCertProgress,
} from '@intafaced/contracts/academy-learner-procedures';
import { useApi, useSession } from '../session';
import { buildTracking, type CompletionRow, type Tracking, type LessonSummary } from './academy-lms';
import { ACADEMY_MY_COMPLETIONS } from '@intafaced/contracts/academy-my-completions-procedures';
import { ACADEMY_MY_CERTS } from '@intafaced/contracts/academy-my-certs-procedures';

const COMPLETION_PAGE = 200;
const COMPLETION_MAX_PAGES = 5;
async function readCompletions(api: ApiClient, signal?: AbortSignal): Promise<ApiResult<CompletionRow[]>> {
  const rows: CompletionRow[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < COMPLETION_MAX_PAGES; page++) {
    const result = await api.call(
      ACADEMY_MY_COMPLETIONS,
      { limit: COMPLETION_PAGE, ...(cursor ? { cursor } : {}) },
      {
        signal,
      },
    );
    if (!result.ok) return result;
    rows.push(...result.data.items);
    if (!result.data.nextCursor) return { ok: true, data: rows };
    cursor = result.data.nextCursor;
  }
  return authoredRefusal('invalid_response', { key: 'unverifiedRead' });
}

export function useAcademyTracking() {
  const api = useApi();
  const { userId } = useSession();
  return useResource<{ lessons: LessonSummary[]; tracking: Tracking }>(
    async (signal): Promise<ApiResult<{ lessons: LessonSummary[]; tracking: Tracking }>> => {
      const lessons = await api.call(ACADEMY_CURRICULUM, { limit: 200 }, { signal, accept: (rows) => rows.length <= 200 });
      if (!lessons.ok) return lessons;
      const definitions = await api.call(ACADEMY_CERT_DEFINITIONS, undefined, { signal });
      if (!definitions.ok) return definitions;
      const rows = await Promise.all(
        definitions.data.map((definition) => api.call(ACADEMY_CERT_PROGRESS, { certId: definition.id }, { signal })),
      );
      const progress: AcademyCertProgress[] = [];
      for (const [index, row] of rows.entries()) {
        if (!row.ok) return row;
        if (row.data.userId !== userId || row.data.certId !== definitions.data[index]!.id)
          return authoredRefusal('invalid_response', { key: 'loadFailed' });
        progress.push(row.data);
      }
      const grants = await api.call(ACADEMY_MY_CERTS, { limit: 200 }, { signal });
      if (!grants.ok) return grants;
      if (grants.data.some((grant) => grant.userId !== userId)) return authoredRefusal('invalid_response', { key: 'loadFailed' });
      const completions = await readCompletions(api, signal);
      if (!completions.ok) return completions;
      return {
        ok: true,
        data: { lessons: lessons.data, tracking: buildTracking(definitions.data, progress, grants.data, completions.data) },
      };
    },
    `academy-tracking:${userId}`,
  );
}
