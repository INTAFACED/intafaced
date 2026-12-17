# ADR: Money sent to another person needs a fresh passkey or authenticator approval bound to that exact payment

Custody (OWNER 226), in part: the svc-bank transfers, payroll and cards doors over customer spaces apply when the custodial layer is switched on.

- No token is minted. A same-person approval (`actionApproval.createSamePerson`, fresh passkey or TOTP, never a recovery code, never an API key or sub-account) is single use, 300 s, bound to the payload hash, user and session. A bound `trade:withdraw` JWT was rejected: any money-out token is a general bearer.
- svc-bank recomputes the payload hash from its own validated input, never the client's, then consumes the approval at identity. Anything unreadable, missing, spent, expired, foreign or mismatched refuses and posts nothing. An unknown destination space counts as foreign, so the door cannot probe which ids exist.
- Moves between the user's own spaces and protective actions (freeze, close, cancel, pause, resume, reject, remove) never need it. `ramps.setWithdrawDestination` and `ramps.offramp` stay on `trade:withdraw`; that token is no substitute for an approval.
- Binding limits what one tap buys; it does not protect against a compromised page, because a passkey assertion is not computed over the payload. Social engineering is not stopped.
- Identity operator action types require an operator principal; only same-person types are `self`, so a new or unknown type is protected by default.
- If low-value or trusted-payee lanes are added: par assets only, trusted payee off by default and effective only after a 24 h delay with an out-of-band notice, none while a factor-change hold is active. Nitro decides the production flip.
