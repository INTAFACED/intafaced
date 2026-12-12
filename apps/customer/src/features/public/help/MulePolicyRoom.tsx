import { useId, type Ref } from 'react';
import { EmptyState } from '@intafaced/ui/lit';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { defineCopy } from '../../../shared/i18n';
import { FailureNote, Waiting } from '../../more';
import { betaDropsLink } from '../../../app/beta-links';
import { SUPPORT_SAFETY_MULE_POLICY } from '@intafaced/contracts/support-safety-procedures';

const SCAM_REPORT = '/bank/safety/scam';

const copy = defineCopy('public.mule-policy', {
  title: 'Money mule policy',
  intro: 'A money mule is someone who receives money and passes it on for someone else. This page holds our policy on it.',
  unpublished: 'The owner has not published the money mule policy.',
  reportTitle: 'Report a suspected mule account',
  reportBody: 'Tell us through a support request.',
  reportScamBody: 'If you sent money because of a scam, report the scam with the transfer it went out on.',
  reportScam: 'Report a scam',
  contactSupport: 'Contact support',
  loading: 'Loading the money mule policy',
});

export function MulePolicyPart({ headingRef }: { headingRef?: Ref<HTMLHeadingElement> }) {
  const scamReport = !betaDropsLink(SCAM_REPORT);
  const { t, languageFor } = copy.useCopy();
  const { api } = useSession();
  const heading = useId();
  const { resource, reload } = useResource((signal) => api.call(SUPPORT_SAFETY_MULE_POLICY, undefined, { signal }), 'mule-policy');
  return (
    <section id="mule-policy" className="lt-stack" aria-labelledby={heading} data-testid="mule-policy" lang={languageFor('title')}>
      <h2 id={heading} ref={headingRef} tabIndex={-1}>
        {t('title')}
      </h2>
      <p className="lt-hint">{t('intro')}</p>
      {resource.status === 'loading' ? (
        <Waiting label={t('loading')} />
      ) : resource.status === 'failed' ? (
        <FailureNote result={resource.failure} retry={reload} />
      ) : !resource.data.published ? (
        <div role="status" data-testid="mule-policy__unpublished">
          <EmptyState title={t('unpublished')} />
        </div>
      ) : (
        <p data-testid="mule-policy__text" className="lt-pre-line">
          {resource.data.text}
        </p>
      )}
      <section aria-labelledby="mule-report" className="lt-stack">
        <h3 id="mule-report">{t('reportTitle')}</h3>
        <p>{scamReport ? `${t('reportBody')} ${t('reportScamBody')}` : t('reportBody')}</p>
        <ul>
          {scamReport && (
            <li>
              <a className="lt-link lt-link-alone" href={SCAM_REPORT}>
                {t('reportScam')}
              </a>
            </li>
          )}
          <li>
            <a className="lt-link lt-link-alone" href="/support/new">
              {t('contactSupport')}
            </a>
          </li>
        </ul>
      </section>
    </section>
  );
}
