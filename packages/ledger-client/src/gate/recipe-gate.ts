import { LedgerError, parseAmount, recipes, type PostRequest, type RecipeName } from '../index.js';

export const RECIPE_REQUIRED_CODE = 'ledger.recipe_required';

type WireEntry = {
  account: { ownerType: string; kind: string; ownerId?: string; purpose?: string };
  direction: string;
};

type WirePost = {
  module: string;
  reason: string;
  entries: readonly WireEntry[];
};

type RepeatRule = {
  prefix: readonly string[];
  tokens: ReadonlySet<string>;
  minTail: number;
};

type CatalogRow = {
  name: RecipeName;
  minLegs: number;
  signatures: ReadonlySet<string>;
  repeats: readonly RepeatRule[];
};

const U = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const S1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const AMT = parseAmount('10');
const CAMPAIGN_REWARD_KEY = `task:${S1}:${U}:once`;

function purposeHead(purpose: string | undefined): string {
  if (!purpose) return '';
  return purpose.split(':')[0] ?? '';
}

function accountRole(account: WireEntry['account']): string {
  if (account.ownerType === 'user' || account.ownerType === 'subaccount') return '';
  const ownerId = account.ownerId ?? '';
  const parts = ownerId.split(':');
  if (ownerId.length === 0 || parts.some((part) => part.length === 0)) return ownerId;
  if (account.ownerType === 'treasury') {
    if (parts.length === 1) return ownerId;
    return `${parts[0]}:*`;
  }
  if (parts.length <= 2) return ownerId;
  return `${parts.slice(0, -1).join(':')}:*`;
}

function legSignature(entry: WireEntry): string {
  return `${entry.account.ownerType}|${entry.account.kind}|${entry.direction}|${purposeHead(entry.account.purpose)}|${accountRole(entry.account)}`;
}

function recipeError(module: string, reason: string): LedgerError {
  return new LedgerError(
    `POST /trpc/post only accepts ledger-client recipes; '${module}/${reason}' is not a known recipe`,
    RECIPE_REQUIRED_CODE,
  );
}

function isHouseFees(account: WireEntry['account']): boolean {
  return account.ownerType === 'house' && account.kind === 'available' && (account.ownerId ?? '').startsWith('fees:');
}

function isRewardsEngine(account: WireEntry['account']): boolean {
  return account.ownerType === 'house' && account.kind === 'available' && account.ownerId === 'rewards-engine';
}

function matchesFeeSweep(input: WirePost): boolean {
  if (input.module !== 'token' || input.reason !== 'token.fee.swept' || input.entries.length !== 2) return false;
  const [a, b] = input.entries;
  return (
    a !== undefined &&
    b !== undefined &&
    a.direction === 'credit' &&
    isHouseFees(a.account) &&
    b.direction === 'debit' &&
    isRewardsEngine(b.account)
  );
}

function samplePosts(): Array<{ name: RecipeName; post: PostRequest }> {
  return [
    {
      name: 'sweepFeesToRewards',
      post: recipes.sweepFeesToRewards({ windowId: 'w1', sourceModule: 'trade', assetId: 'USDT', amount: AMT }),
    },
    {
      name: 'campaignRewardLock',
      post: recipes.campaignRewardLock({ rewardKey: CAMPAIGN_REWARD_KEY, userId: U, assetId: 'USDT', amount: AMT }),
    },
    {
      name: 'campaignRewardForfeit',
      post: recipes.campaignRewardForfeit({ rewardKey: CAMPAIGN_REWARD_KEY, userId: U, assetId: 'USDT', amount: AMT }),
    },
    ...extraShapePosts(),
  ];
}

