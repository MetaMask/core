import type { AccountsControllerGetSelectedAccountAction } from '@metamask/accounts-controller';
import type { ApprovalControllerAddRequestAction } from '@metamask/approval-controller';
import { BaseController } from '@metamask/base-controller';
import type {
  ControllerGetStateAction,
  ControllerStateChangeEvent,
} from '@metamask/base-controller';
import type { Hex } from '@metamask/byte-utils';
import {
  toChecksumHexAddress,
  ChainId,
  NFT_API_BASE_URL,
  NFT_API_VERSION,
  convertHexToDecimal,
  handleFetch,
  toHex,
} from '@metamask/controller-utils';
import type { Messenger } from '@metamask/messenger';
import type {
  NetworkClient,
  NetworkControllerFindNetworkClientIdByChainIdAction,
  NetworkControllerGetNetworkClientByIdAction,
  NetworkControllerGetStateAction,
  NetworkControllerStateChangeEvent,
} from '@metamask/network-controller';
import type {
  PreferencesControllerGetStateAction,
  PreferencesControllerStateChangeEvent,
  PreferencesState,
} from '@metamask/preferences-controller';
import { createDeferredPromise } from '@metamask/utils';

import { Source } from './constants.js';
import type {
  NftController,
  NftControllerState,
  NftMetadata,
} from './NftController.js';
import type { NftDetectionControllerMethodActions } from './NftDetectionController-method-action-types.js';

const controllerName = 'NftDetectionController';

const MESSENGER_EXPOSED_METHODS = ['detectNfts'] as const;

export type NFTDetectionControllerState = Record<never, never>;

export type NftDetectionControllerActions =
  | ControllerGetStateAction<typeof controllerName, NFTDetectionControllerState>
  | NftDetectionControllerMethodActions;

export type AllowedActions =
  | ApprovalControllerAddRequestAction
  | NetworkControllerGetStateAction
  | NetworkControllerGetNetworkClientByIdAction
  | PreferencesControllerGetStateAction
  | AccountsControllerGetSelectedAccountAction
  | NetworkControllerFindNetworkClientIdByChainIdAction;

export type AllowedEvents =
  | ControllerStateChangeEvent<
      typeof controllerName,
      NFTDetectionControllerState
    >
  | PreferencesControllerStateChangeEvent
  | NetworkControllerStateChangeEvent;

export type NftDetectionControllerMessenger = Messenger<
  typeof controllerName,
  NftDetectionControllerActions | AllowedActions,
  AllowedEvents
>;

/**
 * @type ApiNft
 *
 * NFT object coming from OpenSea api
 *
 * @property token_id - The NFT identifier
 * @property num_sales - Number of sales
 * @property background_color - The background color to be displayed with the item
 * @property image_url - URI of an image associated with this NFT
 *
 * @property image_preview_url - URI of a smaller image associated with this NFT
 * @property image_thumbnail_url - URI of a thumbnail image associated with this NFT
 * @property image_original_url - URI of the original image associated with this NFT
 * @property animation_url - URI of a animation associated with this NFT
 * @property animation_original_url - URI of the original animation associated with this NFT
 * @property name - The NFT name
 * @property description - The NFT description
 * @property external_link - External link containing additional information
 * @property assetContract - The NFT contract information object
 * @property creator - The NFT owner information object
 * @property lastSale - When this item was last sold
 */
/* eslint-disable @typescript-eslint/naming-convention */
export type ApiNft = {
  token_id: string;
  num_sales: number | null;
  background_color: string | null;
  image_url: string | null;
  image_preview_url: string | null;
  image_thumbnail_url: string | null;
  image_original_url: string | null;
  animation_url: string | null;
  animation_original_url: string | null;
  name: string | null;
  description: string | null;
  external_link: string | null;
  asset_contract: ApiNftContract;
  creator: ApiNftCreator;
  last_sale: ApiNftLastSale | null;
};
/* eslint-enable @typescript-eslint/naming-convention */

/**
 * @type ApiNftContract
 *
 * NFT contract object coming from OpenSea api
 *
 * @property address - Address of the NFT contract
 * @property asset_contract_type - The NFT type, it could be `semi-fungible` or `non-fungible`
 * @property created_date - Creation date
 * @property collection - Object containing the contract name and URI of an image associated
 * @property schema_name - The schema followed by the contract, it could be `ERC721` or `ERC1155`
 * @property symbol - The NFT contract symbol
 * @property total_supply - Total supply of NFTs
 * @property description - The NFT contract description
 * @property external_link - External link containing additional information
 */
