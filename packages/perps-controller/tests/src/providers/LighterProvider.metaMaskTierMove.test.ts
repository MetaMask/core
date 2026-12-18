import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import {
  LIGHTER_INTEGRATOR_DEFAULT_FEE_TICKS,
  LIGHTER_TIER_MOVE_CONFIG,
  LIGHTER_TIER_MOVE_ORDER_WAIT_MS,
} from '../../../src/constants/lighterConfig.js';
import { LIGHTER_FEE_COLLECTOR_ACCOUNT_INDEXES } from '../../../src/constants/lighterConfig.js';
import { LighterApiError } from '../../../src/services/LighterClientService.js';
import {
  ACCOUNT,
  buildProvider,
  getLoggerErrorMock,
} from '../../helpers/lighterProvider.js';
import type { BuiltProvider } from '../../helpers/lighterProvider.js';
import type { MockInfrastructure } from '../../helpers/lighterProvider.js';
import type { Deferred } from '../../helpers/serviceMocks.js';
import {
  createDeferred,
  createMockInfrastructure,
  createPartiallyDelegatedMessenger,
} from '../../helpers/serviceMocks.js';

vi.mock(
  import('../../../src/services/LighterClientService'),
  async (importOriginal) => ({
    ...(await importOriginal()),
    LighterClientService: vi.fn(),
  }),
);
vi.mock('../../../src/services/LighterWalletService');

const FLAG_KEY = 'perpsLighterProviderEnabled';
// The enabling flag is version-gated only — a plain boolean does not turn
// the Lighter provider on, and the tier move mirrors that exactly.
const ENABLED_VERSION_GATED = { enabled: true, minimumVersion: '7.0.0' };
const TIER_MOVE_KEY = 'lighterTierMove:testnet:28';
// The WASM bridge double mints this public key, so an apikeys endpoint
// reporting it back makes every signer setup a cheap "matching" read.
const REGISTERED_KEY = '9c'.repeat(40);
const SWITCHED_ADDRESS = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

/**
 * The client's integrator (fee collector) index the harness configures.
 * Distinct from every fee collector wallet so the collector-guard tests
 * stay independent of the approval prerequisite.
 */
const TIER_MOVE_INTEGRATOR_INDEX = 768709;
const APPROVAL_EXPIRY = Date.now() + 365 * 24 * 60 * 60 * 1000;

/**
 * The approved-integrator row the harness reports for the collector the
 * tier move's prerequisite approval must cover (platform-cap fees, long
 * expiry — the shape a settled approval leaves behind).
 */
const TIER_MOVE_APPROVAL = {
  accountIndex: TIER_MOVE_INTEGRATOR_INDEX,
  name: 'MetaMask',
  maxPerpsTakerFee: 1000,
  maxPerpsMakerFee: 1000,
  maxSpotTakerFee: 0,
  maxSpotMakerFee: 0,
  approvalExpiry: APPROVAL_EXPIRY,
};

type TierMoveRecordLike = {
  version: number;
  status: string;
  notBefore?: number;
  attempts?: number;
};

const tick = async (): Promise<void> =>
  await new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Wait until the predicate holds, bounded across macrotask rounds.
 *
 * @param predicate - Completion check polled between rounds.
 */
const waitFor = async (
  predicate: () => boolean | Promise<boolean>,
): Promise<void> => {
  for (let i = 0; i < 200; i += 1) {
    if (await predicate()) {
      return;
    }
    await tick();
  }
  throw new Error('condition not met within the wait budget');
};

/**
 * Read an account's tier-move record from the test disk cache.
 *
 * @param infrastructure - Platform dependencies holding the disk cache.
 * @param key - Record key.
 * @returns The parsed record, or null when none is stored.
 */
const readRecord = async (
  infrastructure: MockInfrastructure,
  key = TIER_MOVE_KEY,
): Promise<TierMoveRecordLike | null> => {
  const raw = await infrastructure.diskCache.getItem(key);
  if (raw === null) {
    return null;
  }
  try {
    return JSON.parse(raw) as TierMoveRecordLike;
  } catch {
    // The flow under test owns malformed-record handling; the reader only
    // observes what it persists.
    return null;
  }
};

type TierMoveHarness = {
  built: BuiltProvider;
  infrastructure: MockInfrastructure;
  setFlag: (value: unknown) => void;
};

/**
 * Build a provider whose enabling conditions are served by a real
 * messenger, so the ensure's gating path is exercised end to end. The
 * move rides the SAME gate that registers the Lighter provider: the
 * client's local override, else the version-gated remote
 * `perpsLighterProviderEnabled` flag with a venue signer bridge.
 *
 * @param options - Harness overrides.
 * @param options.flag - The value the messenger serves under
 * `perpsLighterProviderEnabled`; omit for the enabled version-gated shape,
 * pass undefined explicitly for an absent flag.
 * @param options.validated - What the client's version validation returns
 * for a version-gated flag (default true).
 * @param options.localOverride - The client's local
 * `providerCredentials.lighter.enabled` override.
 * @param options.infrastructure - Platform dependencies override.
 * @param options.accountIndex - Venue account index the venue reports.
 * @param options.isTestnet - Network the provider targets.
 * @param options.integratorAccountIndex - The client's integrator account
 * index; `null` builds a provider with none configured, which the tier
 * move's approval prerequisite cannot satisfy. Defaults to the harness
 * collector.
 * @param options.approved - Whether the venue reports the account's
 * approval of the collector (default true).
 * @returns The built provider, its infrastructure, and a flag setter.
 */
