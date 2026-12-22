import { useRef, useState, type ReactNode } from 'react';
import { SUPPORT_GET_KB } from '@intafaced/contracts/support-customer-procedures';
import { SUPPORT_KB_NEEDS_SIGN_IN } from '@intafaced/contracts/support-kb-browse-procedures';
import { CardNote, ChooseField, DeadEnd, Icon, Key, Pairs, Pane, Panel, PhoneHead, useAppProduct, type Pair } from '@intafaced/ui/app';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-money.css';
import '@intafaced/ui/app/parts-wayin.css';
import { safeReturnTo } from '../../../app/navigation';
import { parsesAs } from '../../../shared/api';
import { useFocusStep } from '../../../shared/focus-step';
import { canonicalUiLocale, uiLocaleDescriptor } from '../../../shared/locale';
import { useResource } from '../../../shared/resource';
import { keyOf } from '../../../shared/resource-key';
import { dayDate } from '../../../shared/time';
import { useSession } from '../../session';
import { FailureNote, Waiting } from '../../more';
import { helpCopy } from '../help-copy';
import { exactHelpArticle, helpHref, helpVersion, missingHelpVersion, type HelpArticle, type HelpSelection } from '../help-guards';
import { helpCentreSwitchedOff, useHelpCentre } from '../help-centre';
import { helpCategoryHref } from '../help-library';
import { HelpFeedback } from '../HelpFeedback';
import { kbArticleText, kbBlocks, kbMinutes, type KbBlock } from '../kb-text';
import { ArticleAround, useArticleTopic } from './ArticleAround';
import { ArticleFacts } from './article-facts';
import { helpArticleCopy as copy } from './help-article-copy';
import { MONEY_ARTICLE_ID, MoneyTerms } from './MoneyTerms';
import { HelpDeskFrame, LibraryRail } from './HelpDesk';
import { helpDeskCopy } from './help-desk-copy';

const dayOf = (iso: string) => dayDate(iso);
const canonicalLanguage = (tag: string) => canonicalUiLocale(tag) ?? tag;

