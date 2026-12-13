import { LEDGER_HISTORY_PAGE } from '../history-page-record.js';
import { LEDGER_POST_RECIPE } from '../post-recipe-client.js';
import { LEDGER_OPERATOR_REVERSE } from '../operator-reverse-record.js';
import type { ServiceName } from '@intafaced/contracts';
import { LEDGER_CALLER_SERVICES } from './caller-allowlist.js';

const READERS_WITHOUT_POSTS = ['svc-matching', 'svc-tax'] as const satisfies readonly ServiceName[];
const POSTERS_WITHOUT_READS = ['svc-ops', 'svc-campaigns', 'svc-academy'] as const satisfies readonly ServiceName[];

const POSTERS: readonly ServiceName[] = LEDGER_CALLER_SERVICES;
export const READERS: readonly ServiceName[] = [
  ...POSTERS.filter((s) => !(POSTERS_WITHOUT_READS as readonly ServiceName[]).includes(s)),
  ...READERS_WITHOUT_POSTS,
];

export const LEDGER_DOOR_CALLERS = {
  post: POSTERS,
  postRecipe: LEDGER_POST_RECIPE.access.callers,
  balance: READERS,
  balances: READERS,
  txByKey: [...READERS, ...POSTERS_WITHOUT_READS],
  txById: READERS,
  history: READERS,
  historyPage: LEDGER_HISTORY_PAGE.access.callers,
  holdingsHistory: ['svc-bank'],
  assetsList: READERS,
  assetsGet: READERS,
  feeRevenue: ['svc-ops'],
  ownFunds: ['svc-ops'],
  restoreWatermark: ['svc-ops'],
  reconciliationEvaluations: ['svc-ops'],
  transactionsExist: ['svc-ops'],
  operatorReverse: LEDGER_OPERATOR_REVERSE.access.callers,
  portfolio: [],
  statementPnl: [],
  reportExport: [],
  custody: [],
  financeClose: [],
  resilience: [],
} as const satisfies Record<string, readonly ServiceName[]>;

export type LedgerDoor = keyof typeof LEDGER_DOOR_CALLERS;
