# The RewardPay model: what it checks and what it covers

`RewardPay.tla` is a TLA+ model of paying owed rewards from our rewards wallet to customers' own wallets on a chain, and booking each payment. Two rewards are owed to one wallet for the same amount, so the chain cannot tell their transfers apart. One or two payer processes run (one service, or two replicas), each can die at any step, and the chain mines, reverts or drops a transfer it took at any time. The TLC model checker tries every order of those steps against these rules:

- **NeverGiveUpOnALiveSend** (the promise): a payment is given up (`failed`, never sent again) only when its transfer can no longer land.
- **OneSendPerReward**: one send per reward, however many payers and crashes.
- **PaidOnAMinedTransfer**, **BookedOnAMinedTransfer**: a reward reads paid, and a payment is booked, only on a transfer that succeeded.
- **OneTransferOneReward**, **BookedOnce**: no transfer pays two rewards, and each is booked under one key.
- **PaidByItsOwnSend**, **BookedOnItsOwnSend**: a reward reads paid, and a payment is booked, only on the transfer sent for that reward.

## Run it

```
services/svc-campaigns/model/check.sh
```

It needs Java 11 or later (`java` on the PATH, or `JAVA=/path/to/java`). It downloads the TLA+ tools pinned to v1.7.4 by URL and SHA-256 into `~/.cache/intafaced-tla`. It takes about a minute on the Mac. `SHOW_TRACE=1` prints the order of events for each violation.

| Run                         | What                                                    | Expected                                           |
| --------------------------- | ------------------------------------------------------- | -------------------------------------------------- |
| `code-one-payer`            | the code, one payer, every rule                         | no error (6,937 distinct states)                   |
| `code-two-payers`           | the code, two payers, every rule                        | no error (141,269 distinct states)                 |
| `before-fix`                | the code before #8581's fix (the `fix:` line taken out) | **NeverGiveUpOnALiveSend violated**: the finding   |
| `broken-no-row-before-send` | no payment row before the send                          | OneSendPerReward violated                          |
| `broken-no-claimed-set`     | `find` may take a hash another reward holds             | OneTransferOneReward violated (own-send rules off) |
| `broken-revert-as-paid`     | a reverted receipt read as success                      | BookedOnAMinedTransfer violated                    |
| `broken-no-wait-on-unknown` | a second same-amount send while the first is unknown    | BookedOnItsOwnSend violated                        |
| `broken-stale-find`         | `find` writes over a hash another payer wrote meanwhile | BookedOnItsOwnSend violated (two payers)           |

## The finding, and the fix as coded

Before the fix, the shortest order of events (one payer): the payment row is written; the node takes the send and the answer is lost; the transfer is not mined yet; 60 seconds pass; `settle` finds no transfer on the chain and marks the payment `failed`. The transfer is then mined: the money has left our wallet, the payment is never looked at again (`settleOpen` reads only `sending` and `sent`), the reward stays owed with reason `campaigns.reward_payment_not_taken`, and the ledger never books it. With two payers, the same happens while the first payer's send has not yet reached the node.

