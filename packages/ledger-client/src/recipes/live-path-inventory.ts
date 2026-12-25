import { recipes, type RecipeName } from './index.js';

export interface RecipeSocket {
  readonly kind: 'socket';
  readonly socket: '§13';
  readonly reason: string;
}

type RecipeDisposition = { readonly kind: 'live' } | RecipeSocket;

export const RECIPE_SOCKETS = {
  feeShareBudgetFund: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — part of a collected builder fee set aside for the fee shares we owe. Copy trading left the code until its turn (project-state decision PR #5314), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.',
  },
  feeShareOwe: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — the share of our builder fee on one fill that we owe a lead trader or an affiliate, refused above its rate and above the fee. Copy trading left the code until its turn (project-state decision PR #5314), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept. The recipe-gate catalog samples it and does not ledger.post.',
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
  sweepFeesToRewards: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — house fee revenue swept into the rewards engine pot. The campaigns service left the code until its turn (project-state decision PR #5314), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept.',
  },
  campaignRewardLock: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — reward funds locked from the rewards engine into a campaign lock pot. The campaigns service left the code until its turn (project-state decision PR #5314), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept.',
  },
  campaignRewardForfeit: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — locked campaign reward funds returned from the lock pot to the rewards engine. The campaigns service left the code until its turn (project-state decision PR #5314), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept.',
  },
  campaignBudgetFund: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — rewards engine funds set aside for a campaign budget. The campaigns service left the code until its turn (project-state decision PR #5314), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept.',
  },
  rewardOwe: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — a campaign reward owed from a campaign budget to the owed pot, refused past the owner ceilings. The campaigns service left the code until its turn (project-state decision PR #5314), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept.',
  },
  rewardPayOut: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — an owed campaign reward paid from an own-funds place to the winner wallet, keyed on the chain transaction. The campaigns service left the code until its turn (project-state decision PR #5314), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept.',
  },
  rewardReclaim: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — an unpaid owed campaign reward reclaimed back to the rewards engine by a risk decision. The campaigns service left the code until its turn (project-state decision PR #5314), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept.',
  },
  chargeEarn: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — metered usage fee earned for a module. The agents service left the code until its turn (project-state decision PR #5314 / #5610, tag before-purge-2026-12-25), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept.',
  },
  chargeCollect: {
    kind: 'socket',
    socket: '§13',
    reason:
      '§13 — metered usage fee collected from a receivable into an own-funds place. The agents service left the code until its turn (project-state decision PR #5314 / #5610, tag before-purge-2026-12-25), so no production service posts this and svc-ledger grants it to no caller (caller-allowlist.ts). The recipe itself is kept.',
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
