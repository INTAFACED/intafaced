import { z } from 'zod';

export const OAUTH_APP_STATUSES = ['pending', 'approved', 'suspended'] as const;
export type OAuthAppStatus = (typeof OAUTH_APP_STATUSES)[number];

export const OAUTH_ERROR_CODES = [
  'oauth.invalid_request',
  'oauth.invalid_client',
  'oauth.invalid_grant',
  'oauth.invalid_scope',
  'oauth.access_denied',
  'oauth.redirect_uri_mismatch',
  'oauth.app_not_approved',
  'oauth.app_not_found',
  'oauth.redirect_url_invalid',
  'oauth.scope_not_delegable',
  'oauth.scope_empty',
  'oauth.lifetime_unset',
  'oauth.idempotency_conflict',
  'oauth.key_principal_refused',
  'oauth.account_not_active',
  'oauth.operator_denied',
] as const;
export type OAuthErrorCode = (typeof OAUTH_ERROR_CODES)[number];

export const OAUTH_ERROR_BODY: Readonly<Record<OAuthErrorCode, { error: string; error_description: string }>> = {
  'oauth.invalid_request': {
    error: 'invalid_request',
    error_description: 'The request is missing a required value or has a malformed one.',
  },
  'oauth.invalid_client': { error: 'invalid_client', error_description: 'The client could not be authenticated.' },
  'oauth.invalid_grant': { error: 'invalid_grant', error_description: 'The code is invalid, expired, already used or does not match.' },
  'oauth.invalid_scope': { error: 'invalid_scope', error_description: 'A requested scope is not one this app declared.' },
  'oauth.access_denied': { error: 'access_denied', error_description: 'The person did not allow the request.' },
  'oauth.redirect_uri_mismatch': { error: 'invalid_request', error_description: 'The redirect URL is not one this app registered.' },
  'oauth.app_not_approved': { error: 'unauthorized_client', error_description: 'This app has not been approved for other accounts.' },
  'oauth.app_not_found': { error: 'invalid_client', error_description: 'No such app.' },
  'oauth.redirect_url_invalid': { error: 'invalid_request', error_description: 'A redirect URL must be an exact HTTPS address.' },
  'oauth.scope_not_delegable': {
    error: 'invalid_scope',
    error_description: 'A scope that needs an interactive session cannot be declared.',
  },
  'oauth.scope_empty': { error: 'invalid_scope', error_description: 'At least one scope is required.' },
  'oauth.lifetime_unset': { error: 'temporarily_unavailable', error_description: 'The owner has not published this lifetime.' },
  'oauth.idempotency_conflict': { error: 'invalid_request', error_description: 'This request id was already used for a different app.' },
  'oauth.key_principal_refused': { error: 'access_denied', error_description: 'An API key cannot manage apps; sign in.' },
  'oauth.account_not_active': { error: 'access_denied', error_description: 'This account cannot authorise apps right now.' },
  'oauth.operator_denied': { error: 'access_denied', error_description: 'An operator session is required.' },
};

export function oauthErrorBody(code: string): { error: string; error_description: string } | undefined {
  return Object.prototype.hasOwnProperty.call(OAUTH_ERROR_BODY, code) ? OAUTH_ERROR_BODY[code as OAuthErrorCode] : undefined;
}

export const OAUTH_REDIRECT_URL_MAX = 2000;
export const OAUTH_REDIRECT_URLS_MAX = 10;
export const OAUTH_STATE_MAX = 512;

export const OAUTH_VERIFIER_PATTERN = /^[A-Za-z0-9\-._~]{43,128}$/;
export const OAUTH_CHALLENGE_PATTERN = /^[A-Za-z0-9\-_]{43}$/;

/** No whitespace, backslash or control characters anywhere, and a lowercase `https://` start. */
const RAW_HTTPS_URL = /^https:\/\/[^\s\\\u0000-\u001f\u007f-\u009f]+$/;

export function oauthRedirectUrlProblem(value: string): 'oauth.redirect_url_invalid' | null {
  if (value.length === 0 || value.length > OAUTH_REDIRECT_URL_MAX || value.includes('*') || value.includes('#')) {
    return 'oauth.redirect_url_invalid';
  }
  if (!RAW_HTTPS_URL.test(value)) return 'oauth.redirect_url_invalid';
  const authority = value.slice('https://'.length).split(/[/?]/)[0] ?? '';
  if (!/^[a-z0-9.\-[\]:]+$/.test(authority)) return 'oauth.redirect_url_invalid';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'oauth.redirect_url_invalid';
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.host !== authority) return 'oauth.redirect_url_invalid';
  return null;
}

