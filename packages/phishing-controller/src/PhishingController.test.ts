import type { AddressBookControllerState } from '@metamask/address-book-controller';
import { deriveStateFromMetadata } from '@metamask/base-controller';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import {
  TransactionStatus,
  TransactionType,
} from '@metamask/transaction-controller';
import type { TransactionControllerState } from '@metamask/transaction-controller';
import { strict as assert } from 'assert';
import nock from 'nock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import {
  createMockStateChangePayload,
  createMockTransaction,
  formatHostnameToUrl,
  TEST_ADDRESSES,
} from '../tests/utils.js';
import {
  ListNames,
  METAMASK_HOTLIST_DIFF_FILE,
  METAMASK_STALELIST_FILE,
  PhishingController,
  PHISHING_CONFIG_BASE_URL,
  CLIENT_SIDE_DETECION_BASE_URL,
  C2_DOMAIN_BLOCKLIST_ENDPOINT,
  PHISHING_DETECTION_BASE_URL,
  PHISHING_DETECTION_SCAN_ENDPOINT,
  PHISHING_DETECTION_BULK_SCAN_ENDPOINT,
  SECURITY_ALERTS_BASE_URL,
  ADDRESS_SCAN_ENDPOINT,
  APPROVALS_ENDPOINT,
} from './PhishingController.js';
import type {
  PhishingControllerOptions,
  BulkPhishingDetectionScanResponse,
  PhishingControllerMessenger,
} from './PhishingController.js';
import { RequestSourceFlow, RequestSourcePlatform } from './request-source.js';
import type {
  PhishingDetectionScanResult,
  AddressScanResult,
} from './types.js';
import {
  PhishingDetectorResultType,
  RecommendedAction,
  AddressScanResultType,
  ApprovalResultType,
  ApprovalFeatureType,
} from './types.js';
import { getHostnameFromUrl } from './utils.js';

const controllerName = 'PhishingController';

type AllPhishingControllerActions =
  MessengerActions<PhishingControllerMessenger>;

type AllPhishingControllerEvents = MessengerEvents<PhishingControllerMessenger>;

type RootMessenger = Messenger<
  MockAnyNamespace,
  AllPhishingControllerActions,
  AllPhishingControllerEvents,
  RootMessenger
>;

type SetupMessengerOptions = {
  transactionControllerState?: TransactionControllerState;
  addressBookControllerState?: AddressBookControllerState;
};

function getDefaultTransactionControllerState(): TransactionControllerState {
  return {
    transactions: [],
    transactionBatches: [],
    batchTransactionCounts: {},
    methodData: {},
    lastFetchedBlockNumbers: {},
    submitHistory: [],
  };
}

function getDefaultAddressBookControllerState(): AddressBookControllerState {
  return {
    addressBook: {},
  };
}

/**
 * Creates and returns a root messenger for testing
 *
 * @returns A messenger instance
 */
function getRootMessenger(): RootMessenger {
  return new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
}

/**
 * Constructs a messenger for use in PhishingController tests.
 *
 * @param options - Options for the test messenger.
 * @param options.transactionControllerState - Initial transaction controller state.
 * @param options.addressBookControllerState - Initial address book controller state.
 * @returns A messenger and the root messenger.
 */
function setupMessenger(options: SetupMessengerOptions = {}): {
  messenger: PhishingControllerMessenger;
  rootMessenger: RootMessenger;
  setTransactionControllerState: (state: TransactionControllerState) => void;
  setAddressBookControllerState: (state: AddressBookControllerState) => void;
} {
  const {
    transactionControllerState:
      initialTransactionControllerState = getDefaultTransactionControllerState(),
    addressBookControllerState:
      initialAddressBookControllerState = getDefaultAddressBookControllerState(),
  } = options;
  const rootMessenger = getRootMessenger();
  let transactionControllerState = initialTransactionControllerState;
  let addressBookControllerState = initialAddressBookControllerState;

  const messenger = new Messenger<
    typeof controllerName,
    AllPhishingControllerActions,
    AllPhishingControllerEvents,
    RootMessenger
  >({
    namespace: controllerName,
    parent: rootMessenger,
  });

  rootMessenger.delegate({
    actions: [
      'AddressBookController:getState',
      'TransactionController:getState',
    ],
    events: [
      'AddressBookController:stateChange',

      'TransactionController:stateChange',
    ],
    messenger,
  });

  rootMessenger.registerActionHandler(
    'TransactionController:getState',
    () => transactionControllerState,
  );
  rootMessenger.registerActionHandler(
    'AddressBookController:getState',
    () => addressBookControllerState,
  );

  return {
    messenger,
    rootMessenger,
    setTransactionControllerState: (
      state: TransactionControllerState,
    ): void => {
      transactionControllerState = state;
    },
    setAddressBookControllerState: (
      state: AddressBookControllerState,
    ): void => {
      addressBookControllerState = state;
    },
  };
}

/**
 * Construct a Phishing Controller with the given options if any.
 *
 * @param options - The Phishing Controller options.
 * @returns The constructed Phishing Controller.
 */
function getPhishingController(options?: Partial<PhishingControllerOptions>): {
  controller: PhishingController;
  rootMessenger: RootMessenger;
} {
  const { messenger, rootMessenger } = setupMessenger();
  const controller = new PhishingController({
    messenger,
    ...options,
  });
  return { controller, rootMessenger };
}

