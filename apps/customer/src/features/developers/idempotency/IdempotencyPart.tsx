import type { Ref } from 'react';
import { developersCopy } from '../developers-copy';
import { idempotencyCopy } from './idempotency-copy';

export function IdempotencyPart({ headingRef }: { headingRef?: Ref<HTMLHeadingElement> }) {
  const { t } = idempotencyCopy.useCopy();
  const { t: portal } = developersCopy.useCopy();
  return (
    <section id="dev-idempotency-part" className="lt-stack" data-testid="developers-idempotency" aria-labelledby="dev-idempotency">
      <h2 id="dev-idempotency" ref={headingRef} tabIndex={-1}>
        {portal('section_idempotency')}
      </h2>
      <p>{t('lead')}</p>
      <section aria-labelledby="idem-rules" data-testid="developers-idempotency-rules">
        <h3 id="idem-rules">{t('rulesTitle')}</h3>
        <ol>
          <li>{t('rulePrepare')}</li>
          <li>{t('ruleSubmit')}</li>
          <li>{t('ruleReplay')}</li>
          <li>{t('ruleConflict')}</li>
          <li>{t('ruleInProgress')}</li>
        </ol>
      </section>
      <section aria-labelledby="idem-final" data-testid="developers-idempotency-final">
        <h3 id="idem-final">{t('finalTitle')}</h3>
        <p>{t('finalBody')}</p>
        <p>{t('finalRetry')}</p>
      </section>
      <section aria-labelledby="idem-list" data-testid="developers-idempotency-list">
        <h3 id="idem-list">{t('listTitle')}</h3>
        <p>{t('listBody')}</p>
        <p>{t('listMax')}</p>
      </section>
    </section>
  );
}
