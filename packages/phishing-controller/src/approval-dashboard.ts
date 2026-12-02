import { isSafeChainId, isValidHexAddress } from '@metamask/controller-utils';
import {
  array,
  boolean,
  coerce,
  enums,
  integer,
  is,
  min,
  nonempty,
  nullable,
  optional,
  pattern,
  string,
  type,
  validate,
} from '@metamask/superstruct';
import type { Infer } from '@metamask/superstruct';
import { isStrictHexString } from '@metamask/utils';

/** Maximum number of distinct chain IDs per request (SAA limit). */
export const APPROVAL_DASHBOARD_MAX_CHAIN_IDS = 20;

/** Schema major this client understands; any minor/patch is accepted. */
const SUPPORTED_SCHEMA_MAJOR = 0;

const RISK_VERDICTS = [
  'malicious',
  'warning',
  'benign',
  'unknown',
  'error',
] as const;
const CHAIN_STATUSES = ['success', 'unsupported', 'failed', 'timeout'] as const;

const SCHEMA_VERSION_REGEX = /^(\d+)\.\d+\.\d+/u;

const NonNegativeIntegerStruct = min(integer(), 0);
const ChainIdStruct = min(integer(), 1);
const NonEmptyStringStruct = nonempty(string());
const RiskVerdictStruct = enums(RISK_VERDICTS);
const ChainStatusStruct = enums(CHAIN_STATUSES);

// `type()` structs accept and pass through unknown fields, per the contract's
// compatibility rule. The only coercions are the two fallbacks the contract
// defines: unknown risk verdict -> `unknown`, and unknown chain status ->
// `failed` + `unverified`.
const RecordStruct = type({
  /** Server-assigned stable ID. Never recomputed by the client. */
  id: NonEmptyStringStruct,
  account: string(),
  /** Decimal chain ID, as returned by SAA. */
  chainId: ChainIdStruct,
  standard: enums(['erc20', 'erc721', 'erc1155']),
  approvalKind: enums(['allowance', 'operator']),
  tokenId: nullable(string()),
  token: type({
    address: string(),
    name: string(),
    symbol: string(),
    decimals: nullable(NonNegativeIntegerStruct),
    logo: nullable(string()),
    metadataStatus: enums(['complete', 'partial']),
  }),
  spender: type({
    address: string(),
    label: nullable(string()),
    labelSource: nullable(string()),
  }),
  allowance: type({
    /** Canonical decimal integer string. */
    raw: pattern(string(), /^\d+$/u),
    isUnlimited: boolean(),
  }),
  /** Not summable across spenders; `null` when valuation is unavailable. */
  exposure: nullable(
    type({
      amountUsd: pattern(string(), /^\d+(?:\.\d+)?$/u),
      basis: enums(['allowance', 'balance']),
      priceSource: string(),
      /** Calculation time, not the age of the underlying balance or price. */
      observedAt: NonEmptyStringStruct,
    }),
  ),
  /** Explains a null exposure. Absence does not imply exposure is available. */
  exposureUnavailableReason: optional(string()),
  risk: type({
    /** `unknown` must not be treated as benign. */
    verdict: coerce(RiskVerdictStruct, string(), (verdict) =>
      is(verdict, RiskVerdictStruct) ? verdict : 'unknown',
    ),
    features: array(type({ type: string(), description: optional(string()) })),
    source: nullable(string()),
    assessedAt: nullable(string()),
  }),
  freshness: type({
    /** Request-generation time, not an on-chain observation time. */
    observedAt: NonEmptyStringStruct,
    indexedThroughBlock: nullable(NonNegativeIntegerStruct),
    observedBlock: nullable(NonNegativeIntegerStruct),
  }),
});

const ChainResultStruct = coerce(
  type({
    chainId: ChainIdStruct,
    status: ChainStatusStruct,
    /** `unverified` must not be rendered as "no approvals". */
    completeness: enums(['verified', 'unverified']),
    recordCount: NonNegativeIntegerStruct,
    /** Whether retrying may produce a more complete result. */
    retryable: boolean(),
    errorCode: optional(string()),
    note: optional(string()),
  }),
  type({ status: string() }),
  (result) =>
    is(result.status, ChainStatusStruct)
      ? result
      : { ...result, status: 'failed', completeness: 'unverified' },
);

