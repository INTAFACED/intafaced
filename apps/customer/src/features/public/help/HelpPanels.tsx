import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { NOTIFY_STATUS_PAGE_READ } from '@intafaced/contracts/notify-status-page-procedures';
import { SUPPORT_LIST_MINE } from '@intafaced/contracts/support-customer-procedures';
import { checkOfficialChannel } from '@intafaced/contracts/support-official-channels';
import { SUPPORT_OFFICIAL_CHANNELS } from '@intafaced/contracts/support-official-channels-procedures';
import { CardNote, Icon, Key, Panel, Row, Rows, StatusWord, TextField, useAppProduct, type IconName } from '@intafaced/ui/app';
import { safeReturnTo } from '../../../app/navigation';
import { usePreferences } from '../../../shared/preferences';
import { useResource } from '../../../shared/resource';
import { stamp } from '../../../shared/time';
import { useSession } from '../../session';
import {
  customerStatus,
  SUPPORT_TICKETS_HREF,
  supportMailto,
  supportNewHref,
  supportRequestHref,
  ticketReference,
  useSupportContact,
  Waiting,
} from '../../more';
import { contactCopy } from '../contact-copy';
import { helpHomeCopy as copy } from './help-home-copy';

const REQUESTS_READ = 100;
const REQUESTS_SHOWN = 3;
const SCAM_REPORT = '/support/new?topic=phishing';
const COMPROMISED = '/uc/safe/compromised';

function askHref(query: string, found: boolean): string {
  const q = query.trim();
  if (!q) return '/support';
  return found ? `/support?${new URLSearchParams({ q })}` : supportNewHref(q);
}

const signInHref = (to: string) => `/login?redirect=${encodeURIComponent(to)}`;

function SignInToAsk({ id, query, found, close }: { id: string; query: string; found: boolean; close: () => void }) {
  const { t } = copy.useCopy();
  return (
    <section id={id} className="app-note" role="status" data-testid="request-sign-in">
      <h3 className="app-note__name">{t('askSignInTitle')}</h3>
      <p>{t('askSignInBody')}</p>
      <div className="app-keys">
        <Key variant="grey" href={signInHref(askHref(query, found))}>
          {t('signIn')}
        </Key>
        <Key variant="quiet" href={supportNewHref(query)} data-testid="support-guest-link">
          {t('askGuest')}
        </Key>
        <Key variant="quiet" onPress={close}>
          {t('notNow')}
        </Key>
      </div>
    </section>
  );
}

export function AskUs({ query }: { query: string }) {
  const { t } = copy.useCopy();
  const { session } = useSession();
  const [asking, setAsking] = useState(false);
  const prompt = useId();
  if (session)
    return (
      <div className="app-keys">
        <Key variant="lime" href={supportNewHref(query)}>
          {t('contactSupport')}
        </Key>
      </div>
    );
  return (
    <>
      <div className="app-keys">
        <Key variant="lime" aria-expanded={asking} aria-controls={prompt} onPress={() => setAsking(true)}>
          {t('contactSupport')}
        </Key>
      </div>
      {asking && <SignInToAsk id={prompt} query={query} found={false} close={() => setAsking(false)} />}
    </>
  );
}

export function useMyRequests() {
  const { api, userId } = useSession();
  const { resource, reload } = useResource(
    (signal) =>
      userId ? api.call(SUPPORT_LIST_MINE, { limit: REQUESTS_READ }, { signal }) : Promise.resolve({ ok: true as const, data: [] }),
    `help-requests:${userId ?? 'public'}`,
  );
  const rows = resource.status === 'ready' ? resource.data : null;
  const open = rows === null || !userId ? null : rows.filter((row) => customerStatus(row) !== 'solved').length;
  const more = rows !== null && rows.length === REQUESTS_READ;
  return { resource, reload, openCount: open === null ? null : `${open}${more ? '+' : ''}` };
}

const TONE = { awaiting_reply: 'waiting', open: 'plain', solved: 'done' } as const;
const TURN = { awaiting_reply: 0, open: 1, solved: 2 } as const;

