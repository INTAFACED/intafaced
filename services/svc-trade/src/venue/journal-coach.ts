import type { Principal } from '@intafaced/auth';
import { compare, formatAmount, parseAmount, sum, ZERO } from '@intafaced/ledger-client/money';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { unwrapTrpcData } from '@intafaced/contracts/action-approval-client';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { AGENTS_COACH_JOURNAL_FOR_SERVICE, type CoachJournalPattern } from '@intafaced/contracts/agents-coach-procedures';
import type { ProcedureInput, ProcedureOutput } from '@intafaced/contracts/procedure';
import {
  JOURNAL_COACH_WINDOW_MINUTES,
  TRADE_JOURNAL_MAX_TRADES,
  type JournalCoachChecklist,
  type JournalCoachPattern,
  type JournalTrade,
  type TRADE_JOURNAL_COACH,
} from '@intafaced/contracts/trade-journal-procedures';
import { readTradeJournal, type TradeJournalDeps } from './trade-journal.js';
import type { CoolDownView } from './cool-down.js';
import type { DailyLossView } from './daily-loss-limit.js';

export class JournalCoachError extends Error {
  readonly code = 'trade.journal_coach_unavailable';
  constructor(message: string) {
    super(message);
    this.name = 'JournalCoachError';
  }
}

type AfterLoss = Omit<JournalCoachPattern, 'coolDown'>;

export function afterLossPattern(trades: readonly JournalTrade[], windowMinutes = JOURNAL_COACH_WINDOW_MINUTES): AfterLoss {
  const windowMs = windowMinutes * 60_000;
  const losses = trades.filter((t) => t.netPnl !== null && compare(parseAmount(t.netPnl), ZERO) < 0);
  const found = [...trades]
    .sort((a, b) => Date.parse(a.openedAt) - Date.parse(b.openedAt))
    .flatMap((t) => {
      const opened = Date.parse(t.openedAt);
      const loss = losses
        .filter((l) => l.tradeId !== t.tradeId && Date.parse(l.closedAt) <= opened && opened - Date.parse(l.closedAt) <= windowMs)
        .sort((a, b) => Date.parse(b.closedAt) - Date.parse(a.closedAt))[0];
      return loss
        ? [
            {
              tradeId: t.tradeId,
              symbol: t.symbol,
              openedAt: t.openedAt,
              lossTradeId: loss.tradeId,
              lossClosedAt: loss.closedAt,
              rMultiple: t.rMultiple,
              netPnl: t.netPnl,
            },
          ]
        : [];
    });
  const rs = found.flatMap((t) => (t.rMultiple === null ? [] : [parseAmount(t.rMultiple)]));
  return {
    windowMinutes,
    trades: found,
    totalR: rs.length ? formatAmount(sum(rs)) : null,
    rCounted: rs.length,
    feeAsset: trades[0]?.feeAsset ?? null,
  };
}

type AgentsInput = ProcedureInput<typeof AGENTS_COACH_JOURNAL_FOR_SERVICE>;
type AgentsAnswer = ProcedureOutput<typeof AGENTS_COACH_JOURNAL_FOR_SERVICE>;

export interface CoachJournalPort {
  ask(input: AgentsInput): Promise<AgentsAnswer | null>;
}

const PATH = '/trpc/coach.journalForService';
const FETCH_MS = 60_000;

export function createCoachJournalClient({
  baseUrl,
  internalSecret,
  s2s,
  fetchFn = globalThis.fetch,
}: {
  baseUrl: string;
  internalSecret: string;
  s2s?: { signer: ServiceSigner; mode: ServiceAuthMode };
  fetchFn?: typeof globalThis.fetch;
}): CoachJournalPort {
  const target = `${baseUrl.replace(/\/+$/, '')}${PATH}`;
  const sign = serviceCallSigner({ service: 'svc-trade', audience: 'svc-agents', legacySecret: internalSecret, s2s });
  return {
    async ask(input) {
      const raw = JSON.stringify(input);
      try {
        const response = await fetchFn(target, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...sign(raw, { method: 'POST', url: new URL(target), contentType: 'application/json' }),
          },
          body: raw,
          redirect: 'error',
          signal: AbortSignal.timeout(FETCH_MS),
        });
        if (!response.ok) return null;
        const answer = AGENTS_COACH_JOURNAL_FOR_SERVICE.output.safeParse(unwrapTrpcData(await response.json()));
        return answer.success ? answer.data : null;
      } catch {
        return null;
      }
    },
  };
}

