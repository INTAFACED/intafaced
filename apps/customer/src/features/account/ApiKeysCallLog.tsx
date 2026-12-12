import { useMemo } from 'react';
import type { ApiKeyCall, ApiKeyRecord } from '@intafaced/contracts/api-keys';
import { IDENTITY_DEVELOPER_KEYS_CALLS } from '@intafaced/contracts/identity-developer-keys-procedures';
import { Icon, Note, Panel, Row, Rows, Skel, StatusWord } from '@intafaced/ui/app';
import type { ApiClient, ApiResult } from '../../shared/api';
import { defineCopy } from '../../shared/i18n';
import { useResource } from '../../shared/resource';
import { useSession } from '../session';
import { Failure } from './kit-parts';
import { dateTimeFormatter } from '@intafaced/i18n/display';

const copy = defineCopy(
  'api-keys-call-log',
  {
    title: 'Call log',
    lead: 'The newest calls of your live keys, as the server answered them.',
    empty: 'No calls yet.',
    answered: 'Answered',
    refused: 'Refused {status}',
    loading: 'Reading the call log',
  },
  {
    es: {
      title: 'Registro de llamadas',
      lead: 'Las llamadas más recientes de tus claves activas, tal como las respondió el servidor.',
      empty: 'Aún no hay llamadas.',
      answered: 'Respondida',
      refused: 'Rechazada {status}',
      loading: 'Leyendo el registro de llamadas',
    },
    fr: {
      title: 'Journal des appels',
      lead: 'Les appels les plus récents de vos clés actives, tels que le serveur y a répondu.',
      empty: 'Aucun appel pour l’instant.',
      answered: 'Répondu',
      refused: 'Refusé {status}',
      loading: 'Lecture du journal des appels',
    },
  },
);

const SHOWN = 5;

type Logged = ApiKeyCall & { keyName: string };

async function readNewestCalls(api: ApiClient, keys: readonly ApiKeyRecord[], signal: AbortSignal): Promise<ApiResult<Logged[]>> {
  const answers = await Promise.all(
    keys.map((key) => api.call(IDENTITY_DEVELOPER_KEYS_CALLS, { keyId: key.id, limit: SHOWN }, { signal })),
  );
  const failed = answers.find((answer) => !answer.ok);
  if (failed && !failed.ok) return failed;
  const calls = answers.flatMap((answer, i) => (answer.ok ? answer.data.calls.map((call) => ({ ...call, keyName: keys[i]!.name })) : []));
  return { ok: true, data: calls.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, SHOWN) };
}

export function ApiKeysCallLog({ keys }: { keys: readonly ApiKeyRecord[] }) {
  const { t, requestedLocale } = copy.useCopy();
  const { api, userId } = useSession();
  const { resource, reload } = useResource(
    (signal) => readNewestCalls(api, keys, signal),
    `api-keys-calls:${userId}:${keys.map((key) => key.id).join(',')}`,
  );
  const when = useMemo(
    () => dateTimeFormatter({ timeStyle: 'medium', dateStyle: 'short', timeZone: 'UTC' }, requestedLocale),
    [requestedLocale],
  );
  return (
    <Panel title={t('title')} headingId="api-keys-calls" testId="api-keys__call-log">
      {resource.status === 'loading' && <Skel rows={3} label={t('loading')} />}
      {resource.status === 'failed' && <Failure result={resource.failure} retry={reload} />}
      {resource.status === 'ready' &&
        (resource.data.length === 0 ? (
          <Note name={t('empty')} sub={t('lead')} />
        ) : (
          <Rows label={t('lead')}>
            {resource.data.map((call) => (
              <li key={call.requestId}>
                <Row
                  lead={<Icon name="code" small />}
                  name={
                    <code lang="und">
                      {call.method} {call.path}
                    </code>
                  }
                  sub={
                    <>
                      <bdi lang="und">{call.keyName}</bdi> · <time dateTime={call.at}>{when.format(new Date(call.at))} UTC</time>
                    </>
                  }
                  trailing={
                    call.status < 400 ? (
                      <StatusWord tone="done">{t('answered')}</StatusWord>
                    ) : (
                      <StatusWord>{t('refused', { status: call.status })}</StatusWord>
                    )
                  }
                />
              </li>
            ))}
          </Rows>
        ))}
    </Panel>
  );
}