The fix in `services/svc-campaigns/src/reward-payer.ts` (#8581), the line tagged `fix:` in the model: a send not found on the chain after `LOST_PAYMENT_AFTER_MS` is never given up. It stays `sending` and is looked for on every pass, never sent again; the reward stays owed with reason `campaigns.reward_payment_unconfirmed` (one `unknown` line), and the payment moves to the back of the open list (`settleOpen` orders by `updated_at`) so it never crowds out payments that can settle. A send the node really never took stays that way until a person looks; before the fix it was `failed` and waited for a person too. A reverted receipt is still `failed`.

The same on the real payer with a real Postgres: `services/svc-campaigns/src/reward-payer.pg.test.ts`, the two tests under the `RewardPay.tla` comment, and the rewritten "a send not found on the chain after the wait" test.

## Each transfer is booked on its own reward

`find` matches a transfer by our wallet, their wallet, units and from block alone, so two payments to one wallet for one amount can't be told apart on the chain. So `payDue` records no payment while another to the same wallet for the same units is `sending` with no `chain_tx` (under a lock on those facts, held to commit): the reward waits, owed, with reason `campaigns.reward_waits_on_unknown_payment`, and is sent once the earlier one is found. A send that never reaches the chain keeps later same-amount rewards to that wallet waiting with it, for the same person. `settle` writes a found hash only `WHERE chain_tx IS NULL`, so a pass working from a stale row never writes a later reward's transfer over the hash another payer wrote. The model's `from_block` counts mined transfers (a block each), as the code's head does, so a transfer taken before a payment's row but mined after it is found by that payment's `find`, as on a real chain.

## What it covers

| Model step                              | Code (`services/svc-campaigns/src/reward-payer.ts`)                                                                                                                                                                                                                                                                                           |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `StartDue`                              | `payDue`: `due()`, `head()`, the wait on an unknown same-amount payment, the `reward_payments` insert `ON CONFLICT (reward_key) DO NOTHING`                                                                                                                                                                                                   |
| `SendRefused`, `SendTaken`, `WriteHash` | `payDue`: `chain.send`, its `catch { continue; }`, the `chain_tx ... WHERE chain_tx IS NULL` update                                                                                                                                                                                                                                           |
| `StartSettle`                           | `settleOpen`: the snapshot of `sending` and `sent` rows                                                                                                                                                                                                                                                                                       |
| `Find`                                  | `settle`: the claimed hashes, `chain.find`, `LOST_PAYMENT_AFTER_MS`, `unconfirmed`, the `chain_tx` update `WHERE chain_tx IS NULL` (UNIQUE)                                                                                                                                                                                                   |
| `Receipt`                               | `settle`: `chain.receipt`, `fail` on a revert, the `state = 'sent'` update                                                                                                                                                                                                                                                                    |
| `Book`, `Mark`                          | `book`: `rewardPayOut` under `campaigns:reward-paid:<chainTx>`, the key built by svc-ledger's recipe door (`crates/svc-ledger/src/posting/recipe_door.rs` `reward_pay_out`; its TypeScript copy `packages/ledger-client/src/recipes/reward-owed.ts`, held to it by `crates/svc-ledger/tests/post_recipe_parity.rs`), then `booked` and `paid` |
| `Crash`, `Tick`, `Land`                 | a process dying, time passing since `sent_at`, the chain mining, reverting or dropping                                                                                                                                                                                                                                                        |

Not covered: the posting freeze and wallet-balance waits before a send (they send nothing), the ledger refusing a booking (it leaves the payment `sent` and is retried under the same key), a wallet changed after the claim, the network fee, and transfers of different amounts.

## Last confirmed

Against `services/svc-campaigns/src/reward-payer.ts` with the wait on an unknown same-amount payment, branch `fix/9994` off `origin/main` at `bc93533d56`, 30 Nov 2026. CI's Model check reruns `check.sh` on every change to svc-campaigns or a file the table names, and its plan fails when a file or name in the table above is gone (`tooling/ci/model-check.mjs`); whoever changes what a covered step does updates the model and this line.

## Changing it

Run `check.sh` once before you change a covered function or the model, and keep the result: a pass then only says the old description still holds. Update the model from the code, never from what makes it pass; when the code breaks a rule, that is a finding. A rule changes only when the promise changes on purpose: the PR gives the old wording, the new wording and the evidence in the change (a doc comment, a test or the commit message). Keep the bounds unless the change makes them wrong, and name any bound you reduce in the PR. The model's update goes in the same PR as the code change. The method in full: [`create-formal-verification-skill`](https://github.com/cursor/plugins/blob/93b916d/pstack/skills/create-formal-verification-skill/SKILL.md) and [`maintain-formal-verification-skill`](https://github.com/cursor/plugins/blob/93b916d/pstack/skills/maintain-formal-verification-skill/SKILL.md).
