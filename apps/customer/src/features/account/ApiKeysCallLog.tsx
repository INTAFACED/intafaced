import { useMemo, useState } from 'react';
import type { ApiKeyCall, ApiKeyRecord } from '@intafaced/contracts/api-keys';
import { IDENTITY_DEVELOPER_KEYS_CALLS } from '@intafaced/contracts/identity-developer-keys-procedures';
import { Icon, Key, Note, Panel, Row, Rows, Skel, StatusWord } from '@intafaced/ui/app';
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
    done: 'Done',
    overLimit: 'Over limit',
    refused: 'Refused {status}',
    all: 'All calls',
    loading: 'Reading the call log',
  },
  {
    es: {
      title: 'Registro de llamadas',
      lead: 'Las llamadas más recientes de tus claves activas, tal como las respondió el servidor.',
      empty: 'Aún no hay llamadas.',
      done: 'Hecha',
      overLimit: 'Sobre el límite',
      refused: 'Rechazada {status}',
      all: 'Todas las llamadas',
      loading: 'Leyendo el registro de llamadas',
    },
    fr: {
      title: 'Journal des appels',
      lead: 'Les appels les plus récents de vos clés actives, tels que le serveur y a répondu.',
      empty: 'Aucun appel pour l’instant.',
      done: 'Fait',
      overLimit: 'Au-delà de la limite',
      refused: 'Refusé {status}',
      all: 'Tous les appels',
      loading: 'Lecture du journal des appels',
    },
  },
);

const SHOWN = 5;
const ALL = 100;

type Logged = ApiKeyCall & { keyName: string };

async function readNewestCalls(
  api: ApiClient,
  keys: readonly ApiKeyRecord[],
  limit: number,
  signal: AbortSignal,
): Promise<ApiResult<Logged[]>> {
  const answers = await Promise.all(keys.map((key) => api.call(IDENTITY_DEVELOPER_KEYS_CALLS, { keyId: key.id, limit }, { signal })));
  const failed = answers.find((answer) => !answer.ok);
  if (failed && !failed.ok) return failed;
  const calls = answers.flatMap((answer, i) => (answer.ok ? answer.data.calls.map((call) => ({ ...call, keyName: keys[i]!.name })) : []));
  return { ok: true, data: calls.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, limit === SHOWN ? SHOWN : undefined) };
}

export function ApiKeysCallLog({ keys }: { keys: readonly ApiKeyRecord[] }) {
  const { t, requestedLocale } = copy.useCopy();
  const { api, userId } = useSession();
  const [all, setAll] = useState(false);
  const limit = all ? ALL : SHOWN;
  const { resource, reload } = useResource(
    (signal) => readNewestCalls(api, keys, limit, signal),
    `api-keys-calls:${userId}:${limit}:${keys.map((key) => key.id).join(',')}`,
  );
  const when = useMemo(
    () => dateTimeFormatter({ timeStyle: 'medium', dateStyle: 'medium', timeZone: 'UTC' }, requestedLocale),
    [requestedLocale],
  );
  return (
    <Panel
      title={t('title')}
      headingId="api-keys-calls"
      testId="api-keys__call-log"
      action={
        all || keys.length === 0 ? undefined : (
          <Key variant="quiet" onClick={() => setAll(true)}>
            {t('all')}
          </Key>
        )
      }
    >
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
                      <StatusWord tone="done">{t('done')}</StatusWord>
                    ) : call.status === 429 ? (
                      <StatusWord>{t('overLimit')}</StatusWord>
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
