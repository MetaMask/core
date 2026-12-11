import type { AuthenticatedUserStorageServicePutIdentitySharingConsentAction } from '@metamask/authenticated-user-storage';
import type {
  ControllerGetStateAction,
  ControllerStateChangeEvent,
  StateMetadata,
} from '@metamask/base-controller';
import { BaseController } from '@metamask/base-controller';
import type { Messenger } from '@metamask/messenger';
import type { AuthenticationControllerGetPartnerIdentityTokenAction } from '@metamask/profile-sync-controller/auth';
import type {
  UserStorageControllerPerformGetStorageAction,
  UserStorageControllerPerformSetStorageAction,
} from '@metamask/profile-sync-controller/user-storage';
import { stringToBytes } from '@metamask/utils';
import type { Json } from '@metamask/utils';

import { KycApiError } from './KycApiError.js';
import type { KycServiceMethodActions } from './KycService-method-action-types.js';
import { getEmailFromPartnerIdentityToken } from './partnerIdentityToken.js';
import {
  isSumSubFlowFailed,
  isSumSubPreSubmissionStatus,
  isSumSubSubmissionStatus,
} from './providers/sumsub.js';
import type { KycSumSubLauncher } from './providers/sumsub.js';
import type { KycConsentRecord, KycSessionDisclaimers } from './types.js';
import { UkycLocalUserSecretStore } from './ukyc/localUserSecret.js';
import {
  createUkycSession,
  refreshAuthorizations,
} from './ukyc/sessionAuthorization.js';
import type { VendorOnboardingControllerMethodActions } from './VendorOnboardingController-method-action-types.js';
import {
  KYC_SIGNED_REQUEST_LIMITS,
  KYC_VENDOR_SIGN_PATHS,
} from './VendorOnboardingTypes.js';
import type {
  KalshiRequestSigner,
  KycClientContext,
  KycSignedRequest,
  KycStepObject,
  KycStepInfo,
  KycStepStatus,
  KycVendorSignRequest,
  OnboardingVendor,
} from './VendorOnboardingTypes.js';

// === GENERAL ===

/**
 * The name of the {@link VendorOnboardingController}, used to namespace the
 * controller's actions and events.
 */
export const vendorOnboardingControllerName = 'VendorOnboardingController';

// === STATE ===

/**
 * What the phone keeps for one vendor. Everything else is decided by kyc-api,
 * so nothing here can disagree with it: the step is a copy for the first
 * paint. The vendor's session id is not kept: it is read from kyc-api's step
 * answer whenever a call needs it. `step` and `status` are `null` until
 * kyc-api has answered.
 */
export type OnboardingVendorState = {
  /** The last step kyc-api answered with, or `null` before it has answered. */
  step: KycStepObject | null;
  /**
   * How verification is going, as of that answer. Separate from the step: a
   * user asked to redo the identity provider is on the same step as one
   * doing it the first time, so this is what a "we need another look"
   * banner keys off. `null` until kyc-api has answered.
   */
  status: KycStepStatus | null;
  /**
   * Codes from the last step answer, for any status. An answer that omits
   * the field is stored as `[]`.
   */
  reasons: string[];
  /**
   * Whether the user finished MetaMask's MFA on this device. It comes before
   * any session exists, so kyc-api cannot see it yet. Sent with every step
   * read as `mfaCompleted`.
   */
  mfaCompleted: boolean;
  /**
   * Catalog ids of the vendor terms the user accepted on this device.
   * `undefined` means the user has not agreed. `[]` means they agreed to a
   * catalog with no documents. Sent with every step read once it is defined,
   * before and after the session exists: kyc-api compares them with the
   * vendor's current catalog, so new terms are asked for again. For vendors
   * whose terms come from the idOS catalog these are the `key`s of the
   * accepted `kycConsumer` documents.
   */
  acceptedDisclaimerIds?: string[];
  /**
   * For vendors whose terms come from the idOS catalog: the country the terms
   * page loaded (ISO 3166-1 alpha-3, exactly as it was sent to
   * `GET /disclaimers`), not the user's residence country. Sent with every
   * step read as `country`: kyc-api checks the accepted ids against that
   * country's catalog and does not finish the terms step without it.
   */
  country?: string;
  /**
   * The idOS and identity provider consents the user gave on the terms
   * pages. They wait here until a session exists to receive them.
   */
  pendingConsents: PendingSessionConsents | null;
  /**
   * Whether the last non-silent step read failed. Not persisted: cleared on
   * the next successful step read or restart.
   */
  stepReadFailed?: boolean;
};

/**
 * Session-scoped consents held on the phone until the session exists. The
 * same fields as {@link KycService.submitSessionDisclaimers}, minus the
 * session id.
 */
export type PendingSessionConsents = {
  idOS: KycConsentRecord[];
  kycProvider: KycConsentRecord[];
  kycConsumer: KycConsentRecord[];
  credentialReusabilityConsentGiven: boolean;
};

/**
 * The state a vendor has before anything is saved for it.
 *
 * @returns The empty vendor state.
 */
function getDefaultVendorState(): OnboardingVendorState {
  return {
    step: null,
    status: null,
    reasons: [],
    mfaCompleted: false,
    acceptedDisclaimerIds: undefined,
    country: undefined,
    pendingConsents: null,
  };
}

/**
 * Forgets accepted terms saved without the terms page country. State saved
 * before `country` existed held `[]` for a user who had not agreed, and
 * kyc-api needs the country to finish the terms step, so those users are
 * asked again.
 *
 * @param state - The initial state.
 * @returns The state with such accepted terms reset to `undefined`.
 */
function withoutUncountedTerms(
  state: VendorOnboardingControllerState,
): VendorOnboardingControllerState {
  const vendors = Object.fromEntries(
    Object.entries(state.vendors).map(([vendor, entry]) => [
      vendor,
      entry.country ? entry : { ...entry, acceptedDisclaimerIds: undefined },
    ]),
  );
  return { ...state, vendors };
}

/**
 * State of the {@link VendorOnboardingController}.
 */
export type VendorOnboardingControllerState = {
  vendors: Partial<Record<OnboardingVendor, OnboardingVendorState>>;
};

