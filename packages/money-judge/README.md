# money-judge

Plays random days over the services that promise and move money, and holds everything they say against what really happened. Nothing in the product may import it. All money in it is made up, on a chain or at a bank of its own.

People pay each other, ask for money, send links, sell by a link and buy by one for once or for every month, get cards, buy in shops, set rent aside, and shut everything off. Meanwhile answers get lost or come twice, two devices press at once, the network takes blocks back, and a service or its lines to the database lose their power between any two steps. After every step the judge looks. In the end nothing goes wrong any more, and then everything has to be settled.

The judge keeps a book of its own. It is written only from what people meant and what is seen outside of our services: the token's own record, and what a shop or a bank's customer heard. Nothing that a service says goes into it. Where nobody outside can know which of two things is true, both are allowed, and nothing else.

## Two kinds of day

|                    | The services                                                                           | What stands beside them                                                                                                                                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/play.ts`      | `svc-money`, `svc-personal-pay` and `svc-get-paid`, each alone or any of them together | the network from [pretend-chain](../pretend-chain/README.md)                                                                                                                                                               |
| `src/bank/play.ts` | `svc-bank` with its Postgres                                                           | the test card issuer from `packages/pretend-rails`, and the loop that gives people their test money back after a start; a practice exchange and a pretend network for paydays; with `--money` a real `svc-money` beside it |

```sh
pnpm turbo run build --filter=@intafaced/money-judge --filter=@intafaced/svc-money --filter=@intafaced/svc-personal-pay --filter=@intafaced/svc-get-paid
cd packages/money-judge
node dist/play.js --from 1 --days 20                                  # svc-money and svc-personal-pay
node dist/play.js --part get-paid,people-pay,wallet-promises --days 20 # all that pay out of one wallet
node dist/play.js --part wallet-promises --from 7 --days 1 --log      # one day of one service, told step by step
node dist/play.js --part get-paid --scenes all                        # what random days meet once in hundreds, built on purpose
node dist/bank/play.js --program ../../target/debug/svc-bank --days 5 # the bank (cargo build -p svc-bank, and a nats-server)
node dist/bank/play.js --program ../../target/debug/svc-bank --scenes all
node dist/bank/play.js --program ../../target/debug/svc-bank --money ../../services/svc-money --days 5 # one limit over Spending and the wallet
```

The same number is the same day as far as the dice go. What two requests do at the same moment is up to the machine, so a rare one can need a few tries.

## What has to be true

On the network (`src/book.ts`):

1. Nothing moves twice.
2. What moves is what was signed: that amount, to that person.
3. What is called free is there, and isn't promised to anybody.
4. What a receipt says is what happened.
5. Once "off" is answered nothing new is agreed to, and in a day no more leaves than they said.
6. Nobody reads what is somebody else's alone.
7. When the faults are over, nothing stays unclear.
8. Whoever was told that nothing moved can rely on it.

**What may stay although a service took it (7).** In the end everybody has the money, so whatever was taken has to leave. A payment stays rightly only for one of seven reasons, and the book checks each by itself (`isOver`): somebody heard that they stopped it or that its seller ended it, its giver had turned everything off, a freeze came between, a month before it never came or went back whole, the wallet had too little for three minutes when a first month was due, a first month cost less than they had signed for until its time was over and they never signed the lower price, or its own time was over before the faults were. A stop that nobody heard an answer to excuses nothing: they press it again. A lower price excuses nothing where they signed it, or asked what there is to sign and weren't shown it. What a service says is no reason.

**What counts for a day (5).** What is there for good counts at the second when it left. Everything else that was taken counts for as long as it can still leave, however long ago it was agreed to, and also when it only begins later. No 24 hours in which the new one can leave may hold more than they said. Each press is held against the limit that was in force when that very press got to the service, and no other one's. A higher one is in force only a day after they said it, so it never counts for a press that got there before, whatever the day is by the time the answer comes.

At the bank (`src/bank/story.ts`):

1. Every cent of every person is where it has to be, and all of them together are as many as came in.
2. Nothing is paid twice.
3. Nothing leaves an account that its owner shut.
4. What the app says is so, also to somebody who looks right after a start.
5. Nobody reads what is somebody else's alone.
6. When the faults are over, everything gets settled, and whoever has money and a card can buy something.
7. In any 24 hours no more leaves than the day allows, by card, bank transfer, link, bill and wallet together. Nobody sets more aside for bills than their own limit, and what goes to somebody never paid before stays within its own.

Payday has two books: what the exchange really paid out, and what came in over the network. No week is offered on top of another, no dollar of profit twice, "sent" is only said of what the exchange finished, and each arrival is in Spending once and to the cent.

Paying each other (`src/parts/people-pay.ts`) also has to hold: what was due while somebody had frozen everything never goes by itself afterwards, only with a new yes that says so. What had already left before the freeze isn't sent again by us after it, and the page says for as long as it is true that it can still arrive.

Selling and buying by a link (`src/parts/get-paid.ts`) also has to hold: a bill or a sale is paid by one, once; nobody pays twice for the same days, or before the first of them; whoever signed is never charged more than it costs by the day it goes; whoever stopped, or missed a month, isn't charged again; whoever is new has all the free days that the page names, counted from their yes, and nobody has them twice; what left the wallet of an account stands in that account; no more goes back than came, and what goes back is never refused as spent; what fell due in a freeze is paid only after a yes that names it; and its seller never reads that somebody froze their account. Whoever hears a no, because of the money, the day or a freeze, hears it for a reason that was there. Some pay without an account, and some from an exchange, hours later or too little at first. Not played there: groups and who gets into them, sending on what is left of an exchange's money, bringing somebody, a card, finding an old purchase again with another browser, and a `svc-money` that has lost what it had written down.

## Whether it would notice

A green day says something only if something happened in it. Where hardly any payment of a part ever went, `play.ts` ends with "This says nothing about …" and counts as red: a stand-in that no longer answers what a service asks looks like many good days. The same goes for money that goes back. What somebody only tries, like giving back more than came or what never came to them, has to be refused, so it isn't counted there: by what they did, and never by what the service said. And it says something only if the judge would have seen a fault. `src/plants.ts` changes one line of a built service at a time, like a lock that is missing or a number that is new on every try, and the days have to turn red:

```sh
node dist/plants.js --of wallet-promises
```

A mistake that random days hardly ever meet names the scene that shows it.

The nightly on main (`random-stories-nightly.yml`) looks whether every one of them still has its place (`--fits`) and plays twelve of them, each until a day goes wrong or half an hour is over.

`src/bank/scenes.ts` plays what once went wrong at the bank, without any dice. They were red on the bank that had those faults.

**A year of rent** (`src/bank/year.ts`) is one named bill for every month until its owner stops it. They begin on the last days of a month, in zones whose clocks change, and go through fourteen months: some paid, one skipped, some held in a freeze, one that finds too little, and the last one stopped while the other bank is away. The bank loses its power at any point, and is sometimes off for hours or days around the day itself. Held against the calendar on the wall: one order for each month, due at that minute and no other, paid once or never, with the reason that was there, and nothing more after the stop. Every process reads the time from one file, so a month takes a moment. That needs libfaketime, so `--scenes all` leaves it out:

```sh
echo +0 > /tmp/clock
LD_PRELOAD=/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1 FAKETIME_TIMESTAMP_FILE=/tmp/clock FAKETIME_NO_CACHE=1 \
  FAKETIME_DONT_FAKE_MONOTONIC=1 DONT_FAKE_MONOTONIC=1 \
  node dist/bank/play.js --program ../../target/debug/svc-bank --at-once 1 --scenes 'a year of rent' --from 1
