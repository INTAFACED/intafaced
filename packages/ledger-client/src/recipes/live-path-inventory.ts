import { recipes, type RecipeName } from './index.js';

export interface RecipeSocket {
  readonly kind: 'socket';
  readonly socket: '§13';
  readonly reason: string;
}

type RecipeDisposition = { readonly kind: 'live' } | RecipeSocket;

const BANK_FEATURE_IN_GIT = {
  kind: 'socket',
  socket: '§13',
  reason:
    '§13 — the bank feature that posted this waits in git at the tag before-purge-2026-12-22. The recipe stays with the custodial layer, which is kept and switched off, and svc-ledger grants it to no caller (caller-allowlist.ts).',
} as const;

export const RECIPE_SOCKETS = {
  marketMakerSeedFund: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — recipe funds the house MM pot from a named rail; trade.mm-bot seed jobs consume a pre-funded pot and do not post this. Ops/treasury seed door is not a service writer on tip (package + test seed only).',
  },
  tradeFillFeeCorrection: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — TRD-0171 posts a fee correction as a new balanced entry under trade.fill.fee.correction. It leaves the original trade.fill row. No production writer posts this yet; the recipe-gate catalog samples it and does not ledger.post.',
  },
  feeSharePayOut: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a fee share we owe paid from one of our own-funds places to the recipient's own wallet, keyed on the chain transaction. No production writer and no grant until fee shares can be owed (docs/adr/2026-11-10-launch-money-model.md, rule 1). The recipe-gate catalog samples it and does not ledger.post.",
  },
  partnerFeeSettle: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — our fees settled by a partner into our treasury wallet or our reserve at that partner, keyed on the partner's settlement line, refused above what it owes. No production writer and no grant until partner fees can be earned (docs/adr/2026-11-10-launch-money-model.md, rule 1). The recipe-gate catalog samples it and does not ledger.post.",
  },
  feeGiveBackOwe: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a fee a customer paid on a fill, given back as goodwill: our builder-fee revenue down and what we owe them up, keyed fee-refund:<the fill's earn key>. Refused without two different approvers or above the fee paid on that fill. No production writer and no grant (docs/adr/2026-11-10-launch-money-model.md, rule 1). The recipe-gate catalog samples it and does not ledger.post.",
  },
  feeGiveBackPayOut: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a fee give-back paid from one of our own-funds places to the customer's own wallet, keyed on the chain transaction, refused above what we owe them and above what the place holds. No production writer and no grant (docs/adr/2026-11-10-launch-money-model.md, rule 1). The recipe-gate catalog samples it and does not ledger.post.",
  },
  orderHoldAmend: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — qty-up extra hold on the orderHold pot. svc-trade native amend only reduces remaining quantity and refuses trade.amend_qty_up, so qty-up-amend.ts no longer posts this. The recipe-gate catalog samples it and does not ledger.post. No production writer on tip.',
  },
  bankTransferReversal: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — consented reversal of a posted internal send (bank-transfers BK-xfer-09): recipient available back to the original sender, only with the recipient consent. svc-bank has no production writer until BK-xfer-09 lands and no grant is added yet; the recipe-gate catalog samples it and does not ledger.post.',
  },
  marketListingFee: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — D26-P1-M2 vendor listing fee recipe; amount required (no invent rates). No production service posts this; the marketplace service left the code until its turn (project-state decision PR #5314).',
  },
  marketPremiumPlacement: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — D26-P1-M2 premium placement fee recipe; amount required (no invent rates). No production service posts this; the marketplace service left the code until its turn (project-state decision PR #5314).',
  },
  academyPurchase: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a course purchase recorded as our revenue at the wallet it was paid into. The academy service left the code (project-state decision PR #5485), so no production service posts this and svc-ledger grants it to nobody.',
  },
  academyPurchaseRefund: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a course purchase given back from the wallet it was paid into. The academy service left the code (project-state decision PR #5485), so no production service posts this and svc-ledger grants it to nobody.',
  },
  marketPurchase: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a marketplace purchase paid straight through to its seller, less the house commission. The marketplace service left the code until its turn (project-state decision PR #5314), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.',
  },
  marketPurchaseHold: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a marketplace purchase held in the buyer's own pot until its refund window ends. The marketplace service left the code until its turn (project-state decision PR #5314), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  marketPurchaseRefund: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a held marketplace purchase given back to its buyer. The marketplace service left the code until its turn (project-state decision PR #5314), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.',
  },
  marketPurchaseRelease: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a held marketplace purchase paid to its seller, less the house commission. The marketplace service left the code until its turn (project-state decision PR #5314), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.',
  },
  buybackOrderHold: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a buyback IOC order hold from the rewards engine: the token buyback left svc-trade until its turn comes (project-state decision PR #5314), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe-gate catalog samples it and does not ledger.post.',
  },
  buybackOrderHoldRelease: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — the unfilled remainder of a buyback IOC order back to the rewards engine: the token buyback left svc-trade until its turn comes (project-state decision PR #5314), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe-gate catalog samples it and does not ledger.post.',
  },
  buybackTakerFill: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a buyback IOC fill against a customer ask, bought base into the rewards engine: the token buyback left svc-trade until its turn comes (project-state decision PR #5314), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe-gate catalog samples it and does not ledger.post.',
  },
  futuresInsuranceTopup: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — an operator moves trade fees into the insurance fund: the staff call had no page and left svc-trade until its turn comes (project-state decision PR #5314), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe-gate catalog samples it and does not ledger.post.',
  },
  subAccountTransfer: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a transfer between two sub-accounts of one person. svc-identity only asserts the transfer door (assertTransferDoor in router.ts) and moves no value; no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe-gate catalog samples it and does not ledger.post.',
  },
  burn: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — bought-back IFC taken out of the supply. The token service's buybacks left the code until their turn (project-state decision PR #5314), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  mintEmission: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — new IFC for one reward period. The token service's emissions left the code until their turn (project-state decision PR #5314), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  businessApprovalHold: BANK_FEATURE_IN_GIT,
  businessApprovalRelease: BANK_FEATURE_IN_GIT,
  businessApprovalSettle: BANK_FEATURE_IN_GIT,
  businessPayroll: BANK_FEATURE_IN_GIT,
  earnDeposit: BANK_FEATURE_IN_GIT,
  earnInterest: BANK_FEATURE_IN_GIT,
  earnPoolFund: BANK_FEATURE_IN_GIT,
  earnWithdraw: BANK_FEATURE_IN_GIT,
  loanBadDebt: BANK_FEATURE_IN_GIT,
  loanCollateralLock: BANK_FEATURE_IN_GIT,
  loanCollateralRelease: BANK_FEATURE_IN_GIT,
  loanDraw: BANK_FEATURE_IN_GIT,
  loanLiquidate: BANK_FEATURE_IN_GIT,
  loanRepay: BANK_FEATURE_IN_GIT,
  loanReserveFund: BANK_FEATURE_IN_GIT,
  deposit: BANK_FEATURE_IN_GIT,
  payReceivedHold: BANK_FEATURE_IN_GIT,
  payReceivedRelease: BANK_FEATURE_IN_GIT,
  payReceivedReturn: BANK_FEATURE_IN_GIT,
  withdrawHold: BANK_FEATURE_IN_GIT,
  withdrawReverse: BANK_FEATURE_IN_GIT,
  withdrawSettle: BANK_FEATURE_IN_GIT,
  escrowLock: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — the old person-to-person escrow in our own ledger. We hold no customer money, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.',
  },
  escrowRelease: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — the old person-to-person escrow in our own ledger. We hold no customer money, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.',
  },
  escrowRefund: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — the old person-to-person escrow in our own ledger. We hold no customer money, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.',
  },
  stake: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a customer's locked token balance. We hold no customer money, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.",
  },
  unstake: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a customer's locked token balance. We hold no customer money, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.",
  },
  staffHoldPlace: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a staff hold on a customer's balance in our ledger. We hold no customer money, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.",
  },
  staffHoldRelease: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a staff hold on a customer's balance in our ledger. We hold no customer money, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.",
  },
  staffHoldConfirm: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a staff hold on a customer's balance in our ledger. We hold no customer money, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.",
  },
  campaignRewardUnlock: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a campaign reward paid into a customer's balance. We hold no customer money, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.",
  },
  feeCharge: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a fee charged to a customer's balance. We hold no customer money and run no book of our own, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.",
  },
  futuresFundingPay: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a trade on our own order book. We hold no customer money and run no book of our own, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.',
  },
  futuresMarginAdd: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a trade on our own order book. We hold no customer money and run no book of our own, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.',
  },
  futuresMarginLock: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a trade on our own order book. We hold no customer money and run no book of our own, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.',
  },
  futuresMarginRelease: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a trade on our own order book. We hold no customer money and run no book of our own, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.',
  },
  futuresOrderMarginApply: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a trade on our own order book. We hold no customer money and run no book of our own, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.',
  },
  futuresOrderMarginHold: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a trade on our own order book. We hold no customer money and run no book of our own, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.',
  },
  futuresOrderMarginRelease: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a trade on our own order book. We hold no customer money and run no book of our own, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.',
  },
  futuresRealizeLoss: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a trade on our own order book. We hold no customer money and run no book of our own, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.',
  },
  futuresRealizeProfit: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a trade on our own order book. We hold no customer money and run no book of our own, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.',
  },
  marketMakerMakerFill: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a trade on our own order book. We hold no customer money and run no book of our own, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.',
  },
  marketMakerOrderHold: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a trade on our own order book. We hold no customer money and run no book of our own, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.',
  },
  marketMakerOrderHoldRelease: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a trade on our own order book. We hold no customer money and run no book of our own, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.',
  },
  orderHold: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a trade on our own order book. We hold no customer money and run no book of our own, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.',
  },
  orderHoldRelease: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a trade on our own order book. We hold no customer money and run no book of our own, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.',
  },
  tradeFill: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a trade on our own order book. We hold no customer money and run no book of our own, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.',
  },
  tradeFillMakerRebate: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a trade on our own order book. We hold no customer money and run no book of our own, so its caller left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.',
  },
  rewardPay: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a reward paid into a customer's balance. We hold no customer money, so its last callers left the code (project-state decision PR #5488); no service posts this and svc-ledger grants it to nobody.",
  },
  depositReverse: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a customer deposit taken back after its chain dropped it. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  withdrawReturned: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a paid-out withdrawal the rail sent back to us. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  paymentCapture: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a customer's payment into the merchant's clearing pot. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  paymentRefund: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a refund out of the merchant's clearing pot. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  paymentRefundReverse: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a refund that never left, put back into the merchant's clearing pot. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  merchantFeeEarn: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — our fee on a merchant payment. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  partnerFeeEarn: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — our share of a partner's payment fee, owed to us. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  merchantSettlement: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a merchant's cleared payments, less our fee, into their balance. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  merchantProceedsPayoutHold: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a merchant's balance held for a payout. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  merchantProceedsPayoutSettle: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a held merchant payout that left over its rail. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  merchantProceedsPayoutReverse: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a held merchant payout that failed, back to the merchant's balance. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  chargebackOpen: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a disputed payment taken back from the merchant's clearing pot, then their balance. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  chargebackShortfall: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — the part of a dispute the merchant couldn't cover, paid from the insurance fund. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  chargebackWon: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a won dispute, back to the merchant. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  chargebackShortfallRecovered: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a dispute shortfall recovered into the insurance fund. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  fxConversionHold: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a merchant's balance held for a currency conversion. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  fxConversionRelease: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a conversion that never filled, back to the merchant's balance. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  fxConversion: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a filled currency conversion of a merchant's balance. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  fxConversionReverse: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a currency conversion reversed at its own price. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
  fxConversionLateFill: {
    kind: 'socket',
    socket: '§13',
    reason:
      "§13 — a conversion that filled after its hold was released, booked against our own funds. The payment server's money part left the code until its turn (project-state decision PR #5488), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.",
  },
} as const satisfies Partial<Record<RecipeName, RecipeSocket>>;