/**
 * `vendors` without any step `metadata`. Step metadata can be personal data,
 * such as where the `kalshi_mfa_challenge` code went, so it is neither
 * persisted nor logged: after a restart the next step read brings it back.
 *
 * @param vendors - The `vendors` state.
 * @returns The same state with each step reduced to its `id`.
 */
function withoutStepMetadata(
  vendors: VendorOnboardingControllerState['vendors'],
): Json {
  return Object.fromEntries(
    Object.entries(vendors).map(
      ([vendor, { stepReadFailed: _stepReadFailed, ...entry }]) => [
        vendor,
        entry.step ? { ...entry, step: { id: entry.step.id } } : entry,
      ],
    ),
  );
}

const vendorOnboardingControllerMetadata = {
  vendors: {
    includeInStateLogs: withoutStepMetadata,
    persist: withoutStepMetadata,
    includeInDebugSnapshot: withoutStepMetadata,
    usedInUi: true,
  },
} satisfies StateMetadata<VendorOnboardingControllerState>;

/**
 * Gets the default {@link VendorOnboardingController} state.
 *
 * @returns The default state.
 */
export function getDefaultVendorOnboardingControllerState(): VendorOnboardingControllerState {
  return { vendors: {} };
}

// === MESSENGER ===

const MESSENGER_EXPOSED_METHODS = [
  'refreshStep',
  'recordMfaCompleted',
  'submitTerms',
  'startSession',
  'getPartnerEmail',
  'fetchSessionDisclaimers',
  'recordSessionDisclaimers',
  'launchProviderFlow',
  'sendPhoneOtp',
  'verifyPhoneOtp',
  'verifyEmailOtp',
  'sendEmailOtp',
  'sendVendorMfaOtp',
  'verifyVendorMfaOtp',
  'reset',
] as const;

export type VendorOnboardingControllerGetStateAction = ControllerGetStateAction<
  typeof vendorOnboardingControllerName,
  VendorOnboardingControllerState
>;

export type VendorOnboardingControllerActions =
  | VendorOnboardingControllerGetStateAction
  | VendorOnboardingControllerMethodActions;

type AllowedActions =
  | KycServiceMethodActions
  | AuthenticationControllerGetPartnerIdentityTokenAction
  | AuthenticatedUserStorageServicePutIdentitySharingConsentAction
  | UserStorageControllerPerformGetStorageAction
  | UserStorageControllerPerformSetStorageAction;

export type VendorOnboardingControllerStateChangeEvent =
  ControllerStateChangeEvent<
    typeof vendorOnboardingControllerName,
    VendorOnboardingControllerState
  >;

export type VendorOnboardingControllerEvents =
  VendorOnboardingControllerStateChangeEvent;

type AllowedEvents = never;

/**
 * The messenger of the {@link VendorOnboardingController}.
 */
export type VendorOnboardingControllerMessenger = Messenger<
  typeof vendorOnboardingControllerName,
  VendorOnboardingControllerActions | AllowedActions,
  VendorOnboardingControllerEvents | AllowedEvents
>;

/**
 * How the identity provider flow ended. `submitted` means the user finished
 * it and kyc-api was told. `abandoned` means they closed it first, so the
 * screen should offer to try again. `failed` means it could not run.
 */
export type OnboardingProviderOutcome = 'submitted' | 'abandoned' | 'failed';

/**
 * Terms for a vendor whose documents come from the idOS catalog. The idOS,
 * identity provider and consuming vendor consents are kept on the phone until
 * the session exists, so they travel with the terms.
 */
export type SubmitKalshiTermsParams = {
  vendor: 'kalshi';
  /**
   * ISO 3166-1 alpha-3 country the terms page loaded `kycConsumer` for, as it
   * was sent to `GET /disclaimers`. Not normalized.
   */
  country: string;
  idOS: KycConsentRecord[];
  kycProvider: KycConsentRecord[];
  kycConsumer: KycConsentRecord[];
  credentialReusabilityConsentGiven: boolean;
};

/**
 * Terms for a vendor whose acceptance goes straight to kyc-api.
 */
export type SubmitVendorTermsParams = {
  vendor: Exclude<OnboardingVendor, 'kalshi'>;
  disclaimerIds: string[];
  country?: string;
};

/**
 * Options for constructing a {@link VendorOnboardingController}.
 */
export type VendorOnboardingControllerOptions = {
  messenger: VendorOnboardingControllerMessenger;
  state?: Partial<VendorOnboardingControllerState>;
  /**
   * Signs the Kalshi calls with the device key. Only needed for Kalshi, whose
   * email link the relay forwards. The controller chooses the calls. The
   * signer does not send them.
   */
  kalshiRequestSigner?: KalshiRequestSigner;
  /**
   * Platform adapter that presents the SumSub SDK. Injected by each client so
   * the controller stays platform-agnostic. Without it, `launchProviderFlow`
   * reports `failed`.
   */
  sumsubLauncher?: KycSumSubLauncher;
};

// === CONTROLLER DEFINITION ===

/**
 * `VendorOnboardingController` follows the step kyc-api decides for a vendor. Each
 * action goes to kyc-api and saves the step it answers with, so the client
 * never works out where the user is. It keeps only the step and the session
 * id per vendor: no terms, consents or account link state.
 *
 * It shares {@link KycService} with `KycController` and does not touch
 * `KycController` state, so a vendor can move to it on its own.
 */
type DecisionPoll = {
  reads: number;
  stopped: boolean;
  timer?: ReturnType<typeof setTimeout>;
};

export class VendorOnboardingController extends BaseController<
  typeof vendorOnboardingControllerName,
  VendorOnboardingControllerState,
  VendorOnboardingControllerMessenger
