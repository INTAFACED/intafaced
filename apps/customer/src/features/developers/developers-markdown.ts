/**
 * The markdown variant of each written developer page and the docs index for assistants (`/developers/llms.txt`),
 * served as static files beside the app under `/developers/`. They are made from the same English copy and route tables
 * as the pages, at build time (`developers-files.ts`, written by vite.config.ts `developerDocs`), and never committed.
 */
import { REQUEST_SIGN_VERSION } from '@intafaced/contracts/api-keys';
import { AUTH_ERRORS_PATH } from '@intafaced/contracts/auth-errors';
import { TRADE_ERROR_CATALOGUE } from '@intafaced/contracts/trade-errors';
import { spotOrderTypes } from '@intafaced/contracts/spot-order-types';
import { ALGO_API_STATES } from '@intafaced/contracts/trade-call-schemas';
import { deskCopy } from '../../screens/trade/desk/copy';
import { acceptedCells, refusedName } from './trading/order-types-view';
import { tradingApiCopy } from './trading/trading-api-copy';
import { idempotencyCopy } from './idempotency/idempotency-copy';
import { developerSupportCopy } from './support/support-copy';
import { quantApiCopy } from './quant/quant-api-copy';
import { QUANT_API_ENDPOINTS } from './quant/quant-api-endpoints';
import { developersCopy } from './developers-copy';
import { rateLimitsCopy } from './rate-limits/rate-limits-copy';
import { explorerCopy } from './explorer/explorer-copy';
import { EXPLORER_ROUTES } from './explorer/explorer-model';
import { docsCopy } from './developers-docs-copy';
import { causeKey, fixKey, tradeErrorsCopy } from './errors/trade-errors-copy';
import { categoryKey, errorClassCopy, severityKey } from './errors/error-class-copy';
import { connectivityEndpointsLabel, connectivityStateLabel, dataTermLabel } from './developers-labels';
import { AUDIENCES, DATA_PRODUCTS, DATA_TERMS, SECTIONS, connectivityOptions, hostRows, type Section } from './developers-model';
import {
  CALL_COST,
  neverOnAKeyTable,
  PRODUCTS,
  REST_REFERENCE,
  STREAM_DOOR_PATH,
  STREAM_REFERENCE,
  permissionTable,
  routeLine,
  scopeText,
  streamName,
} from './developers-reference';
import { PROTOCOL_GUIDE, STREAM_ENDPOINTS, STREAM_ENDPOINT_PATH } from './developers-streams';

const portal = developersCopy.forLocale('en').t;
const docs = docsCopy.forLocale('en').t;
const limits = rateLimitsCopy.forLocale('en').t;
const explorer = explorerCopy.forLocale('en').t;
const tradeErrors = tradeErrorsCopy.forLocale('en').t;
const errorClass = errorClassCopy.forLocale('en').t;
const trading = tradingApiCopy.forLocale('en').t;
const idem = idempotencyCopy.forLocale('en').t;
const devSupport = developerSupportCopy.forLocale('en').t;
const quantApi = quantApiCopy.forLocale('en').t;
const desk = deskCopy.forLocale('en').t;
const sectionTitle = (id: string) => (portal as (key: string) => string)(`section_${id.replace(/-/g, '_')}`);
const blockerLabel = (id: string) => (portal as (key: string) => string)(`blocker_${id.replace(/-/g, '_')}`);

