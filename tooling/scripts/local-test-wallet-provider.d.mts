/** What the tests of the app use of it. */
interface Answer {
  readonly status: number;
  readonly body: unknown;
}
/** The node answered, and the answer is no. */
export const NodeSaidNo: (new (message: string) => Error) | undefined;
export function createTestWalletProvider(deps: {
  readonly origins: readonly string[];
  readonly accounts: { readonly privateKeyToAccount: (key: `0x${string}`) => unknown };
  /** A network without a node takes nothing. */
  readonly nodes?: Readonly<Record<number, ((method: string, params: readonly unknown[]) => Promise<unknown>) | null>>;
  readonly now?: () => number;
  readonly random?: (size: number) => Buffer;
  readonly noPasskey?: boolean;
  readonly saved?: {
    readonly ticketKey: string;
    readonly wallets: readonly { readonly walletId: string; readonly ownerRef: string; readonly privateKey: `0x${string}` }[];
  };
}): {
  ticketFor(asked: { walletId: string; ownerRef: string }): Answer;
  challenge(asked: { walletId: string; action: string; payload?: unknown }): Answer;
  handedIn?(asked: object): Answer;
  close?(asked: object): Answer;
  act(action: string, body: { walletId: string; payload: unknown; ticket: string; closed?: unknown }): Promise<Answer>;
};