function languageName(code: string, inLanguage: string): string {
  const known = canonicalUiLocale(code);
  if (known && known === inLanguage) return uiLocaleDescriptor(known).nativeName;
  try {
    return new Intl.DisplayNames([inLanguage], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

const anchorOf = (index: number) => `help-part-${index}`;

function Block({ block, articleId, anchor }: { block: KbBlock; articleId: string; anchor?: string }) {
  if (block.kind === 'heading')
    return (
      <h2 className="app-head" id={anchor}>
        {block.text}
      </h2>
    );
  if (block.kind === 'steps')
    return (
      <ol className="app-article__steps">
        {block.steps.map((step, index) => (
          <li key={index}>
            <span className="app-article__n" aria-hidden="true">
              {index + 1}
            </span>
            <span>{step}</span>
          </li>
        ))}
      </ol>
    );
  if (block.kind === 'facts') return <ArticleFacts articleId={articleId} facts={block.facts} />;
  if (block.kind === 'note') return <CardNote quiet icon="alert" name={block.name} sub={block.sub || undefined} />;
  return <p>{block.text}</p>;
}

export function HelpArticleRoom({
  selection,
  switchedOff,
}: {
  selection: Exclude<HelpSelection, { kind: 'browse' }>;
  switchedOff: ReactNode;
}) {
  const { t, languageFor } = copy.useCopy();
  const help = helpCopy.useCopy();
  const { requestedLocale } = help;
  const { api, userId, session } = useSession();
  const desk = helpDeskCopy.useCopy();
  const desktop = useAppProduct() === 'desktop';
  const heading = useRef<HTMLHeadingElement | null>(null);
  const [picked, setPicked] = useState<{ id: string; code: string } | null>(null);
  const centre = useHelpCentre();
  const asked = selection.kind === 'article' ? selection : null;
  const id = asked?.id ?? null;
  const askedKey = keyOf(api, userId, session?.accessToken ?? null, id, asked?.version);
  const { resource: read, reload } = useResource(
    (signal) =>
      asked
        ? api.call(
            SUPPORT_GET_KB,
            { id: asked.id, ...(asked.version === undefined ? {} : { version: asked.version }) },
            { signal, accept: parsesAs(exactHelpArticle(asked)) },
          )
        : Promise.resolve({ ok: true as const, data: null }),
    `help-article:${askedKey}`,
  );
  const article: HelpArticle | null = read.status === 'ready' ? read.data : null;
  const gone = read.status === 'ready' && read.data === null;
  const door = useResource(
    (signal) =>
      id !== null && gone && !session
        ? api.call(SUPPORT_KB_NEEDS_SIGN_IN, { id }, { signal })
        : Promise.resolve({ ok: true as const, data: { signIn: false } }),
    `help-article-door:${askedKey}:${gone}`,
  ).resource;
  const topic = useArticleTopic(article?.id ?? null);
  const off = helpCentreSwitchedOff(centre, read.status === 'failed' ? read.failure : null);
  const waiting = centre.status === 'loading' || read.status === 'loading' || (gone && door.status === 'loading');
  useFocusStep([askedKey, waiting], () => (waiting ? null : heading.current));
  if (off) return switchedOff;

  const settings = centre.status === 'ready' ? centre.data : null;
  const offered = settings?.languages?.length ? settings.languages.map((tag) => ({ tag, code: canonicalLanguage(tag) })) : null;
  const offers = (code: string | null | undefined) => Boolean(code && offered?.some((row) => row.code === code));
  const wanted = [
    picked && picked.id === id ? picked.code : null,
    requestedLocale,
    settings?.defaultLanguage ? canonicalLanguage(settings.defaultLanguage) : null,
  ];
  const reading = offered ? (wanted.find(offers) ?? offered[0]!.code) : null;
  const locale = (reading && canonicalUiLocale(reading)) || requestedLocale;
  const text = article ? kbArticleText(article, locale) : null;
  const languages = text ? [text.bodyLanguage, text.titleLanguage].filter((tag): tag is string => Boolean(tag)).map(canonicalLanguage) : [];
  const instead = reading ? languages.find((code) => code !== reading) : undefined;
  const untranslated = !reading && text && !text.stored && languages.some((code) => code !== requestedLocale);
  const version = article ? helpVersion(article) : undefined;

  const crumbs = (
    <nav className="app-crumbs" aria-label={help.t('breadcrumbs')}>
      <a href="/help" className="app-link" data-testid="help-link">
        {t('help')}
      </a>
      {topic.status === 'ready' && topic.data && (
        <>
          <Icon name="chev" small />
          <a href={helpCategoryHref(topic.data.topic.id)} className="app-link" lang="und">
            {topic.data.topic.name}
          </a>
        </>
      )}
    </nav>
  );
  const latest = asked && (
    <Key variant="grey" href={helpHref(asked.id)}>
      {t('versionLatest')}
    </Key>
  );
  const main = waiting ? (
    <Panel>
      {crumbs}
      <div className="app-article">
        <h1 className="app-title">{help.t('loadingArticle')}</h1>
        <Waiting label={help.t('loadingArticle')} />
      </div>
    </Panel>
  ) : article && text ? (
    <Panel>
      {crumbs}
      <article className="app-article">
        <h1 className="app-title" ref={heading} tabIndex={-1} lang={text.titleLanguage ?? undefined}>
          {text.title ?? help.t('textUnavailable')}
        </h1>
        <div className="app-article__meta" data-testid="help-heading">
          {article.updatedAt && <p>{t('updated', { date: dayOf(article.updatedAt) })}</p>}
          {text.body && <p>{t('minutesRead', { count: String(kbMinutes(text.body)) })}</p>}
          {offered && reading && (
            <ChooseField
              chevron
              label={help.t('articleLanguage')}
              value={reading}
              onChange={(code) => setPicked({ id: article.id, code })}
              options={offered.map((row) => ({ value: row.code, label: languageName(row.code, row.code), lang: row.code }))}
            />
          )}
        </div>
        {reading && instead && (
          <div role="status" data-testid="help-language-fallback">
            <CardNote
              quiet
              icon="globe"
              name={help.t('languageFallback', {
                wanted: languageName(reading, requestedLocale),
                shown: languageName(instead, requestedLocale),
              })}
            />
          </div>
        )}
        {untranslated && <CardNote quiet icon="globe" name={help.t('englishFallback')} />}
        <div data-testid="help__body" className="app-article__words" lang={text.bodyLanguage ?? help.languageFor('bodyUnavailable')}>
          {text.body ? (
            kbBlocks({ body: text.body, stored: text.stored }).map((block, index) => (
              <Block key={index} block={block} articleId={article.id} anchor={anchorOf(index)} />
            ))
          ) : (
            <p>{help.t('bodyUnavailable')}</p>
          )}
        </div>
        {article.id === MONEY_ARTICLE_ID && <MoneyTerms />}
        {asked?.version !== undefined && (
          <CardNote quiet icon="clock" name={t('versionPinned')}>
            <div className="app-keys">{latest}</div>
          </CardNote>
        )}
      </article>
      {asked?.version === undefined && version !== undefined && (
        <HelpFeedback key={`${article.id}:${version}`} articleId={article.id} version={version} />
      )}
    </Panel>
  ) : read.status === 'failed' && missingHelpVersion(read.failure) ? (
    <Panel>
      <DeadEnd title={t('versionGone')} icon="book" headingLevel={1} headingRef={heading} keys={latest}>
        <p>{t('versionGoneBody')}</p>
      </DeadEnd>
    </Panel>
  ) : read.status === 'failed' ? (
    <Panel>
      {crumbs}
      <div className="app-article">
        <h1 className="app-title" ref={heading} tabIndex={-1}>
          {t('unread')}
        </h1>
        <div lang="und">
          <FailureNote result={read.failure} />
        </div>
        <div className="app-keys">
          <Key variant="grey" onClick={reload}>
            {help.t('retry')}
          </Key>
        </div>
      </div>
    </Panel>
  ) : door.status === 'ready' && door.data.signIn ? (
    <Panel>
      {crumbs}
      <section className="app-article" data-testid="help-sign-in">
        <h1 className="app-title" ref={heading} tabIndex={-1}>
          {t('lockTitle')}
        </h1>
        <CardNote icon="lock" name={t('lockBody')} />
        <div className="app-keys">
          <Key variant="lime" href={`/login?redirect=${encodeURIComponent(safeReturnTo(location.pathname + location.search))}`}>
            {t('lockAction')}
          </Key>
        </div>
      </section>
    </Panel>
  ) : (
    <Panel>
      <DeadEnd
        title={t('deadTitle')}
        icon="book"
        headingLevel={1}
        headingRef={heading}
        keys={
          <Key variant="lime" href="/help">
            {t('deadBack')}
          </Key>
        }
      >
        <p>{t('deadBody')}</p>
      </DeadEnd>
    </Panel>
  );
  if (desktop) {
    const blocks = text?.body ? kbBlocks({ body: text.body, stored: text.stored }) : [];
    const parts = blocks.flatMap((block, index) => (block.kind === 'heading' ? [{ index, text: block.text }] : []));
    const facts: Pair[] =
      article && text
        ? [
            ...(topic.status === 'ready' && topic.data
              ? [{ key: 'topic', label: desk.t('colTopic'), value: <span lang="und">{topic.data.topic.name}</span> }]
              : []),
            ...(text.body
              ? [{ key: 'read', label: desk.t('colRead'), value: t('minutesRead', { count: String(kbMinutes(text.body)) }) }]
              : []),
            ...(article.updatedAt ? [{ key: 'updated', label: desk.t('updatedRow'), value: dayOf(article.updatedAt) }] : []),
            ...(version !== undefined ? [{ key: 'version', label: desk.t('versionRow'), value: String(version) }] : []),
            ...(offered ? [{ key: 'languages', label: desk.t('languagesRow'), value: String(offered.length) }] : []),
          ]
        : [];
    const meta = (
      <>
        {parts.length > 0 && (
          <Pane title={desk.t('onThisPage')}>
            <ul className="help-toc">
              {parts.map((part) => (
                <li key={part.index}>
                  <a href={`#${anchorOf(part.index)}`}>{part.text}</a>
                </li>
              ))}
            </ul>
          </Pane>
        )}
        {facts.length > 0 && (
          <Pane title={desk.t('aboutAnswer')}>
            <Pairs items={facts} />
          </Pane>
        )}
      </>
    );
    return (
      <HelpDeskFrame
        rail={<LibraryRail place={{ kind: 'article', id: article?.id ?? '', section: article?.sectionId ?? null }} />}
        side={
          <>
            {(parts.length > 0 || facts.length > 0) && <div className="help-side-meta">{meta}</div>}
            <ArticleAround id={article?.id ?? null} title={text?.title ?? null} topic={topic} locale={locale} />
          </>
        }
        busy={waiting}
      >
        <div className="help-read help-read--article">
          {main}
          {(parts.length > 0 || facts.length > 0) && (
            <aside className="help-read__aside" aria-label={desk.t('aboutAnswer')}>
              {meta}
            </aside>
          )}
        </div>
      </HelpDeskFrame>
    );
  }
  return (
    <div data-room="help" data-testid="help" lang={languageFor('help')}>
      {userId && <PhoneHead title={t('help')} back={{ href: '/help', label: t('deadBack') }} />}
      <div data-system="app" className="app-shell">
        <div className="app-cols" aria-busy={waiting || undefined}>
          <div className="app-c8 app-col">{main}</div>
          <ArticleAround id={article?.id ?? null} title={text?.title ?? null} topic={topic} locale={locale} />
        </div>
      </div>
    </div>
  );
}
