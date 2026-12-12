-- svc-support · Help gets its six topics and the answers they hold (issue #15407)
-- Reversal: 20261213020000_help_topics.down.sql
--
-- NOT tagged `intafaced:destructive`: it adds rows. 0032 left the topics to support staff and none were
-- ever made, so Help had nothing to browse. Each row stays editable in the desk like any other.
--
-- Version rows are immutable (0008): an answer already published is filed under its topic by a new
-- version that carries the same keys, and one the desk has filed or taken down is left as it is.

INSERT INTO "support"."kb_categories" ("id", "name", "position", "updated_by")
VALUES
  ('getting-started', 'Getting started', 10, 'system:migration'),
  ('deposits-withdrawals', 'Deposits and withdrawals', 20, 'system:migration'),
  ('trading-desk', 'Trading on the desk', 30, 'system:migration'),
  ('your-wallet', 'Your wallet', 40, 'system:migration'),
  ('account-security', 'Account and security', 50, 'system:migration'),
  ('fees-limits', 'Fees and limits', 60, 'system:migration')
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "support"."kb_sections" ("id", "category_id", "name", "position", "updated_by")
VALUES
  ('your-account', 'getting-started', 'Your account', 10, 'system:migration'),
  ('test-money', 'getting-started', 'Test money', 20, 'system:migration'),
  ('the-desk', 'getting-started', 'The desk', 30, 'system:migration'),
  ('into-your-account', 'deposits-withdrawals', 'Into your account', 10, 'system:migration'),
  ('out-of-your-account', 'deposits-withdrawals', 'Out of your account', 20, 'system:migration'),
  ('orders', 'trading-desk', 'Orders', 10, 'system:migration'),
  ('positions', 'trading-desk', 'Positions', 20, 'system:migration'),
  ('leverage', 'trading-desk', 'Leverage', 30, 'system:migration'),
  ('passkeys', 'your-wallet', 'Passkeys', 10, 'system:migration'),
  ('wallet-backup', 'your-wallet', 'Backup', 20, 'system:migration'),
  ('connecting', 'your-wallet', 'Connecting', 30, 'system:migration'),
  ('sign-in', 'account-security', 'Sign-in', 10, 'system:migration'),
  ('two-factor', 'account-security', 'Two-factor', 20, 'system:migration'),
  ('devices', 'account-security', 'Devices', 30, 'system:migration'),
  ('scams', 'account-security', 'Scams', 40, 'system:migration'),
  ('order-costs', 'fees-limits', 'What each order costs', 10, 'system:migration'),
  ('levels', 'fees-limits', 'Levels and limits', 20, 'system:migration')
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "support"."kb_article_versions" ("id", "version", "title_key", "body_key", "category", "section_id", "language", "title", "body")
VALUES
  ('kb-test-money', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'getting-started', 'test-money', 'en', 'When does my test money arrive?', 'On the beta every new account is sent 25 TEST USDC once, so you can try an order without using your own money.

It goes to your trading account, because that is where orders draw from. Open Money to see the balance, and the time it was read.

Before it can arrive, your wallet has to exist and your trading checks have to pass. If one of them is still open, Home names it and takes you to it.

Test money has no value. It lives on a test network, cannot be sold or sent to a bank, and every screen that shows it says TEST.

If both are done and the balance is still empty after 30 minutes, send us a request. Say when you finished signing up, and a person will look.'),
  ('kb-beta-guide', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'getting-started', 'your-account', 'en', 'What you can do on the beta', 'The beta runs on a test network. Prices, balances and orders there are for trying the product, and nothing on it is real money.

You can create an account, make a wallet or connect one you already use, hold TEST USDC, place your first order on the desk and close it again. You can move TEST USDC between your wallet and your trading account, and sign each move yourself.

Some rooms are open to look at while a part behind them is not connected yet. Those screens say what is missing instead of showing a made-up figure.

If something looks wrong, tell us. Open Help, send a request, and say which screen you were on and what you expected to see.'),
  ('kb-deposit-trading', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'deposits-withdrawals', 'into-your-account', 'en', 'Deposit to your trading account', 'Orders draw from your trading account. You move money into it from your own wallet, and your wallet signs every move. INTAFACED never holds it.

Open Money and press Deposit. Check that it goes from your wallet to your trading account.

Type the amount and read the lines under it. The smallest deposit and the venue’s terms are shown there. Anything under the minimum is not credited by the venue, so check it first.

Press Deposit and sign in your wallet. The sheet shows when your wallet sent it and when the venue credited it.

INTAFACED adds no fee to a deposit. Your wallet may pay the network’s own fee, and it shows that before you sign.

Every balance shows the time it was read. If the venue has credited a deposit and your balance does not show it, send us a request with the time you signed.'),
  ('kb-withdraw', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'deposits-withdrawals', 'out-of-your-account', 'en', 'Withdraw to your wallet', 'A withdrawal moves money from your trading account back to your own wallet. You sign it, and nobody else can.

Open Money and press Withdraw. Check the address it goes to.

Type the amount. Money held by open orders or positions cannot leave until you cancel or close them, and the sheet shows how much is free.

Read the venue’s withdrawal fee on the sheet, then sign. The withdrawal stays on the screen until the venue says it is finished.

Check the address and the amount before you sign. Once a withdrawal is signed and sent, nobody can call it back.

If it has not arrived, send us a request with the amount and the time you signed. Never send the same amount twice to find out.'),
  ('kb-liquidation-price', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'trading-desk', 'positions', 'en', 'How your liquidation price is set', 'Your liquidation price is the price at which the venue closes your position because the margin behind it has run out.

Four things set it: your entry price, the size of the position, the margin behind it, and the margin the venue says a position of that size must keep.

More leverage means less margin for the same size, so the liquidation price sits closer to your entry.

On isolated margin, only the margin put behind that position counts. On cross margin, the whole account stands behind every position, so a loss on one moves the others closer to liquidation too.

Funding you pay also comes out of your margin, so a position held for a long time can drift closer.

To move the liquidation price further away, add margin to an isolated position, or close part of it. The desk shows the venue’s liquidation price beside the position.

You can lose all the margin behind a position. Do not put up more than you can afford to lose.'),
  ('kb-close-position', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'trading-desk', 'positions', 'en', 'Close a position, all or part', 'Open the desk, go to Positions, and find the position you want to close. Press Close.

To close all of it, leave Size to close empty. To close part of it, type how much.

The close is a market order that can only make the position smaller. It can never open a new one the other way.

A market order takes the prices that are in the book when it gets there. In a fast market the price you get can differ from the last price you saw.

Read the summary, then confirm. When part of a position is closed, the rest stays open at the same entry price, and the venue works out its liquidation price again.'),
  ('kb-funding', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'trading-desk', 'positions', 'en', 'When funding is paid', 'Perpetual markets have no end date. Funding is a payment between the people holding them that keeps the price near the price of the coin itself.

When the rate is above zero, longs pay shorts. When it is below zero, shorts pay longs. INTAFACED takes no part of it.

It is worked out on the size of your position at the moment funding is taken. If you hold no position then, you neither pay nor receive it.

Each market on the desk shows its current rate and the time of the next funding.

Funding is added to or taken from your trading account, so over a long hold it changes your margin and can move your liquidation price.'),
  ('kb-no-seed-phrase', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'your-wallet', 'passkeys', 'en', 'Why there is no seed phrase', 'Many wallets give you twelve words to write down. Anyone who reads those words can take everything, and if you lose them the wallet is gone.

A wallet you make here is opened by a passkey instead. Your phone or computer makes it, and you use it the way you unlock the device: your face, your finger or your device code.

The passkey is kept by your device’s passkey provider. INTAFACED does not have it, cannot see it, and cannot sign for you.

Because there are no words, nobody can trick you into reading them out. If anyone asks for the recovery words of a wallet you made here, it is a scam.

It also means access to your passkey is access to your wallet. Read “Back up your wallet” next.'),
  ('kb-wallet-backup', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'your-wallet', 'wallet-backup', 'en', 'Back up your wallet', 'What you back up depends on which wallet you use.

A wallet made here is opened by your passkey. Check that the passkey provider on your device keeps your passkeys when a device is lost, and that you can still get into that provider’s account from another device.

A wallet you connected, one you already had, is backed up the way its maker says. Usually that is a recovery phrase. Write it on paper, keep it away from your computer, and never type it into a website.

INTAFACED holds no copy of either one, so we cannot restore a wallet for you.

Do this before you put anything in the wallet that you would miss.'),
  ('kb-connect-wallet', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'your-wallet', 'connecting', 'en', 'Connect a wallet you already use', 'If you already have a wallet, you can use it here. You do not need to make a new one.

Choose “Connect the one I use” and pick your wallet. It asks you to allow the connection, then to sign a message. The signature proves the wallet is yours. It moves no money.

If your wallet is on another network, the desk asks it to switch before you place an order.

Read what your wallet shows each time it asks you to sign. If you did not just press something here, refuse it.

We never need your recovery phrase or private key to connect a wallet, and no screen here asks for one.'),
  ('kb-two-factor', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'account-security', 'two-factor', 'en', 'Turn on two-factor sign-in', 'Two-factor sign-in asks for a six-digit code from an authenticator app after your password. A stolen password alone then lets nobody in.

Open Account, then Security, and press Start authenticator setup.

Scan the code with your authenticator app, or type the setup key into it. Then type the six digits it shows.

You are given ten recovery codes. Each one works once, in place of a code from the app. Keep them somewhere only you can reach, and not only on the phone that has the app.

If you lose the phone, sign in with a recovery code and set the app up again. With no codes left, choose “I lost my authenticator” on the sign-in page. That takes longer, and we tell every device you use that it was asked for.

Never read a code to anyone. INTAFACED staff will not ask for one.'),
  ('kb-new-device', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'account-security', 'devices', 'en', 'Approve a new device', 'When you sign in on a browser we have not seen before, we ask you to approve it. This stops someone who has your password from getting in on their own computer.

You can approve it from a device you already trust: open Account, then Security, and look under Trusted devices. Or use the code we email you.

Only approve a device you are holding. If a request appears and you are not signing in, refuse it, change your password, and look through the device list for anything you do not know.

You can take a device off the list at any time. Next time it signs in, it has to be approved again.'),
  ('kb-official-addresses', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'account-security', 'scams', 'en', 'Our official addresses', 'People who run scams copy our name and our look. The address is the part to check.

Help has an Official channels check. Type the website or the sender’s address from a message, and it tells you whether it is on our list. If it is not there, treat the message as not from us.

Support answers you inside your own requests. Open Help and look under My requests to see whether a message is real.

We never ask for a password, a verification code, a recovery phrase, or for you to move money to keep it out of danger. Anyone who does is not us.

If a message looks like us and is not on the list, do not reply, open its links or sign anything. Use “Report a scam message” in Help. If you think somebody got into your account, use “My account is compromised”.'),
  ('kb-money-mule', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'account-security', 'scams', 'en', 'Passing money on for someone else', 'If someone asks you to receive money and send it on for them, stop. It is a common way to hide stolen money, and the account in the middle is the one that gets found.

It is often offered as a job, a favour for a friend, or a share of the money for little work. Sometimes you are asked to open an account and let someone else use it.

It can be a crime even if you did not know where the money came from.

Do not send the money on and do not send it back to the person yourself. Send us a request, say what you were asked to do, and keep the messages.

If it has already happened, tell us now. The earlier we know, the more we can do.'),
  ('kb-order-fees', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'fees-limits', 'order-costs', 'en', 'What you pay on each order', 'Each order can carry two fees: the venue’s own fee, and INTAFACED’s fee where one is set. The order shows both before you confirm.

The venue’s fee depends on what your order does. A maker order waits in the book until someone trades against it. A taker order trades at once against orders already there. The taker rate is usually the higher one.

The venue also sets a tier from how much you have traded recently. The Fees page shows your tier, the days it counts, and the rates you pay now.

Fees are worked out on the size of the trade, not on the margin behind it. With more leverage, the same margin opens a bigger trade, so the fee is a bigger part of your margin.

Funding is not a fee. It is paid between traders on perpetual markets, and “When funding is paid” explains it.'),
  ('kb-levels-limits', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'fees-limits', 'levels', 'en', 'Your level and its limits', 'Your verification level says how much we have checked about who you are. Each level opens more of INTAFACED and has its own limits.

Open Account, then Verification. It shows the level you have, what each level unlocks, and what the next one asks for.

You do not need every level to look around, or to try the desk with test money on the beta. Trading needs the checks on your country and on sanctions lists.

If a limit stops something, the screen says which limit it was. A limit that has not been set yet says so instead of showing a number.

If a check was refused and you think it is wrong, send us a request. A person will look at it.')
ON CONFLICT ("id", "version") DO NOTHING;

INSERT INTO "support"."kb_articles" ("id", "title_key", "body_key", "revision", "published")
VALUES
  ('kb-test-money', 'support.kb.stored.title', 'support.kb.stored.body', 1, true),
  ('kb-beta-guide', 'support.kb.stored.title', 'support.kb.stored.body', 1, true),
  ('kb-deposit-trading', 'support.kb.stored.title', 'support.kb.stored.body', 1, true),
  ('kb-withdraw', 'support.kb.stored.title', 'support.kb.stored.body', 1, true),
  ('kb-liquidation-price', 'support.kb.stored.title', 'support.kb.stored.body', 1, true),
  ('kb-close-position', 'support.kb.stored.title', 'support.kb.stored.body', 1, true),
  ('kb-funding', 'support.kb.stored.title', 'support.kb.stored.body', 1, true),
  ('kb-no-seed-phrase', 'support.kb.stored.title', 'support.kb.stored.body', 1, true),
  ('kb-wallet-backup', 'support.kb.stored.title', 'support.kb.stored.body', 1, true),
  ('kb-connect-wallet', 'support.kb.stored.title', 'support.kb.stored.body', 1, true),
  ('kb-two-factor', 'support.kb.stored.title', 'support.kb.stored.body', 1, true),
  ('kb-new-device', 'support.kb.stored.title', 'support.kb.stored.body', 1, true),
  ('kb-official-addresses', 'support.kb.stored.title', 'support.kb.stored.body', 1, true),
  ('kb-money-mule', 'support.kb.stored.title', 'support.kb.stored.body', 1, true),
  ('kb-order-fees', 'support.kb.stored.title', 'support.kb.stored.body', 1, true),
  ('kb-levels-limits', 'support.kb.stored.title', 'support.kb.stored.body', 1, true)
ON CONFLICT ("id") DO NOTHING;

WITH "shelf" ("id", "section_id") AS (
  VALUES
    ('kb-account-access', 'sign-in'),
    ('kb-security-basics', 'sign-in'),
    ('kb-orders-status', 'orders'),
    ('kb-deposit-withdraw-honest', 'into-your-account'),
    ('kb-paper-vs-live', 'the-desk'),
    ('kb-security-scam-tactics', 'scams'),
    ('kb-security-spoofed-sms', 'scams'),
    ('kb-security-dusting', 'scams'),
    ('kb-security-email-compromise', 'scams')
)
INSERT INTO "support"."kb_article_versions"
  ("id", "version", "title_key", "body_key", "title", "body", "language", "category", "tags", "audience", "section_id")
SELECT v."id", v."version" + 1, v."title_key", v."body_key", v."title", v."body", v."language", v."category", v."tags", v."audience", s."section_id"
FROM "shelf" AS s
JOIN "support"."kb_articles" AS a ON a."id" = s."id" AND a."published"
JOIN "support"."kb_article_versions" AS v ON v."id" = a."id" AND v."version" = a."revision" AND v."section_id" IS NULL
ON CONFLICT ("id", "version") DO NOTHING;

UPDATE "support"."kb_articles" AS a
SET "revision" = v."version", "updated_at" = now()
FROM "support"."kb_article_versions" AS v
WHERE a."id" IN ('kb-account-access', 'kb-security-basics', 'kb-orders-status', 'kb-deposit-withdraw-honest', 'kb-paper-vs-live', 'kb-security-scam-tactics', 'kb-security-spoofed-sms', 'kb-security-dusting', 'kb-security-email-compromise')
  AND a."published"
  AND v."id" = a."id"
  AND v."version" = a."revision" + 1
  AND v."section_id" IS NOT NULL;
