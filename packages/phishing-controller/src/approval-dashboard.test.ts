import { describe, expect, it } from 'vitest';

import {
  APPROVAL_DASHBOARD_ERROR_CODES,
  getApprovalDashboardCoverage,
  getApprovalRiskLevel,
  isApprovalDashboardErrorCode,
} from './approval-dashboard.js';
import type { ApprovalDashboardChainResult } from './approval-dashboard.js';

/**
 * Build a chain result for tests.
 *
 * @param chainId - The decimal chain ID.
 * @param overrides - Fields to override.
 * @returns The chain result.
 */
function chainResult(
  chainId: number,
  overrides: Partial<ApprovalDashboardChainResult> = {},
): ApprovalDashboardChainResult {
  return {
    chainId,
    status: 'success',
    completeness: 'verified',
    recordCount: 0,
    retryable: false,
    ...overrides,
  };
}

describe('isApprovalDashboardErrorCode', () => {
  it.each(APPROVAL_DASHBOARD_ERROR_CODES)('accepts %s', (code) => {
    expect(isApprovalDashboardErrorCode(code)).toBe(true);
  });

  it.each([undefined, null, -32603, 'unknown', {}])('rejects %s', (value) => {
    expect(isApprovalDashboardErrorCode(value)).toBe(false);
  });
});

describe('getApprovalRiskLevel', () => {
  it.each([
    ['malicious', 'malicious'],
    ['warning', 'warning'],
    ['benign', 'benign'],
    ['unknown', 'unknown'],
    ['error', 'unknown'],
  ] as const)('maps %s to %s', (verdict, expected) => {
    expect(
      getApprovalRiskLevel({
        risk: { verdict, features: [], source: null, assessedAt: null },
      }),
    ).toBe(expected);
  });
});

describe('getApprovalDashboardCoverage', () => {
  it('treats only successful, verified chains as complete', () => {
    const coverage = getApprovalDashboardCoverage({
      chainResults: [
        chainResult(1),
        chainResult(10, {
          status: 'failed',
          completeness: 'unverified',
          retryable: true,
        }),
        chainResult(137, { status: 'timeout', completeness: 'unverified' }),
        chainResult(8453, { completeness: 'unverified' }),
        chainResult(56, { status: 'unsupported' }),
      ],
    });

    expect(coverage.incomplete.map(({ chainId }) => chainId)).toStrictEqual([
      10, 137, 8453,
    ]);
    expect(coverage.unsupported.map(({ chainId }) => chainId)).toStrictEqual([
      56,
    ]);
    expect(coverage.retryable).toBe(true);
  });

  it('is not retryable when no incomplete chain is retryable', () => {
    expect(
      getApprovalDashboardCoverage({
        chainResults: [chainResult(10, { status: 'failed' })],
      }).retryable,
    ).toBe(false);
  });

  it('reports nothing incomplete when every chain is verified', () => {
    expect(
      getApprovalDashboardCoverage({ chainResults: [chainResult(1)] }),
    ).toStrictEqual({ incomplete: [], unsupported: [], retryable: false });
  });
});
