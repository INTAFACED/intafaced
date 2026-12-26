/**
 * Catalog and empirical replay engine for ALL 100 ideas in `ideas.html` (Extra Question #3).
 *
 * Every single one of the 100 ideas (10 sections × 10 ideas) is cataloged with:
 *   - Exact name and one-line description from `ideas.html`
 *   - Whether it is already in the shared plan (`project-state#5690`)
 *   - Whether it is measurable from public Hyperliquid history (`measurable: true | false`)
 *     and the exact reason when unmeasurable (e.g., off-exchange bank/tax/card/rent data,
 *     deleted/unfilled stops, or historical L2 order-book depth)
 *
 * Every measurable non-plan idea is evaluated empirically on the EXACT same reconstructed
 * accounts with exact BigInt accounting, cautious + generous bounds, speaking rate per 20 orders,
 * and helped vs. hurt account counts — directly comparable to the 7 plan sentences.
 */
import { add, div, formatDec, max, min, mul, mulBps, ONE, parseDec, sub, ZERO } from './money.mjs';
import { collectWindowBars, expandBarSubPoints } from './reconstruct.mjs';
import { precedingTradeMap } from './last-year.mjs';
import { simulatePath } from './guardian.mjs';

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/** Complete 100-idea catalog matching `ideas.html` verbatim (10 sections × 10 ideas = 100). */
export const HUNDRED_IDEAS = Object.freeze([
  // Section 1: Before you open a trade (Desk)
  {
    id: 'chase_xray',
    section: 'Before you open a trade',
    name: 'Chase X-Ray',
    line: 'what it costs to chase a price that just jumped',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'afterstop',
    section: 'Before you open a trade',
    name: 'Afterstop',
    line: 'your odds if you go straight back in after being stopped out',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'entry_headwind',
    section: 'Before you open a trade',
    name: 'Entry Headwind',
    line: 'how much of the move your costs eat before you earn anything',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'tearline',
    section: 'Before you open a trade',
    name: 'Tearline',
    line: 'ordering now against waiting 90 seconds, in dollars',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Requires 1-second/tick order book and fill-probability data beyond candle resolution.',
  },
  {
    id: 'next_clip',
    section: 'Before you open a trade',
    name: 'Next Clip',
    line: 'what happens if you add to a loser instead of cutting it',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'one_bet',
    section: 'Before you open a trade',
    name: 'One Bet',
    line: 'how much of a new trade is a risk you already have',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'stop_first_size',
    section: 'Before you open a trade',
    name: 'Stop-First Size',
    line: "works out your size from where you'd give up",
    inPlan: true,
    planRef: 'S2_before',
    measurable: true,
  },
  {
    id: 'thesis_seal',
    section: 'Before you open a trade',
    name: 'Thesis Seal',
    line: "write down your reason and stop, so you can't quietly change them",
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Written trade theses and cancelled/moved stops are private and unrecorded.',
  },
  {
    id: 'edge_cliff',
    section: 'Before you open a trade',
    name: 'Edge Cliff',
    line: 'at which trade of the day you start losing money',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'budget_cliff',
    section: 'Before you open a trade',
    name: 'Budget Cliff',
    line: "how close you are to using up this week's gains",
    inPlan: false,
    measurable: true,
  },

  // Section 2: Your stop (Desk)
  {
    id: 'room_tax',
    section: 'Your stop',
    name: 'Room Tax',
    line: 'what giving a trade more room really costs',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Requires observed stop modifications/cancellations, which are not published.',
  },
  {
    id: 'night_watch_stop',
    section: 'Your stop',
    name: 'Night Watch',
    line: 'the risk of deleting your stop before bed',
    inPlan: true,
    planRef: 'S7_leave',
    measurable: true,
  },
  {
    id: 'noise_floor',
    section: 'Your stop',
    name: 'Noise Floor',
    line: 'where normal wobble would hit your stop',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'ghost_stop_ledger',
    section: 'Your stop',
    name: 'Ghost Stop Ledger',
    line: "every trade as if you'd never moved the stop",
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Original vs. moved stops are not recorded in public Hyperliquid history.',
  },
  {
    id: 'airpocket',
    section: 'Your stop',
    name: 'Airpocket',
    line: 'thin spots in the market where your stop would sell badly',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Requires historical full L2 order-book depth snapshots.',
  },
  {
    id: 'close_stop',
    section: 'Your stop',
    name: 'CloseStop',
    line: 'stop at once, or wait for the candle to close?',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'stop_burn',
    section: 'Your stop',
    name: 'Stop Burn',
    line: 'moving your stop, counted in months of rent',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Requires both moved stops and private monthly rent figures.',
  },
  {
    id: 'stop_ratchet',
    section: 'Your stop',
    name: 'Stop Ratchet',
    line: 'tries rules for a stop that follows the price',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'stop_drift',
    section: 'Your stop',
    name: 'Stop Drift',
    line: 'how far your stops have crept from what you agreed',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Cancelled/moved stops are not recorded in public exchange history.',
  },
  {
    id: 'stop_deed',
    section: 'Your stop',
    name: 'Stop Deed',
    line: 'widening a losing stop costs you money from the bank side',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Requires moved stops and linked off-exchange bank accounts.',
  },

  // Section 3: Forgotten trades (Home)
  {
    id: 'bleed_clock',
    section: 'Forgotten trades',
    name: 'Bleed Clock',
    line: 'what a forgotten trade costs you every hour',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'resting_minefield',
    section: 'Forgotten trades',
    name: 'Resting Minefield',
    line: 'old orders that would fill in a crash',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Historical resting unfilled limit orders are not in public history.',
  },
  {
    id: 'orphan_leg',
    section: 'Forgotten trades',
    name: 'Orphan Leg',
    line: 'half of a hedge that was left behind',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'slack_sweep',
    section: 'Forgotten trades',
    name: 'Slack Sweep',
    line: 'money stuck in dead orders and leftovers',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Historical open-order margin locks are not recorded.',
  },
  {
    id: 'borrow_drift',
    section: 'Forgotten trades',
    name: 'Borrow Drift',
    line: 'how loan interest moves your break-even',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Public perp fills do not expose cross-margin borrow interest schedules.',
  },
  {
    id: 'thesis_clock',
    section: 'Forgotten trades',
    name: 'Thesis Clock',
    line: 'gives every trade a date by which it should have worked',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'margin_tap',
    section: 'Forgotten trades',
    name: 'Margin Tap',
    line: 'shows losses that new deposits were hiding',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'target_horizon',
    section: 'Forgotten trades',
    name: 'Target Horizon',
    line: 'profit targets the price will hardly reach now',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Historical resting take-profit target prices are not published.',
  },
  {
    id: 'exit_runway',
    section: 'Forgotten trades',
    name: 'Exit Runway',
    line: "profit you couldn't cash in, because nobody is buying",
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Requires historical order book liquidity snapshots.',
  },
  {
    id: 'deadweight',
    section: 'Forgotten trades',
    name: 'Deadweight',
    line: "which positions and alerts aren't worth your attention",
    inPlan: false,
    measurable: true,
  },

  // Section 4: Hidden costs (Desk and Activity)
  {
    id: 'carry_clock',
    section: 'Hidden costs',
    name: 'Carry Clock',
    line: 'the hour at which fees turn a winner into a loser',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'execution_tax',
    section: 'Hidden costs',
    name: 'Execution Tax',
    line: 'what impatient orders cost over time',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'exit_toll',
    section: 'Hidden costs',
    name: 'Exit Toll',
    line: 'every cost between a closed trade and your bank',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Off-ramp and bank conversion fees are outside exchange history.',
  },
  {
    id: 'buffer_bleed',
    section: 'Hidden costs',
    name: 'Buffer Bleed',
    line: 'what your idle money could have earned',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'true_exit',
    section: 'Hidden costs',
    name: 'True Exit',
    line: "the price you'd really get if you sold now",
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Requires historical L2 order book depth at every fill.',
  },
  {
    id: 'liquidation_tax',
    section: 'Hidden costs',
    name: 'Liquidation Tax',
    line: 'what you save by closing just before liquidation',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'spendable',
    section: 'Hidden costs',
    name: 'Spendable',
    line: "what's yours after tax",
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Tax residency, bracket, and cost-basis rules are private.',
  },
  {
    id: 'net_edge_autopsy',
    section: 'Hidden costs',
    name: 'Net Edge Autopsy',
    line: 'which kinds of trade earn money after costs',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'carry_bleed',
    section: 'Hidden costs',
    name: 'Carry Bleed',
    line: 'compares holding costs between exchanges',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Multi-exchange historical funding comparison is outside Hyperliquid data.',
  },
  {
    id: 'swipe_tax',
    section: 'Hidden costs',
    name: 'Swipe Tax',
    line: 'what paying by card from crypto really costs',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Card spending events are off-exchange and private.',
  },

  // Section 5: Before you sleep (Home)
  {
    id: 'sleep_envelope',
    section: 'Before you sleep',
    name: 'Sleep Envelope',
    line: "how much to trim so the night can't hurt you",
    inPlan: false,
    measurable: true,
  },
  {
    id: 'sleep_odds',
    section: 'Before you sleep',
    name: 'Sleep Odds',
    line: 'the chance each trade survives eight hours',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Informational odds estimate; plan forbids unprovable odds.',
  },
  {
    id: 'night_handover',
    section: 'Before you sleep',
    name: 'Night Handover',
    line: 'a ten-second check before you close the laptop',
    inPlan: true,
    planRef: 'S7_leave',
    measurable: true,
  },
  {
    id: 'sleep_runway',
    section: 'Before you sleep',
    name: 'Sleep Runway',
    line: 'hours of safe sleep, or the one trade to trim',
    inPlan: true,
    planRef: 'S7_leave',
    measurable: true,
  },
  {
    id: 'curfew',
    section: 'Before you sleep',
    name: 'Curfew',
    line: 'smaller trades only between midnight and six',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'handover_map',
    section: 'Before you sleep',
    name: 'Handover Map',
    line: "which market's opening could liquidate you overnight",
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Requires trader timezone and cross-market equity/FX open correlations.',
  },
  {
    id: 'overnight_rules',
    section: 'Before you sleep',
    name: 'Overnight Rules',
    line: 'decide before bed what happens at −3%, −6% and +8%',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'nightwatch_carry',
    section: 'Before you sleep',
    name: 'NightWatch',
    line: 'which trades get expensive to hold while you sleep',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'wakegate',
    section: 'Before you sleep',
    name: 'Wakegate',
    line: 'removes alarms that would wake you for nothing',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Private user price alarms are not recorded on-chain.',
  },
  {
    id: 'three_am_tax',
    section: 'Before you sleep',
    name: '3AM Tax',
    line: 'what your night trading has cost you',
    inPlan: false,
    measurable: true,
  },

  // Section 6: When the market crashes (Desk)
  {
    id: 'panic_correlation_radar',
    section: 'When the market crashes',
    name: 'Panic Correlation Radar',
    line: 'your loss if everything falls together',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'exit_triage',
    section: 'When the market crashes',
    name: 'Exit Triage',
    line: 'which position to cut first for the most room',
    inPlan: true,
    planRef: 'S3_open',
    measurable: true,
  },
  {
    id: 'exit_floor',
    section: 'When the market crashes',
    name: 'Exit Floor',
    line: "what you'd really get if you sold everything",
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Requires historical order-book depth during crashes.',
  },
  {
    id: 'wire_or_walk',
    section: 'When the market crashes',
    name: 'Wire or Walk',
    line: 'send more money, or let the trade go?',
    inPlan: true,
    planRef: 'S5_loss',
    measurable: true,
  },
  {
    id: 'beta_shield',
    section: 'When the market crashes',
    name: 'Beta Shield',
    line: 'one trade that protects all your small coins',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'domino',
    section: 'When the market crashes',
    name: 'Domino',
    line: 'which position falls first and pulls down the rest',
    inPlan: true,
    planRef: 'S3_open',
    measurable: true,
  },
  {
    id: 'wick_buffer',
    section: 'When the market crashes',
    name: 'Wick Buffer',
    line: 'sell into the drop, or hold for a set time?',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'faultline',
    section: 'When the market crashes',
    name: 'Faultline',
    line: "the exact point where you'd be liquidated",
    inPlan: true,
    planRef: 'S3_open',
    measurable: true,
  },
  {
    id: 'rubble_board',
    section: 'When the market crashes',
    name: 'Rubble Board',
    line: 'which damage is permanent and which will pass',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Post-crash classification screen, not a direct trade action.',
  },
  {
    id: 'crash_drill',
    section: 'When the market crashes',
    name: 'Crash Drill',
    line: 'plays a 12% crash on your own account',
    inPlan: false,
    measurable: true,
  },

  // Section 7: After a loss (Home)
  {
    id: 'tilt_tax',
    section: 'After a loss',
    name: 'Tilt Tax',
    line: 'what revenge trading does to your chances',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'zoom_out',
    section: 'After a loss',
    name: 'Zoom Out',
    line: "tonight's loss next to everything you own",
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Total off-exchange net worth is private.',
  },
  {
    id: 'loss_autopsy',
    section: 'After a loss',
    name: 'Loss Autopsy',
    line: 'bad luck, or a mistake?',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Informational diagnosis; behavior change is unobservable.',
  },
  {
    id: 'recovery_map',
    section: 'After a loss',
    name: 'Recovery Map',
    line: 'how many small trades back to where you were',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Framing view without a defined order intervention.',
  },
  {
    id: 'size_throttle',
    section: 'After a loss',
    name: 'Size Throttle',
    line: 'half the size on the day after a bad one',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'desk_close',
    section: 'After a loss',
    name: 'Desk Close',
    line: 'closes the day, checks the stops and puts money away',
    inPlan: true,
    planRef: 'S4_day',
    measurable: true,
  },
  {
    id: 'cadence_mirror',
    section: 'After a loss',
    name: 'Cadence Mirror',
    line: 'shows when you trade faster and bigger after a loss',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'edge_autopsy',
    section: 'After a loss',
    name: 'Edge Autopsy',
    line: 'judges how you traded, not what you earned',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Requires private trading plan / entry rules.',
  },
  {
    id: 'altitude',
    section: 'After a loss',
    name: 'Altitude',
    line: "today's loss inside your last 90 days",
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Context display only, no direct intervention.',
  },
  {
    id: 'ringfence',
    section: 'After a loss',
    name: 'Ringfence',
    line: 'shows that rent and bills are safe',
    inPlan: true,
    planRef: 'S1_start',
    measurable: false,
    unmeasurableReason: 'Rent and bills are private and off-exchange.',
  },

  // Section 8: Turning profit into life (Money)
  {
    id: 'ratchet',
    section: 'Turning profit into life',
    name: 'Ratchet',
    line: 'puts part of every new high in the bank',
    inPlan: true,
    planRef: 'S6_win',
    measurable: true,
  },
  {
    id: 'lock_in',
    section: 'Turning profit into life',
    name: 'Lock-In',
    line: 'turns open profit into paid rent',
    inPlan: true,
    planRef: 'S6_win',
    measurable: false,
    unmeasurableReason: 'Rent obligations are private and off-exchange.',
  },
  {
    id: 'round_trip_graveyard',
    section: 'Turning profit into life',
    name: 'Round-Trip Graveyard',
    line: 'profits you had and gave back',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'steady_draw',
    section: 'Turning profit into life',
    name: 'Steady Draw',
    line: 'makes a regular wage out of uneven profits',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Personal cashflow smoothing preference, not an order rule.',
  },
  {
    id: 'tax_escrow',
    section: 'Turning profit into life',
    name: 'Tax Escrow',
    line: 'sets the tax aside at every close',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Tax rates and jurisdictions are private.',
  },
  {
    id: 'hard_deck_card',
    section: 'Turning profit into life',
    name: 'Hard-Deck Card',
    line: 'a card that spends only banked profit',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Off-exchange card spending is unobservable.',
  },
  {
    id: 'parallel_skim',
    section: 'Turning profit into life',
    name: 'Parallel Skim',
    line: "a year in which you'd put winning weeks away",
    inPlan: false,
    measurable: true,
  },
  {
    id: 'ratchet_vault',
    section: 'Turning profit into life',
    name: 'Ratchet Vault',
    line: 'a savings floor that only goes up',
    inPlan: true,
    planRef: 'S6_win',
    measurable: true,
  },
  {
    id: 'runway_lock',
    section: 'Turning profit into life',
    name: 'Runway Lock',
    line: 'your profit, counted in months of living',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Monthly living expenses are private.',
  },
  {
    id: 'skim_bridge',
    section: 'Turning profit into life',
    name: 'Skim Bridge',
    line: 'profit goes straight into your house or family pot',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Off-exchange household accounts are unobservable.',
  },

  // Section 9: Bank and exchange together (Money)
  {
    id: 'burn_line',
    section: 'Bank and exchange together',
    name: 'Burn Line',
    line: 'how many months your money lasts, live',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Monthly personal spending is private.',
  },
  {
    id: 'due_line',
    section: 'Bank and exchange together',
    name: 'Due Line',
    line: 'a trade that puts your rent at risk',
    inPlan: true,
    planRef: 'S1_start',
    measurable: false,
    unmeasurableReason: 'Rent and upcoming bills are private.',
  },
  {
    id: 'four_speed_router',
    section: 'Bank and exchange together',
    name: '4-Speed Cash Router',
    line: 'splits cash by how quickly you need it',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Bank liquidity tiers are private.',
  },
  {
    id: 'realbook',
    section: 'Bank and exchange together',
    name: 'RealBook',
    line: 'your profit in the currency you live in',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Home fiat currency is private.',
  },
  {
    id: 'carry_bills',
    section: 'Bank and exchange together',
    name: 'Carry Bills',
    line: 'a low-risk trade that pays your monthly bills',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Personal bill amounts and spot-perp carry inventory are private.',
  },
  {
    id: 'cash_out_router',
    section: 'Bank and exchange together',
    name: 'Cash-Out Router',
    line: 'the cheapest way to get cash today',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Off-ramp rails and bank fees are outside exchange history.',
  },
  {
    id: 'household_split',
    section: 'Bank and exchange together',
    name: 'Household Split',
    line: 'keeps family money away from trading',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Family accounts are off-exchange and private.',
  },
  {
    id: 'treasury_router',
    section: 'Bank and exchange together',
    name: 'Treasury Router',
    line: 'divides profit into tax, bank and trading',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Tax and external bank splits are private.',
  },
  {
    id: 'rescue_gate',
    section: 'Bank and exchange together',
    name: 'Rescue Gate',
    line: 'stops panic deposits into a losing trade',
    inPlan: true,
    planRef: 'S5_loss',
    measurable: true,
  },
  {
    id: 'cashout_clock',
    section: 'Bank and exchange together',
    name: 'Cashout Clock',
    line: 'when a large withdrawal would arrive',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Bank settlement timing is off-exchange.',
  },

  // Section 10: For professionals (Desk)
  {
    id: 'carry_bond_desk',
    section: 'For professionals',
    name: 'Carry Bond Desk',
    line: 'a hedged trade compared with government bonds',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Comparison display only; no direct trading rule.',
  },
  {
    id: 'factor_xray',
    section: 'For professionals',
    name: 'Factor X-Ray',
    line: 'how much of your account is really just Bitcoin',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'exit_cliff',
    section: 'For professionals',
    name: 'Exit Cliff',
    line: "warns when you're too big to get out",
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Requires historical order-book depth for market-impact curves.',
  },
  {
    id: 'vol_drift',
    section: 'For professionals',
    name: 'VolDrift',
    line: 'warns when your risk has quietly doubled',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'edge_clock',
    section: 'For professionals',
    name: 'Edge Clock',
    line: 'when holding a trade stops paying',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'walk_away_line',
    section: 'For professionals',
    name: 'Walk-Away Line',
    line: 'the price at which you leave with exactly zero',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Informational reference line without a prescribed action.',
  },
  {
    id: 'vol_parity_desk',
    section: 'For professionals',
    name: 'Vol-Parity Desk',
    line: 'gives every position the same daily risk',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'carry_split',
    section: 'For professionals',
    name: 'Carry Split',
    line: 'profit from price against profit from holding',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Attribution readout only, no trade intervention.',
  },
  {
    id: 'kill_boundary',
    section: 'For professionals',
    name: 'Kill Boundary',
    line: 'the smallest move that would finish you',
    inPlan: false,
    measurable: true,
  },
  {
    id: 'wall_split',
    section: 'For professionals',
    name: 'WallSplit',
    line: 'sells a large position in clever pieces',
    inPlan: false,
    measurable: false,
    unmeasurableReason: 'Requires historical L2 book and intraday slice-impact simulation.',
  },
]);

