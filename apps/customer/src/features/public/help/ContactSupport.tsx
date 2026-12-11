import { useSession } from '../../session';
import { chatCopy, supportMailto, useSupportContact } from '../../more';
import { contactCopy } from '../contact-copy';

/**
 * How to reach a person without signing in: a signed-out visitor gets the guest request form (`/support/new`, verified by an
 * emailed link) and, where one is published, a plain email address and a prepared draft. Signed in, the same card
 * points at the real desk. It never sits behind a sign-in wall itself.
 * Drawn from the kit: it sits in a reading room's contact slot, or on its own in an older room.
 */
export function ContactSupport({ context = 'general' }: { context?: 'general' | 'recovery' }) {
  const copy = contactCopy.useCopy();
  const { session } = useSession();
  const contact = useSupportContact();
  if (session)
    return (
      <aside data-testid="contact-card" className="lt-stack" aria-labelledby="contact-title">
        <h2 id="contact-title">{copy.t('titleSignedIn')}</h2>
        <p className="lt-hint">{copy.t('bodySignedIn')}</p>
        <div className="lt-actions">
          <a className="lt-button lt-button-secondary" href="/support">
            {copy.t('openDesk')}
          </a>
        </div>
      </aside>
    );
  const to = contact.email;
  const subject = copy.t(context === 'recovery' ? 'mailSubject' : 'mailSubjectGeneral');
  return (
    <aside data-testid="contact-card" className="lt-stack" aria-labelledby="contact-title">
      <h2 id="contact-title">{copy.t(context === 'recovery' ? 'titleRecovery' : 'titleSignedOut')}</h2>
      <p className="lt-hint">{copy.t(context === 'recovery' ? 'bodyRecovery' : 'bodySignedOut')}</p>
      <p>
        <a className="lt-link" href="/support/new" data-testid="support-guest-link">
          {copy.t('guestRequest')}
        </a>
      </p>
      <p data-testid="support-chat-link">
        <a className="lt-link" href="/support/chat">
          <chatCopy.Copy k="openChat" />
        </a>
      </p>
      <h3>{copy.t('includeHeading')}</h3>
      <ul>
        <li>{copy.t('includeHandle')}</li>
        <li>{copy.t('includeWhat')}</li>
        <li>{copy.t('includeWhen')}</li>
      </ul>
      <p role="note">{copy.t('neverShare')}</p>
      {to ? (
        <>
          <div className="lt-actions">
            <a className="lt-button lt-button-secondary" href={supportMailto(to, subject, copy.t('mailBody'))}>
              {copy.t('write')}
            </a>
          </div>
          <p className="lt-hint">
            {copy.t('addressLabel')} <span lang="zxx">{to}</span>
          </p>
          <p className="lt-hint">
            {copy.t('noForm')} {copy.t('noPromise')}
          </p>
        </>
      ) : contact.status === 'loading' ? (
        <p className="lt-hint" role="status">
          {copy.t('loadingContact')}
        </p>
      ) : contact.status === 'unread' ? (
        <p role="status" data-testid="support-contact-unread">
          {copy.t('contactUnread')}
        </p>
      ) : (
        <p role="status" data-testid="support-email-unset">
          <strong>{copy.t('addressNotSet')}</strong> {copy.t('addressNotSetNote')}
        </p>
      )}
      {contact.phone ? (
        <p className="lt-hint" data-testid="support-phone">
          {copy.t('phoneLabel')} <span lang="zxx">{contact.phone}</span>
        </p>
      ) : (
        contact.status === 'ready' && (
          <p className="lt-hint" data-testid="support-phone-unset">
            {copy.t('phoneNotSet')}
          </p>
        )
      )}
      {contact.chatHours && (
        <p className="lt-hint" data-testid="support-hours">
          {copy.t('hoursLabel')} <span lang="und">{contact.chatHours}</span>
        </p>
      )}
      {contact.status === 'unread' && to && (
        <p className="lt-hint" role="status">
          {copy.t('contactUnread')}
        </p>
      )}
    </aside>
  );
}
