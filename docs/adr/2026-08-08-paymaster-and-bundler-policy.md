# ADR: Paymaster sponsorship and bundler policy (S-A10 / S-A11)

- Funding the paymaster deposit is Nitro Class X; retail zero-native UX stays blocked until funded. Unfunded means `funding_unconfigured`: refuse.
- The service never invents a bundler; always `fallbackToUserSubmit: true`. The live EntryPoint differential (`socket.userop-differential-test`) gates mainnet UserOps.