const ResponseStruct = type({
  /** Lowercased account address, matching the requested address. */
  account: string(),
  records: array(RecordStruct),
  /** Exactly one entry per requested chain. */
  chainResults: array(ChainResultStruct),
  generatedAt: NonEmptyStringStruct,
  freshness: type({
    /** Whether the allowance cache was actually bypassed. */
    forced: boolean(),
    /** Allowance-path cache-age budget, in milliseconds. */
    maxStalenessMs: NonNegativeIntegerStruct,
  }),
  schemaVersion: string(),
});

export type ApprovalDashboardRecord = Infer<typeof RecordStruct>;
export type ApprovalDashboardChainResult = Infer<typeof ChainResultStruct>;
export type ApprovalDashboardResponse = Infer<typeof ResponseStruct>;

/** The body sent to SAA `POST /approvals/dashboard`. */
export type ApprovalDashboardRequestBody = {
  /** Lowercased account address. */
  address: string;
  /** Distinct decimal chain IDs. */
  chainIds: number[];
  forceFresh: boolean;
};

export type ApprovalDashboardRequest = {
  /** EVM account address (`0x` + 40 hex characters, any case). */
  address: string;
  /**
   * Hex chain IDs (e.g. `'0x1'`). Duplicates are removed; at most 20
   * distinct chains.
   */
  chainIds: string[];
  /**
   * Ask SAA to bypass the allowance response cache. The server may throttle
   * it; check `freshness.forced` on the response.
   */
  forceFresh?: boolean;
};

/** Every `ApprovalDashboardError` code. */
export const APPROVAL_DASHBOARD_ERROR_CODES = [
  'invalid_request',
  'http_error',
  'network_error',
  'timeout',
  'invalid_response',
  'incompatible_schema',
  'service_unavailable',
] as const;

export type ApprovalDashboardErrorCode =
  (typeof APPROVAL_DASHBOARD_ERROR_CODES)[number];

/**
 * Whether a value is an `ApprovalDashboardError` code. Useful when the error
 * has crossed a serialization boundary and is no longer an instance; for
 * example, over the Extension's background-to-UI RPC the original error's
 * fields, including `code`, arrive under `data.cause`.
 *
 * @param value - The value to check.
 * @returns Whether `value` is a known error code.
 */
export function isApprovalDashboardErrorCode(
  value: unknown,
): value is ApprovalDashboardErrorCode {
  return APPROVAL_DASHBOARD_ERROR_CODES.includes(
    value as ApprovalDashboardErrorCode,
  );
}

/**
 * Thrown by `SecurityAlertsApiService:getApprovalDashboard` for any failure.
 * A failed call never resolves to an empty inventory.
 */
export class ApprovalDashboardError extends Error {
  readonly code: ApprovalDashboardErrorCode;

  /** Whether retrying the same request may succeed. */
  readonly retryable: boolean;

  /** HTTP status, for `http_error` only. */
  readonly httpStatus?: number;