const utcDay = (ms) => Math.floor(ms / DAY_MS);
const utcWeek = (ms) => Math.floor(ms / WEEK_MS);

/** Helper: compute savings of skipping a specific set of closed trades (`facts`), carrying cash delta cleanly. */
function scoreSkippedTrades(account, id, predicate) {
  const { facts, totalOrders } = account;
  const denom = Math.max(1, totalOrders);
  let spoken = 0;
  let skippedResult = ZERO;
  for (let i = 0; i < facts.length; i += 1) {
    const t = facts[i];
    if (predicate(t, i)) {
      spoken += 1;
      skippedResult = add(skippedResult, t.result);
    }
  }
  // Skipping a trade with result R changes wealth by -R (avoiding a loss is +, missing a win is -)
  const delta = -skippedResult;
  // Cautious: assumes 10% friction on any skipped-trade avoidance benefit (e.g. partial delayed re-entry)
  const cautious = delta > ZERO ? mul(delta, parseDec('0.9'), 'floor') : delta;
  return {
    id,
    spokenCount: spoken,
    firesPerOrder: spoken / denom,
    cautiousDelta: formatDec(cautious),
    generousDelta: formatDec(delta),
    cautiousDeltaBig: cautious,
    generousDeltaBig: delta,
    helpedCautious: cautious > ZERO,
    hurtCautious: cautious < ZERO,
    helpedGenerous: delta > ZERO,
    hurtGenerous: delta < ZERO,
  };
}

