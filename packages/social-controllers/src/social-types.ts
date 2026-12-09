import type { Infer } from '@metamask/superstruct';
import {
  array,
  boolean,
  enums,
  nullable,
  number,
  optional,
  record,
  string,
  type as structType,
} from '@metamask/superstruct';
import type { CaipAssetTypeOrId, CaipChainId } from '@metamask/utils';

// ---------------------------------------------------------------------------
// Shared sub-types
// ---------------------------------------------------------------------------

/** Values for `ProfileIdentity.tradingPrivacy` from social-api. */
export const TRADING_PRIVACY_VALUES = ['public', 'private'] as const;

export type TradingPrivacy = (typeof TRADING_PRIVACY_VALUES)[number];

/**
 * The MetaMask Profile API identity social-api serves beside `name` on every
 * profile, so clients need not call the Profile API themselves.
 *
 * Every field is omitted when the profile has no value, and on older
 * social-api builds. Only MetaMask-linked profiles carry them.
 */
export const ProfileIdentityStruct = structType({
  /**
   * Display name set on the Profile API. Free text that anyone can copy, so
   * show it beside `name`, never in its place. Omitted when the profile's text
   * is flagged NSFW.
   */
  displayName: optional(nullable(string())),
  /** Bio set on the Profile API. Omitted when the profile's text is flagged NSFW. */
  bio: optional(nullable(string())),
  /** When the MetaMask profile was created, as an ISO-8601 timestamp. */
  createdAt: optional(nullable(string())),
  /** When the owner last edited their MetaMask profile, as an ISO-8601 timestamp. */
  updatedAt: optional(nullable(string())),
  /** Whether the owner linked an X account on their MetaMask profile. */
  connectedToX: optional(nullable(boolean())),
  /** Whether the MetaMask Profile API verified the owner. */
  verified: optional(nullable(boolean())),
  /** The owner's trading privacy. A private profile's addresses are withheld. */
  tradingPrivacy: optional(nullable(enums(TRADING_PRIVACY_VALUES))),
});

export type ProfileIdentity = Infer<typeof ProfileIdentityStruct>;

/**
 * Minimal profile summary used across follow/follower responses.
 */
export type ProfileSummary = ProfileIdentity & {
  /** Clicker profile ID (UUID). */
  profileId: string;
  /** Primary wallet address. */
  address: string;
  /** Username, or truncated address when the profile has none. */
  name: string;
  /** Profile avatar URL. */
  imageUrl?: string | null;
};

/**
 * Trader attached to a feed item. Extends {@link ProfileSummary} with the
 * profile stats the feed hydrator already loaded and used to drop.
 *
 * Every field is optional: a social-api that predates them omits the keys,
 * and `null` means the window has no data (distinct from "not sent").
 */
export type FeedActorSummary = ProfileSummary & {
  /** 30-day win rate as a 0–1 ratio. */
  winRate30d?: number | null;
  /** 30-day realized PnL in USD. */
  pnl30d?: number | null;
  /** 30-day trading volume in USD, totaled across all chains. */
  volumeUsd30d?: number | null;
  /** 7-day trading volume in USD, totaled across all chains. */
  volumeUsd7d?: number | null;
  /** 30-day sell count behind `winRate30d`. */
  tradeCount30d?: number | null;
  /** Profiles following this trader. */
  followerCount?: number | null;
};

/**
 * Social media handles attached to a trader profile.
 */
export type SocialHandles = {
  twitter?: string | null;
  farcaster?: string | null;
  ens?: string | null;
  lens?: string | null;
};

/**
 * Where a fill sits in its position's lifecycle.
 *
 * Deliberately asset-agnostic so the classification is computed once, upstream:
 * clients render `opened / added / reduced / closed` for perps and
 * `bought / bought more / sold some / sold all` for spot from the same value.
 *
 * Distinct from `intent`, which only says whether the fill grew or shrank the
 * position — `intent: 'exit'` covers both a partial trim and a full close.
 */
export type TradeAction = 'opened' | 'added' | 'reduced' | 'closed';

export const CommentReactionProfileStruct = structType({
  id: string(),
  name: string(),
});

export const CommentEngagementStruct = structType({
  reactions: array(
    structType({
      emotion: string(),
      count: number(),
      profiles: array(CommentReactionProfileStruct),
    }),
  ),
  userReaction: nullable(string()),
  replyCount: optional(number()),
});

export const AuthorCommentStruct = structType({
  uid: string(),
  text: string(),
  timestamp: number(),
  sourceLanguage: optional(nullable(string())),
  translations: optional(record(string(), string())),
  engagement: CommentEngagementStruct,
});

