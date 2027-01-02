import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { slotPorts, TEST_VENUE_DEPOSIT_ADDRESS } from '../scripts/local-test-facts.mjs';
import { BETA_SLOT } from '../scripts/stack-rule.mjs';

/** A part of the beta's own stack, on this machine. */
const { stack, chain } = slotPorts(BETA_SLOT);
const here = (port) => `http://127.0.0.1:${port}`;

/**
 * One of the beta's TEST values, which are written down in one place each. Should that be gone, it is blank and the room says so: the front of the
 * whole beta reads this list as well, and it has to start.
 */
const testValue = (service, name) => {
  try {
    const file = new URL(`../profiles/test-owner-values/${service}.json`, import.meta.url);
    return JSON.parse(fs.readFileSync(file, 'utf8')).values[name].value;
  } catch {
    return '';
  }
};

/**
 * Our fee on a trade, in hundredths of a percent, as the exchange takes it (`local-stack-services/trade.mjs`). A room that says beforehand what a trade
 * costs says this one, and no other.
 */
const appFeeBps = testValue('trade', 'TRADE_USER_VENUE_BUILDER_FEE_BPS');
/** The same in tenths of one, for the room that counts so. Blank where it can't be said that way. */
const appFeeTenths = /^\d+(\.\d)?$/.test(appFeeBps) ? String(Math.round(Number(appFeeBps) * 10)) : '';

/** The practice exchange on this machine. What knows its port is asked in the same careful way: without it the room says what is blank. */
const practiceExchange = await (async () => {
  try {
    const [{ slotPorts }, { BETA_SLOT }] = await Promise.all([
      import('../scripts/local-test-facts.mjs'),
      import('../scripts/stack-rule.mjs'),
    ]);
    return `http://127.0.0.1:${slotPorts(BETA_SLOT).stack['test-venue']}`;
  } catch {
    return '';
  }
})();

/**
 * The services that stand beside the app on the beta, each a process of its own. The front (beta-front.mjs), the app's front door and what
 * starts them (beta-rooms.mjs) all read this list, so a room is added here and nowhere else. A walk's machine starts the same ones.
 *
 * There are two kinds. One is a page under a name of its own: it has a `host` and the port the front opens for it, `listen`. The other has no
 * name and no page. Only the app's front door asks it, on this machine: `edge` is the setting of svc-edge that holds its address
 * (`services/svc-edge/src/routes.ts`), and it is told the door's public key, so that it knows who is asking. So is a page with `knowsAccounts`.
 *
 * One whose service isn't in the repository yet is left out until it is.
 *
 * `settings` are the owner's words for the beta's TEST money (project-state#5680). Blank is off: the room says so by name. A line of the same
 * name in `~/.intafaced/beta/rooms/<name>.env` on the box wins, without a restart of anything else.
 * `shares` are secrets of the stack for one call between a service and that room. A room gets no other.
 * `asks` names settings that are the address of another room of this list. Where that one doesn't run, the setting is blank.
 * `needs` names those of them that it can't be without: it opens on the beta together with that room or after it, whatever its own line says.
 * `hears` names settings that list rooms this one waits to hear from, each word with its room. One that doesn't run is left out.
 * `reaches` is every place outside this machine a room's settings may name. With any other in them it isn't started. An address that stands
 * in a service's own code isn't seen here: `tooling/ci/boundary-scan.mjs` names the files that may hold one.
 * `database`, if a room has it, is the word for a database and a role of its own: another room here runs the same service on tables of the same names.
 * `waitsOnBeta`, if a room has it, says why the beta doesn't run it yet: it isn't built, gets no tables and isn't started there, and the front
 * door has no address for it. A walk's machine runs it all the same. Only this line decides that, and nothing on the box.
 * `off`, if a room has it, names settings that have to stay blank for now, and why. Then nothing can fill them, the box's own file neither.
 * `practice`, if a room has it, is a program of ours beside it that plays the network it would trade or pay on, with money that isn't real, so
 * that a guest without a wallet can do all of it. While its `setting` says `on`, the room starts with it, on `settings`, and on a database of
 * its own: what people really did on a test network stays where it is, and comes back when the box's own file leaves that setting blank.
 * `tells` names the settings that only that program knows, `beside` its other ports, and `files` are secrets of practice alone.
 * `walletNodes`, if a room has it, says for a network by its number where the app's own TEST wallet finds it, so that a person can send there.
 */
