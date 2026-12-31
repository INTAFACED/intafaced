import { formatAmount, parseAmount, sum } from '@intafaced/money-math';
import {
  NOT_A_PROMISE,
  type DraftRequest,
  type ElsewhereRequest,
  type MarketsReply,
  type MoneyReport,
  type NotNamed,
  type Strategy,
  type TestReply,
} from '@intafaced/strategy-lab-contract';
import { jointOf } from '../engine/joint.js';
import { SURE, belowReal, dollars, judge, noGain, shown, type Facts } from '../engine/trust.js';
import { need } from '../fx.js';
import { draftFrom } from '../intake/intake.js';
import type { History } from '../market/history.js';
import { Refusal } from '../refusal.js';
import type { Db, Sql } from '../store/db.js';
import { confirmDraft, intervalOf, isId, noUnseenOf, notFound, readPeriod, refuseTooMany, storeDraft, triesOn } from './ideas.js';
import type { Tests } from './tests.js';

interface TestedRow {
  id: string;
  coin: string;
  money: string;
  strategy: Strategy;
  not_named: NotNamed[] | null;
  test_from: string;
  test_to: string;
  span_ms: bigint;
}
async function tested(sql: Db, accountId: string, testId: string): Promise<TestedRow> {
  if (!isId(testId)) throw notFound('test');
  const [row] = await sql<TestedRow[]>`
    SELECT t.id, t.coin, trim_scale(t.money)::text AS money, s.strategy, d.not_named, i.test_from::text, i.test_to::text, i.span_ms
      FROM tests t JOIN strategies s ON s.id = t.strategy_id JOIN drafts d ON d.id = s.draft_id JOIN ideas i ON i.id = t.idea_id
     WHERE t.id = ${testId} AND t.account_id = ${accountId} AND t.kind = 'try'`;
  if (!row) throw notFound('try');
  return row;
}

export interface Limits {
  readonly drafts: number;
  readonly ideas: number;
}

/**
 * The same strategy, days and money on another market. It is an ordinary try there: it counts, and it shows that market's days. Everything
 * is stored in one transaction, so a no leaves nothing behind, and what is already there is found and not made again.
 */
export async function tryElsewhere(
  parts: { sql: Sql; history: History; tests: Tests; limits: Limits },
  { accountId, testId }: { readonly accountId: string; readonly testId: string },
  { coin, costs, givesUp }: ElsewhereRequest,
): Promise<TestReply> {
  const { sql, history, tests, limits } = parts;
  const first = await tested(sql, accountId, testId);
  if (coin === first.coin) throw new Refusal('lab.input_invalid', `this test is already on ${coin}. Name another market`);
  const asked = { money: first.money, costs };
  const request: DraftRequest = { from: 'format', text: JSON.stringify({ ...first.strategy, coin }) };
  // Nobody has named here what they did not name there.
  const draft = { ...draftFrom(request), notNamed: first.not_named };
  const { specHash } = tests.specOf(draft.hash, asked, Number(first.span_ms));
  const ideaOf = async (db: Db): Promise<string | undefined> => {
    const [known] = await db<{ id: string }[]>`
      SELECT i.id FROM ideas i
       WHERE i.account_id = ${accountId} AND i.coin = ${coin} AND i.span_ms = ${first.span_ms} AND i.test_from = ${first.test_from}::date AND i.test_to = ${first.test_to}::date
       ORDER BY EXISTS (SELECT 1 FROM tests t WHERE t.idea_id = i.id AND t.kind = 'try' AND t.spec_hash = ${specHash}) DESC, i.created_at LIMIT 1`;
    return known?.id;
  };
  let storeIdea = async (_tx: Db): Promise<string> => {
    throw new Refusal('lab.not_found', `the idea for ${coin} was deleted just now. Ask again`);
  };
  if ((await ideaOf(sql)) === undefined) {
    await tests.wouldTake(accountId);
    storeIdea = await readPeriod(
      { sql, history },
      { accountId, perHour: limits.ideas },
      {
        name: 'Other markets',
        coin,
        interval: intervalOf(first.span_ms),
        from: first.test_from,
        to: first.test_to,
        withoutHeldBack: true,
        forMarkets: true,
        givesUp,
      },
    );
  }
  return tests.askAfter({ accountId, kind: 'try' }, asked, async (tx) => {
    // It may have been deleted while the candles were read. Then nothing of it comes back.
    await tested(tx, accountId, testId);
    const [same] = await tx<{ id: string }[]>`SELECT id FROM strategies WHERE account_id = ${accountId} AND hash = ${draft.hash}`;
    let strategyId = same?.id;
    if (strategyId === undefined) {
      await refuseTooMany(tx, 'drafts', { accountId, perHour: limits.drafts });
      const draftId = await storeDraft(tx, accountId, { request, draft });
      ({ strategyId } = await confirmDraft(tx, accountId, { draftId, hash: draft.hash }));
    }
    // Looked for again: the same question may have been asked twice at once. One of the two is there, unless it was deleted meanwhile.
    const ideaId = (await ideaOf(tx)) ?? (await storeIdea(tx));
    return { ideaId, strategyId };
  });
}

