import { LEDGER_HISTORY_PAGE } from '../history-page-record.js';
import { LEDGER_POST_RECIPE } from '../post-recipe-client.js';
import { LEDGER_OPERATOR_REVERSE } from '../operator-reverse-record.js';
import type { ServiceName } from '@intafaced/contracts/service-keys';
import { partnerFeeReceivable, treasuryWallet, venueBuilderAccount, venueBuilderFeeReceivable } from '../accounts.js';
import type { AccountRef } from '../types.js';
import { LEDGER_CALLER_SERVICES, modulesFor } from './caller-allowlist.js';

const READERS_WITHOUT_POSTS = ['svc-tax'] as const satisfies readonly ServiceName[];
const POSTERS_WITHOUT_READS = ['svc-ops'] as const satisfies readonly ServiceName[];

const POSTERS: readonly ServiceName[] = LEDGER_CALLER_SERVICES.filter((service) => modulesFor(service).size > 0);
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
  restoreWatermark: ['svc-ops'],
  reconciliationEvaluations: ['svc-ops'],
  transactionsExist: ['svc-ops'],
  operatorReverse: LEDGER_OPERATOR_REVERSE.access.callers,
} as const satisfies Record<string, readonly ServiceName[]>;

export type LedgerDoor = keyof typeof LEDGER_DOOR_CALLERS;

const PEOPLE = ['user', 'subaccount'] as const;
/** All accounts of ours that are named like this one, whichever venue, wallet or partner each is for. */
const likeThis = ({ ownerType, ownerId }: AccountRef): string => `${ownerType}:${ownerId.split(':')[0]}`;

/**
 * Whose balances and entries a reader may ask for: a kind of owner, or one kind of our own accounts. Nothing else of our books is its business, and a key
 * of it that got lost opens nothing else.
 */
export const LEDGER_READ_OWNERS: Readonly<Partial<Record<ServiceName, readonly string[]>>> = {
  'svc-bank': [...PEOPLE, likeThis(partnerFeeReceivable('-', '-'))],
  'svc-trade': [
    ...PEOPLE,
    ...[venueBuilderFeeReceivable('-', '-'), venueBuilderAccount('-', '-'), treasuryWallet('-', '-')].map((account) => likeThis(account)),
  ],
  'svc-tax': PEOPLE,
};
