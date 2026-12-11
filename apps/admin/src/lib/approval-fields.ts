export const REASON_MIN = 12;
export const REASON_MAX = 500;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const CASE_REF = /^[\x21-\x7e](?:[\x20-\x7e]{0,126}[\x21-\x7e])?$/;
export const NETWORK_ID = /^[A-Za-z0-9_-]{1,32}$/;
export const DEPOSIT_ADDRESS = /^\S{1,256}$/;
export const METADATA_KEY = /^[a-z][a-z0-9_.:-]{0,63}$/;
