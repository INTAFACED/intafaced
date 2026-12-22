import { Fail, Icon, Key, Note, Pane, Skel, Stats, Workspace } from '@intafaced/ui/app';
import { SECURITY_PROTECTIONS } from '@intafaced/contracts/notify-security-page-procedures';
import { refusalCopy } from '../../../data';
import type { Loadable } from '../../../data/types';
import { LinkList, Steps } from '../desk-parts';
import { publicDeskCopy } from '../public-desk-copy';
import { SECURITY_PAGE_OFF, type SecurityPage } from './security-data';
import { securityCopy } from './security-copy';

const whenUtc = (instant: string) => `${instant.slice(0, 16).replace('T', ' ')} UTC`;
const DAY = 24 * 60 * 60;

export function SecurityDesk({ load }: { load: Loadable<SecurityPage> }) {
  const { t } = securityCopy.useCopy();
  const d = publicDeskCopy.useCopy().t;
  const protections = load.status === 'ready' ? load.data.protections : [];
  const off = load.status === 'refused' && load.code === SECURITY_PAGE_OFF;
  const ready = load.status === 'ready' && protections.length > 0;
  const times = protections.map((p) => p.checkedAt).sort();
  const every = (id: string) => {
    const seconds = SECURITY_PROTECTIONS.find((p) => p.id === id)?.maxAgeSeconds;
    if (seconds === undefined) return null;
    return seconds >= DAY ? d('days', { count: seconds / DAY }) : d('hours', { count: seconds / 3600 });
  };
  const moneyOut = protections.some((p) => p.id === 'pq-account-withdrawal');
  const words = load.status === 'refused' && !off ? refusalCopy(load.code) : null;
  return (
    <div className="lf-room" data-room="security" data-published={off ? 'false' : 'true'}>
      <Workspace
        label={t('title')}
        sideLabel={d('howTitle')}
        side={
          off ? undefined : (
            <>
              <Pane title={d('howTitle')}>
                <Steps items={[d('how1'), d('how2'), d('how3')]} />
              </Pane>
              <Pane title={d('yoursTitle')}>
                <LinkList
                  links={[
                    { href: '/uc/safe', name: d('linkSafe'), sub: d('linkSafeSub') },
                    { href: '/help/official-channels', name: d('linkChannels'), sub: d('linkChannelsSub') },
                    { href: '/status', name: d('linkStatus'), sub: d('linkStatusSub') },
                  ]}
                />
              </Pane>
            </>
          )
        }
      >
        <Pane level={1} title={t('title')} sub={off ? undefined : d('secLead')}>
          {ready ? (
            <Stats
              label={t('title')}
              items={[
                {
                  key: 'listed',
                  label: d('secListed'),
                  value: d('secListedValue', { listed: String(protections.length), total: String(SECURITY_PROTECTIONS.length) }),
                },
                { key: 'newest', label: d('secNewest'), value: whenUtc(times.at(-1)!) },
                { key: 'oldest', label: d('secOldest'), value: whenUtc(times[0]!) },
                { key: 'out', label: d('secMoneyOut'), value: moneyOut ? t('testnetUntilAudited') : d('secMoneyOutNone') },
              ]}
            />
          ) : null}
        </Pane>
        {load.status === 'loading' ? (
          <Pane fill>
            <Skel rows={5} label={d('loading')} />
          </Pane>
        ) : off ? (
          <Pane>
            <Note name={t('offTitle')} sub={t('offBody')} />
          </Pane>
        ) : words ? (
          <Pane>
            <Fail name={words.title} sub={words.body} />
          </Pane>
        ) : load.status !== 'ready' ? (
          <Pane>
            <Fail
              name={t('unreachableTitle')}
              sub={t('unreachableBody')}
              action={
                <Key variant="line" href="/security">
                  {t('retry')}
                </Key>
              }
            />
          </Pane>
        ) : protections.length === 0 ? (
          <Pane>
            <Note name={t('noneTitle')} sub={t('noneBody')} />
          </Pane>
        ) : (
          <Pane title={t('protectionsTitle')} count={String(protections.length)} flush fill testId="security-protections">
            <table className="app-table lf-facts lf-wide" aria-label={t('protectionsTitle')}>
              <thead>
                <tr>
                  <th scope="col">{d('colProtection')}</th>
                  <th scope="col">{d('colCovers')}</th>
                  <th scope="col">{d('colEvery')}</th>
                  <th scope="col">{d('colChecked')}</th>
                  <th scope="col">{d('colState')}</th>
                </tr>
              </thead>
              <tbody>
                {protections.map((p) => (
                  <tr key={p.id} data-protection={p.id}>
                    <th scope="row">
                      {t(p.id)}
                      {p.id === 'pq-account-withdrawal' ? <span className="lf-sub">{t('testnetUntilAudited')}</span> : null}
                    </th>
                    <td>{d(`area_${p.id}`)}</td>
                    <td>{every(p.id)}</td>
                    <td>
                      <time dateTime={p.checkedAt}>{whenUtc(p.checkedAt)}</time>
                    </td>
                    <td>
                      <span className="lf-state">
                        <Icon name="check" small />
                        {d('statePassing')}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Pane>
        )}
      </Workspace>
    </div>
  );
}
