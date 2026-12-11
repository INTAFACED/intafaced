import { type ReceivingWalletSaveInput } from '@intafaced/contracts/merchant-receiving-wallet';
import type { DestinationProof } from '../access/destination-step-up';
import type { PortalTools } from '../api-tools';
import './wallet-refusals';
import {
  PAY_MERCHANT_RECEIVING_WALLET_CANCEL_PENDING,
  PAY_MERCHANT_RECEIVING_WALLET_GET,
  PAY_MERCHANT_RECEIVING_WALLET_OUTSIDE_FUNDS,
  PAY_MERCHANT_RECEIVING_WALLET_SAVE,
} from '@intafaced/contracts/pay-merchant-receiving-wallet-procedures';

export const walletApi = ({ queryRecord, mutateRecord, confirmReceivingWalletStepUp }: PortalTools) => ({
  receivingWallet: (signal?: AbortSignal) => queryRecord(PAY_MERCHANT_RECEIVING_WALLET_GET, {}, signal),
  confirmReceivingWallet: (wallet: { merchantId: string; family: 'evm'; extendedPublicKey: string }, proof: DestinationProof) =>
    confirmReceivingWalletStepUp(wallet, proof),
  saveReceivingWallet: (input: ReceivingWalletSaveInput) => mutateRecord(PAY_MERCHANT_RECEIVING_WALLET_SAVE, input),
  cancelReceivingWalletPending: () => mutateRecord(PAY_MERCHANT_RECEIVING_WALLET_CANCEL_PENDING, {}),
  outsideFunds: (signal?: AbortSignal) => queryRecord(PAY_MERCHANT_RECEIVING_WALLET_OUTSIDE_FUNDS, {}, signal),
});
