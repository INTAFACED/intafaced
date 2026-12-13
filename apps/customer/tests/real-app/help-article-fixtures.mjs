import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** TEST: what svc-support adds for one help article, over Help's own answers: the drawn words (version 2, read from the migration
 *  that publishes them), the day, the article's topic and the languages Help is offered in. */
const SQL = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../../../../services/svc-support/drizzle/20261213030000_help_answers_drawn.sql'),
  'utf8',
);
const drawn = new Map([...SQL.matchAll(/^\('([\w-]+)', \$help\$([\s\S]*?)\$help\$\)/gm)].map(([, id, body]) => [id, body]));

export const helpArticleCalls = (help) => {
  const asRead = (row) =>
    row && {
      ...row,
      ...(drawn.has(row.id) ? { revision: 2, body: drawn.get(row.id) } : {}),
      version: drawn.has(row.id) ? 2 : row.revision,
      updatedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    };
  const all = () => help['support:kbPopular']().map(asRead);
  return {
    'support:getKb': (input) => asRead(help['support:getKb'](input)),
    'support:kbPopular': (input) => help['support:kbPopular'](input).map(asRead),
    'support:kbNeedsSignIn': () => ({ signIn: false }),
    'support:helpCentre': () => ({ ...help['support:helpCentre'](), defaultLanguage: 'en', languages: ['en', 'es', 'fr'] }),
    'support:kbTopic': ({ id, limit = 4 } = {}) => {
      const sectionId = all().find((row) => row.id === id)?.sectionId;
      const topic = help['support:kbLibrary']().categories.find((row) => row.sections.some((section) => section.id === sectionId));
      if (!topic) return null;
      const order = topic.sections.map((section) => section.id);
      const articles = all()
        .filter((row) => order.includes(row.sectionId))
        .toSorted((a, b) => order.indexOf(a.sectionId) - order.indexOf(b.sectionId));
      return {
        topic: { id: topic.id, name: topic.name },
        count: articles.length,
        articles: articles.filter((row) => row.id !== id).slice(0, limit),
      };
    },
  };
};
