import {
  EDGE_PRINCIPAL_HEADER,
  EDGE_SIGNATURE_HEADER,
  encodeForwardedPrincipal,
  encodePrincipal,
  signPrincipalHeader,
  signPrincipalHeaderEd25519,
} from '@intafaced/contracts/edge';
import type { Principal } from '@intafaced/auth';

export interface EdgeEd25519Signing {
  readonly privateKey: string;
  readonly maxLifetimeSeconds: number;
}

export function forwardedPrincipalHeaders(
  principal: Principal,
  signing: {
    readonly edgeSecret?: string | undefined;
    readonly ed25519?: EdgeEd25519Signing | undefined;
    readonly region: string;
    readonly now?: Date;
  },
): Record<typeof EDGE_PRINCIPAL_HEADER | typeof EDGE_SIGNATURE_HEADER, string> {
  if (signing.ed25519) {
    const raw = encodeForwardedPrincipal(principal, signing.ed25519.maxLifetimeSeconds, signing.now);
    return {
      [EDGE_PRINCIPAL_HEADER]: raw,
      [EDGE_SIGNATURE_HEADER]: signPrincipalHeaderEd25519(raw, signing.ed25519.privateKey, signing.region),
    };
  }
  if (!signing.edgeSecret) {
    throw new Error('svc-edge: EDGE_PRINCIPAL_PRIVATE_KEY (or legacy EDGE_PRINCIPAL_SECRET) is required to sign forwarded principals.');
  }
  const raw = encodePrincipal(principal);
  return { [EDGE_PRINCIPAL_HEADER]: raw, [EDGE_SIGNATURE_HEADER]: signPrincipalHeader(raw, signing.edgeSecret, signing.region) };
}
