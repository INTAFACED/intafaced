/** What the tests of the app use of it. */
interface Answer {
  readonly status: number;
  readonly body: unknown;
}
export function createTestWalletProvider(deps: {
  readonly origins: readonly string[];
  readonly accounts: { readonly privateKeyToAccount: (key: `0x${string}`) => unknown };
  readonly nodes?: Readonly<Record<number, unknown>>;
  readonly now?: () => number;
  readonly random?: (size: number) => Buffer;
  readonly noPasskey?: boolean;
  readonly saved?: {
    readonly ticketKey: string;
    readonly wallets: readonly { readonly walletId: string; readonly ownerRef: string; readonly privateKey: `0x${string}` }[];
  };
}): {
  ticketFor(asked: { walletId: string; ownerRef: string; sessionId: string; act: string; hash: string }): Answer;
  challenge(asked: { walletId: string; action: string; payload?: unknown }): Answer;
  act(action: string, body: { walletId: string; payload: unknown; ticket: string }): Promise<Answer>;
};
