import type {
  AuthenticatedUserStorageServiceCreateDelegationAction,
  AuthenticatedUserStorageServiceListDelegationsAction,
} from '@metamask/authenticated-user-storage';
import type {
  ControllerGetStateAction,
  ControllerStateChangedEvent,
  StateMetadata,
} from '@metamask/base-controller';
import { BaseController } from '@metamask/base-controller';
import type {
  ChompApiServiceAssociateAddressV2Action,
  ChompApiServiceCreateAddressChallengeAction,
  ChompApiServiceCreateIntentsAction,
  ChompApiServiceCreateIntentsV2Action,
  ChompApiServiceCreateUpgradeAction,
  ChompApiServiceGetAssociatedAddressesAction,
  ChompApiServiceGetDerivedIdentityByAddressAction,
  ChompApiServiceGetIntentsByAddressAction,
  ChompApiServiceGetServiceDetailsAction,
  ChompApiServiceVerifyDelegationAction,
} from '@metamask/chomp-api-service';
import type { DelegationControllerSignDelegationAction } from '@metamask/delegation-controller';
import { DELEGATOR_CONTRACTS } from '@metamask/delegation-deployments';
import { KeyringTypes } from '@metamask/keyring-controller';
import type {
  KeyringControllerGetStateAction,
  KeyringControllerSignEip7702AuthorizationAction,
  KeyringControllerSignPersonalMessageAction,
  KeyringControllerStateChangeEvent,
} from '@metamask/keyring-controller';
import type { Messenger } from '@metamask/messenger';
import {
  areMoneyAccountVaultConfigsEqual,
  getMoneyAccountPremiumVaultConfig,
  getMoneyAccountVaultConfig,
} from '@metamask/money-account-utils';
import type { MoneyAccountVaultConfig } from '@metamask/money-account-utils';
import type {
  NetworkControllerFindNetworkClientIdByChainIdAction,
  NetworkControllerGetNetworkClientByIdAction,
} from '@metamask/network-controller';
import type {
  FeatureFlags,
  RemoteFeatureFlagControllerGetStateAction,
  RemoteFeatureFlagControllerStateChangeEvent,
} from '@metamask/remote-feature-flag-controller';
import { hexToNumber } from '@metamask/utils';
import type { Hex } from '@metamask/utils';

import {
  MissingMoneyAccountVaultConfigError,
  MoneyAccountUpgradeStepError,
} from './errors.js';
import type { MoneyAccountUpgradeControllerMethodActions } from './MoneyAccountUpgradeController-method-action-types.js';
import { associateAddressStep } from './steps/associate-address.js';
import { buildDelegationStep } from './steps/build-delegations.js';
import { eip7702AuthorizationStep } from './steps/eip-7702-authorization.js';
import { registerIntentsStep } from './steps/register-intents.js';
import { registerMigrationIntentsStep } from './steps/register-migration-intents.js';
import type { Step, StepContext } from './steps/step.js';
import type { UpgradeConfig } from './types.js';

/**
 * The Delegation Framework deployment version we resolve contract addresses
 * against in `@metamask/delegation-deployments`.
 */
const DELEGATION_FRAMEWORK_VERSION = '1.3.0';

/**
 * The vault config a bootstrap arms: the base vault plus, when the
 * `moneyAccountPremiumVaultConfig` flag is served for the same chain, the
 * premium vault.
 */
type BootstrapVaultConfig = MoneyAccountVaultConfig & {
  premium?: MoneyAccountVaultConfig;
};

export const controllerName = 'MoneyAccountUpgradeController';

/**
 * Record of a Money Account upgrade sequence that ran to completion.
 */
export type MoneyAccountUpgradeStatus = {
  /**
   * Fingerprint of the upgrade config the sequence completed under. The
   * record is only trusted while the active config produces the same
   * fingerprint — if the chain, CHOMP contracts, or Delegation Framework
   * version change, the sequence re-runs.
   */
  configFingerprint: string;
  /** Unix timestamp (in milliseconds) when the sequence completed. */
  completedAt: number;
};

export type MoneyAccountUpgradeControllerState = {
  /**
   * Accounts whose upgrade sequence has fully completed, keyed by lowercased
   * account address.
   */
  upgradedAccounts: { [address: Hex]: MoneyAccountUpgradeStatus };
};