export const TradeStruct = structType({
  direction: enums(['buy', 'sell']),
  intent: enums(['enter', 'exit']),
  /**
   * Lifecycle stage of this fill. Absent on responses from a social-api that
   * predates the field, so treat it as a hint and keep a client-side fallback.
   */
  action: optional(enums(['opened', 'added', 'reduced', 'closed'])),
  category: optional(string()),
  /** High-level trade classification. `null` when Clicker does not classify. */
  classification: optional(
    nullable(enums(['spot', 'perp', 'send', 'receive'])),
  ),
  /** Perp side for this fill. `null` for spot trades. */
  perpPositionType: optional(nullable(enums(['long', 'short']))),
  /** Leverage multiplier for perp trades (e.g. `5` for 5x). `null` for spot. */
  perpLeverage: optional(nullable(number())),
  tokenAmount: number(),
  usdCost: number(),
  /** Token market cap in USD at trade time. `null` when Clicker has no mark. */
  marketCap: optional(nullable(number())),
  timestamp: number(),
  transactionHash: string(),
  /**
   * Every author comment on this fill, newest first. An author may comment on
   * one fill more than once. Absent on older social-api builds.
   */
  comments: optional(array(AuthorCommentStruct)),
});

export type Trade = Infer<typeof TradeStruct>;

// ---------------------------------------------------------------------------
// Leaderboard
// ---------------------------------------------------------------------------

/**
 * A single entry in the leaderboard response.
 */
export type LeaderboardEntry = ProfileIdentity & {
  rank: number;
  addresses: string[];
  profileId: string;
  name: string;
  imageUrl?: string | null;
  pnl30d: number;
  winRate30d?: number | null;
  /** Renamed from roi30d. */
  roiPercent30d?: number | null;
  /** Renamed from tradeCount. */
  tradeCount30d?: number | null;
  pnl7d?: number | null;
  winRate7d?: number | null;
  roiPercent7d?: number | null;
  tradeCount7d?: number | null;
  /**
   * 30-day trading volume in USD. When the request includes `chains`, this is
   * the sum of those chains; otherwise it is the all-chain total.
   */
  volumeUsd30d?: number | null;
  /**
   * 7-day trading volume in USD. When the request includes `chains`, this is
   * the sum of those chains; otherwise it is the all-chain total.
   */
  volumeUsd7d?: number | null;
  pnlPerChain: Record<string, number>;
  followerCount: number;
  socialHandles: SocialHandles;
};

/**
 * Response from `GET /v1/leaderboard`.
 */
export type LeaderboardResponse = {
  traders: LeaderboardEntry[];
};

// ---------------------------------------------------------------------------
// Trader profile
// ---------------------------------------------------------------------------

/**
 * Position flag for a wallet/token pair Codex marked as an insider.
 *
 * Those positions are excluded from the trader's realized PnL, and clients
 * must not offer copy-trade on them.
 */
export const INSIDER_POSITION_FLAG = 'insider' as const;

/** Known position flag value `developer`. */
export const DEVELOPER_POSITION_FLAG = 'developer' as const;

/**
 * Position flag for a token that social-api excludes from PnL for every
 * trader.
 *
 * Those positions are still returned, but they do not count toward the
 * trader's realized PnL. A position can carry this flag alongside
 * {@link INSIDER_POSITION_FLAG}.
 */
export const UNSUPPORTED_TOKEN_POSITION_FLAG = 'unsupported-token' as const;

/** Values for `TraderProfileResponse.rankingTag` from social-api. */
export const TRADER_RANKING_TAGS = ['shrimp', 'dolphin', 'whale'] as const;

export type TraderRankingTag = (typeof TRADER_RANKING_TAGS)[number];

export type TraderProfile = Omit<ProfileIdentity, 'createdAt'> & {
  profileId: string;
  address: string;
  allAddresses: string[];
  name: string;
  imageUrl?: string | null;
  /**
   * When the MetaMask profile was created, as an ISO-8601 timestamp. Omitted
   * for external profiles and on older social-api builds, which sent the
   * social-api row insert time instead.
   */
  createdAt?: string | null;
};

export type TraderStats = {
  pnl30d?: number | null;
  winRate30d?: number | null;
  /** Renamed from roi30d. */
  roiPercent30d?: number | null;
  /** Renamed from tradeCount. */
  tradeCount30d?: number | null;
  /** 30-day trading volume in USD. */
  volumeUsd30d?: number | null;
  pnl7d?: number | null;
  winRate7d?: number | null;
  roiPercent7d?: number | null;
  tradeCount7d?: number | null;
  /** Median holding time in minutes. */
  medianHoldMinutes?: number | null;
};