export function MyRequests({ requests }: { requests: ReturnType<typeof useMyRequests> }) {
  const { t } = copy.useCopy();
  const { userId } = useSession();
  const { timeZone } = usePreferences();
  const { resource, reload, openCount } = requests;
  const desktop = useAppProduct() === 'desktop';
  const title = userId ? <a href={SUPPORT_TICKETS_HREF}>{t('myRequests')}</a> : t('myRequests');
  if (!userId)
    return (
      <Panel title={title} testId="help-requests">
        <div className="app-panel__body">
          <p className="app-label app-t2">{t('requestsSignedOut')}</p>
          <div className="app-keys">
            <Key variant="grey" href={signInHref(safeReturnTo('/help'))}>
              {t('signIn')}
            </Key>
          </div>
        </div>
      </Panel>
    );
  if (resource.status === 'loading')
    return (
      <Panel title={title} testId="help-requests">
        <div className="app-panel__body">
          <Waiting label={t('loadingRequests')} />
        </div>
      </Panel>
    );
  if (resource.status === 'failed')
    return (
      <Panel title={title} testId="help-requests">
        <div className="app-panel__body">
          <p className="app-label app-t2">{t('requestsUnread')}</p>
          <div className="app-keys">
            <Key variant="grey" onPress={reload}>
              {t('retry')}
            </Key>
          </div>
        </div>
      </Panel>
    );
  if (resource.data.length === 0)
    return (
      <Panel title={title} testId="help-requests">
        <div className="app-panel__body">
          <p className="app-label app-t2">{t('noRequests')}</p>
          <div className="app-keys">
            <Key variant="grey" href={supportNewHref()}>
              {t('sendRequest')}
            </Key>
          </div>
        </div>
      </Panel>
    );
  const rows = [...resource.data]
    .sort((a, b) => TURN[customerStatus(a)] - TURN[customerStatus(b)] || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, REQUESTS_SHOWN);
  return (
    <Panel
      surface="ledger"
      title={title}
      count={openCount === null ? undefined : t(desktop ? 'notSolved' : 'openCount', { count: openCount })}
      testId="help-requests"
      action={
        <a className="app-link" href={supportNewHref()}>
          {t('newRequest')}
        </a>
      }
    >
      <Rows label={t('myRequests')}>
        {rows.map((row) => {
          const state = customerStatus(row);
          return (
            <li key={row.id}>
              <Row
                name={<span lang="und">{row.subject}</span>}
                sub={
                  <>
                    {stamp(row.updatedAt, timeZone)} · <span className="app-mono">{ticketReference(row.id)}</span>
                  </>
                }
                trailing={<StatusWord tone={TONE[state]}>{t(state)}</StatusWord>}
                href={supportRequestHref(row.id)}
                chevron
              />
            </li>
          );
        })}
        {desktop && resource.data.length > REQUESTS_SHOWN && (
          <li>
            <Row name={t('allRequests', { count: resource.data.length })} href={SUPPORT_TICKETS_HREF} size="one" chevron />
          </li>
        )}
      </Rows>
    </Panel>
  );
}

export function useServiceStatus(): { word: string; works: boolean } {
  const { t } = copy.useCopy();
  const { api } = useSession();
  const { resource } = useResource((signal) => api.call(NOTIFY_STATUS_PAGE_READ, undefined, { signal }), 'help-status');
  if (resource.status === 'loading') return { word: t('statusReading'), works: false };
  if (resource.status === 'failed') return { word: t('statusUnread'), works: false };
  return { word: t(`status_${resource.data.overall}`), works: resource.data.overall === 'operational' };
}

const lead = (name: IconName): ReactNode => <Icon name={name} small />;

export function TalkToAPerson({
  status,
  query = '',
  found = true,
}: {
  status: ReturnType<typeof useServiceStatus>;
  query?: string;
  found?: boolean;
}) {
  const { t } = copy.useCopy();
  const mail = contactCopy.useCopy();
  const { session } = useSession();
  const contact = useSupportContact();
  const [asking, setAsking] = useState(false);
  const heading = useId();
  const prompt = useId();
  const send = { name: t('sendRequest'), sub: t('sendRequestSub'), lead: lead('chat'), chevron: true };
  return (
    <aside data-testid="contact-card" className="app-panel" aria-labelledby={heading}>
      <div className="app-panel__head">
        <h2 className="app-head" id={heading}>
          {t('talk')}
        </h2>
      </div>
      <Rows label={t('talk')}>
        <li data-testid="help-request">
          {session ? <Row {...send} href={supportNewHref(found ? '' : query)} /> : <Row {...send} onPress={() => setAsking(true)} />}
          {asking && !session && <SignInToAsk id={prompt} query={query} found={found} close={() => setAsking(false)} />}
        </li>
        {contact.email && (
          <li>
            <Row
              lead={lead('mail')}
              name={t('email')}
              sub={<span lang="zxx">{contact.email}</span>}
              href={supportMailto(contact.email, mail.t('mailSubjectGeneral'), mail.t('mailBody'))}
              testId="support-email"
              chevron
            />
          </li>
        )}
        {contact.status === 'unread' && !contact.email && (
          <li>
            <Row size="one" lead={lead('mail')} name={t('contactUnread')} testId="support-contact-unread" />
          </li>
        )}
        {contact.phone && (
          <li>
            <Row
              lead={lead('phone')}
              name={t('phone')}
              sub={<span lang="zxx">{contact.phone}</span>}
              href={`tel:${contact.phone.replace(/[^+\d]/g, '')}`}
              testId="support-phone"
              chevron
            />
          </li>
        )}
        {contact.chatHours && (
          <li data-testid="support-chat-link">
            <Row lead={lead('chat')} name={t('chat')} sub={<span lang="und">{contact.chatHours}</span>} href="/support/chat" chevron />
          </li>
        )}
        <li>
          <Row
            size="one"
            lead={lead('pulse')}
            name={t('status')}
            trailing={<StatusWord tone={status.works ? 'done' : 'waiting'}>{status.word}</StatusWord>}
            href="/status"
            chevron
          />
        </li>
      </Rows>
    </aside>
  );
}