/* eslint-disable @typescript-eslint/naming-convention */
export type ApiNftContract = {
  address: string;
  asset_contract_type: string | null;
  created_date: string | null;
  schema_name: string | null;
  symbol: string | null;
  total_supply: string | null;
  description: string | null;
  external_link: string | null;
  collection: {
    name: string | null;
    image_url?: string | null;
    tokenCount?: string | null;
  };
};
/* eslint-enable @typescript-eslint/naming-convention */

/**
 * @type ApiNftLastSale
 *
 * NFT sale object coming from OpenSea api
 *
 * @property event_timestamp - Object containing a `username`
 * @property total_price - URI of NFT image associated with this owner
 * @property transaction - Object containing transaction_hash and block_hash
 */
/* eslint-disable @typescript-eslint/naming-convention */
export type ApiNftLastSale = {
  event_timestamp: string;
  total_price: string;
  transaction: { transaction_hash: string; block_hash: string };
};
/* eslint-enable @typescript-eslint/naming-convention */

/**
 * @type ApiNftCreator
 *
 * NFT creator object coming from OpenSea api
 *
 * @property user - Object containing a `username`
 * @property profile_img_url - URI of NFT image associated with this owner
 * @property address - The owner address
 */
/* eslint-disable @typescript-eslint/naming-convention */
export type ApiNftCreator = {
  user: { username: string };
  profile_img_url: string;
  address: string;
};
/* eslint-enable @typescript-eslint/naming-convention */

export type ReservoirResponse = {
  tokens: TokensResponse[];
  continuation?: string | null;
};

export type TokensResponse = {
  token: TokenResponse;
  ownership: Ownership;
  market?: Market;
  blockaidResult?: Blockaid;
};

export enum BlockaidResultType {
  Benign = 'Benign',
  Spam = 'Spam',
  Warning = 'Warning',
  Malicious = 'Malicious',
}

/* eslint-disable @typescript-eslint/naming-convention */
export type Blockaid = {
  contract: string;
  chainId: number;
  result_type: BlockaidResultType;
  malicious_score: string;
  attack_types: object;
};
/* eslint-enable @typescript-eslint/naming-convention */

export type Market = {
  floorAsk?: FloorAsk;
  topBid?: TopBid;
};

export type TokenResponse = {
  chainId: number;
  contract: string;
  tokenId: string;
  kind?: string;
  name?: string;
  image?: string;
  imageSmall?: string;
  imageLarge?: string;
  metadata?: Metadata;
  description?: string;
  supply?: number;
  remainingSupply?: number;
  rarityScore?: number;
  rarity?: number;
  rarityRank?: number;
  media?: string;
  isFlagged?: boolean;
  isSpam?: boolean;
  isNsfw?: boolean;
  metadataDisabled?: boolean;
  lastFlagUpdate?: string;
  lastFlagChange?: string;
  collection?: Collection;
  lastSale?: LastSale;
  topBid?: TopBid;
  lastAppraisalValue?: number;
  attributes?: Attributes[];
};

export type TopBid = {
  id?: string;
  price?: Price;
  source?: {
    id?: string;
    domain?: string;
    name?: string;
    icon?: string;
    url?: string;
  };
};

export type LastSale = {
  saleId?: string;
  token?: {
    contract?: string;
    tokenId?: string;
    name?: string;
    image?: string;
    collection?: {
      id?: string;
      name?: string;
    };
  };
  orderSource?: string;
  orderSide?: 'ask' | 'bid';
  orderKind?: string;
  orderId?: string;
  from?: string;
  to?: string;
  amount?: string;
  fillSource?: string;
  block?: number;
  txHash?: string;
  logIndex?: number;
  batchIndex?: number;
  timestamp?: number;
  price?: Price;
  washTradingScore?: number;
  royaltyFeeBps?: number;
  marketplaceFeeBps?: number;
  paidFullRoyalty?: boolean;
  feeBreakdown?: FeeBreakdown[];
  isDeleted?: boolean;
  createdAt?: string;
  updatedAt?: string;
};

export type FeeBreakdown = {
  kind?: string;
  bps?: number;
  recipient?: string;
  source?: string;
  rawAmount?: string;
};

export type Attributes = {
  key?: string;
  kind?: string;
  value: string;
  tokenCount?: number;
  onSaleCount?: number;
  floorAskPrice?: Price | null;
  topBidValue?: number | null;
  createdAt?: string;
};

export type GetCollectionsResponse = {
  collections: CollectionResponse[];
};

