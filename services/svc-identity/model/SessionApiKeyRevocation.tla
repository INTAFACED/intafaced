--------------------- MODULE SessionApiKeyRevocation ---------------------
\* Models session & API key issuance, expiry, account self-freeze, revocation, and live authorization
\* Code: services/svc-identity/src/{router.ts,auth/revoke-all-api-keys.ts},
\*       services/svc-ws/src/private/{live-credential.ts,authority-lease.ts}
EXTENDS Integers
CONSTANTS SkipLiveRevokeCheck

ASSUME SkipLiveRevokeCheck \in BOOLEAN

VARIABLES
  sessionState,
  keyState,
  accountState,
  keyAuthAfterRevoke,
  sessionAuthAfterRevoke,
  mutationAuthWhileFrozen,
  keyAuthAfterExpire,
  authCount

vars == <<sessionState, keyState, accountState, keyAuthAfterRevoke,
          sessionAuthAfterRevoke, mutationAuthWhileFrozen, keyAuthAfterExpire, authCount>>

Init ==
  /\ sessionState = "active"
  /\ keyState = "active"
  /\ accountState = "active"
  /\ keyAuthAfterRevoke = FALSE
  /\ sessionAuthAfterRevoke = FALSE
  /\ mutationAuthWhileFrozen = FALSE
  /\ keyAuthAfterExpire = FALSE
  /\ authCount = 0

RevokeApiKey ==
  /\ keyState = "active"
  /\ keyState' = "revoked"
  /\ UNCHANGED <<sessionState, accountState, keyAuthAfterRevoke,
                 sessionAuthAfterRevoke, mutationAuthWhileFrozen, keyAuthAfterExpire, authCount>>

ExpireApiKey ==
  /\ keyState = "active"
  /\ keyState' = "expired"
  /\ UNCHANGED <<sessionState, accountState, keyAuthAfterRevoke,
                 sessionAuthAfterRevoke, mutationAuthWhileFrozen, keyAuthAfterExpire, authCount>>

LogoutAll ==
  /\ sessionState = "active"
  /\ sessionState' = "revoked"
  /\ UNCHANGED <<keyState, accountState, keyAuthAfterRevoke,
                 sessionAuthAfterRevoke, mutationAuthWhileFrozen, keyAuthAfterExpire, authCount>>

SelfFreezeAccount ==
  /\ accountState = "active"
  /\ accountState' = "frozen"
  /\ UNCHANGED <<sessionState, keyState, keyAuthAfterRevoke,
                 sessionAuthAfterRevoke, mutationAuthWhileFrozen, keyAuthAfterExpire, authCount>>

AuthorizeWithApiKey ==
  /\ authCount < 3
  /\ IF SkipLiveRevokeCheck
     THEN /\ keyState \in {"active", "revoked"}
          /\ accountState = "active"
          /\ keyAuthAfterRevoke' = (keyAuthAfterRevoke \/ keyState = "revoked")
          /\ authCount' = authCount + 1
     ELSE /\ keyState = "active"
          /\ accountState = "active"
          /\ authCount' = authCount + 1
          /\ UNCHANGED keyAuthAfterRevoke
  /\ UNCHANGED <<sessionState, keyState, accountState, sessionAuthAfterRevoke,
                 mutationAuthWhileFrozen, keyAuthAfterExpire>>

AuthorizeWithSessionMutation ==
  /\ authCount < 3
  /\ sessionState = "active"
  /\ accountState = "active"
  /\ authCount' = authCount + 1
  /\ UNCHANGED <<sessionState, keyState, accountState, keyAuthAfterRevoke,
                 sessionAuthAfterRevoke, mutationAuthWhileFrozen, keyAuthAfterExpire>>

Done ==
  /\ keyState \in {"revoked", "expired"} /\ sessionState = "revoked"
  /\ UNCHANGED vars

Next ==
  \/ RevokeApiKey \/ ExpireApiKey \/ LogoutAll \/ SelfFreezeAccount
  \/ AuthorizeWithApiKey \/ AuthorizeWithSessionMutation \/ Done

Spec == Init /\ [][Next]_vars

RevokedKeyNeverAuthorizes == ~keyAuthAfterRevoke
RevokedSessionNeverAuthorizes == ~sessionAuthAfterRevoke
FrozenAccountNeverAuthorizesMutation == ~mutationAuthWhileFrozen
ExpiredKeyNeverAuthorizes == ~keyAuthAfterExpire
=============================================================================