const table = (head: string[], rows: string[][]) =>
  [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n');
const code = (text: string) => `\`${text}\``;

/** Where a section's page is: its page in this portal, the page it is published at, or what it is waiting on. */
const sectionTarget = (section: Section) =>
  section.page
    ? `/developers/${section.id}`
    : section.published
      ? section.published.href
      : portal('waitsFor', { blocker: blockerLabel(section.id) });

/** Pages of this portal that read live notices an operator publishes, so they have no static markdown variant. */
const LIVE_PAGES = ['status', 'changelog'] as const;

export type DocsPage = { slug: string; title: string; summary: string; body: () => string };

export const DOCS_PAGES: readonly DocsPage[] = [
  {
    slug: 'index',
    title: portal('title'),
    summary: portal('lead'),
    body: () =>
      [
        portal('lead'),
        `## ${portal('accessTitle')}`,
        portal('accessBody'),
        ...AUDIENCES.flatMap((audience) => [
          `## ${portal(`audience_${audience}`)}`,
          portal(`access_${audience}`),
          SECTIONS.filter((section) => section.audience === audience)
            .map((section) => `- ${sectionTitle(section.id)}: ${sectionTarget(section)}`)
            .join('\n'),
        ]),
      ].join('\n\n'),
  },
  {
    slug: 'hosts',
    title: portal('hostsTitle'),
    summary: portal('hostsLead'),
    body: () =>
      [
        portal('hostsPageLead'),
        table(
          [portal('colProtocol'), portal('colEnvironment'), portal('colHost')],
          hostRows().map((row) => [
            portal(`protocol_${row.protocol}`),
            portal(`environment_${row.environment}`),
            row.cell.state === 'set' ? row.cell.host : portal('hostUnset'),
          ]),
        ),
        portal('hostsStaticNote'),
        portal('regionalStaticNote'),
      ].join('\n\n'),
  },
  {
    slug: 'rest',
    title: sectionTitle('rest'),
    summary: docs('restLead'),
    body: () =>
      [
        docs('restLead'),
        (['restUrls', 'restJson', 'restTimes', 'restIds', 'restSymbols', 'restDecimals', 'restErrors'] as const)
          .map((key) => `- ${docs(key)}`)
          .join('\n'),
        docs('restPaging'),
      ].join('\n\n'),
  },
  {
    slug: 'reference',
    title: sectionTitle('reference'),
    summary: docs('referenceLead'),
    body: () =>
      [
        docs('referenceLead'),
        ...PRODUCTS.flatMap((product) => {
          const routes = REST_REFERENCE.filter((route) => route.product === product);
          const streams = STREAM_REFERENCE.filter((stream) => stream.product === product);
          return [
            `## ${docs(`product_${product}`)}`,
            ...(routes.length || streams.length ? [] : [docs('fundingNone')]),
            ...(routes.length
              ? [
                  table(
                    [docs('colRoute'), docs('colName'), docs('colPermission')],
                    routes.map((route) => [
                      code(routeLine(route)),
                      code(route.name) + (route.onlyWithFuturesMatching ? ` · ${docs('onlyWithMatching')}` : ''),
                      route.access === 'public'
                        ? docs('publicRoute', { scope: scopeText(route) })
                        : route.access === 'internal'
                          ? docs('internalRoute')
                          : scopeText(route),
                    ]),
                  ),
                ]
              : []),
            ...(streams.length
              ? [
                  table(
                    [docs('colStream'), docs('colDoor'), docs('colPermission')],
                    streams.map((stream) => [
                      code(streamName(stream)),
                      `${docs(`door_${stream.door}`)} ${code(STREAM_DOOR_PATH[stream.door])}`,
                      stream.private ? docs('privateStream', { scope: 'trade:read' }) : docs('publicStream'),
                    ]),
                  ),
                ]
              : []),
          ];
        }),
        docs('referenceMore'),
        docs('streamsLive'),
      ].join('\n\n'),
  },
  {
    slug: 'permissions',
    title: sectionTitle('permissions'),
    summary: docs('permissionsLead'),
    body: () =>
      [
        docs('permissionsLead'),
        table(
          [docs('colScope'), docs('colEndpoints')],
          [
            ...permissionTable().map((row) => [code(row.scope), row.routes.map((route) => code(routeLine(route))).join(', ')]),
            ...neverOnAKeyTable().map((row) => [
              code(row.scope),
              row.routes.length > 0
                ? `${docs('neverOnKeyStaff')} ${row.routes.map((route) => code(routeLine(route))).join(', ')}`
                : docs('neverOnKey'),
            ]),
          ],
        ),
      ].join('\n\n'),
  },
  {
    // The written part of the rate-limits page; its numbers are the owner's and are read live (DV-limits-01 to 03).
    slug: 'rate-limits',
    title: sectionTitle('rate-limits'),
    summary: limits('lead'),
    body: () =>
      [
        limits('lead'),
        `## ${limits('modelTitle')}`,
        limits('modelBucket'),
        limits('modelCost'),
        limits('modelReplica'),
        limits('liveNumbers'),
        `## ${limits('refusalTitle')}`,
        limits('refusalBody'),
        limits('refusalHeaders'),
        `## ${limits('backoffTitle')}`,
        limits('backoffBody'),
        limits('backoffExample'),
        `## ${limits('formTitle')}`,
        limits('formLead'),
      ].join('\n\n'),
  },
  {
    // The written part of the API explorer (DV-console-01); the explorer itself runs on its page.
    slug: 'explorer',
    title: sectionTitle('explorer'),
    summary: explorer('lead'),
    body: () =>
      [
        explorer('lead'),
        ...EXPLORER_ROUTES.map((route) => `- ${explorer(`route.${route.id}`)}: ${code(`${route.method} ${route.path.split('?')[0]}`)}`),
        explorer('keyHint'),
      ].join('\n\n'),
  },
  {
    slug: 'openapi',
    title: sectionTitle('openapi'),
    summary: docs('openapiLead'),
    body: () =>
      [
        docs('openapiLead'),
        `- ${docs('openapiDownload')}: /developers/openapi.json`,
        `- ${docs('collectionDownload')}: /developers/collection.json`,
        docs('openapiCost', { cost: CALL_COST }),
        docs('openapiHosts'),
      ].join('\n\n'),
  },
  {
    slug: 'quickstart',
    title: sectionTitle('quickstart'),
    summary: docs('quickstartLead'),
    body: () =>
      [
        docs('quickstartLead'),
        [
          `1. ${docs('stepAccount')}: ${docs('stepAccountBody')}`,
          `2. ${docs('stepKey')}: ${docs('stepKeyBody')}`,
          `3. ${docs('stepClock')}: ${docs('stepClockBody')} ${docs('clockHow')} ${docs('clockWindowLive')}`,
          `4. ${docs('stepCall')}: ${docs('stepCallBody')}`,
        ].join('\n'),
      ].join('\n\n'),
  },
  {
    slug: 'authentication',
    title: sectionTitle('authentication'),
    summary: docs('authLead'),
    body: () =>
      [
        docs('authLead'),
        `## ${docs('authKeyTitle')}`,
        docs('authKeyBody'),
        `## ${docs('authSignTitle')}`,
        docs('authSignBody'),
        [
          `1. ${docs('authLineVersion', { version: REQUEST_SIGN_VERSION })}`,
          `2. ${docs('authLineMethod')}`,
          `3. ${docs('authLinePath')}`,
          `4. ${docs('authLineTimestamp')}`,
          `5. ${docs('authLineNonce')}`,
          `6. ${docs('authLineBody')}`,
        ].join('\n'),
        `## ${docs('authWindowTitle')}`,
        `${docs('authRefusals')} ${docs('authPolicyRead')}`,
        `- ${docs('authErrorsLink')}: /developers/errors/auth`,
      ].join('\n\n'),
  },
  {
    slug: 'errors',
    title: sectionTitle('errors'),
    summary: tradeErrors('lead'),
    body: () =>
      [
        tradeErrors('lead'),
        `## ${tradeErrors('tableTitle')}`,
        table(
          [
            tradeErrors('colCode'),
            tradeErrors('colStatus'),
            tradeErrors('colDetail'),
            errorClass('colSeverity'),
            errorClass('colCategory'),
            tradeErrors('colCause'),
            tradeErrors('colFix'),
          ],
          TRADE_ERROR_CATALOGUE.map((entry) => [
            code(entry.code),
            String(entry.status),
            code(entry.intafacedCode),
            errorClass(severityKey(entry.severity)),
            errorClass(categoryKey(entry.category)),
            tradeErrors(causeKey(entry.cause)),
            tradeErrors(fixKey(entry.cause)),
          ]),
        ),
        `- ${tradeErrors('authLink')}: ${AUTH_ERRORS_PATH}`,
      ].join('\n\n'),
  },
  {
    slug: 'connectivity',
    title: sectionTitle('connectivity'),
    summary: docs('connectivityLead'),
    body: () =>
      [
        docs('connectivityLead'),
        table(
          [docs('colOption'), docs('colStatus'), docs('colEndpoints2')],
          connectivityOptions().map(({ option, state, hosts }) => [
            docs(`option_${option}`),
            connectivityStateLabel(docs, state),
            [
              connectivityEndpointsLabel(docs, option),
              ...hosts.map(
                ({ protocol, cell }) =>
                  `${portal(`protocol_${protocol}`)}: ${cell.state === 'set' ? code(cell.host) : portal('hostUnset')}`,
              ),
            ].join('; '),
          ]),
        ),
        portal('hostsStaticNote'),
        `## ${docs('timeTitle')}`,
        `${docs('timeLead')} ${docs('clockHow')}`,
      ].join('\n\n'),
  },
  {
    slug: 'data-terms',
    title: sectionTitle('data-terms'),
    summary: docs('dataTermsLead'),
    body: () =>
      [
        docs('dataTermsLead'),
        portal('termsStaticNote'),
        table(
          [docs('colProduct'), ...DATA_TERMS.map((term) => dataTermLabel(docs, term))],
          DATA_PRODUCTS.map((product) => [docs(`product_${product}`), ...DATA_TERMS.map(() => docs('termUnset'))]),
        ),
      ].join('\n\n'),
  },
  {
    slug: 'order-types',
    title: sectionTitle('order-types'),
    summary: trading('typesLead'),
    body: () => {
      const types = spotOrderTypes();
      const rows = types.accepted.map((row) => ({ row, cells: acceptedCells(row, trading, desk) }));
      return [
        trading('typesLead'),
        trading('typesStaticNote'),
        `## ${trading('typesTitle')}`,
        table(
          [trading('colType'), trading('colBodyType'), trading('colFields'), trading('colTif'), trading('colNote')],
          rows.map(({ cells }) => [
            cells.name,
            code(cells.bodyType),
            cells.fields ? code(cells.fields) : trading('noFields'),
            cells.timeInForce,
            cells.note,
          ]),
        ),
        `## ${trading('exampleTitle')}`,
        ...rows.map(({ cells }) => `### ${cells.name}\n\n\`\`\`json\n${cells.example}\n\`\`\``),
        `## ${trading('refusedTitle')}`,
        trading('refusedLead'),
        table(
          [trading('colType'), trading('colCode')],
          types.refused.map((row) => [refusedName(row, desk), code(row.code)]),
        ),
        `## ${trading('algoTitle')}`,
        trading('algoLead'),
        table(
          [trading('colState'), trading('colMeaning')],
          ALGO_API_STATES.map((state) => [code(state), trading(`state_${state}`)]),
        ),
        trading('algoAmend'),
      ].join('\n\n');
    },
  },
  {
    slug: 'bot-policy',
    title: sectionTitle('bot-policy'),
    summary: trading('botLead'),
    body: () => [trading('botLead'), trading('botStaticNote')].join('\n\n'),
  },
  {
    slug: 'websocket',
    title: sectionTitle('websocket'),
    summary: docs('wsLead'),
    body: () =>
      [
        docs('wsLead'),
        docs('wsStaticNote'),
        `## ${docs('wsEndpointsTitle')}`,
        table(
          [docs('colEndpoint'), docs('colPath')],
          STREAM_ENDPOINTS.map((endpoint) => [docs(`wsEndpoint_${endpoint}`), code(STREAM_ENDPOINT_PATH[endpoint])]),
        ),
        docs('wsFailover'),
        `## ${docs('wsMessagesTitle')}`,
        `${docs('wsUnknown')} ${docs('wsUnknownMore')}`,
        `## ${docs('wsGuideTable')}`,
        table(
          [docs('colProtocolName'), docs('colUseFor'), docs('colOwner')],
          PROTOCOL_GUIDE.map(({ protocol, module }) => [
            docs(`guide_${protocol}`),
            docs(`guide_${protocol}_use`),
            docs('ownedBy', { module }),
          ]),
        ),
      ].join('\n\n'),
  },
  {
    slug: 'idempotency',
    title: sectionTitle('idempotency'),
    summary: idem('lead'),
    body: () =>
      [
        idem('lead'),
        `## ${idem('rulesTitle')}`,
        [idem('rulePrepare'), idem('ruleSubmit'), idem('ruleReplay'), idem('ruleConflict'), idem('ruleInProgress')]
          .map((rule, i) => `${i + 1}. ${rule}`)
          .join('\n'),
        `## ${idem('finalTitle')}`,
        idem('finalBody'),
        idem('finalRetry'),
        `## ${idem('listTitle')}`,
        idem('listBody'),
        idem('listMax'),
      ].join('\n\n'),
  },
  {
    slug: 'support',
    title: sectionTitle('support'),
    summary: devSupport('lead'),
    body: () =>
      [
        devSupport('lead'),
        `## ${devSupport('sendTitle')}`,
        [devSupport('sendRequestId'), devSupport('sendWhen'), devSupport('sendCall'), devSupport('sendAddress'), devSupport('sendHeaders')]
          .map((line) => `- ${line}`)
          .join('\n'),
        `## ${devSupport('neverTitle')}`,
        devSupport('neverKey'),
        // The contacts are the owner's live settings: the page reads them, so the file names the page instead of a copy.
        `## ${devSupport('contactsTitle')}`,
        '[/developers/support](/developers/support)',
        `## ${devSupport('ticketTitle')}`,
        devSupport('ticketBody'),
      ].join('\n\n'),
  },
  {
    slug: 'quant',
    title: sectionTitle('quant'),
    summary: quantApi('lead'),
    body: () =>
      [
        quantApi('lead'),
        `## ${quantApi('keyTitle')}`,
        quantApi('keyBody'),
        `## ${quantApi('endpointsTitle')}`,
        quantApi('endpointsLead'),
        table(
          [quantApi('colMethod'), quantApi('colPath'), quantApi('colScope'), quantApi('colWhat')],
          QUANT_API_ENDPOINTS.map((row) => [row.method, code(row.path), code(row.scope), (quantApi as (key: string) => string)(row.what)]),
        ),
        `## ${quantApi('pyTitle')}`,
        quantApi('pyBody'),
        quantApi('pyInstall'),
        `## ${quantApi('idemTitle')}`,
        quantApi('idemBody'),
        `## ${quantApi('noDeployTitle')}`,
        quantApi('noDeployBody'),
        `## ${quantApi('rulesTitle')}`,
        quantApi('rulesBody'),
      ].join('\n\n'),
  },
];

export const markdownOf = (page: DocsPage) => `# ${page.title}\n\n${page.body()}\n`;

/**
 * The docs index for assistants: each written page once, by its markdown variant; the live pages, which read published
 * notices and so have no static variant; every other section where it is published or what it waits for; then the
 * machine-readable files.
 */
export function llmsTxt(): string {
  return [
    `# ${portal('title')}`,
    `> ${portal('lead')}`,
    '## Pages',
    DOCS_PAGES.slice(1).map((page) => `- [${page.title}](/developers/${page.slug}.md): ${page.summary}`).join('\n'),
    '## Live pages',
    LIVE_PAGES.map((id) => `- [${sectionTitle(id)}](/developers/${id})`).join('\n'),
    '## Other sections',
    SECTIONS.filter((section) => !section.page)
      .map((section) => `- ${sectionTitle(section.id)}: ${sectionTarget(section)}`)
      .join('\n'),
    '## Files',
    [
      `- [OpenAPI](/developers/openapi.json): ${docs('openapiCost', { cost: CALL_COST })}`,
      `- [Collection](/developers/collection.json): ${docs('openapiHosts')}`,
    ].join('\n'),
    '',
  ].join('\n\n');
}
