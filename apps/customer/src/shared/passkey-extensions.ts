import type { JsonValue } from '@intafaced/contracts/procedure-strict-schema';

/**
 * A passkey's `clientExtensionResults` as the identity records read them: a JSON value per extension. The request body is
 * JSON, so this is the value the service already received; the browser's own type (`AuthenticationExtensionsClientOutputs`)
 * just doesn't say so.
 */
export function extensionResults(credential: PublicKeyCredential): Record<string, JsonValue> {
  return JSON.parse(JSON.stringify(credential.getClientExtensionResults()));
}
