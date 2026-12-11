import type { ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { BLOCKER_REFUSAL } from '@intafaced/contracts/protocol-blockers';
import type { useResource } from '../../../shared/resource';
import { ServiceOffNotice } from '../../../shared/service-off';
import { blockersFor, isServiceNotConnected, type Blocker, type ProtocolAction, type ProtocolSnapshot, type Source } from '../blockers';
import type { protocolCopy } from '../copy';
import { NO_ANSWER_CODE, useNoAnswerWindow } from '../no-answer';
import { DataTable, EmptyState, Failure, Loading, Panel } from './parts';

type Translate = ReturnType<typeof protocolCopy.forLocale>['t'];
type Resource<T> = ReturnType<typeof useResource<T>>;

export function toSource<T>(value: Resource<T>): Source<T> {
  const { resource } = value;
  return resource.status === 'loading'
    ? { status: 'loading' }
    : resource.status === 'ready'
      ? { status: 'ok', data: resource.data }
      : { status: 'down', reason: resource.failure.reason, message: resource.failure.message, code: resource.failure.code };
}

export function NoAnswerNote({ service, closed, reload, t }: { service: string; closed: boolean; reload: () => void; t: Translate }) {
  return closed ? (
    <div data-testid="failure" className="lt-refusal" role="status">
      <h3 className="lt-refusal-title">{t('serviceNotRunning', { service })}</h3>
      <p className="lt-refusal-body">{t('serviceNotRunningBody')}</p>
    </div>
  ) : (
    <div data-testid="failure" className="lt-refusal" role="status">
      <h3 className="lt-refusal-title">{t('serviceNoAnswer', { service })}</h3>
      <p className="lt-refusal-body">{t('serviceNoAnswerBody')}</p>
      <Button tone="secondary" onClick={reload}>
        {t('tryAgain')}
      </Button>
    </div>
  );
}

export function Answer<T>({
  value,
  source,
  t,
  children,
  shell,
  service,
}: {
  value: Resource<T>;
  source: string;
  service?: string;
  t: Translate;
  children: (data: T) => ReactNode;
  shell?: { label: string; headers: readonly ReactNode[] };
}) {
  const { resource, reload } = value;
  const windowClosed = useNoAnswerWindow(value);
  if (resource.status === 'loading') return <Loading label={t('checking', { source })} />;
  if (resource.status === 'failed') {
    const notConnected = isServiceNotConnected(resource.failure.code);
    const words = t('serviceNotConnected', { service: service ?? t('svc_protocol') });
    const noAnswer = !notConnected && resource.failure.code === NO_ANSWER_CODE;
    const reason = notConnected ? (
      <div data-testid="failure" className="lt-refusal" role="status">
        <p className="lt-refusal-body">{words}</p>
      </div>
    ) : noAnswer ? (
      <NoAnswerNote service={service ?? t('svc_protocol')} closed={windowClosed} reload={reload} t={t} />
    ) : (
      <Failure result={resource.failure} retry={reload} />
    );
    if (shell)
      return (
        <div data-source={source}>
          <DataTable label={shell.label} headers={shell.headers}>
            <tr>
              <td colSpan={shell.headers.length}>{notConnected ? <EmptyState title={words} /> : reason}</td>
            </tr>
          </DataTable>
        </div>
      );
    return (
      <div data-source={source}>
        <p className="lt-hint">{t('unreachableTitle', { source })}</p>
        {reason}
      </div>
    );
  }
  return <>{children(resource.data)}</>;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const flag = (t: Translate, value: boolean) => (value ? t('yes') : t('no'));
export const orNone = (t: Translate, value: string | number | null | undefined) =>
  value === null || value === undefined ? t('notReturned') : String(value);

export function Actions({ actions, snapshot, t }: { actions: readonly ProtocolAction[]; snapshot: ProtocolSnapshot; t: Translate }) {
  if (actions.length === 0) return null;
  return (
    <Panel title={t('actionsTitle')}>
      <p className="lt-hint">{t('actionsNote')}</p>
      <ul className="lt-actions">
        {actions.map((action) => {
          const found = blockersFor(action, snapshot);
          const first = found[0] as Blocker;
          const listed = [...new Map(found.map((entry) => [capital(t(entry.key, entry.params)), entry.code] as const)).entries()];
          const reason = t(first.key, first.params);
          const standalone = capital(reason);
          const refusal = BLOCKER_REFUSAL[first.code];
          return (
            <li key={action} data-action={action}>
              <Button tone="secondary" disabled aria-disabled="true" title={standalone}>
                {t(`act_${action}`)}
              </Button>
              {refusal ? (
                <ServiceOffNotice code={refusal} action={t(`act_${action}`)} className="lt-hint" role="note" />
              ) : (
                <div className="lt-hint" role="note">
                  <EmptyState title={t('blockedBy', { reason })} />
                </div>
              )}
              {listed.length > 1 && (
                <details>
                  <summary>{t('allBlockers')}</summary>
                  <ol>
                    {listed.map(([sentence, code]) => (
                      <li key={sentence} data-blocker={code}>
                        {sentence}
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

export function Rows({ rows }: { rows: ReadonlyArray<readonly [string, ReactNode]>; t?: Translate }) {
  return (
    <dl className="lt-kv">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd className="lt-mono">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