export type CollectionResponse = {
  id?: string;
  chainId?: number;
  openseaVerificationStatus?: string;
  contractDeployedAt?: string;
  creator?: string;
  ownerCount?: string;
  topBid?: TopBid & {
    sourceDomain?: string;
  };
};

export type FloorAskCollection = {
  id?: string;
  price?: Price;
  maker?: string;
  kind?: string;
  validFrom?: number;
  validUntil?: number;
  source?: SourceCollection;
  rawData?: Metadata;
  isNativeOffChainCancellable?: boolean;
};

export type SourceCollection = {
  id: string;
  domain: string;
  name: string;
  icon: string;
  url: string;
};

export type TokenCollection = {
  id?: string;
  name?: string;
  slug?: string;
  symbol?: string;
  imageUrl?: string;
  image?: string;
  isSpam?: boolean;
  isNsfw?: boolean;
  creator?: string;
  tokenCount?: string;
  metadataDisabled?: boolean;
  openseaVerificationStatus?: string;
  floorAskPrice?: Price;
  royaltiesBps?: number;
  royalties?: Royalties[];
  floorAsk?: FloorAskCollection;
};

export type Collection = TokenCollection & CollectionResponse;

export type Royalties = {
  bps?: number;
  recipient?: string;
};

export type Ownership = {
  tokenCount?: string;
  onSaleCount?: string;
  floorAsk?: FloorAsk;
  acquiredAt?: string;
};

export type FloorAsk = {
  id?: string;
  price?: Price;
  maker?: string;
  kind?: string;
  validFrom?: number;
  validUntil?: number;
  source?: Source;
  rawData?: Metadata;
  isNativeOffChainCancellable?: boolean;
};

export type Price = {
  currency?: {
    contract?: string;
    name?: string;
    symbol?: string;
    decimals?: number;
    chainId?: number;
  };
  amount?: {
    raw?: string;
    decimal?: number;
    usd?: number;
    native?: number;
  };
  netAmount?: {
    raw?: string;
    decimal?: number;
    usd?: number;
    native?: number;
  };
};

export type Metadata = {
  imageOriginal?: string;
  tokenURI?: string;
};

/**
 * Controller that passively detects nfts for a user address
 */
export class NftDetectionController extends BaseController<
  typeof controllerName,
  NFTDetectionControllerState,
  NftDetectionControllerMessenger
