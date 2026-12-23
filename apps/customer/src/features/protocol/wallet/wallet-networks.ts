// External: Phantom lists Arbitrum under "Unsupported networks" (help.phantom.com, "Supported networks (chains) in Phantom", read 22 December 2026).
const NOT_SHOWN: Readonly<Record<string, readonly number[]>> = { 'app.phantom': [42_161, 421_614] };

/** Whether this wallet is known not to show a network: money that arrives there is the person's, but their wallet doesn't list it. */
export function walletHides(rdns: string | null | undefined, chainId: number): boolean {
  return (rdns ? NOT_SHOWN[rdns.toLowerCase()] : undefined)?.includes(chainId) ?? false;
}
