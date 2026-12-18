import { encode } from '@metamask/abi-utils';
import { bytesToHex } from '@metamask/byte-utils';
import type { Hex } from '@metamask/byte-utils';
import {
  ROOT_AUTHORITY,
  createAllowedCalldataTerms,
  createERC20TransferAmountTerms,
  createExactExecutionTerms,
  createLimitedCallsTerms,
  createRedeemerTerms,
  createTimestampTerms,
  createValueLteTerms,
} from '@metamask/delegation-core';
import { generateEIP7702BatchTransaction } from '@metamask/transaction-controller';
import { describe, it, expect } from 'vitest';

import {
  CARD_SIGN_IN_DOMAIN,
  CHOMP_SIGN_IN_DOMAIN,
  CHAIN_ID,
  CONFIG,
  CONTRACTS,
  MONEY_ACCOUNT,
  MONTHLY_PERIOD,
  MUSD,
  NOW,
  PREMIUM_VAULT,
  RECIPIENT,
  SUBSCRIPTION,
  SUBSCRIPTION_TREASURY,
  VAULT,
  YEARLY_PERIOD,
  buildApproveCall,
  buildClaimCalls,
  buildDepositCalls,
  buildSingleUseDelegation,
  buildStandingDelegation,
  buildSubscriptionDelegation,
  buildWithdrawCalls,
  encodeTransferToPrefix,
  UNRELATED_HASH,
  getDelegationTypedData,
  hashRequest,
  toHexMessage,
  wrapInExecute,
} from '../tests/fixtures.js';
import type { Execution, UnsignedDelegation } from '../tests/fixtures.js';
import {
  ERC7579_BATCH_DEFAULT_MODE,
  ERC7821_EXECUTE_SELECTOR,
} from './constants.js';
import { getMfaRequirement } from './get-mfa-requirement.js';
import type {
  MfaSignerContext,
  MfaRequirement,
  MfaWhitelistConfig,
  MfaWhitelistRule,
  MoneyAccountSignatureRequest,
} from './types.js';

const MINUTE = 60 * 1000;

/**
 * Evaluates a request as the Money Account's signer at {@link NOW}, signing
 * the hash a keyring computes for the request.
 *
 * @param request - The signature request.
 * @param context - Overrides of the default signer context.
 * @returns The MFA requirement.
 */
function evaluate(
  request: MoneyAccountSignatureRequest,
  context: Partial<MfaSignerContext> = {},
): MfaRequirement {
  return getMfaRequirement(request, {
    address: MONEY_ACCOUNT,
    hash: hashRequest(request),
    config: CONFIG,
    now: NOW,
    ...context,
  });
}

/**
 * Evaluates a personal message from the Money Account.
 *
 * @param message - The message text.
 * @param config - The whitelist config.
 * @returns The MFA requirement.
 */
function evaluateMessage(
  message: string,
  config: MfaWhitelistConfig = CONFIG,
): MfaRequirement {
  return evaluate(
    {
      method: 'signPersonalMessage',
      address: MONEY_ACCOUNT,
      message: toHexMessage(message),
    },
    { config },
  );
}

/**
 * Evaluates typed data V4 from the Money Account.
 *
 * @param data - The typed data.
 * @returns The MFA requirement.
 */
function evaluateTypedData(data: unknown): MfaRequirement {
  return evaluate({
    method: 'signTypedData',
    address: MONEY_ACCOUNT,
    version: 'V4',
    data,
  });
}

/**
 * Signs a delegation through `DelegationController` and evaluates the typed
 * data the Money keyring receives.
 *
 * @param delegation - The unsigned delegation.
 * @returns The MFA requirement.
 */
async function evaluateDelegation(
  delegation: UnsignedDelegation,
): Promise<MfaRequirement> {
  return evaluateTypedData(await getDelegationTypedData(delegation));
}

type TypedDataField = { name: string; type: string } & Record<string, unknown>;

/** Delegation typed data, typed loosely enough to corrupt it in tests. */
type TypedData = {
  types: Record<string, TypedDataField[]>;
  domain: Record<string, unknown>;
  message: Record<string, unknown> & { caveats: Record<string, unknown>[] };
};

type ModifyTypedData = (typedData: TypedData) => void;

/**
 * Evaluates the typed data of a delegation after modifying it.
 *
 * @param modify - Modifies a copy of the typed data in place.
 * @param delegation - The unsigned delegation.
 * @returns The MFA requirement.
 */
async function evaluateModifiedTypedData(
  modify: ModifyTypedData,
  delegation: UnsignedDelegation = buildStandingDelegation(),
): Promise<MfaRequirement> {
  const typedData = structuredClone(
    await getDelegationTypedData(delegation),
  ) as TypedData;
  modify(typedData);
  return evaluateTypedData(typedData);
}

const MALFORMED_REASON = /^Request is malformed: /u;

/**
 * Gets the reason a request requires MFA.
 *
 * @param requirement - The MFA requirement.
 * @returns The reason, or `undefined` if the request is whitelisted.
 */
function getReason(requirement: MfaRequirement): string | undefined {
  return requirement.mfaRequired ? requirement.reason : undefined;
}

/**
 * Builds a card provider sign-in message, as Mobile's `BaanxProvider` does.
 *
 * @param overrides - Fields to override.
 * @returns The message text.
 */
function buildCardSignInMessage(
  overrides: Partial<{
    domain: string;
    address: string;
    uri: string;
    chainId: string;
    issuedAt: string;
    expirationTime: string;
  }> = {},
): string {
  const {
    domain = CARD_SIGN_IN_DOMAIN,
    address = MONEY_ACCOUNT,
    uri = `https://${domain}`,
    chainId = '143',
    issuedAt = new Date(NOW).toISOString(),
    expirationTime = new Date(NOW + 2 * MINUTE).toISOString(),
  } = overrides;
  return `${domain} wants you to sign in with your Ethereum account:\n${address}\n\nProve address ownership\n\nURI: ${uri}\nVersion: 1\nChain ID: ${chainId}\nNonce: 5f2c1e0a-nonce\nIssued At: ${issuedAt}\nExpiration Time: ${expirationTime}`;
}

const PREDECESSOR = '0xc1c732b47c6604f94ae69db0a34ced0b03f1fbe8';

function buildChompSuccessorMessage(
  overrides: Partial<{
    domain: string;
    address: string;
    successor: string;
    predecessor: string;
    resourcePredecessor: string;
    uri: string;
    chainId: string;
    issuedAt: string;
    expirationTime: string;
  }> = {},
): string {
  const {
    domain = CHOMP_SIGN_IN_DOMAIN,
    address = MONEY_ACCOUNT,
    successor = MONEY_ACCOUNT.toLowerCase(),
    predecessor = PREDECESSOR,
    resourcePredecessor = predecessor,
    uri = `https://${domain}/`,
    chainId = '143',
    issuedAt = new Date(NOW).toISOString(),
    expirationTime = new Date(NOW + 5 * MINUTE).toISOString(),
  } = overrides;
  return `${domain} wants you to sign in with your Ethereum account:\n${address}\n\nAssociate ${successor} as the successor of ${predecessor} for CHOMP Money Account migration.\n\nURI: ${uri}\nVersion: 1\nChain ID: ${chainId}\nNonce: f60ff0d2a6c02b70ce5106097dabd163\nIssued At: ${issuedAt}\nExpiration Time: ${expirationTime}\nRequest ID: bcde79a3-12a8-419a-b404-579f7b5f69c3\nResources:\n- urn:chomp:profile:79678b20-061e-4246-a1de-5dc1a8074564\n- urn:chomp:purpose:ASSOCIATE_SUCCESSOR\n- urn:chomp:predecessor:${resourcePredecessor}`;
}

const whitelistedAs = (rule: MfaWhitelistRule): MfaRequirement => ({
  mfaRequired: false,
  rule,
});

const mfaRequired = (reason: string): MfaRequirement => ({
  mfaRequired: true,
  reason,
});

