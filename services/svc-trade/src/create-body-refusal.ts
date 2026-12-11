import { tradeErrorDocsLink } from '@intafaced/contracts/trade-errors';
import { invalidOrder, type CcxtErrorBody } from './ccxt-errors.js';

export interface CreateBodyRefusal extends CcxtErrorBody {
  docs: string;
  errors: Array<{ field: string; message: string }>;
  issues: Array<{ path: ReadonlyArray<PropertyKey>; message: string }>;
}

type Issue = { path: ReadonlyArray<PropertyKey>; message: string };

function errorDocsLink(intafacedCode: string): string {
  return tradeErrorDocsLink(intafacedCode);
}

function fieldOf(path: ReadonlyArray<PropertyKey>): string {
  return path.length === 0 ? 'body' : path.map(String).join('.');
}

const FIELD_CODES: Readonly<Record<string, { code: string; message: string }>> = {
  tag: { code: 'trade.invalid_tag', message: 'tag must be 1 to 16 characters' },
};

export function createBodyRefusal(error: { issues: ReadonlyArray<Issue> }, fallback: string): CreateBodyRefusal {
  const issues: Issue[] = [...error.issues];

  const errors: Array<{ field: string; message: string }> = [];
  const seen = new Set<string>();
  for (const issue of issues) {
    const field = fieldOf(issue.path);
    if (seen.has(field)) continue;
    seen.add(field);
    errors.push({ field, message: issue.message });
  }

  const only = errors.length === 1 ? errors[0]! : null;
  const specific = only ? FIELD_CODES[only.field] : undefined;
  const typed = specific
    ? invalidOrder(specific.message, specific.code).body
    : invalidOrder(
        only
          ? only.message
          : errors.length > 1
            ? `${errors.length} fields are invalid: ${errors.map((e) => e.field).join(', ')}`
            : fallback,
      ).body;
  const intafacedCode = typed.intafacedCode ?? 'trade.validation_failed';

  return {
    ...typed,
    intafacedCode,
    docs: errorDocsLink(intafacedCode),
    errors,
    issues: issues.map((issue) => ({ path: issue.path, message: issue.message })),
  };
}