const buildTierMoveProvider = (
  options: {
    flag?: unknown;
    validated?: boolean | undefined;
    localOverride?: boolean;
    infrastructure?: MockInfrastructure;
    accountIndex?: number;
    isTestnet?: boolean;
    integratorAccountIndex?: number | null;
    approved?: boolean;
  } = {},
): TierMoveHarness => {
  const infrastructure = options.infrastructure ?? createMockInfrastructure();
  // A version-gated value is only "on" when the client's validation says
  // so; the default client validates the default shape as enabled.
  const validated = 'validated' in options ? options.validated : true;
  (infrastructure.featureFlags.validateVersionGated as Mock).mockReturnValue(
    validated,
  );
  let flag: unknown = 'flag' in options ? options.flag : ENABLED_VERSION_GATED;
  const messenger = createPartiallyDelegatedMessenger({
    'RemoteFeatureFlagController:getState': () => ({
      remoteFeatureFlags:
        flag === undefined ? {} : { [FLAG_KEY]: flag as never },
      cacheTimestamp: 0,
    }),
  });
  const accountIndex = options.accountIndex ?? 28;
  const integratorAccountIndex =
    options.integratorAccountIndex === null
      ? undefined
      : (options.integratorAccountIndex ?? TIER_MOVE_INTEGRATOR_INDEX);
  const built = buildProvider({
    platformDependencies: infrastructure,
    messenger,
    registeredKey: REGISTERED_KEY,
    ...(options.localOverride ? { lighterEnabled: true } : {}),
    ...(options.isTestnet === undefined
      ? {}
      : { isTestnet: options.isTestnet }),
    ...(accountIndex === 28 ? {} : { configuredAccountIndex: accountIndex }),
    ...(integratorAccountIndex === undefined ? {} : { integratorAccountIndex }),
  });
  // The account row the tier move's approval prerequisite reads: approval
  // rows only when the harness's collector is configured and the account
  // has approved it.
  built.clientInstance.getAccountByIndex.mockResolvedValue({
    code: 200,
    accounts: [
      {
        ...ACCOUNT,
        index: accountIndex,
        ...(options.approved === false || integratorAccountIndex === undefined
          ? {}
          : {
              approvedIntegrators: [
                { ...TIER_MOVE_APPROVAL, accountIndex: integratorAccountIndex },
              ],
            }),
      },
    ],
  });
  return {
    built,
    infrastructure,
    setFlag: (value): void => {
      flag = value;
    },
  };
};

/**
 * Drive one signer setup to completion, which is where the tier move is
 * kicked from.
 *
 * @param built - Provider bundle under test.
 */
const runSetup = async (built: BuiltProvider): Promise<void> => {
  await built.provider.getOrders();
};