> {
  readonly #kalshiRequestSigner?: KalshiRequestSigner;

  readonly #localUserSecretStore: UkycLocalUserSecretStore;

  readonly #sumsubLauncher?: KycSumSubLauncher;

  /**
   * The step read in flight per vendor, which a plain `refreshStep` joins
   * instead of starting its own. Every other path starts its own read, so an
   * action never reports a step computed before it ran. A read saves its
   * answer only while it is still the one stored here, so a later read or a
   * `reset` wins over a slow response.
   */
  readonly #readStepPromises: Partial<
    Record<OnboardingVendor, Promise<KycStepInfo>>
  > = {};

  /**
   * The wait for an open decision, per vendor. A vendor is in here only while
   * its step is `decision` and the status is not `approved` or `rejected`.
   */
  readonly #decisionPolls: Partial<Record<OnboardingVendor, DecisionPoll>> = {};

  /**
   * Constructs a new {@link VendorOnboardingController}.
   *
   * @param options - The constructor options.
   * @param options.messenger - The messenger suited for this controller.
   * @param options.state - Partial initial state; merged over defaults.
   * @param options.kalshiRequestSigner - Signs the Kalshi calls with the device
   * key. The controller chooses the calls.
   * @param options.sumsubLauncher - The platform SumSub launcher adapter.
   */
  constructor({
    messenger,
    state,
    kalshiRequestSigner,
    sumsubLauncher,
  }: VendorOnboardingControllerOptions) {
    super({
      messenger,
      metadata: vendorOnboardingControllerMetadata,
      name: vendorOnboardingControllerName,
      state: withoutUncountedTerms({
        ...getDefaultVendorOnboardingControllerState(),
        ...state,
      }),
    });

    this.#kalshiRequestSigner = kalshiRequestSigner;
    this.#sumsubLauncher = sumsubLauncher;
    this.#localUserSecretStore = new UkycLocalUserSecretStore(this.messenger);

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );

    for (const vendor of Object.keys(
      this.state.vendors,
    ) as OnboardingVendor[]) {
      this.#syncDecisionPoll(vendor);
    }
  }

  /**
   * Asks kyc-api for the vendor's current step and saves it. Call it when a
   * screen opens: the answer replaces whatever was saved. Calls that overlap
   * share one request.
   *
   * @param params - The parameters.
   * @param params.vendor - The vendor.
   * @param params.silent - When `true`, a failed read does not set
   * `stepReadFailed` on state. Use for background polls.
   * @returns The step.
   */
  async refreshStep({
    vendor,
    silent = false,
  }: {
    vendor: OnboardingVendor;
    silent?: boolean;
  }): Promise<KycStepObject> {
    const { step } = await this.#readStepInfo(vendor, { silent });
    return step;
  }

  /**
   * Records that the user finished MetaMask's MFA on this device, then reads
   * the step. Call it when MFA succeeds, before any session exists: kyc-api
   * cannot see MFA until the session is created, and without this it would
   * ask for MFA again.
   *
   * @param params - The parameters.
   * @param params.vendor - The vendor.
   * @returns The next step.
   */
  async recordMfaCompleted(params: {
    vendor: OnboardingVendor;
  }): Promise<KycStepObject> {
    this.#write(params.vendor, { mfaCompleted: true });
    const { step } = await this.#readStepInfo(params.vendor, {
      supersede: true,
    });
    return step;
  }

  /**
   * Records the user's acceptance of the vendor's terms, then reads the step.
   *
   * Vendors whose terms come from the idOS catalog keep the
   * acceptance on the phone and send it with every step read. The idOS,
   * identity provider and consuming vendor consents wait on the phone until
   * the session exists, because kyc-api only takes consents on a session. If
   * a session already exists they are posted to it straight away.
   *
   * Other vendors send the acceptance to kyc-api right away.
   *
   * @param params - The parameters.
   * @param params.vendor - The vendor.
   * @param params.disclaimerIds - Vendors whose terms go straight to kyc-api.
   * Accepted terms ids from the vendor catalog.
   * @param params.country - ISO 3166-1 alpha-3 country the terms were fetched
   * for. For vendors whose terms come from the idOS catalog, the country
   * passed to `fetchSessionDisclaimersByCountry`, sent with every step read.
   * Required there, because kyc-api does not finish the terms step without it.
   * @param params.idOS - Vendors whose terms come from the idOS catalog only.
   * Accepted idOS documents (`key` and `version` from
   * {@link KycService.fetchSessionDisclaimersByCountry}).
   * @param params.kycProvider - Same vendors only. Accepted identity provider
   * documents.
   * @param params.kycConsumer - Same vendors only. Accepted documents of the
   * consuming vendor (`key` and `version` from `kycConsumer` in the country
   * catalog). An empty list is valid. Their keys are sent with every step read
   * as the accepted ids.
   * @param params.credentialReusabilityConsentGiven - Same vendors only.
   * Whether the user lets idOS reuse their existing credentials. The screen
   * asks for it, so it is an argument and never a default.
   * @returns The step the user is on once the terms are recorded.
   */
  async submitTerms(
    params: SubmitKalshiTermsParams | SubmitVendorTermsParams,
  ): Promise<KycStepObject> {
    if (params.vendor === 'kalshi') {
      this.#write('kalshi', {
        acceptedDisclaimerIds: params.kycConsumer.map(({ key }) => key),
        country: params.country,
        pendingConsents: {
          idOS: params.idOS,
          kycProvider: params.kycProvider,
          kycConsumer: params.kycConsumer,
          credentialReusabilityConsentGiven:
            params.credentialReusabilityConsentGiven,
        },
      });
      const { sessionId, step } = await this.#readStepInfo('kalshi', {
        supersede: true,
      });
      if (sessionId) {
        await this.#postPendingConsents('kalshi', sessionId);
        const { step: refreshedStep } = await this.#readStepInfo('kalshi', {
          supersede: true,
        });
        return refreshedStep;
      }
      return step;
    }
    await this.messenger.call('KycService:acceptVendorTerms', {
      vendor: params.vendor,
      disclaimerIds: params.disclaimerIds,
      ...(params.country ? { country: params.country } : {}),
    });
    const { step } = await this.#readStepInfo(params.vendor, {
      supersede: true,
    });
    return step;
  }

  /**
   * Opens the vendor's UKYC session, or picks up the one kyc-api already has,
   * then reads the next step. Call it from the step that asks for MFA
   * (`mfa`), with the token MFA returned.
   *
   * A new session creates the user's `local_user_secret` when it is missing,
   * then wraps the encryption key and a capability token for idOS. The
   * consents the user gave on the terms pages are posted to the new session,
   * then cleared from the phone. An existing session gets fresh
   * authorizations every time, because the step does not say whether its
   * capability authorization is still valid, and any consents still waiting
   * on the phone are posted to it. A resumed session sends no email code: the
   * caller asks for one with `sendEmailOtp`.
   *
   * The MFA flag is cleared once the session exists, because kyc-api reads
   * MFA from the session from then on.
   *
   * This does not create a vendor customer. A vendor that needs one before
   * its session (Iron) adds that when it moves to this controller.
   *
   * @param params - The parameters.
   * @param params.vendor - The vendor.
   * @param params.aal2Token - AAL2 token from MFA. Required only when a new
   * session has to be created. Omit it to pick up an existing session. Held
   * in memory by the caller and never saved here.
   * @param params.intentOpen - Whether the user already has an open Kalshi
   * enrollment intent. The phone then signs `users/link` alone, where a new
   * session signs `enrollment/intents` first.
   * @returns The step the user is on once the session exists.
   */
  async startSession(params: {
    vendor: OnboardingVendor;
    aal2Token?: string;
    intentOpen?: boolean;
  }): Promise<KycStepObject> {
    const { vendor } = params;
    // The step reports the session id when kyc-api already has a session for
    // the vendor, in which case it is resumed.
    const existingSessionId = (await this.#readStepInfo(vendor)).sessionId;

    let sessionId: string;
    if (existingSessionId) {
      // The step does not say whether the capability authorization is still
      // valid, so an existing session refreshes it every time.
      await refreshAuthorizations({
        messenger: this.messenger,
        localUserSecretStore: this.#localUserSecretStore,
        sessionId: existingSessionId,
      });
      sessionId = existingSessionId;
    } else {
      if (!params.aal2Token) {
        throw new Error(
          'VendorOnboardingController.startSession: aal2Token is required to create a KYC session.',
        );
      }
      const residenceCountry = await this.messenger.call(
        'KycService:getGeoCountry',
      );
      // kyc-api takes the session's email from this token's verified `ext.email`.
      // The phone signs that same address into `users/link`; it is not sent
      // beside the signed calls.
      const partnerIdentityToken = await this.#mintPartnerIdentityToken(vendor);
      const email =
        vendor === 'kalshi'
          ? this.#getVerifiedEmail(partnerIdentityToken)
          : undefined;
      // A signature lasts 60 seconds, so this is the last thing before the
      // call that carries it.
      const signedRequests =
        email === undefined
          ? undefined
          : await this.#signKalshiRequests([
              ...(params.intentOpen
                ? []
                : [{ operation: 'enrollment/intents' as const }]),
              { operation: 'users/link' as const, email },
            ]);
      const session = await createUkycSession({
        messenger: this.messenger,
        localUserSecretStore: this.#localUserSecretStore,
        vendor,
        residenceCountry,
        aal2Token: params.aal2Token,
        partnerIdentityToken,
        ...(signedRequests && { signedRequests }),
        // Kalshi opens at level 0. Other vendors leave the level unset.
        ...(vendor === 'kalshi' ? { kycLevel: 0 } : {}),
      });
      // The session id is not saved: kyc-api reports it in the step, so a
      // failed consent post below is retried against this session instead of
      // opening a second one.
      this.#write(vendor, { mfaCompleted: false });
      sessionId = session.id;
    }

    // Consents are posted here and nowhere else in the start path, so a new
    // session and a resumed one get the same handling.
    await this.#postPendingConsents(vendor, sessionId);
    const { step } = await this.#readStepInfo(vendor, { supersede: true });
    return step;
  }

  /**
   * The verified MetaMask email the vendor's session is opened with: the
   * address a screen should start its email field with. Reads it from a
   * partner identity token minted for the vendor.
   *
   * It records no identity-sharing consent. Before the user has granted it,
   * MetaMask Auth refuses the token and this returns `undefined`.
   *
   * @param params - The parameters.
   * @param params.vendor - The vendor.
   * @returns The email, or `undefined` when no token can be minted yet or it
   * carries no verified email.
   */
  async getPartnerEmail({
    vendor,
  }: {
    vendor: OnboardingVendor;
  }): Promise<string | undefined> {
    try {
      const partnerIdentityToken = await this.#mintPartnerIdentityToken(vendor);
      return getEmailFromPartnerIdentityToken(partnerIdentityToken);
    } catch {
      return undefined;
    }
  }

  /**
   * Signs `users/link` for the Kalshi email the user typed, trimmed. The
   * relay checks it against the verified email in the partner identity token,
   * which this does not read.
   *
   * @param email - The address the user typed.
   * @returns The signed call.
   */
  async #signKalshiLink(email: string | undefined): Promise<KycSignedRequest> {
    const trimmedEmail = email?.trim();
    this.#requireKalshiEmail(trimmedEmail);
    // A signature lasts 60 seconds, so this is the last thing before the
    // call that carries it.
    const [signedRequest] = await this.#signKalshiRequests([
      { operation: 'users/link', email: trimmedEmail },
    ]);
    return signedRequest;
  }

  /**
   * Posts the consents waiting on the phone to the session, then forgets
   * them. Does nothing when nothing is waiting. The accepted terms ids stay:
   * they are the only record of the vendor's terms the user accepted.
   *
   * Kyc-api only takes consents on a session, so they are posted at the
   * moments a session and consents meet, and nowhere else:
   * - a session is created or picked up (`startSession`);
   * - consents are accepted while a session already exists (`submitTerms`).
   *
   * Forgetting the consents only after kyc-api has them means a failed post
   * is tried again. A post the relay rejects as invalid (`400` or `422`, for
   * example a document version that is no longer current) would fail the
   * same way every time, so the consents and the accepted terms are
   * forgotten and the step is read again, which asks for the terms.
   *
   * @param vendor - The vendor.
   * @param sessionId - The session to post the consents to.
   */
  async #postPendingConsents(
    vendor: OnboardingVendor,
    sessionId: string,
  ): Promise<void> {
    const pending = this.state.vendors[vendor]?.pendingConsents;
    if (!pending) {
      return;
    }
    try {
      await this.messenger.call('KycService:submitSessionDisclaimers', {
        sessionId,
        idOS: pending.idOS,
        kycProvider: pending.kycProvider,
        kycConsumer: pending.kycConsumer,
        credentialReusabilityConsentGiven:
          pending.credentialReusabilityConsentGiven,
      });
    } catch (error) {
      if (
        error instanceof KycApiError &&
        (error.httpStatus === 400 || error.httpStatus === 422)
      ) {
        this.#write(vendor, {
          acceptedDisclaimerIds: undefined,
          country: undefined,
          pendingConsents: null,
        });
        // The rejection is what the caller needs to see, not a failed read.
        await this.#readStepInfo(vendor, { supersede: true }).catch(
          () => undefined,
        );
      }
      throw error;
    }
    this.#write(vendor, { pendingConsents: null });
  }

  /**
   * Fetches the idOS and identity provider (SumSub) documents the user
   * consents to once the vendor session exists, with which ones are already
   * consented. Nothing is saved on the phone.
   *
   * @param params - The parameters.
   * @param params.vendor - The vendor.
   * @returns The documents and the reusability consent.
   */
  async fetchSessionDisclaimers({
    vendor,
  }: {
    vendor: OnboardingVendor;
  }): Promise<KycSessionDisclaimers> {
    const sessionId = await this.#getSessionId(vendor);
    return await this.messenger.call(
      'KycService:fetchSessionDisclaimersBySessionId',
      {
        sessionId,
      },
    );
  }

  /**
   * Records the user's idOS and identity provider consents with kyc-api right
   * away, then reads the next step. Nothing is kept on the phone.
   *
   * @param params - The parameters.
   * @param params.vendor - The vendor.
   * @param params.idOS - Accepted idOS documents (`key` and `version` from
   * {@link VendorOnboardingController.fetchSessionDisclaimers}).
   * @param params.kycProvider - Accepted identity provider documents.
   * @param params.credentialReusabilityConsentGiven - Whether the user lets
   * idOS reuse their existing credentials. The screen asks for it, so it is
   * an argument and never a default.
   * @returns The next step.
   */
  async recordSessionDisclaimers(params: {
    vendor: OnboardingVendor;
    idOS: KycConsentRecord[];
    kycProvider: KycConsentRecord[];
    credentialReusabilityConsentGiven: boolean;
  }): Promise<KycStepObject> {
    const sessionId = await this.#getSessionId(params.vendor);
    await this.messenger.call('KycService:submitSessionDisclaimers', {
      sessionId,
      idOS: params.idOS,
      kycProvider: params.kycProvider,
      credentialReusabilityConsentGiven:
        params.credentialReusabilityConsentGiven,
    });
    const { step } = await this.#readStepInfo(params.vendor, {
      supersede: true,
    });
    return step;
  }

  /**
   * Presents the identity provider flow (SumSub) for the vendor's session.
   * When the user finishes it, the next step is read: kyc-api works out from
   * the relay whether idOS still needs anything. Nothing about the flow is
   * kept on
   * the phone.
   *
   * The session must already have its authorizations (see
   * {@link VendorOnboardingController.startSession}) and its consents (see
   * {@link VendorOnboardingController.recordSessionDisclaimers}).
   *
   * @param params - The parameters.
   * @param params.vendor - The vendor.
   * @param params.locale - BCP-47 locale for the SDK UI.
   * @param params.debug - Enables SDK debug logging.
   * @returns How the flow ended.
   */
  async launchProviderFlow(params: {
    vendor: OnboardingVendor;
    locale?: string;
    debug?: boolean;
  }): Promise<OnboardingProviderOutcome> {
    const launcher = this.#sumsubLauncher;
    if (!launcher?.isAvailable()) {
      return 'failed';
    }
    try {
      const sessionId = await this.#getSessionId(params.vendor);
      const { applicantAccessToken } = await this.messenger.call(
        'KycService:createJourney',
        sessionId,
      );

      // A resolved `launch` alone does not mean success: the user may have
      // closed the SDK, or the SDK may have reported that it could not run.
      let submitted = false;
      let sdkFailed = false;
      const result = await launcher.launch({
        applicantAccessToken,
        onTokenExpiration: async () => {
          const journey = await this.messenger.call(
            'KycService:createJourney',
            sessionId,
          );
          return journey.applicantAccessToken;
        },
        onStatusChange: (_previous, next) => {
          // A review decision keeps the previous value, so a decision the SDK
          // opens on is not a submission but one that follows it still is.
          if (isSumSubSubmissionStatus(next)) {
            submitted = true;
          } else if (isSumSubPreSubmissionStatus(next)) {
            submitted = false;
          }
          sdkFailed ||= isSumSubFlowFailed(next);
        },
        locale: params.locale ?? 'en',
        debug: params.debug ?? false,
      });
      // Some native SDKs resolve with their final status without first
      // delivering the state-change callback.
      submitted ||= isSumSubSubmissionStatus(result.status);
      sdkFailed ||= isSumSubFlowFailed(result.status);

      if (sdkFailed) {
        return 'failed';
      }
      if (!submitted) {
        return 'abandoned';
      }
      // The SDK result is not the decision. kyc-api and the relay decide, so
      // ask where the user is now rather than assuming.
      await this.#readStepInfo(params.vendor, { supersede: true });
      return 'submitted';
    } catch {
      return 'failed';
    }
  }

  /**
   * Sends the vendor's SMS code to the phone number.
   *
   * @param params - The parameters.
   * @param params.vendor - The vendor.
   * @param params.phoneNumber - The phone number in E.164 format.
   * @returns The next step.
   */
  async sendPhoneOtp(params: {
    vendor: OnboardingVendor;
    phoneNumber: string;
  }): Promise<KycStepObject> {
    const sessionId = await this.#getSessionId(params.vendor);
    await this.messenger.call('KycService:sendPhoneOtp', {
      sessionId,
      phoneNumber: params.phoneNumber,
    });
    const { step } = await this.#readStepInfo(params.vendor, {
      supersede: true,
    });
    return step;
  }

  /**
   * Verifies the vendor's SMS code.
   *
   * @param params - The parameters.
   * @param params.vendor - The vendor.
   * @param params.code - The code from the user.
   * @returns The next step.
   */
  async verifyPhoneOtp(params: {
    vendor: OnboardingVendor;
    code: string;
  }): Promise<KycStepObject> {
    const sessionId = await this.#getSessionId(params.vendor);
    await this.messenger.call('KycService:verifyPhoneOtp', {
      sessionId,
      otp: params.code,
    });
    const { step } = await this.#readStepInfo(params.vendor, {
      supersede: true,
    });
    return step;
  }

  /**
   * Verifies the vendor's email code.
   *
   * @param params - The parameters.
   * @param params.vendor - The vendor.
   * @param params.code - The code from the user.
   * @returns The next step.
   */
  async verifyEmailOtp(params: {
    vendor: OnboardingVendor;
    code: string;
  }): Promise<KycStepObject> {
    const sessionId = await this.#getSessionId(params.vendor);
    if (params.vendor !== 'kalshi') {
      await this.messenger.call('KycService:verifyEmailOtp', {
        sessionId,
        otp: params.code,
      });
      const { step } = await this.#readStepInfo(params.vendor, {
        supersede: true,
      });
      return step;
    }
    // A signature lasts 60 seconds, so this is the last thing before the
    // call that carries it.
    const [signedRequest] = await this.#signKalshiRequests([
      { operation: 'users/link/verify', code: params.code },
    ]);
    await this.messenger.call('KycService:verifyEmailOtp', {
      sessionId,
      signedRequest,
    });
    const { step } = await this.#readStepInfo(params.vendor, {
      supersede: true,
    });
    return step;
  }

  /**
   * Sends the vendor's email code again.
   *
   * @param params - The parameters.
   * @param params.vendor - The vendor.
   * @param params.email - The Kalshi email to sign into the new `users/link`.
   * Required for Kalshi, including when the user corrects the address. Other
   * vendors do not yet exist that can also take it.
   * @returns The next step.
   */
  async sendEmailOtp(params: {
    vendor: OnboardingVendor;
    email?: string;
  }): Promise<KycStepObject> {
    const sessionId = await this.#getSessionId(params.vendor);
    if (params.vendor !== 'kalshi') {
      await this.messenger.call('KycService:sendEmailOtp', { sessionId });
      const { step } = await this.#readStepInfo(params.vendor, {
        supersede: true,
      });
      return step;
    }
    await this.messenger.call('KycService:sendEmailOtp', {
      sessionId,
      signedRequest: await this.#signKalshiLink(params.email),
    });
    const { step } = await this.#readStepInfo(params.vendor, {
      supersede: true,
    });
    return step;
  }

  /**
   * Asks Kalshi to send the existing account's MFA code, on
   * `kalshi_mfa_challenge`. Kalshi picks where it goes. Call it again to
   * resend: each call signs a new `users/link/challenge`. Nothing here limits
   * how often it is called; the relay answers a send within 30 seconds of
   * the last one with `429 vendor_rate_limited`.
   *
   * @param params - The parameters.
   * @param params.vendor - The vendor. Only `kalshi` has this step.
   * @returns The step once the code is sent. On `kalshi_mfa_challenge` its
   * `metadata` says where the code went, when kyc-api reports it. This
   * resolves whenever the send itself succeeded. If the step read after the
   * send fails, the error goes to the messenger's `captureException` and this
   * returns the last known `kalshi_mfa_challenge` step, which has no
   * `metadata` when no earlier read brought it. Call {@link refreshStep} to
   * retry the read.
   */
  async sendVendorMfaOtp(params: {
    vendor: OnboardingVendor;
  }): Promise<KycStepObject> {
    const { vendor } = params;
    this.#requireVendorMfaStep(vendor);
    const sessionId = await this.#getSessionId(vendor);
    // A signature lasts 60 seconds, so this is the last thing before the
    // call that carries it.
    const [signedRequest] = await this.#signKalshiRequests([
      { operation: 'users/link/challenge' },
    ]);
    await this.messenger.call('KycService:sendVendorMfaOtp', {
      sessionId,
      signedRequest,
    });
    try {
      const { step } = await this.#readStepInfo(vendor, { supersede: true });
      return step;
    } catch (error) {
      this.#reportVendorMfaReadFailure(error);
      const known = this.state.vendors[vendor]?.step;
      return known?.id === 'kalshi_mfa_challenge'
        ? known
        : { id: 'kalshi_mfa_challenge' };
    }
  }

  /**
   * Verifies the existing Kalshi account's MFA code, on
   * `kalshi_mfa_challenge`. A wrong or expired code fails with
   * `otp_incorrect` and the step stays where it is.
   *
   * @param params - The parameters.
   * @param params.vendor - The vendor. Only `kalshi` has this step.
   * @param params.code - The code from the user.
   * @returns The next step.
   */
  async verifyVendorMfaOtp(params: {
    vendor: OnboardingVendor;
    code: string;
  }): Promise<KycStepObject> {
    const { vendor } = params;
    this.#requireVendorMfaStep(vendor);
    const sessionId = await this.#getSessionId(vendor);
    // A signature lasts 60 seconds, so this is the last thing before the
    // call that carries it.
    const [signedRequest] = await this.#signKalshiRequests([
      { operation: 'users/link/verify', code: params.code },
    ]);
    await this.messenger.call('KycService:verifyVendorMfaOtp', {
      sessionId,
      signedRequest,
    });
    const { step } = await this.#readStepInfo(vendor, { supersede: true });
    return step;
  }

  /**
   * Forgets what the phone saved, for one vendor or all of them. kyc-api
   * keeps the session and what it holds, so the next refresh brings that
   * step back. What only the phone knew is gone: MFA done before a session,
   * the accepted terms, and any consents still waiting for a session. A
   * decision it was waiting on stops being read.
   *
   * @param params - The parameters.
   * @param params.vendor - The vendor to forget. Omit to forget all.
   */
  reset({ vendor }: { vendor?: OnboardingVendor } = {}): void {
    // Drop any step read in flight, so its answer cannot bring back the
    // entry being forgotten.
    const vendors = vendor
      ? [vendor]
      : (Object.keys(this.#readStepPromises) as OnboardingVendor[]);
    for (const each of vendors) {
      delete this.#readStepPromises[each];
    }
    const polled = vendor
      ? [vendor]
      : (Object.keys(this.#decisionPolls) as OnboardingVendor[]);
    for (const each of polled) {
      this.#stopDecisionPoll(each);
    }
    this.update((state) => {
      if (vendor) {
        delete state.vendors[vendor];
      } else {
        state.vendors = {};
      }
    });
  }

  /**
   * Gets the vendor's session id from the step kyc-api answers with. The
   * phone does not save it.
   *
   * @param vendor - The vendor.
   * @returns The session id.
   */
  async #getSessionId(vendor: OnboardingVendor): Promise<string> {
    const { sessionId } = await this.#readStepInfo(vendor);
    if (!sessionId) {
      throw new Error(
        `VendorOnboardingController: no ${vendor} session to continue.`,
      );
    }
    return sessionId;
  }

  /**
   * The relay creates the Kalshi account from the verified email in the
   * partner identity token and rejects a signed `users/link` for any other
   * address (`kalshi_signed_request_email_mismatch`). The address signed is
   * therefore always the token's, whether or not it matches what the user
   * typed. A token without a verified email is refused before anything is
   * signed.
   *
   * @param partnerIdentityToken - The token the session is created with.
   * @returns The address to sign.
   */
  #getVerifiedEmail(partnerIdentityToken: string): string {
    try {
      return getEmailFromPartnerIdentityToken(partnerIdentityToken);
    } catch (error) {
      throw new Error(
        'VendorOnboardingController: the partner identity token has no verified MetaMask email.',
        { cause: error },
      );
    }
  }

  /**
   * The Kalshi email the signed `users/link` body carries.
   *
   * @param email - The trimmed address, when the caller passed one.
   * @returns The address.
   */
  #requireKalshiEmail(email: string | undefined): string {
    if (!email) {
      throw new Error(
        'VendorOnboardingController: a Kalshi email is required to sign users/link.',
      );
    }
    return email;
  }

  /**
   * Signs the Kalshi calls and checks the signer answered each one, in order.
   *
   * @param requests - The calls to sign.
   * @returns The signed calls, in the same order.
   */
  async #signKalshiRequests(
    requests: readonly KycVendorSignRequest[],
  ): Promise<readonly KycSignedRequest[]> {
    const signer = this.#kalshiRequestSigner;
    if (!signer) {
      throw new Error('VendorOnboardingController: no Kalshi request signer.');
    }
    const signed = await signer({ requests });
    if (
      signed.length !== requests.length ||
      signed.some(
        (each, index) =>
          each.path !== KYC_VENDOR_SIGN_PATHS[requests[index]?.operation],
      )
    ) {
      throw new Error(
        'VendorOnboardingController: Kalshi signer did not return the requested calls.',
      );
    }
    const invalid = signed.find((each) => !isWithinSignedRequestLimits(each));
    if (invalid) {
      throw new Error(
        `VendorOnboardingController: Kalshi signer returned a request kyc-api would refuse (at most ${KYC_SIGNED_REQUEST_LIMITS.headerCount} headers, all strings, and ${KYC_SIGNED_REQUEST_LIMITS.bodyBytes} body bytes).`,
      );
    }
    return signed;
  }

  /**
   * Mints the partner identity token kyc-api takes the session's email from.
   * The token's audience is the vendor, so each vendor gets its own consent.
   *
   * The consent has to be recorded first: MetaMask Auth answers
   * `403 consent_required` for an audience the user has not granted, so the
   * two calls always go together.
   *
   * @param vendor - The vendor the token is minted for.
   * @returns The minted token.
   */
  async #mintPartnerIdentityToken(vendor: OnboardingVendor): Promise<string> {
    const audience = vendor;
    await this.messenger.call(
      'AuthenticatedUserStorageService:putIdentitySharingConsent',
      { audience, granted: true },
    );
    return await this.messenger.call(
      'AuthenticationController:getPartnerIdentityToken',
      ['email'],
      audience,
    );
  }

  /**
   * What only this device knows, sent with every step request: the terms it
   * accepted, the country they were fetched for, and whether MFA is done
   * before a session exists. kyc-api reads it for that answer and keeps none
   * of it.
   *
   * @param vendor - The vendor the step is being read for.
   * @returns The client context to send.
   */
  #clientContext(vendor: OnboardingVendor): KycClientContext {
    const entry = this.state.vendors[vendor];
    return {
      ...(entry?.acceptedDisclaimerIds && {
        acceptedDisclaimerIds: entry.acceptedDisclaimerIds,
      }),
      ...(entry?.country && { country: entry.country }),
      ...(entry?.mfaCompleted === true && { mfaCompleted: true }),
    };
  }

  /**
   * Asks kyc-api for the step, how verification is going and the vendor's
   * session id, and saves the step and status. The session id is returned
   * but not saved.
   *
   * A caller that only wants the current step (a screen opening, a poll)
   * joins a read already in flight. A caller that has just changed something
   * at kyc-api supersedes it: that read may have started before the change
   * and would answer with the old step.
   *
   * @param vendor - The vendor.
   * @param options - The options.
   * @param options.supersede - Whether to start a new read instead of joining
   * one already in flight. Defaults to `false`.
   * @param options.silent - When `true`, a failed read does not set
   * `stepReadFailed` on state. Defaults to `false`.
   * @returns What kyc-api answered with.
   */
  async #readStepInfo(
    vendor: OnboardingVendor,
    {
      supersede = false,
      silent = false,
    }: { supersede?: boolean; silent?: boolean } = {},
  ): Promise<KycStepInfo> {
    const inflight = this.#readStepPromises[vendor];
    if (!supersede && inflight) {
      return await inflight;
    }
    // `let` so the closure can see the promise it is assigning. The binding
    // is written once, before the first await resumes.
    // oxlint-disable-next-line prefer-const
    let read!: Promise<KycStepInfo>;
    read = (async (): Promise<KycStepInfo> => {
      try {
        const answer = await this.messenger.call(
          'KycService:getStep',
          vendor,
          this.#clientContext(vendor),
        );
        // A later read, or a reset, has taken this slot.
        if (this.#readStepPromises[vendor] === read) {
          this.#write(vendor, {
            step: answer.step,
            status: answer.status,
            reasons: answer.reasons,
            stepReadFailed: false,
          });
        }
        return answer;
      } catch (error) {
        if (!silent && this.#readStepPromises[vendor] === read) {
          this.#write(vendor, { stepReadFailed: true });
        }
        throw error;
      } finally {
        if (this.#readStepPromises[vendor] === read) {
          delete this.#readStepPromises[vendor];
        }
      }
    })();
    this.#readStepPromises[vendor] = read;
    return await read;
  }

  /**
   * Reports that the step read after a vendor MFA code was sent failed, so
   * the send can still resolve. Reporting is best effort: it never throws.
   *
   * @param error - The error the step read failed with.
   */
  #reportVendorMfaReadFailure(error: unknown): void {
    try {
      this.messenger.captureException?.(
        new Error(
          'VendorOnboardingController: the vendor MFA code was sent, but reading the step afterwards failed.',
          { cause: error },
        ),
      );
    } catch {
      // A failing reporter must not turn a successful send into a rejection.
    }
  }

  /**
   * Refuses the vendor MFA calls for a vendor without that step. Only
   * Kalshi's relay asks an existing account for its own MFA code.
   *
   * @param vendor - The vendor.
   */
  #requireVendorMfaStep(vendor: OnboardingVendor): void {
    if (vendor !== 'kalshi') {
      throw new Error(
        `VendorOnboardingController: ${vendor} has no vendor MFA step.`,
      );
    }
  }

  #write(
    vendor: OnboardingVendor,
    patch: Partial<OnboardingVendorState>,
  ): void {
    this.update((state) => {
      // Fills in fields an entry saved before they existed.
      const next: OnboardingVendorState = {
        ...getDefaultVendorState(),
        ...state.vendors[vendor],
        ...patch,
      };
      if (!next.stepReadFailed) {
        delete next.stepReadFailed;
      }
      state.vendors[vendor] = next;
    });
    this.#syncDecisionPoll(vendor);
  }

  /**
   * Starts reading the step again while kyc-api is still deciding, and stops
   * once it has decided or the user has something to do. A read already
   * running is left on its own pace.
   *
   * @param vendor - The vendor whose saved step just changed.
   */
  #syncDecisionPoll(vendor: OnboardingVendor): void {
    if (this.#isOpenDecision(vendor)) {
      this.#startDecisionPoll(vendor);
      return;
    }
    this.#stopDecisionPoll(vendor);
  }

  /**
   * Whether the waiting screen is up: the step is `decision` and kyc-api has
   * not approved or rejected it. `none`, `pending`, `retry` and a missing
   * status all still wait.
   *
   * @param vendor - The vendor.
   * @returns Whether to keep reading the step.
   */
  #isOpenDecision(vendor: OnboardingVendor): boolean {
    const entry = this.state.vendors[vendor];
    return (
      entry?.step?.id === 'decision' &&
      entry.status !== 'approved' &&
      entry.status !== 'rejected'
    );
  }

  /**
   * Reads the step on the waiting pace. The first wait is 5 seconds, because
   * the screen that opened already read the step. A failed read does not
   * change state and does not stop the wait.
   *
   * @param vendor - The vendor.
   */
  #startDecisionPoll(vendor: OnboardingVendor): void {
    if (this.#decisionPolls[vendor]) {
      return;
    }
    const poll: DecisionPoll = { reads: 0, stopped: false };
    this.#decisionPolls[vendor] = poll;
    const schedule = (): void => {
      poll.timer = setTimeout(() => {
        this.#readDecision(vendor, poll, schedule);
      }, nextDecisionPollDelayMs(poll.reads));
      (poll.timer as { unref?: () => void }).unref?.();
    };
    schedule();
  }

  /**
   * Reads the step and waits again. A failure is caught so the wait continues
   * and the saved step stays as it was.
   *
   * @param vendor - The vendor.
   * @param poll - The wait this read belongs to.
   * @param schedule - Schedules the next read.
   */
  #readDecision(
    vendor: OnboardingVendor,
    poll: DecisionPoll,
    schedule: () => void,
  ): void {
    this.#readStepInfo(vendor, { silent: true })
      .then(() => {
        this.#continueDecisionPoll(poll, schedule);
      })
      .catch(() => {
        this.#continueDecisionPoll(poll, schedule);
      });
  }

  /**
   * Counts the read that just finished and waits again, unless the poll was
   * stopped while that read was in flight.
   *
   * @param poll - The poll that finished a read.
   * @param schedule - Schedules the next read.
   */
  #continueDecisionPoll(poll: DecisionPoll, schedule: () => void): void {
    poll.reads += 1;
    if (!poll.stopped) {
      schedule();
    }
  }

  /**
   * Stops the wait so a late read cannot start it again. Safe when the vendor
   * was not waiting.
   *
   * @param vendor - The vendor.
   */
  #stopDecisionPoll(vendor: OnboardingVendor): void {
    const poll = this.#decisionPolls[vendor];
    if (!poll) {
      return;
    }
    poll.stopped = true;
    clearTimeout(poll.timer);
    delete this.#decisionPolls[vendor];
  }
}

