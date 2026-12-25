import { isAddress } from '@ethersproject/address';
import { Web3Provider } from '@ethersproject/providers';
import type {
  AccountsControllerSelectedEvmAccountChangeEvent,
  AccountsControllerGetAccountAction,
  AccountsControllerGetSelectedAccountAction,
} from '@metamask/accounts-controller';
import type { ApprovalControllerAddRequestAction } from '@metamask/approval-controller';
import { BaseController } from '@metamask/base-controller';
import type {
  ControllerStateChangeEvent,
  ControllerGetStateAction,
  StateMetadata,
} from '@metamask/base-controller';
import type { Hex } from '@metamask/byte-utils';
import { remove0x } from '@metamask/byte-utils';
import {
  safelyExecute,
  handleFetch,
  toChecksumHexAddress,
  BNToHex,
  fetchWithErrorHandling,
  IPFS_DEFAULT_GATEWAY_URL,
  ERC721,
  ERC1155,
  ApprovalType,
  NFT_API_BASE_URL,
  NFT_API_VERSION,
  convertHexToDecimal,
  toHex,
} from '@metamask/controller-utils';
import type { InternalAccount } from '@metamask/keyring-internal-api';
import type { Messenger } from '@metamask/messenger';
import type {
  NetworkClientId,
  NetworkControllerFindNetworkClientIdByChainIdAction,
  NetworkControllerGetNetworkClientByIdAction,
} from '@metamask/network-controller';
import type { PhishingControllerBulkScanUrlsAction } from '@metamask/phishing-controller';
import {
  RecommendedAction,
  RequestSourceFlow,
} from '@metamask/phishing-controller';
import type {
  PreferencesControllerGetStateAction,
  PreferencesControllerStateChangeEvent,
  PreferencesState,
} from '@metamask/preferences-controller';
import { rpcErrors } from '@metamask/rpc-errors';
import { Mutex } from 'async-mutex';
import BN from 'bn.js';
import { v4 as random } from 'uuid';

import type {
  AssetsContractControllerGetERC1155TokenURIAction,
  AssetsContractControllerGetERC721AssetNameAction,
  AssetsContractControllerGetERC721AssetSymbolAction,
  AssetsContractControllerGetERC721TokenURIAction,
} from './AssetsContractController-method-action-types.js';
import {
  compareNftMetadata,
  getFormattedIpfsUrl,
  hasNewCollectionFields,
  isDataUri,
  parseJsonDataUri,
  reduceInBatchesSerially,
} from './assetsUtil.js';
import { Source } from './constants.js';
import { getNftOwnershipForMultipleNfts } from './multicall.js';
import type { NftOwnershipResult } from './multicall.js';
import type { NftControllerMethodActions } from './NftController-method-action-types.js';
import type {
  ApiNftContract,
  ReservoirResponse,
  Collection,
  Attributes,
  LastSale,
  TopBid,
} from './NftDetectionController.js';

export type NFTStandardType = 'ERC721' | 'ERC1155';

type SuggestedNftMeta = {
  asset: { address: string; tokenId: string } & NftMetadata;
  id: string;
  time: number;
  type: NFTStandardType;
  interactingAddress: string;
  origin: string;
};

/**
 * Nft
 *
 * NFT representation
 *
 * address - Hex address of a ERC721 contract
 *
 * description - The NFT description
 *
 * image - URI of custom NFT image associated with this tokenId
 *
 * name - Name associated with this tokenId and contract address
 *
 * tokenId - The NFT identifier
 *
 * numberOfSales - Number of sales
 *
 * backgroundColor - The background color to be displayed with the item
 *
 * imagePreview - URI of a smaller image associated with this NFT
 *
 * imageThumbnail - URI of a thumbnail image associated with this NFT
 *
 * imageOriginal - URI of the original image associated with this NFT
 * animation - URI of a animation associated with this NFT
 * animationOriginal - URI of the original animation associated with this NFT
 * externalLink - External link containing additional information
 * creator - The NFT owner information object
 * isCurrentlyOwned - Boolean indicating whether the address/chainId combination where it's currently stored currently owns this NFT
 * transactionId - Transaction Id associated with the NFT
 * source - How the NFT was added (`custom`, `dapp` or `detected`). Set on creation; auto-detection never overwrites it, a dapp suggestion upgrades `detected`, and a manual import overrides any other source. Unset for NFTs added before this field existed.
 */
export type Nft = {
  tokenId: string;
  address: string;
  isCurrentlyOwned?: boolean;
  source?: Source;
} & NftMetadata;

type NftUpdate = {
  nft: Nft;
  newMetadata: NftMetadata;
};

/**
 * NftContract
 *
 * NFT contract information representation
 *
 * name - Contract name
 *
 * logo - Contract logo
 *
 * address - Contract address
 *
 * symbol - Contract symbol
 *
 * description - Contract description
 *
 * totalSupply - Total supply of NFTs
 *
 * assetContractType - The NFT type, it could be `semi-fungible` or `non-fungible`
 *
 * createdDate - Creation date
 *
 * schemaName - The schema followed by the contract, it could be `ERC721` or `ERC1155`
 *
 * externalLink - External link containing additional information
 */
export type NftContract = {
  name?: string;
  logo?: string;
  address: string;
  symbol?: string;
  description?: string;
  totalSupply?: string;
  assetContractType?: string;
  createdDate?: string;
  schemaName?: string;
  externalLink?: string;
};

/**
 * NftMetadata
 *
 * NFT custom information
 *
 * name - NFT custom name
 *
 * description - The NFT description
 *
 * numberOfSales - Number of sales
 *
 * backgroundColor - The background color to be displayed with the item
 *
 * image - Image custom image URI
 *
 * imagePreview - URI of a smaller image associated with this NFT
 *
 * imageThumbnail - URI of a thumbnail image associated with this NFT
 *
 * imageOriginal - URI of the original image associated with this NFT
 *
 * animation - URI of a animation associated with this NFT
 *
 * animationOriginal - URI of the original animation associated with this NFT
 * externalLink - External link containing additional information
 * creator - The NFT owner information object
 * standard - NFT standard name for the NFT, e.g., ERC-721 or ERC-1155
 */
export type NftMetadata = {
  name: string | null;
  description: string | null;
  image: string | null;
  standard: string | null;
  favorite?: boolean;
  numberOfSales?: number;
  backgroundColor?: string;
  imagePreview?: string;
  imageThumbnail?: string;
  imageOriginal?: string;
  animation?: string;
  animationOriginal?: string;
  externalLink?: string;
  creator?: string;
  transactionId?: string;
  tokenURI?: string | null;
  collection?: Collection;
  address?: string;
  attributes?: Attributes[];
  lastSale?: LastSale;
  rarityRank?: string;
  topBid?: TopBid;
  chainId?: number;
};

/**
 * NftControllerState
 *
 * NFT controller state
 *
 * allNftContracts - Object containing NFT contract information
 *
 * allNfts - Object containing NFTs per account and network
 *
 * ignoredNfts - List of NFTs that should be ignored
 */
export type NftControllerState = {
  allNftContracts: {
    [key: string]: {
      [chainId: Hex]: NftContract[];
    };
  };
  allNfts: {
    [key: string]: {
      [chainId: Hex]: Nft[];
    };
  };
  ignoredNfts: Nft[];
};

