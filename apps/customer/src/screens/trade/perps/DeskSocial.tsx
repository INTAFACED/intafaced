import { useState } from 'react';
import { Files } from 'lucide-react';
import { Button, InfoTip, TextArea } from '@intafaced/ui/lit';
import { formatDateTime } from '@intafaced/i18n';
import { IDENTITY_PROFILE_GET } from '@intafaced/contracts/identity-profile-procedures';
import {
  IDENTITY_SOCIAL_FEED,
  IDENTITY_SOCIAL_POST,
  SOCIAL_POST_MAX,
  socialPostRequestId,
} from '@intafaced/contracts/identity-social-procedures';
import { useSession } from '../../../features/session';
import { useResource } from '../../../shared/resource';
import { SwitchRow } from './overlay-parts';
import { socialCopy } from './social-copy';
import { useSocialSettings, withSocial, type SocialSettings } from './social-settings';

/**
 * The desk's Social widget (the redesign's S19, intafaced issue 14388), added from the panel gallery; a desk may hold several.
 * Its body is one state at a time, drawn as the desk's empty state (an icon, one sentence and at most one small key): signed
 * out, reading, unread (with Try again), and the join gate until the person joins (Join Social keeps `joined` with the account).
 * Joined, it is the feed (intafaced issue 14557): a box to post in and the newest posts of everyone who joined, read from
 * svc-identity (`identity.social.feed`, `identity.social.post`); with no posts yet it says so, never a made-up post.
 */
