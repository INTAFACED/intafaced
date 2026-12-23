import { defineCopy } from '../../../shared/i18n';

const en = {
  eyebrow: 'Developers',
  title: 'Registered apps',
  lead: 'Register an app that signs people in with their INTAFACED account. Each person decides what the app may see; you never get their password.',
  signedOutTitle: 'Sign in to register an app',
  signedOutBody: 'Apps belong to your account.',
  signIn: 'Sign in',
  loading: 'Reading your apps',
  readFailed: 'Your apps could not be read.',
  lifetimesUnread: 'Whether apps can sign people in could not be read.',
  codeLabel: 'Code',
  retry: 'Try again',
  empty: 'You have not registered an app.',

  listHeading: 'Your apps',
  clientId: 'Client ID',
  redirects: 'Redirect addresses',
  scopes: 'Declared scopes',
  kindConfidential: 'Server app with a client secret',
  kindPublic: 'Public app, signs in with PKCE only',
  statusPending: 'Waiting for approval. Only your own account can authorise it.',
  statusApproved: 'Approved. Any account can authorise it.',
  statusSuspended: 'Suspended. No account can authorise it and its tokens are revoked.',
  secretRolledAt: 'Secret last changed {when}',
  rollSecret: 'Change client secret',
  rolling: 'Changing the secret',
  rollNote: 'The old secret stops working at once. If you lost it, change it here.',

  formHeading: 'Register an app',
  name: 'App name',
  description: 'What the app does',
  descriptionHint: 'People see this when they are asked to allow the app.',
  redirectsField: 'Redirect addresses',
  redirectsHint: 'One per line. Each must be an exact https address, with no wildcard and no # fragment.',
  scopesField: 'Scopes the app may ask for',
  scopesHint: 'One per line, written module:action, for example trade:read. A scope that needs an interactive session cannot be declared.',
  kindField: 'Type',
  submit: 'Register app',
  submitting: 'Registering',
  needName: 'Give the app a name of at least two characters.',
  needRedirect: 'Add at least one redirect address.',
  badRedirect: '{url} is not an exact https address.',
  needScope: 'Add at least one scope.',
  manyRedirects: 'An app can have at most {limit} redirect addresses.',

  secretTitle: 'Client secret for {name}',
  secretOnce: 'This is the only time the secret is shown. Copy it into your server settings now; it cannot be shown again.',
  secretPublic: '{name} is a public app and has no client secret.',
  secretDone: 'I have saved it',
  registered: '{name} was registered. It is waiting for approval.',
  replay: '{name} was already registered. A secret is shown only once, so none is shown now. Change the secret to get a new one.',

  refusedHeading: 'The service refused this',
  'oauth.redirect_url_invalid': 'A redirect address must be an exact https address.',
  'oauth.scope_not_delegable': 'A scope that needs an interactive session cannot be declared by an app.',
  'oauth.invalid_scope': 'A scope is not one the platform knows.',
  'oauth.scope_empty': 'At least one scope is required.',
  'oauth.idempotency_conflict': 'This app name was already registered with different details. Use another name or the same details.',
  'oauth.key_principal_refused': 'An API key cannot manage apps. Sign in with your account.',
  'oauth.account_not_active': 'This account cannot register apps right now.',
  'oauth.app_not_found': 'That app was not found.',
  'oauth.operator_denied': 'This needs an operator session.',
  'oauth.lifetime_unset': 'The owner has not published the lifetime that signing in with apps needs, so apps are switched off.',
  'oauth.app_not_approved': 'This app has not been approved for other accounts.',
  'oauth.redirect_uri_mismatch': 'The return address in this request is not one the app registered.',
  'oauth.invalid_request': 'The request was refused.',
  'oauth.invalid_client': 'The app could not be identified.',
  'oauth.invalid_grant': 'The request was refused.',
  'oauth.access_denied': 'The request was refused.',
  otherRefusal: 'The service refused this request.',
} as const;

export const appsCopy = defineCopy('developers.apps', en);
type AppsKey = keyof typeof en;
type RefusalKey = Extract<AppsKey, `oauth.${string}`>;

export function refusalCopyKey(code: string | undefined): RefusalKey | null {
  return code !== undefined && code.startsWith('oauth.') && code in en ? (code as RefusalKey) : null;
}