> {
  #disabled: boolean;

  /**
   * True when the constructor was given `disabled`. That value is kept until
   * `PreferencesController:stateChange`. When it was omitted, `init` and
   * `detectNfts` set `#disabled` from the persisted `useNftDetection` preference.
   */
  readonly #disabledIsExplicit: boolean;

  #hasNftDetectionPreference = false;

  #reportedMissingNftDetectionPreference = false;

  #initialized = false;

  readonly #addNfts: NftController['addNfts'];

  readonly #removeNft: NftController['removeNft'];

  readonly #getNftState: () => NftControllerState;

  #inProcessNftFetchingUpdates: Record<`${string}:${string}`, Promise<void>>;

  /**
   * The controller options
   *
   * @param options - The controller options.
   * @param options.messenger - A reference to the messaging system.
   * @param options.disabled - When set, NFT detection stays in this state until `PreferencesController:stateChange`. When omitted, `init` sets it from `!PreferencesController:getState().useNftDetection`.
   * @param options.addNfts - Add multiple NFTs.
   * @param options.removeNft - Remove a single NFT.
   * @param options.getNftState - Gets the current state of the Assets controller.
   */
  constructor({
    messenger,
    disabled,
    addNfts,
    removeNft,
    getNftState,
  }: {
    messenger: NftDetectionControllerMessenger;
    disabled?: boolean;
    addNfts: NftController['addNfts'];
    removeNft: NftController['removeNft'];
    getNftState: () => NftControllerState;
  }) {
    super({
      name: controllerName,
      messenger,
      metadata: {},
      state: {},
    });
    this.#disabledIsExplicit = disabled !== undefined;
    this.#disabled = disabled ?? false;
    this.#inProcessNftFetchingUpdates = {};

    this.#getNftState = getNftState;
    this.#addNfts = addNfts;
    this.#removeNft = removeNft;

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );

    this.messenger.subscribe(
      'PreferencesController:stateChange',
      this.#onPreferencesControllerStateChange.bind(this),
    );
  }

  /**
   * Read the persisted `useNftDetection` preference once `PreferencesController`
   * is registered.
   *
   * The constructor does not call other controllers, so it can run before they
   * are constructed. When `disabled` was omitted, detection stays at its
   * constructor value until this read succeeds. A missing
   * `PreferencesController:getState` is reported once and tried again on the
   * next `detectNfts`. Calling this more than once has no effect.
   */
  init(): void {
    if (this.#initialized) {
      return;
    }
    this.#initialized = true;
    this.#readNftDetectionPreference();
  }

  /**
   * Checks whether network is mainnet or not.
   *
   * @returns Whether current network is mainnet.
   */
  isMainnet(): boolean {
    const { selectedNetworkClientId } = this.messenger.call(
      'NetworkController:getState',
    );
    const {
      configuration: { chainId },
    } = this.messenger.call(
      'NetworkController:getNetworkClientById',
      selectedNetworkClientId,
    );
    return chainId === ChainId.mainnet;
  }

  isMainnetByNetworkClientId(networkClient: NetworkClient): boolean {
    return networkClient.configuration.chainId === ChainId.mainnet;
  }

  /**
   * Handles the state change of the preference controller.
   *
   * @param preferencesState - The new state of the preference controller.
   * @param preferencesState.useNftDetection - Boolean indicating user preference on NFT detection.
   */
  #onPreferencesControllerStateChange({
    useNftDetection,
  }: PreferencesState): void {
    this.#hasNftDetectionPreference = true;
    if (!useNftDetection !== this.#disabled) {
      this.#disabled = !useNftDetection;
    }
  }

  /**
   * Set `#disabled` from the current `useNftDetection` preference.
   *
   * An explicit `disabled` option is left unchanged. A failed read leaves the
   * current value in place so the next `detectNfts` can try again. The first
   * failure is reported through `captureException`.
   */
  #readNftDetectionPreference(): void {
    if (this.#disabledIsExplicit || this.#hasNftDetectionPreference) {
      return;
    }

    try {
      const { useNftDetection } = this.messenger.call(
        'PreferencesController:getState',
      );
      this.#disabled = !useNftDetection;
      this.#hasNftDetectionPreference = true;
    } catch (error) {
      if (!this.#reportedMissingNftDetectionPreference) {
        this.#reportedMissingNftDetectionPreference = true;
        this.messenger.captureException?.(error as Error);
      }
    }
  }

  #getOwnerNftApi({
    chainIds,
    address,
    next,
  }: {
    chainIds: string[];
    address: string;
    next?: string;
  }): string {
    // from chainIds construct a string of chainIds that can be used like chainIds=1&chainIds=56
    const chainIdsString = chainIds.join('&chainIds=');
    return `${
      NFT_API_BASE_URL as string
    }/users/${address}/tokens?chainIds=${chainIdsString}&limit=50&includeTopBid=true&continuation=${next ?? ''}`;
  }

  async #getOwnerNfts(
    address: string,
    chainIds: Hex[],
    cursor: string | undefined,
  ): Promise<ReservoirResponse> {
    // Convert hex chainId to number
    const convertedChainIds = chainIds.map((chainId) =>
      convertHexToDecimal(chainId).toString(),
    );

    const filteredChainIds = convertedChainIds.filter(
      (chainId) => chainId !== '0',
    );

    // Avoid making the API call for non-EVM chains
    if (filteredChainIds.length === 0) {
      return {
        tokens: [],
        continuation: null,
      };
    }

    const url = this.#getOwnerNftApi({
      chainIds: filteredChainIds,
      address,
      next: cursor,
    });
    const nftApiResponse: ReservoirResponse = await handleFetch(url, {
      headers: {
        Version: NFT_API_VERSION,
      },
    });
    return nftApiResponse;
  }

  /**
   * Triggers asset ERC721 token auto detection on mainnet. Any newly detected NFTs are
   * added.
   *
   * @param chainIds - The chain IDs to detect NFTs on.
   * @param options - Options bag.
   * @param options.userAddress - The address to detect NFTs for.
   * @param options.firstPageOnly - Whether to only detect the first page of NFTs.
   * @param options.signal - An optional abort signal to cancel the operation.
   */
  async detectNfts(
    chainIds: Hex[],
    options?: {
      userAddress?: string;
      firstPageOnly?: boolean;
      signal?: AbortSignal;
    },
  ): Promise<void> {
    this.#readNftDetectionPreference();

    const userAddress =
      options?.userAddress ??
      this.messenger.call('AccountsController:getSelectedAccount').address;

    /* istanbul ignore if */
    if (chainIds.length === 0 || this.#disabled) {
      return;
    }
    /* istanbul ignore else */
    if (!userAddress) {
      return;
    }
    // create a string of all chainIds
    const chainIdsString = chainIds.join(',');

    const updateKey: `${string}:${string}` = `${chainIdsString}:${userAddress}`;
    if (updateKey in this.#inProcessNftFetchingUpdates) {
      // This prevents redundant updates
      // This promise is resolved after the in-progress update has finished,
      // and state has been updated.
      await this.#inProcessNftFetchingUpdates[updateKey];
      return;
    }

    const {
      promise: inProgressUpdate,
      resolve: updateSucceeded,
      reject: updateFailed,
    } = createDeferredPromise({ suppressUnhandledRejection: true });
    this.#inProcessNftFetchingUpdates[updateKey] = inProgressUpdate;

    let next;
    let apiNfts: TokensResponse[] = [];
    let resultNftApi: ReservoirResponse;
    try {
      do {
        resultNftApi = await this.#getOwnerNfts(userAddress, chainIds, next);
        apiNfts = resultNftApi.tokens.filter(
          (elm) =>
            elm.token.isSpam === false &&
            (elm.blockaidResult?.result_type
              ? elm.blockaidResult?.result_type === BlockaidResultType.Benign
              : true),
        );

        // Remove NFTs that the API now marks as spam but are still in state
        const spamNfts = resultNftApi.tokens.filter(
          (elm) => elm.token.isSpam === true,
        );
        for (const { token } of spamNfts) {
          const { contract, tokenId, chainId } = token;
          if (!chainId) {
            continue;
          }
          const hexChainId = toHex(chainId);
          const { allNfts } = this.#getNftState();
          const nftsForChain = allNfts[userAddress]?.[hexChainId] ?? [];
          const checksumAddress = toChecksumHexAddress(contract);
          const existingNft = nftsForChain.find(
            (nft) =>
              nft.address.toLowerCase() === checksumAddress.toLowerCase() &&
              nft.tokenId === tokenId,
          );
          // NFTs the user added (manually or by approving a dapp suggestion)
          // are never auto-removed. NFTs without a stored source were added
          // before sources were recorded and can still be removed.
          if (
            existingNft &&
            (!existingNft.source || existingNft.source === Source.Detected)
          ) {
            try {
              const networkClientId = this.messenger.call(
                'NetworkController:findNetworkClientIdByChainId',
                hexChainId,
              );
              this.#removeNft(contract, tokenId, networkClientId, {
                userAddress,
              });
            } catch {
              // Network may not be configured; skip this NFT
            }
          }
        }

        // Proceed to add NFTs
        const nftsToAdd = apiNfts
          .map((nft) => {
            const {
              tokenId,
              contract,
              kind,
              image: imageUrl,
              imageSmall: imageThumbnailUrl,
              metadata,
              name,
              description,
              attributes,
              topBid,
              lastSale,
              rarityRank,
              rarityScore,
              collection,
              chainId,
            } = nft.token;

            // Use a fallback if metadata is null
            const { imageOriginal: imageOriginalUrl } = metadata ?? {};

            let ignored;
            /* istanbul ignore else */
            const { ignoredNfts } = this.#getNftState();
            if (ignoredNfts.length) {
              ignored = ignoredNfts.find((ignoredNft) => {
                /* istanbul ignore next */
                return (
                  ignoredNft.address === toChecksumHexAddress(contract) &&
                  ignoredNft.tokenId === tokenId
                );
              });
            }

            /* istanbul ignore else */
            if (!ignored) {
              /* istanbul ignore next */
              const nftMetadata: NftMetadata & { chainId: number } =
                Object.assign(
                  {},
                  { name },
                  description && { description },
                  imageUrl && { image: imageUrl },
                  imageThumbnailUrl && { imageThumbnail: imageThumbnailUrl },
                  imageOriginalUrl && { imageOriginal: imageOriginalUrl },
                  kind && { standard: kind.toUpperCase() },
                  lastSale && { lastSale },
                  attributes && { attributes },
                  topBid && { topBid },
                  rarityRank && { rarityRank },
                  rarityScore && { rarityScore },
                  collection && { collection },
                  chainId && { chainId },
                );

              return {
                tokenAddress: contract,
                tokenId,
                nftMetadata,
              };
            }
            return;
          })
          .filter((nft): nft is NonNullable<typeof nft> => nft !== undefined);

        await this.#addNfts(nftsToAdd, userAddress, Source.Detected);
      } while (
        (next = resultNftApi.continuation) &&
        !options?.firstPageOnly &&
        !options?.signal?.aborted
      );
      updateSucceeded();
    } catch (error) {
      updateFailed(error);
      throw error;
    } finally {
      delete this.#inProcessNftFetchingUpdates[updateKey];
    }
  }
}

export default NftDetectionController;
