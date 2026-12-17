import type { Hex } from '@metamask/byte-utils';
import type { KeyringControllerGetStateAction } from '@metamask/keyring-controller';
import {
  generateEIP7702BatchTransaction,
  TransactionType,
} from '@metamask/transaction-controller';
import type { TransactionMeta } from '@metamask/transaction-controller';
import type { MockedFunction } from 'vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getDefaultRemoteFeatureFlagControllerState } from '../../../../remote-feature-flag-controller/src/remote-feature-flag-controller.js';
import { getMessengerMock } from '../../../tests/messenger-mock.js';
import { PaymentOverride } from '../../constants.js';
import type { TransactionPayQuote } from '../../types.js';
import { validateQuoteExecution } from '../../utils/validation.js';
import type { ValidateQuotesRequest } from '../../utils/validation.js';
import { getRelayExecuteRequest } from './relay-submit-execute.js';
import { getRelaySubmitCalls } from './relay-submit.js';
import { validateRelayQuotes } from './relay-validation.js';
import type { RelayQuote } from './types.js';

vi.mock(import('./relay-submit.js'));
vi.mock(import('./relay-submit-execute.js'));
vi.mock(import('../../utils/validation.js'), async (importOriginal) => {
  const actual = await importOriginal();
  const validateQuoteExecutionFn =
    vi.fn<typeof actual.validateQuoteExecution>();

  return {
    ...actual,
    validateQuoteExecution: validateQuoteExecutionFn,
    validateQuotes: vi.fn(
      async ({
        buildSimulation,
        quotes,
        ...rest
      }: ValidateQuotesRequest<unknown>) => {
        for (const quote of quotes) {
          const simulation = await buildSimulation(quote);

          if (simulation) {
            await validateQuoteExecutionFn({ ...rest, quote, simulation });
          }
        }
      },
    ) as typeof actual.validateQuotes,
  };
});
vi.mock(import('@metamask/transaction-controller'), async (importOriginal) => ({
  ...(await importOriginal()),
  generateEIP7702BatchTransaction: vi.fn(),
}));

const FROM_MOCK = '0xabcdef1234567890abcdef1234567890abcdef12' as Hex;
const REFUND_TO_MOCK = '0x1111111111111111111111111111111111111111' as Hex;
const DEPOSIT_WALLET_MOCK = '0x2222222222222222222222222222222222222222' as Hex;
const REQUEST_ID_MOCK = '0xreqid1234' as string;
const CHAIN_ID_MOCK = '0x1' as Hex;
const TOKEN_ADDRESS_MOCK = '0xtoken' as Hex;

// transfer(0x1234...7890, 1000000) encoded calldata; the recipient is decoded
// as the Relay deposit address for the deposit-wallet unwrap.
const TRANSFER_CALLDATA_MOCK =
  '0xa9059cbb0000000000000000000000001234567890123456789012345678901234567890000000000000000000000000000000000000000000000000000000003b9aca00' as Hex;

const DEPOSIT_STEP_MOCK = {
  requestId: REQUEST_ID_MOCK,
  id: 'deposit',
  kind: 'transaction',
  items: [],
};

const PREDICT_WITHDRAW_TRANSACTION_MOCK = {
  id: 'tx-id',
  txParams: { from: FROM_MOCK },
  type: TransactionType.predictWithdraw,
} as TransactionMeta;

const PREDICT_WITHDRAW_TRANSACTION_WITH_NESTED_MOCK = {
  id: 'tx-id',
  txParams: {
    from: FROM_MOCK,
    to: '0xtoplevel',
    data: '0xtopleveldata',
    value: '0x0',
  },
  type: TransactionType.predictWithdraw,
  nestedTransactions: [
    { to: '0xsafeapprove', data: '0xsafeapprovedata' },
    {
      to: '0xsafewithdraw',
      data: '0xsafewithdrawdata',
      value: '0x0',
    },
  ],
} as TransactionMeta;

