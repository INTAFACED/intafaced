import type { ReactNode } from 'react';
import { Icon, Key, Pane, PaneRow, Stats, Workspace } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/leftover.css';
import { betaDropsLink } from '../../../../app/beta-links';
import { chromeCopy } from '../chrome/copy';
import { developersCopy } from '../settings/developers/copy';
import { DEVELOPER_PAGES } from '../settings/developers/pages';
import { businessDeskCopy } from './business-desk-copy';

const ONBOARDING_HREF = '/pay/onboarding';

type Row = { key: string; name: ReactNode; value: ReactNode; never?: string };

function Facts({ label, head, rows }: { label: string; head: readonly [string, string]; rows: readonly Row[] }) {
  return (
    <table className="app-table lf-facts" aria-label={label}>
      <thead>
        <tr>
          <th scope="col">{head[0]}</th>
          <th scope="col">{head[1]}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key}>
            <th scope="row">
              {row.name}
              {row.never ? (
                <span className="lf-never">
                  <Icon name="close" small />
                  {row.never}
                </span>
              ) : null}
            </th>
            <td>{row.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function SetUp() {
  const { t } = businessDeskCopy.useCopy();
  const steps = [
    ['business', t('stepBusiness'), t('stepBusinessAsks'), t('stepBusinessOpens')],
    ['verification', t('stepVerification'), t('stepVerificationAsks'), t('stepVerificationOpens')],
    ['payout', t('stepPayout'), t('stepPayoutAsks'), t('stepPayoutOpens')],
  ] as const;
  return (
    <Pane title={t('setupTitle')} count={t('setupCount')} flush>
      <table className="app-table lf-facts lf-steps" aria-label={t('setupTitle')}>
        <thead>
          <tr>
            <th scope="col">{t('colStep')}</th>
            <th scope="col">{t('colAsks')}</th>
            <th scope="col">{t('colAfter')}</th>
          </tr>
        </thead>
        <tbody>
          {steps.map(([id, name, asks, opens], index) => (
            <tr key={id} data-step={id}>
              <th scope="row">
                <span className="lf-step" aria-hidden="true">
                  {index + 1}
                </span>
                {name}
              </th>
              <td>{asks}</td>
              <td>{opens}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Pane>
  );
}

function DeveloperPages({ here }: { here: string }) {
  const { t } = businessDeskCopy.useCopy();
  const d = developersCopy.useCopy().t;
  const purpose = {
    'developer-keys': d('keysPurpose'),
    'developer-signing': d('signingPurpose'),
    'developer-webhooks': d('endpointsPurpose'),
    'developer-deliveries': d('deliveriesPurpose'),
    'developer-sandbox': d('sandboxPurpose'),
    'developer-docs': d('docsPurpose'),
  } as const;
  const current = here === 'developer-endpoint' ? 'developer-webhooks' : here;
  return (
    <Pane title={t('pagesTitle')} count={t('pagesCount', { count: DEVELOPER_PAGES.length })}>
      <ul className="lf-links">
        {DEVELOPER_PAGES.map(([id, href, label]) => {
          const words = (
            <>
              <span className="lf-links__name">{d(label)}</span>
              <span className="lf-links__sub">{purpose[id]}</span>
            </>
          );
          return (
            <li key={id}>
              {betaDropsLink(href) ? (
                <div className="lf-links__row" aria-current={id === current ? 'page' : undefined}>
                  {words}
                </div>
              ) : (
                <a href={href} aria-current={id === current ? 'page' : undefined}>
                  {words}
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </Pane>
  );
}

function DeveloperFacts() {
  const { t } = businessDeskCopy.useCopy();
  const d = developersCopy.useCopy().t;
  const c = chromeCopy.useCopy().t;
  return (
    <>
      <PaneRow cols="minmax(0, 1fr) minmax(0, 1fr)">
        <Pane title={t('canTitle')} flush>
          <Facts
            label={t('canTitle')}
            head={[t('colPermission'), t('colAllows')]}
            rows={[
              { key: 'read', name: <code lang="zxx">pay:read</code>, value: d('scope_pay_read') },
              { key: 'write', name: <code lang="zxx">pay:write</code>, value: d('scope_pay_write') },
              { key: 'refund', name: <code lang="zxx">pay:refund</code>, value: d('scope_pay_refund') },
              { key: 'payout', name: t('rowPayouts'), value: c('moneyStepPayout'), never: t('never') },
              { key: 'confirm', name: t('rowConfirm'), value: c('moneyStepKeys'), never: t('never') },
            ]}
          />
        </Pane>
        <Pane title={t('modesTitle')} flush>
          <Facts
            label={t('modesTitle')}
            head={[t('colTopic'), t('colFact')]}
            rows={[
              { key: 'test', name: t('rowTest'), value: t('rowTestValue') },
              { key: 'live', name: t('rowLive'), value: t('rowLiveValue') },
              { key: 'secret', name: t('rowSecret'), value: t('rowSecretValue') },
              { key: 'revoke', name: t('rowRevoke'), value: d('revokeEffect') },
              { key: 'who', name: t('rowWho'), value: d('createKeyOwnerOnly') },
            ]}
          />
        </Pane>
      </PaneRow>
      <PaneRow cols="minmax(0, 1fr) minmax(0, 1fr)">
        <Pane title={t('hooksTitle')} flush>
          <Facts
            label={t('hooksTitle')}
            head={[t('colTopic'), t('colFact')]}
            rows={[
              { key: 'address', name: t('rowAddress'), value: d('addEndpointBody') },
              { key: 'events', name: t('rowEvents'), value: d('eventTypesHint') },
              { key: 'check', name: t('rowCheck'), value: t('rowCheckValue') },
              { key: 'secret', name: t('rowHookSecret'), value: t('rowHookSecretValue') },
              { key: 'failed', name: t('rowFailed'), value: d('deliveriesPurpose') },
              { key: 'cap', name: t('rowCap'), value: t('rowCapValue') },
            ]}
          />
        </Pane>
        <Pane title={t('signTitle')} count={t('signCount')}>
          <ol className="lf-recipe">
            {(['recipeStep1', 'recipeStep2', 'recipeStep3', 'recipeStep4', 'recipeStep5'] as const).map((step) => (
              <li key={step}>{d(step)}</li>
            ))}
          </ol>
          <p className="lf-quiet">{d('recipeWindow')}</p>
        </Pane>
      </PaneRow>
    </>
  );
}

function BusinessFacts() {
  const { t } = businessDeskCopy.useCopy();
  const c = chromeCopy.useCopy().t;
  return (
    <Pane title={t('businessTitle')}>
      <ul className="lf-points">
        {(['noBusinessPointLinks', 'noBusinessPointPayments', 'noBusinessPointTeam'] as const).map((point) => (
          <li key={point}>
            <Icon name="check" small />
            {c(point)}
          </li>
        ))}
      </ul>
    </Pane>
  );
}

export function NoBusinessDesk({
  room,
  title,
  purpose,
  action,
  children,
}: {
  room: string;
  title: ReactNode;
  purpose?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = businessDeskCopy.useCopy();
  const c = chromeCopy.useCopy().t;
  const developer = room.startsWith('developer-');
  const canStart = !betaDropsLink(ONBOARDING_HREF);
  return (
    <div className="lf-room" data-room="business-start" data-testid="business-start">
      <Workspace
        label={typeof title === 'string' ? title : undefined}
        sideLabel={t('rail')}
        side={developer ? <DeveloperPages here={room} /> : undefined}
      >
        <Pane
          level={1}
          title={title}
          sub={purpose}
          tools={
            <div className="lf-keys">
              {action ? (
                <Key variant="line" disabled aria-describedby="business-start-why">
                  {action}
                </Key>
              ) : null}
              {canStart ? (
                <Key variant="lime" href={ONBOARDING_HREF}>
                  {t('startSetup')}
                </Key>
              ) : null}
            </div>
          }
        >
          <div className="lf-start">
            <h2 className="app-head">{c('noBusinessTitle')}</h2>
            <p className="lf-quiet" id="business-start-why">
              {t(canStart ? 'needsBusiness' : 'setupOff')}
            </p>
          </div>
          <Stats
            label={t('statAccount')}
            items={[
              { key: 'account', label: t('statAccount'), value: t('statAccountValue'), sub: t('statAccountSub') },
              { key: 'test', label: t('statTest'), value: t('statTestValue'), sub: t('statTestSub') },
              { key: 'live', label: t('statLive'), value: t('statLiveValue'), sub: t('statLiveSub') },
              { key: 'signed', label: t('statSigned'), value: t('statChoice'), sub: t('statSignedSub') },
              { key: 'addresses', label: t('statAddresses'), value: t('statChoice'), sub: t('statAddressesSub') },
            ]}
          />
        </Pane>
        {children ? <div className="lf-more">{children}</div> : null}
        {developer ? <DeveloperFacts /> : <BusinessFacts />}
        <SetUp />
      </Workspace>
    </div>
  );
}
