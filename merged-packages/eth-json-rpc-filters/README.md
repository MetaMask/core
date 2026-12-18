# `@metamask/eth-json-rpc-filters`

[json-rpc-engine](https://github.com/MetaMask/core/tree/main/packages/json-rpc-engine) middleware implementing Ethereum filter methods.
Backed by an [eth-block-tracker](https://github.com/MetaMask/core/tree/main/packages/eth-block-tracker) and web3 provider interface (`web3.currentProvider`).

## Installation

`yarn add @metamask/eth-json-rpc-filters`

or

`npm install @metamask/eth-json-rpc-filters`

## Usage

### Supported RPC methods

- `eth_newFilter`
- `eth_newBlockFilter`
- `eth_newPendingTransactionFilter`
- `eth_uninstallFilter`
- `eth_getFilterChanges`
- `eth_getFilterLogs`

### Basic usage

```ts
import { createEthFilterMiddleware } from '@metamask/eth-json-rpc-filters';

const filterMiddleware = createEthFilterMiddleware({ blockTracker, provider });
engine.push(filterMiddleware);
```

### Cleanup

```ts
// remove blockTracker handler to free middleware for garbage collection
filterMiddleware.destroy();
```

## Contributing

This package is part of a monorepo. Instructions for contributing can be found in the [monorepo README](https://github.com/MetaMask/core#readme).
