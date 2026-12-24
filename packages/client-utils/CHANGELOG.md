# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Bump `eth-chainlist` from `^0.0.892` to `^0.0.898` ([#12267](https://github.com/MetaMask/core/pull/12267))
- Bump `@metamask/keyring-api` from `^24.4.0` to `^24.4.2` ([#12269](https://github.com/MetaMask/core/pull/12269))
- Bump `@metamask/core-backend` from `^15.0.1` to `^15.0.2` ([#12272](https://github.com/MetaMask/core/pull/12272))

## [3.6.1]

### Changed

- Bump `@metamask/transaction-controller` from `^74.9.0` to `^75.0.0` ([#12208](https://github.com/MetaMask/core/pull/12208), [#12261](https://github.com/MetaMask/core/pull/12261))
- Bump `@metamask/slip44` from `^4.5.0` to `^4.6.0` ([#12221](https://github.com/MetaMask/core/pull/12221))
- Import the moved helpers from `@metamask/byte-utils` instead of `@metamask/utils` ([#12242](https://github.com/MetaMask/core/pull/12242))
- Bump `@metamask/core-backend` from `^15.0.0` to `^15.0.1` ([#12261](https://github.com/MetaMask/core/pull/12261))

## [3.6.0]

### Added

- Add venue attribution in `data.providerId` (typed as `ActivityPerpsProviderId`) for locally recorded Perps deposits and withdrawals. ([#11986](https://github.com/MetaMask/core/pull/11986))
- Add a `userCurrency` option to `createFormatters`, the currency the user chose to see amounts in ([#12012](https://github.com/MetaMask/core/pull/12012))
  - Currency helpers show an amount in any other currency so its sign cannot be read as another currency: `US$100.00` for USD when `userCurrency` is `CAD`, and the code (`ARS 100.00`) when a shared sign has no such symbol
  - A currency printed with the same symbol as the user's currency shows its code: `NOK 100.00`, not `kr 100.00`, when `userCurrency` is `SEK`
  - Symbols no other currency shares (`€`, `₺`) are unchanged
  - Amounts in the user's currency, calls that set their own `currencyDisplay`, formatters set to show a `code` or `name`, and formatters created without `userCurrency` are unchanged

### Changed

- Bump `@metamask/keyring-api` from `^24.3.0` to `^24.4.0` ([#12058](https://github.com/MetaMask/core/pull/12058))
- Bump `@metamask/transaction-controller` from `^74.6.0` to `^74.9.0` ([#11926](https://github.com/MetaMask/core/pull/11926), [#11997](https://github.com/MetaMask/core/pull/11997), [#12040](https://github.com/MetaMask/core/pull/12040))
- Bump `@metamask/controller-utils` from `^13.0.0` to `^13.1.0` ([#11966](https://github.com/MetaMask/core/pull/11966))
- Bump `eth-chainlist` from `^0.0.888` to `^0.0.892` ([#11965](https://github.com/MetaMask/core/pull/11965))

### Fixed

- Compact percentages are no longer 100 times too small on runtimes where compact notation or `signDisplay` is broken, such as Hermes on iOS: `15` with `{ style: 'percent', notation: 'compact' }` is now `1.5K%`, not `15%` ([#12112](https://github.com/MetaMask/core/pull/12112))
- `formatCurrency` treats `currencyDisplay: undefined` in a call as not set, so the formatters' own `currencyDisplay` still applies ([#12012](https://github.com/MetaMask/core/pull/12012))
- Classify local `perpsLighterDeposit` and `perpsLighterDepositAndOrder` transactions as Perps add-funds activity and `perpsLighterWithdraw` as Perps withdrawal activity. ([#11986](https://github.com/MetaMask/core/pull/11986))
- Map spoofed outgoing ERC-20 Transfer events (address poisoning) to `contractInteraction` instead of `send` when the subject did not sign the transaction and it is an ERC-20 `transfer` call or classified as `SPAM_TOKEN_TRANSFER` ([#11847](https://github.com/MetaMask/core/pull/11847))

## [3.5.0]

### Added

- Add `NumberFormatPresets`, ready-made `Intl.NumberFormat` options to pass to `formatCurrency`, `formatToken` and `formatNumber` ([#11863](https://github.com/MetaMask/core/pull/11863))
  - `NumberFormatPresets.compact` shortens amounts like `$1.5M` or `2.5K USDC`, with up to 2 decimals and no trailing zeros
  - Spread a preset to override a field, such as `{ ...NumberFormatPresets.compact, minimumFractionDigits: 2 }`
- Add a `minThreshold` option to `formatCurrency` and `formatToken` ([#11863](https://github.com/MetaMask/core/pull/11863))
  - Non-zero amounts below it show as `<$0.01` or `<0.01 USDC`, keeping the sign in front (`-<$0.01`)
  - For currencies, `minThreshold: true` uses the currency's smallest unit
  - It is removed before calling `Intl.NumberFormat`
- Export the `FormatOptions` type ([#11863](https://github.com/MetaMask/core/pull/11863))
- Add optional `trailingZeroDisplay` option to `createFormatters` ([#11895](https://github.com/MetaMask/core/pull/11895))
  - With `'stripIfInteger'`, the currency helpers drop zero decimals from whole amounts (`$28.00` becomes `$28`, `$28.50` stays)
  - Engines that support `trailingZeroDisplay`, such as V8, get native output. On Hermes, which ignores it, the Hermes fallbacks rebuild it
  - Per-call `options.trailingZeroDisplay` passed to `formatCurrency` takes precedence
- Export the `FormatCurrencyOptions`, `FormatterValue` and `TrailingZeroDisplay` types ([#11895](https://github.com/MetaMask/core/pull/11895))

### Changed

- Bump `@metamask/transaction-controller` from `^74.5.0` to `^74.6.0` ([#11789](https://github.com/MetaMask/core/pull/11789), [#11840](https://github.com/MetaMask/core/pull/11840))
- Bump `@metamask/utils` from `^12.0.2` to `^12.1.0` ([#11796](https://github.com/MetaMask/core/pull/11796))
- Bump `eth-chainlist` from `^0.0.881` to `^0.0.888` ([#11815](https://github.com/MetaMask/core/pull/11815))

### Fixed

- Format currencies and numbers the same way on runtimes whose `Intl.NumberFormat` ignores or breaks some options, such as Hermes in React Native ([#11854](https://github.com/MetaMask/core/pull/11854))
  - Each option (`currencyDisplay: 'narrowSymbol'`, `notation: 'compact'`, `signDisplay`, and rounding of exact ties) is checked once against real output, and only the broken ones are rebuilt
  - Runtimes that get them right, such as V8, keep the native output
  - Where the runtime has no compact support at all, compact numbers use English suffixes (`K`, `M`, `B`, `T`)
- Show the sign and the right threshold for values too small to display ([#11857](https://github.com/MetaMask/core/pull/11857))
  - `formatCurrencyWithMinThreshold` keeps the minus sign (`-<$0.01`, was `<$0.01`) and uses the currency's smallest unit as the threshold (`<¥1`, was `¥0`)
  - `formatPercentWithMinThreshold` shows `<0.01%` instead of rounding tiny values up to `0.01%`, and follows `signDisplay` (`+<0.01%`, `-<0.01%`)

## [3.4.1]

### Changed

- Bump `@metamask/transaction-controller` from `^74.1.0` to `^74.5.0` ([#11605](https://github.com/MetaMask/core/pull/11605), [#11669](https://github.com/MetaMask/core/pull/11669), [#11732](https://github.com/MetaMask/core/pull/11732), [#11761](https://github.com/MetaMask/core/pull/11761), [#11784](https://github.com/MetaMask/core/pull/11784))
- Bump `eth-chainlist` from `^0.0.873` to `^0.0.881` ([#11645](https://github.com/MetaMask/core/pull/11645))
- Bump `@metamask/core-backend` from `^14.1.0` to `^15.0.0` ([#11784](https://github.com/MetaMask/core/pull/11784))

## [3.4.0]

### Added

- Add optional `currencyDisplay` option to `createFormatters`, which is passed to the `Intl.NumberFormat` used by the currency helpers (`formatCurrency`, `formatCurrencyCompact`, `formatCurrencyWithMinThreshold`, `formatCurrencyTokenPrice`) ([#11565](https://github.com/MetaMask/core/pull/11565))
  - Per-call `options.currencyDisplay` passed to `formatCurrency` still takes precedence

### Changed

- Bump `@metamask/transaction-controller` from `^74.0.0` to `^74.1.0` ([#11579](https://github.com/MetaMask/core/pull/11579))
- Bump `@metamask/utils` from `^12.0.1` to `^12.0.2` ([#11474](https://github.com/MetaMask/core/pull/11474))

## [3.3.1]

### Changed

- Bump `@metamask/transaction-controller` from `^73.1.2` to `^74.0.0` ([#11472](https://github.com/MetaMask/core/pull/11472))

## [3.3.0]

### Changed

- Read `accountId`, `chainId`, and `assetId` on `V5TransactionRecord` as CAIP identifiers in `mapV5ApiTransaction` ([#11444](https://github.com/MetaMask/core/pull/11444))
- Bump `@metamask/core-backend` from `^14.0.0` to `^14.1.0` ([#11454](https://github.com/MetaMask/core/pull/11454))

## [3.2.0]

### Added

- Add `mapV5ApiTransaction`, which maps a `V5TransactionRecord` from Accounts API `GET /v5/multiaccount/transactions` to an `ActivityItem` ([#11379](https://github.com/MetaMask/core/pull/11379))
  - It uses the same classification as `mapApiTransaction`, takes the subject account from the record's `accountId`, and reads network fees from the record's `fee`
  - Request records with `includeTxMetadata: true` so they include `transactionCategory`

### Changed

- Bump `@metamask/transaction-controller` from `^73.1.1` to `^73.1.2` ([#11390](https://github.com/MetaMask/core/pull/11390))

## [3.1.1]

### Changed

- Bump `@metamask/core-backend` from `^13.0.0` to `^14.0.0` ([#11300](https://github.com/MetaMask/core/pull/11300))
- Bump `eth-chainlist` from `^0.0.844` to `^0.0.873` ([#10722](https://github.com/MetaMask/core/pull/10722))
- Bump `@metamask/transaction-controller` from `^73.0.0` to `^73.1.1` ([#11289](https://github.com/MetaMask/core/pull/11289), [#11300](https://github.com/MetaMask/core/pull/11300))

## [3.1.0]

### Added

- Add support for Node.js 26 ([#10981](https://github.com/MetaMask/core/pull/10981))
- Add `predictionSettled` to `ActivityKind` for prediction-market payouts that settle automatically, without a manual claim ([#11169](https://github.com/MetaMask/core/pull/11169))
  - It shares the data shape of the other prediction kinds, with the proceeds in `data.token` (direction `in`)

### Changed

- Bump `@metamask/transaction-controller` from `^72.0.1` to `^73.0.0` ([#10652](https://github.com/MetaMask/core/pull/10652), [#10772](https://github.com/MetaMask/core/pull/10772), [#10817](https://github.com/MetaMask/core/pull/10817), [#11154](https://github.com/MetaMask/core/pull/11154), [#11203](https://github.com/MetaMask/core/pull/11203))
- Bump `@metamask/core-backend` from `^12.0.0` to `^13.0.0` ([#10662](https://github.com/MetaMask/core/pull/10662), [#10788](https://github.com/MetaMask/core/pull/10788), [#10857](https://github.com/MetaMask/core/pull/10857), [#10876](https://github.com/MetaMask/core/pull/10876), [#11203](https://github.com/MetaMask/core/pull/11203))
- Bump `@metamask/contract-metadata` from `^2.4.0` to `^2.5.0` ([#10716](https://github.com/MetaMask/core/pull/10716))
- Bump `@metamask/slip44` from `^4.3.0` to `^4.5.0` ([#10736](https://github.com/MetaMask/core/pull/10736))
- Bump `@metamask/keyring-api` from `^24.0.0` to `^24.3.0` ([#10717](https://github.com/MetaMask/core/pull/10717), [#10792](https://github.com/MetaMask/core/pull/10792), [#10844](https://github.com/MetaMask/core/pull/10844))
- Bump `@metamask/utils` from `^12.0.0` to `^12.0.1` ([#11107](https://github.com/MetaMask/core/pull/11107))

### Fixed

- Set fees on contract interaction fallback in API transaction mapper ([#11013](https://github.com/MetaMask/core/pull/11013))
- Add the L1 fee and operator fee from the transaction receipt to the base network fee returned by `getLocalTransactionFees`, so Mantle and other OP Stack activity shows the fee paid onchain ([#9630](https://github.com/MetaMask/core/pull/9630))
  - The operator fee uses the Jovian formula when the receipt has `daFootprintGasScalar`, and the Isthmus formula otherwise

## [3.0.4]

### Changed

- Bump `eth-chainlist` from `^0.0.795` to `^0.0.844` ([#10438](https://github.com/MetaMask/core/pull/10438), [#10524](https://github.com/MetaMask/core/pull/10524))
- Bump `@metamask/transaction-controller` from `^72.0.0` to `^72.0.1` ([#10462](https://github.com/MetaMask/core/pull/10462))
- Bump `@metamask/core-backend` from `^11.0.0` to `^12.0.0` ([#10648](https://github.com/MetaMask/core/pull/10648))

## [3.0.3]

### Changed

- Bump `@metamask/transaction-controller` from `^70.1.0` to `^72.0.0` ([#10386](https://github.com/MetaMask/core/pull/10386), [#10423](https://github.com/MetaMask/core/pull/10423))

## [3.0.2]

### Changed

- Bump `@metamask/transaction-controller` from `^70.0.1` to `^70.1.0` ([#10262](https://github.com/MetaMask/core/pull/10262))

### Fixed

- Omit fungible `TokenAmount.amount` from API and local activity mappers when decimals are unknown; optional `getKnownTokenDecimals` recovers scale from host token state ([#10256](https://github.com/MetaMask/core/pull/10256))

## [3.0.1]

### Changed

- Bump `@metamask/core-backend` from `^10.0.0` to `^11.0.0` ([#10166](https://github.com/MetaMask/core/pull/10166), [#10242](https://github.com/MetaMask/core/pull/10242))
- Bump `@metamask/utils` from `^11.12.0` to `^12.0.0` ([#10192](https://github.com/MetaMask/core/pull/10192))
- Bump `@metamask/transaction-controller` from `^70.0.0` to `^70.0.1` ([#10242](https://github.com/MetaMask/core/pull/10242))

## [3.0.0]

### Changed

- **BREAKING:** Drop CommonJS support ([#9536](https://github.com/MetaMask/core/pull/9536))
  - This package is now ESM-only, but can still be used in CommonJS projects via `require(esm)` in modern Node.js versions (22+), or dynamic imports in older Node.js versions.
- **BREAKING:** Bump minimum Node.js version to 22 ([#9976](https://github.com/MetaMask/core/pull/9976))
- **BREAKING:** Bump TypeScript target to ES2022 ([#10019](https://github.com/MetaMask/core/pull/10019))
  - This package now ships ES2022 code, requiring a compatible modern environment or bundler configuration to consume.
- Bump `@metamask/core-backend` from `^9.0.0` to `^10.0.0` ([#10138](https://github.com/MetaMask/core/pull/10138), [#10139](https://github.com/MetaMask/core/pull/10139), [#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/transaction-controller` from `^69.6.0` to `^70.0.0` ([#9969](https://github.com/MetaMask/core/pull/9969), [#10080](https://github.com/MetaMask/core/pull/10080), [#10046](https://github.com/MetaMask/core/pull/10046), [#10124](https://github.com/MetaMask/core/pull/10124), [#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/utils` from `^11.11.0` to `^11.12.0` ([#10076](https://github.com/MetaMask/core/pull/10076))
- Bump `@metamask/controller-utils` from `^12.3.0` to `^13.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))

## [2.1.1]

### Changed

- Bump `@metamask/core-backend` from `^8.1.2` to `^9.0.0` ([#9960](https://github.com/MetaMask/core/pull/9960))
- Bump `@metamask/transaction-controller` from `^69.5.2` to `^69.6.0` ([#9960](https://github.com/MetaMask/core/pull/9960))

## [2.1.0]

### Added

- Add `stake` / `unstake` activity kinds and a `PerpsOrderKind` type covering every perps order kind ([#9916](https://github.com/MetaMask/core/pull/9916))
- Add `ActivityItem` variants for staking, prediction, and perps activity kinds that previously had no matching data shape ([#9916](https://github.com/MetaMask/core/pull/9916))

### Changed

- Bump `@metamask/core-backend` from `^8.1.1` to `^8.1.2` ([#9886](https://github.com/MetaMask/core/pull/9886))

## [2.0.2]

### Changed

- Fall back to a zero-address ERC-20 CAIP-19 asset id (`eip155:<chainId>/erc20:0x000…000`) in `resolveNativeAssetId` and `getNativeAsset` when an EVM native has no SLIP-44 coin type (previously `undefined`) ([#9833](https://github.com/MetaMask/core/pull/9833))
  - `resolveNativeAssetId` consults chainlist via `getNativeAsset` before that fallback so symbol-less calls stay aligned with `getNativeAsset`
  - Non-EVM chains still return `undefined` when no slip44 entry is found
- Bump `@metamask/transaction-controller` from `^69.5.0` to `^69.5.2` ([#9798](https://github.com/MetaMask/core/pull/9798), [#9823](https://github.com/MetaMask/core/pull/9823))

## [2.0.1]

### Changed

- Bump `@metamask/keyring-api` from `^23.7.0` to `^24.0.0` ([#9754](https://github.com/MetaMask/core/pull/9754))

## [2.0.0]

### Changed

- **BREAKING:** Make `chainId` required on `rampBuy` / `rampSell` `ActivityItem` variants, matching every other activity kind. `mapRampsOrder` now returns `null` when no CAIP chain id can be resolved from the order (empty or unparseable `network`, missing `cryptoCurrency.chainId` / `assetId`), instead of emitting an item with an undefined `chainId` ([#9777](https://github.com/MetaMask/core/pull/9777))
- Bump `@metamask/transaction-controller` from `^69.4.0` to `^69.5.0` ([#9780](https://github.com/MetaMask/core/pull/9780))
- Bump `@metamask/core-backend` from `^8.1.0` to `^8.1.1` ([#9779](https://github.com/MetaMask/core/pull/9779))

## [1.6.0]

### Added

- Add `eth-chainlist` dependency for chain-native slip44/symbol lookup ([#9729](https://github.com/MetaMask/core/pull/9729))

### Changed

- Resolve native fee/token metadata from `eth-chainlist` (chainId → slip44/symbol), falling back to `@metamask/slip44` by symbol when chainlist omits `slip44` ([#9729](https://github.com/MetaMask/core/pull/9729))
  - API network fees no longer scrape native symbol from `valueTransfers`
  - STANDARD sends with empty `valueTransfers` synthesize a native token from `tx.value`
- Bump `@metamask/core-backend` from `^8.0.0` to `^8.1.0` ([#9735](https://github.com/MetaMask/core/pull/9735))
- Bump `@metamask/transaction-controller` from `^69.3.0` to `^69.4.0` ([#9735](https://github.com/MetaMask/core/pull/9735))

### Fixed

- Prefer the subject's fungible `from` movement when mapping keyring send activity, so multi-party Solana txs (e.g. bridge source legs) no longer surface another address's token as the sent asset ([#9749](https://github.com/MetaMask/core/pull/9749))

## [1.5.0]

### Added

- Add `@metamask/slip44` dependency for native token symbol lookup ([#9701](https://github.com/MetaMask/core/pull/9701))

### Changed

- Restore native `assetId` on activity tokens and network fees when a symbol is available, using `@metamask/slip44` symbol lookup instead of the removed chain registry ([#9701](https://github.com/MetaMask/core/pull/9701))
  - Native tokens from indexed value transfers use the transfer symbol
  - Local native tokens and fees include slip44 `assetId` only when a native symbol is already present on the mapped data
  - API network fees derive the symbol from native value transfers when present
  - `assetId` is still omitted when no symbol is available (for example ERC-20-only transactions with no native transfer)

## [1.4.0]

### Added

- Add `mapRampsOrder` for mapping ramps buy/sell orders into the shared activity item shape, and add `rampBuy`/`rampSell` to `ActivityKind` and `ActivityItem` ([#9650](https://github.com/MetaMask/core/pull/9650))

## [1.3.1]

### Changed

- Bump `@metamask/core-backend` from `^7.0.0` to `^8.0.0` ([#9693](https://github.com/MetaMask/core/pull/9693))
- Bump `@metamask/transaction-controller` from `^69.2.1` to `^69.3.0` ([#9693](https://github.com/MetaMask/core/pull/9693))

## [1.3.0]

### Added

- Add optional `assetType` (`'native' | 'erc20' | 'erc721' | 'erc1155'`) on `TokenAmount` and `Fee` so clients can resolve icons when `assetId` is absent ([#9671](https://github.com/MetaMask/core/pull/9671))

### Changed

- Stop inventing native token metadata in activity mappers ([#9671](https://github.com/MetaMask/core/pull/9671))
  - Remove the hardcoded `nativeAssetsByCaipChainId` lookup and the `STANDARD` assume-native fallback
  - `formatAddressToAssetId` returns `undefined` for native sentinel addresses instead of `erc20:0x0`
  - Network fees and native tokens no longer invent `symbol` / slip44 `assetId`
- Bump `@metamask/keyring-api` from `^23.5.0` to `^23.7.0` ([#9676](https://github.com/MetaMask/core/pull/9676))

## [1.2.1]

### Changed

- Bump `@metamask/transaction-controller` from `^69.0.0` to `^69.2.1` ([#9568](https://github.com/MetaMask/core/pull/9568), [#9589](https://github.com/MetaMask/core/pull/9589), [#9593](https://github.com/MetaMask/core/pull/9593))
- Bump `@metamask/core-backend` from `^6.5.0` to `^7.0.0` ([#9593](https://github.com/MetaMask/core/pull/9593))

## [1.2.0]

### Added

- Add `createFormatters` factory with shared display formatters (`formatNumber`, `formatCurrency`, `formatCurrencyCompact`, `formatCurrencyWithMinThreshold`, `formatCurrencyTokenPrice`, `formatToken`, `formatTokenQuantity`, `formatTokenAmount`, `formatPercentWithMinThreshold`, `formatCompact`, `formatDateTime`) ([#9504](https://github.com/MetaMask/core/pull/9504))

## [1.1.0]

### Added

- Map `assetActivation` and `assetDeactivation` activity types in transaction activity mappers ([#9440](https://github.com/MetaMask/core/pull/9440))

### Changed

- Bump `@metamask/transaction-controller` from `^68.3.0` to `^69.0.0` ([#9456](https://github.com/MetaMask/core/pull/9456), [#9470](https://github.com/MetaMask/core/pull/9470))

## [1.0.0]

### Added

- Initial release of the `@metamask/client-utils` package for functions and utilities shared across MetaMask clients (extension and mobile) ([#9375](https://github.com/MetaMask/core/pull/9375))
- Add transaction activity mappers and shared activity types ([#9376](https://github.com/MetaMask/core/pull/9376))
  - `mapApiTransaction` for mapping EVM API transactions to activity items
  - `mapKeyringTransaction` for mapping keyring transactions to activity items
  - `mapLocalTransaction` for mapping local transaction groups to activity items
  - Shared activity types (`ActivityItem`, `ActivityKind`, `Status`, etc.)

### Changed

- Bump `@metamask/transaction-controller` from `^68.2.2` to `^68.3.0` ([#9421](https://github.com/MetaMask/core/pull/9421))
- Bump `@metamask/keyring-api` from `^23.3.0` to `^23.5.0` ([#9390](https://github.com/MetaMask/core/pull/9390))

[Unreleased]: https://github.com/MetaMask/core/compare/@metamask/client-utils@3.6.1...HEAD
[3.6.1]: https://github.com/MetaMask/core/compare/@metamask/client-utils@3.6.0...@metamask/client-utils@3.6.1
[3.6.0]: https://github.com/MetaMask/core/compare/@metamask/client-utils@3.5.0...@metamask/client-utils@3.6.0
[3.5.0]: https://github.com/MetaMask/core/compare/@metamask/client-utils@3.4.1...@metamask/client-utils@3.5.0
[3.4.1]: https://github.com/MetaMask/core/compare/@metamask/client-utils@3.4.0...@metamask/client-utils@3.4.1
[3.4.0]: https://github.com/MetaMask/core/compare/@metamask/client-utils@3.3.1...@metamask/client-utils@3.4.0
[3.3.1]: https://github.com/MetaMask/core/compare/@metamask/client-utils@3.3.0...@metamask/client-utils@3.3.1
[3.3.0]: https://github.com/MetaMask/core/compare/@metamask/client-utils@3.2.0...@metamask/client-utils@3.3.0
[3.2.0]: https://github.com/MetaMask/core/compare/@metamask/client-utils@3.1.1...@metamask/client-utils@3.2.0
[3.1.1]: https://github.com/MetaMask/core/compare/@metamask/client-utils@3.1.0...@metamask/client-utils@3.1.1
[3.1.0]: https://github.com/MetaMask/core/compare/@metamask/client-utils@3.0.4...@metamask/client-utils@3.1.0
[3.0.4]: https://github.com/MetaMask/core/compare/@metamask/client-utils@3.0.3...@metamask/client-utils@3.0.4
[3.0.3]: https://github.com/MetaMask/core/compare/@metamask/client-utils@3.0.2...@metamask/client-utils@3.0.3
[3.0.2]: https://github.com/MetaMask/core/compare/@metamask/client-utils@3.0.1...@metamask/client-utils@3.0.2
[3.0.1]: https://github.com/MetaMask/core/compare/@metamask/client-utils@3.0.0...@metamask/client-utils@3.0.1
[3.0.0]: https://github.com/MetaMask/core/compare/@metamask/client-utils@2.1.1...@metamask/client-utils@3.0.0
[2.1.1]: https://github.com/MetaMask/core/compare/@metamask/client-utils@2.1.0...@metamask/client-utils@2.1.1
[2.1.0]: https://github.com/MetaMask/core/compare/@metamask/client-utils@2.0.2...@metamask/client-utils@2.1.0
[2.0.2]: https://github.com/MetaMask/core/compare/@metamask/client-utils@2.0.1...@metamask/client-utils@2.0.2
[2.0.1]: https://github.com/MetaMask/core/compare/@metamask/client-utils@2.0.0...@metamask/client-utils@2.0.1
[2.0.0]: https://github.com/MetaMask/core/compare/@metamask/client-utils@1.6.0...@metamask/client-utils@2.0.0
[1.6.0]: https://github.com/MetaMask/core/compare/@metamask/client-utils@1.5.0...@metamask/client-utils@1.6.0
[1.5.0]: https://github.com/MetaMask/core/compare/@metamask/client-utils@1.4.0...@metamask/client-utils@1.5.0
[1.4.0]: https://github.com/MetaMask/core/compare/@metamask/client-utils@1.3.1...@metamask/client-utils@1.4.0
[1.3.1]: https://github.com/MetaMask/core/compare/@metamask/client-utils@1.3.0...@metamask/client-utils@1.3.1
[1.3.0]: https://github.com/MetaMask/core/compare/@metamask/client-utils@1.2.1...@metamask/client-utils@1.3.0
[1.2.1]: https://github.com/MetaMask/core/compare/@metamask/client-utils@1.2.0...@metamask/client-utils@1.2.1
[1.2.0]: https://github.com/MetaMask/core/compare/@metamask/client-utils@1.1.0...@metamask/client-utils@1.2.0
[1.1.0]: https://github.com/MetaMask/core/compare/@metamask/client-utils@1.0.0...@metamask/client-utils@1.1.0
[1.0.0]: https://github.com/MetaMask/core/releases/tag/@metamask/client-utils@1.0.0
