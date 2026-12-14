import type { JsonValue } from '@intafaced/contracts/procedure-strict-schema';

export function extensionResults(credential: PublicKeyCredential): Record<string, JsonValue> {
  return JSON.parse(JSON.stringify(credential.getClientExtensionResults()));
}
