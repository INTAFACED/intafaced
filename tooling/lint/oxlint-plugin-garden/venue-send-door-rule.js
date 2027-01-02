const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\/(test|tests|__tests__|e2e|testing|__fixtures__)\/)/u;
const SERVICE_SRC = /(^|\/)services\/[^/]+\/src\//u;
/** The one place that asks, right before it sends, whether our staff stopped trading, whether the account is frozen and whether this is on its way already. */
const DOOR = 'services/svc-trade/src/venue/user-venue-door.ts';
/** The line to the exchange itself, and the payout of what the exchange owes us: our own account, no order and nobody's money. */
const HOMES = [
  'services/svc-trade/src/venue/http-user-venue.ts',
  'services/svc-trade/src/builder-fee/own-funds-claim.ts',
  'services/svc-trade/src/builder-fee/own-funds-sweep.ts',
];
const VENUE_TYPE = /^(?:(?:Connected)?UserVenue|HttpUserVenue)$/u;
const FIX =
  `hand it to \`UserVenueDoor\` (${DOOR}), with \`prepare\` and \`submit\`: only there does an order meet the stop of our staff, ` +
  'the freeze of its account and the check that it left before';

const WRAPPERS = new Set([
  'AwaitExpression',
  'ChainExpression',
  'ParenthesizedExpression',
  'TSAsExpression',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
]);
const bare = (node) => (node && WRAPPERS.has(node.type) ? bare(node.expression ?? node.argument) : node);
const nameOf = (node) => {
  const n = bare(node);
  if (n?.type === 'Identifier') return n.name;
  return n?.type === 'MemberExpression' && !n.computed ? n.property.name : undefined;
};
/** `door.venue()` and `deps.connect()`: what comes back can be sent to. */
const givesVenue = (node) => {
  const n = bare(node);
  return n?.type === 'CallExpression' && ['venue', 'connect', 'connected'].includes(nameOf(n.callee));
};
const isVenueType = (annotation) => {
  const of = annotation?.typeAnnotation;
  return of?.type === 'TSTypeReference' && VENUE_TYPE.test(of.typeName?.name ?? '');
};

const venueSendDoor = {
  meta: { type: 'problem', docs: { description: 'An order reaches an exchange through one door.' } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    const is = (home) => file === home || file.endsWith(`/${home}`);
    if (TEST_FILE.test(file) || !SERVICE_SRC.test(file) || HOMES.some(is)) return {};
    const venues = new Set();
    const sends = [];
    const isVenue = (node) => {
      const name = nameOf(node);
      return givesVenue(node) || (name !== undefined && (venues.has(name) || (/venue/iu.test(name) && !/door/iu.test(name))));
    };
    return {
      Identifier: (node) => {
        if (isVenueType(node.typeAnnotation)) venues.add(node.name);
      },
      VariableDeclarator: ({ id, init }) => {
        if (id.type === 'Identifier' && givesVenue(init)) venues.add(id.name);
        if (id.type !== 'ObjectPattern') return;
        const submit = id.properties.find((one) => one.type === 'Property' && one.key?.name === 'submit');
        if (submit) sends.push({ node: submit, of: init });
      },
      MemberExpression: (node) => {
        const name = node.computed ? node.property?.value : node.property?.name;
        if (name === 'submit') sends.push({ node, of: node.object });
      },
      'Program:exit': () => {
        const found = sends.filter(({ of }) => isVenue(of));
        // The door has one such line. A second one would be a way around what stands before the first.
        for (const { node } of is(DOOR) ? found.slice(1) : found)
          context.report({ node, message: `This sends straight to the exchange, past everything that can stop it: ${FIX}.` });
      },
    };
  },
};

export const venueSendDoorRules = { 'venue-send-door': venueSendDoor };