const EVERY_ROOM = [
  {
    name: 'record',
    is: "The trader's record",
    host: 'record.intafaced.com',
    listen: 6231,
    port: 6230,
    service: 'svc-trader-record',
    schema: 'trader_record',
    connections: 4,
    heapMb: 512,
    door: 'TRADER_RECORD_FRONT_DOOR',
    // It reads the real exchange's public lists for whoever pastes an address (project-state decision PR #5741). It has no key, no order and
    // no money, and `checkRecorder` in tooling/ci/boundary-scan.mjs holds it to that.
    reaches: ['record.intafaced.com'],
    settings: {
      // Of the exchange's 1,200 points a minute for one internet address. The beta's own reader may ask 1,100 in a full one: 1,000 and
      // 100 for the wide book (`MOST_WEIGHT.first` and `BOOK_WEIGHT` in packages/market-reader/src/info.ts).
      TRADER_RECORD_WEIGHT_PER_MINUTE: '100',
      TRADER_RECORD_MAX_FOLLOWED: '10',
      TRADER_RECORD_KEEP_DAYS: '90',
      TRADER_RECORD_PUBLIC_URL: 'https://record.intafaced.com',
      // Both blank: there is no real app fee yet, so a record compares with none and says so.
      TRADER_RECORD_OUR_PERP_FEE_BPS: '',
      TRADER_RECORD_OUR_SPOT_FEE_BPS: '',
    },
    files: { TRADER_RECORD_SIGNING_KEY_FILE: 'testSigningKey' },
  },
  {
    name: 'payouts',
    is: 'The payout desk',
    host: 'payouts.intafaced.com',
    listen: 6241,
    port: 6240,
    service: 'svc-payout-desk',
    schema: 'payout_desk',
    connections: 4,
    heapMb: 384,
    door: 'PAYOUT_DESK_FRONT_DOOR',
    knowsAccounts: true,
    reaches: ['payouts.intafaced.com', 'beta.intafaced.com', 'sepolia.base.org'],
    settings: {
      // Base's free node for its test network, where the money has no value. The service refuses any other network.
      PAYOUT_DESK_PRACTICE: 'on',
      PAYOUT_DESK_RPC_URL: 'https://sepolia.base.org',
      PAYOUT_DESK_CONTRACT: '0xF4D7ecC629EAe41247BE56e5EeD72c1f999DB00E',
      PAYOUT_DESK_PUBLIC_URL: 'https://payouts.intafaced.com',
      PAYOUT_DESK_MAX_PEOPLE: '400',
      PAYOUT_DESK_MAX_USDC_PER_PERSON: '10000',
      PAYOUT_DESK_MAX_USDC_PER_PAYOUT: '250000',
      PAYOUT_DESK_TWO_APPROVERS_FROM: '1000',
      PAYOUT_DESK_NEW_DESKS_PER_DAY: '1',
      PAYOUT_DESK_SIGN_IN_REQUESTS_PER_HOUR: '30',
      PAYOUT_DESK_PAID_AFTER_SECONDS: '10',
      // Blank: we send nothing and hold no key. The firm's own wallet sends the payout.
      PAYOUT_DESK_RELAYER_KEY_FILE: '',
      // Who wants a new desk opens it in the app. A desk that was opened here stays here, with its wallet, and works as before.
      PAYOUT_DESK_ACCOUNTS_ONLY: 'on',
      PAYOUT_DESK_APP_URL: 'https://beta.intafaced.com',
    },
    files: { PAYOUT_DESK_SECRET_FILE: 'serverSecret' },
    // Anvil with Circle's own code and our real contract. Its contract has an address of its own, which it tells.
    practice: {
      setting: 'PAYOUT_DESK_PRACTICE',
      port: 6242,
      run: ['--import', 'tsx', 'test/practice-chain/server.ts'],
      told: ({ port, keep, anvil }) => ({ PRACTICE_PORT: String(port), PRACTICE_KEEP: keep, PRACTICE_ANVIL_IMAGE: anvil }),
      tells: ['PAYOUT_DESK_CONTRACT'],
      settings: {
        // packages/config lets only this one stand on a chain of this machine. It opens nothing here: a room is told what is in this list alone.
        APP_ENV: 'dev',
        PAYOUT_DESK_RPC_URL: 'http://127.0.0.1:6242',
        PAYOUT_DESK_POLL_MS: '1000',
        // A block there is final after 40 seconds, not after 15 minutes.
        PAYOUT_DESK_TEST_FINAL_SECONDS: '30',
        // Each browser makes a wallet of its own, so a person's laptop and phone are two firms behind one address.
        PAYOUT_DESK_NEW_DESKS_PER_DAY: '20',
        // The made-up wallet only signs, so we send, and pay with ETH that isn't real either.
        PAYOUT_DESK_RELAY_MAX_GAS: '15000000',
        PAYOUT_DESK_RELAY_MAX_ETH_PER_DAY: '10',
        PAYOUT_DESK_RELAY_MAX_ETH_PER_FIRM_PER_DAY: '1',
      },
      files: { PAYOUT_DESK_RELAYER_KEY_FILE: 'practiceRelayer' },
    },
  },
  {
    name: 'desks',
    is: 'Partner desks',
    host: 'desks.intafaced.com',
    listen: 6251,
    port: 6250,
    service: 'svc-partner-desk',
    schema: 'partner_desk',
    connections: 4,
    heapMb: 512,
    door: 'PARTNER_DESK_FRONT_DOOR',
    // The desk of the beta asks it for a member's terms and tells it of their orders. Without this word it refuses both.
    shares: { INTERNAL_SERVICE_SECRET: 'tradePartnerDesk' },
    // Its exchange is the test network, and the service refuses any other.
    reaches: ['desks.intafaced.com', 'beta.intafaced.com'],
    settings: {
      PARTNER_DESK_PRACTICE: 'on',
      VENUE_WEIGHT_PER_MINUTE: '700',
      PARTNER_DESK_BUILDER_ADDRESS: testValue('trade', 'TRADE_USER_VENUE_BUILDER_ADDRESS'),
      PARTNER_DESK_APP_FEE_TENTHS_BP: appFeeTenths,
      // For whoever is named nowhere (project-state#6129). Leaders with a part of their own stand on the box, in its desks.env, and in no file here.
      PARTNER_DESK_LEADER_SHARE_MAX: '25000',
      PARTNER_DESK_LEADER_SHARES: '',
      PARTNER_DESK_EARLY_SHARE: '70000',
      PARTNER_DESK_EARLY_DAYS: '365',
      PARTNER_DESK_EARLY_MOST: '8',
      // Blank: nobody is named yet, so nobody is one.
      PARTNER_DESK_EARLY_LEADERS: '',
      PUBLIC_ORIGIN: 'https://desks.intafaced.com',
      // Members join and trade in the app.
      PARTNER_DESK_APP_URL: 'https://beta.intafaced.com',
    },
    practice: {
      setting: 'PARTNER_DESK_PRACTICE',
      // The exchange of the app itself: only there a leader reads what their members' trades in the app paid.
      withTheApp: true,
      settings: {
        // Only with this word it knows that it is the beta, and practises nowhere else.
        INTAFACED_BETA_POSTURE: 'test-networks',
        HL_API_URL: practiceExchange,
        // One program answers there, so no answer is older than the moment it came. With the waits for a real exchange, whose servers can be minutes
        // behind, a day closed by hand would stand still for five minutes as soon as a member has a stop waiting.
        VENUE_LAG_MS: '5000',
        DEEP_READ_MS: '15000',
        // Nobody counts requests there.
        VENUE_WEIGHT_PER_MINUTE: '100000',
      },
    },
    off: ({ venue }) =>
      venue === 'practice'
        ? {}
        : {
            VENUE_WEIGHT_PER_MINUTE:
              "the beta's own desk trades on the exchange's test network, or is on its way there or back, and may take 1,150 of the 1,200 points a minute that one address gets there. Partner desks need 700, so they ask nothing until it trades on practice",
          },
  },
  // From here on: asked by the app's front door alone. Each `settings` belongs to whoever builds that service.
  {
    name: 'lab',
    is: 'The strategy lab',
    edge: 'LAB_URL',
    port: 4037,
    service: 'svc-strategy-lab',
    schema: 'strategy_lab',
    connections: 3,
    heapMb: 512,
    reaches: [],
    settings: {
      // The practice exchange beside it, the one program here that reads the real market (`/past/` in packages/venue-practice/src/past-door.ts).
      LAB_HISTORY_URL: practiceExchange,
      // Their first history takes some minutes, so it is there before anybody asks.
      LAB_READY_COINS: 'BTC,ETH,SOL,HYPE',
      LAB_APP_FEE_BPS: appFeeBps,
      LAB_APP_FEE_LABEL: testValue('lab', 'LAB_APP_FEE_LABEL'),
    },
  },
  {
    name: 'people-pay',
    is: 'Payments between people',
    edge: 'PERSONAL_PAY_URL',
    port: 4038,
    service: 'svc-personal-pay',
    schema: 'personal_pay',
    connections: 3,
    heapMb: 384,
    reaches: [],
    settings: {
      // packages/config lets only this one stand on a chain of this machine. It opens nothing here: there is no made-up wallet in this service.
      APP_ENV: 'dev',
      // The dollars in everybody's test wallet, on the beta's own chain, which also gives the coins for the fees. So no key is kept.
      PERSONAL_PAY_PRACTICE: 'on',
      PERSONAL_PAY_RPC_URL: here(chain.gate),
      PERSONAL_PAY_TOKEN: '0x000000000000000000000000000000000000d011',
      PERSONAL_PAY_COIN: 'USDC',
      PERSONAL_PAY_MONEY_URL: here(4062),
      // What the wallet lacks for a shop or a bill comes out of savings in the same step, with test money (project-state#6140).
      PERSONAL_PAY_SAVINGS_URL: here(4067),
      // Dollars to a plain address, signed once and over after ten minutes, with test money (project-state decision PR #6078).
      PERSONAL_PAY_ADDRESSES: 'on',
      IDENTITY_URL: here(stack.identity),
      // Whether payments are stopped for everybody.
      LEDGER_URL: here(stack.ledger),
      PROTOCOL_URL: here(stack.protocol),
    },
    // Whether a dollar is promised already by another part of the app. Blank: it counts its own payments, as it did before.
    // And what of somebody's savings can pay a part. Blank: the wallet pays all of it.
    asks: { PERSONAL_PAY_MONEY_URL: 'money', PERSONAL_PAY_SAVINGS_URL: 'savings' },
    shares: { INTERNAL_SERVICE_SECRET: 'moneyRooms' },
  },
  {
    // The rooms named in MONEY_ROOMS ask it before they agree to a payment, and through the front door people ask what of theirs can still go.
    // On the beta with test money, ahead of the rooms that can't be without it (project-state decision PR #6078).
    name: 'money',
    is: 'What is promised out of a wallet',
    edge: 'MONEY_URL',
    port: 4062,
    service: 'svc-money',
    schema: 'money',
    connections: 4,
    heapMb: 256,
    reaches: [],
    shares: { INTERNAL_SERVICE_SECRET: 'moneyRooms' },
    settings: {
      // As people-pay: the only one that may stand on a chain of this machine.
      APP_ENV: 'dev',
      MONEY_RPC_URL: here(chain.gate),
      MONEY_TOKEN: '0x000000000000000000000000000000000000d011',
      // Whoever is named here has to tell it at its own start what it promised before. Until then nobody gets a yes.
      MONEY_ROOMS: 'people-pay,get-paid,save,payouts',
      // Whether somebody has frozen everything of theirs.
      IDENTITY_URL: here(stack.identity),
      // Whether a device or an address of theirs went just before they asked for a higher limit.
      NOTIFY_URL: here(stack.notify),
      // TEST values: the most that may leave one person in 24 hours, over everything, and for bills by themselves.
      MONEY_DAY_MOST: '1000',
      // And how far somebody may raise their own, a day after they ask.
      MONEY_DAY_RAISED_MOST: '5000',
      MONEY_BILLS_MOST: '5000',
      // Where svc-notify hears that money came, or that somebody loosened a limit.
      NATS_URL: `nats://127.0.0.1:${stack.nats}`,
      NATS_STREAM_PREFIX: 'LOCAL_TEST',
    },
    hears: { MONEY_ROOMS: { 'people-pay': 'people-pay', 'get-paid': 'get-paid', save: 'savings', payouts: 'firm-payouts' } },
  },
  {
    name: 'savings',
    is: 'Dollars that wait and earn',
    edge: 'SAVINGS_URL',
    port: 4067,
    service: 'svc-savings',
    schema: 'savings',
    connections: 3,
    heapMb: 384,
    reaches: [],
    settings: {
      // As people-pay: the only one that may stand on a chain of this machine.
      APP_ENV: 'dev',
      // The dollars in everybody's test wallet, on the beta's own chain. Each person gets a pool of their own there, whose borrower is a program of ours,
      // and the chain gives the coins for the fees. So no key is kept.
      SAVINGS_PRACTICE: 'on',
      SAVINGS_RPC_URL: here(chain.gate),
      SAVINGS_TOKEN: '0x000000000000000000000000000000000000d011',
      SAVINGS_COIN: 'USDC',
      SAVINGS_MONEY_URL: here(4062),
      IDENTITY_URL: here(stack.identity),
      PROTOCOL_URL: here(stack.protocol),
    },
    // Without it nobody could say whether a dollar is promised already, so it doesn't start.
    asks: { SAVINGS_MONEY_URL: 'money' },
    needs: ['money'],
    shares: { INTERNAL_SERVICE_SECRET: 'moneyRooms' },
  },
  {
    // The same service as `payouts` above, inside the app: an account opens a desk, the wallet the app gave it pays, and the dollars are those of everybody's
    // wallet. What was opened at the address of its own stays there, with the wallet it was opened with.
    name: 'firm-payouts',
    is: 'A firm pays its people',
    edge: 'PAYOUTS_URL',
    port: 4068,
    service: 'svc-payout-desk',
    schema: 'payout_desk',
    database: 'payout_desk_in_app',
    connections: 4,
    heapMb: 384,
    reaches: [],
    settings: {
      // As people-pay: the only one that may stand on a chain of this machine.
      APP_ENV: 'dev',
      // The dollars in everybody's test wallet, on the beta's own chain, which also gives the coins for the fees. Our contract is put there by the service.
      PAYOUT_DESK_IN_APP: 'on',
      PAYOUT_DESK_RPC_URL: here(chain.gate),
      PAYOUT_DESK_TOKEN: '0x000000000000000000000000000000000000d011',
      PAYOUT_DESK_POLL_MS: '1000',
      PAYOUT_DESK_PAID_AFTER_SECONDS: '10',
      // That chain calls a block final after two or three minutes. With the ten of the real network the service would wait for its first one for ever.
      PAYOUT_DESK_TEST_FINAL_SECONDS: '30',
      // TEST values, the same as at the address of its own.
      PAYOUT_DESK_MAX_PEOPLE: '400',
      PAYOUT_DESK_MAX_USDC_PER_PERSON: '10000',
      PAYOUT_DESK_MAX_USDC_PER_PAYOUT: '250000',
      PAYOUT_DESK_TWO_APPROVERS_FROM: '1000',
      PAYOUT_DESK_NEW_DESKS_PER_DAY: '1',
      PAYOUT_DESK_SIGN_IN_REQUESTS_PER_HOUR: '30',
      PAYOUT_DESK_RELAY_MAX_GAS: '15000000',
      PAYOUT_DESK_RELAY_MAX_ETH_PER_DAY: '10',
      PAYOUT_DESK_RELAY_MAX_ETH_PER_FIRM_PER_DAY: '1',
      PAYOUT_DESK_MONEY_URL: here(4062),
      IDENTITY_URL: here(stack.identity),
      // Whether payments are stopped for everybody.
      LEDGER_URL: here(stack.ledger),
      PROTOCOL_URL: here(stack.protocol),
    },
    // Without it nobody could say whether a dollar is promised already, so it doesn't start.
    asks: { PAYOUT_DESK_MONEY_URL: 'money' },
    needs: ['money'],
    shares: { INTERNAL_SERVICE_SECRET: 'moneyRooms' },
  },
  {
    name: 'get-paid',
    is: 'Get paid',
    // On the beta with test money, and only beside `money` (project-state decision PR #6078).
    edge: 'GET_PAID_URL',
    port: 4064,
    service: 'svc-get-paid',
    schema: 'get_paid',
    connections: 4,
    heapMb: 384,
    reaches: [],
    settings: {
      GET_PAID_PRACTICE: 'on',
      // Whoever pays a link once without an account sends it from their own wallet.
      GET_PAID_SENDS: 'buyer',
      GET_PAID_COIN: 'USDC',
      GET_PAID_MONEY_URL: here(4062),
      GET_PAID_PERSONAL_PAY_URL: here(4038),
      // What a leader made with the wallet they trade with, for whoever looks at their page.
      GET_PAID_RECORD_URL: here(6230),
      IDENTITY_URL: here(stack.identity),
      // Whether payments are stopped for everybody.
      LEDGER_URL: here(stack.ledger),
      PROTOCOL_URL: here(stack.protocol),
      // Where svc-notify hears that a seller's money is to go to another wallet. Without it none counts after its day.
      NATS_URL: `nats://127.0.0.1:${stack.nats}`,
      NATS_STREAM_PREFIX: 'LOCAL_TEST',
    },
    // Whether a dollar is promised already by another part of the app. Without it the service doesn't start.
    asks: { GET_PAID_MONEY_URL: 'money', GET_PAID_RECORD_URL: 'record', GET_PAID_PERSONAL_PAY_URL: 'people-pay' },
    needs: ['money'],
    // svc-identity says for this word whether somebody has frozen everything of theirs.
    shares: { INTERNAL_SERVICE_SECRET: 'moneyRooms' },
    // The chat with the doorman in it, and the made-up people who buy.
    practice: {
      setting: 'GET_PAID_PRACTICE',
      port: 6264,
      run: ['--import', 'tsx', 'test/practice-town/server.ts'],
      told: ({ port, keep }) => ({ TOWN_PORT: String(port), TOWN_SERVICE: here(4064), TOWN_KEEP: keep }),
      settings: {
        // packages/config lets only this one stand on a chain of this machine. It opens nothing here: a room is told what is in this list alone.
        APP_ENV: 'dev',
        // The same dollars as between people, on the beta's own chain, which also gives the coins for the fees. So no key is kept.
        GET_PAID_RPC_URL: here(chain.gate),
        GET_PAID_TOKEN: '0x000000000000000000000000000000000000d011',
        // What somebody takes out of trading comes from there, and is no buyer's.
        GET_PAID_TRADING_PAYS_FROM: TEST_VENUE_DEPOSIT_ADDRESS,
        GET_PAID_TOWN_URL: here(6264),
        GET_PAID_TELEGRAM_API: `${here(6264)}/telegram`,
        GET_PAID_TELEGRAM_LINK: `${here(6264)}/telegram`,
        GET_PAID_DISCORD_API: `${here(6264)}/discord/api`,
        GET_PAID_DISCORD_LINK: `${here(6264)}/discord`,
        GET_PAID_DISCORD_BACK: here(6264),
      },
    },
  },
  {
    name: 'onchain',
    is: 'On-chain orders',
    // On the beta with test money since its repairs were checked (project-state decision PRs #5925 and #6078).
    edge: 'ONCHAIN_DESK_URL',
    port: 4039,
    service: 'svc-onchain-desk',
    schema: 'onchain_desk',
    connections: 3,
    heapMb: 384,
    reaches: [],
    // Its practice network has the number of Ethereum's own test network, because the contracts there are the same.
    walletNodes: { 11155111: here(6262) },
    settings: {
      ONCHAIN_DESK_PRACTICE: 'on',
      // Our fee on every trade. The app's is 0.025%, and CoW takes whole hundredths of a percent, so 0.02% and never more.
      ONCHAIN_DESK_FEE_BPS: '2',
      ONCHAIN_DESK_FEE_RECIPIENT: testValue('trade', 'TRADE_USER_VENUE_BUILDER_ADDRESS'),
      // An order 5% below Chainlink's price is refused.
      ONCHAIN_DESK_MAX_OFF_MARKET_BPS: '500',
      // Blank: on the public test network it isn't read from anywhere yet.
      ONCHAIN_DESK_START_BLOCK: '',
      // Whether somebody froze their account, asked right before anything of theirs goes out.
      IDENTITY_URL: here(stack.identity),
    },
    shares: { INTERNAL_SERVICE_SECRET: 'moneyRooms' },
    // Anvil with the real code of CoW, WETH and Circle's USDC, and beside it an order book and a solver that pay what the live book of the
    // practice exchange gives.
    practice: {
      setting: 'ONCHAIN_DESK_PRACTICE',
      port: 6262,
      beside: [6263],
      run: ['--import', 'tsx', 'test/practice-chain/server.ts'],
      told: ({ port, keep, anvil }) => ({
        PRACTICE_PORT: String(port),
        PRACTICE_BOOK_PORT: '6263',
        PRACTICE_KEEP: keep,
        PRACTICE_PRICES_URL: here(stack['test-venue']),
        PRACTICE_ANVIL_IMAGE: anvil,
      }),
      settings: {
        // packages/config lets only this one stand on a chain of this machine. It opens nothing here: a room is told what is in this list alone.
        APP_ENV: 'dev',
        ONCHAIN_DESK_RPC_URL: here(6262),
        ONCHAIN_DESK_ORDER_BOOK_URL: here(6263),
        ONCHAIN_DESK_START_BLOCK: '0',
        ONCHAIN_DESK_POLL_MS: '1000',
      },
    },
  },
  {
    name: 'follow',
    is: 'Following a trader',
    edge: 'FOLLOW_URL',
    port: 4061,
    service: 'svc-follow',
    schema: 'follow',
    connections: 3,
    heapMb: 384,
    reaches: [],
    settings: {
      // The practice exchange of the beta (`test-venue` of its stack), which holds the one line to the real one and reads for this room.
      FOLLOW_SOURCE_URL: here(stack['test-venue']),
      FOLLOW_APP_FEE_BPS: appFeeBps,
      // The traders that were drawn by lot are read while nobody else waits.
      FOLLOW_READS_DRAWN: 'on',
      // Where svc-notify hears that somebody's answer is ready (`tooling/scripts/local-test-stack.mjs`).
      NATS_URL: `nats://127.0.0.1:${stack.nats}`,
      NATS_STREAM_PREFIX: 'LOCAL_TEST',
    },
  },
];

