# svc-personal-pay

People pay each other from the app's own wallet: by name, by asking, by splitting a bill, again every week, or with a link that whoever has it collects.
The app shows it in Money. Every call and every refusal is written down in `packages/personal-pay-contract`.

It keeps no money and no key of anybody. It runs on test networks with TEST dollars only and refuses every other network (`src/env.ts`).

## How a payment goes

1. The app makes an id. The number the token takes once comes from that id and from whose it is, so it can never pay twice, whoever sends it and however
   often. The same id of somebody else is another one: nobody learns from an answer whether an id is in use (`ownId`).
2. The person signs exactly one payment: from this wallet, to that wallet, this much, in this time.
3. The signature is written down first, and a watch sends it afterwards and pays the network's fee (`src/watch.ts`). A process that dies in between goes on
   where it was.
   Only one service sends at a time. Every dollar is promised once: the balance is read first, and everything else is looked at and written down in one
   turn per person (`src/purse.ts`).
4. What happened is what the network says, at its newest block. `final` is said once the network can't change it any more: the block that shows it lies under
   the newest one that nothing can take back, whichever node was asked.

**Beside svc-money.** Other parts of the app pay from the same wallet. With `PERSONAL_PAY_MONEY_URL` set, svc-money has to say yes to each payment before it
is sent (`src/promises.ts`). Every check here comes first, then what was signed is written down as asked for (`asked_signature`), and only the yes makes a
signature of it that goes out. A no throws it away. Without an answer it stays on its way, and the same question is asked again. From the first start on,
the database itself takes no signature without a yes, also from an older copy of this service.

**A person, not a name.** A payment holds who is paid and their wallet. When a name means something else than the last time it was paid, the payer has to look
at it first, also when somebody asks them for money (`src/people.ts`). Whoever is paid sees a payment once it is there, and a request at once.

**Only looked at.** Whoever goes back from a review without confirming it leaves nothing: what nobody signed is dropped (`src/leave.ts`), so no other device of
theirs takes it for a payment that may still go out. What has a signature always stays.

**Stopped.** Everything that isn't final gets a signature that takes its number away. Until that is final itself the answer is `stopping`. Stopping works
also while we can't see the network.

**A link.** The money waits in `packages/personal-pay-vault`, where only the link's own key, the sender, or its time running out can move it. The key is
in the link, behind the `#`, and never reaches us. Whoever takes a link back signs twice: one brings the money home, the other uses up the number it went in
with, so that nobody can put it in again.

**A payment to a partner who makes it** (`src/spends.ts`), such as a shop in rupiah, a bill or a card. A service of ours offers it (`SPEND_OFFER`, or `spendDoor`
from `@intafaced/personal-pay-contract/spend-door`). The person signs once: this much, for exactly these terms, to this partner. The dollars wait in
`PayOnce.sol` until the partner says, signed, that it is made; if it isn't, or nobody says a thing, they come back to the same wallet by themselves. Ask the
partner only at `held`, and say "Paid" only at `paid`. Its word counts for a day at least (`waits`), so that a network that stands still takes no partner's
money. It may begin for minutes only (`begins`). After that, and after a freeze, it is asked to sign that it didn't pay (`end`), and the dollars are back at
once. A word that comes after the dollars went back changes nothing: that is the partner's loss, and it says yes to that before its first shop
(`packages/pretend-rails/src/terms.mjs`). What a way to pay is, its limits and its
sentences stand once, in `packages/money-contract/src/ways.ts`. A freeze stops what its partner hasn't been told of. Before a partner is told to carry a payment
out we write that down (`ordered_at`). From then on they may have done it, whatever became of their answer, so they are first asked what became of it
(`found`, which starts nothing), for as long as their word counts. Neither a freeze nor the hour changes that (`tellOnce` in `src/freeze.ts`).

**A part of it out of savings** (`src/savings.ts`). With `PERSONAL_PAY_SAVINGS_URL` set, such a payment can take what the wallet lacks out of the person's
savings. They read both parts and sign the second one too: that much, out of that pool, for at most so many shares, for this payment alone. `PayTogether.sol`
puts both in with one transaction or neither. svc-savings keeps its part for the payment until the network has it or its time is over, svc-money promises the
whole amount with the part named, and a no frees it at once. If the pool says something else than they read, it is `personal_pay.parts_changed` and nothing
was sent. What comes back, because nobody made it, comes back to the wallet, also what came out of savings. Not for a payment whose payer or guard was named
when it was offered (a till, a card).

**What comes back of a payment with a shared card** goes to the card's owner, our part too, whoever hands the refund in: our own service, or anybody with the
partner's signature. The contract of these cards is the payer, and one call sends on what it got (`sendBack`, `dueBack` in `src/held-cards.ts`).

**A shop that takes nothing of ours** (`src/passes`). The person buys a pass of that shop for its till. It is a payment to a partner like the one above: the
supplier makes the code, and its signed word brings it the dollars. The code is written down, closed (`box.ts`), before anybody hears that the pass is made.
Its buyer alone reads it, only at `paid` and not while the account is frozen. A code that comes after the dollars went back is thrown away unread. So far only
a made-up supplier makes any, in practice; a real one needs a key of its own for the codes, because a new `INTERNAL_SERVICE_SECRET` makes older ones
unreadable. What is left on a pass is what its owner says they paid with it: no till tells us.