export function oauthAppRequestId(userId: string, name: string): string {
  return `oauth-app:${userId.toLowerCase()}:${name.trim().toLowerCase().replace(/\s+/g, ' ')}`;
}

const redirectUrl = z
  .string()
  .max(OAUTH_REDIRECT_URL_MAX)
  .refine((value) => oauthRedirectUrlProblem(value) === null, 'oauth.redirect_url_invalid');

export const oauthScopeSchema = z
  .string()
  .max(64)
  .regex(/^[a-z0-9_-]+:[a-z0-9_-]+$/);

export const oauthAppNameSchema = z.string().trim().min(2).max(80);

export const oauthRegisterAppInputSchema = z
  .object({
    name: oauthAppNameSchema,
    description: z.string().trim().max(500).optional(),
    logoUrl: redirectUrl.optional(),
    redirectUrls: z.array(redirectUrl).min(1).max(OAUTH_REDIRECT_URLS_MAX),
    scopes: z.array(oauthScopeSchema).min(1).max(40),
    confidential: z.boolean(),
    requestId: z.string().min(1).max(200),
  })
  .strict();
export type OAuthRegisterAppInput = z.infer<typeof oauthRegisterAppInputSchema>;

export const oauthAppSchema = z
  .object({
    id: z.string().guid(),
    clientId: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    logoUrl: z.string().nullable(),
    redirectUrls: z.array(z.string()),
    scopes: z.array(z.string()),
    confidential: z.boolean(),
    status: z.enum(OAUTH_APP_STATUSES),
    createdAt: z.string(),
    secretRolledAt: z.string().nullable(),
  })
  .strict();
export type OAuthApp = z.infer<typeof oauthAppSchema>;

export const oauthRegisterAppOutputSchema = z.object({ app: oauthAppSchema, clientSecret: z.string().nullable() }).strict();
export type OAuthRegisterAppOutput = z.infer<typeof oauthRegisterAppOutputSchema>;

export const oauthListAppsOutputSchema = z.object({ apps: z.array(oauthAppSchema) }).strict();

export const oauthRollSecretInputSchema = z.object({ appId: z.string().guid(), requestId: z.string().min(1).max(200) }).strict();

export const oauthReviewAppInputSchema = z
  .object({ appId: z.string().guid(), decision: z.enum(['approve', 'suspend']), reason: z.string().trim().max(500).optional() })
  .strict();

export const oauthReviewQueueRowSchema = oauthAppSchema.extend({ developerUserId: z.string().guid() }).strict();

export const oauthAuthorizeRequestSchema = z
  .object({
    responseType: z.literal('code'),
    clientId: z.string().min(1).max(100),
    redirectUri: z.string().min(1).max(OAUTH_REDIRECT_URL_MAX),
    scope: z.array(oauthScopeSchema).min(1).max(40),
    state: z.string().min(1).max(OAUTH_STATE_MAX),
    codeChallenge: z.string().regex(OAUTH_CHALLENGE_PATTERN),
    codeChallengeMethod: z.literal('S256'),
  })
  .strict();
export type OAuthAuthorizeRequest = z.infer<typeof oauthAuthorizeRequestSchema>;

export const oauthAuthorizePreviewSchema = z
  .object({
    appName: z.string(),
    appDescription: z.string().nullable(),
    logoUrl: z.string().nullable(),
    developerOwnAccount: z.boolean(),
    scopes: z.array(z.string()),
  })
  .strict();

export const oauthDecideInputSchema = oauthAuthorizeRequestSchema.extend({ decision: z.enum(['allow', 'deny']) }).strict();

export const oauthLifetimesSchema = z
  .object({ codeTtlSeconds: z.number().int().positive().nullable(), accessTokenTtlSeconds: z.number().int().positive().nullable() })
  .strict();
export type OAuthLifetimes = z.infer<typeof oauthLifetimesSchema>;

export const oauthDecideOutputSchema = z.object({ redirectTo: z.string() }).strict();

export const oauthTokenInputSchema = z
  .object({
    grantType: z.literal('authorization_code'),
    code: z.string().min(1).max(200),
    redirectUri: z.string().min(1).max(OAUTH_REDIRECT_URL_MAX),
    clientId: z.string().min(1).max(100),
    codeVerifier: z.string().max(200),
    clientSecret: z.string().max(200).optional(),
  })
  .strict();

export const oauthTokenOutputSchema = z
  .object({
    accessToken: z.string(),
    tokenType: z.literal('Bearer'),
    expiresIn: z.number().int().positive(),
    scope: z.array(z.string()),
  })
  .strict();