const REPO = fileURLToPath(new URL('../..', import.meta.url));
/** Those whose service is in the repository. */
export const roomsIn = (repo = REPO) => EVERY_ROOM.filter(({ service }) => fs.existsSync(`${repo}/services/${service}/package.json`));

export const ROOMS = Object.freeze(roomsIn());

/** It reads the TEST chain of the beta's own stack. A practice network of its own goes on by itself, whatever becomes of that chain. */
export const readsOurChain = ({ settings, practice }) => Object.values({ ...settings, ...practice?.settings }).includes(here(chain.gate));

/** Those the beta itself runs. What one of them would ask of a room that waits is blank. */
export const onBeta = (rooms = ROOMS) => {
  const opens = (room) => !room.waitsOnBeta && (room.needs ?? []).every((name) => rooms.some((one) => one.name === name && opens(one)));
  const running = rooms.filter(opens);
  const runs = (name) => running.some((room) => room.name === name);
  return running.map((room) => {
    const blank = Object.entries(room.asks ?? {}).flatMap(([name, other]) => (runs(other) ? [] : [[name, '']]));
    const heard = Object.entries(room.hears ?? {}).map(([name, words]) => [
      name,
      (room.settings[name] ?? '')
        .split(',')
        .filter((word) => runs(words[word]))
        .join(','),
    ]);
    const more = [...blank, ...heard];
    return more.length === 0 ? room : { ...room, settings: { ...room.settings, ...Object.fromEntries(more) } };
  });
};

