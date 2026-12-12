import { useMemo, useRef, useState } from 'react';
import { parsesAs, type ApiClient, type ApiResult } from '../../shared/api';
import { SUPPORT_GET_KB, SUPPORT_SEARCH_KB } from '@intafaced/contracts/support-customer-procedures';
import { ChooseField, DeadEnd, Icon, Key, Panel, TextField } from '@intafaced/ui/app';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-wayin.css';
import { useLocation } from '../../app/location';
import { safeReturnTo } from '../../app/navigation';
import { held, useResource } from '../../shared/resource';
import { keyOf } from '../../shared/resource-key';
import { useMounted } from '../../shared/outside';
import { useFocusStep } from '../../shared/focus-step';
import { useSession } from '../session';
import { helpCopy as copy } from './help-copy';
import { exactHelpArticle, helpHref, helpSelection, helpVersion, helpWindow, missingHelpVersion, type HelpArticle } from './help-guards';
import { ContactSupport } from './help/ContactSupport';
import { HelpFeedback } from './HelpFeedback';
import { HostDispatch } from './HostDispatch';
import { ActionRequired, RequestEntry } from './HelpFrontDoor';
import { helpCentreSwitchedOff, useHelpCentre } from './help-centre';
import { HelpLibraryNav } from './HelpLibrary';
import { kbArticleText } from './kb-text';
import { MONEY_ARTICLE_ID, MoneyTerms } from './help/MoneyTerms';
import { canonicalUiLocale, uiLocaleDescriptor } from '../../shared/locale';
import { supportKbParagraphs } from '@intafaced/contracts/support-kb-library';
import { FailureNote, LearnPart, Waiting } from '../more';
import { MulePolicyPart } from './help/MulePolicyRoom';
import { OfficialChannelsPart } from './help/OfficialChannelsRoom';
import { GetAppPart } from './help/GetAppPart';
import type { HelpPart } from './help/help-part';

type Actor = { client: ApiClient; owner: string | null; token: string | null };
type Context = { actor: Actor; url: string };
type FailureResult = Extract<ApiResult<unknown>, { ok: false }>;
type ReadValue = { kind: 'browse'; articles: HelpArticle[]; limit: number } | { kind: 'article'; article: HelpArticle | null };
type Read = { context: Context } & (
  { status: 'loading' | 'invalid' } | { status: 'failed'; failure: FailureResult } | { status: 'ready'; value: ReadValue }
);

