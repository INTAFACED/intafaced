export const treasuryToken = (holder: string): string => `h.${Buffer.from(JSON.stringify({ userId: holder })).toString('base64url')}.s`;
