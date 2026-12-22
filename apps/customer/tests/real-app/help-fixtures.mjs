import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * TEST: what svc-support, svc-notify answer Help for the look gate's account. The topics and their answers are the ones a
 * new support database holds (its own migration), never a second copy of the words.
 */
const SQL = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../../../../services/svc-support/drizzle/20261213060000_contact_reply_time.sql'),
  'utf8',
);
const TEXT = "'((?:[^']|'')*)'";
const words = (value) => value.replaceAll("''", "'");
const rowsOf = (table, pattern) => {
  const from = SQL.indexOf(`INSERT INTO support.${table} `);
  const rows = [...SQL.slice(from, SQL.indexOf(';\n\n', from)).matchAll(new RegExp(pattern, 'g'))];
  if (rows.length === 0) throw new Error(`no ${table} rows read from svc-support's starting schema`);
  return rows;
};

const categories = rowsOf('kb_categories', `\\(${TEXT}, ${TEXT}, (\\d+),`);
const sections = rowsOf('kb_sections', `\\(${TEXT}, ${TEXT}, ${TEXT}, (\\d+),`);
const version = (n, text, language) =>
  `\\(${TEXT}, ${n}, ${TEXT}, ${TEXT}, (?:NULL|${TEXT}), (?:NULL|${TEXT}), 'public', ${text}, ${text}, ${language}, ${TEXT}, false`;
const written = rowsOf('kb_article_versions', version(1, TEXT, "'en'"));
export const drawn = new Map(rowsOf('kb_article_versions', version(2, TEXT, "'en'")).map(([, id, , , , , , body]) => [id, words(body)]));
const filed = new Map(rowsOf('kb_article_versions', version(2, 'NULL', 'NULL')).map((row) => [row[1], row.at(-1)]));

const PLATFORM_KEYS = {
  'kb-account-access': 'account_access',
  'kb-security-basics': 'security_basics',
  'kb-orders-status': 'orders_status',
  'kb-deposit-withdraw-honest': 'deposit_withdraw',
  'kb-paper-vs-live': 'paper_vs_live',
  'kb-security-scam-tactics': 'scam_tactics',
  'kb-security-spoofed-sms': 'spoofed_sms',
  'kb-security-dusting': 'dusting',
  'kb-security-email-compromise': 'email_compromise',
};
const MOST_OPENED = [
  'kb-deposit-trading',
  'kb-withdraw',
  'kb-order-fees',
  'kb-two-factor',
  'kb-liquidation-price',
  'kb-official-addresses',
];

const articles = [
  ...written.map(([, id, titleKey, bodyKey, , , title, body, sectionId]) => ({
    id,
    titleKey,
    bodyKey,
    revision: 1,
    published: true,
    title: words(title),
    body: words(body),
    language: 'en',
    sectionId,
  })),
  ...Object.entries(PLATFORM_KEYS).map(([id, key]) => ({
    id,
    titleKey: `support.kb.${key}.title`,
    bodyKey: `support.kb.${key}.body`,
    revision: 2,
    published: true,
    sectionId: filed.get(id),
  })),
];
const place = (id) => (MOST_OPENED.includes(id) ? MOST_OPENED.indexOf(id) : MOST_OPENED.length);
const popular = articles.toSorted((a, b) => place(a.id) - place(b.id));

const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const request = (userId, seed, subject, status, customerStatus, minutes) => ({
  id: `${seed}-4821-4821-8821-482148214821`,
  userId,
  category: 'account',
  subject,
  body: subject,
  status,
  assigneeId: null,
  customerStatus,
  createdAt: ago(minutes + 600),
  updatedAt: ago(minutes),
});

export const helpCalls = (owner) => ({
  'support:kbPopular': ({ limit = 500 } = {}) => popular.slice(0, limit),
  'support:searchKb': ({ q = '', limit = 100 } = {}) =>
    popular.filter((row) => `${row.title ?? row.id} ${row.body ?? ''}`.toLowerCase().includes(q.toLowerCase())).slice(0, limit),
  'support:getKb': ({ id } = {}) => articles.find((row) => row.id === id) ?? null,
  'support:kbLibrary': () => ({
    categories: categories.map(([, id, name, position]) => ({
      id,
      name,
      position: Number(position),
      sections: sections
        .filter(([, , categoryId]) => categoryId === id)
        .map(([, sectionId, categoryId, sectionName, at]) => ({
          id: sectionId,
          categoryId,
          name: sectionName,
          position: Number(at),
          articleCount: articles.filter((row) => row.sectionId === sectionId).length,
        })),
    })),
  }),
  'support:helpCentre': () => ({
    name: null,
    address: null,
    defaultLanguage: null,
    languages: null,
    setupMode: null,
    theme: null,
    published: true,
    revision: 0,
    updatedAt: null,
  }),
  'support:contactChannels': () => ({ email: null, phone: null, chatHours: null, replyTime: null, revision: 0, updatedAt: null }),
  'support:officialChannels': () => ({ published: true, test: true, domains: ['intafaced.com'], senders: [], channels: [] }),
  'support:listMine': () => [
    request(owner, '7a2c4821', 'Deposit not showing', 'pending', 'awaiting_reply', 25),
    request(owner, '3b8d4821', 'Change the email on my account', 'resolved', 'solved', 60 * 24 * 10),
  ],
  'notify:statusPage.read': () => ({
    asOf: ago(0),
    revision: 1,
    settings: { componentCap: null, stalenessSeconds: 300, uptimeDays: null, challengeBits: null, subscribeRatePerHour: null },
    overall: 'operational',
    components: [
      {
        id: 'app',
        name: 'Demo app',
        group: null,
        source: 'Demo probe',
        state: 'operational',
        basis: 'reading',
        reading: { state: 'operational', observedAt: ago(1), source: 'Demo probe' },
        incidentId: null,
        uptime: [],
      },
    ],
    incidents: [],
  }),
});
