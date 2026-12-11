# ADR: deployment registry (S-A13)

Every non-local deployment is recorded as JSON under `services/svc-protocol/deployments/`: `chainId`, `chainName`, and per contract `name`, `address`, `suite`, `sourceHash`, optional `explorerUrl`, `verified`. Schema and parse live in `src/deployments/registry.ts`. The example file uses placeholder addresses and claims no public deploy.

Explorer verification and persistent testnet entries wait on Nitro RPC funding.
