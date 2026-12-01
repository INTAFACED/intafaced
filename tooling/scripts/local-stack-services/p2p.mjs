import path from 'node:path';
import { startCustodyLayer } from '../local-test-state.mjs';
import { profileEnvFor } from '../owner-settings.mjs';

export default ({ c, secrets, dbUrl, urlOf, PORTS, STATE, testChain }) => ({
  name: 'p2p',
  env: () => ({
    ...c('svc-p2p', PORTS.p2p),
    DATABASE_URL: dbUrl('svc_p2p', secrets),
    LEDGER_URL: urlOf('ledger'),
    IDENTITY_URL: urlOf('identity'),
    // Offer caps stay unset (owner-unpublished). P2P_FEE_BPS=0 is an explicit LOCAL TEST free cut:
    // parseOwnerIntegerEnv accepts 0, and trades.take posts a 0 bps cut instead of refusing fee_bps_unset.
    // The clocks below have no default and the service will not boot without them; they are LOCAL TEST
    // values (the figures the service's own messages name), not owner decisions.
    // LOCAL_TEST_KMS is this service only. The key file is written under the stack state dir on first boot.
    // `LOCAL_STACK_P2P_KEY_STORE=off` on a start or restart leaves it out, as production is until the owner switches a key
    // store on, so the add control's owner-decision notice can be seen (J-p2p-04 #3).
    ...(process.env.LOCAL_STACK_P2P_KEY_STORE === 'off' ? {} : { LOCAL_TEST_KMS: '1', LOCAL_TEST_KMS_DIR: path.join(STATE, 'p2p-kms') }),
    // No market reference feed by default, as in production: a floating ad is refused at post. `LOCAL_STACK_P2P_REFERENCE_FEED=on`
    // on a start or restart gives USDT / EUR a labelled TEST reference (fiat per coin, not a market price), so a floating
    // ad can be listed and then seen without its feed after a restart without it (J-p2p-01 #2).
    ...(process.env.LOCAL_STACK_P2P_REFERENCE_FEED === 'on'
      ? { LOCAL_TEST_P2P_REFERENCE_PRICES: JSON.stringify({ 'USDT/EUR': '0.92' }) }
      : {}),
    // The TEST reference door (J-p2p-03 #3): a signed stack call publishes a TEST reference for one pair, or none, while
    // svc-p2p runs, so a journey moves it and sees an ad hidden outside the price band and restored. It publishes nothing
    // until called, so the stack still starts with no reference, as production does.
    LOCAL_TEST_P2P_REFERENCE_DOOR: 'on',
    // The stack's one custody switch, as svc-ledger's (ledger.mjs). Off, as launch runs it, the ledger escrow is refused by
    // name and the contract escrow is the escrow (J-p2p-21).
    LEDGER_CUSTODY_LAYER: startCustodyLayer(),
    // The TEST age door (packages/service-kit test-age.ts): a journey makes a held take quote end now instead of waiting
    // out the 120 s window below (J-p2p-01 #4). svc-p2p refuses to start with it outside APP_ENV dev/test or under
    // NODE_ENV=production.
    TEST_AGE_DOOR: 'on',
    P2P_FEE_BPS: '0',
    P2P_ESCROW_DEADLINE_SECONDS: '120',
    // 180, not the 900 a person would get: the order-history journey waits for a real payment timeout.
    P2P_PAYMENT_DEADLINE_SECONDS: '180',
    P2P_RELEASE_DEADLINE_SECONDS: '1800',
    P2P_DISPUTE_SLA_SECONDS: '604800',
    P2P_DISPUTE_ESCALATION_RECHECK_SECONDS: '3600',
    P2P_SWEEP_INTERVAL_SECONDS: '30',
    P2P_INSTRUMENT_RETENTION_DAYS: '90',
    // RC-p2p-02 (J-p2p-21): the contract escrow beside the ledger escrow. svc-p2p reads the SovereignEscrow's status and
    // deals through svc-protocol. On the LOCAL TEST chain, TEST USD (6 decimals) carries the ads' USDT, and a contract
    // dispute runs 120 s before anyone may settle it by refunding the seller. Both are LOCAL TEST values, not owner
    // decisions; with no chain they stay blank, so the contract escrow is offered nowhere and says why.
    PROTOCOL_URL: urlOf('protocol'),
    ...(testChain?.()?.usdToken
      ? {
          P2P_CONTRACT_ESCROW_TOKENS: JSON.stringify({ USDT: { address: testChain().usdToken, decimals: 6 } }),
          P2P_CONTRACT_ESCROW_DISPUTE_WINDOW_SECONDS: '120',
        }
      : {}),
    // Export caps and receipt quotas: the labelled TEST profile (tooling/profiles/test-owner-values/p2p.json).
    ...profileEnvFor('p2p', 'dev'),
  }),
});