interface RecipeMatrixRow {
  readonly name: RecipeName;
  readonly disposition: RecipeDisposition;
}

export interface RecipeMatrixInventory {
  readonly recipes: readonly RecipeName[];
  readonly rows: readonly RecipeMatrixRow[];
  readonly live: readonly RecipeName[];
  readonly sockets: readonly RecipeName[];
  readonly brokenPromises: readonly string[];
}

export function buildRecipeMatrixInventory(): RecipeMatrixInventory {
  const registry = (Object.keys(recipes) as RecipeName[]).slice().sort();
  const socketRows: Partial<Record<string, RecipeSocket>> = RECIPE_SOCKETS;
  const registrySet = new Set<string>(registry);
  const brokenPromises = Object.keys(socketRows)
    .filter((name) => !registrySet.has(name))
    .map((name) => `socket-without-registry:${name}`)
    .sort();

  const rows: RecipeMatrixRow[] = registry.map((name) => ({ name, disposition: socketRows[name] ?? { kind: 'live' } }));
  const live = rows.filter((r) => r.disposition.kind === 'live').map((r) => r.name);
  const sockets = rows.filter((r) => r.disposition.kind === 'socket').map((r) => r.name);

  return { recipes: registry, rows, live, sockets, brokenPromises };
}

export function liveRecipeKeys(inventory = buildRecipeMatrixInventory()): readonly string[] {
  return inventory.live.slice();
}

export function socketRecipeKeys(inventory = buildRecipeMatrixInventory()): readonly string[] {
  return inventory.sockets.slice();
}

export function countByKind(inventory = buildRecipeMatrixInventory()): { live: number; socket: number } {
  return { live: inventory.live.length, socket: inventory.sockets.length };
}
