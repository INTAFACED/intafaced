import type { Server } from 'node:http';
export function createPushGatewayServer(of: {
  secrets: { publicKey: string; privateKey: string; token: string; subject: string };
  sendPush?: (push: { subscription: { endpoint: string }; wirePayload: unknown }) => Promise<{ ok: boolean; status: number; id?: string }>;
}): Server;