const nftControllerMetadata: StateMetadata<NftControllerState> = {
  allNftContracts: {
    includeInStateLogs: false,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  allNfts: {
    includeInStateLogs: false,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  ignoredNfts: {
    includeInStateLogs: false,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: false,
  },
};

const ALL_NFTS_STATE_KEY = 'allNfts';
const ALL_NFTS_CONTRACTS_STATE_KEY = 'allNftContracts';

type NftAsset = {
  address: string;
  tokenId: string;
};

type NftContractToAdd = {
  networkClientId: NetworkClientId;
  tokenAddress: string;
  nftMetadata: NftMetadata;
  source: Source;
};

type NftToAdd = {
  tokenAddress: string;
  tokenId: string;
  nftMetadata: NftMetadata;
  nftContract: NftContract;
  chainId: Hex;
  source: Source;
};

/**
 * The name of the {@link NftController}.
 */
const controllerName = 'NftController';

const MESSENGER_EXPOSED_METHODS = [
  'addNft',
  'addNfts',
  'addNftVerifyOwnership',
  'removeAndIgnoreNft',
  'removeNft',
  'checkAndUpdateAllNftsOwnershipStatus',
  'checkAndUpdateSingleNftOwnershipStatus',
  'isNftOwner',
] as const;

export type NftControllerGetStateAction = ControllerGetStateAction<
  typeof controllerName,
  NftControllerState
>;
export type NftControllerActions =
  | NftControllerGetStateAction
  | NftControllerMethodActions;

/**
 * The external actions available to the {@link NftController}.
 */
export type AllowedActions =
  | ApprovalControllerAddRequestAction
  | AccountsControllerGetAccountAction
  | AccountsControllerGetSelectedAccountAction
  | NetworkControllerGetNetworkClientByIdAction
  | AssetsContractControllerGetERC721AssetNameAction
  | AssetsContractControllerGetERC721AssetSymbolAction
  | AssetsContractControllerGetERC721TokenURIAction
  | AssetsContractControllerGetERC1155TokenURIAction
  | NetworkControllerFindNetworkClientIdByChainIdAction
  | PhishingControllerBulkScanUrlsAction
  | PreferencesControllerGetStateAction;

export type AllowedEvents =
  | PreferencesControllerStateChangeEvent
  | AccountsControllerSelectedEvmAccountChangeEvent;

export type NftControllerStateChangeEvent = ControllerStateChangeEvent<
  typeof controllerName,
  NftControllerState
>;

export type NftControllerEvents = NftControllerStateChangeEvent;

/**
 * The messenger of the {@link NftController}.
 */
export type NftControllerMessenger = Messenger<
  typeof controllerName,
  NftControllerActions | AllowedActions,
  NftControllerEvents | AllowedEvents
>;

export const getDefaultNftControllerState = (): NftControllerState => ({
  allNftContracts: {},
  allNfts: {},
  ignoredNfts: [],
});

const NFT_UPDATE_THRESHOLD = 500;

/**
 * Narrows an untrusted token URI metadata field to a string.
 *
 * @param value - The metadata field value.
 * @returns The value if it is a string, otherwise `null`.
 */
function toStringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/**
 * Controller that stores assets and exposes convenience methods
 */
export class NftController extends BaseController<
  typeof controllerName,
  NftControllerState,
  NftControllerMessenger
> {
  readonly #mutex = new Mutex();

  #selectedAccountId: string | undefined;

  #initialized = false;

  #ipfsGateway: string;

  #displayNftMedia: boolean;

  readonly #useIpfsSubdomains: boolean;

  #isIpfsGatewayEnabled: boolean;

  readonly #ipfsGatewayExplicit: boolean;

  readonly #displayNftMediaExplicit: boolean;

  readonly #isIpfsGatewayEnabledExplicit: boolean;

  #nftPreferencesRead = false;

  #reportedMissingNftPreferences = false;

  readonly #onNftAdded?: (data: {
    address: string;
    symbol: string | undefined;
    tokenId: string;
    standard: string | null;
    source: Source;
  }) => void;

  /**
   * Creates an NftController instance.
   *
   * @param options - The controller options.
   * @param options.ipfsGateway - The configured IPFS gateway.
   * @param options.displayNftMedia - Controls whether the NFT API is used.
   * @param options.useIpfsSubdomains - Controls whether IPFS subdomains are used.
   * @param options.isIpfsGatewayEnabled - Controls whether IPFS is enabled or not.
   * @param options.onNftAdded - Callback that is called when an NFT is added. Currently used pass data
   * for tracking the NFT added event.
   * @param options.messenger - The messenger.
   * @param options.state - Initial state to set on this controller.
   */
  constructor({
    ipfsGateway,
    displayNftMedia,
    useIpfsSubdomains = true,
    isIpfsGatewayEnabled,
    onNftAdded,
    messenger,
    state = {},
  }: {
    ipfsGateway?: string;
    displayNftMedia?: boolean;
    useIpfsSubdomains?: boolean;
    isIpfsGatewayEnabled?: boolean;
    onNftAdded?: (data: {
      address: string;
      symbol: string | undefined;
      tokenId: string;
      standard: string | null;
      source: string;
    }) => void;
    messenger: NftControllerMessenger;
    state?: Partial<NftControllerState>;
  }) {
    super({
      name: controllerName,
      metadata: nftControllerMetadata,
      messenger,
      state: {
        ...getDefaultNftControllerState(),
        ...state,
      },
    });

    this.#ipfsGatewayExplicit = ipfsGateway !== undefined;
    this.#displayNftMediaExplicit = displayNftMedia !== undefined;
    this.#isIpfsGatewayEnabledExplicit = isIpfsGatewayEnabled !== undefined;
    this.#ipfsGateway = ipfsGateway ?? IPFS_DEFAULT_GATEWAY_URL;
    this.#displayNftMedia = displayNftMedia ?? false;
    this.#useIpfsSubdomains = useIpfsSubdomains;
    this.#isIpfsGatewayEnabled = isIpfsGatewayEnabled ?? true;
    this.#onNftAdded = onNftAdded;

    this.messenger.subscribe(
      'PreferencesController:stateChange',
      this.#onPreferencesControllerStateChange.bind(this),
    );

    this.messenger.subscribe(
      'AccountsController:selectedEvmAccountChange',
      this.#onSelectedAccountChange.bind(this),
    );

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );
  }

  /**
   * Complete initialization once the controllers this controller reads from
   * have been constructed: read the selected account from
   * `AccountsController`, and the IPFS gateway and NFT media preferences when
   * those options were not passed to the constructor.
   *
   * The constructor does not call other controllers, so it can run before they
   * are constructed. Until this is called, the selected account is read on
   * demand and the preference-backed options stay at their constructor
   * defaults. A `PreferencesController:stateChange` that arrives before this
   * call is kept and is not overwritten by `PreferencesController:getState`.
   * A missing `PreferencesController:getState` is reported once.
   * Calling this more than once has no effect. If reading the selected account
   * throws, the preferences are still read, the error is rethrown, and a later
   * call retries the account lookup.
   */
  init(): void {
    if (this.#initialized) {
      return;
    }

    try {
      this.#selectedAccountId ??= this.messenger.call(
        'AccountsController:getSelectedAccount',
      ).id;
    } finally {
      this.#readPersistedNftPreferences();
    }

    this.#initialized = true;
  }

  /**
   * Apply `ipfsGateway`, `isIpfsGatewayEnabled`, and `displayNftMedia` from
   * `PreferencesController` for any of those options the constructor did not
   * receive. `openSeaEnabled` is honored the same way as
   * `PreferencesController:stateChange`.
   */
  #readPersistedNftPreferences(): void {
    if (
      this.#nftPreferencesRead ||
      (this.#ipfsGatewayExplicit &&
        this.#displayNftMediaExplicit &&
        this.#isIpfsGatewayEnabledExplicit)
    ) {
      return;
    }

    try {
      const preferences = this.messenger.call('PreferencesController:getState');
      this.#applyPersistedNftPreferences(preferences);
      this.#nftPreferencesRead = true;
    } catch (error) {
      if (!this.#reportedMissingNftPreferences) {
        this.#reportedMissingNftPreferences = true;
        this.messenger.captureException?.(error as Error);
      }
    }
  }

  /**
   * Copy preference fields that were not passed to the constructor.
   *
   * @param preferences - The current preferences state.
   */
  #applyPersistedNftPreferences(
    preferences: PreferencesState & { openSeaEnabled?: boolean },
  ): void {
    if (
      !this.#ipfsGatewayExplicit &&
      typeof preferences.ipfsGateway === 'string'
    ) {
      this.#ipfsGateway = preferences.ipfsGateway;
    }
    if (
      !this.#displayNftMediaExplicit &&
      (typeof preferences.displayNftMedia === 'boolean' ||
        typeof preferences.openSeaEnabled === 'boolean')
    ) {
      this.#displayNftMedia = Boolean(
        preferences.displayNftMedia || preferences.openSeaEnabled,
      );
    }
    if (
      !this.#isIpfsGatewayEnabledExplicit &&
      typeof preferences.isIpfsGatewayEnabled === 'boolean'
    ) {
      this.#isIpfsGatewayEnabled = preferences.isIpfsGatewayEnabled;
    }
  }

  /**
   * Handles the state change of the preference controller.
   *
   * @param preferencesState - The new state of the preference controller.
   * @param preferencesState.ipfsGateway - The configured IPFS gateway.
   * @param preferencesState.isIpfsGatewayEnabled - Controls whether IPFS is enabled or not.
   * @param preferencesState.displayNftMedia - Controls whether the NFT API is used (mobile).
   * @param preferencesState.openSeaEnabled - Controls whether the NFT API is used (extension).
   */
  async #onPreferencesControllerStateChange({
    ipfsGateway,
    isIpfsGatewayEnabled,
    displayNftMedia,
    openSeaEnabled,
  }: {
    ipfsGateway: string;
    isIpfsGatewayEnabled: boolean;
    // TODO: Mobile PreferencesController uses displayNftMedia, Extension PreferencesController uses openSeaEnabled
    // TODO: Replace this type with PreferencesState once both clients use the same PreferencesController
    displayNftMedia?: boolean;
    openSeaEnabled?: boolean;
  }): Promise<void> {
    const selectedAccount = this.messenger.call(
      'AccountsController:getSelectedAccount',
    );
    this.#selectedAccountId = selectedAccount.id;
    // A preference event is the source of truth, including one that arrives
    // before `init`. Keep `init` from overwriting these values.
    this.#nftPreferencesRead = true;

    const newDisplayNftMedia = Boolean(displayNftMedia || openSeaEnabled);

    // Get current state values
    if (
      this.#ipfsGateway !== ipfsGateway ||
      this.#displayNftMedia !== newDisplayNftMedia ||
      this.#isIpfsGatewayEnabled !== isIpfsGatewayEnabled
    ) {
      this.#ipfsGateway = ipfsGateway;
      this.#displayNftMedia = newDisplayNftMedia;
      this.#isIpfsGatewayEnabled = isIpfsGatewayEnabled;
      const needsUpdateNftMetadata =
        (isIpfsGatewayEnabled && ipfsGateway !== '') || newDisplayNftMedia;
      if (needsUpdateNftMetadata && selectedAccount) {
        await this.#updateNftUpdateForAccount(selectedAccount);
      }
    }
  }

  /**
   * Handles the selected account change on the accounts controller.
   *
   * @param internalAccount - The new selected account.
   */
  async #onSelectedAccountChange(
    internalAccount: InternalAccount,
  ): Promise<void> {
    const oldSelectedAccountId = this.#selectedAccountId;
    this.#selectedAccountId = internalAccount.id;

    const needsUpdateNftMetadata =
      ((this.#isIpfsGatewayEnabled && this.#ipfsGateway !== '') ||
        this.#displayNftMedia) &&
      oldSelectedAccountId !== internalAccount.id;

    if (needsUpdateNftMetadata) {
      await this.#updateNftUpdateForAccount(internalAccount);
    }
  }

  getNftApi(): string {
    return `${NFT_API_BASE_URL}/tokens`;
  }

  /**
   * Helper method to update nested state for allNfts and allNftContracts.
   *
   * @param newCollection - the modified piece of state to update in the controller's store
   * @param baseStateKey - The root key in the store to update.
   * @param passedConfig - An object containing the selectedAddress and chainId that are passed through the auto-detection flow.
   * @param passedConfig.userAddress - the address passed through the NFT detection flow to ensure assets are stored to the correct account
   * @param passedConfig.chainId - the chainId passed through the NFT detection flow to ensure assets are stored to the correct account
   */
  #updateNestedNftState<
    Key extends typeof ALL_NFTS_STATE_KEY | typeof ALL_NFTS_CONTRACTS_STATE_KEY,
    NftCollection extends (Key extends typeof ALL_NFTS_STATE_KEY
      ? Nft[]
      : NftContract[]),
  >(
    newCollection: NftCollection,
    baseStateKey: Key,
    { userAddress, chainId }: { userAddress: string; chainId: Hex },
  ): void {
    // userAddress can be an empty string if it is not set via an account change or in constructor
    // while this doesn't cause any issues, we want to ensure that we don't store assets to an empty string address
    if (!userAddress) {
      return;
    }

    this.update((state) => {
      const oldState = state[baseStateKey];
      const addressState = oldState[userAddress] || {};
      const newAddressState = {
        ...addressState,
        [chainId]: newCollection,
      };
      state[baseStateKey] = {
        ...oldState,
        [userAddress]: newAddressState,
      };
    });
  }

  /**
   * Request individual NFT information from NFT API.
   *
   * @param contractAddress - Hex address of the NFT contract.
   * @param tokenId - The NFT identifier.
   * @returns Promise resolving to the current NFT name and image.
   */
  async #getNftInformationFromApi(
    contractAddress: string,
    tokenId: string,
  ): Promise<NftMetadata> {
    // TODO Parameterize this by chainId for non-mainnet token detection
    // Attempt to fetch the data with the nft-api
    const urlParams = new URLSearchParams({
      chainIds: '1',
      tokens: `${contractAddress}:${tokenId}`,
      includeTopBid: 'true',
      includeAttributes: 'true',
      includeLastSale: 'true',
    }).toString();

    // First fetch token information
    const nftInformation: ReservoirResponse | undefined =
      await fetchWithErrorHandling({
        url: `${this.getNftApi()}?${urlParams}`,
        options: {
          headers: {
            Version: NFT_API_VERSION,
          },
        },
      });

    // if we were still unable to fetch the data we return out the default/null of `NftMetadata`
    if (!nftInformation?.tokens?.[0]?.token) {
      return {
        name: null,
        description: null,
        image: null,
        standard: null,
      };
    }

    // if we've reached this point, we have successfully fetched some data for nftInformation
    // now we reconfigure the data to conform to the `NftMetadata` type for storage.

    const {
      image,
      metadata: { imageOriginal } = {},
      name,
      description,
      collection,
      kind,
      rarityRank,
      rarity,
      attributes,
      lastSale,
      imageSmall,
    } = nftInformation.tokens[0].token;

    /* istanbul ignore next */
    const nftMetadata: NftMetadata = Object.assign(
      {},
      { name: name || null },
      { description: description || null },
      { image: image || null },
      collection?.creator && { creator: collection.creator },
      imageOriginal && { imageOriginal },
      imageSmall && { imageThumbnail: imageSmall },
      kind && { standard: kind.toUpperCase() },
      lastSale && { lastSale },
      attributes && { attributes },
      nftInformation.tokens[0].market?.topBid && {
        topBid: nftInformation.tokens[0].market?.topBid,
      },
      rarityRank && { rarityRank },
      rarity && { rarity },
      collection && { collection },
    );

    return nftMetadata;
  }

  /**
   * Request individual NFT information from contracts that follows Metadata Interface.
   *
   * @param contractAddress - Hex address of the NFT contract.
   * @param tokenId - The NFT identifier.
   * @param networkClientId - The networkClientId that can be used to identify the network client to use for this request.
   * @returns Promise resolving to the current NFT name and image.
   */
  async #getNftInformationFromTokenURI(
    contractAddress: string,
    tokenId: string,
    networkClientId: NetworkClientId,
  ): Promise<NftMetadata> {
    const result = await this.#getNftURIAndStandard(
      contractAddress,
      tokenId,
      networkClientId,
    );
    let tokenURI = result[0];
    const standard = result[1];

    const hasIpfsTokenURI = tokenURI.startsWith('ipfs://');

    if (hasIpfsTokenURI && !this.#isIpfsGatewayEnabled) {
      return {
        image: null,
        name: null,
        description: null,
        standard: standard || null,
        favorite: false,
        tokenURI: tokenURI ?? null,
      };
    }

    const isDisplayNFTMediaToggleEnabled = this.#displayNftMedia;
    if (!hasIpfsTokenURI && !isDisplayNFTMediaToggleEnabled) {
      return {
        image: null,
        name: null,
        description: null,
        standard: standard || null,
        favorite: false,
        tokenURI: tokenURI ?? null,
      };
    }

    if (hasIpfsTokenURI) {
      tokenURI = await getFormattedIpfsUrl(
        this.#ipfsGateway,
        tokenURI,
        this.#useIpfsSubdomains,
      );
    }
    if (tokenURI.startsWith('data:image/')) {
      return {
        image: tokenURI,
        name: null,
        description: null,
        standard: standard || null,
        favorite: false,
        tokenURI: tokenURI ?? null,
      };
    }

    const fallbackMetadata: NftMetadata = {
      image: null,
      name: null,
      description: null,
      standard: standard || null,
      favorite: false,
      tokenURI: tokenURI ?? null,
    };

    // Never hand a `data:` URL to `fetch`: not every client's `fetch` can
    // decode them (e.g. it crashes MetaMask Mobile). JSON metadata is decoded
    // inline; any other `data:` media type gets the safe fallback.
    if (isDataUri(tokenURI)) {
      const object = parseJsonDataUri(tokenURI);
      return object
        ? this.#buildNftMetadataFromTokenURIObject(object, standard, tokenURI)
        : fallbackMetadata;
    }

    try {
      const object: Record<string, unknown> = await handleFetch(tokenURI);
      return this.#buildNftMetadataFromTokenURIObject(
        object,
        standard,
        tokenURI,
      );
    } catch {
      return fallbackMetadata;
    }
  }

  /**
   * Builds NFT metadata from the JSON object a token URI resolves to.
   *
   * @param object - The JSON metadata object the token URI resolves to.
   * @param standard - The NFT standard.
   * @param tokenURI - The token URI.
   * @returns The NFT metadata.
   */
  #buildNftMetadataFromTokenURIObject(
    object: Record<string, unknown>,
    standard: string,
    tokenURI: string,
  ): NftMetadata {
    // TODO: Check image_url existence. This is not part of EIP721 nor EIP1155
    const image = Object.prototype.hasOwnProperty.call(object, 'image')
      ? 'image'
      : /* istanbul ignore next */ 'image_url';

    return {
      image: toStringOrNull(object[image]),
      name: toStringOrNull(object.name),
      description: toStringOrNull(object.description),
      standard: standard || null,
      favorite: false,
      tokenURI,
    };
  }

  /**
   * Retrieve NFT uri with  metadata. TODO Update method to use IPFS.
   *
   * @param contractAddress - NFT contract address.
   * @param tokenId - NFT token id.
   * @param networkClientId - The networkClientId that can be used to identify the network client to use for this request.
   * @returns Promise resolving NFT uri and token standard.
   */
  async #getNftURIAndStandard(
    contractAddress: string,
    tokenId: string,
    networkClientId: NetworkClientId,
  ): Promise<[string, string]> {
    // try ERC721 uri
    try {
      const uri = await this.messenger.call(
        'AssetsContractController:getERC721TokenURI',
        contractAddress,
        tokenId,
        networkClientId,
      );
      return [uri, ERC721];
    } catch {
      // Ignore error
    }

    // try ERC1155 uri
    try {
      const tokenURI = await this.messenger.call(
        'AssetsContractController:getERC1155TokenURI',
        contractAddress,
        tokenId,
        networkClientId,
      );

      /**
       * According to EIP1155 the URI value allows for ID substitution
       * in case the string `{id}` exists.
       * https://eips.ethereum.org/EIPS/eip-1155#metadata
       */

      if (!tokenURI.includes('{id}')) {
        return [tokenURI, ERC1155];
      }

      const hexTokenId = remove0x(BNToHex(new BN(tokenId)))
        .padStart(64, '0')
        .toLowerCase();
      return [tokenURI.replace('{id}', hexTokenId), ERC1155];
    } catch {
      // Ignore error
    }

    return ['', ''];
  }

  /**
   * Request individual NFT information (name, image url and description).
   *
   * @param contractAddress - Hex address of the NFT contract.
   * @param tokenId - The NFT identifier.
   * @param networkClientId - The networkClientId that can be used to identify the network client to use for this request.
   * @returns Promise resolving to the current NFT name and image.
   */
  async #getNftInformation(
    contractAddress: string,
    tokenId: string,
    networkClientId: NetworkClientId,
  ): Promise<NftMetadata> {
    const {
      configuration: { chainId },
    } = this.messenger.call(
      'NetworkController:getNetworkClientById',
      networkClientId,
    );
    const [blockchainMetadata, nftApiMetadata] = await Promise.all([
      safelyExecute(() =>
        this.#getNftInformationFromTokenURI(
          contractAddress,
          tokenId,
          networkClientId,
        ),
      ),
      this.#displayNftMedia && chainId === '0x1'
        ? safelyExecute(() =>
            this.#getNftInformationFromApi(contractAddress, tokenId),
          )
        : undefined,
    ]);
    const metadata = {
      ...nftApiMetadata,
      name: blockchainMetadata?.name ?? nftApiMetadata?.name ?? null,
      description:
        blockchainMetadata?.description ?? nftApiMetadata?.description ?? null,
      image: nftApiMetadata?.image ?? blockchainMetadata?.image ?? null,
      standard:
        blockchainMetadata?.standard ?? nftApiMetadata?.standard ?? null,
      tokenURI: blockchainMetadata?.tokenURI ?? null,
    };
    // Sanitize the metadata by checking external links against phishing protection
    return await this.#sanitizeNftMetadata(metadata);
  }

  /**
   * Builds NFT contract information from metadata already received from the
   * NFT API. No on-chain RPC calls are made.
   *
   * @param contractAddress - Hex address of the NFT contract.
   * @param nftMetadataFromApi - NFT information received from the API.
   * @returns The aggregated NFT contract information.
   */
  #getNftContractInformation(
    contractAddress: string,
    nftMetadataFromApi: NftMetadata,
  ): Partial<ApiNftContract> &
    Pick<ApiNftContract, 'address'> &
    Pick<ApiNftContract, 'collection'> {
    const name = nftMetadataFromApi.collection?.name;
    const symbol = nftMetadataFromApi.collection?.symbol;

    if (
      name !== undefined ||
      symbol !== undefined ||
      !Object.values(nftMetadataFromApi).every((value) => value === null)
    ) {
      return {
        address: contractAddress,
        schema_name: nftMetadataFromApi?.standard ?? null,
        ...(symbol !== undefined && { symbol }),
        collection: {
          name: null,
          image_url:
            nftMetadataFromApi?.collection?.image ??
            nftMetadataFromApi?.collection?.imageUrl ??
            null,
          tokenCount: nftMetadataFromApi?.collection?.tokenCount ?? null,
          ...nftMetadataFromApi?.collection,
          ...(name !== undefined && { name }),
        },
      };
    }

    /* istanbul ignore next */
    return {
      address: contractAddress,
      asset_contract_type: null,
      created_date: null,
      schema_name: null,
      symbol: null,
      total_supply: null,
      description: null,
      external_link: null,
      collection: { name: null, image_url: null },
    };
  }

  /**
   * Adds multiple NFTs to the stored NFT list for a given user.
   *
   * @param userAddress - The address of the account where the NFTs are being added.
   * @param nfts - Array of NFT objects to add.
   * @param nfts[].tokenAddress - Hex address of the NFT contract.
   * @param nfts[].tokenId - The NFT identifier.
   * @param nfts[].nftMetadata - NFT optional information (name, image and description).
   * @param nfts[].nftContract - An object containing contract data of the NFT being added.
   * @param nfts[].chainId - The chainId of the network where the NFT is being added.
   * @param nfts[].source - Whether the NFT was detected, added manually or suggested by a dapp.
   */
  async #addMultipleNfts(userAddress: string, nfts: NftToAdd[]): Promise<void> {
    const releaseLock = await this.#mutex.acquire();
    try {
      const { allNfts } = this.state;
      const allNftsForUser = allNfts[userAddress] || {};
      const allNftsForUserPerChain: {
        [chainId: `0x${string}`]: Nft[];
      } = {};
      const modifiedChainIds = new Set<Hex>();
      const pendingCallbacks: {
        address: string;
        symbol: string | undefined;
        tokenId: string;
        standard: string | null;
        source: Source;
      }[] = [];

      for (const {
        tokenAddress,
        tokenId,
        nftMetadata,
        nftContract,
        chainId,
        source,
      } of nfts) {
        try {
          const checksumHexAddress = toChecksumHexAddress(tokenAddress);

          if (!allNftsForUserPerChain[chainId]) {
            allNftsForUserPerChain[chainId] = [
              ...(allNftsForUser?.[chainId] ?? []),
            ];
          }

          const existingEntry = allNftsForUserPerChain[chainId].find(
            (nft) =>
              nft.address.toLowerCase() === checksumHexAddress.toLowerCase() &&
              nft.tokenId === tokenId,
          );

          if (existingEntry) {
            const differentMetadata = compareNftMetadata(
              nftMetadata,
              existingEntry,
            );

            const hasNewFields = hasNewCollectionFields(
              nftMetadata,
              existingEntry,
            );

            // Auto-detection never overwrites a stored source and nothing
            // overwrites a manual import.
            const needsSourceUpdate =
              source !== Source.Detected &&
              existingEntry.source !== Source.Custom &&
              existingEntry.source !== source;

            if (
              !differentMetadata &&
              existingEntry.isCurrentlyOwned &&
              !hasNewFields &&
              !needsSourceUpdate
            ) {
              continue;
            }

            const indexToUpdate = allNftsForUserPerChain[chainId].findIndex(
              (nft) =>
                nft.address.toLowerCase() ===
                  checksumHexAddress.toLowerCase() && nft.tokenId === tokenId,
            );

            if (indexToUpdate !== -1) {
              allNftsForUserPerChain[chainId][indexToUpdate] = {
                ...existingEntry,
                ...nftMetadata,
                ...(needsSourceUpdate && { source }),
              };
            }
          } else {
            const newEntry: Nft = {
              address: checksumHexAddress,
              tokenId,
              favorite: false,
              isCurrentlyOwned: true,
              ...nftMetadata,
              source,
            };

            allNftsForUserPerChain[chainId].push(newEntry);
          }

          modifiedChainIds.add(chainId);

          if (this.#onNftAdded) {
            pendingCallbacks.push({
              address: checksumHexAddress,
              symbol: nftContract.symbol,
              tokenId: tokenId.toString(),
              standard: nftMetadata.standard,
              source,
            });
          }
        } catch (error) {
          console.error('Failed to add NFT', tokenAddress, tokenId, error);
        }
      }

      for (const chainId of modifiedChainIds) {
        this.#updateNestedNftState(
          allNftsForUserPerChain[chainId],
          ALL_NFTS_STATE_KEY,
          { chainId, userAddress },
        );
      }

      for (const callbackData of pendingCallbacks) {
        this.#onNftAdded?.(callbackData);
      }
    } finally {
      releaseLock();
    }
  }

  /**
   * Adds multiple NFT contracts to the stored NFT contracts list for a given user.
   *
   * @param userAddress - The address of the account where the NFT contracts are being added.
   * @param contracts - Array of contract objects to add.
   * @param contracts[].networkClientId - The networkClientId used to identify the network client for the request.
   * @param contracts[].tokenAddress - Hex address of the NFT contract.
   * @param contracts[].nftMetadata - The retrieved NFT metadata from the API.
   * @param contracts[].source - Whether the NFT was detected, added manually or suggested by a dapp.
   * @returns Promise resolving to an object mapping chainIds to their updated NFT contract arrays.
   */
  async #addNftContracts(
    userAddress: string,
    contracts: NftContractToAdd[],
  ): Promise<{ contracts: { [chainId: `0x${string}`]: NftContract[] } }> {
    const releaseLock = await this.#mutex.acquire();
    try {
      const { allNftContracts } = this.state;
      const allNftContractsForUser = allNftContracts[userAddress] || {};
      const nftContractsForUserPerChain: {
        [chainId: `0x${string}`]: NftContract[];
      } = {};
      const modifiedChainIds = new Set<Hex>();

      for (const {
        networkClientId,
        tokenAddress,
        source,
        nftMetadata,
      } of contracts) {
        try {
          const checksumHexAddress = toChecksumHexAddress(tokenAddress);
          const {
            configuration: { chainId },
          } = this.messenger.call(
            'NetworkController:getNetworkClientById',
            networkClientId,
          );

          // Initialised before the existingEntry check so pre-existing contracts
          // are still present in the returned map for callers to look up.
          if (!nftContractsForUserPerChain[chainId]) {
            nftContractsForUserPerChain[chainId] = [
              ...(allNftContractsForUser?.[chainId] ?? []),
            ];
          }

          const existingEntry = nftContractsForUserPerChain[chainId].find(
            (nftContract) =>
              nftContract.address.toLowerCase() ===
              checksumHexAddress.toLowerCase(),
          );

          if (existingEntry) {
            continue;
          }

          // this doesn't work currently for detection if the user switches networks while the detection is processing
          // will be fixed once detection uses networkClientIds
          // get name and symbol if ERC721 then put together the metadata
          const contractInformation = this.#getNftContractInformation(
            checksumHexAddress,
            nftMetadata,
          );

          // If the nft is auto-detected we want some valid metadata to be present
          if (
            source === Source.Detected &&
            'address' in contractInformation &&
            typeof contractInformation.address === 'string' &&
            'collection' in contractInformation &&
            contractInformation.collection.name === null &&
            'image_url' in contractInformation.collection &&
            contractInformation.collection.image_url === null &&
            Object.entries(contractInformation).every(([key, value]) => {
              return key === 'address' || key === 'collection' || !value;
            })
          ) {
            continue;
          }

          const {
            asset_contract_type,
            created_date,
            symbol,
            description,
            external_link,
            schema_name,
            collection: { name, image_url, tokenCount },
          } = contractInformation;

          /* istanbul ignore next */
          const newEntry: NftContract = Object.assign(
            {},
            { address: checksumHexAddress },
            description && { description },
            name && { name },
            image_url && { logo: image_url },
            symbol && { symbol },
            tokenCount !== null &&
              typeof tokenCount !== 'undefined' && { totalSupply: tokenCount },
            asset_contract_type && { assetContractType: asset_contract_type },
            created_date && { createdDate: created_date },
            schema_name && { schemaName: schema_name },
            external_link && { externalLink: external_link },
          );

          nftContractsForUserPerChain[chainId].push(newEntry);
          modifiedChainIds.add(chainId);
        } catch (error) {
          console.error('Failed to add NFT contract', tokenAddress, error);
        }
      }

      // Loops once per chain (not once per NFT contract)
      for (const chainId of modifiedChainIds) {
        this.#updateNestedNftState(
          nftContractsForUserPerChain[chainId],
          ALL_NFTS_CONTRACTS_STATE_KEY,
          { chainId, userAddress },
        );
      }

      return { contracts: nftContractsForUserPerChain };
    } finally {
      releaseLock();
    }
  }

  /**
   * Removes an individual NFT from the stored token list and saves it in ignored NFTs list.
   *
   * @param address - Hex address of the NFT contract.
   * @param tokenId - Token identifier of the NFT.
   * @param options - options.
   * @param options.chainId - The chainId of the network where the NFT is being removed.
   * @param options.userAddress - The address of the account where the NFT is being removed.
   */
  #removeAndIgnoreIndividualNft(
    address: string,
    tokenId: string,
    {
      chainId,
      userAddress,
    }: {
      chainId: Hex;
      userAddress: string;
    },
  ): void {
    const checksumHexAddress = toChecksumHexAddress(address);
    const { allNfts, ignoredNfts } = this.state;
    const newIgnoredNfts = [...ignoredNfts];
    const nfts = allNfts[userAddress]?.[chainId] || [];
    const newNfts = nfts.filter((nft) => {
      if (
        nft.address.toLowerCase() === checksumHexAddress.toLowerCase() &&
        nft.tokenId === tokenId
      ) {
        const alreadyIgnored = newIgnoredNfts.find(
          (c) => c.address === checksumHexAddress && c.tokenId === tokenId,
        );
        !alreadyIgnored && newIgnoredNfts.push(nft);
        return false;
      }
      return true;
    });

    this.#updateNestedNftState(newNfts, ALL_NFTS_STATE_KEY, {
      userAddress,
      chainId,
    });

    this.update((state) => {
      state.ignoredNfts = newIgnoredNfts;
    });
  }

  /**
   * Removes an individual NFT from the stored token list.
   *
   * @param address - Hex address of the NFT contract.
   * @param tokenId - Token identifier of the NFT.
   * @param options - options.
   * @param options.chainId - The chainId of the network where the NFT is being removed.
   * @param options.userAddress - The address of the account where the NFT is being removed.
   */
  #removeIndividualNft(
    address: string,
    tokenId: string,
    { chainId, userAddress }: { chainId: Hex; userAddress: string },
  ): void {
    const checksumHexAddress = toChecksumHexAddress(address);
    const { allNfts } = this.state;
    const nfts = allNfts[userAddress]?.[chainId] || [];
    const newNfts = nfts.filter(
      (nft) =>
        !(
          nft.address.toLowerCase() === checksumHexAddress.toLowerCase() &&
          nft.tokenId === tokenId
        ),
    );
    this.#updateNestedNftState(newNfts, ALL_NFTS_STATE_KEY, {
      userAddress,
      chainId,
    });
  }

  /**
   * Removes an NFT contract to the stored NFT contracts list.
   *
   * @param address - Hex address of the NFT contract.
   * @param options - options.
   * @param options.chainId - The chainId of the network where the NFT is being removed.
   * @param options.userAddress - The address of the account where the NFT is being removed.
   * @returns Promise resolving to the current NFT contracts list.
   */
  #removeNftContract(
    address: string,
    { chainId, userAddress }: { chainId: Hex; userAddress: string },
  ): NftContract[] {
    const checksumHexAddress = toChecksumHexAddress(address);
    const { allNftContracts } = this.state;
    const nftContracts = allNftContracts[userAddress]?.[chainId] || [];

    const newNftContracts = nftContracts.filter(
      (nftContract) =>
        !(
          nftContract.address.toLowerCase() === checksumHexAddress.toLowerCase()
        ),
    );
    this.#updateNestedNftState(newNftContracts, ALL_NFTS_CONTRACTS_STATE_KEY, {
      chainId,
      userAddress,
    });

    return newNftContracts;
  }

  async #validateWatchNft(
    asset: NftAsset,
    type: NFTStandardType,
    userAddress: string,
    networkClientId: NetworkClientId,
  ): Promise<void> {
    const { address: contractAddress, tokenId } = asset;

    // Validate parameters
    if (!type) {
      throw rpcErrors.invalidParams('Asset type is required');
    }

    if (type !== ERC721 && type !== ERC1155) {
      throw rpcErrors.invalidParams(
        // eslint-disable-next-line @typescript-eslint/restrict-template-expressions
        `Non NFT asset type ${type} not supported by watchNft`,
      );
    }

    if (!contractAddress || !tokenId) {
      throw rpcErrors.invalidParams('Both address and tokenId are required');
    }

    if (!isAddress(contractAddress)) {
      throw rpcErrors.invalidParams('Invalid address');
    }

    if (!/^\d+$/u.test(tokenId)) {
      throw rpcErrors.invalidParams('Invalid tokenId');
    }

    // Check if the user owns the suggested NFT
    try {
      const isOwner = await this.isNftOwner(
        userAddress,
        contractAddress,
        tokenId,
        networkClientId,
        { standard: type },
      );
      if (!isOwner) {
        throw rpcErrors.invalidInput(
          'Suggested NFT is not owned by the selected account',
        );
      }
    } catch (error) {
      // error thrown here: "Unable to verify ownership. Possibly because the standard is not supported or the user's currently selected network does not match the chain of the asset in question."
      if (error instanceof Error) {
        throw rpcErrors.resourceUnavailable(error.message);
      }
      throw error;
    }
  }

  /**
   * Adds a new suggestedAsset to state. Parameters will be validated according to
   * asset type being watched. A `<suggestedNftMeta.id>:pending` hub event will be emitted once added.
   *
   * @param asset - The asset to be watched. For now ERC721 and ERC1155 tokens are accepted.
   * @param asset.address - The address of the asset contract.
   * @param asset.tokenId - The ID of the asset.
   * @param type - The asset type.
   * @param origin - Domain origin to register the asset from.
   * @param networkClientId - The networkClientId that can be used to identify the network client to use for this request.
   * @param options - Options bag.
   * @param options.userAddress - The address of the account where the NFT is being added.
   * @returns Object containing a Promise resolving to the suggestedAsset address if accepted.
   */
  async watchNft(
    asset: NftAsset,
    type: NFTStandardType,
    origin: string,
    networkClientId: NetworkClientId,
    {
      userAddress,
    }: {
      userAddress?: string;
    } = {},
  ): Promise<void> {
    const addressToSearch = this.#getAddressOrSelectedAddress(userAddress);
    if (!addressToSearch) {
      return;
    }
    if (!networkClientId) {
      throw rpcErrors.invalidParams('Network client id is required');
    }

    await this.#validateWatchNft(asset, type, addressToSearch, networkClientId);

    const nftMetadata = await this.#getNftInformation(
      asset.address,
      asset.tokenId,
      networkClientId,
    );
    // Sanitize metadata
    const sanitizedMetadata = await this.#sanitizeNftMetadata(nftMetadata);

    if (sanitizedMetadata.standard && sanitizedMetadata.standard !== type) {
      throw rpcErrors.invalidInput(
        `Suggested NFT of type ${sanitizedMetadata.standard} does not match received type ${type}`,
      );
    }

    const suggestedNftMeta: SuggestedNftMeta = {
      asset: { ...asset, ...sanitizedMetadata },
      type,
      id: random(),
      time: Date.now(),
      interactingAddress: addressToSearch,
      origin,
    };
    await this._requestApproval(suggestedNftMeta);
    const { address, tokenId } = asset;
    const { name, standard, description, image } = sanitizedMetadata;
    await this.addNft(address, tokenId, networkClientId, {
      nftMetadata: {
        name: name ?? null,
        description: description ?? null,
        image: image ?? null,
        standard: standard ?? null,
      },
      userAddress,
      source: Source.Dapp,
    });
  }

  /**
   * Checks the ownership of a ERC-721 or ERC-1155 NFT for a given address.
   *
   * @param ownerAddress - User public address.
   * @param nftAddress - NFT contract address.
   * @param tokenId - NFT token ID.
   * @param networkClientId - The networkClientId that can be used to identify the network client to use for this request.
   * @param options - Optional parameters.
   * @param options.standard - The NFT standard ('ERC721' or 'ERC1155'). When provided, only the
   * relevant ownership check is performed, halving the number of RPC subcalls.
   * @returns Promise resolving the NFT ownership.
   */
  async isNftOwner(
    ownerAddress: string,
    nftAddress: string,
    tokenId: string,
    networkClientId: NetworkClientId,
    { standard }: { standard?: string | null } = {},
  ): Promise<boolean> {
    const client = this.messenger.call(
      'NetworkController:getNetworkClientById',
      networkClientId,
    );
    const provider = new Web3Provider(client.provider);
    const { chainId } = client.configuration;

    const [result] = await getNftOwnershipForMultipleNfts(
      [
        {
          nftAddress,
          tokenId,
          userAddress: ownerAddress,
          standard: standard ?? null,
        },
      ],
      chainId,
      provider,
    );

    if (result.isOwned === undefined) {
      throw new Error(
        `Unable to verify ownership. Possibly because the standard is not supported or the user's currently selected network does not match the chain of the asset in question.`,
      );
    }
    return result.isOwned;
  }

  /**
   * Verifies currently selected address owns entered NFT address/tokenId combo and
   * adds the NFT and respective NFT contract to the stored NFT and NFT contracts lists.
   *
   * @param address - Hex address of the NFT contract.
   * @param tokenId - The NFT identifier.
   * @param networkClientId - The networkClientId that can be used to identify the network client to use for this request.
   * @param options - an object of arguments
   * @param options.userAddress - The address of the current user.
   * @param options.source - Whether the NFT was detected, added manually or suggested by a dapp. Defaults to `Source.Custom`; pass `Source.Detected` when refreshing existing NFTs.
   */
  async addNftVerifyOwnership(
    address: string,
    tokenId: string,
    networkClientId: NetworkClientId,
    {
      userAddress,
      source,
    }: {
      userAddress?: string;
      source?: Source;
    } = {},
  ): Promise<void> {
    const addressToSearch = this.#getAddressOrSelectedAddress(userAddress);

    if (
      !(await this.isNftOwner(
        addressToSearch,
        address,
        tokenId,
        networkClientId,
      ))
    ) {
      throw new Error('This NFT is not owned by the user');
    }

    await this.addNft(address, tokenId, networkClientId, {
      userAddress: addressToSearch,
      source,
    });
  }

  /**
   * Adds an NFT and respective NFT contract to the stored NFT and NFT contracts lists.
   *
   * @param tokenAddress - Hex address of the NFT contract.
   * @param tokenId - The NFT identifier.
   * @param networkClientId - The networkClientId that can be used to identify the network client to use for this request.
   * @param options - an object of arguments
   * @param options.nftMetadata - NFT optional metadata.
   * @param options.userAddress - The address of the current user.
   * @param options.source - Whether the NFT was detected, added manually or suggested by a dapp. Defaults to `Source.Custom`; pass `Source.Detected` when refreshing existing NFTs.
   * @returns Promise resolving to the current NFT list.
   */
  async addNft(
    tokenAddress: string,
    tokenId: string,
    networkClientId: NetworkClientId,
    {
      nftMetadata,
      userAddress,
      source = Source.Custom,
    }: {
      nftMetadata?: NftMetadata;
      userAddress?: string;
      source?: Source;
    } = {},
  ): Promise<void> {
    const addressToSearch = this.#getAddressOrSelectedAddress(userAddress);
    if (!addressToSearch) {
      return;
    }

    const checksumHexAddress = toChecksumHexAddress(tokenAddress);

    if (nftMetadata) {
      // Sanitize provided metadata
      nftMetadata = await this.#sanitizeNftMetadata(nftMetadata);
    } else {
      const fetchedMetadata = await this.#getNftInformation(
        checksumHexAddress,
        tokenId,
        networkClientId,
      );
      // Sanitize metadata
      nftMetadata = await this.#sanitizeNftMetadata(fetchedMetadata);
    }

    const { contracts: newNftContracts } = await this.#addNftContracts(
      addressToSearch,
      [
        {
          tokenAddress: checksumHexAddress,
          networkClientId,
          source,
          nftMetadata,
        },
      ],
    );

    // If NFT contract was not added, do not add individual NFT
    const nftContract = Object.values(newNftContracts)
      .flat()
      .find(
        (contract) =>
          contract.address.toLowerCase() === checksumHexAddress.toLowerCase(),
      );

    const {
      configuration: { chainId },
    } = this.messenger.call(
      'NetworkController:getNetworkClientById',
      networkClientId,
    );

    // This is the case when the NFT is added manually and not detected automatically
    // TODO: An improvement would be to make the chainId a required field and return it when getting the NFT information
    if (!nftMetadata.chainId) {
      nftMetadata.chainId = convertHexToDecimal(chainId);
    }

    if (nftContract) {
      await this.#addMultipleNfts(addressToSearch, [
        {
          tokenAddress: checksumHexAddress,
          tokenId,
          nftMetadata,
          nftContract,
          chainId,
          source,
        },
      ]);
    }
  }

  /**
   * Adds multiple NFTs and respective NFT contracts to the stored NFT and NFT contracts lists.
   *
   * @param nfts - An array of NFT objects to add.
   * @param nfts[].tokenAddress - Hex address of the NFT contract.
   * @param nfts[].tokenId - The NFT identifier.
   * @param nfts[].nftMetadata - NFT metadata including chainId.
   * @param userAddress - The address of the current user.
   * @param source - Whether the NFT was detected, added manually or suggested by a dapp. Defaults to `Source.Custom`; pass `Source.Detected` when refreshing existing NFTs.
   * @returns Promise resolving to the current NFT list.
   */
  async addNfts(
    nfts: {
      tokenAddress: string;
      tokenId: string;
      nftMetadata: NftMetadata & { chainId: number };
    }[],
    userAddress: string,
    source: Source = Source.Custom,
  ): Promise<void> {
    const addressToSearch = this.#getAddressOrSelectedAddress(userAddress);
    if (!addressToSearch) {
      return;
    }

    // Remember max number of urls this allows is 250
    const sanitizedNftMetadata = await this.#bulkSanitizeNftMetadata(
      nfts.map((nft) => nft.nftMetadata),
    );

    // Resolve network client IDs per item up front. Items that fail (e.g.,
    // the user removes a network during detection) are skipped individually
    // so the rest of the batch is unaffected. Resolved data is bundled into
    // one object per NFT to avoid index-alignment issues between the two loops.
    const resolvedNfts: {
      contractToAdd: NftContractToAdd;
      tokenId: string;
      checksumHexAddress: string;
      hexChainId: Hex;
      sanitizedMetadata: NftMetadata;
    }[] = [];

    for (const [index, nft] of nfts.entries()) {
      try {
        const checksumHexAddress = toChecksumHexAddress(nft.tokenAddress);
        const hexChainId = toHex(nft.nftMetadata.chainId);
        const networkClientId = this.messenger.call(
          'NetworkController:findNetworkClientIdByChainId',
          hexChainId,
        );

        resolvedNfts.push({
          contractToAdd: {
            networkClientId,
            tokenAddress: checksumHexAddress,
            source,
            nftMetadata: sanitizedNftMetadata[index],
          },
          tokenId: nft.tokenId,
          checksumHexAddress,
          hexChainId,
          sanitizedMetadata: sanitizedNftMetadata[index],
        });
      } catch (error) {
        console.error(
          'Failed to resolve network for NFT',
          nft.tokenAddress,
          error,
        );
      }
    }

    const { contracts: newNftContracts } = await this.#addNftContracts(
      addressToSearch,
      resolvedNfts.map((item) => item.contractToAdd),
    );

    const nftsToAdd: NftToAdd[] = [];

    for (const {
      checksumHexAddress,
      tokenId,
      hexChainId,
      sanitizedMetadata,
    } of resolvedNfts) {
      const nftContract = newNftContracts[hexChainId]?.find(
        (contract) =>
          contract.address.toLowerCase() === checksumHexAddress.toLowerCase(),
      );
      if (nftContract) {
        nftsToAdd.push({
          tokenAddress: checksumHexAddress,
          tokenId,
          nftMetadata: sanitizedMetadata,
          nftContract,
          chainId: hexChainId,
          source,
        });
      }
    }

    if (nftsToAdd.length > 0) {
      await this.#addMultipleNfts(addressToSearch, nftsToAdd);
    }
  }

  /**
   * Refetches NFT metadata and updates the state
   *
   * @param options - Options for refetching NFT metadata
   * @param options.nfts - nfts to update metadata for.
   * @param options.userAddress - The current user address
   */
  async updateNftMetadata({
    nfts,
    userAddress,
  }: {
    nfts: Nft[];
    userAddress?: string;
  }): Promise<void> {
    const addressToSearch = this.#getAddressOrSelectedAddress(userAddress);

    const releaseLock = await this.#mutex.acquire();

    try {
      const nftsWithChecksumAdr = nfts.map((nft) => {
        return {
          ...nft,
          address: toChecksumHexAddress(nft.address),
        };
      });

      // Get all unsanitized nft metadata
      const unsanitizedResults = await Promise.all(
        nftsWithChecksumAdr.map(async (nft) => {
          // Each NFT should have a chainId; convert nft.chainId to networkClientId
          const networkClientId = this.messenger.call(
            'NetworkController:findNetworkClientIdByChainId',
            toHex(nft.chainId as number),
          );
          const resMetadata = networkClientId
            ? await this.#getNftInformation(
                nft.address,
                nft.tokenId,
                networkClientId,
              )
            : undefined;
          return {
            nft,
            newMetadata: resMetadata,
          };
        }),
      );

      // Extract metadata
      const unsanitizedMetadata = unsanitizedResults.map(
        (result) => result.newMetadata,
      );

      // Sanitize all metadata
      const sanitizedMetadata = await this.#bulkSanitizeNftMetadata(
        unsanitizedMetadata as NftMetadata[],
      );

      // Reassemble the results with sanitized metadata
      const nftMetadataResults = unsanitizedResults.map((result, index) => ({
        nft: result.nft,
        newMetadata: sanitizedMetadata[index],
      }));

      // We want to avoid updating the state if the state and fetched nft info are the same
      const nftsWithDifferentMetadata: NftUpdate[] = [];
      const { allNfts } = this.state;
      // get from state allNfts that match nftsWithChecksumAdr
      const stateNfts = nftsWithChecksumAdr.map((nft) => {
        return allNfts[addressToSearch]?.[toHex(nft.chainId as number)]?.find(
          (nftElement) =>
            nftElement.address.toLowerCase() === nft.address.toLowerCase() &&
            nftElement.tokenId === nft.tokenId,
        );
      });

      nftMetadataResults.forEach(
        (singleNft: { nft: Nft; newMetadata: NftMetadata | undefined }) => {
          const existingEntry: Nft | undefined = stateNfts.find(
            (nft) =>
              nft?.address.toLowerCase() ===
                singleNft.nft.address.toLowerCase() &&
              nft?.tokenId === singleNft.nft.tokenId,
          );

          if (existingEntry && singleNft.newMetadata) {
            const differentMetadata = compareNftMetadata(
              singleNft.newMetadata,
              existingEntry,
            );

            if (differentMetadata) {
              nftsWithDifferentMetadata.push({
                nft: singleNft.nft,
                newMetadata: singleNft.newMetadata,
              });
            }
          }
        },
      );

      if (nftsWithDifferentMetadata.length !== 0) {
        nftsWithDifferentMetadata.forEach((elm) =>
          this.updateNft(
            elm.nft,
            elm.newMetadata,
            addressToSearch,
            toHex(elm.nft.chainId as number),
          ),
        );
      }
    } finally {
      releaseLock();
    }
  }

  /**
   * Removes an NFT from the stored token list.
   *
   * @param address - Hex address of the NFT contract.
   * @param tokenId - Token identifier of the NFT.
   * @param networkClientId - The networkClientId that can be used to identify the network client to use for this request.
   * @param options - an object of arguments
   * @param options.userAddress - The address of the account where the NFT is being removed.
   */
  removeNft(
    address: string,
    tokenId: string,
    networkClientId: NetworkClientId,
    { userAddress }: { userAddress?: string } = {},
  ): void {
    const addressToSearch = this.#getAddressOrSelectedAddress(userAddress);

    const {
      configuration: { chainId },
    } = this.messenger.call(
      'NetworkController:getNetworkClientById',
      networkClientId,
    );

    const checksumHexAddress = toChecksumHexAddress(address);
    this.#removeIndividualNft(checksumHexAddress, tokenId, {
      chainId,
      userAddress: addressToSearch,
    });
    const { allNfts } = this.state;
    const nfts = allNfts[addressToSearch]?.[chainId] || [];
    const remainingNft = nfts.find(
      (nft) => nft.address.toLowerCase() === checksumHexAddress.toLowerCase(),
    );

    if (!remainingNft) {
      this.#removeNftContract(checksumHexAddress, {
        chainId,
        userAddress: addressToSearch,
      });
    }
  }

  /**
   * Removes an NFT from the stored token list and saves it in ignored NFTs list.
   *
   * @param address - Hex address of the NFT contract.
   * @param tokenId - Token identifier of the NFT.
   * @param networkClientId - The networkClientId that can be used to identify the network client to use for this request.
   * @param options - an object of arguments
   * @param options.userAddress - The address of the account where the NFT is being removed.
   */
  removeAndIgnoreNft(
    address: string,
    tokenId: string,
    networkClientId: NetworkClientId,
    { userAddress }: { userAddress?: string } = {},
  ): void {
    const addressToSearch = this.#getAddressOrSelectedAddress(userAddress);
    const {
      configuration: { chainId },
    } = this.messenger.call(
      'NetworkController:getNetworkClientById',
      networkClientId,
    );
    const checksumHexAddress = toChecksumHexAddress(address);
    this.#removeAndIgnoreIndividualNft(checksumHexAddress, tokenId, {
      chainId,
      userAddress: addressToSearch,
    });
    const { allNfts } = this.state;
    const nfts = allNfts[addressToSearch]?.[chainId] || [];
    const remainingNft = nfts.find(
      (nft) => nft.address.toLowerCase() === checksumHexAddress.toLowerCase(),
    );
    if (!remainingNft) {
      this.#removeNftContract(checksumHexAddress, {
        chainId,
        userAddress: addressToSearch,
      });
    }
  }

  /**
   * Removes all NFTs from the ignored list.
   */
  clearIgnoredNfts(): void {
    this.update((state) => {
      state.ignoredNfts = [];
    });
  }

  /**
   * Checks whether input NFT is still owned by the user
   * and updates the isCurrentlyOwned value on the NFT object accordingly.
   *
   * @param nft - The NFT object to check and update.
   * @param networkClientId - The networkClientId that can be used to identify the network client to use for this request.
   * @param accountParams - The userAddress to check ownership against.
   * @param accountParams.userAddress - the address passed through the confirmed transaction flow to ensure assets are stored to the correct account
   * @returns the NFT with the updated isCurrentlyOwned value
   */
  async checkAndUpdateSingleNftOwnershipStatus(
    nft: Nft,
    networkClientId: NetworkClientId,
    { userAddress }: { userAddress?: string } = {},
  ): Promise<Nft> {
    const addressToSearch = this.#getAddressOrSelectedAddress(userAddress);
    const {
      configuration: { chainId },
    } = this.messenger.call(
      'NetworkController:getNetworkClientById',
      networkClientId,
    );
    const { address, tokenId } = nft;
    let isOwned = nft.isCurrentlyOwned;
    try {
      isOwned = await this.isNftOwner(
        addressToSearch,
        address,
        tokenId,
        networkClientId,
        { standard: nft.standard },
      );
    } catch {
      // ignore error
      // this will only throw an error 'Unable to verify ownership' in which case
      // we want to keep the current value of isCurrentlyOwned for this flow.
    }

    const updatedNft = {
      ...nft,
      isCurrentlyOwned: isOwned,
    };

    const { allNfts } = this.state;
    const nfts = [...(allNfts[addressToSearch]?.[chainId] ?? [])];
    const indexToUpdate = nfts.findIndex(
      (item) =>
        item.tokenId === tokenId &&
        item.address.toLowerCase() === address.toLowerCase(),
    );

    if (indexToUpdate !== -1) {
      nfts[indexToUpdate] = updatedNft;
      this.#updateNestedNftState(nfts, ALL_NFTS_STATE_KEY, {
        userAddress: addressToSearch,
        chainId,
      });
    }

    return updatedNft;
  }

  /**
   * Checks whether NFTs associated with current selectedAddress/chainId combination are still owned by the user
   * And updates the isCurrentlyOwned value on each accordingly.
   * Uses Multicall3 to batch all ownership checks into a single RPC request when available.
   *
   * @param networkClientId - The networkClientId that can be used to identify the network client to use for this request.
   * @param options - an object of arguments
   * @param options.userAddress - The address of the account where the NFT ownership status is checked/updated.
   */
  async checkAndUpdateAllNftsOwnershipStatus(
    networkClientId: NetworkClientId,
    {
      userAddress,
    }: {
      userAddress?: string;
    } = {},
  ): Promise<void> {
    const addressToSearch = this.#getAddressOrSelectedAddress(userAddress);
    const client = this.messenger.call(
      'NetworkController:getNetworkClientById',
      networkClientId,
    );
    const { chainId } = client.configuration;
    const { allNfts } = this.state;
    const nfts = allNfts[addressToSearch]?.[chainId] || [];

    if (nfts.length === 0) {
      return;
    }

    const provider = new Web3Provider(client.provider);

    let ownershipResults: NftOwnershipResult[];
    try {
      ownershipResults = await getNftOwnershipForMultipleNfts(
        nfts.map((nft) => ({
          nftAddress: nft.address,
          tokenId: nft.tokenId,
          userAddress: addressToSearch,
          standard: nft.standard,
        })),
        chainId,
        provider,
      );
    } catch {
      return;
    }

    const updatedNfts = nfts.filter((_nft, index) => {
      const { isOwned } = ownershipResults[index];
      return isOwned !== false;
    });

    this.#updateNestedNftState(updatedNfts, ALL_NFTS_STATE_KEY, {
      userAddress: addressToSearch,
      chainId,
    });
  }

  /**
   * Update NFT favorite status.
   *
   * @param address - Hex address of the NFT contract.
   * @param tokenId - Hex address of the NFT contract.
   * @param favorite - NFT new favorite status.
   * @param networkClientId - The networkClientId that can be used to identify the network client to use for this request.
   * @param options - an object of arguments
   * @param options.userAddress - The address of the account where the NFT is being removed.
   */
  updateNftFavoriteStatus(
    address: string,
    tokenId: string,
    favorite: boolean,
    networkClientId: NetworkClientId,
    {
      userAddress,
    }: {
      userAddress?: string;
    } = {},
  ): void {
    const addressToSearch = this.#getAddressOrSelectedAddress(userAddress);
    const {
      configuration: { chainId },
    } = this.messenger.call(
      'NetworkController:getNetworkClientById',
      networkClientId,
    );
    const { allNfts } = this.state;
    const nfts = [...(allNfts[addressToSearch]?.[chainId] || [])];
    const index: number = nfts.findIndex(
      (nft) => nft.address === address && nft.tokenId === tokenId,
    );

    if (index === -1) {
      return;
    }

    const updatedNft: Nft = {
      ...nfts[index],
      favorite,
    };

    // Update Nfts array
    nfts[index] = updatedNft;

    this.#updateNestedNftState(nfts, ALL_NFTS_STATE_KEY, {
      chainId,
      userAddress: addressToSearch,
    });
  }

  /**
   * Returns an NFT by the address and token id.
   *
   * @param address - Hex address of the NFT contract.
   * @param tokenId - Number that represents the id of the token.
   * @param selectedAddress - Hex address of the user account.
   * @param chainId - Id of the current network.
   * @returns Object containing the NFT and its position in the array
   */
  findNftByAddressAndTokenId(
    address: string,
    tokenId: string,
    selectedAddress: string,
    chainId: Hex,
  ): { nft: Nft; index: number } | null {
    const { allNfts } = this.state;
    const nfts = allNfts[selectedAddress]?.[chainId] || [];
    const index: number = nfts.findIndex(
      (nft) =>
        nft.address.toLowerCase() === address.toLowerCase() &&
        nft.tokenId === tokenId,
    );

    if (index === -1) {
      return null;
    }

    return { nft: nfts[index], index };
  }

  /**
   * Update NFT data.
   *
   * @param nft - NFT object to find the right NFT to updates.
   * @param updates - NFT partial object to update properties of the NFT.
   * @param selectedAddress - Hex address of the user account.
   * @param chainId - Id of the current network.
   */
  updateNft(
    nft: Nft,
    updates: Partial<Nft>,
    selectedAddress: string,
    chainId: Hex,
  ): void {
    const { allNfts } = this.state;
    const nfts = allNfts[selectedAddress]?.[chainId] || [];
    const nftInfo = this.findNftByAddressAndTokenId(
      nft.address,
      nft.tokenId,
      selectedAddress,
      chainId,
    );

    if (!nftInfo) {
      return;
    }

    const updatedNft: Nft = {
      ...nft,
      ...updates,
    };

    const newNfts = [
      ...nfts.slice(0, nftInfo.index),
      updatedNft,
      ...nfts.slice(nftInfo.index + 1),
    ];
    this.#updateNestedNftState(newNfts, ALL_NFTS_STATE_KEY, {
      chainId,
      userAddress: selectedAddress,
    });
  }

  /**
   * Resets the transaction status of an NFT.
   *
   * @param transactionId - NFT transaction id.
   * @param selectedAddress - Hex address of the user account.
   * @param chainId - Id of the current network.
   * @returns a boolean indicating if the reset was well succeeded or not
   */
  resetNftTransactionStatusByTransactionId(
    transactionId: string,
    selectedAddress: string,
    chainId: Hex,
  ): boolean {
    const { allNfts } = this.state;
    const nfts = allNfts[selectedAddress]?.[chainId] || [];
    const index: number = nfts.findIndex(
      (nft) => nft.transactionId === transactionId,
    );

    if (index === -1) {
      return false;
    }
    const updatedNft: Nft = {
      ...nfts[index],
      transactionId: undefined,
    };

    const newNfts = [
      ...nfts.slice(0, index),
      updatedNft,
      ...nfts.slice(index + 1),
    ];

    this.#updateNestedNftState(newNfts, ALL_NFTS_STATE_KEY, {
      chainId,
      userAddress: selectedAddress,
    });

    return true;
  }

  async _requestApproval(suggestedNftMeta: SuggestedNftMeta): Promise<unknown> {
    return this.messenger.call(
      'ApprovalController:addRequest',
      {
        id: suggestedNftMeta.id,
        origin: suggestedNftMeta.origin,
        type: ApprovalType.WatchAsset,
        requestData: {
          id: suggestedNftMeta.id,
          interactingAddress: suggestedNftMeta.interactingAddress,
          asset: {
            address: suggestedNftMeta.asset.address,
            tokenId: suggestedNftMeta.asset.tokenId,
            name: suggestedNftMeta.asset.name,
            description: suggestedNftMeta.asset.description,
            image: suggestedNftMeta.asset.image,
            standard: suggestedNftMeta.asset.standard,
          },
        },
      },
      true,
    );
  }

  #getAddressOrSelectedAddress(address: string | undefined): string {
    if (address) {
      return address;
    }

    // If the address is not defined (or empty), we fallback to the currently selected account's address
    const selectedAccount =
      this.#selectedAccountId === undefined
        ? this.messenger.call('AccountsController:getSelectedAccount')
        : this.messenger.call(
            'AccountsController:getAccount',
            this.#selectedAccountId,
          );
    return selectedAccount?.address || '';
  }

  /**
   * Updates the all nfts in state for the account.
   * Nfts will be updated if they don't have a name, description or image.
   *
   * @param account - The account to update the NFT metadata for.
   */
  async #updateNftUpdateForAccount(account: InternalAccount): Promise<void> {
    // get all nfts for the account for all chains
    const nfts: Nft[] = Object.values(
      this.state.allNfts[account.address] || {},
    ).flat();

    // Filter only nfts
    const nftsToUpdate = nfts.filter(
      (singleNft) =>
        !singleNft.name && !singleNft.description && !singleNft.image,
    );
    if (
      nftsToUpdate.length !== 0 &&
      nftsToUpdate.length < NFT_UPDATE_THRESHOLD
    ) {
      await this.updateNftMetadata({
        nfts: nftsToUpdate,
        userAddress: account.address,
      });
    }
  }

  /**
   * Reset the controller state to the default state.
   */
  resetState(): void {
    this.update(() => {
      return getDefaultNftControllerState();
    });
  }

  /**
   * Sanitizes multiple NFT metadata objects by checking external links against PhishingController in a single bulk request
   *
   * @param metadataList - Array of NFT metadata objects to sanitize
   * @returns Array of sanitized NFT metadata objects
   */
  async #bulkSanitizeNftMetadata(
    metadataList: NftMetadata[],
  ): Promise<NftMetadata[]> {
    // Create a copy of the metadata list to avoid mutating the input
    const sanitizedMetadataList = metadataList.map((metadata) => ({
      ...metadata,
    }));

    // Maps URL to a list of {metadataIndex, fieldName} to track where each URL is used
    const urlMap: Record<
      string,
      { metadataIndex: number; fieldName: string }[]
    > = {};

    const fieldsToCheck = [
      'externalLink',
      'image',
      'imagePreview',
      'imageThumbnail',
      'imageOriginal',
      'animation',
      'animationOriginal',
    ];

    // Collect all URLs from all metadata objects
    sanitizedMetadataList.forEach((metadata, metadataIndex) => {
      // Check regular fields
      for (const field of fieldsToCheck) {
        const url = metadata[field as keyof NftMetadata];
        if (typeof url === 'string' && url && url.startsWith('http')) {
          if (!urlMap[url]) {
            urlMap[url] = [];
          }
          urlMap[url].push({ metadataIndex, fieldName: field });
        }
      }

      // Check collection links if they exist
      if (metadata.collection) {
        const { collection } = metadata;
        if (
          'externalLink' in collection &&
          typeof collection.externalLink === 'string'
        ) {
          const url = collection.externalLink;
          if (!urlMap[url]) {
            urlMap[url] = [];
          }
          urlMap[url].push({
            metadataIndex,
            fieldName: 'collection.externalLink',
          });
        }
      }
    });

    const urlsToCheck = Object.keys(urlMap);
    if (urlsToCheck.length === 0) {
      return sanitizedMetadataList;
    }

    try {
      // PhishingController has a 250 URL limit, so batch if needed
      const MAX_URLS_PER_BATCH = 250;

      // Process URLs in batches serially
      const blockedUrls = await reduceInBatchesSerially<string, Set<string>>({
        values: urlsToCheck,
        batchSize: MAX_URLS_PER_BATCH,
        eachBatch: async (workingBlockedUrls, batch) => {
          // Use bulkScanUrls to check this batch
          const bulkScanResponse = await this.messenger.call(
            'PhishingController:bulkScanUrls',
            batch,
            RequestSourceFlow.NftDetection,
          );

          // Collect blocked URLs from this batch
          Object.entries(bulkScanResponse.results).forEach(([url, result]) => {
            if (result.recommendedAction === RecommendedAction.Block) {
              // Type assertion is safe here as we always initialize with a Set and return a Set
              (workingBlockedUrls as Set<string>).add(url);
            }
          });

          return workingBlockedUrls;
        },
        initialResult: new Set<string>(),
      });

      // Apply scan results to all metadata objects
      blockedUrls.forEach((url) => {
        urlMap[url].forEach(({ metadataIndex, fieldName }) => {
          if (
            fieldName === 'collection.externalLink' &&
            sanitizedMetadataList[metadataIndex].collection
          ) {
            const { collection } = sanitizedMetadataList[metadataIndex];
            if (collection && 'externalLink' in collection) {
              delete (collection as Record<string, unknown>).externalLink;
            }
          } else {
            delete sanitizedMetadataList[metadataIndex][
              fieldName as keyof NftMetadata
            ];
          }
        });
      });
    } catch (error) {
      console.error('Error during bulk URL scanning:', error);
      // If bulk scan fails, we fall back to keeping all URLs
    }

    return sanitizedMetadataList;
  }

  /**
   * Sanitizes NFT metadata by checking external links against PhishingController
   *
   * @param metadata - The NFT metadata to sanitize
   * @returns Sanitized NFT metadata with potentially dangerous links removed
   */
  async #sanitizeNftMetadata(metadata: NftMetadata): Promise<NftMetadata> {
    // Use the bulk sanitize function with just a single metadata object
    const sanitized = await this.#bulkSanitizeNftMetadata([metadata]);
    return sanitized[0];
  }
}

export default NftController;
