import { deriveStateFromMetadata } from '@metamask/base-controller';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Mock, MockedFunction } from 'vitest';

import { flushPromises } from '../../../tests/vitest/helpers.js';
import { getKycKalshiErrorCode, KycApiError } from './KycApiError.js';
import type { CreateUkycSessionParams } from './KycService.js';
import type { KycSumSubLaunchParams } from './providers/sumsub.js';
import type { KycSessionStatus } from './types.js';
import { assertAttestedServerPublicKey } from './ukyc/jwtChain.js';
import { wrapEncryptionKey } from './ukyc/wrapEncryptionKey.js';
import {
  getDefaultVendorOnboardingControllerState,
  VendorOnboardingController,
} from './VendorOnboardingController.js';
import type {
  VendorOnboardingControllerMessenger,
  VendorOnboardingControllerOptions,
} from './VendorOnboardingController.js';
import {
  KYC_SIGNED_REQUEST_LIMITS,
  KYC_VENDOR_SIGN_PATHS,
} from './VendorOnboardingTypes.js';
import type {
  KalshiRequestSigner,
  KycSignedRequest,
  KycStepInfo,
  KycVendorSignOperation,
} from './VendorOnboardingTypes.js';

vi.mock(import('./ukyc/jwtChain.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  assertAttestedServerPublicKey: vi.fn(),
}));
vi.mock(import('./ukyc/wrapEncryptionKey.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  wrapEncryptionKey: vi.fn(),
}));

const mockAssertAttestedServerPublicKey =
  assertAttestedServerPublicKey as MockedFunction<
    typeof assertAttestedServerPublicKey
  >;
const mockWrapEncryptionKey = wrapEncryptionKey as MockedFunction<
  typeof wrapEncryptionKey
>;

const KALSHI_EMAIL = 'a@b.co';

/**
 * The call the test signer answers with for one operation.
 *
 * @param operation - The signed call.
 * @param body - The exact signed body.
 * @returns The signed request.
 */
function signedRequest(
  operation: KycVendorSignOperation,
  body: string,
): KycSignedRequest {
  return {
    path: KYC_VENDOR_SIGN_PATHS[operation],
    headers: { Signature: `signed:${operation}` },
    body,
  };
}

const SIGNED_INTENT = signedRequest('enrollment/intents', '');
const SIGNED_LINK = signedRequest(
  'users/link',
  JSON.stringify({ email: KALSHI_EMAIL }),
);
const SIGNED_VERIFY = signedRequest(
  'users/link/verify',
  JSON.stringify({ code: '123456' }),
);

const AAL2_TOKEN = 'aal2-token';

/**
 * A partner identity token that carries an email, as MetaMask Auth mints one.
 *
 * @param email - The `ext.email` claim.
 * @param emailVerified - The `ext.email_verified` claim. Defaults to `true`.
 * @returns The token.
 */
