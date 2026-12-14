import { useId, useState, type FormEvent, type Ref } from 'react';
import { checkOfficialChannel, type OfficialChannelList } from '@intafaced/contracts/support-official-channels';
import { DeadEnd, Key, TextField } from '@intafaced/ui/app';
import { useResource } from '../../../shared/resource';
import { isPlaceholderAddress } from '../../../shared/reference';
import { useSession } from '../../session';
import { defineCopy } from '../../../shared/i18n';
import { FailureNote, useSupportContact, Waiting } from '../../more';
import { SUPPORT_OFFICIAL_CHANNELS } from '@intafaced/contracts/support-official-channels-procedures';

const copy = defineCopy('public.official-channels', {
  title: 'Official channels',
  intro:
    'The only web addresses, email senders and support channels that are ours. A message from anywhere else is not from us, whatever it looks like.',
  test: 'TEST list: sample channels for this test beta. Official channels will be published before launch.',
  unpublished: 'The owner has not published the official channel list.',
  domainsTitle: 'Our web addresses',
  sendersTitle: 'Who our email comes from',
  channelsTitle: 'Where to reach us',
  checkTitle: 'Check an address',
  checkBody:
    'Type a web address or an email sender. This only says whether it is on the list above, exactly. It is checked on this page and sent nowhere.',
  checkField: 'Domain or sender address',
  check: 'Check',
  official: '{value} is on our official list.',
  notListed: '{value} is not on our official list. Treat a message from it as not from us.',
  guidesTitle: 'Scam guides',
  scamTactics: 'How scams work',
  spoofedSms: 'Spoofed text messages',
  dusting: 'Unknown tokens and dust in your wallet',
  emailCompromise: 'If your email may be compromised',
  report: 'Report a scam message',
  loading: 'Loading the official channel list',
  supportTitle: 'Support email and phone',
  supportEmail: 'Support email:',
  supportPhone: 'Support phone:',
  emailUnset: 'Support email is not set.',
  phoneUnset: 'Support phone is not set.',
  contactUnread: 'The support contact details could not be read just now.',
});

const GUIDES = [
  ['kb-security-scam-tactics', 'scamTactics'],
  ['kb-security-spoofed-sms', 'spoofedSms'],
  ['kb-security-dusting', 'dusting'],
  ['kb-security-email-compromise', 'emailCompromise'],
] as const;

export function OfficialChannelsPart({ headingRef }: { headingRef?: Ref<HTMLHeadingElement> }) {
  const { t, languageFor } = copy.useCopy();
  const { api } = useSession();
  const heading = useId();
  const { resource, reload } = useResource((signal) => api.call(SUPPORT_OFFICIAL_CHANNELS, undefined, { signal }), 'official-channels');
  const list = resource.status === 'ready' && resource.data.published ? resource.data : null;
  return (
    <section
      id="official-channels"
      className="app-art__words"
      aria-labelledby={heading}
      data-testid="official-channels"
      lang={languageFor('title')}
    >
      <h2 id={heading} className="app-head" ref={headingRef} tabIndex={-1}>
        {t('title')}
      </h2>
      <p className="app-label app-t2">{t('intro')}</p>
      {resource.status === 'loading' ? (
        <Waiting label={t('loading')} />
      ) : (
        <div className="app-art__words">
          {resource.status === 'failed' && <FailureNote result={resource.failure} retry={reload} />}
          {resource.status === 'ready' && !resource.data.published && (
            <div role="status" data-testid="official-channels__unpublished">
              <DeadEnd title={t('unpublished')} icon="book" headingLevel={3} />
            </div>
          )}
          {list && <Published list={list} />}
          {resource.status === 'ready' && <Check list={list} />}
        </div>
      )}
      <SupportChannels />
      <section aria-labelledby="official-guides" className="app-art__words">
        <h3 id="official-guides" className="app-head">
          {t('guidesTitle')}
        </h3>
        <ul data-testid="official-channels__guides">
          {GUIDES.map(([id, key]) => (
            <li key={id}>
              <a className="app-link" href={`/helpdetail?id=${id}`}>
                {t(key)}
              </a>
            </li>
          ))}
        </ul>
        <p>
          <a className="app-link" href="/support/new?topic=phishing">
            {t('report')}
          </a>
        </p>
      </section>
    </section>
  );
}