describe('PhishingController', () => {
  afterEach(() => {
    vi.useRealTimers();
    nock.cleanAll();
  });

  it('should have no default phishing lists', () => {
    const { controller } = getPhishingController();
    expect(controller.state.phishingLists).toStrictEqual([]);
  });

  it('should default to an empty whitelist', () => {
    const { controller } = getPhishingController();
    expect(controller.state.whitelist).toStrictEqual([]);
  });
  it('should return false if the hostname is in the whitelist', async () => {
    const whitelistedHostname = 'example.com';

    const { rootMessenger } = getPhishingController();
    rootMessenger.call(
      'PhishingController:bypass',
      formatHostnameToUrl(whitelistedHostname),
    );
    const result = rootMessenger.call(
      'PhishingController:testOrigin',
      whitelistedHostname,
    );

    expect(result).toMatchObject({
      result: false,
      type: PhishingDetectorResultType.All,
    });
  });
  it('should return false if the URL is in the whitelist', async () => {
    const whitelistedHostname = 'example.com';

    const { rootMessenger } = getPhishingController();
    rootMessenger.call(
      'PhishingController:bypass',
      formatHostnameToUrl(whitelistedHostname),
    );
    const result = rootMessenger.call(
      'PhishingController:testOrigin',
      `https://${whitelistedHostname}/path`,
    );

    expect(result).toMatchObject({
      result: false,
      type: PhishingDetectorResultType.All,
    });
  });

  it('returns false if the URL is in the whitelistPaths', async () => {
    const whitelistedURL = 'https://example.com/path';

    const { rootMessenger } = getPhishingController();
    rootMessenger.call('PhishingController:bypass', whitelistedURL);
    const result = rootMessenger.call(
      'PhishingController:testOrigin',
      whitelistedURL,
    );
    expect(result).toMatchObject({
      result: false,
      type: PhishingDetectorResultType.All,
    });
  });

  it('should return false if the URL is in the allowlist', async () => {
    const allowlistedHostname = 'example.com';

    nock(PHISHING_CONFIG_BASE_URL)
      .get(METAMASK_STALELIST_FILE)
      .reply(200, {
        data: {
          allowlist: [allowlistedHostname],
          blocklist: [],
          blocklistPaths: [],
          fuzzylist: [],
          tolerance: 0,
          version: 0,
          lastUpdated: 1,
        },
      })
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .reply(200, { data: [] });

    nock(CLIENT_SIDE_DETECION_BASE_URL)
      .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
      .reply(200, {
        recentlyAdded: [],
        recentlyRemoved: [],
        lastFetchedAt: 1,
      });

    const { controller, rootMessenger } = getPhishingController();
    await controller.updateStalelist();
    const result = rootMessenger.call(
      'PhishingController:testOrigin',
      `https://${allowlistedHostname}/path`,
    );

    expect(result).toMatchObject({
      result: false,
      type: PhishingDetectorResultType.Allowlist,
    });
  });

  it('does not call update stalelist or hotlist upon construction', async () => {
    const nockScope = nock(PHISHING_CONFIG_BASE_URL)
      .get(METAMASK_STALELIST_FILE)
      .reply(200, {
        data: {
          blocklist: [],
          blocklistPaths: [],
          fuzzylist: [],
          allowlist: [],
          tolerance: 0,
          version: 0,
        },
      })
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .reply(200, { data: [] });

    getPhishingController();

    expect(nockScope.isDone()).toBe(false);
  });

  it('should not re-request when an update is in progress', async () => {
    vi.useFakeTimers({ now: 0 });
    const nockScope = nock(PHISHING_CONFIG_BASE_URL)
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .delay(500) // delay promise resolution to generate "pending" state that lasts long enough to test.
      .reply(200, {
        data: [
          {
            url: 'this-should-not-be-in-default-blocklist.com',
            timestamp: 1,
            isRemoval: true,
            targetList: 'eth_phishing_detect_config.blocklist',
          },
          {
            url: 'this-should-not-be-in-default-blocklist.com',
            timestamp: 2,
            targetList: 'eth_phishing_detect_config.blocklist',
          },
        ],
      });

    const { controller } = getPhishingController({
      hotlistRefreshInterval: 10,
      state: {
        phishingLists: [
          {
            allowlist: [],
            blocklist: [],
            c2DomainBlocklist: [],
            blocklistPaths: {},
            fuzzylist: [],
            tolerance: 0,
            lastUpdated: 1,
            name: ListNames.MetaMask,
            version: 0,
          },
        ],
      },
    });
    vi.advanceTimersByTime(1000 * 10);
    const pendingUpdate = controller.updateHotlist();

    expect(controller.isHotlistOutOfDate()).toBe(true);
    const pendingUpdateTwo = controller.updateHotlist();
    expect(nockScope.activeMocks()).toHaveLength(1);

    // Cleanup pending operations
    await pendingUpdate;
    await pendingUpdateTwo;
  });

  describe('maybeUpdateState', () => {
    let nockScope: nock.Scope;
    beforeEach(() => {
      nockScope = nock(PHISHING_CONFIG_BASE_URL)
        .get(METAMASK_STALELIST_FILE)
        .reply(200, {
          data: {
            blocklist: ['this-should-not-be-in-default-blocklist.com'],
            blocklistPaths: [],
            fuzzylist: [],
            allowlist: ['this-should-not-be-in-default-allowlist.com'],
            tolerance: 0,
            version: 0,
            lastUpdated: 1,
          },
        })
        .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
        .reply(200, {
          data: [
            {
              url: 'this-should-not-be-in-default-blocklist.com',
              timestamp: 2,
              isRemoval: true,
              targetList: 'eth_phishing_detect_config.blocklist',
            },
            {
              url: 'this-should-not-be-in-default-blocklist.com',
              timestamp: 3,
              targetList: 'eth_phishing_detect_config.blocklist',
            },
          ],
        });

      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
        .reply(200, {
          recentlyAdded: [],
          recentlyRemoved: [],
          lastFetchedAt: 1,
        });
    });

    it('should not have stalelist be out of date immediately after maybeUpdateState is called', async () => {
      vi.useFakeTimers({ now: 0 });
      const { controller, rootMessenger } = getPhishingController({
        stalelistRefreshInterval: 10,
      });
      vi.advanceTimersByTime(1000 * 10);
      expect(controller.isStalelistOutOfDate()).toBe(true);
      await rootMessenger.call('PhishingController:maybeUpdateState');
      expect(controller.isStalelistOutOfDate()).toBe(false);
      expect(nockScope.isDone()).toBe(true);
    });

    it('should not be out of date after maybeUpdateStalelist is called but before refresh interval has passed', async () => {
      vi.useFakeTimers({ now: 0 });
      const { controller, rootMessenger } = getPhishingController({
        stalelistRefreshInterval: 10,
      });
      vi.advanceTimersByTime(1000 * 10);
      expect(controller.isStalelistOutOfDate()).toBe(true);
      await rootMessenger.call('PhishingController:maybeUpdateState');
      vi.advanceTimersByTime(1000 * 5);
      expect(controller.isStalelistOutOfDate()).toBe(false);
      expect(nockScope.isDone()).toBe(true);
    });

    it('should still be out of date while update is in progress', async () => {
      vi.useFakeTimers({ now: 0 });
      const { controller, rootMessenger } = getPhishingController({
        stalelistRefreshInterval: 10,
      });
      vi.advanceTimersByTime(1000 * 10);
      // do not wait
      const maybeUpdatePhisingListPromise = rootMessenger.call(
        'PhishingController:maybeUpdateState',
      );
      expect(controller.isStalelistOutOfDate()).toBe(true);
      await maybeUpdatePhisingListPromise;
      expect(controller.isStalelistOutOfDate()).toBe(false);
      vi.advanceTimersByTime(1000 * 10);
      expect(controller.isStalelistOutOfDate()).toBe(true);
      expect(nockScope.isDone()).toBe(true);
    });

    it('should call update only if it is out of date, otherwise it should not call update', async () => {
      vi.useFakeTimers({ now: 0 });
      const { controller, rootMessenger } = getPhishingController({
        stalelistRefreshInterval: 10,
      });
      expect(controller.isStalelistOutOfDate()).toBe(false);
      await rootMessenger.call('PhishingController:maybeUpdateState');
      expect(
        rootMessenger.call(
          'PhishingController:testOrigin',
          formatHostnameToUrl('this-should-not-be-in-default-blocklist.com'),
        ),
      ).toMatchObject({
        result: false,
        type: PhishingDetectorResultType.All,
      });

      expect(
        rootMessenger.call(
          'PhishingController:testOrigin',
          formatHostnameToUrl('this-should-not-be-in-default-allowlist.com'),
        ),
      ).toMatchObject({
        result: false,
        type: PhishingDetectorResultType.All,
      });

      vi.advanceTimersByTime(1000 * 10);
      await rootMessenger.call('PhishingController:maybeUpdateState');

      expect(
        rootMessenger.call(
          'PhishingController:testOrigin',
          formatHostnameToUrl('this-should-not-be-in-default-blocklist.com'),
        ),
      ).toMatchObject({
        result: true,
        type: PhishingDetectorResultType.Blocklist,
      });

      expect(
        rootMessenger.call(
          'PhishingController:testOrigin',
          formatHostnameToUrl('this-should-not-be-in-default-allowlist.com'),
        ),
      ).toMatchObject({
        result: false,
        type: PhishingDetectorResultType.Allowlist,
      });

      expect(nockScope.isDone()).toBe(true);
    });

    it('should not have hotlist be out of date immediately after maybeUpdateState is called', async () => {
      nockScope = nock(PHISHING_CONFIG_BASE_URL)
        .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
        .reply(200, {
          data: [
            {
              url: 'this-should-not-be-in-default-blocklist.com',
              timestamp: 1,
              isRemoval: true,
              targetList: 'eth_phishing_detect_config.blocklist',
            },
            {
              url: 'this-should-not-be-in-default-blocklist.com',
              timestamp: 2,
              targetList: 'eth_phishing_detect_config.blocklist',
            },
          ],
        });
      vi.useFakeTimers({ now: 50 });
      const { controller, rootMessenger } = getPhishingController({
        hotlistRefreshInterval: 10,
        stalelistRefreshInterval: 50,
      });
      vi.advanceTimersByTime(1000 * 10);
      expect(controller.isHotlistOutOfDate()).toBe(true);
      await rootMessenger.call('PhishingController:maybeUpdateState');
      expect(controller.isHotlistOutOfDate()).toBe(false);
    });

    it('should not have c2DomainBlocklist be out of date immediately after maybeUpdateState is called', async () => {
      nockScope = nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(`${C2_DOMAIN_BLOCKLIST_ENDPOINT}?timestamp=0`)
        .reply(200, {
          recentlyAdded: [],
          recentlyRemoved: [],
          lastFetchedAt: 1,
        });
      vi.useFakeTimers({ now: 0 });
      const { controller, rootMessenger } = getPhishingController({
        c2DomainBlocklistRefreshInterval: 10,
      });
      vi.advanceTimersByTime(1000 * 10);
      expect(controller.isC2DomainBlocklistOutOfDate()).toBe(true);
      await rootMessenger.call('PhishingController:maybeUpdateState');
      expect(controller.isC2DomainBlocklistOutOfDate()).toBe(false);
    });

    it('replaces existing phishing lists with completely new list from phishing detection API', async () => {
      const { messenger, rootMessenger } = setupMessenger();
      const controller = new PhishingController({
        messenger,
        stalelistRefreshInterval: 10,
        state: {
          phishingLists: [
            {
              allowlist: ['initial-safe-site.com'],
              blocklist: ['new-phishing-site.com'],
              blocklistPaths: {},
              c2DomainBlocklist: [],
              fuzzylist: ['new-fuzzy-site.com'],
              tolerance: 2,
              version: 1,
              lastUpdated: 1,
              name: ListNames.MetaMask,
            },
          ],
          whitelist: [],
          whitelistPaths: {},
          hotlistLastFetched: 0,
          stalelistLastFetched: 0,
          c2DomainBlocklistLastFetched: 0,
          urlScanCache: {},
        },
      });

      nock.cleanAll();
      nock(PHISHING_CONFIG_BASE_URL)
        .get(METAMASK_STALELIST_FILE)
        .reply(200, {
          data: {
            blocklist: [],
            blocklistPaths: ['example.com/path'],
            fuzzylist: ['new-fuzzy-site.com'],
            allowlist: ['new-safe-site.com'],
            tolerance: 2,
            version: 2,
            lastUpdated: 2,
          },
        })
        .get(`${METAMASK_HOTLIST_DIFF_FILE}/${2}`)
        .reply(200, {
          data: [],
        });
      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
        .reply(200, {
          recentlyAdded: [],
          recentlyRemoved: [],
          lastFetchedAt: 2,
        });

      // Force the stalelist to be out of date and trigger update
      vi.useFakeTimers({ now: 0 });
      vi.advanceTimersByTime(1000 * 10);

      await rootMessenger.call('PhishingController:maybeUpdateState');

      expect(controller.state.phishingLists).toStrictEqual([
        {
          allowlist: ['new-safe-site.com'],
          blocklist: [],
          blocklistPaths: {
            'example.com': {
              path: {},
            },
          },
          c2DomainBlocklist: [],
          fuzzylist: ['new-fuzzy-site.com'],
          tolerance: 2,
          version: 2,
          lastUpdated: 2,
          name: ListNames.MetaMask,
        },
      ]);

      vi.useRealTimers();
    });
  });

  describe('isStalelistOutOfDate', () => {
    it('should not be out of date upon construction', () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        stalelistRefreshInterval: 10,
      });

      expect(controller.isStalelistOutOfDate()).toBe(false);
    });

    it('should not be out of date after some of the refresh interval has passed', () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        stalelistRefreshInterval: 10,
      });
      vi.advanceTimersByTime(1000 * 5);

      expect(controller.isStalelistOutOfDate()).toBe(false);
    });

    it('should be out of date after the refresh interval has passed', () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        stalelistRefreshInterval: 10,
      });
      vi.advanceTimersByTime(1000 * 10);

      expect(controller.isStalelistOutOfDate()).toBe(true);
    });

    it('should be out of date if the refresh interval has passed and an update is in progress', async () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        stalelistRefreshInterval: 10,
      });
      vi.advanceTimersByTime(1000 * 10);
      const pendingUpdate = controller.updateStalelist();

      expect(controller.isStalelistOutOfDate()).toBe(true);

      // Cleanup pending operations
      await pendingUpdate;
    });

    it('should not be out of date if the phishing lists were just updated', async () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        stalelistRefreshInterval: 10,
      });
      await controller.updateStalelist();

      expect(controller.isStalelistOutOfDate()).toBe(false);
    });

    it('should not be out of date if the phishing lists were recently updated', async () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        stalelistRefreshInterval: 10,
      });
      await controller.updateStalelist();
      vi.advanceTimersByTime(1000 * 5);

      expect(controller.isStalelistOutOfDate()).toBe(false);
    });

    it('should be out of date if the time elapsed since the last update equals the refresh interval', async () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        stalelistRefreshInterval: 10,
      });
      await controller.updateStalelist();
      vi.advanceTimersByTime(1000 * 10);

      expect(controller.isStalelistOutOfDate()).toBe(true);
    });
  });

  describe('isHotlistOutOfDate', () => {
    it('should not be out of date upon construction', () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        hotlistRefreshInterval: 10,
      });

      expect(controller.isHotlistOutOfDate()).toBe(false);
    });

    it('should not be out of date after some of the refresh interval has passed', () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        hotlistRefreshInterval: 10,
      });
      vi.advanceTimersByTime(1000 * 5);

      expect(controller.isHotlistOutOfDate()).toBe(false);
    });

    it('should be out of date after the refresh interval has passed', () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        hotlistRefreshInterval: 10,
      });
      vi.advanceTimersByTime(1000 * 10);

      expect(controller.isHotlistOutOfDate()).toBe(true);
    });

    it('should be out of date if the refresh interval has passed and an update is in progress', async () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        hotlistRefreshInterval: 10,
        state: {
          phishingLists: [
            {
              allowlist: [],
              blocklist: [],
              c2DomainBlocklist: [],
              blocklistPaths: {},
              fuzzylist: [],
              tolerance: 0,
              lastUpdated: 1,
              name: ListNames.MetaMask,
              version: 0,
            },
          ],
        },
      });
      vi.advanceTimersByTime(1000 * 10);
      const pendingUpdate = controller.updateHotlist();

      expect(controller.isHotlistOutOfDate()).toBe(true);

      // Cleanup pending operations
      await pendingUpdate;
    });

    it('should not be out of date if the phishing lists were just updated', async () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        hotlistRefreshInterval: 10,
      });
      await controller.updateHotlist();

      expect(controller.isHotlistOutOfDate()).toBe(false);
    });

    it('should not be out of date if the phishing lists were recently updated', async () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        hotlistRefreshInterval: 10,
      });
      await controller.updateHotlist();
      vi.advanceTimersByTime(1000 * 5);

      expect(controller.isHotlistOutOfDate()).toBe(false);
    });

    it('should be out of date if the time elapsed since the last update equals the refresh interval', async () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        hotlistRefreshInterval: 10,
      });
      await controller.updateHotlist();
      vi.advanceTimersByTime(1000 * 10);

      expect(controller.isHotlistOutOfDate()).toBe(true);
    });
  });

  describe('isC2DomainBlocklistOutOfDate', () => {
    it('should not be out of date upon construction', () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        c2DomainBlocklistRefreshInterval: 10,
      });

      expect(controller.isC2DomainBlocklistOutOfDate()).toBe(false);
    });

    it('should not be out of date after some of the refresh interval has passed', () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        c2DomainBlocklistRefreshInterval: 10,
      });
      vi.advanceTimersByTime(1000 * 5);

      expect(controller.isC2DomainBlocklistOutOfDate()).toBe(false);
    });

    it('should be out of date after the refresh interval has passed', () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        c2DomainBlocklistRefreshInterval: 10,
      });
      vi.advanceTimersByTime(1000 * 10);

      expect(controller.isC2DomainBlocklistOutOfDate()).toBe(true);
    });

    it('should be out of date if the refresh interval has passed and an update is in progress', async () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        c2DomainBlocklistRefreshInterval: 10,
      });
      vi.advanceTimersByTime(1000 * 10);
      const pendingUpdate = controller.updateC2DomainBlocklist();

      expect(controller.isC2DomainBlocklistOutOfDate()).toBe(true);

      // Cleanup pending operations
      await pendingUpdate;
    });

    it('should not be out of date if the C2 domain blocklist was just updated', async () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        c2DomainBlocklistRefreshInterval: 10,
      });
      await controller.updateC2DomainBlocklist();

      expect(controller.isC2DomainBlocklistOutOfDate()).toBe(false);
    });

    it('should not be out of date if the C2 domain blocklist was recently updated', async () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        c2DomainBlocklistRefreshInterval: 10,
      });
      await controller.updateC2DomainBlocklist();
      vi.advanceTimersByTime(1000 * 5);

      expect(controller.isC2DomainBlocklistOutOfDate()).toBe(false);
    });

    it('should be out of date if the time elapsed since the last update equals the refresh interval', async () => {
      vi.useFakeTimers({ now: 0 });
      const { controller } = getPhishingController({
        c2DomainBlocklistRefreshInterval: 10,
      });
      await controller.updateC2DomainBlocklist();
      vi.advanceTimersByTime(1000 * 10);

      expect(controller.isC2DomainBlocklistOutOfDate()).toBe(true);
    });
  });

  it('should return negative result for safe domain from MetaMask config', async () => {
    nock(PHISHING_CONFIG_BASE_URL)
      .get(METAMASK_STALELIST_FILE)
      .reply(200, {
        data: {
          allowlist: ['metamask.io'],
          blocklist: [],
          blocklistPaths: [],
          fuzzylist: [],
          tolerance: 0,
          version: 0,
          lastUpdated: 1,
        },
      })
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .reply(200, { data: [] });

    nock(CLIENT_SIDE_DETECION_BASE_URL)
      .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
      .reply(200, {
        recentlyAdded: [],
        recentlyRemoved: [],
        lastFetchedAt: 1,
      });

    const { controller, rootMessenger } = getPhishingController();
    await controller.updateStalelist();
    expect(
      rootMessenger.call(
        'PhishingController:testOrigin',
        formatHostnameToUrl('metamask.io'),
      ),
    ).toMatchObject({
      result: false,
      type: PhishingDetectorResultType.Allowlist,
      name: ListNames.MetaMask,
    });
  });

  it('should return negative result for safe unicode domain from MetaMask config', async () => {
    nock(PHISHING_CONFIG_BASE_URL)
      .get(METAMASK_STALELIST_FILE)
      .reply(200, {
        data: {
          allowlist: [],
          blocklist: [],
          blocklistPaths: [],
          fuzzylist: [],
          tolerance: 0,
          version: 0,
          lastUpdated: 1,
        },
      })
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .reply(200, { data: [] });

    const { controller, rootMessenger } = getPhishingController();
    await controller.updateStalelist();
    expect(
      rootMessenger.call(
        'PhishingController:testOrigin',
        formatHostnameToUrl('i❤.ws'),
      ),
    ).toMatchObject({
      result: false,
      type: PhishingDetectorResultType.All,
    });
  });

  it('should return negative result for safe punycode domain from MetaMask config', async () => {
    nock(PHISHING_CONFIG_BASE_URL)
      .get(METAMASK_STALELIST_FILE)
      .reply(200, {
        data: {
          allowlist: [],
          blocklist: [],
          blocklistPaths: [],
          fuzzylist: [],
          tolerance: 0,
          version: 0,
          lastUpdated: 1,
        },
      })
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .reply(200, { data: [] });

    const { controller, rootMessenger } = getPhishingController();
    await controller.updateStalelist();
    expect(
      rootMessenger.call(
        'PhishingController:testOrigin',
        formatHostnameToUrl('xn--i-7iq.ws'),
      ),
    ).toMatchObject({
      result: false,
      type: PhishingDetectorResultType.All,
    });
  });

  it('should return positive result for unsafe domain from MetaMask config', async () => {
    nock(PHISHING_CONFIG_BASE_URL)
      .get(METAMASK_STALELIST_FILE)
      .reply(200, {
        data: {
          allowlist: [],
          blocklist: ['etnerscan.io'],
          blocklistPaths: [],
          fuzzylist: [],
          tolerance: 0,
          version: 0,
          lastUpdated: 1,
        },
      })
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .reply(200, { data: [] });

    nock(CLIENT_SIDE_DETECION_BASE_URL)
      .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
      .reply(200, {
        recentlyAdded: [],
        recentlyRemoved: [],
        lastFetchedAt: 1,
      });

    const { controller, rootMessenger } = getPhishingController();
    await controller.updateStalelist();
    expect(
      rootMessenger.call(
        'PhishingController:testOrigin',
        formatHostnameToUrl('etnerscan.io'),
      ),
    ).toMatchObject({
      result: true,
      type: PhishingDetectorResultType.Blocklist,
      name: ListNames.MetaMask,
    });
  });

  it('should return positive result for unsafe unicode domain from MetaMask config', async () => {
    nock(PHISHING_CONFIG_BASE_URL)
      .get(METAMASK_STALELIST_FILE)
      .reply(200, {
        data: {
          blocklist: ['xn--myetherallet-4k5fwn.com'],
          blocklistPaths: [],
          allowlist: [],
          fuzzylist: [],
          tolerance: 0,
          version: 0,
          lastUpdated: 1,
        },
      })
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .reply(200, { data: [] });

    nock(CLIENT_SIDE_DETECION_BASE_URL)
      .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
      .reply(200, {
        recentlyAdded: [],
        recentlyRemoved: [],
        lastFetchedAt: 1,
      });

    const { controller, rootMessenger } = getPhishingController();
    await controller.updateStalelist();
    expect(
      rootMessenger.call(
        'PhishingController:testOrigin',
        formatHostnameToUrl('myetherẉalletṭ.com'),
      ),
    ).toMatchObject({
      result: true,
      type: PhishingDetectorResultType.Blocklist,
      name: ListNames.MetaMask,
    });
  });

  it('should return positive result for unsafe punycode domain from MetaMask config', async () => {
    nock(PHISHING_CONFIG_BASE_URL)
      .get(METAMASK_STALELIST_FILE)
      .reply(200, {
        data: {
          allowlist: [],
          blocklist: ['xn--myetherallet-4k5fwn.com'],
          blocklistPaths: [],
          fuzzylist: [],
          tolerance: 0,
          version: 0,
          lastUpdated: 1,
        },
      })
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .reply(200, { data: [] });

    nock(CLIENT_SIDE_DETECION_BASE_URL)
      .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
      .reply(200, {
        recentlyAdded: [],
        recentlyRemoved: [],
        lastFetchedAt: 1,
      });

    const { controller, rootMessenger } = getPhishingController();
    await controller.updateStalelist();
    expect(
      rootMessenger.call(
        'PhishingController:testOrigin',
        formatHostnameToUrl('xn--myetherallet-4k5fwn.com'),
      ),
    ).toMatchObject({
      result: true,
      type: PhishingDetectorResultType.Blocklist,
      name: ListNames.MetaMask,
    });
  });

  it('should return positive result for unsafe unicode domain from the MetaMask hotlist (blocklist)', async () => {
    nock(PHISHING_CONFIG_BASE_URL)
      .get(METAMASK_STALELIST_FILE)
      .reply(200, {
        data: {
          allowlist: [],
          blocklist: [],
          blocklistPaths: [],
          fuzzylist: [],
          tolerance: 0,
          version: 0,
          lastUpdated: 1,
        },
      })
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .reply(200, {
        data: [
          {
            url: 'e4d600ab9141b7a9859511c77e63b9b3.com',
            timestamp: 2,
            targetList: 'eth_phishing_detect_config.blocklist',
          },
        ],
      });

    nock(CLIENT_SIDE_DETECION_BASE_URL)
      .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
      .reply(200, {
        recentlyAdded: [],
        recentlyRemoved: [],
        lastFetchedAt: 1,
      });

    const { controller, rootMessenger } = getPhishingController();
    await controller.updateStalelist();
    expect(
      rootMessenger.call(
        'PhishingController:testOrigin',
        formatHostnameToUrl('e4d600ab9141b7a9859511c77e63b9b3.com'),
      ),
    ).toMatchObject({
      result: true,
      type: PhishingDetectorResultType.Blocklist,
      name: ListNames.MetaMask,
    });
  });

  it('should return negative result for unsafe unicode domain if the MetaMask hotlist (blocklist) returns 500', async () => {
    nock(PHISHING_CONFIG_BASE_URL)
      .get(METAMASK_STALELIST_FILE)
      .reply(200, {
        data: {
          allowlist: [],
          blocklist: [],
          blocklistPaths: [],
          fuzzylist: [],
          tolerance: 0,
          version: 0,
          lastUpdated: 1,
        },
      })
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .reply(500);

    const { controller, rootMessenger } = getPhishingController();
    await controller.updateStalelist();
    expect(
      rootMessenger.call(
        'PhishingController:testOrigin',
        formatHostnameToUrl('e4d600ab9141b7a9859511c77e63b9b3.com'),
      ),
    ).toMatchObject({
      result: false,
      type: PhishingDetectorResultType.All,
    });
  });

  it('should return negative result for safe fuzzylist domain from MetaMask config', async () => {
    nock(PHISHING_CONFIG_BASE_URL)
      .get(METAMASK_STALELIST_FILE)
      .reply(200, {
        data: {
          allowlist: ['opensea.io'],
          blocklist: [],
          blocklistPaths: [],
          fuzzylist: [],
          tolerance: 0,
          version: 0,
          lastUpdated: 1,
        },
      })
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .reply(200, { data: [] });

    nock(CLIENT_SIDE_DETECION_BASE_URL)
      .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
      .reply(200, {
        recentlyAdded: [],
        recentlyRemoved: [],
        lastFetchedAt: 1,
      });

    const { controller, rootMessenger } = getPhishingController();
    await controller.updateStalelist();
    expect(
      rootMessenger.call(
        'PhishingController:testOrigin',
        formatHostnameToUrl('opensea.io'),
      ),
    ).toMatchObject({
      result: false,
      type: PhishingDetectorResultType.Allowlist,
      name: ListNames.MetaMask,
    });
  });

  it('should return positive result for domain very close to fuzzylist from MetaMask config', async () => {
    nock(PHISHING_CONFIG_BASE_URL)
      .get(METAMASK_STALELIST_FILE)
      .reply(200, {
        data: {
          allowlist: ['opensea.io'],
          blocklist: [],
          blocklistPaths: [],
          fuzzylist: ['opensea.io'],
          tolerance: 2,
          version: 0,
          lastUpdated: 1,
        },
      })
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .reply(200, { data: [] });

    nock(CLIENT_SIDE_DETECION_BASE_URL)
      .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
      .reply(200, {
        recentlyAdded: [],
        recentlyRemoved: [],
        lastFetchedAt: 1,
      });

    const { controller, rootMessenger } = getPhishingController();
    await controller.updateStalelist();
    expect(
      rootMessenger.call(
        'PhishingController:testOrigin',
        formatHostnameToUrl('ohpensea.io'),
      ),
    ).toMatchObject({
      result: true,
      type: PhishingDetectorResultType.Fuzzy,
      name: ListNames.MetaMask,
    });
  });

  it('should return negative result for domain not very close to fuzzylist from MetaMask config', async () => {
    nock(PHISHING_CONFIG_BASE_URL)
      .get(METAMASK_STALELIST_FILE)
      .reply(200, {
        data: {
          allowlist: ['opensea.io'],
          blocklist: [],
          blocklistPaths: [],
          fuzzylist: ['opensea.io'],
          tolerance: 0,
          version: 0,
          lastUpdated: 1,
        },
      })
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .reply(200, { data: [] });
    const { controller, rootMessenger } = getPhishingController();
    await controller.updateStalelist();
    expect(
      rootMessenger.call(
        'PhishingController:testOrigin',
        formatHostnameToUrl('this-is-the-official-website-of-opensea.io'),
      ),
    ).toMatchObject({
      result: false,
      type: PhishingDetectorResultType.All,
    });
  });

  it('should bypass a given domain, and return a negative result', async () => {
    nock(PHISHING_CONFIG_BASE_URL)
      .get(METAMASK_STALELIST_FILE)
      .reply(200, {
        data: {
          allowlist: [],
          blocklist: ['electrum.mx'],
          blocklistPaths: [],
          fuzzylist: [],
          tolerance: 2,
          version: 0,
          lastUpdated: 1,
        },
      })
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .reply(200, { data: [] });

    nock(CLIENT_SIDE_DETECION_BASE_URL)
      .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
      .reply(200, {
        recentlyAdded: [],
        recentlyRemoved: [],
        lastFetchedAt: 1,
      });

    const { controller, rootMessenger } = getPhishingController();
    await controller.updateStalelist();
    const unsafeDomain = 'electrum.mx';
    assert.equal(
      rootMessenger.call(
        'PhishingController:testOrigin',
        formatHostnameToUrl(unsafeDomain),
      ).result,
      true,
      'Example unsafe domain seems to be safe',
    );
    rootMessenger.call(
      'PhishingController:bypass',
      formatHostnameToUrl(unsafeDomain),
    );
    expect(
      rootMessenger.call(
        'PhishingController:testOrigin',
        formatHostnameToUrl(unsafeDomain),
      ),
    ).toMatchObject({
      result: false,
      type: PhishingDetectorResultType.All,
    });
  });

  it('should ignore second attempt to bypass a domain, and still return a negative result', async () => {
    nock(PHISHING_CONFIG_BASE_URL)
      .get(METAMASK_STALELIST_FILE)
      .reply(200, {
        data: {
          allowlist: [],
          blocklist: ['electrum.mx'],
          blocklistPaths: [],
          fuzzylist: [],
          tolerance: 0,
          version: 0,
          lastUpdated: 1,
        },
      })
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .reply(200, { data: [] });

    nock(CLIENT_SIDE_DETECION_BASE_URL)
      .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
      .reply(200, {
        recentlyAdded: [],
        recentlyRemoved: [],
        lastFetchedAt: 1,
      });

    const { controller, rootMessenger } = getPhishingController();
    await controller.updateStalelist();
    const unsafeDomain = 'electrum.mx';
    assert.equal(
      rootMessenger.call(
        'PhishingController:testOrigin',
        formatHostnameToUrl(unsafeDomain),
      ).result,
      true,
      'Example unsafe domain seems to be safe',
    );
    rootMessenger.call(
      'PhishingController:bypass',
      formatHostnameToUrl(unsafeDomain),
    );
    rootMessenger.call(
      'PhishingController:bypass',
      formatHostnameToUrl(unsafeDomain),
    );
    expect(
      rootMessenger.call(
        'PhishingController:testOrigin',
        formatHostnameToUrl(unsafeDomain),
      ),
    ).toMatchObject({
      result: false,
      type: PhishingDetectorResultType.All,
    });
  });

  it('should bypass a given unicode domain, and return a negative result', async () => {
    nock(PHISHING_CONFIG_BASE_URL)
      .get(METAMASK_STALELIST_FILE)
      .reply(200, {
        data: {
          allowlist: [],
          blocklist: ['xn--myetherallet-4k5fwn.com'],
          blocklistPaths: [],
          fuzzylist: [],
          tolerance: 0,
          version: 0,
          lastUpdated: 1,
        },
      })
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .reply(200, { data: [] });

    nock(CLIENT_SIDE_DETECION_BASE_URL)
      .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
      .reply(200, {
        recentlyAdded: [],
        recentlyRemoved: [],
        lastFetchedAt: 1,
      });

    const { controller, rootMessenger } = getPhishingController();
    await controller.updateStalelist();
    const unsafeDomain = 'myetherẉalletṭ.com';
    assert.equal(
      rootMessenger.call(
        'PhishingController:testOrigin',
        formatHostnameToUrl(unsafeDomain),
      ).result,
      true,
      'Example unsafe domain seems to be safe',
    );
    rootMessenger.call(
      'PhishingController:bypass',
      formatHostnameToUrl(unsafeDomain),
    );
    expect(
      rootMessenger.call(
        'PhishingController:testOrigin',
        formatHostnameToUrl(unsafeDomain),
      ),
    ).toMatchObject({
      result: false,
      type: PhishingDetectorResultType.All,
    });
  });

  it('should bypass a given punycode domain, and return a negative result', async () => {
    nock(PHISHING_CONFIG_BASE_URL)
      .get(METAMASK_STALELIST_FILE)
      .reply(200, {
        data: {
          allowlist: [],
          blocklist: ['xn--myetherallet-4k5fwn.com'],
          blocklistPaths: [],
          fuzzylist: [],
          tolerance: 0,
          version: 0,
          lastUpdated: 1,
        },
      })
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .reply(200, { data: [] });

    nock(CLIENT_SIDE_DETECION_BASE_URL)
      .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
      .reply(200, {
        recentlyAdded: [],
        recentlyRemoved: [],
        lastFetchedAt: 1,
      });

    const { controller, rootMessenger } = getPhishingController();
    await controller.updateStalelist();
    const unsafeDomain = 'xn--myetherallet-4k5fwn.com';
    assert.equal(
      rootMessenger.call(
        'PhishingController:testOrigin',
        formatHostnameToUrl(unsafeDomain),
      ).result,
      true,
      'Example unsafe domain seems to be safe',
    );
    rootMessenger.call(
      'PhishingController:bypass',
      formatHostnameToUrl(unsafeDomain),
    );
    expect(
      rootMessenger.call(
        'PhishingController:testOrigin',
        formatHostnameToUrl(unsafeDomain),
      ),
    ).toMatchObject({
      result: false,
      type: PhishingDetectorResultType.All,
    });
  });

  it('returns positive result for unsafe hostname+pathname from MetaMask config', async () => {
    nock(PHISHING_CONFIG_BASE_URL)
      .get(METAMASK_STALELIST_FILE)
      .reply(200, {
        data: {
          allowlist: [],
          blocklist: [],
          blocklistPaths: ['example.com/path'],
          fuzzylist: [],
          tolerance: 0,
          version: 0,
          lastUpdated: 1,
        },
      })
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .reply(200, { data: [] });

    nock(CLIENT_SIDE_DETECION_BASE_URL)
      .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
      .reply(200, {
        recentlyAdded: [],
        recentlyRemoved: [],
        lastFetchedAt: 1,
      });

    const { controller, rootMessenger } = getPhishingController();
    await controller.updateStalelist();
    expect(
      rootMessenger.call(
        'PhishingController:testOrigin',
        'https://example.com/path',
      ),
    ).toMatchObject({
      result: true,
      type: PhishingDetectorResultType.Blocklist,
    });
  });

  it('returns negative result if the hostname+pathname is in the whitelistPaths', async () => {
    const { rootMessenger } = getPhishingController({
      state: {
        phishingLists: [
          {
            allowlist: [],
            blocklist: [],
            c2DomainBlocklist: [],
            blocklistPaths: {
              'example.com': {
                path: {},
              },
            },
            fuzzylist: [],
            tolerance: 0,
            version: 0,
            lastUpdated: 0,
            name: ListNames.MetaMask,
          },
        ],
      },
    });
    rootMessenger.call('PhishingController:bypass', 'https://example.com/path');
    expect(
      rootMessenger.call(
        'PhishingController:testOrigin',
        'https://example.com/path',
      ),
    ).toMatchObject({
      result: false,
      type: PhishingDetectorResultType.All,
    });
  });

  it('returns positive result even if the hostname+pathname contains percent encoding', async () => {
    const { rootMessenger } = getPhishingController({
      state: {
        phishingLists: [
          {
            allowlist: [],
            blocklist: [],
            blocklistPaths: {
              'example.com': {
                path: {},
              },
            },
            c2DomainBlocklist: [],
            fuzzylist: [],
            tolerance: 0,
            version: 0,
            lastUpdated: 0,
            name: ListNames.MetaMask,
          },
        ],
      },
    });

    expect(
      rootMessenger.call(
        'PhishingController:testOrigin',
        'https://example.com/%70%61%74%68',
      ),
    ).toMatchObject({
      result: true,
      type: PhishingDetectorResultType.Blocklist,
    });
  });

  describe('updateStalelist', () => {
    it('should update lists with addition to hotlist', async () => {
      vi.useFakeTimers({ now: 2 });
      const exampleBlockedUrl = 'example-blocked-website.com';
      const exampleRequestBlockedHash =
        '0415f1f12f07ddc4ef7e229da747c6c53a6a6474fbaf295a35d984ec0ece9455';
      const exampleBlockedUrlOne =
        'https://another-example-blocked-website.com';
      nock(PHISHING_CONFIG_BASE_URL)
        .get(METAMASK_STALELIST_FILE)
        .reply(200, {
          data: {
            allowlist: [],
            blocklist: [exampleBlockedUrl],
            blocklistPaths: [],
            fuzzylist: [],
            tolerance: 0,
            version: 0,
            lastUpdated: 1,
          },
        })
        .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
        .reply(200, {
          data: [
            {
              url: exampleBlockedUrlOne,
              timestamp: 2,
              targetList: 'eth_phishing_detect_config.blocklist',
            },
          ],
        });

      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
        .reply(200, {
          recentlyAdded: [exampleRequestBlockedHash],
          recentlyRemoved: [],
          lastFetchedAt: 1,
        });

      const { controller } = getPhishingController();
      await controller.updateStalelist();

      expect(controller.state.phishingLists).toStrictEqual([
        {
          allowlist: [],
          blocklist: [exampleBlockedUrl, exampleBlockedUrlOne],
          c2DomainBlocklist: [exampleRequestBlockedHash],
          blocklistPaths: {},
          fuzzylist: [],
          tolerance: 0,
          lastUpdated: 2,
          name: ListNames.MetaMask,
          version: 0,
        },
      ]);
    });

    it('should update lists with removal diff from hotlist', async () => {
      vi.useFakeTimers({ now: 2 });
      const exampleBlockedUrl = 'example-blocked-website.com';
      const exampleRequestBlockedHash =
        '0415f1f12f07ddc4ef7e229da747c6c53a6a6474fbaf295a35d984ec0ece9455';
      const exampleBlockedUrlTwo = 'another-example-blocked-website.com';
      nock(PHISHING_CONFIG_BASE_URL)
        .get(METAMASK_STALELIST_FILE)
        .reply(200, {
          data: {
            allowlist: [],
            blocklist: [exampleBlockedUrl],
            blocklistPaths: [],
            fuzzylist: [],
            tolerance: 0,
            version: 0,
            lastUpdated: 1,
          },
        })
        .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
        .reply(200, {
          data: [
            {
              url: exampleBlockedUrlTwo,
              timestamp: 2,
              targetList: 'eth_phishing_detect_config.blocklist',
            },
            {
              url: exampleBlockedUrl,
              timestamp: 2,
              targetList: 'eth_phishing_detect_config.blocklist',
              isRemoval: true,
            },
          ],
        });

      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
        .reply(200, {
          recentlyAdded: [exampleRequestBlockedHash],
          recentlyRemoved: [],
          lastFetchedAt: 1,
        });

      const { controller } = getPhishingController();
      await controller.updateStalelist();

      expect(controller.state.phishingLists).toStrictEqual([
        {
          allowlist: [],
          blocklist: [exampleBlockedUrlTwo],
          c2DomainBlocklist: [exampleRequestBlockedHash],
          blocklistPaths: {},
          fuzzylist: [],
          tolerance: 0,
          version: 0,
          lastUpdated: 2,
          name: ListNames.MetaMask,
        },
      ]);
    });

    it('should correctly process blocklist entries with paths into blocklistPaths', async () => {
      nock(PHISHING_CONFIG_BASE_URL)
        .get(METAMASK_STALELIST_FILE)
        .reply(200, {
          data: {
            allowlist: [],
            blocklist: ['example.com'],
            blocklistPaths: ['malicious.com/phishing'],
            fuzzylist: [],
            tolerance: 0,
            version: 0,
            lastUpdated: 1,
          },
        })
        .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
        .reply(200, { data: [] });

      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
        .reply(200, {
          recentlyAdded: [],
          recentlyRemoved: [],
          lastFetchedAt: 1,
        });

      const { controller } = getPhishingController();
      await controller.updateStalelist();
      expect(controller.state.phishingLists).toStrictEqual([
        {
          allowlist: [],
          blocklist: ['example.com'],
          c2DomainBlocklist: [],
          blocklistPaths: {
            'malicious.com': {
              phishing: {},
            },
          },
          fuzzylist: [],
          tolerance: 0,
          version: 0,
          lastUpdated: 1,
          name: ListNames.MetaMask,
        },
      ]);
    });

    it('should not update phishing lists if fetch returns 304', async () => {
      nock(PHISHING_CONFIG_BASE_URL)
        .get(METAMASK_STALELIST_FILE)
        .reply(304)
        .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
        .reply(304);

      const { controller } = getPhishingController({
        state: {
          phishingLists: [
            {
              allowlist: [],
              blocklist: [],
              c2DomainBlocklist: [],
              blocklistPaths: {},
              fuzzylist: [],
              tolerance: 3,
              version: 1,
              name: ListNames.MetaMask,
              lastUpdated: 0,
            },
          ],
        },
      });
      await controller.updateStalelist();

      expect(controller.state.phishingLists).toStrictEqual([
        {
          allowlist: [],
          blocklist: [],
          c2DomainBlocklist: [],
          blocklistPaths: {},
          fuzzylist: [],
          tolerance: 3,
          version: 1,
          name: ListNames.MetaMask,
          lastUpdated: 0,
        },
      ]);
    });

    it('should not update phishing lists if fetch returns 500', async () => {
      nock(PHISHING_CONFIG_BASE_URL)
        .get(METAMASK_STALELIST_FILE)
        .reply(500)
        .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
        .reply(500);

      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
        .reply(500);

      const { controller } = getPhishingController({
        state: {
          phishingLists: [
            {
              allowlist: [],
              blocklist: [],
              c2DomainBlocklist: [],
              blocklistPaths: {},
              fuzzylist: [],
              tolerance: 3,
              version: 1,
              name: ListNames.MetaMask,
              lastUpdated: 0,
            },
          ],
        },
      });
      await controller.updateStalelist();

      expect(controller.state.phishingLists).toStrictEqual([
        {
          allowlist: [],
          blocklist: [],
          c2DomainBlocklist: [],
          blocklistPaths: {},
          fuzzylist: [],
          tolerance: 3,
          version: 1,
          name: ListNames.MetaMask,
          lastUpdated: 0,
        },
      ]);
    });

    it('should not throw when there is a network error', async () => {
      nock(PHISHING_CONFIG_BASE_URL)
        .get(METAMASK_STALELIST_FILE)
        .replyWithError('network error')
        .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
        .replyWithError('network error');

      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
        .replyWithError('network error');

      const { controller } = getPhishingController();

      expect(await controller.updateStalelist()).toBeUndefined();
    });

    describe('an update is in progress', () => {
      it('should not fetch phishing lists again', async () => {
        vi.useFakeTimers({ now: 0 });
        const nockScope = nock(PHISHING_CONFIG_BASE_URL)
          .get(METAMASK_STALELIST_FILE)
          .delay(100)
          .reply(200, {
            data: {
              allowlist: [],
              blocklist: [],
              fuzzylist: [],
              tolerance: 0,
              version: 0,
              lastUpdated: 1,
            },
          })
          .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
          .delay(100)
          .reply(200, { data: [] });

        const { controller } = getPhishingController();
        const firstPromise = controller.updateStalelist();
        const secondPromise = controller.updateStalelist();

        vi.advanceTimersByTime(1000 * 100);

        await firstPromise;
        await secondPromise;

        // This second update would throw if it fetched, because the
        // nock interceptor was not persisted.
        expect(nockScope.isDone()).toBe(true);
      });

      it('should wait until the in-progress update has completed', async () => {
        vi.useFakeTimers({ now: 0 });
        nock(PHISHING_CONFIG_BASE_URL)
          .get(METAMASK_STALELIST_FILE)
          .delay(100)
          .reply(200, {
            data: {
              allowlist: [],
              blocklist: [],
              fuzzylist: [],
              tolerance: 0,
              version: 0,
              lastUpdated: 1,
            },
          })
          .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
          .delay(100)
          .reply(200, { data: [] });

        const { controller } = getPhishingController();
        const firstPromise = controller.updateStalelist();
        const secondPromise = controller.updateStalelist();
        vi.advanceTimersByTime(1000 * 99);

        await expect(secondPromise).toNeverResolve();

        // Cleanup pending operations
        await firstPromise;
        await secondPromise;
      });
    });
  });
  describe('updateHotlist', () => {
    it('should update phishing lists if hotlist fetch returns 200', async () => {
      const testBlockedDomain = 'some-test-blocked-url.com';
      nock(PHISHING_CONFIG_BASE_URL)
        .get(`${METAMASK_HOTLIST_DIFF_FILE}/${0}`)
        .reply(200, {
          data: [
            {
              targetList: 'eth_phishing_detect_config.blocklist',
              url: testBlockedDomain,
              timestamp: 1,
            },
          ],
        });

      const { controller } = getPhishingController({
        state: {
          phishingLists: [
            {
              allowlist: [],
              blocklist: [],
              c2DomainBlocklist: [],
              blocklistPaths: {},
              fuzzylist: [],
              tolerance: 3,
              version: 1,
              name: ListNames.MetaMask,
              lastUpdated: 0,
            },
          ],
        },
      });
      await controller.updateHotlist();

      expect(controller.state.phishingLists).toStrictEqual([
        {
          allowlist: [],
          blocklist: [testBlockedDomain],
          c2DomainBlocklist: [],
          blocklistPaths: {},
          fuzzylist: [],
          tolerance: 3,
          name: ListNames.MetaMask,
          version: 1,
          lastUpdated: 1,
        },
      ]);
    });

    it('should not update phishing lists if hotlist fetch returns 404', async () => {
      nock(PHISHING_CONFIG_BASE_URL)
        .get(`${METAMASK_HOTLIST_DIFF_FILE}/${0}`)
        .reply(404);

      const { controller } = getPhishingController({
        state: {
          phishingLists: [
            {
              allowlist: [],
              blocklist: [],
              c2DomainBlocklist: [],
              blocklistPaths: {},
              fuzzylist: [],
              tolerance: 3,
              version: 1,
              name: ListNames.MetaMask,
              lastUpdated: 0,
            },
          ],
        },
      });
      await controller.updateHotlist();

      expect(controller.state.phishingLists).toStrictEqual([
        {
          ...controller.state.phishingLists[0],
          lastUpdated: 0,
        },
      ]);
    });

    it('should not make API calls to update hotlist when phishingLists array is empty', async () => {
      const testBlockedDomain = 'some-test-blocked-url.com';
      const hotlistNock = nock(PHISHING_CONFIG_BASE_URL)
        .get(`${METAMASK_HOTLIST_DIFF_FILE}/${0}`)
        .reply(200, {
          data: [
            {
              targetList: 'eth_phishing_detect_config.blocklist',
              url: testBlockedDomain,
              timestamp: 1,
            },
          ],
        });

      const { controller } = getPhishingController({
        state: {
          phishingLists: [],
        },
      });
      await controller.updateHotlist();

      expect(hotlistNock.isDone()).toBe(false);
    });

    it('should handle empty hotlist and request blocklist responses gracefully', async () => {
      nock(PHISHING_CONFIG_BASE_URL)
        .get(`${METAMASK_HOTLIST_DIFF_FILE}/0`)
        .reply(200, { data: [] });

      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(`${C2_DOMAIN_BLOCKLIST_ENDPOINT}?timestamp=0`)
        .reply(200, {
          recentlyAdded: [],
          recentlyRemoved: [],
          lastFetchedAt: 1,
        });

      const { controller } = getPhishingController({
        state: {
          phishingLists: [
            {
              allowlist: [],
              blocklist: [],
              c2DomainBlocklist: [],
              blocklistPaths: {},
              fuzzylist: [],
              tolerance: 3,
              version: 1,
              name: ListNames.MetaMask,
              lastUpdated: 0,
            },
          ],
        },
      });
      await controller.updateHotlist();
      await controller.updateC2DomainBlocklist();

      expect(controller.state.phishingLists).toStrictEqual([
        {
          allowlist: [],
          blocklist: [],
          c2DomainBlocklist: [],
          blocklistPaths: {},
          fuzzylist: [],
          tolerance: 3,
          version: 1,
          name: ListNames.MetaMask,
          lastUpdated: 0,
        },
      ]);
    });

    it('should handle errors during hotlist fetching gracefully', async () => {
      const exampleRequestBlockedHash =
        '0415f1f12f07ddc4ef7e229da747c6c53a6a6474fbaf295a35d984ec0ece9455';

      nock(PHISHING_CONFIG_BASE_URL)
        .get(`${METAMASK_HOTLIST_DIFF_FILE}/0`)
        .replyWithError('network error');

      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(`${C2_DOMAIN_BLOCKLIST_ENDPOINT}?timestamp=0`)
        .reply(200, {
          recentlyAdded: [exampleRequestBlockedHash],
          recentlyRemoved: [],
          lastFetchedAt: 1,
        });

      const { controller } = getPhishingController({
        state: {
          phishingLists: [
            {
              allowlist: [],
              blocklist: [],
              c2DomainBlocklist: [exampleRequestBlockedHash],
              blocklistPaths: {},
              fuzzylist: [],
              tolerance: 3,
              version: 1,
              name: ListNames.MetaMask,
              lastUpdated: 1,
            },
          ],
        },
      });

      await controller.updateHotlist();
      await controller.updateC2DomainBlocklist();

      expect(controller.state.phishingLists).toStrictEqual([
        {
          allowlist: [],
          blocklist: [],
          c2DomainBlocklist: [exampleRequestBlockedHash],
          blocklistPaths: {},
          fuzzylist: [],
          tolerance: 3,
          name: ListNames.MetaMask,
          version: 1,
          lastUpdated: 1,
        },
      ]);
    });
    it('should handle missing hotlist data and non-empty domain blocklist gracefully', async () => {
      const exampleRequestBlockedHash =
        '0415f1f12f07ddc4ef7e229da747c6c53a6a6474fbaf295a35d984ec0ece9455';

      nock(PHISHING_CONFIG_BASE_URL)
        .get(`${METAMASK_HOTLIST_DIFF_FILE}/0`)
        .reply(500);

      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(`${C2_DOMAIN_BLOCKLIST_ENDPOINT}?timestamp=0`)
        .reply(200, {
          recentlyAdded: [exampleRequestBlockedHash],
          recentlyRemoved: [],
          lastFetchedAt: 1,
        });

      const { controller } = getPhishingController({
        state: {
          phishingLists: [
            {
              allowlist: [],
              blocklist: [],
              c2DomainBlocklist: [],
              blocklistPaths: {},
              fuzzylist: [],
              tolerance: 3,
              version: 1,
              name: ListNames.MetaMask,
              lastUpdated: 0,
            },
          ],
        },
      });

      await controller.updateHotlist();
      await controller.updateC2DomainBlocklist();

      expect(controller.state.phishingLists).toStrictEqual([
        {
          allowlist: [],
          blocklist: [],
          c2DomainBlocklist: [exampleRequestBlockedHash],
          blocklistPaths: {},
          fuzzylist: [],
          tolerance: 3,
          name: ListNames.MetaMask,
          version: 1,
          lastUpdated: 0,
        },
      ]);
    });
  });

  describe('updateC2DomainBlocklist', () => {
    it('should update the C2 domain blocklist if the fetch returns 200', async () => {
      const exampleRequestBlockedHash =
        '0415f1f12f07ddc4ef7e229da747c6c53a6a6474fbaf295a35d984ec0ece9455';

      // Mocking the request to the C2 domain blocklist endpoint
      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(`${C2_DOMAIN_BLOCKLIST_ENDPOINT}?timestamp=0`)
        .reply(200, {
          recentlyAdded: [exampleRequestBlockedHash],
          recentlyRemoved: [],
          lastFetchedAt: 1,
        });

      const { controller } = getPhishingController({
        state: {
          phishingLists: [
            {
              allowlist: [],
              blocklist: [],
              c2DomainBlocklist: [],
              blocklistPaths: {},
              fuzzylist: [],
              tolerance: 3,
              version: 1,
              name: ListNames.MetaMask,
              lastUpdated: 0,
            },
          ],
          c2DomainBlocklistLastFetched: 0,
        },
      });

      await controller.updateC2DomainBlocklist();

      expect(controller.state.phishingLists).toStrictEqual([
        {
          allowlist: [],
          blocklist: [],
          c2DomainBlocklist: [exampleRequestBlockedHash],
          blocklistPaths: {},
          fuzzylist: [],
          tolerance: 3,
          version: 1,
          name: ListNames.MetaMask,
          lastUpdated: 0,
        },
      ]);
      expect(controller.state.c2DomainBlocklistLastFetched).toBeGreaterThan(0);
    });

    it('should not update the C2 domain blocklist if the fetch returns 404', async () => {
      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(`${C2_DOMAIN_BLOCKLIST_ENDPOINT}?timestamp=0`)
        .reply(404);

      const { controller } = getPhishingController({
        state: {
          phishingLists: [
            {
              allowlist: [],
              blocklist: [],
              c2DomainBlocklist: [],
              blocklistPaths: {},
              fuzzylist: [],
              tolerance: 3,
              version: 1,
              name: ListNames.MetaMask,
              lastUpdated: 0,
            },
          ],
          c2DomainBlocklistLastFetched: 0,
        },
      });

      await controller.updateC2DomainBlocklist();

      expect(controller.state.phishingLists).toStrictEqual([
        {
          allowlist: [],
          blocklist: [],
          c2DomainBlocklist: [],
          blocklistPaths: {},
          fuzzylist: [],
          tolerance: 3,
          version: 1,
          name: ListNames.MetaMask,
          lastUpdated: 0,
        },
      ]);
      expect(controller.state.c2DomainBlocklistLastFetched).toBe(0);
    });

    it('should update request blocklist with additions and removals', async () => {
      const exampleRequestBlockedHash =
        '0415f1f12f07ddc4ef7e229da747c6c53a6a6474fbaf295a35d984ec0ece9455';
      const exampleRequestBlockedHashTwo = 'd3bkcslj57l47pamplifyapp';

      // Mock the request blocklist response with additions and removals
      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(`${C2_DOMAIN_BLOCKLIST_ENDPOINT}?timestamp=0`)
        .reply(200, {
          recentlyAdded: [exampleRequestBlockedHash],
          recentlyRemoved: [exampleRequestBlockedHashTwo],
          lastFetchedAt: 1,
        });

      // Initialize the controller with an existing state
      const { controller } = getPhishingController({
        state: {
          phishingLists: [
            {
              allowlist: [],
              blocklist: [],
              c2DomainBlocklist: [exampleRequestBlockedHashTwo],
              blocklistPaths: {},
              fuzzylist: [],
              tolerance: 3,
              version: 1,
              name: ListNames.MetaMask,
              lastUpdated: 0,
            },
          ],
        },
      });

      await controller.updateC2DomainBlocklist();

      // Check the updated state
      expect(controller.state.phishingLists).toStrictEqual([
        {
          allowlist: [],
          blocklist: [],
          c2DomainBlocklist: [exampleRequestBlockedHash],
          blocklistPaths: {},
          fuzzylist: [],
          tolerance: 3,
          name: ListNames.MetaMask,
          version: 1,
          lastUpdated: 0,
        },
      ]);
    });

    it('should handle an update that is already in progress', async () => {
      const exampleRequestBlockedHash =
        '0415f1f12f07ddc4ef7e229da747c6c53a6a6474fbaf295a35d984ec0ece9455';

      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(`${C2_DOMAIN_BLOCKLIST_ENDPOINT}?timestamp=0`)
        .reply(200, {
          recentlyAdded: [exampleRequestBlockedHash],
          recentlyRemoved: [],
          lastFetchedAt: 1,
        });

      const { controller } = getPhishingController({
        state: {
          phishingLists: [
            {
              allowlist: [],
              blocklist: [],
              c2DomainBlocklist: [],
              blocklistPaths: {},
              fuzzylist: [],
              tolerance: 3,
              version: 1,
              name: ListNames.MetaMask,
              lastUpdated: 0,
            },
          ],
          c2DomainBlocklistLastFetched: 0,
        },
      });

      const firstUpdatePromise = controller.updateC2DomainBlocklist();
      const secondUpdatePromise = controller.updateC2DomainBlocklist();

      await firstUpdatePromise;
      await secondUpdatePromise;

      expect(controller.state.phishingLists).toStrictEqual([
        {
          allowlist: [],
          blocklist: [],
          c2DomainBlocklist: [exampleRequestBlockedHash],
          blocklistPaths: {},
          fuzzylist: [],
          tolerance: 3,
          version: 1,
          name: ListNames.MetaMask,
          lastUpdated: 0,
        },
      ]);
      expect(controller.state.c2DomainBlocklistLastFetched).toBeGreaterThan(0);
    });

    it('should handle empty recentlyAdded and recentlyRemoved in the response', async () => {
      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(`${C2_DOMAIN_BLOCKLIST_ENDPOINT}?timestamp=0`)
        .reply(200, {
          recentlyAdded: [],
          recentlyRemoved: [],
          lastFetchedAt: 1,
        });

      const { controller } = getPhishingController({
        state: {
          phishingLists: [
            {
              allowlist: [],
              blocklist: [],
              c2DomainBlocklist: [],
              blocklistPaths: {},
              fuzzylist: [],
              tolerance: 3,
              version: 1,
              name: ListNames.MetaMask,
              lastUpdated: 0,
            },
          ],
          c2DomainBlocklistLastFetched: 0,
        },
      });

      await controller.updateC2DomainBlocklist();

      expect(controller.state.phishingLists).toStrictEqual([
        {
          allowlist: [],
          blocklist: [],
          c2DomainBlocklist: [],
          blocklistPaths: {},
          fuzzylist: [],
          tolerance: 3,
          version: 1,
          name: ListNames.MetaMask,
          lastUpdated: 0,
        },
      ]);
      expect(controller.state.c2DomainBlocklistLastFetched).toBeGreaterThan(0);
    });

    it('should handle errors during C2 domain blocklist fetching gracefully', async () => {
      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(`${C2_DOMAIN_BLOCKLIST_ENDPOINT}?timestamp=0`)
        .replyWithError('network error');

      const { controller } = getPhishingController({
        state: {
          phishingLists: [
            {
              allowlist: [],
              blocklist: [],
              c2DomainBlocklist: [],
              blocklistPaths: {},
              fuzzylist: [],
              tolerance: 3,
              version: 1,
              name: ListNames.MetaMask,
              lastUpdated: 0,
            },
          ],
          c2DomainBlocklistLastFetched: 0,
        },
      });

      await controller.updateC2DomainBlocklist();

      expect(controller.state.phishingLists).toStrictEqual([
        {
          allowlist: [],
          blocklist: [],
          c2DomainBlocklist: [],
          blocklistPaths: {},
          fuzzylist: [],
          tolerance: 3,
          version: 1,
          name: ListNames.MetaMask,
          lastUpdated: 0,
        },
      ]);
      expect(controller.state.c2DomainBlocklistLastFetched).toBe(0);
    });
  });

  describe('PhishingController - isBlockedRequest', () => {
    afterEach(() => {
      nock.cleanAll();
    });

    it('should return false if c2DomainBlocklist is not defined or empty', async () => {
      nock(PHISHING_CONFIG_BASE_URL)
        .get(METAMASK_STALELIST_FILE)
        .reply(200, {
          data: {
            allowlist: [],
            blocklist: [],
            fuzzylist: [],
            tolerance: 0,
            version: 0,
            lastUpdated: 1,
          },
        })
        .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
        .reply(200, { data: [] });

      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
        .reply(200, {
          recentlyAdded: [],
          recentlyRemoved: [],
          lastFetchedAt: 1,
        });

      const { controller, rootMessenger } = getPhishingController();
      await controller.updateStalelist();
      const result = rootMessenger.call(
        'PhishingController:isBlockedRequest',
        'https://example.com',
      );
      expect(result).toMatchObject({
        result: false,
        type: PhishingDetectorResultType.C2DomainBlocklist,
      });
    });

    it('should return true if URL is in the c2DomainBlocklist', async () => {
      const exampleRequestBlockedHash =
        '0415f1f12f07ddc4ef7e229da747c6c53a6a6474fbaf295a35d984ec0ece9455';
      nock(PHISHING_CONFIG_BASE_URL)
        .get(METAMASK_STALELIST_FILE)
        .reply(200, {
          data: {
            allowlist: [],
            blocklist: [],
            fuzzylist: [],
            tolerance: 0,
            version: 0,
            lastUpdated: 1,
          },
        })
        .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
        .reply(200, { data: [] });

      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
        .reply(200, {
          recentlyAdded: [exampleRequestBlockedHash],
          recentlyRemoved: [],
          lastFetchedAt: 1,
        });

      const { controller, rootMessenger } = getPhishingController();
      await controller.updateStalelist();
      const result = rootMessenger.call(
        'PhishingController:isBlockedRequest',
        'https://develop.d3bkcslj57l47p.amplifyapp.com',
      );
      expect(result).toMatchObject({
        name: ListNames.MetaMask,
        result: true,
        type: PhishingDetectorResultType.C2DomainBlocklist,
      });
    });

    it('should return false if URL is not in the c2DomainBlocklist', async () => {
      nock(PHISHING_CONFIG_BASE_URL)
        .get(METAMASK_STALELIST_FILE)
        .reply(200, {
          data: {
            allowlist: [],
            blocklist: [],
            fuzzylist: [],
            tolerance: 0,
            version: 0,
            lastUpdated: 1,
          },
        })
        .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
        .reply(200, { data: [] });

      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
        .reply(200, {
          recentlyAdded: [],
          recentlyRemoved: [],
          lastFetchedAt: 1,
        });

      const { controller, rootMessenger } = getPhishingController();
      await controller.updateStalelist();
      const result = rootMessenger.call(
        'PhishingController:isBlockedRequest',
        'https://example.com',
      );
      expect(result).toMatchObject({
        result: false,
        type: PhishingDetectorResultType.C2DomainBlocklist,
      });
    });

    it('should return false if URL is invalid', async () => {
      nock(PHISHING_CONFIG_BASE_URL)
        .get(METAMASK_STALELIST_FILE)
        .reply(200, {
          data: {
            allowlist: [],
            blocklist: [],
            fuzzylist: [],
            tolerance: 0,
            version: 0,
            lastUpdated: 1,
          },
        })
        .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
        .reply(200, { data: [] });

      nock(CLIENT_SIDE_DETECION_BASE_URL)
        .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
        .reply(200, {
          recentlyAdded: [],
          recentlyRemoved: [],
          lastFetchedAt: 1,
        });

      const { controller, rootMessenger } = getPhishingController();
      await controller.updateStalelist();
      const result = rootMessenger.call(
        'PhishingController:isBlockedRequest',
        '#$@(%&@#$(%',
      );
      expect(result).toMatchObject({
        result: false,
        type: PhishingDetectorResultType.C2DomainBlocklist,
      });
    });
  });
  it('isBlockedRequest - should return false if the URL is in the whitelist', async () => {
    const whitelistedHostname = 'example.com';

    const { rootMessenger } = getPhishingController();
    rootMessenger.call(
      'PhishingController:bypass',
      formatHostnameToUrl(whitelistedHostname),
    );
    const result = rootMessenger.call(
      'PhishingController:isBlockedRequest',
      `https://${whitelistedHostname}/path`,
    );

    expect(result).toMatchObject({
      result: false,
      type: PhishingDetectorResultType.All,
    });
  });
  it('isBlockedRequest - should return false if the URL is in the allowlist', async () => {
    const allowlistedDomain = 'example.com';

    nock(PHISHING_CONFIG_BASE_URL)
      .get(METAMASK_STALELIST_FILE)
      .reply(200, {
        data: {
          allowlist: [allowlistedDomain],
          blocklist: [],
          blocklistPaths: [],
          fuzzylist: [],
          tolerance: 0,
          version: 0,
          lastUpdated: 1,
        },
      })
      .get(`${METAMASK_HOTLIST_DIFF_FILE}/${1}`)
      .reply(200, { data: [] });

    nock(CLIENT_SIDE_DETECION_BASE_URL)
      .get(C2_DOMAIN_BLOCKLIST_ENDPOINT)
      .reply(200, {
        recentlyAdded: [],
        recentlyRemoved: [],
        lastFetchedAt: 1,
      });

    const { controller, rootMessenger } = getPhishingController();
    await controller.updateStalelist();
    const result = rootMessenger.call(
      'PhishingController:isBlockedRequest',
      `https://${allowlistedDomain}/path`,
    );

    expect(result).toMatchObject({
      result: false,
      type: PhishingDetectorResultType.Allowlist,
    });
  });
  describe('bypass', () => {
    let controller: PhishingController;
    let rootMessenger: RootMessenger;

    beforeEach(() => {
      const { controller: createdController, rootMessenger: createdMessenger } =
        getPhishingController({
          state: {
            phishingLists: [
              {
                allowlist: [],
                blocklist: [],
                c2DomainBlocklist: [],
                blocklistPaths: {
                  'example.com': {
                    path: {},
                  },
                  'sub.example.com': {
                    path1: {
                      path2: {},
                    },
                  },
                },
                fuzzylist: [],
                tolerance: 0,
                version: 0,
                lastUpdated: 0,
                name: ListNames.MetaMask,
              },
            ],
            whitelistPaths: {},
          },
        });

      controller = createdController;
      rootMessenger = createdMessenger;
    });

    describe('whitelist', () => {
      it('should do nothing if the origin is already in the whitelist', () => {
        const origin = 'https://example.com';
        const hostname = getHostnameFromUrl(origin);

        // Call the bypass function
        rootMessenger.call('PhishingController:bypass', origin);
        rootMessenger.call('PhishingController:bypass', origin);

        // Verify that the whitelist has not changed
        expect(controller.state.whitelist).toContain(hostname);
        expect(controller.state.whitelist).toHaveLength(1); // No duplicates added
        expect(Object.keys(controller.state.whitelistPaths)).toHaveLength(0);
      });

      it('should add the origin to the whitelist if not already present', () => {
        const origin = 'https://newsite.com';
        const hostname = getHostnameFromUrl(origin);

        // Call the bypass function
        rootMessenger.call('PhishingController:bypass', origin);

        // Verify that the whitelist now includes the new origin
        expect(controller.state.whitelist).toContain(hostname);
        expect(controller.state.whitelist).toHaveLength(1);
        expect(Object.keys(controller.state.whitelistPaths)).toHaveLength(0);
      });

      it('should add punycode origins to the whitelist if not already present', () => {
        const punycodeOrigin = 'xn--fsq.com'; // Example punycode domain

        // Call the bypass function
        rootMessenger.call('PhishingController:bypass', punycodeOrigin);

        // Verify that the whitelist now includes the punycode origin
        expect(controller.state.whitelist).toContain(punycodeOrigin);
        expect(controller.state.whitelist).toHaveLength(1);
        expect(Object.keys(controller.state.whitelistPaths)).toHaveLength(0);
      });
    });

    describe('whitelistPaths', () => {
      it('adds the matched path prefix within blocklistPaths to the whitelistPaths', () => {
        const origin = 'https://sub.example.com/path1/path2/path3';
        rootMessenger.call('PhishingController:bypass', origin);

        expect(controller.state.whitelistPaths).toStrictEqual({
          'sub.example.com': {
            path1: {
              path2: {},
            },
          },
        });
        expect(controller.state.whitelist).toHaveLength(0);
      });

      it('does not add if a matched path prefix is not present', () => {
        const origin = 'https://sub.example.com/path1/path3';
        rootMessenger.call('PhishingController:bypass', origin);

        expect(controller.state.whitelistPaths).toStrictEqual({});
        expect(controller.state.whitelist).toStrictEqual(['sub.example.com']);
      });

      it('idempotent', () => {
        const origin = 'https://example.com/path';
        rootMessenger.call('PhishingController:bypass', origin);
        rootMessenger.call('PhishingController:bypass', origin);

        expect(controller.state.whitelistPaths).toStrictEqual({
          'example.com': {
            path: {},
          },
        });
        expect(controller.state.whitelist).toHaveLength(0);
      });

      it('if the pathname contains percent encoding, it is added decoded', () => {
        const origin = 'https://example.com/%70%61%74%68';
        rootMessenger.call('PhishingController:bypass', origin);

        expect(controller.state.whitelistPaths).toStrictEqual({
          'example.com': {
            path: {},
          },
        });
      });
    });
  });

  describe('scanUrl', () => {
    let rootMessenger: RootMessenger;

    const testUrl: string = 'https://example.com';
    const mockResponse: PhishingDetectionScanResult = {
      hostname: 'example.com',
      recommendedAction: RecommendedAction.None,
    };

    beforeEach(() => {
      const { rootMessenger: createdMessenger } = getPhishingController();

      rootMessenger = createdMessenger;

      vi.useFakeTimers({ now: 0 });
    });

    it('should return the scan result', async () => {
      const scope = nock(PHISHING_DETECTION_BASE_URL)
        .get(`/${PHISHING_DETECTION_SCAN_ENDPOINT}`)
        .query({ url: 'example.com' })
        .reply(200, mockResponse);

      const response = await rootMessenger.call(
        'PhishingController:scanUrl',
        testUrl,
      );
      expect(response).toMatchObject(mockResponse);
      expect(scope.isDone()).toBe(true);
    });

    it.each([
      [400, 'Bad Request'],
      [401, 'Unauthorized'],
      [403, 'Forbidden'],
      [404, 'Not Found'],
      [500, 'Internal Server Error'],
      [502, 'Bad Gateway'],
      [503, 'Service Unavailable'],
      [504, 'Gateway Timeout'],
    ])(
      'should return a PhishingDetectionScanResult with a fetchError on %i status code',
      async (statusCode, statusText) => {
        const scope = nock(PHISHING_DETECTION_BASE_URL)
          .get(`/${PHISHING_DETECTION_SCAN_ENDPOINT}`)
          .query({ url: 'example.com' })
          .reply(statusCode);

        const response = await rootMessenger.call(
          'PhishingController:scanUrl',
          testUrl,
        );
        expect(response).toMatchObject({
          hostname: '',
          recommendedAction: RecommendedAction.None,
          fetchError: `${statusCode} ${statusText}`,
        });
        expect(scope.isDone()).toBe(true);
      },
    );

    it('should return a PhishingDetectionScanResult with a fetchError on timeout', async () => {
      const scope = nock(PHISHING_DETECTION_BASE_URL)
        .get(`/${PHISHING_DETECTION_SCAN_ENDPOINT}`)
        .query({ url: 'example.com' })
        .delay(10000)
        .reply(200, {});

      const promise = rootMessenger.call('PhishingController:scanUrl', testUrl);
      vi.advanceTimersByTime(8000);
      const response = await promise;
      expect(response).toMatchObject({
        hostname: '',
        recommendedAction: RecommendedAction.None,
        fetchError: 'timeout of 8000ms exceeded',
      });
      expect(scope.isDone()).toBe(false);

      await vi.runOnlyPendingTimersAsync();
    });

    it('should only send hostname when URL contains query parameters', async () => {
      const urlWithQuery =
        'https://example.com/path?param1=value1&param2=value2';
      const expectedHostname = 'example.com';

      const scope = nock(PHISHING_DETECTION_BASE_URL)
        .get(`/${PHISHING_DETECTION_SCAN_ENDPOINT}`)
        .query({ url: expectedHostname })
        .reply(200, mockResponse);

      const response = await rootMessenger.call(
        'PhishingController:scanUrl',
        urlWithQuery,
      );
      expect(response).toMatchObject(mockResponse);
      expect(scope.isDone()).toBe(true);
    });

    it('should only send hostname when URL contains hash fragments', async () => {
      const urlWithHash = 'https://example.com/page#section1';
      const expectedHostname = 'example.com';

      const scope = nock(PHISHING_DETECTION_BASE_URL)
        .get(`/${PHISHING_DETECTION_SCAN_ENDPOINT}`)
        .query({ url: expectedHostname })
        .reply(200, mockResponse);

      const response = await rootMessenger.call(
        'PhishingController:scanUrl',
        urlWithHash,
      );
      expect(response).toMatchObject(mockResponse);
      expect(scope.isDone()).toBe(true);
    });

    it('should only send hostname for complex URLs with multiple parameters', async () => {
      const complexUrl =
        'https://sub.example.com:8080/path/to/page?q=search&utm_source=test#top';
      const expectedHostname = 'sub.example.com';

      const subdomainResponse = {
        ...mockResponse,
        hostname: 'sub.example.com',
      };

      const scope = nock(PHISHING_DETECTION_BASE_URL)
        .get(`/${PHISHING_DETECTION_SCAN_ENDPOINT}`)
        .query({ url: expectedHostname })
        .reply(200, subdomainResponse);

      const response = await rootMessenger.call(
        'PhishingController:scanUrl',
        complexUrl,
      );
      expect(response).toMatchObject(subdomainResponse);
      expect(scope.isDone()).toBe(true);
    });

    it('should return a PhishingDetectionScanResult with a fetchError on invalid URLs', async () => {
      const invalidUrls = [
        'not-a-url',
        'http://',
        'https://',
        'example',
        'http://.',
        'http://..',
        'http://../',
        'http://?',
        'http://??',
        'http://??/',
        'http://#',
        'http://##',
        'http://##/',
        'chrome://extensions',
        'file://some_file.pdf',
        'about:blank',
      ];

      for (const invalidUrl of invalidUrls) {
        const response = await rootMessenger.call(
          'PhishingController:scanUrl',
          invalidUrl,
        );
        expect(response).toMatchObject({
          hostname: '',
          recommendedAction: RecommendedAction.None,
          fetchError: 'url is not a valid web URL',
        });
      }
    });

    it('should handle URLs with authentication parameters correctly', async () => {
      const urlWithAuth = 'https://user:pass@example.com/secure';
      const expectedHostname = 'example.com';

      const scope = nock(PHISHING_DETECTION_BASE_URL)
        .get(`/${PHISHING_DETECTION_SCAN_ENDPOINT}`)
        .query({ url: expectedHostname })
        .reply(200, mockResponse);

      const response = await rootMessenger.call(
        'PhishingController:scanUrl',
        urlWithAuth,
      );
      expect(response).toMatchObject(mockResponse);
      expect(scope.isDone()).toBe(true);
    });

    describe('path-based hosts', () => {
      const hostname = 'sites.google.com';
      const maliciousUrl = 'https://sites.google.com/view/malicious-page/app';
      const maliciousParam = 'sites.google.com/view/malicious-page/app';
      const benignUrl = 'https://sites.google.com/view/benign-page';
      const benignParam = 'sites.google.com/view/benign-page';

      const mockScan = (
        url: string,
        recommendedAction: RecommendedAction,
      ): nock.Scope =>
        nock(PHISHING_DETECTION_BASE_URL)
          .get(`/${PHISHING_DETECTION_SCAN_ENDPOINT}`)
          .query({ url })
          .reply(200, { recommendedAction });

      it.each([RecommendedAction.Block, RecommendedAction.Warn])(
        'copies a %s result to the bare hostname cache key',
        async (recommendedAction) => {
          const { controller, rootMessenger: messenger } =
            getPhishingController();
          const scope = mockScan(maliciousParam, recommendedAction);

          await messenger.call('PhishingController:scanUrl', maliciousUrl);

          expect(scope.isDone()).toBe(true);
          expect(
            controller.state.urlScanCache[maliciousParam]?.data,
          ).toStrictEqual({ hostname, recommendedAction });
          expect(controller.state.urlScanCache[hostname]?.data).toStrictEqual({
            hostname,
            recommendedAction,
          });
        },
      );

      it.each([RecommendedAction.None, RecommendedAction.Verified])(
        'does not copy a %s result to the bare hostname cache key',
        async (recommendedAction) => {
          const { controller, rootMessenger: messenger } =
            getPhishingController();
          const scope = mockScan(benignParam, recommendedAction);

          await messenger.call('PhishingController:scanUrl', benignUrl);

          expect(scope.isDone()).toBe(true);
          expect(
            controller.state.urlScanCache[benignParam]?.data,
          ).toStrictEqual({ hostname, recommendedAction });
          expect(controller.state.urlScanCache[hostname]).toBeUndefined();
        },
      );

      it('does not let a later benign path clear a BLOCK on the hostname key', async () => {
        const { controller, rootMessenger: messenger } =
          getPhishingController();
        mockScan(maliciousParam, RecommendedAction.Block);
        mockScan(benignParam, RecommendedAction.None);

        await messenger.call('PhishingController:scanUrl', maliciousUrl);
        await messenger.call('PhishingController:scanUrl', benignUrl);

        expect(controller.state.urlScanCache[hostname]?.data).toStrictEqual({
          hostname,
          recommendedAction: RecommendedAction.Block,
        });
      });

      it('does not downgrade a BLOCK on the hostname key to WARN', async () => {
        const { controller, rootMessenger: messenger } =
          getPhishingController();
        mockScan(maliciousParam, RecommendedAction.Block);
        mockScan(benignParam, RecommendedAction.Warn);

        await messenger.call('PhishingController:scanUrl', maliciousUrl);
        await messenger.call('PhishingController:scanUrl', benignUrl);

        expect(controller.state.urlScanCache[hostname]?.data).toStrictEqual({
          hostname,
          recommendedAction: RecommendedAction.Block,
        });
      });

      it('upgrades a WARN on the hostname key to BLOCK', async () => {
        const { controller, rootMessenger: messenger } =
          getPhishingController();
        mockScan(benignParam, RecommendedAction.Warn);
        mockScan(maliciousParam, RecommendedAction.Block);

        await messenger.call('PhishingController:scanUrl', benignUrl);
        await messenger.call('PhishingController:scanUrl', maliciousUrl);

        expect(controller.state.urlScanCache[hostname]?.data).toStrictEqual({
          hostname,
          recommendedAction: RecommendedAction.Block,
        });
      });

      it('overrides an existing NONE hostname-level result with BLOCK', async () => {
        const { controller, rootMessenger: messenger } =
          getPhishingController();
        mockScan(hostname, RecommendedAction.None);
        mockScan(maliciousParam, RecommendedAction.Block);

        await messenger.call(
          'PhishingController:scanUrl',
          'https://sites.google.com/',
        );
        expect(controller.state.urlScanCache[hostname]?.data).toStrictEqual({
          hostname,
          recommendedAction: RecommendedAction.None,
        });

        await messenger.call('PhishingController:scanUrl', maliciousUrl);

        expect(controller.state.urlScanCache[hostname]?.data).toStrictEqual({
          hostname,
          recommendedAction: RecommendedAction.Block,
        });
      });

      /**
       * Mock a hostname-level scan whose response is held until the returned
       * `release` function is called.
       *
       * @param request - Adds the request matcher to the nock scope.
       * @param body - The response body.
       * @returns A function that lets the response through.
       */
      const mockHeldScan = (
        request: (scope: nock.Scope) => nock.Interceptor,
        body: object,
      ): (() => void) => {
        let release!: () => void;
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        request(nock(PHISHING_DETECTION_BASE_URL)).reply(async () => {
          await held;
          return [200, body];
        });
        return release;
      };

      it('does not let an in-flight hostname scan clear a BLOCK mirrored while it was pending', async () => {
        const { controller, rootMessenger: messenger } =
          getPhishingController();
        const release = mockHeldScan(
          (scope) =>
            scope
              .get(`/${PHISHING_DETECTION_SCAN_ENDPOINT}`)
              .query({ url: hostname }),
          { recommendedAction: RecommendedAction.None },
        );
        mockScan(maliciousParam, RecommendedAction.Block);

        const hostnameScan = messenger.call(
          'PhishingController:scanUrl',
          'https://sites.google.com/',
        );
        await messenger.call('PhishingController:scanUrl', maliciousUrl);
        release();
        const hostnameResult = await hostnameScan;

        expect(hostnameResult.recommendedAction).toBe(RecommendedAction.None);
        expect(controller.state.urlScanCache[hostname]?.data).toStrictEqual({
          hostname,
          recommendedAction: RecommendedAction.Block,
        });
      });

      it('does not let an in-flight bulk scan clear a BLOCK mirrored while it was pending', async () => {
        const { controller, rootMessenger: messenger } =
          getPhishingController();
        const release = mockHeldScan(
          (scope) => scope.post(`/${PHISHING_DETECTION_BULK_SCAN_ENDPOINT}`),
          {
            results: {
              [benignUrl]: {
                hostname,
                recommendedAction: RecommendedAction.None,
              },
            },
            errors: {},
          },
        );
        mockScan(maliciousParam, RecommendedAction.Block);

        const bulkScan = messenger.call('PhishingController:bulkScanUrls', [
          benignUrl,
        ]);
        await messenger.call('PhishingController:scanUrl', maliciousUrl);
        release();
        const bulkResult = await bulkScan;

        expect(bulkResult.results[benignUrl]?.recommendedAction).toBe(
          RecommendedAction.None,
        );
        expect(controller.state.urlScanCache[hostname]?.data).toStrictEqual({
          hostname,
          recommendedAction: RecommendedAction.Block,
        });
      });

      it('refreshes the hostname key when the path result is served from cache', async () => {
        const { controller, rootMessenger: messenger } =
          getPhishingController();
        const scope = mockScan(maliciousParam, RecommendedAction.Block);
        const fetchSpy = vi.spyOn(global, 'fetch');

        await messenger.call('PhishingController:scanUrl', maliciousUrl);
        vi.advanceTimersByTime(30 * 1000);
        const cached = await messenger.call(
          'PhishingController:scanUrl',
          maliciousUrl,
        );

        expect(scope.isDone()).toBe(true);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(cached.recommendedAction).toBe(RecommendedAction.Block);
        expect(controller.state.urlScanCache[maliciousParam]?.timestamp).toBe(
          0,
        );
        expect(controller.state.urlScanCache[hostname]?.timestamp).toBe(30);
      });

      it('only writes the hostname key for hosts that are not path-based', async () => {
        const { controller, rootMessenger: messenger } =
          getPhishingController();
        mockScan('example.com', RecommendedAction.Block);

        await messenger.call(
          'PhishingController:scanUrl',
          'https://example.com/some/path',
        );

        expect(Object.keys(controller.state.urlScanCache)).toStrictEqual([
          'example.com',
        ]);
      });
    });

    it('should send hostname and path for path-based gateways and cache per path', async () => {
      const urlA = 'https://ipfs.io/ipfs/QmAAA';
      const urlB = 'https://ipfs.io/ipfs/QmBBB';

      const scopeA = nock(PHISHING_DETECTION_BASE_URL)
        .get(`/${PHISHING_DETECTION_SCAN_ENDPOINT}`)
        .query({ url: 'ipfs.io/ipfs/QmAAA' })
        .reply(200, {
          recommendedAction: RecommendedAction.Warn,
        });

      const scopeB = nock(PHISHING_DETECTION_BASE_URL)
        .get(`/${PHISHING_DETECTION_SCAN_ENDPOINT}`)
        .query({ url: 'ipfs.io/ipfs/QmBBB' })
        .reply(200, {
          recommendedAction: RecommendedAction.Block,
        });

      const fetchSpy = vi.spyOn(global, 'fetch');

      const resultA1 = await rootMessenger.call(
        'PhishingController:scanUrl',
        urlA,
      );
      const resultB = await rootMessenger.call(
        'PhishingController:scanUrl',
        urlB,
      );
      const resultA2 = await rootMessenger.call(
        'PhishingController:scanUrl',
        urlA,
      );

      expect(resultA1).toMatchObject({
        hostname: 'ipfs.io',
        recommendedAction: RecommendedAction.Warn,
      });
      expect(resultB).toMatchObject({
        hostname: 'ipfs.io',
        recommendedAction: RecommendedAction.Block,
      });
      expect(resultA2).toStrictEqual(resultA1);

      expect(scopeA.isDone()).toBe(true);
      expect(scopeB.isDone()).toBe(true);
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      fetchSpy.mockRestore();
    });
  });

  describe('request source attribution', () => {
    // NOTE: nock does not model CORS preflight, so nothing here can catch a
    // server-side `Access-Control-Allow-Headers` allowlist that omits
    // `x-request-source`. That is verified against the service, not in tests.
    const scanResponse: PhishingDetectionScanResult = {
      hostname: 'example.com',
      recommendedAction: RecommendedAction.None,
    };

    it('reports the composed source on a single URL scan', async () => {
      const { rootMessenger } = getPhishingController({
        platform: RequestSourcePlatform.Mobile,
      });
      const scope = nock(PHISHING_DETECTION_BASE_URL)
        .matchHeader('x-request-source', 'mobile-browser')
        .get(`/${PHISHING_DETECTION_SCAN_ENDPOINT}`)
        .query({ url: 'example.com' })
        .reply(200, scanResponse);

      await rootMessenger.call(
        'PhishingController:scanUrl',
        'https://example.com',
        RequestSourceFlow.Browser,
      );

      expect(scope.isDone()).toBe(true);
    });

    it('reports the composed source on a bulk URL scan', async () => {
      const { rootMessenger } = getPhishingController({
        platform: RequestSourcePlatform.Extension,
      });
      const scope = nock(PHISHING_DETECTION_BASE_URL)
        .matchHeader('x-request-source', 'extension-nft-detection')
        .post(`/${PHISHING_DETECTION_BULK_SCAN_ENDPOINT}`)
        .reply(200, { results: {}, errors: {} });

      await rootMessenger.call(
        'PhishingController:bulkScanUrls',
        ['https://example.com'],
        RequestSourceFlow.NftDetection,
      );

      expect(scope.isDone()).toBe(true);
    });

    it('reports the platform sentinel when a caller omits the flow', async () => {
      const { rootMessenger } = getPhishingController({
        platform: RequestSourcePlatform.Extension,
      });
      const scope = nock(PHISHING_DETECTION_BASE_URL)
        .matchHeader('x-request-source', 'extension-unknown')
        .get(`/${PHISHING_DETECTION_SCAN_ENDPOINT}`)
        .query({ url: 'example.com' })
        .reply(200, scanResponse);

      await rootMessenger.call(
        'PhishingController:scanUrl',
        'https://example.com',
      );

      expect(scope.isDone()).toBe(true);
    });

    it('reports the bare sentinel when no platform is configured', async () => {
      const { rootMessenger } = getPhishingController();
      const scope = nock(PHISHING_DETECTION_BASE_URL)
        .matchHeader('x-request-source', 'unknown')
        .get(`/${PHISHING_DETECTION_SCAN_ENDPOINT}`)
        .query({ url: 'example.com' })
        .reply(200, scanResponse);

      await rootMessenger.call(
        'PhishingController:scanUrl',
        'https://example.com',
        RequestSourceFlow.Browser,
      );

      expect(scope.isDone()).toBe(true);
    });

    it('degrades an unrecognised flow to the platform sentinel', async () => {
      // Guards the plain-JavaScript call sites, which get no type checking.
      const { rootMessenger } = getPhishingController({
        platform: RequestSourcePlatform.Mobile,
      });
      const scope = nock(PHISHING_DETECTION_BASE_URL)
        .matchHeader('x-request-source', 'mobile-unknown')
        .get(`/${PHISHING_DETECTION_SCAN_ENDPOINT}`)
        .query({ url: 'example.com' })
        .reply(200, scanResponse);

      await rootMessenger.call(
        'PhishingController:scanUrl',
        'https://example.com',
        'browsr' as RequestSourceFlow,
      );

      expect(scope.isDone()).toBe(true);
    });
  });

  describe('bulkScanUrls', () => {
    let rootMessenger: RootMessenger;

    const testUrls: string[] = [
      'https://example1.com',
      'https://example2.com',
      'https://example3.com',
    ];
    const mockResponse: BulkPhishingDetectionScanResponse = {
      results: {
        'https://example1.com': {
          hostname: 'example1.com',
          recommendedAction: RecommendedAction.None,
        },
        'https://example2.com': {
          hostname: 'example2.com',
          recommendedAction: RecommendedAction.Block,
        },
        'https://example3.com': {
          hostname: 'example3.com',
          recommendedAction: RecommendedAction.None,
        },
      },
      errors: {},
    };

    beforeEach(() => {
      const { rootMessenger: createdMessenger } = getPhishingController();

      rootMessenger = createdMessenger;

      vi.useFakeTimers({ now: 0 });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('should return the scan results for multiple URLs', async () => {
      const scope = nock(PHISHING_DETECTION_BASE_URL)
        .post(`/${PHISHING_DETECTION_BULK_SCAN_ENDPOINT}`, {
          urls: testUrls,
        })
        .reply(200, mockResponse);

      const response = await rootMessenger.call(
        'PhishingController:bulkScanUrls',
        testUrls,
      );
      expect(response).toStrictEqual(mockResponse);
      expect(scope.isDone()).toBe(true);
    });

    it('should handle empty URL arrays', async () => {
      const response = await rootMessenger.call(
        'PhishingController:bulkScanUrls',
        [],
      );
      expect(response).toStrictEqual({
        results: {},
        errors: {},
      });
    });

    it('should enforce maximum URL limit', async () => {
      const tooManyUrls = Array(251).fill('https://example.com');
      const response = await rootMessenger.call(
        'PhishingController:bulkScanUrls',
        tooManyUrls,
      );
      expect(response).toStrictEqual({
        results: {},
        errors: {
          too_many_urls: ['Maximum of 250 URLs allowed per request'],
        },
      });
    });

    it('should validate URL length', async () => {
      const longUrl = `https://example.com/${'a'.repeat(2048)}`;
      const response = await rootMessenger.call(
        'PhishingController:bulkScanUrls',
        [longUrl],
      );
      expect(response).toStrictEqual({
        results: {},
        errors: {
          [longUrl]: ['URL length must not exceed 2048 characters'],
        },
      });
    });

    it.each([
      [400, 'Bad Request'],
      [401, 'Unauthorized'],
      [403, 'Forbidden'],
      [404, 'Not Found'],
      [500, 'Internal Server Error'],
      [502, 'Bad Gateway'],
      [503, 'Service Unavailable'],
      [504, 'Gateway Timeout'],
    ])(
      'should return an error response on %i status code',
      async (statusCode, statusText) => {
        const scope = nock(PHISHING_DETECTION_BASE_URL)
          .post(`/${PHISHING_DETECTION_BULK_SCAN_ENDPOINT}`, {
            urls: testUrls,
          })
          .reply(statusCode);

        const response = await rootMessenger.call(
          'PhishingController:bulkScanUrls',
          testUrls,
        );
        expect(response).toStrictEqual({
          results: {},
          errors: {
            api_error: [`${statusCode} ${statusText}`],
          },
        });
        expect(scope.isDone()).toBe(true);
      },
    );

    it('should handle timeouts correctly', async () => {
      const scope = nock(PHISHING_DETECTION_BASE_URL)
        .post(`/${PHISHING_DETECTION_BULK_SCAN_ENDPOINT}`, {
          urls: testUrls,
        })
        .delay(20000)
        .reply(200, {});

      const promise = rootMessenger.call(
        'PhishingController:bulkScanUrls',
        testUrls,
      );
      vi.advanceTimersByTime(15000);
      const response = await promise;
      expect(response).toStrictEqual({
        results: {},
        errors: {
          network_error: ['timeout of 15000ms exceeded'],
        },
      });
      expect(scope.isDone()).toBe(false);

      await vi.runOnlyPendingTimersAsync();
    });

    it('should process URLs in batches when more than 50 URLs are provided', async () => {
      const batchSize = 50;
      const totalUrls = 120;
      const manyUrls = Array(totalUrls)
        .fill(0)
        .map((_, i) => `https://example${i}.com`);

      // Expected batches
      const batch1 = manyUrls.slice(0, batchSize);
      const batch2 = manyUrls.slice(batchSize, 2 * batchSize);
      const batch3 = manyUrls.slice(2 * batchSize);

      // Mock responses for each batch
      const mockBatch1Response: BulkPhishingDetectionScanResponse = {
        results: batch1.reduce<Record<string, PhishingDetectionScanResult>>(
          (acc, url) => {
            acc[url] = {
              hostname: url.replace('https://', ''),
              recommendedAction: RecommendedAction.None,
            };
            return acc;
          },
          {},
        ),
        errors: {},
      };

      const mockBatch2Response: BulkPhishingDetectionScanResponse = {
        results: batch2.reduce<Record<string, PhishingDetectionScanResult>>(
          (acc, url) => {
            acc[url] = {
              hostname: url.replace('https://', ''),
              recommendedAction: RecommendedAction.None,
            };
            return acc;
          },
          {},
        ),
        errors: {},
      };

      const mockBatch3Response: BulkPhishingDetectionScanResponse = {
        results: batch3.reduce<Record<string, PhishingDetectionScanResult>>(
          (acc, url) => {
            acc[url] = {
              hostname: url.replace('https://', ''),
              recommendedAction: RecommendedAction.None,
            };
            return acc;
          },
          {},
        ),
        errors: {},
      };

      // Setup nock to handle all three batch requests
      const scope1 = nock(PHISHING_DETECTION_BASE_URL)
        .post(`/${PHISHING_DETECTION_BULK_SCAN_ENDPOINT}`, {
          urls: batch1,
        })
        .reply(200, mockBatch1Response);

      const scope2 = nock(PHISHING_DETECTION_BASE_URL)
        .post(`/${PHISHING_DETECTION_BULK_SCAN_ENDPOINT}`, {
          urls: batch2,
        })
        .reply(200, mockBatch2Response);

      const scope3 = nock(PHISHING_DETECTION_BASE_URL)
        .post(`/${PHISHING_DETECTION_BULK_SCAN_ENDPOINT}`, {
          urls: batch3,
        })
        .reply(200, mockBatch3Response);

      const response = await rootMessenger.call(
        'PhishingController:bulkScanUrls',
        manyUrls,
      );

      // Verify all scopes were called
      expect(scope1.isDone()).toBe(true);
      expect(scope2.isDone()).toBe(true);
      expect(scope3.isDone()).toBe(true);

      // Check all results were merged correctly
      const combinedResults = {
        ...mockBatch1Response.results,
        ...mockBatch2Response.results,
        ...mockBatch3Response.results,
      };

      expect(Object.keys(response.results)).toHaveLength(totalUrls);
      expect(response.results).toStrictEqual(combinedResults);
    });

    it('should handle mixed results with both successful scans and errors', async () => {
      const mixedResponse: BulkPhishingDetectionScanResponse = {
        results: {
          'https://example1.com': {
            hostname: 'example1.com',
            recommendedAction: RecommendedAction.None,
          },
        },
        errors: {
          'https://example2.com': ['Failed to process URL'],
          'https://example3.com': ['Domain not found'],
        },
      };

      const scope = nock(PHISHING_DETECTION_BASE_URL)
        .post(`/${PHISHING_DETECTION_BULK_SCAN_ENDPOINT}`, {
          urls: testUrls,
        })
        .reply(200, mixedResponse);

      const response = await rootMessenger.call(
        'PhishingController:bulkScanUrls',
        testUrls,
      );
      expect(response).toStrictEqual(mixedResponse);
      expect(scope.isDone()).toBe(true);
    });

    it('should have error merging issues when multiple batches return errors with the same key', async () => {
      // Create enough URLs to need two batches (over 50)
      const batchSize = 50;
      const totalUrls = 100;
      const manyUrls = Array(totalUrls)
        .fill(0)
        .map((_, i) => `https://example${i}.com`);

      // The URLs will be split into two batches
      const batch1 = manyUrls.slice(0, batchSize);
      const batch2 = manyUrls.slice(batchSize);

      // Setup nock to handle both batch requests with different error responses
      const scope1 = nock(PHISHING_DETECTION_BASE_URL)
        .post(`/${PHISHING_DETECTION_BULK_SCAN_ENDPOINT}`, {
          urls: batch1,
        })
        .reply(404, { error: 'Not Found' });

      const scope2 = nock(PHISHING_DETECTION_BASE_URL)
        .post(`/${PHISHING_DETECTION_BULK_SCAN_ENDPOINT}`, {
          urls: batch2,
        })
        .reply(500, { error: 'Internal Server Error' });

      const response = await rootMessenger.call(
        'PhishingController:bulkScanUrls',
        manyUrls,
      );

      expect(scope1.isDone()).toBe(true);
      expect(scope2.isDone()).toBe(true);

      // With the fixed implementation, we should now preserve all errors
      expect(response.errors).toHaveProperty('api_error');
      expect(response.errors.api_error).toHaveLength(2);
      expect(response.errors.api_error).toContain('404 Not Found');
      expect(response.errors.api_error).toContain('500 Internal Server Error');
    });

    it('should use cached results for previously scanned URLs and only fetch uncached URLs', async () => {
      const cachedUrl = 'https://cached-example.com';
      const uncachedUrl = 'https://uncached-example.com';
      const mixedUrls = [cachedUrl, uncachedUrl];

      // Set up the cache with a pre-existing result
      const cachedResult: PhishingDetectionScanResult = {
        hostname: 'cached-example.com',
        recommendedAction: RecommendedAction.None,
      };

      // First cache a result via scanUrl
      nock(PHISHING_DETECTION_BASE_URL)
        .get(
          `/${PHISHING_DETECTION_SCAN_ENDPOINT}?url=${encodeURIComponent(
            'cached-example.com',
          )}`,
        )
        .reply(200, {
          recommendedAction: RecommendedAction.None,
        });

      await rootMessenger.call('PhishingController:scanUrl', cachedUrl);

      // Now set up the mock for the bulk API call with only the uncached URL
      const expectedPostBody = {
        urls: [uncachedUrl],
      };

      const bulkApiResponse: BulkPhishingDetectionScanResponse = {
        results: {
          [uncachedUrl]: {
            hostname: 'uncached-example.com',
            recommendedAction: RecommendedAction.Warn,
          },
        },
        errors: {},
      };

      const scope = nock(PHISHING_DETECTION_BASE_URL)
        .post(`/${PHISHING_DETECTION_BULK_SCAN_ENDPOINT}`, expectedPostBody)
        .reply(200, bulkApiResponse);

      // Call bulkScanUrls with both URLs
      const response = await rootMessenger.call(
        'PhishingController:bulkScanUrls',
        mixedUrls,
      );

      // Verify that only the uncached URL was requested from the API
      expect(scope.isDone()).toBe(true);

      // Verify the combined results include both the cached and newly fetched results
      expect(response.results).toStrictEqual({
        [cachedUrl]: cachedResult,
        [uncachedUrl]: bulkApiResponse.results[uncachedUrl],
      });

      // Verify the newly fetched result is now in the cache
      const newlyCachedResult = await rootMessenger.call(
        'PhishingController:scanUrl',
        uncachedUrl,
      );
      expect(newlyCachedResult).toStrictEqual(
        bulkApiResponse.results[uncachedUrl],
      );

      // Should not make a new API call for the second scanUrl call
      // eslint-disable-next-line import-x/no-named-as-default-member
      expect(nock.pendingMocks()).toHaveLength(0);
    });
    it('should handle invalid URLs properly when mixed with valid URLs and cache results correctly', async () => {
      const validUrl = 'https://valid-example.com';
      const invalidUrl = 'not-a-url';
      const mixedUrls = [validUrl, invalidUrl];

      const bulkApiResponse: BulkPhishingDetectionScanResponse = {
        results: {
          [validUrl]: {
            hostname: 'valid-example.com',
            recommendedAction: RecommendedAction.None,
          },
        },
        errors: {},
      };

      const scope = nock(PHISHING_DETECTION_BASE_URL)
        .post(`/${PHISHING_DETECTION_BULK_SCAN_ENDPOINT}`, {
          urls: [validUrl],
        })
        .reply(200, bulkApiResponse);

      // Call bulkScanUrls with both URLs
      const response = await rootMessenger.call(
        'PhishingController:bulkScanUrls',
        mixedUrls,
      );

      // Verify that only the valid URL was requested from the API
      expect(scope.isDone()).toBe(true);

      // Verify the results include the valid URL result and an error for the invalid URL
      expect(response.results[validUrl]).toStrictEqual(
        bulkApiResponse.results[validUrl],
      );
      expect(response.errors[invalidUrl]).toContain(
        'url is not a valid web URL',
      );

      // Verify the valid result is now in the cache
      const cachedResult = await rootMessenger.call(
        'PhishingController:scanUrl',
        validUrl,
      );
      expect(cachedResult).toStrictEqual(bulkApiResponse.results[validUrl]);

      // Should not make a new API call for the cached URL
      // eslint-disable-next-line import-x/no-named-as-default-member
      expect(nock.pendingMocks()).toHaveLength(0);
    });

    it('should use cache for all URLs if all are already cached', async () => {
      // First cache the results individually
      const cachedUrls = ['https://domain1.com', 'https://domain2.com'];
      const cachedResults = [
        {
          hostname: 'domain1.com',
          recommendedAction: RecommendedAction.None,
        },
        {
          hostname: 'domain2.com',
          recommendedAction: RecommendedAction.Block,
        },
      ];

      // Set up nock for individual caching
      nock(PHISHING_DETECTION_BASE_URL)
        .get(
          `/${PHISHING_DETECTION_SCAN_ENDPOINT}?url=${encodeURIComponent(
            'domain1.com',
          )}`,
        )
        .reply(200, {
          recommendedAction: RecommendedAction.None,
        });

      nock(PHISHING_DETECTION_BASE_URL)
        .get(
          `/${PHISHING_DETECTION_SCAN_ENDPOINT}?url=${encodeURIComponent(
            'domain2.com',
          )}`,
        )
        .reply(200, {
          recommendedAction: RecommendedAction.Block,
        });

      // Cache the results
      await rootMessenger.call('PhishingController:scanUrl', cachedUrls[0]);
      await rootMessenger.call('PhishingController:scanUrl', cachedUrls[1]);

      // No API call should be made for bulkScanUrls
      const response = await rootMessenger.call(
        'PhishingController:bulkScanUrls',
        cachedUrls,
      );

      // Verify we got the results from cache
      expect(response.results[cachedUrls[0]]).toStrictEqual(cachedResults[0]);
      expect(response.results[cachedUrls[1]]).toStrictEqual(cachedResults[1]);

      // Verify no API calls were made
      // eslint-disable-next-line import-x/no-named-as-default-member
      expect(nock.pendingMocks()).toHaveLength(0);
    });
  });

  describe('scanAddress', () => {
    let rootMessenger: RootMessenger;

    const testChainId = '0x1';
    const testAddress = '0x1234567890123456789012345678901234567890';
    const mockResponse: AddressScanResult = {
      result_type: AddressScanResultType.Benign,
      label: '',
    };

    beforeEach(() => {
      const { rootMessenger: createdMessenger } = getPhishingController();

      rootMessenger = createdMessenger;

      vi.useFakeTimers({ now: 0 });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('will return the scan result for a valid address', async () => {
      const scope = nock(SECURITY_ALERTS_BASE_URL)
        .post(ADDRESS_SCAN_ENDPOINT, {
          chain: 'ethereum',
          address: testAddress.toLowerCase(),
        })
        .reply(200, mockResponse);

      const response = await rootMessenger.call(
        'PhishingController:scanAddress',
        testChainId,
        testAddress,
      );
      expect(response).toMatchObject(mockResponse);
      expect(scope.isDone()).toBe(true);
    });

    it.each([
      [400, 'Bad Request'],
      [401, 'Unauthorized'],
      [403, 'Forbidden'],
      [404, 'Not Found'],
      [500, 'Internal Server Error'],
      [502, 'Bad Gateway'],
      [503, 'Service Unavailable'],
      [504, 'Gateway Timeout'],
    ])(
      'will return an AddressScanResult with an ErrorResult on %i status code',
      async (statusCode) => {
        const scope = nock(SECURITY_ALERTS_BASE_URL)
          .post(ADDRESS_SCAN_ENDPOINT, {
            chain: 'ethereum',
            address: testAddress.toLowerCase(),
          })
          .reply(statusCode);

        const response = await rootMessenger.call(
          'PhishingController:scanAddress',
          testChainId,
          testAddress,
        );
        expect(response).toMatchObject({
          result_type: AddressScanResultType.ErrorResult,
          label: '',
        });
        expect(scope.isDone()).toBe(true);
      },
    );

    it('will return an AddressScanResult with an ErrorResult on timeout', async () => {
      const scope = nock(SECURITY_ALERTS_BASE_URL)
        .post(ADDRESS_SCAN_ENDPOINT, {
          chain: 'ethereum',
          address: testAddress.toLowerCase(),
        })
        .delay(10000)
        .reply(200, {});

      const promise = rootMessenger.call(
        'PhishingController:scanAddress',
        testChainId,
        testAddress,
      );
      vi.advanceTimersByTime(5000);
      const response = await promise;
      expect(response).toMatchObject({
        result_type: AddressScanResultType.ErrorResult,
        label: '',
      });
      expect(scope.isDone()).toBe(false);

      await vi.runOnlyPendingTimersAsync();
    });

    it('will return an AddressScanResult with an ErrorResult when address is missing', async () => {
      const response = await rootMessenger.call(
        'PhishingController:scanAddress',
        testChainId,
        '',
      );
      expect(response).toMatchObject({
        result_type: AddressScanResultType.ErrorResult,
        label: '',
      });
    });

    it('will return an AddressScanResult with an ErrorResult when chain ID is unknown', async () => {
      const unknownChainId = '0x999999';
      const response = await rootMessenger.call(
        'PhishingController:scanAddress',
        unknownChainId,
        testAddress,
      );
      expect(response).toMatchObject({
        result_type: AddressScanResultType.ErrorResult,
        label: '',
      });
    });

    it('will return an AddressScanResult with an ErrorResult for a known chain that is not supported by address scanning', async () => {
      const scope = nock(SECURITY_ALERTS_BASE_URL)
        .post(ADDRESS_SCAN_ENDPOINT)
        .reply(200, mockResponse);

      const response = await rootMessenger.call(
        'PhishingController:scanAddress',
        'solana',
        testAddress,
      );

      expect(response).toMatchObject({
        result_type: AddressScanResultType.ErrorResult,
        label: '',
      });
      expect(scope.isDone()).toBe(false);
      nock.cleanAll();
    });

    it('will normalize address to lowercase', async () => {
      const mixedCaseAddress = '0xAbCdEf1234567890123456789012345678901234';
      const scope = nock(SECURITY_ALERTS_BASE_URL)
        .post(ADDRESS_SCAN_ENDPOINT, {
          chain: 'ethereum',
          address: mixedCaseAddress.toLowerCase(),
        })
        .reply(200, mockResponse);

      const response = await rootMessenger.call(
        'PhishingController:scanAddress',
        testChainId,
        mixedCaseAddress,
      );
      expect(response).toMatchObject(mockResponse);
      expect(scope.isDone()).toBe(true);
    });

    it('will normalize chain ID to lowercase', async () => {
      const mixedCaseChainId = '0xA';
      const scope = nock(SECURITY_ALERTS_BASE_URL)
        .post(ADDRESS_SCAN_ENDPOINT, {
          chain: 'optimism',
          address: testAddress.toLowerCase(),
        })
        .reply(200, mockResponse);

      const response = await rootMessenger.call(
        'PhishingController:scanAddress',
        mixedCaseChainId,
        testAddress,
      );
      expect(response).toMatchObject(mockResponse);
      expect(scope.isDone()).toBe(true);
    });

    it('will cache scan results and return them on subsequent calls', async () => {
      const fetchSpy = vi.spyOn(global, 'fetch');

      const scope = nock(SECURITY_ALERTS_BASE_URL)
        .post(ADDRESS_SCAN_ENDPOINT, {
          chain: 'ethereum',
          address: testAddress.toLowerCase(),
        })
        .reply(200, mockResponse);

      const result1 = await rootMessenger.call(
        'PhishingController:scanAddress',
        testChainId,
        testAddress,
      );
      expect(result1).toMatchObject(mockResponse);

      const result2 = await rootMessenger.call(
        'PhishingController:scanAddress',
        testChainId,
        testAddress,
      );
      expect(result2).toMatchObject(mockResponse);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(scope.isDone()).toBe(true);

      fetchSpy.mockRestore();
    });

    it('will cache addresses per chain ID', async () => {
      const chainId1 = '0x1';
      const chainId2 = '0x89';

      const mockResponse1: AddressScanResult = {
        result_type: AddressScanResultType.Benign,
        label: 'ethereum result',
      };

      const mockResponse2: AddressScanResult = {
        result_type: AddressScanResultType.Warning,
        label: 'polygon result',
      };

      const scope1 = nock(SECURITY_ALERTS_BASE_URL)
        .post(ADDRESS_SCAN_ENDPOINT, {
          chain: 'ethereum',
          address: testAddress.toLowerCase(),
        })
        .reply(200, mockResponse1);

      const scope2 = nock(SECURITY_ALERTS_BASE_URL)
        .post(ADDRESS_SCAN_ENDPOINT, {
          chain: 'polygon',
          address: testAddress.toLowerCase(),
        })
        .reply(200, mockResponse2);

      const result1 = await rootMessenger.call(
        'PhishingController:scanAddress',
        chainId1,
        testAddress,
      );
      const result2 = await rootMessenger.call(
        'PhishingController:scanAddress',
        chainId2,
        testAddress,
      );

      expect(result1).toMatchObject(mockResponse1);
      expect(result2).toMatchObject(mockResponse2);
      expect(scope1.isDone()).toBe(true);
      expect(scope2.isDone()).toBe(true);

      const cachedResult1 = await rootMessenger.call(
        'PhishingController:scanAddress',
        chainId1,
        testAddress,
      );
      const cachedResult2 = await rootMessenger.call(
        'PhishingController:scanAddress',
        chainId2,
        testAddress,
      );

      expect(cachedResult1).toMatchObject(mockResponse1);
      expect(cachedResult2).toMatchObject(mockResponse2);
    });
  });

  describe('getApprovals', () => {
    let rootMessenger: RootMessenger;

    const testChainId = '0x1';
    const testAddress = '0x1234567890123456789012345678901234567890';
    const mockApproval = {
      allowance: { value: '1000000', usd_price: '1000.00' },
      asset: {
        type: 'ERC20',
        address: '0xtoken',
        symbol: 'TKN',
        name: 'Token',
        decimals: 18,
        logo_url: 'https://example.com/token.png',
      },
      exposure: { usd_price: '100.00', value: '100.00', raw_value: '0x64' },
      spender: {
        address: '0xspender',
        label: 'Uniswap',
        features: [
          {
            type: ApprovalFeatureType.Benign,
            feature_id: 'VERIFIED_CONTRACT',
            description: 'This contract is verified',
          },
        ],
      },
      verdict: ApprovalResultType.Benign,
    };
    const mockResponse = { approvals: [mockApproval] };

    beforeEach(() => {
      const { rootMessenger: createdMessenger } = getPhishingController();
      rootMessenger = createdMessenger;
      vi.useFakeTimers({ now: 0 });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('will return approvals for a valid address and chain', async () => {
      const scope = nock(SECURITY_ALERTS_BASE_URL)
        .post(APPROVALS_ENDPOINT, {
          chain: 'ethereum',
          address: testAddress.toLowerCase(),
        })
        .reply(200, mockResponse);

      const response = await rootMessenger.call(
        'PhishingController:getApprovals',
        testChainId,
        testAddress,
      );
      expect(response).toStrictEqual(mockResponse);
      expect(scope.isDone()).toBe(true);
    });

    it('will return empty approvals when address is missing', async () => {
      const response = await rootMessenger.call(
        'PhishingController:getApprovals',
        testChainId,
        '',
      );
      expect(response).toStrictEqual({ approvals: [] });
    });

    it('will return empty approvals when chainId is missing', async () => {
      const response = await rootMessenger.call(
        'PhishingController:getApprovals',
        '',
        testAddress,
      );
      expect(response).toStrictEqual({ approvals: [] });
    });

    it('will return empty approvals for unknown chain ID', async () => {
      const response = await rootMessenger.call(
        'PhishingController:getApprovals',
        '0x999999',
        testAddress,
      );
      expect(response).toStrictEqual({ approvals: [] });
    });

    it('will return empty approvals for chains not supported by the approvals API', async () => {
      const response = await rootMessenger.call(
        'PhishingController:getApprovals',
        '0x82750',
        testAddress,
      );
      expect(response).toStrictEqual({ approvals: [] });
    });

    it.each([
      [400, 'Bad Request'],
      [500, 'Internal Server Error'],
    ])('will return empty approvals on %i HTTP error', async (statusCode) => {
      const scope = nock(SECURITY_ALERTS_BASE_URL)
        .post(APPROVALS_ENDPOINT, {
          chain: 'ethereum',
          address: testAddress.toLowerCase(),
        })
        .reply(statusCode);

      const response = await rootMessenger.call(
        'PhishingController:getApprovals',
        testChainId,
        testAddress,
      );
      expect(response).toStrictEqual({ approvals: [] });
      expect(scope.isDone()).toBe(true);
    });

    it('will return empty approvals on timeout', async () => {
      const scope = nock(SECURITY_ALERTS_BASE_URL)
        .post(APPROVALS_ENDPOINT, {
          chain: 'ethereum',
          address: testAddress.toLowerCase(),
        })
        .delay(10000)
        .reply(200, mockResponse);

      const promise = rootMessenger.call(
        'PhishingController:getApprovals',
        testChainId,
        testAddress,
      );
      vi.advanceTimersByTime(5000);
      const response = await promise;
      expect(response).toStrictEqual({ approvals: [] });
      expect(scope.isDone()).toBe(false);

      await vi.runOnlyPendingTimersAsync();
    });

    it('will normalize address to lowercase before API call', async () => {
      const mixedCaseAddress = '0xAbCdEf1234567890123456789012345678901234';
      const scope = nock(SECURITY_ALERTS_BASE_URL)
        .post(APPROVALS_ENDPOINT, {
          chain: 'ethereum',
          address: mixedCaseAddress.toLowerCase(),
        })
        .reply(200, mockResponse);

      const response = await rootMessenger.call(
        'PhishingController:getApprovals',
        testChainId,
        mixedCaseAddress,
      );
      expect(response).toStrictEqual(mockResponse);
      expect(scope.isDone()).toBe(true);
    });

    it('will normalize chainId and resolve to chain name', async () => {
      const mixedCaseChainId = '0xA';
      const scope = nock(SECURITY_ALERTS_BASE_URL)
        .post(APPROVALS_ENDPOINT, {
          chain: 'optimism',
          address: testAddress.toLowerCase(),
        })
        .reply(200, mockResponse);

      const response = await rootMessenger.call(
        'PhishingController:getApprovals',
        mixedCaseChainId,
        testAddress,
      );
      expect(response).toStrictEqual(mockResponse);
      expect(scope.isDone()).toBe(true);
    });
  });
});

describe('URL Scan Cache', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
  });
  afterEach(() => {
    vi.useRealTimers();
    nock.cleanAll();
  });

  it('should cache scan results and return them on subsequent calls', async () => {
    const testDomain = 'example.com';

    // Spy on the fetch function to track calls
    const fetchSpy = vi.spyOn(global, 'fetch');

    nock(PHISHING_DETECTION_BASE_URL)
      .get(
        `/${PHISHING_DETECTION_SCAN_ENDPOINT}?url=${encodeURIComponent(
          testDomain,
        )}`,
      )
      .reply(200, {
        recommendedAction: RecommendedAction.None,
      });

    const { rootMessenger } = getPhishingController();

    const result1 = await rootMessenger.call(
      'PhishingController:scanUrl',
      `https://${testDomain}`,
    );
    expect(result1).toStrictEqual({
      hostname: testDomain,
      recommendedAction: RecommendedAction.None,
    });

    const result2 = await rootMessenger.call(
      'PhishingController:scanUrl',
      `https://${testDomain}`,
    );
    expect(result2).toStrictEqual({
      hostname: testDomain,
      recommendedAction: RecommendedAction.None,
    });

    // Verify that fetch was called exactly once
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    fetchSpy.mockRestore();
  });

  it('should expire cache entries after TTL', async () => {
    const testDomain = 'example.com';
    const cacheTTL = 300; // 5 minutes

    nock(PHISHING_DETECTION_BASE_URL)
      .get(
        `/${PHISHING_DETECTION_SCAN_ENDPOINT}?url=${encodeURIComponent(
          testDomain,
        )}`,
      )
      .reply(200, {
        recommendedAction: RecommendedAction.None,
      })
      .get(
        `/${PHISHING_DETECTION_SCAN_ENDPOINT}?url=${encodeURIComponent(
          testDomain,
        )}`,
      )
      .reply(200, {
        recommendedAction: RecommendedAction.None,
      });

    const { rootMessenger } = getPhishingController({
      urlScanCacheTTL: cacheTTL,
    });

    await rootMessenger.call(
      'PhishingController:scanUrl',
      `https://${testDomain}`,
    );

    // Before TTL expires, should use cache
    vi.advanceTimersByTime((cacheTTL - 10) * 1000);
    await rootMessenger.call(
      'PhishingController:scanUrl',
      `https://${testDomain}`,
    );
    expect(nock.pendingMocks()).toHaveLength(1); // One mock remaining

    // After TTL expires, should fetch again
    vi.advanceTimersByTime(11 * 1000);
    await rootMessenger.call(
      'PhishingController:scanUrl',
      `https://${testDomain}`,
    );
    expect(nock.pendingMocks()).toHaveLength(0); // All mocks used
  });

  it('should evict oldest entries when cache exceeds max size', async () => {
    const maxCacheSize = 2;
    const domains = ['domain1.com', 'domain2.com', 'domain3.com'];

    // Setup nock to respond to all three domains
    domains.forEach((domain) => {
      nock(PHISHING_DETECTION_BASE_URL)
        .get(
          `/${PHISHING_DETECTION_SCAN_ENDPOINT}?url=${encodeURIComponent(
            domain,
          )}`,
        )
        .reply(200, {
          recommendedAction: RecommendedAction.None,
        });
    });

    // Setup a second request for the first domain
    nock(PHISHING_DETECTION_BASE_URL)
      .get(
        `/${PHISHING_DETECTION_SCAN_ENDPOINT}?url=${encodeURIComponent(
          domains[0],
        )}`,
      )
      .reply(200, {
        recommendedAction: RecommendedAction.Warn,
      });

    const { rootMessenger } = getPhishingController({
      urlScanCacheMaxSize: maxCacheSize,
    });

    // Fill the cache
    await rootMessenger.call(
      'PhishingController:scanUrl',
      `https://${domains[0]}`,
    );
    vi.advanceTimersByTime(1000); // Ensure different timestamps
    await rootMessenger.call(
      'PhishingController:scanUrl',
      `https://${domains[1]}`,
    );

    // This should evict the oldest entry (domain1)
    vi.advanceTimersByTime(1000);
    await rootMessenger.call(
      'PhishingController:scanUrl',
      `https://${domains[2]}`,
    );

    // Now domain1 should not be in cache and require a new fetch
    await rootMessenger.call(
      'PhishingController:scanUrl',
      `https://${domains[0]}`,
    );

    // All mocks should be used
    expect(nock.isDone()).toBe(true);
  });

  it('should handle fetch errors and not cache them', async () => {
    const testDomain = 'example.com';

    nock(PHISHING_DETECTION_BASE_URL)
      .get(
        `/${PHISHING_DETECTION_SCAN_ENDPOINT}?url=${encodeURIComponent(
          testDomain,
        )}`,
      )
      .reply(500, { error: 'Internal Server Error' })
      .get(
        `/${PHISHING_DETECTION_SCAN_ENDPOINT}?url=${encodeURIComponent(
          testDomain,
        )}`,
      )
      .reply(200, {
        recommendedAction: RecommendedAction.None,
      });

    const { rootMessenger } = getPhishingController();

    // First call should result in an error response
    const result1 = await rootMessenger.call(
      'PhishingController:scanUrl',
      `https://${testDomain}`,
    );
    expect(result1.fetchError).toBeDefined();

    // Second call should try again (not use cache since errors aren't cached)
    const result2 = await rootMessenger.call(
      'PhishingController:scanUrl',
      `https://${testDomain}`,
    );
    expect(result2.fetchError).toBeUndefined();
    expect(result2.recommendedAction).toBe(RecommendedAction.None);

    // All mocks should be used
    expect(nock.isDone()).toBe(true);
  });

  it('should handle timeout errors and not cache them', async () => {
    const testDomain = 'example.com';

    // First mock a timeout/error response
    nock(PHISHING_DETECTION_BASE_URL)
      .get(
        `/${PHISHING_DETECTION_SCAN_ENDPOINT}?url=${encodeURIComponent(
          testDomain,
        )}`,
      )
      .replyWithError('connection timeout')
      .get(
        `/${PHISHING_DETECTION_SCAN_ENDPOINT}?url=${encodeURIComponent(
          testDomain,
        )}`,
      )
      .reply(200, {
        recommendedAction: RecommendedAction.None,
      });

    const { rootMessenger } = getPhishingController();

    // First call should result in an error
    const result1 = await rootMessenger.call(
      'PhishingController:scanUrl',
      `https://${testDomain}`,
    );
    expect(result1.fetchError).toBeDefined();

    // Second call should succeed (not use cache since errors aren't cached)
    const result2 = await rootMessenger.call(
      'PhishingController:scanUrl',
      `https://${testDomain}`,
    );
    expect(result2.fetchError).toBeUndefined();
    expect(result2.recommendedAction).toBe(RecommendedAction.None);

    // All mocks should be used
    expect(nock.isDone()).toBe(true);
  });

  it('should handle invalid URLs and not cache them', async () => {
    const invalidUrl = 'not-a-valid-url';

    const { rootMessenger } = getPhishingController();

    // First call should return an error for invalid URL
    const result1 = await rootMessenger.call(
      'PhishingController:scanUrl',
      invalidUrl,
    );
    expect(result1.fetchError).toBeDefined();

    // Second call should also return an error (not from cache)
    const result2 = await rootMessenger.call(
      'PhishingController:scanUrl',
      invalidUrl,
    );
    expect(result2.fetchError).toBeDefined();
  });

  describe('metadata', () => {
    it('includes expected state in debug snapshots', () => {
      const { controller } = getPhishingController();

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'includeInDebugSnapshot',
        ),
      ).toMatchInlineSnapshot(`{}`);
    });

    it('includes expected state in state logs', () => {
      const { controller } = getPhishingController();

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'includeInStateLogs',
        ),
      ).toMatchInlineSnapshot(`
        {
          "c2DomainBlocklistLastFetched": 0,
          "hotlistLastFetched": 0,
          "stalelistLastFetched": 0,
        }
      `);
    });

    it('persists expected state', () => {
      const { controller } = getPhishingController();

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'persist',
        ),
      ).toMatchInlineSnapshot(`
        {
          "addressScanCache": {},
          "c2DomainBlocklistLastFetched": 0,
          "hotlistLastFetched": 0,
          "phishingLists": [],
          "stalelistLastFetched": 0,
          "tokenScanCache": {},
          "urlScanCache": {},
          "whitelist": [],
          "whitelistPaths": {},
        }
      `);
    });

    it('includes expected state in UI', () => {
      const { controller } = getPhishingController();

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'usedInUi',
        ),
      ).toMatchInlineSnapshot(`
        {
          "addressScanCache": {},
          "tokenScanCache": {},
          "urlScanCache": {},
        }
      `);
    });
  });
});

