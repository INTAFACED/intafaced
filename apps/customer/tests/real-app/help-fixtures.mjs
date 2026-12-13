import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * TEST: what svc-support, svc-notify answer Help for the look gate's account. The topics and their answers are the ones a
 * new support database holds (its own migration), never a second copy of the words.
 */
const SQL = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../../../../services/svc-support/drizzle/20261213020000_help_topics.sql'),
  'utf8',
);
const TEXT = "'((?:[^']|'')*)'";
const words = (value) => value.replaceAll("''", "'");
const part = (from, to) => SQL.slice(SQL.indexOf(from), SQL.indexOf(to, SQL.indexOf(from)));
const all = (text, pattern) => [...text.matchAll(new RegExp(pattern, 'g'))];

const categories = all(part('INSERT INTO "support"."kb_categories"', 'ON CONFLICT'), `\\(${TEXT}, ${TEXT}, (\\d+),`);
const sections = all(part('INSERT INTO "support"."kb_sections"', 'ON CONFLICT'), `\\(${TEXT}, ${TEXT}, ${TEXT}, (\\d+),`);
const written = all(
  part('INSERT INTO "support"."kb_article_versions"', 'ON CONFLICT'),
  `\\(${TEXT}, 1, ${TEXT}, ${TEXT}, ${TEXT}, ${TEXT}, 'en', ${TEXT}, ${TEXT}\\)`,
);
const filed = all(part('WITH "shelf"', 'INSERT INTO'), `\\(${TEXT}, ${TEXT}\\)`);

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
  ...written.map(([, id, titleKey, bodyKey, , sectionId, title, body]) => ({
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
  ...filed.map(([, id, sectionId]) => ({
    id,
    titleKey: `support.kb.${PLATFORM_KEYS[id]}.title`,
    bodyKey: `support.kb.${PLATFORM_KEYS[id]}.body`,
    revision: 2,
    published: true,
    sectionId,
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
  body: `TEST ${subject}`,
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
        name: 'TEST App',
        group: null,
        source: 'TEST probe',
        state: 'operational',
        basis: 'reading',
        reading: { state: 'operational', observedAt: ago(1), source: 'TEST probe' },
        incidentId: null,
        uptime: [],
      },
    ],
    incidents: [],
  }),
});
