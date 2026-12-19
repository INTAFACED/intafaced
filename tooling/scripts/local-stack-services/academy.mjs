import { ACADEMY_REFUND_SIGNER_URL, ACADEMY_TEST_RECEIVER, TEST_CHAIN_ID } from '../local-test-chain.mjs';
import { VIDEO_STORE_ACCESS_KEY, VIDEO_STORE_BUCKET, VIDEO_STORE_REGION } from '../local-video-store.mjs';

const videoStorage = ({ secrets, urlOf }) =>
  process.env.LOCAL_STACK_ACADEMY_VIDEO_STORAGE === 'off'
    ? {}
    : {
        ACADEMY_VIDEO_S3_ENDPOINT: urlOf('video-store'),
        ACADEMY_VIDEO_S3_BUCKET: VIDEO_STORE_BUCKET,
        ACADEMY_VIDEO_S3_ACCESS_KEY: VIDEO_STORE_ACCESS_KEY,
        ACADEMY_VIDEO_S3_SECRET_KEY: secrets.academyVideoStore,
        ACADEMY_VIDEO_S3_REGION: VIDEO_STORE_REGION,
        ACADEMY_VIDEO_URL_TTL_SECONDS: '300',
        ACADEMY_VIDEO_MIN_TIER: 'none',
        ACADEMY_VIDEO_MIN_STAKE: '0',
        ACADEMY_VIDEO_WATCH_THRESHOLD_SECONDS: '4',
        ACADEMY_VIDEO_POSITION_SAVE_SECONDS: '2',
      };

const outlineLimits = () =>
  process.env.LOCAL_STACK_ACADEMY_OUTLINE_LIMITS === 'off' ? {} : { ACADEMY_OUTLINE_MAX_SECTIONS: '20', ACADEMY_OUTLINE_MAX_ITEMS: '200' };

const importLimit = () => (process.env.LOCAL_STACK_ACADEMY_IMPORT_LIMIT === 'off' ? {} : { ACADEMY_LESSON_IMPORT_MAX_BYTES: '8192' });

const uploadLimits = () =>
  process.env.LOCAL_STACK_ACADEMY_UPLOAD_LIMITS === 'off'
    ? {}
    : {
        ACADEMY_UPLOAD_MAX_BYTES: '1048576',
        ACADEMY_UPLOAD_VIDEO_TYPES: 'video/webm',
        ACADEMY_UPLOAD_HANDOUT_TYPES: 'application/pdf,image/png',
      };

const topicsLimit = () => (process.env.LOCAL_STACK_ACADEMY_TOPICS_LIMIT === 'off' ? {} : { ACADEMY_TOPICS_LIST_LIMIT: '100' });

const grantAuditPage = () => (process.env.LOCAL_STACK_ACADEMY_GRANT_AUDIT === 'off' ? {} : { ACADEMY_GRANT_AUDIT_PAGE_SIZE: '50' });

const graderLease = () => (process.env.LOCAL_STACK_ACADEMY_GRADER_LEASE === 'off' ? {} : { ACADEMY_GRADER_LEASE_SECONDS: '900' });

const reportRows = () => (process.env.LOCAL_STACK_ACADEMY_REPORT_ROWS === 'off' ? {} : { ACADEMY_GRADE_REPORT_ROWS: '500' });

const certIssuedRows = () => (process.env.LOCAL_STACK_ACADEMY_CERT_ISSUED_ROWS === 'off' ? {} : { ACADEMY_CERT_ISSUED_ROWS: '500' });

const bulkLimit = () => (process.env.LOCAL_STACK_ACADEMY_BULK_LIMIT === 'off' ? {} : { ACADEMY_BULK_FILE_MAX_BYTES: '65536' });

const staffLimits = () => ({
  ...(process.env.LOCAL_STACK_ACADEMY_BULK_ENROL_ROWS === 'off' ? {} : { ACADEMY_BULK_ENROL_ROWS: '50' }),
  ...(process.env.LOCAL_STACK_ACADEMY_INACTIVE_DAYS === 'off' ? {} : { ACADEMY_BULK_EMAIL_INACTIVE_DAYS: '30' }),
  ...(process.env.LOCAL_STACK_ACADEMY_REPORT_RETENTION === 'off' ? {} : { ACADEMY_REPORT_RETENTION_HOURS: '24' }),
  ...(process.env.LOCAL_STACK_ACADEMY_EXPORT_ROWS === 'off' ? {} : { ACADEMY_LEARNER_EXPORT_ROWS: '1000' }),
});

