import type { Feature } from './feature-registry';
import type { SharedNavigationCopyKey } from './navigation-copy';
import type { moneyCopy } from './rooms/money';
import type { RoomIn } from './rooms/room';

/** A label of the money area's own copy, or one more than one area uses (`areaRooms`). */
type MoneyCopyKey = keyof (typeof moneyCopy)['en'] | SharedNavigationCopyKey;

/**
 * The Bank's rooms, the one table of them: each room's address, its name and line in the menus and search, whether it is
 * a business's, and the row of the feature registry it belongs to (`bankFeatureRows` below). Every other list of the
 * Bank's rooms is made from it: the money area's navigation rows (`./rooms/money.ts`), the registry's bank rows
 * (`./feature-registry.ts`), and the screen each room draws (`features/money/rooms.tsx`, typed to cover every key here).
 * A menu or a page links to a room with `bankPath('<key>')`, never its address written out (`./bank-table.test.ts`).
 */
const bankTable = {
  overview: { path: '/bank', title: 'Bank', description: 'The bank behind your balance', feature: 'bank-overview' },
  spaces: { path: '/bank/spaces', title: 'Spaces', description: 'Organise funds for your goals', feature: 'bank-spaces' },
  transfers: { path: '/bank/transfers', title: 'Transfers', description: 'Move funds between your spaces', feature: 'bank-transfers' },
  'direct-debits': {
    path: '/bank/direct-debits',
    title: 'Direct debits',
    description: 'Mandates, upcoming collections and refunds',
    feature: 'bank-direct-debits',
  },
  'safety-complaint': {
    path: '/bank/safety/complaint',
    title: 'Make a complaint',
    description: 'Acknowledged once, with a reference and a response date',
  },
  'safety-scam': {
    path: '/bank/safety/scam',
    title: 'Report a scam',
    description: 'Before or after sending money, with the transfer it went out on',
  },
  'safety-lost-phone': {
    path: '/bank/safety/lost-phone',
    title: 'Lost phone or compromised account',
    description: 'Secure the account, extra checks for large sends and your sign-in location',
  },
  'safety-bereavement': { path: '/bank/safety/bereavement', title: 'Report a death', description: 'Tell us that a customer has died' },
  recovery: {
    path: '/bank/recovery',
    title: 'Recovery claim',
    description: 'Claim the balances of someone who named you',
    feature: 'bank-recovery-claim',
  },
  statements: {
    path: '/bank/statements',
    title: 'Statements and exports',
    description: 'Signed statements and exports of your lines',
    feature: 'bank-statements',
  },
  salary: {
    path: '/bank/salary',
    title: 'Salary',
    description: 'Have your salary paid in and split it into your spaces',
    feature: 'bank-salary',
  },
  account: {
    path: '/bank/account',
    title: 'Your bank account',
    description: 'Onboarding, requests, reviews, closing the account and your data',
    feature: 'bank-account',
  },
  limits: {
    path: '/bank/limits',
    title: 'Limits, fees and plan',
    description: 'What you can send today, the fees and your plan',
    feature: 'bank-limits',
  },
  calendar: { path: '/bank/calendar', title: 'Money calendar', description: 'Everything dated, by day', feature: 'bank-calendar' },
  rules: {
    path: '/bank/rules',
    title: 'Rules and notifications',
    description: 'Payment reminders and notification choices',
    feature: 'bank-rules',
  },
  earn: { path: '/bank/earn', title: 'Earn', description: 'Available earning products', feature: 'bank-earn' },
  // Opened for one pool (`?id=`) from each Earn pool card, like a help article.
  'earn-pool': {
    path: '/bank/earn/pool',
    title: 'Earn pool',
    description: 'One pool’s terms, rate history and your savings in it',
    hidden: true,
    feature: 'bank-earn',
  },
  loans: { path: '/bank/loans', title: 'Loans', description: 'Applications and repayments', feature: 'bank-loans' },
  'loans-apply': {
    path: '/bank/loans/apply',
    title: 'Apply for a loan',
    description: 'Collateral needed, conditions and fees for a new loan',
    feature: 'bank-loan-apply',
  },
  'loans-detail': {
    path: '/bank/loans/detail',
    title: 'Loan details',
    description: 'Payoff quote, projection and statement for one loan',
    feature: 'bank-loan-detail',
  },
  'loans-overdraft': {
    path: '/bank/loans/overdraft',
    title: 'Overdraft',
    description: 'Preview: overdraft limit, rate and credit bureau reporting',
    feature: 'bank-credit-previews',
  },
  'loans-personal': {
    path: '/bank/loans/personal',
    title: 'Personal loan',
    description: 'Preview: loan calculator, eligibility and term',
    feature: 'bank-credit-previews',
  },
  'loans-schedule': {
    path: '/bank/loans/schedule',
    title: 'Unsecured loan schedule',
    description: 'Preview: repayment schedule, date change and missed-payment policy',
    feature: 'bank-credit-previews',
  },
  'cards-credit-card': {
    path: '/bank/cards/credit-card',
    title: 'Credit card',
    description: 'Preview: application with a soft check, rules and fees',
    feature: 'bank-credit-previews',
  },
  'cards-credit': {
    path: '/bank/cards/credit',
    title: 'Revolving credit',
    description: 'Preview: credit limit, statements, interest and repayments',
    feature: 'bank-credit-previews',
  },
  'business-loan': {
    path: '/bank/business/loan',
    title: 'Business term loan',
    description: 'Preview: term and working-capital loan, fee and repayments',
    feature: 'bank-credit-previews',
  },
  cards: { path: '/bank/cards', title: 'Cards', description: 'Card issuer availability and controls', feature: 'bank-cards' },
  'cards-new': {
    path: '/bank/cards/new',
    title: 'Get a card',
    description: 'Cards on offer where you live, the cardholder terms and a new card',
    feature: 'bank-card-order',
  },
  ramps: { path: '/bank/ramps', title: 'Cash and crypto', description: 'Onramps and offramps', feature: 'bank-ramps' },
  'ramps-new': {
    path: '/bank/ramps/new',
    title: 'Add money',
    description: 'Pay in by bank transfer, bank or card',
    feature: 'bank-add-money',
  },
  'ramps-accounts': {
    path: '/bank/ramps/accounts',
    title: 'Linked bank accounts',
    description: 'Your own accounts at other banks',
    feature: 'bank-ramps',
  },
  'ramps-cash-out': {
    path: '/bank/ramps/cash-out',
    title: 'Cash out to your bank',
    description: 'Send money to a linked bank account',
    feature: 'bank-ramps',
  },
  analytics: { path: '/bank/analytics', title: 'Spending', description: 'Understand your activity', feature: 'bank-analytics' },
  business: {
    path: '/bank/business',
    title: 'Business approvals',
    description: 'Approval rules on your accounts',
    business: true,
    feature: 'bank-business',
  },
  'business-team': {
    path: '/bank/business/team',
    title: 'Team and approvals',
    description: 'Roles, invites, approval rules and payments for your business',
    business: true,
  },
  'business-spend': {
    path: '/bank/business/spend',
    title: 'Team spend',
    description: 'What each member spent, as the partner bank reports it, and departments',
    business: true,
  },
  'business-payment': {
    path: '/bank/business/payment',
    title: 'Payment approval',
    description: 'The rule that applied, each approval and the result',
    business: true,
  },
  'business-bills': {
    path: '/bank/business/bills',
    title: 'Bills',
    description: 'Your suppliers’ bills: the inbox, approvals and payments',
    business: true,
  },
  'business-bill': {
    path: '/bank/business/bill',
    title: 'Bill',
    description: 'Review the bill, its approvals and its payments',
    business: true,
  },
  'business-payouts': {
    path: '/bank/business/payouts',
    title: 'Bulk payments',
    description: 'Pay your team and contractors in bulk',
    business: true,
  },
  'business-books': {
    path: '/bank/business/books',
    title: 'Books and statements',
    description: 'Code your lines, export statements and connect accounting',
    business: true,
  },
  'business-cards': {
    path: '/bank/business/cards',
    title: 'Team cards and expenses',
    description: 'Give your team cards, chase receipts and pay back expenses',
    business: true,
  },
  'business-contractor-join': {
    path: '/bank/business/contractor-join',
    title: 'Join as a contractor',
    description: 'Add your own payout details for a business',
  },
  'business-join': { path: '/bank/business/join', title: 'Join a business', description: 'Accept an invitation to a business bank team' },
} as const satisfies Record<string, BankRoomRow>;

