# ADR: inheritance vs never-a-guardian (S-K7 to S-L2)

Law: section 34 legacy / `socket.social-recovery`: the platform is never a guardian.

- Legacy (inheritance) recovery may only use keys the user sets and can revoke: user-chosen heirs, user-configured time-locks, social recovery among user-picked guardians.
- Forbidden: a platform EOA or multisig as guardian, a platform quorum that can move funds, any path where INTAFACED staff can vote recovery. A design needing the platform to move funds stays a socket.
- S-L2 code does not start until an implementation matches this ADR. Product copy must not promise platform-assisted inheritance.
