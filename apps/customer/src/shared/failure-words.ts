import { isServiceNotConnected, isVerifyFirst, type ApiResult } from './api';
import { uiCopy, uiMessage } from './ui-copy';
import { refusalCopy } from '../data/refusals';
import { classifyRefusal, type RefusalKind } from '../data/refusal-codes';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

const SETTLED_KINDS: ReadonlySet<RefusalKind> = new Set([
  'spaceLocked',
  'screening',
  'region',
  'verify',
  'convertSpreadUnset',
  'slippageCapUnset',
  'protectionUnset',
  'priceBandUnset',
  'openOrdersCapUnset',
  'minNotionalUnset',
  'noBook',
  'marketNotOpen',
  'marketHalted',
  'stepUp',
  'mfaRequired',
  'noPermission',
  'orderTypeUnsupported',
  'marketLimitOnly',
  'marketCancelOnly',
  'marketPostOnly',
  'optionUnsupported',
  'accountOnHold',
  'tradingOnHold',
  'frozenByYou',
  'notFound',
  'notSetUp',
  'feeScheduleUnset',
  'algoSchedulerOff',
]);
export function canTryAgain(result: Extract<ApiResult<unknown>, { ok: false }>): boolean {
  if (result.reason === 'uncertain' || result.reason === 'unauthorized') return false;
  if (isServiceNotConnected(result.code)) return false;
  if (result.reason === 'unreachable' || result.reason === 'invalid_response' || result.reason === 'aborted') return true;
  if (result.code && /_(unavailable|stale|unknown)$/.test(result.code)) return true;
  if (result.reason === 'forbidden' || result.reason === 'not_mounted' || result.reason === 'not_supported') return false;
  return !SETTLED_KINDS.has(classifyRefusal(result.code));
}
export const RAW_CODE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/i;
const EMBEDDED_KEY = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)*\.[a-z][a-z0-9]*(?:_[a-z0-9]+)*\b/gi;
export function embeddedKey(message: string): string | undefined {
  return message.match(EMBEDDED_KEY)?.find((key) => key.includes('_'));
}
export function failureRawCode(result: Extract<ApiResult<unknown>, { ok: false }>): string | undefined {
  return RAW_CODE.test(result.message.trim()) ? result.message.trim() : result.code ? embeddedKey(result.message) : undefined;
}

export interface FailureWords {
  alert: boolean;
  title: string;
  body: string;
  bodyLang?: string;
  action?: { label: string; href: string };
  reference?: string;
  retry?: string;
}

export interface FailureNoteWords {
  title: string;
  titleLang?: string;
  body: string;
  bodyLang?: string;
  action?: { label: string; href: string };
  reference?: string;
  role: 'alert' | 'status';
  retry: boolean;
  retryLabel: string;
}

type Copy = ReturnType<typeof uiCopy.useCopy>;

function wordsOf({ t, languageFor, requestedLocale }: Copy, result: Failed, canRetry: boolean): FailureWords {
  if (isServiceNotConnected(result.code)) return { alert: false, title: t('not_mounted'), body: t('serviceNotConnected') };
  if (isVerifyFirst(result))
    return { alert: false, title: t('verifyFirstTitle'), body: t('verifyFirst'), action: { label: t('verifyNow'), href: '/verification' } };
  const retry = canRetry && canTryAgain(result) ? t('retry') : undefined;
  const rawCode = failureRawCode(result);
  if (rawCode && !result.messageCopy) {
    const words = refusalCopy(result.code ?? rawCode);
    const uncertain = result.reason === 'uncertain';
    return {
      alert: uncertain,
      title: uncertain ? t('uncertain') : words.title,
      body: uncertain ? t('gatewayUncertain') : words.body,
      ...(!uncertain && words.action ? { action: words.action } : {}),
      ...(words.reference ? { reference: words.reference } : {}),
      ...(retry ? { retry } : {}),
    };
  }
  const unauthorized = result.reason === 'unauthorized';
  return {
    alert: result.reason === 'uncertain',
    title: t(result.reason),
    body: result.messageCopy ? uiMessage(result.messageCopy, requestedLocale) : result.message,
    ...(result.messageCopy ? { bodyLang: languageFor(result.messageCopy.key) } : {}),
    ...(unauthorized
      ? { action: { label: t('signIn'), href: `/login?redirect=${encodeURIComponent(location.pathname + location.search)}` } }
      : retry
        ? { retry }
        : {}),
  };
}

function titleKey(result: Failed): Parameters<Copy['languageFor']>[0] | undefined {
  if (isServiceNotConnected(result.code)) return 'not_mounted';
  if (isVerifyFirst(result)) return 'verifyFirstTitle';
  if (failureRawCode(result) && !result.messageCopy) return result.reason === 'uncertain' ? 'uncertain' : undefined;
  return result.reason;
}

function noteWordsOf(copy: Copy, result: Failed): FailureNoteWords {
  const { alert, retry, ...words } = wordsOf(copy, result, true);
  const key = titleKey(result);
  return {
    ...words,
    ...(key ? { titleLang: copy.languageFor(key) } : {}),
    role: alert ? 'alert' : 'status',
    retry: retry !== undefined,
    retryLabel: copy.t('retry'),
  };
}

export function useFailureWords(): (result: Failed) => FailureNoteWords;
export function useFailureWords(result: Failed, canRetry: boolean): FailureWords;
export function useFailureWords(result?: Failed, canRetry = false): FailureWords | ((result: Failed) => FailureNoteWords) {
  const copy = uiCopy.useCopy();
  if (result === undefined) return (failed) => noteWordsOf(copy, failed);
  return wordsOf(copy, result, canRetry);
}
