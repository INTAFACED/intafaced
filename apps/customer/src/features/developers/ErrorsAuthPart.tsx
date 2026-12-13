import type { Ref } from 'react';
import { developersCopy } from './developers-copy';
import { AuthErrorsCatalogue } from './errors/AuthErrorsCatalogue';

export function ErrorsAuthPart({ headingRef }: { headingRef?: Ref<HTMLHeadingElement> }) {
  const { t } = developersCopy.useCopy();
  return (
    <section id="dev-errors-auth-part" className="lt-stack" data-testid="developers-errors-auth" aria-labelledby="dev-errors-auth">
      <h2 id="dev-errors-auth" ref={headingRef} tabIndex={-1}>
        {t('errorsAuthTitle')}
      </h2>
      <AuthErrorsCatalogue level={3} />
      <p className="lt-actions">
        <a className="lt-link lt-link-alone" href="/developers/permissions">
          {t('errorsAuthPermissions')} <span className="lt-arrow lt-arrow-go" aria-hidden="true" />
        </a>
        <a className="lt-link lt-link-alone" href="/developers/errors">
          {t('section_errors')} <span className="lt-arrow lt-arrow-go" aria-hidden="true" />
        </a>
      </p>
    </section>
  );
}
