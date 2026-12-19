import { SUPPORT_KB_TOPIC } from '@intafaced/contracts/support-kb-browse-procedures';
import { SUPPORT_KB_POPULAR, SUPPORT_LIST_MINE } from '@intafaced/contracts/support-customer-procedures';
import { SUPPORT_KB_LIBRARY } from '@intafaced/contracts/support-desk-settings-procedures';
import { Icon, OnlyOn, Panel, PanelLink, Row, Rows, Skel } from '@intafaced/ui/app';
import type { UiLocale } from '../../../shared/i18n';
import { useResource, type Resource } from '../../../shared/resource';
import { useSession } from '../../session';
import { isHiddenPath } from '../../../app/feature-registry';
import { HIDDEN_FEATURE_ARTICLES, SUPPORT_TICKETS_HREF, customerStatus, supportNewHref } from '../../more';
import { helpHref, type HelpArticle } from '../help-guards';
import { helpCategoryHref } from '../help-library';
import { kbArticleText, kbMinutes } from '../kb-text';
import { helpArticleCopy as copy } from './help-article-copy';

const IN_TOPIC = 4;
const POPULAR = 3;
const REQUESTS = 200;

export type ArticleTopic = { topic: { id: string; name: string }; count: number; articles: HelpArticle[] } | null;

const shownHere = (article: HelpArticle) => !(isHiddenPath('/uc/recharge') && HIDDEN_FEATURE_ARTICLES.has(article.id));

export function useArticleTopic(id: string | null): Resource<ArticleTopic> {
  const { api, userId } = useSession();
  return useResource(
    (signal) =>
      id === null
        ? Promise.resolve({ ok: true as const, data: null })
        : api.call(SUPPORT_KB_TOPIC, { id, limit: IN_TOPIC + HIDDEN_FEATURE_ARTICLES.size }, { signal }),
    `help-article-topic:${userId ?? 'public'}:${id ?? ''}`,
  ).resource;
}

function AnswerRow({
  article,
  topic,
  locale,
  book = false,
}: {
  article: HelpArticle;
  topic?: string | null;
  locale: UiLocale;
  book?: boolean;
}) {
  const { t } = copy.useCopy();
  const text = kbArticleText(article, locale);
  const minutes = t('minutes', { count: String(kbMinutes(text.body ?? '')) });
  return (
    <li>
      <Row
        lead={book ? <Icon name="book" small /> : undefined}
        name={<span lang={text.titleLanguage ?? undefined}>{text.title ?? article.id}</span>}
        sub={topic ? `${topic} · ${minutes}` : minutes}
        href={helpHref(article.id)}
        chevron
      />
    </li>
  );
}

function InTopic({ read, locale }: { read: Resource<ArticleTopic>; locale: UiLocale }) {
  const { t } = copy.useCopy();
  if (read.status !== 'ready' || !read.data) return null;
  const { topic } = read.data;
  const shown = read.data.articles.filter(shownHere);
  const count = read.data.count - (read.data.articles.length - shown.length);
  const articles = shown.slice(0, IN_TOPIC);
  return (
    <Panel
      surface="ledger"
      title={t('topic', { topic: topic.name })}
      count={String(count)}
      action={<PanelLink href={helpCategoryHref(topic.id)}>{t('topicAll')}</PanelLink>}
      testId="help-article-topic"
    >
      {articles.length === 0 ? (
        <div className="app-panel__body">
          <p className="app-label app-t2">{t('topicOnly')}</p>
        </div>
      ) : (
        <Rows>
          {articles.map((article) => (
            <AnswerRow key={article.id} article={article} locale={locale} />
          ))}
        </Rows>
      )}
    </Panel>
  );
}

function Stuck({ title }: { title: string | null }) {
  const { t } = copy.useCopy();
  const { api, userId } = useSession();
  const mine = useResource(
    (signal) =>
      userId
        ? api.call(SUPPORT_LIST_MINE, { limit: REQUESTS }, { signal, accept: (rows) => rows.every((row) => row.userId === userId) })
        : Promise.resolve({ ok: true as const, data: [] }),
    `help-article-requests:${userId ?? ''}`,
  ).resource;
  const open = mine.status === 'ready' ? mine.data.filter((row) => customerStatus(row) !== 'solved').length : null;
  return (
    <Panel surface="ledger" title={t('stuck')} testId="help-article-stuck">
      <Rows>
        <li>
          <Row
            lead={<Icon name="chat" small />}
            name={t('send')}
            sub={t(userId && title ? 'sendNamed' : 'sendGuest')}
            href={userId && title ? supportNewHref(title) : '/support/new'}
            chevron
          />
        </li>
        {userId && (
          <li>
            <Row
              size="one"
              lead={<Icon name="receipt" small />}
              name={t('mine')}
              trailing={
                open === null ? undefined : (
                  <span className="app-label app-t2">{open === 0 ? t('mineNone') : t('mineOpen', { count: String(open) })}</span>
                )
              }
              href={SUPPORT_TICKETS_HREF}
              chevron
            />
          </li>
        )}
      </Rows>
    </Panel>
  );
}

function Popular({ current, locale }: { current: string | null; locale: UiLocale }) {
  const { t } = copy.useCopy();
  const { api, userId } = useSession();
  const read = useResource(
    (signal) => api.call(SUPPORT_KB_POPULAR, { limit: POPULAR + 1 + HIDDEN_FEATURE_ARTICLES.size }, { signal }),
    `help-popular:${userId ?? 'public'}`,
  ).resource;
  const library = useResource(
    (signal) => api.call(SUPPORT_KB_LIBRARY, undefined, { signal }),
    `help-popular-topics:${userId ?? 'public'}`,
  ).resource;
  const topics = library.status === 'ready' ? library.data.categories : [];
  const topicOf = (article: HelpArticle) =>
    topics.find((topic) => topic.sections.some((section) => section.id === article.sectionId))?.name ?? null;
  const answers =
    read.status === 'ready' ? read.data.filter((article) => article.id !== current && shownHere(article)).slice(0, POPULAR) : [];
  if (read.status === 'ready' && answers.length === 0) return null;
  return (
    <OnlyOn on="desktop">
      <div>
        <Panel surface="ledger" title={t('popular')} testId="help-article-popular">
          {read.status === 'loading' ? (
            <Skel rows={POPULAR} label={t('reading')} />
          ) : read.status === 'failed' ? (
            <div className="app-panel__body">
              <p className="app-label app-t2">{t('unreadTopic')}</p>
            </div>
          ) : (
            <Rows>
              {answers.map((article) => (
                <AnswerRow key={article.id} article={article} topic={topicOf(article)} locale={locale} book />
              ))}
            </Rows>
          )}
        </Panel>
      </div>
    </OnlyOn>
  );
}

export function ArticleAround({
  id,
  title,
  topic,
  locale,
}: {
  id: string | null;
  title: string | null;
  topic: Resource<ArticleTopic>;
  locale: UiLocale;
}) {
  return (
    <div className="app-c4 app-col">
      <InTopic read={topic} locale={locale} />
      <Stuck title={title} />
      <Popular current={id} locale={locale} />
    </div>
  );
}