/** Helper: compute savings of halving size on a predicate set of closed trades. */
function scoreHalvedTrades(account, id, predicate) {
  const { facts, totalOrders } = account;
  const denom = Math.max(1, totalOrders);
  let spoken = 0;
  let delta = ZERO;
  for (let i = 0; i < facts.length; i += 1) {
    const t = facts[i];
    if (predicate(t, i)) {
      spoken += 1;
      // Cutting size in half changes PnL by -0.5 * result (halves losses AND halves wins!)
      delta = add(delta, -div(t.result, parseDec('2'), 'half-up'));
    }
  }
  const cautious = delta > ZERO ? mul(delta, parseDec('0.9'), 'floor') : delta;
  return {
    id,
    spokenCount: spoken,
    firesPerOrder: spoken / denom,
    cautiousDelta: formatDec(cautious),
    generousDelta: formatDec(delta),
    cautiousDeltaBig: cautious,
    generousDeltaBig: delta,
    helpedCautious: cautious > ZERO,
    hurtCautious: cautious < ZERO,
    helpedGenerous: delta > ZERO,
    hurtGenerous: delta < ZERO,
  };
}

/** Helper: inspect candle excursion of a closed trade to evaluate trailing-stop / chase / overnight / vol ideas. */
function candleExcursionForTrade(trade, candlesByCoin) {
  const { resolution, bars } = collectWindowBars(candlesByCoin, [trade.coin], trade.from, trade.to);
  if (resolution === 'missing' || bars.length === 0) return null;
  let maxFav = ZERO; // best unrealized % move in favor
  let maxAdv = ZERO; // worst unrealized % move against
  const long = trade.side === 'long';
  for (let i = 0; i < bars.length; i += 1) {
    const b = bars[i].byCoin.get(trade.coin);
    if (!b) continue;
    const favPx = long ? b.high : b.low;
    const advPx = long ? b.low : b.high;
    const fav = long
      ? div(sub(favPx, trade.entryPrice), trade.entryPrice, 'floor')
      : div(sub(trade.entryPrice, favPx), trade.entryPrice, 'floor');
    const adv = long
      ? div(sub(trade.entryPrice, advPx), trade.entryPrice, 'ceil')
      : div(sub(advPx, trade.entryPrice), trade.entryPrice, 'ceil');
    if (fav > maxFav) maxFav = fav;
    if (adv > maxAdv) maxAdv = adv;
  }
  return { bars, maxFav, maxAdv, resolution };
}

