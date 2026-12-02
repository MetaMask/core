export * from './PhishingController.js';
export { findSimilarAddresses } from './address-poisoning.js';
export {
  APPROVAL_DASHBOARD_ERROR_CODES,
  ApprovalDashboardError,
  getApprovalDashboardCoverage,
  getApprovalRiskLevel,
  isApprovalDashboardErrorCode,
} from './approval-dashboard.js';
export { SecurityAlertsApiService } from './SecurityAlertsApiService.js';
export type {
  SecurityAlertsApiServiceActions,
  SecurityAlertsApiServiceEvents,
  SecurityAlertsApiServiceMessenger,
  SecurityAlertsApiServiceOptions,
} from './SecurityAlertsApiService.js';
export type { SecurityAlertsApiServiceGetApprovalDashboardAction } from './SecurityAlertsApiService-method-action-types.js';
export type {
  ApprovalDashboardChainResult,
  ApprovalDashboardCoverage,
  ApprovalDashboardErrorCode,
  ApprovalDashboardRecord,
  ApprovalDashboardRequest,
  ApprovalDashboardResponse,
  ApprovalRiskLevel,
} from './approval-dashboard.js';
export type {
  LegacyPhishingDetectorList,
  PhishingDetectorList,
  FuzzyTolerance,
  PhishingDetectorOptions,
  PhishingDetectorConfiguration,
} from './PhishingDetector.js';
export { PhishingDetector } from './PhishingDetector.js';
export type {
  PhishingDetectionScanResult,
  AddressScanResult,
  BulkTokenScanResponse,
  SimilarAddressMatch,
  SimilarityOptions,
  ApprovalsResponse,
  Approval,
  Allowance,
  ApprovalAsset,
  Exposure,
  Spender,
  ApprovalFeature,
} from './types.js';
export type { TokenScanCacheData } from './types.js';
export { TokenScanResultType } from './types.js';
export {
  PhishingDetectorResultType,
  RecommendedAction,
  AddressScanResultType,
  ApprovalResultType,
  ApprovalFeatureType,
} from './types.js';
export type { CacheEntry } from './CacheManager.js';
export {
  PHISHING_DETECTION_PATH_BASED_ROOT_DOMAINS,
  getPhishingDetectionScanUrlParam,
  isAddressScanSupportedChainId,
  isPhishingDetectionPathBasedHostname,
} from './utils.js';
export {
  extractSignatureAddresses,
  DEFAULT_MAX_SIGNATURE_ADDRESSES,
  MAX_SIGNATURE_ADDRESSES_CEILING,
} from './signature-address-extraction.js';
export type {
  ExtractedSignatureAddresses,
  ExtractSignatureAddressesOptions,
} from './signature-address-extraction.js';
export {
  REQUEST_SOURCE_HEADER,
  UNKNOWN_REQUEST_SOURCE,
  RequestSourceFlow,
  RequestSourcePlatform,
  buildRequestSource,
} from './request-source.js';
export type { RequestSource } from './request-source.js';

export type {
  PhishingControllerMaybeUpdateStateAction,
  PhishingControllerTestOriginAction,
  PhishingControllerIsBlockedRequestAction,
  PhishingControllerBypassAction,
  PhishingControllerScanUrlAction,
  PhishingControllerBulkScanUrlsAction,
  PhishingControllerBulkScanTokensAction,
  PhishingControllerScanAddressAction,
  PhishingControllerGetApprovalsAction,
  PhishingControllerCheckAddressPoisoningAction,
} from './PhishingController-method-action-types.js';
