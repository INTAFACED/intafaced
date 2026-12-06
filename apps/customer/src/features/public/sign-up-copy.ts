import { defineCopy } from '../../shared/i18n';

const messages = {
  password: 'Password',
  passwordRule: 'At least 12 characters',
  screeningUnset:
    'The breached-password screening list is not set in this build, so a new password is not checked against known data breaches.',
  countryPick: 'Choose a country',
  subdivision: 'Province or territory you live in',
  subdivisionPick: 'Choose a province or territory',
  'identity.registration_closed': 'Sign-up is closed right now. Nothing was created.',
  'identity.registration_open_unset': 'Sign-up is closed: the owner has not published whether it is open. Nothing was created.',
  'identity.signup_unwired': 'Sign-up is switched off: its code settings are not published. Nothing was created.',
  'identity.age_rule_unset': 'Sign-up is switched off: the minimum age is not published. Nothing was created.',
  'identity.date_of_birth_invalid': 'Enter a real date of birth.',
  'identity.underage': 'You are under the minimum age to open an account. Nothing was created.',
  'identity.country_invalid': 'Choose the country you live in, and your nationality if you give one, from the list.',
  'identity.region_blocked': 'We cannot open accounts for this country right now. Nothing was created.',
  regionBlockedBecause: 'We cannot open an account where you live. {reason} Nothing was created.',
  'identity.subdivision_required': 'Choose the province or territory you live in from the list. Nothing was created.',
  subdivisionNoField: 'We need the state or province you live in for this country, and this page has no field for it. Nothing was created.',
  'identity.us_person_blocked':
    'We cannot open accounts for US persons (US citizens, green-card holders and US residents, wherever they live). This is from your own answer. Nothing was created.',
  'identity.us_person_unanswered': 'Answer whether you are a US person. We never take a blank answer as no. Nothing was created.',
  'identity.screening_unset': 'Sign-up is paused: the blocked-countries list is not set. Nothing was created.',
  'identity.signup_expired': 'This sign-up has run out. Start again with your details.',
  'identity.signup_code_used': 'That code was already used, so your account may already be open. Sign in.',
  'auth.too_many_attempts': 'Too many tries. Try again in {minutes} min.',
  'auth.password_policy':
    'Choose a password of at least 12 characters and at most 72 bytes, not one character repeated, and not your handle or email.',
  'auth.password_breached': 'That password is known from a data breach. Choose a different one.',
  'auth.handle_taken': 'That handle is taken. Choose another.',
  'auth.email_taken': 'That email already has an account. Sign in instead.',
} as const;

export const signUpCopy = defineCopy('public-sign-up', messages);
