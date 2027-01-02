/** The running code of a service. */
const SERVICE = /(^|\/)services\/[^/]+\/src\//u;
/** Older services that don't use the kit's log yet. A name leaves this list and never comes onto it. */
const NOT_YET = /(^|\/)services\/svc-(edge|identity|notify|ops|support|trade|ws)\//u;
const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\/(test|tests|__tests__|e2e|testing|__fixtures__)\/)/u;
const LOG_METHODS = new Set(['info', 'warn', 'error', 'fatal', 'debug', 'trace']);
const LOGGER = /^(log|logger)$/u;
const CAUGHT = /^(e|err|error|cause|reason|why)$/u;

const WRAPPERS = new Set(['ChainExpression', 'TSNonNullExpression', 'TSAsExpression', 'TSSatisfiesExpression', 'ParenthesizedExpression']);
const plain = (node) => (node && WRAPPERS.has(node.type) ? plain(node.expression) : node);
const nameOf = (node) => {
  const n = plain(node);
  if (n?.type === 'Identifier') return n.name;
  return n?.type === 'MemberExpression' && !n.computed ? n.property.name : undefined;
};
const keyOf = (property) => (property.type === 'Property' ? (property.key.name ?? property.key.value) : undefined);
const valueOf = (object, key) => object.properties.find((property) => keyOf(property) === key)?.value;
const isLogged = (node) => nameOf(node) === 'logged';
/** `logged` itself, `...logged`, or `err: logged.err`. */
const keepsHosts = (node) => {
  const serializers = plain(node);
  if (isLogged(serializers)) return true;
  if (serializers?.type !== 'ObjectExpression') return false;
  const err = plain(valueOf(serializers, 'err'));
  if (err) return err.type === 'MemberExpression' && nameOf(err) === 'err' && isLogged(err.object);
  return serializers.properties.some((property) => property.type === 'SpreadElement' && isLogged(property.argument));
};
/** The loggers an expression can give: both sides of a choice. */
const loggersIn = (node) => {
  const n = plain(node);
  if (n?.type === 'ConditionalExpression') return [...loggersIn(n.consequent), ...loggersIn(n.alternate)];
  return n ? [n] : [];
};
/** `String(err)`, `err.message`, `err.stack` and `${err}`, anywhere in what goes to the log but not inside a call that may clean it. */
const ownWords = (node) => {
  const n = plain(node);
  if (!n || typeof n !== 'object') return undefined;
  const isCaught = (one) => CAUGHT.test(plain(one)?.type === 'Identifier' ? plain(one).name : '');
  switch (n.type) {
    case 'CallExpression': {
      if (nameOf(n.callee) === 'String' && isCaught(n.arguments[0])) return n;
      const callee = plain(n.callee);
      return callee?.type === 'MemberExpression' ? ownWords(callee.object) : undefined;
    }
    case 'MemberExpression':
      return ['message', 'stack'].includes(nameOf(n)) && isCaught(n.object) ? n : undefined;
    case 'TemplateLiteral':
      return n.expressions.find(isCaught) ?? n.expressions.map(ownWords).find(Boolean);
    case 'ConditionalExpression':
      return ownWords(n.consequent) ?? ownWords(n.alternate);
    case 'LogicalExpression':
    case 'BinaryExpression':
      return ownWords(n.left) ?? ownWords(n.right);
    case 'ObjectExpression':
      return n.properties.map((property) => ownWords(property.type === 'Property' ? property.value : property.argument)).find(Boolean);
    default:
      return undefined;
  }
};

const logNamesHostsOnly = {
  meta: { type: 'problem', docs: { description: "A service's log names an address by its host alone." } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!SERVICE.test(file) || NOT_YET.test(file) || TEST_FILE.test(file)) return {};
    return {
      CallExpression(node) {
        const callee = plain(node.callee);
        if (callee?.type === 'Identifier' && /^fastify$/iu.test(callee.name)) {
          const options = plain(node.arguments[0]);
          if (options?.type !== 'ObjectExpression') return;
          for (const logger of loggersIn(valueOf(options, 'logger'))) {
            if (logger.type === 'Literal' && logger.value === false) continue;
            if (logger.type === 'ObjectExpression' && keepsHosts(valueOf(logger, 'serializers'))) continue;
            context.report({
              node: logger,
              message:
                "This log writes an error with the whole address it asked, and that is often a key. Give it `serializers: logged` from '@intafaced/feature-kit' (or `err: logged.err` beside your own `req`).",
            });
          }
          return;
        }
        if (callee?.type !== 'MemberExpression' || !LOG_METHODS.has(nameOf(callee)) || !LOGGER.test(nameOf(callee.object) ?? '')) return;
        for (const argument of node.arguments) {
          const found = ownWords(argument);
          if (!found) continue;
          context.report({
            node: found,
            message:
              "An error's own words name the whole address it asked. Log `{ err }`, or `messageOf(err)` from '@intafaced/feature-kit' where the text has to be short.",
          });
          return;
        }
      },
    };
  },
};

export const logHostRules = { 'log-names-hosts-only': logNamesHostsOnly };
