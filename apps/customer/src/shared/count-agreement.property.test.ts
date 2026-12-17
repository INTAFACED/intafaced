import { readFileSync, writeFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { registeredCopy } from './i18n';

const modules = import.meta.glob(['../**/{copy,*-copy}.ts', '!../**/*.test.*'], { eager: true });
const OWED_FILE = new URL('./__fixtures__/copy-owed.json', import.meta.url);
type Owed = { plural: string[]; written: string[]; untranslated: Record<string, Record<string, string[]>> };
const owed: Owed = JSON.parse(readFileSync(OWED_FILE, 'utf8'));
const OWED = new Set(owed.plural);
const LOCALES = ['es', 'fr'] as const;

type Catalog = {
  namespace: string;
  forLocale(locale: 'en'): { t(key: string, params?: Record<string, string | number>): string };
  coverage(locale: string): { missing: string[]; translated: number };
};
const isCatalog = (value: unknown): value is Catalog =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Catalog).namespace === 'string' &&
  typeof (value as Catalog).forLocale === 'function' &&
  typeof (value as Catalog).coverage === 'function';
const catalogs = new Map<string, Catalog>();
const twice = new Set<string>();
for (const exported of Object.values(modules))
  for (const value of Object.values(exported as object)) {
    if (!isCatalog(value)) continue;
    if (catalogs.has(value.namespace) && catalogs.get(value.namespace) !== value) twice.add(value.namespace);
    catalogs.set(value.namespace, value);
  }

const owedFor = (namespace: string, locale: string) =>
  Object.entries(owed.untranslated[namespace] ?? {}).flatMap(([locales, keys]) => (locales.split(',').includes(locale) ? keys : []));

function translationProblems() {
  const gaps: string[] = [];
  const paid: string[] = [];
  const written = new Set(owed.written);
  const nowWritten: string[] = [];
  const left: Owed['untranslated'] = {};
  for (const [namespace, catalog] of [...catalogs].sort(([a], [b]) => a.localeCompare(b))) {
    const byLocale: Record<string, string[]> = {};
    for (const locale of LOCALES) {
      const { missing, translated } = catalog.coverage(locale);
      const owes = new Set(owedFor(namespace, locale));
      if (translated === 0) {
        if (written.has(`${namespace}/${locale}`)) gaps.push(`${namespace} (${locale}: no line of it is written any more)`);
        for (const key of owes) paid.push(`${namespace}.${key} (${locale}: the catalog is no longer written in it)`);
        continue;
      }
      nowWritten.push(`${namespace}/${locale}`);
      for (const key of missing) if (!owes.has(key)) gaps.push(`${namespace}.${key} (${locale})`);
      const still = new Set(missing);
      for (const key of owes) if (!still.has(key)) paid.push(`${namespace}.${key} (${locale})`);
      const kept = [...owes].filter((key) => still.has(key)).sort();
      if (kept.length) byLocale[locale] = kept;
    }
    const [es, fr] = [byLocale.es ?? [], byLocale.fr ?? []];
    if (es.length && JSON.stringify(es) === JSON.stringify(fr)) left[namespace] = { 'es,fr': es };
    else if (es.length || fr.length) left[namespace] = byLocale;
  }
  for (const namespace of Object.keys(owed.untranslated))
    if (!catalogs.has(namespace)) paid.push(`${namespace} (no such catalog in a copy file)`);
  const unlisted = nowWritten.filter((one) => !written.has(one));
  if (process.env.COPY_OWED_UPDATE === '1' && (paid.length || unlisted.length)) {
    const keep = [...new Set([...owed.written, ...unlisted])].sort();
    writeFileSync(OWED_FILE, JSON.stringify({ ...owed, written: keep, untranslated: left }, null, 1) + '\n');
    return { gaps, paid: [], unlisted: [] };
  }
  return { gaps, paid, unlisted };
}

