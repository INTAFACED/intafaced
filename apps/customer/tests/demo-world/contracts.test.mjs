import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as door from '@intafaced/contracts/trade-venue-door';
import { CONTRACT_PROCEDURES } from '@intafaced/contracts/procedure-registry';
import {
  agentAccountsSchema,
  agentConnectionsSchema,
  agentOpeningSchema,
  agentTermsSchema,
} from '@intafaced/contracts/customer-more-agent-connect-api';
import { chartOwnerValuesSchema } from '@intafaced/contracts/customer-screens-charts-owner-values';
import { feeTierSchema } from '@intafaced/contracts/customer-public-fee-tier';
import { publicFeeScheduleSchema } from '@intafaced/contracts/customer-public-fees';
import { allowancesSchema, ordersSchema, pnlSchema } from '@intafaced/contracts/customer-more-agentallowance';
import { tradingSessionStatusSchema } from '@intafaced/contracts/protocol-trading-session';
import { serverTimeSchema } from '@intafaced/contracts/customer-shared-server-clock';
import { historyDatasetsResponseSchema } from '@intafaced/contracts/trade-history';
import { ohlcvSchema, tickerSchema, tradeSchema } from '@intafaced/exchange-contract/schemas';
import { accountBalancesSchema, orderSchema } from '@intafaced/exchange-contract/customer-reads';
import { listingSchema } from '../../src/features/trade/trade-api';
import * as fixtures from '../real-app/look-fixtures.mjs';
import { venueDepositsSchema, venueWithdrawalsSchema, venueWithdrawalTermsSchema } from '@intafaced/contracts/protocol-venue-account';
import { DEMO_NOW, RECORDING, SEEDED_READS, demoAnswer } from './index.mjs';
import { DEMO_WALLET, WALLET_READS, walletAnswer } from './wallet.mjs';

const { asOf } = door;
const REST = {
  'account/balance': accountBalancesSchema,
  'account/fee-tier': feeTierSchema,
  'account/trades': z.array(tradeSchema),
  'charts/owner-values': chartOwnerValuesSchema,
  'fees/published': publicFeeScheduleSchema,
  'history/datasets': historyDatasetsResponseSchema,
  markets: z.array(listingSchema),
  'ohlcv/*': z.array(ohlcvSchema),
  'orders/closed': z.array(orderSchema),
  'orders/open': z.array(orderSchema),
  'ticker/*': tickerSchema,
  time: serverTimeSchema,
  tickers: z.record(z.string(), tickerSchema),
  'venue/account-history': asOf(door.venueAccountHistorySchema),
  'venue/account-mode': asOf(door.venueAccountModeSchema),
  'venue/account-summary': asOf(door.venueAccountSummarySchema),
  'venue/agent-accounts': agentAccountsSchema,
  'venue/agent-accounts/connections': agentConnectionsSchema,
  'venue/agent-accounts/connections/*': door.venueAgentActivitySchema,
  'venue/agent-accounts/opening': agentOpeningSchema,
  'venue/agent-accounts/terms': agentTermsSchema,
  'venue/balances': asOf(z.array(door.venueBalanceSchema)),
  'venue/best-prices': door.venueBestPricesReadSchema,
  'venue/book': door.venueBookReadSchema,
  'venue/builder-fee-approval': asOf(z.string()),
  'venue/candles': door.venueCandlesReadSchema,
  'venue/chart-candles': door.venueChartCandlesReadSchema,
  'venue/convert/history': door.venueConvertHistorySchema,
  'venue/convert/pairs': door.venueConvertPairsSchema,
  'venue/deposits': venueDepositsSchema,
  'venue/fee-tier': door.venueFeeTierSchema,
  'venue/fees': door.venuePublicFeesSchema,
  'venue/fills': asOf(z.array(door.venueFillSchema)),
  'venue/gated-list': asOf(z.array(door.venueGatedContractSchema)),
  'venue/leverage': asOf(door.venueLeverageSchema.nullable()),
  'venue/market-states': door.venueMarketStatesSchema,
  'venue/markets': asOf(z.array(door.venueMarketSchema)),
  'venue/orders/history': door.venueHistoryPageSchema,
  'venue/orders/open': asOf(z.array(door.venueOrderSchema)),
  'venue/own-agents/*': allowancesSchema,
  'venue/positions': asOf(z.array(door.venuePositionSchema)),
  'venue/public-book': door.venueBookReadSchema,
  'venue/session': tradingSessionStatusSchema,
  'venue/spot-orders': door.spotConditionalListSchema,
  'venue/spreads': door.venueSpreadsReadSchema,
  'venue/staking': asOf(door.venueStakingSchema),
  'venue/staking-account': asOf(door.venueStakingAccountSchema),
  'venue/status': door.venueStatusSchema,
  'venue/tickers': door.venueTickersReadSchema,
  'venue/trades': door.venueTradesReadSchema,
  'venue/vault-holdings': asOf(door.venueVaultHoldingsSchema),
  'venue/vaults': asOf(z.array(door.venueVaultSchema)),
  'venue/withdrawal-terms': venueWithdrawalTermsSchema,
  'venue/withdrawals': venueWithdrawalsSchema,
};