export function coachChecklist(
  trades: readonly JournalTrade[],
  dailyLoss: Pick<DailyLossView, 'active' | 'asset' | 'today'>,
  coolDown: JournalCoachPattern['coolDown'],
): JournalCoachChecklist {
  const last = [...trades].sort((a, b) => Date.parse(b.closedAt) - Date.parse(a.closedAt))[0];
  return {
    lastTrade: last
      ? {
          tradeId: last.tradeId,
          symbol: last.symbol,
          side: last.side,
          size: last.size,
          plannedStop: last.plannedStop,
          oneR: last.risk,
          closedAt: last.closedAt,
        }
      : null,
    feeAsset: last?.feeAsset ?? null,
    dailyLoss: dailyLoss.active
      ? {
          mode: dailyLoss.active.mode,
          limit: dailyLoss.active.limit,
          asset: dailyLoss.asset,
          loss: dailyLoss.today?.loss ?? null,
          reached: dailyLoss.today?.reached ?? false,
        }
      : null,
    coolDown,
  };
}

type CoachInput = ProcedureInput<typeof TRADE_JOURNAL_COACH>;
type CoachOutput = ProcedureOutput<typeof TRADE_JOURNAL_COACH>;

export class JournalCoach {
  constructor(
    private readonly deps: {
      readonly journal: TradeJournalDeps;
      readonly coolDown: (principal: Principal, owner: string) => Promise<Pick<CoolDownView, 'active'>>;
      readonly dailyLoss: (principal: Principal, owner: string) => Promise<Pick<DailyLossView, 'active' | 'asset' | 'today'>>;
      readonly agents: CoachJournalPort | null;
    },
  ) {}

  async ask(principal: Principal, input: CoachInput): Promise<CoachOutput> {
    const journal = await readTradeJournal(
      this.deps.journal,
      { owner: input.owner, subAccount: input.subAccount ?? null, since: input.since, limit: TRADE_JOURNAL_MAX_TRADES },
      principal.userId,
    );
    const active = (await this.deps.coolDown(principal, input.owner)).active;
    const pattern: JournalCoachPattern = {
      ...afterLossPattern(journal.trades),
      coolDown: active ? { minutes: active.minutes, mode: active.mode } : null,
    };
    if (!this.deps.agents) throw new JournalCoachError('The Coach is not connected to this service');
    const forAgents: CoachJournalPattern = {
      windowMinutes: pattern.windowMinutes,
      trades: pattern.trades.map((t) => ({
        tradeId: t.tradeId,
        symbol: t.symbol,
        openedAt: t.openedAt,
        lossClosedAt: t.lossClosedAt,
        rMultiple: t.rMultiple,
      })),
      totalR: pattern.totalR,
      coolDownMinutes: pattern.coolDown?.minutes ?? null,
    };
    const answer = await this.deps.agents.ask({
      userId: principal.userId,
      requestId: input.requestId,
      question: input.question,
      pattern: forAgents,
    });
    if (!answer) throw new JournalCoachError('The Coach did not answer; ask again to read its answer');
    if (answer.status === 'refused')
      return {
        status: 'refused',
        code: answer.code,
        checklist:
          answer.code === 'agents.advice_forbidden'
            ? coachChecklist(journal.trades, await this.deps.dailyLoss(principal, input.owner), pattern.coolDown)
            : null,
      };
    return {
      status: 'answered',
      pattern,
      answer: answer.answer,
      engine: answer.engine,
      sessionId: answer.sessionId,
      assetId: answer.assetId,
      charge: answer.charge,
      replayed: answer.replayed,
    };
  }
}