const isCount = (name: string) => name === 'count' || name === 'n' || name.endsWith('Count');
const SEPARATE_ONE = 'the caller sends 1 to a message of its own';
const NEVER_ONE: Record<string, string> = {
  'trade.execution.Confirm ladder body': 'a ladder holds at least MIN_ORDERS orders, ScaledForm.tsx',
  'account.notifications.attempts': SEPARATE_ONE,
  'account.session-limits.days': SEPARATE_ONE,
  'account.session-limits.hours': SEPARATE_ONE,
  'account.session-limits.minutes': SEPARATE_ONE,
  'account.session-limits.seconds': SEPARATE_ONE,
  'account.verificationAttempts.hoursMany': SEPARATE_ONE,
  'customer.bank.card-feed.recurringPayments': SEPARATE_ONE,
  'customer.home.Assets not counted': SEPARATE_ONE,
  'customer.money.screen.Assets not counted': SEPARATE_ONE,
  'customer.money.screen.{count} coins under $1': SEPARATE_ONE,
  'customer.payScreen.Changes left {n}': SEPARATE_ONE,
  'customer.protocol.explorer.holdingsUnpricedMany': SEPARATE_ONE,
  'customer.protocol.tokens.scamMany': SEPARATE_ONE,
  'customer.protocol.wallet.portfolio.noPriceNote_other': SEPARATE_ONE,
  'customer.protocol.watch.risk.reportsMany': SEPARATE_ONE,
  'more.academyLms.attemptsCount': SEPARATE_ONE,
  'more.academyLms.discussionLikes': SEPARATE_ONE,
  'more.academyLms.discussionReplies': SEPARATE_ONE,
  'more.academyLms.discussionTopicPosts': SEPARATE_ONE,
  'more.academyLms.gradesAverageQuiz': SEPARATE_ONE,
  'more.academyLms.gradesPending': SEPARATE_ONE,
  'more.academyLms.playbookCount': SEPARATE_ONE,
  'more.academyLms.workbookCount': SEPARATE_ONE,
  'more.agents.automation.manyRuns': SEPARATE_ONE,
  'notifications-centre.attempts': SEPARATE_ONE,
  'pay.p2p.my-ads.closeHasOpenTrades': SEPARATE_ONE,
  'pay.p2p.settlement.days': SEPARATE_ONE,
  'pay.p2p.settlement.hours': SEPARATE_ONE,
  'pay.portal.catalog.importCommit': SEPARATE_ONE,
  'pay.portal.catalog.importDone': SEPARATE_ONE,
  'pay.portal.catalog.importProblems': SEPARATE_ONE,
  'pay.portal.catalog.importReady': SEPARATE_ONE,
  'pay.portal.catalog.importReplayed': SEPARATE_ONE,
  'pay.portal.catalog.replaceUsageMany': SEPARATE_ONE,
  'pay.portal.payments.cyclesShown': SEPARATE_ONE,
  'pay.portal.payments.mandatesMany': SEPARATE_ONE,
  'pay.portal.payments.recentPaymentsBody': SEPARATE_ONE,
  'pay.portal.payments.seriesCount': SEPARATE_ONE,
  'pay.portal.payments.subscriptionsMany': SEPARATE_ONE,
  'pay.portal.settings.account.detailAttempts': SEPARATE_ONE,
  'pay.portal.settings.account.netPaymentsCount': SEPARATE_ONE,
  'pay.portal.settings.account.netRecentBody': SEPARATE_ONE,
  'pay.portal.settings.account.pendingBodyMany': SEPARATE_ONE,
  'pay.portal.settings.analytics.chartAlt': SEPARATE_ONE,
  'pay.portal.settings.developers.capShown': SEPARATE_ONE,
  'pay.portal.settings.developers.guideToleranceBody': SEPARATE_ONE,
  'pay.portal.settings.developers.newestKeys': SEPARATE_ONE,
  'pay.portal.settings.developers.overlapEffect': SEPARATE_ONE,
  'pay.portal.settings.developers.policyWindowSeconds': SEPARATE_ONE,
  'pay.portal.settings.developers.protIps': SEPARATE_ONE,
  'pay.portal.settings.developers.recoverAgain': SEPARATE_ONE,
  'pay.portal.settings.developers.recoverDone': SEPARATE_ONE,
  'pay.portal.settings.reports.allColumns': SEPARATE_ONE,
  'pay.portal.settings.reports.columnCount': SEPARATE_ONE,
  'pay.portal.stepup.suNoteMany': SEPARATE_ONE,
  'pay.portal.ui.resultsExact': SEPARATE_ONE,
  'post-quantum.hours': SEPARATE_ONE,
  'post-quantum.minutes': SEPARATE_ONE,
  'quant.limits.seconds': SEPARATE_ONE,
  'support-desk.articleCount': SEPARATE_ONE,
  'customer.money.railSend.bookMore': 'always PAYEE_PAGE (50), RecipientBook.tsx',
  'more.academyLms.teamMessagesEarlier': 'always ACADEMY_COURSE_MESSAGES_LIST_MAX (200)',
  'more.market.listing.reviewUnseen': 'always PURCHASES_READ (50)',
  'quant.strategy.runsLatest': 'always RUN_PAGE (20)',
  'merchant-refund.historyWindow': 'only when shown.count >= HISTORY_WINDOW (200), MerchantRefund.tsx',
  'money.activity-sources.{count} fills': 'only when fills.length > 1, SourceActivity.tsx',
  'more.agents.catalogue.compareCount': 'only with 2 or more, AgentsCatalogue.tsx',
  'account.freeze.liftTooSoonSeconds': 'self-freeze.ts: 1 second has liftTooSoonOneSecond; minutes and hours start at 2',
  'account.freeze.liftTooSoonMinutes': 'self-freeze.ts: starts at 120 seconds, so 2 minutes',
  'account.freeze.liftTooSoonHours': 'self-freeze.ts: starts at 7200 seconds, so 2 hours',
  'pay.p2p.depth.traderOrdersMany': 'Trader.tsx and parts.tsx use it only when PluralRules picks other',
};

