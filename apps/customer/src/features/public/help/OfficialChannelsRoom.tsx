import { useId, useState, type FormEvent, type Ref } from 'react';
import { checkOfficialChannel, type OfficialChannelList } from '@intafaced/contracts/support-official-channels';
import { Button, EmptyState, Field } from '@intafaced/ui/lit';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { defineCopy } from '../../../shared/i18n';
import { FailureNote, Waiting } from '../../more';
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
      className="lt-stack"
      aria-labelledby={heading}
      data-testid="official-channels"
      lang={languageFor('title')}
    >
      <h2 id={heading} ref={headingRef} tabIndex={-1}>
        {t('title')}
      </h2>
      <p className="lt-hint">{t('intro')}</p>
      {resource.status === 'loading' ? (
        <Waiting label={t('loading')} />
      ) : (
        <div className="lt-stack">
          {resource.status === 'failed' && <FailureNote result={resource.failure} retry={reload} />}
          {resource.status === 'ready' && !resource.data.published && (
            <div role="status" data-testid="official-channels__unpublished">
              <EmptyState title={t('unpublished')} />
            </div>
          )}
          {list && <Published list={list} />}
          {resource.status === 'ready' && <Check list={list} />}
        </div>
      )}
      <section aria-labelledby="official-guides" className="lt-stack">
        <h3 id="official-guides">{t('guidesTitle')}</h3>
        <ul data-testid="official-channels__guides">
          {GUIDES.map(([id, key]) => (
            <li key={id}>
              <a className="lt-link" href={`/helpdetail?id=${id}`}>
                {t(key)}
              </a>
            </li>
          ))}
        </ul>
        <p>
          <a className="lt-link" href="/support/new?topic=phishing">
            {t('report')}
          </a>
        </p>
      </section>
    </section>
  );
}

function Published({ list }: { list: OfficialChannelList }) {
  const { t } = copy.useCopy();
  return (
    <section data-testid="official-channels__list" aria-label={t('title')} className="lt-stack">
      {list.test && (
        <p role="note" data-testid="official-channels__test">
          {t('test')}
        </p>
      )}
      <h3>{t('domainsTitle')}</h3>
      <ul lang="zxx">
        {list.domains.map((domain) => (
          <li key={domain}>{domain}</li>
        ))}
      </ul>
      {list.senders.length > 0 && (
        <>
          <h3>{t('sendersTitle')}</h3>
          <ul lang="zxx">
            {list.senders.map((sender) => (
              <li key={sender}>{sender}</li>
            ))}
          </ul>
        </>
      )}
      {list.channels.length > 0 && (
        <>
          <h3>{t('channelsTitle')}</h3>
          <ul>
            {list.channels.map((channel) => (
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
    <section aria-labelledby="official-check" className="lt-stack">
      <h3 id="official-check">{t('checkTitle')}</h3>
      <p className="lt-hint">{t('checkBody')}</p>
      <form className="lt-stack" onSubmit={submit} noValidate>
        <Field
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
        <div className="lt-actions">
          <Button type="submit" tone="primary" disabled={!list}>
            {t('check')}
          </Button>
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