**A wallet they brought**, such as MetaMask, pays a friend, a request, a shop or a bill too: the app names it (`from`), and that wallet signs (`payerOf`). It has
to be connected by this person now, which svc-protocol says when they read the words, when the signature comes in and twice right before it goes
(`GET /internal/wallet-stands` there, by `INTERNAL_SERVICE_SECRET` or the word for that one door, `PROTOCOL_WALLET_STANDS_READ_SECRET`). What is signed
goes only under the very connection that stood when they got the words (`brought_since`). Disconnected, expired, on a sanctions list or connected anew: its
signature is dropped and no new yes sends it (`kept_back_why`), because they may have paid in another way since; what may have left already is not handed in again.
While nobody can say, it waits, and nothing else waits with it. The token takes a number once from each wallet, so a request that was ever signed stays with
that wallet (`signed_once`). What comes back goes to the wallet that paid. The limit for a day is the person's, over all their wallets. Repeats, links, cards
and a part out of savings are only for the wallet we made, and a wallet that is a contract pays nothing here: we can't tell what it signs.
An ordinary MetaMask that said yes to its "smart account activation" still signs with its own key, so it pays as before (`isContract`).

**A frozen account.** Whoever froze their account pays nobody, whenever they signed it. svc-identity is asked when they sign, again before a payment is made
ready, and a last time right before it goes to the network; no answer counts as frozen (`src/freeze.ts`). What falls due while it is frozen, or fell
due before they came back, never goes by itself: we drop its signature (`held_at`), and it says "Not paid: your account was frozen". Until its time is up they
can pay it with a new yes (`payNow`), and as its words keep their number it is paid once, however often that is pressed. The later times of a repeat go as
planned. What we had handed to a node once says that it can't be called back,
also when that node no longer knows it: we don't send that payment again, and it can still arrive until its time is over or its owner stops it. Only what
somebody was already collecting from a link is sent again once its sender is back: the contract pays each link once, and neither of the two could sign
anything else for it. Stopping, taking back a link and being paid go on
as always. A link that was open stays where it is: its sender can take it back, and whoever has it hears only that it is paused. Whoever holds the link's key
can still collect it from the contract without us. It needs `INTERNAL_SERVICE_SECRET`, or the word that svc-identity takes for this one question
(`IDENTITY_FREEZE_READ_SECRET` there). Asking what somebody a person already has to do with is called now has a word of its own in the same way
(`IDENTITY_OPEN_ACCOUNT_READ_SECRET`). What svc-money hadn't said yes to before the freeze never goes by itself: its owner signs it again afterwards.

**Payments stopped for everybody.** In the same moments svc-ledger (`LEDGER_URL`) is asked whether payments go at all, and no answer counts as no. Then nobody
signs a new one, what is signed waits and goes once they go again or runs out, no partner is told to pay, and what lies in our contract comes back by itself. It holds
only what pays somebody: dollars to a plain address, a stop, a link that is taken back, a card's own terms and the code of a pass that is paid go on.

## What a "no" means

The app believes it, and somebody who reads that nothing was sent pays again. So a refusal with a code is only for what is certain. What broke in the
middle is `personal_pay.internal`, which the front door passes on as "it may have gone through", and `GET /v1/outcomes/:id` says what became of it: paid, not
paid, or not certain yet. `test/what-a-no-means.test.ts` holds that.

## Try it

`pnpm --filter "@intafaced/svc-personal-pay..." run build`, then `pnpm --filter @intafaced/svc-personal-pay test`. The tests bring a Postgres of their own and a
local chain: Anvil if it is there (or named in `ANVIL`), else the same version in Docker.

With `PERSONAL_PAY_PRACTICE=on`, only on a chain of this machine, it makes its own sender at each start and asks that chain for the fee money. That is how
it runs on a walk's machine (`tooling/walk/walk.mjs`), as the room `people-pay` of `tooling/beta/beta-rooms-list.mjs`.

Payments to a partner need `PERSONAL_PAY_HOUSE`, the address our part goes to; in practice it is one that nobody has the key of. Blank on any other network:
there is no contract for them, and none is taken.

With `PERSONAL_PAY_ADDRESSES=on` a wallet can be paid by its address too, and such a payment is over ten minutes after it was made. Blank is off: then only
people are paid, and `standing` in the overview says so to the app.

A payment leaves the wallet we made, or with `from` another one of theirs: svc-protocol has to know it as connected for trading by the same person at that
moment, and only that wallet's own signature sends it.

**A payment that lies there because the network's fee rose** is left in its place and never sent again behind itself. Whoever pays reads it (`hurry` on the
payment), and one press (`PAYMENT_HURRY`) sends the very same call again under the same number with a higher fee, so the network can only ever take one of the
two. What of ours stands in front of it and offers too little is raised with it, because nothing passes the one in front. Both hashes are written down before
the new one goes out (`sent_tx`, `before_tx`), so a crash or a lost answer is settled in the same place. Nothing is raised unasked, after a stop, or while the
account is frozen.

**Not built:** a link, or one time of a repeat, has no such press of its own. One of ours that stands in front and isn't in our tables any more (its time ran
out) can't be raised, and then nothing is offered behind it.