/**
 * The feature registry's Bank rows, one per room or group of rooms (split 2026-10-23); each row's paths are the rooms
 * above that name it. A room is live once a Real-app journey proves it on the local stack; the others stay blocked with
 * the blocker their screen names.
 */
const bankFeatureRows = {
  'bank-overview': {
    label: 'Bank overview',
    status: 'live',
    reason: 'Terms, currencies, the profile in view and the room list load from svc-bank; account details name rail.bank in place',
    unlock: 'already live',
    checked:
      'Real-app journeys run 39886483027 on main at dc30da1 (2026-10-23): J-bank-01 #1, #2, #3, #6 and #7 pass as a new TEST account (overview, terms, add and remove a currency, account details refusing with rail.bank, profile switch).',
  },
  'bank-spaces': {
    label: 'Spaces',
    status: 'live',
    reason: 'Spaces list, create and the owner limit load from svc-bank',
    unlock: 'already live',
    checked:
      'Real-app journeys run 39886483027 on main at dc30da1 (2026-10-23): J-bank-01 #4 creates a space and is refused at the TEST limit of 5.',
  },
  'bank-recovery-claim': {
    label: 'Recovery claim',
    status: 'blocked',
    reason:
      'A named heir claims a dead owner’s free balances with the owner’s recovery keys once two staff confirm the death notice (RC-identity-08). Its journey step has not passed on main',
    unlock: 'J-identity-05 #7 (RC-identity-08) passing in the Real-app journeys run on main',
  },
  'bank-direct-debits': {
    label: 'Direct debits',
    status: 'blocked',
    reason: 'No direct debit scheme is connected (rail.bank); the scheme, failure fees and guarantee periods are owner decisions',
    unlock: 'an owner-chosen scheme, then J-bank-06 #4 passing against it',
  },
  'bank-rules': {
    label: 'Rules and notifications',
    status: 'blocked',
    reason:
      'Rules that move money by themselves wait for owner-published terms (bank.rule_terms_unset). Reminders and failure notices reach the inbox through the notification service',
    unlock: 'J-bank-06 #6 passing on main',
  },
  'bank-loan-apply': {
    label: 'Apply for a loan',
    status: 'blocked',
    reason:
      'Rate tiers, the origination fee table and rules by jurisdiction are owner values: an unset fee refuses bank.loan_fee_unset and the page says not set; a published non-zero fee refuses bank.loan_fee_unwired',
    unlock: 'J-bank-09 #1 to #5 passing on main',
  },
  'bank-loan-detail': {
    label: 'Loan details',
    status: 'blocked',
    reason:
      "The payoff fee and how long a quote holds are owner values: unset, the quote refuses bank.loan_fee_unset or bank.loan_payoff_window_unset. The projection and statement are the bank's own reads",
    unlock: 'J-bank-11 #1 and #6 passing on main',
  },
  'bank-salary': {
    label: 'Salary',
    status: 'blocked',
    reason:
      "Salary by direct deposit is rail.bank: the partner bank's account details and the payroll network's credits and reversals; with no network wired every salary read refuses rail.bank, and the reversal window is an owner value: blank, a reversal refuses bank.direct_deposit_reversal_window_unset",
    unlock: 'J-bank-30 passing on main',
  },
  'bank-account': {
    label: 'Your bank account',
    status: 'blocked',
    reason:
      "Onboarding, information requests, reviews, closure and data requests are the partner bank's; the owner's requirements, an answer's size cap and the reopen window are owner values: blank, each refuses with its own code",
    unlock: 'J-bank-17 #1 #2 #4 #5 #6 passing on main',
  },
  'bank-limits': {
    label: 'Limits, fees and plan',
    status: 'blocked',
    reason:
      "Limits come from the bank's send quote and plans from the owner's table; a blank account fee table says not set, and a paid plan refuses bank.plan_fee_unwired until a plan-fee recipe exists",
    unlock: 'J-bank-16 #6 passing on main',
  },
  'bank-statements': {
    label: 'Statements and exports',
    status: 'blocked',
    reason:
      'Statements, ledgers and trades are signed by svc-bank; a balance snapshot at a past date refuses bank.statement_balances_unavailable until the ledger offers a past-balance read, and background export jobs are not built',
    unlock: 'J-portfolio-11 passing on main',
  },
  'bank-calendar': {
    label: 'Money calendar',
    status: 'blocked',
    reason:
      'Loan products publish no repayment dates and no bill payment partner is connected, so those kinds show their reason instead of dates',
    unlock: 'published loan repayment dates and a bill partner, then J-bank-06 #5 passing with every kind dated',
  },
  'bank-transfers': {
    label: 'Bank transfers',
    status: 'live',
    reason: 'Moves between the person’s own spaces post through svc-bank and the ledger',
    unlock: 'already live',
    checked:
      'Real-app journeys run 39886483027 on main at dc30da1 (2026-10-23): J-bank-01 #5 moves TEST 20 USDT from the main balance into a space, and a locked source is refused before any request.',
  },
  'bank-earn': {
    label: 'Earn',
    status: 'live',
    reason: 'Earn pools and their rates come from svc-bank; on a test stack they are the labelled TEST pools of the TEST seed',
    unlock: 'already live',
    checked:
      'Real-app journeys run 46289041521 on main at 1fffa44 (2026-11-29): J-bank-08 #1 opens Earn and compares the seeded TEST pools side by side with their rates, and J-bank-08 #2 to #8 open a pool, save, pay out and withdraw.',
  },
  'bank-loans': {
    label: 'Loans',
    status: 'blocked',
    reason:
      "Loan terms are set by operators; the TEST stack seeds labelled TEST products, which the room lists, but no journey proves this room yet: J-bank-09 #1 waits on the owner's rate tiers (BK-loan-02), and the loan risk sweep is switched off on the local stack",
    unlock: 'J-bank-09 #1 passing on main, then a proof run of this room',
  },
  'bank-cards': {
    label: 'Cards',
    status: 'blocked',
    reason: 'No card issuer is connected (bank.no_card_issuer)',
    unlock: 'a card issuer, then a proof run of this room',
  },
  'bank-card-order': {
    label: 'Get a card',
    status: 'blocked',
    reason:
      'Eligibility, card limits and cardholder terms are owner values (blank refuses bank.card_eligibility_unset); a real card needs rail.card and printing needs hardware, so cards here are simulation records',
    unlock: 'J-bank-13 #1 to #7 passing on main',
  },
  'bank-add-money': {
    label: 'Add money',
    status: 'live',
    reason: 'Card, bank pull and bank transfer purchases run through the configured pay-in partner',
    unlock: 'already live',
    checked: 'Real-app journeys run 11655, J-wallet-01 #3 and J-bank-02 #1 to #7',
  },
  'bank-ramps': {
    label: 'Add money and cash out',
    status: 'blocked',
    reason:
      'No payment partner is connected (rail.bank, rail.card), so no linked bank account can be verified; J-bank-02 proves only the refused ending',
    unlock: 'a payment partner, then J-bank-02 and J-bank-03 passing with money credited and paid out',
  },
  'bank-analytics': {
    label: 'Bank analytics',
    status: 'blocked',
    reason: 'No Real-app journey proves this room',
    unlock: 'a proof run of this room, with the evidence',
  },
  'bank-business': {
    label: 'Business banking',
    status: 'blocked',
    reason: 'No Real-app journey proves this room; a business has no account of its own in this build (bank.company_account_unwired)',
    unlock: 'a proof run of this room, with the evidence',
  },
  'bank-credit-previews': {
    label: 'Credit previews',
    status: 'blocked',
    reason:
      'Overdraft, personal and business loans, credit cards and revolving credit are not offered: their engines are not built and need a licence INTAFACED does not hold, so the bank refuses every action with preview.engine_not_built',
    unlock: 'a lending licence and a built engine, then J-bank-12 passing on main with a real offer',
  },
} as const satisfies Record<string, Omit<Feature, 'id' | 'paths' | 'tab'>>;

