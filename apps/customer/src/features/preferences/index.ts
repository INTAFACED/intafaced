/**
 * The preferences feature's entry: another feature imports it only from here
 * (`garden/no-cross-feature-import`); a piece it needs that is not listed is exported here first.
 */
export {
  type AccountRecord,
  accountRecordIo,
  type AccountRecordKind,
  type RecordWrite,
  REPLY_UNKNOWN,
  useAccountRecord,
} from './account-record';
