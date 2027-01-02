/** Dollars as Spanish writes them: "$1,500.50" is "US$ 1.500,50". The space between the two doesn't break. Anything without a dollar sign stays as it is. */
export const inDollars = (shown: string): string =>
  shown.replace(/\$([\d.,]*)/g, (_, digits: string) => `US$\u00a0${digits.replace(/[.,]/g, (mark) => (mark === '.' ? ',' : '.'))}`);