type BankRoomRow = {
  path: string;
  title: MoneyCopyKey;
  description: MoneyCopyKey;
  business?: true;
  hidden?: true;
  feature?: keyof typeof bankFeatureRows;
};

export type BankRoomId = keyof typeof bankTable;
const bankIds = Object.keys(bankTable) as BankRoomId[];
const rows: readonly BankRoomRow[] = Object.values(bankTable);

/** A Bank room's address. */
export function bankPath(id: BankRoomId): string {
  return bankTable[id].path;
}

/** The Bank room at exactly this address, or undefined. */
export function bankRoomAt(path: string): BankRoomId | undefined {
  return bankIds.find((id) => bankTable[id].path === path);
}

/** The money area's navigation rows for the Bank, in the table's order. */
export const bankNavigationRows: readonly (RoomIn<'money'> & { title: MoneyCopyKey; description: MoneyCopyKey })[] = rows.map(
  ({ path, title, description, business, hidden }) => ({
    path,
    title,
    description,
    door: 'Money',
    area: 'money',
    ...(business ? { business } : {}),
    ...(hidden ? { hidden } : {}),
  }),
);

/** The feature registry's Bank rows, each with the paths of the rooms that name it. */
export const bankFeatures: readonly Feature[] = Object.entries(bankFeatureRows).map(([id, row]) => {
  const { label, status, reason, unlock } = row;
  const paths = rows.filter((room) => room.feature === id).map((room) => room.path);
  return {
    id,
    label,
    paths,
    status,
    reason,
    unlock,
    tab: 'money',
    ...('checked' in row ? { checked: row.checked } : {}),
  };
});