function extraShapePosts(): Array<{ name: RecipeName; post: PostRequest }> {
  const posts: Array<{ name: RecipeName; post: PostRequest }> = [
    {
      name: 'builderFeeEarn',
      post: recipes.builderFeeEarn({
        venueId: 'test-venue-sim',
        venueAccount: '0x00000000000000000000000000000000000000a1',
        fillId: 'f-builder',
        assetId: 'USDC',
        amount: AMT,
        userId: U,
      }),
    },
    {
      name: 'builderFeeReceive',
      post: recipes.builderFeeReceive({ venueId: 'test-venue-sim', claimId: 'p-builder', assetId: 'USDC', amount: AMT }),
    },
    {
      name: 'ownFundsMove',
      post: recipes.ownFundsMove({
        from: { kind: 'venue-builder-account', venueId: 'test-venue-sim' },
        to: { kind: 'treasury-wallet', walletId: 'test' },
        assetId: 'USDC',
        amount: AMT,
        reference: '0xtest',
      }),
    },
    {
      name: 'ownFundsMove',
      post: recipes.ownFundsMove({
        from: { kind: 'venue-builder-account', venueId: 'test-venue-sim' },
        to: { kind: 'treasury-wallet', walletId: 'test' },
        assetId: 'USDC',
        amount: AMT,
        reference: '0xtest-one-cost',
        costs: [{ kind: 'venue-withdrawal-fee', paidTo: 'test-venue-sim', amount: AMT }],
      }),
    },
    {
      name: 'ownFundsMove',
      post: recipes.ownFundsMove({
        from: { kind: 'venue-builder-account', venueId: 'test-venue-sim' },
        to: { kind: 'treasury-wallet', walletId: 'test' },
        assetId: 'USDC',
        amount: AMT,
        reference: '0xtest-two-costs',
        costs: [
          { kind: 'venue-withdrawal-fee', paidTo: 'test-venue-sim', amount: AMT },
          { kind: 'network-fee', paidTo: 'test-chain', amount: AMT },
        ],
      }),
    },
    {
      name: 'campaignBudgetFund',
      post: recipes.campaignBudgetFund({ campaignId: 'test-campaign', decisionId: 'approval-test', assetId: 'USDC', amount: AMT }),
    },
    {
      name: 'rewardOwe',
      post: recipes.rewardOwe({
        campaignId: 'test-campaign',
        rewardId: `campaign:test-campaign:${U}:test`,
        userId: U,
        kind: 'reward',
        assetId: 'USDC',
        amount: AMT,
        ceiling: { perCampaign: AMT, total: AMT },
        owedSoFar: { campaign: 0n, total: 0n },
      }),
    },
    {
      name: 'rewardPayOut',
      post: recipes.rewardPayOut({
        rewardId: `campaign:test-campaign:${U}:test`,
        from: { kind: 'treasury-wallet', walletId: 'test' },
        toWallet: '0x00000000000000000000000000000000000000c1',
        chainTx: '0xtest',
        assetId: 'USDC',
        amount: AMT,
      }),
    },
    {
      name: 'rewardReclaim',
      post: recipes.rewardReclaim({
        campaignId: 'test-campaign',
        rewardId: `campaign:test-campaign:${U}:test`,
        caseId: 'risk-test',
        assetId: 'USDC',
        amount: AMT,
      }),
    },
    {
      name: 'feeShareBudgetFund',
      post: recipes.feeShareBudgetFund({ venueId: 'test-venue', claimId: 'claim-test', assetId: 'USDC', claimAmount: AMT, amount: AMT }),
    },
    {
      name: 'feeShareOwe',
      post: recipes.feeShareOwe({
        venueId: 'test-venue',
        venueAccount: '0xtest',
        fillId: 'fill-test',
        recipient: { kind: 'lead-trader', userId: U },
        assetId: 'USDC',
        feeEarned: AMT,
        rate: { bps: 10_000 },
        amount: AMT,
        sharedSoFarOnFill: 0n,
      }),
    },
    {
      name: 'feeSharePayOut',
      post: recipes.feeSharePayOut({
        recipient: { kind: 'lead-trader', userId: U },
        from: { kind: 'treasury-wallet', walletId: 'test' },
        toWallet: '0x00000000000000000000000000000000000000c1',
        chainTx: '0xtest',
        assetId: 'USDC',
        amount: AMT,
      }),
    },
    {
      name: 'chargeEarn',
      post: recipes.chargeEarn({ module: 'agents', saleId: 'sale-test', userId: U, assetId: 'USDC', price: { perUnit: AMT }, units: 1n }),
    },
    {
      name: 'chargeCollect',
      post: recipes.chargeCollect({
        module: 'agents',
        userId: U,
        to: { kind: 'treasury-wallet', walletId: 'test' },
        paymentId: '0xtest',
        assetId: 'USDC',
        amount: AMT,
      }),
    },
    {
      name: 'academyPurchase',
      post: recipes.academyPurchase({
        course: 'test-course',
        userId: U,
        n: 1n,
        assetId: 'USDC',
        amount: AMT,
        to: { kind: 'treasury-wallet', walletId: 'test' },
        paymentId: `0x${'a'.repeat(64)}`,
      }),
    },
    {
      name: 'academyPurchaseRefund',
      post: recipes.academyPurchaseRefund({
        course: 'test-course',
        userId: U,
        n: 1n,
        assetId: 'USDC',
        amount: AMT,
        from: { kind: 'treasury-wallet', walletId: 'test' },
        paymentId: `0x${'b'.repeat(64)}`,
      }),
    },
    {
      name: 'chargeCollect',
      post: recipes.chargeCollect({
        module: 'agents',
        userId: U,
        to: { kind: 'partner-reserve', partnerId: 'test' },
        paymentId: 'partner-payment-test',
        assetId: 'USDC',
        amount: AMT,
      }),
    },
    {
      name: 'partnerFeeEarn',
      post: recipes.partnerFeeEarn({
        partnerId: 'test-partner',
        module: 'merchant',
        paymentId: 'pay-test',
        assetId: 'USDC',
        grossAmount: AMT,
        rate: { bps: 100 },
      }),
    },
    {
      name: 'partnerFeeEarn',
      post: recipes.partnerFeeEarn({
        partnerId: 'test-partner',
        module: 'pay',
        paymentId: 'pay-test',
        assetId: 'USDC',
        grossAmount: AMT,
        rate: { bps: 100 },
      }),
    },
    {
      name: 'partnerShareEarn',
      post: recipes.partnerShareEarn({ partnerId: 'test-partner', module: 'bank', paymentId: 'pay-test', assetId: 'USDC', amount: AMT }),
    },
    {
      name: 'partnerShareReturn',
      post: recipes.partnerShareReturn({
        partnerId: 'test-partner',
        module: 'bank',
        paymentId: 'pay-test',
        refundId: 'refund-test',
        assetId: 'USDC',
        amount: AMT,
      }),
    },
    {
      name: 'merchantFeeEarn',
      post: recipes.merchantFeeEarn({
        module: 'pay',
        merchantId: U,
        paymentId: 'pay-test',
        assetId: 'USDC',
        grossAmount: AMT,
        rate: { bps: 100 },
      }),
    },
    {
      name: 'partnerFeeSettle',
      post: recipes.partnerFeeSettle({
        partnerId: 'test-partner',
        module: 'merchant',
        to: { kind: 'treasury-wallet', walletId: 'test' },
        settlementLineId: 'line-test',
        assetId: 'USDC',
        amount: AMT,
      }),
    },
    {
      name: 'feeGiveBackOwe',
      post: recipes.feeGiveBackOwe({
        venueId: 'test-venue',
        venueAccount: '0xtest',
        fillId: 'f-test',
        userId: '11111111-1111-4111-8111-111111111111',
        assetId: 'USDC',
        feePaid: AMT,
        amount: AMT,
        approvers: ['test-approver-a', 'test-approver-b'],
      }),
    },
    {
      name: 'feeGiveBackPayOut',
      post: recipes.feeGiveBackPayOut({
        userId: '11111111-1111-4111-8111-111111111111',
        from: { kind: 'treasury-wallet', walletId: 'test' },
        toWallet: '0x00000000000000000000000000000000000000c1',
        chainTx: '0xtest',
        assetId: 'USDC',
        amount: AMT,
      }),
    },
  ];

  return posts;
}

