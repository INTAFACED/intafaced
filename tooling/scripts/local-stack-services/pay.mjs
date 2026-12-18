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
    BANK_URL: urlOf('bank'),
    IDENTITY_ADMISSION_SECRET: secrets.payAdmission,
    PAY_CRYPTO_WEBHOOK_SECRET: secrets.payCryptoWebhook,
    PAY_CARD_SANDBOX_WEBHOOK_SECRET: secrets.payCardWebhook,
    PAY_BANK_TRANSFER_SANDBOX_WEBHOOK_SECRET: secrets.payBankTransferWebhook,
    PAY_CRYPTO_WATCHER_ENABLED: 'false',
    LEDGER_CUSTODY_LAYER: process.env.LOCAL_STACK_PAY_CUSTODY_LAYER === 'off' ? 'off' : startCustodyLayer(),
    ...(process.env.LOCAL_STACK_PAY_PARTNER_FEE === 'off' ? {} : { PAY_PARTNER_FEE_BPS: 'bank-transfer-sandbox=250' }),
    PAY_ALLOW_SANDBOX_RAILS: 'false',
    PAY_OPERATOR_CREDIT_RAILS: 'card-sandbox',
    PAY_MIN_CONFIRMATIONS: '6',
    ...(process.env.LOCAL_STACK_PAY_WITHDRAW_DEPTH === 'off' ? {} : { PAY_WITHDRAW_MIN_CONFIRMATIONS: '6' }),
    PAY_WEBHOOK_TOLERANCE_SECONDS: '300',
    ...(process.env.LOCAL_STACK_PAY_WEBHOOK_CAP === 'off' ? {} : { PAY_WEBHOOK_ENDPOINT_CAP: '10' }),
    ...(process.env.LOCAL_STACK_PAY_WEBHOOK_OVERLAP_MAX === 'off' ? {} : { PAY_WEBHOOK_SECRET_OVERLAP_MAX_SECONDS: '600' }),
    ...(process.env.LOCAL_STACK_PAY_WEBHOOK_RETRY_POLICY === 'off' ? {} : { PAY_WEBHOOK_RETRY_SCHEDULE_SECONDS: '5,10,20' }),
    PAY_WEBHOOK_DISABLE_AFTER_SECONDS: '86400',
    TEST_AGE_DOOR: 'on',
    PAY_WEBHOOK_RESEND_WINDOW_SECONDS: /^[1-9][0-9]*$/.test(process.env.LOCAL_STACK_PAY_WEBHOOK_RESEND_WINDOW ?? '')
      ? process.env.LOCAL_STACK_PAY_WEBHOOK_RESEND_WINDOW
      : '604800',
    PAY_WEBHOOK_RETRY_MAX: '20',
    PAY_WEBHOOK_RETRY_WINDOW_MS: '3600000',
    PAY_WEBHOOK_SENDER_IPS: '127.0.0.1',
    PAY_WEBHOOK_TEST_DNS: 'private-receiver.example.com=10.20.30.40',
    PAY_CHECKOUT_SESSION_TTL_SECONDS: '900',
    PAY_CHECKOUT_MAX_OPEN_SESSIONS: '25',
    PAY_LINK_DEFAULT_TTL_DAYS: '30',
    PAY_LINK_MAX_TTL_DAYS: '365',
    ...(process.env.LOCAL_STACK_PAY_STARTER_FEE === 'off' ? {} : { PAY_MERCHANT_STARTER_FEE_BPS: '250' }),
    PAY_MERCHANT_TERMS_VERSION: 'TEST-merchant-terms-1',
    PAY_MERCHANT_TERMS_URL: 'https://terms.example/TEST-merchant-terms-1',
    PAY_KYB_DOC_KEY: secrets.payKybDocKey,
    PAY_WEBHOOK_SECRET_KEY: secrets.payWebhookSecretKey,
    PAY_TRAVEL_RULE_MESSAGE_KEY: createHash('sha256').update(secrets.payTravelRuleKey).digest('base64'),
    PAY_TRAVEL_RULE_MESSAGE_KEY_ID: 'local-test-1',
    PAY_KYB_APPLICATION_DUE_DAYS: '30',
    PAY_KYB_MALWARE_SCANNER: 'local-test-eicar',
    ...(process.env.LOCAL_STACK_PAY_SCREENER === 'off'
      ? {}
      : process.env.LOCAL_STACK_PAY_SCREENER === 'opensanctions'
        ? {
            PAY_SCREENING_SCREENER: 'opensanctions',
            ...vendorKeys(['OPENSANCTIONS_API_KEY'], undefined, 'LOCAL_STACK_PAY_SCREENER=opensanctions'),
          }
        : { PAY_SCREENING_SCREENER: 'local-test' }),
    PAY_PRODUCT_IMAGE_MAX_BYTES: '500000',
    PAY_CHECKOUT_LOGO_MAX_BYTES: '100000',
    PAY_SETTLEMENT_ASSETS: 'USDT',
    PAY_CHECKOUT_RISK_BAND: 'low',
    PAY_CHECKOUT_SUCCESS_RATES: 'crypto-native:0.9,bank-transfer-sandbox:0.9',
    PAY_CHECKOUT_RAILS: 'crypto-native:crypto,bank-transfer-sandbox:bank_transfer',
    PAY_PAYER_NAME_MATCH_RULE: 'exact_normalised',
    PAY_DESTINATION_HOLD_SECONDS: '45',
    PAY_WITHDRAWAL_LIMITS: 'required',
    PAY_MERCHANT_CONTROLS: 'required',
    PAY_TEST_WITHDRAW_SIGNER_NETWORKS: 'ethereum',
    PAY_TEST_CHAIN_SEND_DELAY_MS: '6000',
    PAY_TEST_CHAIN_REFUSE_AMOUNT: '13',
    PAY_TEST_CHAIN_BLOCK_MS: '3000',
    PAY_WITHDRAW_ADVANCE_INTERVAL_MS: '3000',
    PAY_WITHDRAW_ADVANCE_BATCH_LIMIT: '20',
    PAY_TEST_RAIL_RECORDS_DIR: path.join(STATE, 'test-rail-records'),
    ...(fs.existsSync(path.join(STATE, 'sandbox-funds.json')) ? { PAY_SANDBOX_FUND_AMOUNT: '1000', PAY_SANDBOX_RESETS_PER_DAY: '3' } : {}),
  }),
});
