import type { MiddlewareContext } from '@metamask/json-rpc-engine/v2';

export type MiddlewareContextValues = {
  networkClientId: string;
  origin: string;
  scope?: string;
};

export type DefaultApiMiddlewareContext =
  MiddlewareContext<MiddlewareContextValues>;