const moneyAccountUpgradeControllerMetadata = {
  upgradedAccounts: {
    includeInDebugSnapshot: false,
    includeInStateLogs: true,
    persist: true,
    usedInUi: false,
  },
} satisfies StateMetadata<MoneyAccountUpgradeControllerState>;

/**
 * Constructs the default {@link MoneyAccountUpgradeController} state. This
 * allows consumers to provide a partial state object when initializing the
 * controller and also helps in constructing complete state objects for this
 * controller in tests.
 *
 * @returns The default {@link MoneyAccountUpgradeController} state.
 */
export function getDefaultMoneyAccountUpgradeControllerState(): MoneyAccountUpgradeControllerState {
  return {
    upgradedAccounts: {},
  };
}

/**
 * Whether an address is registered with CHOMP as a Money Account address.
 */
export type MoneyAccountRegistrationStatus = {
  isRegistered: boolean;
};

type MigrationAddresses = Pick<
  StepContext,
  'predecessorAddress' | 'successorAddress'
>;

const MESSENGER_EXPOSED_METHODS = [
  'upgradeAccount',
  'forceUpgradeAccount',
  'upgradeSuccessorAccount',
  'registerMigrationIntents',
  'getRegistrationStatus',
  'clearState',
] as const;

export type MoneyAccountUpgradeControllerGetStateAction =
  ControllerGetStateAction<
    typeof controllerName,
    MoneyAccountUpgradeControllerState
  >;

export type MoneyAccountUpgradeControllerActions =
  | MoneyAccountUpgradeControllerGetStateAction
  | MoneyAccountUpgradeControllerMethodActions;

type AllowedActions =
  | AuthenticatedUserStorageServiceCreateDelegationAction
  | AuthenticatedUserStorageServiceListDelegationsAction
  | ChompApiServiceAssociateAddressV2Action
  | ChompApiServiceCreateAddressChallengeAction
  | ChompApiServiceCreateIntentsAction
  | ChompApiServiceCreateIntentsV2Action
  | ChompApiServiceCreateUpgradeAction
  | ChompApiServiceGetAssociatedAddressesAction
  | ChompApiServiceGetDerivedIdentityByAddressAction
  | ChompApiServiceGetIntentsByAddressAction
  | ChompApiServiceGetServiceDetailsAction
  | ChompApiServiceVerifyDelegationAction
  | DelegationControllerSignDelegationAction
  | KeyringControllerGetStateAction
  | KeyringControllerSignEip7702AuthorizationAction
  | KeyringControllerSignPersonalMessageAction
  | NetworkControllerFindNetworkClientIdByChainIdAction
  | NetworkControllerGetNetworkClientByIdAction
  | RemoteFeatureFlagControllerGetStateAction;

export type MoneyAccountUpgradeControllerStateChangedEvent =
  ControllerStateChangedEvent<
    typeof controllerName,
    MoneyAccountUpgradeControllerState
  >;

export type MoneyAccountUpgradeControllerEvents =
  MoneyAccountUpgradeControllerStateChangedEvent;

type AllowedEvents =
  | KeyringControllerStateChangeEvent
  | RemoteFeatureFlagControllerStateChangeEvent;

export type MoneyAccountUpgradeControllerMessenger = Messenger<
  typeof controllerName,
  MoneyAccountUpgradeControllerActions | AllowedActions,
  MoneyAccountUpgradeControllerEvents | AllowedEvents
>;

/**
 * These hooks must be provided by the client - they provide functions that required to bootstrap
 * the controller, which rely on client specific information.
 */
