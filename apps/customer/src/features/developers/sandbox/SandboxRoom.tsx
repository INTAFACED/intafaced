import type { ReactNode } from 'react';
import type { SandboxDetail } from '@intafaced/contracts/developer-sandboxes';
import { SettingsTemplate, type RoomState } from '@intafaced/ui/lit/templates';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { sandboxCopy } from './sandbox-copy';
import { readSandbox } from './sandbox-api';
import { Failure } from './kit-parts';
import { BaseUrl, type T } from './sandbox-parts';
import { DocTable } from '../DocTable';

const keyState = (key: SandboxDetail['keys'][number], now = Date.now()) =>
  key.revoked ? 'stateRevoked' : key.expiresAt !== null && Date.parse(key.expiresAt) <= now ? 'stateExpired' : 'stateActive';

function Grid({ headers, children, label }: { headers: readonly string[]; children: ReactNode; label: string }) {
  return (
    <div tabIndex={0} role="region" aria-label={label}>
      <DocTable>
        <thead>
          <tr>
            {headers.map((head, index) => (
              <th key={index} scope="col">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </DocTable>
    </div>
  );
}

function SandboxShell({
  title,
  description,
  state,
  sections,
  roomAction,
}: {
  title: string;
  description?: string;
  state: RoomState;
  sections?: ReactNode;
  roomAction?: ReactNode;
}) {
  const { t } = sandboxCopy.useCopy();
  return (
    <SettingsTemplate
      title={title}
      description={description}
      state={state}
      roomAction={roomAction}
      index={
        <nav aria-label={t('sectionsLabel')}>
          <ul>
            <li>
              <a className="lt-link" href="/developers/sandbox">
                ← {t('back')}
              </a>
            </li>
          </ul>
        </nav>
      }
      sections={sections ?? null}
      explain={<p>{t('explain')}</p>}
    />
  );
}

function SandboxSections({ detail, t }: { detail: SandboxDetail; t: T }) {
  return (
    <div data-testid="developers-sandbox-detail">
      <BaseUrl baseUrl={detail.baseUrl} t={t} />
      <section aria-labelledby="sandbox-keys">
        <h2 id="sandbox-keys">{t('keysHeading')}</h2>
        {detail.keys.length === 0 ? (
          <p>{t('noKeys')}</p>
        ) : (
          <Grid label={t('keysHeading')} headers={[t('colKey'), t('colPrefix'), t('colScopes'), t('colState')]}>
            {detail.keys.map((key) => (
              <tr key={key.id} data-key-id={key.id} data-mode={key.mode}>
                <td>
                  <bdi lang="und">{key.name}</bdi>
                </td>
                <td>
                  <code lang="und">{key.prefix}</code>
                </td>
                <td>
                  <code lang="und">{key.scopes.join(' ')}</code>
                </td>
                <td>{t(keyState(key))}</td>
              </tr>
            ))}
          </Grid>
        )}
      </section>
    </div>
  );
}

export function useSandbox(id: string) {
  const { api, userId } = useSession();
  return useResource(
    (signal) => (userId ? readSandbox(api, id, signal) : Promise.resolve({ ok: true as const, data: null })),
    `developer-sandbox:${userId ?? 'out'}:${id}`,
  );
}

export function SandboxNotFound() {
  const { t } = sandboxCopy.useCopy();
  return (
    <SandboxShell
      title={t('notFoundTitle')}
      state={{
        kind: 'empty',
        title: t('notFoundTitle'),
        body: t('notFoundBody'),
        action: { label: t('back'), href: '/developers/sandbox' },
      }}
    />
  );
}

export function SandboxPage({ id }: { id: string }) {
  const { t } = sandboxCopy.useCopy();
  const { userId } = useSession();
  const { resource, reload } = useSandbox(id);
  if (!userId) {
    const back = `/developers/sandbox/${id}`;
    return (
      <SandboxShell
        title={t('title')}
        description={t('lead')}
        state={{
          kind: 'empty',
          title: t('signedOutTitle'),
          body: t('signedOutBody'),
          action: { label: t('signIn'), href: `/login?redirect=${encodeURIComponent(back)}` },
        }}
      />
    );
  }
  if (resource.status === 'failed') {
    if (resource.failure.code === 'identity.sandbox_not_found') return <SandboxNotFound />;
    return <SandboxShell title={t('title')} state={{ kind: 'ready' }} sections={<Failure result={resource.failure} retry={reload} />} />;
  }
  const detail = resource.status === 'ready' ? resource.data : null;
  if (!detail) return <SandboxShell title={t('title')} state={{ kind: 'loading' }} />;
  return (
    <SandboxShell
      title={detail.sandbox.name}
      state={{ kind: 'ready' }}
      roomAction={
        <a className="lt-button lt-button-primary" href={`/developers/sandbox/${detail.sandbox.id}/keys/new`}>
          {t('newKey')}
        </a>
      }
      sections={<SandboxSections detail={detail} t={t} />}
    />
  );
}