interface DoneRow {
  id: string;
  idea_id: string;
  coin: string;
  report: MoneyReport;
  facts: Facts;
  equity: string[] | null;
}

/**
 * Every market this account tried the strategy on, over the same days with the same money. The lab gathers them itself, so none can be
 * left out. Where one was tested with several costs, the worst result stands.
 */
export async function together(sql: Sql, accountId: string, testId: string): Promise<MarketsReply> {
  const first = await tested(sql, accountId, testId);
  const all = await sql<DoneRow[]>`
    SELECT * FROM (
      SELECT DISTINCT ON (t.coin) t.id, t.idea_id, t.coin, t.report, t.facts, t.equity,
             min(t.started_at) OVER (PARTITION BY t.coin) AS began
        FROM tests t JOIN strategies s ON s.id = t.strategy_id JOIN ideas i ON i.id = t.idea_id
       WHERE t.account_id = ${accountId} AND t.kind = 'try' AND t.state = 'done' AND t.money = ${first.money}
         AND i.span_ms = ${first.span_ms} AND i.test_from = ${first.test_from}::date AND i.test_to = ${first.test_to}::date
         AND s.strategy - 'coin' - 'name' = (SELECT s2.strategy - 'coin' - 'name' FROM tests t2 JOIN strategies s2 ON s2.id = t2.strategy_id WHERE t2.id = ${testId})
       ORDER BY t.coin, t.net) AS worst
     ORDER BY began, coin`;
  const missing = await sql<{ coin: string }[]>`
    SELECT DISTINCT t.coin
      FROM tests t JOIN strategies s ON s.id = t.strategy_id JOIN ideas i ON i.id = t.idea_id
     WHERE t.account_id = ${accountId} AND t.kind = 'try' AND t.state <> 'done' AND t.money = ${first.money}
       AND i.span_ms = ${first.span_ms} AND i.test_from = ${first.test_from}::date AND i.test_to = ${first.test_to}::date
       AND s.strategy - 'coin' - 'name' = (SELECT s2.strategy - 'coin' - 'name' FROM tests t2 JOIN strategies s2 ON s2.id = t2.strategy_id WHERE t2.id = ${testId})
     ORDER BY t.coin`;
  const withoutResult = missing.map((m) => m.coin).filter((coin) => !all.some((t) => t.coin === coin));
  const [made] = all;
  if (made === undefined) throw new Refusal('lab.try_first', 'this test has no result yet');
  const tried = await Promise.all(all.map((t) => triesOn(sql, accountId, t.coin)));
  const noUnseen = await Promise.all(all.map((t) => noUnseenOf(sql, accountId, t.idea_id)));

  const start = parseAmount(first.money) * BigInt(all.length);
  const net = sum(all.map((t) => parseAmount(t.report.net)));
  const joint = jointOf(
    parseAmount(first.money),
    all.map((t, i) => ({ ...t, tried: need(tried[i]) })),
    (Date.parse(first.test_to) - Date.parse(first.test_from)) / Number(first.span_ms),
  );
  const { deepestFallPercent: fall, likeSeparate: separate, luck } = joint;
  const worseIn100 = luck === null ? null : Math.floor(luck.sure * 100);

  const inProfit = all.filter((t) => parseAmount(t.report.net) > 0n);
  const others = all.slice(1);
  const othersInProfit = inProfit.filter((t) => t !== made).length;
  const unpaid = all.filter((t) => t.facts.hoursWithoutFunding > 0);
  const paid = all.some((t) => belowReal(t.facts.costs).length > 0)
    ? 'Without real costs'
    : unpaid.length > 0
      ? 'After the costs we know'
      : 'After costs';
  const says = [
    // Before anything that sounds like praise.
    `${luck === null && fall !== null ? 'Too few trades to say anything. ' : ''}${paid} it made money on ${inProfit.length} of ${all.length} market${all.length === 1 ? '' : 's'}.${all.length < 3 ? ' Fewer than 3 markets say little.' : ''}`,
    ...(others.length > 0 && inProfit.includes(made) && 2 * othersInProfit <= others.length
      ? [
          `It made money on ${made.coin}, where you tried it first, but only on ${othersInProfit} of the ${others.length} others. That is how a strategy looks that was fitted to one market.`,
        ]
      : []),
    ...(withoutResult.length === 0
      ? []
      : [`Not in this, because it has no result: ${withoutResult.join(', ')}. What it did there is not known.`]),
    ...(unpaid.length === 0
      ? []
      : [
          `What holding cost is not known for ${unpaid.map((t) => `${t.facts.hoursWithoutFunding} hours on ${t.coin}`).join(' and ')}, and is missing here.`,
        ]),
    `With ${dollars(parseAmount(first.money))} on each, ${dollars(start)} would have ended at ${dollars(start + net)}. ${fall === null ? 'How deep it fell all together is not known: one of these tests was made before the lab kept the money at every candle' : `At candle closes the deepest fall of it all together was ${shown(fall)}%`}.`,
    ...(separate === null
      ? []
      : [`These results move together: ${all.length} markets tell about as much as ${separate.toFixed(1)} separate ones would.`]),
    luck === null
      ? fall === null
        ? 'So it cannot be compared with luck either.'
        : 'There is too little here to compare with luck.'
      : net <= 0n
        ? `All together: ${noGain(net)}`
        : `${luck.alone ? 'Together it counts for no more than its best market alone' : 'Taken together'}: ${luck.tries === 1 ? `${worseIn100} of 100 worthless ideas would have looked worse` : `of 100 people who try ${luck.tries} worthless ideas each, ${worseIn100} would have a best one that looks worse`}. ${luck.sure >= SURE ? 'Luck alone hardly does that.' : `That could easily be luck; we ask for ${SURE * 100}.`}`,
    'Which markets you chose counts too: coins that are popular today are mostly those that rose, and that makes buying look good.',
  ];
  return {
    from: `${first.test_from}T00:00:00.000Z`,
    to: `${first.test_to}T00:00:00.000Z`,
    markets: all.map((t, i) => ({
      testId: t.id,
      coin: t.coin,
      net: t.report.net,
      netPercent: t.report.netPercent,
      deepestFallPercent: t.report.deepestFallPercent,
      trades: t.report.trades,
      coinPercent: t.report.coinPercent,
      verdict: judge(t.facts, need(tried[i]), noUnseen[i]).verdict,
    })),
    withoutResult,
    together: {
      start: formatAmount(start),
      net: formatAmount(net),
      deepestFallPercent: fall === null ? null : formatAmount(fall),
      likeSeparate: separate === null ? null : separate.toFixed(1),
      worseIn100,
    },
    says,
    notAPromise: NOT_A_PROMISE,
  };
}
