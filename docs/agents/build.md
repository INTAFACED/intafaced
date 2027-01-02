# How it is built, and when it is proven

**One engine, three faces.** In `apps/customer/src/next/`, `live/` knows the account and acts, and `plug.ts` is the contract. `ui/desk`, `ui/glass` and `ui/phone` draw it and never reach past it. Shared sums and words lie in `base/`; look there before you write one. Behind it stand services that each own their tables, and one ledger: [who owns what](../ARCHITECTURE.md). Most explain themselves in their own `README.md`.

- **Between two parts** there is one record: address, input, output, every refusal, who may call it. The route and the client are made from it. Copy `packages/contracts/src/identity-recovery-procedures.ts`.
- **A person's data** is loaded with `own` (`live/account.ts`), so that it belongs to one account and leaves with it. What the browser keeps carries the person, wallet, exchange and account it came from, is never shown under another one, and is gone after signing out, from every open tab too. Every endpoint checks that the caller owns each thing the call names; what isn't theirs is `NOT_FOUND` and says nothing more.
- **Money code that reads, decides and writes** locks the row first (`claimRow`, `packages/db/src/claim.ts`). A post whose answer got lost is judged only by `packages/ledger-client/src/post-outcome.ts`, an order without an answer by `live/orders/engine.ts`. Such an order keeps its name until it is settled. The same order sent under a new name is a second one: a waiting order, a stop and another tab still hold the first name, and each could act on it again. If it provably never arrived, say so, and let the person place a new one.
- **Careful the first time** with what is hard to change later: the shape of stored data, contracts between services, who may do what. Quick with everything else.
- **Older code shows older ways.** The one to copy for each kind of thing: [shape.md](shape.md). A list of what the code already knows is made by code.

## Proven

**Wanted, built and proven are three things.** What a page promises isn't built. What is built isn't proven. A passing test isn't somebody using it.

1. **Say what a person gets, and how you'd see that it works,** before you build.
2. **Run it once where it runs:** a real order, a real close, the phone and the laptop, and what should have stayed the same. For exact prices, lost answers and restarts start the walk with `--own-prices`; its head lists ready steps.
3. **Keep a test** only for what would hurt somebody and nothing else would catch: a wrong amount, something sent twice, another person's data, a lost permission, a journey of the launch, a fault somebody really met. It fails without your change. [Which tests stay](testing.md).
4. **Near money, try to break it once:** the crash in the middle, the lost answer, two at the same time, the other person. Then repair it and run the same again. Further rounds only for what would really hurt. A change to how orders, stops or money are sent or shown is also played by Bombadil in its pull request, which tries what you wouldn't; [what it found, and what it can't see](../../tooling/bombadil/README.md).
5. **A finished feature brings its record,** `<name>.feature.ts` beside the code: what it is for, and what a later change must not lose ([how](features.md)). "Never" is for the owner's words and for money, privacy and safety. How the code happens to work today is a note.

**Until the launch a rule about style reports and stops nobody.** Rules about money, and about a value that isn't read yet, stop. Two more stop only real harm. The first download: a change that itself adds more than 5,000 bytes to it. The list of screen texts in `laws-source.test.ts`: another figure under the same words. `pnpm check` renews everything else in that list by itself, so commit that too. Use `TOLD=write` only for a changed figure you have worked out yourself.

Stop when a person can do it, the right figures came out, and nothing else moved.
