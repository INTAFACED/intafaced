import { useMemo, useRef, useState } from 'react';
import { parsesAs, type ApiClient, type ApiResult } from '../../shared/api';
import { SUPPORT_SEARCH_KB } from '@intafaced/contracts/support-customer-procedures';
import { DeadEnd, Icon, Key, Panel, TextField } from '@intafaced/ui/app';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-wayin.css';
import { useLocation } from '../../app/location';
import { held, useResource } from '../../shared/resource';
import { keyOf } from '../../shared/resource-key';
import { useMounted } from '../../shared/outside';
import { useFocusStep } from '../../shared/focus-step';
import { useSession } from '../session';
import { helpCopy as copy } from './help-copy';
import { helpHref, helpSelection, helpVersion, helpWindow, type HelpArticle } from './help-guards';
import { ContactSupport } from './help/ContactSupport';
import { HostDispatch } from './HostDispatch';
import { ActionRequired, RequestEntry } from './HelpFrontDoor';
import { helpCentreSwitchedOff, useHelpCentre } from './help-centre';
import { HelpLibraryNav } from './HelpLibrary';
import { kbArticleText } from './kb-text';
import { HelpArticleRoom } from './help/HelpArticleRoom';
import { supportKbParagraphs } from '@intafaced/contracts/support-kb-library';
import { FailureNote, LearnPart, Waiting } from '../more';
import { MulePolicyPart } from './help/MulePolicyRoom';
import { OfficialChannelsPart } from './help/OfficialChannelsRoom';
import type { HelpPart } from './help/help-part';

type Actor = { client: ApiClient; owner: string | null; token: string | null };
type Context = { actor: Actor; url: string };
type FailureResult = Extract<ApiResult<unknown>, { ok: false }>;
type ReadValue = { articles: HelpArticle[]; limit: number };
type Read = { context: Context } & (
  { status: 'loading' } | { status: 'failed'; failure: FailureResult } | { status: 'ready'; value: ReadValue }
);

export function PublicHelp({ at }: { at?: HelpPart } = {}) {
  useLocation();
  const selection = at ? ({ kind: 'browse' } as const) : helpSelection(location.pathname, location.search);
  return selection.kind === 'browse' ? <HelpHome at={at} /> : <HelpArticleRoom selection={selection} switchedOff={<HelpHome />} />;
}

