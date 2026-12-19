import type { Market } from '../spot/types.js';
import { isDerivativesAccessError } from './derivatives-access.js';

const GATED_LIST_UNKNOWN = 'trade.gated_list_unknown' as const;
const GATED_MARKET_NOT_ORDERABLE = 'trade.market_not_orderable' as const;

export interface GatedBlocker {
  readonly code: string;
  readonly message: string;
}

export interface GatedContract {
  readonly symbol: string;
  readonly marketId: string;
  readonly open: boolean;
  readonly code: string | null;
  readonly message: string | null;
  readonly blockers: readonly GatedBlocker[];
}

export interface GatedListSubject {
  readonly userId: string;
  readonly tier: string | null;
  readonly region: string | null;
}

export interface GatedListDeps {
  markets(): Promise<readonly Market[]>;
  planeRefusal(): GatedBlocker | null;
  orderPathRefusal(): GatedBlocker | null;
  orderable(market: Market): boolean;
  emailProved(userId: string): Promise<boolean>;
  checkAccess(subject: GatedListSubject): Promise<void>;
}

const EMAIL_REQUIRED: GatedBlocker = {
  code: 'trade.email_proof_required',
  message: 'Prove your email before placing an order.',
};

const UNKNOWN: GatedBlocker = { code: GATED_LIST_UNKNOWN, message: 'This check could not be read, so the contract is shown as blocked.' };

async function blockerOf(check: () => Promise<void>): Promise<GatedBlocker | null> {
  try {
    await check();
    return null;
  } catch (err) {
    if (isDerivativesAccessError(err)) return { code: err.code, message: err.message };
    return UNKNOWN;
  }
}

function marketBlocker(market: Market, orderable: boolean): GatedBlocker | null {
  if (market.status !== 'active') return { code: `trade.market_${market.status}`, message: `This contract is ${market.status}.` };
  if (!orderable) return { code: GATED_MARKET_NOT_ORDERABLE, message: 'This contract does not take orders now.' };
  return null;
}

export async function readGatedList(deps: GatedListDeps, subject: GatedListSubject): Promise<GatedContract[]> {
  const markets = (await deps.markets()).filter((market) => market.kind === 'futures');
  const plane = deps.planeRefusal();
  const path = deps.orderPathRefusal();
  const [email, access] = await Promise.all([
    deps.emailProved(subject.userId).then(
      (proved) => (proved ? null : EMAIL_REQUIRED),
      () => UNKNOWN,
    ),
    blockerOf(() => deps.checkAccess(subject)),
  ]);
  return markets
    .map((market) => {
      const blockers = [plane, path, marketBlocker(market, deps.orderable(market)), email, access].filter(
        (blocker): blocker is GatedBlocker => blocker !== null,
      );
      const first = blockers[0] ?? null;
      return {
        symbol: market.symbol,
        marketId: market.id,
        open: first === null,
        code: first?.code ?? null,
        message: first?.message ?? null,
        blockers,
      };
    })
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
}