describe('Transaction Controller State Change Integration', () => {
  let controller: PhishingController;
  let globalMessenger: RootMessenger;
  let bulkScanTokensSpy: MockInstance;

  beforeEach(() => {
    const { messenger, rootMessenger } = setupMessenger();

    globalMessenger = rootMessenger;

    controller = new PhishingController({
      messenger,
    });

    bulkScanTokensSpy = vi
      .spyOn(controller, 'bulkScanTokens')
      .mockResolvedValue({});
  });

  afterEach(() => {
    bulkScanTokensSpy.mockRestore();
  });

  it('triggers bulk token scanning when transaction with token balance changes is added', async () => {
    const mockTransaction = createMockTransaction('test-tx-1', [
      TEST_ADDRESSES.USDC,
      TEST_ADDRESSES.MOCK_TOKEN_1,
    ]);
    const stateChangePayload = createMockStateChangePayload([mockTransaction]);

    globalMessenger.publish(
      'TransactionController:stateChange',
      stateChangePayload,
      [
        {
          op: 'add' as const,
          path: ['transactions', 0],
          value: mockTransaction,
        },
      ],
    );

    await new Promise((resolve) => process.nextTick(resolve));

    expect(bulkScanTokensSpy).toHaveBeenCalledWith({
      chainId: mockTransaction.chainId.toLowerCase(),
      tokens: [
        TEST_ADDRESSES.USDC.toLowerCase(),
        TEST_ADDRESSES.MOCK_TOKEN_1.toLowerCase(),
      ],
    });
  });

  it('triggers bulk token scanning when patch path includes simulationData', async () => {
    const mockTransaction = createMockTransaction('test-tx-1', [
      TEST_ADDRESSES.USDC,
      TEST_ADDRESSES.MOCK_TOKEN_1,
    ]);
    const stateChangePayload = createMockStateChangePayload([mockTransaction]);

    globalMessenger.publish(
      'TransactionController:stateChange',
      stateChangePayload,
      [
        {
          op: 'add' as const,
          path: ['transactions', 0, 'simulationData'],
          value: mockTransaction.simulationData,
        },
      ],
    );
    await new Promise((resolve) => process.nextTick(resolve));

    expect(bulkScanTokensSpy).toHaveBeenCalledWith({
      chainId: mockTransaction.chainId.toLowerCase(),
      tokens: [
        TEST_ADDRESSES.USDC.toLowerCase(),
        TEST_ADDRESSES.MOCK_TOKEN_1.toLowerCase(),
      ],
    });
  });

  it('skips processing when patch operation is remove', async () => {
    const mockTransaction = createMockTransaction('test-tx-1', [
      TEST_ADDRESSES.USDC,
    ]);

    const stateChangePayload = createMockStateChangePayload([]);

    globalMessenger.publish(
      'TransactionController:stateChange',
      stateChangePayload,
      [
        {
          op: 'remove' as const,
          path: ['transactions', 0],
          value: mockTransaction,
        },
      ],
    );

    await new Promise((resolve) => process.nextTick(resolve));

    expect(bulkScanTokensSpy).not.toHaveBeenCalled();
  });

  it('does not trigger bulk token scanning when transaction has no token balance changes', async () => {
    const mockTransaction = createMockTransaction('test-tx-1', []);

    const stateChangePayload = createMockStateChangePayload([mockTransaction]);

    globalMessenger.publish(
      'TransactionController:stateChange',
      stateChangePayload,
      [
        {
          op: 'add' as const,
          path: ['transactions', 0],
          value: mockTransaction,
        },
      ],
    );

    await new Promise((resolve) => process.nextTick(resolve));

    expect(bulkScanTokensSpy).not.toHaveBeenCalled();
  });

  it('does not trigger bulk token scanning when using default tokenAddresses parameter', async () => {
    const mockTransaction = createMockTransaction('test-tx-2');

    const stateChangePayload = createMockStateChangePayload([mockTransaction]);

    globalMessenger.publish(
      'TransactionController:stateChange',
      stateChangePayload,
      [
        {
          op: 'add' as const,
          path: ['transactions', 0],
          value: mockTransaction,
        },
      ],
    );

    await new Promise((resolve) => process.nextTick(resolve));

    expect(bulkScanTokensSpy).not.toHaveBeenCalled();
  });

  it('handles errors in transaction state change processing', async () => {
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    const stateChangePayload = createMockStateChangePayload([]);

    globalMessenger.publish(
      'TransactionController:stateChange',
      stateChangePayload,
      [
        {
          op: 'add' as const,
          path: ['transactions', 0],
          value: null,
        },
      ],
    );

    await new Promise((resolve) => process.nextTick(resolve));

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      'Error processing transaction state change:',
      expect.any(Error),
    );

    consoleErrorSpy.mockRestore();
  });

  it('handles errors in bulk token scanning', async () => {
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    bulkScanTokensSpy.mockRejectedValue(new Error('Scanning failed'));

    const mockTransaction = createMockTransaction('test-tx-1', [
      TEST_ADDRESSES.USDC,
    ]);

    const stateChangePayload = createMockStateChangePayload([mockTransaction]);

    globalMessenger.publish(
      'TransactionController:stateChange',
      stateChangePayload,
      [
        {
          op: 'add' as const,
          path: ['transactions', 0],
          value: mockTransaction,
        },
      ],
    );

    await new Promise((resolve) => process.nextTick(resolve));

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      'Error scanning tokens for chain 0x1:',
      expect.any(Error),
    );

    consoleErrorSpy.mockRestore();
  });

  it('continues bulk token scanning if known recipient updates fail', async () => {
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    const mockTransaction = createMockTransaction('test-tx-1', [
      TEST_ADDRESSES.USDC,
      TEST_ADDRESSES.MOCK_TOKEN_1,
    ]);

    globalMessenger.publish(
      'TransactionController:stateChange',
      {
        ...createMockStateChangePayload([mockTransaction]),
        transactions: undefined,
      } as unknown as TransactionControllerState,
      [
        {
          op: 'replace' as const,
          path: ['transactions'],
          value: undefined,
        },
        {
          op: 'add' as const,
          path: ['transactions', 0],
          value: mockTransaction,
        },
      ],
    );

    await new Promise((resolve) => process.nextTick(resolve));

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      'Error updating known recipients from transaction state:',
      expect.any(Error),
    );
    expect(bulkScanTokensSpy).toHaveBeenCalledWith({
      chainId: mockTransaction.chainId.toLowerCase(),
      tokens: [
        TEST_ADDRESSES.USDC.toLowerCase(),
        TEST_ADDRESSES.MOCK_TOKEN_1.toLowerCase(),
      ],
    });

    consoleErrorSpy.mockRestore();
  });
});