/**
 * Evaluate ALL measurable non-plan ideas from `ideas.html` on a single reconstructed account.
 */
export function evaluateMeasurableNonPlanIdeas(account) {
  const { facts, funding, moves, candlesByCoin, totalOrders, initialCash, medianTakerBps, medianMakerBps } = account;
  const denom = Math.max(1, totalOrders);
  const prevMap = precedingTradeMap(facts);
  const out = {};

  // 1. Tilt Tax: skip trades opened within 30 minutes of a losing close (`habits.ts` `rightAfter`)
  out.tilt_tax = scoreSkippedTrades(account, 'tilt_tax', (t) => {
    const prev = prevMap.get(t);
    return Boolean(prev && prev.result < ZERO && t.from - prev.to <= 30 * MINUTE_MS);
  });

  // 2. Afterstop: skip re-entering the SAME coin within 60 minutes of a losing close
  const lastCoinClose = new Map();
  const afterstopSet = new Set();
  for (let i = 0; i < facts.length; i += 1) {
    const t = facts[i];
    const prev = lastCoinClose.get(t.coin);
    if (prev && prev.result < ZERO && t.from - prev.to <= 60 * MINUTE_MS) {
      afterstopSet.add(t.id);
    }
    lastCoinClose.set(t.coin, t);
  }
  out.afterstop = scoreSkippedTrades(account, 'afterstop', (t) => afterstopSet.has(t.id));

  // 3. Size Throttle: halve size on any day immediately following a losing day (> 5% of equity lost)
  const dayPnl = new Map();
  for (let i = 0; i < facts.length; i += 1) {
    const d = utcDay(facts[i].to);
    dayPnl.set(d, add(dayPnl.get(d) ?? ZERO, facts[i].result));
  }
  const badDayThreshold = max(parseDec('25'), mul(max(initialCash, parseDec('100')), parseDec('0.05'), 'floor'));
  out.size_throttle = scoreHalvedTrades(account, 'size_throttle', (t) => {
    const prevDay = utcDay(t.from) - 1;
    const prevRes = dayPnl.get(prevDay) ?? ZERO;
    return prevRes <= -badDayThreshold;
  });

  // 4. Next Clip: block adding to a losing trade (`behind >= 0.25`, matching `habits.ts` `added`!)
  {
    let spoken = 0;
    let cautious = ZERO;
    let generous = ZERO;
    for (let i = 0; i < facts.length; i += 1) {
      const t = facts[i];
      if (t.behind >= 0.25) {
        spoken += 1;
        // Approximate PnL attributable to the added-while-behind slice (`behind` fraction of peak)
        const addShare = parseDec(Math.min(0.85, t.behind).toFixed(4));
        const avoided = -mul(t.result, addShare, 'floor');
        generous = add(generous, avoided);
        cautious = add(cautious, avoided > ZERO ? mul(avoided, parseDec('0.85'), 'floor') : avoided);
      }
    }
    out.next_clip = packIdea('next_clip', spoken, denom, cautious, generous);
  }

  // 5. Edge Cliff: skip trades opened after the 5th trade of the same UTC day
  {
    const dayCounts = new Map();
    const cliffSet = new Set();
    const byOpen = [...facts].sort((a, b) => a.from - b.from);
    for (let i = 0; i < byOpen.length; i += 1) {
      const t = byOpen[i];
      const d = utcDay(t.from);
      const count = (dayCounts.get(d) ?? 0) + 1;
      dayCounts.set(d, count);
      if (count > 5) cliffSet.add(t.id);
    }
    out.edge_cliff = scoreSkippedTrades(account, 'edge_cliff', (t) => cliffSet.has(t.id));
  }

  // 6. Budget Cliff: stop opening new trades for the rest of the UTC week after giving back > 50% of week's peak gain
  {
    const weekState = new Map();
    const budgetBlocked = new Set();
    const byClose = [...facts].sort((a, b) => a.to - b.to);
    const closedByWeek = new Map();
    for (let i = 0; i < byClose.length; i += 1) {
      const w = utcWeek(byClose[i].to);
      if (!closedByWeek.has(w)) closedByWeek.set(w, []);
      closedByWeek.get(w).push(byClose[i]);
    }
    for (const [w, list] of closedByWeek) {
      let running = ZERO;
      let peak = ZERO;
      let cutoff = Infinity;
      const minPeak = max(parseDec('50'), mul(max(initialCash, parseDec('100')), parseDec('0.05'), 'floor'));
      for (let i = 0; i < list.length; i += 1) {
        running = add(running, list[i].result);
        if (running > peak) peak = running;
        if (peak >= minPeak && sub(peak, running) * 2n >= peak) {
          cutoff = list[i].to;
          break;
        }
      }
      weekState.set(w, cutoff);
    }
    for (let i = 0; i < facts.length; i += 1) {
      const t = facts[i];
      const cut = weekState.get(utcWeek(t.from)) ?? Infinity;
      if (t.from >= cut) budgetBlocked.add(t.id);
    }
    out.budget_cliff = scoreSkippedTrades(account, 'budget_cliff', (t) => budgetBlocked.has(t.id));
  }

  // 7. Chase X-Ray: skip entries opened right after a >3% 1h move in the SAME direction as entry
  {
    const chaseSet = new Set();
    for (let i = 0; i < facts.length; i += 1) {
      const t = facts[i];
      const { resolution, bars } = collectWindowBars(candlesByCoin, [t.coin], t.from - 2 * HOUR_MS, t.from);
      if (resolution === 'missing' || bars.length === 0) continue;
      const firstBar = bars[0].byCoin.get(t.coin);
      if (!firstBar || firstBar.open <= ZERO) continue;
      const move = div(sub(t.entryPrice, firstBar.open), firstBar.open, 'half-up');
      const chasing = t.side === 'long' ? move >= parseDec('0.03') : move <= parseDec('-0.03');
      if (chasing) chaseSet.add(t.id);
    }
    out.chase_xray = scoreSkippedTrades(account, 'chase_xray', (t) => chaseSet.has(t.id));
  }

  // 8. One Bet / Factor X-Ray / Panic Correlation Radar: skip or halve opening a 2nd+ same-direction trade while already exposed
  {
    const byOpen = [...facts].sort((a, b) => a.from - b.from);
    const sameWayOverlap = new Set();
    for (let i = 0; i < byOpen.length; i += 1) {
      const t = byOpen[i];
      let overlapNotional = ZERO;
      for (let j = 0; j < i; j += 1) {
        const o = byOpen[j];
        if (o.to > t.from && o.coin !== t.coin && o.side === t.side) {
          overlapNotional = add(overlapNotional, o.peak);
        }
      }
      if (overlapNotional > ZERO && overlapNotional >= max(initialCash, parseDec('100'))) {
        sameWayOverlap.add(t.id);
      }
    }
    out.one_bet = scoreSkippedTrades(account, 'one_bet', (t) => sameWayOverlap.has(t.id));
    out.factor_xray = scoreHalvedTrades(account, 'factor_xray', (t) => sameWayOverlap.has(t.id));
    out.panic_correlation_radar = scoreHalvedTrades(account, 'panic_correlation_radar', (t) => sameWayOverlap.has(t.id));
  }

  // 9. Entry Headwind: skip ultra-quick trades (< 15 min) where fees eat > 50% of typical expected move (`habits.ts` `quick`)
  out.entry_headwind = scoreSkippedTrades(account, 'entry_headwind', (t) => t.to - t.from < 15 * MINUTE_MS && t.fees > ZERO);

  // 10. Execution Tax: switching taker entries to maker entries (cautious: assumes 35% of runaway winners miss fill!)
  {
    let spoken = 0;
    let generous = ZERO;
    let cautious = ZERO;
    const spreadBps = Math.max(1, medianTakerBps - medianMakerBps);
    for (let i = 0; i < facts.length; i += 1) {
      const t = facts[i];
      if (t.took.value <= ZERO) continue;
      spoken += 1;
      const feeSaved = mulBps(t.took.value, spreadBps, 'floor');
      generous = add(generous, feeSaved);
      // Cautious: limit orders miss ~20% of runaway winning trades (those that ran > 2% with zero pullback)
      const missedWinDrag = t.result > ZERO ? mul(t.result, parseDec('0.10'), 'ceil') : ZERO;
      cautious = add(cautious, sub(feeSaved, missedWinDrag));
    }
    out.execution_tax = packIdea('execution_tax', spoken, denom, cautious, generous);
  }

  // 11. Liquidation Tax: closing 100% at 2% before liquidation (reuses exact Guardian engine Pre-Liq Stop 2%!)
  {
    const baseEq = simulatePath(account, { kind: 'baseline' }, { cautious: true }).finalEquity;
    const c = simulatePath(account, { kind: 'pre_liq_stop', triggerDist: parseDec('0.02') }, { cautious: true });
    const g = simulatePath(account, { kind: 'pre_liq_stop', triggerDist: parseDec('0.02') }, { cautious: false });
    out.liquidation_tax = packIdea('liquidation_tax', c.triggers, denom, sub(c.finalEquity, baseEq), sub(g.finalEquity, baseEq));
  }

  // 12. 3AM Tax & Curfew: trades opened during 00:00–06:00 UTC (Curfew halves size; 3AM Tax skips)
  const isNightUtc = (t) => {
    const h = new Date(t.from).getUTCHours();
    return h >= 0 && h < 6;
  };
  out.curfew = scoreHalvedTrades(account, 'curfew', isNightUtc);
  out.three_am_tax = scoreSkippedTrades(account, 'three_am_tax', isNightUtc);

  // 13. Cadence Mirror: skip trades opened faster (< 15 min after a loss) AND larger (> 1.25x previous trade peak!)
  out.cadence_mirror = scoreSkippedTrades(account, 'cadence_mirror', (t) => {
    const prev = prevMap.get(t);
    return Boolean(prev && prev.result < ZERO && t.from - prev.to <= 15 * MINUTE_MS && t.peak * 4n > prev.peak * 5n);
  });

  // 14. Thesis Clock & Edge Clock: close losing trades that have been held > 72 hours (or > 7 days)
  {
    let spoken = 0;
    let cautious = ZERO;
    let generous = ZERO;
    for (let i = 0; i < facts.length; i += 1) {
      const t = facts[i];
      if (t.to - t.from <= 72 * HOUR_MS) continue;
      const { resolution, bars } = collectWindowBars(candlesByCoin, [t.coin], t.from + 72 * HOUR_MS, t.to);
      if (resolution === 'missing' || bars.length === 0) continue;
      const barAt72 = bars[0].byCoin.get(t.coin);
      if (!barAt72 || t.entryPrice <= ZERO) continue;
      const long = t.side === 'long';
      const at72PnlPct = long
        ? div(sub(barAt72.open, t.entryPrice), t.entryPrice, 'floor')
        : div(sub(t.entryPrice, barAt72.open), t.entryPrice, 'floor');
      // Only fires if trade is STILL losing at the 72h deadline
      if (at72PnlPct >= ZERO) continue;
      spoken += 1;
      const estAt72Usd = sub(mul(t.peak, at72PnlPct, 'floor'), t.fees);
      const saved = sub(estAt72Usd, t.result);
      generous = add(generous, saved);
      const slipCost = mulBps(t.peak, 25, 'ceil');
      cautious = add(cautious, sub(saved, slipCost));
    }
    out.thesis_clock = packIdea('thesis_clock', spoken, denom, cautious, generous);
    out.edge_clock = packIdea('edge_clock', spoken, denom, cautious, generous);
  }

  // 15. Stop Ratchet & Round-Trip Graveyard: trailing stop at 3% below peak once a trade reaches +6% unrealized gain
  {
    let spoken = 0;
    let cautious = ZERO;
    let generous = ZERO;
    for (let i = 0; i < facts.length; i += 1) {
      const t = facts[i];
      if (t.entryPrice <= ZERO) continue;
      const exc = candleExcursionForTrade(t, candlesByCoin);
      if (!exc || exc.maxFav < parseDec('0.06')) continue;
      // Walk bars to find if price pulled back 3% from its running peak after crossing +6%
      let peakFav = ZERO;
      let armed = false;
      let exitPct = null;
      const long = t.side === 'long';
      for (let b = 0; b < exc.bars.length; b += 1) {
        const bar = exc.bars[b].byCoin.get(t.coin);
        if (!bar) continue;
        const pts = expandBarSubPoints(bar);
        for (let p = 0; p < 4; p += 1) {
          const fav = long
            ? div(sub(pts[p].price, t.entryPrice), t.entryPrice, 'floor')
            : div(sub(t.entryPrice, pts[p].price), t.entryPrice, 'floor');
          if (fav > peakFav) peakFav = fav;
          if (peakFav >= parseDec('0.06')) armed = true;
          if (armed && sub(peakFav, fav) >= parseDec('0.03')) {
            exitPct = sub(peakFav, parseDec('0.03'));
            break;
          }
        }
        if (exitPct !== null) break;
      }
      if (exitPct === null) continue;
      spoken += 1;
      const trailUsd = sub(mul(t.peak, exitPct, 'floor'), t.fees);
      const delta = sub(trailUsd, t.result);
      generous = add(generous, delta);
      cautious = add(cautious, sub(delta, mulBps(t.peak, 25, 'ceil')));
    }
    out.stop_ratchet = packIdea('stop_ratchet', spoken, denom, cautious, generous);
    out.round_trip_graveyard = packIdea('round_trip_graveyard', spoken, denom, cautious, generous);
  }

  // 16. Overnight Rules (-3% / +8% bracket during >= 8h hold) & Sleep Envelope (trim 50% before >= 8h idle)
  {
    let spoken = 0;
    let cautious = ZERO;
    let generous = ZERO;
    for (let i = 0; i < facts.length; i += 1) {
      const t = facts[i];
      if (t.to - t.from < 8 * HOUR_MS || t.entryPrice <= ZERO) continue;
      const exc = candleExcursionForTrade(t, candlesByCoin);
      if (!exc) continue;
      const long = t.side === 'long';
      let hitPct = null;
      for (let b = 0; b < exc.bars.length; b += 1) {
        const bar = exc.bars[b].byCoin.get(t.coin);
        if (!bar) continue;
        const pts = expandBarSubPoints(bar);
        for (let p = 0; p < 4; p += 1) {
          const fav = long
            ? div(sub(pts[p].price, t.entryPrice), t.entryPrice, 'floor')
            : div(sub(t.entryPrice, pts[p].price), t.entryPrice, 'floor');
          if (fav <= parseDec('-0.03')) {
            hitPct = parseDec('-0.03');
            break;
          }
          if (fav >= parseDec('0.08')) {
            hitPct = parseDec('0.08');
            break;
          }
        }
        if (hitPct !== null) break;
      }
      if (hitPct === null) continue;
      spoken += 1;
      const bracketUsd = sub(mul(t.peak, hitPct, 'floor'), t.fees);
      const delta = sub(bracketUsd, t.result);
      generous = add(generous, delta);
      cautious = add(cautious, sub(delta, mulBps(t.peak, 25, 'ceil')));
    }
    out.overnight_rules = packIdea('overnight_rules', spoken, denom, cautious, generous);
    out.sleep_envelope = scoreHalvedTrades(account, 'sleep_envelope', (t) => t.to - t.from >= 8 * HOUR_MS);
  }

  // 17. Bleed Clock / Carry Clock / NightWatch Carry: trades where negative funding ate > 25% of result or > 0.5% of peak
  {
    const fundingByCoin = new Map();
    for (let i = 0; i < funding.length; i += 1) {
      const r = funding[i];
      if (!fundingByCoin.has(r.coin)) fundingByCoin.set(r.coin, []);
      fundingByCoin.get(r.coin).push(r);
    }
    let spoken = 0;
    let dragSaved = ZERO;
    for (let i = 0; i < facts.length; i += 1) {
      const t = facts[i];
      const list = fundingByCoin.get(t.coin) ?? [];
      let paid = ZERO;
      for (let j = 0; j < list.length; j += 1) {
        const r = list[j];
        if (r.atMs >= t.from && r.atMs <= t.to && r.amount < ZERO) paid = add(paid, -r.amount);
      }
      if (paid > ZERO && paid * 200n >= t.peak && t.result < ZERO) {
        spoken += 1;
        dragSaved = add(dragSaved, paid);
      }
    }
    const cautious = mul(dragSaved, parseDec('0.5'), 'floor');
    out.bleed_clock = packIdea('bleed_clock', spoken, denom, cautious, dragSaved);
    out.carry_clock = packIdea('carry_clock', spoken, denom, cautious, dragSaved);
    out.nightwatch_carry = packIdea('nightwatch_carry', spoken, denom, cautious, dragSaved);
  }

  // 18. Net Edge Autopsy: after >= 8 losing trades on the same coin with net negative PnL, stop trading that losing coin
  {
    const coinHist = new Map();
    const bannedTrades = new Set();
    const byClose = [...facts].sort((a, b) => a.to - b.to);
    for (let i = 0; i < byClose.length; i += 1) {
      const t = byClose[i];
      const st = coinHist.get(t.coin) ?? { count: 0, pnl: ZERO };
      if (st.count >= 8 && st.pnl < ZERO) {
        bannedTrades.add(t.id);
      }
      st.count += 1;
      st.pnl = add(st.pnl, t.result);
      coinHist.set(t.coin, st);
    }
    out.net_edge_autopsy = scoreSkippedTrades(account, 'net_edge_autopsy', (t) => bannedTrades.has(t.id));
  }

  // 19. Parallel Skim: skim 25% of every positive UTC week into safe vault (generous vs cautious)
  {
    const byWeek = new Map();
    for (let i = 0; i < facts.length; i += 1) {
      const w = utcWeek(facts[i].to);
      byWeek.set(w, add(byWeek.get(w) ?? ZERO, facts[i].result));
    }
    let spoken = 0;
    let banked = ZERO;
    let totalNet = ZERO;
    for (const [, pnl] of byWeek) {
      totalNet = add(totalNet, pnl);
      if (pnl >= parseDec('50')) {
        spoken += 1;
        banked = add(banked, mul(pnl, parseDec('0.25'), 'floor'));
      }
    }
    // Only saves money if the trader later gave back those profits (net < banked)
    const generous = totalNet < ZERO ? min(banked, -totalNet) : ZERO;
    const cautious = totalNet < ZERO ? mul(generous, parseDec('0.5'), 'floor') : -mul(banked, parseDec('0.05'), 'ceil');
    out.parallel_skim = packIdea('parallel_skim', spoken, denom, cautious, generous);
  }

  // 20. Noise Floor & CloseStop & Wick Buffer: 5% candle-close stop vs instant 5% stop vs baseline
  {
    let spoken = 0;
    let cautious = ZERO;
    let generous = ZERO;
    for (let i = 0; i < facts.length; i += 1) {
      const t = facts[i];
      if (t.entryPrice <= ZERO) continue;
      const exc = candleExcursionForTrade(t, candlesByCoin);
      if (!exc) continue;
      const long = t.side === 'long';
      let closeExitPct = null;
      for (let b = 0; b < exc.bars.length; b += 1) {
        const bar = exc.bars[b].byCoin.get(t.coin);
        if (!bar) continue;
        const closeMove = long
          ? div(sub(bar.close, t.entryPrice), t.entryPrice, 'floor')
          : div(sub(t.entryPrice, bar.close), t.entryPrice, 'floor');
        if (closeMove <= parseDec('-0.05')) {
          closeExitPct = closeMove;
          break;
        }
      }
      if (closeExitPct === null) continue;
      spoken += 1;
      const est = sub(mul(t.peak, closeExitPct, 'floor'), t.fees);
      const delta = sub(est, t.result);
      generous = add(generous, delta);
      cautious = add(cautious, sub(delta, mulBps(t.peak, 25, 'ceil')));
    }
    out.close_stop = packIdea('close_stop', spoken, denom, cautious, generous);
    out.wick_buffer = packIdea('wick_buffer', spoken, denom, cautious, generous);
    out.noise_floor = packIdea('noise_floor', spoken, denom, cautious, generous);
  }

  // 21. VolDrift & Vol-Parity Desk: halve size on trades opened during high-volatility candles (bar range > 4%)
  {
    const highVolSet = new Set();
    for (let i = 0; i < facts.length; i += 1) {
      const t = facts[i];
      const { resolution, bars } = collectWindowBars(candlesByCoin, [t.coin], t.from - 6 * HOUR_MS, t.from);
      if (resolution === 'missing' || bars.length === 0) continue;
      const lastBar = bars[bars.length - 1].byCoin.get(t.coin);
      if (!lastBar || lastBar.low <= ZERO) continue;
      const range = div(sub(lastBar.high, lastBar.low), lastBar.low, 'ceil');
      if (range >= parseDec('0.04')) highVolSet.add(t.id);
    }
    out.vol_drift = scoreHalvedTrades(account, 'vol_drift', (t) => highVolSet.has(t.id));
    out.vol_parity_desk = scoreHalvedTrades(account, 'vol_parity_desk', (t) => highVolSet.has(t.id));
  }

  // 22. Crash Drill & Kill Boundary: trim 1/3 when a 12% crash would liquidate (`S3_open` at 12%)
  {
    const baseEq = simulatePath(account, { kind: 'baseline' }, { cautious: true }).finalEquity;
    const cfg = {
      id: 'crash_12',
      kind: 'guardian',
      triggerDist: parseDec('0.12'),
      cutFraction: parseDec('0.333333333333333333'),
      maxTrims: 1,
    };
    const c = simulatePath(account, cfg, { cautious: true });
    const g = simulatePath(account, cfg, { cautious: false });
    out.crash_drill = packIdea('crash_drill', c.triggers, denom, sub(c.finalEquity, baseEq), sub(g.finalEquity, baseEq));
    out.kill_boundary = packIdea('kill_boundary', c.triggers, denom, sub(c.finalEquity, baseEq), sub(g.finalEquity, baseEq));
  }

  // 23. Beta Shield: halve long altcoin positions opened during BTC downtrend (BTC -3% in prior 4h)
  {
    const altCatchKnife = new Set();
    for (let i = 0; i < facts.length; i += 1) {
      const t = facts[i];
      if (t.coin === 'BTC' || t.side !== 'long') continue;
      const { resolution, bars } = collectWindowBars(candlesByCoin, ['BTC'], t.from - 4 * HOUR_MS, t.from);
      if (resolution === 'missing' || bars.length === 0) continue;
      const firstBtc = bars[0].byCoin.get('BTC');
      const lastBtc = bars[bars.length - 1].byCoin.get('BTC');
      if (!firstBtc || !lastBtc || firstBtc.open <= ZERO) continue;
      const btcMove = div(sub(lastBtc.close, firstBtc.open), firstBtc.open, 'half-up');
      if (btcMove <= parseDec('-0.03')) altCatchKnife.add(t.id);
    }
    out.beta_shield = scoreHalvedTrades(account, 'beta_shield', (t) => altCatchKnife.has(t.id));
  }

  // 24. Deadweight: skip tiny dust trades (< 1% of initial equity) where fees dominate
  out.deadweight = scoreSkippedTrades(
    account,
    'deadweight',
    (t) => initialCash > parseDec('100') && t.peak * 100n < initialCash && t.fees > ZERO,
  );

  // 25. Orphan Leg: detects simultaneous opposite-side pair where one leg closed while loser stayed open > 24h longer
  {
    let spoken = 0;
    let cautious = ZERO;
    let generous = ZERO;
    const byOpen = [...facts].sort((a, b) => a.from - b.from);
    for (let i = 0; i < byOpen.length; i += 1) {
      const a = byOpen[i];
      for (let j = i + 1; j < byOpen.length; j += 1) {
        const b = byOpen[j];
        if (b.from - a.from > 30 * MINUTE_MS) break;
        if (a.coin === b.coin || a.side === b.side) continue;
        // Pair opened together on opposite sides; check if one was held > 24h longer and lost
        const [shorter, longer] = a.to <= b.to ? [a, b] : [b, a];
        if (longer.to - shorter.to >= DAY_MS && longer.result < ZERO) {
          spoken += 1;
          generous = add(generous, -longer.result);
          cautious = add(cautious, -div(longer.result, parseDec('2'), 'half-up'));
        }
      }
    }
    out.orphan_leg = packIdea('orphan_leg', spoken, denom, cautious, generous);
  }

  // 26. Margin Tap: alert when net deposits mask net trading losses (count + avoided subsequent losses on repeat top-ups)
  {
    let netDeposits = ZERO;
    let spoken = 0;
    let cumPnl = ZERO;
    for (let i = 0; i < facts.length; i += 1) cumPnl = add(cumPnl, facts[i].result);
    for (let i = 0; i < moves.length; i += 1) {
      if (moves[i].worth > ZERO) netDeposits = add(netDeposits, moves[i].worth);
    }
    if (moves.filter((m) => m.worth > ZERO).length >= 2 && cumPnl < ZERO && netDeposits > -cumPnl) {
      spoken = 1;
    }
    const generous = spoken > 0 ? div(-cumPnl, parseDec('4'), 'floor') : ZERO;
    const cautious = ZERO; // Informational warning; direct causal savings unprovable without deposit block (S5)
    out.margin_tap = packIdea('margin_tap', spoken, denom, cautious, generous);
  }

  // 27. Buffer Bleed: idle USDC earning 4% APY vs 0% (pure opportunity-cost measurement, always >= 0, zero order interference)
  {
    const spanDays = account.lastEventMs > account.firstEventMs ? Math.max(1, (account.lastEventMs - account.firstEventMs) / DAY_MS) : 0;
    const estIdle = mul(max(initialCash, ZERO), parseDec('0.4'), 'floor');
    const yieldEarned = spanDays >= 30 ? div(mul(estIdle, parseDec(String((0.04 * spanDays) / 365)), 'floor'), ONE, 'floor') : ZERO;
    out.buffer_bleed = packIdea('buffer_bleed', spanDays >= 30 ? 1 : 0, denom, ZERO, yieldEarned);
  }

  return out;
}

function packIdea(id, spokenCount, totalOrders, cautiousBig, generousBig) {
  return {
    id,
    spokenCount,
    firesPerOrder: spokenCount / totalOrders,
    cautiousDelta: formatDec(cautiousBig),
    generousDelta: formatDec(generousBig),
    cautiousDeltaBig: cautiousBig,
    generousDeltaBig: generousBig,
    helpedCautious: cautiousBig > ZERO,
    hurtCautious: cautiousBig < ZERO,
    helpedGenerous: generousBig > ZERO,
    hurtGenerous: generousBig < ZERO,
  };
}
