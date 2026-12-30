import { parseAbi } from 'viem';

const ORDER =
  'struct Order { address sellToken; address buyToken; address receiver; uint256 sellAmount; uint256 buyAmount; uint32 validTo; bytes32 appData; uint256 feeAmount; bytes32 kind; bool partiallyFillable; bytes32 sellTokenBalance; bytes32 buyTokenBalance; }';
const PARAMS = 'struct Params { address handler; bytes32 salt; bytes staticInput; }';
const SCHEDULE = 'struct Schedule { address handler; uint96 authEpoch; address funder; address owner; bytes32 salt; bytes staticInput; }';
const CALL = 'struct Call { address target; uint256 value; bytes callData; bool allowFailure; bool isDelegateCall; }';

export const TOKEN_ABI = parseAbi([
  'function approve(address spender, uint256 amount) returns (bool)',
  'function transfer(address to, uint256 amount) returns (bool)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function balanceOf(address owner) view returns (uint256)',
  'function decimals() view returns (uint8)',
]);

export const SETTLEMENT_ABI = parseAbi([
  'event Trade(address indexed owner, address sellToken, address buyToken, uint256 sellAmount, uint256 buyAmount, uint256 feeAmount, bytes orderUid)',
  'event OrderInvalidated(address indexed owner, bytes orderUid)',
  'function invalidateOrder(bytes orderUid)',
  'function filledAmount(bytes orderUid) view returns (uint256)',
  'function domainSeparator() view returns (bytes32)',
]);

export const COMPOSABLE_ABI = parseAbi([
  ORDER,
  PARAMS,
  'event ConditionalOrderCreated(address indexed owner, Params params)',
  'function create(Params params, bool dispatch)',
  'function remove(bytes32 singleOrderHash)',
  'function singleOrders(address owner, bytes32 hash) view returns (bool)',
  'struct Proof { uint256 location; bytes data; }',
  'function roots(address owner) view returns (bytes32)',
  'function setRoot(bytes32 root, Proof proof)',
  'function getTradeableOrderWithSignature(address owner, Params params, bytes offchainInput, bytes32[] proof) view returns (Order order, bytes signature)',
  'error SingleOrderNotAuthed()',
  'error SwapGuardRestricted()',
  'error OrderNotValid(string reason)',
  'error PollTryNextBlock(string reason)',
  'error PollTryAtBlock(uint256 blockNumber, string reason)',
  'error PollTryAtEpoch(uint256 timestamp, string reason)',
  'error PollNever(string reason)',
]);

export const POLLER_ABI = parseAbi([
  SCHEDULE,
  'event ScheduleRegistered(bytes32 indexed id, address indexed owner, address indexed funder, uint96 authEpoch, bytes32 paramsHash)',
  'event ScheduleRevoked(bytes32 indexed id, address indexed owner, address indexed funder)',
  'event Pulled(bytes32 indexed id, bytes32 indexed orderDigest, uint256 amount)',
  'function registerFromShed(Schedule schedule) returns (bytes32 id)',
  'function revokeFromShed(address handler, address funder, address owner, bytes32 salt, uint96 authEpoch) returns (bytes32 id)',
  'function pollFunds(bytes32 id) returns (bool)',
  'function schedules(bytes32 id) view returns (address handler, uint96 authEpoch, address funder, address owner, bytes32 salt, bytes staticInput)',
  'function COMPOSABLE_COW() view returns (address)',
  'function COW_SHED_FACTORY() view returns (address)',
]);

export const ACCOUNTS_ABI = parseAbi([
  CALL,
  'function proxyOf(address who) view returns (address)',
  'function executeOwnHooks(Call[] calls) payable returns (address proxy)',
  'function implementation() view returns (address)',
]);

export const REPEAT_ABI = parseAbi([
  'function ACCOUNTS() view returns (address)',
  'function MAX_OPEN_FOR() view returns (uint32)',
  'function MAX_TOLERANCE_BPS() view returns (uint16)',
  'function requireBalance(address token, address account, uint256 units) view',
  'function sources(address token) view returns (address feed, uint32 maxAge, uint8 decimals)',
]);

export const FEED_ABI = parseAbi([
  'function decimals() view returns (uint8)',
  'function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
  'function phaseAggregators(uint16 phaseId) view returns (address)',
  'function latestRound() view returns (uint256)',
  'function getRoundData(uint80 roundId) view returns (uint80 id, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
]);
