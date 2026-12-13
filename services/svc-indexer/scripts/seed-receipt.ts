/** External: viem's `waitForTransactionReceipt` resolves a reverted receipt; it does not throw. */
export function assertSeedReceipt(receipt: { readonly status: string }): void {
  if (receipt.status !== 'success') {
    throw new Error(`DevVenue seed failed: receipt status ${receipt.status}`);
  }
}
