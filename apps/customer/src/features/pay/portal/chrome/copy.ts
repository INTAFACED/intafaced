import { defineCopy } from '../../../../shared/i18n';

const en = {
  reasonService: 'Not connected here: INTAFACED has not switched this on. Nothing for you to set up.',
  noBusinessTitle: 'No business account yet',
  noBusinessBody: 'Set up your business to take payments, send payment links and move money. It takes a few minutes.',
  noBusinessStart: 'Start setup',
  noBusinessPointLinks: 'Payment links you send to a customer',
  noBusinessPointPayments: 'Every payment and refund in one list',
  noBusinessPointTeam: 'A team, each with their own role',
  noBusinessActionOff: 'Needs a business account. Start setup first.',
  moneyStepPayout: 'Only the account owner can send payouts.',
  moneyStepKeys: 'API keys and sub-accounts cannot confirm a payment.',
  switchAccount: 'Switch account',
  yourBusiness: 'Your business',
  yourAccounts: 'Your accounts',
  chooseWhere: 'Choose where you want to work.',
  businessHome: 'Payments, payouts and settings',
  personalAccount: 'Personal account',
  personalHome: 'Balances, transfers and trading',
  verified: 'Verified',
  inReview: 'In review',
  needsAttention: 'Needs attention',
  notVerified: 'Not verified',
  businessNavigation: 'Business navigation',
  openMenu: 'Open business menu',
  closeMenu: 'Close menu',
  backToPersonal: 'Back to personal',
  goToHome: 'Go to Home',
  notifications: 'Notifications',
  helpSupport: 'Help and support',
  searchPlaceholder: 'Search pages or paste a payment ID',
  searchLabel: 'Search the business pages',
  searchHint: 'Press Ctrl K or ⌘K to search',
  searchPages: 'Pages',
  searchNothing: 'Nothing matches that. Try a page name, or paste a payment ID.',
  goToPayment: 'Go to payment {id}',
} as const;
export const chromeCopy = defineCopy('pay.portal.chrome', en);

type ReasonKey = Extract<keyof typeof en, `reason${string}`>;
export const reason = (key: ReasonKey): string => chromeCopy.t(key);
