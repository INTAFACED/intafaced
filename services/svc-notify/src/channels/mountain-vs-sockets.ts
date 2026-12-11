import { OUT_OF_APP_CHANNELS, type ChannelId, type OutOfAppChannel } from './channel.js';

export const FANOUT_MOUNTAIN_ID = 'ops.notifications' as const;

export const NOTIFY_CHANNEL_SOCKET_IDS = ['socket.notify-email', 'socket.notify-push', 'socket.notify-sms'] as const;

export type NotifyChannelSocketId = (typeof NOTIFY_CHANNEL_SOCKET_IDS)[number];

export const CHANNEL_TO_SOCKET = {
  email: 'socket.notify-email',
  push: 'socket.notify-push',
  sms: 'socket.notify-sms',
} as const satisfies Record<OutOfAppChannel, NotifyChannelSocketId>;

export const HONEST_GAPS = [
  'gap.class_x_credentials',
  'gap.mountain_not_done_while_ooa_refuse',
  'gap.no_provider_invent',
  'gap.accepted_is_not_delivered',
] as const;

export type HonestGapId = (typeof HONEST_GAPS)[number];

export function socketIdForChannel(channel: ChannelId): NotifyChannelSocketId | null {
  if (channel === 'inapp') return null;
  return CHANNEL_TO_SOCKET[channel];
}

function isNotifyChannelSocketId(value: string): value is NotifyChannelSocketId {
  return (NOTIFY_CHANNEL_SOCKET_IDS as readonly string[]).includes(value);
}

function channelSocketMatrixComplete(): boolean {
  if (OUT_OF_APP_CHANNELS.length !== NOTIFY_CHANNEL_SOCKET_IDS.length) return false;
  const seen = new Set<string>();
  for (const id of OUT_OF_APP_CHANNELS) {
    const sock = CHANNEL_TO_SOCKET[id];
    if (!isNotifyChannelSocketId(sock)) return false;
    if (seen.has(sock)) return false;
    seen.add(sock);
  }
  return seen.size === NOTIFY_CHANNEL_SOCKET_IDS.length;
}

export function mountainDoneForbiddenWhileAllOutOfAppRefuse(allOutOfAppRefuseInDeploy: boolean): boolean {
  return allOutOfAppRefuseInDeploy;
}

export function mountainVsSocketsBoardCard(): {
  readonly mountain: typeof FANOUT_MOUNTAIN_ID;
  readonly sockets: number;
  readonly outOfApp: number;
  readonly gaps: number;
  readonly matrixComplete: boolean;
  readonly inappHasNoSocket: boolean;
} {
  return {
    mountain: FANOUT_MOUNTAIN_ID,
    sockets: NOTIFY_CHANNEL_SOCKET_IDS.length,
    outOfApp: OUT_OF_APP_CHANNELS.length,
    gaps: HONEST_GAPS.length,
    matrixComplete: channelSocketMatrixComplete(),
    inappHasNoSocket: socketIdForChannel('inapp') === null,
  };
}

export function mountainVsSocketsStatusLine(): string {
  const c = mountainVsSocketsBoardCard();
  return (
    `mountain=${c.mountain} sockets=${c.sockets} outOfApp=${c.outOfApp} ` +
    `gaps=${c.gaps} matrix=${c.matrixComplete ? '1' : '0'} inappSocket=${c.inappHasNoSocket ? '0' : '1'}`
  );
}

function parseMountainVsSocketsStatusLine(line: string): {
  readonly mountain: string;
  readonly sockets: number;
  readonly outOfApp: number;
  readonly gaps: number;
  readonly matrix: boolean;
  readonly inappHasSocket: boolean;
} | null {
  const m = line.trim().match(/^mountain=([a-z0-9.]+) sockets=(\d+) outOfApp=(\d+) gaps=(\d+) matrix=([01]) inappSocket=([01])$/);
  if (!m) return null;
  return {
    mountain: m[1]!,
    sockets: Number(m[2]),
    outOfApp: Number(m[3]),
    gaps: Number(m[4]),
    matrix: m[5] === '1',
    inappHasSocket: m[6] === '1',
  };
}

export function mountainVsSocketsStatusLineMatches(): boolean {
  const p = parseMountainVsSocketsStatusLine(mountainVsSocketsStatusLine());
  if (!p) return false;
  const c = mountainVsSocketsBoardCard();
  return (
    p.mountain === c.mountain &&
    p.sockets === c.sockets &&
    p.outOfApp === c.outOfApp &&
    p.gaps === c.gaps &&
    p.matrix === c.matrixComplete &&
    p.inappHasSocket === !c.inappHasNoSocket
  );
}

function mountainVsSocketsExportHeader(): string {
  return 'channel,plane,socket';
}

function mountainVsSocketsExportLines(): readonly string[] {
  return ['inapp,mountain,', ...OUT_OF_APP_CHANNELS.map((id) => `${id},socket,${CHANNEL_TO_SOCKET[id]}`)];
}

export function mountainVsSocketsExportText(): string {
  return [mountainVsSocketsExportHeader(), ...mountainVsSocketsExportLines()].join('\n');
}