export type CopytradedAllTime = {
  count: number;
  volumeUSD: number;
  distinctActors: number;
};

export type PerChainBreakdown = {
  perChainPnl: Record<string, number>;
  /** ROI can be null for chains with no trading activity (zero cost-basis). */
  perChainRoi: Record<string, number | null>;
  perChainVolume: Record<string, number>;
  /**
   * 7-day per-chain PnL in USD. Optional: older social-api versions only
   * return the 30-day breakdown (`perChainPnl`). The unsuffixed fields above
   * remain the 30-day window for backward compatibility.
   */
  perChainPnl7d?: Record<string, number>;
  /** 7-day per-chain ROI. Null for chains with no trading activity. */
  perChainRoi7d?: Record<string, number | null>;
  /** 7-day per-chain volume in USD. */
  perChainVolume7d?: Record<string, number>;
};

/**
 * Response from `GET /v1/traders/:addressOrId/profile`.
 */
export type TraderProfileResponse = {
  profile: TraderProfile;
  stats: TraderStats;
  perChainBreakdown: PerChainBreakdown;
  socialHandles: SocialHandles;
  followerCount: number;
  followingCount: number;
  /**
   * Linked copy-swap stats for this trader. Social-api always sends zeros
   * when there are none.
   */
  copytradedAllTime: CopytradedAllTime;
  /**
   * Backend-derived tier from the Auth primary account 30d PnL. Omitted on older
   * social-api builds; `null` when unclaimed or activity is insufficient.
   */
  rankingTag?: TraderRankingTag | null;
};

// ---------------------------------------------------------------------------
// Positions
// ---------------------------------------------------------------------------

export type Position = {
  positionId: string;
  tokenSymbol: string;
  tokenName: string;
  tokenAddress: string;
  chain: string;
  positionAmount: number;
  /**
   * Whether the position still carries exposure. Clicker's own verdict, which
   * beats a `positionAmount === 0` check: it survives precision dust and
   * distinguishes "no position" from "a position of size ~0". Absent on
   * responses from a social-api that predates the field.
   */
  isOpen?: boolean;
  /**
   * Total USD spent buying into the position. `null` when Clicker stats are
   * incomplete (the social-api used to JSON-serialize `NaN` as `null`).
   */
  boughtUsd: number | null;
  /** Total USD received from sells. `null` when stats are incomplete. */
  soldUsd: number | null;
  /** Realized profit or loss in USD. `null` when stats are incomplete. */
  realizedPnl: number | null;
  /**
   * USD cost basis of the remaining holdings. `null` when stats are incomplete.
   */
  costBasis: number | null;
  trades: Trade[];
  lastTradeAt: number;
  /** Daylight-hosted token image URL. */
  tokenImageUrl?: string | null;
  /** Current USD value of the remaining position (open positions only). */
  currentValueUSD?: number | null;
  /** Unrealized + realized PnL in USD. */
  pnlValueUsd?: number | null;
  /**
   * USD size of the position. For perps this is the leveraged notional,
   * `|positionAmountWithLeverage|` × mark price, which is the key social-api
   * ranks an asset's holders by. For spot it equals `currentValueUSD`; `0` for
   * closed positions. Absent when no price is available, and on social-api
   * builds that predate the field.
   */
  positionValueUSD?: number | null;
  /** PnL as a percentage of cost basis. */
  pnlPercent?: number | null;
  /** Number of detected copy trades for this position. */
  copyCount?: number;
  /** Perp side of the position. `null`/absent for spot positions. */
  perpPositionType?: 'long' | 'short' | null;
  /** Leverage multiplier for perp positions. `null`/absent for spot. */
  perpLeverage?: number | null;
  /**
   * Leveraged/notional position size as reported by Clicker. NOT necessarily
   * `positionAmount` × `perpLeverage` — the ratio varies for positions built
   * across fills at different leverage, so use this field directly rather than
   * deriving it, and treat `perpLeverage` as the authoritative leverage. This is
   * notional exposure, not capital at risk (the margin/capital at risk is
   * `costBasis`). Hyperliquid/perp positions only; absent for spot.
   */
  positionAmountWithLeverage?: number | null;
  /**
   * Server flags for this position. {@link INSIDER_POSITION_FLAG} means Codex
   * marked this wallet and token as an insider pair, so the position is
   * excluded from the trader's realized PnL and must not be copy-traded.
   * {@link UNSUPPORTED_TOKEN_POSITION_FLAG} means the token is excluded from
   * PnL for every trader, so the position does not count toward the trader's
   * realized PnL. {@link DEVELOPER_POSITION_FLAG} is the other known value.
   * The list is open: unrecognized strings are preserved. Absent on older
   * social-api builds; `null` when the deployment sends an explicit empty mark.
   */
  flags?: string[] | null;
  /**
   * Profile ID of the trader who owns the position. Lets a client confirm that
   * a position belongs to a given trader before attributing it to them. Absent
   * on social-api builds that predate the field.
   */
  profileId?: string;
};

