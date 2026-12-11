# `@metamask/assets-controllers`

Controllers which manage interactions involving ERC-20, ERC-721, and ERC-1155 tokens (including NFTs).

## Installation

`yarn add @metamask/assets-controllers`

or

`npm install @metamask/assets-controllers`

## Controllers

This package features the following controllers:

- [**AssetsContractController**](src/AssetsContractController.ts) provides a set of convenience methods that use contracts to retrieve information about tokens, read token balances, and transfer tokens.
- [**DeFiPositionsController**](src/DeFiPositionsController/DeFiPositionsController.ts) and [**DeFiPositionsControllerV2**](src/DeFiPositionsController/DeFiPositionsControllerV2.ts) keep a periodically updated value of the DeFi positions for the owner EVM addresses.
- [**MultichainAssetsController**](src/MultichainAssetsController/MultichainAssetsController.ts) tracks the assets held by non-EVM accounts, as reported by their account Snaps.
- [**NftController**](src/NftController.ts) tracks ERC-721 and ERC-1155 tokens assigned to the currently selected address.
- [**NftDetectionController**](src/NftDetectionController.ts) keeps a periodically updated list of NFTs assigned to the currently selected address.
- [**RatesController**](src/RatesController/RatesController.ts) keeps a periodically updated value for the exchange rates for different cryptocurrencies like BTC and SOL.
- [**TokenSearchDiscoveryDataController**](src/TokenSearchDiscoveryDataController/TokenSearchDiscoveryDataController.ts) caches display data (metadata and price) for tokens surfaced through search and discovery.

Fungible token balances, rates, and metadata are managed by `AssetsController` from [`@metamask/assets-controller`](../assets-controller). This package still exports the state types of the controllers it replaced (for example `TokensControllerState` and `CurrencyRateState`), because clients derive those shapes from `AssetsController` state and pass them to the selectors and balance utilities exported here.

### `RatesController`

The `RatesController` is responsible for managing the state related to cryptocurrency exchange rates and periodically updating these rates by fetching new data from an external API.

```ts
// Initialize the RatesController
const ratesController = new RatesController({
  interval: 180000,
  includeUsdRate: true,
  state: {
    fiatCurrency: 'eur',
    cryptocurrencies: [Cryptocurrency.Btc],
  },
});

// Start the polling process
ratesController.start().then(() => {
  console.log('Polling for exchange rates has started.');
});

// Stop the polling process after some time
setTimeout(() => {
  ratesController.stop().then(() => {
    console.log('Polling for exchange rates has stopped.');
  });
}, 300000);
```

## Contributing

This package is part of a monorepo. Instructions for contributing can be found in the [monorepo README](https://github.com/MetaMask/core#readme).
