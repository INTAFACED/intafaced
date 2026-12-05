import { startCustodyLayer } from '../local-test-state.mjs';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export default ({ c, secrets, dbUrl, urlOf, PORTS, STATE, vendorKeys }) => ({
  name: 'pay',
  env: () => ({
    ...c('svc-pay', PORTS.pay),
    DATABASE_URL: dbUrl('svc_pay', secrets),
    LEDGER_URL: urlOf('ledger'),
    IDENTITY_URL: urlOf('identity'),
    // W-withdraw-14: a withdrawal to another account's platform address is one send at svc-bank (transfers.settleWithdrawal).
    BANK_URL: urlOf('bank'),
    IDENTITY_ADMISSION_SECRET: secrets.payAdmission,
    PAY_CRYPTO_WEBHOOK_SECRET: secrets.payCryptoWebhook,
    PAY_CARD_SANDBOX_WEBHOOK_SECRET: secrets.payCardWebhook,
    // The TEST bank for pushed bank transfers at hosted checkout (J-merchant-04 step 6): no real bank, transfers arrive only
    // through `local-test-stack.mjs bank-transfer`. svc-pay refuses this secret outside APP_ENV dev or test.
    PAY_BANK_TRANSFER_SANDBOX_WEBHOOK_SECRET: secrets.payBankTransferWebhook,
    PAY_CRYPTO_WATCHER_ENABLED: 'false', // no chain RPC in the local stack
    // The custody switch (OWNER 226), the same value as svc-ledger's (ledger.mjs, startCustodyLayer): on, for the journeys
    // marked Later.
    // `LOCAL_STACK_PAY_CUSTODY_LAYER=off` on a restart runs svc-pay as at launch, so hosted checkout pays the business's own
    // wallet or the partner and books only our fee (J-merchant-04); the ledger's own switch is not changed by it.
    LEDGER_CUSTODY_LAYER: process.env.LOCAL_STACK_PAY_CUSTODY_LAYER === 'off' ? 'off' : startCustodyLayer(),
    // LOCAL-TEST: our fee rate with the TEST bank, the only partner on this stack (tooling/profiles/test-owner-values/pay.json),
    // never an owner's contract rate. `LOCAL_STACK_PAY_PARTNER_FEE=off` on a restart leaves it blank, so the refusal shows.
    ...(process.env.LOCAL_STACK_PAY_PARTNER_FEE === 'off' ? {} : { PAY_PARTNER_FEE_BPS: 'bank-transfer-sandbox=250' }),
    PAY_ALLOW_SANDBOX_RAILS: 'false',
    // Required, no default. LOCAL TEST values copied from .env.example.
    PAY_OPERATOR_CREDIT_RAILS: 'card-sandbox',
    PAY_MIN_CONFIRMATIONS: '6',
    // LOCAL-TEST settle depth for a send out (tooling/profiles/test-owner-values/pay.json; W-withdraw-06).
    // `LOCAL_STACK_PAY_WITHDRAW_DEPTH=off` on a restart leaves it blank, so the refusal can be seen too (J-wallet-05 #8).
    ...(process.env.LOCAL_STACK_PAY_WITHDRAW_DEPTH === 'off' ? {} : { PAY_WITHDRAW_MIN_CONFIRMATIONS: '6' }),
    PAY_WEBHOOK_TOLERANCE_SECONDS: '300',
    // LOCAL-TEST merchant webhook values (tooling/profiles/test-owner-values/pay.json; J-developer-10), never the owner's.
    // Each `LOCAL_STACK_PAY_WEBHOOK_<X>=off` on a restart leaves that one blank, so its refusal can be seen too.
    // The cap: at most 10 active endpoints per business (#2).
    ...(process.env.LOCAL_STACK_PAY_WEBHOOK_CAP === 'off' ? {} : { PAY_WEBHOOK_ENDPOINT_CAP: '10' }),
    // A rolled secret may keep signing beside the new one for up to 10 minutes (#5).
    ...(process.env.LOCAL_STACK_PAY_WEBHOOK_OVERLAP_MAX === 'off' ? {} : { PAY_WEBHOOK_SECRET_OVERLAP_MAX_SECONDS: '600' }),
    // The retry policy: retries 5, 10 and 20 seconds apart, short enough for a journey to watch (#7, #10). Blank sends nothing.
    ...(process.env.LOCAL_STACK_PAY_WEBHOOK_RETRY_POLICY === 'off' ? {} : { PAY_WEBHOOK_RETRY_SCHEDULE_SECONDS: '5,10,20' }),
    // The TEST age door (packages/service-kit test-age.ts): a journey runs a waiting webhook delivery's claim lease down to
    // its last seconds instead of waiting it out (J-developer-10 #8). svc-pay refuses to start with it outside APP_ENV dev or
    // test or under NODE_ENV=production.
    TEST_AGE_DOOR: 'on',
    // Resend and recover reach back 7 days; `LOCAL_STACK_PAY_WEBHOOK_RESEND_WINDOW=<seconds>` shortens it for a restart (#10).
    PAY_WEBHOOK_RESEND_WINDOW_SECONDS: /^[1-9][0-9]*$/.test(process.env.LOCAL_STACK_PAY_WEBHOOK_RESEND_WINDOW ?? '')
      ? process.env.LOCAL_STACK_PAY_WEBHOOK_RESEND_WINDOW
      : '604800',
    // 20 resends or recoveries an hour per business.
    PAY_WEBHOOK_RETRY_MAX: '20',
    PAY_WEBHOOK_RETRY_WINDOW_MS: '3600000',
    // Deliveries leave this stack from this machine, so that is the TEST sender address the receiver guide publishes (#6).
    PAY_WEBHOOK_SENDER_IPS: '127.0.0.1',
    // LOCAL-TEST DNS for one TEST name: an https address whose name resolves to a private address, refused when added (#1).
    // svc-pay refuses this outside APP_ENV dev or test.
    PAY_WEBHOOK_TEST_DNS: 'private-receiver.example.com=10.20.30.40',
    PAY_CHECKOUT_SESSION_TTL_SECONDS: '900',
    PAY_CHECKOUT_MAX_OPEN_SESSIONS: '25',
    PAY_LINK_DEFAULT_TTL_DAYS: '30',
    PAY_LINK_MAX_TTL_DAYS: '365',
    // LOCAL-TEST value, not INTAFACED pricing. 250 bps is a labelled stand-in so the local portal can show a fee. The product stays unset wherever this variable is absent.
    // `LOCAL_STACK_PAY_STARTER_FEE=off` on a start or restart leaves it blank, so the refusal to open an account can be seen
    // too (J-merchant-02 #1).
    ...(process.env.LOCAL_STACK_PAY_STARTER_FEE === 'off' ? {} : { PAY_MERCHANT_STARTER_FEE_BPS: '250' }),
    // LOCAL-TEST merchant terms (tooling/profiles/test-owner-values/pay.json), so go-live can show and accept them. svc-pay refuses a TEST version outside APP_ENV dev or test.
    PAY_MERCHANT_TERMS_VERSION: 'TEST-merchant-terms-1',
    PAY_MERCHANT_TERMS_URL: 'https://terms.example/TEST-merchant-terms-1',
    // The stack's own key for business verification documents (generated once in secrets.json), so uploads are stored encrypted.
    PAY_KYB_DOC_KEY: secrets.payKybDocKey,
    // The stack's own travel-rule sealing key (generated once in secrets.json), so a deposit declaration is stored sealed.
    // 32 bytes as base64, derived from the stored secret, so plan mode's placeholder gives a valid key too.
    PAY_TRAVEL_RULE_MESSAGE_KEY: createHash('sha256').update(secrets.payTravelRuleKey).digest('base64'),
    PAY_TRAVEL_RULE_MESSAGE_KEY_ID: 'local-test-1',
    // LOCAL-TEST value (tooling/profiles/test-owner-values/pay.json): a business application is due 30 days after it starts.
    PAY_KYB_APPLICATION_DUE_DAYS: '30',
    // LOCAL-TEST scanner for information-request files: infected only when a file carries the EICAR test string. svc-pay refuses it outside APP_ENV dev or test.
    PAY_KYB_MALWARE_SCANNER: 'local-test-eicar',
    // LOCAL-TEST screener for custodial sends (W9): answers clear, recorded as provider local-test, so J-wallet-07 #3-#5 can
    // walk an internal withdrawal. No supplier is connected anywhere else; svc-pay refuses it outside APP_ENV dev or test.
    // `LOCAL_STACK_PAY_SCREENER=off` on a start or restart leaves it blank, so the blank-list refusal can be seen too
    // (J-wallet-05 #2); `=opensanctions` asks the owner's screening vendor instead, with his key from the box's sealed
    // file (vendorKeys). With the TEST list a send still refuses: a vendor never stands in for a counsel-grade list.
    ...(process.env.LOCAL_STACK_PAY_SCREENER === 'off'
      ? {}
      : process.env.LOCAL_STACK_PAY_SCREENER === 'opensanctions'
        ? {
            PAY_SCREENING_SCREENER: 'opensanctions',
            ...vendorKeys(['OPENSANCTIONS_API_KEY'], undefined, 'LOCAL_STACK_PAY_SCREENER=opensanctions'),
          }
        : { PAY_SCREENING_SCREENER: 'local-test' }),
    // LOCAL-TEST value (tooling/profiles/test-owner-values/pay.json): the largest product image, 500 KB.
    PAY_PRODUCT_IMAGE_MAX_BYTES: '500000',
    // LOCAL-TEST value (tooling/profiles/test-owner-values/pay.json): the largest hosted checkout logo, 100 KB.
    PAY_CHECKOUT_LOGO_MAX_BYTES: '100000',
    // LOCAL-TEST value (same file): the assets a business can settle in, so Balances shows a new business a zero row per
    // asset (J-merchant-07 #1). Blank refuses pay.settlement_assets_unset; no list is guessed.
    PAY_SETTLEMENT_ASSETS: 'USDT',
    // LOCAL-TEST value (tooling/profiles/test-owner-values/pay.json): the risk band the hosted checkout routes with.
    PAY_CHECKOUT_RISK_BAND: 'low',
    // LOCAL-TEST value (same file): the success fraction smart routing reads for each checkout rail.
    PAY_CHECKOUT_SUCCESS_RATES: 'crypto-native:0.9,bank-transfer-sandbox:0.9',
    // LOCAL-TEST: the hosted checkout takes crypto and TEST bank transfers. The TEST bank exists only on this stack.
    PAY_CHECKOUT_RAILS: 'crypto-native:crypto,bank-transfer-sandbox:bank_transfer',
    // LOCAL-TEST value (same file): RC-merchant-09, a bank transfer is captured only when the name on the sending account
    // matches the name the payer gave, after case, accents, punctuation and spacing. Anything else is held for review.
    PAY_PAYER_NAME_MATCH_RULE: 'exact_normalised',
    // LOCAL-TEST value (tooling/profiles/test-owner-values/pay.json): J-merchant-02 #5, a newly verified payout destination
    // is held 45 seconds before it can receive a payout (a change of a verified one waits as long), short enough for a
    // journey to wait it out. Not an owner decision; blank refuses every verification and change (pay.destination_hold_unset).
    PAY_DESTINATION_HOLD_SECONDS: '45',
    // Withdrawal limits per KYC tier are enforced (D-148). The figures are LOCAL-TEST ones set by local-test-gates.mjs through
    // founderAdmin.limits.change (TEST_WITHDRAWAL_LIMITS), and a founder's override for one customer comes from identity.
    PAY_WITHDRAWAL_LIMITS: 'required',
    // Merchant controls are enforced, as on every real deployment: a business with no risk tier, intake caps or pricing
    // rule is refused (pay.tier_unassigned, pay.caps_unconfigured, pay.pricing_unconfigured). Every business a journey or
    // populate opens is put on a LOCAL TEST tier with TEST caps and a TEST fee through the two-founder doors
    // (local-test-merchant-pricing.mjs from merchant.mjs openBusiness; local-test-world.mjs MERCHANT_TIERS).
    PAY_MERCHANT_CONTROLS: 'required',
    // LOCAL-TEST: a TEST custody signer for TEST Ethereum only (J-wallet-05 #6), so a send out to a saved TEST wallet goes
    // through this stack's crypto-native rail, which is the in-memory MemoryChain: no chain, no key, nothing leaves. TEST Base
    // has none, so a send there is refused before anything is held (J-wallet-05 #7). svc-pay refuses this outside APP_ENV dev
    // or test; no live signer exists anywhere.
    PAY_TEST_WITHDRAW_SIGNER_NETWORKS: 'ethereum',
    // LOCAL-TEST pace for that in-memory chain (J-wallet-05 #8), so a real send can be watched on its page: every send waits
    // 6 seconds after it is recorded before it answers, as a node waits for confirmations, and a send of exactly 13 is
    // refused before anything is recorded, so its hold comes back and the page says why. svc-pay refuses both outside
    // APP_ENV dev or test, and beside a live chain.
    PAY_TEST_CHAIN_SEND_DELAY_MS: '6000',
    PAY_TEST_CHAIN_REFUSE_AMOUNT: '13',
    // LOCAL-TEST: that chain makes a block every 3 seconds once a send is answered, so an accepted send reads Broadcast, then
    // Confirming, and settles only at PAY_MIN_CONFIRMATIONS deep (about 18 seconds). svc-pay refuses it outside APP_ENV dev
    // or test, and beside a live chain.
    PAY_TEST_CHAIN_BLOCK_MS: '3000',
    // LOCAL-TEST values, not the owner's: the withdrawal advance worker (W-withdraw-06) runs every 3 seconds, 20 withdrawals a
    // pass, so a send out answers Held and is sent, confirmed and settled after the request. Blank, the worker is off.
    PAY_WITHDRAW_ADVANCE_INTERVAL_MS: '3000',
    PAY_WITHDRAW_ADVANCE_BATCH_LIMIT: '20',
    // LOCAL-TEST: that in-memory chain keeps its own TEST record of each send out of custody, in the stack's rail records
    // (local-test-rail-records.mjs reads them), so rail crypto-native is reconciled in the chain's words, never the ledger's.
    // svc-pay refuses this outside APP_ENV dev or test, or over any chain but the sandbox one.
    PAY_TEST_RAIL_RECORDS_DIR: path.join(STATE, 'test-rail-records'),
    // LOCAL TEST developer sandbox settings (J-developer-02 #5, #8), never an owner decision: blank, so Fund and Reset
    // refuse by name (#4), until `local-test-gates.mjs sandbox-funds set` writes this marker and restarts pay. The
    // sandbox store holds TEST figures only and never reaches the ledger.
    ...(fs.existsSync(path.join(STATE, 'sandbox-funds.json')) ? { PAY_SANDBOX_FUND_AMOUNT: '1000', PAY_SANDBOX_RESETS_PER_DAY: '3' } : {}),
  }),
});