export function AskAPerson({ query = '', found = true }: { query?: string; found?: boolean }) {
  const { t } = copy.useCopy();
  const { session } = useSession();
  const contact = useSupportContact();
  const [asking, setAsking] = useState(false);
  const prompt = useId();
  const sub = contact.replyTime ? (
    <span lang="und" data-testid="support-reply-time">
      {contact.replyTime}
    </span>
  ) : (
    t('sendRequestSub')
  );
  const ask = { name: t('askPerson'), sub, lead: lead('chat'), testId: 'help-ask', chevron: true };
  return (
    <ul className="app-rows app-helphead__ask" aria-label={t('askPerson')}>
      <li>
        {session ? <Row {...ask} href={supportNewHref(found ? '' : query)} /> : <Row {...ask} onPress={() => setAsking(true)} />}
        {asking && !session && <SignInToAsk id={prompt} query={query} found={found} close={() => setAsking(false)} />}
      </li>
    </ul>
  );
}

export function OfficialCheck() {
  const { t } = copy.useCopy();
  const { api } = useSession();
  const { resource, reload } = useResource((signal) => api.call(SUPPORT_OFFICIAL_CHANNELS, undefined, { signal }), 'official-channels');
  const [typed, setTyped] = useState('');
  const [asked, setAsked] = useState('');
  const heading = useId();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (resource.status === 'failed') reload();
    setAsked(typed.trim());
  }
  const list = resource.status === 'ready' && resource.data.published ? resource.data : null;
  const answer = asked && list ? checkOfficialChannel(list, asked) : null;
  const ours = answer?.verdict === 'official';
  return (
    <Panel surface="ledger" headingId={heading} title={<a href="/help/official-channels">{t('official')}</a>} testId="help-official">
      <div className="app-checkdomain">
        <form className="app-checkdomain__form" onSubmit={submit} noValidate>
          <TextField
            label={t('checkField')}
            lang="zxx"
            placeholder={t('checkPlaceholder')}
            maxLength={320}
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
              setAsked('');
            }}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
          <Key variant="grey" type="submit">
            {t('check')}
          </Key>
        </form>
        <div role="status">
          {answer ? (
            <div data-testid="help-official__result" data-verdict={answer.verdict}>
              <CardNote
                icon={ours ? 'shield' : 'alert'}
                name={t(ours ? 'isOfficial' : 'notOfficial', { value: answer.shown })}
                sub={`${t(ours ? 'isOfficialBody' : 'notOfficialBody')}${list?.test ? ` ${t('testList')}` : ''}`}
              />
            </div>
          ) : asked && resource.status === 'failed' ? (
            <CardNote icon="alert" name={t('listUnread')} />
          ) : asked && resource.status === 'ready' ? (
            <CardNote icon="alert" name={t('listUnpublished')} />
          ) : (
            <p className="app-label app-t2">{t('neverAsk')}</p>
          )}
        </div>
      </div>
      <Rows label={t('official')}>
        <li>
          <Row size="one" lead={lead('flag')} name={t('reportScam')} href={SCAM_REPORT} chevron />
        </li>
        <li>
          <Row size="one" lead={lead('alert')} name={t('compromised')} href={COMPROMISED} chevron />
        </li>
      </Rows>
    </Panel>
  );
}