  constructor(
    code: ApprovalDashboardErrorCode,
    message: string,
    options: { retryable?: boolean; httpStatus?: number; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = 'ApprovalDashboardError';
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.httpStatus = options.httpStatus;
  }
}

/**
 * Validate the request and convert hex chain IDs to the decimal integers SAA
 * expects.
 *
 * @param request - The public request.
 * @returns The SAA request body.
 */
export function buildApprovalDashboardRequestBody(
  request: ApprovalDashboardRequest,
): ApprovalDashboardRequestBody {
  if (!isValidHexAddress(request.address, { allowNonPrefixed: false })) {
    throw new ApprovalDashboardError(
      'invalid_request',
      'address must be 0x followed by 40 hex characters',
    );
  }

  const chainIds = new Set<number>();
  for (const chainId of request.chainIds) {
    if (!isStrictHexString(chainId) || !isSafeChainId(chainId)) {
      throw new ApprovalDashboardError(
        'invalid_request',
        `Invalid hex chain ID: ${chainId}`,
      );
    }
    chainIds.add(Number(chainId));
    if (chainIds.size > APPROVAL_DASHBOARD_MAX_CHAIN_IDS) {
      throw new ApprovalDashboardError(
        'invalid_request',
        `chainIds cannot contain more than ${APPROVAL_DASHBOARD_MAX_CHAIN_IDS} distinct chains`,
      );
    }
  }
  if (chainIds.size === 0) {
    throw new ApprovalDashboardError(
      'invalid_request',
      'chainIds must not be empty',
    );
  }

  return {
    address: request.address.toLowerCase(),
    chainIds: [...chainIds],
    forceFresh: request.forceFresh ?? false,
  };
}

/**
 * Build an `invalid_response` error.
 *
 * @param message - What was wrong with the response.
 * @param cause - The underlying error, if any.
 * @returns The error.
 */
export function invalidApprovalDashboardResponse(
  message: string,
  cause?: unknown,
): ApprovalDashboardError {
  return new ApprovalDashboardError(
    'invalid_response',
    `Invalid approval dashboard response: ${message}`,
    { cause },
  );
}

/**
 * Validate an SAA response body against the contract and the request it
 * answers, applying the contract's fallbacks.
 *
 * @param body - The parsed JSON body.
 * @param request - The SAA request body that produced it.
 * @param request.address - The lowercased requested address.
 * @param request.chainIds - The requested decimal chain IDs.
 * @returns The validated response.
 */
export function parseApprovalDashboardResponse(
  body: unknown,
  request: Pick<ApprovalDashboardRequestBody, 'address' | 'chainIds'>,
): ApprovalDashboardResponse {
  // Check the schema major first so a breaking change is reported as such
  // rather than as a field-level validation failure.
  const version = is(body, type({ schemaVersion: string() }))
    ? SCHEMA_VERSION_REGEX.exec(body.schemaVersion)
    : null;
  if (!version) {
    throw invalidApprovalDashboardResponse(
      'missing or malformed schemaVersion',
    );
  }
  if (Number(version[1]) !== SUPPORTED_SCHEMA_MAJOR) {
    throw new ApprovalDashboardError(
      'incompatible_schema',
      `Unsupported approval dashboard schema version ${version[0]}`,
    );
  }

  const [error, response] = validate(body, ResponseStruct, { coerce: true });
  if (error) {
    throw invalidApprovalDashboardResponse(error.message, error);
  }

  const answered = new Set(response.chainResults.map(({ chainId }) => chainId));
  if (
    response.chainResults.length !== request.chainIds.length ||
    !request.chainIds.every((chainId) => answered.has(chainId))
  ) {
    throw invalidApprovalDashboardResponse(
      'chainResults do not match the requested chains',
    );
  }
  if (response.account.toLowerCase() !== request.address) {
    throw invalidApprovalDashboardResponse(
      'account does not match the requested address',
    );
  }
  for (const record of response.records) {
    if (record.account.toLowerCase() !== request.address) {
      throw invalidApprovalDashboardResponse(
        'record account does not match the requested address',
      );
    }
    if (!answered.has(record.chainId)) {
      throw invalidApprovalDashboardResponse('record for an unrequested chain');
    }
  }

  return response;
}

/**
 * How a record's risk should be presented. `error` collapses into `unknown`.
 */
export type ApprovalRiskLevel = Exclude<
  (typeof RISK_VERDICTS)[number],
  'error'
>;

/**
 * Get a record's presentable risk level. Only an explicit `benign` verdict is
 * `benign`; `unknown` and `error` must never be shown as safe.
 *
 * @param record - The approval record.
 * @returns The risk level.
 */
export function getApprovalRiskLevel(
  record: Pick<ApprovalDashboardRecord, 'risk'>,
): ApprovalRiskLevel {
  const { verdict } = record.risk;
  return verdict === 'error' ? 'unknown' : verdict;
}

/** Per-chain completeness of a dashboard response. */
export type ApprovalDashboardCoverage = {
  /**
   * Chains whose inventory may be missing approvals: any status other than
   * `success`, or `success` that is not `verified`. Never render these as
   * having no approvals.
   */
  incomplete: ApprovalDashboardChainResult[];
  /** Chains the server does not check. Never "no approvals" either. */
  unsupported: ApprovalDashboardChainResult[];
  /** Whether retrying may complete any incomplete chain. */
  retryable: boolean;
};

/**
 * Summarize per-chain completeness. A chain is complete only when its status
 * is `success` and its completeness is `verified`.
 *
 * @param response - The dashboard response.
 * @param response.chainResults - The per-chain results.
 * @returns The coverage.
 */
export function getApprovalDashboardCoverage({
  chainResults,
}: Pick<ApprovalDashboardResponse, 'chainResults'>): ApprovalDashboardCoverage {
  const incomplete: ApprovalDashboardChainResult[] = [];
  const unsupported: ApprovalDashboardChainResult[] = [];
  for (const result of chainResults) {
    if (result.status === 'unsupported') {
      unsupported.push(result);
    } else if (
      result.status !== 'success' ||
      result.completeness !== 'verified'
    ) {
      incomplete.push(result);
    }
  }
  return {
    incomplete,
    unsupported,
    retryable: incomplete.some(({ retryable }) => retryable),
  };
}
