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

const CUSTOMER = /(?:^|\/)apps\/customer\/src\//u;
const DATE_HOME = /(?:^|\/)apps\/customer\/src\/shared\/time\.ts$/u;
const DATE_FORMATTERS = new Set(['localeDate', 'localeTime', 'localeDateTime', 'dateTimeFormatter', 'formatDate']);
const DATE_FIX =
  'the one date form in apps/customer/src/shared/time.ts: stamp (Today, 14:32 / 9 Dec, 08:00), clockTime, dayDate, dayHeading, monthHeading, or <Stamp at={…} />; a key or a file name through dayIn, utcDay or utcMonth';

const isoSlice = (callee) =>
  callee?.type === 'MemberExpression' &&
  !callee.computed &&
  callee.property?.name === 'slice' &&
  callee.object?.type === 'CallExpression' &&
  callee.object.callee?.type === 'MemberExpression' &&
  !callee.object.callee.computed &&
  callee.object.callee.property?.name === 'toISOString';

const noOwnDateForm = {
  meta: {
    type: 'problem',
    docs: { description: 'A customer screen writes a date or a time one way, through shared/time.ts, in the chosen zone (#15595).' },
  },
  create(context) {
    const file = (context.filename ?? context.getFilename()).split('\\').join('/');
    if (!CUSTOMER.test(file) || LEFT_OUT.test(file) || DATE_HOME.test(file)) return {};
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (callee?.type === 'Identifier' && DATE_FORMATTERS.has(callee.name))
          context.report({ node, message: `${callee.name}() writes a date its own way: use ${DATE_FIX}` });
        else if (isoSlice(callee)) context.report({ node, message: `toISOString().slice() cuts a date by hand: use ${DATE_FIX}` });
      },
    };
  },
};

export const localeFormatRules = { 'no-bare-locale-format': noBareLocaleFormat, 'no-own-date-form': noOwnDateForm };
