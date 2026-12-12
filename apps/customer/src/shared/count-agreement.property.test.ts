import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import owed from './__fixtures__/copy-owed.json';
import { registeredCopy } from './i18n';

const modules = import.meta.glob(['../**/{copy,*-copy}.ts', '!../**/*.test.*'], { eager: true });
const OWED = new Set<string>(owed.plural);

type Catalog = { namespace: string; forLocale(locale: 'en'): { t(key: string, params?: Record<string, string | number>): string } };
const isCatalog = (value: unknown): value is Catalog =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Catalog).namespace === 'string' &&
  typeof (value as Catalog).forLocale === 'function';
const catalogs = new Map<string, Catalog>();
for (const exported of Object.values(modules))
  for (const value of Object.values(exported as object)) if (isCatalog(value)) catalogs.set(value.namespace, value);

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

describe('a count and its noun agree in every customer message', () => {
  // Catches: a message added or reworded with one noun form after its count and no #one variant, so the
  // screen says "1 open spot orders"; types and lint never read copy, and the example tests check named messages only.
  // The messages copy-owed.json still owes are left out, and each must still be wrong, so that list only shrinks.
  it('says one thing in the singular: for every other count n, the noun after "1" is not the noun after n', () => {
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
