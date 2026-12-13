import { classifyRefusal, refusalCopy } from './deps';

export function balanceRefusal(code: string) {
  const copy = refusalCopy(code);
  return classifyRefusal(code) === 'verify' ? { ...copy, reference: undefined } : copy;
}
