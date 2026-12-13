import type postgres from 'postgres';

export type TaggedSql = (strings: TemplateStringsArray, ...values: postgres.ParameterOrFragment<never>[]) => Promise<readonly unknown[]>;