const AGENT_READS = { orders: ordersSchema, pnl: pnlSchema };
const restSchema = (path) =>
  REST[path] ??
  AGENT_READS[/^venue\/own-agents\/[^/]+\/(orders|pnl)$/.exec(path)?.[1] ?? ''] ??
  Object.entries(REST).find(([key]) => key.endsWith('/*') && path.startsWith(key.slice(0, -1)))?.[1];

const faults = (schema, data) => {
  const read = schema.safeParse(data);
  return read.success ? [] : read.error.issues.slice(0, 3).map((issue) => `${issue.path.join('.')}: ${issue.message}`);
};

const scalar = (value) => value !== null && typeof value !== 'object';
const otherInput = (input, data) =>
  scalar(input) || scalar(data) || !input || !data || Array.isArray(data)
    ? []
    : Object.keys(input)
        .filter((key) => Object.hasOwn(data, key) && scalar(data[key]) && data[key] !== input[key])
        .map((key) => `asked for ${key} ${JSON.stringify(input[key])}, answered ${JSON.stringify(data[key])}`);

const queries = CONTRACT_PROCEDURES.filter((record) => record.transport === 'trpc' && record.kind === 'query');
const pathOf = (record) => `/api/${record.module ?? record.service.slice(4)}/trpc/${record.path}`;
const ask = (href, signedIn) => demoAnswer(`http://x${href}`, 'GET', null, { signedIn, now: DEMO_NOW });

