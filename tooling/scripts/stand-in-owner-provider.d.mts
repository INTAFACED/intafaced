interface Answer {
  status: number;
  body: unknown;
}
export interface StandInActivity {
  readonly status: string;
  readonly result: Record<string, Record<string, string>>;
  readonly [field: string]: unknown;
}
export interface StandInPerson {
  readonly account: { signTransaction(transaction: never): Promise<`0x${string}`> };
}
export interface StandInOwnerProvider {
  join(person: { credentialId: string; publicKey: string; privateKey?: `0x${string}` }): {
    address: `0x${string}`;
    providerWalletId: string;
  };
  submit(path: string, stamp: string, body: string): Promise<Answer>;
  readonly faults: {
    spoil: ((activity: StandInActivity, person: StandInPerson) => unknown) | null;
    before: ((asked: { path: string; body: string }) => Answer | null | Promise<Answer | null>) | null;
  };
  signatures(): number;
}
export function standInOwnerProvider(deps: {
  viem: Pick<typeof import('viem'), 'parseTransaction'>;
  accounts: Pick<typeof import('viem/accounts'), 'privateKeyToAccount' | 'sign'>;
  now?: () => number;
  origins?: readonly string[] | null;
}): StandInOwnerProvider;

export interface StandInPasskey {
  readonly credentialId: string;
  readonly publicKey: string;
  asked(): number;
  assert(challenge: string): Promise<{
    ok: true;
    data: { credentialId: string; clientDataJSON: string; authenticatorData: string; signature: string };
  }>;
}
export function standInPasskey(options?: { origin?: string }): StandInPasskey;