export type Pagination = {
  hasMore: boolean;
  nextPage?: number;
};

/**
 * Response from `GET /v1/traders/:addressOrId/positions/open`
 * and `GET /v1/traders/:addressOrId/positions/closed`.
 */
export type PositionsResponse = {
  positions: Position[];
  pagination: Pagination;
  /** ISO 8601 timestamp indicating when the response was computed server-side. */
  computedAt?: string | null;
};

// ---------------------------------------------------------------------------
// Feed
// ---------------------------------------------------------------------------

/**
 * One emotion's aggregated count on a Call (swap comment), plus an optional
 * facepile sample. `profiles` is always present on the wire and is often empty.
 */
export type CommentReaction = {
  emotion: string;
  count: number;
  profiles: CommentReactionProfile[];
};

export type CommentReactionProfile = {
  id: string;
  name: string;
};

/**
 * Engagement on a Call. Counts live on `reactions`; do not read deprecated
 * `likeCount` / `isLikedByUser` even if the social-api still emits them as 0/false.
 */
export type CommentEngagement = {
  reactions: CommentReaction[];
  /** Viewer's own emotion, when the hydrator was given their profile. */
  userReaction: string | null;
  /** Reply count on the comment. Present on feed `authorComment`, not on write responses. */
  replyCount?: number;
};

/**
 * Position thesis for the feed big card. `null` when that intent phase has no Call.
 */
export type AuthorComment = {
  uid: string;
  text: string;
  /** Unix timestamp (seconds) when the comment was created. */
  timestamp: number;
  /**
   * AWS language code of the comment text, for example `en` or `pt`. `null`
   * when detection has not run. Absent on older social-api builds.
   */
  sourceLanguage?: string | null;
  /**
   * Stored translations keyed by AWS language code. Empty when none are
   * stored. Absent on older social-api builds.
   */
  translations?: Record<string, string>;
  engagement: CommentEngagement;
};

/**
 * A single trader-activity feed item: a {@link Position} the trade belongs to,
 * plus the {@link FeedActorSummary} of the trader who made it (`actor`) and the
 * item's creation `timestamp` (Unix seconds).
 */
export type FeedItem = Position & {
  /** The trader who made this trade. */
  actor: FeedActorSummary;
  /** Unix timestamp (seconds) when the feed item was created. */
  timestamp: number;
  /**
   * Latest author Call in the current intent phase. On the all, trending and
   * following_v1 feeds, a comment item carries its own comment instead and a trade item
   * carries `null`. Absent on older social-api builds; `null` when that phase
   * has no comment.
   */
  authorComment?: AuthorComment | null;
  /** Author comments on this position. Absent on older social-api builds. */
  commentCount?: number;
  /** Replies across those comments. Absent on older social-api builds. */
  replyCount?: number;
  /** Detected copies of this position. Absent on older social-api builds. */
  copyCount?: number;
  /**
   * Unix seconds of the position's first fill. Count from this to render a
   * live hold on a position that is still open, where {@link holdTimeMs} is
   * `null`. `null` when unknown. Absent on older social-api builds.
   */
  firstTradeAt?: number | null;
  /**
   * Final hold in milliseconds, first fill to last. Only set once the
   * position is closed; `null` while it is still running, because that span
   * grows every second — use {@link firstTradeAt} for those. Absent on older
   * social-api builds.
   */
  holdTimeMs?: number | null;
  /**
   * Average entry price in USD from remaining cost basis / remaining holding.
   * `null` when the position is flat. Absent on older social-api builds.
   */
  entryPriceUsd?: number | null;
  /**
   * Id of this feed item, the `feedItemId` its `social.v1.feed.all` revisions
   * carry. A position can hold several items on the all, trending and
   * following_v1 feeds (its trade plus one per author comment), so key rows on
   * this rather than `positionId`. Set on those feeds only; absent on older
   * social-api builds.
   */
  feedItemId?: string;
  /** Stable event ID for the shared feed-all projection. */
  eventId?: string;
  /** Projection revision for the shared feed-all item. */
  revision?: number;
  /** ISO timestamp for the shared feed-all projection event. */
  occurredAt?: string;
};

