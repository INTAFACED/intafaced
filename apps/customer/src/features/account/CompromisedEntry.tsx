import { defineCopy } from '../../shared/i18n';

const copy = defineCopy('account.compromised-entry', {
  title: 'Think someone got in?',
  body: 'If someone else may have signed in, or you saw money leave that you did not send, secure the account in one step. If a message asked for your password or codes, report it.',
  compromised: 'My account is compromised',
  report: 'Report a scam message',
});

export function CompromisedEntry() {
  const { t, languageFor } = copy.useCopy();
  return (
    <section
      data-testid="security__compromised"

      aria-labelledby="security-compromised"
      lang={languageFor('title')}
    >
      <h2 id="security-compromised">{t('title')}</h2>
      <p>{t('body')}</p>
      <ul>
        <li>
          <a className="lt-link" href="/uc/safe/compromised">
            {t('compromised')}
          </a>
        </li>
        <li>
          <a className="lt-link" href="/support/new?topic=phishing">
            {t('report')}
          </a>
        </li>
      </ul>
    </section>
  );
}

const guides = defineCopy('account.scam-guides-link', { link: 'Official channels and scam guides' });

export function ScamGuidesLink() {
  const { t, languageFor } = guides.useCopy();
  return (
    <p lang={languageFor('link')}>
      <a className="lt-link" href="/help/official-channels">
        {t('link')}
      </a>
    </p>
  );
}