/** By what the stack was started with (`LOCAL_STACK_ROOMS`): `on` is the beta, `all` a machine for a walk, and an ordinary stack runs none. */
const beside = (rooms, which) => (which === 'all' ? rooms : which === 'on' ? onBeta(rooms) : []);

/** Where svc-edge finds each of them. One whose service isn't here yet has an address too: the door says that it isn't available. */
export const edgeRooms = (which = process.env.LOCAL_STACK_ROOMS, rooms = EVERY_ROOM) =>
  Object.fromEntries(beside(rooms, which).flatMap(({ edge, port }) => (edge ? [[edge, `http://127.0.0.1:${port}`]] : [])));

/** The box's own lines for a room (`~/.intafaced/beta/rooms/<name>.env`), which win over this list. Blank where there are none, as on a walk's machine. */
const saidOnBox = ({ name }) => {
  try {
    return fs.readFileSync(path.join(os.homedir(), '.intafaced', 'beta', 'rooms', `${name}.env`), 'utf8');
  } catch {
    return '';
  }
};

/** Whether a room plays its own network, read as `settingsOf` in beta-rooms.mjs reads it. A line that is wrong stops that room, never the app. */
const plays = ({ practice, settings }, text) => {
  if (practice === undefined) return false;
  const lines = [...text.matchAll(/^\s*([A-Z][A-Z0-9_]*)=(.*)$/gm)].filter(([, name]) => name === practice.setting);
  return (lines.at(-1)?.[2].trim() ?? settings[practice.setting]) === 'on';
};

