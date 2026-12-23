import { Pane } from '@intafaced/ui/app';
import { betaHidden } from '../../../app/feature-registry';
import { num } from '../../../data';
import { useResource, type Resource } from '../../../shared/resource';
import { AppState } from '../p2p-app/parts';
import type { PersonalPayApi } from '../pay-api';
import { eligibilityReason } from '../personal/Eligibility';
import { eligibilityCopy } from '../personal/p2p-eligibility-copy';
import { boardCopy } from './board-copy';

const SAFE = ['safeRole', 'safeOutside', 'safeProhibited', 'safeFakeReceipt', 'safePhishing', 'safeMiddle', 'safePressure'] as const;

type Checks = Extract<Awaited<ReturnType<PersonalPayApi['eligibility']>>, { ok: true }>['data'];

export function CheckRows({ checks, retry }: { checks: Resource<Checks>; retry: () => void }) {
  const { t } = eligibilityCopy.useCopy();
  return (
    <AppState resource={checks} retry={retry}>
      {(read) => (
        <table className="ag-table ag-table--wrap" aria-label={t('title')}>
          <tbody>
            {read.checks.map((one) => {
              const href = one.id !== 'verification' && one.state === 'not_met' && one.fix && !betaHidden(one.fix) ? one.fix : undefined;
              const name = t(`check_${one.id}` as const);
              return (
                <tr key={one.id} data-plain data-check={one.id} data-state={one.state}>
                  <th scope="row">{href ? <a href={href}>{name}</a> : name}</th>
                  <td>{eligibilityReason(t, one)}</td>
                  <td data-num>{t(`state_${one.state}` as const)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </AppState>
  );
}

export function ChecksPane({ checks, retry }: { checks: Resource<Checks>; retry: () => void }) {
  const { t } = eligibilityCopy.useCopy();
  return (
    <Pane flush title={t('title')} sub={t('intro')}>
      <CheckRows checks={checks} retry={retry} />
    </Pane>
  );
}

export function SafePane() {
  const { t } = eligibilityCopy.useCopy();
  return (
    <Pane title={t('safeTitle')} testId="p2p-desk-safe">
      <ul className="pp-safe">
        {SAFE.map((key) => (
          <li key={key}>{t(key)}</li>
        ))}
      </ul>
    </Pane>
  );
}

export function CurrenciesPane({ pay }: { pay: PersonalPayApi }) {
  const { t } = boardCopy.useCopy();
  const { resource } = useResource((signal) => pay.fiat(signal), 'pay:fiat');
  if (resource.status !== 'ready' || resource.data.length === 0) return null;
  return (
    <Pane title={t('currencies')} count={num.count(resource.data.length)} testId="p2p-currencies">
      <ul className="pp-currencies" aria-label={t('currencies')}>
        {resource.data.map(({ code, name }) => (
          <li key={code}>
            <b>{code}</b>
            <span>{name}</span>
          </li>
        ))}
      </ul>
    </Pane>
  );
}