export type MoneyAccountUpgradeControllerHooks = {
  /**
   * Whether the Money Account feature is enabled for this client.
   *
   * The controller will call the function with the current state of
   * the remote feature flags. It gets caleld on every sync, and re-checked
   * when the bootstrap `awaits`.
   *
   * The isEnabled function should re-read any client state it depends
   * on (e.g. a version-gated flag, a "basic functionality" toggle) rather
   * than caching it. Returning `false` after a successful bootstrap disarms
   * the controller: `upgradeAccount` refuses to run until a later sync
   * re-bootstraps.
   */
  isEnabled: (remoteFeatureFlags: FeatureFlags) => boolean;

  /**
   * An asynchronous client gate checked once per bootstrap run, before any
   * network is added or external service is called — e.g. a fail-closed
   * geolocation check. A run skipped here is forgotten and retried on the
   * next sync trigger. If the function is not provided we assume the client is eligible.
   */
  isEligible?: () => Promise<boolean>;

  /**
   * Ensure the vault chain exists in the client's NetworkController before
   * the bootstrap validates it. Adding a network is client-specific, so
   * the controller awaits this before calling
   * `NetworkController:findNetworkClientIdByChainId` consumers. Defaults to a
   * no-op.
   */
  ensureChainConfigured?: (
    vaultConfig: MoneyAccountVaultConfig,
  ) => Promise<void>;

  /**
   * Called when a bootstrap run fails or cannot be scheduled. Receives a
   * {@link MissingMoneyAccountVaultConfigError} (once per controller
   * lifetime) when the enable flag is on but `moneyAccountVaultConfig` is
   * unserved or malformed.
   */
  onBootstrapError?: (error: unknown) => void;
};

/**
 * Controller that owns the Money Account upgrade sequence and its own
 * bootstrap.
 *
 * After {@link MoneyAccountUpgradeController.init} is called, the controller watches
 * `RemoteFeatureFlagController` and `KeyringController` state and bootstraps
 * itself when:
 *
 * 1. the client's `isEnabled` hook returns `true` for the current flags,
 * 2. the wallet is unlocked with an HD keyring,
 * 3. the client's `isEligible` hook (if any) resolves `true`, and
 * 4. the `moneyAccountVaultConfig` flag parses.
 *
 * The bootstrap awaits the client's `ensureChainConfigured` hook and then
 * fetches CHOMP service details to get the upgrade config. We recheck points
 * 1–2 when awaiting in the bootstrap so a lock or an `isEnabled` will stop the process.
 *
 * The bootstrap re-runs whenever the vault config changes, and on every
 * trigger while a served premium vault config could not be armed.
 * `isEnabled` going `false` disables the controller.
 */
export class MoneyAccountUpgradeController extends BaseController<
  typeof controllerName,
  MoneyAccountUpgradeControllerState,
  MoneyAccountUpgradeControllerMessenger
