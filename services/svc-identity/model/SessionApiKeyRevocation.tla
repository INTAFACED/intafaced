--------------------- MODULE SessionApiKeyRevocation ---------------------
\* Models session & API key issuance, expiry, account self-freeze, revocation,
\* PrivateAuthorityLease renewal/expiry, and live credential authorization.
\* Code: services/svc-identity/src/{router.ts,auth/revoke-all-api-keys.ts},
\*       services/svc-ws/src/private/{live-credential.ts,authority-lease.ts}
EXTENDS Integers
CONSTANTS SkipLiveRevokeCheck, SkipSessionRevokeCheck, SkipFreezeCheck, SkipExpireCheck

ASSUME
  /\ SkipLiveRevokeCheck \in BOOLEAN
  /\ SkipSessionRevokeCheck \in BOOLEAN
  /\ SkipFreezeCheck \in BOOLEAN
  /\ SkipExpireCheck \in BOOLEAN

VARIABLES
  sessionState,
  keyState,
  accountState,
  leaseState,
  keyAuthAfterRevoke,
  sessionAuthAfterRevoke,
  mutationAuthWhileFrozen,
  keyAuthAfterExpire,
  authCount

vars == <<sessionState, keyState, accountState, leaseState, keyAuthAfterRevoke,
          sessionAuthAfterRevoke, mutationAuthWhileFrozen, keyAuthAfterExpire, authCount>>

Init ==
  /\ sessionState = "active"
  /\ keyState = "active"
  /\ accountState = "active"
  /\ leaseState = "valid"
  /\ keyAuthAfterRevoke = FALSE
  /\ sessionAuthAfterRevoke = FALSE
  /\ mutationAuthWhileFrozen = FALSE
  /\ keyAuthAfterExpire = FALSE
  /\ authCount = 0

RevokeApiKey ==
  /\ keyState = "active"
  /\ keyState' = "revoked"
  /\ UNCHANGED <<sessionState, accountState, leaseState, keyAuthAfterRevoke,
                 sessionAuthAfterRevoke, mutationAuthWhileFrozen, keyAuthAfterExpire, authCount>>

ExpireApiKey ==
  /\ keyState = "active"
  /\ keyState' = "expired"
  /\ UNCHANGED <<sessionState, accountState, leaseState, keyAuthAfterRevoke,
                 sessionAuthAfterRevoke, mutationAuthWhileFrozen, keyAuthAfterExpire, authCount>>

LogoutAll ==
  /\ sessionState = "active"
  /\ sessionState' = "revoked"
  /\ UNCHANGED <<keyState, accountState, leaseState, keyAuthAfterRevoke,
                 sessionAuthAfterRevoke, mutationAuthWhileFrozen, keyAuthAfterExpire, authCount>>

SelfFreezeAccount ==
  /\ accountState = "active"
  /\ accountState' = "frozen"
  /\ UNCHANGED <<sessionState, keyState, leaseState, keyAuthAfterRevoke,
                 sessionAuthAfterRevoke, mutationAuthWhileFrozen, keyAuthAfterExpire, authCount>>

ExpireOrRenewLease ==
  /\ leaseState = "valid"
  /\ leaseState' = IF keyState = "active" /\ sessionState = "active" /\ accountState = "active"
                   THEN "valid"
                   ELSE "revoked"
  /\ UNCHANGED <<sessionState, keyState, accountState, keyAuthAfterRevoke,
                 sessionAuthAfterRevoke, mutationAuthWhileFrozen, keyAuthAfterExpire, authCount>>

AuthorizeWithApiKey ==
  /\ authCount < 3
  /\ LET keyOk ==
           \/ keyState = "active"
           \/ (SkipLiveRevokeCheck /\ keyState = "revoked")
           \/ (SkipExpireCheck /\ keyState = "expired")
         acctOk == accountState = "active" \/ SkipFreezeCheck
     IN /\ keyOk /\ acctOk
        /\ keyAuthAfterRevoke' = (keyAuthAfterRevoke \/ keyState = "revoked")
        /\ keyAuthAfterExpire' = (keyAuthAfterExpire \/ keyState = "expired")
        /\ mutationAuthWhileFrozen' = (mutationAuthWhileFrozen \/ accountState = "frozen")
        /\ authCount' = authCount + 1
  /\ UNCHANGED <<sessionState, keyState, accountState, leaseState, sessionAuthAfterRevoke>>

AuthorizeWithSessionMutation ==
  /\ authCount < 3
  /\ LET sessOk == sessionState = "active" \/ SkipSessionRevokeCheck
         acctOk == accountState = "active" \/ SkipFreezeCheck
     IN /\ sessOk /\ acctOk
        /\ sessionAuthAfterRevoke' = (sessionAuthAfterRevoke \/ sessionState = "revoked")
        /\ mutationAuthWhileFrozen' = (mutationAuthWhileFrozen \/ accountState = "frozen")
        /\ authCount' = authCount + 1
  /\ UNCHANGED <<sessionState, keyState, accountState, leaseState, keyAuthAfterRevoke, keyAuthAfterExpire>>

Done ==
  /\ keyState \in {"revoked", "expired"} /\ sessionState = "revoked"
  /\ UNCHANGED vars

Next ==
  \/ RevokeApiKey \/ ExpireApiKey \/ LogoutAll \/ SelfFreezeAccount
  \/ ExpireOrRenewLease
  \/ AuthorizeWithApiKey \/ AuthorizeWithSessionMutation \/ Done

Spec == Init /\ [][Next]_vars

RevokedKeyNeverAuthorizes == ~keyAuthAfterRevoke
RevokedSessionNeverAuthorizes == ~sessionAuthAfterRevoke
FrozenAccountNeverAuthorizesMutation == ~mutationAuthWhileFrozen
ExpiredKeyNeverAuthorizes == ~keyAuthAfterExpire
=============================================================================
