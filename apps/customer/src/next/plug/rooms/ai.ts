export interface Connector {
  matching(publicCode: string): string;
  download(invite: string): boolean;
}