function deriveRepeatRules(samples: readonly (readonly string[])[]): RepeatRule[] {
  const byPrefix = new Map<string, { prefix: string[]; tokens: Set<string>; minTail: number }>();
  for (const shorter of samples) {
    if (shorter.length < 2) continue;
    const token = shorter[shorter.length - 1];
    if (!token) continue;
    let run = 0;
    for (let i = shorter.length - 1; i >= 0 && shorter[i] === token; i--) run += 1;
    const prefix = shorter.slice(0, shorter.length - run);
    if (prefix.length === 0 || run < 1) continue;
    const extended = samples.some((longer) => {
      if (longer.length <= shorter.length) return false;
      if (longer.length < prefix.length) return false;
      for (let i = 0; i < prefix.length; i++) if (longer[i] !== prefix[i]) return false;
      for (let i = prefix.length; i < longer.length; i++) if (longer[i] !== token) return false;
      return true;
    });
    if (!extended) continue;
    const key = prefix.join(';');
    const existing = byPrefix.get(key);
    if (existing) {
      existing.tokens.add(token);
      existing.minTail = Math.min(existing.minTail, run);
      continue;
    }
    byPrefix.set(key, { prefix, tokens: new Set([token]), minTail: run });
  }
  return [...byPrefix.values()];
}

