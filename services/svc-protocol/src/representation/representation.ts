import { isExplicitDevOrTest } from '@intafaced/config';
import { getAddress as toChecksum, hashMessage, recoverAddress, type Address, type Hex } from 'viem';

export const REPRESENTATION_UNSET = 'compliance.representation_unset' as const;
const REPRESENTATION_VERSION_STALE = 'compliance.representation_version_stale' as const;
export const REPRESENTATION_SIGNATURE_NOT_OWNER = 'compliance.representation_signature_not_owner' as const;

export type RepresentationRefusalCode =
  typeof REPRESENTATION_UNSET | typeof REPRESENTATION_VERSION_STALE | typeof REPRESENTATION_SIGNATURE_NOT_OWNER;

export class RepresentationRefusedError extends Error {
  constructor(
    readonly code: RepresentationRefusalCode,
    message: string,
  ) {
    super(message);
    this.name = 'RepresentationRefusedError';
  }
}

export interface RepresentationSetting {
  readonly version: string;
  readonly text: string;
}

export function representationFromSetting(
  version: string | undefined,
  text: string | undefined,
  rawAppEnv: string | undefined,
): RepresentationSetting | null {
  const v = version?.trim() ?? '';
  const t = text?.trim() ?? '';
  if (!v || !t) return null;
  if (/^(?:test|draft)/i.test(v) && !isExplicitDevOrTest(rawAppEnv))
    throw new Error(
      `PROTOCOL_REPRESENTATION_VERSION is a TEST or draft version but APP_ENV=${rawAppEnv ?? '(unset)'} is not the local test stack (APP_ENV must be exactly "dev" or "test"). Refusing to boot.`,
    );
  return { version: v, text: t };
}

export interface RepresentationRecord {
  readonly chainId: number;
  readonly address: Address;
  readonly version: string;
  readonly message: string;
  readonly signature: Hex;
  readonly acceptedAt: Date;
}

export interface RepresentationStore {
  find(chainId: number, address: Address, version: string): Promise<RepresentationRecord | null>;
  put(record: Omit<RepresentationRecord, 'acceptedAt'>): Promise<RepresentationRecord>;
}

function representationMessage(args: { setting: RepresentationSetting; chainId: number; address: Address }): string {
  return [
    'INTAFACED — representation before signing',
    '',
    args.setting.text,
    '',
    `version: ${args.setting.version}`,
    `address: ${toChecksum(args.address)}`,
    `chain:   ${args.chainId}`,
    '',
    'Signing this records that you accepted the text above. It grants no permission and moves no funds.',
  ].join('\n');
}

function requireSetting(setting: RepresentationSetting | null): RepresentationSetting {
  if (!setting) {
    throw new RepresentationRefusedError(
      REPRESENTATION_UNSET,
      'The representation before signing is not published, so no signing action can start.',
    );
  }
  return setting;
}

export interface RepresentationStatus {
  readonly version: string;
  readonly text: string;
  readonly message: string;
  readonly accepted: boolean;
  readonly acceptedAt: Date | null;
}

export async function representationStatus(
  store: RepresentationStore,
  setting: RepresentationSetting | null,
  chainId: number,
  address: Address,
): Promise<RepresentationStatus> {
  const current = requireSetting(setting);
  const owner = toChecksum(address);
  const found = await store.find(chainId, owner, current.version);
  return {
    version: current.version,
    text: current.text,
    message: representationMessage({ setting: current, chainId, address: owner }),
    accepted: found !== null,
    acceptedAt: found?.acceptedAt ?? null,
  };
}

export async function acceptRepresentation(
  store: RepresentationStore,
  setting: RepresentationSetting | null,
  chainId: number,
  input: { address: Address; version: string; signature: Hex },
): Promise<RepresentationRecord> {
  const current = requireSetting(setting);
  if (input.version !== current.version) {
    throw new RepresentationRefusedError(
      REPRESENTATION_VERSION_STALE,
      `The representation changed (now version ${current.version}). Read it again and sign the current version.`,
    );
  }
  const owner = toChecksum(input.address);
  const message = representationMessage({ setting: current, chainId, address: owner });
  let recovered: Address | null = null;
  try {
    recovered = await recoverAddress({ hash: hashMessage(message), signature: input.signature });
  } catch {
    recovered = null;
  }
  if (!recovered || toChecksum(recovered) !== owner) {
    throw new RepresentationRefusedError(REPRESENTATION_SIGNATURE_NOT_OWNER, 'The signature does not come from this wallet address.');
  }
  return store.put({ chainId, address: owner, version: current.version, message, signature: input.signature });
}