describe('Address poisoning detection', () => {
  const ADDRESS_BOOK_RECIPIENT =
    '0x1234bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb5678' as `0x${string}`;
  const CONFIRMED_TX_RECIPIENT =
    '0x1234cccccccccccccccccccccccccccccccc9abc' as `0x${string}`;
  const CANDIDATE_ADDRESS =
    '0x1234aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa5678' as `0x${string}`;
  const TX_CANDIDATE_ADDRESS =
    '0x1234aaaacccccccccccccccccccccccccccc9abc' as `0x${string}`;

  it('hydrates known recipients from confirmed transactions and address book state', () => {
    const confirmedTransaction = createMockTransaction('confirmed-tx', [], {
      status: TransactionStatus.confirmed,
      type: TransactionType.simpleSend,
      txParams: {
        from: TEST_ADDRESSES.FROM_ADDRESS,
        to: CONFIRMED_TX_RECIPIENT,
        value: '0x0',
      },
    });

    const { messenger } = setupMessenger({
      transactionControllerState: {
        ...getDefaultTransactionControllerState(),
        transactions: [confirmedTransaction],
      },
      addressBookControllerState: {
        addressBook: {
          '0x1': {
            [ADDRESS_BOOK_RECIPIENT]: {
              address: ADDRESS_BOOK_RECIPIENT,
              name: 'Known recipient',
              chainId: '0x1',
              memo: '',
              isEns: false,
            },
          },
        },
      },
    });

    const controller = new PhishingController({
      messenger,
    });

    expect(controller.checkAddressPoisoning(CANDIDATE_ADDRESS)).toMatchObject([
      {
        knownAddress: ADDRESS_BOOK_RECIPIENT,
        prefixMatchLength: 4,
        suffixMatchLength: 4,
        poisoningScore: 8,
      },
    ]);

    expect(
      controller.checkAddressPoisoning(TX_CANDIDATE_ADDRESS),
    ).toMatchObject([
      {
        knownAddress: CONFIRMED_TX_RECIPIENT,
        prefixMatchLength: 4,
        suffixMatchLength: 32,
        poisoningScore: 36,
      },
    ]);
  });

  it('uses the decoded token recipient instead of the token contract for confirmed token transfers', () => {
    const TOKEN_CONTRACT =
      '0xdddd111111111111111111111111111111119999' as `0x${string}`;
    const CONTRACT_CANDIDATE_ADDRESS =
      '0xddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa9999' as `0x${string}`;
    // transfer(address _to, uint256 _value) sending tokens to CONFIRMED_TX_RECIPIENT
    const transferData =
      `0xa9059cbb000000000000000000000000${CONFIRMED_TX_RECIPIENT.slice(
        2,
      )}0000000000000000000000000000000000000000000000000000000000000064` as `0x${string}`;

    const tokenTransferTransaction = createMockTransaction(
      'token-transfer-tx',
      [],
      {
        status: TransactionStatus.confirmed,
        type: TransactionType.tokenMethodTransfer,
        txParams: {
          from: TEST_ADDRESSES.FROM_ADDRESS,
          to: TOKEN_CONTRACT,
          value: '0x0',
          data: transferData,
        },
      },
    );

    const { messenger } = setupMessenger({
      transactionControllerState: {
        ...getDefaultTransactionControllerState(),
        transactions: [tokenTransferTransaction],
      },
    });

    const controller = new PhishingController({
      messenger,
    });

    expect(
      controller.checkAddressPoisoning(TX_CANDIDATE_ADDRESS),
    ).toMatchObject([
      {
        knownAddress: CONFIRMED_TX_RECIPIENT,
        prefixMatchLength: 4,
        suffixMatchLength: 32,
        poisoningScore: 36,
      },
    ]);

    expect(
      controller.checkAddressPoisoning(CONTRACT_CANDIDATE_ADDRESS),
    ).toStrictEqual([]);
  });

  it('does not add token contracts from confirmed approve transactions', () => {
    const TOKEN_CONTRACT =
      '0xdddd111111111111111111111111111111119999' as `0x${string}`;
    const CONTRACT_CANDIDATE_ADDRESS =
      '0xddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa9999' as `0x${string}`;

    const approveTransaction = createMockTransaction('approve-tx', [], {
      status: TransactionStatus.confirmed,
      type: TransactionType.tokenMethodApprove,
      txParams: {
        from: TEST_ADDRESSES.FROM_ADDRESS,
        to: TOKEN_CONTRACT,
        value: '0x0',
        data: '0x095ea7b3000000000000000000000000cccccccccccccccccccccccccccccccccccccccc0000000000000000000000000000000000000000000000000000000000000001',
      },
    });

    const { messenger } = setupMessenger({
      transactionControllerState: {
        ...getDefaultTransactionControllerState(),
        transactions: [approveTransaction],
      },
    });

    const controller = new PhishingController({
      messenger,
    });

    expect(
      controller.checkAddressPoisoning(CONTRACT_CANDIDATE_ADDRESS),
    ).toStrictEqual([]);
  });

  it('hydrates swap-and-send payees rather than the swap contract', () => {
    const SWAP_CONTRACT =
      '0xdddd111111111111111111111111111111119999' as `0x${string}`;
    const CONTRACT_CANDIDATE_ADDRESS =
      '0xddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa9999' as `0x${string}`;

    const swapAndSendTransaction = createMockTransaction(
      'swap-and-send-tx',
      [],
      {
        status: TransactionStatus.confirmed,
        type: TransactionType.swapAndSend,
        swapAndSendRecipient: CONFIRMED_TX_RECIPIENT,
        txParams: {
          from: TEST_ADDRESSES.FROM_ADDRESS,
          to: SWAP_CONTRACT,
          value: '0x0',
        },
      },
    );

    const { messenger } = setupMessenger({
      transactionControllerState: {
        ...getDefaultTransactionControllerState(),
        transactions: [swapAndSendTransaction],
      },
    });

    const controller = new PhishingController({
      messenger,
    });

    expect(
      controller.checkAddressPoisoning(TX_CANDIDATE_ADDRESS),
    ).toMatchObject([
      {
        knownAddress: CONFIRMED_TX_RECIPIENT,
        prefixMatchLength: 4,
        suffixMatchLength: 32,
        poisoningScore: 36,
      },
    ]);

    expect(
      controller.checkAddressPoisoning(CONTRACT_CANDIDATE_ADDRESS),
    ).toStrictEqual([]);
  });

  it('ignores confirmed send recipients that are not valid hex addresses', () => {
    const confirmedTransaction = createMockTransaction(
      'invalid-recipient-tx',
      [],
      {
        status: TransactionStatus.confirmed,
        type: TransactionType.simpleSend,
        txParams: {
          from: TEST_ADDRESSES.FROM_ADDRESS,
          to: '0x1',
          value: '0x0',
        },
      },
    );

    const { messenger } = setupMessenger({
      transactionControllerState: {
        ...getDefaultTransactionControllerState(),
        transactions: [confirmedTransaction],
      },
    });

    const controller = new PhishingController({
      messenger,
    });

    expect(controller.checkAddressPoisoning(CANDIDATE_ADDRESS)).toStrictEqual(
      [],
    );
  });

  it('ignores non-confirmed transactions when hydrating known recipients', () => {
    const { messenger } = setupMessenger({
      transactionControllerState: {
        ...getDefaultTransactionControllerState(),
        transactions: [
          createMockTransaction('unapproved-tx', [], {
            status: TransactionStatus.unapproved,
            txParams: {
              from: TEST_ADDRESSES.FROM_ADDRESS,
              to: ADDRESS_BOOK_RECIPIENT,
              value: '0x0',
            },
          }),
        ],
      },
    });

    const controller = new PhishingController({
      messenger,
    });

    expect(controller.checkAddressPoisoning(CANDIDATE_ADDRESS)).toStrictEqual(
      [],
    );
  });

  it('updates known recipients when address book state changes', async () => {
    const { messenger, rootMessenger } = setupMessenger();

    const controller = new PhishingController({
      messenger,
    });

    expect(controller.checkAddressPoisoning(CANDIDATE_ADDRESS)).toStrictEqual(
      [],
    );

    rootMessenger.publish(
      'AddressBookController:stateChange',
      {
        addressBook: {
          '0x1': {
            [ADDRESS_BOOK_RECIPIENT]: {
              address: ADDRESS_BOOK_RECIPIENT,
              name: 'Known recipient',
              chainId: '0x1',
              memo: '',
              isEns: false,
            },
          },
        },
      },
      [],
    );

    await new Promise((resolve) => process.nextTick(resolve));

    expect(controller.checkAddressPoisoning(CANDIDATE_ADDRESS)).toMatchObject([
      {
        knownAddress: ADDRESS_BOOK_RECIPIENT,
        prefixMatchLength: 4,
        suffixMatchLength: 4,
        poisoningScore: 8,
      },
    ]);
  });

  it('updates known recipients when confirmed transactions change', async () => {
    const { messenger, rootMessenger } = setupMessenger();

    const controller = new PhishingController({
      messenger,
    });

    const confirmedTransaction = createMockTransaction('confirmed-tx', [], {
      status: TransactionStatus.confirmed,
      type: TransactionType.simpleSend,
      txParams: {
        from: TEST_ADDRESSES.FROM_ADDRESS,
        to: ADDRESS_BOOK_RECIPIENT,
        value: '0x0',
      },
    });

    rootMessenger.publish(
      'TransactionController:stateChange',
      createMockStateChangePayload([confirmedTransaction]),
      [
        {
          op: 'add' as const,
          path: ['transactions', 0],
          value: confirmedTransaction,
        },
      ],
    );

    await new Promise((resolve) => process.nextTick(resolve));

    expect(controller.checkAddressPoisoning(CANDIDATE_ADDRESS)).toMatchObject([
      {
        knownAddress: ADDRESS_BOOK_RECIPIENT,
        prefixMatchLength: 4,
        suffixMatchLength: 4,
        poisoningScore: 8,
      },
    ]);
  });

  it('updates transaction recipients when a confirmed transaction recipient changes', async () => {
    const originalTransaction = createMockTransaction('confirmed-tx', [], {
      status: TransactionStatus.confirmed,
      type: TransactionType.simpleSend,
      txParams: {
        from: TEST_ADDRESSES.FROM_ADDRESS,
        to: ADDRESS_BOOK_RECIPIENT,
        value: '0x0',
      },
    });
    const updatedTransaction = createMockTransaction('confirmed-tx', [], {
      status: TransactionStatus.confirmed,
      type: TransactionType.simpleSend,
      txParams: {
        from: TEST_ADDRESSES.FROM_ADDRESS,
        to: CONFIRMED_TX_RECIPIENT,
        value: '0x0',
      },
    });
    const { messenger, rootMessenger } = setupMessenger({
      transactionControllerState: {
        ...getDefaultTransactionControllerState(),
        transactions: [originalTransaction],
      },
    });

    const controller = new PhishingController({
      messenger,
    });

    expect(controller.checkAddressPoisoning(CANDIDATE_ADDRESS)).toHaveLength(1);

    rootMessenger.publish(
      'TransactionController:stateChange',
      createMockStateChangePayload([updatedTransaction]),
      [
        {
          op: 'replace' as const,
          path: ['transactions', 0],
          value: updatedTransaction,
        },
      ],
    );

    await new Promise((resolve) => process.nextTick(resolve));

    expect(controller.checkAddressPoisoning(CANDIDATE_ADDRESS)).toStrictEqual(
      [],
    );
    expect(
      controller.checkAddressPoisoning(TX_CANDIDATE_ADDRESS),
    ).toMatchObject([
      {
        knownAddress: CONFIRMED_TX_RECIPIENT,
        prefixMatchLength: 4,
        suffixMatchLength: 32,
        poisoningScore: 36,
      },
    ]);
  });

  it('keeps duplicate transaction recipients when one matching transaction recipient changes', async () => {
    const firstTransaction = createMockTransaction('confirmed-tx-1', [], {
      status: TransactionStatus.confirmed,
      type: TransactionType.simpleSend,
      txParams: {
        from: TEST_ADDRESSES.FROM_ADDRESS,
        to: ADDRESS_BOOK_RECIPIENT,
        value: '0x0',
      },
    });
    const secondTransaction = createMockTransaction('confirmed-tx-2', [], {
      status: TransactionStatus.confirmed,
      type: TransactionType.simpleSend,
      txParams: {
        from: TEST_ADDRESSES.FROM_ADDRESS,
        to: ADDRESS_BOOK_RECIPIENT,
        value: '0x0',
      },
    });
    const updatedFirstTransaction = createMockTransaction(
      'confirmed-tx-1',
      [],
      {
        status: TransactionStatus.confirmed,
        type: TransactionType.simpleSend,
        txParams: {
          from: TEST_ADDRESSES.FROM_ADDRESS,
          to: CONFIRMED_TX_RECIPIENT,
          value: '0x0',
        },
      },
    );
    const { messenger, rootMessenger } = setupMessenger({
      transactionControllerState: {
        ...getDefaultTransactionControllerState(),
        transactions: [firstTransaction, secondTransaction],
      },
    });

    const controller = new PhishingController({
      messenger,
    });

    expect(controller.checkAddressPoisoning(CANDIDATE_ADDRESS)).toHaveLength(1);

    rootMessenger.publish(
      'TransactionController:stateChange',
      createMockStateChangePayload([
        updatedFirstTransaction,
        secondTransaction,
      ]),
      [
        {
          op: 'replace' as const,
          path: ['transactions', 0],
          value: updatedFirstTransaction,
        },
      ],
    );

    await new Promise((resolve) => process.nextTick(resolve));

    expect(controller.checkAddressPoisoning(CANDIDATE_ADDRESS)).toMatchObject([
      {
        knownAddress: ADDRESS_BOOK_RECIPIENT,
        prefixMatchLength: 4,
        suffixMatchLength: 4,
        poisoningScore: 8,
      },
    ]);
    expect(
      controller.checkAddressPoisoning(TX_CANDIDATE_ADDRESS),
    ).toMatchObject([
      {
        knownAddress: CONFIRMED_TX_RECIPIENT,
        prefixMatchLength: 4,
        suffixMatchLength: 32,
        poisoningScore: 36,
      },
    ]);
  });

  it('ignores transaction state changes that do not include transaction patches', async () => {
    const { messenger, rootMessenger } = setupMessenger();

    const controller = new PhishingController({
      messenger,
    });

    rootMessenger.publish(
      'TransactionController:stateChange',
      createMockStateChangePayload([]),
      [
        {
          op: 'replace' as const,
          path: ['methodData'],
          value: {},
        },
      ],
    );

    await new Promise((resolve) => process.nextTick(resolve));

    expect(controller.checkAddressPoisoning(CANDIDATE_ADDRESS)).toStrictEqual(
      [],
    );
  });

  it('rebuilds known recipients when the transaction collection changes', async () => {
    const { messenger, rootMessenger } = setupMessenger();

    const controller = new PhishingController({
      messenger,
    });

    const confirmedTransaction = createMockTransaction('confirmed-tx', [], {
      status: TransactionStatus.confirmed,
      type: TransactionType.simpleSend,
      txParams: {
        from: TEST_ADDRESSES.FROM_ADDRESS,
        to: ADDRESS_BOOK_RECIPIENT,
        value: '0x0',
      },
    });

    rootMessenger.publish(
      'TransactionController:stateChange',
      createMockStateChangePayload([confirmedTransaction]),
      [
        {
          op: 'replace' as const,
          path: ['transactions'],
          value: [confirmedTransaction],
        },
      ],
    );

    await new Promise((resolve) => process.nextTick(resolve));

    expect(controller.checkAddressPoisoning(CANDIDATE_ADDRESS)).toHaveLength(1);
  });

  it('rebuilds known recipients when a transaction patch is not indexed by array position', async () => {
    const { messenger, rootMessenger } = setupMessenger();

    const controller = new PhishingController({
      messenger,
    });

    const confirmedTransaction = createMockTransaction('confirmed-tx', [], {
      status: TransactionStatus.confirmed,
      type: TransactionType.simpleSend,
      txParams: {
        from: TEST_ADDRESSES.FROM_ADDRESS,
        to: ADDRESS_BOOK_RECIPIENT,
        value: '0x0',
      },
    });

    rootMessenger.publish(
      'TransactionController:stateChange',
      createMockStateChangePayload([confirmedTransaction]),
      [
        {
          op: 'replace' as const,
          path: ['transactions', 'confirmed-tx'],
          value: confirmedTransaction,
        },
      ],
    );

    await new Promise((resolve) => process.nextTick(resolve));

    expect(controller.checkAddressPoisoning(CANDIDATE_ADDRESS)).toHaveLength(1);
  });

  it('rebuilds known recipients when a remove patch does not include the removed transaction', async () => {
    const confirmedTransaction = createMockTransaction('confirmed-tx', [], {
      status: TransactionStatus.confirmed,
      type: TransactionType.simpleSend,
      txParams: {
        from: TEST_ADDRESSES.FROM_ADDRESS,
        to: ADDRESS_BOOK_RECIPIENT,
        value: '0x0',
      },
    });
    const { messenger, rootMessenger } = setupMessenger({
      transactionControllerState: {
        ...getDefaultTransactionControllerState(),
        transactions: [confirmedTransaction],
      },
    });

    const controller = new PhishingController({
      messenger,
    });

    expect(controller.checkAddressPoisoning(CANDIDATE_ADDRESS)).toHaveLength(1);

    rootMessenger.publish(
      'TransactionController:stateChange',
      createMockStateChangePayload([]),
      [
        {
          op: 'remove' as const,
          path: ['transactions', 0],
        },
      ],
    );

    await new Promise((resolve) => process.nextTick(resolve));

    expect(controller.checkAddressPoisoning(CANDIDATE_ADDRESS)).toStrictEqual(
      [],
    );
  });

  it('rebuilds known recipients when the transaction array length changes', async () => {
    const confirmedTransaction = createMockTransaction('confirmed-tx', [], {
      status: TransactionStatus.confirmed,
      type: TransactionType.simpleSend,
      txParams: {
        from: TEST_ADDRESSES.FROM_ADDRESS,
        to: ADDRESS_BOOK_RECIPIENT,
        value: '0x0',
      },
    });
    const { messenger, rootMessenger } = setupMessenger({
      transactionControllerState: {
        ...getDefaultTransactionControllerState(),
        transactions: [confirmedTransaction],
      },
    });

    const controller = new PhishingController({
      messenger,
    });

    expect(controller.checkAddressPoisoning(CANDIDATE_ADDRESS)).toHaveLength(1);

    rootMessenger.publish(
      'TransactionController:stateChange',
      createMockStateChangePayload([]),
      [
        {
          op: 'replace' as const,
          path: ['transactions', 'length'],
          value: 0,
        },
      ],
    );

    await new Promise((resolve) => process.nextTick(resolve));

    expect(controller.checkAddressPoisoning(CANDIDATE_ADDRESS)).toStrictEqual(
      [],
    );
  });

  it('rebuilds duplicate transaction recipients when transactions are removed', async () => {
    const firstTransaction = createMockTransaction('confirmed-tx-1', [], {
      status: TransactionStatus.confirmed,
      type: TransactionType.simpleSend,
      txParams: {
        from: TEST_ADDRESSES.FROM_ADDRESS,
        to: ADDRESS_BOOK_RECIPIENT,
        value: '0x0',
      },
    });
    const secondTransaction = createMockTransaction('confirmed-tx-2', [], {
      status: TransactionStatus.confirmed,
      type: TransactionType.simpleSend,
      txParams: {
        from: TEST_ADDRESSES.FROM_ADDRESS,
        to: ADDRESS_BOOK_RECIPIENT,
        value: '0x0',
      },
    });
    const { messenger, rootMessenger } = setupMessenger({
      transactionControllerState: {
        ...getDefaultTransactionControllerState(),
        transactions: [firstTransaction, secondTransaction],
      },
    });

    const controller = new PhishingController({
      messenger,
    });

    expect(controller.checkAddressPoisoning(CANDIDATE_ADDRESS)).toHaveLength(1);

    rootMessenger.publish(
      'TransactionController:stateChange',
      createMockStateChangePayload([secondTransaction]),
      [
        {
          op: 'remove' as const,
          path: ['transactions', 0],
        },
      ],
    );

    await new Promise((resolve) => process.nextTick(resolve));

    expect(controller.checkAddressPoisoning(CANDIDATE_ADDRESS)).toMatchObject([
      {
        knownAddress: ADDRESS_BOOK_RECIPIENT,
        prefixMatchLength: 4,
        suffixMatchLength: 4,
        poisoningScore: 8,
      },
    ]);
  });

  it('logs when transaction state hydration fails', () => {
    const { messenger, rootMessenger } = setupMessenger();
    const error = new Error('Transaction state unavailable');
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    rootMessenger.unregisterActionHandler('TransactionController:getState');
    rootMessenger.registerActionHandler(
      'TransactionController:getState',
      () => {
        throw error;
      },
    );

    // eslint-disable-next-line no-new -- controller hydrates known recipients on construction
    new PhishingController({
      messenger,
    });

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      'Unable to hydrate known recipients from TransactionController state; address poisoning checks will not include existing confirmed transactions.',
      error,
    );

    consoleErrorSpy.mockRestore();
  });

  it('logs when address book state hydration fails', () => {
    const { messenger, rootMessenger } = setupMessenger();
    const error = new Error('Address book state unavailable');
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    rootMessenger.unregisterActionHandler('AddressBookController:getState');
    rootMessenger.registerActionHandler(
      'AddressBookController:getState',
      () => {
        throw error;
      },
    );

    // eslint-disable-next-line no-new -- controller hydrates known recipients on construction
    new PhishingController({
      messenger,
    });

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      'Unable to hydrate known recipients from AddressBookController state; address poisoning checks will not include existing address book entries.',
      error,
    );

    consoleErrorSpy.mockRestore();
  });

  it('exposes checkAddressPoisoning through the controller messenger', async () => {
    const { messenger, rootMessenger } = setupMessenger({
      addressBookControllerState: {
        addressBook: {
          '0x1': {
            [ADDRESS_BOOK_RECIPIENT]: {
              address: ADDRESS_BOOK_RECIPIENT,
              name: 'Known recipient',
              chainId: '0x1',
              memo: '',
              isEns: false,
            },
          },
        },
      },
    });

    // eslint-disable-next-line no-new -- controller registers messenger handlers as a side effect
    new PhishingController({
      messenger,
    });

    expect(
      rootMessenger.call(
        'PhishingController:checkAddressPoisoning',
        CANDIDATE_ADDRESS,
      ),
    ).toMatchObject([
      {
        knownAddress: ADDRESS_BOOK_RECIPIENT,
        prefixMatchLength: 4,
        suffixMatchLength: 4,
        poisoningScore: 8,
      },
    ]);
  });
});