function matchesRepeat(rules: readonly RepeatRule[], sigs: readonly string[]): boolean {
  for (const rule of rules) {
    if (sigs.length < rule.prefix.length + rule.minTail) continue;
    let ok = true;
    for (let i = 0; i < rule.prefix.length; i++) {
      if (sigs[i] !== rule.prefix[i]) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    for (let i = rule.prefix.length; i < sigs.length; i++) {
      if (!rule.tokens.has(sigs[i] ?? '')) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

function buildCatalog(): { catalog: Map<string, CatalogRow>; sampled: ReadonlySet<RecipeName> } {
  const grouped = new Map<string, { name: RecipeName; minLegs: number; signatures: Set<string>; legs: string[][] }>();
  const sampled = new Set<RecipeName>();

  for (const { name, post } of samplePosts()) {
    sampled.add(name);
    const key = `${post.module}::${post.reason}`;
    const legs = post.entries.map((entry) => legSignature(entry));
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, { name, minLegs: post.entries.length, signatures: new Set([legs.join(';')]), legs: [legs] });
      continue;
    }
    if (existing.name !== name) {
      throw new Error(`recipe catalog key ${key} is shared by ${existing.name} and ${name}`);
    }
    existing.minLegs = Math.min(existing.minLegs, post.entries.length);
    existing.signatures.add(legs.join(';'));
    existing.legs.push(legs);
  }

  const catalog = new Map<string, CatalogRow>();
  for (const [key, row] of grouped) {
    catalog.set(key, {
      name: row.name,
      minLegs: row.minLegs,
      signatures: row.signatures,
      repeats: deriveRepeatRules(row.legs),
    });
  }
  return { catalog, sampled };
}

const { catalog: RECIPE_CATALOG, sampled: SAMPLED_RECIPES } = buildCatalog();

export function unsampledRecipeNames(): readonly RecipeName[] {
  return (Object.keys(recipes) as RecipeName[]).filter((name) => !SAMPLED_RECIPES.has(name)).sort();
}

export function recipeCatalogRows(): readonly {
  readonly key: string;
  readonly name: RecipeName;
  readonly minLegs: number;
  readonly signatures: readonly string[];
  readonly repeats: readonly { readonly prefix: readonly string[]; readonly tokens: readonly string[]; readonly minTail: number }[];
}[] {
  return [...RECIPE_CATALOG].map(([key, row]) => ({
    key,
    name: row.name,
    minLegs: row.minLegs,
    signatures: [...row.signatures].sort(),
    repeats: row.repeats.map((r) => ({ prefix: [...r.prefix], tokens: [...r.tokens].sort(), minTail: r.minTail })),
  }));
}

export function recipeGateSamples(): readonly { readonly name: RecipeName; readonly post: PostRequest }[] {
  return samplePosts();
}

function catalogRecipe(input: WirePost): RecipeName | null {
  const spec = RECIPE_CATALOG.get(`${input.module}::${input.reason}`);
  if (!spec) return null;
  if (input.entries.length < spec.minLegs) return null;

  const sigs = input.entries.map((entry) => legSignature(entry));
  if (spec.signatures.has(sigs.join(';'))) return spec.name;
  if (matchesRepeat(spec.repeats, sigs)) return spec.name;
  return null;
}

export function recipeCandidates(input: WirePost): RecipeName[] {
  const found: RecipeName[] = [];
  if (matchesFeeSweep(input)) found.push('sweepFeesToRewards');
  const catalog = catalogRecipe(input);
  if (catalog !== null && !found.includes(catalog)) found.push(catalog);
  return found;
}

export function assertKnownRecipePost(input: WirePost): void {
  if (recipeCandidates(input).length > 0) return;
  throw recipeError(input.module, input.reason);
}
