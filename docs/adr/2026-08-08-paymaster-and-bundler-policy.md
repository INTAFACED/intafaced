# ADR: Paymaster sponsorship and bundler policy (S-A10 / S-A11)

Funding the paymaster deposit is Nitro Class X; retail zero-native UX stays blocked until Nitro funds it, even when the policy code is green.

Unfunded deposit means every sponsorship decision is `funding_unconfigured`: refuse, do not pretend.

`PROTOCOL_BUNDLER_URL` may stay unset; the service must not invent a bundler. Public bundler can censor or reorder; always `fallbackToUserSubmit: true`.

The live EntryPoint differential (`socket.userop-differential-test`) is a gate before mainnet UserOps.