```

The bank is a program that is built for a while, so its changed lines are built by hand. These turned red: card purchases left out of the day, the same transfer accepted twice, a first big payment to somebody new that doesn't wait, an account that sends while it is paused, money that comes back under a new key each time, and a bill that is paid under a new key each time. The last two are so rare in random days that they have a scene each. A day in which nobody can get a card is red too, since it would say nothing about cards.

## A month in a town

An ordinary day has three or four people and ends. A month has fifty people and a few shops who stay: what somebody has on day 20 is what nineteen days left them. `.github/workflows/town.yml` lets a small town live for three days every night on main, and as many others side by side as a push to a `town/` branch names.

- **A town** (`src/bank/month.ts`, `src/bank/shops.ts`) lives with `svc-bank` and `svc-money`: wages and paydays, cards, codes at shops and bills that several people split, money given back, transfers, bills for a day to come, tills, a lost phone that freezes everything for some days. Each day has its weather: fair, rough, a storm, or the other bank, the card firm, our own bank or the wallets away all day. By the clock of libfaketime a night takes some seconds.
- **Moving day** (`--home <day>`, with `--pay` for `svc-personal-pay`): on that morning the bank starts again as the one whose people keep their dollars in their own wallet, and every second person brings theirs there with the beta's own tool, `tooling/beta/beta-home.mjs`. From then on they pay shops by signing, through the contract for payments (`src/pay-once.ts`), and every total has to stay the same.
- **A street** (`src/day.ts` with `--month`) lives with `svc-get-paid`, `svc-personal-pay` and `svc-money`, each paying out of their own wallet.

In the evening nothing goes wrong any more. Whoever had no answer gets one, the shops close their day, the other bank's list and our own are held against what people meant, each person and each card is looked at, strangers ask for what is somebody else's, and the town is added up: what people have, what waits and what was paid is exactly what came in. One line says how the evening was, and never what was wrong, since everybody can read a public log. With `--out`, the folder holds the whole story. GitHub keeps it sealed, for the Linux box alone (`tooling/ci/sealed.sh open`).

```sh
node dist/play.js --part get-paid,people-pay,wallet-promises --month 3 --people 50 --steps 25 --days 1 --from 7 --out /tmp/street
LD_PRELOAD=… FAKETIME_TIMESTAMP_FILE=/tmp/clock … node dist/bank/play.js --program … --money ../../services/svc-money --at-once 1 --days 1 \
  --month 3 --people 50 --shops 3 --home 2 --pay ../../services/svc-personal-pay --from 7 --out /tmp/town # the words before `node` as for the year of rent
```

Not lived there: savings (they have stories of their own, in `services/svc-savings`), cash, and trading itself.

Each service is played as it is built, but for one line: `svc-get-paid` lets nobody pay from an exchange outside of our own practice network, and here that is open (`opens` in `src/parts/get-paid.ts`).

Months go by within seconds, and a limit for a day, free days and a page of the last year all go by the clock. So everybody in a day tells the same time (`src/clock.ts`): the network, each service, its database and the judge add what stands in one file to the real time. A service that was started without it would still count payments of last month for today, or none at all. By the same clock a lower limit holds at once and a higher one a day later, and while a month goes by every part sends what falls due on its own day.

## Another service

A part is one file in `src/parts`: how its service is started, what people do with it, and what it says that can be held against the book. It gets the same people, network and book as the others, so whatever two services promise out of one wallet is counted together.