/**
 * The nodes that the app's TEST wallet knows, with those of the rooms that run on a practice network of their own. `known`: the ones it has
 * without them, as its setting says them. Where no such room runs, or it left its practice network, that is the same text again. The wallet is
 * told at its own start, so after another line on the box it has to start again as well.
 */
export const walletNodesWith = (known, which = process.env.LOCAL_STACK_ROOMS, rooms = ROOMS, said = saidOnBox) => {
  const playing = beside(rooms, which).filter((room) => room.walletNodes && plays(room, said(room)));
  const more = Object.assign({}, ...playing.map(({ walletNodes }) => walletNodes));
  return Object.keys(more).length === 0 ? known : JSON.stringify({ ...more, ...JSON.parse(known || '{}') });
};

/**
 * Rooms that are no process of their own: a service of the app's stack carries them, on the beta's own chain or practice exchange. `switch` is the setting that opens one,
 * and `waitsOnBeta` keeps it back exactly as it does above. No key, no port and no tables belong to them.
 */
export const PARTS = Object.freeze([
  {
    name: 'protected-money',
    is: 'Protected money',
    service: 'svc-protocol',
    // The contract is put on that chain by `ensureAccountKeeper` in services/svc-protocol/scripts/seed-test-chain.ts, with waits of one to three
    // minutes, so that a whole bad day fits into ten. The page says that they are shorter than for real.
    switch: 'LOCAL_STACK_PROTECTED_ACCOUNT',
    // On the beta with test money since its repairs were checked (project-state decision PRs #5925 and #6078).
    // Only a wallet that we made with somebody begins here. Our service refuses one that they brought, and the room says that it comes later.
  },
  {
    name: 'ideas-alone',
    is: 'A tested idea that trades by itself',
    service: 'svc-trade',
    // Read by tooling/scripts/local-stack-services/trade.mjs. It trades on the practice exchange, with practice money. On the beta since its
    // repairs were checked (project-state decision PRs #5925 and #6078).
    switch: 'LOCAL_STACK_STRATEGY_RUNS',
  },
  {
    name: 'copies-alone',
    is: 'A copy of a trader that trades by itself',
    service: 'svc-trade',
    // Read there as well. It asks svc-follow what to hold, and it needs the switch above beside its own. With practice money, on the beta since its
    // repairs were checked (project-state decision PR #6078).
    switch: 'LOCAL_STACK_FOLLOW_RUNS',
  },
  // The test bank prepares Friday paydays and dated bills. Monthly orders also need the test transfer bank (project-state decision PR #6078).
  { name: 'payday', is: 'Friday payday and dated bills', service: 'svc-bank', switch: 'LOCAL_STACK_WEEKLY_PAYDAY' },
  // One press brings the payday into the person's own wallet. Switched off, it goes to Spending as before (project-state#6140).
  { name: 'payday-wallet', is: 'Payday into the own wallet', service: 'svc-bank', switch: 'LOCAL_STACK_PAYDAY_TO_WALLET' },
  // A person's dollars lie in their own wallet: the first ones come there, and Spending is gone once it is empty. Needs the payday above (project-state#6140).
  { name: 'dollars-at-home', is: 'Dollars in the own wallet', service: 'svc-bank', switch: 'LOCAL_STACK_DOLLARS_AT_HOME' },
  { name: 'monthly-bills', is: 'Monthly bills', service: 'svc-bank', switch: 'LOCAL_STACK_MONTHLY_BILLS' },
  {
    name: 'borrowing',
    is: 'Dollars borrowed on the coins you keep',
    service: 'test-venue',
    // The practice exchange lends, with practice money (tooling/scripts/local-test-venue.mjs). svc-protocol is told the same, so that a loan can be
    // paid back out of a frozen account. On the beta since its repairs were checked (project-state decision PR #6078).
    switch: 'PRACTICE_VENUE_LENDS',
  },
]);

/** What the stack is told about them: `on` is the beta, `all` a machine for a walk. */
export const partSettings = (which, parts = PARTS) => Object.fromEntries(beside(parts, which).map((part) => [part.switch, 'on']));

/**
 * What svc-edge reads to say which pages people can open now (`services/svc-edge/src/rooms-door.ts`). Beside the beta each stands under its own
 * name, and beside an app at another address, as on a walk's machine, under the same word there. An app without a public address offers none.
 */
export const pagesBeside = (publicOrigin, which = process.env.LOCAL_STACK_ROOMS, rooms = ROOMS) => {
  // Only the loopback URLs are upstreams. The browser links are siblings of the app, named by the room.
  const pages = beside(publicOrigin ? rooms : [], which)
    .filter(({ host }) => host)
    .map(({ name, host, port }) => {
      if (host.split('.')[0] !== name) throw new Error(`The page for ${name} must use its own name`);
      return `${name}=${here(port)}`;
    });
  return pages.length ? [publicOrigin, ...pages].join(',') : '';
};