describe('the demo world answers what the services answer', () => {
  // Catches: an answer of the wrong shape, or one recorded for another input (the desk's layouts answered with the
  // saved view), which types and lint accept because the demo world is plain JavaScript over recorded JSON.
  it('each procedure read: the shape its contract declares, for the input asked', () => {
    const recorded = Object.keys(RECORDING.trpc).map((key) => new URL(key.slice(4), 'http://x'));
    const wrong = [];
    let answered = 0;
    for (const record of queries) {
      const path = pathOf(record);
      const inputs = [
        ...record.samples.filter((sample) => sample.verdict === 'accept').map((sample) => sample.input),
        ...recorded.filter((url) => url.pathname === path).map((url) => JSON.parse(url.searchParams.get('input') ?? 'null') ?? undefined),
      ];
      for (const input of inputs)
        for (const signedIn of [true, false]) {
          const query = input === undefined ? '' : `?${new URLSearchParams({ input: JSON.stringify(input) })}`;
          const answer = ask(`${path}${query}`, signedIn);
          if (answer?.status !== 200) continue;
          answered++;
          const { data } = answer.json.result;
          const found = [...faults(record.output, data), ...otherInput(input, data)];
          if (found.length) wrong.push(`${path} ${JSON.stringify(input)}: ${found.join('; ')}`);
        }
    }
    expect([...new Set(wrong)]).toEqual([]);
    expect(answered).toBeGreaterThan(100);
  });

  // Catches: a procedure renamed or removed in its contract while the demo world goes on answering the old path, so the
  // room under test asks the new one and shows its failed-read state.
  it('each procedure it holds is one a service serves', () => {
    const served = new Set(CONTRACT_PROCEDURES.filter((record) => record.transport === 'trpc').map(pathOf));
    const held = [
      ...Object.keys(RECORDING.trpc).map((key) => new URL(key.slice(4), 'http://x').pathname),
      ...SEEDED_READS.filter((path) => !path.startsWith('/api/v1/')),
      ...Object.keys(fixtures.TRPC)
        .filter((key) => key.includes(':'))
        .map((key) => `/api/${key.replace(':', '/trpc/')}`),
    ];
    expect(held.filter((path) => !served.has(path))).toEqual([]);
  });

  // Catches: a missing history route offering a retry on a healthy desk or reporting missing P&L as zero.
  it('the demo account has no published history for each supported range', () => {
    for (const range of door.venueHistoryRangeSchema.options) {
      const path = `/api/v1/venue/account-history?range=${range}`;
      const answer = ask(path, true);
      expect(answer?.status).toBe(200);
      expect(REST['venue/account-history'].parse(answer.json).value).toEqual({
        range,
        asset: 'USDC-PERP',
        accountValue: { known: false },
        pnl: { known: false },
      });
      expect(ask(path, false)?.status).not.toBe(200);
    }
    expect(ask('/api/v1/venue/account-history?range=invalid', true)?.status).not.toBe(200);
  });

  // Catches: a recorded, seeded or fixture REST answer the app's own schema refuses, which a picture test shows only as
  // "Try again", and a new one added with no schema to hold it.
  it('each REST read: the shape the app reads it by', () => {
    const held = [
      ...Object.keys(RECORDING.calls.signedOut),
      ...Object.keys(RECORDING.calls.signedIn),
      ...Object.keys(fixtures.REST).map((path) => `GET /api/v1/${path.replace('*', 'BTC%2FUSDT')}`),
      ...SEEDED_READS.filter((path) => path.startsWith('/api/v1/')).map((path) => `GET ${path}`),
    ].map((key) => key.slice(4));
    const wrong = [];
    for (const href of held)
      for (const signedIn of [true, false]) {
        const answer = ask(href, signedIn);
        if (answer?.status !== 200) continue;
        const path = new URL(href, 'http://x').pathname.replace('/api/v1/', '');
        const schema = restSchema(path);
        const found = schema ? faults(schema, answer.json) : ['no schema: add the one the app reads it by to REST'];
        if (found.length) wrong.push(`${path}: ${found.join('; ')}`);
      }
    expect([...new Set(wrong)]).toEqual([]);
  });

  // Catches: an answer written only for the Wallet page that its service could not give, which the picture then shows as
  // a real state of the room.
  it('each read it answers only on Wallet: the shape its contract declares', () => {
    const status = ask('/api/v1/venue/status', true);
    const wrong = [];
    for (const path of [...WALLET_READS, '/api/v1/venue/status']) {
      const answer = walletAnswer(`${path}?owner=${DEMO_WALLET}`, 'GET', { now: DEMO_NOW, status });
      const record = queries.find((query) => pathOf(query) === path);
      const schema = record?.output ?? restSchema(path.replace('/api/v1/', ''));
      const found = schema ? faults(schema, record ? answer.json.result.data : answer.json) : ['no schema'];
      if (found.length) wrong.push(`${path}: ${found.join('; ')}`);
    }
    expect(wrong).toEqual([]);
  });
});
