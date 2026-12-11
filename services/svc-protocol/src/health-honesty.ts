import { PROTOCOL_CHAIN_UNPROBED, type ProtocolHealthHonesty } from '@intafaced/contracts/protocol-blockers';

export { type ProtocolHealthHonesty };

export function protocolHealthHonesty(input: {
  relayEnabled: boolean;
  factoryConfigured: boolean;
  venueVaultConfigured?: boolean;
}): ProtocolHealthHonesty {
  return {
    ok: true,
    service: 'svc-protocol',
    relayEnabled: input.relayEnabled,
    factoryConfigured: input.factoryConfigured,
    ...(input.venueVaultConfigured === undefined ? {} : { venueVaultConfigured: input.venueVaultConfigured }),
    chain: {
      status: 'unprobed',
      code: PROTOCOL_CHAIN_UNPROBED,
      observedChainId: null,
    },
  };
}
