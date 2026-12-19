import { classifyRefusal, refusalCopy } from './deps';

export const verifyFirst = (code: string): boolean => classifyRefusal(code) === 'verify';

export const balanceRefusal = (code: string) => refusalCopy(code);