function buildQuote(
  overrides: Partial<TransactionPayQuote<RelayQuote>['request']> = {},
  originalOverrides: Partial<RelayQuote> = {},
): TransactionPayQuote<RelayQuote> {
  return {
    original: {
      metamask: { gasLimits: [], is7702: false, isExecute: false },
      request: {},
      steps: [
        {
          requestId: REQUEST_ID_MOCK,
          id: 'step-1',
          kind: 'transaction',
          items: [],
        },
      ],
      details: {
        currencyIn: { currency: { chainId: 1 } },
        currencyOut: { currency: { chainId: 2 } },
      },
      ...originalOverrides,
    } as unknown as RelayQuote,
    request: {
      from: FROM_MOCK,
      sourceAccountId: `eip155:1:${FROM_MOCK}`,
      sourceAssetId: `eip155:1/erc20:${TOKEN_ADDRESS_MOCK}`,
      sourceBalanceRaw: '1000',
      sourceTokenAmount: '100',
      targetAmountMinimum: '100',
      targetChainId: '0x2',
      targetTokenAddress: '0xtarget',
      ...overrides,
    },
    fees: {
      sourceNetwork: {
        estimate: { raw: '0', human: '0', usd: '0', fiat: '0' },
        max: { raw: '0', human: '0', usd: '0', fiat: '0' },
      },
      metaMask: { usd: '0', fiat: '0' },
      provider: { usd: '0', fiat: '0' },
      targetNetwork: { usd: '0', fiat: '0' },
    },
    sourceAmount: { raw: '100', human: '0.0001', usd: '0.1', fiat: '0.1' },
    targetAmount: { usd: '0.1', fiat: '0.1' },
    dust: { usd: '0', fiat: '0' },
    estimatedDuration: 30,
    strategy: 'relay' as never,
  };
}

const TRANSACTION_MOCK = {
  id: 'tx-id',
  txParams: { from: FROM_MOCK },
} as TransactionMeta;

const getRelaySubmitCallsMock = vi.mocked(getRelaySubmitCalls);
const getRelayExecuteRequestMock = vi.mocked(getRelayExecuteRequest);
const validateQuoteExecutionMock = vi.mocked(validateQuoteExecution);
const generateEIP7702BatchTransactionMock = vi.mocked(
  generateEIP7702BatchTransaction,
);

