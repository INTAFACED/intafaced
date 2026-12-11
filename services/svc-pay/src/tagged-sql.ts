// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each store reads its own row shape from the rows a query returns
export type TaggedSql = (strings: TemplateStringsArray, ...values: any[]) => Promise<readonly any[]>;
