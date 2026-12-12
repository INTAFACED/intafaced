import { useId, type Ref } from 'react';
import { DeadEnd } from '@intafaced/ui/app';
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
    <section id="mule-policy" className="app-art__words" aria-labelledby={heading} data-testid="mule-policy" lang={languageFor('title')}>
      <h2 id={heading} className="app-head" ref={headingRef} tabIndex={-1}>
        {t('title')}
      </h2>
      <p className="app-label app-t2">{t('intro')}</p>
      {resource.status === 'loading' ? (
        <Waiting label={t('loading')} />
      ) : resource.status === 'failed' ? (
        <FailureNote result={resource.failure} retry={reload} />
      ) : !resource.data.published ? (
        <div role="status" data-testid="mule-policy__unpublished">
          <DeadEnd title={t('unpublished')} icon="book" headingLevel={3} />
        </div>
      ) : (
        <p data-testid="mule-policy__text" className="app-pre-line">
          {resource.data.text}
        </p>
      )}
      <section aria-labelledby="mule-report" className="app-art__words">
        <h3 id="mule-report" className="app-head">
          {t('reportTitle')}
        </h3>
        <p>{scamReport ? `${t('reportBody')} ${t('reportScamBody')}` : t('reportBody')}</p>
        <ul>
          {scamReport && (
            <li>
              <a className="app-link" href={SCAM_REPORT}>
                {t('reportScam')}
              </a>
            </li>
          )}
          <li>
            <a className="app-link" href="/support/new">
              {t('contactSupport')}
            </a>
          </li>
        </ul>
      </section>
    </section>
  );
}
