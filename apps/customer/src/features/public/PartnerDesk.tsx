import { Key, Pane, PaneRow, Skel, Stats, Workspace } from '@intafaced/ui/app';
import { supportMailto, type SupportContact } from '../more';
import { Facts, Steps } from './desk-parts';
import type { PartnerSettings } from './partner-settings';
import { pagesCopy } from './public-pages-copy';
import { publicDeskCopy } from './public-desk-copy';

export function PartnerDesk({ settings, contact }: { settings: PartnerSettings; contact: SupportContact }) {
  const copy = pagesCopy.useCopy();
  const d = publicDeskCopy.useCopy().t;
  const form = settings.formHref;
  const to = contact.email;
  const reading = settings.status === 'loading';
  const termsState = settings.terms
    ? d('partnerTermsPublished')
    : reading
      ? d('loading')
      : settings.status === 'unread'
        ? d('partnerTermsUnread')
        : d('partnerTermsUnset');
  const emailState =
    to ?? (contact.status === 'loading' ? d('loading') : contact.status === 'unread' ? d('partnerEmailUnread') : d('partnerEmailUnset'));
  return (
    <div className="lf-room" data-room="partner">
      <Workspace
        label={copy.t('partnerTitle')}
        sideLabel={copy.t('partnerMerchantTitle')}
        side={
          <>
            <Pane title={copy.t('partnerMerchantTitle')}>
              <p className="lf-quiet">{copy.t('partnerMerchantBody')}</p>
              <Key variant="line" href="/pay/merchant">
                {copy.t('partnerMerchantOpen')}
              </Key>
            </Pane>
            <Pane title={copy.t('partnerIncludeTitle')}>
              <Steps items={[copy.t('partnerInclude1'), copy.t('partnerInclude2'), copy.t('partnerInclude3')]} />
            </Pane>
          </>
        }
      >
        <Pane
          level={1}
          title={copy.t('partnerTitle')}
          sub={copy.t('partnerLead')}
          tools={
            reading ? undefined : form ? (
              <Key variant="lime" href={form} data-testid="partner-form-link">
                {copy.t('partnerOpenForm')}
              </Key>
            ) : to ? (
              <Key variant="lime" href={supportMailto(to, copy.t('partnerMailSubject'), copy.t('partnerMailBody'))}>
                {copy.t('partnerEmail')}
              </Key>
            ) : undefined
          }
        >
          <Stats
            label={copy.t('partnerTitle')}
            items={[
              { key: 'form', label: d('partnerForm'), value: reading ? d('loading') : form ? d('partnerFormOpen') : d('partnerFormNone') },
              { key: 'email', label: d('partnerEmail'), value: <bdi lang="zxx">{emailState}</bdi> },
              { key: 'terms', label: d('partnerTerms'), value: termsState },
              { key: 'rates', label: d('partnerRates'), value: d('partnerTermsUnset') },
            ]}
          />
        </Pane>
        <PaneRow cols="minmax(0, 1fr) minmax(0, 1fr)">
          <Pane title={copy.t('partnerFormTitle')}>
            <p className="lf-quiet">{copy.t(form ? 'partnerFormBody' : 'partnerNoFormBody')}</p>
            {reading || form ? null : to ? (
              <p className="lf-quiet">
                <bdi lang="zxx">{to}</bdi>
              </p>
            ) : contact.status === 'loading' ? null : contact.status === 'unread' ? (
              <p className="lf-quiet" role="status" data-testid="support-contact-unread">
                {copy.t('partnerEmailUnread')}
              </p>
            ) : (
              <p className="lf-quiet" role="status" data-testid="support-email-unset">
                {copy.t('partnerEmailNotSet')}
              </p>
            )}
          </Pane>
          <Pane title={d('partnerPublishedTitle')} flush>
            <Facts
              label={d('partnerPublishedTitle')}
              head={[d('colItem'), d('colNow')]}
              rows={[
                { key: 'tiers', name: d('rowTiers'), value: d('blankLine') },
                { key: 'rates', name: d('rowRates'), value: d('blankLine') },
                { key: 'prices', name: d('rowPrices'), value: d('blankLine') },
                { key: 'terms', name: d('partnerTerms'), value: termsState },
              ]}
            />
          </Pane>
        </PaneRow>
        <Pane title={copy.t('partnerTermsTitle')} fill>
          {settings.terms ? (
            <p className="lf-pre" data-testid="partner-terms">
              {settings.terms}
            </p>
          ) : reading ? (
            <Skel rows={3} label={d('loading')} />
          ) : settings.status === 'unread' ? (
            <p className="lf-quiet" role="status" data-testid="partner-terms-unread">
              {copy.t('partnerTermsUnread')}
            </p>
          ) : (
            <p className="lf-quiet" role="status" data-testid="partner-terms-unset">
              {copy.t('partnerTermsNotSet')}
            </p>
          )}
          <p className="lf-quiet">{copy.t('partnerBoundary')}</p>
        </Pane>
      </Workspace>
    </div>
  );
}
