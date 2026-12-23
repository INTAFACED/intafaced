import { SUPPORT_KB_LIBRARY } from '@intafaced/contracts/support-desk-settings-procedures';
import type { IconName } from '@intafaced/ui/app';
import type { ApiResult } from '../../../shared/api';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { useTradingAddress, useVenueApi } from '../../trade';
import type { HelpArticle } from '../help-guards';
import { helpWordsHeld, matchHelp, type HelpText } from '../help-match';
import { betaWords, kbArticleText, kbMinutes } from '../kb-text';

export type Topic = { id: string; name: string; sections: readonly { id: string; name: string }[] };
export type Answer = { article: HelpArticle; title: string | null; language: string | undefined; minutes: number; topic: Topic | null };
export type Person = 'new' | 'funded' | 'trading';

const TOPIC_ICONS: Readonly<Record<string, IconName>> = {
  'getting-started': 'start',
  'deposits-withdrawals': 'deposit',
  'trading-desk': 'trade',
  'your-wallet': 'wallet',
  'account-security': 'shield',
  'fees-limits': 'fees',
};
const TRADING_TOPIC = 'trading-desk';

export const topicIcon = (id: string): IconName => TOPIC_ICONS[id] ?? 'book';

export const sectionLine = (topic: Topic): string =>
  topic.sections.map(({ name }, index) => (index === 0 ? name : name.replace(/^./u, (first) => first.toLocaleLowerCase()))).join(', ');

export function answerOf(article: HelpArticle, topics: readonly Topic[]): Answer {
  const text = kbArticleText(article);
  return {
    article,
    title: text.title ?? null,
    language: text.titleLanguage ?? undefined,
    minutes: kbMinutes(text.body ?? ''),
    topic: topics.find((topic) => topic.sections.some((section) => section.id === article.sectionId)) ?? null,
  };
}

const named = <T extends { name: string }>(row: T): T => ({ ...row, name: betaWords(row.name) });

export function useTopics() {
  const { api, userId } = useSession();
  return useResource(
    async (signal) => {
      const read = await api.call(SUPPORT_KB_LIBRARY, undefined, { signal });
      if (!read.ok) return read;
      const categories = read.data.categories.map((topic) => ({ ...named(topic), sections: topic.sections.map(named) }));
      return { ok: true as const, data: { ...read.data, categories } };
    },
    `help-library:${userId ?? 'public'}`,
  );
}

const textOf = (answer: Answer): HelpText => ({
  title: answer.title,
  topic: answer.topic?.name,
  body: kbArticleText(answer.article).body,
});
export const matchingAnswers = (answers: readonly Answer[], query: string): Answer[] => matchHelp(answers, query, textOf);
export const wordsHeld = (query: string, answer: Answer): string => helpWordsHeld(query, textOf(answer)).join(' ');

export function answersFor(person: Person | null, answers: readonly Answer[], topics: readonly Topic[]): Answer[] {
  if (person === 'new') {
    const first = topics.flatMap((topic) => answers.find((answer) => answer.topic?.id === topic.id) ?? []);
    return [...first, ...answers.filter((answer) => !first.includes(answer))];
  }
  if (person === 'trading') {
    const desk = answers.filter((answer) => answer.topic?.id === TRADING_TOPIC);
    return [...desk, ...answers.filter((answer) => !desk.includes(answer))];
  }
  return [...answers];
}

export function usePerson(): Person | null {
  const { userId } = useSession();
  const venue = useVenueApi();
  const owner = useTradingAddress();
  const { resource } = useResource(
    async (signal): Promise<ApiResult<Person | null>> => {
      if (!userId) return { ok: true, data: null };
      if (!owner) return { ok: true, data: 'new' };
      const [positions, balances] = await Promise.all([venue.positions(owner, signal), venue.balances(owner, signal)]);
      if (!positions.ok) return positions;
      if (!balances.ok) return balances;
      if (positions.data.value.length > 0) return { ok: true, data: 'trading' };
      return { ok: true, data: balances.data.value.some((row) => /[1-9]/.test(row.total)) ? 'funded' : 'new' };
    },
    `help-person:${userId ?? 'public'}:${owner ?? 'none'}`,
  );
  return resource.status === 'ready' ? resource.data : null;
}