describe('validateRelayQuotes', () => {
  const {
    messenger,
    getKeyringControllerStateMock,
    getRemoteFeatureFlagControllerStateMock,
    polymarketGetDepositWalletAddressMock,
  } = getMessengerMock();

  // The destructure above widens the mocks to `any`. Re-type the keyring mock
  // so new assertions do not add `no-unsafe-call` violations to this file.
  const keyringStateMock = getKeyringControllerStateMock as MockedFunction<
    KeyringControllerGetStateAction['handler']
  >;

  beforeEach(() => {
    vi.resetAllMocks();

    getRemoteFeatureFlagControllerStateMock.mockReturnValue({
      ...getDefaultRemoteFeatureFlagControllerState(),
      remoteFeatureFlags: {
        confirmations_pay_extended: {
          payStrategies: { relay: { validationEnabled: { default: true } } },
        },
      },
    });

    getRelaySubmitCallsMock.mockResolvedValue({ calls: [] });
    getRelayExecuteRequestMock.mockResolvedValue(undefined as never);
    validateQuoteExecutionMock.mockResolvedValue(undefined);
    generateEIP7702BatchTransactionMock.mockReturnValue({
      data: '0xbatchdata',
      to: '0xbatchto',
      value: '0x0',
    });
  });

  it('skips validation when a Money Account payment is signed by an MPC keyring', async () => {
    keyringStateMock.mockReturnValue({
      isUnlocked: true,
      keyrings: [
        {
          type: 'MPC Money Keyring',
          accounts: [FROM_MOCK],
          metadata: { id: 'mpc-money-keyring', name: 'MPC Money Keyring' },
        },
      ],
    });

    const quote = buildQuote({
      paymentOverride: PaymentOverride.MoneyAccount,
    });

    await validateRelayQuotes({
      messenger,
      quotes: [quote],
      transaction: TRANSACTION_MOCK,
    });

    expect(getRelaySubmitCallsMock).not.toHaveBeenCalled();
    expect(validateQuoteExecutionMock).not.toHaveBeenCalled();
  });

  it('validates a Money Account quote when the signing keyring does not require MFA', async () => {
    keyringStateMock.mockReturnValue({
      isUnlocked: true,
      keyrings: [
        {
          type: 'Money Keyring',
          accounts: [FROM_MOCK],
          metadata: { id: 'money-keyring', name: 'Money Keyring' },
        },
      ],
    });

    const quote = buildQuote({
      paymentOverride: PaymentOverride.MoneyAccount,
    });

    await validateRelayQuotes({
      messenger,
      quotes: [quote],
      transaction: TRANSACTION_MOCK,
    });

    expect(getRelaySubmitCallsMock).toHaveBeenCalledTimes(1);
    expect(validateQuoteExecutionMock).toHaveBeenCalledTimes(1);
  });

  it('skips validation when a Money Account payment is signed by an MPC keyring on refundTo', async () => {
    keyringStateMock.mockReturnValue({
      isUnlocked: true,
      keyrings: [
        {
          type: 'HD Key Tree',
          accounts: [FROM_MOCK],
          metadata: { id: 'hd-keyring', name: 'HD Key Tree' },
        },
        {
          type: 'MPC Money Keyring',
          accounts: [REFUND_TO_MOCK],
          metadata: { id: 'mpc-money-keyring', name: 'MPC Money Keyring' },
        },
      ],
    });

    const quote = buildQuote({
      paymentOverride: PaymentOverride.MoneyAccount,
      refundTo: REFUND_TO_MOCK,
    });

    await validateRelayQuotes({
      messenger,
      quotes: [quote],
      transaction: TRANSACTION_MOCK,
    });

    expect(getRelaySubmitCallsMock).not.toHaveBeenCalled();
    expect(validateQuoteExecutionMock).not.toHaveBeenCalled();
  });

  it('skips validation for Hyperliquid source quotes', async () => {
    const quote = buildQuote({ isHyperliquidSource: true });

    await validateRelayQuotes({
      messenger,
      quotes: [quote],
      transaction: TRANSACTION_MOCK,
    });

    expect(getRelaySubmitCallsMock).not.toHaveBeenCalled();
    expect(validateQuoteExecutionMock).not.toHaveBeenCalled();
  });

  it('validates Polymarket deposit wallet quotes by simulating the real approve + unwrap batch', async () => {
    polymarketGetDepositWalletAddressMock.mockResolvedValue(
      DEPOSIT_WALLET_MOCK,
    );

    const quote = buildQuote(
      { isPolymarketDepositWallet: true, isPostQuote: true },
      {
        steps: [
          {
            ...DEPOSIT_STEP_MOCK,
            items: [{ data: { data: TRANSFER_CALLDATA_MOCK } }],
          },
        ],
      } as unknown as Partial<RelayQuote>,
    );

    await validateRelayQuotes({
      messenger,
      quotes: [quote],
      transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
    });

    // The Relay submit calldata is a placeholder for this variant and must not
    // be used to build the simulation.
    expect(getRelaySubmitCallsMock).not.toHaveBeenCalled();
    expect(polymarketGetDepositWalletAddressMock).toHaveBeenCalledWith({
      eoa: FROM_MOCK,
    });

    const { transactions } =
      validateQuoteExecutionMock.mock.calls[0][0].simulation;
    expect(transactions).toHaveLength(2);
    expect(transactions[0].from).toBe(DEPOSIT_WALLET_MOCK);
    expect(transactions[1].from).toBe(DEPOSIT_WALLET_MOCK);
  });

  it('skips validation entirely for a Safe-based (non-deposit-wallet) Predict withdraw', async () => {
    const quote = buildQuote({ isPostQuote: true, refundTo: REFUND_TO_MOCK }, {
      metamask: { gasLimits: [], is7702: false, isExecute: false },
      steps: [DEPOSIT_STEP_MOCK],
    } as unknown as Partial<RelayQuote>);

    await validateRelayQuotes({
      messenger,
      quotes: [quote],
      transaction: PREDICT_WITHDRAW_TRANSACTION_WITH_NESTED_MOCK,
    });

    // Legacy Safe withdraws convert USDC.e to pUSD outside the calls the
    // controller can see, so a faithful simulation is impossible. The quote is
    // skipped: no submit calls are built and no simulation is validated.
    expect(getRelaySubmitCallsMock).not.toHaveBeenCalled();
    expect(validateQuoteExecutionMock).not.toHaveBeenCalled();
  });

  it('skips validation for a swap-only Safe-based Predict withdraw (no deposit step)', async () => {
    const quote = buildQuote(
      { isPostQuote: true, refundTo: REFUND_TO_MOCK },
      {
        metamask: { gasLimits: [], is7702: false, isExecute: false },
      },
    );

    await validateRelayQuotes({
      messenger,
      quotes: [quote],
      transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
    });

    expect(getRelaySubmitCallsMock).not.toHaveBeenCalled();
    expect(validateQuoteExecutionMock).not.toHaveBeenCalled();
  });

  it('validates multiple quotes sequentially', async () => {
    const quote1 = buildQuote();
    const quote2 = buildQuote();

    await validateRelayQuotes({
      messenger,
      quotes: [quote1, quote2],
      transaction: TRANSACTION_MOCK,
    });

    expect(validateQuoteExecutionMock).toHaveBeenCalledTimes(2);
  });

  it('skips Hyperliquid but validates normal quotes in the same batch', async () => {
    const hyperliquidQuote = buildQuote({ isHyperliquidSource: true });
    const normalQuote = buildQuote();

    await validateRelayQuotes({
      messenger,
      quotes: [hyperliquidQuote, normalQuote],
      transaction: TRANSACTION_MOCK,
    });

    expect(validateQuoteExecutionMock).toHaveBeenCalledTimes(1);
  });

  describe('buildRelayValidationSimulation', () => {
    describe('normal simulation (no executeRequest, no is7702)', () => {
      it('passes normal simulation to validateQuoteExecution', async () => {
        const calls = [
          {
            data: '0xdata' as Hex,
            from: FROM_MOCK,
            gas: '0x5208' as Hex,
            maxFeePerGas: '0x5d21dba00' as Hex,
            maxPriorityFeePerGas: '0x3b9aca00' as Hex,
            to: '0xdest' as Hex,
            value: '0x4d2' as Hex,
          },
        ];

        getRelaySubmitCallsMock.mockResolvedValue({ calls });

        const quote = buildQuote();

        await validateRelayQuotes({
          messenger,
          quotes: [quote],
          transaction: TRANSACTION_MOCK,
        });

        expect(validateQuoteExecutionMock).toHaveBeenCalledWith(
          expect.objectContaining({
            simulation: {
              transactions: [
                {
                  data: '0xdata',
                  from: FROM_MOCK,
                  gas: '0x5208',
                  maxFeePerGas: '0x5d21dba00',
                  maxPriorityFeePerGas: '0x3b9aca00',
                  to: '0xdest',
                  value: '0x4d2',
                },
              ],
            },
          }),
        );
      });

      it('omits gas from normal simulation when gas is zero', async () => {
        getRelaySubmitCallsMock.mockResolvedValue({
          calls: [
            {
              data: '0xdata',
              from: FROM_MOCK,
              gas: '0x0',
              to: '0xto',
              value: '0x0',
            },
          ],
        });
        const quote = buildQuote(
          {},
          {
            metamask: { gasLimits: [], is7702: false, isExecute: false },
          },
        );
        await validateRelayQuotes({
          messenger,
          quotes: [quote],
          transaction: TRANSACTION_MOCK,
        });
        const simulationTx =
          validateQuoteExecutionMock.mock.calls[0][0].simulation
            .transactions[0];
        expect(simulationTx).not.toHaveProperty('gas');
      });
    });

    describe('7702 batch simulation (is7702 true, no executeRequest)', () => {
      it('passes 7702 batch simulation to validateQuoteExecution', async () => {
        const calls = [
          {
            data: '0xdata' as Hex,
            from: FROM_MOCK,
            to: '0xdest' as Hex,
            value: '0x4d2' as Hex,
          },
        ];

        getRelaySubmitCallsMock.mockResolvedValue({ calls });

        const quote = buildQuote({}, {
          metamask: { gasLimits: [21000], is7702: true, isExecute: false },
          request: {},
        } as Partial<RelayQuote>);

        await validateRelayQuotes({
          messenger,
          quotes: [quote],
          transaction: TRANSACTION_MOCK,
        });

        expect(generateEIP7702BatchTransactionMock).toHaveBeenCalledTimes(1);
        expect(validateQuoteExecutionMock).toHaveBeenCalledWith(
          expect.objectContaining({
            simulation: expect.objectContaining({
              transactions: [
                expect.objectContaining({
                  data: '0xbatchdata',
                  to: '0xbatchto',
                  value: '0x0',
                  gas: '0x5208',
                }),
              ],
            }),
          }),
        );
      });

      it('omits gas in 7702 batch simulation when gasLimits[0] is undefined', async () => {
        const calls = [
          {
            data: '0xdata' as Hex,
            from: FROM_MOCK,
            to: '0xdest' as Hex,
            value: '0x4d2' as Hex,
          },
        ];

        getRelaySubmitCallsMock.mockResolvedValue({ calls });

        const quote = buildQuote({}, {
          metamask: { gasLimits: [], is7702: true, isExecute: false },
          request: {},
        } as Partial<RelayQuote>);

        await validateRelayQuotes({
          messenger,
          quotes: [quote],
          transaction: TRANSACTION_MOCK,
        });

        expect(validateQuoteExecutionMock).toHaveBeenCalledWith(
          expect.objectContaining({
            simulation: expect.objectContaining({
              transactions: [
                expect.not.objectContaining({ gas: expect.anything() }),
              ],
            }),
          }),
        );
      });

      it('includes authorizationList on transaction when authorizationList is present', async () => {
        const calls = [
          {
            data: '0xdata' as Hex,
            from: FROM_MOCK,
            to: '0xdest' as Hex,
            value: '0x4d2' as Hex,
          },
        ];

        getRelaySubmitCallsMock.mockResolvedValue({ calls });

        const quote = buildQuote({}, {
          metamask: { gasLimits: [21000], is7702: true, isExecute: false },
          request: {
            authorizationList: [
              {
                address: '0xabc',
                chainId: 1,
                nonce: 1,
                r: '0xr',
                s: '0xs',
                yParity: 0,
              },
            ],
          },
        } as Partial<RelayQuote>);

        await validateRelayQuotes({
          messenger,
          quotes: [quote],
          transaction: TRANSACTION_MOCK,
        });

        expect(validateQuoteExecutionMock).toHaveBeenCalledWith(
          expect.objectContaining({
            simulation: expect.objectContaining({
              transactions: [
                expect.objectContaining({
                  authorizationList: [{ address: '0xabc', from: FROM_MOCK }],
                }),
              ],
            }),
          }),
        );
      });

      it('adds the authorization signed by the transaction account when it is not the sender', async () => {
        getRelaySubmitCallsMock.mockResolvedValue({
          calls: [
            {
              data: '0xdata',
              from: FROM_MOCK,
              to: '0xdest',
              value: '0x0',
            },
          ],
        });

        const quote = buildQuote({}, {
          metamask: { gasLimits: [21000], is7702: true, isExecute: false },
          request: {
            authorizationList: [
              {
                address: '0xabc',
                chainId: 1,
                nonce: 0,
                r: '0xr',
                s: '0xs',
                yParity: 0,
              },
            ],
          },
        } as unknown as Partial<RelayQuote>);

        await validateRelayQuotes({
          messenger,
          quotes: [quote],
          transaction: {
            ...TRANSACTION_MOCK,
            txParams: { from: REFUND_TO_MOCK },
          },
        });

        expect(
          validateQuoteExecutionMock.mock.calls[0][0].simulation.transactions[0]
            .authorizationList,
        ).toStrictEqual([
          { address: '0xabc', from: FROM_MOCK },
          { address: '0xabc', from: REFUND_TO_MOCK },
        ]);
      });

      it('includes authorizationList from the EIP-7702 upgrade contract when the quote has no authorizationList', async () => {
        getRemoteFeatureFlagControllerStateMock.mockReturnValue({
          ...getDefaultRemoteFeatureFlagControllerState(),
          remoteFeatureFlags: {
            confirmations_pay_extended: {
              payStrategies: {
                relay: { validationEnabled: { default: true } },
              },
            },
            confirmations_eip_7702: {
              contracts: {
                [CHAIN_ID_MOCK]: [
                  { address: '0xdelegator' as Hex, signature: '0xsig' as Hex },
                ],
              },
            },
          },
        });

        const calls = [
          {
            data: '0xdata' as Hex,
            from: FROM_MOCK,
            to: '0xdest' as Hex,
            value: '0x4d2' as Hex,
          },
        ];

        getRelaySubmitCallsMock.mockResolvedValue({ calls });

        const quote = buildQuote({}, {
          metamask: { gasLimits: [21000], is7702: true, isExecute: false },
          request: {},
        } as Partial<RelayQuote>);

        await validateRelayQuotes({
          messenger,
          quotes: [quote],
          transaction: TRANSACTION_MOCK,
        });

        expect(validateQuoteExecutionMock).toHaveBeenCalledWith(
          expect.objectContaining({
            simulation: expect.objectContaining({
              transactions: [
                expect.objectContaining({
                  authorizationList: [
                    { address: '0xdelegator', from: FROM_MOCK },
                  ],
                }),
              ],
            }),
          }),
        );
      });

      it('omits authorizationList when neither the quote nor the upgrade contract provide an address', async () => {
        const calls = [
          {
            data: '0xdata' as Hex,
            from: FROM_MOCK,
            to: '0xdest' as Hex,
            value: '0x4d2' as Hex,
          },
        ];

        getRelaySubmitCallsMock.mockResolvedValue({ calls });

        const quote = buildQuote({}, {
          metamask: { gasLimits: [21000], is7702: true, isExecute: false },
          request: {},
        } as Partial<RelayQuote>);

        await validateRelayQuotes({
          messenger,
          quotes: [quote],
          transaction: TRANSACTION_MOCK,
        });

        expect(validateQuoteExecutionMock).toHaveBeenCalledWith(
          expect.objectContaining({
            simulation: expect.objectContaining({
              transactions: [
                expect.not.objectContaining({
                  authorizationList: expect.anything(),
                }),
              ],
            }),
          }),
        );
      });

      it('does not set mock7702From on simulation', async () => {
        const calls = [
          {
            data: '0xdata' as Hex,
            from: FROM_MOCK,
            to: '0xdest' as Hex,
            value: '0x4d2' as Hex,
          },
        ];

        getRelaySubmitCallsMock.mockResolvedValue({ calls });

        const quote = buildQuote({}, {
          metamask: { gasLimits: [21000], is7702: true, isExecute: false },
          request: {
            authorizationList: [
              {
                address: '0xabc',
                chainId: 1,
                nonce: 1,
                r: '0xr',
                s: '0xs',
                yParity: 0,
              },
            ],
          },
        } as Partial<RelayQuote>);

        await validateRelayQuotes({
          messenger,
          quotes: [quote],
          transaction: TRANSACTION_MOCK,
        });

        expect(validateQuoteExecutionMock).toHaveBeenCalledWith(
          expect.objectContaining({
            simulation: expect.not.objectContaining({
              mock7702From: expect.anything(),
            }),
          }),
        );
      });

      it('omits gas from 7702 batch simulation when gasLimits[0] is zero', async () => {
        getRelaySubmitCallsMock.mockResolvedValue({
          calls: [
            {
              data: '0xcall1',
              from: FROM_MOCK,
              gas: '0x5208',
              to: '0xdest1',
              value: '0x0',
            },
          ],
        });
        const quote = buildQuote(
          {},
          {
            metamask: { gasLimits: [0], is7702: true, isExecute: false },
          },
        );
        await validateRelayQuotes({
          messenger,
          quotes: [quote],
          transaction: TRANSACTION_MOCK,
        });
        const batchTx =
          validateQuoteExecutionMock.mock.calls[0][0].simulation
            .transactions[0];
        expect(batchTx).not.toHaveProperty('gas');
      });

      it('skips validation for a deposit-style Safe Predict withdraw even when the quote is 7702', async () => {
        const quote = buildQuote(
          { isPostQuote: true, refundTo: REFUND_TO_MOCK },
          {
            metamask: { gasLimits: [21000], is7702: true, isExecute: false },
            request: {
              authorizationList: [
                {
                  address: '0xabc' as Hex,
                  chainId: 1,
                  nonce: 1,
                  r: '0xr' as Hex,
                  s: '0xs' as Hex,
                  yParity: 0,
                },
              ],
            },
            steps: [DEPOSIT_STEP_MOCK],
          } as unknown as Partial<RelayQuote>,
        );

        await validateRelayQuotes({
          messenger,
          quotes: [quote],
          transaction: PREDICT_WITHDRAW_TRANSACTION_WITH_NESTED_MOCK,
        });

        // A Safe withdraw is a signed Safe `execTransaction` that converts USDC.e
        // to pUSD outside the controller's visible calls, so it is skipped before
        // any 7702 batch wrapper or simulation is built.
        expect(generateEIP7702BatchTransactionMock).not.toHaveBeenCalled();
        expect(getRelaySubmitCallsMock).not.toHaveBeenCalled();
        expect(validateQuoteExecutionMock).not.toHaveBeenCalled();
      });
    });

    describe('execute simulation (isExecute true)', () => {
      const EXECUTE_REQUEST_MOCK = {
        executionKind: 'rawCalls' as const,
        data: {
          chainId: 1,
          to: '0xdelegationManager' as Hex,
          data: '0xdelegationdata' as Hex,
          value: '0',
        },
        executionOptions: { subsidizeFees: false },
        requestId: '0xreqid',
      };

      it('passes execute simulation to validateQuoteExecution', async () => {
        getRelaySubmitCallsMock.mockResolvedValue({ calls: [] });
        getRelayExecuteRequestMock.mockResolvedValue(EXECUTE_REQUEST_MOCK);

        const quote = buildQuote(
          {},
          {
            metamask: { gasLimits: [], is7702: false, isExecute: true },
          },
        );

        await validateRelayQuotes({
          messenger,
          quotes: [quote],
          transaction: TRANSACTION_MOCK,
        });

        expect(getRelayExecuteRequestMock).toHaveBeenCalledWith({
          allParams: [],
          messenger,
          quote,
          requestId: REQUEST_ID_MOCK,
          transaction: TRANSACTION_MOCK,
        });

        expect(validateQuoteExecutionMock).toHaveBeenCalledWith(
          expect.objectContaining({
            simulation: expect.objectContaining({
              transactions: [
                expect.objectContaining({
                  data: '0xdelegationdata',
                  from: FROM_MOCK,
                  to: '0xdelegationManager',
                }),
              ],
            }),
          }),
        );
      });

      it('includes authorizationList on execute simulation transaction when authorizationList is present', async () => {
        const executeRequestWithAuth = {
          ...EXECUTE_REQUEST_MOCK,
          data: {
            ...EXECUTE_REQUEST_MOCK.data,
            authorizationList: [
              {
                address: '0xabc' as Hex,
                chainId: 1,
                nonce: 1,
                yParity: 0,
                r: '0xr' as Hex,
                s: '0xs' as Hex,
              },
            ],
          },
        };

        getRelaySubmitCallsMock.mockResolvedValue({ calls: [] });
        getRelayExecuteRequestMock.mockResolvedValue(executeRequestWithAuth);

        const quote = buildQuote(
          {},
          {
            metamask: { gasLimits: [], is7702: false, isExecute: true },
          },
        );

        await validateRelayQuotes({
          messenger,
          quotes: [quote],
          transaction: TRANSACTION_MOCK,
        });

        expect(validateQuoteExecutionMock).toHaveBeenCalledWith(
          expect.objectContaining({
            simulation: expect.objectContaining({
              transactions: [
                expect.objectContaining({
                  authorizationList: [{ address: '0xabc', from: FROM_MOCK }],
                }),
              ],
            }),
          }),
        );
      });

      it('does not set mock7702From on execute simulation', async () => {
        const executeRequestWithAuth = {
          ...EXECUTE_REQUEST_MOCK,
          data: {
            ...EXECUTE_REQUEST_MOCK.data,
            authorizationList: [
              {
                address: '0xabc' as Hex,
                chainId: 1,
                nonce: 1,
                yParity: 0,
                r: '0xr' as Hex,
                s: '0xs' as Hex,
              },
            ],
          },
        };

        getRelaySubmitCallsMock.mockResolvedValue({ calls: [] });
        getRelayExecuteRequestMock.mockResolvedValue(executeRequestWithAuth);

        const quote = buildQuote(
          {},
          {
            metamask: { gasLimits: [], is7702: false, isExecute: true },
          },
        );

        await validateRelayQuotes({
          messenger,
          quotes: [quote],
          transaction: TRANSACTION_MOCK,
        });

        expect(validateQuoteExecutionMock).toHaveBeenCalledWith(
          expect.objectContaining({
            simulation: expect.not.objectContaining({
              mock7702From: expect.anything(),
            }),
          }),
        );
      });

      it('does not call getRelayExecuteRequest when isExecute is false', async () => {
        getRelaySubmitCallsMock.mockResolvedValue({ calls: [] });

        const quote = buildQuote();

        await validateRelayQuotes({
          messenger,
          quotes: [quote],
          transaction: TRANSACTION_MOCK,
        });

        expect(getRelayExecuteRequestMock).not.toHaveBeenCalled();
        expect(validateQuoteExecutionMock).toHaveBeenCalledWith(
          expect.objectContaining({
            simulation: expect.objectContaining({
              transactions: expect.any(Array),
            }),
          }),
        );
      });

      it('skips validation for a deposit-style Safe Predict withdraw even when the quote is execute', async () => {
        const quote = buildQuote(
          { isPostQuote: true, refundTo: REFUND_TO_MOCK },
          {
            metamask: { gasLimits: [], is7702: false, isExecute: true },
            steps: [DEPOSIT_STEP_MOCK],
          } as unknown as Partial<RelayQuote>,
        );

        await validateRelayQuotes({
          messenger,
          quotes: [quote],
          transaction: PREDICT_WITHDRAW_TRANSACTION_WITH_NESTED_MOCK,
        });

        // The real submit is a signed Safe `execTransaction`, not a
        // `redeemDelegations` authorized for the EOA, and it converts USDC.e to
        // pUSD outside the controller's visible calls. It is skipped before the
        // execute request or any simulation is built.
        expect(getRelayExecuteRequestMock).not.toHaveBeenCalled();
        expect(getRelaySubmitCallsMock).not.toHaveBeenCalled();
        expect(validateQuoteExecutionMock).not.toHaveBeenCalled();
      });
    });
  });

  it('returns early without validating when Relay validation is disabled', async () => {
    getRemoteFeatureFlagControllerStateMock.mockReturnValue({
      ...getDefaultRemoteFeatureFlagControllerState(),
    });

    await validateRelayQuotes({
      messenger,
      quotes: [buildQuote()],
      transaction: TRANSACTION_MOCK,
    });

    expect(getRelaySubmitCallsMock).not.toHaveBeenCalled();
    expect(validateQuoteExecutionMock).not.toHaveBeenCalled();
  });

  it('skips validation when per-type override is false', async () => {
    getRemoteFeatureFlagControllerStateMock.mockReturnValue({
      ...getDefaultRemoteFeatureFlagControllerState(),
      remoteFeatureFlags: {
        confirmations_pay_extended: {
          payStrategies: {
            relay: {
              validationEnabled: {
                default: true,
                transactionTypes: { simpleSend: false },
              },
            },
          },
        },
      },
    });

    await validateRelayQuotes({
      messenger,
      quotes: [buildQuote()],
      transaction: { ...TRANSACTION_MOCK, type: 'simpleSend' as never },
    });

    expect(getRelaySubmitCallsMock).not.toHaveBeenCalled();
    expect(validateQuoteExecutionMock).not.toHaveBeenCalled();
  });

  it('runs validation when per-type override is true and default is false', async () => {
    getRemoteFeatureFlagControllerStateMock.mockReturnValue({
      ...getDefaultRemoteFeatureFlagControllerState(),
      remoteFeatureFlags: {
        confirmations_pay_extended: {
          payStrategies: {
            relay: {
              validationEnabled: {
                default: false,
                transactionTypes: { simpleSend: true },
              },
            },
          },
        },
      },
    });

    getRelaySubmitCallsMock.mockResolvedValue({ calls: [] });

    await validateRelayQuotes({
      messenger,
      quotes: [buildQuote()],
      transaction: { ...TRANSACTION_MOCK, type: 'simpleSend' as never },
    });

    expect(validateQuoteExecutionMock).toHaveBeenCalled();
  });
});