export type ReactToCommentOptions = {
  commentId: string;
  /** Emoji or short code (1–64 chars), e.g. `👍`. */
  emotion: string;
};

export type RemoveCommentReactionOptions = {
  commentId: string;
};

/**
 * Options for `POST /v1/swap-comment/:commentId/translate`.
 */
export type TranslateCommentOptions = {
  /** `authorComment.uid` from a feed item. */
  commentId: string;
  /** AWS language code to translate into, for example `en`. */
  targetLanguage: string;
};

/**
 * Translation stored for a swap comment. Returned by
 * `POST /v1/swap-comment/:commentId/translate` once that route exists.
 */
export type CommentTranslation = {
  /** Detected source language. `null` when detection has not run. */
  sourceLanguage: string | null;
  /** Translations keyed by AWS language code. */
  translations: Record<string, string>;
};

/**
 * Identifies a swap that may not be indexed yet. Prefer {@link CreateSwapCommentOptions.positionUid}
 * when the client already has a feed or positions `positionId`.
 *
 * A spot swap sends `transactionHash`. A Hyperliquid order that has not
 * settled sends `orderId` (the exchange `oid`) instead: the fill hash does not
 * exist yet, and social-api rejects a body that names both. For Hyperliquid,
 * `tokenAddress` is the coin (for example `BTC`), not a contract address.
 */
export type TradeInFlight =
  | {
      transactionHash: string;
      chain: string;
      /** Contract address of the token traded. */
      tokenAddress: string;
    }
  | {
      /**
       * Hyperliquid order id (`oid`) of an order just submitted. Digits only.
       * The comment attaches once the fill is indexed.
       */
      orderId: string;
      chain: 'hyperliquid';
      /** Hyperliquid coin, for example `BTC`. */
      tokenAddress: string;
    };

/**
 * Options for `POST /v1/swap-comments`. Provide exactly one of `positionUid`
 * or `tradeInFlight`; the social-api rejects a body that names both or neither.
 */
export type CreateSwapCommentOptions = {
  /**
   * Message body of the post. May include a `https://static.klipy.com/...gif`
   * file URL (the social-api allowlists that host); other links are rejected.
   */
  commentText: string;
  /** Free-form origin label stored on the comment. */
  source?: string;
  /**
   * Position UUID (`positionId` / feed `itemId`). The comment attaches to that
   * position's most recent trade, which must be the caller's own.
   */
  positionUid?: string;
  /** Swap made seconds ago that may not have a position yet. */
  tradeInFlight?: TradeInFlight;
};

/**
 * Author profile on a swap-comment write response. Matches social-api
 * `ProfileResponseV1`; extra fields from newer builds are allowed.
 */
export type SwapCommentAuthor = {
  id: string;
  name: string;
  images?: {
    raw: string | null;
    xs: string | null;
    sm: string | null;
  };
  addresses?: string[];
  externalId?: string;
};

/**
 * Response from `POST /v1/swap-comments`.
 *
 * `transactionHash` is empty when the comment was saved against a Hyperliquid
 * `orderId` whose fill is not indexed yet. Social-api stamps the hash once the
 * order settles.
 */
export type SwapCommentResponse = {
  uid: string;
  transactionHash: string;
  chain: string;
  tokenAddress: string;
  commentText: string;
  author: SwapCommentAuthor;
  timestamp: number;
  isAppUserComment: boolean;
  metrics: CommentEngagement;
};

// ---------------------------------------------------------------------------
// Copy-trade intents
// ---------------------------------------------------------------------------

/**
 * Social resource a copy trade was started from. Only comments are supported.
 */
export type CopyTradeOrigin = {
  kind: 'comment';
  /** Comment UUID. */
  id: string;
};

/**
 * Trade being copied. Swaps are identified by their Bridge quote id, perps by
 * the Hyperliquid order id returned on submission.
 */
export type CopyTradeExecution =
  | { product: 'swaps'; quoteId: string }
  | { product: 'perps'; oid: string };

/**
 * Options for `POST /v1/copy-trade-intents`.
 */
export type CreateCopyTradeIntentOptions = {
  origin: CopyTradeOrigin;
  copierAccount: {
    /**
     * CAIP-10 id of the account placing the trade. The social-api verifies it
     * belongs to the authenticated profile.
     */
    caip10: string;
  };
  execution: CopyTradeExecution;
};

/**
 * Account on a copy-trade intent response.
 */
export type CopyTradeAccount = {
  profileId: string;
  caip10: string;
};

