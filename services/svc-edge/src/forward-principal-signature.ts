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
  signing: { readonly edgeSecret: string; readonly ed25519?: EdgeEd25519Signing | undefined; readonly region: string; readonly now?: Date },
): Record<typeof EDGE_PRINCIPAL_HEADER | typeof EDGE_SIGNATURE_HEADER, string> {
  if (signing.ed25519) {
    const raw = encodeForwardedPrincipal(principal, signing.ed25519.maxLifetimeSeconds, signing.now);
    return {
      [EDGE_PRINCIPAL_HEADER]: raw,
      [EDGE_SIGNATURE_HEADER]: signPrincipalHeaderEd25519(raw, signing.ed25519.privateKey, signing.region),
    };
  }
  const raw = encodePrincipal(principal);
  return { [EDGE_PRINCIPAL_HEADER]: raw, [EDGE_SIGNATURE_HEADER]: signPrincipalHeader(raw, signing.edgeSecret, signing.region) };
}
