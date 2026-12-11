export const TEST_BUILD_BANNER_ID = 'local-test-stack-banner';

const read = (doc: Pick<Document, 'getElementById'> | undefined): boolean => Boolean(doc?.getElementById(TEST_BUILD_BANNER_ID));

let served: boolean | undefined;

export function isTestBuild(doc?: Pick<Document, 'getElementById'>): boolean {
  if (doc) return read(doc);
  return (served ??= read(globalThis.document));
}