describe('Lighter MetaMask tier move', () => {
  describe('enabling gate', () => {
    it('does not run while the Lighter provider flag is absent', async () => {
      const { built, infrastructure } = buildTierMoveProvider({
        flag: undefined,
      });
      await runSetup(built);
      await tick();
      await tick();
      expect(built.clientInstance.changeAccountTier).not.toHaveBeenCalled();
      expect(built.clientInstance.getAccountLimits).not.toHaveBeenCalled();
      expect(await readRecord(infrastructure)).toBeNull();
    });

    it('does not run without a messenger or a local override', async () => {
      const built = buildProvider({ registeredKey: REGISTERED_KEY });
      await runSetup(built);
      await tick();
      await tick();
      expect(built.clientInstance.changeAccountTier).not.toHaveBeenCalled();
      expect(built.clientInstance.getAccountLimits).not.toHaveBeenCalled();
    });

    it('does not run on a plain boolean flag, like the registration gate', async () => {
      // `perpsLighterProviderEnabled` only enables through its
      // version-gated shape — the move mirrors the registration rule
      // exactly instead of inventing a looser one.
      const { built } = buildTierMoveProvider({ flag: true });
      await runSetup(built);
      await tick();
      await tick();
      expect(built.clientInstance.changeAccountTier).not.toHaveBeenCalled();
      expect(built.clientInstance.getAccountLimits).not.toHaveBeenCalled();
    });

    it('runs behind the version-gated flag only when the client validates it', async () => {
      const { built, infrastructure } = buildTierMoveProvider({
        validated: undefined,
      });
      // A misconfigured or overridden validation reads as off.
      await runSetup(built);
      await tick();
      await tick();
      expect(built.clientInstance.changeAccountTier).not.toHaveBeenCalled();

      (
        infrastructure.featureFlags.validateVersionGated as Mock
      ).mockReturnValue(true);
      built.fireReset();
      await runSetup(built);
      await waitFor(
        () => built.clientInstance.changeAccountTier.mock.calls.length === 1,
      );
      expect(built.clientInstance.changeAccountTier).toHaveBeenCalledWith(
        28,
        'auth-token',
        'metamask_base',
      );
    });

    it('runs on the client local override without any remote flag', async () => {
      const { built } = buildTierMoveProvider({
        localOverride: true,
        flag: undefined,
      });
      await runSetup(built);
      await waitFor(
        () => built.clientInstance.changeAccountTier.mock.calls.length === 1,
      );
      expect(built.clientInstance.changeAccountTier).toHaveBeenCalledWith(
        28,
        'auth-token',
        'metamask_base',
      );
    });

    it('does not run when the flag controller cannot be reached', async () => {
      // A messenger without the delegated flag action: every read throws,
      // and a thrown flag read stays off.
      const built = buildProvider({
        registeredKey: REGISTERED_KEY,
        messenger: createPartiallyDelegatedMessenger(),
      });
      await runSetup(built);
      await tick();
      await tick();
      expect(built.clientInstance.changeAccountTier).not.toHaveBeenCalled();
      expect(built.clientInstance.getAccountLimits).not.toHaveBeenCalled();
    });

    it('re-checks the enabling gate when the kicked run actually executes, and recovers the flow', async () => {
      const { built, infrastructure, setFlag } = buildTierMoveProvider();
      // The kick is scheduled during the setup while Lighter is enabled;
      // the run itself executes later and must honor a gate closed
      // meanwhile.
      await runSetup(built);
      setFlag(undefined);
      await tick();
      await tick();
      expect(built.clientInstance.changeAccountTier).not.toHaveBeenCalled();
      expect(built.clientInstance.getAccountLimits).not.toHaveBeenCalled();
      expect(await readRecord(infrastructure)).toBeNull();

      // A run that exits before its first await settles before the
      // in-flight latch is stored; the latch must not hold that settled
      // promise forever, or every later kick would dedupe into a no-op.
      setFlag(ENABLED_VERSION_GATED);
      built.fireReset();
      await runSetup(built);
      await waitFor(
        () => built.clientInstance.changeAccountTier.mock.calls.length === 1,
      );
      await waitFor(
        async () => (await readRecord(infrastructure))?.status === 'moved',
      );
    });

    it('does not latch the flow shut when a run exits before its first await on a dead session', async () => {
      const { built, infrastructure } = buildTierMoveProvider();
      const gate = createDeferred<void>();
      built.clientInstance.changeAccountTier.mockImplementationOnce(
        () => gate.promise as never,
      );
      await runSetup(built);
      await waitFor(
        () => built.clientInstance.changeAccountTier.mock.calls.length === 1,
      );
      // The run is parked; a wallet switch makes its continuation exit on
      // the session assert. The flow must stay usable afterwards.
      built.getUserAddressMock.mockReturnValue(SWITCHED_ADDRESS);
      gate.resolve(undefined);
      await tick();
      await tick();
      expect(await readRecord(infrastructure)).toBeNull();

      // Back to the original wallet: the move must run again.
      built.getUserAddressMock.mockReturnValue(ACCOUNT.l1Address);
      built.fireReset();
      await runSetup(built);
      await waitFor(
        () => built.clientInstance.changeAccountTier.mock.calls.length === 2,
      );
      await waitFor(
        async () => (await readRecord(infrastructure))?.status === 'moved',
      );
    });
  });

  describe('the move', () => {
    it('moves a Standard account with its auth token and refreshes the tier', async () => {
      const { built, infrastructure } = buildTierMoveProvider();
      built.clientInstance.getAccountLimits
        .mockResolvedValueOnce({
          code: 200,
          userTier: 'std',
          userTierName: 'standard',
          currentMakerFeeTick: 0,
          currentTakerFeeTick: 0,
        })
        .mockResolvedValue({
          code: 200,
          userTier: 'mm-base',
          userTierName: 'mm-base',
          currentMakerFeeTick: 50,
          currentTakerFeeTick: 50,
        });
      await runSetup(built);
      await waitFor(
        async () => (await readRecord(infrastructure))?.status === 'moved',
      );
      expect(
        built.clientInstance.changeAccountTier,
      ).toHaveBeenCalledExactlyOnceWith(28, 'auth-token', 'metamask_base');
      // The pre-move tier read and the post-acceptance forced refresh.
      expect(built.clientInstance.getAccountLimits).toHaveBeenCalledTimes(2);
      // The refreshed snapshot reports the moved tier at once.
      expect((await built.provider.getAccountState()).accountTier).toBe(
        'metamask_base',
      );
    });

    it('moves an account only once per persisted record', async () => {
      const { built, infrastructure } = buildTierMoveProvider();
      await runSetup(built);
      await waitFor(
        async () => (await readRecord(infrastructure))?.status === 'moved',
      );
      built.fireReset();
      await runSetup(built);
      await tick();
      await tick();
      expect(built.clientInstance.changeAccountTier).toHaveBeenCalledTimes(1);
      // No second session work either: the terminal record ends the flow
      // before the tier is read again, and an already-migrated account is
      // never asked for the approval on a wallet load.
      expect(built.clientInstance.getAccountLimits).toHaveBeenCalledTimes(2);
      expect(built.signPersonalMessageMock).not.toHaveBeenCalled();
      expect((await readRecord(infrastructure))?.status).toBe('moved');
    });

    it('a kick while a move is in flight never starts a second concurrent run', async () => {
      const { built, infrastructure } = buildTierMoveProvider();
      const gate = createDeferred<void>();
      built.clientInstance.changeAccountTier.mockImplementationOnce(
        () => gate.promise as never,
      );
      await runSetup(built);
      await waitFor(
        () => built.clientInstance.changeAccountTier.mock.calls.length === 1,
      );
      // A second session (signer reset) kicks while the first is parked.
      built.fireReset();
      await runSetup(built);
      await tick();
      expect(built.clientInstance.changeAccountTier).toHaveBeenCalledTimes(1);

      // The parked run's session is stale by now; its acceptance is
      // abandoned silently and the remembered kick runs the move again.
      gate.resolve(undefined);
      await waitFor(
        async () => (await readRecord(infrastructure))?.status === 'moved',
      );
      expect(built.clientInstance.changeAccountTier).toHaveBeenCalledTimes(2);

      // The remembered kick is one-shot: the settled record ends any
      // further run without another dispatch.
      built.fireReset();
      await runSetup(built);
      await tick();
      await tick();
      expect(built.clientInstance.changeAccountTier).toHaveBeenCalledTimes(2);
    });
  });

  describe('tier guards', () => {
    it.each(['plus', 'premium'] as const)(
      'never downgrades a %s account',
      async (tier) => {
        const { built, infrastructure } = buildTierMoveProvider();
        built.clientInstance.getAccountLimits.mockResolvedValue({
          code: 200,
          userTier: tier,
          userTierName: tier,
          currentMakerFeeTick: 50,
          currentTakerFeeTick: 50,
        });
        await runSetup(built);
        await waitFor(
          async () => (await readRecord(infrastructure))?.status === 'skipped',
        );
        expect(built.clientInstance.changeAccountTier).not.toHaveBeenCalled();
        // The skip is terminal: a later session does not read the tier
        // again, and the approval is never asked for a higher tier.
        expect(built.signPersonalMessageMock).not.toHaveBeenCalled();
        built.fireReset();
        await runSetup(built);
        await tick();
        await tick();
        expect(built.clientInstance.getAccountLimits).toHaveBeenCalledTimes(1);
        expect(built.signPersonalMessageMock).not.toHaveBeenCalled();
      },
    );

    it('skips an account already on the MetaMask Base tier', async () => {
      const { built, infrastructure } = buildTierMoveProvider();
      built.clientInstance.getAccountLimits.mockResolvedValue({
        code: 200,
        userTier: 'mm-base',
        userTierName: 'mm-base',
        currentMakerFeeTick: 50,
        currentTakerFeeTick: 50,
      });
      await runSetup(built);
      await waitFor(
        async () => (await readRecord(infrastructure))?.status === 'skipped',
      );
      expect(built.clientInstance.changeAccountTier).not.toHaveBeenCalled();
    });

    it('reads a malformed persisted record as absent and re-derives from the live tier', async () => {
      const { built, infrastructure } = buildTierMoveProvider();
      // Unparseable.
      await infrastructure.diskCache.setItem(TIER_MOVE_KEY, 'not-json{');
      await runSetup(built);
      await waitFor(
        async () => (await readRecord(infrastructure))?.status === 'moved',
      );
      expect(built.clientInstance.changeAccountTier).toHaveBeenCalledTimes(1);

      // Parseable but not a record this flow wrote.
      await infrastructure.diskCache.setItem(
        TIER_MOVE_KEY,
        JSON.stringify({ version: 2, status: 'moved' }),
      );
      built.fireReset();
      await runSetup(built);
      await waitFor(
        () => built.clientInstance.changeAccountTier.mock.calls.length === 2,
      );
      expect((await readRecord(infrastructure))?.status).toBe('moved');
    });

    it('postpones an undetermined tier instead of guessing', async () => {
      const { built, infrastructure } = buildTierMoveProvider();
      built.clientInstance.getAccountLimits.mockRejectedValue(
        new Error('venue down'),
      );
      const before = Date.now();
      await runSetup(built);
      await waitFor(
        async () => (await readRecord(infrastructure))?.status === 'postponed',
      );
      const record = await readRecord(infrastructure);
      expect(record?.attempts).toBe(1);
      expect(record?.notBefore).toBeGreaterThanOrEqual(
        before + LIGHTER_TIER_MOVE_CONFIG.RetryBaseDelayMs,
      );
      expect(built.clientInstance.changeAccountTier).not.toHaveBeenCalled();
      // An undetermined tier is not a failure of the move: nothing to report.
      expect(getLoggerErrorMock(infrastructure)).not.toHaveBeenCalled();
    });

    it('postpones an unmapped tier name instead of guessing', async () => {
      const { built, infrastructure } = buildTierMoveProvider();
      built.clientInstance.getAccountLimits.mockResolvedValue({
        code: 200,
        userTierName: 'weird_tier',
        currentMakerFeeTick: 5,
        currentTakerFeeTick: 5,
      });
      await runSetup(built);
      await waitFor(
        async () => (await readRecord(infrastructure))?.status === 'postponed',
      );
      expect(built.clientInstance.changeAccountTier).not.toHaveBeenCalled();
      expect(getLoggerErrorMock(infrastructure)).not.toHaveBeenCalled();
    });

    it('postpones an account still reported under the retired tier value', async () => {
      // The tier value this integration sent before is not a tier name
      // the venue reports for an account this client maps; until an
      // account reads back under a mapped name, the move must not act.
      const { built, infrastructure } = buildTierMoveProvider();
      built.clientInstance.getAccountLimits.mockResolvedValue({
        code: 200,
        userTier: 'metamask',
        userTierName: 'metamask',
        currentMakerFeeTick: 50,
        currentTakerFeeTick: 50,
      });
      await runSetup(built);
      await waitFor(
        async () => (await readRecord(infrastructure))?.status === 'postponed',
      );
      expect(built.clientInstance.changeAccountTier).not.toHaveBeenCalled();
      expect(getLoggerErrorMock(infrastructure)).not.toHaveBeenCalled();
    });

    it('postpones instead of moving on a cached tier when the fresh read fails', async () => {
      // This endpoint also moves accounts down, so the pre-dispatch tier
      // read is forced fresh: an unavailable refresh must not reuse a
      // cached Standard result and dispatch over a tier the account may
      // have left.
      const { built, infrastructure } = buildTierMoveProvider();
      // First session: the venue is down, so the move postpones without a
      // tier snapshot.
      built.clientInstance.getAccountLimits.mockRejectedValue(
        new Error('venue down'),
      );
      await runSetup(built);
      await waitFor(
        async () => (await readRecord(infrastructure))?.status === 'postponed',
      );
      // A quiet moment warms the tier cache through a normal account read;
      // the read sees no approval yet, so confirming one later cannot
      // pre-empt this scenario.
      built.clientInstance.getAccountLimits.mockResolvedValue({
        code: 200,
        userTier: 'std',
        userTierName: 'standard',
        currentMakerFeeTick: 0,
        currentTakerFeeTick: 0,
      });
      built.clientInstance.getAccountByIndex.mockResolvedValue({
        code: 200,
        accounts: [{ ...ACCOUNT }],
      });
      await built.provider.getAccountState();
      // The venue goes down again and the postponed attempt matures.
      built.clientInstance.getAccountLimits.mockRejectedValue(
        new Error('venue down'),
      );
      await infrastructure.diskCache.setItem(
        TIER_MOVE_KEY,
        JSON.stringify({
          version: 1,
          status: 'postponed',
          notBefore: Date.now() - 1,
          attempts: 1,
        }),
      );
      built.fireReset();
      await runSetup(built);
      await tick();
      await tick();
      expect(built.clientInstance.changeAccountTier).not.toHaveBeenCalled();
      const record = await readRecord(infrastructure);
      expect(record?.status).toBe('postponed');
      expect(record?.attempts).toBe(2);
      // A failed fresh read is not a failure of the move: nothing to
      // report.
      expect(getLoggerErrorMock(infrastructure)).not.toHaveBeenCalled();
    });
  });

  describe('integrator approval prerequisite', () => {
    it('moves without a signature when the approval already covers the collector', async () => {
      const { built, infrastructure } = buildTierMoveProvider();
      await runSetup(built);
      await waitFor(
        async () => (await readRecord(infrastructure))?.status === 'moved',
      );
      expect(built.clientInstance.changeAccountTier).toHaveBeenCalledTimes(1);
      // An already-covered account skips the approval flow entirely: no
      // signature and no ApproveIntegrator dispatch.
      expect(built.signPersonalMessageMock).not.toHaveBeenCalled();
      const approvalCalls = built.calls.filter((call) =>
        ['_getApproveIntegratorTransaction', '_signApproveIntegrator'].includes(
          call.function,
        ),
      );
      expect(approvalCalls).toHaveLength(0);
    });

    it('asks a fresh Standard account for the approval and moves it without the pre-trade session', async () => {
      const { built, infrastructure } = buildTierMoveProvider({
        approved: false,
      });
      // The approval signature parks until the venue can confirm it.
      let confirmApproval: (() => void) | undefined;
      const signatureGate = new Promise<void>((resolve) => {
        confirmApproval = resolve;
      });
      built.signPersonalMessageMock.mockImplementationOnce(() =>
        signatureGate.then(() => `0x${'cd'.repeat(65)}`),
      );
      await runSetup(built);
      // The move deferred on the unconfirmed approval and ASKED for it: the
      // signature request is the setup's, with no pre-trade session.
      await waitFor(
        () => built.signPersonalMessageMock.mock.calls.length === 1,
      );
      // The venue confirms the approval once the signature lands.
      built.clientInstance.getAccountByIndex.mockResolvedValue({
        code: 200,
        accounts: [{ ...ACCOUNT, approvedIntegrators: [TIER_MOVE_APPROVAL] }],
      });
      confirmApproval?.();
      await waitFor(
        async () => (await readRecord(infrastructure))?.status === 'moved',
      );
      expect(built.clientInstance.changeAccountTier).toHaveBeenCalledTimes(1);
      expect(built.signPersonalMessageMock).toHaveBeenCalledTimes(1);
    });

    it('re-kicks the deferred move when an account read confirms the approval', async () => {
      const { built, infrastructure } = buildTierMoveProvider({
        approved: false,
      });
      await runSetup(built);
      // The move deferred on the unconfirmed approval and asked for it; the
      // signature landed but the venue's confirm read still reports the
      // old list, so nothing re-kicks yet.
      await waitFor(
        () => built.signPersonalMessageMock.mock.calls.length === 1,
      );
      await tick();
      await tick();
      expect(built.clientInstance.changeAccountTier).not.toHaveBeenCalled();
      expect(await readRecord(infrastructure)).toBeNull();

      // A normal account read then confirms the approval — no pre-trade
      // preparation in between: the transition re-kicks the deferred move
      // in the same session.
      built.clientInstance.getAccountByIndex.mockResolvedValue({
        code: 200,
        accounts: [{ ...ACCOUNT, approvedIntegrators: [TIER_MOVE_APPROVAL] }],
      });
      await built.provider.getAccountState();
      await waitFor(
        () => built.clientInstance.changeAccountTier.mock.calls.length === 1,
      );
      await waitFor(
        async () => (await readRecord(infrastructure))?.status === 'moved',
      );
      // The whole flow signed exactly once: the read started no signature.
      expect(built.signPersonalMessageMock).toHaveBeenCalledTimes(1);
    });

    it('never sets up a signer when a passive read confirms the approval on a cold session', async () => {
      // A fresh device: the account already approved the collector
      // elsewhere, and the user only opens the account view. The read
      // records the approval, and the re-kicked move must not mint an auth
      // token through a key setup (or its ChangePubKey signature).
      const { built, infrastructure } = buildTierMoveProvider();
      await built.provider.getAccountState();
      await tick();
      await tick();
      await tick();
      expect(
        built.calls.some((call) => call.function === '_createClient'),
      ).toBe(false);
      expect(built.signPersonalMessageMock).not.toHaveBeenCalled();
      expect(built.clientInstance.getAccountLimits).not.toHaveBeenCalled();
      expect(built.clientInstance.changeAccountTier).not.toHaveBeenCalled();
      expect(await readRecord(infrastructure)).toBeNull();

      // Once the session's own setup readies the key, the move runs.
      await runSetup(built);
      await waitFor(
        async () => (await readRecord(infrastructure))?.status === 'moved',
      );
      expect(built.clientInstance.changeAccountTier).toHaveBeenCalledTimes(1);
    });

    it('an order does not wait when no move is on its way', async () => {
      // The approval is refused by the venue's slot limit, so the setup's
      // ask ends without a prompt and nothing is in flight: the order must
      // not pay the bounded wait.
      const { built } = buildTierMoveProvider({ approved: false });
      built.clientInstance.getAccountByIndex.mockResolvedValue({
        code: 200,
        accounts: [
          {
            ...ACCOUNT,
            approvedIntegrators: [1, 2, 3, 4].map((index) => ({
              ...TIER_MOVE_APPROVAL,
              accountIndex: 700000 + index,
            })),
          },
        ],
      });
      await runSetup(built);
      await tick();
      await tick();
      await tick();
      vi.useFakeTimers();
      try {
        let settled = false;
        const pending = built.provider
          .placeOrder({
            symbol: 'BTC',
            isBuy: true,
            orderType: 'market',
            size: '0.001',
          })
          .finally(() => {
            settled = true;
          });
        await vi.advanceTimersByTimeAsync(1_000);
        expect(settled).toBe(true);
        expect((await pending).success).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not re-ask a declined approval on the next setup, and the order goes out integrator-less', async () => {
      const { built, infrastructure } = buildTierMoveProvider({
        approved: false,
      });
      built.signPersonalMessageMock.mockRejectedValueOnce(
        new Error('user rejected the request'),
      );
      await runSetup(built);
      await waitFor(
        () => built.signPersonalMessageMock.mock.calls.length === 1,
      );
      await tick();
      await tick();
      // A declined signature is the user's call: nothing reported, the
      // move stays deferred, nothing persisted.
      expect(built.clientInstance.changeAccountTier).not.toHaveBeenCalled();
      expect(await readRecord(infrastructure)).toBeNull();
      expect(getLoggerErrorMock(infrastructure)).not.toHaveBeenCalled();

      // The next setup does not prompt again this session.
      built.fireReset();
      await runSetup(built);
      await tick();
      await tick();
      expect(built.signPersonalMessageMock).toHaveBeenCalledTimes(1);

      // The order proceeds integrator-less, which the Standard tier the
      // account is still on accepts.
      const result = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'market',
        size: '0.001',
      });
      expect(result.success).toBe(true);
      const creates = built.calls.filter(
        (call) => call.function === '_signCreateOrder',
      );
      expect(creates).toHaveLength(1);
      const params = creates[0].params as unknown[];
      expect(params).toHaveLength(12);
    });

    it('reports the setup approval failure and keeps the move deferred', async () => {
      const { built, infrastructure } = buildTierMoveProvider({
        approved: false,
      });
      built.signPersonalMessageMock.mockRejectedValueOnce(
        new Error('venue unreachable'),
      );
      await runSetup(built);
      await waitFor(
        () => built.signPersonalMessageMock.mock.calls.length === 1,
      );
      await tick();
      await tick();
      // The failure reports under the approval's action tag; the move
      // stays deferred with nothing persisted.
      const errorLogs = getLoggerErrorMock(infrastructure).mock.calls;
      expect(errorLogs).toHaveLength(1);
      const [, options] = errorLogs[0] as unknown as [
        Error,
        {
          tags?: Record<string, string | number>;
          context?: { data: Record<string, unknown> };
        },
      ];
      expect(options.tags?.action).toBe('integrator_approval');
      expect(options.context?.data).toMatchObject({ accountIndex: 28 });
      expect(await readRecord(infrastructure)).toBeNull();

      // A failed attempt is remembered: the next setup does not prompt.
      built.fireReset();
      await runSetup(built);
      await tick();
      await tick();
      expect(built.signPersonalMessageMock).toHaveBeenCalledTimes(1);
    });

    it('the first order waits for the move and signs with its integrator', async () => {
      const { built, infrastructure } = buildTierMoveProvider({
        approved: false,
      });
      let releaseSignature: (() => void) | undefined;
      const signatureGate = new Promise<void>((resolve) => {
        releaseSignature = resolve;
      });
      built.signPersonalMessageMock.mockImplementationOnce(() =>
        signatureGate.then(() => `0x${'cd'.repeat(65)}`),
      );
      await runSetup(built);
      await waitFor(
        () => built.signPersonalMessageMock.mock.calls.length === 1,
      );
      // The venue reports the moved tier from the ACCEPTANCE on.
      built.clientInstance.changeAccountTier.mockImplementationOnce(
        async () => {
          built.clientInstance.getAccountLimits.mockResolvedValue({
            code: 200,
            userTier: 'mm-base',
            userTierName: 'mm-base',
            currentMakerFeeTick: 50,
            currentTakerFeeTick: 50,
          });
        },
      );
      // The placement starts while the approval signature is parked.
      const pending = built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'market',
        size: '0.001',
      });
      // The approval is confirmed and the signature lands; the move
      // follows the approval, and the order's bounded wait joins it.
      built.clientInstance.getAccountByIndex.mockResolvedValue({
        code: 200,
        accounts: [{ ...ACCOUNT, approvedIntegrators: [TIER_MOVE_APPROVAL] }],
      });
      releaseSignature?.();
      const result = await pending;
      expect(result.success).toBe(true);
      const creates = built.calls.filter(
        (call) => call.function === '_signCreateOrder',
      );
      expect(creates).toHaveLength(1);
      const params = creates[0].params as unknown[];
      expect(params[12]).toBe(TIER_MOVE_INTEGRATOR_INDEX);
      expect(params[13]).toBe(LIGHTER_INTEGRATOR_DEFAULT_FEE_TICKS);
      expect(params[14]).toBe(LIGHTER_INTEGRATOR_DEFAULT_FEE_TICKS);
      await waitFor(
        async () => (await readRecord(infrastructure))?.status === 'moved',
      );
    });

    it('an order proceeds integrator-less when the move does not land in time', async () => {
      const { built } = buildTierMoveProvider({
        approved: false,
      });
      // The move defers on the unconfirmed approval and asks for it; the
      // approval run then parks reading the account's approvals and never
      // finishes, so the move cannot land — while the setup itself
      // completes and no signature is ever requested.
      built.clientInstance.getAccountByIndex
        .mockResolvedValueOnce({
          code: 200,
          accounts: [{ ...ACCOUNT }],
        })
        .mockImplementation(() => new Promise<never>(() => undefined));
      await runSetup(built);
      await tick();
      await tick();
      expect(built.signPersonalMessageMock).not.toHaveBeenCalled();
      // The order's bounded wait times out instead of waiting forever, and
      // the order proceeds integrator-less — valid on the Standard tier.
      vi.useFakeTimers();
      try {
        const pending = built.provider.placeOrder({
          symbol: 'BTC',
          isBuy: true,
          orderType: 'market',
          size: '0.001',
        });
        await vi.advanceTimersByTimeAsync(
          LIGHTER_TIER_MOVE_ORDER_WAIT_MS + 1_000,
        );
        const result = await pending;
        expect(result.success).toBe(true);
        const creates = built.calls.filter(
          (call) => call.function === '_signCreateOrder',
        );
        expect(creates).toHaveLength(1);
        const params = creates[0].params as unknown[];
        expect(params).toHaveLength(12);
      } finally {
        vi.useRealTimers();
      }
    });

    it('dispatches nothing for the old account when the wallet switches mid-approval', async () => {
      const { built, infrastructure } = buildTierMoveProvider({
        approved: false,
      });
      let releaseSignature: (() => void) | undefined;
      const signatureGate = new Promise<void>((resolve) => {
        releaseSignature = resolve;
      });
      built.signPersonalMessageMock.mockImplementationOnce(() =>
        signatureGate.then(() => `0x${'cd'.repeat(65)}`),
      );
      await runSetup(built);
      await waitFor(
        () => built.signPersonalMessageMock.mock.calls.length === 1,
      );
      // The wallet switches while the approval signature is parked.
      built.getUserAddressMock.mockReturnValue(SWITCHED_ADDRESS);
      built.fireReset();
      releaseSignature?.();
      await tick();
      await tick();
      await tick();
      // Nothing was dispatched or recorded for the account the signature
      // belonged to.
      expect(built.clientInstance.changeAccountTier).not.toHaveBeenCalled();
      expect(await readRecord(infrastructure)).toBeNull();
    });

    it('defers the move while no integrator is configured for the client', async () => {
      const { built, infrastructure } = buildTierMoveProvider({
        integratorAccountIndex: null,
      });
      await runSetup(built);
      await tick();
      await tick();
      // The tier was still read; only the tier change waits.
      expect(built.clientInstance.getAccountLimits).toHaveBeenCalledTimes(1);
      expect(built.clientInstance.changeAccountTier).not.toHaveBeenCalled();
      // No collector configured: nothing to approve and nothing persisted.
      expect(await readRecord(infrastructure)).toBeNull();
      expect(built.signPersonalMessageMock).not.toHaveBeenCalled();
      expect(getLoggerErrorMock(infrastructure)).not.toHaveBeenCalled();
    });
  });

  describe('fee collector guard', () => {
    it.each(
      Object.entries(LIGHTER_FEE_COLLECTOR_ACCOUNT_INDEXES) as [
        keyof typeof LIGHTER_FEE_COLLECTOR_ACCOUNT_INDEXES,
        number,
      ][],
    )('never moves the %s fee collector account %i', async (_client, index) => {
      const { built, infrastructure } = buildTierMoveProvider({
        accountIndex: index,
      });
      await runSetup(built);
      await waitFor(
        async () =>
          (await readRecord(infrastructure, `lighterTierMove:testnet:${index}`))
            ?.status === 'skipped',
      );
      expect(built.clientInstance.changeAccountTier).not.toHaveBeenCalled();
      // The skip is decided before any tier read or token mint.
      expect(built.clientInstance.getAccountLimits).not.toHaveBeenCalled();
    });

    it('guards every client collector on every network', async () => {
      // The guard is the UNION of every client's fee collector, not the
      // running client's entry: a collector wallet may connect through any
      // client (e.g. someone opening the mobile fee wallet in Terminal).
      const { built } = buildTierMoveProvider({
        accountIndex: LIGHTER_FEE_COLLECTOR_ACCOUNT_INDEXES.mobile,
        isTestnet: false,
      });
      await runSetup(built);
      await tick();
      await tick();
      expect(built.clientInstance.changeAccountTier).not.toHaveBeenCalled();
    });

    it('moves a regular account whose index is not on the skip list', async () => {
      const { built, infrastructure } = buildTierMoveProvider({
        accountIndex: 768704,
      });
      await runSetup(built);
      await waitFor(
        async () =>
          (await readRecord(infrastructure, 'lighterTierMove:testnet:768704'))
            ?.status === 'moved',
      );
      expect(built.clientInstance.changeAccountTier).toHaveBeenCalledTimes(1);
    });
  });

  describe('failure handling', () => {
    it('holds a day after a venue refusal and reports it without the token', async () => {
      const { built, infrastructure } = buildTierMoveProvider();
      built.clientInstance.changeAccountTier.mockRejectedValueOnce(
        new LighterApiError('tier change not permitted', 400, 400),
      );
      const before = Date.now();
      await runSetup(built);
      await waitFor(
        async () => (await readRecord(infrastructure))?.status === 'postponed',
      );
      const record = await readRecord(infrastructure);
      expect(record?.attempts).toBe(1);
      expect(record?.notBefore).toBeGreaterThanOrEqual(
        before + LIGHTER_TIER_MOVE_CONFIG.ClientErrorHoldMs,
      );
      const errorLogs = getLoggerErrorMock(infrastructure).mock.calls;
      expect(errorLogs).toHaveLength(1);
      const [, options] = errorLogs[0] as unknown as [
        Error,
        {
          tags?: Record<string, string | number>;
          context?: { data: Record<string, unknown> };
        },
      ];
      expect(options.tags?.action).toBe('account_tier_change');
      expect(options.tags?.operation).toBe('connection_management');
      expect(options.context?.data).toMatchObject({ accountIndex: 28 });
      // The auth token must never reach the error report.
      expect(JSON.stringify(errorLogs)).not.toContain('auth-token');
    });

    it('backs off transient failures and retries after the backoff matures', async () => {
      const { built, infrastructure } = buildTierMoveProvider();
      built.clientInstance.changeAccountTier.mockRejectedValueOnce(
        new Error('network unreachable'),
      );
      const before = Date.now();
      await runSetup(built);
      await waitFor(
        async () => (await readRecord(infrastructure))?.attempts === 1,
      );
      const first = await readRecord(infrastructure);
      expect(first?.notBefore).toBeGreaterThanOrEqual(
        before + LIGHTER_TIER_MOVE_CONFIG.RetryBaseDelayMs,
      );
      expect(first?.notBefore).toBeLessThanOrEqual(
        Date.now() + LIGHTER_TIER_MOVE_CONFIG.RetryBaseDelayMs,
      );
      expect(getLoggerErrorMock(infrastructure)).toHaveBeenCalledTimes(1);

      // A matured postpone retries; the backoff doubles per postpone.
      await infrastructure.diskCache.setItem(
        TIER_MOVE_KEY,
        JSON.stringify({
          version: 1,
          status: 'postponed',
          notBefore: Date.now() - 1,
          attempts: 2,
        }),
      );
      built.clientInstance.changeAccountTier.mockRejectedValueOnce(
        new Error('network unreachable'),
      );
      built.fireReset();
      const beforeRetry = Date.now();
      await runSetup(built);
      await waitFor(
        async () => (await readRecord(infrastructure))?.attempts === 3,
      );
      const second = await readRecord(infrastructure);
      expect(second?.notBefore).toBeGreaterThanOrEqual(
        beforeRetry + LIGHTER_TIER_MOVE_CONFIG.RetryBaseDelayMs * 4,
      );
      expect(built.clientInstance.changeAccountTier).toHaveBeenCalledTimes(2);

      // The growth is capped at the day-long hold: 2^11 base steps exceed
      // it, so the postpone is the cap itself.
      await infrastructure.diskCache.setItem(
        TIER_MOVE_KEY,
        JSON.stringify({
          version: 1,
          status: 'postponed',
          notBefore: Date.now() - 1,
          attempts: 11,
        }),
      );
      built.clientInstance.changeAccountTier.mockRejectedValueOnce(
        new Error('network unreachable'),
      );
      built.fireReset();
      await runSetup(built);
      await waitFor(
        async () => (await readRecord(infrastructure))?.attempts === 12,
      );
      const capped = await readRecord(infrastructure);
      expect(capped?.notBefore).toBeGreaterThanOrEqual(
        Date.now() - 1_000 + LIGHTER_TIER_MOVE_CONFIG.RetryMaxDelayMs,
      );
      expect(capped?.notBefore).toBeLessThanOrEqual(
        Date.now() + LIGHTER_TIER_MOVE_CONFIG.RetryMaxDelayMs,
      );
    });

    it('aborts silently when the wallet switches while the move is in flight', async () => {
      const { built, infrastructure } = buildTierMoveProvider();
      const gate = createDeferred<void>();
      built.clientInstance.changeAccountTier.mockImplementationOnce(
        () => gate.promise as never,
      );
      await runSetup(built);
      await waitFor(
        () => built.clientInstance.changeAccountTier.mock.calls.length === 1,
      );
      built.getUserAddressMock.mockReturnValue(SWITCHED_ADDRESS);
      gate.resolve(undefined);
      await tick();
      await tick();
      // Nothing was recorded for the abandoned session, and nothing was
      // reported: the wallet that moved on owns no stale outcome.
      expect(await readRecord(infrastructure)).toBeNull();
      expect(getLoggerErrorMock(infrastructure)).not.toHaveBeenCalled();
      expect(built.clientInstance.getAccountLimits).toHaveBeenCalledTimes(1);
    });

    it('never blocks or fails trading while the move is in flight', async () => {
      const { built, infrastructure } = buildTierMoveProvider();
      const gate = createDeferred<void>();
      built.clientInstance.changeAccountTier.mockImplementationOnce(
        () => gate.promise as never,
      );
      // The trading read resolves while the move is parked on the venue.
      await runSetup(built);
      await waitFor(
        () => built.clientInstance.changeAccountTier.mock.calls.length === 1,
      );
      expect(await built.provider.isReadyToTrade()).toMatchObject({
        ready: true,
      });
      gate.reject(new Error('venue exploded'));
      await waitFor(
        async () => (await readRecord(infrastructure))?.status === 'postponed',
      );
      // The failure stayed inside the ensure: postponed and reported.
      expect(getLoggerErrorMock(infrastructure)).toHaveBeenCalledTimes(1);
    });
  });

  describe('endpoint budget', () => {
    it('stops dispatching at the endpoint budget and waits out the window', async () => {
      const { built, infrastructure } = buildTierMoveProvider();
      const gates: Deferred<void>[] = [];
      built.clientInstance.changeAccountTier.mockImplementation(() => {
        const gate = createDeferred<void>();
        gates.push(gate);
        return gate.promise as never;
      });
      // Each run settles its tier work before the next cycle re-arms the
      // flow. Every run's pre-dispatch tier read is forced fresh, so each
      // cycle reads the tier twice (pre-check plus the forced refresh
      // after the acceptance).
      for (let dispatched = 1; dispatched <= 8; dispatched += 1) {
        built.fireReset();
        await runSetup(built);
        await waitFor(
          () =>
            built.clientInstance.changeAccountTier.mock.calls.length ===
            dispatched,
        );
        gates.at(-1)?.resolve();
        await waitFor(
          () =>
            built.clientInstance.getAccountLimits.mock.calls.length ===
            dispatched * 2,
        );
        await infrastructure.diskCache.removeItem(TIER_MOVE_KEY);
      }

      // The ninth attempt waits out the budget window instead of calling
      // the endpoint a ninth time.
      built.fireReset();
      await runSetup(built);
      await waitFor(
        async () => (await readRecord(infrastructure))?.status === 'postponed',
      );
      expect(built.clientInstance.changeAccountTier).toHaveBeenCalledTimes(8);
      // The budget postpone precedes the tier read: no ninth read either.
      expect(built.clientInstance.getAccountLimits).toHaveBeenCalledTimes(16);
      const raw = await infrastructure.diskCache.getItem(TIER_MOVE_KEY);
      expect(raw).not.toBeNull();
      const record = JSON.parse(raw as string) as TierMoveRecordLike;
      expect(record.attempts).toBe(0);
      const waitMs = (record.notBefore as number) - Date.now();
      expect(waitMs).toBeGreaterThan(0);
      expect(waitMs).toBeLessThanOrEqual(
        LIGHTER_TIER_MOVE_CONFIG.BudgetWindowMs,
      );
    });
  });
});
