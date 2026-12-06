// garden/no-bare-locale-format: the customer app and the UI kit write every date, time, number and money figure through
// packages/i18n, in the language the person chose (#9327). A bare `toLocaleString()` takes the browser's language instead,
// and a hand-made `new Intl.NumberFormat(...)` or `Intl.DateTimeFormat(...)` is one more formatter beside the one in
// packages/i18n. The one way: `localeNumber`, `localeDate`, `localeTime`, `localeDateTime`, `numberFormatter` or
// `dateTimeFormatter` from '@intafaced/i18n/display' (the display language by default), or `formatMoney`, `formatNumber`,
// `formatDate` from '@intafaced/i18n' with `displayLocale()`. Tests and the kit's gallery are not judged.
const SCOPE = /(?:^|\/)(?:apps\/customer\/src|packages\/ui\/src)\//u;
const LEFT_OUT = /(?:^|\/)(?:__gallery__|vendor|test|tests|__tests__)\/|\.(?:test|spec|testkit|pw)\.[cm]?[jt]sx?$/u;
const LOCALE_METHODS = new Set(['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']);
const INTL_FORMATS = new Set(['NumberFormat', 'DateTimeFormat', 'RelativeTimeFormat']);
const FIX =
  "from '@intafaced/i18n/display': localeNumber, localeDate, localeTime, localeDateTime, numberFormatter or dateTimeFormatter " +
  '(the language the person chose), or formatMoney / formatNumber / formatDate from @intafaced/i18n with displayLocale()';

const intlFormat = (callee) =>
  callee?.type === 'MemberExpression' &&
  !callee.computed &&
  callee.object?.type === 'Identifier' &&
  callee.object.name === 'Intl' &&
  INTL_FORMATS.has(callee.property?.name)
    ? callee.property.name
    : null;

const noBareLocaleFormat = {
  meta: {
    type: 'problem',
    docs: { description: 'Dates, times, numbers and money are formatted through packages/i18n, in the chosen language.' },
  },
  create(context) {
    const file = (context.filename ?? context.getFilename()).split('\\').join('/');
    if (!SCOPE.test(file) || LEFT_OUT.test(file)) return {};
    const intl = (node) => {
      const name = intlFormat(node.callee);
      if (name) context.report({ node, message: `Intl.${name} made by hand formats outside packages/i18n: use ${FIX}` });
    };
    return {
      NewExpression: intl,
      CallExpression(node) {
        intl(node);
        const callee = node.callee;
        if (callee?.type !== 'MemberExpression' || callee.computed || !LOCALE_METHODS.has(callee.property?.name)) return;
        context.report({
          node,
          message: `${callee.property.name}() formats in the browser's language, not the person's: use ${FIX}`,
        });
      },
    };
  },
};

export const localeFormatRules = { 'no-bare-locale-format': noBareLocaleFormat };
