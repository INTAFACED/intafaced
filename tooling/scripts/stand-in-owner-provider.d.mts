import type { EmbeddedWalletPasskey } from '@intafaced/contracts/protocol-embedded-wallet';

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
  readonly account: { readonly address: `0x${string}`; signTransaction(transaction: never): Promise<`0x${string}`> };
  readonly name: string;
  readonly organizationId: string;
  readonly userId: string;
  readonly privateKey: `0x${string}`;
  email: string;
  readonly passkeys: readonly { readonly id: string; readonly credentialId: string }[];
}
export interface StandInOwnerProvider {
  join(person: { credentialId: string; publicKey: string; privateKey?: `0x${string}` }): {
    address: `0x${string}`;
    providerWalletId: string;
  };
  submit(path: string, stamp: string | null, body: string, attested?: string | null): Promise<Answer>;
  /** By the app's own service. `path` stands after `/public/v1/`. */
  ask(path: string, stamp: string, body: string): Promise<Answer>;
  readonly faults: {
    spoil: ((activity: StandInActivity, person: StandInPerson) => unknown) | null;
    before: ((asked: { path: string; body: string }) => Answer | null | Promise<Answer | null>) | null;
    openDoor: boolean;
  };
  signatures(): number;
  readonly mailed: readonly { readonly to: string; readonly code: string; readonly at: number }[];
  readonly signers: { readonly givesKeys: string; readonly takesCodes: string };
  personAt(providerWalletId: string): StandInPerson | undefined;
}
export function standInOwnerProvider(deps: {
  viem: Pick<typeof import('viem'), 'parseTransaction'>;
  accounts: Pick<typeof import('viem/accounts'), 'privateKeyToAccount' | 'sign'>;
  now?: () => number;
  origins?: readonly string[] | null;
  /** The public key of the app's service, in its short form, and the organisation that it speaks for. */
  service?: { readonly publicKey: string; readonly organizationId: string } | null;
}): StandInOwnerProvider;

/** The organisation and the key of a test stack's own service. */
export function standInService(): { organizationId: string; publicKey: string; privateKey: string };
/** The same at `url`, on this machine alone. */
export function standInHost(provider: StandInOwnerProvider, port?: number): Promise<{ url: string; close(): Promise<void> }>;

export interface StandInPasskey {
  readonly credentialId: string;
  readonly publicKey: string;
  asked(): number;
  made(): EmbeddedWalletPasskey;
  assert(challenge: string): Promise<{
    ok: true;
    data: { credentialId: string; clientDataJSON: string; authenticatorData: string; signature: string };
  }>;
}
export function standInPasskey(options?: { origin?: string; synced?: boolean }): StandInPasskey;
