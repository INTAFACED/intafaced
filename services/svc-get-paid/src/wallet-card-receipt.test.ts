import { WALLET_CARD_SLOT, moreCardsAddress, payOnceAddress, walletCardAddress, walletCardId } from '@intafaced/personal-pay-vault';
import { keccak256, padHex, toHex, type Address, type Hex, type Log } from 'viem';
import { expect, it } from 'vitest';
import { walletCardReceipt } from './wallet-card-receipt.js';

const address = (i: number): Address => toHex(i, { size: 20 });
const token = address(1);
const pay = payOnceAddress(token);
const guard = walletCardAddress(pay);
const t = { from: address(2), to: address(3), nonce: toHex(9, { size: 32 }), units: 5_000_001n, validAfter: 0n, validBefore: 999n };
const card = walletCardId(t.from, WALLET_CARD_SLOT);
const log = (index: number, source: Address, event: string, fields: Hex[], amount = t.units): Log => ({
  address: source,
  logIndex: index,
  blockHash: null,
  blockNumber: null,
  transactionHash: null,
  transactionIndex: null,
  removed: false,
  topics: [keccak256(toHex(event)), ...fields.map((x) => padHex(x, { size: 32 }))],
  data: toHex(amount, { size: 32 }),
});
const transfer = 'Transfer(address,address,uint256)';
const receipt = (
  options: { amount?: bigint; recipient?: Address; contract?: Address; coin?: Address; policy?: Address; id?: Hex } = {},
) => [
  log(2, token, transfer, [t.from, pay]),
  log(3, options.policy ?? guard, 'Accepted(bytes32,bytes32,address,uint256)', [t.nonce, card, t.to]),
  log(5, options.coin ?? token, transfer, [pay, options.recipient ?? t.to], options.amount),
  log(6, options.contract ?? pay, 'Paid(bytes32,address,uint256)', [options.id ?? t.nonce, t.to]),
];

it('only a full transfer by our contract to this shop completes the card receipt', () => {
  expect(walletCardReceipt(token, t, receipt())).toEqual({ cardId: null });
  // A card for one purchase, or one that somebody else holds: our other contract, whatever number it has.
  expect(walletCardReceipt(token, t, receipt({ policy: moreCardsAddress(pay) }))).toEqual({ cardId: card });
  for (const other of [
    { amount: t.units - 1n },
    { recipient: address(7) },
    { contract: address(9) },
    { coin: address(10) },
    { policy: address(11) },
    { id: toHex(10, { size: 32 }) },
  ])
    expect(walletCardReceipt(token, t, receipt(other))).toBeNull();
  expect(
    walletCardReceipt(
      token,
      t,
      receipt().filter((e) => e.logIndex !== 5),
    ),
  ).toBeNull();
});
