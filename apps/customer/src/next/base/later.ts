/** What the rest of INTAFACED will hold and this app doesn't yet. Whoever asks for it, by an old address or in the search line, reads one plain sentence. */
import type { Place } from './command/rows.ts';

export interface Later {
  readonly title: string;
  readonly words: string;
}
const LATER = {
  agents: { title: 'AI agents', words: 'AI agents aren’t in this app yet.' },
  people: { title: 'Trading with people', words: 'Trading from person to person isn’t in this app yet.' },
  developers: {
    title: 'For developers',
    words: 'The pages for developers aren’t in this app yet. Programs with a key are in your account.',
  },
  'sub-accounts': { title: 'Sub-accounts', words: 'Sub-accounts aren’t in this app yet.' },
  recovery: {
    title: 'New recovery codes',
    words: 'New recovery codes by themselves aren’t in this app yet. You get new ones when you change your authenticator.',
  },
  closing: { title: 'Closing your account', words: 'Closing your account isn’t in this app yet.' },
  verification: { title: 'Verification', words: 'Showing who you are isn’t in this app yet.' },
  support: { title: 'Support', words: 'Writing to Support isn’t in this app yet.' },
  help: { title: 'Help', words: 'Help has no page in this app yet. Ask your question in the search line.' },
  status: { title: 'Is everything working?', words: 'A page that says whether everything works isn’t in this app yet.' },
  fees: { title: 'Fees', words: 'The list of fees isn’t in this app yet. Every review says its fee before you send.' },
  nothing: { title: 'Nothing is here', words: 'There is no page at this address.' },
} as const satisfies Readonly<Record<string, Later>>;
export type LaterId = keyof typeof LATER;

/** What a part of Home names, or null: it names nothing that is still to come. */
export const laterOf = (part: string | undefined): Later | null => (part && Object.hasOwn(LATER, part) ? LATER[part as LaterId] : null);

/** The words people type for them. */
const ALSO: Readonly<Partial<Record<LaterId, string>>> = {
  agents: 'agent bot bots grid automatic trading robot',
  people: 'p2p c2c peer to peer person',
  developers: 'developer api docs webhook webhooks',
  'sub-accounts': 'subaccount subaccounts second account',
  recovery: 'backup codes 2fa',
  closing: 'close my account delete leave remove',
  verification: 'kyc identity verify passport',
  support: 'contact customer service live chat person',
  status: 'down broken outage maintenance',
  fees: 'fee tier maker taker commission',
};
/** They answer in the search line, and only once somebody types their name. */
export const laterPlaces = (tell: (it: Later) => void): Place[] =>
  Object.entries(ALSO).map(([id, also]) => {
    const it = LATER[id as LaterId];
    return { id: `later-${id}`, title: it.title, also, kind: 'later', now: () => 'not here yet', go: () => tell(it) };
  });
