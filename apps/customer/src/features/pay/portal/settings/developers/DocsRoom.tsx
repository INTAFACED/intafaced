// volt-room: /pay/developer/docs
// volt-room: portal:developer-docs
import { ReadingTemplate, Tabs, type RoomState } from '@intafaced/ui/lit/templates';
import { useMerchantAccess } from '../../access/MerchantAccess';
import { portalCopy } from '../../copy';
import { refusalText, refusalTitle } from '../../refusal';
import type { SettingsBApi } from '../b-client';
import { developersCopy as c } from './copy';
import { DEVELOPER_PAGES } from './pages';
import { Docs } from './Docs';

const HERE = '/pay/developer/docs';

export function DocsRoom({ api }: { api?: Pick<SettingsBApi, 'webhookCatalogue' | 'webhookGuide'> }) {
  const { t } = c.useCopy();
  const { t: p } = portalCopy.useCopy();
  const { access } = useMerchantAccess();
  const state: RoomState =
    access.status === 'loading'
      ? { kind: 'loading' }
      : access.status === 'failed'
        ? {
            kind: 'refused',
            refusal: {
              variant: access.failure.reason === 'unreachable' ? 'unreachable' : 'refused',
              title: refusalTitle(access.failure),
              body: refusalText(access.failure),
              reference: access.failure.requestId,
              action: access.failure.reason === 'forbidden' ? undefined : { label: p('tryAgain'), href: HERE },
            },
          }
        : access.status === 'none'
          ? {
              kind: 'empty',
              title: p('noMerchantTitle'),
              body: p('noMerchantBody'),
              action: { label: p('startSetup'), href: '/pay/onboarding' },
            }
          : { kind: 'ready' };
  return (
    <div data-room="developer-docs">
      <ReadingTemplate
        title={t('docsTitle')}
        description={t('docsPurpose')}
        state={state}
        toc={<Tabs label={t('navLabel')} current={HERE} items={DEVELOPER_PAGES.map(([, href, key]) => ({ label: t(key), href }))} />}
        body={state.kind === 'ready' ? <Docs api={api} /> : null}
      />
    </div>
  );
}