function SupportChannels() {
  const { t } = copy.useCopy();
  const contact = useSupportContact();
  if (contact.status === 'loading') return null;
  return (
    <section aria-labelledby="official-support" className="app-art__words" data-testid="official-support">
      <h3 id="official-support" className="app-head">
        {t('supportTitle')}
      </h3>
      {contact.status === 'unread' && !contact.email && (
        <p role="status" data-testid="support-contact-unread">
          {t('contactUnread')}
        </p>
      )}
      {contact.email ? (
        <p data-testid="official-support-email">
          {t('supportEmail')}{' '}
          <a className="app-link" href={`mailto:${contact.email}`} lang="zxx">
            {contact.email}
          </a>
        </p>
      ) : (
        contact.status === 'ready' && <p data-testid="support-email-unset">{t('emailUnset')}</p>
      )}
      {contact.phone ? (
        <p data-testid="official-support-phone">
          {t('supportPhone')} <span lang="zxx">{contact.phone}</span>
        </p>
      ) : (
        contact.status === 'ready' && <p data-testid="support-phone-unset">{t('phoneUnset')}</p>
      )}
    </section>
  );
}

function Published({ list }: { list: OfficialChannelList }) {
  const { t } = copy.useCopy();
  const domains = list.test ? list.domains : list.domains.filter((domain) => !isPlaceholderAddress(domain));
  const channels = list.test ? list.channels : list.channels.filter((channel) => !isPlaceholderAddress(channel.url));
  return (
    <section data-testid="official-channels__list" aria-label={t('title')} className="app-art__words">
      {list.test && (
        <p role="note" className="app-note" data-testid="official-channels__test">
          {t('test')}
        </p>
      )}
      <h3 className="app-head">{t('domainsTitle')}</h3>
      <ul lang="zxx">
        {domains.map((domain) => (
          <li key={domain}>{domain}</li>
        ))}
      </ul>
      {list.senders.length > 0 && (
        <>
          <h3 className="app-head">{t('sendersTitle')}</h3>
          <ul lang="zxx">
            {list.senders.map((sender) => (
              <li key={sender}>{sender}</li>
            ))}
          </ul>
        </>
      )}
      {channels.length > 0 && (
        <>
          <h3 className="app-head">{t('channelsTitle')}</h3>
          <ul>
            {channels.map((channel) => (
              <li key={channel.url}>
                <span lang="und">{channel.label}</span>: <span lang="zxx">{channel.url}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function Check({ list }: { list: OfficialChannelList | null }) {
  const { t } = copy.useCopy();
  const [value, setValue] = useState('');
  const [result, setResult] = useState<ReturnType<typeof checkOfficialChannel> | null>(null);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!list || value.trim().length === 0) return;
    setResult(checkOfficialChannel(list, value));
  }
  return (
    <section aria-labelledby="official-check" className="app-art__words">
      <h3 id="official-check" className="app-head">
        {t('checkTitle')}
      </h3>
      <p className="app-label app-t2">{t('checkBody')}</p>
      <form className="app-art__words" onSubmit={submit} noValidate>
        <TextField
          label={t('checkField')}
          lang="zxx"
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setResult(null);
          }}
          disabled={!list}
          autoComplete="off"
          spellCheck={false}
        />
        <div className="app-keys">
          <Key variant="grey" type="submit" aria-disabled={!list}>
            {t('check')}
          </Key>
        </div>
      </form>
      {list && result && (
        <p role="status" data-testid="official-channels__result" data-verdict={result.verdict}>
          {result.verdict === 'official' ? t('official', { value: result.shown }) : t('notListed', { value: result.shown })}
        </p>
      )}
    </section>
  );
}