export function PublicHelp({ at }: { at?: HelpPart } = {}) {
  useLocation();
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
  const selection = at ? ({ kind: 'browse' } as const) : helpSelection(location.pathname, location.search);
  const mounted = useMounted(),
    heading = useRef<HTMLHeadingElement | null>(null),
    part = useRef<HTMLHeadingElement | null>(null);
  useFocusStep([at], () => part.current);
  const [query, setQuery] = useState({ actor, text: '' }),
    [submitted, setSubmitted] = useState({ actor, text: '' });
  const [window, setWindow] = useState({ actor, limit: 100 });
  const [picked, setPicked] = useState<{ id: string; code: string } | null>(null);
  const helpCentre = useHelpCentre();
  const settings = helpCentre.status === 'ready' ? helpCentre.data : null;
  const offered = settings?.languages?.length ? settings.languages.map((tag) => ({ tag, code: canonicalLanguage(tag) })) : null;
  const pickedHere = picked && selection.kind === 'article' && picked.id === selection.id ? picked.code : null;
  const offers = (code: string | null | undefined) => Boolean(code && offered?.some((row) => row.code === code));
  const defaultCode = settings?.defaultLanguage ? canonicalLanguage(settings.defaultLanguage) : null;
  const reading = !offered
    ? null
    : offers(pickedHere)
      ? pickedHere!
      : offers(requestedLocale)
        ? requestedLocale
        : offers(defaultCode)
          ? defaultCode!
          : offered[0]!.code;
  const readingLocale = (selection.kind === 'article' && reading && canonicalUiLocale(reading)) || requestedLocale;
  const limit = window.actor === actor ? window.limit : 100;
  const queryText = query.actor === actor ? query.text : '';
  const filterText = submitted.actor === actor ? submitted.text : '';
  const browseLimit = selection.kind === 'browse' ? limit : 0;
  const same = (captured: Context) => mounted.current && contextRef.current === captured && location.href === captured.url;
  const { resource, reload: retry } = useResource(
    (signal): Promise<ApiResult<ReadValue>> => {
      const captured = context;
      if (!same(captured) || selection.kind === 'invalid') return held();
      if (selection.kind === 'article')
        return captured.actor.client
          .call(
            SUPPORT_GET_KB,
            { id: selection.id, ...(selection.version === undefined ? {} : { version: selection.version }) },
            { signal, accept: parsesAs(exactHelpArticle(selection)) },
          )
          .then((answer) => (answer.ok ? { ok: true, data: { kind: 'article', article: answer.data } } : answer));
      return captured.actor.client
        .call(SUPPORT_SEARCH_KB, { q: '', limit }, { signal, accept: parsesAs(helpWindow(limit)) })
        .then((answer) => (answer.ok ? { ok: true, data: { kind: 'browse', articles: answer.data, limit } } : answer));
    },
    `public-help:${keyOf(context, selection.kind, browseLimit)}`,
  );
  const read = useMemo<Read>(
    () =>
      selection.kind === 'invalid'
        ? { context, status: 'invalid' }
        : resource.status === 'loading'
          ? { context, status: 'loading' }
          : resource.status === 'ready'
            ? { context, status: 'ready', value: resource.data }
            : { context, status: 'failed', failure: resource.failure },
    [context, selection.kind, resource],
  );
  const visible = location.href === context.url ? read : null;
  const switchedOff = helpCentreSwitchedOff(helpCentre, visible?.status === 'failed' ? visible.failure : null);
  const settingsLoading = helpCentre.status === 'loading';
  useFocusStep([context, read], () => (visible && (selection.kind !== 'browse' || visible.status === 'failed') ? heading.current : null));

  const rendered = (article: HelpArticle) => kbArticleText(article, readingLocale);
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
  const shownInstead = (article: HelpArticle) => {
    if (!reading) return null;
    const text = rendered(article);
    const languages = [text.bodyLanguage, text.titleLanguage].filter((tag): tag is string => Boolean(tag)).map(canonicalLanguage);
    return languages.find((code) => code !== reading) ?? null;
  };
  const loaded = visible?.status === 'ready' && visible.value.kind === 'browse' ? visible.value : null;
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
  const article = visible?.status === 'ready' && visible.value.kind === 'article' ? visible.value.article : null;
  const missing =
    selection.kind === 'article' && selection.version !== undefined && visible?.status === 'failed' && missingHelpVersion(visible.failure);
  const invalid = selection.kind === 'invalid';
  const readyNull = visible?.status === 'ready' && visible.value.kind === 'article' && visible.value.article === null;
  const title = switchedOff
    ? t('title')
    : invalid
      ? t('invalid')
      : selection.kind === 'browse'
        ? t('title')
        : article
          ? (rendered(article).title ?? t('textUnavailable'))
          : missing
            ? t('versionMissing')
            : readyNull
              ? t('notReturned')
              : visible?.status === 'failed'
                ? t('unavailable')
                : t('loadingArticle');
  const instead = article && !switchedOff ? shownInstead(article) : null;
  const titleLanguage =
    article && !switchedOff ? (rendered(article).titleLanguage ?? languageFor('textUnavailable')) : languageFor('title');
  const original = selection.kind === 'article' && (
    <div className="app-panel__body" data-testid="help-original">
      <p className="app-label app-t2">{t('requestedArticle')}</p>
      <p lang="und" className="app-label" data-testid="help-private">
        {selection.id}
      </p>
      <p className="app-label app-t2">
        {selection.version === undefined ? (
          t('latestRequested')
        ) : (
          <>
            {t('requestedVersion')} <span lang="zxx">{selection.version}</span>
          </>
        )}
      </p>
    </div>
  );
  const support = (articleRecovery = false) => (
    <>
      <ContactSupport />
      {!articleRecovery && <HostDispatch />}
      {articleRecovery && (
        <Panel>
          <div className="app-panel__body">
            <a href="/findPwd" className="app-link" data-testid="help-link">
              {t('recovery')}
            </a>
          </div>
        </Panel>
      )}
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
  const meta = !settingsLoading && !switchedOff && (selection.kind !== 'browse' || article) && (
    <>
      {selection.kind !== 'browse' && (
        <nav className="app-crumbs" aria-label={t('breadcrumbs')}>
          <a href="/help" className="app-link" data-testid="help-link">
            {t('back')}
          </a>
        </nav>
      )}
      {article && (
        <div className="app-art__meta" data-testid="help-heading">
          <p>{published(article)} </p>
          {offered && reading && (
            <>
              <ChooseField
                label={t('articleLanguage')}
                value={reading}
                onChange={(code) => setPicked({ id: article.id, code })}
                options={offered.map((row) => ({ value: row.code, label: languageName(row.code, row.code), lang: row.code }))}
              />
              {instead && (
                <p role="status" data-testid="help-language-fallback">
                  {t('languageFallback', {
                    wanted: languageName(reading, requestedLocale),
                    shown: languageName(instead, requestedLocale),
                  })}
                </p>
              )}
            </>
          )}
          {!offered && fallback(article) && <p>{t('englishFallback')}</p>}
        </div>
      )}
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
                  href={helpHref(row.id, helpVersion(row))}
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
  const search = selection.kind === 'browse' && !settingsLoading && !switchedOff && (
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
  ) : invalid ? (
    <Panel>
      <div className="app-panel__body">
        <p>{t('invalidBody')}</p>
        <a href="/help" className="app-link" data-testid="help-link">
          {t('browse')}
        </a>
      </div>
    </Panel>
  ) : selection.kind === 'browse' ? (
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
  ) : (
    <Panel>
      {meta}
      {!article && original}
      <div className="app-panel__body">
        {(!visible || visible.status === 'loading') && <Waiting label={t('loadingArticle')} />}
        {article && (
          <>
            <article
              data-testid="help__body"
              className="app-art__words"
              lang={rendered(article).bodyLanguage ?? languageFor('bodyUnavailable')}
            >
              {rendered(article).body ? (
                paragraphs(article).map((paragraph, index) => <p key={index}>{paragraph}</p>)
              ) : (
                <p>{t('bodyUnavailable')}</p>
              )}
            </article>
            {article.id === MONEY_ARTICLE_ID && <MoneyTerms />}
            {selection.version !== undefined && (
              <div className="app-panel__body">
                <a href={helpHref(selection.id)} className="app-link" data-testid="help-link">
                  {t('readLatest')}
                </a>
                <p className="app-label app-t2">{t('latestBoundary')}</p>
              </div>
            )}
          </>
        )}
        {missing && (
          <>
            <p className="app-label app-t2">{t('versionMissingBody')}</p>
            <section className="app-note">
              <h2 className="app-head">{t('latestTitle')}</h2>
              <p>{t('latestBody')}</p>
              <div className="app-keys">
                <a href={helpHref(selection.id)} className="app-key">
                  {t('readLatestShort')}
                </a>
              </div>
            </section>
            <p className="app-label app-t2">{t('resultBoundary')}</p>
          </>
        )}
        {visible?.status === 'failed' && !missing && failed(visible.failure, t('retryArticle'))}
        {readyNull && (
          <>
            <p className="app-label app-t2">{t('notReturnedBody')}</p>
            {!session && (
              <section className="app-note" role="status" data-testid="help-sign-in">
                <h2 className="app-head">{t('signInTitle')}</h2>
                <p>{t('signInBody')}</p>
                <div className="app-keys">
                  <a className="app-key" href={`/login?redirect=${encodeURIComponent(safeReturnTo(location.pathname + location.search))}`}>
                    {t('signInAction')}
                  </a>
                </div>
              </section>
            )}
            {selection.version !== undefined && (
              <a href={helpHref(selection.id)} className="app-link" data-testid="help-link">
                {t('readLatest')}
              </a>
            )}
          </>
        )}
      </div>
      {article && selection.version === undefined && helpVersion(article) !== undefined && (
        <div className="app-vote">
          <HelpFeedback key={`${article.id}:${helpVersion(article)}`} articleId={article.id} version={helpVersion(article)!} />
        </div>
      )}
    </Panel>
  );
  const main = at ? (
    <>
      <Panel>
        <div className="app-panel__body">
          {at === 'mule-policy' ? (
            <MulePolicyPart headingRef={part} />
          ) : at === 'learn' ? (
            <LearnPart headingRef={part} />
          ) : at === 'get-app' ? (
            <GetAppPart headingRef={part} />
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
      {support()}
    </>
  ) : invalid ? (
    support()
  ) : selection.kind === 'browse' ? (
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
      {at !== 'get-app' && (
        <Panel title={t('appTitle')}>
          <div className="app-panel__body" data-testid="help-app">
            <p className="app-label app-t2">{t('appBody')}</p>
            <a href="/app" className="app-link">
              {t('appOpen')}
            </a>
          </div>
        </Panel>
      )}
      {support()}
    </>
  ) : article ? (
    support(true)
  ) : missing ? (
    <ContactSupport />
  ) : visible?.status === 'failed' || readyNull ? (
    support()
  ) : undefined;
  return (
    <div data-room="help" data-testid="help" lang={languageFor('title')}>
      <div data-system="app" className="app-shell" data-testid={switchedOff ? 'help-centre-off' : undefined}>
        <div className="app-cols" aria-busy={settingsLoading || undefined}>
          <header className="app-c12 app-helphead">
            <h1 className="app-title" lang={titleLanguage} ref={heading} tabIndex={-1}>
              {title}
            </h1>
            {selection.kind === 'browse' && !switchedOff && !settingsLoading && <p className="app-t2">{t('description')}</p>}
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

function canonicalLanguage(tag: string): string {
  return canonicalUiLocale(tag) ?? tag;
}

function languageName(code: string, inLanguage: string): string {
  const known = canonicalUiLocale(code);
  if (known && known === inLanguage) return uiLocaleDescriptor(known).nativeName;
  try {
    return new Intl.DisplayNames([inLanguage], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}
