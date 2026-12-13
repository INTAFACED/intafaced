import { defineCopy } from '../../shared/i18n';

const guides = defineCopy('account.scam-guides-link', { link: 'Official channels and scam guides' });

export function ScamGuidesLink() {
  const { t, languageFor } = guides.useCopy();
  return (
    <p lang={languageFor('link')}>
      <a className="app-safe__link" href="/help/official-channels">
        {t('link')}
      </a>
    </p>
  );
}