> {
  #config?: UpgradeConfig & { chainId: Hex };

  readonly #isEnabled: MoneyAccountUpgradeControllerHooks['isEnabled'];

  readonly #isEligible: NonNullable<
    MoneyAccountUpgradeControllerHooks['isEligible']
  >;

  readonly #ensureChainConfigured: NonNullable<
    MoneyAccountUpgradeControllerHooks['ensureChainConfigured']
  >;

  readonly #onBootstrapError: NonNullable<
    MoneyAccountUpgradeControllerHooks['onBootstrapError']
  >;

  #initialized = false;

  #bootstrap?: Promise<void>;

  #bootstrappedConfig?: BootstrapVaultConfig;

  /**
   * The vault config `#config` was armed from, with `premium` cleared if the
   * premium vault was dropped for lack of a matching `vedaPremiumProtocol`.
   */
  #armedVaultConfig?: BootstrapVaultConfig;

  #missingConfigReported = false;

  #generation = 0;

  readonly #steps: Step[] = [
    associateAddressStep,
    eip7702AuthorizationStep,
    buildDelegationStep,
    registerIntentsStep,
  ];

  /**
   * Constructor for the MoneyAccountUpgradeController.
   *
   * @param options - The options for constructing the controller.
   * @param options.messenger - The messenger to use for inter-controller communication.
   * @param options.state - The initial state, merged with the defaults.
   * @param options.hooks - The client hooks for the bootstrap; see
   * {@link MoneyAccountUpgradeControllerHooks}.
   */
  constructor({
    messenger,
    state,
    hooks,
  }: {
    messenger: MoneyAccountUpgradeControllerMessenger;
    state?: Partial<MoneyAccountUpgradeControllerState>;
    hooks: MoneyAccountUpgradeControllerHooks;
  }) {
    super({
      messenger,
      metadata: moneyAccountUpgradeControllerMetadata,
      name: controllerName,
      state: {
        ...getDefaultMoneyAccountUpgradeControllerState(),
        ...state,
      },
    });

    this.#isEnabled = hooks.isEnabled;
    this.#isEligible = hooks.isEligible ?? (async (): Promise<boolean> => true);
    this.#ensureChainConfigured =
      hooks.ensureChainConfigured ?? (async (): Promise<void> => undefined);
    this.#onBootstrapError = hooks.onBootstrapError ?? ((): void => undefined);

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );
  }

  /**
   * Start the controller's bootstrap: subscribe to the feature-flag and
   * keyring triggers and run an initial sync. Call once, after all
   * controllers and services the messenger reaches are constructed — this is
   * the only method that may be called before the controller is bootstrapped,
   * and it is the reason the constructor performs no messenger calls.
   */
  init(): void {
    if (this.#initialized) {
      return;
    }
    this.#initialized = true;

    this.messenger.subscribe('RemoteFeatureFlagController:stateChange', () =>
      this.sync(),
    );
    this.messenger.subscribe('KeyringController:stateChange', () =>
      this.sync(),
    );
    this.sync();
  }

  /**
   * Re-evaluate the bootstrap checks against live state and schedule a
   * bootstrap run when they are open and the vault config is new. Runs on
   * every feature-flag and keyring state change.
   *
   * If sync fails a failure is reported through `onBootstrapError` and retried
   * on the next trigger.
   */
  sync(): void {
    try {
      const { remoteFeatureFlags } = this.messenger.call(
        'RemoteFeatureFlagController:getState',
      );

      if (!this.#isEnabled(remoteFeatureFlags)) {
        // Disarm so a later `upgradeAccount` cannot run against a config
        // armed while the feature was still enabled. Re-enabling re-runs the
        // bootstrap from scratch.
        this.#config = undefined;
        this.#armedVaultConfig = undefined;
        this.#bootstrappedConfig = undefined;
        return;
      }

      if (!this.#isWalletReady()) {
        return;
      }

      const baseVaultConfig = getMoneyAccountVaultConfig(remoteFeatureFlags);
      if (!baseVaultConfig) {
        this.#reportMissingConfig();
        return;
      }

      // Delegations are signed on the base vault's chain, so a premium vault
      // served for another chain is ignored.
      const premium = getMoneyAccountPremiumVaultConfig(remoteFeatureFlags);
      const vaultConfig: BootstrapVaultConfig =
        premium?.chainId === baseVaultConfig.chainId
          ? { ...baseVaultConfig, premium }
          : baseVaultConfig;

      if (
        this.#bootstrappedConfig &&
        areBootstrapVaultConfigsEqual(vaultConfig, this.#bootstrappedConfig)
      ) {
        return;
      }

      this.#scheduleBootstrap(vaultConfig);
    } catch (error) {
      this.#reportBootstrapError(error);
    }
  }

  /**
   * Hand a bootstrap failure to the client's `onBootstrapError` hook. A hook
   * that throws must not break the controller: from a subscription it would
   * surface as an unhandled rejection, and from `init()` it would abort the
   * caller's startup.
   *
   * @param error - The failure to report.
   */
  #reportBootstrapError(error: unknown): void {
    try {
      this.#onBootstrapError(error);
    } catch {
      // The hook is the client's error sink; there is nowhere else to send its
      // own failure without recursing into it.
    }
  }

  /**
   * Whether the wallet can sign right now: unlocked with an HD keyring. The
   * keyring list matters because during a vault restore the unlock flips
   * before the keyrings land in state.
   *
   * @returns Whether the wallet is ready.
   */
  #isWalletReady(): boolean {
    const { isUnlocked, keyrings } = this.messenger.call(
      'KeyringController:getState',
    );
    return (
      isUnlocked && keyrings.some((keyring) => keyring.type === KeyringTypes.hd)
    );
  }

  /**
   * Whether the synchronous bootstrap gates are open right now. Re-read from
   * live state on every call because the bootstrap re-validates them across
   * its `await` points.
   *
   * @returns Whether the bootstrap may proceed.
   */
  #areGatesOpen(): boolean {
    const { remoteFeatureFlags } = this.messenger.call(
      'RemoteFeatureFlagController:getState',
    );
    return this.#isEnabled(remoteFeatureFlags) && this.#isWalletReady();
  }

  #scheduleBootstrap(vaultConfig: BootstrapVaultConfig): void {
    this.#bootstrappedConfig = vaultConfig;

    // Scheduling means the served vault config no longer matches whatever is
    // armed, so disarm now: until this run succeeds, `upgradeAccount` must
    // wait for it (or refuse if it fails) rather than sign delegations
    // against the superseded vault. The one exception is an armed config
    // without a premium vault for the same base vault config: it is still
    // correct, and this run can only add the premium vault to it, so a
    // skipped or failed run must not take the base vault down with it.
    const armed = this.#armedVaultConfig;
    if (
      !armed ||
      armed.premium ||
      !areMoneyAccountVaultConfigsEqual(armed, vaultConfig)
    ) {
      this.#config = undefined;
      this.#armedVaultConfig = undefined;
    }

    const run = async (): Promise<void> => {
      // The gates were checked when this run was scheduled, but it may start
      // much later, chained behind an in-flight bootstrap. Eligibility comes
      // after the gates so a disabled client also skips the (possibly
      // external) eligibility lookup.
      if (!this.#areGatesOpen() || !(await this.#isEligible())) {
        this.#forget(vaultConfig);
        return;
      }

      await this.#ensureChainConfigured(vaultConfig);

      // Configuring the chain can suspend for a while, so re-check the gates
      // before the external CHOMP call.
      if (!this.#areGatesOpen()) {
        this.#forget(vaultConfig);
        return;
      }

      await this.#applyVaultConfig(vaultConfig);
    };

    const bootstrap = this.#bootstrap
      ? this.#bootstrap.catch(() => undefined).then(run)
      : run();
    this.#bootstrap = bootstrap;

    bootstrap.catch((error) => {
      this.#forget(vaultConfig);
      this.#reportBootstrapError(error);
    });
  }

  /**
   * Forget a scheduled bootstrap that was skipped or failed, falling back to
   * whatever is still armed, so the next trigger re-runs it — but only if no
   * newer config has been scheduled meanwhile: a newer config supersedes this
   * run, success or failure.
   *
   * @param vaultConfig - The config the abandoned run was scheduled with.
   */
  #forget(vaultConfig: BootstrapVaultConfig): void {
    if (this.#bootstrappedConfig === vaultConfig) {
      this.#bootstrappedConfig = this.#armedVaultConfig;
    }
  }

  /**
   * Report a served enable flag without a usable `moneyAccountVaultConfig` —
   * a flag misconfiguration that silently disables upgrades. Reported once
   * per controller lifetime; flag refreshes arrive continuously and would
   * otherwise spam.
   */
  #reportMissingConfig(): void {
    if (!this.#missingConfigReported) {
      this.#missingConfigReported = true;
      this.#reportBootstrapError(new MissingMoneyAccountVaultConfigError());
    }
  }

  /**
   * Fetches service details and validates the controller can operate on the
   * vault's chain, arming the upgrade config `upgradeAccount` runs against.
   * Resolves the Delegation Framework contract addresses for the chain from
   * `@metamask/delegation-deployments`.
   *
   * @param vaultConfig - The vault config to arm; its `boringVault` is the
   * withdrawal-side delegation token (vmUSD), supplied via the flag until
   * the CHOMP service-details API exposes it. Its optional `premium` vault
   * config is armed alongside it.
   */
  async #applyVaultConfig(vaultConfig: BootstrapVaultConfig): Promise<void> {
    const { chainId, boringVault: boringVaultAddress, premium } = vaultConfig;

    const contracts =
      DELEGATOR_CONTRACTS[DELEGATION_FRAMEWORK_VERSION][hexToNumber(chainId)];
    if (!contracts) {
      throw new Error(
        `Delegation Framework ${DELEGATION_FRAMEWORK_VERSION} is not deployed on chain ${chainId}`,
      );
    }

    const response = await this.messenger.call(
      'ChompApiService:getServiceDetails',
      [chainId],
    );

    const chain = response.chains[chainId];
    if (!chain) {
      throw new Error(`Chain ${chainId} not found in service details response`);
    }

    const { vedaPremiumProtocol, vedaProtocol } = chain.protocol;
    if (!vedaProtocol) {
      throw new Error(
        `vedaProtocol not found for chain ${chainId} in service details response`,
      );
    }

    if (vedaProtocol.supportedTokens.length === 0) {
      throw new Error(
        `No supported tokens found for vedaProtocol on chain ${chainId}`,
      );
    }

    // `vedaPremiumProtocol` is not yet mandatory: until it is live for every
    // client, a premium vault config served without a matching protocol in
    // the service details response is dropped rather than failing the whole
    // bootstrap (which would also block the base vault).
    let premiumVault: UpgradeConfig['premiumVault'];
    if (premium && vedaPremiumProtocol) {
      premiumVault = {
        boringVaultAddress: premium.boringVault,
        vedaVaultAdapterAddress: vedaPremiumProtocol.adapterAddress,
      };
    }

    // A disarm (isEnabled flipping off) or a newer scheduled config during
    // the CHOMP call supersedes this run: arming now would resurrect a config
    // the controller just dropped, or briefly shadow the newer one.
    if (this.#bootstrappedConfig !== vaultConfig) {
      return;
    }

    // Record what was actually armed. With the premium vault dropped, the
    // served config no longer matches it, so every later sync re-fetches
    // until CHOMP serves `vedaPremiumProtocol`.
    this.#armedVaultConfig =
      premium && !premiumVault
        ? { ...vaultConfig, premium: undefined }
        : vaultConfig;
    this.#bootstrappedConfig = this.#armedVaultConfig;

    const config: UpgradeConfig & { chainId: Hex } = {
      chainId,
      delegateAddress: chain.autoDepositDelegate,
      musdTokenAddress: vedaProtocol.supportedTokens[0].tokenAddress,
      boringVaultAddress,
      vedaVaultAdapterAddress: vedaProtocol.adapterAddress,
      delegatorImplAddress: contracts.EIP7702StatelessDeleGatorImpl,
      allowedCalldataEnforcer: contracts.AllowedCalldataEnforcer,
      allowedTargetsEnforcer: contracts.AllowedTargetsEnforcer,
      erc20TransferAmountEnforcer: contracts.ERC20TransferAmountEnforcer,
      redeemerEnforcer: contracts.RedeemerEnforcer,
      valueLteEnforcer: contracts.ValueLteEnforcer,
      ...(premiumVault && { premiumVault }),
    };

    // Keep the armed object when nothing changed: `#runSteps` treats a new
    // object as a superseded config and would abort an in-flight upgrade.
    if (
      !this.#config ||
      computeConfigFingerprint(this.#config) !==
        computeConfigFingerprint(config)
    ) {
      this.#config = config;
    }
  }

  /**
   * Runs each step in the upgrade sequence in order. A step that reports
   * `'already-done'` is skipped without performing any action; a step that
   * reports `'completed'` has performed its action. An error thrown by any
   * step halts the sequence and is re-thrown wrapped in a
   * {@link MoneyAccountUpgradeStepError} that records which step failed (the
   * original error is preserved as `cause`).
   *
   * A run that completes is recorded in state (keyed by lowercased address,
   * fingerprinted against the active config); subsequent calls for a
   * recorded account return immediately without running any steps. If the
   * active config no longer matches the recorded fingerprint, the sequence
   * re-runs.
   *
   * A call that arrives while the bootstrap chain is still in flight —
   * including runs scheduled while waiting — waits for it to settle rather
   * than failing, so the upgrade always runs against the latest armed
   * config. Scheduling a bootstrap for a changed vault config disarms the
   * previous one (unless the change can only add the premium vault to it),
   * so it throws when no bootstrap has armed a config (feature disabled or
   * the last bootstrap failed) or when the wallet is locked.
   *
   * The armed config is re-checked before every step: if a sync disarms or
   * supersedes it while the sequence is running, the sequence aborts before
   * the next step signs anything, and nothing is recorded.
   *
   * @param address - The Money Account address to upgrade.
   */
  async upgradeAccount(address: Hex): Promise<void> {
    const config = await this.#getArmedConfig();

    const accountKey = address.toLowerCase() as Hex;
    const configFingerprint = computeConfigFingerprint(config);
    if (
      this.state.upgradedAccounts[accountKey]?.configFingerprint ===
      configFingerprint
    ) {
      return;
    }

    await this.#runSteps(address, config);
  }

  /**
   * Like {@link upgradeAccount}, but skips the recorded-upgrade shortcut and
   * always runs the upgrade steps. Use this immediately before an action that
   * depends on the base and (when configured) premium vault delegations and
   * CHOMP intents actually existing right now — e.g. before starting a
   * subscription — rather than trusting a fingerprint recorded on a
   * previous run, which does not reflect deletions or revocations made
   * since (on this device or elsewhere).
   *
   * "Force" means the shortcut is skipped, not that everything is redone:
   * as with `upgradeAccount`, each step only performs its action if its own
   * remote check finds it is not already done, so a call that finds
   * everything in place performs no signing and makes no writes.
   *
   * @param address - The Money Account address.
   * @throws If the controller is not bootstrapped, if the armed config is
   * disarmed or superseded while the sequence is running, or if a step
   * fails (wrapped in a {@link MoneyAccountUpgradeStepError}).
   */
  async forceUpgradeAccount(address: Hex): Promise<void> {
    const config = await this.#getArmedConfig();
    await this.#runSteps(address, config);
  }

  /**
   * Upgrades `address` as the successor of an existing Money Account, as part
   * of migrating that Money Account to a new address. Runs the same steps as
   * {@link upgradeAccount}, except that associating the address with the
   * CHOMP profile also links it to `predecessorAddress`, which starts the
   * migration on CHOMP and freezes the predecessor until it completes or is
   * cancelled.
   *
   * Like {@link forceUpgradeAccount}, this skips the recorded-upgrade
   * shortcut, so a previously recorded upgrade of `address` cannot cause the
   * link to be skipped. Each step still only performs its action if its own
   * remote check finds it is not already done.
   *
   * @param address - The new Money Account address.
   * @param predecessorAddress - The current address of the Money Account
   * that `address` succeeds.
   * @throws If the controller is not bootstrapped, if the armed config is
   * disarmed or superseded while the sequence is running, or if a step
   * fails (wrapped in a {@link MoneyAccountUpgradeStepError}). A link CHOMP
   * can never accept is marked terminal; a predecessor with a withdrawal in
   * progress is not, and its cause carries the
   * `PREDECESSOR_HAS_OPEN_WITHDRAWALS` CHOMP error code.
   */
  async upgradeSuccessorAccount(
    address: Hex,
    predecessorAddress: Hex,
  ): Promise<void> {
    const config = await this.#getArmedConfig();
    await this.#runSteps(address, config, { predecessorAddress });
  }

  /**
   * Registers the CHOMP intents that `predecessorAddress` signs to migrate its
   * Money Account: the root delegation to the successor, the open mUSD and
   * vmUSD transfers to the successor and, for a premium migration, the pvmUSD
   * transfer through the vault migration helper.
   *
   * The successor and the incomplete steps are read from CHOMP, so only the
   * missing intents are registered and a migration can be resumed by calling
   * this again. The vault migration helper of a premium migration is read
   * from the CHOMP service details when it is needed, so one CHOMP starts
   * serving after the bootstrap is used. The steps signed by the successor
   * are completed by {@link upgradeSuccessorAccount}. Nothing is recorded in
   * state.
   *
   * @param predecessorAddress - The current address of the migrating Money
   * Account.
   * @param successorAddress - The address the Money Account is expected to
   * migrate to. Nothing is signed unless CHOMP reports this successor.
   * @throws If the controller is not bootstrapped, if the armed config is
   * disarmed or superseded first, or if the step fails (wrapped in a
   * {@link MoneyAccountUpgradeStepError}): `predecessorAddress` is not the
   * predecessor of a migration to `successorAddress`, a premium migration is missing the premium
   * vault or the vault migration helper, or signing or a CHOMP call fails.
   */
  async registerMigrationIntents(
    predecessorAddress: Hex,
    successorAddress: Hex,
  ): Promise<void> {
    const config = await this.#getArmedConfig();
    await this.#runStep(
      registerMigrationIntentsStep,
      predecessorAddress,
      config,
      {
        successorAddress,
      },
    );
  }

  /**
   * Looks up whether `address` is registered with CHOMP, meaning it is part of
   * a Money Account identity of the authenticated profile in any role:
   * current, previous, or pending successor.
   *
   * Unlike the upgrade methods, this does not require a bootstrap.
   *
   * @param address - The address to look up.
   * @returns Whether the address is registered.
   */
  async getRegistrationStatus(
    address: Hex,
  ): Promise<MoneyAccountRegistrationStatus> {
    const result = await this.messenger.call(
      'ChompApiService:getDerivedIdentityByAddress',
      address,
    );
    return { isRegistered: result !== null };
  }

  /**
   * Removes all recorded upgrades, for example when the wallet is reset. An
   * upgrade in flight still runs its steps, but is not recorded.
   */
  clearState(): void {
    this.#generation += 1;
    this.update(() => getDefaultMoneyAccountUpgradeControllerState());
  }

  /**
   * Waits for the bootstrap chain to settle and returns the armed config.
   *
   * @returns The armed upgrade config.
   */
  async #getArmedConfig(): Promise<UpgradeConfig & { chainId: Hex }> {
    let bootstrap = this.#bootstrap;
    while (bootstrap) {
      await bootstrap.catch(() => undefined);
      // A newer run may have been chained on while we waited; wait for that
      // one too, until the chain settles.
      bootstrap = this.#bootstrap === bootstrap ? undefined : this.#bootstrap;
    }
    // A lock does not disarm the config (unlocking must not cost a CHOMP
    // re-fetch), so the wallet has to be checked here as well.
    if (!this.#config || !this.#areGatesOpen()) {
      throw new Error(
        'MoneyAccountUpgradeController is not bootstrapped: this action requires the feature flag on, the wallet unlocked, and a successful bootstrap',
      );
    }
    return this.#config;
  }

  /**
   * Runs the upgrade steps for `address` and records the completed upgrade,
   * unless the state was cleared meanwhile.
   *
   * @param address - The Money Account address.
   * @param config - The armed config to run against.
   * @param migration - The addresses of the migration `address` is part of,
   * if any.
   */
  async #runSteps(
    address: Hex,
    config: UpgradeConfig & { chainId: Hex },
    migration: MigrationAddresses = {},
  ): Promise<void> {
    const generation = this.#generation;
    for (const step of this.#steps) {
      await this.#runStep(step, address, config, migration);
    }

    if (generation !== this.#generation) {
      return;
    }
    this.update((state) => {
      state.upgradedAccounts[address.toLowerCase() as Hex] = {
        configFingerprint: computeConfigFingerprint(config),
        completedAt: Date.now(),
      };
    });
  }

  /**
   * Runs a single step against `config`, unless the config was disarmed or
   * superseded since it was armed.
   *
   * @param step - The step to run.
   * @param address - The address the step runs for.
   * @param config - The armed config to run against.
   * @param migration - The addresses of the migration `address` is part of,
   * if any.
   */
  async #runStep(
    step: Step,
    address: Hex,
    config: UpgradeConfig & { chainId: Hex },
    migration: MigrationAddresses = {},
  ): Promise<void> {
    if (this.#config !== config) {
      throw new Error(
        'MoneyAccountUpgradeController upgrade aborted: the upgrade config was disarmed or superseded while the sequence was running',
      );
    }
    try {
      await step.run({
        messenger: this.messenger,
        address,
        ...migration,
        ...config,
      });
    } catch (error) {
      throw new MoneyAccountUpgradeStepError(step.name, error);
    }
  }
}

