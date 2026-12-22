import { useSession } from '../../session';
import { chatCopy, supportMailto, useSupportContact } from '../../more';
import { contactCopy } from '../contact-copy';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-wayin.css';

export function ContactSupport({ context = 'general' }: { context?: 'general' | 'recovery' }) {
  const copy = contactCopy.useCopy();
  const { session } = useSession();
  const contact = useSupportContact();
  if (session)
    return (
      <aside data-testid="contact-card" data-system="app" className="app-panel" aria-labelledby="contact-title">
        <div className="app-panel__head">
          <h2 className="app-head" id="contact-title">
            {copy.t('titleSignedIn')}
          </h2>
        </div>
        <div className="app-panel__body">
          <p className="app-label app-t2">{copy.t('bodySignedIn')}</p>
          <div className="app-keys">
            <a className="app-key" href="/support">
              {copy.t('openDesk')}
            </a>
          </div>
        </div>
      </aside>
    );
  const to = contact.email;
  const subject = copy.t(context === 'recovery' ? 'mailSubject' : 'mailSubjectGeneral');
  return (
    <aside data-testid="contact-card" data-system="app" className="app-panel" aria-labelledby="contact-title">
      <div className="app-panel__head">
        <h2 className="app-head" id="contact-title">
          {copy.t(context === 'recovery' ? 'titleRecovery' : 'titleSignedOut')}
        </h2>
      </div>
      <div className="app-panel__body">
        <p className="app-label app-t2">{copy.t(context === 'recovery' ? 'bodyRecovery' : 'bodySignedOut')}</p>
        <p>
          <a className="app-link" href="/support/new" data-testid="support-guest-link">
            {copy.t('guestRequest')}
          </a>
        </p>
        <p data-testid="support-chat-link">
          <a className="app-link" href="/support/chat">
            <chatCopy.Copy k="openChat" />
          </a>
        </p>
        <h3 className="app-label app-t2">{copy.t('includeHeading')}</h3>
        <ul>
          <li>{copy.t('includeHandle')}</li>
          <li>{copy.t('includeWhat')}</li>
          <li>{copy.t('includeWhen')}</li>
        </ul>
        <p role="note" className="app-note">
          {copy.t('neverShare')}
        </p>
        {to ? (
          <>
            <div className="app-keys">
              <a className="app-key" href={supportMailto(to, subject, copy.t('mailBody'))}>
                {copy.t('write')}
              </a>
            </div>
            <p className="app-label app-t2">
              {copy.t('addressLabel')} <span lang="zxx">{to}</span>
            </p>
            <p className="app-label app-t2">
              {copy.t('noForm')} {copy.t('noPromise')}
            </p>
          </>
        ) : contact.status === 'loading' ? (
          <p className="app-label app-t2" role="status">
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
          <p className="app-label app-t2" data-testid="support-phone">
            {copy.t('phoneLabel')} <span lang="zxx">{contact.phone}</span>
          </p>
        ) : (
          contact.status === 'ready' && (
            <p className="app-label app-t2" data-testid="support-phone-unset">
              {copy.t('phoneNotSet')}
            </p>
          )
        )}
        {contact.chatHours && (
          <p className="app-label app-t2" data-testid="support-hours">
            {copy.t('hoursLabel')} <span lang="und">{contact.chatHours}</span>
          </p>
        )}
        {contact.status === 'unread' && to && (
          <p className="app-label app-t2" role="status">
            {copy.t('contactUnread')}
          </p>
        )}
      </div>
    </aside>
  );
}