function HelpHome({ at }: { at?: HelpPart | undefined }) {
  const { api, userId, session } = useSession();
  const { t, requestedLocale, languageFor } = copy.useCopy();
  const token = session?.accessToken ?? null;
  const actorRef = useRef<Actor>({ client: api, owner: userId, token });
  if (actorRef.current.client !== api || actorRef.current.owner !== userId || actorRef.current.token !== token)
    actorRef.current = { client: api, owner: userId, token };
  const actor = actorRef.current;
  const contextRef = useRef<Context>({ actor, url: location.href });
  if (contextRef.current.actor !== actor || contextRef.current.url !== location.href) contextRef.current = { actor, url: location.href };
  const context = contextRef.current;
  const mounted = useMounted(),
    heading = useRef<HTMLHeadingElement | null>(null),
    part = useRef<HTMLHeadingElement | null>(null);
  useFocusStep([at], () => part.current);
  const [query, setQuery] = useState({ actor, text: '' }),
    [submitted, setSubmitted] = useState({ actor, text: '' });
  const [window, setWindow] = useState({ actor, limit: 100 });
  const helpCentre = useHelpCentre();
  const limit = window.actor === actor ? window.limit : 100;
  const queryText = query.actor === actor ? query.text : '';
  const filterText = submitted.actor === actor ? submitted.text : '';
  const same = (captured: Context) => mounted.current && contextRef.current === captured && location.href === captured.url;
  const { resource, reload: retry } = useResource(
    (signal): Promise<ApiResult<ReadValue>> => {
      const captured = context;
      if (!same(captured)) return held();
      return captured.actor.client
        .call(SUPPORT_SEARCH_KB, { q: '', limit }, { signal, accept: parsesAs(helpWindow(limit)) })
        .then((answer) => (answer.ok ? { ok: true, data: { articles: answer.data, limit } } : answer));
    },
    `public-help:${keyOf(context, limit)}`,
  );
  const read = useMemo<Read>(
    () =>
      resource.status === 'loading'
        ? { context, status: 'loading' }
        : resource.status === 'ready'
          ? { context, status: 'ready', value: resource.data }
          : { context, status: 'failed', failure: resource.failure },
    [context, resource],
  );
  const visible = location.href === context.url ? read : null;
  const switchedOff = helpCentreSwitchedOff(helpCentre, visible?.status === 'failed' ? visible.failure : null);
  const settingsLoading = helpCentre.status === 'loading';
  useFocusStep([context, read], () => (visible?.status === 'failed' ? heading.current : null));

  const rendered = (article: HelpArticle) => kbArticleText(article, requestedLocale);
  const paragraphs = (article: HelpArticle) => {
    const text = rendered(article);
    if (!text.body) return [];
    return text.stored ? supportKbParagraphs(text.body) : text.body.split(/(?<=[.!?])\s+/);
  };
  const fallback = (article: HelpArticle) => {
    const text = rendered(article);
    if (text.stored) return false;
    return Boolean((text.title && text.titleLanguage !== requestedLocale) || (text.body && text.bodyLanguage !== requestedLocale));
  };
  const loaded = visible?.status === 'ready' ? visible.value : null;
  const typed = filterText.trim();
  const ranked = useResource(
    (signal): Promise<ApiResult<HelpArticle[]>> =>
      typed && loaded && !switchedOff
        ? actor.client.call(SUPPORT_SEARCH_KB, { q: typed, limit }, { signal, accept: parsesAs(helpWindow(limit)) })
        : Promise.resolve({ ok: true, data: [] }),
    `help-search:${actor.owner ?? 'public'}:${limit}:${typed}:${Boolean(loaded && !switchedOff)}`,
  );
  const textMatches = (article: HelpArticle) => {
    const text = rendered(article);
    return [text.title ?? '', text.body ?? '', article.id]
      .join(' ')
      .toLocaleLowerCase(requestedLocale)
      .includes(typed.toLocaleLowerCase(requestedLocale));
  };
  const rankedRows = ranked.resource.status === 'ready' ? ranked.resource.data : [];
  const ranking = Boolean(typed) && ranked.resource.status === 'loading';
  const rankedIds = new Set(rankedRows.map((row) => row.id));
  const articles = !loaded
    ? []
    : !typed
      ? loaded.articles
      : [...rankedRows, ...loaded.articles.filter((article) => !rankedIds.has(article.id) && textMatches(article))];
  const support = (
    <>
      <ContactSupport />
      <HostDispatch />
    </>
  );
  const retryButton = (
    <Key variant="grey" onClick={retry}>
      {t('retry')}
    </Key>
  );
  const failed = (failure: FailureResult, line: string) => (
    <div className="app-panel__body">
      <div lang="und">
        <FailureNote result={failure} />
      </div>
      <p className="app-label app-t2">{line}</p>
      <div className="app-keys">{retryButton}</div>
    </div>
  );
  const published = (article: HelpArticle) =>
    helpVersion(article) === undefined ? (
      t('publishedAnswer')
    ) : (
      <>
        {t('publishedVersion')} <span lang="zxx">{helpVersion(article)}</span>
      </>
    );
  const browse = loaded && (
    <>
      <ul className="app-answers" data-testid="help-list">
        {articles.map((row) => {
          const text = rendered(row);
          return (
            <li key={row.id} className="app-answer">
              <article data-testid="help__row">
                <h2 lang={text.titleLanguage ?? languageFor('textUnavailable')}>{text.title ?? t('textUnavailable')}</h2>
                <p lang={text.bodyLanguage ?? languageFor('bodyUnavailable')}>{paragraphs(row)[0] ?? t('bodyUnavailable')}</p>
                <p>
                  {published(row)}
                  {fallback(row) && <> · {t('englishFallback')}</>}
                </p>
                <a
                  href={helpHref(row.id)}
                  className="app-door"
                  data-testid="help-row-open"
                  aria-label={`${t('readAnswer')}: ${text.title ?? t('textUnavailable')}`}
                >
                  {t('readAnswer')} <Icon name="chev" small />
                </a>
              </article>
            </li>
          );
        })}
      </ul>
      {!articles.length && !ranking && (
        <div role="status" data-testid="help-empty">
          <DeadEnd title={t(loaded.articles.length ? 'noMatches' : 'empty')} icon="search">
            <p>{t(loaded.articles.length ? 'noMatchesBody' : 'emptyBody')}</p>
            {typed && (
              <div className="app-keys">
                <RequestEntry query={typed} found={false} contact />
              </div>
            )}
          </DeadEnd>
        </div>
      )}
      <div className="app-panel__body">
        {ranking && <Waiting label={t('searching')} />}
        {typed && ranked.resource.status === 'failed' && (
          <p className="app-label app-t2" role="status" data-testid="help-search-unranked">
            {t('searchUnranked')}
          </p>
        )}
        {typed && !ranking && (
          <p className="app-label app-t2" role="status">
            <span lang="zxx">{articles.length}</span> {t('matches')}
          </p>
        )}
        {loaded.articles.length === loaded.limit && loaded.limit < 500 && (
          <div className="app-keys">
            <Key variant="grey" onClick={() => setWindow({ actor, limit: loaded.limit + 100 })}>
              {t('loadMore')}
            </Key>
          </div>
        )}
        {loaded.articles.length === 500 && <p className="app-label app-t2">{t('maximumWindow')}</p>}
      </div>
    </>
  );
  const search = !settingsLoading && !switchedOff && (
    <form
      className="app-helphead__search"
      role="search"
      data-testid="help-search"
      onSubmit={(event) => {
        event.preventDefault();
        setSubmitted({ actor, text: queryText });
      }}
    >
      <TextField
        label={t('searchLabel')}
        type="text"
        placeholder={t('searchPlaceholder')}
        maxLength={200}
        value={queryText}
        onChange={(event) => setQuery({ actor, text: event.target.value })}
      />
      <Key variant="grey" type="submit">
        {t('search')}
      </Key>
    </form>
  );
  const room = settingsLoading ? null : switchedOff ? (
    <Panel>
      <DeadEnd title={t('switchedOffTitle')} icon="book">
        <p>{t('switchedOffBody')}</p>
      </DeadEnd>
    </Panel>
  ) : (
    <>
      <ActionRequired />
      <HelpLibraryNav />
      <Panel title={t('back')} count={loaded ? <span lang="zxx">{loaded.articles.length}</span> : undefined}>
        {visible?.status !== 'failed' && (
          <div className="app-panel__body">
            <p className="app-label app-t2" role="status">
              {loaded ? (
                <>
                  <span lang="zxx">{loaded.articles.length}</span> {t('loaded')} · {t('window')} <span lang="zxx">{loaded.limit}</span>
                </>
              ) : (
                t('loadingCatalogue')
              )}
            </p>
            {(!visible || visible.status === 'loading') && <Waiting label={t('loadingCatalogue')} />}
          </div>
        )}
        {visible?.status === 'failed' && failed(visible.failure, t('retryCatalogue'))}
        {browse}
      </Panel>
    </>
  );
  const main = at ? (
    <>
      <Panel>
        <div className="app-panel__body">
          {at === 'mule-policy' ? (
            <MulePolicyPart headingRef={part} />
          ) : at === 'learn' ? (
            <LearnPart headingRef={part} />
          ) : (
            <OfficialChannelsPart headingRef={part} />
          )}
        </div>
      </Panel>
      {room}
    </>
  ) : (
    room
  );
  const contact = settingsLoading ? undefined : switchedOff ? (
    <>
      <Panel title={t('accountChecked')}>
        <div className="app-panel__body" data-testid="help-request">
          <RequestEntry />
        </div>
      </Panel>
      {support}
    </>
  ) : (
    <>
      <Panel title={t('accountChecked')}>
        <div className="app-panel__body">
          <p className="app-label app-t2">{t('accountBoundary')}</p>
          <div className="app-keys" data-testid="help-request">
            <RequestEntry query={typed} found={!typed || !loaded || ranking || articles.length > 0} />
          </div>
        </div>
      </Panel>
      {at !== 'learn' && (
        <Panel title={t('learnTitle')}>
          <div className="app-panel__body" data-testid="help-learn">
            <p className="app-label app-t2">{t('learnBody')}</p>
            <a href="/learn" className="app-link">
              {t('learnOpen')}
            </a>
          </div>
        </Panel>
      )}
      {support}
    </>
  );
  return (
    <div data-room="help" data-testid="help" lang={languageFor('title')}>
      <div data-system="app" className="app-shell" data-testid={switchedOff ? 'help-centre-off' : undefined}>
        <div className="app-cols" aria-busy={settingsLoading || undefined}>
          <header className="app-c12 app-helphead">
            <h1 className="app-title" lang={languageFor('title')} ref={heading} tabIndex={-1}>
              {t('title')}
            </h1>
            {!switchedOff && !settingsLoading && <p className="app-t2">{t('description')}</p>}
            {settingsLoading && <Waiting />}
            {search}
          </header>
          <div className="app-c8 app-col">{main}</div>
          {contact !== undefined && <div className="app-c4 app-col">{contact}</div>}
        </div>
      </div>
    </div>
  );
}
