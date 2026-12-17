import { describe, expect, it } from 'vitest';

import {
  PERPS_ERROR_ACTION,
  PERPS_ERROR_COMPONENT,
  PERPS_ERROR_OPERATION,
  attachErrorLogData,
  attachProviderErrorCause,
  carryProviderErrorCause,
  createPerpsErrorContext,
  getErrorLogData,
  getProviderErrorCause,
  markProviderErrorReported,
  wasProviderErrorReported,
} from '../../../src/utils/errorContext.js';

describe('createPerpsErrorContext', () => {
  it('defines the shared dashboard action vocabulary', () => {
    expect(PERPS_ERROR_ACTION).toStrictEqual({
      ConnectionConnection: 'connection_connection',
      FinancialDeposit: 'financial_deposit',
      FinancialWithdrawal: 'financial_withdrawal',
      PlaceOrder: 'place_order',
      EditOrder: 'edit_order',
      CancelOrder: 'cancel_order',
      ClosePosition: 'close_position',
      PositionTpslUpdate: 'position_tpsl_update',
      UpdateMargin: 'update_margin',
      FlipPosition: 'flip_position',
      AccountTierChange: 'account_tier_change',
      IntegratorApproval: 'integrator_approval',
    });
  });

  it('builds the standard logger payload', () => {
    expect(
      createPerpsErrorContext({
        contextName: 'PerpsController',
        method: 'performInitialization',
        provider: 'hyperliquid',
        network: 'mainnet',
        data: { attempt: 1 },
      }),
    ).toStrictEqual({
      tags: {
        feature: 'perps',
        provider: 'hyperliquid',
        network: 'mainnet',
      },
      context: {
        name: 'PerpsController',
        data: {
          method: 'performInitialization',
          attempt: 1,
        },
      },
    });
  });

  it('adds bounded dashboard tags without replacing diagnostic context', () => {
    expect(
      createPerpsErrorContext({
        contextName: 'PerpsController',
        method: 'reconnect',
        provider: 'hyperliquid',
        network: 'testnet',
        errorTags: {
          operation: PERPS_ERROR_OPERATION.ConnectionManagement,
          component: PERPS_ERROR_COMPONENT.ConnectionManager,
          action: PERPS_ERROR_ACTION.ConnectionConnection,
        },
        data: {
          operation: 'websocket_reconnect',
          symbol: 'BTC',
        },
      }),
    ).toStrictEqual({
      tags: {
        feature: 'perps',
        provider: 'hyperliquid',
        network: 'testnet',
        operation: 'connection_management',
        component: 'PerpsConnectionManager',
        action: 'connection_connection',
      },
      context: {
        name: 'PerpsController',
        data: {
          method: 'reconnect',
          operation: 'websocket_reconnect',
          symbol: 'BTC',
        },
      },
    });
  });

  it('does not promote diagnostic data to tags', () => {
    const result = createPerpsErrorContext({
      contextName: 'TradingService',
      method: 'cancelOrder',
      errorTags: {
        operation: PERPS_ERROR_OPERATION.OrderManagement,
        action: PERPS_ERROR_ACTION.CancelOrder,
      },
      data: {
        accountId: 'eip155:1:0x123',
        message: 'Provider failed',
        symbol: 'BTC',
      },
    });

    expect(result.tags).toStrictEqual({
      feature: 'perps',
      operation: 'order_management',
      action: 'cancel_order',
    });
    expect(result.context?.data).toMatchObject({
      accountId: 'eip155:1:0x123',
      message: 'Provider failed',
      symbol: 'BTC',
    });
  });

  it('preserves internal provider-reporting ownership through routed result spreads', () => {
    const providerResult = markProviderErrorReported({
      success: false,
      error: 'Provider failed',
    });
    const routedResult = { ...providerResult, providerId: 'lighter' };

    expect(wasProviderErrorReported(routedResult)).toBe(true);
    expect(Object.keys(routedResult)).toStrictEqual([
      'success',
      'error',
      'providerId',
    ]);
  });

  it('attaches a provider error cause without changing the result shape', () => {
    const cause = new Error('UNKNOWN_ERROR', {
      cause: new Error('raw venue detail'),
    });
    const result = attachProviderErrorCause(
      { success: false, error: 'UNKNOWN_ERROR' },
      cause,
    );

    expect(getProviderErrorCause(result)).toBe(cause);
    expect(result).toStrictEqual({ success: false, error: 'UNKNOWN_ERROR' });
    expect(JSON.stringify(result)).not.toContain('raw venue detail');
  });

  it('carries a provider error cause onto a derived result', () => {
    const cause = new Error('UNKNOWN_ERROR');
    const providerResult = attachProviderErrorCause(
      { success: false, error: 'UNKNOWN_ERROR' },
      cause,
    );

    const routedResult = carryProviderErrorCause(providerResult, {
      ...providerResult,
      providerId: 'hyperliquid',
    });

    expect(getProviderErrorCause(routedResult)).toBe(cause);
    expect(
      getProviderErrorCause(
        carryProviderErrorCause({ success: false }, { success: false }),
      ),
    ).toBeUndefined();
  });
});

describe('attachErrorLogData', () => {
  it('carries log data on the error without changing its shape', () => {
    const error = new Error('SIGNING_REJECTED');

    expect(attachErrorLogData(error, { keyringType: 'Ledger Hardware' })).toBe(
      error,
    );
    expect(getErrorLogData(error)).toStrictEqual({
      keyringType: 'Ledger Hardware',
    });
    expect(Object.keys(error)).toStrictEqual([]);
  });

  it('reads no data from an error without any, or from a non-error', () => {
    expect(getErrorLogData(new Error('x'))).toStrictEqual({});
    expect(getErrorLogData(undefined)).toStrictEqual({});
    expect(getErrorLogData('x')).toStrictEqual({});
  });
});
