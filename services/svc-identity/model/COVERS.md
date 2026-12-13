# SessionApiKeyRevocation model

TLC model of session and API-key revocation, expiration, account self-freeze, and private WebSocket authority lease renewal.

## What it covers

| Step                                                  | Code                                                                                                                                                |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RevokeApiKey`                                        | `revokeAllApiKeys` (`services/svc-identity/src/auth/revoke-all-api-keys.ts`)                                                                        |
| `AuthorizeWithApiKey`, `AuthorizeWithSessionMutation` | `assertLiveCredential` (`services/svc-ws/src/private/live-credential.ts`), `LiveCredentialError` (`services/svc-ws/src/private/live-credential.ts`) |
| `ExpireOrRenewLease`                                  | `PrivateAuthorityLease` (`services/svc-ws/src/private/authority-lease.ts`), `isCurrent` (`services/svc-ws/src/private/authority-lease.ts`)          |