const certSweep = () => (process.env.LOCAL_STACK_ACADEMY_CERT_SWEEP === 'off' ? {} : { ACADEMY_CERT_ISSUE_SWEEP_SECONDS: '5' });

const verifyRate = () =>
  process.env.LOCAL_STACK_ACADEMY_VERIFY_RATE === 'off'
    ? {}
    : { ACADEMY_CERT_VERIFY_RATE_MAX: '10', ACADEMY_CERT_VERIFY_RATE_WINDOW_SECONDS: '30' };

const programmeMax = () => (process.env.LOCAL_STACK_ACADEMY_PROGRAMME_MAX === 'off' ? {} : { ACADEMY_PROGRAMME_MAX_COURSES: '4' });

const postLimits = () =>
  process.env.LOCAL_STACK_ACADEMY_POST_LIMITS === 'off'
    ? {}
    : { ACADEMY_POST_MAX_CHARS: '4000', ACADEMY_POST_IMAGE_MAX_BYTES: '262144', ACADEMY_MESSAGE_MAX_CHARS: '4000' };

const coursePayments = (testChain) => {
  const chain = testChain?.();
  if (process.env.LOCAL_STACK_ACADEMY_PAYMENTS === 'off' || !chain?.usdToken) return {};
  return {
    ACADEMY_PAYMENT_RPC_URL: chain.rpcUrl,
    ACADEMY_PAYMENT_CHAIN_ID: String(TEST_CHAIN_ID),
    ACADEMY_PAYMENT_TOKEN_ADDRESS: chain.usdToken,
    ACADEMY_PAYMENT_TOKEN_DECIMALS: '6',
    ACADEMY_PAYMENT_ASSET: 'USDC',
    ACADEMY_PAYMENT_RECEIVER: ACADEMY_TEST_RECEIVER,
    ACADEMY_PAYMENT_CONFIRMATIONS: '2',
    ACADEMY_PURCHASE_RECONCILE_SECONDS: '2',
    ...(process.env.LOCAL_STACK_ACADEMY_REFUND_SIGNER === 'off' ? {} : { ACADEMY_REFUND_SIGNER_URL }),
  };
};

const roomCapacity = () => (process.env.LOCAL_STACK_ACADEMY_ROOM_CAPACITY === 'off' ? {} : { ACADEMY_MAX_ROOM_CAPACITY: '500' });

const analyticsPages = () => ({
  ...(process.env.LOCAL_STACK_ACADEMY_LEARNER_SUMMARIES === 'off' ? {} : { ACADEMY_LEARNER_SUMMARIES_PAGE_SIZE: '50' }),
  ACADEMY_REPORT_TASKS_PAGE_SIZE: '50',
});

const centreRetention = () => {
  const v = process.env.LOCAL_STACK_ACADEMY_REPORT_CENTRE_RETENTION;
  if (v === 'off') return {};
  return { ACADEMY_REPORT_CENTRE_RETENTION_MINUTES: v && /^[1-9][0-9]*$/.test(v) ? v : '1440' };
};
const reportsCentre = () => ({
  ACADEMY_REPORT_SWEEP_SECONDS: '30',
  ...centreRetention(),
});

const roleLimit = () => (process.env.LOCAL_STACK_ACADEMY_ROLE_LIMIT === 'off' ? {} : { ACADEMY_CUSTOM_ROLE_LIMIT: '50' });

export default ({ c, secrets, dbUrl, urlOf, PORTS, testChain }) => ({
  name: 'academy',
  rust: true,
  env: () => ({
    ...c('svc-academy', PORTS.academy),
    DATABASE_URL: dbUrl('svc_academy', secrets),
    TOKEN_URL: urlOf('token'),
    IDENTITY_URL: urlOf('identity'),
    TRADE_URL: urlOf('trade'),
    LEDGER_URL: urlOf('ledger'),
    ...coursePayments(testChain),
    ACADEMY_STREAM_PROVIDER: 'none',
    ACADEMY_PLANNER_TODO_LIMIT: '50',
    ...videoStorage({ secrets, urlOf }),
    ...outlineLimits(),
    ...importLimit(),
    ...uploadLimits(),
    ...topicsLimit(),
    ...grantAuditPage(),
    ...graderLease(),
    ...reportRows(),
    ...certIssuedRows(),
    ...bulkLimit(),
    ...staffLimits(),
    ...certSweep(),
    ...programmeMax(),
    ...postLimits(),
    ...verifyRate(),
    ...roomCapacity(),
    ...analyticsPages(),
    ...reportsCentre(),
    ...roleLimit(),
  }),
});