/**
 * Payout eligibility snapshotted when the intent is created. `reason` is one
 * of `comment_source`, `source_account_unavailable`, or `unknown_reason`;
 * newer social-api builds may add more.
 */
export type CopyTradePayoutEligibility = {
  status: 'payable' | 'non_payable';
  reason: string;
};

/**
 * Response from `POST /v1/copy-trade-intents`. The endpoint is idempotent, so
 * a retry returns the existing intent.
 */
export type CopyTradeIntentResponse = {
  id: string;
  origin: CopyTradeOrigin;
  copierAccount: CopyTradeAccount;
  sourceAccount: CopyTradeAccount | null;
  execution: CopyTradeExecution;
  payoutEligibility: CopyTradePayoutEligibility;
  /** ISO 8601 timestamp. */
  createdAt: string;
};

/**
 * Cursor pagination for the feed. Pass `olderCursor` back as `olderThan` to
 * load older items (infinite scroll), and `newerCursor` as `newerThan` to
 * fetch newer items. `null` when there are no items in that direction.
 */
export type FeedPagination = {
  olderCursor: string | null;
  newerCursor: string | null;
};

/**
 * Response from `GET /v1/feed`.
 */
export type FeedResponse = {
  items: FeedItem[];
  pagination: FeedPagination;
};

// ---------------------------------------------------------------------------
// Followers
// ---------------------------------------------------------------------------

/**
 * Response from `GET /v1/users/me/followers` and bearer-authenticated
 * `GET /v1/traders/:addressOrId/followers` (optionally `?mutuals=true`).
 */
export type FollowersResponse = {
  followers: ProfileSummary[];
  count: number;
};

// ---------------------------------------------------------------------------
// Following
// ---------------------------------------------------------------------------

/**
 * Response from `GET /v1/users/me/following` and bearer-authenticated
 * `GET /v1/traders/:addressOrId/following`.
 */
export type FollowingResponse = {
  following: ProfileSummary[];
  count: number;
};

// ---------------------------------------------------------------------------
// Follow / Unfollow
// ---------------------------------------------------------------------------

/**
 * Response from `PUT /v1/users/me/follows`.
 */
export type FollowResponse = {
  followed: ProfileSummary[];
};

/**
 * Response from `DELETE /v1/users/me/follows`.
 */
export type UnfollowResponse = {
  unfollowed: ProfileSummary[];
};

// ---------------------------------------------------------------------------
// Fetch options
// ---------------------------------------------------------------------------

export type FetchLeaderboardOptions = {
  sort?: 'pnl' | 'winRate' | 'roi';
  chains?: string[];
  limit?: number;
};

export type FetchTraderProfileOptions = {
  /** Wallet address or Clicker profile ID. */
  addressOrId: string;
};

export type FetchPositionsOptions = {
  /** Wallet address or Clicker profile ID. */
  addressOrId: string;
  chain?: string;
  sort?: 'value' | 'latest';
  limit?: number;
  page?: number;
};

export type FetchFollowersOptions = {
  /** Wallet address or Clicker profile ID. */
  addressOrId: string;
  /**
   * When true, requests `GET .../followers?mutuals=true` so `followers` are
   * profiles that follow both this trader and the authenticated user; `count` is
   * the mutual total. Omit or false returns the trader's full follower list.
   */
  mutuals?: boolean;
};

export type FetchTraderFollowingOptions = {
  /** Wallet address or Clicker profile ID. */
  addressOrId: string;
};

export type FetchTraderFeedOptions = {
  /** Wallet address or Clicker profile ID. */
  addressOrId: string;
  /**
   * When true, return only positions that carry an author comment.
   * Omitted from the request when false or unset (API default is false).
   */
  commentedOnly?: boolean;
  /** Number of results to return. */
  limit?: number;
  /** Cursor for older items (infinite scroll). Use `pagination.olderCursor`. */
  olderThan?: string;
  /** Cursor for newer items (pull to refresh). Use `pagination.newerCursor`. */
  newerThan?: string;
};

/**
 * Position status filter for a token feed.
 * Omit to return both open and recently closed positions.
 */
export type TokenFeedStatus = 'open' | 'closed';

/**
 * Chain name accepted by `GET /v1/tokens/:chain/:contractAddress/feed`.
 */
export type TokenFeedChain =
  | 'base'
  | 'bsc'
  | 'ethereum'
  | 'hyperliquid'
  | 'robinhood'
  | 'solana';

/**
 * Options for `GET /v1/tokens/:chain/:contractAddress/feed`.
 */