describe('getMfaRequirement', () => {
  describe('request validation', () => {
    const chompAuthentication: MoneyAccountSignatureRequest = {
      method: 'signPersonalMessage',
      address: MONEY_ACCOUNT,
      message: toHexMessage(`CHOMP Authentication ${NOW}`),
    };

    it.each([
      ['not an address', '0x1234'],
      ['not a string', 1],
    ])(
      'requires MFA when the signing account is %s',
      (_description, address) => {
        expect(
          evaluate(chompAuthentication, { address: address as Hex }),
        ).toStrictEqual(mfaRequired('Address is not an address'));
      },
    );

    it.each([
      ['for another account', RECIPIENT],
      ['for an address that is not an address', '0x1234'],
      ['without an address', undefined],
    ])(
      'requires MFA when the request is %s',
      (_description, requestAddress) => {
        const request = {
          ...chompAuthentication,
          address: requestAddress,
        } as MoneyAccountSignatureRequest;

        expect(evaluate(request)).toStrictEqual(
          mfaRequired('Request is not for the signing account'),
        );
      },
    );

    it('requires MFA when a whitelisted delegation from another account is signed by the Money Account', async () => {
      const request: MoneyAccountSignatureRequest = {
        method: 'signTypedData',
        address: RECIPIENT,
        version: 'V4',
        data: await getDelegationTypedData({
          ...buildStandingDelegation(),
          delegator: RECIPIENT,
        }),
      };

      expect(evaluate(request)).toStrictEqual(
        mfaRequired('Request is not for the signing account'),
      );
    });

    it('accepts the signing account in any case', () => {
      const request: MoneyAccountSignatureRequest = {
        ...chompAuthentication,
        address: `0x${'ab'.repeat(20)}`,
      };

      expect(
        evaluate(request, { address: `0x${'AB'.repeat(20)}` }),
      ).toStrictEqual(whitelistedAs('chomp-authentication'));
    });

    it('requires MFA for an unsupported method', () => {
      expect(
        evaluate({
          method: 'signTransaction',
          address: MONEY_ACCOUNT,
        } as unknown as MoneyAccountSignatureRequest),
      ).toStrictEqual(mfaRequired('Request method is not supported'));
    });

    it('requires MFA instead of throwing on a malformed request', () => {
      expect(
        getReason(evaluate(null as unknown as MoneyAccountSignatureRequest)),
      ).toMatch(MALFORMED_REASON);
    });

    it('requires MFA instead of throwing on a malformed signer context', () => {
      expect(
        getReason(
          getMfaRequirement(
            {
              method: 'signPersonalMessage',
              address: MONEY_ACCOUNT,
              message: toHexMessage(`CHOMP Authentication ${NOW}`),
            },
            null as unknown as MfaSignerContext,
          ),
        ),
      ).toMatch(MALFORMED_REASON);
    });

    it('requires MFA when the request throws a non-error', () => {
      const nonError = 'boom';
      const request = {
        get address(): Hex {
          // Intentionally throw a non-Error to test how it is reported
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw nonError;
        },
      } as unknown as MoneyAccountSignatureRequest;

      expect(evaluate(request)).toStrictEqual(
        mfaRequired('Request is malformed: boom'),
      );
    });

    it('uses the current time by default', () => {
      const request: MoneyAccountSignatureRequest = {
        method: 'signPersonalMessage',
        address: MONEY_ACCOUNT,
        message: toHexMessage(`CHOMP Authentication ${Date.now()}`),
      };

      expect(
        getMfaRequirement(request, {
          address: MONEY_ACCOUNT,
          hash: hashRequest(request),
          config: CONFIG,
        }),
      ).toStrictEqual(whitelistedAs('chomp-authentication'));
    });
  });

  describe('hash binding', () => {
    const chompAuthentication: MoneyAccountSignatureRequest = {
      method: 'signPersonalMessage',
      address: MONEY_ACCOUNT,
      message: toHexMessage(`CHOMP Authentication ${NOW}`),
    };

    const authorization: MoneyAccountSignatureRequest = {
      method: 'signEip7702Authorization',
      address: MONEY_ACCOUNT,
      authorization: [143, CONTRACTS.EIP7702StatelessDeleGatorImpl, 0],
    };

    /**
     * Builds the request for a delegation, as the Money keyring receives it.
     *
     * @param delegation - The unsigned delegation.
     * @returns The signature request.
     */
    async function buildDelegationRequest(
      delegation: UnsignedDelegation,
    ): Promise<MoneyAccountSignatureRequest> {
      return {
        method: 'signTypedData',
        address: MONEY_ACCOUNT,
        version: 'V4',
        data: await getDelegationTypedData(delegation),
      };
    }

    it.each([
      ['not hex', 'CHOMP'],
      ['shorter than 32 bytes', `0x${'ab'.repeat(31)}`],
      ['longer than 32 bytes', `0x${'ab'.repeat(33)}`],
      ['not a string', 1],
    ])('requires MFA when the hash is %s', (_description, hash) => {
      expect(
        evaluate(chompAuthentication, { hash: hash as Hex }),
      ).toStrictEqual(mfaRequired('Hash is not 32 bytes'));
    });

    it('accepts the hash in any case', () => {
      expect(
        evaluate(chompAuthentication, {
          hash: `0x${hashRequest(chompAuthentication).slice(2).toUpperCase()}`,
        }),
      ).toStrictEqual(whitelistedAs('chomp-authentication'));
    });

    it('requires MFA when a whitelisted message comes with the hash of another message', () => {
      const otherMessage: MoneyAccountSignatureRequest = {
        ...chompAuthentication,
        message: toHexMessage('Transfer everything'),
      };

      expect(
        evaluate(chompAuthentication, { hash: hashRequest(otherMessage) }),
      ).toStrictEqual(mfaRequired('Hash does not match the request'));
    });

    it('requires MFA when a whitelisted authorization comes with the hash of another authorization', () => {
      const otherAuthorization: MoneyAccountSignatureRequest = {
        ...authorization,
        authorization: [143, RECIPIENT, 0],
      };

      expect(
        evaluate(authorization, { hash: hashRequest(otherAuthorization) }),
      ).toStrictEqual(mfaRequired('Hash does not match the request'));
    });

    it('requires MFA when a whitelisted deposit comes with the hash of a withdrawal', async () => {
      const deposit = await buildDelegationRequest(
        buildSingleUseDelegation(buildDepositCalls()),
      );
      const withdrawal = await buildDelegationRequest(
        buildSingleUseDelegation(buildWithdrawCalls()),
      );

      expect(
        evaluate(deposit, { hash: hashRequest(withdrawal) }),
      ).toStrictEqual(mfaRequired('Hash does not match the request'));
    });

    it('requires MFA when a whitelisted delegation comes with the hash of the same delegation with another salt', async () => {
      const delegation = buildStandingDelegation();
      const request = await buildDelegationRequest(delegation);
      const resalted = await buildDelegationRequest({
        ...delegation,
        salt: `0x${'ce'.repeat(32)}`,
      });

      expect(evaluate(request, { hash: hashRequest(resalted) })).toStrictEqual(
        mfaRequired('Hash does not match the request'),
      );
    });

    it('requires MFA when a whitelisted delegation comes with an unrelated hash', async () => {
      const request = await buildDelegationRequest(buildStandingDelegation());

      expect(evaluate(request, { hash: UNRELATED_HASH })).toStrictEqual(
        mfaRequired('Hash does not match the request'),
      );
    });

    it('reports why a request is not whitelisted before checking its hash', () => {
      const request: MoneyAccountSignatureRequest = {
        ...chompAuthentication,
        message: toHexMessage('Transfer everything'),
      };

      expect(evaluate(request, { hash: UNRELATED_HASH })).toStrictEqual(
        mfaRequired('Message does not match a whitelisted format'),
      );
    });

    it.each([0, 1, 127, 128, 255, 256, Number.MAX_SAFE_INTEGER])(
      'matches the hash of an authorization with nonce %d',
      (nonce) => {
        const request: MoneyAccountSignatureRequest = {
          ...authorization,
          authorization: [143, CONTRACTS.EIP7702StatelessDeleGatorImpl, nonce],
        };

        expect(evaluate(request)).toStrictEqual(
          whitelistedAs('eip7702-authorization'),
        );
      },
    );
  });

  describe('signPersonalMessage', () => {
    it('requires MFA when the message is not hex', () => {
      expect(
        evaluate({
          method: 'signPersonalMessage',
          address: MONEY_ACCOUNT,
          message: `CHOMP Authentication ${NOW}` as Hex,
        }),
      ).toStrictEqual(mfaRequired('Message is not hex-encoded UTF-8'));
    });

    it('requires MFA when the message is not valid UTF-8', () => {
      expect(
        evaluate({
          method: 'signPersonalMessage',
          address: MONEY_ACCOUNT,
          message: '0xff',
        }),
      ).toStrictEqual(mfaRequired('Message is not hex-encoded UTF-8'));
    });

    it('requires MFA for any other message', () => {
      expect(evaluateMessage('Sign in to example.com')).toStrictEqual(
        mfaRequired('Message does not match a whitelisted format'),
      );
    });

    describe('CHOMP authentication', () => {
      it('whitelists a message with a fresh timestamp', () => {
        expect(evaluateMessage(`CHOMP Authentication ${NOW}`)).toStrictEqual(
          whitelistedAs('chomp-authentication'),
        );
      });

      it('tolerates clock skew within the maximum message age', () => {
        expect(
          evaluateMessage(`CHOMP Authentication ${NOW + 4 * MINUTE}`),
        ).toStrictEqual(whitelistedAs('chomp-authentication'));
      });

      it('requires MFA for a stale timestamp', () => {
        expect(
          evaluateMessage(`CHOMP Authentication ${NOW - 6 * MINUTE}`),
        ).toStrictEqual(
          mfaRequired('CHOMP authentication timestamp is not fresh'),
        );
      });

      it('honours a configured maximum message age', () => {
        expect(
          evaluateMessage(`CHOMP Authentication ${NOW - 2 * MINUTE}`, {
            ...CONFIG,
            maxMessageAge: MINUTE,
          }),
        ).toStrictEqual(
          mfaRequired('CHOMP authentication timestamp is not fresh'),
        );
      });

      it('requires MFA for a message with extra content', () => {
        expect(
          evaluateMessage(`CHOMP Authentication ${NOW}\nand more`),
        ).toStrictEqual(
          mfaRequired('Message does not match a whitelisted format'),
        );
      });
    });

    describe('Rewards binding', () => {
      const bindingFor = (address: string, timestamp: number): string =>
        `metamask-rewards:money-account-binding:sub-123:${address}:${timestamp}`;

      it('whitelists a binding of the Money Account with a fresh timestamp', () => {
        expect(evaluateMessage(bindingFor(MONEY_ACCOUNT, NOW))).toStrictEqual(
          whitelistedAs('rewards-binding'),
        );
      });

      it('requires MFA for a binding of another address', () => {
        expect(evaluateMessage(bindingFor(RECIPIENT, NOW))).toStrictEqual(
          mfaRequired('Rewards binding is not for the Money Account'),
        );
      });

      it('requires MFA for a stale timestamp', () => {
        expect(
          evaluateMessage(bindingFor(MONEY_ACCOUNT, NOW - 10 * MINUTE)),
        ).toStrictEqual(mfaRequired('Rewards binding timestamp is not fresh'));
      });
    });

    describe('CHOMP successor association', () => {
      it('whitelists a fresh association of the Money Account as successor', () => {
        expect(evaluateMessage(buildChompSuccessorMessage())).toStrictEqual(
          whitelistedAs('chomp-successor-association'),
        );
      });

      it('requires MFA when no CHOMP domain is configured', () => {
        expect(
          evaluateMessage(buildChompSuccessorMessage(), {
            ...CONFIG,
            chompSignInDomain: undefined,
          }),
        ).toStrictEqual(
          mfaRequired('Sign-in message is not for the CHOMP domain'),
        );
      });

      it('requires MFA for another domain', () => {
        expect(
          evaluateMessage(
            buildChompSuccessorMessage({ domain: 'evil.example' }),
          ),
        ).toStrictEqual(
          mfaRequired('Sign-in message is not for the CHOMP domain'),
        );
      });

      it('requires MFA when the URI does not match the domain', () => {
        expect(
          evaluateMessage(
            buildChompSuccessorMessage({ uri: 'https://evil.example/' }),
          ),
        ).toStrictEqual(
          mfaRequired('Sign-in message URI does not match its domain'),
        );
      });

      it.each([
        ['signer', { address: RECIPIENT }],
        ['successor', { successor: RECIPIENT }],
      ])('requires MFA when the %s is another address', (_name, overrides) => {
        expect(
          evaluateMessage(buildChompSuccessorMessage(overrides)),
        ).toStrictEqual(
          mfaRequired('Sign-in message is not for the Money Account'),
        );
      });

      it('requires MFA when the statement and resources name different predecessors', () => {
        expect(
          evaluateMessage(
            buildChompSuccessorMessage({ resourcePredecessor: RECIPIENT }),
          ),
        ).toStrictEqual(mfaRequired('Sign-in message names two predecessors'));
      });

      it('requires MFA for another chain', () => {
        expect(
          evaluateMessage(buildChompSuccessorMessage({ chainId: '59144' })),
        ).toStrictEqual(
          mfaRequired('Sign-in message is not for the Money Account chain'),
        );
      });

      it('requires MFA when the message has expired', () => {
        expect(
          evaluateMessage(
            buildChompSuccessorMessage({
              issuedAt: new Date(NOW - 3 * MINUTE).toISOString(),
              expirationTime: new Date(NOW - MINUTE).toISOString(),
            }),
          ),
        ).toStrictEqual(mfaRequired('Sign-in message is expired or not fresh'));
      });

      it('requires MFA for another purpose', () => {
        expect(
          evaluateMessage(
            buildChompSuccessorMessage().replace(
              'urn:chomp:purpose:ASSOCIATE_SUCCESSOR',
              'urn:chomp:purpose:ASSOCIATE',
            ),
          ),
        ).toStrictEqual(
          mfaRequired('Message does not match a whitelisted format'),
        );
      });
    });

    describe('card provider sign-in', () => {
      it('whitelists a fresh sign-in message for the Money Account', () => {
        expect(evaluateMessage(buildCardSignInMessage())).toStrictEqual(
          whitelistedAs('card-sign-in'),
        );
      });

      it('requires MFA when no sign-in domain is configured', () => {
        expect(
          evaluateMessage(buildCardSignInMessage(), {
            ...CONFIG,
            cardSignInDomain: undefined,
          }),
        ).toStrictEqual(
          mfaRequired('Sign-in message is not for the card sign-in domain'),
        );
      });

      it('requires MFA for another domain', () => {
        expect(
          evaluateMessage(buildCardSignInMessage({ domain: 'evil.example' })),
        ).toStrictEqual(
          mfaRequired('Sign-in message is not for the card sign-in domain'),
        );
      });

      it('requires MFA when the URI does not match the domain', () => {
        expect(
          evaluateMessage(
            buildCardSignInMessage({ uri: 'https://evil.example' }),
          ),
        ).toStrictEqual(
          mfaRequired('Sign-in message URI does not match its domain'),
        );
      });

      it('requires MFA for another address', () => {
        expect(
          evaluateMessage(buildCardSignInMessage({ address: RECIPIENT })),
        ).toStrictEqual(
          mfaRequired('Sign-in message is not for the Money Account'),
        );
      });

      it('requires MFA for another chain', () => {
        expect(
          evaluateMessage(buildCardSignInMessage({ chainId: '59144' })),
        ).toStrictEqual(
          mfaRequired('Sign-in message is not for the Money Account chain'),
        );
      });

      it.each([
        ['issue time is not an ISO timestamp', { issuedAt: 'yesterday' }],
        [
          'issue time is not in canonical form',
          { issuedAt: '2026-10-09T12:00:00Z' },
        ],
        ['expiry is not an ISO timestamp', { expirationTime: 'soon' }],
        [
          'issue time is stale',
          {
            issuedAt: new Date(NOW - 10 * MINUTE).toISOString(),
            expirationTime: new Date(NOW - 8 * MINUTE).toISOString(),
          },
        ],
        [
          'expiry is not after the issue time',
          { expirationTime: new Date(NOW).toISOString() },
        ],
        [
          'expiry is too far after the issue time',
          { expirationTime: new Date(NOW + 10 * MINUTE).toISOString() },
        ],
        [
          'message has expired',
          {
            issuedAt: new Date(NOW - 3 * MINUTE).toISOString(),
            expirationTime: new Date(NOW - MINUTE).toISOString(),
          },
        ],
      ])('requires MFA when the %s', (_description, overrides) => {
        expect(
          evaluateMessage(buildCardSignInMessage(overrides)),
        ).toStrictEqual(mfaRequired('Sign-in message is expired or not fresh'));
      });
    });

    describe('Rewards claim proof', () => {
      /**
       * Builds a claim proof challenge, as the Rewards backend's
       * `buildChallengeMessage` does.
       *
       * @param overrides - Fields to override.
       * @returns The message text.
       */
      function buildClaimProofMessage(
        overrides: Partial<{
          earningAddress: string;
          amount: string;
          payTo: string;
          expires: string;
        }> = {},
      ): string {
        const {
          earningAddress = `eip155:${MONEY_ACCOUNT.toLowerCase()}`,
          amount = '25000000',
          payTo = MONEY_ACCOUNT,
          expires = new Date(NOW + 5 * MINUTE).toISOString(),
        } = overrides;
        return [
          'MetaMask Rewards - authorize a claim of mUSD earnings',
          `Earning address: ${earningAddress}`,
          `Amount: ${amount} mUSD base units`,
          `Pay to: ${payTo}`,
          'Claim intent: 2f2e7c4e-0d2e-4a6a-9a2e-1f0c9a6b7d31',
          `Expires: ${expires}`,
        ].join('\n');
      }

      it.each([
        ['expires in five minutes', NOW + 5 * MINUTE],
        ['expires within the clock skew allowance', NOW + 6 * MINUTE],
        ['expires right now', NOW],
      ])('whitelists a proof for the Money Account that %s', (_case, time) => {
        expect(
          evaluateMessage(
            buildClaimProofMessage({ expires: new Date(time).toISOString() }),
          ),
        ).toStrictEqual(whitelistedAs('rewards-claim-proof'));
      });

      it('whitelists a proof for an amount of zero, since the amount does not affect where funds go', () => {
        expect(
          evaluateMessage(buildClaimProofMessage({ amount: '0' })),
        ).toStrictEqual(whitelistedAs('rewards-claim-proof'));
      });

      it('compares the addresses case-insensitively', () => {
        expect(
          evaluateMessage(
            buildClaimProofMessage({
              earningAddress: `eip155:${MONEY_ACCOUNT.toUpperCase().replace('0X', '0x')}`,
              payTo: MONEY_ACCOUNT.toLowerCase(),
            }),
          ),
        ).toStrictEqual(whitelistedAs('rewards-claim-proof'));
      });

      it.each([
        [
          'earned by another address',
          { earningAddress: `eip155:${RECIPIENT}` },
        ],
        ['paying another address', { payTo: RECIPIENT }],
      ])('requires MFA for a proof %s', (_case, overrides) => {
        expect(
          evaluateMessage(buildClaimProofMessage(overrides)),
        ).toStrictEqual(
          mfaRequired('Rewards claim proof is not for the Money Account'),
        );
      });

      it.each([
        ['already expired', NOW - 1],
        ['expiring past the clock skew allowance', NOW + 6 * MINUTE + 1],
      ])('requires MFA for a proof %s', (_case, time) => {
        expect(
          evaluateMessage(
            buildClaimProofMessage({ expires: new Date(time).toISOString() }),
          ),
        ).toStrictEqual(
          mfaRequired('Rewards claim proof is expired or expires too late'),
        );
      });

      it('honours a configured maximum message age', () => {
        expect(
          evaluateMessage(buildClaimProofMessage(), {
            ...CONFIG,
            maxMessageAge: MINUTE,
          }),
        ).toStrictEqual(
          mfaRequired('Rewards claim proof is expired or expires too late'),
        );
      });

      it('requires MFA when the expiry is not an ISO timestamp', () => {
        expect(
          evaluateMessage(
            buildClaimProofMessage({ expires: String(NOW + MINUTE) }),
          ),
        ).toStrictEqual(
          mfaRequired('Rewards claim proof is expired or expires too late'),
        );
      });

      it.each([
        ['without the eip155 prefix', MONEY_ACCOUNT],
        ['as a CAIP-10 account with a chain', `eip155:143:${MONEY_ACCOUNT}`],
        ['in another namespace', `solana:${MONEY_ACCOUNT}`],
      ])('requires MFA for an earning address %s', (_case, earningAddress) => {
        expect(
          evaluateMessage(buildClaimProofMessage({ earningAddress })),
        ).toStrictEqual(
          mfaRequired('Message does not match a whitelisted format'),
        );
      });

      it.each([
        ['a negative amount', buildClaimProofMessage({ amount: '-1' })],
        ['extra content', `${buildClaimProofMessage()}\nand more`],
        [
          'a reordered field',
          buildClaimProofMessage().split('\n').reverse().join('\n'),
        ],
      ])('requires MFA for a proof with %s', (_case, message) => {
        expect(evaluateMessage(message)).toStrictEqual(
          mfaRequired('Message does not match a whitelisted format'),
        );
      });
    });

    describe('MoonPay wallet ownership', () => {
      const CUSTOMER_ID = '4b85d15e-f343-41c0-809c-85314cae2fa6';
      const nowDate = new Date(NOW);
      const todayDay = String(nowDate.getUTCDate()).padStart(2, '0');
      const todayMonth = String(nowDate.getUTCMonth() + 1).padStart(2, '0');
      const todayYear = nowDate.getUTCFullYear();

      const yesterdayDate = new Date(NOW - 24 * 60 * 60 * 1000);
      const yesterdayDay = String(yesterdayDate.getUTCDate()).padStart(2, '0');
      const yesterdayMonth = String(yesterdayDate.getUTCMonth() + 1).padStart(
        2,
        '0',
      );
      const yesterdayYear = yesterdayDate.getUTCFullYear();

      const tomorrowDate = new Date(NOW + 24 * 60 * 60 * 1000);
      const tomorrowDay = String(tomorrowDate.getUTCDate()).padStart(2, '0');
      const tomorrowMonth = String(tomorrowDate.getUTCMonth() + 1).padStart(
        2,
        '0',
      );
      const tomorrowYear = tomorrowDate.getUTCFullYear();

      /**
       * Builds a MoonPay wallet ownership message.
       *
       * @param overrides - Fields to override.
       * @returns The message text.
       */
      function buildOwnershipMessage(
        overrides: Partial<{
          address: string;
          customerId: string;
          day: string;
          month: string;
          year: number;
        }> = {},
      ): string {
        const {
          address = MONEY_ACCOUNT,
          customerId = CUSTOMER_ID,
          day = todayDay,
          month = todayMonth,
          year = todayYear,
        } = overrides;
        return `I am verifying ownership of the wallet address ${address} as customer ${customerId}. This message was signed on ${day}/${month}/${year} to confirm my control over this wallet.`;
      }

      it('whitelists a message for the Money Account with today UTC', () => {
        expect(evaluateMessage(buildOwnershipMessage())).toStrictEqual(
          whitelistedAs('moonpay-wallet-ownership'),
        );
      });

      it('whitelists a message with yesterday UTC', () => {
        expect(
          evaluateMessage(
            buildOwnershipMessage({
              day: yesterdayDay,
              month: yesterdayMonth,
              year: yesterdayYear,
            }),
          ),
        ).toStrictEqual(whitelistedAs('moonpay-wallet-ownership'));
      });

      it('whitelists a message with tomorrow UTC', () => {
        expect(
          evaluateMessage(
            buildOwnershipMessage({
              day: tomorrowDay,
              month: tomorrowMonth,
              year: tomorrowYear,
            }),
          ),
        ).toStrictEqual(whitelistedAs('moonpay-wallet-ownership'));
      });

      it('compares the address case-insensitively', () => {
        expect(
          evaluateMessage(
            buildOwnershipMessage({
              address: MONEY_ACCOUNT.toUpperCase().replace('0X', '0x'),
            }),
          ),
        ).toStrictEqual(whitelistedAs('moonpay-wallet-ownership'));
      });

      it('accepts lowercase address', () => {
        expect(
          evaluateMessage(
            buildOwnershipMessage({
              address: MONEY_ACCOUNT.toLowerCase(),
            }),
          ),
        ).toStrictEqual(whitelistedAs('moonpay-wallet-ownership'));
      });

      it('requires MFA for another address', () => {
        expect(
          evaluateMessage(buildOwnershipMessage({ address: RECIPIENT })),
        ).toStrictEqual(
          mfaRequired('MoonPay ownership message is not for the Money Account'),
        );
      });

      it('requires MFA for a date 2 days ago', () => {
        const twoDaysAgo = new Date(NOW - 2 * 24 * 60 * 60 * 1000);
        expect(
          evaluateMessage(
            buildOwnershipMessage({
              day: String(twoDaysAgo.getUTCDate()).padStart(2, '0'),
              month: String(twoDaysAgo.getUTCMonth() + 1).padStart(2, '0'),
              year: twoDaysAgo.getUTCFullYear(),
            }),
          ),
        ).toStrictEqual(mfaRequired('MoonPay ownership date is not fresh'));
      });

      it('requires MFA for a date 2 days ahead', () => {
        const twoDaysAhead = new Date(NOW + 2 * 24 * 60 * 60 * 1000);
        expect(
          evaluateMessage(
            buildOwnershipMessage({
              day: String(twoDaysAhead.getUTCDate()).padStart(2, '0'),
              month: String(twoDaysAhead.getUTCMonth() + 1).padStart(2, '0'),
              year: twoDaysAhead.getUTCFullYear(),
            }),
          ),
        ).toStrictEqual(mfaRequired('MoonPay ownership date is not fresh'));
      });

      it('requires MFA for an invalid date like 31/02', () => {
        expect(
          evaluateMessage(buildOwnershipMessage({ day: '31', month: '02' })),
        ).toStrictEqual(mfaRequired('MoonPay ownership date is not fresh'));
      });

      it('requires MFA for an invalid date like 32/01', () => {
        expect(
          evaluateMessage(buildOwnershipMessage({ day: '32', month: '01' })),
        ).toStrictEqual(mfaRequired('MoonPay ownership date is not fresh'));
      });

      it('requires MFA for an invalid month like 13', () => {
        expect(
          evaluateMessage(buildOwnershipMessage({ month: '13', day: '01' })),
        ).toStrictEqual(mfaRequired('MoonPay ownership date is not fresh'));
      });

      it.each([
        ['uppercase UUID', CUSTOMER_ID.toUpperCase()],
        ['mixed-case UUID', '4B85d15e-f343-41c0-809c-85314CAE2fa6'],
      ])('requires MFA for %s', (_case, customerId) => {
        expect(
          evaluateMessage(buildOwnershipMessage({ customerId })),
        ).toStrictEqual(
          mfaRequired('Message does not match a whitelisted format'),
        );
      });

      it('requires MFA for a non-UUID customer ID', () => {
        expect(
          evaluateMessage(buildOwnershipMessage({ customerId: 'customer123' })),
        ).toStrictEqual(
          mfaRequired('Message does not match a whitelisted format'),
        );
      });

      it('requires MFA with extra trailing text', () => {
        expect(
          evaluateMessage(`${buildOwnershipMessage()} extra`),
        ).toStrictEqual(
          mfaRequired('Message does not match a whitelisted format'),
        );
      });

      it('requires MFA with a trailing newline', () => {
        expect(evaluateMessage(`${buildOwnershipMessage()}\n`)).toStrictEqual(
          mfaRequired('Message does not match a whitelisted format'),
        );
      });

      it('requires MFA when the final period is missing', () => {
        expect(
          evaluateMessage(
            buildOwnershipMessage().slice(0, -1), // Remove the period
          ),
        ).toStrictEqual(
          mfaRequired('Message does not match a whitelisted format'),
        );
      });

      it('requires MFA when the wording is different', () => {
        expect(
          evaluateMessage(
            buildOwnershipMessage().replace('verifying', 'confirming'),
          ),
        ).toStrictEqual(
          mfaRequired('Message does not match a whitelisted format'),
        );
      });

      it('requires MFA when a migrationId is appended', () => {
        expect(
          evaluateMessage(`${buildOwnershipMessage()} migrationId: 0xabcd...`),
        ).toStrictEqual(
          mfaRequired('Message does not match a whitelisted format'),
        );
      });

      it('requires MFA with extra whitespace', () => {
        expect(
          evaluateMessage(buildOwnershipMessage().replace('. ', '.  ')),
        ).toStrictEqual(
          mfaRequired('Message does not match a whitelisted format'),
        );
      });
    });
  });

  describe('signEip7702Authorization', () => {
    const evaluateAuthorization = (authorization: unknown): MfaRequirement =>
      evaluate({
        method: 'signEip7702Authorization',
        address: MONEY_ACCOUNT,
        authorization: authorization as [number, Hex, number],
      });

    it('whitelists an authorization to the pinned DeleGator', () => {
      expect(
        evaluateAuthorization([
          143,
          CONTRACTS.EIP7702StatelessDeleGatorImpl.toLowerCase(),
          7,
        ]),
      ).toStrictEqual(whitelistedAs('eip7702-authorization'));
    });

    it('requires MFA when the authorization is not a tuple', () => {
      expect(evaluateAuthorization({ chainId: 143, nonce: 7 })).toStrictEqual(
        mfaRequired('Authorization is not a [chainId, address, nonce] tuple'),
      );
    });

    it.each([
      ['chain 0, which is valid on every chain', 0],
      ['another chain', 1],
      ['a chain ID that is not a number', '143'],
    ])('requires MFA for %s', (_description, chainId) => {
      expect(
        evaluateAuthorization([
          chainId,
          CONTRACTS.EIP7702StatelessDeleGatorImpl,
          7,
        ]),
      ).toStrictEqual(
        mfaRequired('Authorization is not for the Money Account chain'),
      );
    });

    it.each([
      ['another contract', RECIPIENT],
      ['a malformed address', '0x1234'],
    ])('requires MFA for %s', (_description, contractAddress) => {
      expect(evaluateAuthorization([143, contractAddress, 7])).toStrictEqual(
        mfaRequired('Authorization does not delegate to the pinned DeleGator'),
      );
    });

    it.each([-1, 1.5, '7'])('requires MFA for the nonce %p', (nonce) => {
      expect(
        evaluateAuthorization([
          143,
          CONTRACTS.EIP7702StatelessDeleGatorImpl,
          nonce,
        ]),
      ).toStrictEqual(
        mfaRequired('Authorization nonce is not a non-negative integer'),
      );
    });
  });

  describe('signTypedData', () => {
    it('requires MFA for typed data other than V4', async () => {
      expect(
        evaluate({
          method: 'signTypedData',
          address: MONEY_ACCOUNT,
          version: 'V3',
          data: await getDelegationTypedData(buildStandingDelegation()),
        }),
      ).toStrictEqual(mfaRequired('Only typed data V4 can be whitelisted'));
    });

    it('accepts typed data as a JSON string', async () => {
      const typedData = await getDelegationTypedData(buildStandingDelegation());
      const json = JSON.stringify(typedData, (_key, value: unknown): unknown =>
        typeof value === 'bigint' ? `0x${value.toString(16)}` : value,
      );

      expect(evaluateTypedData(json)).toStrictEqual(
        whitelistedAs('vault-standing-delegation'),
      );
    });

    it('requires MFA for invalid JSON', () => {
      expect(getReason(evaluateTypedData('{'))).toMatch(MALFORMED_REASON);
    });

    describe('typed data validation', () => {
      it.each([
        ['is not an object', null],
        ['is not a delegation', { primaryType: 'Permit' }],
      ])('requires MFA when the typed data %s', (_description, data) => {
        expect(evaluateTypedData(data)).toStrictEqual(
          mfaRequired('Typed data is not a delegation'),
        );
      });

      it.each<[string, ModifyTypedData]>([
        [
          'has an extra type',
          (data): void => {
            data.types.Extra = [];
          },
        ],
        [
          'is missing a type',
          (data): void => {
            delete data.types.EIP712Domain;
          },
        ],
        [
          'has a domain field with an unexpected type',
          (data): void => {
            data.types.EIP712Domain[2].type = 'uint64';
          },
        ],
        [
          'has reordered delegation fields',
          (data): void => {
            data.types.Delegation.reverse();
          },
        ],
        [
          'has a caveat field with extra keys',
          (data): void => {
            data.types.Caveat[0].extra = true;
          },
        ],
        [
          'is not an object',
          (data): void => {
            Object.assign(data, { types: [] });
          },
        ],
      ])('requires MFA when the types %s', async (_description, modify) => {
        expect(await evaluateModifiedTypedData(modify)).toStrictEqual(
          mfaRequired('Typed data types are not the delegation types'),
        );
      });

      it.each<[string, ModifyTypedData]>([
        [
          'is not an object',
          (data): void => {
            Object.assign(data, { domain: 'DelegationManager' });
          },
        ],
        [
          'has an extra field',
          (data): void => {
            data.domain.salt = '0x01';
          },
        ],
      ])('requires MFA when the domain %s', async (_description, modify) => {
        expect(await evaluateModifiedTypedData(modify)).toStrictEqual(
          mfaRequired('Typed data domain is malformed'),
        );
      });

      it.each([
        ['name', 'Other'],
        ['version', '2'],
        ['chainId', 1],
        ['chainId', 1.5],
        ['chainId', '-143'],
        ['verifyingContract', RECIPIENT],
        ['verifyingContract', 'DelegationManager'],
      ])('requires MFA when the domain %s is %p', async (field, value) => {
        expect(
          await evaluateModifiedTypedData((data) => {
            data.domain[field] = value;
          }),
        ).toStrictEqual(
          mfaRequired(
            'Delegation is not for the pinned DelegationManager and chain',
          ),
        );
      });

      it.each([
        ['a hex string', CHAIN_ID],
        ['a decimal string', '143'],
      ])('accepts the domain chain ID as %s', async (_description, chainId) => {
        expect(
          await evaluateModifiedTypedData((data) => {
            data.domain.chainId = chainId;
          }),
        ).toStrictEqual(whitelistedAs('vault-standing-delegation'));
      });

      it.each<[string, ModifyTypedData]>([
        [
          'the message is not an object',
          (data): void => {
            Object.assign(data, { message: 'delegation' });
          },
        ],
        [
          'the caveats are not an array',
          (data): void => {
            Object.assign(data.message, { caveats: {} });
          },
        ],
        [
          'a caveat is not an object',
          (data): void => {
            Object.assign(data.message.caveats, { 0: '0x' });
          },
        ],
        [
          'a caveat enforcer is not an address',
          (data): void => {
            data.message.caveats[0].enforcer = '0x1234';
          },
        ],
        [
          'caveat terms are not bytes',
          (data): void => {
            data.message.caveats[0].terms = '0x123';
          },
        ],
        [
          'caveat terms are not a string',
          (data): void => {
            data.message.caveats[0].terms = 1;
          },
        ],
        [
          'the delegate is not an address',
          (data): void => {
            data.message.delegate = 'CHOMP';
          },
        ],
        [
          'the delegator is not an address',
          (data): void => {
            data.message.delegator = undefined;
          },
        ],
        [
          'the authority is not bytes32',
          (data): void => {
            data.message.authority = '0xff';
          },
        ],
        [
          'the authority is not a string',
          (data): void => {
            data.message.authority = 1;
          },
        ],
        [
          'the salt is negative',
          (data): void => {
            data.message.salt = -1n;
          },
        ],
        [
          'the salt exceeds uint256',
          (data): void => {
            data.message.salt = 2n ** 256n;
          },
        ],
        [
          'the salt is missing',
          (data): void => {
            delete data.message.salt;
          },
        ],
      ])('requires MFA when %s', async (_description, modify) => {
        expect(await evaluateModifiedTypedData(modify)).toStrictEqual(
          mfaRequired('Delegation message is malformed'),
        );
      });

      it.each([
        ['a number', 1],
        ['a hex string', '0x01'],
        ['a decimal string', '1'],
      ])('accepts the salt as %s', async (_description, salt) => {
        expect(
          await evaluateModifiedTypedData((data) => {
            data.message.salt = salt;
          }),
        ).toStrictEqual(whitelistedAs('vault-standing-delegation'));
      });

      it('requires MFA when the delegator is not the Money Account', async () => {
        expect(
          await evaluateDelegation({
            ...buildStandingDelegation(),
            delegator: RECIPIENT,
          }),
        ).toStrictEqual(mfaRequired('Delegator is not the Money Account'));
      });

      it('requires MFA for a redelegation', async () => {
        expect(
          await evaluateDelegation({
            ...buildStandingDelegation(),
            authority: `0x${'12'.repeat(32)}`,
          }),
        ).toStrictEqual(mfaRequired('Delegation is not a root delegation'));
      });

      it('requires MFA for another delegate', async () => {
        expect(
          await evaluateDelegation({
            ...buildSingleUseDelegation(buildDepositCalls()),
            delegate: RECIPIENT,
          }),
        ).toStrictEqual(mfaRequired('Delegation delegate is not whitelisted'));
      });
    });

    describe('standing vault delegations', () => {
      it.each([
        ['cash-deposit (mUSD)', MUSD, VAULT.vedaVaultAdapterAddress],
        [
          'cash-withdrawal (vault shares)',
          VAULT.boringVault,
          VAULT.vedaVaultAdapterAddress,
        ],
        [
          'cash-deposit-premium (mUSD)',
          MUSD,
          PREMIUM_VAULT.vedaVaultAdapterAddress,
        ],
        [
          'cash-withdrawal-premium (premium vault shares)',
          PREMIUM_VAULT.boringVault,
          PREMIUM_VAULT.vedaVaultAdapterAddress,
        ],
      ])(
        'whitelists the %s delegation',
        async (_name, tokenAddress, redeemer) => {
          expect(
            await evaluateDelegation(
              buildStandingDelegation({ tokenAddress, redeemer }),
            ),
          ).toStrictEqual(whitelistedAs('vault-standing-delegation'));
        },
      );

      it('whitelists the caveats in any order', async () => {
        const delegation = buildStandingDelegation();
        delegation.caveats.reverse();

        expect(await evaluateDelegation(delegation)).toStrictEqual(
          whitelistedAs('vault-standing-delegation'),
        );
      });

      it('requires MFA for the shares of another vault', async () => {
        expect(
          await evaluateDelegation(
            buildStandingDelegation({
              tokenAddress: PREMIUM_VAULT.boringVault,
              redeemer: VAULT.vedaVaultAdapterAddress,
            }),
          ),
        ).toStrictEqual(
          mfaRequired('Standing delegation token is not mUSD or vault shares'),
        );
      });

      it('requires MFA for a redeemer that is not a vault adapter', async () => {
        expect(
          await evaluateDelegation(
            buildStandingDelegation({ redeemer: RECIPIENT }),
          ),
        ).toStrictEqual(
          mfaRequired('Standing delegation redeemer is not a vault adapter'),
        );
      });

      it('requires MFA for more than one redeemer', async () => {
        const delegation = buildStandingDelegation();
        delegation.caveats[2].terms = createRedeemerTerms({
          redeemers: [VAULT.vedaVaultAdapterAddress, RECIPIENT],
        });

        expect(await evaluateDelegation(delegation)).toStrictEqual(
          mfaRequired('Standing delegation has more than one redeemer'),
        );
      });

      it('requires MFA when native value is allowed', async () => {
        const delegation = buildStandingDelegation();
        delegation.caveats[0].terms = createValueLteTerms({ maxValue: 1n });

        expect(await evaluateDelegation(delegation)).toStrictEqual(
          mfaRequired('Standing delegation allows native value'),
        );
      });

      it.each([
        [
          'a caveat is missing',
          (caveats: UnsignedDelegation['caveats']): void => {
            caveats.pop();
          },
        ],
        [
          'there is an extra caveat',
          (caveats: UnsignedDelegation['caveats']): void => {
            caveats.push({
              enforcer: CONTRACTS.LimitedCallsEnforcer,
              terms: createLimitedCallsTerms({ limit: 1 }),
              args: '0x',
            });
          },
        ],
        [
          'a caveat is duplicated',
          (caveats: UnsignedDelegation['caveats']): void => {
            caveats[2] = { ...caveats[1] };
          },
        ],
      ])('requires MFA when %s', async (_description, modify) => {
        const delegation = buildStandingDelegation();
        modify(delegation.caveats);

        expect(await evaluateDelegation(delegation)).toStrictEqual(
          mfaRequired('Standing delegation caveats are not whitelisted'),
        );
      });

      it('requires MFA for malformed caveat terms', async () => {
        const delegation = buildStandingDelegation();
        delegation.caveats[1].terms = `${createERC20TransferAmountTerms({
          tokenAddress: MUSD,
          maxAmount: 1n,
        })}00`;

        expect(getReason(await evaluateDelegation(delegation))).toMatch(
          MALFORMED_REASON,
        );
      });
    });

    describe('subscription delegations', () => {
      it.each([
        ['monthly', MONTHLY_PERIOD, BigInt(SUBSCRIPTION.maxMonthlyAmount)],
        ['yearly', YEARLY_PERIOD, BigInt(SUBSCRIPTION.maxYearlyAmount)],
      ])(
        'whitelists a %s subscription delegation up to its limit',
        async (_name, periodDuration, periodAmount) => {
          expect(
            await evaluateDelegation(
              buildSubscriptionDelegation({ periodDuration, periodAmount }),
            ),
          ).toStrictEqual(whitelistedAs('subscription-delegation'));
        },
      );

      it('whitelists the caveats in any order', async () => {
        const delegation = buildSubscriptionDelegation();
        delegation.caveats.reverse();

        expect(await evaluateDelegation(delegation)).toStrictEqual(
          whitelistedAs('subscription-delegation'),
        );
      });

      it('requires MFA when subscriptions are not configured', async () => {
        const { subscription: _subscription, ...config } = CONFIG;

        expect(
          evaluate(
            {
              method: 'signTypedData',
              address: MONEY_ACCOUNT,
              version: 'V4',
              data: await getDelegationTypedData(buildSubscriptionDelegation()),
            },
            { config },
          ),
        ).toStrictEqual(
          mfaRequired('Subscription delegations are not configured'),
        );
      });

      it.each([
        ['the monthly limit', 'maxMonthlyAmount', MONTHLY_PERIOD],
        ['the yearly limit', 'maxYearlyAmount', YEARLY_PERIOD],
      ] as const)(
        'requires MFA when %s is not a valid amount',
        async (_description, limit, periodDuration) => {
          expect(
            evaluate(
              {
                method: 'signTypedData',
                address: MONEY_ACCOUNT,
                version: 'V4',
                data: await getDelegationTypedData(
                  buildSubscriptionDelegation({
                    periodDuration,
                    periodAmount: 1n,
                  }),
                ),
              },
              {
                config: {
                  ...CONFIG,
                  subscription: { ...SUBSCRIPTION, [limit]: '-1' },
                },
              },
            ),
          ).toStrictEqual(
            mfaRequired('Subscription delegation limit is not configured'),
          );
        },
      );

      it('requires MFA for another token', async () => {
        expect(
          await evaluateDelegation(
            buildSubscriptionDelegation({ tokenAddress: MUSD }),
          ),
        ).toStrictEqual(
          mfaRequired('Subscription delegation token is not whitelisted'),
        );
      });

      it.each([
        ['a week', 7 * 24 * 60 * 60],
        ['a 30-day month', 30 * 24 * 60 * 60],
      ])(
        'requires MFA for a period of %s',
        async (_description, periodDuration) => {
          expect(
            await evaluateDelegation(
              buildSubscriptionDelegation({ periodDuration, periodAmount: 1n }),
            ),
          ).toStrictEqual(
            mfaRequired(
              'Subscription delegation period is not a month or a year',
            ),
          );
        },
      );

      it.each([
        [
          'a monthly amount above the monthly limit',
          MONTHLY_PERIOD,
          BigInt(SUBSCRIPTION.maxMonthlyAmount) + 1n,
        ],
        [
          'a yearly amount over a month',
          MONTHLY_PERIOD,
          BigInt(SUBSCRIPTION.maxYearlyAmount),
        ],
        [
          'a yearly amount above the yearly limit',
          YEARLY_PERIOD,
          BigInt(SUBSCRIPTION.maxYearlyAmount) + 1n,
        ],
      ])(
        'requires MFA for %s',
        async (_description, periodDuration, periodAmount) => {
          expect(
            await evaluateDelegation(
              buildSubscriptionDelegation({ periodDuration, periodAmount }),
            ),
          ).toStrictEqual(
            mfaRequired('Subscription delegation amount is above its limit'),
          );
        },
      );

      it('requires MFA for a payment to another recipient', async () => {
        expect(
          await evaluateDelegation(
            buildSubscriptionDelegation({ recipient: RECIPIENT }),
          ),
        ).toStrictEqual(
          mfaRequired(
            'Subscription delegation does not only pay the subscription treasury',
          ),
        );
      });

      it.each([
        [
          'from another offset',
          createAllowedCalldataTerms({
            startIndex: 4,
            value: encodeTransferToPrefix(SUBSCRIPTION_TREASURY).replace(
              '0xa9059cbb',
              '0x',
            ) as Hex,
          }),
        ],
        [
          'for another method',
          createAllowedCalldataTerms({
            startIndex: 0,
            value: encodeTransferToPrefix(SUBSCRIPTION_TREASURY).replace(
              '0xa9059cbb',
              '0x095ea7b3',
            ) as Hex,
          }),
        ],
      ])(
        'requires MFA for calldata allowed %s',
        async (_description, terms) => {
          const delegation = buildSubscriptionDelegation();
          delegation.caveats[1].terms = terms;

          expect(await evaluateDelegation(delegation)).toStrictEqual(
            mfaRequired(
              'Subscription delegation does not only pay the subscription treasury',
            ),
          );
        },
      );

      it.each([
        [
          'a caveat is missing',
          (caveats: UnsignedDelegation['caveats']): void => {
            caveats.pop();
          },
        ],
        [
          'there is an extra caveat',
          (caveats: UnsignedDelegation['caveats']): void => {
            caveats.push({
              enforcer: CONTRACTS.ValueLteEnforcer,
              terms: createValueLteTerms({ maxValue: 0n }),
              args: '0x',
            });
          },
        ],
        [
          'a caveat is duplicated',
          (caveats: UnsignedDelegation['caveats']): void => {
            caveats[1] = { ...caveats[0] };
          },
        ],
      ])('requires MFA when %s', async (_description, modify) => {
        const delegation = buildSubscriptionDelegation();
        modify(delegation.caveats);

        expect(await evaluateDelegation(delegation)).toStrictEqual(
          mfaRequired('Subscription delegation caveats are not whitelisted'),
        );
      });

      it('requires MFA for a subscription delegation to another delegate', async () => {
        const delegation = buildSubscriptionDelegation();
        delegation.delegate = RECIPIENT;

        expect(await evaluateDelegation(delegation)).toStrictEqual(
          mfaRequired('Delegation delegate is not whitelisted'),
        );
      });

      it('requires MFA for malformed period terms', async () => {
        const delegation = buildSubscriptionDelegation();
        delegation.caveats[0].terms = `${delegation.caveats[0].terms}00`;

        expect(getReason(await evaluateDelegation(delegation))).toMatch(
          MALFORMED_REASON,
        );
      });
    });

    describe('single-use vault deposit delegations', () => {
      it.each([
        ['the extension', false],
        ['Mobile', true],
      ])(
        'whitelists a deposit pinned as individual calls, with caveats ordered as %s orders them',
        async (_client, mobileOrder) => {
          expect(
            await evaluateDelegation(
              buildSingleUseDelegation(buildDepositCalls(), { mobileOrder }),
            ),
          ).toStrictEqual(whitelistedAs('vault-deposit-delegation'));
        },
      );

      it.each([
        ['the extension', false],
        ['Mobile', true],
      ])(
        'whitelists a deposit pinned as the account execute(), with caveats ordered as %s orders them',
        async (_client, mobileOrder) => {
          expect(
            await evaluateDelegation(
              buildSingleUseDelegation([wrapInExecute(buildDepositCalls())], {
                mobileOrder,
              }),
            ),
          ).toStrictEqual(whitelistedAs('vault-deposit-delegation'));
        },
      );

      it.each([
        ['the extension', false],
        ['Mobile', true],
      ])(
        'whitelists a deposit with a deadline, with caveats ordered as %s orders them',
        async (_client, mobileOrder) => {
          expect(
            await evaluateDelegation(
              buildSingleUseDelegation(buildDepositCalls(), {
                mobileOrder,
                deadline: 1_800_000_000,
              }),
            ),
          ).toStrictEqual(whitelistedAs('vault-deposit-delegation'));
        },
      );

      it.each([
        ['the extension', false],
        ['Mobile', true],
      ])(
        'whitelists a deposit with a deadline and relay redeemers, with caveats ordered as %s orders them',
        async (_client, mobileOrder) => {
          expect(
            await evaluateDelegation(
              buildSingleUseDelegation(buildDepositCalls(), {
                mobileOrder,
                deadline: 1_800_000_000,
                redeemers: [RECIPIENT, MUSD],
              }),
            ),
          ).toStrictEqual(whitelistedAs('vault-deposit-delegation'));
        },
      );

      it('requires MFA for a withdrawal with relay redeemers', async () => {
        expect(
          await evaluateDelegation(
            buildSingleUseDelegation(buildWithdrawCalls(), {
              redeemers: [RECIPIENT],
            }),
          ),
        ).toStrictEqual(
          mfaRequired(
            'Delegation executions are not a vault deposit or Rewards claim',
          ),
        );
      });

      it('requires MFA for a withdrawal with a deadline', async () => {
        expect(
          await evaluateDelegation(
            buildSingleUseDelegation(buildWithdrawCalls(), {
              deadline: 1_800_000_000,
            }),
          ),
        ).toStrictEqual(
          mfaRequired(
            'Delegation executions are not a vault deposit or Rewards claim',
          ),
        );
      });

      it('whitelists a deposit into the premium vault', async () => {
        expect(
          await evaluateDelegation(
            buildSingleUseDelegation(
              buildDepositCalls({ vault: PREMIUM_VAULT }),
            ),
          ),
        ).toStrictEqual(whitelistedAs('vault-deposit-delegation'));
      });

      it.each([
        ['a withdrawal', buildWithdrawCalls()],
        ['a wrapped withdrawal', [wrapInExecute(buildWithdrawCalls())]],
        [
          'a Card link approval',
          [wrapInExecute([buildApproveCall(MUSD, RECIPIENT, 2n ** 41n - 1n)])],
        ],
        [
          'a Card unlink approval',
          [wrapInExecute([buildApproveCall(MUSD, RECIPIENT, 0n)])],
        ],
        [
          'a deposit followed by a transfer',
          [...buildDepositCalls(), buildWithdrawCalls()[1]],
        ],
        ['an approval of the vault alone', [buildDepositCalls()[0]]],
      ])('requires MFA for %s', async (_description, executions) => {
        expect(
          await evaluateDelegation(buildSingleUseDelegation(executions)),
        ).toStrictEqual(
          mfaRequired(
            'Delegation executions are not a vault deposit or Rewards claim',
          ),
        );
      });

      describe('deposit calls', () => {
        /**
         * Evaluates a delegation pinning modified deposit calls.
         *
         * @param modify - Modifies the approve and deposit calls in place.
         * @returns The MFA requirement.
         */
        async function evaluateModifiedDeposit(
          modify: (calls: Execution[]) => void,
        ): Promise<MfaRequirement> {
          const calls = buildDepositCalls();
          modify(calls);
          return evaluateDelegation(buildSingleUseDelegation(calls));
        }

        it.each([
          [
            'the approval sends native value',
            (calls: Execution[]): void => {
              calls[0].value = 1n;
            },
          ],
          [
            'the deposit sends native value',
            (calls: Execution[]): void => {
              calls[1].value = 1n;
            },
          ],
          [
            'the approval is not on mUSD',
            (calls: Execution[]): void => {
              calls[0].target = VAULT.boringVault;
            },
          ],
          [
            'the first call is not an approval',
            (calls: Execution[]): void => {
              calls[0] = { ...buildWithdrawCalls()[1] };
            },
          ],
          [
            'the approval calldata is truncated',
            (calls: Execution[]): void => {
              calls[0].callData = calls[0].callData.slice(0, 40) as Hex;
            },
          ],
          [
            'the approval calldata has trailing bytes',
            (calls: Execution[]): void => {
              calls[0].callData = `${calls[0].callData}00`;
            },
          ],
          [
            'the spender is not a vault',
            (calls: Execution[]): void => {
              calls[0] = buildApproveCall(MUSD, RECIPIENT, 1_000_000n);
            },
          ],
          [
            'the deposit is on the teller of another vault',
            (calls: Execution[]): void => {
              calls[1].target = PREMIUM_VAULT.tellerAddress;
            },
          ],
          [
            'the second call is not a deposit',
            (calls: Execution[]): void => {
              calls[1] = { ...buildWithdrawCalls()[0] };
            },
          ],
          [
            'the deposit asset is not mUSD',
            (calls: Execution[]): void => {
              calls[1] = buildDepositCalls()[1];
              calls[1].callData = calls[1].callData.replace(
                MUSD.slice(2).toLowerCase(),
                RECIPIENT.slice(2),
              ) as Hex;
            },
          ],
          [
            'the deposit amount differs from the approval',
            (calls: Execution[]): void => {
              calls[0] = buildDepositCalls({ amount: 2_000_000n })[0];
            },
          ],
          [
            'the referral is set',
            (calls: Execution[]): void => {
              calls[1].callData =
                `${calls[1].callData.slice(0, -40)}${RECIPIENT.slice(2)}` as Hex;
            },
          ],
        ])('requires MFA when %s', async (_description, modify) => {
          expect(await evaluateModifiedDeposit(modify)).toStrictEqual(
            mfaRequired(
              'Delegation executions are not a vault deposit or Rewards claim',
            ),
          );
        });

        it('requires MFA for a zero amount', async () => {
          expect(
            await evaluateDelegation(
              buildSingleUseDelegation(buildDepositCalls({ amount: 0n })),
            ),
          ).toStrictEqual(
            mfaRequired(
              'Delegation executions are not a vault deposit or Rewards claim',
            ),
          );
        });
      });

      describe('execute() wrapper', () => {
        /**
         * Builds an `execute()` call on the Money Account.
         *
         * @param mode - The ERC-7579 mode.
         * @param executionData - The encoded calls.
         * @returns The execution.
         */
        function buildExecute(mode: Hex, executionData: Hex): Execution {
          return {
            target: MONEY_ACCOUNT,
            value: 0n,
            callData: `${ERC7821_EXECUTE_SELECTOR}${bytesToHex(
              encode(['bytes32', 'bytes'], [mode, executionData]),
            ).slice(2)}`,
          };
        }

        const encodedDepositCalls = bytesToHex(
          encode(
            ['(address,uint256,bytes)[]'],
            [
              buildDepositCalls().map(({ target, value, callData }) => [
                target,
                value,
                callData,
              ]),
            ],
          ),
        );

        it('whitelists a hand-encoded atomic batch', async () => {
          expect(
            await evaluateDelegation(
              buildSingleUseDelegation([
                buildExecute(ERC7579_BATCH_DEFAULT_MODE, encodedDepositCalls),
              ]),
            ),
          ).toStrictEqual(whitelistedAs('vault-deposit-delegation'));
        });

        it.each([
          [
            'sends native value',
            {
              ...wrapInExecute(buildDepositCalls()),
              value: 1n,
            },
          ],
          [
            'is not an execute() call',
            buildApproveCall(MONEY_ACCOUNT, RECIPIENT, 1n),
          ],
          [
            'is a non-atomic batch',
            {
              target: MONEY_ACCOUNT,
              value: 0n,
              callData: generateEIP7702BatchTransaction(
                MONEY_ACCOUNT,
                buildDepositCalls().map(({ target, callData }) => ({
                  to: target,
                  data: callData,
                })),
                { atomic: false },
              ).data as Hex,
            },
          ],
          [
            'has trailing bytes',
            {
              ...wrapInExecute(buildDepositCalls()),
              callData: `${wrapInExecute(buildDepositCalls()).callData}00`,
            },
          ],
          [
            'has calls with trailing bytes',
            buildExecute(
              ERC7579_BATCH_DEFAULT_MODE,
              `${encodedDepositCalls}${'00'.repeat(32)}`,
            ),
          ],
        ])(
          'requires MFA when the account call %s',
          async (_description, execution) => {
            expect(
              await evaluateDelegation(
                buildSingleUseDelegation([execution as Execution]),
              ),
            ).toStrictEqual(
              mfaRequired('Delegation does not pin its executions'),
            );
          },
        );
      });

      it('requires MFA when the batch terms have trailing bytes', async () => {
        const delegation = buildSingleUseDelegation(buildDepositCalls());
        delegation.caveats[1].terms = `${delegation.caveats[1].terms}${'00'.repeat(32)}`;

        expect(await evaluateDelegation(delegation)).toStrictEqual(
          mfaRequired('Delegation does not pin its executions'),
        );
      });

      it('requires MFA when the second caveat is not an exact execution', async () => {
        const delegation = buildSingleUseDelegation(buildDepositCalls());
        delegation.caveats[1] = {
          enforcer: CONTRACTS.ValueLteEnforcer,
          terms: createValueLteTerms({ maxValue: 0n }),
          args: '0x',
        };

        expect(await evaluateDelegation(delegation)).toStrictEqual(
          mfaRequired('Delegation does not pin its executions'),
        );
      });

      it('requires MFA when the delegation allows more than one call', async () => {
        const delegation = buildSingleUseDelegation(buildDepositCalls());
        delegation.caveats[0].terms = createLimitedCallsTerms({ limit: 2 });

        expect(await evaluateDelegation(delegation)).toStrictEqual(
          mfaRequired('Delegation is not limited to a single call'),
        );
      });

      it.each([
        [
          'LimitedCalls is missing',
          (caveats: UnsignedDelegation['caveats']): void => {
            caveats.shift();
          },
        ],
        [
          'LimitedCalls is duplicated',
          (caveats: UnsignedDelegation['caveats']): void => {
            caveats[1] = { ...caveats[0] };
          },
        ],
        [
          'there is an extra caveat',
          (caveats: UnsignedDelegation['caveats']): void => {
            caveats.push({
              enforcer: CONTRACTS.ExactExecutionEnforcer,
              terms: createExactExecutionTerms({
                execution: buildDepositCalls()[0],
              }),
              args: '0x',
            });
          },
        ],
        [
          'there are two deadlines',
          (caveats: UnsignedDelegation['caveats']): void => {
            const deadline = {
              enforcer: CONTRACTS.TimestampEnforcer,
              terms: createTimestampTerms({
                afterThreshold: 0,
                beforeThreshold: 1_800_000_000,
              }),
              args: '0x' as Hex,
            };
            caveats.push(deadline, deadline);
          },
        ],
        [
          'there are two redeemer allowlists',
          (caveats: UnsignedDelegation['caveats']): void => {
            const redeemer = {
              enforcer: CONTRACTS.RedeemerEnforcer,
              terms: createRedeemerTerms({ redeemers: [RECIPIENT] }),
              args: '0x' as Hex,
            };
            caveats.push(redeemer, redeemer);
          },
        ],
        [
          'there is only LimitedCalls and a deadline',
          (caveats: UnsignedDelegation['caveats']): void => {
            caveats.pop();
            caveats.push({
              enforcer: CONTRACTS.TimestampEnforcer,
              terms: createTimestampTerms({
                afterThreshold: 0,
                beforeThreshold: 1_800_000_000,
              }),
              args: '0x',
            });
          },
        ],
        [
          'there is no caveat but LimitedCalls',
          (caveats: UnsignedDelegation['caveats']): void => {
            caveats.pop();
          },
        ],
      ])('requires MFA when %s', async (_description, modify) => {
        const delegation = buildSingleUseDelegation(buildDepositCalls());
        modify(delegation.caveats);

        expect(await evaluateDelegation(delegation)).toStrictEqual(
          mfaRequired('Single-use delegation caveats are not whitelisted'),
        );
      });

      it('does not depend on the caveat args', async () => {
        const delegation = buildSingleUseDelegation(buildDepositCalls());
        delegation.caveats[0].args = '0x1234';

        expect(await evaluateDelegation(delegation)).toStrictEqual(
          whitelistedAs('vault-deposit-delegation'),
        );
      });
    });

    describe('single-use Rewards claim delegations', () => {
      it.each([
        ['as individual calls', buildClaimCalls()],
        ['as the account execute()', [wrapInExecute(buildClaimCalls())]],
      ])('whitelists a claim pinned %s', async (_case, executions) => {
        expect(
          await evaluateDelegation(
            buildSingleUseDelegation(executions, {
              mobileOrder: true,
              deadline: 1_800_000_000,
              redeemers: [RECIPIENT],
            }),
          ),
        ).toStrictEqual(whitelistedAs('rewards-claim-delegation'));
      });

      it('whitelists a claim into the premium vault', async () => {
        const [receive] = buildClaimCalls();
        expect(
          await evaluateDelegation(
            buildSingleUseDelegation([
              receive,
              ...buildDepositCalls({ vault: PREMIUM_VAULT }),
            ]),
          ),
        ).toStrictEqual(whitelistedAs('rewards-claim-delegation'));
      });

      it('whitelists a voucher from the Money Account itself, since the funds still end up as its own vault shares', async () => {
        const calls = buildClaimCalls();
        calls[0].callData = calls[0].callData.replace(
          RECIPIENT.slice(2).toLowerCase(),
          MONEY_ACCOUNT.slice(2),
        ) as Hex;
        expect(calls[0].callData).not.toContain(RECIPIENT.slice(2));

        expect(
          await evaluateDelegation(buildSingleUseDelegation(calls)),
        ).toStrictEqual(whitelistedAs('rewards-claim-delegation'));
      });

      it('compares the voucher recipient case-insensitively', async () => {
        expect(
          await evaluateDelegation(
            buildSingleUseDelegation(
              buildClaimCalls({ to: MONEY_ACCOUNT.toLowerCase() as Hex }),
            ),
          ),
        ).toStrictEqual(whitelistedAs('rewards-claim-delegation'));
      });

      it.each<[string, (calls: Execution[]) => Execution[]]>([
        [
          'the voucher pays another address',
          (): Execution[] => buildClaimCalls({ to: RECIPIENT }),
        ],
        [
          'the voucher is for less than the deposit',
          (calls): Execution[] => [
            buildClaimCalls({ amount: 999_999n })[0],
            ...calls.slice(1),
          ],
        ],
        [
          'the voucher is for more than the deposit',
          (calls): Execution[] => [
            buildClaimCalls({ amount: 1_000_001n })[0],
            ...calls.slice(1),
          ],
        ],
        [
          'the approval differs from the voucher and deposit',
          (calls): Execution[] => [
            calls[0],
            buildDepositCalls({ amount: 2_000_000n })[0],
            calls[2],
          ],
        ],
        [
          'the voucher is on another token',
          (calls): Execution[] => [
            { ...calls[0], target: VAULT.boringVault },
            ...calls.slice(1),
          ],
        ],
        [
          'the voucher sends native value',
          (calls): Execution[] => [
            { ...calls[0], value: 1n },
            ...calls.slice(1),
          ],
        ],
        [
          'the first call is not a voucher',
          (calls): Execution[] => [buildWithdrawCalls()[1], ...calls.slice(1)],
        ],
        [
          'the voucher calldata has trailing bytes',
          (calls): Execution[] => [
            { ...calls[0], callData: `${calls[0].callData}00` },
            ...calls.slice(1),
          ],
        ],
        [
          'the voucher uses the v, r, s overload',
          (calls): Execution[] => [
            {
              ...calls[0],
              callData: `0xef55bec6${calls[0].callData.slice(10)}`,
            },
            ...calls.slice(1),
          ],
        ],
        ['the deposit is missing', (calls): Execution[] => [calls[0]]],
        [
          'the approval is missing',
          (calls): Execution[] => [calls[0], calls[2]],
        ],
        [
          'the voucher comes after the deposit',
          (calls): Execution[] => [calls[1], calls[2], calls[0]],
        ],
        [
          'the voucher is repeated',
          (calls): Execution[] => [calls[0], ...calls],
        ],
        [
          'a transfer follows the deposit',
          (calls): Execution[] => [...calls, buildWithdrawCalls()[1]],
        ],
        [
          'the deposit is replaced by a withdrawal',
          (calls): Execution[] => [calls[0], ...buildWithdrawCalls()],
        ],
      ])('requires MFA when %s', async (_case, modify) => {
        expect(
          await evaluateDelegation(
            buildSingleUseDelegation(modify(buildClaimCalls())),
          ),
        ).toStrictEqual(
          mfaRequired(
            'Delegation executions are not a vault deposit or Rewards claim',
          ),
        );
      });

      it('requires MFA for a claim the delegation allows more than once', async () => {
        const delegation = buildSingleUseDelegation(buildClaimCalls());
        delegation.caveats[0].terms = createLimitedCallsTerms({ limit: 2 });

        expect(await evaluateDelegation(delegation)).toStrictEqual(
          mfaRequired('Delegation is not limited to a single call'),
        );
      });
    });

    it('accepts the root authority in any case', async () => {
      expect(
        await evaluateDelegation({
          ...buildStandingDelegation(),
          authority: ROOT_AUTHORITY.toUpperCase().replace('0X', '0x') as Hex,
        }),
      ).toStrictEqual(whitelistedAs('vault-standing-delegation'));
    });
  });
});
