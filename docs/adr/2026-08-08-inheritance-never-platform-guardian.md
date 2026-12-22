# ADR: inheritance vs never-a-guardian (S-K7 to S-L2)

- The platform is never a guardian (§34, `socket.social-recovery`): recovery uses only user-set, revocable keys. No platform EOA, multisig or quorum that can move funds; no staff vote. A design needing it stays a socket.
- S-L2 code waits for an implementation matching this ADR; no copy promising platform-assisted inheritance.