export type FetchTokenFeedOptions = {
  /** Chain name where the token is deployed. */
  chain: TokenFeedChain;
  /** Token contract address. */
  contractAddress: string;
  /**
   * Only open or only closed positions. Omit for both. Closed positions are
   * limited to the API's recent lookback.
   */
  status?: TokenFeedStatus;
  /** Number of results to return (1–100). Server default is 25. */
  limit?: number;
  /** Cursor for older items (infinite scroll). Use `pagination.olderCursor`. */
  olderThan?: string;
  /** Cursor for newer items (pull to refresh). Use `pagination.newerCursor`. */
  newerThan?: string;
};

export type FetchFeedItemByCommentIdOptions = {
  /** UUID of the post's author comment (`authorComment.uid`). */
  commentId: string;
};

export type FetchFeedOptions = {
  /**
   * Which feed to fetch: `following` (personalized to the current user,
   * identified server-side from the JWT; one item per position, ordered by its
   * latest trade), `following_v1` (the `all` items of the profiles the current
   * user follows, without the user's own, ordered by `occurredAt`, with
   * `feedItemId`), `leaderboard` (generic, shared by all users), `all` (the
   * shared feed-all projection), or `trending`. Defaults to `following`
   * server-side when omitted.
   */
  scope?: FeedScope;
  /**
   * Filter by one or more chains, given as CAIP-2 chain ids (e.g.
   * `eip155:8453`). Omit for the server defaults. A set that excludes the chain
   * of an asset in `assetIds` is rejected with a 400.
   */
  chains?: string[];
  /**
   * Only items in any of these assets, given as 1–10 CAIP-19 asset id (e.g.
   * `eip155:8453/erc20:0x…`). Matches ANY of them. Invalid or unsupported asset
   * ids (for example, ones with a token id) are rejected with a 400.
   */
  assetIds?: CaipAssetTypeOrId[];
  /**
   * Only this trader's items. A Clicker profile ID (UUID), not a wallet address.
   */
  profileId?: string;
  /**
   * When true, return only items that carry an author comment. Omitted from
   * the request when false or unset.
   */
  commentedOnly?: boolean;
  /** Number of results to return. */
  limit?: number;
  /** Cursor for older items (infinite scroll). Use `pagination.olderCursor`. */
  olderThan?: string;
  /** Cursor for newer items (pull to refresh). Use `pagination.newerCursor`. */
  newerThan?: string;
};

export type FeedScope =
  | 'following'
  | 'following_v1'
  | 'leaderboard'
  | 'all'
  | 'trending';

export type FetchPositionByIdOptions = {
  /** Unique position ID (UUID). */
  positionId: string;
};

export type FollowOptions = {
  /** Array of wallet addresses or profile IDs to follow. */
  targets: string[];
};

export type UnfollowOptions = {
  /** Array of wallet addresses or profile IDs to unfollow. */
  targets: string[];
};

// ---------------------------------------------------------------------------
// Moderation blocks
// ---------------------------------------------------------------------------

/**
 * Options for `PUT /v1/moderation/block`. Provide exactly one target. Blocking
 * the same target again replaces `reason` when one is given.
 */
export type BlockOptions =
  | {
      /** Profile id (UUID) of the trader to block. */
      profileId: string;
      /** Free-form reason stored on the block. Max 1000 characters. */
      reason?: string;
    }
  | {
      /** Swap comment (post) to block. */
      commentId: string;
      /** Free-form reason stored on the block. Max 1000 characters. */
      reason?: string;
    }
  | {
      /** Comment reply to block. */
      replyId: string;
      /** Free-form reason stored on the block. Max 1000 characters. */
      reason?: string;
    };

/**
 * Options for `DELETE /v1/moderation/blocks/profiles/:profileId`.
 */
export type UnblockProfileOptions = {
  /** Profile id (UUID) of the trader to unblock. */
  profileId: string;
};

/**
 * Options for the cursor-paginated moderation list endpoints. Omit `cursor`
 * for the first page.
 */
export type FetchBlockedListOptions = {
  /** The `cursor` from the previous page. */
  cursor?: string;
};

/**
 * A trader the current user has blocked.
 */
export type BlockedProfile = {
  /** When the block was placed, in Unix epoch seconds. */
  blockedAt: number;
  /** Reason given when the block was placed, if any. */
  reason: string | null;
  /** The blocked trader. */
  profile: ProfileSummary;
};

/**
 * Response from `GET /v1/moderation/blocks/profiles`.
 */
export type BlockedProfilesResponse = {
  /** Blocked traders, most recently blocked first. */
  items: BlockedProfile[];
  /** Pass as `cursor` for the next page. `null` on the last page. */
  cursor: string | null;
};