type CountMessage = { at: string; render(n: number): string[] };
const countMessages: CountMessage[] = registeredCopy()
  .filter(({ namespace }) => catalogs.has(namespace))
  .flatMap(({ namespace, messages }) => {
    const en = messages.en ?? {};
    const keys = new Set(Object.keys(en).map((key) => key.replace(/#\w+$/, '')));
    const copy = catalogs.get(namespace)!.forLocale('en');
    return [...keys].flatMap((key) => {
      const plural = `${key}#other` in en;
      const names = [...new Set([...(en[key] ?? en[`${key}#other`] ?? '').matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))];
      if (Object.hasOwn(NEVER_ONE, `${namespace}.${key}`) || !(plural || names.some(isCount))) return [];
      return [
        {
          at: `${namespace}.${key}`,
          render: (n: number) =>
            copy.t(key, Object.fromEntries([...names, 'count'].map((name) => [name, isCount(name) ? n : 'X']))).split(/\s+/),
        },
      ];
    });
  });

const NOT_A_PLURAL = new Set(['bps', 'news', 'series', 'its', 'this', 'has', 'was', 'is', 'as', 'plus', 'less', 'across']);
const ENDS_PHRASE = new Set([
  'of',
  'in',
  'to',
  'for',
  'at',
  'on',
  'by',
  'per',
  'from',
  'with',
  'and',
  'or',
  'is',
  'are',
  'was',
  'were',
  'than',
]);
const looksPlural = (word: string) => /^[a-z][a-z-]+s$/.test(word) && !/(?:ss|us|is)$/.test(word) && !NOT_A_PLURAL.has(word);

function sameNounForOne(one: string[], many: string[], n: number): string | null {
  for (let at = 0; at < many.length; at++) {
    if (many[at] !== String(n) || one[at] !== '1') continue;
    for (let next = at + 1; next <= at + 3 && next < many.length; next++) {
      const word = many[next]!.replace(/[.,;:!?)]+$/, '');
      if (ENDS_PHRASE.has(word)) break;
      if (!looksPlural(word)) continue;
      if (one[next]?.replace(/[.,;:!?)]+$/, '') === word) return one.slice(at, next + 1).join(' ');
      break;
    }
  }
  return null;
}

describe('a count and its noun agree in every trading-room message (#13273)', () => {
  // Catches: over every customer catalog in a copy file,
  // - a message added or reworded with one noun form after its count and no #one variant, so the screen says
  //   "1 open spot orders"; types and lint never read copy, and the example tests check named messages only;
  // - an English key added to a catalog written in Spanish and French with none beside it, so that line reads English
  //   in every language (a blocked room's "Waits for: {reason}" in customer.shell), or a written language emptied out;
  //   types allow both, because a catalog's dictionaries may be partial;
  // - a second catalog under a name another holds: the register keeps one per name, so the other goes unchecked.
  // copy-owed.json lists today's gaps and wrong counts; each list only shrinks (COPY_OWED_UPDATE=1 takes paid ones off).
  it('says one thing in the singular: for every other count n, the noun after "1" is not the noun after n', () => {
    expect([...twice], 'give each of these catalogs a name of its own').toEqual([]);
    expect(catalogs.size).toBeGreaterThan(400);
    const { gaps, paid: written, unlisted } = translationProblems();
    expect(gaps, "write these lines in Spanish and French beside the catalog's other translations").toEqual([]);
    expect(written, 'these are written now: take them out of copy-owed.json (COPY_OWED_UPDATE=1 does it)').toEqual([]);
    expect(unlisted, 'list these written catalogs in copy-owed.json (COPY_OWED_UPDATE=1 does it)').toEqual([]);
    expect(countMessages.length).toBeGreaterThan(400);
    const paid = [...OWED].filter((at) => {
      const message = countMessages.find((one) => one.at === at);
      return !message || !sameNounForOne(message.render(1), message.render(2), 2);
    });
    expect(paid, "these read right now: take them out of copy-owed.json's plural list").toEqual([]);
    fc.assert(
      fc.property(
        fc.nat({ max: 1_000_000 }).filter((n) => n !== 1),
        (n) => {
          const wrong = countMessages.flatMap(({ at, render }) => {
            if (OWED.has(at)) return [];
            const said = sameNounForOne(render(1), render(n), n);
            return said ? [`${at}: "${said}"`] : [];
          });
          expect(wrong).toEqual([]);
        },
      ),
      { includeErrorInReport: true, seed: Math.floor(Math.random() * 0x7fffffff) },
    );
  });
});
