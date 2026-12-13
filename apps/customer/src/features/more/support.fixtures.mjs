const owner = '00000000-0000-4000-8000-000000000001';
const RANI = '5a7c1b20-1111-4111-8111-000000000001';
const guid = (tail) => `7a2e4821-0000-4000-8000-${String(tail).padStart(12, '0')}`;
const today = (time, back = 0) => {
  const [hour, minute] = time.split(':').map(Number);
  const at = new Date(Date.now() - back * 86_400_000);
  at.setUTCHours(hour, minute, 0, 0);
  return at.toISOString();
};

const REQUEST = {
  waiting: guid(1),
  solved: '5b6d4821-0000-4000-8000-000000000002',
  old: '3f8d4821-0000-4000-8000-000000000003',
};

const requests = () => [
  {
    id: REQUEST.waiting,
    userId: owner,
    category: 'deposit_withdraw',
    subject: 'Deposit not showing',
    body: 'TEST I deposited 2,000 USDC from my wallet at 09:32. My trading account still shows 5,520.52 USDC.',
    status: 'pending',
    customerStatus: 'awaiting_reply',
    assigneeId: RANI,
    createdAt: today('09:40'),
    updatedAt: today('10:04'),
  },
  {
    id: REQUEST.solved,
    userId: owner,
    category: 'trading',
    subject: 'BTC-PERP long closed early',
    body: 'TEST My BTC-PERP long closed at 44,980.00. My stop was at 44,500.00, so why did it close higher?',
    status: 'resolved',
    customerStatus: 'solved',
    assigneeId: RANI,
    createdAt: today('09:47', 1),
    updatedAt: today('10:12', 1),
  },
  {
    id: REQUEST.old,
    userId: owner,
    category: 'account',
    subject: 'Change the email on my account',
    body: 'TEST I have a new email address.',
    status: 'closed',
    customerStatus: 'solved',
    assigneeId: RANI,
    createdAt: today('08:10', 13),
    updatedAt: today('11:20', 12),
  },
];

const COMMENTS = {
  [REQUEST.waiting]: () => [
    [
      today('10:04'),
      'TEST Thanks for writing. The deposit landed on the venue at 09:33, and your trading account reads 7,520.52 USDC now.\n\nCould you send a screenshot of the screen that showed the old figure? Then we can check why it did not refresh.',
    ],
  ],
  [REQUEST.solved]: () => [
    [
      today('10:10', 1),
      'TEST It was the liquidation price, not your stop. At 10x on isolated margin, your liquidation price was 44,982.40, above the stop.',
    ],
  ],
};

const found = (ticketId) => {
  const row = requests().find(({ id }) => id === ticketId);
  if (!row) throw new Error(`no TEST request ${ticketId}`);
  return row;
};

const event = (ticketId, sequence, occurredAt, more) => ({
  id: guid(`${ticketId.slice(0, 4).replace(/[^0-9]/g, '')}${sequence}00`),
  ticketId,
  sequence,
  actorId: sequence === 1 ? owner : RANI,
  actorRole: sequence === 1 ? 'user' : 'operator',
  fromStatus: null,
  toStatus: null,
  note: null,
  occurredAt,
  ...more,
});

export const supportCalls = {
  'support:searchKb': () =>
    [
      ['kb-deposit-withdraw-honest', 'deposit_withdraw'],
      ['kb-orders-status', 'orders_status'],
      ['kb-account-access', 'account_access'],
    ].map(([id, key]) => ({
      id,
      titleKey: `support.kb.${key}.title`,
      bodyKey: `support.kb.${key}.body`,
      version: 1,
      revision: 1,
      published: true,
    })),
  'support:listMine': () => requests(),
  'support:get': ({ ticketId }) => found(ticketId),
  'support:listComments': ({ ticketId }) =>
    (COMMENTS[found(ticketId).id]?.() ?? []).map(([createdAt, body], index) => ({
      id: guid(`${ticketId.slice(0, 1)}${index}9`),
      ticketId,
      authorId: RANI,
      authorRole: 'operator',
      visibility: 'public',
      body,
      createdAt,
    })),
  'support:events': ({ ticketId }) => {
    const { createdAt, updatedAt, status } = found(ticketId);
    const picked = new Date(Date.parse(createdAt) + 18 * 60_000).toISOString();
    return [
      event(ticketId, 1, createdAt, { kind: 'opened' }),
      event(ticketId, 2, picked, { kind: 'assigned' }),
      ...(status === 'pending' ? [] : [event(ticketId, 3, updatedAt, { kind: 'status_changed', fromStatus: 'open', toStatus: status })]),
    ];
  },
  'support:requestTeam': ({ ticketId }) => [{ id: found(ticketId).assigneeId, name: 'Rani' }],
  'support:myLinkedRecords': ({ ticketId }) => {
    const { id, createdAt } = found(ticketId);
    const record = (kind, at, asset, amount, side = null) => [
      { kind, recordId: `TEST-${kind}-1`, linkedAt: createdAt, facts: { at, state: 'done', asset, amount, side } },
    ];
    if (id === REQUEST.waiting) return record('deposit', today('09:33'), 'USDC', '2000');
    return id === REQUEST.solved ? record('order', today('09:31', 1), 'BTC-PERP', '0.05', 'sell') : [];
  },
  'support:ticketAttachments': ({ ticketId }) =>
    found(ticketId).id === REQUEST.solved
      ? [
          {
            id: guid(77),
            ticketId,
            ownerId: owner,
            name: 'desk-close.png',
            contentType: 'image/png',
            byteLength: 421_888,
            scanState: 'clean',
            uploadedBy: null,
            createdAt: today('09:48', 1),
          },
        ]
      : [],
  'support:myTicketProperties': ({ ticketId }) => ({
    status: 'ok',
    priority: { value: null },
    ticketType: { value: found(ticketId).id === REQUEST.solved ? 'question' : 'problem' },
  }),
  'support:readAccess': ({ ticketId }) => ({ ticketId, grant: null, reads: [] }),
  'support:rating': () => null,
  'support:ratedMine': () => [],
  'support:attachmentLimits': () => ({
    maxBytes: 10_485_760,
    maxCount: 5,
    allowedTypes: ['image/png', 'image/jpeg', 'application/pdf'],
    missing: null,
    revision: 1,
    updatedAt: today('08:00', 30),
  }),
};