/**
 * Whether a blocked content row is a swap comment or a reply.
 */
export type BlockedContentType = 'comment' | 'reply';

/**
 * A comment or reply the current user has blocked.
 */
export type BlockedContent = {
  /** When the block was placed, in Unix epoch seconds. */
  blockedAt: number;
  /** Reason given when the block was placed, if any. */
  reason: string | null;
  /** Whether `id` refers to a swap comment or a reply. */
  type: BlockedContentType;
  /** Comment or reply id (UUID). */
  id: string;
  /** Text of the blocked comment or reply. */
  text: string;
  /** When the content was posted, in Unix epoch seconds. */
  createdAt: number;
  /** Author of the content. `null` when the profile cannot be resolved. */
  author: ProfileSummary | null;
};

/**
 * Response from `GET /v1/moderation/blocks/content`.
 */
export type BlockedContentResponse = {
  /** Blocked comments and replies, most recently blocked first. */
  items: BlockedContent[];
  /** Pass as `cursor` for the next page. `null` on the last page. */
  cursor: string | null;
};

/**
 * Response from `GET /v1/moderation/status`: whether the moderation team has
 * banned the current user. A banned user cannot post, reply, or react.
 */
export type ModerationStatusResponse = {
  /** Whether the current user is banned. */
  banned: boolean;
  /** When the ban was placed, in Unix epoch seconds. `null` when not banned. */
  bannedAt: number | null;
  /** The reason the moderation team gave the user, if any. Safe to show. */
  reason: string | null;
};

/**
 * Assets that do not produce indexed positions.
 *
 * Returned by `GET /v1/tokens/quote-tokens`.
 */
export type QuoteTokensResponse = {
  /** CAIP-19 ids for native coins and wrapped native assets. */
  natives: string[];
  /** CAIP-19 ids for stablecoins. */
  stablecoins: string[];
};

/**
 * Networks social-api supports, as CAIP-2 chain ids.
 *
 * Returned by `GET /v1/supportedNetworks`.
 */
export type SupportedNetworksResponse = {
  /** CAIP-2 ids of the networks with full social support. */
  fullSupport: CaipChainId[];
  /** CAIP-2 ids of the networks with limited social support. */
  partialSupport: CaipChainId[];
};

/**
 * Query parameters forwarded to the social-api GIF proxy.
 *
 * Keys and values are sent unchanged. The service does not rename them or
 * supply defaults. Typical keys are `q`, `page`, `per_page`, `locale`,
 * `customer_id`, `content_filter`, and `format_filter`.
 */
export type GifQueryParams = Record<
  string,
  string | number | boolean | undefined
>;

/** One rendition of a GIF (`gif`, `webp`, or `mp4`) at a single size. */
export type GifMediaFile = {
  url?: string;
  width?: number;
  height?: number;
  size?: number;
};

/** Formats available for one GIF size (`sm`, `md`, `hd`, `xs`). */
export type GifMediaSize = {
  gif?: GifMediaFile;
  webp?: GifMediaFile;
  mp4?: GifMediaFile;
};

/**
 * One GIF in a provider page.
 *
 * Known fields are listed here. The service returns the provider object
 * itself, so fields beyond this type stay on the value at runtime.
 */
export type GifItem = {
  id?: string | number;
  slug?: string;
  title?: string;
  file?: {
    hd?: GifMediaSize;
    md?: GifMediaSize;
    sm?: GifMediaSize;
    xs?: GifMediaSize;
  };
};

/**
 * Body of `GET /api/v1/gifs/trending` and `GET /api/v1/gifs/search`.
 *
 * This is the GIF provider's page, passed through by social-api. Validation
 * only checks that `result` and `data` are present, so extra fields are kept.
 */
export type GifPageResponse = {
  result: boolean;
  data: {
    data?: GifItem[];
    current_page?: number;
    per_page?: number;
    has_next?: boolean;
  };
};

// ---------------------------------------------------------------------------
// Controller state
// ---------------------------------------------------------------------------

/**
 * State managed by the SocialController.
 *
 * The controller acts as a simple store — no TTL or eviction logic.
 * The UI decides when to re-fetch; the social-api's own cache layer
 * handles upstream rate-limiting.
 */
export type SocialControllerState = {
  /** Cached ranked trader list from the last `updateLeaderboard` call. */
  leaderboardEntries: LeaderboardEntry[];
  /** Wallet addresses the current user follows. */
  followingAddresses: string[];
  /** Clicker profile IDs the current user follows — used by mobile UI. */
  followingProfileIds: string[];
};