/**
 * Whether a signed request is within what kyc-api accepts: at most 16
 * headers that all hold strings, and a body of at most 4 KB. The body is the
 * exact string that was signed. The path is already pinned to the route.
 *
 * @param request - The request the signer returned.
 * @returns Whether kyc-api would take it.
 */
function isWithinSignedRequestLimits(request: KycSignedRequest): boolean {
  const headers = Object.values(request.headers);
  return (
    headers.length <= KYC_SIGNED_REQUEST_LIMITS.headerCount &&
    headers.every((value) => typeof value === 'string') &&
    stringToBytes(request.body).length <= KYC_SIGNED_REQUEST_LIMITS.bodyBytes
  );
}

/** Reads at the quick pace before the pace slows down. */
const DECISION_POLL_QUICK_READS = 12;
/** Reads at the middle pace before the pace slows down again. */
const DECISION_POLL_MIDDLE_READS = 24;

const DECISION_POLL_QUICK_DELAY_MS = 5_000;
const DECISION_POLL_MIDDLE_DELAY_MS = 15_000;
const DECISION_POLL_SLOW_DELAY_MS = 30_000;

/**
 * How long to wait before the next step read while kyc-api waits for a
 * verification decision. Every read makes kyc-api read the idOS relay, so the
 * pace slows down: every 5 seconds for the first minute, every 15 seconds for
 * the next six minutes, then every 30 seconds.
 *
 * @param readsSoFar - How many reads this wait has made.
 * @returns The delay in milliseconds.
 */
function nextDecisionPollDelayMs(readsSoFar: number): number {
  if (readsSoFar < DECISION_POLL_QUICK_READS) {
    return DECISION_POLL_QUICK_DELAY_MS;
  }
  if (readsSoFar < DECISION_POLL_QUICK_READS + DECISION_POLL_MIDDLE_READS) {
    return DECISION_POLL_MIDDLE_DELAY_MS;
  }
  return DECISION_POLL_SLOW_DELAY_MS;
}
