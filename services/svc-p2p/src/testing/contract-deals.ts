import type { ContractEscrowSetting } from '../contract-escrow.js';
import { contractOrderRef, type ContractDealRead, type DisputeRecord, type P2pService, type TradeRecord } from '../p2p-service.js';

const BUYER_WALLET = '0x2222222222222222222222222222222222222222';
const SELLER_WALLET = '0x3333333333333333333333333333333333333333';
const TEST_CONTRACT = {
  chainId: 84532,
  token: '0x000000000000000000000000000000000000d011',
  decimals: 18,
  buyerWallet: BUYER_WALLET,
  escrow: '0x00000000000000000000000000000000000e5c01',
  judge: '0x00000000000000000000000000000000000e5c02',
};

/** What a buyer's own app adds to a take: the contract, and the wallet it pays. */
export const CONTRACT_TAKE = { escrowKind: 'contract', buyerWallet: BUYER_WALLET } as const;

type Take = Omit<Parameters<P2pService['takeOffer']>[0], 'contract'>;
type Ruling = Pick<Parameters<P2pService['resolveDispute']>[0], 'tradeId' | 'moderatorId' | 'resolution' | 'notes'>;

/** The escrow contract as a test plays it: one deal per order, moved by the parties' own wallets. */
export function testDeals(service: () => P2pService) {
  const deals = new Map<string, ContractDealRead>();
  const move = (tradeId: string, change: Partial<ContractDealRead>): Promise<TradeRecord> => {
    const deal = { ...deals.get(tradeId)!, ...change };
    deals.set(tradeId, deal);
    return service().syncContractDeal({ tradeId, by: 'support', deal });
  };
  const order = (input: Take): Promise<TradeRecord> => service().takeOffer({ ...input, contract: TEST_CONTRACT });
  const fund = (trade: TradeRecord): Promise<TradeRecord> => {
    const { units, paymentWindowSeconds } = trade.contract!;
    const deal: ContractDealRead = {
      dealId: String(deals.size + 1),
      chainId: TEST_CONTRACT.chainId,
      escrow: TEST_CONTRACT.escrow,
      orderRef: contractOrderRef(trade.id),
      seller: SELLER_WALLET,
      buyer: BUYER_WALLET,
      token: TEST_CONTRACT.token,
      amount: units,
      arbiter: TEST_CONTRACT.judge,
      paymentWindowSeconds: paymentWindowSeconds!,
      paymentDeadline: Math.floor(Date.now() / 1000) + paymentWindowSeconds! + 1,
      state: 'locked',
      disputedBy: null,
      pendingRuling: null,
    };
    deals.set(trade.id, deal);
    return service().attachContractDeal({ tradeId: trade.id, actorId: trade.sellerId, deal });
  };
  /** The same contract as the router reaches it, carrying `asset`. */
  const setting = (asset: string): ContractEscrowSetting => ({
    tokens: { [asset]: { address: TEST_CONTRACT.token, decimals: TEST_CONTRACT.decimals } },
    reader: {
      status: async () => ({
        testnet: {
          chainId: TEST_CONTRACT.chainId,
          label: 'TEST chain',
          deployed: true,
          escrow: TEST_CONTRACT.escrow,
          judge: TEST_CONTRACT.judge,
          blocker: null,
        },
        mainnet: { available: false, blocker: 'audit.external' },
        audited: false,
      }),
      deal: async (_ctx, dealId) => [...deals.values()].find((deal) => deal.dealId === dealId)!,
      ruling: async () => ({ chainId: TEST_CONTRACT.chainId, to: TEST_CONTRACT.judge, data: '0x', value: '0', summary: 'TEST ruling' }),
    },
  });
  return {
    setting,
    order,
    fund,
    take: async (input: Take): Promise<TradeRecord> => fund(await order(input)),
    paid: (tradeId: string) => move(tradeId, { state: 'paid' }),
    released: (tradeId: string) => move(tradeId, { state: 'released' }),
    refunded: (tradeId: string) => move(tradeId, { state: 'refunded' }),
    async disputed(tradeId: string, openedBy: string): Promise<DisputeRecord> {
      const trade = await service().getTrade(tradeId);
      await move(tradeId, { state: 'disputed', disputedBy: openedBy === trade.buyerId ? BUYER_WALLET : SELLER_WALLET });
      return service().getDispute(tradeId);
    },
    async ruled(ruling: Ruling): Promise<TradeRecord> {
      await service().resolveDispute({ ...ruling, fourEyes: true, consumeApproval: async () => undefined });
      return move(ruling.tradeId, { state: ruling.resolution === 'release' ? 'released' : 'refunded' });
    },
  };
}