export function SocialPanel() {
  const social = useSocialSettings();
  const { t } = socialCopy.useCopy();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { record } = social;
  const join = async () => {
    setProblem(null);
    setBusy(true);
    const done = await social.change((value) => withSocial(value, 'joined', true));
    setBusy(false);
    if (!done.ok) setProblem(t('Not saved', { code: done.code }));
  };
  const state =
    record.status === 'signed-out'
      ? 'signed-out'
      : record.status === 'loading'
        ? 'loading'
        : record.status === 'failed'
          ? 'failed'
          : record.value.joined
            ? 'feed'
            : 'gate';
  if (state === 'feed') return <SocialFeedBody />;
  return (
    <div className="pd-empty" data-lit-keys="small" data-testid="social-widget-body" data-state={state}>
      <Files className="pd-empty-icon" aria-hidden="true" />
      {state === 'signed-out' ? (
        <p className="pd-empty-text">{t('Signed out')}</p>
      ) : state === 'loading' ? (
        <p className="pd-empty-text" role="status">
          {t('Loading')}
        </p>
      ) : state === 'failed' ? (
        <>
          <p className="pd-empty-text" role="alert">
            {t('Read failed')}
          </p>
          {record.status === 'failed' ? (
            <Button tone="secondary" size="sm" onClick={record.reload} data-testid="social-retry">
              {t('Retry')}
            </Button>
          ) : null}
        </>
      ) : state === 'gate' ? (
        <>
          <p className="pd-empty-text" data-testid="social-empty-state">
            {t('Join gate')}
          </p>
          <Button tone="secondary" size="sm" disabled={busy} onClick={() => void join()} data-testid="social-join">
            {busy ? t('Joining') : t('Join')}
          </Button>
          {problem ? (
            <p className="pd-empty-text" role="alert" data-testid="social-problem">
              {problem}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** Joined: the box to post in, then the newest posts of everyone who joined, newest first. */
function SocialFeedBody() {
  const { t } = socialCopy.useCopy();
  const { api, userId } = useSession();
  const feed = useResource((signal) => api.call(IDENTITY_SOCIAL_FEED, {}, { signal }), `social-feed:${userId}`);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const posts = feed.resource.status === 'ready' ? feed.resource.data.posts : [];
  const words = draft.trim();
  const send = async () => {
    if (!userId || words.length === 0) return;
    setProblem(null);
    setBusy(true);
    const mine = posts.filter((post) => post.mine).length;
    const done = await api.call(IDENTITY_SOCIAL_POST, { body: words, clientRequestId: socialPostRequestId(userId, mine, words) });
    setBusy(false);
    if (!done.ok) {
      setProblem(t('Not posted', { code: done.code ?? done.reason }));
      return;
    }
    setDraft('');
    feed.reload();
  };
  return (
    <div className="pd-social" data-testid="social-widget-body" data-state="feed">
      <form
        className="pd-social-compose"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <TextArea
          label={t('Write label')}
          value={draft}
          rows={2}
          maxLength={SOCIAL_POST_MAX}
          placeholder={t('Write placeholder')}
          onChange={setDraft}
          data-testid="social-compose"
        />
        <Button type="submit" tone="primary" size="sm" disabled={busy || words.length === 0} data-testid="social-post">
          {busy ? t('Posting') : t('Post')}
        </Button>
        {problem ? (
          <p className="pd-empty-text" role="alert" data-testid="social-problem">
            {problem}
          </p>
        ) : null}
      </form>
      {feed.resource.status === 'loading' ? (
        <p className="pd-empty-text" role="status">
          {t('Feed loading')}
        </p>
      ) : feed.resource.status === 'failed' ? (
        <div className="pd-empty" data-lit-keys="small">
          <p className="pd-empty-text" role="alert" data-testid="social-feed-failed">
            {t('Feed failed')}
          </p>
          <Button tone="secondary" size="sm" onClick={feed.reload} data-testid="social-feed-retry">
            {t('Retry')}
          </Button>
        </div>
      ) : posts.length === 0 ? (
        <p className="pd-empty-text" data-testid="social-feed-empty">
          {t('Empty')}
        </p>
      ) : (
        <ul className="pd-social-posts" aria-label={t('Posts')} data-testid="social-posts">
          {posts.map((post) => (
            <li key={post.id}>
              <article className="pd-social-post" data-testid="social-post-item">
                <p className="pd-social-meta">
                  <strong>{post.mine ? t('You') : (post.author ?? t('Private member'))}</strong>{' '}
                  <time dateTime={post.createdAt}>{formatDateTime(post.createdAt)}</time>
                </p>
                <p className="pd-social-body">{post.body}</p>
              </article>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The (i) beside the widget's title: what Social is and where its settings are. */
export function SocialInfo() {
  const { t } = socialCopy.useCopy();
  return <InfoTip text={t('Info')} label={t('Info label')} data-testid="social-info" />;
}

/** One page's read and unread states, shared by Privacy and Account; ready, the page's own controls. */
function Kept({
  social,
  testId,
  children,
}: {
  social: SocialSettings;
  testId: string;
  children: (joined: boolean, privateProfile: boolean) => React.ReactNode;
}) {
  const { t } = socialCopy.useCopy();
  const { record } = social;
  return (
    <div data-testid={testId}>
      {record.status === 'signed-out' ? (
        <p className="lo-disclosure">{t('Signed out')}</p>
      ) : record.status === 'loading' ? (
        <p role="status">{t('Loading')}</p>
      ) : record.status === 'failed' ? (
        <>
          <p role="alert" className="lo-disclosure">
            {t('Read failed')}
          </p>
          <Button tone="secondary" size="sm" onClick={record.reload} data-testid={`${testId}-retry`}>
            {t('Retry')}
          </Button>
        </>
      ) : (
        children(record.value.joined === true, record.value.privateProfile === true)
      )}
    </div>
  );
}

/** Where a page says a write was refused. */
function useWrite(social: SocialSettings) {
  const { t } = socialCopy.useCopy();
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (key: 'joined' | 'privateProfile', on: boolean) => {
    setProblem(null);
    setBusy(true);
    const done = await social.change((value) => withSocial(value, key, on));
    setBusy(false);
    if (!done.ok) setProblem(t('Not saved', { code: done.code }));
  };
  return { problem, busy, run };
}

/** Settings, Social, Privacy (S20, S31): a private profile, kept with the account, and the people blocked. */
export function SocialPrivacyPage() {
  const social = useSocialSettings();
  const { t } = socialCopy.useCopy();
  const write = useWrite(social);
  return (
    <Kept social={social} testId="perps-settings-social-privacy">
      {(_joined, privateProfile) => (
        <>
          <SwitchRow
            label={t('Private profile')}
            help={t('Private profile note')}
            checked={privateProfile}
            disabled={write.busy}
            onChange={(next) => void write.run('privateProfile', next)}
            testId="perps-settings-social-private"
          />
          {write.problem ? (
            <p role="alert" className="lo-disclosure" data-testid="perps-settings-social-problem">
              {write.problem}
            </p>
          ) : null}
          <div className="lo-stack-gap" />
          <div className="lo-section-title">{t('Blocked users')}</div>
          <p className="lo-disclosure" data-testid="perps-settings-social-blocked">
            {t('Blocked none')}
          </p>
        </>
      )}
    </Kept>
  );
}

/** Settings, Social, Account (S20, S31): the person's name from their profile (`identity.profile.get`), and joining or leaving Social. */
export function SocialAccountPage() {
  const social = useSocialSettings();
  const { t } = socialCopy.useCopy();
  const { api, userId } = useSession();
  const profile = useResource((signal) => api.call(IDENTITY_PROFILE_GET, undefined, { signal }), `social-profile:${userId}`);
  const write = useWrite(social);
  const name =
    profile.resource.status === 'ready'
      ? (profile.resource.data.displayName ?? t('Name unset'))
      : profile.resource.status === 'failed'
        ? t('Name unread')
        : '…';
  return (
    <Kept social={social} testId="perps-settings-social-account">
      {(joined) => (
        <>
          <div className="lo-section-title">{t('Your name')}</div>
          <p className="lo-disclosure" data-testid="perps-settings-social-name">
            {name}
          </p>
          <div className="lo-section-title">{t('Status')}</div>
          <p className="lo-disclosure" data-testid="perps-settings-social-status">
            {joined ? t('Joined') : t('Not joined')}
          </p>
          <Button
            tone="secondary"
            size="sm"
            disabled={write.busy}
            onClick={() => void write.run('joined', !joined)}
            data-testid="perps-settings-social-join"
          >
            {joined ? t('Leave') : t('Join')}
          </Button>
          {joined ? <p className="lo-disclosure">{t('Leave note')}</p> : null}
          {write.problem ? (
            <p role="alert" className="lo-disclosure" data-testid="perps-settings-social-problem">
              {write.problem}
            </p>
          ) : null}
        </>
      )}
    </Kept>
  );
}
