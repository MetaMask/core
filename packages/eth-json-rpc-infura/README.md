# `@metamask/eth-json-rpc-infura`

[`json-rpc-engine`](https://github.com/MetaMask/core/tree/main/packages/json-rpc-engine) middleware for Infura's REST endpoints.

## Installation

`yarn add @metamask/eth-json-rpc-infura`

or

`npm install @metamask/eth-json-rpc-infura`

## Usage

### Creating `json-rpc-engine` middleware

```ts
import { createInfuraMiddleware } from '@metamask/eth-json-rpc-infura';
import { JsonRpcEngine } from '@metamask/json-rpc-engine';

const engine = new JsonRpcEngine();
engine.push(
  createInfuraMiddleware({
    network: 'sepolia',
    projectId: 'abcdef1234567890',
  }),
);
const response = await engine.handle({
  id: 1,
  jsonrpc: '2.0',
  method: 'eth_blockNumber',
  params: [],
});
```

## Contributing

This package is part of a monorepo. Instructions for contributing can be found in the [monorepo README](https://github.com/MetaMask/core#readme).