function partnerTokenFor(email: string, emailVerified = true): string {
  const encode = (value: object): string =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'RS256' })}.${encode({
    aud: ['kalshi'],
    ext: { email, email_verified: emailVerified },
  })}.signature`;
}

/** The partner identity token minted for the Kalshi email by default. */
const PARTNER_TOKEN = partnerTokenFor(KALSHI_EMAIL);

/**
 * What kyc-api answers with for a Kalshi user whose session already exists.
 */
const KALSHI_SESSION_STEP: KycStepInfo = {
  step: { id: 'kalshi_email_link' },
  status: 'none',
  sessionId: 'sid-1',
  reasons: [],
};

const SIGNED_CHALLENGE = signedRequest('users/link/challenge', '');

const VENDOR_MFA = { method: 'sms', hint: '0126' };

/**
 * What kyc-api answers with for an existing Kalshi account on its MFA step.
 */
const KALSHI_MFA_STEP: typeof KALSHI_SESSION_STEP = {
  ...KALSHI_SESSION_STEP,
  step: { id: 'kalshi_mfa_challenge' },
};

/**
 * The same step once a code has been sent, with where it went.
 */
const KALSHI_MFA_SENT_STEP: typeof KALSHI_SESSION_STEP = {
  ...KALSHI_SESSION_STEP,
  step: { id: 'kalshi_mfa_challenge', metadata: VENDOR_MFA },
};

const VENDOR_DEFAULTS = {
  reasons: [],
  mfaCompleted: false,
  acceptedDisclaimerIds: undefined,
  country: undefined,
  pendingConsents: null,
};

const ENCRYPTION_SCHEMA = {
  serverPublicKey: { kty: 'OKP', crv: 'X25519', x: 'spk-x' },
  jwtChain: 'jwt.chain.sig',
};

const UKYC_SESSION = {
  sessionId: 'sid-1',
  encryptionDataKey: ENCRYPTION_SCHEMA,
  ukycCapabilityToken: ENCRYPTION_SCHEMA,
};

type RootMessenger = Messenger<
  MockAnyNamespace,
  MessengerActions<VendorOnboardingControllerMessenger>,
  MessengerEvents<VendorOnboardingControllerMessenger>
>;

const SESSION_STATUS: KycSessionStatus = {
  id: 'sid-1',
  finalStatus: 'new',
  externalUserId: 'ext-1',
  kycStatus: 'new',
  vendor: 'kalshi',
  vendorStatus: 'new',
};

describe('VendorOnboardingController', () => {
  describe('constructor', () => {
    it('starts with no vendors', async () => {
      await withController(({ controller }) => {
        expect(controller.state).toStrictEqual(
          getDefaultVendorOnboardingControllerState(),
        );
      });
    });

    it('merges initial state over the defaults', async () => {
      await withController(
        {
          options: {
            state: {
              vendors: {
                kalshi: {
                  ...VENDOR_DEFAULTS,
                  step: { id: 'decision' },
                  status: 'none',
                },
              },
            },
          },
        },
        ({ controller }) => {
          expect(controller.state.vendors.kalshi).toStrictEqual({
            ...VENDOR_DEFAULTS,
            step: { id: 'decision' },
            status: 'none',
          });
        },
      );
    });
  });

  describe('refreshStep', () => {
    it.each([
      'kalshi_email_link',
      'kalshi_mfa_challenge',
      'kalshi_phone_link',
    ] as const)('keeps the Kalshi step %s', async (stepName) => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue({
          step: { id: stepName },
          status: 'none',
        });

        const step = await controller.refreshStep({ vendor: 'kalshi' });

        expect(step).toStrictEqual({ id: stepName });
        expect(controller.state.vendors.kalshi?.step).toStrictEqual({
          id: stepName,
        });
      });
    });

    it('saves the step kyc-api answers with', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue({
          step: { id: 'mfa' },
          status: 'none',
          sessionId: null,
          reasons: [],
        });

        const step = await controller.refreshStep({ vendor: 'kalshi' });

        expect(step).toStrictEqual({ id: 'mfa' });
        expect(handlers.getStep).toHaveBeenCalledWith('kalshi', {});
        expect(controller.state.vendors.kalshi).toStrictEqual({
          ...VENDOR_DEFAULTS,
          step: { id: 'mfa' },
          status: 'none',
        });
      });
    });

    it('saves retry reasons and replaces them on the next answer', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValueOnce({
          step: { id: 'sumsub' },
          status: 'retry',
          sessionId: 'sid-1',
          reasons: ['invalid_address'],
        });

        await controller.refreshStep({ vendor: 'kalshi' });

        expect(controller.state.vendors.kalshi?.reasons).toStrictEqual([
          'invalid_address',
        ]);

        handlers.getStep.mockResolvedValueOnce({
          step: { id: 'decision' },
          status: 'pending',
          sessionId: 'sid-1',
          reasons: [],
        });

        await controller.refreshStep({ vendor: 'kalshi' });

        expect(controller.state.vendors.kalshi?.reasons).toStrictEqual([]);
      });
    });

    it('replaces the step saved earlier and does not save the session id', async () => {
      await withController(
        {
          options: {
            state: {
              vendors: {
                kalshi: {
                  ...VENDOR_DEFAULTS,
                  step: { id: 'terms' },
                  status: 'none',
                },
              },
            },
          },
        },
        async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue({
            step: { id: 'decision' },
            status: 'none',
            sessionId: 'sid-2',
            reasons: [],
          });

          await controller.refreshStep({ vendor: 'kalshi' });

          expect(controller.state.vendors.kalshi).toStrictEqual({
            ...VENDOR_DEFAULTS,
            step: { id: 'decision' },
            status: 'none',
          });
        },
      );
    });

    it('keeps each vendor apart', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep
          .mockResolvedValueOnce({
            step: { id: 'decision' },
            status: 'approved',
            sessionId: null,
            reasons: [],
          })
          .mockResolvedValueOnce({
            step: { id: 'mfa' },
            status: 'none',
            sessionId: null,
            reasons: [],
          });

        await controller.refreshStep({ vendor: 'iron' });
        await controller.refreshStep({ vendor: 'kalshi' });

        expect(controller.state.vendors.iron?.step).toStrictEqual({
          id: 'decision',
        });
        expect(controller.state.vendors.iron?.status).toBe('approved');
        expect(controller.state.vendors.kalshi?.step).toStrictEqual({
          id: 'mfa',
        });
      });
    });

    it('marks stepReadFailed when a step read fails and clears it on the next success', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep
          .mockRejectedValueOnce(new Error('offline'))
          .mockResolvedValueOnce({
            step: { id: 'terms' },
            status: 'none',
            sessionId: null,
            reasons: [],
          });

        await expect(
          controller.refreshStep({ vendor: 'kalshi' }),
        ).rejects.toThrow('offline');
        expect(controller.state.vendors.kalshi?.stepReadFailed).toBe(true);
        expect(controller.state.vendors.kalshi?.step).toBeNull();

        await controller.refreshStep({ vendor: 'kalshi' });
        expect(controller.state.vendors.kalshi?.stepReadFailed).toBeUndefined();
        expect(controller.state.vendors.kalshi?.step).toStrictEqual({
          id: 'terms',
        });
      });
    });

    it('keeps the saved step while marking stepReadFailed when a later read fails', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep
          .mockResolvedValueOnce({
            step: { id: 'terms' },
            status: 'none',
            sessionId: null,
            reasons: [],
          })
          .mockRejectedValueOnce(new Error('offline'));

        await controller.refreshStep({ vendor: 'kalshi' });
        await expect(
          controller.refreshStep({ vendor: 'kalshi' }),
        ).rejects.toThrow('offline');
        expect(controller.state.vendors.kalshi?.step).toStrictEqual({
          id: 'terms',
        });
        expect(controller.state.vendors.kalshi?.stepReadFailed).toBe(true);
      });
    });

    it('does not set stepReadFailed when a silent refresh fails', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockRejectedValueOnce(new Error('offline'));

        await expect(
          controller.refreshStep({ vendor: 'kalshi', silent: true }),
        ).rejects.toThrow('offline');
        expect(controller.state.vendors.kalshi?.stepReadFailed).toBeUndefined();
      });
    });

    it('does not persist stepReadFailed', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockRejectedValueOnce(new Error('offline'));

        await expect(
          controller.refreshStep({ vendor: 'kalshi' }),
        ).rejects.toThrow('offline');
        expect(controller.state.vendors.kalshi?.stepReadFailed).toBe(true);

        const persisted = deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'persist',
        );
        expect(
          (persisted.vendors as Record<string, Record<string, unknown>>).kalshi
            ?.stepReadFailed,
        ).toBeUndefined();
      });
    });

    it('shares one request between overlapping reads', async () => {
      await withController(async ({ controller, handlers }) => {
        let answer: (info: KycStepInfo) => void = () => undefined;
        handlers.getStep.mockReturnValueOnce(
          new Promise<KycStepInfo>((resolve) => {
            answer = resolve;
          }),
        );

        const first = controller.refreshStep({ vendor: 'kalshi' });
        const second = controller.refreshStep({ vendor: 'kalshi' });
        answer({
          step: { id: 'mfa' },
          status: 'none',
          sessionId: null,
          reasons: [],
        });

        expect(await Promise.all([first, second])).toStrictEqual([
          { id: 'mfa' },
          { id: 'mfa' },
        ]);
        expect(handlers.getStep).toHaveBeenCalledTimes(1);
      });
    });

    it('asks again once the earlier read has finished', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep
          .mockResolvedValueOnce({
            step: { id: 'terms' },
            status: 'none',
            sessionId: null,
            reasons: [],
          })
          .mockResolvedValueOnce({
            step: { id: 'mfa' },
            status: 'none',
            sessionId: null,
            reasons: [],
          });

        await controller.refreshStep({ vendor: 'kalshi' });
        const step = await controller.refreshStep({ vendor: 'kalshi' });

        expect(step).toStrictEqual({ id: 'mfa' });
        expect(handlers.getStep).toHaveBeenCalledTimes(2);
      });
    });

    it('does not share reads between vendors', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep
          .mockResolvedValueOnce({
            step: { id: 'decision' },
            status: 'approved',
            sessionId: null,
            reasons: [],
          })
          .mockResolvedValueOnce({
            step: { id: 'mfa' },
            status: 'none',
            sessionId: null,
            reasons: [],
          });

        await Promise.all([
          controller.refreshStep({ vendor: 'iron' }),
          controller.refreshStep({ vendor: 'kalshi' }),
        ]);

        expect(handlers.getStep).toHaveBeenCalledTimes(2);
      });
    });

    it('lets every caller of a failed shared read see the failure, then asks again', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep
          .mockRejectedValueOnce(new Error('down'))
          .mockResolvedValueOnce({
            step: { id: 'mfa' },
            status: 'none',
            sessionId: null,
            reasons: [],
          });

        const first = controller.refreshStep({ vendor: 'kalshi' });
        const second = controller.refreshStep({ vendor: 'kalshi' });

        await expect(first).rejects.toThrow('down');
        await expect(second).rejects.toThrow('down');
        expect(
          await controller.refreshStep({ vendor: 'kalshi' }),
        ).toStrictEqual({ id: 'mfa' });
      });
    });

    describe('after a change at kyc-api', () => {
      it('does not join a read that started before the change', async () => {
        await withController(async ({ controller, handlers }) => {
          let answerOld: (info: KycStepInfo) => void = () => undefined;
          handlers.getStep
            .mockReturnValueOnce(
              new Promise<KycStepInfo>((resolve) => {
                answerOld = resolve;
              }),
            )
            .mockResolvedValueOnce({
              step: { id: 'mfa' },
              status: 'none',
            });

          const old = controller.refreshStep({ vendor: 'kalshi' });
          const step = await controller.submitTerms({
            vendor: 'kalshi',
            country: 'USA',
            idOS: [],
            kycProvider: [],
            kycConsumer: [],
            credentialReusabilityConsentGiven: false,
          });
          answerOld({
            step: { id: 'mfa' },
            status: 'none',
            sessionId: null,
            reasons: [],
          });
          await old;

          expect(step).toStrictEqual({ id: 'mfa' });
          expect(handlers.getStep).toHaveBeenCalledTimes(2);
          expect(controller.state.vendors.kalshi?.step).toStrictEqual({
            id: 'mfa',
          });
        });
      });

      it('lets a later plain read join the read the change started', async () => {
        await withController(async ({ controller, handlers }) => {
          let answer: (info: KycStepInfo) => void = () => undefined;
          handlers.getStep.mockReturnValueOnce(
            new Promise<KycStepInfo>((resolve) => {
              answer = resolve;
            }),
          );

          const action = controller.submitTerms({
            vendor: 'kalshi',
            country: 'USA',
            idOS: [],
            kycProvider: [],
            kycConsumer: [],
            credentialReusabilityConsentGiven: false,
          });
          await flushPromises();
          const plain = controller.refreshStep({ vendor: 'kalshi' });
          answer({
            step: { id: 'mfa' },
            status: 'none',
            sessionId: null,
            reasons: [],
          });

          expect(await Promise.all([action, plain])).toStrictEqual([
            { id: 'mfa' },
            { id: 'mfa' },
          ]);
          expect(handlers.getStep).toHaveBeenCalledTimes(1);
        });
      });

      it('drops an older read that finishes after a newer one', async () => {
        await withController(async ({ controller, handlers }) => {
          let answerOld: (info: KycStepInfo) => void = () => undefined;
          handlers.getStep
            .mockReturnValueOnce(
              new Promise<KycStepInfo>((resolve) => {
                answerOld = resolve;
              }),
            )
            .mockResolvedValueOnce({
              step: { id: 'mfa' },
              status: 'none',
            });

          const old = controller.refreshStep({ vendor: 'kalshi' });
          // An action starts its own read, which answers first.
          await controller.submitTerms({
            vendor: 'kalshi',
            country: 'USA',
            idOS: [],
            kycProvider: [],
            kycConsumer: [],
            credentialReusabilityConsentGiven: false,
          });
          answerOld({
            step: { id: 'terms' },
            status: 'none',
            sessionId: null,
            reasons: [],
          });
          await old;

          expect(controller.state.vendors.kalshi?.step).toStrictEqual({
            id: 'mfa',
          });
        });
      });

      it('does not let a later refresh join a read an action overtook', async () => {
        await withController(async ({ controller, handlers }) => {
          let answerOld: (info: KycStepInfo) => void = () => undefined;
          handlers.getStep
            .mockReturnValueOnce(
              new Promise<KycStepInfo>((resolve) => {
                answerOld = resolve;
              }),
            )
            .mockResolvedValueOnce({
              step: { id: 'mfa' },
              status: 'none',
              sessionId: null,
              reasons: [],
            })
            .mockResolvedValueOnce({
              step: { id: 'mfa' },
              status: 'none',
            });

          const old = controller.refreshStep({ vendor: 'kalshi' });
          await controller.submitTerms({
            vendor: 'kalshi',
            country: 'USA',
            idOS: [],
            kycProvider: [],
            kycConsumer: [],
            credentialReusabilityConsentGiven: false,
          });
          const fresh = await controller.refreshStep({ vendor: 'kalshi' });
          answerOld({
            step: { id: 'terms' },
            status: 'none',
            sessionId: null,
            reasons: [],
          });
          await old;

          expect(fresh).toStrictEqual({ id: 'mfa' });
          expect(handlers.getStep).toHaveBeenCalledTimes(3);
        });
      });
    });

    it('leaves the saved step alone when kyc-api fails', async () => {
      await withController(
        {
          options: {
            state: {
              vendors: {
                kalshi: {
                  ...VENDOR_DEFAULTS,
                  step: { id: 'mfa' },
                  status: 'none',
                },
              },
            },
          },
        },
        async ({ controller, handlers }) => {
          handlers.getStep.mockRejectedValue(new Error('down'));

          await expect(
            controller.refreshStep({ vendor: 'kalshi' }),
          ).rejects.toThrow('down');

          expect(controller.state.vendors.kalshi?.step).toStrictEqual({
            id: 'mfa',
          });
        },
      );
    });
  });

  describe('recordMfaCompleted', () => {
    it('saves that MFA is done, then reads the step with it', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue({
          step: { id: 'terms' },
          status: 'none',
          sessionId: null,
          reasons: [],
        });

        const step = await controller.recordMfaCompleted({ vendor: 'kalshi' });

        expect(step).toStrictEqual({ id: 'terms' });
        expect(handlers.getStep).toHaveBeenCalledWith('kalshi', {
          mfaCompleted: true,
        });
        expect(controller.state.vendors.kalshi).toStrictEqual({
          ...VENDOR_DEFAULTS,
          step: { id: 'terms' },
          status: 'none',
          mfaCompleted: true,
        });
      });
    });
  });

  describe('submitTerms', () => {
    const KALSHI_TERMS = {
      vendor: 'kalshi' as const,
      country: 'USA',
      idOS: [{ key: 'idos-tos', version: '1' }],
      kycProvider: [{ key: 'sumsub-tos', version: '2' }],
      kycConsumer: [
        { key: 'tos-v1', version: 'current' },
        { key: 'privacy-v1', version: 'current' },
      ],
      credentialReusabilityConsentGiven: false,
    };

    it('keeps the Kalshi terms on the phone and reads the step with them', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue({
          step: { id: 'kalshi_email_link' },
          status: 'none',
          sessionId: null,
          reasons: [],
        });

        const step = await controller.submitTerms(KALSHI_TERMS);

        expect(step).toStrictEqual({ id: 'kalshi_email_link' });
        expect(handlers.acceptVendorTerms).not.toHaveBeenCalled();
        expect(handlers.submitSessionDisclaimers).not.toHaveBeenCalled();
        expect(handlers.getStep).toHaveBeenCalledWith('kalshi', {
          country: 'USA',
          acceptedDisclaimerIds: ['tos-v1', 'privacy-v1'],
        });
        expect(controller.state.vendors.kalshi).toStrictEqual({
          ...VENDOR_DEFAULTS,
          step: { id: 'kalshi_email_link' },
          status: 'none',
          acceptedDisclaimerIds: ['tos-v1', 'privacy-v1'],
          country: 'USA',
          pendingConsents: {
            idOS: [{ key: 'idos-tos', version: '1' }],
            kycProvider: [{ key: 'sumsub-tos', version: '2' }],
            kycConsumer: [
              { key: 'tos-v1', version: 'current' },
              { key: 'privacy-v1', version: 'current' },
            ],
            credentialReusabilityConsentGiven: false,
          },
        });
      });
    });

    it('treats an empty kycConsumer list as accepted and posts it as an empty list', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue({
          step: { id: 'kalshi_email_link' },
          status: 'none',
          sessionId: 'sid-1',
        });

        await controller.submitTerms({ ...KALSHI_TERMS, kycConsumer: [] });

        expect({
          stepRead: handlers.getStep.mock.calls[0],
          posted: handlers.submitSessionDisclaimers.mock.calls[0],
          state: controller.state.vendors.kalshi,
        }).toMatchInlineSnapshot(`
          {
            "posted": [
              {
                "credentialReusabilityConsentGiven": false,
                "idOS": [
                  {
                    "key": "idos-tos",
                    "version": "1",
                  },
                ],
                "kycConsumer": [],
                "kycProvider": [
                  {
                    "key": "sumsub-tos",
                    "version": "2",
                  },
                ],
                "sessionId": "sid-1",
              },
            ],
            "state": {
              "acceptedDisclaimerIds": [],
              "country": "USA",
              "mfaCompleted": false,
              "pendingConsents": null,
              "reasons": undefined,
              "status": "none",
              "step": {
                "id": "kalshi_email_link",
              },
            },
            "stepRead": [
              "kalshi",
              {
                "acceptedDisclaimerIds": [],
                "country": "USA",
              },
            ],
          }
        `);
      });
    });

    it('forgets accepted terms saved without a country, and keeps those saved with one', async () => {
      await withController(
        {
          options: {
            state: {
              vendors: {
                kalshi: {
                  ...VENDOR_DEFAULTS,
                  step: { id: 'terms' },
                  status: 'none',
                  acceptedDisclaimerIds: [],
                },
                iron: {
                  ...VENDOR_DEFAULTS,
                  step: { id: 'terms' },
                  status: 'none',
                  acceptedDisclaimerIds: ['tos-v1'],
                  country: 'USA',
                },
              },
            },
          },
        },
        async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue({
            step: { id: 'terms' },
            status: 'none',
          });

          await controller.refreshStep({ vendor: 'kalshi' });
          await controller.refreshStep({ vendor: 'iron' });

          expect({
            state: controller.state.vendors,
            stepReads: handlers.getStep.mock.calls,
          }).toMatchInlineSnapshot(`
            {
              "state": {
                "iron": {
                  "acceptedDisclaimerIds": [
                    "tos-v1",
                  ],
                  "country": "USA",
                  "mfaCompleted": false,
                  "pendingConsents": null,
                  "reasons": undefined,
                  "status": "none",
                  "step": {
                    "id": "terms",
                  },
                },
                "kalshi": {
                  "acceptedDisclaimerIds": undefined,
                  "country": undefined,
                  "mfaCompleted": false,
                  "pendingConsents": null,
                  "reasons": undefined,
                  "status": "none",
                  "step": {
                    "id": "terms",
                  },
                },
              },
              "stepReads": [
                [
                  "kalshi",
                  {},
                ],
                [
                  "iron",
                  {
                    "acceptedDisclaimerIds": [
                      "tos-v1",
                    ],
                    "country": "USA",
                  },
                ],
              ],
            }
          `);
        },
      );
    });

    it('posts the consents to a session that already exists, then forgets them and keeps the terms', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue({
          step: { id: 'kalshi_email_link' },
          status: 'none',
          sessionId: 'sid-1',
          reasons: [],
        });

        await controller.submitTerms(KALSHI_TERMS);

        expect(handlers.submitSessionDisclaimers).toHaveBeenCalledWith({
          sessionId: 'sid-1',
          idOS: [{ key: 'idos-tos', version: '1' }],
          kycProvider: [{ key: 'sumsub-tos', version: '2' }],
          kycConsumer: [
            { key: 'tos-v1', version: 'current' },
            { key: 'privacy-v1', version: 'current' },
          ],
          credentialReusabilityConsentGiven: false,
        });
        expect(controller.state.vendors.kalshi).toStrictEqual({
          ...VENDOR_DEFAULTS,
          step: { id: 'kalshi_email_link' },
          status: 'none',
          acceptedDisclaimerIds: ['tos-v1', 'privacy-v1'],
          country: 'USA',
        });
      });
    });

    it('keeps the terms on the phone when posting them to an existing session fails', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue({
          step: { id: 'kalshi_email_link' },
          status: 'none',
          sessionId: 'sid-1',
          reasons: [],
        });
        handlers.submitSessionDisclaimers.mockRejectedValueOnce(
          new Error('offline'),
        );

        await expect(controller.submitTerms(KALSHI_TERMS)).rejects.toThrow(
          'offline',
        );

        expect(
          controller.state.vendors.kalshi?.acceptedDisclaimerIds,
        ).toStrictEqual(['tos-v1', 'privacy-v1']);
        expect(controller.state.vendors.kalshi?.pendingConsents).not.toBeNull();
      });
    });

    it('sends Iron terms to kyc-api and reads the step', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue({
          step: { id: 'mfa' },
          status: 'none',
          sessionId: null,
          reasons: [],
        });

        const step = await controller.submitTerms({
          vendor: 'iron',
          disclaimerIds: ['tos-v1'],
          country: 'USA',
        });

        expect(step).toStrictEqual({ id: 'mfa' });
        expect(handlers.acceptVendorTerms).toHaveBeenCalledWith({
          vendor: 'iron',
          disclaimerIds: ['tos-v1'],
          country: 'USA',
        });
        expect(controller.state.vendors.iron?.step).toStrictEqual({
          id: 'mfa',
        });
      });
    });

    it('leaves the country out for Iron when none is given', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue({
          step: { id: 'mfa' },
          status: 'none',
          sessionId: null,
          reasons: [],
        });

        await controller.submitTerms({
          vendor: 'iron',
          disclaimerIds: ['tos-v1'],
        });

        expect(handlers.acceptVendorTerms).toHaveBeenCalledWith({
          vendor: 'iron',
          disclaimerIds: ['tos-v1'],
        });
      });
    });

    it('saves nothing for Iron when kyc-api rejects the terms', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.acceptVendorTerms.mockRejectedValue(new Error('rejected'));

        await expect(
          controller.submitTerms({
            vendor: 'iron',
            disclaimerIds: ['a'],
          }),
        ).rejects.toThrow('rejected');

        expect(controller.state.vendors).toStrictEqual({});
      });
    });
  });

  describe('Kalshi signed requests', () => {
    it('opens a Kalshi session without a typed email', async () => {
      await withController(async ({ controller, handlers }) => {
        await controller.startSession({
          vendor: 'kalshi',
          aal2Token: AAL2_TOKEN,
        });

        expect(handlers.createUkycSession).toHaveBeenCalledTimes(1);
      });
    });

    it('requires an email to send a Kalshi code, and signs and sends nothing', async () => {
      const signer: KalshiRequestSigner = vi.fn();
      await withController(
        { options: { kalshiRequestSigner: signer } },
        async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue(KALSHI_SESSION_STEP);

          await expect(
            controller.sendEmailOtp({ vendor: 'kalshi' }),
          ).rejects.toThrow('a Kalshi email is required');

          expect(signer).not.toHaveBeenCalled();
          expect(handlers.sendEmailOtp).not.toHaveBeenCalled();
        },
      );
    });

    it('does not open the session when signing fails', async () => {
      const signer: KalshiRequestSigner = vi
        .fn()
        .mockRejectedValue(new Error('sign failed'));
      await withController(
        { options: { kalshiRequestSigner: signer } },
        async ({ controller, handlers }) => {
          await expect(
            controller.startSession({
              vendor: 'kalshi',
              aal2Token: AAL2_TOKEN,
            }),
          ).rejects.toThrow('sign failed');

          expect(handlers.createUkycSession).not.toHaveBeenCalled();
        },
      );
    });

    it('rejects a signer that signs the wrong route', async () => {
      const signer: KalshiRequestSigner = vi
        .fn()
        .mockResolvedValue([signedRequest('users/link', '')]);
      await withController(
        { options: { kalshiRequestSigner: signer } },
        async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue(KALSHI_SESSION_STEP);

          await expect(
            controller.verifyEmailOtp({ vendor: 'kalshi', code: '123456' }),
          ).rejects.toThrow('did not return the requested calls');
          expect(handlers.verifyEmailOtp).not.toHaveBeenCalled();
        },
      );
    });

    it.each([
      [
        'too many headers',
        {
          headers: Object.fromEntries(
            Array.from(
              { length: KYC_SIGNED_REQUEST_LIMITS.headerCount + 1 },
              (_value, index) => [`Header-${index}`, 'value'],
            ),
          ),
        },
      ],
      ['a header that is not a string', { headers: { Signature: 1 as never } }],
      [
        'a body past 4 KB',
        { body: 'x'.repeat(KYC_SIGNED_REQUEST_LIMITS.bodyBytes + 1) },
      ],
      [
        'a body past 4 KB in bytes',
        { body: 'é'.repeat(KYC_SIGNED_REQUEST_LIMITS.bodyBytes / 2 + 1) },
      ],
    ])('rejects a signer that returns %s', async (_name, override) => {
      const signer: KalshiRequestSigner = vi
        .fn()
        .mockResolvedValue([{ ...SIGNED_VERIFY, ...override }]);
      await withController(
        { options: { kalshiRequestSigner: signer } },
        async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue(KALSHI_SESSION_STEP);

          await expect(
            controller.verifyEmailOtp({ vendor: 'kalshi', code: '123456' }),
          ).rejects.toThrow('returned a request kyc-api would refuse');
          expect(handlers.verifyEmailOtp).not.toHaveBeenCalled();
        },
      );
    });

    it('accepts a request at the limits', async () => {
      const atLimits: KycSignedRequest = {
        ...SIGNED_VERIFY,
        headers: Object.fromEntries(
          Array.from(
            { length: KYC_SIGNED_REQUEST_LIMITS.headerCount },
            (_value, index) => [`Header-${index}`, 'value'],
          ),
        ),
        body: 'x'.repeat(KYC_SIGNED_REQUEST_LIMITS.bodyBytes),
      };
      const signer: KalshiRequestSigner = vi.fn().mockResolvedValue([atLimits]);
      await withController(
        { options: { kalshiRequestSigner: signer } },
        async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue(KALSHI_SESSION_STEP);

          await controller.verifyEmailOtp({
            vendor: 'kalshi',
            code: '123456',
          });
          expect(handlers.verifyEmailOtp).toHaveBeenCalledWith({
            sessionId: 'sid-1',
            signedRequest: atLimits,
          });
        },
      );
    });

    it('rejects a signer that skips a call', async () => {
      const signer: KalshiRequestSigner = vi.fn().mockResolvedValue([]);
      await withController(
        { options: { kalshiRequestSigner: signer } },
        async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue(KALSHI_SESSION_STEP);

          await expect(
            controller.verifyEmailOtp({ vendor: 'kalshi', code: '123456' }),
          ).rejects.toThrow('did not return the requested calls');
          expect(handlers.verifyEmailOtp).not.toHaveBeenCalled();
        },
      );
    });
  });

  describe('vendors that do not sign requests', () => {
    it('rejects Kalshi when the controller has no Kalshi request signer', async () => {
      await withController(
        { options: { kalshiRequestSigner: undefined } },
        async ({ controller, handlers }) => {
          await expect(
            controller.startSession({
              vendor: 'kalshi',
              aal2Token: AAL2_TOKEN,
            }),
          ).rejects.toThrow('no Kalshi request signer');
          expect(handlers.createUkycSession).not.toHaveBeenCalled();
        },
      );
    });

    it('opens an iron session without signed requests', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue({
          step: { id: 'sumsub' },
          status: 'none',
          sessionId: null,
          reasons: [],
        });

        const step = await controller.startSession({
          vendor: 'iron',
          aal2Token: AAL2_TOKEN,
        });

        expect(step).toStrictEqual({ id: 'sumsub' });
        const [params] = handlers.createUkycSession.mock.calls[0] as [
          CreateUkycSessionParams,
        ];
        expect(params.vendor).toBe('iron');
        expect(params).not.toHaveProperty('signedRequests');
        expect(params).not.toHaveProperty('email');
      });
    });

    it('verifies an iron email code without signed requests', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue({
          step: { id: 'sumsub' },
          status: 'none',
          sessionId: 'sid-iron',
          reasons: [],
        });

        await controller.verifyEmailOtp({ vendor: 'iron', code: '123456' });

        expect(handlers.verifyEmailOtp).toHaveBeenCalledWith({
          sessionId: 'sid-iron',
          otp: '123456',
        });
      });
    });

    it('resends an iron email code with no body', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue({
          step: { id: 'mfa' },
          status: 'none',
          sessionId: 'sid-iron',
          reasons: [],
        });

        await controller.sendEmailOtp({ vendor: 'iron' });

        expect(handlers.sendEmailOtp).toHaveBeenCalledWith({
          sessionId: 'sid-iron',
        });
      });
    });
  });

  describe('onboarding steps', () => {
    it.each([
      [
        'sendPhoneOtp',
        { phoneNumber: '+18888888888' },
        {
          phoneNumber: '+18888888888',
        },
      ],
      [
        'verifyPhoneOtp',
        { code: '888888' },
        {
          otp: '888888',
        },
      ],
      [
        'verifyEmailOtp',
        { code: '123456' },
        {
          signedRequest: SIGNED_VERIFY,
        },
      ],
    ] as const)(
      '%s runs its call on the session kyc-api reports, then reads the step',
      async (method, args, body) => {
        await withController(async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue({
            step: { id: 'sumsub' },
            status: 'none',
            sessionId: 'sid-1',
            reasons: [],
          });

          const next = await controller[method]({
            vendor: 'kalshi',
            ...args,
          } as never);

          expect(handlers[method]).toHaveBeenCalledWith({
            sessionId: 'sid-1',
            ...body,
          });
          expect(next).toStrictEqual({ id: 'sumsub' });
          // One read for the session id, one for the step once the call ran.
          expect(handlers.getStep).toHaveBeenCalledTimes(2);
        });
      },
    );

    it('resends the email code with a newly signed link', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue({
          step: { id: 'sumsub' },
          status: 'none',
          sessionId: 'sid-1',
          reasons: [],
        });

        await controller.sendEmailOtp({
          vendor: 'kalshi',
          email: KALSHI_EMAIL,
        });

        expect(handlers.sendEmailOtp).toHaveBeenCalledWith({
          sessionId: 'sid-1',
          signedRequest: SIGNED_LINK,
        });
      });
    });

    it('takes the session from the step kyc-api answers with, and does not keep it', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue({
          step: { id: 'sumsub' },
          status: 'none',
          sessionId: 'sid-1',
          reasons: [],
        });

        await controller.verifyEmailOtp({ vendor: 'kalshi', code: '123456' });

        expect(handlers.getStep).toHaveBeenCalledWith('kalshi', {});
        expect(handlers.verifyEmailOtp).toHaveBeenCalledWith({
          sessionId: 'sid-1',
          signedRequest: SIGNED_VERIFY,
        });
        expect(controller.state.vendors.kalshi).toStrictEqual({
          ...VENDOR_DEFAULTS,
          step: { id: 'sumsub' },
          status: 'none',
        });
      });
    });

    it('asks kyc-api for the session again on every call', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep
          .mockResolvedValueOnce({
            step: { id: 'sumsub' },
            status: 'none',
            sessionId: 'sid-1',
            reasons: [],
          })
          .mockResolvedValueOnce({
            step: { id: 'sumsub' },
            status: 'none',
            sessionId: 'sid-1',
            reasons: [],
          })
          .mockResolvedValueOnce({
            step: { id: 'sumsub' },
            status: 'none',
            sessionId: 'sid-2',
            reasons: [],
          })
          .mockResolvedValueOnce({
            step: { id: 'sumsub' },
            status: 'none',
            sessionId: 'sid-2',
            reasons: [],
          });

        await controller.sendPhoneOtp({
          vendor: 'kalshi',
          phoneNumber: '+18888888888',
        });
        await controller.sendPhoneOtp({
          vendor: 'kalshi',
          phoneNumber: '+18888888888',
        });

        expect(handlers.sendPhoneOtp).toHaveBeenNthCalledWith(1, {
          sessionId: 'sid-1',
          phoneNumber: '+18888888888',
        });
        expect(handlers.sendPhoneOtp).toHaveBeenNthCalledWith(2, {
          sessionId: 'sid-2',
          phoneNumber: '+18888888888',
        });
      });
    });

    it('throws when there is no session to continue', async () => {
      await withController(async ({ controller, handlers }) => {
        await expect(
          controller.sendPhoneOtp({
            vendor: 'kalshi',
            phoneNumber: '+18888888888',
          }),
        ).rejects.toThrow('no kalshi session to continue');
        expect(handlers.sendPhoneOtp).not.toHaveBeenCalled();
      });
    });
  });

  describe('startSession', () => {
    it('creates and authorizes a session, then reads the step', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep
          .mockResolvedValueOnce({
            step: { id: 'terms' },
            status: 'none',
            sessionId: null,
            reasons: [],
          })
          .mockResolvedValueOnce({
            step: { id: 'sumsub' },
            status: 'none',
            sessionId: 'sid-1',
            reasons: [],
          });

        const step = await controller.startSession({
          vendor: 'kalshi',
          aal2Token: AAL2_TOKEN,
        });

        expect(step).toStrictEqual({ id: 'sumsub' });
        expect(handlers.getGeoCountry).toHaveBeenCalledOnce();
        expect(handlers.createUkycSession).toHaveBeenCalledWith({
          sessionClientPublicKey: expect.any(String),
          residenceCountry: 'USA',
          vendor: 'kalshi',
          aal2Token: AAL2_TOKEN,
          partnerIdentityToken: PARTNER_TOKEN,
          signedRequests: [SIGNED_INTENT, SIGNED_LINK],
          kycLevel: 0,
        });
        expect(handlers.setAuthorizations).toHaveBeenCalledWith({
          sessionId: 'sid-1',
          wrappedEncryptionDataKey: { data: 'enc', nonce: 'nonce' },
          wrappedUkycCapabilityToken: { data: 'enc', nonce: 'nonce' },
        });
        expect(controller.state.vendors.kalshi).toStrictEqual({
          ...VENDOR_DEFAULTS,
          step: { id: 'sumsub' },
          status: 'none',
        });
      });
    });

    it('signs the verified email into users/link and does not send it beside the session', async () => {
      await withController(async ({ controller, handlers }) => {
        await controller.startSession({
          vendor: 'kalshi',
          aal2Token: AAL2_TOKEN,
        });

        const [params] = handlers.createUkycSession.mock.calls[0] as [
          CreateUkycSessionParams,
        ];
        expect(params).not.toHaveProperty('email');
        expect(params.signedRequests).toStrictEqual([
          SIGNED_INTENT,
          SIGNED_LINK,
        ]);
      });
    });

    it('signs users/link alone when the Kalshi intent is already open', async () => {
      await withController(async ({ controller, handlers }) => {
        await controller.startSession({
          vendor: 'kalshi',
          aal2Token: AAL2_TOKEN,
          intentOpen: true,
        });

        const [params] = handlers.createUkycSession.mock.calls[0] as [
          CreateUkycSessionParams,
        ];
        expect(params.signedRequests).toStrictEqual([SIGNED_LINK]);
      });
    });

    it('forgets that MFA was done once the session exists', async () => {
      await withController(async ({ controller, handlers }) => {
        await controller.recordMfaCompleted({ vendor: 'kalshi' });
        handlers.getStep.mockResolvedValue({
          step: { id: 'kalshi_email_link' },
          status: 'none',
          sessionId: null,
          reasons: [],
        });

        await controller.startSession({
          vendor: 'kalshi',
          aal2Token: AAL2_TOKEN,
        });

        expect(controller.state.vendors.kalshi?.mfaCompleted).toBe(false);
      });
    });

    it('signs the verified address exactly as the token gives it', async () => {
      const signer: KalshiRequestSigner = vi
        .fn()
        .mockResolvedValue([SIGNED_INTENT, SIGNED_LINK]);
      await withController(
        { options: { kalshiRequestSigner: signer } },
        async ({ controller, handlers }) => {
          handlers.getPartnerIdentityToken.mockResolvedValue(
            partnerTokenFor('Ann+Kalshi@Example.com'),
          );

          await controller.startSession({
            vendor: 'kalshi',
            aal2Token: AAL2_TOKEN,
          });

          expect(signer).toHaveBeenCalledWith({
            requests: [
              { operation: 'enrollment/intents' },
              { operation: 'users/link', email: 'Ann+Kalshi@Example.com' },
            ],
          });
        },
      );
    });

    it.each([
      ['is not a JWT', 'partner-token'],
      ['has no email', partnerTokenFor('')],
      [
        'has an email that is not verified',
        partnerTokenFor(KALSHI_EMAIL, false),
      ],
    ])(
      'refuses to open a Kalshi session when the token %s, and signs nothing',
      async (_label, token) => {
        const signer: KalshiRequestSigner = vi.fn();
        await withController(
          { options: { kalshiRequestSigner: signer } },
          async ({ controller, handlers }) => {
            handlers.getPartnerIdentityToken.mockResolvedValue(token);

            await expect(
              controller.startSession({
                vendor: 'kalshi',
                aal2Token: AAL2_TOKEN,
              }),
            ).rejects.toThrow(
              'VendorOnboardingController: the partner identity token has no verified MetaMask email.',
            );

            expect(signer).not.toHaveBeenCalled();
            expect(handlers.createUkycSession).not.toHaveBeenCalled();
          },
        );
      },
    );

    it('signs the address the user typed for the code, not the token address', async () => {
      const signer: KalshiRequestSigner = vi
        .fn()
        .mockResolvedValue([SIGNED_LINK]);
      await withController(
        { options: { kalshiRequestSigner: signer } },
        async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue(KALSHI_SESSION_STEP);
          handlers.getPartnerIdentityToken.mockResolvedValue(
            partnerTokenFor('ann@example.com'),
          );

          await controller.sendEmailOtp({
            vendor: 'kalshi',
            email: 'other@example.com',
          });

          expect(signer).toHaveBeenCalledWith({
            requests: [{ operation: 'users/link', email: 'other@example.com' }],
          });
          expect(handlers.sendEmailOtp).toHaveBeenCalledWith({
            sessionId: 'sid-1',
            signedRequest: SIGNED_LINK,
          });
        },
      );
    });

    it('signs after every other call that comes before session creation', async () => {
      const order: string[] = [];
      const signer: KalshiRequestSigner = async ({ requests }) => {
        order.push('sign');
        return requests.map((request) => signedRequest(request.operation, ''));
      };
      await withController(
        { options: { kalshiRequestSigner: signer } },
        async ({ controller, handlers }) => {
          handlers.getGeoCountry.mockImplementation(async () => {
            order.push('geo');
            return 'USA';
          });
          handlers.createUkycSession.mockImplementation(async () => {
            order.push('create');
            return UKYC_SESSION;
          });

          await controller.startSession({
            vendor: 'kalshi',
            aal2Token: AAL2_TOKEN,
          });

          expect(order).toStrictEqual(['geo', 'sign', 'create']);
        },
      );
    });

    it('verifies both wrapping keys before it trusts them', async () => {
      await withController(async ({ controller, handlers }) => {
        await controller.startSession({
          vendor: 'kalshi',
          aal2Token: AAL2_TOKEN,
        });

        expect(handlers.fetchIdosEnclaveJwks).toHaveBeenCalledOnce();
        expect(handlers.fetchIdosRelayJwks).toHaveBeenCalledOnce();
        expect(mockAssertAttestedServerPublicKey).toHaveBeenCalledTimes(2);
      });
    });

    it('creates the local user secret when the user has none', async () => {
      await withController(async ({ controller, handlers }) => {
        await controller.startSession({
          vendor: 'kalshi',
          aal2Token: AAL2_TOKEN,
        });

        expect(handlers.performGetStorage).toHaveBeenCalled();
        expect(handlers.performSetStorage).toHaveBeenCalledOnce();
      });
    });

    it('mints a Kalshi identity token for the kalshi audience', async () => {
      await withController(async ({ controller, handlers }) => {
        await controller.startSession({
          vendor: 'kalshi',
          aal2Token: AAL2_TOKEN,
        });

        expect(handlers.putIdentitySharingConsent).toHaveBeenCalledWith({
          audience: 'kalshi',
          granted: true,
        });
        expect(handlers.getPartnerIdentityToken).toHaveBeenCalledWith(
          ['email'],
          'kalshi',
        );
        expect(handlers.createUkycSession).toHaveBeenCalledWith(
          expect.objectContaining({
            vendor: 'kalshi',
            partnerIdentityToken: PARTNER_TOKEN,
          }),
        );
      });
    });

    it('records the consent before it mints the identity token', async () => {
      await withController(async ({ controller, handlers }) => {
        await controller.startSession({
          vendor: 'iron',
          aal2Token: AAL2_TOKEN,
        });

        // MetaMask Auth answers 403 consent_required for an audience the
        // user has not granted, so the order is load-bearing.
        expect(handlers.putIdentitySharingConsent).toHaveBeenCalledWith({
          audience: 'iron',
          granted: true,
        });
        expect(
          handlers.putIdentitySharingConsent.mock.invocationCallOrder[0],
        ).toBeLessThan(
          handlers.getPartnerIdentityToken.mock.invocationCallOrder[0],
        );
      });
    });

    it('sends the minted token to kyc-api', async () => {
      await withController(async ({ controller, handlers }) => {
        await controller.startSession({
          vendor: 'iron',
          aal2Token: AAL2_TOKEN,
        });

        expect(handlers.getPartnerIdentityToken).toHaveBeenCalledWith(
          ['email'],
          'iron',
        );
        expect(handlers.createUkycSession).toHaveBeenCalledWith(
          expect.objectContaining({ partnerIdentityToken: PARTNER_TOKEN }),
        );
        const [params] = handlers.createUkycSession.mock.calls[0] as [
          CreateUkycSessionParams,
        ];
        expect(params).not.toHaveProperty('kycLevel');
      });
    });

    it('resumes the session kyc-api reports with fresh authorizations, and does not keep its id', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue({
          step: { id: 'decision' },
          status: 'none',
          sessionId: 'sid-1',
          reasons: [],
        });

        const step = await controller.startSession({ vendor: 'kalshi' });

        expect(step).toStrictEqual({ id: 'decision' });
        // One read for the session id, one once the session is resumed.
        expect(handlers.getStep).toHaveBeenCalledTimes(2);
        expect(handlers.createUkycSession).not.toHaveBeenCalled();
        expect(handlers.resetWrappingKeys).toHaveBeenCalledWith({
          sessionId: 'sid-1',
          sessionClientPublicKey: expect.any(String),
        });
        expect(handlers.setAuthorizations).toHaveBeenCalledOnce();
        expect(
          handlers.resetWrappingKeys.mock.invocationCallOrder[0],
        ).toBeLessThan(handlers.getStep.mock.invocationCallOrder[1]);
        expect(controller.state.vendors.kalshi).toStrictEqual({
          ...VENDOR_DEFAULTS,
          step: { id: 'decision' },
          status: 'none',
        });
      });
    });

    it('does not read the step again when refreshing the authorizations fails', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue(KALSHI_SESSION_STEP);
        handlers.resetWrappingKeys.mockRejectedValue(new Error('refused'));

        await expect(
          controller.startSession({ vendor: 'kalshi' }),
        ).rejects.toThrow('refused');

        expect(handlers.setAuthorizations).not.toHaveBeenCalled();
        // Only the read that found the session.
        expect(handlers.getStep).toHaveBeenCalledTimes(1);
      });
    });

    it('needs an AAL2 token to create a session', async () => {
      await withController(async ({ controller, handlers }) => {
        await expect(
          controller.startSession({ vendor: 'kalshi' }),
        ).rejects.toThrow('aal2Token is required');

        expect(handlers.createUkycSession).not.toHaveBeenCalled();
      });
    });

    it('does not authorize a session when the wrapping keys fail to verify', async () => {
      await withController(async ({ controller, handlers }) => {
        mockAssertAttestedServerPublicKey.mockImplementationOnce(() => {
          throw new Error('bad key');
        });

        await expect(
          controller.startSession({
            vendor: 'kalshi',
            aal2Token: AAL2_TOKEN,
          }),
        ).rejects.toThrow('Failed to verify the wrapping keys');

        expect(handlers.setAuthorizations).not.toHaveBeenCalled();
      });
    });

    it('explains when the issuer keys cannot be fetched', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.fetchIdosRelayJwks.mockRejectedValue(new Error('offline'));

        await expect(
          controller.startSession({
            vendor: 'kalshi',
            aal2Token: AAL2_TOKEN,
          }),
        ).rejects.toThrow('Unable to fetch JWKS');

        expect(handlers.setAuthorizations).not.toHaveBeenCalled();
      });
    });
  });

  describe('getPartnerEmail', () => {
    it('records identity-sharing consent and reads the verified email from a token for the vendor', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getPartnerIdentityToken.mockResolvedValue(
          partnerTokenFor('ann@example.com'),
        );

        const email = await controller.getPartnerEmail({ vendor: 'kalshi' });

        expect(email).toBe('ann@example.com');
        expect(handlers.putIdentitySharingConsent).toHaveBeenCalledWith({
          audience: 'kalshi',
          granted: true,
        });
        expect(handlers.getPartnerIdentityToken).toHaveBeenCalledWith(
          ['email'],
          'kalshi',
        );
      });
    });

    it('has no email before the user has granted identity sharing', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getPartnerIdentityToken.mockRejectedValue(
          new Error('consent_required'),
        );

        expect(
          await controller.getPartnerEmail({ vendor: 'kalshi' }),
        ).toBeUndefined();
      });
    });

    it.each([
      ['is not a JWT', 'partner-token'],
      ['has a payload that is not JSON', 'header.bm90IGpzb24.sig'],
      ['has an empty email', partnerTokenFor('')],
      [
        'has an email that is not verified',
        partnerTokenFor(KALSHI_EMAIL, false),
      ],
    ])('has no email for a token that %s', async (_, token) => {
      await withController(async ({ controller, handlers }) => {
        handlers.getPartnerIdentityToken.mockResolvedValue(token);

        expect(
          await controller.getPartnerEmail({ vendor: 'kalshi' }),
        ).toBeUndefined();
      });
    });
  });

  describe('startSession with the terms on the phone', () => {
    const KALSHI_TERMS = {
      vendor: 'kalshi' as const,
      country: 'USA',
      idOS: [{ key: 'idos-tos', version: '1' }],
      kycProvider: [{ key: 'sumsub-tos', version: '2' }],
      kycConsumer: [{ key: 'tos-v1', version: 'current' }],
      credentialReusabilityConsentGiven: false,
    };

    it('posts the consents to the new session after it is created, then forgets them and keeps the terms', async () => {
      await withController(async ({ controller, handlers }) => {
        await controller.submitTerms(KALSHI_TERMS);
        handlers.getStep
          .mockResolvedValueOnce({
            step: { id: 'kalshi_email_link' },
            status: 'none',
            sessionId: null,
            reasons: [],
          })
          .mockResolvedValue({
            step: { id: 'kalshi_email_link' },
            status: 'none',
            sessionId: 'sid-1',
            reasons: [],
          });

        await controller.startSession({
          vendor: 'kalshi',
          aal2Token: AAL2_TOKEN,
        });

        expect(handlers.submitSessionDisclaimers).toHaveBeenCalledWith({
          sessionId: 'sid-1',
          idOS: [{ key: 'idos-tos', version: '1' }],
          kycProvider: [{ key: 'sumsub-tos', version: '2' }],
          kycConsumer: [{ key: 'tos-v1', version: 'current' }],
          credentialReusabilityConsentGiven: false,
        });
        expect(
          handlers.submitSessionDisclaimers.mock.invocationCallOrder[0],
        ).toBeGreaterThan(
          handlers.createUkycSession.mock.invocationCallOrder[0],
        );
        expect(controller.state.vendors.kalshi).toStrictEqual({
          ...VENDOR_DEFAULTS,
          step: { id: 'kalshi_email_link' },
          status: 'none',
          acceptedDisclaimerIds: ['tos-v1'],
          country: 'USA',
        });
      });
    });

    it('keeps the consents when posting them fails, and posts them to the same session on the next start', async () => {
      await withController(async ({ controller, handlers }) => {
        await controller.submitTerms(KALSHI_TERMS);
        handlers.getStep
          .mockResolvedValueOnce({
            step: { id: 'terms' },
            status: 'none',
            sessionId: null,
            reasons: [],
          })
          .mockResolvedValue(KALSHI_SESSION_STEP);
        handlers.submitSessionDisclaimers.mockRejectedValueOnce(
          new Error('offline'),
        );

        await expect(
          controller.startSession({
            vendor: 'kalshi',
            aal2Token: AAL2_TOKEN,
          }),
        ).rejects.toThrow('offline');

        expect(controller.state.vendors.kalshi?.pendingConsents).not.toBeNull();

        await controller.startSession({ vendor: 'kalshi' });

        expect(handlers.createUkycSession).toHaveBeenCalledTimes(1);
        expect(handlers.sendEmailOtp).not.toHaveBeenCalled();
        expect(handlers.submitSessionDisclaimers).toHaveBeenCalledTimes(2);
        expect(handlers.submitSessionDisclaimers).toHaveBeenLastCalledWith(
          expect.objectContaining({ sessionId: 'sid-1' }),
        );
        expect(controller.state.vendors.kalshi?.pendingConsents).toBeNull();
      });
    });

    it('sends no code and signs nothing when it resumes a session', async () => {
      const signer: KalshiRequestSigner = vi.fn();
      await withController(
        { options: { kalshiRequestSigner: signer } },
        async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue({
            step: { id: 'kalshi_email_link' },
            status: 'none',
            sessionId: 'sid-1',
            reasons: [],
          });

          await controller.startSession({
            vendor: 'kalshi',
          });

          expect(handlers.createUkycSession).not.toHaveBeenCalled();
          expect(signer).not.toHaveBeenCalled();
          expect(handlers.sendEmailOtp).not.toHaveBeenCalled();
        },
      );
    });

    it('posts the waiting consents and sends no code when it resumes a session', async () => {
      await withController(async ({ controller, handlers }) => {
        await controller.submitTerms(KALSHI_TERMS);
        handlers.getStep.mockResolvedValue({
          step: { id: 'kalshi_email_link' },
          status: 'none',
          sessionId: 'sid-1',
          reasons: [],
        });
        handlers.submitSessionDisclaimers.mockClear();

        await controller.startSession({
          vendor: 'kalshi',
        });

        expect(handlers.submitSessionDisclaimers).toHaveBeenCalledTimes(1);
        expect(handlers.sendEmailOtp).not.toHaveBeenCalled();
      });
    });

    it('looks the session up before signing a new email code', async () => {
      const order: string[] = [];
      const signer: KalshiRequestSigner = async ({ requests }) => {
        order.push('sign');
        return requests.map(() => SIGNED_LINK);
      };
      await withController(
        { options: { kalshiRequestSigner: signer } },
        async ({ controller, handlers }) => {
          handlers.getStep.mockImplementation(async () => {
            order.push('step');
            return {
              step: { id: 'kalshi_email_link' },
              status: 'none',
              sessionId: 'sid-1',
              reasons: [],
            };
          });

          await controller.sendEmailOtp({
            vendor: 'kalshi',
            email: KALSHI_EMAIL,
          });

          expect(order.slice(0, 2)).toStrictEqual(['step', 'sign']);
        },
      );
    });

    it('leaves consents a failed create left behind for the next start, and does not post them with the email code', async () => {
      await withController(async ({ controller, handlers }) => {
        await controller.submitTerms(KALSHI_TERMS);
        handlers.getStep
          .mockResolvedValueOnce({
            step: { id: 'terms' },
            status: 'none',
            sessionId: null,
            reasons: [],
          })
          .mockResolvedValue(KALSHI_SESSION_STEP);
        handlers.submitSessionDisclaimers.mockRejectedValueOnce(
          new Error('offline'),
        );
        await expect(
          controller.startSession({
            vendor: 'kalshi',
            aal2Token: AAL2_TOKEN,
          }),
        ).rejects.toThrow('offline');

        await controller.sendEmailOtp({
          vendor: 'kalshi',
          email: KALSHI_EMAIL,
        });

        expect(handlers.submitSessionDisclaimers).toHaveBeenCalledTimes(1);
        expect(handlers.sendEmailOtp).toHaveBeenCalledTimes(1);
        expect(controller.state.vendors.kalshi?.pendingConsents).not.toBeNull();
      });
    });

    it('does not post the waiting consents with the email or phone codes', async () => {
      await withController(async ({ controller, handlers }) => {
        await controller.submitTerms(KALSHI_TERMS);
        handlers.getStep.mockResolvedValue({
          step: { id: 'kalshi_phone_link' },
          status: 'none',
          sessionId: 'sid-1',
          reasons: [],
        });

        await controller.verifyEmailOtp({ vendor: 'kalshi', code: '123456' });
        await controller.sendPhoneOtp({
          vendor: 'kalshi',
          phoneNumber: '+15555550123',
        });
        await controller.verifyPhoneOtp({ vendor: 'kalshi', code: '654321' });

        expect(handlers.submitSessionDisclaimers).not.toHaveBeenCalled();
        expect(controller.state.vendors.kalshi?.pendingConsents).not.toBeNull();
      });
    });

    it.each([400, 422])(
      'forgets the consents and the terms and asks for the terms again when kyc-api rejects them with %i',
      async (status) => {
        await withController(async ({ controller, handlers }) => {
          await controller.submitTerms(KALSHI_TERMS);
          const rejection = new KycApiError(status, 'stale catalog');
          handlers.submitSessionDisclaimers.mockRejectedValueOnce(rejection);
          handlers.getStep
            .mockResolvedValueOnce({
              step: { id: 'kalshi_email_link' },
              status: 'none',
              sessionId: null,
              reasons: [],
            })
            .mockResolvedValue({
              step: { id: 'terms' },
              status: 'none',
              sessionId: 'sid-1',
              reasons: [],
            });

          await expect(
            controller.startSession({
              vendor: 'kalshi',
              aal2Token: AAL2_TOKEN,
            }),
          ).rejects.toBe(rejection);

          expect(controller.state.vendors.kalshi).toStrictEqual({
            ...VENDOR_DEFAULTS,
            step: { id: 'terms' },
            status: 'none',
          });
        });
      },
    );

    it('still reports the rejection when the step read after it fails', async () => {
      await withController(async ({ controller, handlers }) => {
        await controller.submitTerms(KALSHI_TERMS);
        const rejection = new KycApiError(400, 'stale catalog');
        handlers.submitSessionDisclaimers.mockRejectedValueOnce(rejection);
        handlers.getStep
          .mockResolvedValueOnce({
            step: { id: 'kalshi_email_link' },
            status: 'none',
            sessionId: null,
            reasons: [],
          })
          .mockRejectedValue(new Error('offline'));

        await expect(
          controller.startSession({
            vendor: 'kalshi',
            aal2Token: AAL2_TOKEN,
          }),
        ).rejects.toBe(rejection);

        expect(controller.state.vendors.kalshi?.pendingConsents).toBeNull();
      });
    });

    it('keeps the consents for a rejection that is not about what they say', async () => {
      await withController(async ({ controller, handlers }) => {
        await controller.submitTerms(KALSHI_TERMS);
        handlers.submitSessionDisclaimers.mockRejectedValueOnce(
          new KycApiError(503, 'relay down'),
        );

        await expect(
          controller.startSession({
            vendor: 'kalshi',
            aal2Token: AAL2_TOKEN,
          }),
        ).rejects.toThrow('relay down');

        expect(controller.state.vendors.kalshi?.pendingConsents).not.toBeNull();
        expect(
          controller.state.vendors.kalshi?.acceptedDisclaimerIds,
        ).toStrictEqual(['tos-v1']);
      });
    });
  });

  describe('session disclaimers', () => {
    const SESSION_DISCLAIMERS = {
      idOS: [
        {
          key: 'idos-tos',
          version: '1',
          title: 'idOS ToS',
          url: 'https://idos.example/tos',
          consented: false,
        },
      ],
      kycProvider: [],
      credentialReusabilityConsentGiven: false,
    };
    const SUMSUB_STEP: KycStepInfo = {
      step: { id: 'sumsub' },
      status: 'none',
      sessionId: 'sid-1',
      reasons: [],
    };

    it('fetches the documents for the session from the step, without saving them or the session', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue(SUMSUB_STEP);
        handlers.fetchSessionDisclaimersBySessionId.mockResolvedValue(
          SESSION_DISCLAIMERS,
        );

        const result = await controller.fetchSessionDisclaimers({
          vendor: 'kalshi',
        });

        expect(result).toStrictEqual(SESSION_DISCLAIMERS);
        expect(
          handlers.fetchSessionDisclaimersBySessionId,
        ).toHaveBeenCalledWith({ sessionId: 'sid-1' });
        expect(controller.state.vendors.kalshi).toStrictEqual({
          ...VENDOR_DEFAULTS,
          step: { id: 'sumsub' },
          status: 'none',
        });
      });
    });

    it('throws when there is no session to fetch documents for', async () => {
      await withController(async ({ controller, handlers }) => {
        await expect(
          controller.fetchSessionDisclaimers({ vendor: 'kalshi' }),
        ).rejects.toThrow('no kalshi session to continue');
        expect(
          handlers.fetchSessionDisclaimersBySessionId,
        ).not.toHaveBeenCalled();
      });
    });

    it('records the consents with kyc-api, then reads the step', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue({
          step: { id: 'decision' },
          status: 'none',
          sessionId: 'sid-1',
          reasons: [],
        });

        const step = await controller.recordSessionDisclaimers({
          vendor: 'kalshi',
          idOS: [{ key: 'idos-tos', version: '1' }],
          kycProvider: [{ key: 'sumsub-tos', version: '1' }],
          credentialReusabilityConsentGiven: true,
        });

        expect(step).toStrictEqual({ id: 'decision' });
        expect(handlers.submitSessionDisclaimers).toHaveBeenCalledWith({
          sessionId: 'sid-1',
          idOS: [{ key: 'idos-tos', version: '1' }],
          kycProvider: [{ key: 'sumsub-tos', version: '1' }],
          credentialReusabilityConsentGiven: true,
        });
        expect(controller.state.vendors.kalshi?.step).toStrictEqual({
          id: 'decision',
        });
      });
    });

    it('passes on a refusal to share credentials', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue(SUMSUB_STEP);

        await controller.recordSessionDisclaimers({
          vendor: 'kalshi',
          idOS: [],
          kycProvider: [],
          credentialReusabilityConsentGiven: false,
        });

        expect(handlers.submitSessionDisclaimers).toHaveBeenCalledWith(
          expect.objectContaining({ credentialReusabilityConsentGiven: false }),
        );
      });
    });

    it('does not read the step again when kyc-api rejects the consents', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue(SUMSUB_STEP);
        handlers.submitSessionDisclaimers.mockRejectedValue(
          new Error('conflict'),
        );

        await expect(
          controller.recordSessionDisclaimers({
            vendor: 'kalshi',
            idOS: [],
            kycProvider: [],
            credentialReusabilityConsentGiven: false,
          }),
        ).rejects.toThrow('conflict');

        // Only the read that found the session.
        expect(handlers.getStep).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('launchProviderFlow', () => {
    const saved = {
      state: {
        vendors: {
          kalshi: {
            ...VENDOR_DEFAULTS,
            step: { id: 'sumsub' },
            status: 'none',
          },
        },
      },
    } satisfies WithControllerOptions['options'];
    const SUMSUB_STEP: KycStepInfo = {
      step: { id: 'sumsub' },
      status: 'none',
      sessionId: 'sid-1',
      reasons: [],
    };

    type Launcher = NonNullable<
      VendorOnboardingControllerOptions['sumsubLauncher']
    >;
    const getLauncher = (
      launch: Mock = vi.fn().mockResolvedValue({ status: 'Pending' }),
      isAvailable = true,
    ): Launcher & { launch: Mock } => ({
      isAvailable: () => isAvailable,
      launch,
    });

    it('does not post consents when SumSub opens', async () => {
      const launcher = getLauncher();
      await withController(
        {
          options: {
            state: {
              vendors: {
                kalshi: {
                  ...saved.state.vendors.kalshi,
                  pendingConsents: {
                    idOS: [{ key: 'idos-tos', version: '1' }],
                    kycProvider: [{ key: 'sumsub-tos', version: '2' }],
                    kycConsumer: [],
                    credentialReusabilityConsentGiven: false,
                  },
                },
              },
            },
            sumsubLauncher: launcher,
          },
        },
        async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue(SUMSUB_STEP);
          handlers.createJourney.mockResolvedValue({
            applicantAccessToken: 'token-1',
          });

          await controller.launchProviderFlow({ vendor: 'kalshi' });

          expect(handlers.submitSessionDisclaimers).not.toHaveBeenCalled();
          expect(handlers.createJourney).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('launches SumSub for the session, then tells kyc-api it was submitted', async () => {
      const launcher = getLauncher();
      await withController(
        { options: { ...saved, sumsubLauncher: launcher } },
        async ({ controller, handlers }) => {
          handlers.createJourney.mockResolvedValue({
            applicantAccessToken: 'token-1',
          });
          handlers.getStep.mockResolvedValue({
            step: { id: 'decision' },
            status: 'none',
            sessionId: 'sid-1',
            reasons: [],
          });

          const outcome = await controller.launchProviderFlow({
            vendor: 'kalshi',
            locale: 'fr',
          });

          expect(outcome).toBe('submitted');
          expect(handlers.createJourney).toHaveBeenCalledWith('sid-1');
          expect(launcher.launch).toHaveBeenCalledWith(
            expect.objectContaining({
              applicantAccessToken: 'token-1',
              locale: 'fr',
              debug: false,
            }),
          );
          // Nothing records a submission: kyc-api reads where the user is
          // from the relay, so the phone only asks. One read finds the
          // session, one reads the step once the flow is done.
          expect(handlers.getStep).toHaveBeenCalledTimes(2);
          expect(controller.state.vendors.kalshi?.step).toStrictEqual({
            id: 'decision',
          });
        },
      );
    });

    it('counts a completion the SDK only reports through its callback', async () => {
      const launcher = getLauncher(
        vi
          .fn()
          .mockImplementation(
            async ({ onStatusChange }: KycSumSubLaunchParams) => {
              onStatusChange?.('Incomplete', 'Pending');
              return {};
            },
          ),
      );
      await withController(
        { options: { ...saved, sumsubLauncher: launcher } },
        async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue(SUMSUB_STEP);

          expect(
            await controller.launchProviderFlow({ vendor: 'kalshi' }),
          ).toBe('submitted');
        },
      );
    });

    it.each(['TemporarilyDeclined', 'FinallyRejected', 'Approved'])(
      'reports abandoned when the SDK only opens on the %s decision',
      async (status) => {
        const launcher = getLauncher(
          vi
            .fn()
            .mockImplementation(
              async ({ onStatusChange }: KycSumSubLaunchParams) => {
                onStatusChange?.('Ready', status);
                return { status };
              },
            ),
        );
        await withController(
          { options: { ...saved, sumsubLauncher: launcher } },
          async ({ controller, handlers }) => {
            handlers.getStep.mockResolvedValue(SUMSUB_STEP);

            expect(
              await controller.launchProviderFlow({ vendor: 'kalshi' }),
            ).toBe('abandoned');
            // Only the read that found the session.
            expect(handlers.getStep).toHaveBeenCalledTimes(1);
          },
        );
      },
    );

    it('counts a decision that follows a submission', async () => {
      const launcher = getLauncher(
        vi
          .fn()
          .mockImplementation(
            async ({ onStatusChange }: KycSumSubLaunchParams) => {
              onStatusChange?.('Incomplete', 'Pending');
              onStatusChange?.('Pending', 'TemporarilyDeclined');
              return { status: 'TemporarilyDeclined' };
            },
          ),
      );
      await withController(
        { options: { ...saved, sumsubLauncher: launcher } },
        async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue(SUMSUB_STEP);

          expect(
            await controller.launchProviderFlow({ vendor: 'kalshi' }),
          ).toBe('submitted');
        },
      );
    });

    it('reports abandoned when a Pending partway through a level is followed by Initial', async () => {
      const launcher = getLauncher(
        vi
          .fn()
          .mockImplementation(
            async ({ onStatusChange }: KycSumSubLaunchParams) => {
              onStatusChange?.('Incomplete', 'Pending');
              onStatusChange?.('Pending', 'Initial');
              return {};
            },
          ),
      );
      await withController(
        { options: { ...saved, sumsubLauncher: launcher } },
        async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue(SUMSUB_STEP);

          expect(
            await controller.launchProviderFlow({ vendor: 'kalshi' }),
          ).toBe('abandoned');
          // Only the read that found the session.
          expect(handlers.getStep).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('gets a fresh access token when SumSub asks for one', async () => {
      const launcher = getLauncher(
        vi
          .fn()
          .mockImplementation(
            async ({ onTokenExpiration }: KycSumSubLaunchParams) => {
              expect(await onTokenExpiration()).toBe('token-2');
              return { status: 'Pending' };
            },
          ),
      );
      await withController(
        { options: { ...saved, sumsubLauncher: launcher } },
        async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue(SUMSUB_STEP);
          handlers.createJourney
            .mockResolvedValueOnce({ applicantAccessToken: 'token-1' })
            .mockResolvedValueOnce({ applicantAccessToken: 'token-2' });

          await controller.launchProviderFlow({ vendor: 'kalshi' });

          expect(handlers.createJourney).toHaveBeenCalledTimes(2);
        },
      );
    });

    it.each(['Incomplete', 'Initial', 'Ready'])(
      'reports abandoned, and tells kyc-api nothing, when the user leaves at %s',
      async (status) => {
        const launcher = getLauncher(vi.fn().mockResolvedValue({ status }));
        await withController(
          { options: { ...saved, sumsubLauncher: launcher } },
          async ({ controller, handlers }) => {
            handlers.getStep.mockResolvedValue(SUMSUB_STEP);

            expect(
              await controller.launchProviderFlow({ vendor: 'kalshi' }),
            ).toBe('abandoned');
            // Only the read that found the session.
            expect(handlers.getStep).toHaveBeenCalledTimes(1);
          },
        );
      },
    );

    it('reports failed when SumSub says it could not run', async () => {
      const launcher = getLauncher(
        vi.fn().mockResolvedValue({ status: 'Failed' }),
      );
      await withController(
        { options: { ...saved, sumsubLauncher: launcher } },
        async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue(SUMSUB_STEP);

          expect(
            await controller.launchProviderFlow({ vendor: 'kalshi' }),
          ).toBe('failed');
          // Only the read that found the session.
          expect(handlers.getStep).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('reports failed when the SDK is not available', async () => {
      const launcher = getLauncher(undefined, false);
      await withController(
        { options: { ...saved, sumsubLauncher: launcher } },
        async ({ controller, handlers }) => {
          expect(
            await controller.launchProviderFlow({ vendor: 'kalshi' }),
          ).toBe('failed');
          expect(launcher.launch).not.toHaveBeenCalled();
          expect(handlers.createJourney).not.toHaveBeenCalled();
        },
      );
    });

    it('reports failed when no launcher was given', async () => {
      await withController(
        { options: saved },
        async ({ controller, handlers }) => {
          expect(
            await controller.launchProviderFlow({ vendor: 'kalshi' }),
          ).toBe('failed');
          expect(handlers.createJourney).not.toHaveBeenCalled();
        },
      );
    });

    it('reports failed when the access token cannot be fetched', async () => {
      const launcher = getLauncher();
      await withController(
        { options: { ...saved, sumsubLauncher: launcher } },
        async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue(SUMSUB_STEP);
          handlers.createJourney.mockRejectedValue(new Error('down'));

          expect(
            await controller.launchProviderFlow({ vendor: 'kalshi' }),
          ).toBe('failed');
          expect(launcher.launch).not.toHaveBeenCalled();
        },
      );
    });

    it('reports failed when there is no session to verify', async () => {
      const launcher = getLauncher();
      await withController(
        { options: { sumsubLauncher: launcher } },
        async ({ controller }) => {
          expect(
            await controller.launchProviderFlow({ vendor: 'kalshi' }),
          ).toBe('failed');
          expect(launcher.launch).not.toHaveBeenCalled();
        },
      );
    });

    it('reports failed when kyc-api cannot be asked where the user is', async () => {
      const launcher = getLauncher();
      await withController(
        { options: { ...saved, sumsubLauncher: launcher } },
        async ({ controller, handlers }) => {
          handlers.getStep
            .mockResolvedValueOnce(SUMSUB_STEP)
            .mockRejectedValue(new Error('down'));

          expect(
            await controller.launchProviderFlow({ vendor: 'kalshi' }),
          ).toBe('failed');
          expect(handlers.getStep).toHaveBeenCalledTimes(2);
        },
      );
    });
  });

  describe('vendor MFA for an existing Kalshi account', () => {
    it('signs users/link/challenge with an empty body, sends it, and returns the step with where the code went', async () => {
      const signer = vi.fn(getSigner());
      await withController(
        { options: { kalshiRequestSigner: signer } },
        async ({ controller, handlers }) => {
          handlers.getStep
            .mockResolvedValueOnce(KALSHI_MFA_STEP)
            .mockResolvedValueOnce(KALSHI_MFA_SENT_STEP);

          const step = await controller.sendVendorMfaOtp({ vendor: 'kalshi' });

          expect(signer).toHaveBeenCalledTimes(1);
          expect(signer.mock.calls[0]).toMatchInlineSnapshot(`
            [
              {
                "requests": [
                  {
                    "operation": "users/link/challenge",
                  },
                ],
              },
            ]
          `);
          expect(handlers.sendVendorMfaOtp).toHaveBeenCalledWith({
            sessionId: 'sid-1',
            signedRequest: SIGNED_CHALLENGE,
          });
          expect(SIGNED_CHALLENGE).toMatchInlineSnapshot(`
            {
              "body": "",
              "headers": {
                "Signature": "signed:users/link/challenge",
              },
              "path": "/trade-api/v2/isv/users/link/challenge",
            }
          `);
          expect(step).toMatchInlineSnapshot(`
            {
              "id": "kalshi_mfa_challenge",
              "metadata": {
                "hint": "0126",
                "method": "sms",
              },
            }
          `);
          expect(controller.state.vendors.kalshi?.step).toStrictEqual(step);
          // One read for the session id, one for the step once the code went.
          expect(handlers.getStep).toHaveBeenCalledTimes(2);
          expect(
            handlers.sendVendorMfaOtp.mock.invocationCallOrder[0],
          ).toBeLessThan(handlers.getStep.mock.invocationCallOrder[1]);
        },
      );
    });

    it('resends with a newly signed challenge on every call', async () => {
      const signer = vi.fn(getSigner());
      await withController(
        { options: { kalshiRequestSigner: signer } },
        async ({ controller, handlers }) => {
          handlers.getStep
            .mockResolvedValueOnce(KALSHI_MFA_STEP)
            .mockResolvedValueOnce(KALSHI_MFA_SENT_STEP)
            .mockResolvedValueOnce(KALSHI_MFA_SENT_STEP)
            .mockResolvedValueOnce({
              ...KALSHI_SESSION_STEP,
              step: {
                id: 'kalshi_mfa_challenge',
                metadata: { method: 'email', hint: 'a***@b.co' },
              },
            });

          await controller.sendVendorMfaOtp({ vendor: 'kalshi' });
          const resent = await controller.sendVendorMfaOtp({
            vendor: 'kalshi',
          });

          expect(signer).toHaveBeenCalledTimes(2);
          expect(handlers.sendVendorMfaOtp).toHaveBeenCalledTimes(2);
          expect(resent).toMatchInlineSnapshot(`
            {
              "id": "kalshi_mfa_challenge",
              "metadata": {
                "hint": "a***@b.co",
                "method": "email",
              },
            }
          `);
          expect(controller.state.vendors.kalshi?.step).toStrictEqual(resent);
        },
      );
    });

    it('returns the step without metadata when kyc-api does not say where the code went', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue(KALSHI_MFA_STEP);

        expect(
          await controller.sendVendorMfaOtp({ vendor: 'kalshi' }),
        ).toStrictEqual({ id: 'kalshi_mfa_challenge' });
      });
    });

    it('resolves with the last known challenge and reports the failure when the step read after the send fails', async () => {
      const captureException = vi.fn();
      const readError = new KycApiError(502, 'idos_relay_unavailable', 'down');
      await withController(
        { options: {}, captureException },
        async ({ controller, handlers }) => {
          handlers.getStep
            .mockResolvedValueOnce(KALSHI_MFA_SENT_STEP)
            .mockRejectedValueOnce(readError);

          const step = await controller.sendVendorMfaOtp({ vendor: 'kalshi' });

          expect(handlers.sendVendorMfaOtp).toHaveBeenCalledTimes(1);
          expect(step).toMatchInlineSnapshot(`
            {
              "id": "kalshi_mfa_challenge",
              "metadata": {
                "hint": "0126",
                "method": "sms",
              },
            }
          `);
          expect(controller.state.vendors.kalshi?.step).toStrictEqual(step);
          expect(captureException).toHaveBeenCalledTimes(1);
          expect(captureException.mock.calls[0][0]).toMatchObject({
            message: expect.stringContaining('the vendor MFA code was sent'),
            cause: readError,
          });
        },
      );
    });

    it('resolves with the bare challenge step when the read after the send fails and no challenge is known', async () => {
      const captureException = vi.fn();
      await withController(
        { options: {}, captureException },
        async ({ controller, handlers }) => {
          handlers.getStep
            .mockResolvedValueOnce(KALSHI_SESSION_STEP)
            .mockRejectedValueOnce(new Error('down'));

          const step = await controller.sendVendorMfaOtp({ vendor: 'kalshi' });

          expect(step).toStrictEqual({ id: 'kalshi_mfa_challenge' });
          expect(controller.state.vendors.kalshi?.step).toStrictEqual({
            id: 'kalshi_email_link',
          });
          expect(captureException).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('lets a later refresh bring the challenge after a failed read', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep
          .mockResolvedValueOnce(KALSHI_MFA_STEP)
          .mockRejectedValueOnce(new Error('down'))
          .mockResolvedValueOnce(KALSHI_MFA_SENT_STEP);

        await controller.sendVendorMfaOtp({ vendor: 'kalshi' });
        const refreshed = await controller.refreshStep({ vendor: 'kalshi' });

        expect(refreshed).toStrictEqual(KALSHI_MFA_SENT_STEP.step);
        expect(controller.state.vendors.kalshi?.step).toStrictEqual(
          KALSHI_MFA_SENT_STEP.step,
        );
      });
    });

    it('still resolves when the failed read has no error reporter, or the reporter throws', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep
          .mockResolvedValueOnce(KALSHI_MFA_STEP)
          .mockRejectedValueOnce(new Error('down'));

        expect(
          await controller.sendVendorMfaOtp({ vendor: 'kalshi' }),
        ).toStrictEqual({ id: 'kalshi_mfa_challenge' });
      });

      const captureException = vi.fn().mockImplementation(() => {
        throw new Error('reporter down');
      });
      await withController(
        { options: {}, captureException },
        async ({ controller, handlers }) => {
          handlers.getStep
            .mockResolvedValueOnce(KALSHI_MFA_STEP)
            .mockRejectedValueOnce(new Error('down'));

          expect(
            await controller.sendVendorMfaOtp({ vendor: 'kalshi' }),
          ).toStrictEqual({ id: 'kalshi_mfa_challenge' });
          expect(captureException).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('does not resolve when the session id cannot be read before the send', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockRejectedValue(new Error('down'));

        await expect(
          controller.sendVendorMfaOtp({ vendor: 'kalshi' }),
        ).rejects.toThrow('down');
        expect(handlers.sendVendorMfaOtp).not.toHaveBeenCalled();
      });
    });

    it('refuses a signer answer for the wrong route and sends nothing', async () => {
      const signer: KalshiRequestSigner = vi
        .fn()
        .mockResolvedValue([signedRequest('users/link', '')]);
      await withController(
        { options: { kalshiRequestSigner: signer } },
        async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue(KALSHI_MFA_STEP);

          await expect(
            controller.sendVendorMfaOtp({ vendor: 'kalshi' }),
          ).rejects.toThrow('did not return the requested calls');
          expect(handlers.sendVendorMfaOtp).not.toHaveBeenCalled();
        },
      );
    });

    it('signs users/link/verify with the code, verifies it, and saves the next step without the metadata', async () => {
      const signer = vi.fn(getSigner());
      await withController(
        { options: { kalshiRequestSigner: signer } },
        async ({ controller, handlers }) => {
          handlers.getStep
            .mockResolvedValueOnce(KALSHI_MFA_SENT_STEP)
            .mockResolvedValueOnce(KALSHI_MFA_SENT_STEP)
            .mockResolvedValueOnce({
              step: { id: 'sumsub' },
              status: 'none',
              sessionId: 'sid-1',
              reasons: [],
            });
          await controller.refreshStep({ vendor: 'kalshi' });

          const step = await controller.verifyVendorMfaOtp({
            vendor: 'kalshi',
            code: '123456',
          });

          expect(signer).toHaveBeenCalledWith({
            requests: [{ operation: 'users/link/verify', code: '123456' }],
          });
          expect(handlers.verifyVendorMfaOtp).toHaveBeenCalledWith({
            sessionId: 'sid-1',
            signedRequest: SIGNED_VERIFY,
          });
          expect(step).toStrictEqual({ id: 'sumsub' });
          expect(controller.state.vendors.kalshi?.step).toStrictEqual({
            id: 'sumsub',
          });
        },
      );
    });

    it('keeps the step and its metadata when the code is wrong', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue(KALSHI_MFA_SENT_STEP);
        handlers.verifyVendorMfaOtp.mockRejectedValue(
          new KycApiError(400, 'otp_incorrect', 'otp_incorrect'),
        );

        await expect(
          controller.verifyVendorMfaOtp({ vendor: 'kalshi', code: '000000' }),
        ).rejects.toMatchObject({ code: 'otp_incorrect' });
        expect(controller.state.vendors.kalshi?.step).toStrictEqual(
          KALSHI_MFA_SENT_STEP.step,
        );
      });
    });

    it.each([
      ['verifyEmailOtp', { code: '123456' }],
      ['sendVendorMfaOtp', {}],
      ['verifyVendorMfaOtp', { code: '123456' }],
    ] as const)(
      '%s surfaces vendor_account_unfinished without moving the step',
      async (method, args) => {
        await withController(async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue(KALSHI_MFA_STEP);
          handlers[method].mockRejectedValue(
            new KycApiError(
              409,
              'vendor_account_unfinished',
              'vendor_account_unfinished',
            ),
          );

          const error = await controller[method]({
            vendor: 'kalshi',
            ...args,
          } as never).catch((caught: unknown) => caught);

          expect(error).toBeInstanceOf(KycApiError);
          expect(error).toMatchObject({
            httpStatus: 409,
            code: 'vendor_account_unfinished',
          });
          expect(getKycKalshiErrorCode(error)).toBe(
            'vendor_account_unfinished',
          );
          expect(handlers.getStep).toHaveBeenCalledTimes(1);
          expect(controller.state.vendors.kalshi?.step).toStrictEqual({
            id: 'kalshi_mfa_challenge',
          });
        });
      },
    );

    it('lets a rate-limited send fail with its wait and keeps the step metadata', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue(KALSHI_MFA_SENT_STEP);
        handlers.sendVendorMfaOtp.mockRejectedValue(
          new KycApiError(
            429,
            'vendor_rate_limited',
            'vendor_rate_limited',
            30,
          ),
        );

        await expect(
          controller.sendVendorMfaOtp({ vendor: 'kalshi' }),
        ).rejects.toMatchObject({
          code: 'vendor_rate_limited',
          retryAfterSeconds: 30,
        });
        expect(controller.state.vendors.kalshi?.step).toStrictEqual(
          KALSHI_MFA_SENT_STEP.step,
        );
      });
    });

    it.each([
      ['sendVendorMfaOtp', {}],
      ['verifyVendorMfaOtp', { code: '123456' }],
    ] as const)(
      '%s refuses a vendor without the step and signs nothing',
      async (method, args) => {
        const signer = vi.fn(getSigner());
        await withController(
          { options: { kalshiRequestSigner: signer } },
          async ({ controller, handlers }) => {
            await expect(
              controller[method]({ vendor: 'iron', ...args } as never),
            ).rejects.toThrow('iron has no vendor MFA step');
            expect(signer).not.toHaveBeenCalled();
            expect(handlers.getStep).not.toHaveBeenCalled();
            expect(handlers[method]).not.toHaveBeenCalled();
          },
        );
      },
    );

    it('saves the step as each read answers, with or without metadata', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep
          .mockResolvedValueOnce(KALSHI_MFA_SENT_STEP)
          .mockResolvedValueOnce(KALSHI_MFA_STEP);

        await controller.refreshStep({ vendor: 'kalshi' });
        expect(controller.state.vendors.kalshi?.step).toStrictEqual(
          KALSHI_MFA_SENT_STEP.step,
        );

        await controller.refreshStep({ vendor: 'kalshi' });
        expect(controller.state.vendors.kalshi?.step).toStrictEqual({
          id: 'kalshi_mfa_challenge',
        });
      });
    });

    it('is exposed on the messenger', async () => {
      await withController(async ({ rootMessenger, handlers }) => {
        handlers.getStep.mockResolvedValue(KALSHI_MFA_SENT_STEP);

        expect(
          await rootMessenger.call(
            'VendorOnboardingController:sendVendorMfaOtp',
            { vendor: 'kalshi' },
          ),
        ).toStrictEqual(KALSHI_MFA_SENT_STEP.step);
        expect(
          await rootMessenger.call(
            'VendorOnboardingController:verifyVendorMfaOtp',
            { vendor: 'kalshi', code: '123456' },
          ),
        ).toStrictEqual(KALSHI_MFA_SENT_STEP.step);
      });
    });
  });

  describe('metadata', () => {
    const state = {
      vendors: {
        kalshi: {
          ...VENDOR_DEFAULTS,
          step: { id: 'kalshi_mfa_challenge', metadata: VENDOR_MFA },
          status: 'none',
        },
        iron: { ...VENDOR_DEFAULTS, step: null, status: null },
      },
    } satisfies VendorOnboardingControllerOptions['state'];

    it('keeps step metadata out of persisted state, logs and debug snapshots', async () => {
      await withController({ options: { state } }, ({ controller }) => {
        const metadataProperties = [
          'includeInDebugSnapshot',
          'includeInStateLogs',
          'persist',
          'usedInUi',
        ] as const;

        expect(
          Object.fromEntries(
            metadataProperties.map((metadataProperty) => [
              metadataProperty,
              deriveStateFromMetadata(
                controller.state,
                controller.metadata,
                metadataProperty,
              ),
            ]),
          ),
        ).toMatchInlineSnapshot(`
          {
            "includeInDebugSnapshot": {
              "vendors": {
                "iron": {
                  "acceptedDisclaimerIds": undefined,
                  "country": undefined,
                  "mfaCompleted": false,
                  "pendingConsents": null,
                  "reasons": [],
                  "status": null,
                  "step": null,
                },
                "kalshi": {
                  "acceptedDisclaimerIds": undefined,
                  "country": undefined,
                  "mfaCompleted": false,
                  "pendingConsents": null,
                  "reasons": [],
                  "status": "none",
                  "step": {
                    "id": "kalshi_mfa_challenge",
                  },
                },
              },
            },
            "includeInStateLogs": {
              "vendors": {
                "iron": {
                  "acceptedDisclaimerIds": undefined,
                  "country": undefined,
                  "mfaCompleted": false,
                  "pendingConsents": null,
                  "reasons": [],
                  "status": null,
                  "step": null,
                },
                "kalshi": {
                  "acceptedDisclaimerIds": undefined,
                  "country": undefined,
                  "mfaCompleted": false,
                  "pendingConsents": null,
                  "reasons": [],
                  "status": "none",
                  "step": {
                    "id": "kalshi_mfa_challenge",
                  },
                },
              },
            },
            "persist": {
              "vendors": {
                "iron": {
                  "acceptedDisclaimerIds": undefined,
                  "country": undefined,
                  "mfaCompleted": false,
                  "pendingConsents": null,
                  "reasons": [],
                  "status": null,
                  "step": null,
                },
                "kalshi": {
                  "acceptedDisclaimerIds": undefined,
                  "country": undefined,
                  "mfaCompleted": false,
                  "pendingConsents": null,
                  "reasons": [],
                  "status": "none",
                  "step": {
                    "id": "kalshi_mfa_challenge",
                  },
                },
              },
            },
            "usedInUi": {
              "vendors": {
                "iron": {
                  "acceptedDisclaimerIds": undefined,
                  "country": undefined,
                  "mfaCompleted": false,
                  "pendingConsents": null,
                  "reasons": [],
                  "status": null,
                  "step": null,
                },
                "kalshi": {
                  "acceptedDisclaimerIds": undefined,
                  "country": undefined,
                  "mfaCompleted": false,
                  "pendingConsents": null,
                  "reasons": [],
                  "status": "none",
                  "step": {
                    "id": "kalshi_mfa_challenge",
                    "metadata": {
                      "hint": "0126",
                      "method": "sms",
                    },
                  },
                },
              },
            },
          }
        `);
      });
    });
  });

  describe('the step an action reads once it has run', () => {
    it('reads and saves the step after submitting Iron terms', async () => {
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue({
          step: { id: 'mfa' },
          status: 'none',
          sessionId: null,
          reasons: [],
        });

        const step = await controller.submitTerms({
          vendor: 'iron',
          disclaimerIds: ['a'],
        });

        expect(handlers.acceptVendorTerms).toHaveBeenCalledTimes(1);
        expect(
          handlers.acceptVendorTerms.mock.invocationCallOrder[0],
        ).toBeLessThan(handlers.getStep.mock.invocationCallOrder[0]);
        expect(step).toStrictEqual({ id: 'mfa' });
        expect(controller.state.vendors.iron?.step).toStrictEqual({
          id: 'mfa',
        });
      });
    });
    it.each([
      ['sendPhoneOtp', { phoneNumber: '+18888888888' }],
      ['verifyPhoneOtp', { code: '888888' }],
      ['verifyEmailOtp', { code: '123456' }],
      ['sendEmailOtp', { email: 'a@b.co' }],
      ['verifyVendorMfaOtp', { code: '123456' }],
    ] as const)(
      '%s reads the step once the code step has run',
      async (method, args) => {
        await withController(async ({ controller, handlers }) => {
          handlers[method].mockResolvedValue(SESSION_STATUS);
          handlers.getStep.mockResolvedValue({
            step: { id: 'kalshi_phone_link' },
            status: 'none',
            sessionId: 'sid-1',
            reasons: [],
          });

          const step = await controller[method]({
            vendor: 'kalshi',
            ...args,
          } as never);

          expect(step).toStrictEqual({ id: 'kalshi_phone_link' });
          // One read finds the session, one reads the step once the call ran.
          expect(handlers.getStep).toHaveBeenCalledTimes(2);
          expect(handlers[method].mock.invocationCallOrder[0]).toBeLessThan(
            handlers.getStep.mock.invocationCallOrder[1],
          );
          expect(controller.state.vendors.kalshi?.step).toStrictEqual({
            id: 'kalshi_phone_link',
          });
        });
      },
    );
  });

  describe('reset', () => {
    const state = {
      vendors: {
        iron: {
          ...VENDOR_DEFAULTS,
          step: { id: 'decision' },
          status: 'none',
        },
        kalshi: {
          ...VENDOR_DEFAULTS,
          step: { id: 'decision' },
          status: 'none',
        },
      },
    } satisfies VendorOnboardingControllerOptions['state'];

    it('forgets one vendor and keeps the other', async () => {
      await withController({ options: { state } }, ({ controller }) => {
        controller.reset({ vendor: 'kalshi' });

        expect(controller.state.vendors).toStrictEqual({
          iron: state.vendors.iron,
        });
      });
    });

    it('forgets every vendor when none is named', async () => {
      await withController({ options: { state } }, ({ controller }) => {
        controller.reset();

        expect(controller.state.vendors).toStrictEqual({});
      });
    });

    it.each([
      ['the vendor', { vendor: 'kalshi' as const }],
      ['every vendor', undefined],
    ])(
      'drops a step read in flight when forgetting %s',
      async (_label, params) => {
        await withController(
          { options: { state } },
          async ({ controller, handlers }) => {
            let answer: (info: KycStepInfo) => void = () => undefined;
            handlers.getStep
              .mockReturnValueOnce(
                new Promise<KycStepInfo>((resolve) => {
                  answer = resolve;
                }),
              )
              .mockResolvedValueOnce({
                step: { id: 'mfa' },
                status: 'none',
              });

            const pending = controller.refreshStep({ vendor: 'kalshi' });
            controller.reset(params);
            answer({
              step: { id: 'kalshi_phone_link' },
              status: 'none',
              sessionId: null,
              reasons: [],
            });
            await pending;

            expect(controller.state.vendors.kalshi).toBeUndefined();
            // A refresh after the reset asks again instead of joining.
            expect(
              await controller.refreshStep({ vendor: 'kalshi' }),
            ).toStrictEqual({ id: 'mfa' });
            expect(handlers.getStep).toHaveBeenCalledTimes(2);
          },
        );
      },
    );
  });

  describe('decision polling', () => {
    const waiting = {
      vendors: {
        kalshi: {
          ...VENDOR_DEFAULTS,
          step: { id: 'decision' } as const,
          status: 'pending' as const,
        },
      },
    };

    afterEach(() => {
      vi.useRealTimers();
    });

    it('reads an open decision again, then slows down', async () => {
      vi.useFakeTimers();
      await withController(
        { options: { state: waiting } },
        async ({ handlers }) => {
          handlers.getStep.mockResolvedValue({
            step: { id: 'decision' },
            status: 'pending',
            sessionId: 'sid-1',
            reasons: [],
          });

          expect(handlers.getStep).not.toHaveBeenCalled();

          for (let read = 0; read < 12; read += 1) {
            await vi.advanceTimersByTimeAsync(5_000);
          }
          expect(handlers.getStep).toHaveBeenCalledTimes(12);

          await vi.advanceTimersByTimeAsync(14_000);
          expect(handlers.getStep).toHaveBeenCalledTimes(12);
          await vi.advanceTimersByTimeAsync(1_000);
          expect(handlers.getStep).toHaveBeenCalledTimes(13);

          for (let read = 0; read < 23; read += 1) {
            await vi.advanceTimersByTimeAsync(15_000);
          }
          expect(handlers.getStep).toHaveBeenCalledTimes(36);

          await vi.advanceTimersByTimeAsync(29_000);
          expect(handlers.getStep).toHaveBeenCalledTimes(36);
          await vi.advanceTimersByTimeAsync(1_000);
          expect(handlers.getStep).toHaveBeenCalledTimes(37);
          expect(handlers.getStep).toHaveBeenCalledWith('kalshi', {});
        },
      );
    });

    it.each([
      [
        'approves',
        { step: { id: 'decision' } as const, status: 'approved' as const },
      ],
      [
        'rejects',
        { step: { id: 'decision' } as const, status: 'rejected' as const },
      ],
      [
        'moves on',
        { step: { id: 'sumsub' } as const, status: 'none' as const },
      ],
    ])('stops once kyc-api %s', async (_label, answer) => {
      vi.useFakeTimers();
      await withController(
        { options: { state: waiting } },
        async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue({
            ...answer,
            sessionId: 'sid-1',
          });

          await vi.advanceTimersByTimeAsync(5_000);

          expect(handlers.getStep).toHaveBeenCalledTimes(1);
          expect(controller.state.vendors.kalshi).toMatchObject(answer);

          await vi.advanceTimersByTimeAsync(60_000);
          expect(handlers.getStep).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('keeps the saved step and reads again when a read fails', async () => {
      vi.useFakeTimers();
      await withController(
        { options: { state: waiting } },
        async ({ controller, handlers }) => {
          handlers.getStep.mockRejectedValue(new Error('offline'));

          await vi.advanceTimersByTimeAsync(5_000);
          await vi.advanceTimersByTimeAsync(5_000);

          expect(handlers.getStep).toHaveBeenCalledTimes(2);
          expect(controller.state.vendors.kalshi).toMatchObject({
            step: { id: 'decision' },
            status: 'pending',
          });
        },
      );
    });

    it('stops when the vendor is forgotten', async () => {
      vi.useFakeTimers();
      await withController(
        { options: { state: waiting } },
        async ({ controller, handlers }) => {
          handlers.getStep.mockResolvedValue({
            step: { id: 'decision' },
            status: 'pending',
            sessionId: 'sid-1',
            reasons: [],
          });

          await vi.advanceTimersByTimeAsync(5_000);
          controller.reset({ vendor: 'kalshi' });
          await vi.advanceTimersByTimeAsync(60_000);

          expect(handlers.getStep).toHaveBeenCalledTimes(1);
          expect(controller.state.vendors.kalshi).toBeUndefined();
        },
      );
    });

    it('starts after a refresh lands on an open decision', async () => {
      vi.useFakeTimers();
      await withController(async ({ controller, handlers }) => {
        handlers.getStep.mockResolvedValue({
          step: { id: 'decision' },
          status: 'none',
          sessionId: null,
          reasons: [],
        });

        await controller.refreshStep({ vendor: 'kalshi' });
        expect(handlers.getStep).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(5_000);
        expect(handlers.getStep).toHaveBeenCalledTimes(2);
      });
    });

    it('does not read a decision that is already finished', async () => {
      vi.useFakeTimers();
      await withController(
        {
          options: {
            state: {
              vendors: {
                kalshi: {
                  ...VENDOR_DEFAULTS,
                  step: { id: 'decision' },
                  status: 'approved',
                },
              },
            },
          },
        },
        async ({ handlers }) => {
          await vi.advanceTimersByTimeAsync(60_000);
          expect(handlers.getStep).not.toHaveBeenCalled();
        },
      );
    });
  });

  describe('messenger actions', () => {
    it('exposes the actions on the messenger', async () => {
      await withController(async ({ rootMessenger, handlers }) => {
        handlers.getStep.mockResolvedValue({
          step: { id: 'terms' },
          status: 'none',
          sessionId: null,
          reasons: [],
        });

        const step = await rootMessenger.call(
          'VendorOnboardingController:refreshStep',
          {
            vendor: 'iron',
          },
        );

        expect(step).toStrictEqual({ id: 'terms' });
      });
    });
  });
});

type ServiceHandlers = {
  getStep: Mock;
  acceptVendorTerms: Mock;
  sendEmailOtp: Mock;
  verifyEmailOtp: Mock;
  sendPhoneOtp: Mock;
  verifyPhoneOtp: Mock;
  sendVendorMfaOtp: Mock;
  verifyVendorMfaOtp: Mock;
  createJourney: Mock;
  fetchSessionDisclaimersBySessionId: Mock;
  submitSessionDisclaimers: Mock;
  getGeoCountry: Mock;
  createUkycSession: Mock;
  resetWrappingKeys: Mock;
  setAuthorizations: Mock;
  fetchIdosEnclaveJwks: Mock;
  fetchIdosRelayJwks: Mock;
  performGetStorage: Mock;
  performSetStorage: Mock;
  putIdentitySharingConsent: Mock;
  getPartnerIdentityToken: Mock;
};

type WithControllerOptions = {
  options?: Partial<VendorOnboardingControllerOptions>;
  captureException?: (error: Error) => void;
};

type WithControllerCallback<ReturnValue> = (payload: {
  controller: VendorOnboardingController;
  rootMessenger: RootMessenger;
  handlers: ServiceHandlers;
}) => Promise<ReturnValue> | ReturnValue;

/**
 * Builds a controller on a messenger whose KycService actions are mocks.
 *
 * @param args - Either a callback, or options and a callback.
 * @returns Whatever the callback returns.
 */
function withController<ReturnValue>(
  ...args:
    | [WithControllerCallback<ReturnValue>]
    | [WithControllerOptions, WithControllerCallback<ReturnValue>]
): ReturnValue | Promise<ReturnValue> {
  const [{ options = {}, captureException }, testFunction] =
    args.length === 2 ? args : [{}, args[0]];

  const rootMessenger: RootMessenger = new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
  const messenger: VendorOnboardingControllerMessenger = new Messenger({
    namespace: 'VendorOnboardingController',
    parent: rootMessenger,
    captureException,
  });
  rootMessenger.delegate({
    actions: [
      'KycService:getStep',
      'KycService:acceptVendorTerms',
      'KycService:sendEmailOtp',
      'KycService:verifyEmailOtp',
      'KycService:sendPhoneOtp',
      'KycService:verifyPhoneOtp',
      'KycService:sendVendorMfaOtp',
      'KycService:verifyVendorMfaOtp',
      'KycService:createJourney',
      'KycService:fetchSessionDisclaimersBySessionId',
      'KycService:submitSessionDisclaimers',
      'KycService:getGeoCountry',
      'KycService:createUkycSession',
      'KycService:resetWrappingKeys',
      'KycService:setAuthorizations',
      'KycService:fetchIdosEnclaveJwks',
      'KycService:fetchIdosRelayJwks',
      'UserStorageController:performGetStorage',
      'UserStorageController:performSetStorage',
      'AuthenticatedUserStorageService:putIdentitySharingConsent',
      'AuthenticationController:getPartnerIdentityToken',
    ],
    events: [],
    messenger,
  });

  const handlers: ServiceHandlers = {
    getStep: vi.fn().mockResolvedValue({
      step: { id: 'terms' },
      status: 'none',
      sessionId: null,
      reasons: [],
    }),
    acceptVendorTerms: vi.fn().mockResolvedValue(undefined),
    sendEmailOtp: vi.fn().mockResolvedValue(SESSION_STATUS),
    verifyEmailOtp: vi.fn().mockResolvedValue(SESSION_STATUS),
    sendPhoneOtp: vi.fn().mockResolvedValue(SESSION_STATUS),
    verifyPhoneOtp: vi.fn().mockResolvedValue(SESSION_STATUS),
    sendVendorMfaOtp: vi.fn().mockResolvedValue({
      ...SESSION_STATUS,
      currentStep: 'vendorMfaCollection',
    }),
    verifyVendorMfaOtp: vi.fn().mockResolvedValue(SESSION_STATUS),
    createJourney: vi
      .fn()
      .mockResolvedValue({ status: 'ok', applicantAccessToken: 'aat' }),
    fetchSessionDisclaimersBySessionId: vi.fn().mockResolvedValue({
      idOS: [],
      kycProvider: [],
      credentialReusabilityConsentGiven: false,
    }),
    submitSessionDisclaimers: vi.fn().mockResolvedValue({
      idOS: [],
      kycProvider: [],
      credentialReusabilityConsentGiven: true,
    }),
    getGeoCountry: vi.fn().mockResolvedValue('USA'),
    createUkycSession: vi.fn().mockResolvedValue(UKYC_SESSION),
    resetWrappingKeys: vi.fn().mockResolvedValue(UKYC_SESSION),
    setAuthorizations: vi.fn().mockResolvedValue(SESSION_STATUS),
    fetchIdosEnclaveJwks: vi.fn().mockResolvedValue({ keys: [] }),
    fetchIdosRelayJwks: vi.fn().mockResolvedValue({ keys: [] }),
    performGetStorage: vi.fn().mockResolvedValue(null),
    performSetStorage: vi.fn().mockResolvedValue(undefined),
    putIdentitySharingConsent: vi.fn().mockResolvedValue(undefined),
    getPartnerIdentityToken: vi.fn().mockResolvedValue(PARTNER_TOKEN),
  };
  rootMessenger.registerActionHandler(
    'AuthenticatedUserStorageService:putIdentitySharingConsent',
    handlers.putIdentitySharingConsent,
  );
  rootMessenger.registerActionHandler(
    'AuthenticationController:getPartnerIdentityToken',
    handlers.getPartnerIdentityToken,
  );
  rootMessenger.registerActionHandler('KycService:getStep', handlers.getStep);
  rootMessenger.registerActionHandler(
    'KycService:acceptVendorTerms',
    handlers.acceptVendorTerms,
  );
  rootMessenger.registerActionHandler(
    'KycService:sendEmailOtp',
    handlers.sendEmailOtp,
  );
  rootMessenger.registerActionHandler(
    'KycService:verifyEmailOtp',
    handlers.verifyEmailOtp,
  );
  rootMessenger.registerActionHandler(
    'KycService:sendPhoneOtp',
    handlers.sendPhoneOtp,
  );
  rootMessenger.registerActionHandler(
    'KycService:verifyPhoneOtp',
    handlers.verifyPhoneOtp,
  );
  rootMessenger.registerActionHandler(
    'KycService:sendVendorMfaOtp',
    handlers.sendVendorMfaOtp,
  );
  rootMessenger.registerActionHandler(
    'KycService:verifyVendorMfaOtp',
    handlers.verifyVendorMfaOtp,
  );
  rootMessenger.registerActionHandler(
    'KycService:createJourney',
    handlers.createJourney,
  );
  rootMessenger.registerActionHandler(
    'KycService:fetchSessionDisclaimersBySessionId',
    handlers.fetchSessionDisclaimersBySessionId,
  );
  rootMessenger.registerActionHandler(
    'KycService:submitSessionDisclaimers',
    handlers.submitSessionDisclaimers,
  );
  rootMessenger.registerActionHandler(
    'KycService:getGeoCountry',
    handlers.getGeoCountry,
  );
  rootMessenger.registerActionHandler(
    'KycService:createUkycSession',
    handlers.createUkycSession,
  );
  rootMessenger.registerActionHandler(
    'KycService:resetWrappingKeys',
    handlers.resetWrappingKeys,
  );
  rootMessenger.registerActionHandler(
    'KycService:setAuthorizations',
    handlers.setAuthorizations,
  );
  rootMessenger.registerActionHandler(
    'KycService:fetchIdosEnclaveJwks',
    handlers.fetchIdosEnclaveJwks,
  );
  rootMessenger.registerActionHandler(
    'KycService:fetchIdosRelayJwks',
    handlers.fetchIdosRelayJwks,
  );
  rootMessenger.registerActionHandler(
    'UserStorageController:performGetStorage',
    handlers.performGetStorage,
  );
  rootMessenger.registerActionHandler(
    'UserStorageController:performSetStorage',
    handlers.performSetStorage,
  );
  mockAssertAttestedServerPublicKey.mockReset();
  mockWrapEncryptionKey.mockReset();
  mockWrapEncryptionKey.mockResolvedValue({ data: 'enc', nonce: 'nonce' });

  const controller = new VendorOnboardingController({
    messenger,
    kalshiRequestSigner: getSigner(),
    ...options,
  });
  return testFunction({ controller, rootMessenger, handlers });
}

/**
 * Signs each requested call with a recognizable `Signature` header and the
 * body the relay expects.
 *
 * @returns The signer.
 */
function getSigner(): KalshiRequestSigner {
  return async ({ requests }) =>
    requests.map((request) => {
      switch (request.operation) {
        case 'users/link':
          return signedRequest(
            request.operation,
            JSON.stringify({ email: request.email }),
          );
        case 'users/link/verify':
          return signedRequest(
            request.operation,
            JSON.stringify({ code: request.code }),
          );
        default:
          return signedRequest(request.operation, '');
      }
    });
}
