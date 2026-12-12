-- svc-support · the answers a help article is drawn with, as version 2 of the answers Help published (#15408)
-- Reversal: 20261213030000_help_answers_drawn.down.sql
--
-- NOT tagged `intafaced:destructive`: versions are added, never rewritten (0008). An answer the desk has changed or taken
-- down since 20261213020000 keeps its own text. In a body, "## " is a heading, "1. " a step, "- Name: value" a fact and
-- "! " a note with its line under it. What the venue publishes (its smallest deposit, fee and time) is read live by the
-- page and never written here. `kb-test-money` is about the test network: unpublish it before real money moves.

WITH drawn ("id", "body") AS (
  VALUES
('kb-test-money', $help$On the test network, 25 TEST USDC is sent to a new account by itself, once your trading checks pass and your wallet exists.

## What you see

1. Home shows the money arriving, in three stages: Sent, Confirming, In your account.
2. It lands in your trading account, so there is nothing to deposit.
3. Open the desk to place your first order with it.

- Amount: 25 TEST USDC
- Lands in: Your trading account
- What it is worth: Nothing

## If it is late

If it has not landed after 30 minutes, send us a request from this page.

! This is test money
It has no value and never reaches a bank.$help$),
('kb-deposit-trading', $help$Orders draw from your trading account. You move money into it from your wallet, and you sign every move.

## How to deposit

1. Open Money and press Deposit.
2. Check From: Your wallet, and To: Trading account.
3. Type the amount, read the lines, then press Deposit.
4. Sign in your wallet. The receipt shows Completed and the time.

- Who signs: Only you

## If it has not arrived

The receipt shows each stage. If your trading account has not changed after 30 minutes, send us a request from this page with the receipt’s time.

! Deposits are your own signed transfers
INTAFACED never holds them.$help$),
('kb-withdraw', $help$A withdrawal moves money from your trading account back to your own wallet. You sign it, and the receipt says when it landed.

## How to withdraw

1. Open Money and press Withdraw.
2. Check From: Trading account, and To: Your wallet.
3. Type the amount. Money held by open orders or positions can’t be withdrawn.
4. Confirm it is you if you are asked, then sign in your wallet.

- Who signs: Only you
- Held back: Margin for open orders and positions
- Goes to: Your own wallet

## If it has not arrived

The receipt shows each stage. If it has not landed after 30 minutes, send us a request from this page with the receipt’s time.

! A withdrawal can’t be called back once signed
Check the amount before you sign.$help$),
('kb-liquidation-price', $help$Your liquidation price is where your position’s margin runs too low to keep it open. The venue starts closing the position there.

## What moves it

1. Your entry price and size.
2. The leverage you chose, which sets the margin you put up.
3. On cross margin, the free balance of your trading account counts too.
4. Funding paid or received over time.

- Judged on: The mark price
- Closed by: The venue
- Shown: On each order before you confirm, and on each position

## Keep it further away

Add margin, lower the leverage or reduce the size. The price on an order is an estimate until it fills.

! Leveraged trading can lose all the margin you put up
On cross margin that can be everything in your trading account.$help$),
('kb-close-position', $help$You can close a position all at once or in part, at the price the market gives you now.

## On the desk

1. Open Positions on the desk and find the position.
2. Type the percent to close, from 1 to 100, and press Close.
3. Read the size, the side and the worst price you can get.
4. Press Confirm close. Nothing is sent before that.

- Close: All or part
- Order: At the market, reduce-only
- Shown first: The worst price
- Where: The desk, Positions

## Closing part

The rest stays open at the same entry price. To close at a price you choose, set a take profit or a stop loss on the position.

! A market close takes the price available now
In a fast market it can differ from the last price you saw.$help$),
('kb-funding', $help$On perpetual markets, longs and shorts pay each other a small amount called funding, so the perpetual’s price stays near the spot price.

## Who pays

1. When the rate is above zero, longs pay shorts.
2. When it is below zero, shorts pay longs.
3. It is paid on the size of your open position at the moment it is taken.
4. It is added to or taken from your margin.

- How often: At the interval the desk shows for each market
- Paid on: The size of your open position
- Comes from: The other side, not INTAFACED

## See it before it is taken

The desk shows each market’s current rate and how long until the next payment.

! Funding can move your liquidation price
Over long holds it adds up.$help$),
('kb-no-seed-phrase', $help$A wallet made here is opened by your passkey, the same way you unlock your phone. There are no twelve words to write down or lose.

## How it works

1. When you made your wallet, your device made a passkey and kept it.
2. Every deposit and withdrawal is signed after your passkey: your face, fingerprint or device code.
3. A recovery passkey on a second device lets you in if the first is lost.

- What you keep: A passkey on your device
- Backup: A recovery passkey
- Seed phrase: None
- Who can sign: Only you

## Add a backup now

Open your wallet page and press Add a recovery passkey. If you connected a wallet you already had, back it up the way its maker says.

! No one at INTAFACED can sign for you
We will never ask for your passkey or a code.$help$),
('kb-two-factor', $help$Two-factor sign-in asks for a six-digit code from an authenticator app after your password, so a stolen password alone gets no one in.

## Turn it on

1. Open Account, then Security, and press Start authenticator setup.
2. Type the setup key into your authenticator app.
3. Type the six digits it shows to confirm.
4. Save your recovery codes somewhere only you can reach. They are shown once.

- Code length: 6 digits
- A new code: Every 30 seconds
- Recovery codes: 10, each works once

## If you lose your phone

Sign in with a recovery code, then set up the authenticator again. No codes left? Choose “I lost my authenticator” on the sign-in page.

! Never read a code to anyone
INTAFACED staff will never ask for one.$help$),
('kb-official-addresses', $help$We only reach you from our own addresses. Anyone else asking for money, a code or your passkey is not us.

## Check who wrote to you

1. Open Help, then Official channels.
2. Type the website, the sender or the address you were given.
3. The answer says whether it is on our official list.

- Where to check: Help, Official channels
- We never ask for: A code, your passkey or a transfer

## If something looks like us

Don’t reply and don’t sign anything. Send us a request from this page, and say so if you think someone got in.

! We will never ask you to move money “to keep it safe”
That is always a scam.$help$),
('kb-money-mule', $help$If someone asks you to receive money and pass it on for them, stop. It is a common way to move stolen money, and it puts your account at risk.

## Signs to watch for

1. A job or a friend asks you to receive and forward money.
2. You are promised a share for “just passing it on”.
3. You are asked to open an account for someone else.

- What to do: Don’t forward it
- Tell us: Send a request

## If it already happened

Send us a request now and say what you were asked to do. Tell us early, before more money moves.

! Passing money on for someone else can be a crime
Even if you didn’t know where it came from.$help$),
('kb-order-fees', $help$Each order pays the venue’s fee for its side, maker or taker, plus INTAFACED’s own fee where one applies. The order shows its fee before you confirm.

## What you pay

1. Maker: your order rests on the book and someone trades against it.
2. Taker: your order trades at once against the book.
3. The venue sets your tier from your recent volume. A higher tier pays less.

- Shown: On every order, before you confirm
- Tier set by: The volume the venue counts
- Full table: The Fees page

## See your own

The Fees page shows your tier, what you paid lately and how far the next tier is.

! A market order is usually a taker
A limit order that rests on the book is a maker.$help$)
)
INSERT INTO "support"."kb_article_versions"
  ("id", "version", "title_key", "body_key", "title", "body", "language", "category", "tags", "audience", "section_id")
SELECT v."id", 2, v."title_key", v."body_key", v."title", d."body", v."language", v."category", v."tags", v."audience", v."section_id"
FROM drawn AS d
JOIN "support"."kb_articles" AS a ON a."id" = d."id" AND a."published" AND a."revision" = 1
JOIN "support"."kb_article_versions" AS v ON v."id" = a."id" AND v."version" = 1
ON CONFLICT ("id", "version") DO NOTHING;

UPDATE "support"."kb_articles" AS a
SET "revision" = 2, "updated_at" = now()
FROM "support"."kb_article_versions" AS v
WHERE a."id" IN ('kb-test-money', 'kb-deposit-trading', 'kb-withdraw', 'kb-liquidation-price', 'kb-close-position', 'kb-funding', 'kb-no-seed-phrase', 'kb-two-factor', 'kb-official-addresses', 'kb-money-mule', 'kb-order-fees')
  AND a."published"
  AND a."revision" = 1
  AND v."id" = a."id"
  AND v."version" = 2;