/**
 * Derives a stable fingerprint of the config fields that define what
 * "upgraded" means for an account. A recorded upgrade is only trusted while
 * the active config produces the same fingerprint.
 *
 * @param config - The active upgrade config.
 * @returns A canonical string over the config's identifying fields.
 */
function computeConfigFingerprint(
  config: UpgradeConfig & { chainId: Hex },
): string {
  return [
    DELEGATION_FRAMEWORK_VERSION,
    config.chainId,
    config.delegateAddress,
    config.musdTokenAddress,
    config.boringVaultAddress,
    config.vedaVaultAdapterAddress,
    config.delegatorImplAddress,
    config.erc20TransferAmountEnforcer,
    config.redeemerEnforcer,
    config.valueLteEnforcer,
    ...(config.premiumVault
      ? [
          config.premiumVault.boringVaultAddress,
          config.premiumVault.vedaVaultAdapterAddress,
        ]
      : []),
  ]
    .map((value) => value.toLowerCase())
    .join('|');
}

/**
 * Compares bootstrap vault configs, including whether the premium vault is
 * served and, if so, its fields.
 *
 * @param a - One bootstrap vault config.
 * @param b - The other bootstrap vault config.
 * @returns Whether the configs are equal.
 */
function areBootstrapVaultConfigsEqual(
  a: BootstrapVaultConfig,
  b: BootstrapVaultConfig,
): boolean {
  if (!areMoneyAccountVaultConfigsEqual(a, b)) {
    return false;
  }
  if (a.premium === undefined || b.premium === undefined) {
    return a.premium === b.premium;
  }
  return areMoneyAccountVaultConfigsEqual(a.premium, b.premium);
}
